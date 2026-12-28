import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { createStatusbarService } from '../../core/app/statusbar-service.mjs';
import { DomainError } from '../../core/i18n/error-codes.mjs';
import { FS_ERROR_CODE } from '../../core/model/enums.mjs';
import { assertSupportedNodeVersion } from '../../core/node-version-guard.mjs';
import { createJsonSettingsStore } from '../storage/json-settings-store.mjs';
import { COMMON_ERROR_CODE, SIDECAR_API_PATH, SIDECAR_ERROR_CODE } from './addon/enums.mjs';
import { assertRendererPublisherPort } from './addon/ports.mjs';
import {
  readHostPortLeaseAsync,
  statHostPortLeaseFingerprintAsync,
} from './addon/port-lease-reader.mjs';
import {
  createSettingsBridgePublisher,
  createSidecarInstanceId,
  isProcessAlive,
} from './addon/runtime-publisher.mjs';
import { createAntigravityCompactionAdapter } from './compaction-adapter.mjs';
import { isWindowsReservedDeviceSegment } from '../shared/fs-safety.mjs';
import { createLsTransport } from './ls-transport.mjs';
import { createAntigravityTelemetryAdapter } from './telemetry-mapper.mjs';
import { renderUiBridgeScript } from './ui-bridge.mjs';

const MIN_TOKEN_LENGTH = 16;
const DEFAULT_LEASE_MISMATCH_COOLDOWN_MS = 250;
const MAX_MISMATCH_REFRESHES_PER_WINDOW = 2;
const CONTROL_CHAR_RE = /[\x00-\x1f\x7f]/;

function isValidSidecarToken(value) {
  return (
    typeof value === 'string' &&
    !CONTROL_CHAR_RE.test(value) &&
    value.trim().length >= MIN_TOKEN_LENGTH
  );
}
const MAX_BODY_BYTES = 16 * 1024; // 16KB hard cap
const DEFAULT_FRAME_ANCESTORS = "'self' vscode-webview: vscode-file: file: http://127.0.0.1:* http://localhost:*";

const MIME_TYPES = Object.freeze({
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.json': 'application/json; charset=utf-8',
});

function sha256Buffer(value) {
  return crypto.hash('sha256', String(value), 'buffer');
}

function timingSafeTokenMatch(expectedDigest, candidate, minLen = MIN_TOKEN_LENGTH) {
  if (typeof candidate !== 'string' || candidate.length < minLen) {
    return false;
  }
  const candidateDigest = sha256Buffer(candidate);
  return crypto.timingSafeEqual(expectedDigest, candidateDigest);
}

function normalizeHostLeaseState(lease) {
  if (!lease || typeof lease !== 'object') return null;
  const rawPluginId = typeof lease.pluginId === 'string' ? lease.pluginId : '';
  const rawTarget = typeof lease.target === 'string' ? lease.target : '';
  const rawLeaseId = typeof lease.leaseId === 'string' ? lease.leaseId : '';
  const rawLeaseToken = typeof lease.leaseToken === 'string' ? lease.leaseToken : '';
  if (
    CONTROL_CHAR_RE.test(rawPluginId) ||
    CONTROL_CHAR_RE.test(rawTarget) ||
    CONTROL_CHAR_RE.test(rawLeaseId) ||
    CONTROL_CHAR_RE.test(rawLeaseToken)
  ) {
    return null;
  }
  const pluginId = rawPluginId.trim();
  const target = rawTarget.trim();
  const leaseId = rawLeaseId.trim();
  const leaseToken = rawLeaseToken.trim();
  if (!pluginId || !target || leaseId.length < 8 || leaseToken.length < MIN_TOKEN_LENGTH) {
    return null;
  }
  return Object.freeze({
    pluginId,
    target,
    leaseId,
    leaseIdDigest: sha256Buffer(leaseId),
    leaseTokenDigest: sha256Buffer(leaseToken),
  });
}

function verifyBrokerLeaseHeaders(headers, activeLease) {
  if (!headers || !activeLease) return false;
  return (
    headers['x-addon-host-plugin'] === activeLease.pluginId &&
    headers['x-addon-host-port-target'] === activeLease.target &&
    timingSafeTokenMatch(activeLease.leaseIdDigest, headers['x-addon-host-lease-id'], 8) &&
    timingSafeTokenMatch(
      activeLease.leaseTokenDigest,
      headers['x-addon-host-lease-token'],
      MIN_TOKEN_LENGTH,
    )
  );
}

const ALLOWED_ORIGIN_RE =
  /^(?:https?:\/\/(?:127\.0\.0\.1|localhost|\[::1\])|https:\/\/(?:[a-z0-9-]+\.)*antigravity\.google\.com)(?::(\d{1,5}))?$/;

function isValidPortString(portStr) {
  if (portStr === undefined) return true;
  if (!/^[1-9]\d{0,4}$/.test(portStr)) return false;
  const n = Number(portStr);
  return Number.isInteger(n) && n >= 1 && n <= 65535;
}

/**
 * Strictly validates the HTTP `Host` header against DNS rebinding and cross-port loopback spoofing.
 * Requires canonical loopback host (`127.0.0.1`, `localhost`, or `[::1]`) matching the exact `boundPort`
 * (rejects omitted ports, leading-zero ports, non-loopback domains, and mismatched ports).
 * Compatible with Extenra `net-fetch-broker.js` (`Host: 127.0.0.1:${plan.port}`).
 */
function isAllowedLoopbackHostHeader(hostHeader, boundPort) {
  if (typeof hostHeader !== 'string' || !hostHeader.trim()) {
    return false;
  }
  if (!Number.isInteger(boundPort) || boundPort < 1 || boundPort > 65535) {
    return false;
  }
  const normalized = hostHeader.trim().toLowerCase();
  const portStr = String(boundPort);
  return (
    normalized === `127.0.0.1:${portStr}` ||
    normalized === `localhost:${portStr}` ||
    normalized === `[::1]:${portStr}`
  );
}

function isAllowedLoopbackOrigin(originHeader) {
  if (typeof originHeader !== 'string' || !originHeader.trim()) {
    return false;
  }
  const normalized = originHeader.trim().toLowerCase();
  if (normalized === 'null') {
    return false;
  }
  const match = ALLOWED_ORIGIN_RE.exec(normalized);
  return Boolean(match && isValidPortString(match[1]));
}

/**
 * Reads a request body with strict chunk-accumulated byte cap (16KB -> 413).
 *
 * @param {import('node:http').IncomingMessage} req
 * @param {number} maxBytes
 * @returns {Promise<any>}
 */
function readJsonBody(req, maxBytes = MAX_BODY_BYTES) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    let settled = false;

    const fail = (status, code, message) => {
      if (settled) return;
      settled = true;
      const err = new Error(message);
      err.httpStatus = status;
      err.code = code;
      reject(err);
    };

    req.on('data', (chunk) => {
      if (settled) return;
      total += chunk.length;
      if (total > maxBytes) {
        req.pause();
        fail(413, SIDECAR_ERROR_CODE.PAYLOAD_TOO_LARGE, `Request body exceeds ${maxBytes} bytes.`);
        return;
      }
      chunks.push(chunk);
    });

    req.on('error', () => {
      fail(400, SIDECAR_ERROR_CODE.BAD_REQUEST, 'Request stream error.');
    });

    req.on('end', () => {
      if (settled) return;
      settled = true;
      const raw = Buffer.concat(chunks, total).toString('utf8').trim();
      if (!raw) {
        resolve({});
        return;
      }
      try {
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          const err = new Error('JSON body must be an object.');
          err.httpStatus = 400;
          err.code = SIDECAR_ERROR_CODE.INVALID_JSON;
          reject(err);
          return;
        }
        resolve(parsed);
      } catch {
        const err = new Error('Malformed JSON request body.');
        err.httpStatus = 400;
        err.code = SIDECAR_ERROR_CODE.INVALID_JSON;
        reject(err);
      }
    });
  });
}

function prepareStaticAssetCandidate(rawPathname, uiRootReal) {
  if (typeof rawPathname !== 'string' || rawPathname.includes('\0')) {
    return { ok: false, status: 400 };
  }

  let decoded;
  try {
    decoded = decodeURIComponent(rawPathname);
  } catch {
    return { ok: false, status: 400 };
  }

  if (decoded.includes('\0') || decoded.includes('\\') || decoded.includes(':')) {
    return { ok: false, status: 400 };
  }

  const relativeReq = decoded === '/' ? 'index.html' : decoded.replace(/^\/+/, '');
  const segments = relativeReq.split('/').filter(Boolean);
  for (const seg of segments) {
    if (isWindowsReservedDeviceSegment(seg)) {
      return { ok: false, status: 400 };
    }
  }
  const candidate = path.resolve(uiRootReal, relativeReq);

  const relPre = path.relative(uiRootReal, candidate);
  if (relPre.startsWith('..') || path.isAbsolute(relPre)) {
    return { ok: false, status: 403 };
  }

  return { ok: true, candidate };
}

function isConfinedStaticTarget(realTarget, uiRootReal) {
  const relReal = path.relative(uiRootReal, realTarget);
  return !(
    relReal.startsWith('..') ||
    path.isAbsolute(relReal) ||
    (realTarget !== uiRootReal && !realTarget.startsWith(uiRootReal + path.sep))
  );
}

function finalizeStaticAssetTarget(realTarget, stat) {
  if (!stat.isFile()) {
    return { ok: false, status: 404 };
  }

  const ext = path.extname(realTarget).toLowerCase();
  if (!Object.hasOwn(MIME_TYPES, ext)) {
    return { ok: false, status: 403 };
  }

  return { ok: true, filePath: realTarget, ext };
}

/**
 * Resolves a static asset path inside uiRootReal with strict path.relative + path.sep jail.
 *
 * @param {string} rawPathname
 * @param {string} uiRootReal
 * @returns {{ ok: true, filePath: string, ext: string } | { ok: false, status: number }}
 */
export function resolveStaticAssetPath(rawPathname, uiRootReal) {
  const pre = prepareStaticAssetCandidate(rawPathname, uiRootReal);
  if (!pre.ok) return pre;

  let realTarget;
  try {
    realTarget = (fs.realpathSync.native || fs.realpathSync)(pre.candidate);
  } catch {
    return { ok: false, status: 404 };
  }

  if (!isConfinedStaticTarget(realTarget, uiRootReal)) {
    return { ok: false, status: 403 };
  }

  let stat;
  try {
    stat = fs.statSync(realTarget);
  } catch {
    return { ok: false, status: 404 };
  }

  return finalizeStaticAssetTarget(realTarget, stat);
}

async function resolveStaticAssetPathAsync(rawPathname, uiRootReal) {
  const pre = prepareStaticAssetCandidate(rawPathname, uiRootReal);
  if (!pre.ok) return pre;

  let realTarget;
  try {
    realTarget = await fs.promises.realpath(pre.candidate);
  } catch {
    return { ok: false, status: 404 };
  }

  if (!isConfinedStaticTarget(realTarget, uiRootReal)) {
    return { ok: false, status: 403 };
  }

  let stat;
  try {
    stat = await fs.promises.stat(realTarget);
  } catch {
    return { ok: false, status: 404 };
  }

  return finalizeStaticAssetTarget(realTarget, stat);
}

/**
 * Creates the hardened Sidecar HTTP server (injectable for unit/security/integration tests).
 *
 * @param {{
 *   token: string,
 *   service: ReturnType<typeof createStatusbarService>,
 *   uiRootDir?: string,
 *   frameAncestors?: string,
 *   port?: number,
 *   enableStaticUi?: boolean,
 *   hostLease?: Record<string, unknown> | null,
 *   onLeaseMismatch?: (() => Promise<Record<string, unknown> | null> | Record<string, unknown> | null) | null,
 *   leaseMismatchCooldownMs?: number,
 * }} options
 * @returns {{
 *   server: import('node:http').Server,
 *   setHostLease: (nextLease: Record<string, unknown> | null) => void,
 *   listen: () => Promise<{ port: number, url: string }>,
 *   close: () => Promise<void>,
 * }}
 */
export function createSidecarServer({
  token,
  service,
  uiRootDir,
  frameAncestors = DEFAULT_FRAME_ANCESTORS,
  port = 0,
  enableStaticUi = true,
  hostLease = null,
  onLeaseMismatch = null,
  leaseMismatchCooldownMs = DEFAULT_LEASE_MISMATCH_COOLDOWN_MS,
}) {
  // Fail-Closed token length & control-char check
  if (!isValidSidecarToken(token)) {
    throw new Error(
      `ANTIGRAVITY_SIDECAR_UI_TOKEN is shorter than ${MIN_TOKEN_LENGTH} non-whitespace characters or contains control characters (Fail-Closed).`,
    );
  }

  const expectedTokenDigest = sha256Buffer(token);
  let activeLease = normalizeHostLeaseState(hostLease);
  const mismatchCooldownMs =
    Number.isFinite(leaseMismatchCooldownMs) && leaseMismatchCooldownMs >= 0
      ? leaseMismatchCooldownMs
      : DEFAULT_LEASE_MISMATCH_COOLDOWN_MS;
  let mismatchWindowStart = 0;
  let mismatchCallsInWindow = 0;
  let lastMismatchHeaderDigest = '';
  let leaseMismatchFlight = null;

  function resetMismatchThrottle() {
    mismatchWindowStart = 0;
    mismatchCallsInWindow = 0;
    lastMismatchHeaderDigest = '';
  }

  function computeBrokerHeaderFingerprint(headers) {
    const parts = [
      typeof headers['x-addon-host-plugin'] === 'string' ? headers['x-addon-host-plugin'].slice(0, 128) : '',
      typeof headers['x-addon-host-port-target'] === 'string' ? headers['x-addon-host-port-target'].slice(0, 128) : '',
      typeof headers['x-addon-host-lease-id'] === 'string' ? headers['x-addon-host-lease-id'].slice(0, 128) : '',
      typeof headers['x-addon-host-lease-token'] === 'string' ? headers['x-addon-host-lease-token'].slice(0, 256) : '',
    ];
    return crypto.hash('sha256', parts.join('|'), 'hex');
  }

  async function refreshLeaseOnMismatch(headers) {
    if (typeof onLeaseMismatch !== 'function') return activeLease;
    if (leaseMismatchFlight) {
      return await leaseMismatchFlight;
    }
    const now = Date.now();
    const headerDigest = computeBrokerHeaderFingerprint(headers);
    const inWindow = mismatchCooldownMs > 0 && now - mismatchWindowStart < mismatchCooldownMs;
    if (inWindow) {
      if (
        headerDigest === lastMismatchHeaderDigest ||
        mismatchCallsInWindow >= MAX_MISMATCH_REFRESHES_PER_WINDOW
      ) {
        return activeLease;
      }
      mismatchCallsInWindow += 1;
    } else {
      mismatchWindowStart = now;
      mismatchCallsInWindow = 1;
    }
    lastMismatchHeaderDigest = headerDigest;
    const flight = Promise.resolve()
      .then(() => onLeaseMismatch())
      .then((raw) => {
        const refreshed = normalizeHostLeaseState(raw);
        activeLease = refreshed;
        return refreshed;
      })
      .catch((mismatchErr) => {
        process.stderr.write(
          `[statusbar-sidecar] lease mismatch refresh warning: ${mismatchErr?.message || String(mismatchErr)}\n`,
        );
        return activeLease;
      })
      .finally(() => {
        if (leaseMismatchFlight === flight) {
          leaseMismatchFlight = null;
        }
      });
    leaseMismatchFlight = flight;
    return await flight;
  }
  const defaultUiDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../ui');
  const uiRootReal = (fs.realpathSync.native || fs.realpathSync)(uiRootDir || defaultUiDir);
  const bridgeScriptBuf = Buffer.from(renderUiBridgeScript(), 'utf8');

  // Intentional omission of X-Frame-Options: embedding is constrained by CSP frame-ancestors below
  // so VS Code/Antigravity webview origins can frame the standalone UI while blocking other origins.
  const cspHeader = [
    "default-src 'none'",
    "script-src 'self'",
    "style-src 'self'",
    "connect-src 'self'",
    "img-src 'self' data:",
    "font-src 'self'",
    "base-uri 'none'",
    "form-action 'none'",
    "object-src 'none'",
    `frame-ancestors ${frameAncestors}`,
  ].join('; ');

  let boundPort = port;

  function applySecurityHeaders(res) {
    res.setHeader('content-security-policy', cspHeader);
    res.setHeader('referrer-policy', 'no-referrer');
    res.setHeader('cache-control', 'no-store');
    res.setHeader('x-content-type-options', 'nosniff');
  }

  function sendJson(res, status, payload, extraHeaders = {}) {
    applySecurityHeaders(res);
    const body = Buffer.from(JSON.stringify(payload), 'utf8');
    res.writeHead(status, {
      'content-type': 'application/json; charset=utf-8',
      'content-length': String(body.length),
      ...extraHeaders,
    });
    res.end(body);
  }

  async function handleApiRequest(req, res, pathname) {
    const rawOrigin = typeof req.headers.origin === 'string' ? req.headers.origin.trim() : '';
    const originAllowed = isAllowedLoopbackOrigin(rawOrigin);

    // Loopback-only CORS preflight for cross-port Antigravity desktop renderer
    if (req.method === 'OPTIONS') {
      if (!originAllowed) {
        sendJson(res, 403, {
          error: { code: SIDECAR_ERROR_CODE.FORBIDDEN_ORIGIN, message: 'Invalid or missing Origin header.' },
        });
        return;
      }
      applySecurityHeaders(res);
      res.writeHead(204, {
        'access-control-allow-origin': rawOrigin,
        vary: 'Origin',
        'access-control-allow-methods': 'POST, OPTIONS',
        'access-control-allow-headers': 'content-type, x-statusbar-token',
        'access-control-allow-private-network': 'true',
        'access-control-max-age': '600',
      });
      res.end();
      return;
    }

    // Non-POST on /api/* -> 405 Method Not Allowed, ZERO CORS headers
    if (req.method !== 'POST') {
      sendJson(
        res,
        405,
        { error: { code: SIDECAR_ERROR_CODE.METHOD_NOT_ALLOWED, message: 'API endpoints require POST.' } },
        { allow: 'POST, OPTIONS' },
      );
      return;
    }

    // Strict loopback Origin check (missing or 'null' or foreign -> 403, ZERO CORS headers)
    if (!originAllowed) {
      sendJson(res, 403, {
        error: { code: SIDECAR_ERROR_CODE.FORBIDDEN_ORIGIN, message: 'Invalid or missing Origin header.' },
      });
      return;
    }

    const corsHeaders = {
      'access-control-allow-origin': rawOrigin,
      vary: 'Origin',
    };

    // Extenra v5.0.0+ host-brokered loopback lease authentication (strict Fail-Closed primary auth)
    if (req.headers['x-addon-host-broker'] === '1') {
      let leaseOk = activeLease !== null && verifyBrokerLeaseHeaders(req.headers, activeLease);
      const rawPluginHeader = typeof req.headers['x-addon-host-plugin'] === 'string' ? req.headers['x-addon-host-plugin'].trim() : '';
      const rawTargetHeader = typeof req.headers['x-addon-host-port-target'] === 'string' ? req.headers['x-addon-host-port-target'].trim() : '';
      const isStructurallyEligibleLeaseProbe =
        rawPluginHeader.length > 0 &&
        rawTargetHeader.length > 0 &&
        (activeLease === null || (rawPluginHeader === activeLease.pluginId && rawTargetHeader === activeLease.target)) &&
        typeof req.headers['x-addon-host-lease-id'] === 'string' &&
        req.headers['x-addon-host-lease-id'].trim().length >= 8 &&
        !/[\x00-\x1f\x7f]/.test(req.headers['x-addon-host-lease-id']) &&
        typeof req.headers['x-addon-host-lease-token'] === 'string' &&
        isValidSidecarToken(req.headers['x-addon-host-lease-token']);

      if (!leaseOk && isStructurallyEligibleLeaseProbe && typeof onLeaseMismatch === 'function') {
        const refreshed = await refreshLeaseOnMismatch(req.headers);
        if (refreshed) {
          leaseOk = verifyBrokerLeaseHeaders(req.headers, refreshed);
        }
      }
      if (!leaseOk) {
        sendJson(
          res,
          403,
          { error: { code: SIDECAR_ERROR_CODE.FORBIDDEN_LEASE, message: 'Invalid host port lease credentials.' } },
          corsHeaders,
        );
        return;
      }
      resetMismatchThrottle();
    } else {
      // Standalone / non-broker local API calls require SHA-256 32-byte timingSafeEqual token validation
      const suppliedToken = req.headers['x-statusbar-token'];
      if (!timingSafeTokenMatch(expectedTokenDigest, suppliedToken)) {
        sendJson(
          res,
          401,
          { error: { code: SIDECAR_ERROR_CODE.UNAUTHORIZED, message: 'Invalid authentication token.' } },
          corsHeaders,
        );
        return;
      }
    }

    let body;
    try {
      body = await readJsonBody(req, MAX_BODY_BYTES);
    } catch (err) {
      const status = err.httpStatus || 400;
      // Close keep-alive connection on 413 after pausing unread oversized payload
      const extraHeaders = status === 413 ? { ...corsHeaders, connection: 'close' } : corsHeaders;
      sendJson(
        res,
        status,
        { error: { code: err.code || SIDECAR_ERROR_CODE.BAD_REQUEST, message: err.message } },
        extraHeaders,
      );
      return;
    }

    try {
      if (pathname === SIDECAR_API_PATH.SESSIONS) {
        const result = await service.listSessions();
        sendJson(res, 200, result, corsHeaders);
        return;
      }
      if (pathname === SIDECAR_API_PATH.SNAPSHOT) {
        const result = await service.getSessionSnapshot(body.sessionId, {
          selectedModelName: body.selectedModelName,
        });
        sendJson(res, 200, result, corsHeaders);
        return;
      }
      if (pathname === SIDECAR_API_PATH.QUOTA) {
        const result = await service.getQuotaSummary(
          body && body.forceRefresh === true ? { forceRefresh: true } : undefined,
        );
        sendJson(res, 200, result, corsHeaders);
        return;
      }
      if (pathname === SIDECAR_API_PATH.SETTINGS_GET) {
        const result = await service.getSettings();
        sendJson(res, 200, result, corsHeaders);
        return;
      }
      if (pathname === SIDECAR_API_PATH.SETTINGS_UPDATE) {
        const result = await service.updateSettings(body);
        sendJson(res, 200, result, corsHeaders);
        return;
      }
      if (pathname === SIDECAR_API_PATH.COMPACT) {
        const result = await service.requestCompaction(body.sessionId);
        sendJson(res, 200, result, corsHeaders);
        return;
      }
      if (pathname === SIDECAR_API_PATH.COMMAND) {
        const result = await service.runCustomCommand(body.sessionId, body.command);
        sendJson(res, 200, result, corsHeaders);
        return;
      }
      if (pathname === SIDECAR_API_PATH.ADDONS_UPSERT) {
        const result = await service.upsertAddon(body);
        sendJson(res, 200, result, corsHeaders);
        return;
      }
      if (pathname === SIDECAR_API_PATH.ADDONS_TOGGLE) {
        const result = await service.setAddonEnabled(
          body.id,
          Boolean(body.enabled),
          Boolean(body.runtime),
        );
        sendJson(res, 200, result, corsHeaders);
        return;
      }
      if (pathname === SIDECAR_API_PATH.ADDONS_REMOVE) {
        const result = await service.removeAddon(body.id);
        sendJson(res, 200, result, corsHeaders);
        return;
      }
      sendJson(
        res,
        404,
        { error: { code: SIDECAR_ERROR_CODE.NOT_FOUND, message: `Unknown API endpoint: ${pathname}` } },
        corsHeaders,
      );
    } catch (err) {
      if (err instanceof DomainError) {
        sendJson(
          res,
          err.httpStatus,
          { error: { code: err.code, message: err.message, details: err.details } },
          corsHeaders,
        );
        return;
      }
      sendJson(
        res,
        500,
        { error: { code: SIDECAR_ERROR_CODE.INTERNAL_ERROR, message: 'Internal server error.' } },
        corsHeaders,
      );
    }
  }

  async function handleStaticRequest(req, res, pathname) {
    if (!enableStaticUi) {
      sendJson(res, 404, {
        error: { code: SIDECAR_ERROR_CODE.STATIC_UI_DISABLED, message: 'Static web UI is disabled in headless mode.' },
      });
      return;
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      sendJson(
        res,
        405,
        { error: { code: SIDECAR_ERROR_CODE.METHOD_NOT_ALLOWED, message: 'Static assets require GET.' } },
        { allow: 'GET, HEAD' },
      );
      return;
    }

    if (pathname === '/bridge.js') {
      applySecurityHeaders(res);
      res.writeHead(200, {
        'content-type': 'text/javascript; charset=utf-8',
        'content-length': String(bridgeScriptBuf.length),
      });
      if (req.method === 'HEAD') res.end();
      else res.end(bridgeScriptBuf);
      return;
    }

    const resolved = await resolveStaticAssetPathAsync(pathname, uiRootReal);
    if (!resolved.ok) {
      sendJson(res, resolved.status, {
        error: { code: SIDECAR_ERROR_CODE.STATIC_ERROR, message: 'Asset unavailable.' },
      });
      return;
    }

    let content;
    try {
      // Guard async readFile against race deletion/permission errors without blocking the event loop
      content = await fs.promises.readFile(resolved.filePath);
    } catch (readErr) {
      process.stderr.write(
        `[statusbar-sidecar] static asset read warning: ${readErr?.message || String(readErr)}\n`,
      );
      sendJson(res, 404, {
        error: { code: SIDECAR_ERROR_CODE.STATIC_ERROR, message: 'Asset unavailable.' },
      });
      return;
    }
    applySecurityHeaders(res);
    res.writeHead(200, {
      'content-type': MIME_TYPES[resolved.ext],
      'content-length': String(content.length),
    });
    if (req.method === 'HEAD') res.end();
    else res.end(content);
  }

  const server = http.createServer((req, res) => {
    // Strict loopback Host + exact boundPort validation on both static GET and API POST
    if (!isAllowedLoopbackHostHeader(req.headers.host, boundPort)) {
      sendJson(res, 403, {
        error: { code: SIDECAR_ERROR_CODE.FORBIDDEN_HOST, message: 'Invalid Host header.' },
      });
      return;
    }

    const rawUrl = req.url || '/';
    if (rawUrl.includes('\0')) {
      sendJson(res, 400, {
        error: { code: SIDECAR_ERROR_CODE.BAD_REQUEST, message: 'Invalid request URL.' },
      });
      return;
    }

    const parsedUrl = URL.parse(rawUrl, `http://127.0.0.1:${boundPort}`);
    if (!parsedUrl) {
      sendJson(res, 400, {
        error: { code: SIDECAR_ERROR_CODE.BAD_REQUEST, message: 'Malformed request URL.' },
      });
      return;
    }
    const { pathname } = parsedUrl;

    if (pathname === '/api' || pathname.startsWith('/api/')) {
      handleApiRequest(req, res, pathname).catch((err) => {
        process.stderr.write(
          `[statusbar-sidecar] unhandled API request error (${pathname}): ${err?.message || String(err)}\n`,
        );
        if (!res.headersSent) {
          sendJson(res, 500, {
            error: { code: SIDECAR_ERROR_CODE.INTERNAL_ERROR, message: 'Unhandled error.' },
          });
        }
      });
      return;
    }

    handleStaticRequest(req, res, pathname).catch((err) => {
      process.stderr.write(
        `[statusbar-sidecar] unhandled static request error (${pathname}): ${err?.message || String(err)}\n`,
      );
      if (!res.headersSent) {
        sendJson(res, 500, {
          error: { code: SIDECAR_ERROR_CODE.INTERNAL_ERROR, message: 'Unhandled error.' },
        });
      }
    });
  });

  return {
    server,
    setHostLease(nextLease) {
      activeLease = normalizeHostLeaseState(nextLease);
      resetMismatchThrottle();
    },
    listen() {
      return new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(port, '127.0.0.1', () => {
          server.removeListener('error', reject);
          const addr = server.address();
          boundPort = typeof addr === 'object' && addr ? addr.port : port;
          resolve({ port: boundPort, url: `http://127.0.0.1:${boundPort}` });
        });
      });
    },
    close() {
      return new Promise((resolve) => {
        server.close(() => resolve());
      });
    },
  };
}

export const DEFAULT_SIDECAR_PORT = 18910;

async function closeServerCleanly(sidecarInstance) {
  if (!sidecarInstance) return;
  if (typeof sidecarInstance.server?.closeAllConnections === 'function') {
    sidecarInstance.server.closeAllConnections();
  }
  await sidecarInstance.close();
}

/**
 * Resolves an explicit `STATUSBAR_SIDECAR_PORT` override if present and valid; returns `null`
 * when no explicit override is set (allowing Extenra v3.9.0+ host-owned port lease resolution).
 *
 * @param {Record<string, string | undefined>} [env=process.env]
 * @returns {number | null}
 */
export function resolveExplicitSidecarPort(env = process.env) {
  const raw = env?.STATUSBAR_SIDECAR_PORT ?? '';
  const trimmed = String(raw).trim();
  if (!trimmed) return null;
  if (trimmed === '0') return 0;
  if (!/^\d+$/.test(trimmed)) return null;
  const parsed = Number(trimmed);
  if (!Number.isInteger(parsed) || parsed < 1024 || parsed > 65535) return null;
  return parsed;
}

/**
 * Resolves the preferred Sidecar loopback port from `STATUSBAR_SIDECAR_PORT`, falling back
 * to `DEFAULT_SIDECAR_PORT` (`18910`).
 *
 * @param {Record<string, string | undefined>} [env=process.env]
 * @returns {number}
 */
export function resolvePreferredSidecarPort(env = process.env) {
  const explicit = resolveExplicitSidecarPort(env);
  return explicit === null ? DEFAULT_SIDECAR_PORT : explicit;
}

async function bindInitialSidecarServer(makeServer, targetPort, initialLease) {
  let sidecar = makeServer(targetPort, initialLease);
  try {
    const info = await sidecar.listen();
    return { sidecar, info, lease: initialLease };
  } catch (listenErr) {
    if (targetPort > 0 && listenErr?.code === 'EADDRINUSE') {
      process.stderr.write(
        `[statusbar-sidecar] preferred port ${targetPort} in use; falling back to ephemeral loopback port\n`,
      );
      sidecar = makeServer(0, null);
      const info = await sidecar.listen();
      return { sidecar, info, lease: null };
    }
    throw listenErr;
  }
}

function createHostLeaseReconciler({
  hostDataDir,
  instanceId,
  readLeaseFn,
  statLeaseFn,
  makeServer,
  getState,
  setState,
  getPublisher,
  isShuttingDown,
  checkSuperseded = null,
  initialFingerprint,
}) {
  let lastFingerprint = initialFingerprint;
  let inFlight = false;

  async function rebindToLease(nextLease) {
    const nextSidecar = makeServer(nextLease.port, nextLease);
    let nextInfo;
    try {
      nextInfo = await nextSidecar.listen();
    } catch (rebindErr) {
      lastFingerprint = null;
      process.stderr.write(
        `[statusbar-sidecar] host port lease rebind warning (port ${nextLease.port}): ${rebindErr?.message || String(rebindErr)}\n`,
      );
      return false;
    }
    if (
      isShuttingDown() ||
      (typeof checkSuperseded === 'function' && (await checkSuperseded({ awaitStop: true })))
    ) {
      await closeServerCleanly(nextSidecar);
      return false;
    }
    const pub = getPublisher();
    if (pub && !isShuttingDown()) {
      try {
        await pub.publish({ baseUrl: nextInfo.url, instanceId, onlyIfOwner: true });
      } catch (pubErr) {
        if (pubErr?.code === COMMON_ERROR_CODE.SIDECAR_SUPERSEDED) {
          await closeServerCleanly(nextSidecar);
          if (typeof checkSuperseded === 'function') {
            await checkSuperseded({ awaitStop: true });
          }
          return false;
        }
        process.stderr.write(
          `[statusbar-sidecar] settingsBridge runtime publish warning: ${pubErr?.message || String(pubErr)}\n`,
        );
      }
    }
    if (
      isShuttingDown() ||
      (typeof checkSuperseded === 'function' && (await checkSuperseded({ awaitStop: true })))
    ) {
      await closeServerCleanly(nextSidecar);
      return false;
    }
    const prevSidecar = getState().sidecar;
    setState({
      sidecar: nextSidecar,
      port: nextInfo.port,
      url: nextInfo.url,
      lease: nextLease,
    });
    await closeServerCleanly(prevSidecar);
    return true;
  }

  return async function reconcileHostLease({ force = false } = {}) {
    if (isShuttingDown() || inFlight) return false;
    inFlight = true;
    try {
      if (typeof checkSuperseded === 'function' && (await checkSuperseded({ awaitStop: true }))) {
        return false;
      }
      const fp = await Promise.resolve(statLeaseFn({ hostDataDir }));
      if (isShuttingDown()) return false;
      if (!force && fp === lastFingerprint) return false;
      lastFingerprint = fp;
      const nextLease = await Promise.resolve(readLeaseFn({ hostDataDir }));
      if (isShuttingDown()) return false;
      if (typeof checkSuperseded === 'function' && (await checkSuperseded({ awaitStop: true }))) {
        return false;
      }
      const cur = getState();
      if (!nextLease) {
        if (cur.lease) {
          cur.sidecar.setHostLease(null);
          setState({ ...cur, lease: null });
        }
        return false;
      }
      if (nextLease.port === cur.port) {
        if (
          !cur.lease ||
          cur.lease.leaseId !== nextLease.leaseId ||
          cur.lease.leaseToken !== nextLease.leaseToken
        ) {
          cur.sidecar.setHostLease(nextLease);
          setState({ ...cur, lease: nextLease });
          return true;
        }
        return false;
      }
      return await rebindToLease(nextLease);
    } finally {
      inFlight = false;
    }
  };
}

/**
 * Production sidecar entrypoint invoked by `sidecars/statusbar/main.mjs`.
 * Enforces the Node.js `>= 24.0.0` minimum runtime guard before opening sockets or files.
 *
 * @param {Record<string, string | undefined>} [env=process.env]
 * @param {Record<string, unknown> & { nodeVersion?: string }} [deps={}]
 * @returns {Promise<{
 *   sidecar: ReturnType<typeof createSidecarServer>,
 *   port: number,
 *   url: string,
 *   getActiveLease: () => Record<string, unknown> | null,
 *   reconcileHostLease: (opts?: { force?: boolean }) => Promise<boolean>,
 *   shutdown: (exitCode?: number) => Promise<void>,
 *   stop: () => Promise<void>,
 * }>}
 */
export async function startSidecar(env = process.env, deps = {}) {
  assertSupportedNodeVersion(deps.nodeVersion);
  const rawToken = env.ANTIGRAVITY_SIDECAR_UI_TOKEN;
  let token;
  if (typeof rawToken === 'string' && rawToken.length > 0) {
    if (!isValidSidecarToken(rawToken)) {
      throw new Error(
        `ANTIGRAVITY_SIDECAR_UI_TOKEN is shorter than ${MIN_TOKEN_LENGTH} non-whitespace characters or contains control characters.`,
      );
    }
    token = rawToken;
  } else {
    // Headless mode (has_web_ui: false): mint a 256-bit per-process cryptographic token for standalone local API auth.
    token = crypto.randomBytes(32).toString('hex');
  }
  const instanceId = createSidecarInstanceId();

  const hostDataDir =
    env.ANTIGRAVITY_ADDON_HOST_DATA_DIR ||
    path.join(os.homedir(), '.gemini', 'antigravity');

  const dataDir =
    env.ANTIGRAVITY_PLUGIN_DATA_DIR ||
    path.join(os.homedir(), '.gemini', 'config', 'plugins', 'antigravity-statusbar', 'data');

  const lsTransport = createLsTransport({
    lsAddress: env.ANTIGRAVITY_LS_ADDRESS || '',
    csrfToken: env.ANTIGRAVITY_CSRF_TOKEN || env.ANTIGRAVITY_LS_CSRF_TOKEN || '',
  });

  const telemetryPort = createAntigravityTelemetryAdapter(lsTransport, {
    trajectoriesCacheTtlMs: 1_200,
    idleTelemetryCacheTtlMs: 5_000,
  });
  const compactionPort = createAntigravityCompactionAdapter({
    lsTransport,
    agentApiExePath: env.ANTIGRAVITY_AGENTAPI_EXE || null,
    resolveCascadeConfig: (sessionId) => telemetryPort.getCascadeConfig(sessionId),
  });
  const settingsPort = createJsonSettingsStore({ dataDir });

  const service = createStatusbarService({
    telemetryPort,
    compactionPort,
    settingsPort,
  });

  const enableStaticUi = env.STATUSBAR_ENABLE_STATIC_UI === '1';
  const frameAncestors = env.STATUSBAR_FRAME_ANCESTORS || DEFAULT_FRAME_ANCESTORS;
  const readLeaseFn =
    typeof deps.readHostPortLease === 'function' ? deps.readHostPortLease : readHostPortLeaseAsync;
  const statLeaseFn =
    typeof deps.statHostPortLeaseFingerprint === 'function'
      ? deps.statHostPortLeaseFingerprint
      : statHostPortLeaseFingerprintAsync;

  const explicitEnvPort = resolveExplicitSidecarPort(env);
  const initialFingerprint =
    explicitEnvPort === null ? await Promise.resolve(statLeaseFn({ hostDataDir })) : null;
  const initialLease =
    explicitEnvPort === null ? await Promise.resolve(readLeaseFn({ hostDataDir })) : null;
  const preferredPort = explicitEnvPort ?? initialLease?.port ?? DEFAULT_SIDECAR_PORT;

  const runtimeState = {
    sidecar: null,
    port: 0,
    url: '',
    lease: null,
  };
  let lastMismatchDiskFp = initialFingerprint;
  let rendererPublisher = null;
  let rendererCleanedUp = false;
  let shuttingDown = false;
  let supersededTriggered = false;
  let stdinWatched = false;
  let stopFn = null;
  let shutdownFn = null;

  let sweepInFlight = false;
  let leaseSyncTimer = null;
  let sweepTimer = null;
  const exitFn = typeof deps.exitFn === 'function' ? deps.exitFn : (code) => process.exit(code);

  const isPipedStdin = () => {
    if (!process.stdin || typeof process.stdin.on !== 'function' || process.stdin.isTTY) {
      return false;
    }
    if (process.stdin.constructor?.name === 'Socket') {
      return true;
    }
    try {
      const st = fs.fstatSync(0);
      return Boolean(st && (st.isFIFO() || st.isSocket()));
    } catch (stdinErr) {
      if (stdinErr?.code !== FS_ERROR_CODE.EINVAL && stdinErr?.code !== 'EBADF') {
        process.stderr.write(
          `[statusbar-sidecar] stdin fstat warning: ${stdinErr?.message || String(stdinErr)}\n`,
        );
      }
      return false;
    }
  };

  const cleanupResources = async () => {
    if (sweepTimer) clearInterval(sweepTimer);
    if (leaseSyncTimer) clearInterval(leaseSyncTimer);
    process.removeListener('SIGTERM', onSigTerm);
    process.removeListener('SIGINT', onSigInt);
    process.removeListener('SIGBREAK', onSigBreak);
    if (stdinWatched && process.stdin && typeof process.stdin.removeListener === 'function') {
      process.stdin.removeListener('end', onStdinClose);
      process.stdin.removeListener('close', onStdinClose);
      if (typeof process.stdin.pause === 'function') process.stdin.pause();
      if (typeof process.stdin.unref === 'function') process.stdin.unref();
      stdinWatched = false;
    }
    if (rendererPublisher && !rendererCleanedUp) {
      try {
        await rendererPublisher.teardown();
        rendererCleanedUp = true;
      } catch (teardownErr) {
        process.stderr.write(
          `[statusbar-sidecar] settingsBridge teardown warning: ${teardownErr?.message || String(teardownErr)}\n`,
        );
      }
    }
    if (!rendererPublisher || rendererCleanedUp) {
      process.removeListener('uncaughtException', onUncaught);
      process.removeListener('exit', onExit);
    }
    await compactionPort.dispose();
    if (typeof lsTransport.dispose === 'function') {
      lsTransport.dispose();
    }
    await closeServerCleanly(runtimeState.sidecar);
  };

  const stop = async () => {
    if (shuttingDown) return;
    shuttingDown = true;
    await cleanupResources();
  };

  const shutdown = async (exitCode = 0) => {
    if (shuttingDown) return;
    shuttingDown = true;
    await cleanupResources();
    exitFn(typeof exitCode === 'number' ? exitCode : 0);
  };
  stopFn = stop;
  shutdownFn = shutdown;

  const onSigTerm = () => {
    void shutdown(0);
  };
  const onSigInt = () => {
    void shutdown(0);
  };
  const onSigBreak = () => {
    void shutdown(0);
  };
  const onStdinClose = () => {
    void shutdown(0);
  };
  const onUncaught = (err) => {
    process.stderr.write(`[statusbar-sidecar] uncaughtException: ${err?.stack || err?.message || String(err)}\n`);
    if (rendererPublisher && !rendererCleanedUp && typeof rendererPublisher.teardownSync === 'function') {
      try {
        rendererPublisher.teardownSync();
        rendererCleanedUp = true;
      } catch (teardownErr) {
        process.stderr.write(
          `[statusbar-sidecar] uncaughtException teardownSync warning: ${teardownErr?.message || String(teardownErr)}\n`,
        );
      }
    }
    compactionPort.disposeSync();
    process.exit(1);
  };
  const onExit = () => {
    if (rendererPublisher && !rendererCleanedUp && typeof rendererPublisher.teardownSync === 'function') {
      try {
        rendererPublisher.teardownSync();
        rendererCleanedUp = true;
      } catch (teardownErr) {
        process.stderr.write(
          `[statusbar-sidecar] exit teardownSync warning: ${teardownErr?.message || String(teardownErr)}\n`,
        );
      }
    }
    compactionPort.disposeSync();
  };

  async function runSupersededYield({ awaitStop = true } = {}) {
    const runYield = async () => {
      try {
        if (typeof deps.onSuperseded === 'function') {
          if (typeof stopFn === 'function') await stopFn();
          await Promise.resolve(deps.onSuperseded());
        } else if (typeof shutdownFn === 'function') {
          await shutdownFn(0);
        }
      } catch (yieldErr) {
        process.stderr.write(
          `[statusbar-sidecar] superseded shutdown error: ${yieldErr?.message || String(yieldErr)}\n`,
        );
      }
    };
    if (awaitStop) {
      await runYield();
    } else {
      setImmediate(() => {
        void runYield();
      });
    }
  }

  const OWNERSHIP_SECURITY_ERRORS = new Set([
    COMMON_ERROR_CODE.SYMLINK_FORBIDDEN,
    COMMON_ERROR_CODE.RESERVED_SETTINGS_BRIDGE_FILE,
    COMMON_ERROR_CODE.SETTINGS_BRIDGE_ESCAPES_HOST_DATA_DIR,
    COMMON_ERROR_CODE.INVALID_SETTINGS_BRIDGE_FILE,
    COMMON_ERROR_CODE.INVALID_HOST_DATA_DIR,
    FS_ERROR_CODE.ENOTDIR,
    FS_ERROR_CODE.PATH_TOO_DEEP,
  ]);

  async function checkSuperseded({ awaitStop = true } = {}) {
    if (shuttingDown || supersededTriggered) return true;
    if (!rendererPublisher || typeof rendererPublisher.isSuperseded !== 'function') {
      return false;
    }
    let superseded = false;
    try {
      superseded = Boolean(await rendererPublisher.isSuperseded());
    } catch (checkErr) {
      process.stderr.write(
        `[statusbar-sidecar] superseded ownership check warning: ${checkErr?.message || String(checkErr)}\n`,
      );
      const errMsg = checkErr?.code || checkErr?.message || '';
      if (OWNERSHIP_SECURITY_ERRORS.has(errMsg)) {
        supersededTriggered = true;
        await runSupersededYield({ awaitStop });
        return true;
      }
      return false;
    }
    if (!superseded) return false;
    supersededTriggered = true;
    process.stderr.write(
      '[statusbar-sidecar] superseded by a newer live sidecar instance; releasing port and shutting down\n',
    );
    await runSupersededYield({ awaitStop });
    return true;
  }

  // Arm signal, exit, and uncaughtException handlers strictly BEFORE binding port or publishing runtime metadata
  process.once('SIGTERM', onSigTerm);
  process.once('SIGINT', onSigInt);
  process.once('SIGBREAK', onSigBreak);
  if (deps.watchStdin !== false && isPipedStdin()) {
    stdinWatched = true;
    process.stdin.once('end', onStdinClose);
    process.stdin.once('close', onStdinClose);
    if (typeof process.stdin.resume === 'function') process.stdin.resume();
    if (typeof process.stdin.unref === 'function') process.stdin.unref();
  }
  process.once('uncaughtException', onUncaught);
  process.once('exit', onExit);

  const makeServer = (targetPort, hostLease) =>
    createSidecarServer({
      token,
      service,
      frameAncestors,
      port: targetPort,
      enableStaticUi,
      hostLease,
      onLeaseMismatch: async () => {
        if (await checkSuperseded({ awaitStop: false })) {
          runtimeState.lease = null;
          return null;
        }
        const fp = await Promise.resolve(statLeaseFn({ hostDataDir }));
        if (fp === null) {
          lastMismatchDiskFp = null;
          runtimeState.lease = null;
          return null;
        }
        if (fp === lastMismatchDiskFp && runtimeState.lease && runtimeState.lease.port === runtimeState.port) {
          return runtimeState.lease;
        }
        lastMismatchDiskFp = fp;
        const latest = await Promise.resolve(readLeaseFn({ hostDataDir }));
        if (latest && latest.port === runtimeState.port) {
          runtimeState.lease = latest;
          return latest;
        }
        runtimeState.lease = null;
        return null;
      },
    });

  const initialBind = await bindInitialSidecarServer(makeServer, preferredPort, initialLease);
  runtimeState.sidecar = initialBind.sidecar;
  runtimeState.port = initialBind.info.port;
  runtimeState.url = initialBind.info.url;
  runtimeState.lease = initialBind.lease;
  if (shuttingDown) {
    try {
      await runtimeState.sidecar.close();
    } catch (lateCloseErr) {
      process.stderr.write(
        `[statusbar-sidecar] late shutdown server close warning: ${lateCloseErr?.message || String(lateCloseErr)}\n`,
      );
    }
  }

  // v6.0.0 (trusted, settingsBridge.rejectSecrets: true default-deny): Publish secret-free Desktop loopback discovery metadata
  // (`HOST_DATA_DIR/antigravity-statusbar-runtime.json`) so `runtime/renderer/` stays 100% immutable.
  const addonPublishDisabled = env.STATUSBAR_DISABLE_ADDON_PUBLISH === '1';
  const isProcessAliveFn =
    typeof deps.isProcessAlive === 'function' ? deps.isProcessAlive : isProcessAlive;
  if (!addonPublishDisabled && !shuttingDown) {
    try {
      rendererPublisher = assertRendererPublisherPort(
        deps.rendererPublisher ||
          createSettingsBridgePublisher({
            hostDataDir,
            isProcessAliveFn,
          }),
      );
      await rendererPublisher.publish({ baseUrl: runtimeState.url, instanceId });
    } catch (pubErr) {
      // Non-fatal: Sidecar remains operational even if host data directory is read-only
      process.stderr.write(
        `[statusbar-sidecar] settingsBridge runtime publish warning: ${pubErr?.message || String(pubErr)}\n`,
      );
    }
  }
  if (shuttingDown && rendererPublisher && !rendererCleanedUp) {
    try {
      await rendererPublisher.teardown();
      rendererCleanedUp = true;
    } catch (lateTeardownErr) {
      process.stderr.write(
        `[statusbar-sidecar] late settingsBridge teardown warning: ${lateTeardownErr?.message || String(lateTeardownErr)}\n`,
      );
    }
  }

  // Background active-session sweep protects non-focused RUNNING tabs under global/model limits
  const sweepIntervalMs = Math.max(
    1_000,
    Number(env.STATUSBAR_SWEEP_INTERVAL_MS) || 5_000,
  );

  // Announce readiness strictly AFTER signal handlers and runtime publishing finish.
  if (!shuttingDown) {
    process.stdout.write(
      `${JSON.stringify({
        type: 'sidecar_ready',
        url: `${runtimeState.url}/?token=${encodeURIComponent(token)}`,
        port: runtimeState.port,
      })}\n`,
    );
  }

  const reconcileHostLease =
    explicitEnvPort === null
      ? createHostLeaseReconciler({
          hostDataDir,
          instanceId,
          readLeaseFn,
          statLeaseFn,
          makeServer,
          getState: () => runtimeState,
          setState: (next) => {
            runtimeState.sidecar = next.sidecar;
            runtimeState.port = next.port;
            runtimeState.url = next.url;
            runtimeState.lease = next.lease;
          },
          getPublisher: () => rendererPublisher,
          isShuttingDown: () => shuttingDown,
          checkSuperseded,
          initialFingerprint:
            initialBind.lease !== null && runtimeState.port === initialBind.lease.port
              ? initialFingerprint
              : null,
        })
      : async () => {
          if (shuttingDown) return false;
          return Boolean(await checkSuperseded({ awaitStop: true }));
        };

  if (!shuttingDown) {
    const leaseSyncIntervalMs = Math.max(
      200,
      Number(deps.leaseSyncIntervalMs ?? env.STATUSBAR_LEASE_SYNC_INTERVAL_MS) || 1_000,
    );
    leaseSyncTimer =
      explicitEnvPort === null || rendererPublisher !== null
        ? setInterval(() => {
            void reconcileHostLease().catch((recErr) => {
              process.stderr.write(
                `[statusbar-sidecar] lease reconcile warning: ${recErr?.message || String(recErr)}\n`,
              );
            });
          }, leaseSyncIntervalMs)
        : null;
    if (leaseSyncTimer && typeof leaseSyncTimer.unref === 'function') {
      leaseSyncTimer.unref();
    }

    sweepTimer = setInterval(() => {
      if (shuttingDown || sweepInFlight) return;
      sweepInFlight = true;
      service
        .sweepActiveSessions()
        .catch((sweepErr) => {
          process.stderr.write(
            `[statusbar-sidecar] active session sweep warning: ${sweepErr?.message || String(sweepErr)}\n`,
          );
        })
        .finally(() => {
          sweepInFlight = false;
        });
    }, sweepIntervalMs);
    if (typeof sweepTimer.unref === 'function') {
      sweepTimer.unref();
    }
  }

  return {
    get sidecar() {
      return runtimeState.sidecar;
    },
    get port() {
      return runtimeState.port;
    },
    get url() {
      return runtimeState.url;
    },
    getActiveLease() {
      return runtimeState.lease;
    },
    reconcileHostLease,
    shutdown,
    stop,
  };
}
