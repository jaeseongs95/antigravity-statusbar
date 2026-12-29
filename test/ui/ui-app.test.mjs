import assert from 'node:assert/strict';
import { execFile, execFileSync, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { createAddonRegistry } from '../../src/adapters/antigravity/addon/addon-bridge.mjs';
import { createBarController } from '../../src/adapters/antigravity/addon/bar-controller.mjs';
import { createBarView } from '../../src/adapters/antigravity/addon/bar-view.mjs';
import { createInlineI18n } from '../../src/adapters/antigravity/addon/i18n.mjs';
import { createSidecarServer } from '../../src/adapters/antigravity/sidecar-entry.mjs';
import { installUiBridge, renderUiBridgeScript } from '../../src/adapters/antigravity/ui-bridge.mjs';
import { createStatusbarApp } from '../../src/ui/app.js';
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

/**
 * Minimal deterministic DOM mock for headless Node verification of src/ui/app.js
 * without external browser binaries (session isolation, XSS safety, and listener cleanup).
 */
function createMockElement(tag = 'div', id = '') {
  const listeners = new Map();
  const attrs = new Map();
  const classSet = new Set();

  const el = {
    tagName: tag.toUpperCase(),
    id,
    value: '',
    disabled: false,
    textContent: '',
    style: {},
    children: [],
    options: [],
    get firstChild() {
      return this.children[0] || null;
    },
    get className() {
      return Array.from(classSet).join(' ');
    },
    set className(val) {
      classSet.clear();
      for (const cls of String(val || '').split(/\s+/).filter(Boolean)) {
        classSet.add(cls);
      }
    },
    classList: {
      add: (c) => classSet.add(c),
      remove: (c) => classSet.delete(c),
      contains: (c) => classSet.has(c),
      toggle: (c, force) => {
        if (force === undefined) {
          if (classSet.has(c)) classSet.delete(c);
          else classSet.add(c);
        } else if (force) {
          classSet.add(c);
        } else {
          classSet.delete(c);
        }
      },
    },
    appendChild(child) {
      this.children.push(child);
      if (child.tagName === 'OPTION') {
        this.options.push(child);
      }
      return child;
    },
    removeChild(child) {
      const idx = this.children.indexOf(child);
      if (idx >= 0) this.children.splice(idx, 1);
      const optIdx = this.options.indexOf(child);
      if (optIdx >= 0) this.options.splice(optIdx, 1);
      return child;
    },
    setAttribute(k, v) {
      attrs.set(k, String(v));
    },
    getAttribute(k) {
      return attrs.get(k) ?? null;
    },
    addEventListener(type, fn, opts) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
      if (opts?.signal) {
        opts.signal.addEventListener('abort', () => {
          listeners.get(type)?.delete(fn);
        });
      }
    },
    async dispatch(type) {
      for (const fn of Array.from(listeners.get(type) || [])) {
        await fn({ target: this });
      }
    },
    listenerCount(type) {
      return listeners.get(type)?.size || 0;
    },
  };
  return el;
}

function createMockDocument() {
  const ids = [
    'app',
    'panel-title',
    'conn-badge',
    'btn-locale',
    'lbl-session',
    'session-mode-badge',
    'session-select',
    'lbl-context',
    'context-pct',
    'context-progress',
    'context-progress-fill',
    'context-tokens',
    'context-limit-tag',
    'soft-limit-banner',
    'soft-limit-banner-text',
    'btn-compact',
    'btn-context-detail',
    'compact-status',
    'context-detail-panel',
    'lbl-detail-title',
    'detail-steps',
    'detail-model',
    'breakdown-list',
    'lbl-custom-limit',
    'limit-scope-select',
    'limit-preset-select',
    'limit-custom-input',
    'btn-apply-limit',
    'limit-feedback',
    'lbl-cache',
    'cache-pct',
    'cache-detail',
    'lbl-quota',
    'quota-stale-badge',
    'quota-groups',
  ];

  const byId = new Map();
  for (const id of ids) {
    const node = createMockElement('div', id);
    byId.set(id, node);
  }
  const scopeSelect = byId.get('limit-scope-select');
  scopeSelect.appendChild(createMockElement('option'));
  scopeSelect.appendChild(createMockElement('option'));
  scopeSelect.value = 'session';

  const docListeners = new Map();

  return {
    byId,
    hidden: false,
    documentElement: { lang: 'en' },
    getElementById: (id) => byId.get(id) || null,
    createElement: (tag) => createMockElement(tag),
    addEventListener(type, fn, opts) {
      if (!docListeners.has(type)) docListeners.set(type, new Set());
      docListeners.get(type).add(fn);
      if (opts?.signal) {
        opts.signal.addEventListener('abort', () => docListeners.get(type)?.delete(fn));
      }
    },
    docListenerCount(type) {
      return docListeners.get(type)?.size || 0;
    },
  };
}

test('UI controller renders metrics safely via textContent, toggles EN/KO, enforces session isolation, and cleans up listeners on dispose', async () => {
  const doc = createMockDocument();
  const win = createMockElement('window');

  const xssTitle = '<img src=x onerror=alert(1)>';
  const bridge = {
    getSettings: async () => ({ locale: 'en' }),
    updateSettings: async (patch) => ({ locale: patch.locale || 'en' }),
    listSessions: async () => ({
      sessions: [
        { sessionId: 'sess-1', title: xssTitle },
        { sessionId: 'sess-2', title: 'Second' },
      ],
    }),
    getSessionSnapshot: async (sid) => ({
      sessionId: sid,
      usedTokens: sid === 'sess-1' ? 140_000 : 20_000,
      effectiveLimit: 128_000,
      limitSource: 'session',
      usagePercent: sid === 'sess-1' ? 109.4 : 15.6,
      thresholdLevel: sid === 'sess-1' ? 'exceeded' : 'normal',
      exceededSoftLimit: sid === 'sess-1',
      cacheHitPercent: 91.2,
      cacheReadTokens: 100_000,
      inputTokens: 9_600,
      modelName: 'gemini-2.5-pro',
      stepCount: 12,
      tokenBreakdown: [{ key: 'sys', label: 'System Prompt', tokens: 4000 }],
      compaction: { inProgress: false, status: 'idle' },
      locale: 'en',
    }),
    getQuotaSummary: async () => ({
      available: true,
      stale: false,
      groups: [
        {
          label: 'Gemini Models',
          buckets: [{ window: '5h', remainingPercent: 80, resetTime: '2026-11-19T05:00:00Z' }],
        },
      ],
    }),
    requestCompaction: async (sid) => ({ accepted: true, sessionId: sid }),
  };

  const app = createStatusbarApp({ doc, win, bridge });
  try {
    await app.start();

    // XSS string stays literal textContent in option
    assert.equal(doc.byId.get('session-select').options[0].textContent.includes(xssTitle), true);
    // Soft limit banner visible when exceeded
    assert.equal(doc.byId.get('soft-limit-banner').classList.contains('hidden'), false);
    assert.equal(doc.byId.get('context-pct').textContent, '109.4%');
    assert.equal(doc.byId.get('cache-pct').textContent, '91.2%');

    // Locale toggle EN -> KO
    await doc.byId.get('btn-locale').dispatch('click');
    assert.equal(doc.documentElement.lang, 'ko');
    assert.equal(doc.byId.get('panel-title').textContent, '상태바');

    // Switch session manually -> updates strictly to sess-2
    doc.byId.get('session-select').value = 'sess-2';
    await doc.byId.get('session-select').dispatch('change');
    assert.equal(app.state.selectionMode, 'manual');
    assert.equal(doc.byId.get('context-pct').textContent, '15.6%');
    assert.equal(doc.byId.get('soft-limit-banner').classList.contains('hidden'), true);
  } finally {
    // dispose removes all listeners via AbortController
    app.dispose();
  }
  assert.equal(doc.byId.get('btn-locale').listenerCount('click'), 0);
  assert.equal(doc.byId.get('btn-compact').listenerCount('click'), 0);
  assert.equal(doc.docListenerCount('visibilitychange'), 0);
});

test('/bridge.js strips ?token= via history.replaceState and retains token on reload via sessionStorage', () => {
  const scriptCode = renderUiBridgeScript();
  const storage = new Map();
  let replacedUrl = null;

  const makeWindow = (href) => {
    const win = {
      location: { href },
      sessionStorage: {
        getItem: (k) => (storage.has(k) ? storage.get(k) : null),
        setItem: (k, v) => storage.set(k, String(v)),
      },
      history: {
        replaceState: (_state, _title, nextUrl) => {
          replacedUrl = nextUrl;
        },
      },
      URL,
    };
    win.window = win;
    return win;
  };

  const syntaxDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-uibridge-syntax-'));
  try {
    const scriptPath = path.join(syntaxDir, 'bridge.js');
    fs.writeFileSync(scriptPath, scriptCode, 'utf8');
    assert.doesNotThrow(() => execFileSync(process.execPath, ['--check', scriptPath], { stdio: 'pipe' }));
  } finally {
    fs.rmSync(syntaxDir, { recursive: true, force: true });
  }

  // First load with ?token=...
  const win1 = makeWindow('http://127.0.0.1:41234/?token=abcdefghijklmnop123456');
  installUiBridge(win1, URL);
  assert.equal(win1.__STATUSBAR_HOST_BRIDGE__.hasToken(), true);
  assert.equal(replacedUrl, '/');

  // Reload without ?token= in URL -> still authenticated via sessionStorage
  const win2 = makeWindow('http://127.0.0.1:41234/');
  installUiBridge(win2, URL);
  assert.equal(win2.__STATUSBAR_HOST_BRIDGE__.hasToken(), true);

  // If history.replaceState throws in restricted webview, authToken MUST still be retained!
  const winThrow = {
    location: { href: 'http://127.0.0.1:41234/?token=retained-token-after-throw-1234' },
    sessionStorage: { getItem: () => null, setItem: () => {} },
    history: {
      replaceState: () => {
        throw new Error('SecurityError: replaceState blocked');
      },
    },
    URL,
  };
  winThrow.window = winThrow;
  installUiBridge(winThrow, URL);
  assert.equal(winThrow.__STATUSBAR_HOST_BRIDGE__.hasToken(), true);
});

test('session switch clears transient feedback, blocks stale async compact/limit errors, distinguishes backend save failure, and syncs limit inputs', async () => {
  const doc = createMockDocument();
  const win = createMockElement('window');

  let rejectCompact;
  const compactPromise = new Promise((_resolve, reject) => {
    rejectCompact = reject;
  });
  let rejectLimit;
  let limitShouldFail = false;

  const bridge = {
    getSettings: async () => ({ locale: 'en' }),
    updateSettings: () => {
      if (limitShouldFail) {
        return new Promise((_resolve, reject) => {
          rejectLimit = reject;
        });
      }
      return Promise.resolve({ locale: 'en' });
    },
    listSessions: async () => ({
      sessions: [
        { sessionId: 'sess-1', title: 'First' },
        { sessionId: 'sess-2', title: 'Second' },
      ],
    }),
    getSessionSnapshot: async (sid) => ({
      sessionId: sid,
      usedTokens: 10_000,
      effectiveLimit: 100_000,
      customLimit: sid === 'sess-1' ? 128_000 : null,
      limitSource: sid === 'sess-1' ? 'session' : 'host',
      usagePercent: 10,
      thresholdLevel: 'normal',
      exceededSoftLimit: false,
      cacheHitPercent: 50,
      cacheReadTokens: 5000,
      inputTokens: 5000,
      modelName: 'gemini-2.5-pro',
      stepCount: 3,
      tokenBreakdown: [],
      compaction: { inProgress: false, status: 'idle' },
      locale: 'en',
    }),
    getQuotaSummary: async () => ({ available: false, stale: false, groups: [] }),
    requestCompaction: () => compactPromise,
  };

  const app = createStatusbarApp({ doc, win, bridge });
  await app.start();

  // Limit input synced on initial session load
  assert.equal(doc.byId.get('limit-custom-input').value, '128000');

  // Second refreshSessions with identical list must NOT recreate <option> nodes
  const firstOptRef = doc.byId.get('session-select').options[0];
  await app.refreshSessions();
  assert.equal(doc.byId.get('session-select').options[0], firstOptRef);

  // Backend save error shows limitSaveFailed (NOT integer validation error!)
  limitShouldFail = true;
  doc.byId.get('limit-custom-input').value = '256000';
  const failLimitClick = doc.byId.get('btn-apply-limit').dispatch('click');
  rejectLimit(new Error('HTTP 503'));
  await failLimitClick;
  assert.equal(doc.byId.get('limit-feedback').textContent, 'Failed to save limit.');

  // Trigger compact + limit save on sess-1, then switch to sess-2 BEFORE both reject
  const compactClick = doc.byId.get('btn-compact').dispatch('click');
  const limitClick2 = doc.byId.get('btn-apply-limit').dispatch('click');
  assert.equal(doc.byId.get('compact-status').classList.contains('hidden'), false);

  doc.byId.get('session-select').value = 'sess-2';
  await doc.byId.get('session-select').dispatch('change');
  // transient feedback cleared and limit input synced to sess-2 (empty/host default)
  assert.equal(doc.byId.get('compact-status').classList.contains('hidden'), true);
  assert.equal(doc.byId.get('limit-feedback').classList.contains('hidden'), true);
  assert.equal(doc.byId.get('limit-custom-input').value, '');

  // Reject sess-1's stale compaction & limit requests -> MUST NOT contaminate sess-2!
  rejectCompact(new Error('network failed'));
  rejectLimit(new Error('HTTP 500'));
  await Promise.all([compactClick, limitClick2]);
  assert.equal(doc.byId.get('compact-status').classList.contains('hidden'), true);
  assert.equal(doc.byId.get('limit-feedback').classList.contains('hidden'), true);

  app.dispose();
});

/**
 * Minimal CDP WebSocket client over Node built-in http Upgrade (works on Node 20, 22, 24).
 */
function connectCdpWebSocket(wsUrl) {
  return new Promise((resolve, reject) => {
    const parsed = new URL(wsUrl);
    const key = crypto.randomBytes(16).toString('base64');
    const req = http.request({
      hostname: parsed.hostname,
      port: Number(parsed.port),
      path: parsed.pathname + parsed.search,
      headers: {
        Connection: 'Upgrade',
        Upgrade: 'websocket',
        'Sec-WebSocket-Key': key,
        'Sec-WebSocket-Version': '13',
      },
    });

    req.on('error', reject);
    req.on('upgrade', (_res, socket, head) => {
      let buf = head && head.length ? Buffer.from(head) : Buffer.alloc(0);
      let nextId = 1;
      const pending = new Map();

      function parseFrames() {
        while (buf.length >= 2) {
          const opcode = buf[0] & 0x0f;
          const masked = (buf[1] & 0x80) !== 0;
          let len = buf[1] & 0x7f;
          let offset = 2;
          if (len === 126) {
            if (buf.length < 4) return;
            len = buf.readUInt16BE(2);
            offset = 4;
          } else if (len === 127) {
            if (buf.length < 10) return;
            len = Number(buf.readBigUInt64BE(2));
            offset = 10;
          }
          const maskLen = masked ? 4 : 0;
          if (buf.length < offset + maskLen + len) return;
          const payload = buf.subarray(offset + maskLen, offset + maskLen + len);
          buf = buf.subarray(offset + maskLen + len);

          if (opcode === 0x01) {
            try {
              const msg = JSON.parse(payload.toString('utf8'));
              if (msg.id && pending.has(msg.id)) {
                const { res: r, rej } = pending.get(msg.id);
                pending.delete(msg.id);
                if (msg.error) rej(new Error(msg.error.message || 'CDP error'));
                else r(msg.result);
              }
            } catch {
              // ignore non-JSON frame
            }
          }
        }
      }

      socket.on('data', (chunk) => {
        buf = buf.length ? Buffer.concat([buf, chunk]) : chunk;
        parseFrames();
      });
      socket.on('error', () => {});

      function sendText(text) {
        const data = Buffer.from(text, 'utf8');
        const mask = crypto.randomBytes(4);
        let header;
        if (data.length < 126) {
          header = Buffer.alloc(6);
          header[0] = 0x81;
          header[1] = 0x80 | data.length;
          mask.copy(header, 2);
        } else if (data.length < 65536) {
          header = Buffer.alloc(8);
          header[0] = 0x81;
          header[1] = 0x80 | 126;
          header.writeUInt16BE(data.length, 2);
          mask.copy(header, 4);
        } else {
          header = Buffer.alloc(14);
          header[0] = 0x81;
          header[1] = 0x80 | 127;
          header.writeBigUInt64BE(BigInt(data.length), 2);
          mask.copy(header, 10);
        }
        const maskedPayload = Buffer.allocUnsafe(data.length);
        for (let i = 0; i < data.length; i += 1) {
          maskedPayload[i] = data[i] ^ mask[i & 3];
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

test('interactive Headless Chromium/Edge CDP E2E verifies load, session switch, limit save, compact click, and reload token retention', async (t) => {
  const browserPath = findHeadlessBrowser();
  if (!browserPath) {
    if (process.env.CI === 'true') {
      assert.fail('Headless Chromium/Chrome/Edge is required on CI runners');
    }
    t.skip('No local Chromium/Chrome/Edge binary installed on this host');
    return;
  }

  const token = 'real-browser-cdp-token-32chars-ok';
  const settingsUpdates = [];
  const compactCalls = [];
  let resolveCompactCalled = null;
  const compactCalled = new Promise((resolve) => {
    resolveCompactCalled = resolve;
  });
  let savedLimitForSess2 = null;

  const sidecar = createSidecarServer({
    token,
    service: {
      listSessions: async () => ({
        sessions: [
          { sessionId: 'sess-chrome-1', title: 'Blink Session One' },
          { sessionId: 'sess-chrome-2', title: 'Blink Session Two' },
        ],
        fetchedAt: Date.now(),
      }),
      getSessionSnapshot: async (sid) => ({
        sessionId: sid,
        usedTokens: sid === 'sess-chrome-1' ? 64_000 : 22_000,
        effectiveLimit: sid === 'sess-chrome-2' && savedLimitForSess2 ? savedLimitForSess2 : 100_000,
        customLimit: sid === 'sess-chrome-2' ? savedLimitForSess2 : null,
        limitSource: sid === 'sess-chrome-2' && savedLimitForSess2 ? 'session' : 'host',
        usagePercent: sid === 'sess-chrome-1' ? 64.0 : 22.0,
        thresholdLevel: 'normal',
        exceededSoftLimit: false,
        cacheHitPercent: 90.0,
        cacheReadTokens: 90_000,
        inputTokens: 10_000,
        modelName: 'gemini-2.5-pro',
        stepCount: 8,
        tokenBreakdown: [{ key: 'sys', label: 'System Prompt', tokens: 3500 }],
        compaction: compactCalls.includes(sid)
          ? { inProgress: true, status: 'accepted' }
          : { inProgress: false, status: 'idle' },
        locale: 'en',
      }),
      getQuotaSummary: async () => ({
        available: true,
        stale: false,
        groups: [
          {
            label: 'Gemini Models',
            buckets: [{ window: '5h', remainingPercent: 88, resetTime: '2026-11-19T12:00:00Z' }],
          },
        ],
        fetchedAt: Date.now(),
      }),
      getSettings: async () => ({ locale: 'en', defaultCustomLimit: null, sessions: [] }),
      updateSettings: async (patch) => {
        settingsUpdates.push(patch);
        if (patch?.sessionLimit?.sessionId === 'sess-chrome-2') {
          savedLimitForSess2 = patch.sessionLimit.limit;
        }
        return { locale: 'en', defaultCustomLimit: null, sessions: [] };
      },
      requestCompaction: async (sid) => {
        compactCalls.push(sid);
        resolveCompactCalled?.(sid);
        return { accepted: true, sessionId: sid, method: 'rpc' };
      },
    },
  });

  const { port } = await sidecar.listen();
  const userDataDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'statusbar-cdp-profile-'));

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
    const targetsRes = await fetch(`http://127.0.0.1:${cdpPort}/json/list`);
    const targets = await targetsRes.json();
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
      return res?.result?.value;
    };

    const waitForCondition = async (expression, timeoutMs = 8_000) => {
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        try {
          const val = await evalExpr(expression);
          if (val) return val;
        } catch (err) {
          const msg = String(err?.message || '');
          if (!/Inspected target navigated|Execution context was destroyed|Cannot find context/i.test(msg)) {
            throw err;
          }
        }
        await new Promise((r) => setTimeout(r, 100));
      }
      throw new Error(`Timed out waiting for browser condition: ${expression}`);
    };

    // 1. Navigate with ?token= -> verify token stripped via replaceState & initial live metrics render
    await cdp.call('Page.navigate', {
      url: `http://127.0.0.1:${port}/?token=${encodeURIComponent(token)}`,
    });
    await waitForCondition("document.getElementById('context-pct')?.textContent === '64.0%'");
    assert.equal(await evalExpr('window.location.search'), '');
    assert.equal(await evalExpr("document.getElementById('cache-pct')?.textContent"), '90.0%');
    assert.ok(
      String(await evalExpr("document.getElementById('quota-groups')?.textContent")).includes('Gemini Models'),
    );

    // 2. Interactive session switch -> context-pct updates to 22.0%
    await evalExpr(`(() => {
      const sel = document.getElementById('session-select');
      sel.value = 'sess-chrome-2';
      sel.dispatchEvent(new Event('change'));
    })()`);
    await waitForCondition("document.getElementById('context-pct')?.textContent === '22.0%'");

    // 3. Interactive custom soft limit save -> POST /api/settings/update + feedback
    await evalExpr(`(() => {
      const inp = document.getElementById('limit-custom-input');
      inp.value = '256000';
      document.getElementById('btn-apply-limit').click();
    })()`);
    await waitForCondition("document.getElementById('limit-feedback')?.textContent === 'Limit updated.'");
    assert.deepEqual(settingsUpdates[0], {
      sessionLimit: { sessionId: 'sess-chrome-2', limit: 256_000 },
    });

    // 4. Interactive compact button click -> POST /api/compact
    await evalExpr("document.getElementById('btn-compact').click()");
    await waitForCondition("document.getElementById('compact-status')?.textContent === 'Compaction requested...'");
    let compactWaitTimer = null;
    try {
      await Promise.race([
        compactCalled,
        new Promise((_, reject) => {
          compactWaitTimer = setTimeout(
            () => reject(new Error('Timed out waiting for POST /api/compact')),
            8_000,
          );
        }),
      ]);
    } finally {
      if (compactWaitTimer) clearTimeout(compactWaitTimer);
    }
    assert.equal(compactCalls[0], 'sess-chrome-2');

    // 5. Real browser reload WITHOUT ?token= in URL -> sessionStorage retains auth & re-renders live data
    await cdp.call('Page.reload', { ignoreCache: true });
    await waitForCondition("document.getElementById('context-pct')?.textContent === '64.0%'");
    assert.equal(await evalExpr('window.location.search'), '');
    assert.equal(await evalExpr("document.getElementById('conn-badge')?.textContent"), 'Live');
  } finally {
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
      await Promise.race([
        closeTarget.call('Browser.close').catch(() => {}),
        new Promise((r) => setTimeout(r, 1_500)),
      ]);
    }
    browserCdp?.close();
    cdp?.close();
    try { browser.stdout?.destroy(); } catch {}
    try { browser.stderr?.destroy(); } catch {}
    if (browser.exitCode === null && browser.signalCode === null) {
      await new Promise((resolve) => {
        const termT = setTimeout(() => { try { browser.kill('SIGTERM'); } catch {} }, 1_500);
        const killT = setTimeout(() => { try { browser.kill('SIGKILL'); } catch {} resolve(); }, 3_500);
        const done = () => { clearTimeout(termT); clearTimeout(killT); resolve(); };
        browser.once('exit', done);
        browser.once('close', done);
      });
    }
    try { browser.unref?.(); } catch {}
    await sidecar.close();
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
});

test('TC-UI-CONCURRENCY-01: Standalone UI locks duplicate submissions for apply-limit, locale, and compact across background polling and sanitizes NaN stepCount', async () => {
  const doc = createMockDocument();
  const win = createMockElement('window');
  const updateResolvers = [];
  const compactResolvers = [];
  let updateCalls = 0;
  let compactCalls = 0;

  const bridge = {
    async listSessions() {
      return { sessions: [{ sessionId: 'sess-ui-1', title: 'S1', status: 'IDLE' }] };
    },
    async getSessionSnapshot(sessionId) {
      return {
        sessionId,
        title: 'S1',
        status: 'IDLE',
        modelName: 'Gemini',
        stepCount: Number.NaN,
        usedTokens: 50_000,
        effectiveLimit: 200_000,
        usagePercent: 25,
        limitSource: 'host',
        thresholdLevel: 'normal',
        exceededSoftLimit: false,
        compaction: { inProgress: false, status: 'idle' },
        tokenBreakdown: [],
      };
    },
    async getSettings() {
      return { locale: 'en', defaultCustomLimit: null };
    },
    async getQuotaSummary() {
      return { available: false, groups: [] };
    },
    updateSettings() {
      updateCalls += 1;
      return new Promise((resolve) => updateResolvers.push(resolve));
    },
    requestCompaction() {
      compactCalls += 1;
      return new Promise((resolve) => compactResolvers.push(resolve));
    },
  };

  const app = createStatusbarApp({ doc, win, bridge });
  await app.start();
  try {
    assert.equal(doc.byId.get('detail-steps').textContent, '--', 'NaN stepCount must fall back to --');

    // 1. Duplicate #btn-apply-limit clicks send only 1 POST
    doc.byId.get('limit-custom-input').value = '120000';
    const pApply1 = doc.byId.get('btn-apply-limit').dispatch('click');
    const pApply2 = doc.byId.get('btn-apply-limit').dispatch('click');
    assert.equal(updateCalls, 1);
    updateResolvers.shift()({ defaultCustomLimit: null });
    await Promise.all([pApply1, pApply2]);

    // 2. Duplicate #btn-locale clicks send only 1 POST
    updateCalls = 0;
    const pLoc1 = doc.byId.get('btn-locale').dispatch('click');
    const pLoc2 = doc.byId.get('btn-locale').dispatch('click');
    assert.equal(updateCalls, 1);
    updateResolvers.shift()({ locale: 'ko' });
    await Promise.all([pLoc1, pLoc2]);

    // 3. #btn-compact stays disabled even if background poll refreshSnapshot() runs mid-flight
    const pCmp1 = doc.byId.get('btn-compact').dispatch('click');
    assert.equal(doc.byId.get('btn-compact').disabled, true);
    await app.refreshSnapshot('sess-ui-1');
    assert.equal(doc.byId.get('btn-compact').disabled, true, 'background poll must not re-enable btn-compact while request is in flight');
    const pCmp2 = doc.byId.get('btn-compact').dispatch('click');
    assert.equal(compactCalls, 1);
    compactResolvers.shift()({ accepted: true });
    await Promise.all([pCmp1, pCmp2]);
  } finally {
    app.dispose();
  }
});

test('TC-UI-BAR-COMPACT-LOCK-CONFIRM-01: bar-controller keeps compact button locked until refreshSnapshot completes and confirms re-compaction on compactionJustCompleted', veridgerCase('ANTIGRAVITY_STATUSBAR-TC-UI-0002', async () => {
  function createBarMockDoc() {
    const mkNode = (tag) => {
      const attrs = new Map();
      const listeners = new Map();
      const node = {
        nodeType: 1,
        tagName: String(tag || 'div').toUpperCase(),
        className: '',
        textContent: '',
        title: '',
        type: '',
        disabled: false,
        style: {},
        childNodes: [],
        parentElement: null,
        parentNode: null,
        get firstChild() {
          return this.childNodes[0] || null;
        },
        appendChild(ch) {
          ch.parentElement = this;
          ch.parentNode = this;
          this.childNodes.push(ch);
          return ch;
        },
        removeChild(ch) {
          const idx = this.childNodes.indexOf(ch);
          if (idx >= 0) this.childNodes.splice(idx, 1);
          ch.parentElement = null;
          ch.parentNode = null;
          return ch;
        },
        remove() {
          if (this.parentNode && typeof this.parentNode.removeChild === 'function') {
            this.parentNode.removeChild(this);
          }
        },
        setAttribute(k, v) {
          attrs.set(k, String(v));
        },
        getAttribute(k) {
          return attrs.has(k) ? attrs.get(k) : null;
        },
        removeAttribute(k) {
          attrs.delete(k);
        },
        addEventListener(type, fn) {
          if (!listeners.has(type)) listeners.set(type, new Set());
          listeners.get(type).add(fn);
        },
        clickTrusted() {
          for (const fn of Array.from(listeners.get('click') || [])) {
            fn({ isTrusted: true });
          }
        },
      };
      return node;
    };
    return {
      createElement: (tag) => mkNode(tag),
      activeElement: null,
    };
  }

  const doc = createBarMockDoc();
  const i18n = createInlineI18n('ko');
  const barView = createBarView({ doc, i18n });
  const convA = doc.createElement('div');
  convA.setAttribute('data-testid', 'conversation-view');
  convA.setAttribute('data-cascade-id', 'sess-bar-1');
  const convB = doc.createElement('div');
  convB.setAttribute('data-testid', 'conversation-view');
  convB.setAttribute('data-cascade-id', 'sess-bar-2');

  let compactCalls = 0;
  let nextSnapshotDeferred = null;
  let currentCompactionJustCompleted = false;
  let currentInProgress = false;
  let confirmCalls = [];
  let confirmBehavior = async () => false;
  const toasts = [];

  const api = {
    isConfigured: () => true,
    isConnected: () => true,
    post: async (pathname, body) => {
      if (pathname === '/api/snapshot') {
        if (nextSnapshotDeferred) {
          const d = nextSnapshotDeferred;
          nextSnapshotDeferred = null;
          return await d.promise;
        }
        return {
          sessionId: body.sessionId,
          usedTokens: currentCompactionJustCompleted ? 36_000 : 220_000,
          effectiveLimit: 1_000_000,
          maxContextTokens: 1_000_000,
          usagePercent: currentCompactionJustCompleted ? 3.6 : 22,
          compactionJustCompleted: currentCompactionJustCompleted,
          compaction: {
            inProgress: currentInProgress,
            status: currentInProgress ? 'accepted' : 'idle',
            trigger: currentInProgress ? 'manual' : null,
            lastError: null,
          },
        };
      }
      if (pathname === '/api/compact') {
        compactCalls += 1;
        return { accepted: true, sessionId: body.sessionId, method: 'rpc' };
      }
      return {};
    },
  };
  const addons = createAddonRegistry({ api });

  const hostPort = {
    pluginVersion: '6.1.1',
    surface: 'desktop',
    showToast: (payload) => toasts.push(payload),
    confirm: (opts) => {
      confirmCalls.push(opts);
      return confirmBehavior(opts);
    },
  };

  const sharedState = {
    autoCompactEnabled: false,
    autoCompactWhileRunning: 'resume',
    defaultCustomLimit: null,
    modelLimits: [],
    sessionLimits: new Map(),
    quotaState: null,
    fallbackSessionId: '',
  };

  const ctrl = createBarController({
    api,
    i18n,
    addons,
    barView,
    surfaceViews: null,
    hostPort,
    sharedState,
  });

  try {
    ctrl.setTargetView(convA);
    await ctrl.refreshSnapshot({ waitForFresh: true });
    assert.equal(barView.compactBtn.disabled, false);

    // 1. After POST /api/compact resolves, button MUST stay disabled until delayed refreshSnapshot settles
    let resolveSnap;
    nextSnapshotDeferred = { promise: new Promise((r) => { resolveSnap = r; }) };
    const pCompact = ctrl.triggerCompact();
    // Flush microtasks so POST /api/compact completes and enters refreshSnapshot
    await new Promise((r) => setImmediate(r));
    assert.equal(compactCalls, 1);
    assert.equal(barView.compactBtn.disabled, true, 'compact button must stay disabled while post-compact refreshSnapshot is pending');
    // Second click during pending refreshSnapshot must be ignored
    barView.compactBtn.clickTrusted();
    await ctrl.triggerCompact();
    assert.equal(compactCalls, 1, 'Duplicate trigger while post-compact refreshSnapshot is pending must not send 2nd /compact');

    currentInProgress = false;
    currentCompactionJustCompleted = true;
    resolveSnap({
      sessionId: 'sess-bar-1',
      usedTokens: 36_000,
      effectiveLimit: 1_000_000,
      maxContextTokens: 1_000_000,
      usagePercent: 3.6,
      compactionJustCompleted: true,
      compaction: { inProgress: false, status: 'completed', trigger: 'manual', lastError: null },
    });
    await pCompact;
    assert.equal(barView.compactBtn.disabled, false, 'Button must re-enable cleanly after compaction finishes');

    // 2. compactionJustCompleted === true -> hp.confirm cancel blocks duplicate /compact and restores button
    confirmCalls = [];
    confirmBehavior = async () => false;
    await ctrl.triggerCompact();
    assert.equal(confirmCalls.length, 1, 'Must prompt confirmation when compactionJustCompleted=true');
    assert.equal(confirmCalls[0].title, i18n.t().compactAgainConfirmTitle);
    assert.equal(compactCalls, 1, 'Cancelling confirmation must not send /compact');
    assert.equal(barView.compactBtn.disabled, false, 'Button must restore after cancel');

    // 3. hp.confirm throwing fails closed without sending /compact
    confirmBehavior = async () => { throw new Error('dialog failed'); };
    await ctrl.triggerCompact();
    assert.equal(compactCalls, 1, 'Confirm error must fail closed without sending /compact');
    assert.equal(barView.compactBtn.disabled, false);

    // 4. Switching sessions while hp.confirm is open aborts cleanly even if user clicks confirm
    let resolveConfirmSwitch;
    confirmBehavior = () => new Promise((r) => { resolveConfirmSwitch = r; });
    const pSwitch = ctrl.triggerCompact();
    await new Promise((r) => setImmediate(r));
    ctrl.setTargetView(convB);
    resolveConfirmSwitch(true);
    await pSwitch;
    assert.equal(compactCalls, 1, 'Session switch during confirmation must not send /compact to old or new session');

    // Switch back to sess-bar-1 (compactionJustCompleted=true) and explicitly confirm re-compaction
    ctrl.setTargetView(convA);
    await ctrl.refreshSnapshot({ waitForFresh: true });
    confirmBehavior = async () => true;
    await ctrl.triggerCompact();
    assert.equal(compactCalls, 2, 'Explicit user confirmation must allow manual re-compaction');
  } finally {
    ctrl.destroy();
  }
}));
