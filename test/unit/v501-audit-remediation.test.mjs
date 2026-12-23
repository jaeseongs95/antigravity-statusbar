import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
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
import { assertNoSymlinkAncestors, assertNoSymlinkAncestorsAsync } from '../../src/adapters/shared/fs-safety.mjs';
import { createAntigravityCompactionAdapter } from '../../src/adapters/antigravity/compaction-adapter.mjs';
import { createSidecarServer, startSidecar } from '../../src/adapters/antigravity/sidecar-entry.mjs';
import {
  readHostPortLeaseAsync,
  resolveConfinedPortLeaseFileAsync,
  statHostPortLeaseFingerprintAsync,
} from '../../src/adapters/antigravity/addon/port-lease-reader.mjs';
import { buildStaticRenderer } from '../../scripts/build-renderer.mjs';
import {
  createSettingsBridgePublisher,
  createSidecarInstanceId,
  isProcessAlive,
  parseSidecarInstancePid,
} from '../../src/adapters/antigravity/addon/runtime-publisher.mjs';
import { createSidecarApiClient } from '../../src/adapters/antigravity/addon/api-client.mjs';
import { ADDON_ENUMS, RENDERER_ENUMS } from '../../src/adapters/antigravity/addon/enums.mjs';
import { createBarView } from '../../src/adapters/antigravity/addon/bar-view.mjs';
import { createAddonRegistry } from '../../src/adapters/antigravity/addon/addon-bridge.mjs';
import { createBarController } from '../../src/adapters/antigravity/addon/bar-controller.mjs';
import { createInlineI18n } from '../../src/adapters/antigravity/addon/i18n.mjs';
import { createSurfaceViews } from '../../src/adapters/antigravity/addon/surface-views.mjs';
import { renderAddonRendererBundleFiles } from '../../src/adapters/antigravity/addon/bundle-builder.mjs';
import { createBodyMutationObserver, startAddonStatusbar, startStandbyStatusbar } from '../../src/adapters/antigravity/addon/bootstrap.mjs';
import { installUiBridge, renderUiBridgeScript } from '../../src/adapters/antigravity/ui-bridge.mjs';
import { acquireDirLock, writeFileAtomic } from '../../src/adapters/storage/fs-atomic-lock.mjs';
import { createAddonHostAdapter } from '../../src/adapters/antigravity/addon/addon-host-adapter.mjs';
import { isCliEntrypoint } from '../../src/core/node-version-guard.mjs';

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

test('TC-V602-14: firmlink capability detection, bootstrap resolvePort/configure fault isolation, overlay/runtimeAddon throws, and publish/teardown race', async () => {
  const origWarn = console.warn;
  const warns = [];
  console.warn = (...args) => warns.push(args.join(' '));
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-v602-fault5-'));
  try {
    // 1) fs-safety: canonical firmlink target allowed; arbitrary target rejected; readlink EACCES propagated
    assert.doesNotThrow(() =>
      assertNoSymlinkAncestors('/tmp/app/data.json', {
        lstatSync: (p) => ({ isSymbolicLink: () => String(p) === '/tmp' }),
        readlinkSync: () => 'private/tmp',
      }),
    );
    assert.throws(
      () =>
        assertNoSymlinkAncestors('/tmp/app/data.json', {
          lstatSync: (p) => ({ isSymbolicLink: () => String(p) === '/tmp' }),
          readlinkSync: () => '/evil/tmp',
        }),
      /ERR_SYMLINK_FORBIDDEN/,
    );
    assert.throws(
      () =>
        assertNoSymlinkAncestors('/tmp/app/data.json', {
          lstatSync: (p) => ({ isSymbolicLink: () => String(p) === '/tmp' }),
          readlinkSync: () => {
            throw Object.assign(new Error('readlink denied'), { code: 'EACCES' });
          },
        }),
      (err) => err?.code === 'EACCES',
    );

    // 2) bootstrap: resolvePort rejection and configure() throw are isolated with warnings
    const bDoc = makeMiniDoc();
    const badApi = {
      isConfigured: () => false,
      isConnected: () => false,
      getBaseUrl: () => '',
      configure: () => {
        throw new Error('configure boom');
      },
      clearConnection: () => false,
      abortAll() {},
      post: async () => ({}),
    };
    const appFail = startAddonStatusbar({
      addons: createAddonRegistry({ api: badApi, onChange() {} }),
      hostPort: {
        surface: 'desktop',
        capabilities: { hasLocalLoopback: true, hasSettingsBridge: false },
        resolvePort: () => Promise.reject(new Error('resolvePort boom')),
        mountSlot: () => makeMiniEl('div'),
        unmountSlot() {},
        injectStyle() {},
        removeStyle() {},
        onDispose() {},
      },
      api: badApi,
      i18n: createInlineI18n('ko'),
      doc: bDoc,
      win: {},
      createBarViewFn: createBarView,
      createBarControllerFn: createBarController,
    });
    await new Promise((r) => setTimeout(r, 25));
    appFail.dispose();
    assert.ok(warns.some((w) => w.includes('resolvePort')));

    // 3) bar-controller: syncOverlaySurface throw, setV.dispose throw in settings page unmount, runtimeAddon.onClick throw
    const cDoc = makeMiniDoc();
    let setPageHooks = null;
    const fakeApi = { isConfigured: () => true, isConnected: () => true, post: async () => ({ locale: 'ko', autoCompact: true, customButtons: [] }) };
    const addons = createAddonRegistry({ api: fakeApi, onChange() {} });
    addons.register({
      id: 'rt1',
      label: 'RT1',
      command: '/plan',
      onClick: () => {
        throw new Error('runtime addon click boom');
      },
    });
    const ctrl = createBarController({
      hostPort: {
        surface: 'desktop',
        capabilities: { hasLocalLoopback: true },
        registerSettingsPage: (opts) => {
          setPageHooks = opts;
          return () => {};
        },
        openModal: () => ({ bodyEl: makeMiniEl('div'), close() {} }),
      },
      api: fakeApi,
      i18n: createInlineI18n('ko'),
      addons,
      barView: createBarView({ doc: cDoc, i18n: createInlineI18n('ko') }),
      surfaceViews: {
        mountQuickPopover: () => ({ update() {}, dispose() {} }),
        mountSettingsCanvas: (_el, o) => {
          modalHandlers = o?.handlers || null;
          return {
          setTheme() {},
          update() {
            uCalls += 1;
            if (uCalls >= 2) throw new Error('overlay update boom');
          },
          dispose() {
            throw new Error('settings view dispose boom');
          },
          };
        },
      },
      sharedState: {
        quotaState: null,
        autoCompact: true,
        autoCompactWhileRunning: 'resume',
        defaultCustomLimit: null,
        modelLimits: [],
        sessionLimits: new Map(),
        fallbackSessionId: '',
      },
      doc: cDoc,
      win: {},
    });
    let uCalls = 0;
    let modalHandlers = null;
    ctrl.openSettings();
    if (setPageHooks?.onMount) setPageHooks.onMount(makeMiniEl('div'));
    ctrl.openGlobalLimits();
    ctrl.setTheme('light');
    if (modalHandlers?.onDefaultInput) modalHandlers.onDefaultInput('200000');
    ctrl.render();
    const findRt = (n) => {
      if (!n) return null;
      if (n.getAttribute && n.getAttribute('data-addon-btn-key') === 'r:rt1') return n;
      for (const ch of n.childNodes || []) {
        const f = findRt(ch);
        if (f) return f;
      }
      return null;
    };
    const rtBtn = findRt(ctrl.rootEl);
    if (rtBtn) rtBtn.dispatchEvent({ type: 'click', isTrusted: true });
    if (setPageHooks?.onUnmount) setPageHooks.onUnmount();
    if (setPageHooks?.onClose) setPageHooks.onClose();
    ctrl.destroy();
    assert.ok(warns.some((w) => w.includes('syncOverlaySurface')));
    assert.ok(warns.some((w) => w.includes('runtimeAddon.onClick')));

    // 4) runtime-publisher: publish() queued behind teardown() respects tornDown guard without rewriting active
    const raceDir = path.join(tmpDir, 'race-host');
    fs.mkdirSync(raceDir, { recursive: true });
    const racePub = createSettingsBridgePublisher({ hostDataDir: raceDir, isProcessAliveFn: () => true });
    const idA = `sb-${process.pid}-11223344`;
    await racePub.publish({ baseUrl: 'http://127.0.0.1:45001', instanceId: idA });
    await Promise.all([
      racePub.teardown(),
      racePub.publish({ baseUrl: 'http://127.0.0.1:45002', instanceId: idA }),
    ]);
    const rtAfter = JSON.parse(fs.readFileSync(path.join(raceDir, 'antigravity-statusbar-runtime.json'), 'utf8'));
    assert.equal(rtAfter.mode, 'standby');
  } finally {
    console.warn = origWarn;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('TC-V602-15: injectOverlayStyle, theme.onDidChange, applyConn, standby.queryAnchor, and firmlink ENOENT/non-firmlink guards', async () => {
  const origWarn = console.warn;
  const warns = [];
  console.warn = (...args) => warns.push(args.join(' '));
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-v602-fault6-'));
  try {
    // 1) surface-views isolates throwing injectOverlayStyle callback
    const svDoc = makeMiniDoc();
    const sv = createSurfaceViews({
      doc: svDoc,
      i18n: createInlineI18n('ko'),
      presets: [128000],
      injectOverlayStyle: () => {
        throw new Error('style inject boom');
      },
    });
    const m = sv.mountSettingsCanvas(makeMiniEl('div'), { state: {}, handlers: {} });
    m.dispose();
    assert.ok(warns.some((w) => w.includes('injectOverlayStyle')));

    // 2) bootstrap isolates theme.onDidChange throw & applyConn api.configure throw when resolvePort succeeds
    const bDoc = makeMiniDoc();
    const badCfgApi = {
      isConfigured: () => false,
      isConnected: () => false,
      getBaseUrl: () => '',
      configure: () => {
        throw new Error('applyConn boom');
      },
      clearConnection: () => false,
      abortAll() {},
      post: async () => ({}),
    };
    const appCfg = startAddonStatusbar({
      addons: createAddonRegistry({ api: badCfgApi, onChange() {} }),
      hostPort: {
        surface: 'desktop',
        capabilities: { hasLocalLoopback: true, hasSettingsBridge: true, hasStructuredDiagnostics: true },
        getSettings: () => ({ status: 'ok', data: { mode: 'active', baseUrl: 'http://127.0.0.1:49991', instanceId: 'inst-1' } }),
        netFetch: async () => ({ ok: true, status: 200, json: async () => ({}) }),
        theme: {
          onDidChange: () => {
            throw new Error('theme sub boom');
          },
        },
        onVisibilityChange: () => {
          throw new Error('vis sub boom');
        },
        hostI18n: {
          onDidChange: () => {
            throw new Error('i18n sub boom');
          },
        },
        resolvePort: async () => ({ ok: true, origin: 'http://127.0.0.1:49991' }),
        mountSlot: () => makeMiniEl('div'),
        unmountSlot() {},
        injectStyle() {},
        removeStyle() {},
        onDispose() {},
      },
      api: badCfgApi,
      i18n: createInlineI18n('ko'),
      doc: bDoc,
      win: {},
      createBarViewFn: createBarView,
      createBarControllerFn: createBarController,
    });
    await new Promise((r) => setTimeout(r, 25));
    appCfg.dispose();
    assert.ok(warns.some((w) => w.includes('theme.onDidChange')));
    assert.ok(warns.some((w) => w.includes('onVisibilityChange')));
    assert.ok(warns.some((w) => w.includes('hostI18n.onDidChange')));
    assert.ok(warns.some((w) => w.includes('applyConn')));

    // 3) standby.queryAnchor throw logs warning and does not throw
    const sDoc = makeMiniDoc();
    const sb = startStandbyStatusbar({
      hostPort: {
        mountSlot: () => makeMiniEl('div'),
        unmountSlot() {},
        injectStyle() {},
        removeStyle() {},
        onDispose() {},
        queryAnchor: () => {
          throw new Error('anchor boom');
        },
      },
      i18n: createInlineI18n('ko'),
      doc: sDoc,
      win: {},
    });
    sb.dispose();
    assert.ok(warns.some((w) => w.includes('standby.queryAnchor')));

    // 4) fs-safety: non-firmlink /private/tmp with leading slash & ENOENT readlink rejects symlink
    assert.doesNotThrow(() =>
      assertNoSymlinkAncestors('/tmp/app/f.json', {
        lstatSync: (p) => ({ isSymbolicLink: () => String(p) === '/tmp' }),
        readlinkSync: () => '/private/tmp',
      }),
    );
    assert.throws(
      () =>
        assertNoSymlinkAncestors('/tmp/app/f.json', {
          lstatSync: (p) => ({ isSymbolicLink: () => String(p) === '/tmp' }),
          readlinkSync: () => {
            throw Object.assign(new Error('missing'), { code: 'ENOENT' });
          },
        }),
      /ERR_SYMLINK_FORBIDDEN/,
    );

    // 5) json-settings-store logs lock release warning without masking update() success
    const origStderr = process.stderr.write.bind(process.stderr);
    const origFspRead = fsp.readFile;
    let storeErrBuf = '';
    const storeDir = path.join(tmpDir, 'store-rel');
    fs.mkdirSync(storeDir, { recursive: true });
    try {
      process.stderr.write = (chunk, ...rest) => {
        storeErrBuf += String(chunk || '');
        return origStderr(chunk, ...rest);
      };
      fsp.readFile = async (p, ...rest) => {
        if (String(p).includes('.lock') && String(p).endsWith('owner')) {
          throw Object.assign(new Error('owner denied'), { code: 'EACCES' });
        }
        return origFspRead.call(fsp, p, ...rest);
      };
      const relStore = createJsonSettingsStore({ dataDir: storeDir });
      const updated = await relStore.update({ locale: 'en' });
      assert.equal(updated.locale, 'en');
      assert.ok(storeErrBuf.includes('lock release warning'));
    } finally {
      process.stderr.write = origStderr;
      fsp.readFile = origFspRead;
      fs.rmSync(storeDir, { recursive: true, force: true });
    }
  } finally {
    console.warn = origWarn;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('TC-V602-13: runtime-publisher lock-release warning/read error propagation and sidecar exit/uncaughtException teardownSync isolation', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-v602-fault4-'));
  const origStderr = process.stderr.write.bind(process.stderr);
  let errBuf = '';
  process.stderr.write = (chunk, ...rest) => {
    errBuf += String(chunk || '');
    return origStderr(chunk, ...rest);
  };
  try {
    const hostDir = path.join(tmpDir, 'host');
    fs.mkdirSync(hostDir, { recursive: true });
    const rtFile = path.join(hostDir, 'antigravity-statusbar-runtime.json');
    const idA = `sb-${process.pid}-ffff6666`;
    const pubSym = createSettingsBridgePublisher({ hostDataDir: hostDir, isProcessAliveFn: () => true });
    await pubSym.publish({ baseUrl: 'http://127.0.0.1:44001', instanceId: idA });

    // 1) readActiveStateAsync/Sync symlink error propagation when runtime file becomes symlink
    const outside = path.join(tmpDir, 'outside.json');
    fs.writeFileSync(outside, '{}', 'utf8');
    fs.unlinkSync(rtFile);
    let symlinkOk = false;
    try {
      fs.symlinkSync(outside, rtFile, 'file');
      symlinkOk = true;
    } catch (symErr) {
      if (symErr?.code !== 'EPERM' && symErr?.code !== 'EACCES') throw symErr;
    }
    if (symlinkOk) {
      await assert.rejects(() => pubSym.publish({ baseUrl: 'http://127.0.0.1:44002', instanceId: idA }), /ERR_SYMLINK_FORBIDDEN/);
      assert.throws(() => pubSym.teardownSync(), /ERR_SYMLINK_FORBIDDEN/);
      fs.unlinkSync(rtFile);
    } else {
      const origLstatAsync = fs.promises.lstat;
      const origLstatSync = fs.lstatSync;
      const isSymTarget = (p) => path.basename(String(p)).toLowerCase() === 'antigravity-statusbar-runtime.json';
      fs.promises.lstat = async (p, ...rest) => {
        if (isSymTarget(p)) return { isSymbolicLink: () => true, isFile: () => false, isDirectory: () => false };
        return origLstatAsync.call(fs.promises, p, ...rest);
      };
      fs.lstatSync = (p, ...rest) => {
        if (isSymTarget(p)) return { isSymbolicLink: () => true, isFile: () => false, isDirectory: () => false };
        return origLstatSync.call(fs, p, ...rest);
      };
      try {
        await assert.rejects(() => pubSym.publish({ baseUrl: 'http://127.0.0.1:44002', instanceId: idA }), /ERR_SYMLINK_FORBIDDEN/);
        assert.throws(() => pubSym.teardownSync(), /ERR_SYMLINK_FORBIDDEN/);
      } finally {
        fs.promises.lstat = origLstatAsync;
        fs.lstatSync = origLstatSync;
      }
    }

    // 2) readActiveStateAsync/Sync non-ENOENT read error propagation via mocked fs.readFileSync / fs.promises.readFile
    const pubErr = createSettingsBridgePublisher({ hostDataDir: hostDir, isProcessAliveFn: () => true });
    await pubErr.publish({ baseUrl: 'http://127.0.0.1:44001', instanceId: idA });
    const origReadFile = fs.promises.readFile;
    const origReadFileSync = fs.readFileSync;
    const tmpBase = path.basename(tmpDir).toLowerCase();
    const isTargetRt = (p) => {
      const s = String(p);
      return path.basename(s).toLowerCase() === 'antigravity-statusbar-runtime.json' &&
        path.basename(path.dirname(s)).toLowerCase() === 'host' &&
        path.basename(path.dirname(path.dirname(s))).toLowerCase() === tmpBase;
    };
    try {
      fs.promises.readFile = async (p, ...rest) => {
        if (isTargetRt(p)) throw Object.assign(new Error('read denied async'), { code: 'EACCES' });
        return origReadFile.call(fs.promises, p, ...rest);
      };
      await assert.rejects(
        () => pubErr.publish({ baseUrl: 'http://127.0.0.1:44003', instanceId: idA }),
        (err) => err?.code === 'EACCES',
      );
      fs.readFileSync = (p, ...rest) => {
        if (isTargetRt(p)) throw Object.assign(new Error('read denied sync'), { code: 'EACCES' });
        return origReadFileSync.call(fs, p, ...rest);
      };
      assert.throws(() => pubErr.teardownSync(), (err) => err?.code === 'EACCES');
    } finally {
      fs.promises.readFile = origReadFile;
      fs.readFileSync = origReadFileSync;
    }

    // 3) withBridgeLock release warning does not mask publish success when lock owner read fails
    const origOwnerRead = fsp.readFile;
    const pubRel = createSettingsBridgePublisher({ hostDataDir: hostDir, isProcessAliveFn: () => true });
    try {
      fsp.readFile = async (p, ...rest) => {
        if (String(p).includes('.lock') && String(p).endsWith('owner')) {
          throw Object.assign(new Error('lock owner read denied'), { code: 'EACCES' });
        }
        return origOwnerRead.call(fsp, p, ...rest);
      };
      await pubRel.publish({ baseUrl: 'http://127.0.0.1:44004', instanceId: idA });
      assert.ok(errBuf.includes('lock release warning'));
    } finally {
      fsp.readFile = origOwnerRead;
      fs.rmSync(`${rtFile}.lock`, { recursive: true, force: true });
    }

    // 4) sidecar-entry exit & uncaughtException handlers isolate throwing teardownSync
    const sidecarUrl = new URL('../../src/adapters/antigravity/sidecar-entry.mjs', import.meta.url).href;
    const childScript = `
      import { startSidecar } from ${JSON.stringify(sidecarUrl)};
      const sc = await startSidecar({
        ANTIGRAVITY_SIDECAR_UI_TOKEN: 'tok-v602-exit-child-secret-123456',
        ANTIGRAVITY_LS_ADDRESS: '127.0.0.1:1',
        ANTIGRAVITY_CSRF_TOKEN: 'dummy',
        STATUSBAR_DATA_DIR: ${JSON.stringify(path.join(tmpDir, 'c-data'))},
        HOST_DATA_DIR: ${JSON.stringify(path.join(tmpDir, 'c-host'))},
        STATUSBAR_SIDECAR_PORT: '0',
        STATUSBAR_WATCH_STDIN: '0',
      }, {
        watchStdin: false,
        statHostPortLeaseFingerprint: () => null,
        readHostPortLease: () => null,
        rendererPublisher: {
          publish: async () => 'x',
          teardown: async () => 'x',
          teardownSync: () => { throw new Error('teardownSync boom'); },
          isSuperseded: async () => false,
        },
      });
      if (process.argv.includes('uncaught')) {
        setTimeout(() => { throw new Error('simulated uncaught'); }, 10);
      } else {
        process.exit(0);
      }
    `;
    const exitRes = spawnSync(process.execPath, ['--input-type=module', '-e', childScript, '--', 'exit'], {
      encoding: 'utf8',
    });
    assert.equal(exitRes.status, 0);
    assert.ok(String(exitRes.stderr || '').includes('exit teardownSync warning'));
    const uncRes = spawnSync(process.execPath, ['--input-type=module', '-e', childScript, '--', 'uncaught'], {
      encoding: 'utf8',
    });
    assert.equal(uncRes.status, 1);
    assert.ok(String(uncRes.stderr || '').includes('uncaughtException teardownSync warning'));
  } finally {
    process.stderr.write = origStderr;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('TC-V602-12: whenDomReady rejection, overlay dispose/openExternal isolation, surface-views getRootNode guard, publisher teardown-after-rmdir, and sidecar sweepTimer', async () => {
  const origWarn = console.warn;
  const warns = [];
  console.warn = (...args) => warns.push(args.join(' '));
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-v602-fault3-'));
  try {
    // 1) createBodyMutationObserver logs warning when whenDomReady rejects
    const obs = createBodyMutationObserver(
      {},
      { body: null },
      { whenDomReady: () => Promise.reject(new Error('dom ready boom')) },
      () => {},
      {},
      {},
      null,
    );
    await new Promise((r) => setTimeout(r, 15));
    obs.disconnect();
    assert.ok(warns.some((w) => w.includes('whenDomReady')));

    // 2) bar-controller: view.dispose throw, modV.dispose throw in onClose, openExternal sync throw
    const cDoc = makeMiniDoc();
    const cap = {};
    let modalOnClose = null;
    const fakeApi = { isConfigured: () => true, isConnected: () => true, post: async () => ({ locale: 'ko', autoCompact: true, customButtons: [] }) };
    const ctrl = createBarController({
      hostPort: {
        surface: 'desktop',
        capabilities: { hasLocalLoopback: true },
        checkForUpdate: async () => ({ ok: true, available: true, latestVersion: '9.9.9', releaseUrl: 'https://github.com/jaeseongs95/antigravity-statusbar/releases' }),
        openExternal: () => {
          throw new Error('openExternal boom');
        },
        openPopup: () => ({ bodyEl: makeMiniEl('div'), close() {}, reposition() {} }),
        openModal: (_opts) => {
          modalOnClose = _opts?.onClose || null;
          return { bodyEl: makeMiniEl('div'), close() {} };
        },
      },
      api: fakeApi,
      i18n: createInlineI18n('ko'),
      addons: createAddonRegistry({ api: fakeApi, onChange() {} }),
      barView: createBarView({ doc: cDoc, i18n: createInlineI18n('ko') }),
      surfaceViews: {
        mountQuickPopover: (_el, o) => {
          cap.popup = o.handlers;
          return { update() {}, dispose() {} };
        },
        mountSettingsCanvas: (_el, o) => {
          cap.modal = o.handlers;
          return {
            update() {},
            dispose() {
              throw new Error('view dispose boom');
            },
          };
        },
      },
      sharedState: {
        quotaState: null,
        autoCompact: true,
        autoCompactWhileRunning: 'resume',
        defaultCustomLimit: null,
        modelLimits: [],
        sessionLimits: new Map(),
        fallbackSessionId: '',
      },
      doc: cDoc,
      win: {},
    });
    ctrl.openContextPopup();
    ctrl.openGlobalLimits();
    cap.popup.onCheckUpdates();
    await new Promise((r) => setTimeout(r, 15));
    cap.popup.onOpenReleaseNotes();
    if (modalOnClose) modalOnClose();
    ctrl.openGlobalLimits();
    ctrl.destroy();
    assert.ok(warns.some((w) => w.includes('openExternal')));
    assert.ok(warns.some((w) => w.includes('modV.dispose')));
    assert.ok(warns.some((w) => w.includes('view.dispose')));

    // 3) surface-views getRootNode throw fallback
    const svDoc = makeMiniDoc();
    const sv = createSurfaceViews({ doc: svDoc, i18n: createInlineI18n('ko'), presets: [128000] });
    const mountEl = makeMiniEl('div');
    const mounted = sv.mountSettingsCanvas(mountEl, { state: {}, handlers: {} });
    const findInput = (n) => {
      if (!n) return null;
      if (n.tagName === 'INPUT') return n;
      for (const ch of n.childNodes || []) {
        const f = findInput(ch);
        if (f) return f;
      }
      return null;
    };
    const inp = findInput(mountEl);
    if (inp) {
      inp.getRootNode = () => {
        throw new Error('rootNode boom');
      };
    }
    mounted.update({});
    mounted.dispose();
    assert.ok(warns.some((w) => w.includes('getRootNode')));

    // 4) runtime-publisher teardown when hostDataDir is removed mid-lifecycle
    const ghostDir = path.join(tmpDir, 'ghost-host');
    fs.mkdirSync(ghostDir, { recursive: true });
    const pubGhost = createSettingsBridgePublisher({ hostDataDir: ghostDir, isProcessAliveFn: () => true });
    await pubGhost.publish({ baseUrl: 'http://127.0.0.1:43001', instanceId: `sb-${process.pid}-eeee5555` });
    fs.rmSync(ghostDir, { recursive: true, force: true });
    await pubGhost.teardown();
    assert.equal(fs.existsSync(ghostDir), false, 'teardown must not recreate a deleted hostDataDir');

    // 5) sidecar-entry background sweepTimer fires and clears cleanly on stop()
    const sHost = path.join(tmpDir, 'sweep-host');
    fs.mkdirSync(sHost, { recursive: true });
    const sweepPort = await new Promise((resolve, reject) => {
      const srv = http.createServer();
      srv.once('error', reject);
      srv.listen(0, '127.0.0.1', () => {
        const addr = srv.address();
        const p = addr && typeof addr === 'object' ? addr.port : 0;
        srv.close((err) => (err ? reject(err) : resolve(p)));
      });
    });
    const sData = path.join(tmpDir, 'sweep-data');
    fs.mkdirSync(sData, { recursive: true });
    fs.writeFileSync(
      path.join(sData, 'settings.json'),
      `${JSON.stringify({ schemaVersion: 1, autoCompact: true, defaultCustomLimit: 128000 })}\n`,
      'utf8',
    );
    const sc = await startSidecar(
      {
        ANTIGRAVITY_SIDECAR_UI_TOKEN: 'tok-v602-sweep-secret-12345678901',
        ANTIGRAVITY_LS_ADDRESS: '127.0.0.1:1',
        ANTIGRAVITY_CSRF_TOKEN: 'dummy-csrf-sweep',
        ANTIGRAVITY_PLUGIN_DATA_DIR: sData,
        ANTIGRAVITY_ADDON_HOST_DATA_DIR: sHost,
        STATUSBAR_SIDECAR_PORT: String(sweepPort),
        STATUSBAR_SWEEP_INTERVAL_MS: '1000',
        STATUSBAR_WATCH_STDIN: '0',
        STATUSBAR_DISABLE_ADDON_PUBLISH: '1',
      },
      { watchStdin: false, statHostPortLeaseFingerprint: () => null, readHostPortLease: () => null },
    );
    const origStderrForSweep = process.stderr.write.bind(process.stderr);
    let sweepStderr = '';
    process.stderr.write = (chunk, ...rest) => {
      sweepStderr += String(chunk || '');
      return origStderrForSweep(chunk, ...rest);
    };
    try {
      assert.ok(sc.port > 0);
      const deadline = Date.now() + 2500;
      while (!sweepStderr.includes('active session sweep warning') && Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 25));
      }
      assert.ok(sweepStderr.includes('active session sweep warning'), 'sweepTimer must fire and log unreachable LS error');
    } finally {
      process.stderr.write = origStderrForSweep;
      await sc.stop();
    }
  } finally {
    console.warn = origWarn;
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

    // 4. buildStaticRenderer rejects file-at-outDir, missing explicit outDir, and missing manifestPath
    await assert.rejects(() => buildStaticRenderer({ outDir: interFile, check: true }), /ERR_OUT_PATH_NOT_DIRECTORY/);
    await assert.rejects(
      () =>
        buildStaticRenderer({
          outDir: path.join(realTmp, 'fresh-out'),
          manifestPath: path.join(realTmp, 'missing-manifest.json'),
          check: true,
        }),
      /ERR_RENDERER_BUNDLE_MISSING/,
    );
    await assert.rejects(
      () =>
        buildStaticRenderer({
          outDir: path.join(process.cwd(), 'runtime', 'renderer'),
          manifestPath: path.join(realTmp, 'missing-manifest.json'),
          check: true,
        }),
      /ERR_INVALID_MANIFEST_FILE/,
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('TC-V601-01: superseded zombie sidecar yields port and fails closed on lease mismatch while preserving new owner runtime.json', async () => {
  // 1. parseSidecarInstancePid & isProcessAlive OS-neutral boundaries
  assert.equal(parseSidecarInstancePid('sb-14816-5ce94f49'), 14816);
  assert.equal(parseSidecarInstancePid(null), null);
  assert.equal(parseSidecarInstancePid(''), null);
  assert.equal(parseSidecarInstancePid('sb-0-deadbeef'), null);
  assert.equal(parseSidecarInstancePid('sb-123-zzzzzzzz'), null);
  assert.equal(parseSidecarInstancePid('not-an-id'), null);

  assert.equal(isProcessAlive(process.pid), true);
  assert.equal(isProcessAlive(0), false);
  assert.equal(isProcessAlive(-5), false);
  assert.equal(isProcessAlive(1.5), false);
  assert.equal(isProcessAlive(Number.NaN), false);
  const origKill = process.kill;
  try {
    process.kill = () => {
      const err = new Error('operation not permitted');
      err.code = 'EPERM';
      throw err;
    };
    assert.equal(isProcessAlive(4242), true, 'EPERM from signal-0 probe must treat process as alive');
    process.kill = () => {
      const err = new Error('no such process');
      err.code = 'ESRCH';
      throw err;
    };
    assert.equal(isProcessAlive(4242), false, 'ESRCH from signal-0 probe must treat process as dead');
  } finally {
    process.kill = origKill;
  }

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-v601-supersede-'));
  const hostDataDir = path.join(tmpRoot, 'host-data');
  const dataDir = path.join(tmpRoot, 'plugin-data');
  const leasesDir = path.join(hostDataDir, 'port-leases');
  fs.mkdirSync(leasesDir, { recursive: true });
  fs.mkdirSync(dataDir, { recursive: true });

  const allocateFreePort = () =>
    new Promise((resolve, reject) => {
      const srv = http.createServer();
      srv.once('error', reject);
      srv.listen(0, '127.0.0.1', () => {
        const addr = srv.address();
        const p = typeof addr === 'object' && addr ? addr.port : 0;
        srv.close(() => resolve(p));
      });
    });

  const writeLease = (port, leaseId, leaseToken) => {
    fs.writeFileSync(
      path.join(leasesDir, 'antigravity-statusbar.json'),
      JSON.stringify({
        schemaVersion: 1,
        hostPid: process.pid,
        hostInstanceId: 'host-v601-test',
        pluginId: 'antigravity-statusbar',
        updatedAt: new Date().toISOString(),
        targets: {
          'antigravity-sidecar': {
            host: '127.0.0.1',
            port,
            origin: `http://127.0.0.1:${port}`,
            leaseId,
            leaseToken,
            preferredPort: port,
            fallbackUsed: false,
            allocatedAt: new Date().toISOString(),
          },
        },
      }),
      'utf8',
    );
  };

  let sidecarA = null;
  let sidecarB = null;
  let sidecarC = null;
  try {
    // 2. Publisher isSuperseded unit boundaries (before publish, dead PID, live PID, teardown, corrupt file)
    const alivePids = new Set([process.pid]);
    const pub = createSettingsBridgePublisher({
      hostDataDir,
      fileName: 'unit-supersede.json',
      isProcessAliveFn: (pid) => alivePids.has(pid),
    });
    assert.equal(await pub.isSuperseded(), false, 'Never superseded before initial publish()');
    const idSelf = 'sb-2001-11111111';
    await pub.publish({ baseUrl: 'http://127.0.0.1:19101', instanceId: idSelf });
    assert.equal(await pub.isSuperseded(), false, 'Never superseded while owning runtime file');

    const unitPath = path.join(hostDataDir, 'unit-supersede.json');
    fs.writeFileSync(
      unitPath,
      JSON.stringify({ schemaVersion: 1, mode: 'active', baseUrl: 'http://127.0.0.1:19102', instanceId: 'sb-999999-22222222' }),
      'utf8',
    );
    assert.equal(await pub.isSuperseded(), false, 'Dead replacement PID must NOT trigger self-termination');

    alivePids.add(999999);
    assert.equal(await pub.isSuperseded(), true, 'Live replacement PID MUST report superseded=true');

    fs.writeFileSync(unitPath, '{corrupt', 'utf8');
    assert.equal(await pub.isSuperseded(), false, 'Corrupt runtime JSON must fail safe (false)');

    fs.unlinkSync(unitPath);
    assert.equal(await pub.isSuperseded(), false, 'Missing runtime JSON must fail safe (false)');

    fs.mkdirSync(unitPath);
    await assert.rejects(() => pub.isSuperseded(), /ERR_INVALID_SETTINGS_BRIDGE_FILE/);
    fs.rmdirSync(unitPath);

    await pub.teardown();
    assert.equal(await pub.isSuperseded(), false, 'After teardown(), isSuperseded() returns false');

    // 3. Integration Scenario A: zombie Sidecar A yields leased port on unchanged lease fingerprint when live Sidecar B takes ownership
    const leasedPort = await allocateFreePort();
    writeLease(leasedPort, 'v601-lease-id-0001', 'v601-lease-token-0123456789abcdef');

    let aSupersededCount = 0;
    const baseEnv = {
      ANTIGRAVITY_SIDECAR_UI_TOKEN: 'v601-standalone-token-0123456789abcdef',
      ANTIGRAVITY_ADDON_HOST_DATA_DIR: hostDataDir,
      ANTIGRAVITY_PLUGIN_DATA_DIR: dataDir,
      ANTIGRAVITY_LS_ADDRESS: '127.0.0.1:1',
      ANTIGRAVITY_CSRF_TOKEN: 'csrf-v601',
      STATUSBAR_SWEEP_INTERVAL_MS: '600000',
      STATUSBAR_LEASE_SYNC_INTERVAL_MS: '600000',
    };

    sidecarA = await startSidecar(baseEnv, {
      watchStdin: false,
      onSuperseded: () => {
        aSupersededCount += 1;
      },
    });
    assert.equal(sidecarA.port, leasedPort, 'Zombie Sidecar A starts holding leasedPort');

    // Sidecar B starts while A holds leasedPort -> falls back to ephemeral port & writes its own instanceId to runtime.json
    sidecarB = await startSidecar(baseEnv, {
      watchStdin: false,
      onSuperseded: () => {},
    });
    assert.notEqual(sidecarB.port, leasedPort, 'New Sidecar B falls back to ephemeral port while A holds leasedPort');
    const rtBeforeYield = JSON.parse(fs.readFileSync(path.join(hostDataDir, 'antigravity-statusbar-runtime.json'), 'utf8'));
    assert.equal(rtBeforeYield.baseUrl, `http://127.0.0.1:${sidecarB.port}`);
    const bInstanceId = rtBeforeYield.instanceId;

    // Even with force=false (identical lease file fingerprint!), A detects superseded ownership and yields leasedPort
    const aReconciled = await sidecarA.reconcileHostLease({ force: false });
    assert.equal(aReconciled, false);
    assert.equal(aSupersededCount, 1, 'Zombie Sidecar A must invoke onSuperseded and release leasedPort');

    // A's teardown must preserve B's active runtime.json ownership
    const rtAfterYield = JSON.parse(fs.readFileSync(path.join(hostDataDir, 'antigravity-statusbar-runtime.json'), 'utf8'));
    assert.equal(rtAfterYield.mode, 'active');
    assert.equal(rtAfterYield.instanceId, bInstanceId);

    // Immediately after A yields, B rebinds cleanly to leasedPort and updates runtime.json
    const bRecovered = await sidecarB.reconcileHostLease({ force: false });
    assert.equal(bRecovered, true, 'New Sidecar B must seamlessly rebind to leasedPort after zombie A yields');
    assert.equal(sidecarB.port, leasedPort);
    const rtAfterRebind = JSON.parse(fs.readFileSync(path.join(hostDataDir, 'antigravity-statusbar-runtime.json'), 'utf8'));
    assert.equal(rtAfterRebind.baseUrl, `http://127.0.0.1:${leasedPort}`);
    assert.equal(rtAfterRebind.instanceId, bInstanceId);

    await sidecarB.stop();
    sidecarB = null;

    // 4. Integration Scenario B: onLeaseMismatch rejects with 403 FORBIDDEN_LEASE and self-terminates when superseded
    const leasedPort2 = await allocateFreePort();
    writeLease(leasedPort2, 'v601-lease-id-old1', 'v601-lease-token-old1-0123456789abcd');
    let cSupersededResolved;
    const cSupersededPromise = new Promise((resolve) => {
      cSupersededResolved = resolve;
    });
    sidecarC = await startSidecar(baseEnv, {
      watchStdin: false,
      onSuperseded: () => {
        cSupersededResolved(true);
      },
    });
    assert.equal(sidecarC.port, leasedPort2);

    // Host rotates lease token while a newer live sidecar takes over runtime.json
    const newLeaseId = 'v601-lease-id-new2';
    const newLeaseToken = 'v601-lease-token-new2-fedcba98765432';
    writeLease(leasedPort2, newLeaseId, newLeaseToken);
    fs.writeFileSync(
      path.join(hostDataDir, 'antigravity-statusbar-runtime.json'),
      JSON.stringify({
        schemaVersion: 1,
        mode: 'active',
        baseUrl: 'http://127.0.0.1:59995',
        instanceId: `sb-${process.pid}-cafebabe`,
        updatedAt: new Date().toISOString(),
      }),
      'utf8',
    );

    const mismatchResp = await rawHttpPost({
      port: leasedPort2,
      path: '/api/settings/get',
      headers: {
        host: `127.0.0.1:${leasedPort2}`,
        origin: `http://127.0.0.1:${leasedPort2}`,
        'content-type': 'application/json',
        'x-addon-host-broker': '1',
        'x-addon-host-plugin': 'antigravity-statusbar',
        'x-addon-host-port-target': 'antigravity-sidecar',
        'x-addon-host-lease-id': newLeaseId,
        'x-addon-host-lease-token': newLeaseToken,
      },
    });
    assert.equal(mismatchResp.status, 403, 'Superseded zombie must refuse new lease token with 403 FORBIDDEN_LEASE');
    assert.equal(JSON.parse(mismatchResp.body).error.code, 'FORBIDDEN_LEASE');
    const yielded = await Promise.race([
      cSupersededPromise,
      new Promise((resolve) => setTimeout(() => resolve(false), 1500)),
    ]);
    assert.equal(yielded, true, 'Superseded zombie must asynchronously stop and yield port after 403 mismatch');
    sidecarC = null;

    // 5. Integration Scenario C: isSuperseded() throwing fails safe; TOCTOU supersede after readLeaseFn & after listen() closes socket and exits cleanly via default shutdown(0)
    const portD1 = await allocateFreePort();
    const portD2 = await allocateFreePort();
    let dThrowOnce = true;
    let dSuperseded = false;
    const dExitCodes = [];
    let dReadLeaseCalls = 0;
    const dLease1 = {
      pluginId: 'antigravity-statusbar',
      target: 'antigravity-sidecar',
      host: '127.0.0.1',
      port: portD1,
      origin: `http://127.0.0.1:${portD1}`,
      leaseId: 'v601-toctou-lease-1',
      leaseToken: 'v601-toctou-token-1-0123456789ab',
    };
    const dLease2 = {
      ...dLease1,
      port: portD2,
      origin: `http://127.0.0.1:${portD2}`,
      leaseId: 'v601-toctou-lease-2',
      leaseToken: 'v601-toctou-token-2-0123456789ab',
    };
    let dCurrentLease = dLease1;
    let dFp = 'fp-1';
    const sidecarD = await startSidecar(baseEnv, {
      watchStdin: false,
      exitFn: (code) => dExitCodes.push(code),
      statHostPortLeaseFingerprint: async () => dFp,
      readHostPortLease: async () => {
        dReadLeaseCalls += 1;
        if (dReadLeaseCalls === 3) {
          // Simulate supersede landing mid-readLeaseFn (TOCTOU #1)
          dSuperseded = true;
        }
        return dCurrentLease;
      },
      rendererPublisher: {
        async publish() {
          return 'ok';
        },
        async teardown() {},
        teardownSync() {},
        async isSuperseded() {
          if (dThrowOnce) {
            dThrowOnce = false;
            throw new Error('simulated transient lstat failure');
          }
          return dSuperseded;
        },
      },
    });
    try {
      // Transient isSuperseded() error must fail safe without stopping sidecar
      dFp = 'fp-2';
      dCurrentLease = { ...dLease1, leaseId: 'v601-toctou-lease-1b', leaseToken: 'v601-toctou-token-1b-0123456789a' };
      assert.equal(await sidecarD.reconcileHostLease({ force: false }), true);
      assert.equal(dExitCodes.length, 0);

      // Supersede landing mid-readLeaseFn triggers default shutdown(0) and blocks rebind to portD2
      dFp = 'fp-3';
      dCurrentLease = dLease2;
      assert.equal(await sidecarD.reconcileHostLease({ force: false }), false);
      assert.deepEqual(dExitCodes, [0], 'Default superseded yield path must invoke shutdown(0)');
    } finally {
      await sidecarD.stop();
    }

    // TOCTOU #2: supersede lands during nextSidecar.listen() inside rebindToLease -> newly bound socket closes immediately without leaking
    const portE1 = await allocateFreePort();
    const portE2 = await allocateFreePort();
    let eSupersededCalls = 0;
    const eExitCodes = [];
    const eLease1 = {
      ...dLease1,
      port: portE1,
      origin: `http://127.0.0.1:${portE1}`,
      leaseId: 'v601-rebind-lease-1',
      leaseToken: 'v601-rebind-token-1-0123456789ab',
    };
    const eLease2 = {
      ...dLease1,
      port: portE2,
      origin: `http://127.0.0.1:${portE2}`,
      leaseId: 'v601-rebind-lease-2',
      leaseToken: 'v601-rebind-token-2-0123456789ab',
    };
    let eCurrentLease = eLease1;
    let eFp = 'efp-1';
    const sidecarE = await startSidecar(baseEnv, {
      watchStdin: false,
      exitFn: (code) => eExitCodes.push(code),
      statHostPortLeaseFingerprint: async () => eFp,
      readHostPortLease: async () => eCurrentLease,
      rendererPublisher: {
        async publish() {
          return 'ok';
        },
        async teardown() {},
        teardownSync() {},
        async isSuperseded() {
          eSupersededCalls += 1;
          // 1st call (top of reconcileHostLease): false
          // 2nd call (after readLeaseFn): false
          // 3rd call (immediately after nextSidecar.listen() in rebindToLease): true!
          return eSupersededCalls >= 3;
        },
      },
    });
    try {
      eFp = 'efp-2';
      eCurrentLease = eLease2;
      assert.equal(await sidecarE.reconcileHostLease({ force: false }), false);
      assert.deepEqual(eExitCodes, [0]);
      // Confirm portE2 was closed cleanly and can be bound immediately
      const verifyProbe = http.createServer();
      await new Promise((resolve, reject) => {
        verifyProbe.once('error', reject);
        verifyProbe.listen(portE2, '127.0.0.1', () => verifyProbe.close(resolve));
      });
    } finally {
      await sidecarE.stop();
    }
  } finally {
    if (sidecarA) await sidecarA.stop();
    if (sidecarB) await sidecarB.stop();
    if (sidecarC) await sidecarC.stop();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('TC-V602-10: formatSafeErr sanitizeError paths, standby/bootstrap fault isolation, and stale-lock restore race', async () => {
  const origWarn = console.warn;
  const warns = [];
  console.warn = (...args) => warns.push(args.join(' '));
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-v602-fault-'));
  try {
    // 1) bar-controller: sanitizeError { safeSummary }, { code }, throwing + showToast throwing
    const makeCtrlWithSanitizer = (sanitizeError, showToast) => {
      const doc = makeMiniDoc();
      const i18n = createInlineI18n('ko');
      const view = createBarView({ doc, i18n });
      const captured = {};
      const fakeHp = {
        surface: 'desktop',
        capabilities: { hasLocalLoopback: true, hasStructuredDiagnostics: true },
        sanitizeError,
        openPopup: () => ({ bodyEl: makeMiniEl('div'), close() {}, reposition() {} }),
        openModal: () => ({ bodyEl: makeMiniEl('div'), close() {} }),
        showToast,
      };
      const fakeApi = {
        isConfigured: () => true,
        isConnected: () => true,
        async post(p) {
          if (p === '/api/settings/update') throw Object.assign(new Error('raw leak secret'), { code: 'ERR_SAVE_FAIL' });
          return { locale: 'ko', autoCompact: true, customButtons: [] };
        },
      };
      const ctrl = createBarController({
        hostPort: fakeHp,
        api: fakeApi,
        i18n,
        addons: createAddonRegistry({ api: fakeApi, onChange() {} }),
        barView: view,
        surfaceViews: {
          mountQuickPopover(_e, o) {
            captured.popup = o.handlers;
            return { update() {}, dispose() {} };
          },
          mountSettingsCanvas(_e, o) {
            captured.modal = o.handlers;
            return { update() {}, dispose() {} };
          },
        },
        sharedState: {
          quotaState: null,
          autoCompact: true,
          autoCompactWhileRunning: 'resume',
          defaultCustomLimit: null,
          modelLimits: [],
          sessionLimits: new Map(),
          fallbackSessionId: '',
        },
        doc,
        win: {},
      });
      return { ctrl, captured };
    };

    for (const san of [
      () => ({ safeSummary: 'SAFE_SUM' }),
      () => ({ code: 'SAN_CODE' }),
      () => {
        throw new Error('sanitizer exploded');
      },
    ]) {
      const { ctrl, captured } = makeCtrlWithSanitizer(san, () => {
        throw new Error('toast exploded');
      });
      ctrl.openGlobalLimits();
      captured.modal.onDefaultInput('150000');
      await captured.modal.onDefaultApply();
      await new Promise((r) => setImmediate(r));
      await new Promise((r) => setImmediate(r));
      ctrl.destroy();
    }
    await new Promise((r) => setTimeout(r, 20));
    assert.ok(warns.some((w) => w.includes('sanitizeError')), 'Throwing sanitizeError must warn and fall back');

    // 2) startStandbyStatusbar fault isolation across reload, unsubscribeI18n, unmountSlot, removeStyle
    const sDoc = makeMiniDoc();
    const box = makeMiniEl('div');
    box.setAttribute('data-testid', 'agent-input-box');
    sDoc.body.appendChild(box);
    const standbyHp = {
      mountSlot: () => box,
      queryAnchor: () => box,
      unmountSlot: () => {
        throw new Error('unmount boom');
      },
      injectStyle() {},
      removeStyle: () => {
        throw new Error('removeStyle boom');
      },
      onDispose() {},
      hostI18n: {
        onDidChange: () => () => {
          throw new Error('unsub boom');
        },
      },
    };
    const standby = startStandbyStatusbar({
      hostPort: standbyHp,
      i18n: createInlineI18n('ko'),
      doc: sDoc,
      win: {
        location: {
          reload() {
            throw new Error('reload boom');
          },
        },
      },
    });
    const findTag = (node, tag) => {
      if (!node) return null;
      if (node.tagName === tag.toUpperCase()) return node;
      for (const ch of node.childNodes || []) {
        const f = findTag(ch, tag);
        if (f) return f;
      }
      return null;
    };
    const reloadBtn = findTag(box, 'button');
    reloadBtn.dispatchEvent({ type: 'click', isTrusted: true });
    standby.dispose();
    assert.ok(warns.some((w) => w.includes('standby.reload')));
    assert.ok(warns.some((w) => w.includes('standby.unsubscribeI18n')));
    assert.ok(warns.some((w) => w.includes('standby.unmountSlot')));
    assert.ok(warns.some((w) => w.includes('standby.removeStyle')));

    // 3) startAddonStatusbar fault isolation on hostI18n.getLocale and services.provide
    const bDoc = makeMiniDoc();
    let onDispFn = null;
    const bApi = {
      isConfigured: () => false,
      isConnected: () => false,
      getBaseUrl: () => '',
      configure: () => false,
      clearConnection: () => false,
      abortAll() {},
      post: async () => ({}),
    };
    const app = startAddonStatusbar({
      addons: createAddonRegistry({ api: bApi, onChange() {} }),
      hostPort: {
        surface: 'desktop',
        capabilities: { hasLocalLoopback: true, hasSettingsBridge: false, hasStructuredDiagnostics: true },
        hostI18n: {
          getLocale: () => {
            throw new Error('loc boom');
          },
        },
        services: {
          provide: () => {
            throw new Error('svc boom');
          },
        },
        mountSlot: () => makeMiniEl('div'),
        unmountSlot() {},
        injectStyle() {},
        removeStyle() {},
        onDispose: (fn) => {
          onDispFn = fn;
        },
      },
      api: bApi,
      i18n: createInlineI18n('ko'),
      doc: bDoc,
      win: {},
      createBarViewFn: createBarView,
      createBarControllerFn: createBarController,
    });
    if (onDispFn) onDispFn();
    app.dispose();
    assert.ok(warns.some((w) => w.includes('hostI18n.getLocale')));
    assert.ok(warns.some((w) => w.includes('services.provide')));

    // 4) fs-atomic-lock: stale lock that turns fresh right after rename is restored; non-EEXIST/ENOENT restore error propagates
    const raceTarget = path.join(tmpDir, 'restore.json');
    const raceLock = `${raceTarget}.lock`;
    fs.mkdirSync(raceLock);
    const oldSec = (Date.now() - 10_000) / 1000;
    fs.utimesSync(raceLock, oldSec, oldSec);
    await assert.rejects(
      () =>
        acquireDirLock(raceTarget, {
          staleMs: 100,
          retries: 1,
          minTimeoutMs: 5,
          maxTimeoutMs: 5,
          fsOps: {
            ...fs.promises,
            lstat: async (p) => {
              const st = await fs.promises.lstat(p);
              if (String(p).includes('.stale.')) {
                return { isSymbolicLink: () => false, mtimeMs: Date.now() };
              }
              return st;
            },
            rename: async (src, dst) => {
              if (String(src).includes('.stale.')) {
                throw Object.assign(new Error('restore boom'), { code: 'EIO' });
              }
              return fs.promises.rename(src, dst);
            },
          },
        }),
      (err) => err?.code === 'EIO',
    );
  } finally {
    console.warn = origWarn;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('TC-V602-11: lease rotation superseded abort, host-adapter/bar-view/controller fault isolation, and isCliEntrypoint statSync error guard', async () => {
  const origWarn = console.warn;
  const warns = [];
  console.warn = (...args) => warns.push(args.join(' '));
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-v602-fault2-'));
  try {
    // 1) isCliEntrypoint returns false cleanly when statSync throws on case-equivalent paths
    assert.equal(
      isCliEntrypoint('/App/cli.mjs', '/app/cli.mjs', {
        statSync: () => {
          throw new Error('EACCES');
        },
      }),
      false,
    );

    // 2) addon-host-adapter isolates unmountSlot throw when switching mount targets
    const mountedTargets = [];
    let shouldThrowUnmount = true;
    const adapter = createAddonHostAdapter(
      {
        apiVersion: 3,
        ui: {
          mountCanvas: (_id, opts) => {
            mountedTargets.push(opts?.container || null);
            return opts?.container || makeMiniEl('div');
          },
          injectStyle() {},
          removeStyle() {},
        },
        dom: {
          unmountSlot: () => {
            if (shouldThrowUnmount) throw new Error('unmount target boom');
            return true;
          },
        },
        lifecycle: { onDispose() {} },
      },
      'antigravity-statusbar.root',
    );
    const tA = makeMiniEl('div');
    const tB = makeMiniEl('div');
    adapter.mountSlot(tA);
    adapter.mountSlot(tB);
    shouldThrowUnmount = false;
    assert.equal(mountedTargets.length, 2);
    assert.ok(warns.some((w) => w.includes('hostAdapter.unmountRoot')));

    // 3) bar-view isolates throwing getBoundingClientRect & delegated item onClick, and preserves focus across renderAddonButtons
    const vDoc = makeMiniDoc();
    const view = createBarView({ doc: vDoc, i18n: createInlineI18n('ko') });
    let seenAnchor = 'unset';
    let clickedCount = 0;
    view.renderDelegatedItems({
      leftItems: [
        {
          pluginId: 'peer',
          id: 'd1',
          label: 'D1',
          slot: 'left',
          onClick: (payload) => {
            seenAnchor = payload.anchorRect;
            clickedCount += 1;
            throw new Error('delegated boom');
          },
        },
      ],
    });
    let refocused = false;
    const btnArgs = {
      persistedButtons: [{ id: 'a1', label: 'A1', command: '/plan', enabled: true }],
      runtimeButtons: [{ id: 'r1', label: 'R1' }],
      onPersistedClick() {},
      onRuntimeClick() {},
    };
    view.renderAddonButtons(btnArgs);
    const findAttr = (node, attr, val) => {
      if (!node) return null;
      if (node.getAttribute && node.getAttribute(attr) === val) return node;
      for (const ch of node.childNodes || []) {
        const f = findAttr(ch, attr, val);
        if (f) return f;
      }
      return null;
    };
    vDoc.activeElement = findAttr(view.barEl, 'data-addon-btn-key', 'p:a1');
    view.renderAddonButtons(btnArgs);
    refocused = Boolean(findAttr(view.barEl, 'data-addon-btn-key', 'p:a1'));
    assert.equal(refocused, true);
    const d1Btn = findAttr(view.barEl, 'data-status-item-id', 'd1');
    assert.ok(d1Btn);
    d1Btn.getBoundingClientRect = () => {
      throw new Error('rect boom');
    };
    d1Btn.dispatchEvent({ type: 'click', isTrusted: true });
    assert.equal(clickedCount, 1);
    assert.equal(seenAnchor, null);
    assert.ok(warns.some((w) => w.includes('getBoundingClientRect')));
    assert.ok(warns.some((w) => w.includes('delegated item onClick')));

    // 4) bar-controller isolates openHostBridgeDialog & handle.close throws
    const cDoc = makeMiniDoc();
    const fakeApi = { isConfigured: () => true, isConnected: () => true, post: async () => ({ locale: 'ko', autoCompact: true, customButtons: [] }) };
    const ctrl = createBarController({
      isRemoteWeb: true,
      hostPort: {
        surface: 'remote-web',
        capabilities: { hasLocalLoopback: true, hasRemoteHostBridge: true },
        openHostBridgeDialog: () => {
          throw new Error('bridge dlg boom');
        },
        openModal: () => ({
          bodyEl: makeMiniEl('div'),
          close() {
            throw new Error('modal close boom');
          },
        }),
      },
      api: fakeApi,
      i18n: createInlineI18n('ko'),
      addons: createAddonRegistry({ api: fakeApi, onChange() {} }),
      barView: createBarView({ doc: cDoc, i18n: createInlineI18n('ko') }),
      surfaceViews: {
        mountQuickPopover: () => ({ update() {}, dispose() {} }),
        mountSettingsCanvas: () => ({ update() {}, dispose() {} }),
      },
      sharedState: {
        quotaState: null,
        autoCompact: true,
        autoCompactWhileRunning: 'resume',
        defaultCustomLimit: null,
        modelLimits: [],
        sessionLimits: new Map(),
        fallbackSessionId: '',
      },
      doc: cDoc,
      win: {},
    });
    ctrl.openHostBridgeDialog();
    ctrl.openGlobalLimits();
    ctrl.destroy();
    assert.ok(warns.some((w) => w.includes('openHostBridgeDialog')));
    assert.ok(warns.some((w) => w.includes('handle.close')));

    // 5) sidecar-entry: lease rotation superseded error closes rotated server cleanly and invokes onSuperseded
    const getFreePort = () =>
      new Promise((resolve, reject) => {
        const srv = http.createServer();
        srv.once('error', reject);
        srv.listen(0, '127.0.0.1', () => {
          const addr = srv.address();
          const p = addr && typeof addr === 'object' ? addr.port : 0;
          srv.close((err) => (err ? reject(err) : resolve(p)));
        });
      });
    const p1 = await getFreePort();
    const p2 = await getFreePort();
    const hostDataDir = path.join(tmpDir, 'host');
    fs.mkdirSync(hostDataDir, { recursive: true });
    let rotated = false;
    let supersededCalls = 0;
    const sc = await startSidecar(
      {
        ANTIGRAVITY_SIDECAR_UI_TOKEN: 'tok-v602-fault2-secret-1234567890',
        ANTIGRAVITY_LS_ADDRESS: '127.0.0.1:1',
        ANTIGRAVITY_CSRF_TOKEN: 'dummy-csrf-token-v602',
        STATUSBAR_DATA_DIR: path.join(tmpDir, 'data'),
        HOST_DATA_DIR: hostDataDir,
        STATUSBAR_WATCH_STDIN: '0',
      },
      {
        watchStdin: false,
        leaseSyncIntervalMs: 200,
        statHostPortLeaseFingerprint: () => (rotated ? 'fp-2' : 'fp-1'),
        readHostPortLease: () =>
          rotated
            ? { port: p2, leaseToken: 'lease-tok-v602-22222222222222222', hostPid: process.pid }
            : { port: p1, leaseToken: 'lease-tok-v602-11111111111111111', hostPid: process.pid },
        rendererPublisher: {
          publish: async ({ onlyIfOwner }) => {
            if (onlyIfOwner) {
              rotated = 'superseded';
              throw Object.assign(new Error('ERR_SIDECAR_SUPERSEDED'), { code: 'ERR_SIDECAR_SUPERSEDED' });
            }
            return path.join(hostDataDir, 'antigravity-statusbar-runtime.json');
          },
          teardown: async () => path.join(hostDataDir, 'antigravity-statusbar-runtime.json'),
          teardownSync: () => path.join(hostDataDir, 'antigravity-statusbar-runtime.json'),
          isSuperseded: async () => rotated === 'superseded',
        },
        onSuperseded: async () => {
          supersededCalls += 1;
        },
      },
    );
    try {
      rotated = true;
      const ok = await sc.reconcileHostLease({ force: true });
      assert.equal(ok, false);
      assert.ok(supersededCalls >= 1, 'Superseded error during lease rotation publish must invoke onSuperseded');
      assert.equal(sc.port, p1, 'Failed rotated server must not replace active state');
    } finally {
      await sc.stop();
    }
  } finally {
    console.warn = origWarn;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('TC-V601-02: bootstrap does not verify mismatched origin on /api/settings/get alone and force-rotates away from dead-LS zombie', async () => {
  const doc = makeMiniDoc();
  const conv = makeMiniEl('div');
  conv.setAttribute('data-testid', 'conversation-view');
  conv.setAttribute('data-cascade-id', 'sess-v601-live');
  const box = makeMiniEl('div');
  box.setAttribute('data-testid', 'agent-input-box');
  box.offsetParent = doc.body;
  conv.appendChild(box);
  doc.body.appendChild(conv);

  const slotContainer = makeMiniEl('div');
  doc.body.appendChild(slotContainer);

  let resolvedPort = 18910;
  let brPort = 59811;
  const rotateCalls = [];

  // Zombie on 18910 returns 200 OK for /api/settings/get and unavailable /api/quota,
  // but fails /api/sessions & /api/snapshot with 502 because its parent LS is dead.
  // Rotated healthy port 18955 returns 200 OK for all endpoints.
  const netFetch = async (url) => {
    const parsed = new URL(url);
    const port = Number(parsed.port);
    if (port === 18910) {
      if (parsed.pathname === '/api/settings/get') {
        return {
          ok: true,
          status: 200,
          bodyText: JSON.stringify({ locale: 'ko', autoCompact: true, customButtons: [], disabledRuntimeAddonIds: [] }),
        };
      }
      if (parsed.pathname === '/api/quota') {
        return {
          ok: true,
          status: 200,
          bodyText: JSON.stringify({ available: false, groups: [], stale: false }),
        };
      }
      return {
        ok: false,
        status: 502,
        bodyText: JSON.stringify({ error: { code: 'LS_UNAVAILABLE', message: 'dead language server' } }),
      };
    }
    if (parsed.pathname === '/api/settings/get') {
      return {
        ok: true,
        status: 200,
        bodyText: JSON.stringify({ locale: 'ko', autoCompact: true, customButtons: [], disabledRuntimeAddonIds: [] }),
      };
    }
    if (parsed.pathname === '/api/quota') {
      return {
        ok: true,
        status: 200,
        bodyText: JSON.stringify({ available: true, groups: [], stale: false }),
      };
    }
    if (parsed.pathname === '/api/sessions') {
      return {
        ok: true,
        status: 200,
        bodyText: JSON.stringify({ sessions: [{ sessionId: 'sess-v601-live' }] }),
      };
    }
    return {
      ok: true,
      status: 200,
      bodyText: JSON.stringify({
        sessionId: 'sess-v601-live',
        modelName: 'Gemini',
        usedTokens: 12000,
        effectiveLimit: 200000,
        usagePercent: 6,
        cacheHitPercent: 75,
        compaction: { status: 'idle' },
      }),
    };
  };

  const hp = {
    surface: 'desktop',
    hostVersion: '6.0.4',
    pluginId: 'antigravity-statusbar',
    capabilities: { hasLocalLoopback: true, hasSettingsBridge: true, hasStructuredDiagnostics: true },
    mountSlot: () => slotContainer,
    unmountSlot: () => true,
    injectStyle: () => {},
    removeStyle: () => {},
    onDispose: () => {},
    netFetch,
    resolvePort: async () => ({ ok: true, origin: `http://127.0.0.1:${resolvedPort}`, port: resolvedPort }),
    allocatePort: async (target, opts) => {
      rotateCalls.push({ target, opts });
      resolvedPort = 18955;
      brPort = 18955;
      return { ok: true, origin: `http://127.0.0.1:${resolvedPort}`, port: resolvedPort };
    },
    getSettings: () => ({
      status: 'ok',
      data: { mode: 'active', baseUrl: `http://127.0.0.1:${brPort}`, instanceId: 'sb-14816-5ce94f49' },
    }),
    onSettingsChange: () => () => {},
  };

  const api = createSidecarApiClient({ netFetchImpl: netFetch, fetchImpl: null });
  const app = startAddonStatusbar({
    hostPort: hp,
    api,
    i18n: createInlineI18n('ko'),
    addons: createAddonRegistry({ api, onChange() {} }),
    createBarViewFn: createBarView,
    createSurfaceViewsFn: createSurfaceViews,
    createBarControllerFn: createBarController,
    doc,
    win: {},
    cssText: '',
    pollConfig: {
      normalPollMs: 60_000,
      quotaPollMs: 60_000,
      leaseRebindWaitMs: 25,
      leaseRotateCooldownMs: 40,
    },
  });

  try {
    await new Promise((r) => setTimeout(r, 180));
    assert.equal(
      rotateCalls.length,
      1,
      'Mismatched origin returning 200 on /api/settings/get + 502 on /api/sessions must trigger forceRotate recovery',
    );
    assert.deepEqual(rotateCalls[0], { target: 'antigravity-sidecar', opts: { forceRotate: true } });
    assert.equal(api.getBaseUrl(), 'http://127.0.0.1:18955');
    assert.equal(api.isConnected(), true);
  } finally {
    app.dispose();
  }
});

test('TC-V602-01: runtime-publisher blocks reverse hijack, teardown TOCTOU, initial publish failure blind spot, and symlink error suppression', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-v602-pub-'));
  try {
    const hostDataDir = path.join(tmpRoot, 'host');
    fs.mkdirSync(hostDataDir, { recursive: true });
    const rtFile = path.join(hostDataDir, 'antigravity-statusbar-runtime.json');
    const idA = `sb-${process.pid}-aaaa1111`;
    const idB = `sb-${process.pid}-bbbb2222`;
    const alive = () => true;

    const pubA = createSettingsBridgePublisher({ hostDataDir, isProcessAliveFn: alive });
    const pubB = createSettingsBridgePublisher({ hostDataDir, isProcessAliveFn: alive });

    // PoC-1 & PoC-7: A claims ownership, B takes over, A tries publish() & publish({ onlyIfOwner: true }) -> both fail with ERR_SIDECAR_SUPERSEDED and preserve B
    await pubA.publish({ baseUrl: 'http://127.0.0.1:41001', instanceId: idA });
    const gen1 = JSON.parse(fs.readFileSync(rtFile, 'utf8')).generation;
    assert.equal(gen1, 1);
    await pubB.publish({ baseUrl: 'http://127.0.0.1:41002', instanceId: idB });
    const gen2 = JSON.parse(fs.readFileSync(rtFile, 'utf8')).generation;
    assert.ok(gen2 > gen1, 'generation must increase monotonically on takeover');

    await assert.rejects(
      () => pubA.publish({ baseUrl: 'http://127.0.0.1:41003', instanceId: idA }),
      (err) => err?.code === 'ERR_SIDECAR_SUPERSEDED',
    );
    await assert.rejects(
      () => pubA.publish({ baseUrl: 'http://127.0.0.1:41004', instanceId: idA, onlyIfOwner: true }),
      (err) => err?.code === 'ERR_SIDECAR_SUPERSEDED',
    );
    const afterHijack = JSON.parse(fs.readFileSync(rtFile, 'utf8'));
    assert.equal(afterHijack.instanceId, idB);
    assert.equal(afterHijack.baseUrl, 'http://127.0.0.1:41002');

    // PoC-2: Deterministic B publish completes BEFORE A teardown -> B's active state must survive A teardown
    const pubRaceA = createSettingsBridgePublisher({ hostDataDir, isProcessAliveFn: alive });
    const pubRaceB = createSettingsBridgePublisher({ hostDataDir, isProcessAliveFn: alive });
    await pubRaceA.publish({ baseUrl: 'http://127.0.0.1:41010', instanceId: idA });
    await pubRaceB.publish({ baseUrl: 'http://127.0.0.1:41011', instanceId: idB });
    await pubRaceA.teardown();
    const afterRace = JSON.parse(fs.readFileSync(rtFile, 'utf8'));
    assert.equal(afterRace.mode, 'active', 'B active state must survive A teardown after takeover');
    assert.equal(afterRace.instanceId, idB);

    // PoC-3: Initial publish() failure still tracks attemptedInstanceId so isSuperseded() detects B later
    const failDir = path.join(tmpRoot, 'fail-host');
    fs.mkdirSync(failDir, { recursive: true });
    const pubFailA = createSettingsBridgePublisher({ hostDataDir: failDir, isProcessAliveFn: alive });
    fs.rmdirSync(failDir);
    fs.writeFileSync(failDir, 'blocker-file', 'utf8');
    await assert.rejects(() => pubFailA.publish({ baseUrl: 'http://127.0.0.1:41020', instanceId: idA }));
    fs.unlinkSync(failDir);
    fs.mkdirSync(failDir, { recursive: true });
    const pubTakeB = createSettingsBridgePublisher({ hostDataDir: failDir, isProcessAliveFn: alive });
    await pubTakeB.publish({ baseUrl: 'http://127.0.0.1:41021', instanceId: idB });
    assert.equal(await pubFailA.isSuperseded(), true, 'Failed initial publish must still detect later live takeover');

    // PoC-5: isSuperseded() propagates ERR_SYMLINK_FORBIDDEN instead of swallowing to false
    const symHost = path.join(tmpRoot, 'sym-host');
    const outside = path.join(tmpRoot, 'outside.json');
    fs.mkdirSync(symHost, { recursive: true });
    fs.writeFileSync(outside, '{}', 'utf8');
    const pubSym = createSettingsBridgePublisher({ hostDataDir: symHost, isProcessAliveFn: alive });
    await pubSym.publish({ baseUrl: 'http://127.0.0.1:41030', instanceId: idA });
    const symRt = path.join(symHost, 'antigravity-statusbar-runtime.json');
    fs.unlinkSync(symRt);
    let symlinkCreated = false;
    try {
      fs.symlinkSync(outside, symRt, 'file');
      symlinkCreated = true;
    } catch (symErr) {
      if (symErr?.code !== 'EPERM' && symErr?.code !== 'EACCES') throw symErr;
    }
    if (symlinkCreated) {
      await assert.rejects(() => pubSym.isSuperseded(), /ERR_SYMLINK_FORBIDDEN/);
    } else {
      const origLstatAsync = fs.promises.lstat;
      fs.promises.lstat = async (p, ...rest) => {
        if (path.resolve(String(p)) === path.resolve(symRt)) {
          return { isSymbolicLink: () => true, isFile: () => false, isDirectory: () => false };
        }
        return origLstatAsync.call(fs.promises, p, ...rest);
      };
      try {
        await assert.rejects(() => pubSym.isSuperseded(), /ERR_SYMLINK_FORBIDDEN/);
      } finally {
        fs.promises.lstat = origLstatAsync;
      }
    }
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('TC-V602-02: sidecar arms SIGTERM before sidecar_ready and catches async onSuperseded rejection from lease mismatch', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-v602-sidecar-'));
  const hostDataDir = path.join(tmpRoot, 'host');
  const leasesDir = path.join(hostDataDir, 'port-leases');
  const dataDir = path.join(tmpRoot, 'data');
  fs.mkdirSync(leasesDir, { recursive: true });
  fs.mkdirSync(dataDir, { recursive: true });

  const getFreePort = () =>
    new Promise((resolve, reject) => {
      const srv = http.createServer();
      srv.once('error', reject);
      srv.listen(0, '127.0.0.1', () => {
        const addr = srv.address();
        srv.close(() => resolve(addr.port));
      });
    });
  const port = await getFreePort();
  const leasePath = path.join(leasesDir, 'antigravity-statusbar.json');
  const writeLease = (targetPort, leaseId, leaseToken) => {
    fs.writeFileSync(
      leasePath,
      JSON.stringify({
        schemaVersion: 1,
        hostPid: process.pid,
        hostInstanceId: 'host-v602-test',
        pluginId: 'antigravity-statusbar',
        updatedAt: new Date().toISOString(),
        targets: {
          'antigravity-sidecar': {
            host: '127.0.0.1',
            port: targetPort,
            origin: `http://127.0.0.1:${targetPort}`,
            leaseId,
            leaseToken,
            preferredPort: targetPort,
            fallbackUsed: false,
            allocatedAt: new Date().toISOString(),
          },
        },
      }),
      'utf8',
    );
  };
  writeLease(port, 'lease-v602-a', 'lease-tok-v602-aaaaaaaaaaaaaaaa');

  const unhandled = [];
  const onUnhandled = (reason) => unhandled.push(reason);
  process.on('unhandledRejection', onUnhandled);

  const baseSigtermCount = process.listeners('SIGTERM').length;
  let sigtermCountAtReady = -1;
  const origStdoutWrite = process.stdout.write.bind(process.stdout);
  process.stdout.write = (chunk, ...rest) => {
    const s = String(chunk || '');
    if (s.includes('"type":"sidecar_ready"')) {
      sigtermCountAtReady = process.listeners('SIGTERM').length;
    }
    return origStdoutWrite(chunk, ...rest);
  };

  let scA = null;
  let scB = null;
  let errBuf = '';
  const origStderrWrite = process.stderr.write.bind(process.stderr);
  process.stderr.write = (chunk, ...rest) => {
    errBuf += String(chunk || '');
    return origStderrWrite(chunk, ...rest);
  };

  try {
    const env = {
      ANTIGRAVITY_SIDECAR_UI_TOKEN: 'tok-v602-sidecar-secret-1234567890',
      ANTIGRAVITY_ADDON_HOST_DATA_DIR: hostDataDir,
      ANTIGRAVITY_PLUGIN_DATA_DIR: dataDir,
      ANTIGRAVITY_LS_ADDRESS: '127.0.0.1:1',
      ANTIGRAVITY_CSRF_TOKEN: 'csrf-v602',
      STATUSBAR_SWEEP_INTERVAL_MS: '600000',
      STATUSBAR_LEASE_SYNC_INTERVAL_MS: '600000',
    };
    scA = await startSidecar(env, {
      watchStdin: false,
      onSuperseded: async () => {
        throw new Error('SUPERSEDED_CB_BOOM');
      },
    });
    assert.equal(
      sigtermCountAtReady - baseSigtermCount,
      1,
      'SIGTERM handler must be armed strictly BEFORE sidecar_ready is emitted',
    );

    // Start B to supersede A in runtime.json
    scB = await startSidecar(env, { watchStdin: false, onSuperseded: () => {} });
    // Rotate lease file so A triggers onLeaseMismatch -> setImmediate(runYield)
    const newLeaseId = 'lease-v602-b';
    const newLeaseToken = 'lease-tok-v602-bbbbbbbbbbbbbbbb';
    writeLease(port, newLeaseId, newLeaseToken);
    const res = await rawHttpPost({
      port: scA.port,
      path: '/api/settings/get',
      headers: {
        host: `127.0.0.1:${scA.port}`,
        origin: `http://127.0.0.1:${scA.port}`,
        'content-type': 'application/json',
        'x-addon-host-broker': '1',
        'x-addon-host-plugin': 'antigravity-statusbar',
        'x-addon-host-port-target': 'antigravity-sidecar',
        'x-addon-host-lease-id': newLeaseId,
        'x-addon-host-lease-token': newLeaseToken,
      },
    });
    assert.equal(res.status, 403);
    await new Promise((r) => setTimeout(r, 80));
    assert.equal(unhandled.length, 0, 'PoC-6: async onSuperseded rejection must never become unhandledRejection');
    assert.ok(errBuf.includes('SUPERSEDED_CB_BOOM'), 'PoC-6: rejected runYield error must be logged to stderr');
  } finally {
    process.stdout.write = origStdoutWrite;
    process.stderr.write = origStderrWrite;
    process.removeListener('unhandledRejection', onUnhandled);
    if (scA) await scA.stop();
    if (scB) await scB.stop();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('TC-V602-03: bootstrap resets verifiedOrig on brUrl change, rejects empty sessions/settings-only probes, and cleans lifecycleSignal listener', async () => {
  const runScenario = async ({ mode }) => {
    const doc = makeMiniDoc();
    const conv = makeMiniEl('div');
    conv.setAttribute('data-testid', 'conversation-view');
    conv.setAttribute('data-cascade-id', 'sess-v602');
    const box = makeMiniEl('div');
    box.setAttribute('data-testid', 'agent-input-box');
    box.offsetParent = doc.body;
    conv.appendChild(box);
    doc.body.appendChild(conv);
    const slotContainer = makeMiniEl('div');
    doc.body.appendChild(slotContainer);

    let resolvedPort = mode === 'empty-sessions' || mode === 'settings-only-probe' ? 19001 : 19011;
    let brPort = mode === 'empty-sessions' || mode === 'settings-only-probe' ? 19002 : 19011;
    let settingsChangeCb = null;
    let phase = 0;
    const rotateCalls = [];

    let addedAbort = 0;
    let removedAbort = 0;
    const fakeSignal = {
      aborted: false,
      addEventListener(type, fn) {
        if (type === 'abort') addedAbort += 1;
      },
      removeEventListener(type, fn) {
        if (type === 'abort') removedAbort += 1;
      },
    };

    const netFetch = async (rawUrl) => {
      const u = new URL(rawUrl);
      const p = Number(u.port);
      if (mode === 'brurl-change') {
        if (p === 19011 && brPort === 19011) {
          if (u.pathname === '/api/sessions') {
            return { ok: true, status: 200, bodyText: JSON.stringify({ sessions: [{ sessionId: 'sess-v602' }] }) };
          }
          if (u.pathname === '/api/settings/get') {
            return { ok: true, status: 200, bodyText: JSON.stringify({ locale: 'ko', autoCompact: true }) };
          }
          if (u.pathname === '/api/quota') {
            return { ok: true, status: 200, bodyText: JSON.stringify({ available: true, groups: [] }) };
          }
          return { ok: true, status: 200, bodyText: JSON.stringify({ sessionId: 'sess-v602', modelName: 'Gemini', usedTokens: 10, effectiveLimit: 100, usagePercent: 10 }) };
        }
        // After brUrl shifts to 19012, old resolvedPort 19011 only returns 502 on /api/sessions
        if (p === 19012 || (p === 19011 && brPort === 19012)) {
          return { ok: false, status: 502, bodyText: JSON.stringify({ error: { code: 'ECONNREFUSED', message: 'down' } }) };
        }
      }
      if (mode === 'empty-sessions' && p === 19001) {
        if (u.pathname === '/api/sessions') return { ok: true, status: 200, bodyText: JSON.stringify({ sessions: [] }) };
        if (u.pathname === '/api/settings/get') return { ok: true, status: 200, bodyText: JSON.stringify({ locale: 'ko' }) };
        if (u.pathname === '/api/quota') return { ok: true, status: 200, bodyText: JSON.stringify({ available: false, groups: [] }) };
        return { ok: false, status: 502, bodyText: JSON.stringify({ error: { code: 'LS_UNAVAILABLE' } }) };
      }
      if (mode === 'settings-only-probe' && p === 19001) {
        // First pass returns 502 so recovery probe triggers, probe returns settings=200 + empty sessions + quota unavailable
        if (phase === 0 && u.pathname === '/api/sessions') {
          phase = 1;
          return { ok: false, status: 502, bodyText: JSON.stringify({ error: { code: 'LS_UNAVAILABLE' } }) };
        }
        if (u.pathname === '/api/settings/get') return { ok: true, status: 200, bodyText: JSON.stringify({ locale: 'ko' }) };
        if (u.pathname === '/api/sessions') return { ok: true, status: 200, bodyText: JSON.stringify({ sessions: [] }) };
        if (u.pathname === '/api/quota') return { ok: true, status: 200, bodyText: JSON.stringify({ available: false, groups: [] }) };
        return { ok: false, status: 502, bodyText: JSON.stringify({ error: { code: 'LS_UNAVAILABLE' } }) };
      }
      if (u.pathname === '/api/sessions') {
        return { ok: true, status: 200, bodyText: JSON.stringify({ sessions: [{ sessionId: 'sess-v602' }] }) };
      }
      if (u.pathname === '/api/settings/get') {
        return { ok: true, status: 200, bodyText: JSON.stringify({ locale: 'ko', autoCompact: true }) };
      }
      if (u.pathname === '/api/quota') {
        return { ok: true, status: 200, bodyText: JSON.stringify({ available: true, groups: [] }) };
      }
      return { ok: true, status: 200, bodyText: JSON.stringify({ sessionId: 'sess-v602', modelName: 'Gemini', usedTokens: 50, effectiveLimit: 100, usagePercent: 50 }) };
    };

    const hp = {
      surface: 'desktop',
      hostVersion: '6.0.4',
      pluginId: 'antigravity-statusbar',
      capabilities: { hasLocalLoopback: true, hasSettingsBridge: true, hasStructuredDiagnostics: true },
      lifecycleSignal: fakeSignal,
      mountSlot: () => slotContainer,
      unmountSlot: () => true,
      injectStyle: () => {},
      removeStyle: () => {},
      onDispose: () => {},
      netFetch,
      resolvePort: async () => ({ ok: true, origin: `http://127.0.0.1:${resolvedPort}`, port: resolvedPort }),
      allocatePort: async (target, opts) => {
        rotateCalls.push({ target, opts });
        resolvedPort = 19099;
        brPort = 19099;
        return { ok: true, origin: 'http://127.0.0.1:19099', port: 19099 };
      },
      getSettings: () => ({ status: 'ok', data: { mode: 'active', baseUrl: `http://127.0.0.1:${brPort}`, instanceId: 'sb-1-aaaa1111' } }),
      onSettingsChange: (cb) => {
        settingsChangeCb = cb;
        return () => {
          settingsChangeCb = null;
        };
      },
    };

    const api = createSidecarApiClient({ netFetchImpl: netFetch, fetchImpl: null });
    const app = startAddonStatusbar({
      hostPort: hp,
      api,
      i18n: createInlineI18n('ko'),
      addons: createAddonRegistry({ api, onChange() {} }),
      createBarViewFn: createBarView,
      createSurfaceViewsFn: createSurfaceViews,
      createBarControllerFn: createBarController,
      doc,
      win: {},
      cssText: '',
      pollConfig: { normalPollMs: 60_000, quotaPollMs: 60_000, leaseRebindWaitMs: 20, leaseRotateCooldownMs: 30 },
    });

    try {
      if (mode === 'brurl-change') {
        await new Promise((r) => setTimeout(r, 80));
        assert.equal(rotateCalls.length, 0);
        brPort = 19012;
        if (settingsChangeCb) {
          settingsChangeCb({ status: 'ok', data: { mode: 'active', baseUrl: 'http://127.0.0.1:19012', instanceId: 'sb-2-bbbb2222' } });
        }
        await new Promise((r) => setTimeout(r, 150));
      } else {
        await new Promise((r) => setTimeout(r, 180));
      }
      assert.ok(rotateCalls.length >= 1, `Expected forceRotate recovery for scenario=${mode}`);
      assert.equal(api.getBaseUrl(), 'http://127.0.0.1:19099');
    } finally {
      app.dispose();
      assert.ok(addedAbort >= 1, 'lifecycleSignal abort listener must be attached');
      assert.equal(removedAbort, addedAbort, 'dispose() and finished requests must remove every lifecycleSignal abort listener');
    }
  };

  await runScenario({ mode: 'brurl-change' });
  await runScenario({ mode: 'empty-sessions' });
  await runScenario({ mode: 'settings-only-probe' });
});

test('TC-V602-04: api-client rejects HTTP 200 non-JSON/non-object and compaction-adapter checks structured timeout codes', async () => {
  // netFetch bodyText / json()
  for (const badBody of ['<<<NOT_JSON>>>', '42', '"str"']) {
    const apiNetText = createSidecarApiClient({
      baseUrl: 'http://127.0.0.1:41234',
      authMode: 'broker',
      netFetchImpl: async () => ({ ok: true, status: 200, bodyText: badBody }),
      fetchImpl: null,
    });
    await assert.rejects(() => apiNetText.post('/api/quota', {}), (err) => err?.code === 'ERR_INVALID_JSON_RESPONSE');
  }
  const apiNetJson = createSidecarApiClient({
    baseUrl: 'http://127.0.0.1:41234',
    authMode: 'broker',
    netFetchImpl: async () => ({
      ok: true,
      status: 200,
      json: async () => {
        throw new SyntaxError('Unexpected token <');
      },
    }),
    fetchImpl: null,
  });
  await assert.rejects(() => apiNetJson.post('/api/quota', {}), (err) => err?.code === 'ERR_INVALID_JSON_RESPONSE');

  // fetch text() / json()
  const apiFetchText = createSidecarApiClient({
    baseUrl: 'http://127.0.0.1:41234',
    token: 'tok-valid-1234567890',
    netFetchImpl: null,
    fetchImpl: async () => ({ ok: true, status: 200, text: async () => '<html>oops</html>' }),
  });
  await assert.rejects(() => apiFetchText.post('/api/quota', {}), (err) => err?.code === 'ERR_INVALID_JSON_RESPONSE');
  const apiFetchJson = createSidecarApiClient({
    baseUrl: 'http://127.0.0.1:41234',
    token: 'tok-valid-1234567890',
    netFetchImpl: null,
    fetchImpl: async () => ({ ok: true, status: 200, json: async () => 123 }),
  });
  await assert.rejects(() => apiFetchJson.post('/api/quota', {}), (err) => err?.code === 'ERR_INVALID_JSON_RESPONSE');

  // Non-OK non-JSON body preserves HTTP error; HTTP 200 empty/array/primitive/missing rejects with cause; 204 returns {}
  const apiErrNonJson = createSidecarApiClient({
    baseUrl: 'http://127.0.0.1:41234',
    token: 'tok-valid-1234567890',
    netFetchImpl: null,
    fetchImpl: async () => ({ ok: false, status: 502, text: async () => '<html>bad gateway</html>' }),
  });
  await assert.rejects(
    () => apiErrNonJson.post('/api/quota', {}),
    (err) => err?.status === 502 && err?.code === 'HTTP_ERROR',
  );
  const apiErrBadMethod = createSidecarApiClient({
    baseUrl: 'http://127.0.0.1:41234',
    authMode: 'broker',
    netFetchImpl: async () => ({ ok: false, status: 503, json: async () => 'bad-shape' }),
    fetchImpl: null,
  });
  await assert.rejects(
    () => apiErrBadMethod.post('/api/quota', {}),
    (err) => err?.status === 503 && err?.code === 'HTTP_ERROR',
  );
  for (const badBody of ['', '   ', '[]', '[1,2]', 'null', 'true']) {
    const apiBad200 = createSidecarApiClient({
      baseUrl: 'http://127.0.0.1:41234',
      token: 'tok-valid-1234567890',
      netFetchImpl: null,
      fetchImpl: async () => ({ ok: true, status: 200, text: async () => badBody }),
    });
    await assert.rejects(
      () => apiBad200.post('/api/quota', {}),
      (err) => err?.code === 'ERR_INVALID_JSON_RESPONSE',
    );
  }
  const api204Ok = createSidecarApiClient({
    baseUrl: 'http://127.0.0.1:41234',
    token: 'tok-valid-1234567890',
    netFetchImpl: null,
    fetchImpl: async () => ({ ok: true, status: 204, text: async () => '' }),
  });
  assert.deepEqual(await api204Ok.post('/api/quota', {}), {});
  const apiCauseCheck = createSidecarApiClient({
    baseUrl: 'http://127.0.0.1:41234',
    authMode: 'broker',
    netFetchImpl: async () => ({ ok: true, status: 200, bodyText: '{broken' }),
    fetchImpl: null,
  });
  await assert.rejects(
    () => apiCauseCheck.post('/api/quota', {}),
    (err) => err?.code === 'ERR_INVALID_JSON_RESPONSE' && err?.cause instanceof SyntaxError,
  );
  const apiMissingBody = createSidecarApiClient({
    baseUrl: 'http://127.0.0.1:41234',
    authMode: 'broker',
    netFetchImpl: async () => ({ ok: true, status: 200 }),
    fetchImpl: null,
  });
  await assert.rejects(
    () => apiMissingBody.post('/api/quota', {}),
    (err) => err?.code === 'ERR_INVALID_JSON_RESPONSE',
  );

  // compaction-adapter structured timeout classification vs message-only regex false positive
  let fallbackSpawnCount = 0;
  const makeFakeSpawn = () => () => {
    fallbackSpawnCount += 1;
    const handlers = new Map();
    const makeStream = () => ({ on() {}, setEncoding() {} });
    const child = {
      stdout: makeStream(),
      stderr: makeStream(),
      exitCode: null,
      signalCode: null,
      kill() {},
      on(ev, fn) {
        handlers.set(ev, fn);
        if (ev === 'close') {
          setImmediate(() => {
            child.exitCode = 0;
            fn(0);
          });
        }
      },
    };
    return child;
  };
  const msgOnlyAdapter = createAntigravityCompactionAdapter({
    lsTransport: {
      callUnaryRpc: async () => {
        throw new Error('upstream note: timed out message without timeout code');
      },
    },
    agentApiExePath: process.execPath,
    spawnFn: makeFakeSpawn(),
  });
  const msgOnlyRes = await msgOnlyAdapter.compactSession('sess-msg-only');
  assert.equal(msgOnlyRes.accepted, true, 'Non-timeout error containing "timed out" text must still fall back');
  assert.equal(fallbackSpawnCount, 1);

  const codeTimeoutAdapter = createAntigravityCompactionAdapter({
    lsTransport: {
      callUnaryRpc: async () => {
        throw Object.assign(new Error('rpc failed'), { code: 'ETIMEDOUT' });
      },
    },
    agentApiExePath: process.execPath,
    spawnFn: makeFakeSpawn(),
  });
  const codeTimeoutRes = await codeTimeoutAdapter.compactSession('sess-code-timeout');
  assert.equal(codeTimeoutRes.accepted, false);
  assert.equal(codeTimeoutRes.ambiguous, true);
  assert.equal(fallbackSpawnCount, 1, 'Structured ETIMEDOUT must NOT trigger duplicate agentApi fallback');
});

test('TC-V602-05: bar-view clears stale reconnecting state and skips NaN/Infinity quota; bar-controller drops stale catch and locks 4 save handlers', async () => {
  const doc = makeMiniDoc();
  const i18n = createInlineI18n('ko');
  const view = createBarView({ doc, i18n });
  view.renderSnapshot(
    {
      modelName: 'Gemini',
      usedTokens: 190000,
      effectiveLimit: 200000,
      usagePercent: 95,
      softThresholdReached: true,
      compaction: { status: 'idle' },
    },
    { configured: true, connected: true },
  );
  const findByClass = (root, cls) => {
    if (!root) return null;
    if (String(root.className || '').split(/\s+/).includes(cls)) return root;
    for (const ch of root.childNodes || []) {
      const found = findByClass(ch, cls);
      if (found) return found;
    }
    return null;
  };
  view.ctxBtn.title = 'stale-tooltip';
  view.setReconnecting();
  assert.equal(view.ctxBtn.title, '', 'setReconnecting must clear stale title');
  assert.equal(findByClass(view.barEl, 'agy-inline-bar-fill').style.width, '0%');
  assert.equal(findByClass(view.barEl, 'agy-inline-bar-fill').className, 'agy-inline-bar-fill');
  assert.equal(findByClass(view.barEl, 'agy-inline-badge').style.display, 'none');

  view.renderQuota(
    {
      available: true,
      groups: [
        {
          label: 'Gemini',
          buckets: [
            { window: '5h', remainingPercent: Number.NaN, resetTime: '' },
            { window: 'weekly', remainingPercent: Number.POSITIVE_INFINITY, resetTime: '' },
          ],
        },
      ],
    },
    'Gemini',
  );
  assert.equal(view.quota5hEl.textContent.includes('NaN'), false);
  assert.equal(view.quotaEl.textContent.includes('Infinity'), false);

  // bar-controller stale catch + 4 save handlers in-flight lock
  let rejectFirstSnap = null;
  const updateResolvers = [];
  let updateCalls = 0;
  const capturedHandlers = {};
  const fakeHp = {
    surface: 'desktop',
    capabilities: { hasLocalLoopback: true, hasStructuredDiagnostics: true },
    openPopup: () => ({ bodyEl: makeMiniEl('div'), close() {}, reposition() {} }),
    openModal: () => ({ bodyEl: makeMiniEl('div'), close() {} }),
    showToast() {},
  };
  const fakeSurfaceViews = {
    mountQuickPopover(_el, opts) {
      capturedHandlers.popup = opts.handlers;
      return { update() {}, dispose() {} };
    },
    mountSettingsCanvas(_el, opts) {
      capturedHandlers.modal = opts.handlers;
      return { update() {}, dispose() {} };
    },
  };
  let failFirstSnapOnly = true;
  const fakeApi = {
    isConfigured: () => true,
    isConnected: () => true,
    async post(pathname) {
      if (pathname === '/api/snapshot') {
        if (failFirstSnapOnly) {
          failFirstSnapOnly = false;
          return new Promise((_res, rej) => {
            rejectFirstSnap = rej;
          });
        }
        return { sessionId: 'sess-ctrl-2', usedTokens: 10000, effectiveLimit: 200000, usagePercent: 5 };
      }
      if (pathname === '/api/settings/update') {
        updateCalls += 1;
        return new Promise((res) => updateResolvers.push(() => res({ locale: 'ko', autoCompact: true, customButtons: [] })));
      }
      return { locale: 'ko', autoCompact: true, customButtons: [] };
    },
  };
  const conv1 = makeMiniEl('div');
  conv1.setAttribute('data-cascade-id', 'sess-ctrl-1');
  const conv2 = makeMiniEl('div');
  conv2.setAttribute('data-cascade-id', 'sess-ctrl-2');
  const ctrl = createBarController({
    hostPort: fakeHp,
    api: fakeApi,
    i18n,
    addons: createAddonRegistry({ api: fakeApi, onChange() {} }),
    barView: view,
    surfaceViews: fakeSurfaceViews,
    sharedState: {
      quotaState: null,
      autoCompact: true,
      autoCompactWhileRunning: 'resume',
      defaultCustomLimit: null,
      modelLimits: [],
      sessionLimits: new Map(),
      fallbackSessionId: '',
    },
    doc,
    win: {},
  });
  try {
    ctrl.setTargetView(conv1);
    const staleP = ctrl.refreshSnapshot();
    ctrl.setTargetView(conv2);
    rejectFirstSnap(new Error('late network error'));
    await staleP;
    assert.equal(view.ctxTextEl.textContent.includes('재연결'), false, 'Stale refreshSnapshot catch must not trigger reconnecting');

    const flushSave = () => new Promise((r) => setImmediate(r));
    ctrl.openContextPopup();
    ctrl.openGlobalLimits();
    capturedHandlers.popup.onCustomLimitInput('150000');
    const s1 = capturedHandlers.popup.onApplyLimit();
    const s1Dup = capturedHandlers.popup.onApplyLimit();
    assert.equal(updateCalls, 1, 'onApplyLimit must ignore duplicate in-flight clicks');
    updateResolvers.shift()();
    await Promise.all([s1, s1Dup]);
    await flushSave();

    capturedHandlers.modal.onDefaultInput('180000');
    const s2 = capturedHandlers.modal.onDefaultApply();
    const s2Dup = capturedHandlers.modal.onDefaultApply();
    assert.equal(updateCalls, 2, 'onDefaultApply must ignore duplicate in-flight clicks');
    updateResolvers.shift()();
    await Promise.all([s2, s2Dup]);
    await flushSave();

    capturedHandlers.modal.onModelEdit({ model: 'Gemini', limit: 160000 });
    const s3 = capturedHandlers.modal.onModelSave();
    const s3Dup = capturedHandlers.modal.onModelSave();
    assert.equal(updateCalls, 3, 'onModelSave must ignore duplicate in-flight clicks');
    updateResolvers.shift()();
    await Promise.all([s3, s3Dup]);
    await flushSave();

    const s4 = capturedHandlers.modal.onClearSessionLimit();
    const s4Dup = capturedHandlers.modal.onClearSessionLimit();
    assert.equal(updateCalls, 4, 'onClearSessionLimit must ignore duplicate in-flight clicks');
    updateResolvers.shift()();
    await Promise.all([s4, s4Dup]);
    await flushSave();
  } finally {
    ctrl.destroy();
  }
});

test('TC-V602-06: statusbar-addon CLI rejects invalid --slot and unexpected positional arguments; corrupt backup rename failure logs warning', async () => {
  const { runAddonCli } = await import('../../scripts/statusbar-addon.mjs');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-v602-cli-'));
  const origStderrWrite = process.stderr.write.bind(process.stderr);
  let errBuf = '';
  try {
    await assert.rejects(
      () => runAddonCli(['add', '--data-dir', tmpDir, '--id', 'x1', '--label', 'X1', '--command', '/plan', '--slot', 'bogus']),
      /slot|invalid/i,
    );
    await assert.rejects(
      () => runAddonCli(['list', 'unexpected-arg', '--data-dir', tmpDir]),
      /unexpected|positional/i,
    );

    const settingsPath = path.join(tmpDir, 'settings.json');
    fs.writeFileSync(settingsPath, '{corrupt', 'utf8');
    process.stderr.write = (chunk, ...rest) => {
      errBuf += String(chunk || '');
      return origStderrWrite(chunk, ...rest);
    };
    const store = createJsonSettingsStore({
      dataDir: tmpDir,
      fsOps: {
        ...fs.promises,
        rename: async (fromPath, toPath) => {
          if (String(toPath).includes('.corrupt.')) {
            throw Object.assign(new Error('disk full'), { code: 'ENOSPC' });
          }
          return fs.promises.rename(fromPath, toPath);
        },
      },
    });
    await assert.rejects(
      () => store.update({ locale: 'en' }),
      (err) => err?.code === 'STORAGE_IO_ERROR' && err?.cause?.code === 'ENOSPC',
    );
    assert.ok(errBuf.includes('ENOSPC') || errBuf.includes('disk full'), 'Non-ENOENT corrupt backup failure must be logged to stderr');
    assert.equal(fs.readFileSync(settingsPath, 'utf8'), '{corrupt', 'Original corrupt file bytes must remain intact after failed backup');
  } finally {
    process.stderr.write = origStderrWrite;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('TC-V602-07: ui-bridge captures/strips tokens safely under restricted webviews and enforces POST /api/* contract', async () => {
  assert.ok(renderUiBridgeScript().includes('installUiBridge'));
  const validTok = 'a'.repeat(32);
  const replaced = [];
  const stored = new Map();
  const calls = [];
  const winNormal = {
    location: { href: `http://127.0.0.1:41000/?foo=1&token=${validTok}#sec` },
    sessionStorage: {
      setItem: (k, v) => stored.set(k, v),
      getItem: (k) => stored.get(k) || null,
    },
    history: { replaceState: (_s, _t, u) => replaced.push(u) },
    fetch: async (endpoint, init) => {
      calls.push({ endpoint, init });
      if (endpoint === '/api/ok') return { ok: true, status: 200, json: async () => ({ ok: true }) };
      if (endpoint === '/api/err-json') {
        return { ok: false, status: 403, json: async () => ({ error: { code: 'FORBIDDEN_LEASE', message: 'denied' } }) };
      }
      return {
        ok: false,
        status: 502,
        json: async () => {
          throw new SyntaxError('bad json');
        },
      };
    },
  };
  installUiBridge(winNormal, URL);
  assert.equal(winNormal.__STATUSBAR_HOST_BRIDGE__.hasToken(), true);
  assert.equal(replaced[0], '/?foo=1#sec');
  assert.equal(stored.get('__statusbar_sidecar_token__'), validTok);

  await assert.rejects(() => winNormal.__STATUSBAR_HOST_BRIDGE__.request('https://evil.example/api/x'), /Invalid API endpoint/);
  assert.deepEqual(await winNormal.__STATUSBAR_HOST_BRIDGE__.request('/api/ok', { a: 1 }), { ok: true });
  assert.equal(calls[0].init.method, 'POST');
  assert.equal(calls[0].init.credentials, 'omit');
  assert.equal(calls[0].init.cache, 'no-store');
  assert.equal(calls[0].init.headers['x-statusbar-token'], validTok);

  await assert.rejects(
    () => winNormal.__STATUSBAR_HOST_BRIDGE__.request('/api/err-json', {}),
    (err) => err.status === 403 && err.code === 'FORBIDDEN_LEASE' && err.message === 'denied',
  );
  await assert.rejects(
    () => winNormal.__STATUSBAR_HOST_BRIDGE__.request('/api/err-bad', {}),
    (err) => err.status === 502 && err.code === 'HTTP_ERROR' && err.message === 'HTTP 502',
  );

  // Restricted storage & history must still keep token in closure
  const winRestricted = {
    location: { href: `http://127.0.0.1:41000/?token=${validTok}` },
    sessionStorage: {
      setItem: () => {
        throw new Error('blocked');
      },
      getItem: () => {
        throw new Error('blocked');
      },
    },
    history: {
      replaceState: () => {
        throw new Error('blocked');
      },
    },
    fetch: async () => ({ ok: true, status: 200, json: async () => ({}) }),
  };
  installUiBridge(winRestricted, URL);
  assert.equal(winRestricted.__STATUSBAR_HOST_BRIDGE__.hasToken(), true);

  // Missing query token + throwing sessionStorage.getItem falls back to empty token
  const winNoTok = {
    location: { href: 'http://127.0.0.1:41000/' },
    sessionStorage: {
      getItem: () => {
        throw new Error('blocked');
      },
    },
  };
  installUiBridge(winNoTok, URL);
  assert.equal(winNoTok.__STATUSBAR_HOST_BRIDGE__.hasToken(), false);

  // Malformed URL falls back cleanly without throwing
  const winBadUrl = { location: { href: 'http://[invalid' } };
  installUiBridge(winBadUrl, class {
    constructor() {
      throw new TypeError('bad url');
    }
  });
  assert.equal(winBadUrl.__STATUSBAR_HOST_BRIDGE__.hasToken(), false);
});

test('TC-V602-08: fs-atomic-lock logs non-ENOENT cleanup/heartbeat failures and handles stale lock race paths safely', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-v602-lock-'));
  const origStderr = process.stderr.write.bind(process.stderr);
  let errBuf = '';
  process.stderr.write = (chunk, ...rest) => {
    errBuf += String(chunk || '');
    return origStderr(chunk, ...rest);
  };
  try {
    const target = path.join(tmpDir, 'data.json');
    await assert.rejects(
      () =>
        writeFileAtomic(target, '{}', {
          fsOps: {
            ...fs.promises,
            open: async () => {
              throw Object.assign(new Error('disk write boom'), { code: 'EIO' });
            },
            unlink: async () => {
              throw Object.assign(new Error('unlink boom'), { code: 'EACCES' });
            },
          },
        }),
      (err) => err?.code === 'EIO',
    );
    assert.ok(errBuf.includes('unlink boom'), 'Non-ENOENT temp cleanup error must be logged');

    // Heartbeat utimes failure logs warning while lock held
    const lockTarget = path.join(tmpDir, 'hb.json');
    const releaseHb = await acquireDirLock(lockTarget, {
      staleMs: 50,
      fsOps: {
        ...fs.promises,
        utimes: async () => {
          throw Object.assign(new Error('utimes boom'), { code: 'EACCES' });
        },
      },
    });
    await new Promise((r) => setTimeout(r, 70));
    await releaseHb();
    assert.ok(errBuf.includes('utimes boom'), 'Heartbeat utimes failure must be logged');

    // Non-retryable rename failure while reaping stale lock propagates
    const staleTarget = path.join(tmpDir, 'stale.json');
    const staleLockDir = `${staleTarget}.lock`;
    fs.mkdirSync(staleLockDir);
    const oldSec = (Date.now() - 10_000) / 1000;
    fs.utimesSync(staleLockDir, oldSec, oldSec);
    await assert.rejects(
      () =>
        acquireDirLock(staleTarget, {
          staleMs: 100,
          retries: 1,
          minTimeoutMs: 5,
          maxTimeoutMs: 5,
          fsOps: {
            ...fs.promises,
            rename: async () => {
              throw Object.assign(new Error('rename denied'), { code: 'EPERM_CUSTOM' });
            },
          },
        }),
      (err) => err?.code === 'EPERM_CUSTOM',
    );
  } finally {
    process.stderr.write = origStderr;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('TC-V602-09: runtime-publisher tolerates corrupt active state, propagates non-ENOENT read errors, and guards teardownSync/post-teardown publish', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-v602-pub2-'));
  try {
    const hostDataDir = path.join(tmpRoot, 'host');
    fs.mkdirSync(hostDataDir, { recursive: true });
    const rtFile = path.join(hostDataDir, 'antigravity-statusbar-runtime.json');
    const idA = `sb-${process.pid}-cccc3333`;
    const idB = `sb-${process.pid}-dddd4444`;
    const alive = () => true;

    // Corrupt JSON on disk is ignored so a healthy instance can publish cleanly
    fs.writeFileSync(rtFile, '{not-valid-json', 'utf8');
    const pubA = createSettingsBridgePublisher({ hostDataDir, isProcessAliveFn: alive });
    await pubA.publish({ baseUrl: 'http://127.0.0.1:42001', instanceId: idA });
    assert.equal(JSON.parse(fs.readFileSync(rtFile, 'utf8')).instanceId, idA);

    // teardownSync skips overwrite when lock directory is present
    const lockDir = `${rtFile}.lock`;
    fs.mkdirSync(lockDir);
    pubA.teardownSync();
    assert.equal(JSON.parse(fs.readFileSync(rtFile, 'utf8')).mode, 'active');
    fs.rmdirSync(lockDir);

    // teardownSync skips overwrite when another instance owns the file
    const pubB = createSettingsBridgePublisher({ hostDataDir, isProcessAliveFn: alive });
    await pubB.publish({ baseUrl: 'http://127.0.0.1:42002', instanceId: idB });
    pubA.teardownSync();
    assert.equal(JSON.parse(fs.readFileSync(rtFile, 'utf8')).instanceId, idB);

    // teardownSync writes standby when self owns the file and no lock exists
    pubB.teardownSync();
    assert.equal(JSON.parse(fs.readFileSync(rtFile, 'utf8')).mode, 'standby');

    // publish() after teardown() must NOT flip standby back to active
    await pubB.publish({ baseUrl: 'http://127.0.0.1:42003', instanceId: idB });
    assert.equal(JSON.parse(fs.readFileSync(rtFile, 'utf8')).mode, 'standby');

    // Non-file target error in teardownSync/publish propagates
    const dirHost = path.join(tmpRoot, 'dir-host');
    fs.mkdirSync(dirHost, { recursive: true });
    const pubDir = createSettingsBridgePublisher({ hostDataDir: dirHost, isProcessAliveFn: alive });
    fs.mkdirSync(path.join(dirHost, 'antigravity-statusbar-runtime.json'), { recursive: true });
    await assert.rejects(
      () => pubDir.publish({ baseUrl: 'http://127.0.0.1:42004', instanceId: idA }),
      /ERR_INVALID_SETTINGS_BRIDGE_FILE/,
    );
    await assert.rejects(() => pubDir.isSuperseded(), /ERR_INVALID_SETTINGS_BRIDGE_FILE/);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});
