import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { renderAddonStaticBundle } from '../../src/adapters/antigravity/addon/bundle-builder.mjs';
import { createInlineI18n } from '../../src/adapters/antigravity/addon/i18n.mjs';
import { OVERLAY_SURFACE_STYLES } from '../../src/adapters/antigravity/addon/surface-styles.mjs';
import { RENDERER_ENUMS } from '../../src/adapters/antigravity/addon/enums.mjs';
import { createSurfaceViews } from '../../src/adapters/antigravity/addon/surface-views.mjs';
import { createSidecarServer } from '../../src/adapters/antigravity/sidecar-entry.mjs';
import { veridgerCase, veridgerKind } from '@jaeseongs95/veridger-test-adapter/veridger-sdk.js';

veridgerKind('UI');

function findHeadlessBrowser() {
  const candidates = [
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
  ];

  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  return null;
}

function connectCdpWebSocket(wsUrl) {
  return new Promise((resolve, reject) => {
    const parsed = new URL(wsUrl);
    const key = crypto.randomBytes(16).toString('base64');
    const req = http.request({
      host: parsed.hostname,
      port: Number(parsed.port),
      path: `${parsed.pathname}${parsed.search}`,
      headers: {
        Connection: 'Upgrade',
        Upgrade: 'websocket',
        'Sec-WebSocket-Version': '13',
        'Sec-WebSocket-Key': key,
      },
    });

    req.on('error', reject);
    req.on('upgrade', (_res, socket, head) => {
      let buf = Buffer.isBuffer(head) ? head : Buffer.alloc(0);
      let nextId = 1;
      const pending = new Map();

      function handleFrame(text) {
        const msg = JSON.parse(text);
        if (typeof msg.id === 'number' && pending.has(msg.id)) {
          const { res: resFn, rej: rejFn } = pending.get(msg.id);
          pending.delete(msg.id);
          if (msg.error) rejFn(new Error(msg.error.message || 'CDP error'));
          else resFn(msg.result);
        }
      }

      socket.on('data', (chunk) => {
        buf = Buffer.concat([buf, chunk]);
        while (buf.length >= 2) {
          const opcode = buf[0] & 0x0f;
          const masked = (buf[1] & 0x80) !== 0;
          let payloadLen = buf[1] & 0x7f;
          let offset = 2;
          if (payloadLen === 126) {
            if (buf.length < 4) return;
            payloadLen = buf.readUInt16BE(2);
            offset = 4;
          } else if (payloadLen === 127) {
            if (buf.length < 10) return;
            payloadLen = Number(buf.readBigUInt64BE(2));
            offset = 10;
          }
          const maskLen = masked ? 4 : 0;
          if (buf.length < offset + maskLen + payloadLen) return;
          const payload = buf.subarray(offset + maskLen, offset + maskLen + payloadLen);
          buf = buf.subarray(offset + maskLen + payloadLen);
          if (opcode === 0x01) {
            handleFrame(payload.toString('utf8'));
          }
        }
      });

      function sendText(text) {
        const payload = Buffer.from(text, 'utf8');
        const mask = crypto.randomBytes(4);
        let header;
        if (payload.length < 126) {
          header = Buffer.alloc(6);
          header[0] = 0x81;
          header[1] = 0x80 | payload.length;
          mask.copy(header, 2);
        } else {
          header = Buffer.alloc(8);
          header[0] = 0x81;
          header[1] = 0x80 | 126;
          header.writeUInt16BE(payload.length, 2);
          mask.copy(header, 4);
        }
        const maskedPayload = Buffer.alloc(payload.length);
        for (let i = 0; i < payload.length; i += 1) {
          maskedPayload[i] = payload[i] ^ mask[i % 4];
        }
        socket.write(Buffer.concat([header, maskedPayload]));
      }

      resolve({
        call(method, params = {}) {
          return new Promise((res, rej) => {
            const id = nextId++;
            pending.set(id, { res, rej });
            sendText(JSON.stringify({ id, method, params }));
          });
        },
        close() {
          socket.destroy();
        },
      });
    });
    req.end();
  });
}

async function shutdownHeadlessBrowser(browserWsUrl, cdp, browser, userDataDir) {
  let browserCdp = null;
  if (browserWsUrl) {
    try {
      browserCdp = await Promise.race([
        connectCdpWebSocket(browserWsUrl).catch(() => null),
        new Promise((r) => setTimeout(() => r(null), 1_000)),
      ]);
    } catch {
      browserCdp = null;
    }
  }
  const closeTarget = browserCdp || cdp;
  if (closeTarget) {
    try {
      await Promise.race([
        closeTarget.call('Browser.close').catch(() => {}),
        new Promise((r) => setTimeout(r, 1_500)),
      ]);
    } catch {
      // Fall through to process termination
    }
  }
  if (browserCdp) {
    try {
      browserCdp.close();
    } catch {}
  }
  if (cdp) {
    try {
      cdp.close();
    } catch {}
  }
  if (browser) {
    const exitPromise =
      browser.exitCode !== null || browser.signalCode !== null
        ? Promise.resolve()
        : new Promise((resolve) => {
            const done = () => {
              clearTimeout(termTimer);
              clearTimeout(killTimer);
              resolve();
            };
            const termTimer = setTimeout(() => {
              try {
                browser.kill('SIGTERM');
              } catch {}
            }, 1_500);
            const killTimer = setTimeout(() => {
              try {
                browser.kill('SIGKILL');
              } catch {}
              resolve();
            }, 3_500);
            browser.once('exit', done);
            browser.once('close', done);
          });
    try {
      browser.stdout?.destroy();
    } catch {}
    try {
      browser.stderr?.destroy();
    } catch {}
    await exitPromise;
    try {
      browser.unref?.();
    } catch {}
  }
  if (userDataDir) {
    try {
      await fsp.rm(userDataDir, { recursive: true, force: true, maxRetries: 2, retryDelay: 100 });
    } catch (rmErr) {
      if (rmErr?.code === 'EPERM' || rmErr?.code === 'EACCES') {
        const user = os.userInfo().username;
        await new Promise((resolve) => {
          execFile('icacls', [userDataDir, '/grant', `${user}:(OI)(CI)(F)`, '/T', '/C', '/Q'], { windowsHide: true }, () => resolve());
        });
        await fsp.rm(userDataDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
      } else {
        throw rmErr;
      }
    }
  }
}

test('TC-P0-02 (v3 API-First): real Headless Chromium Shadow DOM E2E verifies credential-free static bundle via settingsBridge + resolvePort, subagent model pill, 99.7% rounding, localized 5h/weekly quota, host.statusbar delegation, focus stability, header locale switch, and disconnect indicator', veridgerCase('ANTIGRAVITY_STATUSBAR-TC-UI-0001', async (t) => {
  const browserPath = findHeadlessBrowser();
  if (!browserPath) {
    if (process.env.CI === 'true') {
      assert.fail('Headless Chromium/Chrome/Edge is required on CI runners');
    }
    t.skip('No local Chromium/Chrome/Edge binary installed on this host');
    return;
  }

  const token = 'real-addon-e2e-token-32chars-valid';
  const hostLease = Object.freeze({
    pluginId: 'antigravity-statusbar',
    target: 'antigravity-sidecar',
    leaseId: 'e2e-host-lease-0123456789',
    leaseToken: crypto.randomBytes(24).toString('hex'),
  });
  const brokerSeenTokenHeaders = [];
  const settingsUpdates = [];
  const quotaRequests = [];
  let failSnapshots = false;
  let sessionLimit = 256_000;
  let defaultLimit = 200_000;
  let autoCompactWhileRunning = 'resume';
  const modelLimits = [{ model: 'Gemini 4 Neon (High)', limit: 128_000, updatedAt: 1 }];

  const sidecar = createSidecarServer({
    token,
    hostLease,
    service: {
      listSessions: async () => ({
        sessions: [
          { sessionId: 'sess-e2e-1', title: 'Shadow DOM E2E', isSubagent: false },
          { sessionId: 'sess-e2e-sub', title: 'Subagent Worker', isSubagent: true },
        ],
        fetchedAt: Date.now(),
      }),
      getSessionSnapshot: async (sid) => {
        if (failSnapshots) {
          const err = new Error('Sidecar upstream disconnected');
          err.httpStatus = 502;
          err.code = 'TELEMETRY_UNAVAILABLE';
          throw err;
        }
        if (sid === 'sess-e2e-sub') {
          return {
            sessionId: sid,
            isSubagent: true,
            usedTokens: 64_000,
            effectiveLimit: 256_000,
            customLimit: null,
            limitSource: 'host',
            isCustomLimitActive: false,
            isClampedByHost: false,
            maxContextTokens: 512_000,
            usagePercent: 25,
            thresholdLevel: 'normal',
            exceededSoftLimit: false,
            autoCompact: true,
            autoCompactWhileRunning,
            autoCompactTriggered: false,
            compactPrompt: '',
            cacheHitPercent: 88,
            cacheReadTokens: 44_000,
            inputTokens: 6_000,
            modelName: 'Gemini 4 Flash (Subagent)',
            stepCount: 6,
            tokenBreakdown: [{ key: 'sys', label: 'System Prompt', tokens: 4000 }],
            compaction: { inProgress: false, status: 'idle', lastError: null },
            locale: 'ko',
            customButtons: [
              { id: 'plan', label: 'plan', command: '/plan', description: 'Plan mode', enabled: true },
            ],
            disabledRuntimeAddonIds: [],
          };
        }
        const eff = sessionLimit ?? defaultLimit ?? 512_000;
        return {
          sessionId: sid,
          isSubagent: false,
          usedTokens: 255_232,
          effectiveLimit: eff,
          customLimit: sessionLimit,
          limitSource: sessionLimit ? 'session' : 'default',
          isCustomLimitActive: true,
          isClampedByHost: false,
          maxContextTokens: 512_000,
          usagePercent: 99.7,
          thresholdLevel: 'danger',
          exceededSoftLimit: false,
          autoCompact: true,
          autoCompactWhileRunning,
          autoCompactTriggered: false,
          compactPrompt: '',
          cacheHitPercent: 92,
          cacheReadTokens: 100_000,
          inputTokens: 10_000,
          modelName: 'Gemini 4 Neon (High)',
          stepCount: 14,
          tokenBreakdown: [{ key: 'sys', label: 'System Prompt', tokens: 4000 }],
          compaction: { inProgress: false, status: 'idle', lastError: null },
          locale: 'ko',
          customButtons: [
            { id: 'plan', label: 'plan', command: '/plan', description: 'Plan mode', enabled: true },
          ],
          disabledRuntimeAddonIds: [],
        };
      },
      getQuotaSummary: async (opts) => {
        quotaRequests.push(opts || null);
        return {
          available: true,
          stale: false,
          groups: [
            {
              label: 'Gemini Models',
              buckets: [
                { window: '5h', remainingPercent: 85, resetTime: '2099-11-23T14:00:00Z' },
                { window: 'weekly', remainingPercent: 60, resetTime: '2099-11-30T00:00:00Z' },
              ],
            },
          ],
          fetchedAt: Date.now(),
        };
      },
      getSettings: async () => ({
        locale: 'ko',
        autoCompact: true,
        autoCompactWhileRunning,
        compactPrompt: '',
        defaultCustomLimit: defaultLimit,
        modelLimits,
        sessions: sessionLimit ? [{ sessionId: 'sess-e2e-1', limit: sessionLimit, updatedAt: 1 }] : [],
        customButtons: [
          { id: 'plan', label: 'plan', command: '/plan', description: 'Plan mode', enabled: true },
        ],
        disabledRuntimeAddonIds: [],
      }),
      updateSettings: async (patch) => {
        settingsUpdates.push(patch);
        if (patch.sessionLimit) sessionLimit = patch.sessionLimit.limit;
        if ('defaultCustomLimit' in patch) defaultLimit = patch.defaultCustomLimit;
        if (patch.autoCompactWhileRunning === 'resume' || patch.autoCompactWhileRunning === 'defer') {
          autoCompactWhileRunning = patch.autoCompactWhileRunning;
        }
        return {
          locale: 'ko',
          autoCompact: true,
          autoCompactWhileRunning,
          compactPrompt: '',
          defaultCustomLimit: defaultLimit,
          modelLimits,
          sessions: sessionLimit ? [{ sessionId: 'sess-e2e-1', limit: sessionLimit, updatedAt: 2 }] : [],
          customButtons: [
            { id: 'plan', label: 'plan', command: '/plan', description: 'Plan mode', enabled: true },
          ],
          disabledRuntimeAddonIds: [],
        };
      },
      requestCompaction: async (sid) => ({ accepted: true, sessionId: sid, method: 'rpc' }),
    },
  });

  const { port: sidecarPort, url: sidecarUrl } = await sidecar.listen();
  const bundleSource = renderAddonStaticBundle();
  assert.equal(bundleSource.includes(token), false, 'Static immutable bundle must contain zero Sidecar tokens');
  assert.equal(/http:\/\/127\.0\.0\.1:\d+/.test(bundleSource), false, 'Static immutable bundle must contain zero loopback URLs');

  // Lightweight v3 host harness with ID-based in-place schema reconciliation mirroring ui-schema-renderer.js
  const harnessHtml = `<!DOCTYPE html>
<html lang="ko">
<head><meta charset="utf-8"><title>Addon V3 Shadow DOM E2E Harness</title></head>
<body>
  <div id="sub-conv-view" data-testid="subagent-tab-conversation" data-cascade-id="sess-e2e-sub" style="margin-top: 24px; padding: 12px; border: 1px solid #334;">
    <div id="sub-transcript" style="height: 28px; cursor: pointer;">Subagent transcript</div>
    <div id="sub-input-box" data-testid="agent-input-box" style="width: 720px; height: 48px; border: 1px solid #444;">
      <textarea aria-label="Subagent chat input"></textarea>
    </div>
  </div>
  <div id="main-conv-view" data-testid="conversation-view" data-cascade-id="sess-e2e-1" style="margin-top: 220px; padding: 12px; border: 1px solid #444;">
    <div id="main-transcript" style="height: 28px; cursor: pointer;">Main conversation transcript</div>
    <div id="main-input-box" data-testid="agent-input-box" style="width: 720px; height: 60px; border: 1px solid #444;">
      <textarea aria-label="Chat input"></textarea>
    </div>
  </div>
  <script>
    (function() {
      const disposeHandlers = [];
      const services = new Map();
      const injectedStyles = new Map();
      let rootShadowHost = null;
      let rootShadow = null;
      let rootSlotContainer = null;
      let popoverShadow = null;
      let modalShadow = null;
      let settingsShadow = null;
      let currentHostLocale = 'ko';
      const i18nListeners = new Set();
      function setHostLocale(next) {
        if (next !== 'ko' && next !== 'en') return;
        currentHostLocale = next;
        Array.from(i18nListeners).forEach((cb) => { try { cb(next); } catch {} });
      }
      const abortCtrl = new AbortController();

      function evalCond(cond, state) {
        if (!cond) return true;
        const val = state ? state[cond.field] : undefined;
        if ('eq' in cond) return val === cond.eq;
        if ('neq' in cond) return val !== cond.neq;
        return Boolean(val);
      }

      function createMiniSchemaRenderer(container, initTree, initState, onChange, onAction) {
        let state = Object.assign({}, initState || {});
        const refs = new Map();

        function applyFlags(wrapper, ctrl, node) {
          wrapper.hidden = node.visibleWhen ? !evalCond(node.visibleWhen, state) : false;
          if (ctrl && 'disabled' in ctrl) {
            ctrl.disabled = Boolean(node.disabled) || (node.disabledWhen ? evalCond(node.disabledWhen, state) : false);
          }
        }

        function patchNode(ref, node) {
          applyFlags(ref.wrapper, ref.ctrl, node);
          const val = node.field ? state[node.field] : node.value;
          if (node.type === 'text' || node.type === 'badge' || node.type === 'alert') {
            ref.wrapper.textContent = String(node.text || '');
            if (node.variant) ref.wrapper.setAttribute('data-variant', node.variant);
          } else if (node.type === 'button') {
            ref.ctrl.textContent = String(node.label || '');
          } else if (node.type === 'input' || node.type === 'textarea') {
            const root = ref.ctrl.getRootNode();
            const active = root && root.activeElement ? root.activeElement : document.activeElement;
            if (active !== ref.ctrl) ref.ctrl.value = val != null ? String(val) : '';
          } else if (node.type === 'select') {
            if (val != null) ref.ctrl.value = String(val);
          } else if (node.type === 'segmented') {
            const activeVal = val != null ? String(val) : '';
            Array.from(ref.ctrl.childNodes).forEach((btn) => {
              btn.setAttribute('aria-pressed', btn.getAttribute('data-ag-segment-value') === activeVal ? 'true' : 'false');
            });
          } else if (node.type === 'toggle') {
            ref.ctrl.checked = Boolean(val);
          } else if (node.type === 'section' && ref.titleEl && node.title !== undefined) {
            ref.titleEl.textContent = String(node.title);
          }
        }

        function buildNode(node) {
          let wrapper = null;
          let ctrl = null;
          let titleEl = null;
          let mountEl = null;
          if (node.type === 'stack' || node.type === 'row' || node.type === 'section') {
            wrapper = document.createElement(node.type === 'section' ? 'section' : 'div');
            if (node.title) {
              titleEl = document.createElement('div');
              titleEl.textContent = node.title;
              wrapper.appendChild(titleEl);
            }
            mountEl = wrapper;
          } else if (node.type === 'text' || node.type === 'badge' || node.type === 'alert') {
            wrapper = document.createElement('div');
            wrapper.textContent = String(node.text || '');
            if (node.variant) wrapper.setAttribute('data-variant', node.variant);
          } else if (node.type === 'button') {
            ctrl = document.createElement('button');
            ctrl.type = 'button';
            ctrl.textContent = String(node.label || '');
            ctrl.addEventListener('click', () => {
              if (onAction) onAction({ actionId: node.actionId, payload: node.payload, state });
            });
            wrapper = ctrl;
          } else if (node.type === 'input' || node.type === 'textarea') {
            wrapper = document.createElement('label');
            ctrl = document.createElement(node.type === 'textarea' ? 'textarea' : 'input');
            if (node.type === 'input') ctrl.type = node.inputType || 'text';
            ctrl.value = node.field && state[node.field] != null ? String(state[node.field]) : '';
            ctrl.addEventListener('input', () => {
              if (node.field) state[node.field] = ctrl.value;
              if (onChange) onChange({ field: node.field, value: ctrl.value, state });
            });
            wrapper.appendChild(ctrl);
          } else if (node.type === 'select') {
            wrapper = document.createElement('label');
            ctrl = document.createElement('select');
            (node.options || []).forEach((o) => {
              const opt = document.createElement('option');
              opt.value = o.value;
              opt.textContent = o.label;
              ctrl.appendChild(opt);
            });
            if (node.field && state[node.field] != null) ctrl.value = String(state[node.field]);
            ctrl.addEventListener('change', () => {
              if (node.field) state[node.field] = ctrl.value;
              if (onChange) onChange({ field: node.field, value: ctrl.value, state });
            });
            wrapper.appendChild(ctrl);
          } else if (node.type === 'segmented') {
            wrapper = document.createElement('div');
            ctrl = document.createElement('div');
            ctrl.setAttribute('role', 'group');
            ctrl.setAttribute('data-ag-segmented', '1');
            const curVal = node.field && state[node.field] != null ? String(state[node.field]) : '';
            (node.options || []).forEach((o) => {
              const btn = document.createElement('button');
              btn.type = 'button';
              btn.setAttribute('data-ag-segment-value', o.value);
              btn.setAttribute('aria-pressed', curVal === o.value ? 'true' : 'false');
              btn.textContent = o.label;
              btn.addEventListener('click', () => {
                if (node.field) state[node.field] = o.value;
                Array.from(ctrl.childNodes).forEach((b) => b.setAttribute('aria-pressed', b === btn ? 'true' : 'false'));
                if (onChange) onChange({ field: node.field, value: o.value, state });
              });
              ctrl.appendChild(btn);
            });
            wrapper.appendChild(ctrl);
          } else if (node.type === 'toggle') {
            wrapper = document.createElement('label');
            ctrl = document.createElement('input');
            ctrl.type = 'checkbox';
            ctrl.checked = Boolean(node.field ? state[node.field] : false);
            ctrl.addEventListener('change', () => {
              if (node.field) state[node.field] = ctrl.checked;
              if (onChange) onChange({ field: node.field, value: ctrl.checked, state });
            });
            wrapper.appendChild(ctrl);
          } else {
            wrapper = document.createElement('div');
          }
          if (node.id) {
            wrapper.setAttribute('data-ag-node-id', node.id);
            refs.set(node.id, { type: node.type, wrapper, ctrl, titleEl, mountEl });
          }
          applyFlags(wrapper, ctrl, node);
          if (mountEl && Array.isArray(node.children)) {
            node.children.forEach((ch) => mountEl.appendChild(buildNode(ch)));
          }
          return wrapper;
        }

        function collectIds(node, outSet) {
          if (!node || typeof node !== 'object') return;
          if (node.id) outSet.add(node.id);
          if (Array.isArray(node.children)) node.children.forEach((ch) => collectIds(ch, outSet));
        }

        function reconcile(node, seenIds) {
          if (node.id && refs.has(node.id) && refs.get(node.id).type === node.type) {
            const ref = refs.get(node.id);
            seenIds.add(node.id);
            patchNode(ref, node);
            if (ref.mountEl && Array.isArray(node.children)) {
              const desired = node.children.map((ch) => reconcile(ch, seenIds));
              Array.from(ref.mountEl.childNodes).forEach((child) => {
                if (!desired.includes(child) && child !== ref.mountEl.firstChild) ref.mountEl.removeChild(child);
              });
              desired.forEach((el) => {
                if (el.parentNode !== ref.mountEl) ref.mountEl.appendChild(el);
              });
            }
            return ref.wrapper;
          }
          const built = buildNode(node);
          collectIds(node, seenIds);
          return built;
        }

        container.appendChild(buildNode(initTree));
        return {
          update(nextTree, nextState) {
            state = Object.assign({}, nextState || {});
            const seenIds = new Set();
            const nextRoot = reconcile(nextTree, seenIds);
            if (nextRoot !== container.firstChild) {
              while (container.firstChild) container.removeChild(container.firstChild);
              container.appendChild(nextRoot);
            }
            Array.from(refs.keys()).forEach((oldId) => {
              if (!seenIds.has(oldId)) refs.delete(oldId);
            });
          },
          getElementById(id) {
            return refs.has(id) ? refs.get(id).wrapper : null;
          },
        };
      }

      function openOverlay(kind, opts, setShadow) {
        const isModal = kind === 'modal' || kind === 'settings';
        const el = document.createElement(isModal ? 'dialog' : 'div');
        el.setAttribute('data-mock-host-owner', 'antigravity-statusbar');
        const host = isModal ? document.createElement('div') : el;
        if (isModal) el.appendChild(host);
        const sr = host.attachShadow({ mode: 'open' });
        const shell = document.createElement('div');
        shell.className = 'ag-ui-shell';
        let titleEl = null;
        let unsubHeaderLocale = null;
        if (opts.title || opts.showLocaleSwitch) {
          const header = document.createElement('div');
          header.className = 'ag-ui-header';
          titleEl = document.createElement('div');
          titleEl.className = 'ag-ui-title';
          titleEl.textContent = String(typeof opts.getTitle === 'function' ? opts.getTitle() : opts.title || '');
          header.appendChild(titleEl);
          if (opts.showLocaleSwitch) {
            const group = document.createElement('div');
            group.setAttribute('role', 'group');
            group.setAttribute('data-mock-host-control', 'locale-switch');
            const btns = [];
            const syncSwitch = (loc) => {
              btns.forEach(({ code, btn }) => btn.setAttribute('aria-pressed', loc === code ? 'true' : 'false'));
              if (titleEl && typeof opts.getTitle === 'function') {
                titleEl.textContent = String(opts.getTitle() || '');
              }
            };
            [['ko', '한국어'], ['en', 'EN']].forEach(([code, label]) => {
              const btn = document.createElement('button');
              btn.type = 'button';
              btn.setAttribute('data-mock-host-lang', code);
              btn.textContent = label;
              btn.addEventListener('click', () => setHostLocale(code));
              btns.push({ code, btn });
              group.appendChild(btn);
            });
            syncSwitch(currentHostLocale);
            i18nListeners.add(syncSwitch);
            unsubHeaderLocale = () => i18nListeners.delete(syncSwitch);
            header.appendChild(group);
          }
          shell.appendChild(header);
        }
        const body = document.createElement('div');
        body.className = 'ag-ui-body';
        shell.appendChild(body);
        sr.appendChild(shell);
        document.body.appendChild(el);
        setShadow(sr);
        const renderer = opts.tree
          ? createMiniSchemaRenderer(body, opts.tree, opts.state, opts.onChange, opts.onAction)
          : null;
        if (isModal && typeof el.showModal === 'function') { try { el.showModal(); } catch {} }
        const close = () => {
          if (unsubHeaderLocale) { unsubHeaderLocale(); unsubHeaderLocale = null; }
          try { if (isModal && el.open) el.close(); } catch {}
          el.remove();
          setShadow(null);
          if (opts.onClose) opts.onClose();
        };
        el.addEventListener('close', () => {
          if (unsubHeaderLocale) { unsubHeaderLocale(); unsubHeaderLocale = null; }
          el.remove();
          setShadow(null);
          if (opts.onClose) opts.onClose();
        });
        return {
          element: el,
          bodyEl: opts.tree ? null : body,
          update: renderer ? renderer.update : () => {},
          setTitle(nextTitle) {
            if (titleEl && typeof nextTitle === 'string') titleEl.textContent = nextTitle;
          },
          getElementById: renderer ? renderer.getElementById : () => null,
          close,
        };
      }

      window.__e2eShadows = {
        get root() { return rootShadow; },
        get popover() { return popoverShadow; },
        get modal() { return modalShadow; },
        get settings() { return settingsShadow; },
        services,
      };

      const hostNativeFetch = window.fetch.bind(window);
      window.__e2eWindowFetchCalls = 0;
      window.__e2eNetUrls = [];
      window.__e2eQuotaCompleted = 0;
      window.fetch = function forbiddenWindowFetch() {
        window.__e2eWindowFetchCalls += 1;
        return Promise.reject(new Error('FORBIDDEN_WINDOW_FETCH'));
      };

      const settingsBridgeListeners = new Set();
      let currentBridgeSnap = {
        status: 'ok',
        data: { mode: 'standby', baseUrl: null, instanceId: null },
      };
      window.__publishSettingsBridgeActive = () => {
        currentBridgeSnap = {
          status: 'ok',
          data: {
            mode: 'active',
            baseUrl: 'http://127.0.0.1:18910',
            instanceId: 'sb-4100-e2e00001',
          },
        };
        Array.from(settingsBridgeListeners).forEach((cb) => {
          try { cb(currentBridgeSnap); } catch {}
        });
      };

      window.addonHost = {
        apiVersion: 3,
        meta: { pluginId: 'antigravity-statusbar', displayName: 'Antigravity Statusbar', version: '5.0.0', trustLevel: 'trusted' },
        env: { surface: 'desktop', hostVersion: '5.0.0', layoutMode: 'desktop', capabilities: { hasLocalLoopback: true, hasNetHttps: false, hasSettingsBridge: true, hasStructuredDiagnostics: true } },
        security: {
          redactText: (s) => String(s || ''),
          sanitizeError: (err, opts) => {
            const raw = (err && (err.code || err.reason)) || (opts && opts.fallbackCode) || 'ERR_UNKNOWN';
            const code = /^[A-Z][A-Z0-9_]{1,63}$/.test(String(raw)) ? String(raw) : 'ERR_UNKNOWN';
            return Object.freeze({ code, reason: code, category: 'internal', httpStatus: null, retryable: false, safeSummary: code });
          },
        },
        settingsBridge: {
          getSnapshot: () => currentBridgeSnap,
          onDidChange(cb) {
            settingsBridgeListeners.add(cb);
            return () => settingsBridgeListeners.delete(cb);
          },
        },
        net: {
          async resolvePort(target) {
            return Object.freeze({
              ok: true,
              target,
              host: '127.0.0.1',
              port: ${sidecarPort},
              origin: ${JSON.stringify(sidecarUrl)},
            });
          },
          async fetch(url, init) {
            window.__e2eNetUrls.push(String(url));
            const resp = await hostNativeFetch('/__host_broker_net_fetch', {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({
                url: String(url),
                method: init && init.method ? init.method : 'POST',
                headers: init && init.headers ? init.headers : {},
                body: init && init.body !== undefined ? init.body : undefined,
              }),
            });
            const brokerPayload = await resp.json();
            if (String(url).includes('/api/quota')) {
              window.__e2eQuotaCompleted += 1;
            }
            return brokerPayload;
          },
        },
        theme: { getMode: () => 'dark', getTokenCss: () => ':host { --ag-accent: #38bdf8; }', onDidChange: () => () => {} },
        i18n: {
          getLocale: () => currentHostLocale,
          onDidChange(cb) {
            i18nListeners.add(cb);
            return () => i18nListeners.delete(cb);
          },
        },
        ui: {
          showToast() {},
          registerCommand() { return { dispose() {} }; },
          registerSettingsPage(spec) {
            let active = null;
            return {
              open() {
                active = openOverlay('settings', {
                  title: typeof spec.getTitle === 'function' ? spec.getTitle() : spec.title,
                  getTitle: spec.getTitle,
                  showLocaleSwitch: spec.showLocaleSwitch === true,
                  tree: typeof spec.render === 'function' ? null : (spec.getSchema ? spec.getSchema() : spec.schema),
                  state: typeof spec.render === 'function' ? null : (spec.getState ? spec.getState() : spec.state),
                  onChange: spec.onChange,
                  onAction: spec.onAction,
                  onClose() { active = null; if (spec.onClose) spec.onClose(); },
                }, (sr) => { settingsShadow = sr; });
                if (typeof spec.render === 'function' && active && active.bodyEl) {
                  spec.render(active.bodyEl, active);
                }
                return active;
              },
              update(t, s) { if (active) active.update(t, s); },
              dispose() { if (active) active.close(); },
            };
          },
          createStyleElementSafe(cssText) {
            const st = document.createElement('style');
            st.setAttribute('data-mock-host-owner', 'antigravity-statusbar');
            st.textContent = String(cssText || '');
            return st;
          },
          openPopup(opts) {
            return openOverlay('popup', opts, (sr) => { popoverShadow = sr; });
          },
          openModal(opts) {
            return openOverlay('modal', opts, (sr) => { modalShadow = sr; });
          },
          mountCanvas(slotId, opts) {
            const anchorEl = opts && opts.container ? opts.container : null;
            if (!rootShadowHost) {
              rootShadowHost = document.createElement('div');
              rootShadowHost.setAttribute('data-mock-host-owner', 'antigravity-statusbar');
              rootShadow = rootShadowHost.attachShadow({ mode: 'open' });
              rootSlotContainer = document.createElement('div');
              rootShadow.appendChild(rootSlotContainer);
              injectedStyles.forEach((cssText, styleId) => {
                const st = document.createElement('style');
                st.setAttribute('data-style-id', styleId);
                st.textContent = cssText;
                rootShadow.appendChild(st);
              });
            }
            if (anchorEl && anchorEl.parentNode && rootShadowHost.parentNode !== anchorEl.parentNode) {
              anchorEl.parentNode.insertBefore(rootShadowHost, anchorEl.nextSibling);
            }
            return rootSlotContainer;
          },
          injectStyle(styleId, cssText) {
            injectedStyles.set(styleId, cssText);
            if (!rootShadow) return;
            let st = rootShadow.querySelector('style[data-style-id="' + styleId + '"]');
            if (!st) {
              st = document.createElement('style');
              st.setAttribute('data-style-id', styleId);
              rootShadow.appendChild(st);
            }
            st.textContent = cssText;
          },
          removeStyle(styleId) {
            injectedStyles.delete(styleId);
            if (!rootShadow) return;
            const st = rootShadow.querySelector('style[data-style-id="' + styleId + '"]');
            if (st) st.remove();
          },
        },
        dom: {
          unmountSlot() { if (rootShadowHost) rootShadowHost.remove(); },
        },
        storage: {
          async get() { return null; },
          async set() {},
          async delete() {},
          onDidChange: () => () => {},
        },
        services: {
          provide(name, impl, opts) {
            services.set(name, { impl, opts });
            return { dispose() { services.delete(name); } };
          },
        },
        lifecycle: {
          signal: abortCtrl.signal,
          onDispose(fn) { disposeHandlers.push(fn); },
        },
      };
    })();
  </script>
  <script src="/bundle.js"></script>
</body>
</html>`;

  assert.equal(harnessHtml.includes(token), false, 'Browser harness HTML must contain zero Sidecar tokens');
  assert.equal(harnessHtml.includes(hostLease.leaseToken), false, 'Browser harness HTML must contain zero host lease tokens');

  const harnessServer = http.createServer((req, res) => {
    if (req.url === '/bundle.js') {
      res.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8' });
      res.end(bundleSource);
      return;
    }
    if (req.url === '/__host_broker_net_fetch' && req.method === 'POST') {
      const reqChunks = [];
      req.on('data', (c) => reqChunks.push(c));
      req.on('end', () => {
        try {
          const parsedReq = JSON.parse(Buffer.concat(reqChunks).toString('utf8') || '{}');
          const target = new URL(parsedReq.url);
          if (target.origin !== sidecarUrl) {
            res.writeHead(403, { 'content-type': 'application/json; charset=utf-8' });
            res.end(JSON.stringify({ ok: false, status: 403, reason: 'ERR_NET_LOOPBACK_PORT_NOT_ALLOWED' }));
            return;
          }
          const rendererHeaders = parsedReq.headers && typeof parsedReq.headers === 'object' ? parsedReq.headers : {};
          if (Object.hasOwn(rendererHeaders, 'x-statusbar-token')) {
            brokerSeenTokenHeaders.push(rendererHeaders['x-statusbar-token']);
          }
          const proxyReq = http.request(
            {
              hostname: '127.0.0.1',
              port: sidecarPort,
              method: parsedReq.method || 'POST',
              path: target.pathname + target.search,
              headers: {
                host: `127.0.0.1:${sidecarPort}`,
                origin: sidecarUrl,
                'content-type': 'application/json',
                'x-addon-host-broker': '1',
                'x-addon-host-plugin': hostLease.pluginId,
                'x-addon-host-port-target': hostLease.target,
                'x-addon-host-lease-id': hostLease.leaseId,
                'x-addon-host-lease-token': hostLease.leaseToken,
              },
            },
            (proxyRes) => {
              const respChunks = [];
              proxyRes.on('data', (c) => respChunks.push(c));
              proxyRes.on('end', () => {
                const bodyText = Buffer.concat(respChunks).toString('utf8');
                res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
                res.end(
                  JSON.stringify({
                    ok: proxyRes.statusCode >= 200 && proxyRes.statusCode < 300,
                    status: proxyRes.statusCode,
                    bodyText,
                  }),
                );
              });
            },
          );
          proxyReq.on('error', () => {
            res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
            res.end(JSON.stringify({ ok: false, reason: 'ERR_NET_REQUEST_FAILED' }));
          });
          proxyReq.end(parsedReq.body !== undefined ? String(parsedReq.body) : '{}');
        } catch {
          res.writeHead(400, { 'content-type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ ok: false, reason: 'ERR_NET_INVALID_URL' }));
        }
      });
      return;
    }
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(harnessHtml);
  });

  await new Promise((resolve) => harnessServer.listen(0, '127.0.0.1', resolve));
  const harnessPort = harnessServer.address().port;
  const userDataDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'statusbar-addon-e2e-'));

  const browser = spawn(
    browserPath,
    [
      '--headless=new',
      '--disable-gpu',
      '--disable-crash-reporter',
      '--no-sandbox',
      '--disable-dev-shm-usage',
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-extensions',
      '--disable-background-networking',
      '--disable-sync',
      '--remote-debugging-port=0',
      `--user-data-dir=${userDataDir}`,
      'about:blank',
    ],
    { stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true },
  );

  let cdp = null;
  let browserWsUrl = '';
  try {
    const devToolsWsBase = await new Promise((resolve, reject) => {
      let errBuf = '';
      const timer = setTimeout(() => reject(new Error(`CDP startup timeout: ${errBuf}`)), 30_000);
      browser.stderr.on('data', (chunk) => {
        errBuf += chunk.toString('utf8');
        const m = errBuf.match(/DevTools listening on (ws:\/\/127\.0\.0\.1:\d+\/[^\s]+)/);
        if (m) {
          clearTimeout(timer);
          resolve(m[1]);
        }
      });
      browser.once('exit', (code) => {
        clearTimeout(timer);
        reject(new Error(`Browser exited early (${code}): ${errBuf}`));
      });
    });
    browserWsUrl = devToolsWsBase;

    const cdpPort = new URL(devToolsWsBase).port;
    const targets = await (await fetch(`http://127.0.0.1:${cdpPort}/json/list`)).json();
    const pageTarget = targets.find((tg) => tg.type === 'page' && tg.webSocketDebuggerUrl);
    assert.ok(pageTarget, 'Expected a page target from CDP /json/list');

    cdp = await connectCdpWebSocket(pageTarget.webSocketDebuggerUrl);
    await cdp.call('Page.enable');
    await cdp.call('Runtime.enable');

    const evalExpr = async (expression) => {
      const res = await cdp.call('Runtime.evaluate', {
        expression,
        returnByValue: true,
        awaitPromise: true,
      });
      if (res?.exceptionDetails) {
        const detail =
          res.exceptionDetails.exception?.description ||
          res.exceptionDetails.text ||
          'Browser evaluation exception';
        throw new Error(detail);
      }
      return res?.result?.value;
    };

    const waitFor = async (expression, timeoutMs = 10_000) => {
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        const val = await evalExpr(expression);
        if (val) return val;
        await new Promise((r) => setTimeout(r, 100));
      }
      throw new Error(`Timed out waiting for browser condition: ${expression}`);
    };

    const waitForCondition = async (predicate, description, timeoutMs = 5_000) => {
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        if (predicate()) return true;
        await new Promise((r) => setTimeout(r, 50));
      }
      throw new Error(`Timed out waiting for condition: ${description}`);
    };

    // Dispatch real browser-trusted mouse clicks via CDP Input.dispatchMouseEvent (ev.isTrusted === true)
    const trustedClick = async (elementExpr) => {
      const rect = await evalExpr(`(() => {
        const el = (${elementExpr});
        if (!el) return null;
        el.scrollIntoView({ block: 'center', inline: 'center' });
        const r = el.getBoundingClientRect();
        return { x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width, h: r.height };
      })()`);
      assert.ok(rect && rect.w > 0 && rect.h > 0, `Expected visible clickable rect for: ${elementExpr}`);
      await cdp.call('Input.dispatchMouseEvent', {
        type: 'mouseMoved',
        x: rect.x,
        y: rect.y,
        button: 'left',
        clickCount: 1,
      });
      await cdp.call('Input.dispatchMouseEvent', {
        type: 'mousePressed',
        x: rect.x,
        y: rect.y,
        button: 'left',
        clickCount: 1,
      });
      await cdp.call('Input.dispatchMouseEvent', {
        type: 'mouseReleased',
        x: rect.x,
        y: rect.y,
        button: 'left',
        clickCount: 1,
      });
    };

    const trustedKey = async (key, code, windowsVirtualKeyCode, text = '') => {
      await cdp.call('Input.dispatchKeyEvent', {
        type: text ? 'keyDown' : 'rawKeyDown',
        key,
        code,
        ...(text ? { text, unmodifiedText: text } : {}),
        windowsVirtualKeyCode,
        nativeVirtualKeyCode: windowsVirtualKeyCode,
      });
      await cdp.call('Input.dispatchKeyEvent', {
        type: 'keyUp',
        key,
        code,
        windowsVirtualKeyCode,
        nativeVirtualKeyCode: windowsVirtualKeyCode,
      });
    };

    await cdp.call('Page.navigate', { url: `http://127.0.0.1:${harnessPort}/` });

    // 0. Credential-free static bundle boots in standby with zero Sidecar calls, then activates via settingsBridge + resolvePort
    await waitFor("Boolean(window.__e2eShadows?.root?.querySelector('.agy-inline-metric-btn')?.textContent?.includes('대기'))");
    assert.deepEqual(
      await evalExpr('window.__e2eNetUrls'),
      [],
      'Static immutable bundle must issue zero Sidecar calls while settingsBridge is in standby',
    );
    await evalExpr('window.__publishSettingsBridgeActive()');

    // 1. Live metrics via host-resolved port (ignoring stale 18910) & 99.7% -> 99% non-exceeded rounding
    await waitFor("Boolean(window.__e2eShadows?.root?.querySelector('.agy-inline-metric-btn')?.textContent?.includes('255.2K'))");
    const liveUrls = await evalExpr('window.__e2eNetUrls');
    assert.ok(liveUrls.length > 0 && liveUrls.every((u) => u.startsWith(`${sidecarUrl}/`)), `Expected all fetches to use resolvePort origin ${sidecarUrl}, got: ${JSON.stringify(liveUrls)}`);
    const ctxText = await evalExpr("window.__e2eShadows.root.querySelector('.agy-inline-metric-btn').textContent");
    assert.ok(ctxText.includes('99%'));

    // 1b. Subagent model pill renders on subagent-tab-conversation and hides again on main conversation-view
    assert.equal(
      await evalExpr("window.__e2eShadows.root.querySelector('.agy-inline-model-pill')?.style?.display"),
      'none',
      'Subagent model pill must remain hidden on main conversation-view',
    );
    await trustedClick("document.getElementById('sub-transcript')");
    await waitFor("window.__e2eShadows.root.querySelector('.agy-inline-model-pill')?.style?.display === '' && window.__e2eShadows.root.querySelector('.agy-inline-model-pill')?.textContent === 'Gemini 4 Flash (Subagent)'");
    await waitFor("Boolean(window.__e2eShadows.root.querySelector('.agy-inline-metric-btn')?.textContent?.includes('64.0K'))");
    const subPillInfo = await evalExpr(`(() => {
      const pill = window.__e2eShadows.root.querySelector('.agy-inline-model-pill');
      return {
        text: pill?.textContent || '',
        title: pill?.title || '',
        ariaLabel: pill?.getAttribute('aria-label') || '',
      };
    })()`);
    assert.equal(subPillInfo.text, 'Gemini 4 Flash (Subagent)');
    assert.ok(subPillInfo.title.includes('Gemini 4 Flash (Subagent)'));
    assert.equal(subPillInfo.ariaLabel, subPillInfo.title);

    await trustedClick("document.getElementById('main-transcript')");
    await waitFor("window.__e2eShadows.root.querySelector('.agy-inline-model-pill')?.style?.display === 'none' && Boolean(window.__e2eShadows.root.querySelector('.agy-inline-metric-btn')?.textContent?.includes('255.2K'))");

    // 2. Localized 5h HH:mm + Weekly quota + click forceRefresh
    const expectedBrowserQuota = await evalExpr(`(() => {
      const fmtHHMM = (iso) => {
        const d = new Date(iso);
        return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
      };
      const fmtDT = (iso) => {
        const d = new Date(iso);
        return String(d.getFullYear()) + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0') + ' ' + String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
      };
      return { hhmm5h: fmtHHMM('2099-11-23T14:00:00Z'), dt5h: fmtDT('2099-11-23T14:00:00Z'), dtWeekly: fmtDT('2099-11-30T00:00:00Z') };
    })()`);
    await waitFor(`window.__e2eShadows.root.textContent.includes('5시간 한도 85% (${expectedBrowserQuota.hhmm5h})')`);
    const quotaTooltips = await evalExpr(`(() => {
      const metrics = Array.from(window.__e2eShadows.root.querySelectorAll('.agy-inline-metric'));
      return {
        fiveHourTitle: metrics[metrics.length - 2]?.title || '',
        weeklyTitle: metrics[metrics.length - 1]?.title || '',
      };
    })()`);
    assert.ok(
      quotaTooltips.fiveHourTitle.includes(expectedBrowserQuota.dt5h),
      `Expected 5h quota tooltip to include localized dt5h (${expectedBrowserQuota.dt5h}), got: ${quotaTooltips.fiveHourTitle}`,
    );
    assert.ok(
      quotaTooltips.fiveHourTitle.includes(expectedBrowserQuota.dtWeekly),
      `Expected 5h quota tooltip to include localized dtWeekly (${expectedBrowserQuota.dtWeekly}), got: ${quotaTooltips.fiveHourTitle}`,
    );
    assert.equal(quotaTooltips.weeklyTitle, quotaTooltips.fiveHourTitle);
    // Untrusted programmatic .click() on quota refresh MUST be ignored
    const quotaReqsBeforeUntrusted = quotaRequests.filter((req) => req && req.forceRefresh === true).length;
    await evalExpr(`(() => {
      const metrics = Array.from(window.__e2eShadows.root.querySelectorAll('.agy-inline-metric'));
      metrics[metrics.length - 2].click();
    })()`);
    await new Promise((r) => setTimeout(r, 150));
    assert.equal(
      quotaRequests.filter((req) => req && req.forceRefresh === true).length,
      quotaReqsBeforeUntrusted,
      'Untrusted .click() on quota metric must NOT trigger Sidecar forceRefresh',
    );
    const quotaDoneBeforeClick = await evalExpr('window.__e2eQuotaCompleted');
    await trustedClick("Array.from(window.__e2eShadows.root.querySelectorAll('.agy-inline-metric')).slice(-2)[0]");
    await waitForCondition(
      () => quotaRequests.some((req) => req && req.forceRefresh === true),
      'trusted quota click forceRefresh request',
    );
    await waitFor(`window.__e2eQuotaCompleted > ${quotaDoneBeforeClick}`);
    assert.ok(quotaRequests.some((req) => req && req.forceRefresh === true));

    // 2a. Keyboard accessibility: quota5hEl & quotaEl are native <button type="button"> reachable via Tab with :focus-visible & Enter/Space activation
    const quotaBtnMeta = await evalExpr(`(() => {
      const btns = Array.from(window.__e2eShadows.root.querySelectorAll('.agy-inline-quota-refreshable'));
      return btns.map((b) => ({ tagName: b.tagName, type: b.type, tabIndex: b.tabIndex }));
    })()`);
    assert.deepEqual(quotaBtnMeta, [
      { tagName: 'BUTTON', type: 'button', tabIndex: 0 },
      { tagName: 'BUTTON', type: 'button', tabIndex: 0 },
    ]);

    await evalExpr("window.__e2eShadows.root.querySelector('.agy-inline-metric-btn').focus()");
    await trustedKey('Tab', 'Tab', 9);
    const focus5h = await evalExpr(`(() => {
      const btns = Array.from(window.__e2eShadows.root.querySelectorAll('.agy-inline-quota-refreshable'));
      const b = btns[0];
      const cs = getComputedStyle(b);
      return {
        isActive: window.__e2eShadows.root.activeElement === b,
        focusVisible: b.matches(':focus-visible'),
        outlineStyle: cs.outlineStyle,
        outlineWidth: cs.outlineWidth,
      };
    })()`);
    assert.equal(focus5h.isActive, true, 'Tab from ctxBtn must focus quota5hEl');
    assert.equal(focus5h.focusVisible, true, 'quota5hEl must match :focus-visible after Tab');
    assert.equal(focus5h.outlineStyle, 'solid', 'quota5hEl must apply explicit solid :focus-visible outline');
    assert.equal(focus5h.outlineWidth, '2px', 'quota5hEl must apply 2px :focus-visible outline');

    const forceBeforeEnter = quotaRequests.filter((req) => req && req.forceRefresh === true).length;
    await evalExpr(`(() => {
      const b = window.__e2eShadows.root.querySelectorAll('.agy-inline-quota-refreshable')[0];
      b.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    })()`);
    await new Promise((r) => setTimeout(r, 120));
    assert.equal(
      quotaRequests.filter((req) => req && req.forceRefresh === true).length,
      forceBeforeEnter,
      'Untrusted synthetic Enter KeyboardEvent must NOT trigger forceRefresh',
    );

    const quotaDoneBeforeEnter = await evalExpr('window.__e2eQuotaCompleted');
    await trustedKey('Enter', 'Enter', 13, '\r');
    await waitForCondition(
      () => quotaRequests.filter((req) => req && req.forceRefresh === true).length > forceBeforeEnter,
      'trusted Enter key forceRefresh on quota5hEl',
    );
    await waitFor(`window.__e2eQuotaCompleted > ${quotaDoneBeforeEnter}`);
    const forceAfterEnter = quotaRequests.filter((req) => req && req.forceRefresh === true).length;

    await trustedKey('Tab', 'Tab', 9);
    const focusWeekly = await evalExpr(`(() => {
      const btns = Array.from(window.__e2eShadows.root.querySelectorAll('.agy-inline-quota-refreshable'));
      const b = btns[1];
      const cs = getComputedStyle(b);
      return {
        isActive: window.__e2eShadows.root.activeElement === b,
        focusVisible: b.matches(':focus-visible'),
        outlineStyle: cs.outlineStyle,
        outlineWidth: cs.outlineWidth,
      };
    })()`);
    assert.equal(focusWeekly.isActive, true, 'Tab from quota5hEl must focus quotaEl');
    assert.equal(focusWeekly.focusVisible, true, 'quotaEl must match :focus-visible after Tab');
    assert.equal(focusWeekly.outlineStyle, 'solid', 'quotaEl must apply explicit solid :focus-visible outline');
    assert.equal(focusWeekly.outlineWidth, '2px', 'quotaEl must apply 2px :focus-visible outline');

    const quotaDoneBeforeSpace = await evalExpr('window.__e2eQuotaCompleted');
    await trustedKey(' ', 'Space', 32, ' ');
    await waitForCondition(
      () => quotaRequests.filter((req) => req && req.forceRefresh === true).length > forceAfterEnter,
      'trusted Space key forceRefresh on quotaEl',
    );
    await waitFor(`window.__e2eQuotaCompleted > ${quotaDoneBeforeSpace}`);

    // 2b. World 998 global window.statusbarAddons is NOT exposed & window.fetch is never called
    const addonsGlobalCheck = await evalExpr(`(() => ({
      hasOwn: Object.prototype.hasOwnProperty.call(window, 'statusbarAddons'),
      valueIsUndefined: window.statusbarAddons === undefined,
      windowFetchCalls: window.__e2eWindowFetchCalls,
    }))()`);
    assert.deepEqual(addonsGlobalCheck, {
      hasOwn: false,
      valueIsUndefined: true,
      windowFetchCalls: 0,
    });

    // 3. host.statusbar delegation renders peer plugin button in Shadow DOM
    const peerDelegatedOk = await evalExpr(`(() => {
      const svc = window.__e2eShadows.services.get('host.statusbar')?.impl;
      if (!svc) return false;
      svc.registerItem({ pluginId: 'e2e-peer', id: 'tr', label: '번역:구글', badge: 'KO', align: 'right' });
      const btn = window.__e2eShadows.root.querySelector('[data-status-plugin-id="e2e-peer"]');
      return Boolean(btn && btn.textContent.includes('번역:구글') && btn.textContent.includes('KO'));
    })()`);
    assert.equal(peerDelegatedOk, true);

    // 4. Tier-3 Quick Popover: untrusted .click() blocked, trusted click opens 2-tab popover, invalid 'abc' rejected, '32,000' saves cleanly
    await evalExpr("window.__e2eShadows.root.querySelector('.agy-inline-metric-btn').click()");
    await new Promise((r) => setTimeout(r, 150));
    assert.equal(
      await evalExpr("window.__e2eShadows.popover === null"),
      true,
      'Untrusted .click() on ctxBtn must NOT open context popup',
    );
    await trustedClick("window.__e2eShadows.root.querySelector('.agy-inline-metric-btn')");
    await waitFor("Boolean(window.__e2eShadows.popover?.querySelector('[data-ag-node-id=\"ctx-custom-input\"]'))");
    const inputType = await evalExpr("window.__e2eShadows.popover.querySelector('[data-ag-node-id=\"ctx-custom-input\"]').type");
    assert.equal(inputType, 'text');

    // Untrusted .click() inside Tier-3 popover MUST be ignored
    await evalExpr(`(() => {
      const inp = window.__e2eShadows.popover.querySelector('[data-ag-node-id="ctx-custom-input"]');
      inp.focus();
      inp.value = 'abc';
      inp.dispatchEvent(new Event('input', { bubbles: true }));
      window.__e2eShadows.popover.querySelector('[data-ag-node-id="ctx-apply-btn"]').click();
    })()`);
    await new Promise((r) => setTimeout(r, 120));
    assert.equal(
      await evalExpr("window.__e2eShadows.popover.querySelector('[data-ag-node-id=\"ctx-feedback\"]').hidden"),
      true,
      'Untrusted .click() on ctx-apply-btn must be ignored',
    );

    await trustedClick("window.__e2eShadows.popover.querySelector('[data-ag-node-id=\"ctx-apply-btn\"]')");
    await waitFor("window.__e2eShadows.popover.querySelector('[data-ag-node-id=\"ctx-feedback\"]')?.getAttribute('data-variant') === 'danger'");
    assert.equal(settingsUpdates.length, 0);

    await evalExpr(`(() => {
      const inp = window.__e2eShadows.popover.querySelector('[data-ag-node-id="ctx-custom-input"]');
      inp.value = '32,000';
      inp.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    await trustedClick("window.__e2eShadows.popover.querySelector('[data-ag-node-id=\"ctx-apply-btn\"]')");
    await waitFor("window.__e2eShadows.popover.querySelector('[data-ag-node-id=\"ctx-feedback\"]')?.textContent?.includes('저장')");
    assert.deepEqual(settingsUpdates[0], { sessionLimit: { sessionId: 'sess-e2e-1', limit: 32_000 } });

    // Switch to Settings tab inside Quick Popover -> human-friendly '자동 연동' badge (no raw host.statusbar)
    await trustedClick("window.__e2eShadows.popover.querySelector('[data-ag-node-id=\"pop-tab-settings\"]')");
    await waitFor("window.__e2eShadows.popover.querySelector('[data-ag-node-id=\"pop-tab-settings\"]')?.getAttribute('aria-selected') === 'true'");
    const quickSettingsText = await evalExpr("window.__e2eShadows.popover.textContent");
    assert.equal(quickSettingsText.includes('자동 연동'), true);
    assert.equal(quickSettingsText.includes('host.statusbar'), false);

    // 5. Tier-3 Unified Full Settings Canvas: opens from Quick Popover with ZERO nested modal, ZERO Remote Bridge on Desktop, and direct inline Global Limits
    await trustedClick("window.__e2eShadows.popover.querySelector('[data-ag-node-id=\"set-open-global-btn\"]')");
    await waitFor("Boolean(window.__e2eShadows.settings?.querySelector('[data-ag-node-id=\"gm-models-list\"] button'))");
    assert.equal(
      await evalExpr("window.__e2eShadows.modal === null"),
      true,
      'Opening Full Settings Canvas must not open a nested second modal',
    );
    const desktopSettingsText = await evalExpr("window.__e2eShadows.settings.textContent");
    assert.equal(desktopSettingsText.includes('원격 Sidecar 연결'), false);
    assert.equal(desktopSettingsText.includes('원격 호스트 브리지'), false);

    // 6. Inline Per-Model Delete button retains focus across 2+ live poll ticks & host header [한국어|EN] switch syncs title + canvas
    await evalExpr(`(() => {
      const delBtn = Array.from(window.__e2eShadows.settings.querySelectorAll('[data-ag-node-id="gm-models-list"] button'))
        .find((b) => b.textContent === '삭제');
      window.__focusedDelBtn = delBtn;
      delBtn.focus();
    })()`);
    assert.equal(await evalExpr("window.__e2eShadows.settings.activeElement === window.__focusedDelBtn"), true);
    await new Promise((r) => setTimeout(r, 2_300));
    assert.equal(
      await evalExpr("window.__e2eShadows.settings.activeElement === window.__focusedDelBtn && window.__focusedDelBtn.isConnected"),
      true,
      'Inline Per-Model Delete button must retain focus across 2+ live poll ticks',
    );
    assert.equal(
      await evalExpr("window.__e2eShadows.settings.querySelector('[data-ag-node-id=\"set-lang-select\"]') === null"),
      true,
      'Settings body must omit duplicate language selector (delegated to Extenra v3.3.2+ header toggle)',
    );
    await trustedClick("window.__e2eShadows.settings.querySelector('[data-mock-host-control=\"locale-switch\"] [data-mock-host-lang=\"en\"]')");
    await waitFor("window.__e2eShadows.settings.querySelector('.ag-ui-title')?.textContent === 'Statusbar' && window.__e2eShadows.settings.textContent.includes('Compaction')");
    await trustedClick("window.__e2eShadows.settings.querySelector('[data-mock-host-control=\"locale-switch\"] [data-mock-host-lang=\"ko\"]')");
    await waitFor("window.__e2eShadows.settings.querySelector('.ag-ui-title')?.textContent === '상태바' && window.__e2eShadows.settings.textContent.includes('컴팩션 설정')");

    // 6b. autoCompactWhileRunning segmented control persists 'defer' without stale snapshot clobber
    await trustedClick("window.__e2eShadows.settings.querySelector('[data-ag-node-id=\"set-autocompact-mode\"] [data-ag-segment-value=\"defer\"]')");
    await waitFor("window.__e2eShadows.settings.querySelector('[data-ag-node-id=\"set-autocompact-mode\"] [data-ag-segment-value=\"defer\"]')?.getAttribute('aria-pressed') === 'true'");
    await waitForCondition(
      () => settingsUpdates.some((u) => u && u.autoCompactWhileRunning === 'defer'),
      'POST /api/settings/update { autoCompactWhileRunning: "defer" }',
    );
    assert.ok(
      settingsUpdates.some((u) => u && u.autoCompactWhileRunning === 'defer'),
      'Clicking defer segment must persist { autoCompactWhileRunning: "defer" } via /api/settings/update',
    );
    await new Promise((r) => setTimeout(r, 1_200));
    assert.equal(
      await evalExpr("window.__e2eShadows.settings.querySelector('[data-ag-node-id=\"set-autocompact-mode\"] [data-ag-segment-value=\"defer\"]')?.getAttribute('aria-pressed')"),
      'true',
      'autoCompactWhileRunning selection must remain "defer" across live snapshot polls',
    );

    // 7. Disconnect indicator visible even when stale snapshot exists
    failSnapshots = true;
    await waitFor("window.__e2eShadows.root.textContent.includes('재연결')", 8_000);
    assert.ok(sidecarPort > 0);
    assert.deepEqual(
      brokerSeenTokenHeaders,
      [],
      'Browser renderer must send zero x-statusbar-token headers over Extenra v5.0.0 broker proxy',
    );
  } finally {
    harnessServer.closeAllConnections?.();
    await new Promise((resolve) => harnessServer.close(resolve));
    await sidecar.close();
    await shutdownHeadlessBrowser(browserWsUrl, cdp, browser, userDataDir);
  }
}));

test('TC-UI-INLINE-01: real Headless Chromium verifies inline Settings Shadow DOM dark/light scrollbar color-scheme, symmetric card layout, inline title, and bottom scroll padding', async (t) => {
  const browserPath = findHeadlessBrowser();
  if (!browserPath) {
    if (process.env.CI === 'true') {
      assert.fail('Headless Chromium/Chrome/Edge is required on CI runners');
    }
    t.skip('No local Chromium/Chrome/Edge binary installed on this host');
    return;
  }

  // Replicates Extenra mountInlinePage Shadow DOM host CSS (`:host { all: initial; }` + `.ag-inline-page--canvas` + `.ag-inline-body`)
  const hostInlinePaneCss = `
    :host { all: initial; display: block; width: 100%; height: 100%; box-sizing: border-box; }
    *, *::before, *::after { box-sizing: border-box; }
    .ag-inline-page { display: flex; flex-direction: column; gap: 16px; padding: 24px 32px 28px 28px; max-width: 880px; height: 100%; overflow-y: auto; }
    .ag-inline-page--canvas { padding: 18px 28px 28px 28px; max-width: 1040px; gap: 12px; }
    .ag-inline-header { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding-right: 36px; }
    .ag-inline-header--compact { padding-bottom: 6px; border-bottom: none; }
    .ag-inline-body { display: flex; flex-direction: column; gap: 12px; flex: 1 1 auto; min-height: 0; }
  `;

  const html = `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<style>
  html, body { margin: 0; padding: 0; width: 100%; height: 100%; background: #050506; overflow: hidden; }
  #pane { width: 810px; height: 760px; background: #0d0f14; overflow: hidden; }
</style>
</head>
<body>
<div id="pane"></div>
<script>
const createInlineI18n = ${createInlineI18n.toString()};
const E = ${JSON.stringify(RENDERER_ENUMS)};
const createSurfaceViews = ${createSurfaceViews.toString()};
const HOST_INLINE_CSS = ${JSON.stringify(hostInlinePaneCss)};
const OVERLAY_SURFACE_STYLES = ${JSON.stringify(OVERLAY_SURFACE_STYLES)};

const pane = document.getElementById('pane');
const hostEl = document.createElement('div');
hostEl.style.width = '100%';
hostEl.style.height = '100%';
hostEl.style.overflow = 'hidden';
const sr = hostEl.attachShadow({ mode: 'open' });
pane.appendChild(hostEl);

const hostStyle = document.createElement('style');
hostStyle.textContent = HOST_INLINE_CSS;
sr.appendChild(hostStyle);

const pageWrap = document.createElement('div');
pageWrap.className = 'ag-inline-page ag-inline-page--canvas';
const header = document.createElement('div');
header.className = 'ag-inline-header ag-inline-header--compact';
const bodyEl = document.createElement('div');
bodyEl.className = 'ag-inline-body';
pageWrap.append(header, bodyEl);
sr.appendChild(pageWrap);

const i18n = createInlineI18n('ko');
const views = createSurfaceViews({
  doc: document,
  i18n,
  injectOverlayStyle(containerEl) {
    const root = containerEl.getRootNode();
    const s = document.createElement('style');
    s.setAttribute('data-agy-surface-style', '1');
    s.textContent = OVERLAY_SURFACE_STYLES;
    root.appendChild(s);
  },
});

const view = views.mountSettingsCanvas(bodyEl, {
  themeMode: 'dark',
  mode: 'full',
  isInlineSettings: true,
  isRemoteWeb: false,
  handlers: {},
});
view.update({
  defaultCustomLimit: 512000,
  defaultLimitInput: '512000',
  defaultPreset: '512000',
  modelLimits: [],
  currentModelName: 'Gemini 4 Neon (High)',
  autoCompact: true,
  autoCompactWhileRunning: 'resume',
  addonsList: [{ id: 'peer:1', label: 'Peer', source: 'peer', delegated: true, enabled: true }],
  updateInfo: {
    visible: true,
    supported: true,
    checking: false,
    applying: false,
    badgeText: '최신 버전',
    badgeVariant: 'success',
    summaryText: '현재 v3.9.0 · 최신 버전입니다.',
    metaText: '마지막 확인 2026-12-01 19:35',
    canApply: false,
    canOpenReleaseNotes: false,
  },
});

window.__measureInline = () => {
  const pageRect = pageWrap.getBoundingClientRect();
  const cardRect = view.getElementById('gm-default-sec').getBoundingClientRect();
  const updMeta = view.getElementById('set-update-meta');
  const pageStyle = getComputedStyle(pageWrap);
  const metaStyle = getComputedStyle(updMeta);
  pageWrap.scrollTop = pageWrap.scrollHeight;
  const updAfterScroll = view.getElementById('set-updates-sec').getBoundingClientRect();
  const darkColorScheme = pageStyle.colorScheme;
  const darkScrollbarWidth = pageStyle.scrollbarWidth;

  view.setTheme('light');
  const lightColorScheme = getComputedStyle(pageWrap).colorScheme;
  view.setTheme('dark');

  return {
    darkColorScheme,
    lightColorScheme,
    darkScrollbarWidth,
    cardLeft: Math.round(cardRect.left),
    rightGap: Math.round(pageWrap.clientWidth - cardRect.right),
    titleText: view.getElementById('set-inline-title')?.textContent || '',
    metaMarginTop: metaStyle.marginTop,
    metaMarginBottom: metaStyle.marginBottom,
    bottomBreathingRoom: Math.round(pageRect.bottom - updAfterScroll.bottom),
  };
};
</script>
</body>
</html>`;

  const harnessServer = http.createServer((_req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(html);
  });
  await new Promise((resolve) => harnessServer.listen(0, '127.0.0.1', resolve));
  const harnessPort = harnessServer.address().port;
  const userDataDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'agy-inline-e2e-'));
  const browser = spawn(
    browserPath,
    [
      '--headless=new',
      '--disable-gpu',
      '--disable-crash-reporter',
      '--no-first-run',
      '--no-default-browser-check',
      '--remote-debugging-port=0',
      `--user-data-dir=${userDataDir}`,
      '--window-size=840,800',
      `http://127.0.0.1:${harnessPort}/`,
    ],
    { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true },
  );

  let cdp = null;
  let browserWsUrl = '';
  try {
    let wsUrl = '';
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('CDP startup timeout')), 25_000);
      const onData = (d) => {
        const m = /DevTools listening on (ws:\/\/[^\s]+)/.exec(d.toString());
        if (m) {
          clearTimeout(timer);
          wsUrl = m[1];
          browserWsUrl = wsUrl;
          resolve();
        }
      };
      browser.stderr.on('data', onData);
      browser.stdout.on('data', onData);
    });
    const cdpPort = new URL(wsUrl).port;
    const targets = await new Promise((resolve, reject) => {
      http.get(`http://127.0.0.1:${cdpPort}/json`, (res) => {
        let body = '';
        res.on('data', (c) => (body += c));
        res.on('end', () => resolve(JSON.parse(body)));
      }).on('error', reject);
    });
    const pageTarget = targets.find((tg) => tg.type === 'page');
    assert.ok(pageTarget?.webSocketDebuggerUrl);
    cdp = await connectCdpWebSocket(pageTarget.webSocketDebuggerUrl);
    const deadline = Date.now() + 10_000;
    let ready = false;
    while (Date.now() < deadline) {
      const probe = await cdp.call('Runtime.evaluate', {
        expression: 'typeof window.__measureInline === "function"',
        returnByValue: true,
      });
      if (probe?.result?.value === true) {
        ready = true;
        break;
      }
      await new Promise((r) => setTimeout(r, 100));
    }
    assert.equal(ready, true, 'Inline settings E2E page must finish loading window.__measureInline');

    const evalRes = await cdp.call('Runtime.evaluate', {
      expression: 'JSON.stringify(window.__measureInline())',
      returnByValue: true,
    });
    assert.equal(typeof evalRes?.result?.value, 'string', `Expected JSON payload from __measureInline, got ${JSON.stringify(evalRes)}`);
    const m = JSON.parse(evalRes.result.value);
    assert.equal(m.darkColorScheme, 'dark', 'Inline settings page must enforce dark color-scheme to prevent light-mode white scrollbar');
    assert.equal(m.lightColorScheme, 'light', 'Inline settings page must switch color-scheme to light in light theme');
    assert.equal(m.darkScrollbarWidth, 'thin', 'Inline settings page must use thin scrollbar styling');
    assert.ok(
      Math.abs(m.cardLeft - m.rightGap) <= 2,
      `Cards must align symmetrically inside inline pane (left=${m.cardLeft}, rightGap=${m.rightGap})`,
    );
    assert.equal(m.titleText, '상태바', 'Inline settings page must display localized page heading');
    assert.equal(m.metaMarginTop, '0px');
    assert.equal(m.metaMarginBottom, '0px');
    assert.ok(
      m.bottomBreathingRoom >= 20,
      `Bottom Updates card must retain >=20px bottom breathing room after scroll (got ${m.bottomBreathingRoom}px)`,
    );
  } finally {
    harnessServer.closeAllConnections?.();
    await new Promise((resolve) => harnessServer.close(resolve));
    await shutdownHeadlessBrowser(browserWsUrl, cdp, browser, userDataDir);
  }
});
