import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  ADDON_SLOT,
  ADDON_SOURCE,
  AUTO_COMPACT_WHILE_RUNNING_MODE,
  CLI_ACTION,
  COMPACTION_METHOD,
  COMPACTION_STATUS,
  COMPACTION_TRIGGER,
  INSTALL_MODE,
  LIMIT_SOURCE,
  LOCALE,
  QUOTA_WINDOW,
  THRESHOLD_LEVEL,
  USED_TOKENS_SOURCE,
} from '../../src/core/model/enums.mjs';
import { createStatusbarService } from '../../src/core/app/statusbar-service.mjs';
import { createJsonSettingsStore } from '../../src/adapters/storage/json-settings-store.mjs';
import { assertNoSymlinkAncestorsAsync } from '../../src/adapters/shared/fs-safety.mjs';
import { createAntigravityCompactionAdapter } from '../../src/adapters/antigravity/compaction-adapter.mjs';
import { createSidecarServer, startSidecar } from '../../src/adapters/antigravity/sidecar-entry.mjs';
import {
  readHostPortLeaseAsync,
  resolveConfinedPortLeaseFileAsync,
  statHostPortLeaseFingerprintAsync,
} from '../../src/adapters/antigravity/addon/port-lease-reader.mjs';
import { buildStaticRenderer } from '../../scripts/build-renderer.mjs';
import { createSettingsBridgePublisher, createSidecarInstanceId } from '../../src/adapters/antigravity/addon/runtime-publisher.mjs';
import { ADDON_ENUMS, RENDERER_ENUMS } from '../../src/adapters/antigravity/addon/enums.mjs';
import { createBarView } from '../../src/adapters/antigravity/addon/bar-view.mjs';
import { createAddonRegistry } from '../../src/adapters/antigravity/addon/addon-bridge.mjs';
import { createBarController } from '../../src/adapters/antigravity/addon/bar-controller.mjs';
import { createInlineI18n } from '../../src/adapters/antigravity/addon/i18n.mjs';
import { createSurfaceViews } from '../../src/adapters/antigravity/addon/surface-views.mjs';
import { renderAddonRendererBundleFiles } from '../../src/adapters/antigravity/addon/bundle-builder.mjs';
import { startAddonStatusbar } from '../../src/adapters/antigravity/addon/bootstrap.mjs';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

function makeMiniEl(tag = 'div') {
  const attrs = new Map();
  const children = [];
  const listeners = new Map();
  const el = {
    tagName: String(tag).toUpperCase(),
    nodeType: 1,
    style: {},
    dataset: {},
    className: '',
    textContent: '',
    value: '',
    checked: false,
    disabled: false,
    hidden: false,
    tabIndex: 0,
    parentNode: null,
    childNodes: children,
    get children() {
      return children;
    },
    setAttribute(k, v) {
      attrs.set(String(k), String(v));
      if (k === 'id') el.id = String(v);
    },
    getAttribute(k) {
      return attrs.has(String(k)) ? attrs.get(String(k)) : null;
    },
    hasAttribute(k) {
      return attrs.has(String(k));
    },
    removeAttribute(k) {
      attrs.delete(String(k));
    },
    appendChild(child) {
      if (child) {
        child.parentNode = el;
        children.push(child);
      }
      return child;
    },
    replaceChildren(...nodes) {
      children.length = 0;
      for (const n of nodes) el.appendChild(n);
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      listeners.get(type)?.delete(fn);
    },
    dispatchEvent(ev) {
      for (const fn of listeners.get(ev.type) || []) fn(ev);
      return true;
    },
    click(ev = { isTrusted: true }) {
      const event = { type: 'click', isTrusted: ev.isTrusted !== false, preventDefault() {}, stopPropagation() {} };
      el.dispatchEvent(event);
    },
    focus() {},
    getBoundingClientRect() {
      return { left: 0, top: 0, right: 100, bottom: 24, width: 100, height: 24 };
    },
    querySelectorAll(sel) {
      const out = [];
      const walk = (node) => {
        for (const c of node.childNodes || []) {
          if (sel === '[role="tab"]' && c.getAttribute?.('role') === 'tab') out.push(c);
          else if (sel === '[role="tabpanel"]' && c.getAttribute?.('role') === 'tabpanel') out.push(c);
          walk(c);
        }
      };
      walk(el);
      return out;
    },
    getElementById(id) {
      const walk = (node) => {
        for (const c of node.childNodes || []) {
          if (c.getAttribute?.('id') === id || c.id === id) return c;
          const hit = walk(c);
          if (hit) return hit;
        }
        return null;
      };
      return walk(el);
    },
  };
  return el;
}

function makeMiniDoc() {
  const body = makeMiniEl('body');
  return {
    body,
    documentElement: makeMiniEl('html'),
    activeElement: null,
    visibilityState: 'visible',
    createElement: (tag) => makeMiniEl(tag),
    createTextNode: (text) => ({ nodeType: 3, textContent: String(text) }),
    addEventListener() {},
    removeEventListener() {},
    querySelector: () => null,
    querySelectorAll: () => [],
  };
}

function rawHttpPost({ port, path: reqPath, headers = {}, body = '{}' }) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      { host: '127.0.0.1', port, method: 'POST', path: reqPath, headers },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => resolve({ status: res.statusCode, body: Buffer.concat(chunks).toString('utf8') }));
      },
    );
    req.on('error', reject);
    req.end(body);
  });
}

test('TC-V501-01: core and addon closed-set enums are frozen, consistent, and injected cleanly into static renderer', () => {
  const coreGroups = [
    LIMIT_SOURCE,
    COMPACTION_STATUS,
    COMPACTION_TRIGGER,
    AUTO_COMPACT_WHILE_RUNNING_MODE,
    USED_TOKENS_SOURCE,
    THRESHOLD_LEVEL,
    ADDON_SLOT,
    ADDON_SOURCE,
    COMPACTION_METHOD,
    CLI_ACTION,
    INSTALL_MODE,
    LOCALE,
    QUOTA_WINDOW,
  ];
  for (const group of coreGroups) {
    assert.equal(Object.isFrozen(group), true);
    assert.ok(Object.keys(group).length >= 2);
  }
  assert.equal(COMPACTION_STATUS.ACCEPTED, 'accepted');
  assert.equal(Object.isFrozen(ADDON_ENUMS), true);
  assert.equal(Object.isFrozen(RENDERER_ENUMS), true);
  for (const nested of Object.values(RENDERER_ENUMS)) {
    assert.equal(Object.isFrozen(nested), true);
  }
  assert.equal(RENDERER_ENUMS.AM.BROKER, 'broker');
  assert.equal(RENDERER_ENUMS.AS.P, ADDON_SOURCE.PLUGIN);
  assert.equal(RENDERER_ENUMS.AS.U, ADDON_SOURCE.USER);
  assert.equal(RENDERER_ENUMS.AS.A, ADDON_SOURCE.AGENT);
  assert.equal(RENDERER_ENUMS.SE.FL, ADDON_ENUMS.SIDECAR_ERROR_CODE.FORBIDDEN_LEASE);
  assert.equal(RENDERER_ENUMS.SE.CIP, 'COMPACTION_IN_PROGRESS');
  assert.equal(RENDERER_ENUMS.UV.I, 'info');
  assert.equal(RENDERER_ENUMS.UV.A, 'accent');
  assert.equal(RENDERER_ENUMS.BS.M, 'missing');
  assert.equal(RENDERER_ENUMS.BS.PI, 'packed-initial');
  assert.equal(RENDERER_ENUMS.CM.F, 'full');
  assert.equal(RENDERER_ENUMS.CM.G, 'global-only');
  assert.equal(RENDERER_ENUMS.CM.I, 'inline-settings');
  assert.equal(RENDERER_ENUMS.UE.D, 'ERR_UPDATE_DESKTOP_ONLY');
  assert.equal(RENDERER_ENUMS.RE.BNF, 'ERR_BROKER_NET_FETCH_REQUIRED');
  assert.equal(RENDERER_ENUMS.FT.M, 'modal');
  assert.equal(RENDERER_ENUMS.LOC.EN, 'en');
  assert.equal(RENDERER_ENUMS.LOC.KO, 'ko');
  assert.equal(RENDERER_ENUMS.QW.H5, '5h');
  assert.equal(RENDERER_ENUMS.QW.W, 'weekly');
  assert.equal(RENDERER_ENUMS.QW.D7, '7d');
  assert.equal(RENDERER_ENUMS.QW.O, 'other');
  assert.equal(RENDERER_ENUMS.SS.RS, 'remote-session');
  assert.equal(RENDERER_ENUMS.AP.SNAPSHOT, '/api/snapshot');

  const bundleFiles = renderAddonRendererBundleFiles();
  const enumsJson = JSON.parse(bundleFiles.get('enums.json'));
  const configJson = JSON.parse(bundleFiles.get('config.json'));
  assert.equal(configJson.limits, undefined, 'Unused config.limits must be removed');
  assert.equal(enumsJson.FT.M, 'modal', 'Modular enums.json must include FEEDBACK_TARGET.MODAL');
  assert.equal(enumsJson.AP.SETTINGS_UPDATE, '/api/settings/update', 'Modular enums.json must include SIDECAR_API_PATH');
  assert.ok(bundleFiles.get('index.js').includes("require('./enums.json')"), 'Modular entry must require frozen enums.json');

  const guardedSources = [
    ['src/core/model/context-policy.mjs', [/\['resume',\s*'defer'\]/]],
    ['src/core/app/statusbar-service.mjs', [/!==\s*'after_compaction'/, /===\s*'accepted'/, /status:\s*'accepted'/]],
    ['src/adapters/antigravity/addon/bar-view.mjs', [/'data-statusbar-align',\s*'(?:left|right)'/, /===\s*'(?:5h|weekly|7d|other)'/]],
    ['src/adapters/antigravity/addon/addon-bridge.mjs', [/(?::|\|\|)\s*'(?:plugin|agent)'/, /'\/api\/addons\/toggle'/]],
    ['src/adapters/antigravity/addon/api-client.mjs', [/'ERR_BROKER_NET_FETCH_REQUIRED'/]],
    ['src/adapters/antigravity/addon/bar-controller.mjs', [
      /kind\s*===\s*'modal'/,
      /setDraftFeedback\('modal'/,
      /'remote-session'/,
      /'\/api\/(?:snapshot|compact|command|settings\/update|addons\/toggle|addons\/remove)'/,
      /badgeVariant:\s*'(?:success|accent)'/,
      /variant:\s*'info'/,
      /variant\s*=\s*'info'/,
      /,\s*'success'\)/,
      /\|\|\s*'(?:plugin|agent)'/,
      /'ERR_UPDATE_DESKTOP_ONLY'/,
      /'ERR_UPDATE_REQUEST_RATE_LIMITED'/,
      /'ERR_UPDATE_USER_GESTURE_REQUIRED'/,
      /'ERR_UPDATE_CHECK_FAILED'/,
      /'ERR_PLUGIN_UPDATE_FAILED'/,
      /'COMPACTION_IN_PROGRESS'/,
      /mode:\s*'(?:global-only|full)'/,
      /surfaceMode\s*===\s*'inline-settings'/,
    ]],
    ['src/adapters/antigravity/addon/bootstrap.mjs', [
      /'FORBIDDEN_LEASE'/,
      /'ERR_REMOTE_HOST_NOT_CONNECTED'/,
      /'ERR_REMOTE_HOST_DISPOSED'/,
      /'packed-initial'/,
      /status\s*===\s*'missing'/,
    ]],
    ['src/adapters/antigravity/addon/surface-views.mjs', [
      /===\s*'success'/,
      /\|\|\s*'(?:plugin|info)'/,
      /variant\s*=\s*'info'/,
      /mode\s*=\s*'full'/,
      /mode\s*===\s*'global-only'/,
    ]],
    ['src/ui/app.js', [/err\?\.code\s*===\s*'COMPACTION_IN_PROGRESS'/]],
    ['scripts/statusbar-addon.mjs', [/action\s*(?:===|:)\s*'(?:list|add|upsert|toggle|remove|delete)'/, /argv\[0\]\s*\|\|\s*'list'/]],
    ['scripts/install-plugin.mjs', [/mode:\s*'(?:atomic-rename|in-place-fallback)'/]],
  ];
  for (const [relPath, forbiddenPatterns] of guardedSources) {
    const content = fs.readFileSync(path.join(REPO_ROOT, relPath), 'utf8');
    for (const pattern of forbiddenPatterns) {
      assert.equal(pattern.test(content), false, `${relPath} must reference centralized enums instead of ${pattern}`);
    }
  }
});

test('TC-V501-02: bootstrap recoverLease does not wedge rotFlight when allocatePort throws synchronously', async () => {
  const doc = makeMiniDoc();
  let allocateCalls = 0;
  let currentPort = 18910;
  let failSyncFirst = true;
  let capturedRecover = null;

  const hostPort = {
    surface: 'desktop',
    pluginVersion: '5.0.0',
    getLocale: () => 'en',
    theme: { getMode: () => 'dark', onChange: () => () => {} },
    capabilities: { net: true, hasLocalLoopback: true, overlays: true, settingsBridge: true, updates: false },
    injectStyle() {},
    mountRootSlot: () => ({ shadowRoot: makeMiniEl('div'), container: makeMiniEl('div'), dispose() {} }),
    getSettings: () => ({ status: 'ok', data: { mode: 'active', baseUrl: `http://127.0.0.1:${currentPort}`, instanceId: 'inst-1' } }),
    onSettingsBridgeChanged: () => () => {},
    netFetch: async () => ({ ok: true, status: 200, text: '{}' }),
    allocatePort: (_target, _opts) => {
      allocateCalls += 1;
      if (failSyncFirst) {
        failSyncFirst = false;
        throw new Error('SYNCHRONOUS_HOST_IPC_BOOM');
      }
      currentPort = 18912;
      return Promise.resolve({ ok: true, origin: `http://127.0.0.1:${currentPort}`, baseUrl: `http://127.0.0.1:${currentPort}`, port: currentPort });
    },
    sanitizeError: (err, fallback) => ({ code: err?.code || fallback, safeSummary: 'safe' }),
    whenDomReady: (cb) => {
      cb();
      return () => {};
    },
    observeMutations: () => () => {},
    isElementInsideIgnored: () => false,
    provideService: () => () => {},
    registerSettingsPage: () => () => {},
    registerCommand: () => () => {},
    showToast() {},
    openOverlay: () => ({ close() {}, getElementById: () => null }),
    onEvent: () => () => {},
    onDispose: () => () => {},
  };

  let failFirstReq = false;
  const configuredUrls = [];
  const api = {
    configure(cfg) {
      configuredUrls.push(cfg.baseUrl);
      return true;
    },
    clearCredentials() {},
    abortAll() {},
    isConfigured: () => true,
    isConnected: () => true,
    async post(pathname) {
      if (pathname === '/api/settings') return { locale: 'en', autoCompact: true };
      if (failFirstReq) {
        failFirstReq = false;
        const err = new Error('connection refused');
        err.code = 'ERR_NET_CONNECTION_REFUSED';
        throw err;
      }
      return { sessions: [] };
    },
  };

  const runtime = startAddonStatusbar({
    hostPort,
    api,
    i18n: createInlineI18n('en'),
    addons: createAddonRegistry({ api, onChange() {} }),
    createBarViewFn: () => ({
      root: makeMiniEl('div'),
      ctxBtn: makeMiniEl('button'),
      settingsBtn: makeMiniEl('button'),
      render() {},
      setExpandedState() {},
      dispose() {},
    }),
    createSurfaceViewsFn: () => ({}),
    createBarControllerFn: ({ onSidecarRequestError }) => {
      capturedRecover = onSidecarRequestError;
      return {
        setTheme() {},
        setLocale() {},
        setBridgeError() {},
        onSettingsBridgeReady() {},
        refreshNow: async () => {},
        refreshSnapshot: async () => {},
        refreshSessions: async () => {},
        refreshQuota: async () => {},
        render() {},
        destroy() {},
        dispose() {},
      };
    },
    doc,
    win: {
      setTimeout,
      clearTimeout,
      setInterval,
      clearInterval,
      addEventListener() {},
      removeEventListener() {},
    },
    cssText: '',
    overlayCssText: '',
    styleId: 'agy-test',
    pollConfig: { activeMs: 60000, idleMs: 60000, quotaMs: 60000, leaseRotateCooldownMs: 10, leaseRebindWaitMs: 10 },
  });

  try {
    assert.equal(typeof capturedRecover, 'function');
    // Wait for initial settingsBridge.read() to populate brUrl
    await new Promise((r) => setTimeout(r, 30));
    // 1st call: allocatePort throws synchronously -> must NOT wedge rotFlight
    capturedRecover({ code: 'ERR_NET_CONNECTION_REFUSED' });
    await new Promise((r) => setTimeout(r, 30));
    assert.equal(allocateCalls, 1);

    // 2nd call: rotFlight is cleared, so recovery runs again and reconfigures port 18912
    capturedRecover({ code: 'ERR_NET_CONNECTION_REFUSED' });
    await new Promise((r) => setTimeout(r, 80));
    assert.equal(allocateCalls, 2);
    assert.ok(configuredUrls.includes('http://127.0.0.1:18912'));
  } finally {
    runtime.dispose();
  }
});

test('TC-V501-03: token/lease validation rejects whitespace-only and control-character tokens symmetrically', async () => {
  const dummyService = {
    listSessions: async () => [],
    getSessionTelemetry: async () => ({}),
    getQuotaSummary: async () => ({}),
    getSettings: async () => ({}),
    updateSettings: async () => ({}),
  };

  for (const badToken of [' '.repeat(24), 'short           ', 'validtoken123456\r\n', 'validtoken123456\u0000']) {
    assert.throws(
      () => createSidecarServer({ token: badToken, service: dummyService }),
      /shorter than 16|control characters/i,
    );
    await assert.rejects(
      () => startSidecar({ ANTIGRAVITY_SIDECAR_UI_TOKEN: badToken }, { nodeVersion: process.versions.node }),
      /shorter than 16|control characters/i,
    );
  }

  // readHostPortLeaseAsync rejects control characters and whitespace-padded short IDs/tokens
  const tmpLeaseDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-v501-lease-bad-'));
  try {
    const leasesSub = path.join(tmpLeaseDir, 'port-leases');
    fs.mkdirSync(leasesSub, { recursive: true });
    const leaseFile = path.join(leasesSub, 'antigravity-statusbar.json');

    fs.writeFileSync(
      leaseFile,
      JSON.stringify({
        schemaVersion: 1,
        pluginId: 'antigravity-statusbar',
        targets: {
          'antigravity-sidecar': {
            port: 18910,
            host: '127.0.0.1',
            origin: 'http://127.0.0.1:18910',
            leaseId: 'lease-id\n123456',
            leaseToken: 'valid-lease-token-1234567890',
          },
        },
      }),
      'utf8',
    );
    assert.equal(await readHostPortLeaseAsync({ hostDataDir: tmpLeaseDir }), null);

    fs.writeFileSync(
      leaseFile,
      JSON.stringify({
        schemaVersion: 1,
        pluginId: 'antigravity-statusbar',
        targets: {
          'antigravity-sidecar': {
            port: 18910,
            host: '127.0.0.1',
            origin: 'http://127.0.0.1:18910',
            leaseId: 'lease-id-valid-01',
            leaseToken: ' '.repeat(24),
          },
        },
      }),
      'utf8',
    );
    assert.equal(await readHostPortLeaseAsync({ hostDataDir: tmpLeaseDir }), null);
  } finally {
    fs.rmSync(tmpLeaseDir, { recursive: true, force: true });
  }
});

test('TC-V501-04: async fs helpers & throttled onLeaseMismatch bound disk reads under 403 floods', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-v501-async-'));
  try {
    // 1. assertNoSymlinkAncestorsAsync & readHostPortLeaseAsync
    await assert.doesNotReject(() => assertNoSymlinkAncestorsAsync(tmpDir));
    const leaseDir = path.join(tmpDir, 'port-leases');
    fs.mkdirSync(leaseDir, { recursive: true });
    fs.writeFileSync(
      path.join(leaseDir, 'antigravity-statusbar.json'),
      JSON.stringify({
        schemaVersion: 1,
        pluginId: 'antigravity-statusbar',
        targets: {
          'antigravity-sidecar': {
            port: 19010,
            host: '127.0.0.1',
            origin: 'http://127.0.0.1:19010',
            leaseId: 'lease-async-001',
            leaseToken: 'lease-token-async-000000000001',
          },
        },
      }),
      'utf8',
    );
    const lease = await readHostPortLeaseAsync({ hostDataDir: tmpDir });
    assert.equal(lease?.port, 19010);
    assert.equal(lease?.leaseId, 'lease-async-001');

    // 2. runtime-publisher async publish + teardown
    const instanceId = createSidecarInstanceId();
    const publisher = createSettingsBridgePublisher({ hostDataDir: tmpDir, instanceId });
    await publisher.publish({ baseUrl: 'http://127.0.0.1:19010', instanceId });
    const afterPublish = JSON.parse(fs.readFileSync(path.join(tmpDir, 'antigravity-statusbar-runtime.json'), 'utf8'));
    assert.equal(afterPublish.mode, 'active');
    await publisher.teardown();
    const afterTeardown = JSON.parse(fs.readFileSync(path.join(tmpDir, 'antigravity-statusbar-runtime.json'), 'utf8'));
    assert.equal(afterTeardown.mode, 'standby');

    // 3. sidecar-entry onLeaseMismatch single-flight & cooldown throttling
    let mismatchCalls = 0;
    const validLease = {
      pluginId: 'antigravity-statusbar',
      target: 'antigravity-sidecar',
      port: 19010,
      leaseId: 'lease-real-0001',
      leaseToken: 'lease-real-token-0123456789abcdef',
    };
    const srv = createSidecarServer({
      token: 'standalone-token-0123456789abcdef',
      service: {
        listSessions: async () => [],
        getSessionTelemetry: async () => ({}),
        getQuotaSummary: async () => ({}),
        getSettings: async () => ({}),
        updateSettings: async () => ({}),
      },
      hostLease: validLease,
      leaseMismatchCooldownMs: 500,
      onLeaseMismatch: async () => {
        mismatchCalls += 1;
        await new Promise((r) => setTimeout(r, 15));
        return validLease;
      },
    });
    const { port } = await srv.listen();
    try {
      const baseHeaders = {
        host: `127.0.0.1:${port}`,
        origin: `http://127.0.0.1:${port}`,
        'content-type': 'application/json',
        'x-addon-host-broker': '1',
        'x-addon-host-plugin': 'antigravity-statusbar',
        'x-addon-host-port-target': 'antigravity-sidecar',
      };
      // Burst of 10 distinct forged structurally-valid lease headers within 500ms cooldown
      const responses = await Promise.all(
        Array.from({ length: 10 }, (_, idx) =>
          rawHttpPost({
            port,
            path: '/api/sessions',
            headers: {
              ...baseHeaders,
              'x-addon-host-lease-id': `forged-lease-${String(idx).padStart(4, '0')}`,
              'x-addon-host-lease-token': `forged-token-00000000000000${String(idx).padStart(2, '0')}`,
            },
          }),
        ),
      );
      for (const r of responses) assert.equal(r.status, 403);
      assert.ok(mismatchCalls <= 2, `Expected throttled onLeaseMismatch calls <= 2, got ${mismatchCalls}`);
    } finally {
      await srv.close();
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('TC-V501-05: bar-view re-renders when bridgeError changes even while snap is non-null', () => {
  const doc = makeMiniDoc();
  const view = createBarView({ doc, i18n: createInlineI18n('en') });

  const snap = {
    sessionId: 's-1',
    modelName: 'Gemini 2.5 Pro',
    usedTokens: 50000,
    effectiveLimit: 200000,
    usagePercent: 25,
    cacheHitPercent: 80,
    compaction: { status: 'idle' },
  };

  view.renderSnapshot({ snap, connected: true, bridgeError: null });
  let disabledWrites = 0;
  let lastDisabled = view.compactBtn.disabled;
  Object.defineProperty(view.compactBtn, 'disabled', {
    get() { return lastDisabled; },
    set(v) { disabledWrites += 1; lastDisabled = v; },
    configurable: true,
  });

  // Same snap & same bridgeError -> memoized hit (0 DOM updates)
  view.renderSnapshot({ snap, connected: true, bridgeError: null });
  assert.equal(disabledWrites, 0, 'Identical snap + bridgeError must hit memoization cache');

  assert.equal(view.barEl.getAttribute('data-bridge-error'), null, 'Initial render without bridgeError must not set data-bridge-error');

  // Same non-null snap, changed bridgeError -> must invalidate memoized key and set data-bridge-error
  view.renderSnapshot({
    snap,
    connected: true,
    bridgeError: { code: 'ERR_SETTINGS_BRIDGE_UNAVAILABLE', safeSummary: 'Bridge offline' },
  });
  assert.ok(disabledWrites > 0, 'Changing bridgeError while snap is non-null must invalidate snapshot render key');
  assert.equal(
    view.barEl.getAttribute('data-bridge-error'),
    'ERR_SETTINGS_BRIDGE_UNAVAILABLE',
    'Setting bridgeError while snap is non-null must set data-bridge-error attribute',
  );

  // Changing bridgeError code -> must update data-bridge-error attribute
  view.renderSnapshot({
    snap,
    connected: true,
    bridgeError: { code: 'ERR_SETTINGS_BRIDGE_READ_FAILED', safeSummary: 'Bridge read failed' },
  });
  assert.equal(
    view.barEl.getAttribute('data-bridge-error'),
    'ERR_SETTINGS_BRIDGE_READ_FAILED',
    'Updating bridgeError while snap is non-null must update data-bridge-error attribute',
  );

  // Clearing bridgeError back to null -> must remove data-bridge-error attribute
  view.renderSnapshot({ snap, connected: true, bridgeError: null });
  assert.equal(
    view.barEl.getAttribute('data-bridge-error'),
    null,
    'Clearing bridgeError while snap is non-null must remove data-bridge-error attribute',
  );
});

test('TC-V501-06: /compact regex matches newline and tab whitespace in statusbar-service and compaction-adapter', async () => {
  const sent = [];
  const service = createStatusbarService({
    telemetryPort: {
      listSessions: async () => [],
      getSessionTelemetry: async () => ({
        sessionId: 's-1',
        usedTokens: 10000,
        maxContextTokens: 200000,
        status: 'IDLE',
      }),
      getQuotaSummary: async () => ({ groups: [] }),
    },
    compactionPort: {
      compactSession: async (sid, text) => {
        sent.push({ kind: 'compact', sid, text });
        return { accepted: true, method: 'rpc' };
      },
      sendCommand: async (sid, text) => {
        sent.push({ kind: 'command', sid, text });
        return { accepted: true, method: 'rpc' };
      },
    },
    settingsPort: {
      read: async () => ({
        locale: 'en',
        autoCompact: true,
        autoCompactWhileRunning: 'resume',
        defaultCustomLimit: null,
        modelLimits: [],
        sessions: [],
        customButtons: [],
        disabledRuntimeAddonIds: [],
      }),
      update: async () => ({}),
    },
  });

  await service.runCustomCommand('s-1', '/compact\nignore this');
  await service.runCustomCommand('s-2', '/compact\ttrailing tab');
  await service.runCustomCommand('s-3', '/compact-other');

  assert.equal(sent[0].kind, 'compact');
  assert.equal(sent[1].kind, 'compact');
  assert.equal(sent[2].kind, 'command');
  assert.equal(sent[2].text, '/compact-other');

  const rpcPayloads = [];
  const adapter = createAntigravityCompactionAdapter({
    lsTransport: {
      callUnaryRpc: async (_method, body) => {
        rpcPayloads.push(JSON.stringify(body));
        return {};
      },
    },
  });
  await adapter.sendCommand('s-1', '/compact\nsneaky');
  await adapter.sendCommand('s-1', '/compact\tsneaky');
  assert.equal(rpcPayloads.length, 2);
  for (const raw of rpcPayloads) {
    assert.ok(raw.includes('"/compact"') || raw.includes('"compact"'), `Expected pure /compact payload, got ${raw}`);
    assert.equal(raw.includes('sneaky'), false, 'Trailing text after /compact\n or /compact\t must be stripped');
  }
});

test('TC-V501-07: batch modelLimits updates atomically in one write and handleImportSettings sends a single POST', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-v501-batch-'));
  try {
    const store = createJsonSettingsStore({ dataDir: tmpDir });
    const service = createStatusbarService({
      telemetryPort: {
        listSessions: async () => [],
        getSessionTelemetry: async () => null,
        getQuotaSummary: async () => ({ groups: [] }),
      },
      compactionPort: {
        compactSession: async () => ({ accepted: true }),
        sendCommand: async () => ({ accepted: true }),
      },
      settingsPort: store,
    });

    const updated = await service.updateSettings({
      defaultCustomLimit: 128000,
      modelLimits: [
        { model: 'Gemini 2.5 Pro', limit: 200000 },
        { model: 'Claude Sonnet 4', limit: 150000 },
      ],
    });
    assert.equal(updated.defaultCustomLimit, 128000);
    assert.equal(updated.modelLimits.length, 2);

    // Invalid entry in batch rejects atomically without mutating existing store
    await assert.rejects(
      () =>
        service.updateSettings({
          modelLimits: [
            { model: 'Valid Model', limit: 256000 },
            { model: 'Bad Model', limit: 100 }, // below 32000
          ],
        }),
      /32000/,
    );
    const afterReject = await service.getSettings();
    assert.equal(afterReject.modelLimits.length, 2);
    assert.equal(
      afterReject.modelLimits.some((m) => m.model === 'Valid Model'),
      false,
    );

    // Verify bar-controller handleImportSettings sends exactly ONE /api/settings/update POST with modelLimits array
    const doc = makeMiniDoc();
    const apiPosts = [];
    const hostPort = {
      surface: 'desktop',
      pluginVersion: '5.0.0',
      getLocale: () => 'en',
      theme: { getMode: () => 'dark', onChange: () => () => {} },
      capabilities: { net: true, overlays: true, settingsBridge: true, updates: false, files: true },
      importText: async () => ({
        ok: true,
        text: JSON.stringify({
          schemaVersion: 1,
          defaultCustomLimit: 128000,
          autoCompact: true,
          autoCompactWhileRunning: 'defer',
          modelLimits: [
            { model: 'Model A', limit: 200000 },
            { model: 'Model B', limit: 256000 },
            { model: 'Model C', limit: 384000 },
          ],
        }),
      }),
      showToast() {},
      sanitizeError: (e, fb) => ({ code: e?.code || fb, safeSummary: 'err' }),
      openOverlay: () => ({ close() {}, getElementById: () => null }),
    };

    let capturedHandlers = null;
    const ctrl = createBarController({
      hostPort,
      sharedState: { quotaState: { groups: [] }, autoCompact: true, autoCompactWhileRunning: 'resume', defaultCustomLimit: null, modelLimits: [] },
      api: {
        isConfigured: () => true,
        isConnected: () => true,
        async post(pathname, body) {
          if (pathname === '/api/settings/update') {
            apiPosts.push(body);
            return {
              locale: 'en',
              defaultCustomLimit: body.defaultCustomLimit ?? null,
              modelLimits: body.modelLimits ?? [],
              customButtons: [],
              disabledRuntimeAddonIds: [],
            };
          }
          if (pathname === '/api/settings') {
            return { locale: 'en', defaultCustomLimit: null, modelLimits: [], customButtons: [], disabledRuntimeAddonIds: [] };
          }
          return { sessions: [] };
        },
      },
      i18n: createInlineI18n('en'),
      addons: createAddonRegistry({ api: { request: async () => ({}) }, onChange() {} }),
      barView: {
        root: makeMiniEl('div'),
        ctxBtn: makeMiniEl('button'),
        settingsBtn: makeMiniEl('button'),
        compactBtn: makeMiniEl('button'),
        quota5hEl: makeMiniEl('button'),
        quotaEl: makeMiniEl('button'),
        renderSnapshot() {},
        renderQuota() {},
        renderDelegatedItems() {},
        renderAddonButtons() {},
        setNote() {},
        setReconnecting() {},
        setExpandedState() {},
        setRemoteDockMode() {},
      },
      surfaceViews: {
        mountSettingsCanvas: (_root, opts) => {
          capturedHandlers = opts.handlers;
          return { sync() {}, applyTheme() {}, getElementById: () => null, dispose() {} };
        },
        mountQuickPopover: () => ({ sync() {}, applyTheme() {}, getElementById: () => null, dispose() {} }),
      },
      doc,
      win: { setTimeout, clearTimeout },
    });

    await ctrl.importSettings();
    assert.equal(apiPosts.length, 1, 'handleImportSettings must send a single atomic /api/settings/update POST');
    assert.equal(apiPosts[0].modelLimits.length, 3);
    assert.equal(apiPosts[0].defaultCustomLimit, 128000);
    ctrl.destroy();
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('TC-V501-08: ARIA tab-panel linkage, src/ui/index.html live regions, and styles.css a11y rules', () => {
  const doc = makeMiniDoc();
  const root = makeMiniEl('div');
  const views = createSurfaceViews({ doc, i18n: createInlineI18n('en'), presets: [32000, 64000, 128000, 200000] });
  views.mountQuickPopover(root, { initialTab: 'context', handlers: {} });

  const tabs = root.querySelectorAll('[role="tab"]');
  const panels = root.querySelectorAll('[role="tabpanel"]');
  assert.equal(tabs.length, 2);
  assert.equal(panels.length, 2);
  for (let i = 0; i < 2; i += 1) {
    assert.ok(tabs[i].getAttribute('id'), 'Tab must have id');
    assert.equal(tabs[i].getAttribute('aria-controls'), panels[i].getAttribute('id'));
    assert.equal(panels[i].getAttribute('aria-labelledby'), tabs[i].getAttribute('id'));
  }

  const indexHtml = fs.readFileSync(path.join(REPO_ROOT, 'src', 'ui', 'index.html'), 'utf8');
  assert.equal(/<main[^>]*aria-live=/i.test(indexHtml), false, '<main> must not carry aria-live');
  assert.match(indexHtml, /id="compact-status"[^>]*role="status"[^>]*aria-live="polite"/i);
  assert.match(indexHtml, /id="limit-feedback"[^>]*role="status"[^>]*aria-live="polite"/i);

  const stylesCss = fs.readFileSync(path.join(REPO_ROOT, 'src', 'ui', 'styles.css'), 'utf8');
  assert.match(stylesCss, /:focus-visible/);
  assert.match(stylesCss, /@media\s*\(\s*prefers-reduced-motion:\s*reduce\s*\)/);
});

test('TC-V501-09: configuration, architecture overview/ADR-0004, and installation docs stay synchronized', () => {
  for (const rel of ['docs/reference/configuration.md', 'docs/reference/configuration.ko.md']) {
    const text = fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8');
    assert.ok(text.includes('STATUSBAR_SWEEP_INTERVAL_MS'), `${rel} must document STATUSBAR_SWEEP_INTERVAL_MS`);
    assert.ok(
      text.includes('Array<[string, { limit: number, updatedAt: number }]>'),
      `${rel} must document on-disk tuple array schema for modelLimits/sessions`,
    );
  }

  for (const rel of ['docs/architecture/overview.md', 'docs/architecture/overview.ko.md']) {
    const text = fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8');
    assert.equal(/per-launch credentials|실행별 자격증명/.test(text), false, `${rel} must not contain stale per-launch credentials wording`);
    assert.ok(text.includes('0004-tokenless-broker-lease-and-secret-free-bridge.md'), `${rel} must link ADR-0004`);
  }

  assert.equal(
    fs.existsSync(path.join(REPO_ROOT, 'docs/architecture/decisions/0004-tokenless-broker-lease-and-secret-free-bridge.md')),
    true,
  );
  const adrIndex = fs.readFileSync(path.join(REPO_ROOT, 'docs/architecture/decisions/README.md'), 'utf8');
  assert.ok(adrIndex.includes('0004-tokenless-broker-lease-and-secret-free-bridge.md'));

  for (const rel of ['docs/guides/installation.md', 'docs/guides/installation.ko.md']) {
    const text = fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8');
    const matches = text.match(/node bin\/addon-host\.js trust approve antigravity-statusbar/g) || [];
    assert.ok(matches.length >= 2, `${rel} must include trust approve command in both install and update sections`);
  }
});

test('TC-V600-01: async fs confinement, port-lease async boundaries, batch modelLimits validation, and build-renderer fail-closed checks', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-v600-bounds-'));
  try {
    const realTmp = fs.realpathSync(tmpDir);

    // 1. assertNoSymlinkAncestorsAsync depth cap, ENOTDIR intermediate file, EACCES propagation, and ENOENT short-circuit
    const deepPath = `/${Array.from({ length: 260 }, (_, i) => `d${i}`).join('/')}`;
    await assert.rejects(
      () => assertNoSymlinkAncestorsAsync(deepPath, { lstat: async () => ({ isSymbolicLink: () => false }) }, 'linux'),
      /ERR_PATH_TOO_DEEP/,
    );
    const interFile = path.join(realTmp, 'not-a-dir');
    fs.writeFileSync(interFile, 'x', 'utf8');
    await assert.rejects(
      () => assertNoSymlinkAncestorsAsync(path.join(interFile, 'child')),
      /ERR_NOT_A_DIRECTORY/,
    );
    await assert.rejects(
      () =>
        assertNoSymlinkAncestorsAsync('/a/b', {
          lstat: async () => {
            const err = new Error('denied');
            err.code = 'EACCES';
            throw err;
          },
        }, 'linux'),
      /denied/,
    );
    await assert.doesNotReject(() => assertNoSymlinkAncestorsAsync(path.join(realTmp, 'nonexistent', 'nested')));

    // 2. resolveConfinedPortLeaseFileAsync, readHostPortLeaseAsync & statHostPortLeaseFingerprintAsync boundaries
    await assert.rejects(() => resolveConfinedPortLeaseFileAsync('\\\\evil\\share'), /ERR_INVALID_HOST_DATA_DIR/);
    const missingBase = path.join(realTmp, 'missing-host-data');
    assert.equal((await resolveConfinedPortLeaseFileAsync(missingBase)).exists, false);
    assert.equal(await statHostPortLeaseFingerprintAsync({ hostDataDir: missingBase }), null);
    assert.equal(await statHostPortLeaseFingerprintAsync({ hostDataDir: '\\\\evil\\share' }), null);
    assert.equal(await readHostPortLeaseAsync({ hostDataDir: '\\\\evil\\share' }), null);

    // Realpath escape on port-leases directory or lease file must fail closed
    const escapeHostDir = path.join(realTmp, 'escape-host');
    const escapeLeasesDir = path.join(escapeHostDir, 'port-leases');
    fs.mkdirSync(escapeLeasesDir, { recursive: true });
    const escapeLeaseFile = path.join(escapeLeasesDir, 'antigravity-statusbar.json');
    fs.writeFileSync(escapeLeaseFile, '{}', 'utf8');
    await assert.rejects(
      () =>
        resolveConfinedPortLeaseFileAsync(escapeHostDir, 'antigravity-statusbar', {
          ...fs.promises,
          realpath: async (p) => (p.endsWith('port-leases') ? path.join(realTmp, 'outside-dir') : fs.promises.realpath(p)),
        }),
      /ERR_PORT_LEASE_ESCAPES_HOST_DATA_DIR/,
    );
    await assert.rejects(
      () =>
        resolveConfinedPortLeaseFileAsync(escapeHostDir, 'antigravity-statusbar', {
          ...fs.promises,
          realpath: async (p) => (p.endsWith('antigravity-statusbar.json') ? path.join(realTmp, 'outside.json') : fs.promises.realpath(p)),
        }),
      /ERR_PORT_LEASE_ESCAPES_HOST_DATA_DIR/,
    );

    // 3. statusbar-service batch modelLimits rejects non-array, oversized list, and non-object/array entries
    const store = createJsonSettingsStore({ dataDir: path.join(realTmp, 'svc-data') });
    const service = createStatusbarService({
      telemetryPort: {
        listSessions: async () => [],
        getSessionTelemetry: async () => null,
        getQuotaSummary: async () => ({ available: false, groups: [] }),
      },
      compactionPort: {
        compactSession: async () => ({ accepted: true }),
        dispatchCommand: async () => ({ accepted: true }),
      },
      settingsPort: store,
    });
    await assert.rejects(() => service.updateSettings({ modelLimits: 'not-an-array' }), /must be an array/i);
    await assert.rejects(
      () =>
        service.updateSettings({
          modelLimits: Array.from({ length: 65 }, (_, i) => ({ model: `M${i}`, limit: 128000 })),
        }),
      /at most 64/i,
    );
    await assert.rejects(() => service.updateSettings({ modelLimits: [null] }), /must be an object/i);
    await assert.rejects(() => service.updateSettings({ modelLimits: [['M', 128000]] }), /must be an object/i);

    // 4. buildStaticRenderer rejects file-at-outDir and missing manifestPath
    await assert.rejects(() => buildStaticRenderer({ outDir: interFile, check: true }), /ERR_OUT_PATH_NOT_DIRECTORY/);
    await assert.rejects(
      () =>
        buildStaticRenderer({
          outDir: path.join(realTmp, 'fresh-out'),
          manifestPath: path.join(realTmp, 'missing-manifest.json'),
          check: true,
        }),
      /ERR_INVALID_MANIFEST_FILE/,
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
