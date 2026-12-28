/**
 * Confined, fail-closed reader for Extenra v4.0.0+ host-owned loopback port leases
 * (`<hostDataDir>/port-leases/<pluginId>.json`).
 *
 * Security invariants:
 * - Rejects Windows UNC / mixed-slash / device / DOS-reserved paths (`isUnsafeWindowsOrUncPath`).
 * - Rejects symlinks and NTFS junctions across all ancestors and the lease file itself
 *   (`assertNoSymlinkAncestors` + `lstatSync` + `realpathSync` confinement check).
 * - Enforces strict 64 KiB file size cap and validates schema, pluginId, target, loopback host,
 *   port range (`1024..65535`), canonical `origin`, `leaseId`, and `leaseToken`.
 */

import fs from 'node:fs';
import path from 'node:path';

import {
  assertNoSymlinkAncestors,
  assertNoSymlinkAncestorsAsync,
  isUnsafeWindowsOrUncPath,
  isWindowsReservedDeviceSegment,
} from '../../shared/fs-safety.mjs';
import { COMMON_ERROR_CODE } from './enums.mjs';

export const PORT_LEASES_DIRNAME = 'port-leases';
export const DEFAULT_PLUGIN_ID = 'antigravity-statusbar';
export const DEFAULT_LOOPBACK_TARGET = 'antigravity-sidecar';
export const MAX_LEASE_FILE_BYTES = 64 * 1024;

const PLUGIN_ID_RE = /^[a-z0-9][a-z0-9._-]{1,63}$/;
const TARGET_NAME_RE = /^[a-z0-9][a-z0-9._-]{0,63}$/;
const FORBIDDEN_IDENTIFIERS = new Set(['__proto__', 'constructor', 'prototype']);
const MIN_LEASE_PORT = 1024;
const MAX_LEASE_PORT = 65535;
const MIN_LEASE_ID_LENGTH = 8;
const MIN_LEASE_TOKEN_LENGTH = 16;

function lstatSyncOrNull(targetPath, fsApi) {
  try {
    return fsApi.lstatSync(targetPath);
  } catch (err) {
    if (err && err.code === COMMON_ERROR_CODE.ENOENT) return null;
    throw err;
  }
}

async function lstatAsyncOrNull(targetPath, fspApi) {
  try {
    return await fspApi.lstat(targetPath);
  } catch (err) {
    if (err && err.code === COMMON_ERROR_CODE.ENOENT) return null;
    throw err;
  }
}

function logLeaseReadWarning(scope, err) {
  if (err?.code === COMMON_ERROR_CODE.ENOENT) return;
  process.stderr.write(
    `[port-lease-reader] ${scope} warning: ${err?.code || err?.message || String(err)}\n`,
  );
}

function validateSafeIdentifier(value, pattern, errorCode) {
  if (
    typeof value !== 'string' ||
    !pattern.test(value) ||
    value.includes('..') ||
    FORBIDDEN_IDENTIFIERS.has(value) ||
    isWindowsReservedDeviceSegment(value)
  ) {
    throw new Error(errorCode);
  }
  return value;
}

function getNativeRealpathSync(fsApi) {
  return typeof fsApi?.realpathSync?.native === 'function'
    ? fsApi.realpathSync.native
    : fsApi.realpathSync;
}

/**
 * Resolves and verifies that `<hostDataDir>/port-leases/<pluginId>.json` stays strictly
 * confined inside `hostDataDir` with zero symlink/junction escapes.
 *
 * @param {string} hostDataDir
 * @param {string} [pluginId]
 * @param {typeof fs} [fsApi]
 * @returns {{ exists: false, filePath: string } | { exists: true, filePath: string, mtimeMs: number, ctimeMs: number, size: number, ino: number }}
 */
export function resolveConfinedPortLeaseFile(
  hostDataDir,
  pluginId = DEFAULT_PLUGIN_ID,
  fsApi = fs,
) {
  if (isUnsafeWindowsOrUncPath(hostDataDir)) {
    throw new Error(COMMON_ERROR_CODE.INVALID_HOST_DATA_DIR);
  }
  const safePluginId = validateSafeIdentifier(pluginId, PLUGIN_ID_RE, COMMON_ERROR_CODE.INVALID_PLUGIN_ID);
  const fileName = `${safePluginId}.json`;

  const resolvedBase = path.resolve(hostDataDir);
  if (isUnsafeWindowsOrUncPath(resolvedBase)) {
    throw new Error(COMMON_ERROR_CODE.INVALID_HOST_DATA_DIR);
  }
  assertNoSymlinkAncestors(resolvedBase, fsApi);

  const baseStat = lstatSyncOrNull(resolvedBase, fsApi);
  if (!baseStat) {
    return { exists: false, filePath: path.join(resolvedBase, PORT_LEASES_DIRNAME, fileName) };
  }
  if (baseStat.isSymbolicLink()) throw new Error(COMMON_ERROR_CODE.SYMLINK_FORBIDDEN);
  if (!baseStat.isDirectory()) throw new Error(COMMON_ERROR_CODE.INVALID_HOST_DATA_DIR);

  const realpathSyncFn = getNativeRealpathSync(fsApi);
  const realBase = realpathSyncFn(resolvedBase);
  if (isUnsafeWindowsOrUncPath(realBase)) throw new Error(COMMON_ERROR_CODE.INVALID_HOST_DATA_DIR);

  const leasesDir = path.resolve(realBase, PORT_LEASES_DIRNAME);
  const dirStat = lstatSyncOrNull(leasesDir, fsApi);
  if (!dirStat) {
    return { exists: false, filePath: path.join(leasesDir, fileName) };
  }
  if (dirStat.isSymbolicLink()) throw new Error(COMMON_ERROR_CODE.SYMLINK_FORBIDDEN);
  if (!dirStat.isDirectory()) throw new Error(COMMON_ERROR_CODE.INVALID_PORT_LEASES_DIR);

  const realLeasesDir = realpathSyncFn(leasesDir);
  if (isUnsafeWindowsOrUncPath(realLeasesDir) || path.dirname(realLeasesDir) !== realBase) {
    throw new Error(COMMON_ERROR_CODE.PORT_LEASE_ESCAPES_HOST_DATA_DIR);
  }

  const leaseFilePath = path.resolve(realLeasesDir, fileName);
  const fileStat = lstatSyncOrNull(leaseFilePath, fsApi);
  if (!fileStat) {
    return { exists: false, filePath: leaseFilePath };
  }
  if (fileStat.isSymbolicLink()) throw new Error(COMMON_ERROR_CODE.SYMLINK_FORBIDDEN);
  if (!fileStat.isFile()) throw new Error(COMMON_ERROR_CODE.INVALID_PORT_LEASE_FILE);
  if (fileStat.size > MAX_LEASE_FILE_BYTES) throw new Error(COMMON_ERROR_CODE.PORT_LEASE_FILE_TOO_LARGE);

  const realFile = realpathSyncFn(leaseFilePath);
  if (isUnsafeWindowsOrUncPath(realFile) || path.dirname(realFile) !== realLeasesDir) {
    throw new Error(COMMON_ERROR_CODE.PORT_LEASE_ESCAPES_HOST_DATA_DIR);
  }

  return {
    exists: true,
    filePath: realFile,
    mtimeMs: Number(fileStat.mtimeMs) || 0,
    ctimeMs: Number(fileStat.ctimeMs) || 0,
    size: Number(fileStat.size) || 0,
    ino: Number(fileStat.ino) || 0,
  };
}

function parseValidatedLeaseDocument(rawText, pluginId, target) {
  if (typeof rawText !== 'string' || Buffer.byteLength(rawText, 'utf8') > MAX_LEASE_FILE_BYTES) {
    return null;
  }
  let parsed;
  try {
    parsed = JSON.parse(rawText);
  } catch (parseErr) {
    if (parseErr instanceof SyntaxError) {
      return null;
    }
    throw parseErr;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  if (parsed.schemaVersion !== 1 || parsed.pluginId !== pluginId) return null;

  const targets = parsed.targets;
  if (!targets || typeof targets !== 'object' || Array.isArray(targets)) return null;
  if (!Object.hasOwn(targets, target)) return null;

  const entry = targets[target];
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return null;

  const port = entry.port;
  if (!Number.isInteger(port) || port < MIN_LEASE_PORT || port > MAX_LEASE_PORT) return null;
  if (entry.host !== '127.0.0.1') return null;

  const expectedOrigin = `http://127.0.0.1:${port}`;
  if (entry.origin !== expectedOrigin) return null;

  const rawLeaseId = typeof entry.leaseId === 'string' ? entry.leaseId : '';
  const rawLeaseToken = typeof entry.leaseToken === 'string' ? entry.leaseToken : '';
  if (/[\x00-\x1f\x7f]/.test(rawLeaseId) || /[\x00-\x1f\x7f]/.test(rawLeaseToken)) {
    return null;
  }
  const leaseId = rawLeaseId.trim();
  const leaseToken = rawLeaseToken.trim();
  if (leaseId.length < MIN_LEASE_ID_LENGTH || leaseToken.length < MIN_LEASE_TOKEN_LENGTH) {
    return null;
  }

  return Object.freeze({
    pluginId,
    target,
    host: '127.0.0.1',
    port,
    origin: expectedOrigin,
    leaseId,
    leaseToken,
    preferredPort:
      Number.isInteger(entry.preferredPort) &&
      entry.preferredPort >= MIN_LEASE_PORT &&
      entry.preferredPort <= MAX_LEASE_PORT
        ? entry.preferredPort
        : null,
    fallbackUsed: Boolean(entry.fallbackUsed),
    allocatedAt: typeof entry.allocatedAt === 'string' ? entry.allocatedAt : null,
    hostPid: Number.isInteger(parsed.hostPid) ? parsed.hostPid : null,
    hostInstanceId: typeof parsed.hostInstanceId === 'string' ? parsed.hostInstanceId : null,
  });
}

/**
 * Safely reads and validates the host-owned port lease for `(pluginId, target)`.
 * Fails closed by returning `null` if the file is missing, symlinked, oversized, or malformed.
 *
 * @param {{
 *   hostDataDir: string,
 *   pluginId?: string,
 *   target?: string,
 *   fsApi?: typeof fs,
 * }} [opts={}]
 * @returns {Readonly<Record<string, unknown>> | null}
 */
export function readHostPortLease({
  hostDataDir,
  pluginId = DEFAULT_PLUGIN_ID,
  target = DEFAULT_LOOPBACK_TARGET,
  fsApi = fs,
} = {}) {
  try {
    const safeTarget = validateSafeIdentifier(target, TARGET_NAME_RE, COMMON_ERROR_CODE.INVALID_LOOPBACK_TARGET);
    const safePluginId = validateSafeIdentifier(pluginId, PLUGIN_ID_RE, COMMON_ERROR_CODE.INVALID_PLUGIN_ID);
    const resolved = resolveConfinedPortLeaseFile(hostDataDir, safePluginId, fsApi);
    if (!resolved.exists) return null;
    const rawText = fsApi.readFileSync(resolved.filePath, 'utf8');
    return parseValidatedLeaseDocument(rawText, safePluginId, safeTarget);
  } catch (err) {
    logLeaseReadWarning('readHostPortLease', err);
    return null;
  }
}

/**
 * Reads a lightweight file fingerprint (`mtimeMs:ctimeMs:size:ino`) for change detection without
 * re-parsing JSON on every poll tick. Returns `null` when missing or unsafe.
 *
 * @param {{ hostDataDir: string, pluginId?: string, fsApi?: typeof fs }} [opts={}]
 * @returns {string | null}
 */
export function statHostPortLeaseFingerprint({
  hostDataDir,
  pluginId = DEFAULT_PLUGIN_ID,
  fsApi = fs,
} = {}) {
  try {
    const resolved = resolveConfinedPortLeaseFile(hostDataDir, pluginId, fsApi);
    if (!resolved.exists) return null;
    return `${resolved.mtimeMs}:${resolved.ctimeMs}:${resolved.size}:${resolved.ino}`;
  } catch (err) {
    logLeaseReadWarning('statHostPortLeaseFingerprint', err);
    return null;
  }
}

/**
 * Asynchronous counterpart of `resolveConfinedPortLeaseFile` using `fs.promises`.
 *
 * @param {string} hostDataDir
 * @param {string} [pluginId]
 * @param {typeof fs.promises} [fspApi]
 * @returns {Promise<{ exists: false, filePath: string } | { exists: true, filePath: string, mtimeMs: number, ctimeMs: number, size: number, ino: number }>}
 */
export async function resolveConfinedPortLeaseFileAsync(
  hostDataDir,
  pluginId = DEFAULT_PLUGIN_ID,
  fspApi = fs.promises,
) {
  if (isUnsafeWindowsOrUncPath(hostDataDir)) {
    throw new Error(COMMON_ERROR_CODE.INVALID_HOST_DATA_DIR);
  }
  const safePluginId = validateSafeIdentifier(pluginId, PLUGIN_ID_RE, COMMON_ERROR_CODE.INVALID_PLUGIN_ID);
  const fileName = `${safePluginId}.json`;

  const resolvedBase = path.resolve(hostDataDir);
  if (isUnsafeWindowsOrUncPath(resolvedBase)) {
    throw new Error(COMMON_ERROR_CODE.INVALID_HOST_DATA_DIR);
  }
  await assertNoSymlinkAncestorsAsync(resolvedBase, fspApi);

  const baseStat = await lstatAsyncOrNull(resolvedBase, fspApi);
  if (!baseStat) {
    return { exists: false, filePath: path.join(resolvedBase, PORT_LEASES_DIRNAME, fileName) };
  }
  if (baseStat.isSymbolicLink()) throw new Error(COMMON_ERROR_CODE.SYMLINK_FORBIDDEN);
  if (!baseStat.isDirectory()) throw new Error(COMMON_ERROR_CODE.INVALID_HOST_DATA_DIR);

  const realBase = await fspApi.realpath(resolvedBase);
  if (isUnsafeWindowsOrUncPath(realBase)) throw new Error(COMMON_ERROR_CODE.INVALID_HOST_DATA_DIR);

  const leasesDir = path.resolve(realBase, PORT_LEASES_DIRNAME);
  const dirStat = await lstatAsyncOrNull(leasesDir, fspApi);
  if (!dirStat) {
    return { exists: false, filePath: path.join(leasesDir, fileName) };
  }
  if (dirStat.isSymbolicLink()) throw new Error(COMMON_ERROR_CODE.SYMLINK_FORBIDDEN);
  if (!dirStat.isDirectory()) throw new Error(COMMON_ERROR_CODE.INVALID_PORT_LEASES_DIR);

  const realLeasesDir = await fspApi.realpath(leasesDir);
  if (isUnsafeWindowsOrUncPath(realLeasesDir) || path.dirname(realLeasesDir) !== realBase) {
    throw new Error(COMMON_ERROR_CODE.PORT_LEASE_ESCAPES_HOST_DATA_DIR);
  }

  const leaseFilePath = path.resolve(realLeasesDir, fileName);
  const fileStat = await lstatAsyncOrNull(leaseFilePath, fspApi);
  if (!fileStat) {
    return { exists: false, filePath: leaseFilePath };
  }
  if (fileStat.isSymbolicLink()) throw new Error(COMMON_ERROR_CODE.SYMLINK_FORBIDDEN);
  if (!fileStat.isFile()) throw new Error(COMMON_ERROR_CODE.INVALID_PORT_LEASE_FILE);
  if (fileStat.size > MAX_LEASE_FILE_BYTES) throw new Error(COMMON_ERROR_CODE.PORT_LEASE_FILE_TOO_LARGE);

  const realFile = await fspApi.realpath(leaseFilePath);
  if (isUnsafeWindowsOrUncPath(realFile) || path.dirname(realFile) !== realLeasesDir) {
    throw new Error(COMMON_ERROR_CODE.PORT_LEASE_ESCAPES_HOST_DATA_DIR);
  }

  return {
    exists: true,
    filePath: realFile,
    mtimeMs: Number(fileStat.mtimeMs) || 0,
    ctimeMs: Number(fileStat.ctimeMs) || 0,
    size: Number(fileStat.size) || 0,
    ino: Number(fileStat.ino) || 0,
  };
}

/**
 * Asynchronous counterpart of `readHostPortLease` using `fs.promises`.
 *
 * @param {{
 *   hostDataDir: string,
 *   pluginId?: string,
 *   target?: string,
 *   fspApi?: typeof fs.promises,
 * }} [opts={}]
 * @returns {Promise<Readonly<Record<string, unknown>> | null>}
 */
export async function readHostPortLeaseAsync({
  hostDataDir,
  pluginId = DEFAULT_PLUGIN_ID,
  target = DEFAULT_LOOPBACK_TARGET,
  fspApi = fs.promises,
} = {}) {
  try {
    const safeTarget = validateSafeIdentifier(target, TARGET_NAME_RE, COMMON_ERROR_CODE.INVALID_LOOPBACK_TARGET);
    const safePluginId = validateSafeIdentifier(pluginId, PLUGIN_ID_RE, COMMON_ERROR_CODE.INVALID_PLUGIN_ID);
    const resolved = await resolveConfinedPortLeaseFileAsync(hostDataDir, safePluginId, fspApi);
    if (!resolved.exists) return null;
    const rawText = await fspApi.readFile(resolved.filePath, 'utf8');
    return parseValidatedLeaseDocument(rawText, safePluginId, safeTarget);
  } catch (err) {
    logLeaseReadWarning('readHostPortLeaseAsync', err);
    return null;
  }
}

/**
 * Asynchronous counterpart of `statHostPortLeaseFingerprint` using `fs.promises`.
 *
 * @param {{ hostDataDir: string, pluginId?: string, fspApi?: typeof fs.promises }} [opts={}]
 * @returns {Promise<string | null>}
 */
export async function statHostPortLeaseFingerprintAsync({
  hostDataDir,
  pluginId = DEFAULT_PLUGIN_ID,
  fspApi = fs.promises,
} = {}) {
  try {
    const resolved = await resolveConfinedPortLeaseFileAsync(hostDataDir, pluginId, fspApi);
    if (!resolved.exists) return null;
    return `${resolved.mtimeMs}:${resolved.ctimeMs}:${resolved.size}:${resolved.ino}`;
  } catch (err) {
    logLeaseReadWarning('statHostPortLeaseFingerprintAsync', err);
    return null;
  }
}
