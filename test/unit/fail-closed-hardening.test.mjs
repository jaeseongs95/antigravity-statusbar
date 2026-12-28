import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import http from 'node:http';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { parseBuildArgs, buildStaticRenderer } from '../../scripts/build-renderer.mjs';
import { installPlugin, parseArgs as parseInstallArgs } from '../../scripts/install-plugin.mjs';
import { createDeterministicTarGz, packRelease, parsePackArgs } from '../../scripts/pack-release.mjs';
import { runAddonCli } from '../../scripts/statusbar-addon.mjs';
import { createAddonRegistry } from '../../src/adapters/antigravity/addon/addon-bridge.mjs';
import { createAddonHostAdapter } from '../../src/adapters/antigravity/addon/addon-host-adapter.mjs';
import { createSidecarApiClient } from '../../src/adapters/antigravity/addon/api-client.mjs';
import { createBarController } from '../../src/adapters/antigravity/addon/bar-controller.mjs';
import { createBarView } from '../../src/adapters/antigravity/addon/bar-view.mjs';
import { startAddonStatusbar, startStandbyStatusbar } from '../../src/adapters/antigravity/addon/bootstrap.mjs';
import { renderAddonRendererBundleFiles } from '../../src/adapters/antigravity/addon/bundle-builder.mjs';
import { createInlineI18n } from '../../src/adapters/antigravity/addon/i18n.mjs';
import { statHostPortLeaseFingerprint } from '../../src/adapters/antigravity/addon/port-lease-reader.mjs';
import { createSettingsBridgePublisher } from '../../src/adapters/antigravity/addon/runtime-publisher.mjs';
import { createSurfaceViews } from '../../src/adapters/antigravity/addon/surface-views.mjs';
import { createAntigravityCompactionAdapter } from '../../src/adapters/antigravity/compaction-adapter.mjs';
import { startSidecar } from '../../src/adapters/antigravity/sidecar-entry.mjs';
import { createAntigravityTelemetryAdapter, mapSessionTelemetry } from '../../src/adapters/antigravity/telemetry-mapper.mjs';
import { installUiBridge } from '../../src/adapters/antigravity/ui-bridge.mjs';
import { acquireDirLock, writeFileAtomic } from '../../src/adapters/storage/fs-atomic-lock.mjs';
import { createJsonSettingsStore } from '../../src/adapters/storage/json-settings-store.mjs';
import { createStatusbarService } from '../../src/core/app/statusbar-service.mjs';
import { buildAutoResumePrompt, isAutoResumePromptText, pruneSessionOverrides, validateAddonId } from '../../src/core/model/context-policy.mjs';
import { isCliEntrypoint } from '../../src/core/node-version-guard.mjs';
import { createStatusbarApp } from '../../src/ui/app.js';
import { formatTokenCount } from '../../src/ui/i18n.mjs';
import { veridgerCase, veridgerKind } from '@jaeseongs95/veridger-test-adapter/veridger-sdk.js';

veridgerKind('UNIT');

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

function makeMiniEl(tag = 'div') {
  const listeners = new Map();
  const attrs = new Map();
  const node = {
    tagName: String(tag).toUpperCase(),
    nodeType: 1,
    className: '',
    textContent: '',
    value: '',
    placeholder: '',
    title: '',
    type: '',
    disabled: false,
    hidden: false,
    style: {},
    dataset: {},
    childNodes: [],
    parentNode: null,
    parentElement: null,
    isConnected: true,
    setAttribute(k, v) { attrs.set(String(k), String(v)); },
    getAttribute(k) { return attrs.has(String(k)) ? attrs.get(String(k)) : null; },
    removeAttribute(k) { attrs.delete(String(k)); },
    hasAttribute(k) { return attrs.has(String(k)); },
    appendChild(child) {
      if (!child) return child;
      child.parentNode = node;
      child.parentElement = node;
      node.childNodes.push(child);
      return child;
    },
    removeChild(child) {
      const idx = node.childNodes.indexOf(child);
      if (idx >= 0) {
        node.childNodes.splice(idx, 1);
        child.parentNode = null;
        child.parentElement = null;
      }
      return child;
    },
    remove() {
      if (node.parentNode) node.parentNode.removeChild(node);
    },
    addEventListener(ev, fn) {
      const list = listeners.get(ev) || [];
      list.push(fn);
      listeners.set(ev, list);
    },
    removeEventListener(ev, fn) {
      const list = listeners.get(ev);
      if (!list) return;
      const idx = list.indexOf(fn);
      if (idx >= 0) list.splice(idx, 1);
    },
    dispatchEvent(ev) {
      const list = listeners.get(ev?.type) || [];
      for (const fn of [...list]) fn(ev);
      return true;
    },
    querySelectorAll() { return []; },
    querySelector() { return null; },
    closest() { return null; },
    contains(other) { return other === node || node.childNodes.some((c) => c === other || c.contains?.(other)); },
    getRootNode() { return node; },
    getClientRects() { return [{ width: 100, height: 24 }]; },
    getBoundingClientRect() { return { top: 0, left: 0, right: 100, bottom: 24, width: 100, height: 24 }; },
    focus() {},
  };
  return node;
}

function makeMiniDoc() {
  const body = makeMiniEl('body');
  const root = makeMiniEl('html');
  root.appendChild(body);
  return {
    body,
    documentElement: root,
    activeElement: body,
    hidden: false,
    createElement: (tag) => makeMiniEl(tag),
    querySelectorAll: () => [],
    querySelector: () => null,
    contains: (n) => root.contains(n),
    addEventListener() {},
    removeEventListener() {},
  };
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = http.createServer();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      const p = addr && typeof addr === 'object' ? addr.port : 0;
      srv.close((err) => (err ? reject(err) : resolve(p)));
    });
  });
}

test('TC-HARDEN-01: sidecar yields on ownership security error, absorbs onSuperseded rejection, guards publish SIGTERM & explicit port, and keeps exit fallback on teardown error', async () => {
  const tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'agy-harden-sc-'));
  const origWrite = process.stderr.write.bind(process.stderr);
  const unhandled = [];
  const onUnhandled = (reason) => unhandled.push(reason);
  process.on('unhandledRejection', onUnhandled);
  try {
    process.stderr.write = () => true;
    // 1. security_error fails closed and shuts down listener; rejecting onSuperseded never leaks unhandledRejection
    let onSupCalled = 0;
    const sc1Port = await getFreePort();
    const sc1 = await startSidecar(
      {
        ANTIGRAVITY_SIDECAR_UI_TOKEN: 'tok-harden-sec-12345678901234567890',
        ANTIGRAVITY_LS_ADDRESS: '127.0.0.1:1',
        ANTIGRAVITY_PLUGIN_DATA_DIR: path.join(tmpDir, 'd1'),
        ANTIGRAVITY_ADDON_HOST_DATA_DIR: path.join(tmpDir, 'h1'),
        STATUSBAR_SIDECAR_PORT: String(sc1Port),
        STATUSBAR_LEASE_SYNC_INTERVAL_MS: '200',
      },
      {
        watchStdin: false,
        rendererPublisher: {
          publish: async () => path.join(tmpDir, 'h1', 'rt.json'),
          teardown: async () => path.join(tmpDir, 'h1', 'rt.json'),
          teardownSync: () => path.join(tmpDir, 'h1', 'rt.json'),
          isSuperseded: async () => {
            const e = new Error('ERR_SYMLINK_FORBIDDEN');
            e.code = 'ERR_SYMLINK_FORBIDDEN';
            throw e;
          },
        },
        onSuperseded: async () => {
          onSupCalled += 1;
          throw new Error('ON_SUPERSEDED_BOOM');
        },
      },
    );
    await new Promise((r) => setTimeout(r, 320));
    await sc1.stop();
    assert.ok(onSupCalled >= 1, 'security_error must trigger fail-closed supersede yield');
    assert.equal(sc1.sidecar.server.listening, false, 'sidecar server must stop listening on security_error');
    assert.equal(unhandled.length, 0, 'rejecting onSuperseded must not trigger unhandledRejection');

    // 2. SIGTERM arriving while publish() is in flight shuts down immediately; teardown failure preserves exit listener
    let resolvePublish;
    const publishGate = new Promise((res) => { resolvePublish = res; });
    let exitCode = null;
    let teardownCalls = 0;
    let teardownSyncCalls = 0;
    const sc2Port = await getFreePort();
    const sc2Promise = startSidecar(
      {
        ANTIGRAVITY_SIDECAR_UI_TOKEN: 'tok-harden-sig-12345678901234567890',
        ANTIGRAVITY_LS_ADDRESS: '127.0.0.1:1',
        ANTIGRAVITY_PLUGIN_DATA_DIR: path.join(tmpDir, 'd2'),
        ANTIGRAVITY_ADDON_HOST_DATA_DIR: path.join(tmpDir, 'h2'),
        STATUSBAR_SIDECAR_PORT: String(sc2Port),
      },
      {
        watchStdin: false,
        exitFn: (code) => { exitCode = code; },
        rendererPublisher: {
          publish: () => publishGate,
          teardown: async () => {
            teardownCalls += 1;
            throw new Error('teardown failed');
          },
          teardownSync: () => {
            teardownSyncCalls += 1;
            return path.join(tmpDir, 'h2', 'rt.json');
          },
          isSuperseded: async () => false,
        },
      },
    );
    await new Promise((r) => setTimeout(r, 50));
    process.emit('SIGTERM');
    await new Promise((r) => setTimeout(r, 40));
    resolvePublish(path.join(tmpDir, 'h2', 'rt.json'));
    const sc2 = await sc2Promise;
    assert.equal(exitCode, 0, 'SIGTERM during publish() must trigger shutdown');
    assert.ok(teardownCalls >= 1);
    const exitListeners = process.listeners('exit');
    assert.ok(exitListeners.length > 0, 'failed teardown must keep exit listener armed for teardownSync');
    exitListeners[exitListeners.length - 1]();
    assert.ok(teardownSyncCalls >= 1, 'retained exit listener must execute teardownSync fallback');
    await sc2.stop();
  } finally {
    process.removeListener('unhandledRejection', onUnhandled);
    process.stderr.write = origWrite;
    await fsp.rm(tmpDir, { recursive: true, force: true });
  }
});

test('TC-HARDEN-02: bootstrap clears stale fallbackSessionId, rejects post-rotate dead-LS mismatch, caps rotTries on flapping brUrl, and exits immediately on pre-aborted signal', async () => {
  // 1. Pre-aborted lifecycleSignal skips mounting and listeners completely
  const preAborted = new AbortController();
  preAborted.abort();
  let mountCount = 0;
  let listenerAdded = 0;
  const abortedApp = startAddonStatusbar({
    hostPort: {
      surface: 'desktop',
      lifecycleSignal: preAborted.signal,
      capabilities: { hasLocalLoopback: true },
      injectStyle() { mountCount += 1; },
      removeStyle() {},
      mountSlot() { mountCount += 1; return makeMiniEl('div'); },
      unmountSlot() {},
      onDispose() { listenerAdded += 1; },
    },
    api: { isConfigured: () => false, isConnected: () => false, abortAll() {}, clearConnection: () => false },
    i18n: createInlineI18n('ko'),
    addons: createAddonRegistry({ api: { post: async () => ({}) } }),
    createBarViewFn: createBarView,
    createSurfaceViewsFn: createSurfaceViews,
    createBarControllerFn: createBarController,
    doc: makeMiniDoc(),
    win: {},
    cssText: '',
  });
  abortedApp.dispose();
  assert.equal(mountCount, 0);
  assert.equal(listenerAdded, 0);

  // 2. Stale fallbackSessionId cleared on brUrl change & flapping brUrl still respects MAX_ROT = 2 & dead-LS zombie is never marked verified
  let rotateCalls = 0;
  let bridgeBaseUrl = 'http://127.0.0.1:19011';
  let onBridgeChangeCb = null;
  let activeBase = '';
  const api = {
    isConfigured: () => Boolean(activeBase),
    isConnected: () => Boolean(activeBase),
    getBaseUrl: () => activeBase,
    configure: ({ baseUrl }) => {
      const changed = activeBase !== baseUrl;
      activeBase = baseUrl;
      return changed;
    },
    clearConnection: () => {
      const had = Boolean(activeBase);
      activeBase = '';
      return had;
    },
    abortAll() {},
    async post(pathname) {
      if (pathname === '/api/settings/get') return { locale: 'ko' };
      if (pathname === '/api/sessions') return { sessions: [] };
      if (pathname === '/api/quota') return { available: false, groups: [] };
      const err = new Error('HTTP 502');
      err.code = 'ERR_NET_REQUEST_FAILED';
      throw err;
    },
  };
  const doc = makeMiniDoc();
  const app = startAddonStatusbar({
    hostPort: {
      surface: 'desktop',
      capabilities: { hasLocalLoopback: true, hasStructuredDiagnostics: true },
      injectStyle() {},
      removeStyle() {},
      mountSlot: () => doc.body,
      unmountSlot() {},
      onDispose() {},
      getSettings: () => ({ status: 'ok', data: { mode: 'active', baseUrl: bridgeBaseUrl } }),
      onSettingsChange: (fn) => { onBridgeChangeCb = fn; return () => {}; },
      netFetch: async () => ({ ok: true, status: 200, bodyText: '{}' }),
      resolvePort: async () => ({ ok: true, origin: 'http://127.0.0.1:19055' }),
      allocatePort: async () => {
        rotateCalls += 1;
        bridgeBaseUrl = `http://127.0.0.1:${19020 + rotateCalls}`;
        onBridgeChangeCb?.({ status: 'ok', data: { mode: 'active', baseUrl: bridgeBaseUrl } });
        return { ok: true, origin: 'http://127.0.0.1:19055' };
      },
      openPopup: () => ({ bodyEl: makeMiniEl('div'), close() {}, reposition() {} }),
      openModal: () => ({ bodyEl: makeMiniEl('div'), close() {} }),
      showToast() {},
    },
    api,
    i18n: createInlineI18n('ko'),
    addons: createAddonRegistry({ api }),
    createBarViewFn: createBarView,
    createSurfaceViewsFn: createSurfaceViews,
    createBarControllerFn: createBarController,
    doc,
    win: {},
    cssText: '',
    pollConfig: { normalPollMs: 60_000, quotaPollMs: 60_000, leaseRebindWaitMs: 10, leaseRotateCooldownMs: 15 },
  });
  try {
    await new Promise((r) => setTimeout(r, 220));
    assert.equal(rotateCalls, 2, 'flapping brUrl during recovery must never reset MAX_ROT=2');
  } finally {
    app.dispose();
  }
});

test('TC-HARDEN-03: json-settings-store preserves original bytes on corrupt backup ENOSPC and never quarantines valid file on internal TypeError', async () => {
  const tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'agy-harden-store-'));
  const origWrite = process.stderr.write.bind(process.stderr);
  try {
    process.stderr.write = () => true;
    const settingsPath = path.join(tmpDir, 'settings.json');
    const rawCorrupt = '{corrupt-original-bytes';
    await fsp.writeFile(settingsPath, rawCorrupt, 'utf8');
    const enospcStore = createJsonSettingsStore({
      dataDir: tmpDir,
      fsOps: {
        ...fsp,
        rename: async (from, to) => {
          if (String(to).includes('.corrupt.')) {
            throw Object.assign(new Error('disk full'), { code: 'ENOSPC' });
          }
          return fsp.rename(from, to);
        },
      },
    });
    await assert.rejects(
      () => enospcStore.update({ locale: 'en' }),
      (err) => err?.code === 'STORAGE_IO_ERROR' && err?.cause?.code === 'ENOSPC',
    );
    assert.equal(await fsp.readFile(settingsPath, 'utf8'), rawCorrupt, 'corrupt backup failure must preserve original bytes');

    const validRaw = JSON.stringify({ version: 3, locale: 'ko', defaultCustomLimit: 128000 });
    await fsp.writeFile(settingsPath, validRaw, 'utf8');
    const origParse = JSON.parse;
    const bugStore = createJsonSettingsStore({ dataDir: tmpDir });
    JSON.parse = () => { throw new TypeError('internal parse bug'); };
    try {
      await assert.rejects(
        () => bugStore.update({ locale: 'en' }),
        (err) => err?.code === 'STORAGE_IO_ERROR' && err?.cause instanceof TypeError,
      );
    } finally {
      JSON.parse = origParse;
    }
    const files = await fsp.readdir(tmpDir);
    assert.equal(files.some((f) => f.includes('.corrupt.')), false, 'non-SyntaxError must not quarantine valid settings.json');
    assert.equal(await fsp.readFile(settingsPath, 'utf8'), validRaw);
  } finally {
    process.stderr.write = origWrite;
    await fsp.rm(tmpDir, { recursive: true, force: true });
  }
});

test('TC-HARDEN-04: bar-controller fails closed on redactText exception and locks toggle/remove/import/settings mutations', async () => {
  const doc = makeMiniDoc();
  const i18n = createInlineI18n('ko');
  const view = createBarView({ doc, i18n });
  const toasts = [];
  const warnings = [];
  const origWarn = console.warn;
  console.warn = (...args) => warnings.push(args.join(' '));
  let capturedModalHandlers = null;
  let postCount = 0;
  const resolvers = [];
  const fakeApi = {
    isConfigured: () => true,
    isConnected: () => true,
    async post(pathname) {
      if (pathname === '/api/snapshot') {
        return { sessionId: 's-1', usedTokens: 50000, effectiveLimit: 200000, usagePercent: 25 };
      }
      postCount += 1;
      return new Promise((res) => resolvers.push(res));
    },
  };
  let redactMode = 'throw-secret';
  const clipboardWrites = [];
  const scheduledTimers = new Set();
  let nextTimerId = 1;
  const ctrl = createBarController({
    api: fakeApi,
    i18n,
    addons: createAddonRegistry({ api: fakeApi }),
    barView: view,
    surfaceViews: {
      mountQuickPopover: () => ({ update() {}, dispose() {} }),
      mountSettingsCanvas: (_el, opts) => {
        capturedModalHandlers = opts.handlers;
        return { update() {}, dispose() {} };
      },
    },
    hostPort: {
      surface: 'desktop',
      capabilities: { hasLocalLoopback: true },
      pluginVersion: '6.1.0-RAW_SECRET_TOKEN_XYZ',
      get redactText() {
        if (redactMode === 'getter-throw') throw new Error('getter-boom: RAW_SECRET_TOKEN_XYZ');
        return (input) => {
          if (redactMode === 'throw-secret') throw new Error(`redactor boom: ${input}`);
          if (redactMode === 'throw-null-proto') throw Object.create(null);
          if (redactMode === 'throw-proxy') {
            throw new Proxy({}, { get() { throw new Error('proxy-get-boom'); } });
          }
          if (redactMode === 'throw-msg-getter') {
            const obj = {};
            Object.defineProperty(obj, 'message', { get() { throw new Error('msg-getter-boom'); } });
            throw obj;
          }
          if (redactMode === 'ret-null') return null;
          if (redactMode === 'ret-undefined') return undefined;
          if (redactMode === 'ret-obj') return { a: 1 };
          if (redactMode === 'ret-sym') return Symbol('ret-sym');
          return input;
        };
      },
      writeClipboardText: async (txt) => {
        clipboardWrites.push(txt);
        return { ok: true };
      },
      importText: async () => ({
        ok: true,
        text: JSON.stringify({ defaultCustomLimit: 120_000 }),
      }),
      setTimeout: (fn) => {
        const id = nextTimerId++;
        scheduledTimers.add(id);
        void fn;
        return id;
      },
      clearTimeout: (id) => {
        scheduledTimers.delete(id);
      },
      showToast: (p) => toasts.push(p.message),
      openPopup: () => ({ bodyEl: makeMiniEl('div'), close() {}, reposition() {} }),
      openModal: () => ({ bodyEl: makeMiniEl('div'), close() {} }),
      registerSettingsPage: (cfg) => ({
        open: () => {
          cfg.render(makeMiniEl('div'), { close() {}, setTitle() {} });
          return { close() {} };
        },
        dispose() {},
      }),
    },
    sharedState: { autoCompactEnabled: true, autoCompactWhileRunning: 'resume', defaultCustomLimit: null, modelLimits: [], sessionLimits: new Map(), quotaState: null },
  });
  try {
    // 1. Fail-closed redaction across throw/NullProto/Proxy/GetterThrow/non-string variants without leaking raw secret to UI or console.warn
    for (const mode of ['throw-secret', 'throw-null-proto', 'throw-proxy', 'throw-msg-getter', 'getter-throw', 'ret-null', 'ret-undefined', 'ret-obj', 'ret-sym']) {
      redactMode = mode;
      clipboardWrites.length = 0;
      const copied = await ctrl.copySummary();
      assert.equal(copied, true, `copySummary must fail closed without throwing for mode=${mode}`);
      assert.equal(clipboardWrites.length, 1);
      assert.equal(clipboardWrites[0].includes('RAW_SECRET_TOKEN_XYZ'), false, `raw secret must never leak for mode=${mode}`);
      assert.equal(clipboardWrites[0], i18n.t().redactedFallback, `must substitute safe redactedFallback for mode=${mode}`);
    }
    assert.equal(warnings.some((w) => w.includes('RAW_SECRET_TOKEN_XYZ')), false, 'console.warn must never leak raw secret from err.message');
    assert.equal(warnings.some((w) => w.includes('redactText')), true);

    redactMode = 'ok';
    ctrl.setBridgeError({ code: 'ERR_TEST', safeSummary: 'raw-secret-value' });
    assert.equal(toasts.some((m) => m.includes('raw-secret-value')), false, 'redactText failure must never leak raw text');

    ctrl.openSettings();
    const p1 = capturedModalHandlers.onToggleAutoCompact(false);
    const p2 = capturedModalHandlers.onToggleAutoCompact(false);
    assert.equal(postCount, 1, 'concurrent autoCompact toggle must send only 1 POST');
    resolvers.shift()({ autoCompact: false });
    await Promise.all([p1, p2]);

    // 2. handleImportSettings shares locks.savingLimit with handleSaveGlobalDefault (concurrent POST <= 1)
    postCount = 0;
    capturedModalHandlers.onDefaultInput('150000');
    const pSave = capturedModalHandlers.onDefaultApply();
    const pImport = ctrl.importSettings();
    assert.equal(postCount, 1, 'concurrent importSettings and saveGlobalDefault must send only 1 POST');
    resolvers.shift()({ defaultCustomLimit: 150000 });
    await Promise.all([pSave, pImport]);
    await new Promise((r) => setTimeout(r, 0));

    // 3. Post-dispose late response must not leak new timers
    postCount = 0;
    const lateToggle = capturedModalHandlers.onToggleAutoCompact(true);
    ctrl.destroy();
    assert.equal(scheduledTimers.size, 0, 'destroy() must clear all active timers');
    resolvers.shift()({ autoCompact: true });
    await lateToggle;
    assert.equal(scheduledTimers.size, 0, 'late async resolution after destroy() must not schedule new timers');
  } finally {
    console.warn = origWarn;
    ctrl.destroy();
  }
});

test(
  'TC-HARDEN-05: ui-bridge fails closed on 200 non-JSON/array, fs-atomic-lock cleans stale EEXIST orphan with zero sync lstatSync, and service caps deferredAutoCompactSessions & maxSessions',
  veridgerCase('ANTIGRAVITY_STATUSBAR-TC-UNIT-0005', async () => {
  // 1. ui-bridge 200 non-JSON/array rejects with cause; 204 returns {}
  const makeWin = (resp) => ({
    location: { href: 'http://127.0.0.1:41000/?token=abcdefghijklmnop' },
    sessionStorage: { setItem() {}, getItem: () => null },
    history: { replaceState() {} },
    console: { warn() {} },
    fetch: async () => resp,
  });
  const wBad = makeWin({ ok: true, status: 200, json: async () => { throw new SyntaxError('bad'); } });
  installUiBridge(wBad, URL);
  await assert.rejects(
    () => wBad.__STATUSBAR_HOST_BRIDGE__.request('/api/x', {}),
    (err) => err?.code === 'ERR_INVALID_JSON_RESPONSE' && err?.cause instanceof SyntaxError,
  );
  const wArr = makeWin({ ok: true, status: 200, json: async () => [1, 2] });
  installUiBridge(wArr, URL);
  await assert.rejects(
    () => wArr.__STATUSBAR_HOST_BRIDGE__.request('/api/x', {}),
    (err) => err?.code === 'ERR_INVALID_JSON_RESPONSE',
  );
  const w204 = makeWin({ ok: true, status: 204, json: async () => { throw new Error('must not parse 204'); } });
  installUiBridge(w204, URL);
  assert.deepEqual(await w204.__STATUSBAR_HOST_BRIDGE__.request('/api/x', {}), {});

  // 2. fs-atomic-lock async path uses zero sync lstatSync & cleans stale EEXIST orphan
  const tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'agy-harden-lock-'));
  try {
    let syncLstatCalls = 0;
    const origLstatSync = fs.lstatSync;
    fs.lstatSync = (...args) => {
      syncLstatCalls += 1;
      return origLstatSync.apply(fs, args);
    };
    try {
      await writeFileAtomic(path.join(tmpDir, 'atomic.json'), '{"ok":true}', { fsOps: fsp });
    } finally {
      fs.lstatSync = origLstatSync;
    }
    assert.equal(syncLstatCalls, 0, 'async writeFileAtomic must not invoke sync lstatSync');

    // Real-filesystem non-empty directory collision on stale restore (Windows EPERM / POSIX ENOTEMPTY)
    const lockTarget = path.join(tmpDir, 'orphan.json');
    const lockPath = `${lockTarget}.lock`;
    await fsp.mkdir(lockPath);
    const oldSec = (Date.now() - 20_000) / 1000;
    await fsp.utimes(lockPath, oldSec, oldSec);
    let injectedRealContention = false;
    await assert.rejects(
      () =>
        acquireDirLock(lockTarget, {
          staleMs: 1_000,
          retries: 1,
          minTimeoutMs: 5,
          maxTimeoutMs: 10,
          fsOps: {
            ...fsp,
            lstat: async (p) => {
              const st = await fsp.lstat(p);
              if (String(p).includes('.stale.') && !injectedRealContention) {
                injectedRealContention = true;
                // Simulate concurrent winner creating a real non-empty lock directory on disk
                await fsp.mkdir(lockPath);
                await fsp.writeFile(path.join(lockPath, 'owner'), 'winner-pid', 'utf8');
                return { ...st, mtimeMs: Date.now(), isSymbolicLink: () => false };
              }
              return st;
            },
          },
        }),
      (err) => err?.code === 'ELOCKED',
      'real-FS non-empty directory restore collision must not crash with raw EPERM/ENOTEMPTY',
    );
    const afterFiles = await fsp.readdir(tmpDir);
    assert.equal(afterFiles.some((f) => f.includes('.stale.')), false, 'real-FS restore collision must remove stale orphan dir');
    await fsp.rm(lockPath, { recursive: true, force: true });

    // 2b. tryReapStaleLockDir propagates non-ENOENT lstat EACCES instead of masking as ELOCKED
    const eaccesTarget = path.join(tmpDir, 'eacces.json');
    await fsp.mkdir(`${eaccesTarget}.lock`);
    await assert.rejects(
      () =>
        acquireDirLock(eaccesTarget, {
          retries: 1,
          minTimeoutMs: 5,
          maxTimeoutMs: 5,
          fsOps: {
            ...fsp,
            lstat: async (p) => {
              if (String(p).endsWith('.lock')) {
                throw Object.assign(new Error('permission denied'), { code: 'EACCES' });
              }
              return fsp.lstat(p);
            },
          },
        }),
      (err) => err?.code === 'EACCES',
    );
    await fsp.rm(`${eaccesTarget}.lock`, { recursive: true, force: true });

    // 2c. release() propagates rm failure after rename instead of silently leaving .rel.* orphan
    const relTarget = path.join(tmpDir, 'rel-fail.json');
    let failedRelPath = null;
    const relRelease = await acquireDirLock(relTarget, {
      fsOps: {
        ...fsp,
        rm: async (p, opts) => {
          if (String(p).includes('.rel.')) {
            failedRelPath = p;
            throw Object.assign(new Error('rm blocked'), { code: 'EPERM' });
          }
          return fsp.rm(p, opts);
        },
      },
    });
    await assert.rejects(() => relRelease(), (err) => err?.code === 'EPERM');
    if (failedRelPath) await fsp.rm(failedRelPath, { recursive: true, force: true });
  } finally {
    await fsp.rm(tmpDir, { recursive: true, force: true });
  }

  // 3. statusbar-service caps deferredAutoCompactSessions at MAX_SESSION_OVERRIDES (200) and respects maxSessions
  let checkedCount = 0;
  const svc = createStatusbarService({
    telemetryPort: {
      listSessions: async () => [],
      getSessionTelemetry: async (sid) => {
        checkedCount += 1;
        return {
          sessionId: sid,
          status: 'RUNNING',
          usedTokens: 250_000,
          maxContextTokens: 1_000_000,
          hasActiveSubagents: true,
        };
      },
      getQuotaSummary: async () => ({ available: false, groups: [] }),
    },
    compactionPort: { compactSession: async () => ({ accepted: true, method: 'rpc' }) },
    settingsPort: {
      read: async () => ({
        locale: 'ko',
        defaultCustomLimit: 200_000,
        autoCompact: true,
        autoCompactWhileRunning: 'resume',
        modelLimits: new Map(),
        sessions: new Map(),
      }),
      update: async () => ({}),
    },
  });
  for (let i = 0; i < 250; i += 1) {
    await svc.getSessionSnapshot(`sess-def-${i}`);
  }
  checkedCount = 0;
  const sweepFull = await svc.sweepActiveSessions({ maxSessions: 500 });
  assert.equal(sweepFull.checked, 200, 'deferredAutoCompactSessions must be capped at 200 entries even on primary getSessionSnapshot path');
  checkedCount = 0;
  const sweepRes = await svc.sweepActiveSessions({ maxSessions: 5 });
  assert.equal(sweepRes.checked, 5, 'sweepActiveSessions must enforce maxSessions cap on deferred set');
  assert.equal(checkedCount, 5);
  }),
);

test(
  'TC-HARDEN-06: CLI rejects unknown flags/leading-dash ids, pack-release requires integrity hash & truncates UTF-8 cleanly, compaction-adapter blocks unicode dashes, and UI a11y guards hold',
  veridgerCase('ANTIGRAVITY_STATUSBAR-TC-UNIT-0004', async () => {
  assert.throws(() => parseBuildArgs(['--bogus']), /Unknown flag/);
  assert.throws(() => parseBuildArgs(['extra-pos']), /Unexpected positional/);
  assert.throws(() => parsePackArgs(['--bogus']), /Unknown flag/);
  assert.throws(() => parsePackArgs(['extra-pos']), /Unexpected positional/);
  assert.throws(() => parseInstallArgs(['--bogus']), /Unknown flag/);
  assert.throws(() => parseInstallArgs(['extra-pos']), /Unexpected positional/);
  assert.throws(() => validateAddonId('-x'), /Addon id/);
  await assert.rejects(() => runAddonCli(['add', '--id', 'ok1', '--label', '-dash', '--command', '/plan']), /valid value/);
  await assert.rejects(() => buildStaticRenderer({ outDir: path.join(os.tmpdir(), 'definitely-missing-out-dir'), check: true }), /ERR_RENDERER_BUNDLE_MISSING/);

  // Unicode dashes blocked in compaction-adapter agentapi fallback
  let spawned = false;
  const adapter = createAntigravityCompactionAdapter({
    lsTransport: { callUnaryRpc: async () => { throw new Error('rpc down'); } },
    agentApiExePath: process.execPath,
    spawnFn: () => { spawned = true; throw new Error('must not spawn'); },
  });
  for (const dash of ['\u2010flag', '\u2011flag', '\u2012flag', '\u2013flag', '\u2014flag', '\u2015flag', '\u2212flag', '\uFE58flag', '\uFE63flag', '\uFF0Dflag']) {
    const res = await adapter.sendCommand('sess-1', dash);
    assert.equal(res.accepted, false);
    assert.equal(spawned, false);
  }

  // pack-release requires manifest.integrity.rendererBundleSha256
  const tmpRepo = await fsp.mkdtemp(path.join(os.tmpdir(), 'agy-harden-pack-'));
  try {
    await fsp.writeFile(path.join(tmpRepo, 'package.json'), '{"version":"1.0.0"}\n', 'utf8');
    await fsp.writeFile(path.join(tmpRepo, 'plugin.json'), '{"version":"1.0.0"}\n', 'utf8');
    await fsp.writeFile(
      path.join(tmpRepo, 'addon-manifest.v4.json'),
      JSON.stringify({
        schemaVersion: 4,
        pluginId: 'antigravity-statusbar',
        version: '1.0.0',
        entry: { rendererBundle: { rootDir: 'runtime/renderer', entryFile: 'index.js', format: 'cjs' } },
      }),
      'utf8',
    );
    await assert.rejects(
      () => packRelease({ repoRoot: tmpRepo, outDir: path.join(tmpRepo, 'dist'), check: true }),
      /ERR_RENDERER_BUNDLE_SHA256_MISMATCH/,
    );
    const tarGz = createDeterministicTarGz([{ relPath: `a/${'x'.repeat(110)}.txt`, data: Buffer.from('ok') }]);
    assert.ok(tarGz.length > 0);
  } finally {
    await fsp.rm(tmpRepo, { recursive: true, force: true });
  }

  // install-plugin writes runtime/renderer/* with 0o644 (where POSIX mode applies) & fully rolls back in-place EXDEV failure
  const tmpInst = await fsp.mkdtemp(path.join(os.tmpdir(), 'agy-harden-inst-'));
  try {
    const srcRepo = path.join(tmpInst, 'repo');
    const dstDir = path.join(tmpInst, 'dest');
    await fsp.mkdir(srcRepo, { recursive: true });
    await fsp.writeFile(path.join(srcRepo, 'plugin.json'), '{"version":"6.1.0"}\n', 'utf8');
    await fsp.writeFile(path.join(srcRepo, 'package.json'), '{"version":"6.1.0"}\n', 'utf8');
    await fsp.writeFile(path.join(srcRepo, 'addon-manifest.v4.json'), '{"version":"6.1.0"}\n', 'utf8');
    const observedBundleModes = [];
    const origWriteFile = fsp.writeFile;
    const origChmod = fsp.chmod;
    fsp.writeFile = async (targetPath, data, options) => {
      const normalized = String(targetPath).replace(/\\/g, '/');
      if (normalized.includes('/runtime/renderer/')) {
        observedBundleModes.push({ op: 'writeFile', file: path.basename(normalized), mode: options?.mode });
      }
      return origWriteFile.call(fsp, targetPath, data, options);
    };
    fsp.chmod = async (targetPath, mode) => {
      const normalized = String(targetPath).replace(/\\/g, '/');
      if (normalized.includes('/runtime/renderer/')) {
        observedBundleModes.push({ op: 'chmod', file: path.basename(normalized), mode });
      }
      return origChmod.call(fsp, targetPath, mode);
    };
    try {
      const res = await installPlugin({ repoRoot: srcRepo, destDir: dstDir });
      assert.equal(res.installed, true);
      const exdevDst = path.join(tmpInst, 'dest-exdev-mode');
      const resExdev = await installPlugin({
        repoRoot: srcRepo,
        destDir: exdevDst,
        renameFn: async () => {
          throw Object.assign(new Error('cross-device'), { code: 'EXDEV' });
        },
      });
      assert.equal(resExdev.mode, 'in-place-fallback');
    } finally {
      fsp.writeFile = origWriteFile;
      fsp.chmod = origChmod;
    }
    const writeEntries = observedBundleModes.filter((e) => e.op === 'writeFile');
    assert.ok(writeEntries.length >= 26, `expected >= 26 renderer bundle writes across atomic+fallback, got ${writeEntries.length}`);
    for (const entry of observedBundleModes) {
      assert.equal(entry.mode, 0o644, `install-plugin ${entry.op} for ${entry.file} must enforce mode 0o644`);
    }
    const renderedIndex = path.join(dstDir, 'runtime', 'renderer', 'index.js');
    const st = await fsp.stat(renderedIndex);
    // Also verify real POSIX mode bits when the filesystem honors group/other bits
    const probePath = path.join(tmpInst, 'mode-probe.txt');
    await fsp.writeFile(probePath, 'x', { mode: 0o600 });
    const probeSt = await fsp.stat(probePath);
    if ((probeSt.mode & 0o077) === 0) {
      assert.equal(st.mode & 0o777, 0o644, 'POSIX filesystem must write runtime/renderer/* with 0o644');
    }

    // Simulate EXDEV in-place-fallback mid-flight failure: legacy v3 manifest & old plugin.json must remain intact, new v4 manifest must be removed
    const rollbackDest = path.join(tmpInst, 'dest-rollback');
    await fsp.mkdir(path.join(rollbackDest, 'data'), { recursive: true });
    await fsp.mkdir(path.join(rollbackDest, 'runtime', 'renderer', 'index.js'), { recursive: true });
    await fsp.writeFile(path.join(rollbackDest, 'plugin.json'), '{"version":"6.0.1-OLD"}\n', 'utf8');
    await fsp.writeFile(path.join(rollbackDest, 'addon-manifest.v3.json'), '{"version":"3.0.0-OLD"}\n', 'utf8');
    await fsp.writeFile(path.join(rollbackDest, 'data', 'settings.json'), '{"locale":"ko"}\n', 'utf8');

    await assert.rejects(
      () =>
        installPlugin({
          repoRoot: srcRepo,
          destDir: rollbackDest,
          renameFn: async () => {
            throw Object.assign(new Error('cross-device'), { code: 'EXDEV' });
          },
        }),
      /Refusing to overwrite non-file renderer/,
    );
    assert.equal(await fsp.readFile(path.join(rollbackDest, 'plugin.json'), 'utf8'), '{"version":"6.0.1-OLD"}\n');
    assert.equal(await fsp.readFile(path.join(rollbackDest, 'addon-manifest.v3.json'), 'utf8'), '{"version":"3.0.0-OLD"}\n');
    assert.equal(await fsp.readFile(path.join(rollbackDest, 'data', 'settings.json'), 'utf8'), '{"locale":"ko"}\n');
    await assert.rejects(() => fsp.lstat(path.join(rollbackDest, 'addon-manifest.v4.json')), (e) => e?.code === 'ENOENT');
  } finally {
    await fsp.rm(tmpInst, { recursive: true, force: true });
  }

  // bar-view separators have aria-hidden="true", setReconnecting resets cache/model/compactBtn, values clamped to [0,100]
  const doc = makeMiniDoc();
  const i18n = createInlineI18n('ko');
  const bv = createBarView({ doc, i18n });
  const collectByClass = (root, cls, out = []) => {
    if (String(root.className || '').split(/\s+/).includes(cls)) out.push(root);
    for (const ch of root.childNodes || []) collectByClass(ch, cls, out);
    return out;
  };
  const seps = collectByClass(bv.barEl, 'agy-inline-sep');
  assert.equal(seps.length, 3);
  for (const s of seps) assert.equal(s.getAttribute('aria-hidden'), 'true');
  bv.renderSnapshot({
    snap: {
      usedTokens: 50000,
      effectiveLimit: 200000,
      usagePercent: 25,
      cacheHitPercent: 999,
      isSubagent: true,
      modelName: 'SubModel',
      compaction: { inProgress: false },
    },
    connected: true,
    configured: true,
    hasSession: true,
  });
  assert.equal(bv.barEl.childNodes[0].childNodes.some((n) => String(n.textContent || '').includes('100%')), true);
  bv.setReconnecting();
  assert.equal(bv.compactBtn.disabled, true);
  assert.equal(bv.modelEl.style.display, 'none');
  assert.equal(bv.barEl.childNodes[0].childNodes.some((n) => String(n.textContent || '').includes('100%')), false);

  // surface-views role=group labels are distinct and localized, and priority-sep separators carry aria-hidden="true"
  const sv = createSurfaceViews({ doc, i18n });
  const mount = makeMiniEl('div');
  const pop = sv.mountQuickPopover(mount, { handlers: {} });
  pop.update({ snap: null, scope: 'session', popupTab: 'settings', autoCompact: true, autoCompactWhileRunning: 'resume' });
  const findById = (root, id) => {
    if (root.getAttribute('data-ag-node-id') === id) return root;
    for (const ch of root.childNodes || []) {
      const f = findById(ch, id);
      if (f) return f;
    }
    return null;
  };
  const scopeEl = findById(mount, 'ctx-scope-select');
  const modeEl = findById(mount, 'set-autocompact-mode');
  assert.ok(scopeEl, 'ctx-scope-select must exist via data-ag-node-id');
  assert.ok(modeEl, 'set-autocompact-mode must exist via data-ag-node-id');
  assert.notEqual(scopeEl.getAttribute('aria-label'), modeEl.getAttribute('aria-label'));
  pop.dispose();

  const setMount = makeMiniEl('div');
  const setCanvas = sv.mountSettingsCanvas(setMount, { handlers: {} });
  setCanvas.update({ snap: null, modelLimits: [] });
  const prioSeps = collectByClass(setMount, 'agy-priority-sep');
  assert.equal(prioSeps.length, 3);
  for (const s of prioSeps) assert.equal(s.getAttribute('aria-hidden'), 'true');
  setCanvas.dispose();

  // src/ui/index.html spellcheck="false" and progressbar aria-label
  const html = await fsp.readFile(path.join(REPO_ROOT, 'src', 'ui', 'index.html'), 'utf8');
  assert.match(html, /id="limit-custom-input"[^>]*spellcheck="false"/);
  assert.match(html, /<div[^>]*id="context-progress"[^>]*>/);
  const progressTag = html.match(/<div[^>]*id="context-progress"[^>]*>/)?.[0] || '';
  assert.match(progressTag, /aria-label="[^"]+"/);
  assert.match(progressTag, /role="progressbar"/);

  // Public repository sources, tests, and docs contain zero internal audit/vulnerability IDs
  const auditIdRe = new RegExp(
    '(?<!TC-)\\b(?:' +
      ['I', '-0\\d+'].join('') +
      '|' +
      ['SE', 'C-\\d+'].join('') +
      '|' +
      ['W', '\\d+-\\d+'].join('') +
      '|' +
      ['CW', 'E-\\d+'].join('') +
      '|' +
      ['AUD-', '[A-Z0-9-]+'].join('') +
      '|' +
      ['R', '\\d+-F\\d+'].join('') +
      '|' +
      ['N', 'B\\d+'].join('') +
      '|' +
      ['IS', 'S-\\d+'].join('') +
      '|' +
      ['D', '-\\d{4}'].join('') +
      '|' +
      ['Wa', 've\\s+\\d+'].join('') +
      '|' +
      ['Ru', 'le\\s+\\d+'].join('') +
      '|' +
      ['F', '(?:[1-9]|1\\d|20)'].join('') +
      ')\\b',
  );
  const hostMarkerNeedle = ['data', 'addon', 'host', ''].join('-');
  const walkFiles = async (dir, includeMd = false) => {
    const out = [];
    for (const ent of await fsp.readdir(dir, { withFileTypes: true })) {
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) out.push(...(await walkFiles(full, includeMd)));
      else if (includeMd ? /\.(?:mjs|js|cjs|md)$/.test(ent.name) : /\.(?:mjs|js|cjs)$/.test(ent.name)) out.push(full);
    }
    return out;
  };
  for (const relDir of ['src', 'scripts', 'sidecars', 'test', 'docs']) {
    for (const file of await walkFiles(path.join(REPO_ROOT, relDir), relDir === 'docs')) {
      const text = await fsp.readFile(file, 'utf8');
      assert.equal(auditIdRe.test(text), false, `Internal audit ID found in public file: ${path.relative(REPO_ROOT, file)}`);
      const relNorm = path.relative(REPO_ROOT, file).replace(/\\/g, '/');
      if (relDir !== 'docs' && relNorm !== 'test/static/boundary.test.mjs') {
        assert.equal(text.includes(hostMarkerNeedle), false, `Host-internal DOM marker found in ${relNorm}`);
      }
    }
  }

  // RELEASE_NOTES.md must contain exactly 2 headings (EN + KO) per version with zero duplicate sections
  const relNotesText = await fsp.readFile(path.join(REPO_ROOT, 'RELEASE_NOTES.md'), 'utf8');
  const versionCounts = new Map();
  for (const m of relNotesText.matchAll(/^# (v\d+\.\d+\.\d+)\b/gm)) {
    versionCounts.set(m[1], (versionCounts.get(m[1]) || 0) + 1);
  }
  assert.ok(versionCounts.size > 0, 'RELEASE_NOTES.md must contain version headings');
  for (const [ver, count] of versionCounts.entries()) {
    assert.equal(count, 2, `RELEASE_NOTES.md version ${ver} must appear exactly twice (EN + KO), found ${count}`);
  }

  // package.json includes prepack and registers every test/**/*.test.mjs in scripts.test AND in the 6 split test:* scripts
  const pkgJson = JSON.parse(await fsp.readFile(path.join(REPO_ROOT, 'package.json'), 'utf8'));
  assert.equal(typeof pkgJson.scripts?.prepack, 'string');
  assert.ok(pkgJson.scripts.prepack.includes('build-renderer.mjs'));
  const allTestFiles = (await walkFiles(path.join(REPO_ROOT, 'test')))
    .filter((f) => f.endsWith('.test.mjs'))
    .map((f) => path.relative(REPO_ROOT, f).replace(/\\/g, '/'));
  const splitCombined = ['test:static', 'test:unit', 'test:integration', 'test:security', 'test:ui', 'test:e2e']
    .map((k) => String(pkgJson.scripts?.[k] || ''))
    .join(' ');
  for (const relTest of allTestFiles) {
    assert.ok(
      String(pkgJson.scripts?.test || '').includes(relTest),
      `package.json scripts.test is missing ${relTest}`,
    );
    assert.ok(
      splitCombined.includes(relTest),
      `package.json split test:* scripts are missing ${relTest}`,
    );
  }
  }),
);

test(
  'TC-HARDEN-07: shared-world prototype pollution guard, autoResumeCircuit enforcement, degraded host checkpoint preservation, stale snapshot isolation, lifecycle abort cleanup, api-client edge cases, and native realpathSync',
  veridgerCase('ANTIGRAVITY_STATUSBAR-TC-UNIT-0002', async () => {
    // 1. Shared-world Object.prototype pollution must not downgrade broker auth or flip addon enabled state
    const configuredCalls = [];
    Object.defineProperty(Object.prototype, 'token', {
      value: 'polluted-token-1234567890123456',
      configurable: true,
      writable: true,
      enumerable: true,
    });
    Object.defineProperty(Object.prototype, 'enabled', {
      value: false,
      configurable: true,
      writable: true,
      enumerable: true,
    });
    try {
      const doc = makeMiniDoc();
      const box = makeMiniEl('div');
      box.setAttribute('data-testid', 'agent-input-box');
      doc.body.appendChild(box);
      const fakeApi = {
        configure(cfg) {
          configuredCalls.push({ ...cfg });
          return true;
        },
        clearConnection() { return false; },
        isConfigured: () => configuredCalls.length > 0,
        isConnected: () => true,
        abortAll() {},
        post: async () => ({}),
      };
      const boot = startAddonStatusbar({
        hostPort: {
          surface: 'desktop',
          capabilities: { hasLocalLoopback: true, hasSettingsBridge: true },
          injectStyle() {},
          removeStyle() {},
          mountSlot: () => makeMiniEl('div'),
          unmountSlot() {},
          onDispose() {},
          netFetch: async () => ({ ok: true, status: 200, bodyText: '{}' }),
          getSettings: () => ({
            status: 'ok',
            data: { mode: 'active', baseUrl: 'http://127.0.0.1:41234', instanceId: 'sb-1-aabbccdd' },
          }),
        },
        api: fakeApi,
        i18n: createInlineI18n('ko'),
        addons: createAddonRegistry({ api: fakeApi }),
        createBarViewFn: createBarView,
        createSurfaceViewsFn: createSurfaceViews,
        createBarControllerFn: createBarController,
        doc,
        win: { setTimeout, clearTimeout, setInterval, clearInterval },
        cssText: '',
        pollConfig: { normalPollMs: 60_000, quotaPollMs: 60_000 },
      });
      boot.dispose();
      assert.ok(configuredCalls.length >= 1);
      assert.equal(configuredCalls[0].authMode, 'broker');
      assert.equal(configuredCalls[0].token, null);

      const reg = createAddonRegistry({ api: fakeApi });
      reg.applyPersistedSettings({ customButtons: [{ id: 'plan', label: 'Plan', command: '/plan' }] });
      assert.equal(reg.list()[0].enabled, true);
    } finally {
      delete Object.prototype.token;
      delete Object.prototype.enabled;
    }

    // 2. autoResumeCircuit blocks consecutive dispatches beyond MAX_CONSECUTIVE_AUTO_RESUMES=3 inside 600s window
    let nowMs = 1_000_000;
    let step = 10;
    let compactedStep = null;
    let usedTokens = 100_000;
    let status = 'RUNNING';
    let resumeCount = 0;
    const svcCircuit = createStatusbarService({
      clock: () => nowMs,
      compactCooldownMs: 1_000,
      telemetryPort: {
        listSessions: async () => [],
        getSessionTelemetry: async (sid) => ({
          sessionId: sid,
          status,
          stepCount: step,
          usedTokens,
          maxContextTokens: 1_000_000,
          lastCompactedStep: compactedStep,
          lastCompactCommandCompletedStep: compactedStep,
          tailStepsInspected: true,
        }),
        getQuotaSummary: async () => ({ available: false, groups: [] }),
      },
      compactionPort: {
        compactSession: async () => ({ accepted: true, method: 'rpc' }),
        sendCommand: async () => {
          resumeCount += 1;
          return { accepted: true };
        },
      },
      settingsPort: {
        read: async () => ({
          locale: 'ko',
          defaultCustomLimit: 80_000,
          autoCompact: true,
          autoCompactWhileRunning: 'resume',
          modelLimits: new Map(),
          sessions: new Map(),
        }),
        update: async () => ({}),
      },
    });
    for (let round = 0; round < 6; round += 1) {
      status = 'RUNNING';
      usedTokens = 100_000;
      step += 5;
      nowMs += 5_000;
      await svcCircuit.getSessionSnapshot('sess-circ');
      status = 'IDLE';
      usedTokens = 20_000;
      step += 2;
      compactedStep = step - 1;
      nowMs += 2_000;
      await svcCircuit.getSessionSnapshot('sess-circ');
    }
    assert.equal(resumeCount, 3, 'autoResumeCircuit must block auto-resume after 3 consecutive dispatches within window');

    // 2b. autoResumeCircuit enforces MAX_SESSION_OVERRIDES (200) LRU eviction within the same 600s window
    for (let i = 1; i <= 200; i += 1) {
      const otherSid = `sess-evict-${i}`;
      status = 'RUNNING';
      usedTokens = 100_000;
      step += 5;
      nowMs += 1_000;
      await svcCircuit.getSessionSnapshot(otherSid);
      status = 'IDLE';
      usedTokens = 20_000;
      step += 2;
      compactedStep = step - 1;
      nowMs += 500;
      await svcCircuit.getSessionSnapshot(otherSid);
    }
    const countBeforeReallow = resumeCount;
    status = 'RUNNING';
    usedTokens = 100_000;
    step += 5;
    nowMs += 1_000;
    await svcCircuit.getSessionSnapshot('sess-circ');
    status = 'IDLE';
    usedTokens = 20_000;
    step += 2;
    compactedStep = step - 1;
    nowMs += 500;
    await svcCircuit.getSessionSnapshot('sess-circ');
    assert.equal(
      resumeCount,
      countBeforeReallow + 1,
      'autoResumeCircuit must evict oldest session after 200 distinct sessions so memory stays bounded',
    );

    // 3. Degraded poll (tailStepsInspected:false + lastCompactedTrigger:'host') must NOT destroy pendingAutoResume
    let degNow = 2_000_000;
    let degTel = {
      sessionId: 'sess-deg',
      status: 'RUNNING',
      stepCount: 26_470,
      usedTokens: 120_000,
      maxContextTokens: 1_000_000,
      lastCompactedStep: 20_000,
      lastCompactCommandCompletedStep: 20_000,
      lastCompactedTrigger: 'command',
      tailStepsInspected: true,
    };
    let degResumes = 0;
    const svcDeg = createStatusbarService({
      clock: () => degNow,
      telemetryPort: {
        listSessions: async () => [],
        getSessionTelemetry: async () => ({ ...degTel }),
        getQuotaSummary: async () => ({ available: false, groups: [] }),
      },
      compactionPort: {
        compactSession: async () => ({ accepted: true, method: 'rpc' }),
        sendCommand: async () => {
          degResumes += 1;
          return { accepted: true };
        },
      },
      settingsPort: {
        read: async () => ({
          locale: 'ko',
          defaultCustomLimit: 100_000,
          autoCompact: true,
          autoCompactWhileRunning: 'resume',
          modelLimits: new Map(),
          sessions: new Map(),
        }),
        update: async () => ({}),
      },
    });
    await svcDeg.getSessionSnapshot('sess-deg');
    degNow += 2_000;
    degTel = {
      ...degTel,
      stepCount: 26_475,
      usedTokens: 110_000,
      lastCompactedStep: 26_473,
      lastCompactedTrigger: 'host',
      tailStepsInspected: false,
    };
    const hostDegSnap = await svcDeg.getSessionSnapshot('sess-deg');
    assert.notEqual(hostDegSnap.compaction.status, 'completed');
    degNow += 2_000;
    degTel = {
      ...degTel,
      status: 'IDLE',
      stepCount: 26_485,
      usedTokens: 30_000,
      lastCompactedStep: 26_484,
      lastCompactCommandCompletedStep: 26_484,
      lastCompactedTrigger: 'command',
      tailStepsInspected: true,
    };
    const afterCmdSnap = await svcDeg.getSessionSnapshot('sess-deg');
    assert.equal(afterCmdSnap.autoResumeTriggered, true);
    assert.equal(degResumes, 1);

    // 4. Stale out-of-order snapshot must NOT mutate active compaction lock
    let resolveFirstTel;
    let telCall = 0;
    const svcStale = createStatusbarService({
      telemetryPort: {
        listSessions: async () => [],
        getSessionTelemetry: async (sid) => {
          telCall += 1;
          if (telCall === 1) {
            return { sessionId: sid, status: 'IDLE', stepCount: 10, usedTokens: 50_000, maxContextTokens: 1_000_000 };
          }
          if (telCall === 2) {
            return new Promise((resolve) => {
              resolveFirstTel = () =>
                resolve({
                  sessionId: sid,
                  status: 'IDLE',
                  stepCount: 11,
                  usedTokens: 50_000,
                  maxContextTokens: 1_000_000,
                  lastErrorStep: 11,
                  lastErrorMessage: 'stale error',
                });
            });
          }
          return { sessionId: sid, status: 'RUNNING', stepCount: 12, usedTokens: 50_000, maxContextTokens: 1_000_000 };
        },
        getQuotaSummary: async () => ({ available: false, groups: [] }),
      },
      compactionPort: { compactSession: async () => ({ accepted: true, method: 'rpc' }) },
      settingsPort: {
        read: async () => ({
          locale: 'ko',
          defaultCustomLimit: null,
          autoCompact: true,
          autoCompactWhileRunning: 'resume',
          modelLimits: new Map(),
          sessions: new Map(),
        }),
        update: async () => ({}),
      },
    });
    await svcStale.requestCompaction('sess-stale');
    const pStale1 = svcStale.getSessionSnapshot('sess-stale');
    const pFresh2 = await svcStale.getSessionSnapshot('sess-stale');
    assert.equal(pFresh2.compaction.inProgress, true);
    resolveFirstTel();
    await pStale1;
    const pAfter3 = await svcStale.getSessionSnapshot('sess-stale');
    assert.equal(pAfter3.compaction.inProgress, true, 'stale response must not clear active compaction lock');

    // 5. startStandbyStatusbar pre-aborted handle contract & late abort cleanup
    const abPre = new AbortController();
    abPre.abort();
    const preStandby = startStandbyStatusbar({
      hostPort: { surface: 'desktop', lifecycleSignal: abPre.signal, injectStyle() {}, removeStyle() {}, mountSlot: () => null, unmountSlot() {}, onDispose() {} },
      i18n: createInlineI18n('ko'),
      doc: makeMiniDoc(),
      win: {},
      cssText: '',
    });
    assert.equal(typeof preStandby.mountIfFound, 'function');
    assert.equal(preStandby.mountIfFound(), false);

    const abLate = new AbortController();
    let unmounted = 0;
    let removedStyle = 0;
    let unsubI18n = 0;
    startStandbyStatusbar({
      hostPort: {
        surface: 'desktop',
        lifecycleSignal: abLate.signal,
        hostI18n: { onDidChange: () => ({ dispose() { unsubI18n += 1; } }) },
        injectStyle() {},
        removeStyle() { removedStyle += 1; },
        mountSlot: () => makeMiniEl('div'),
        unmountSlot() { unmounted += 1; },
        onDispose() {},
      },
      i18n: createInlineI18n('ko'),
      doc: makeMiniDoc(),
      win: {},
      cssText: '',
    });
    abLate.abort();
    assert.equal(unmounted, 1);
    assert.equal(removedStyle, 1);
    assert.equal(unsubI18n, 1);

    // 6. api-client non-object 200 has no self-wrapping cause, rejects status:NaN, and handles 204
    const apiArr = createSidecarApiClient({
      netFetchImpl: async () => ({ ok: true, status: 200, bodyText: '[]' }),
    });
    apiArr.configure({ baseUrl: 'http://127.0.0.1:41000', token: null, authMode: 'broker' });
    await assert.rejects(
      () => apiArr.post('/api/x', {}),
      (err) => err?.code === 'ERR_INVALID_JSON_RESPONSE' && err?.cause === undefined,
    );
    const apiNan = createSidecarApiClient({
      netFetchImpl: async () => ({ ok: true, status: Number.NaN, bodyText: '{"ok":true}' }),
    });
    apiNan.configure({ baseUrl: 'http://127.0.0.1:41000', token: null, authMode: 'broker' });
    await assert.rejects(() => apiNan.post('/api/x', {}));
    assert.equal(apiNan.isConnected(), false);
    const api204 = createSidecarApiClient({
      fetchImpl: async () => ({ ok: true, status: 204, json: async () => { throw new Error('no json'); } }),
    });
    api204.configure({ baseUrl: 'http://127.0.0.1:41000', token: 'abcdefghijklmnop', authMode: 'token' });
    assert.deepEqual(await api204.post('/api/x', {}), {});

    // 7. isCliEntrypoint prefers realpathSync.native when present & formatTokenCount rejects negatives
    let usedNative = false;
    const fakeRealpath = (p) => p;
    fakeRealpath.native = () => {
      usedNative = true;
      return '/canonical/entry.mjs';
    };
    assert.equal(isCliEntrypoint('/short/entry.mjs', '/long/entry.mjs', { realpathSync: fakeRealpath }), true);
    assert.equal(usedNative, true);
    assert.equal(formatTokenCount(-5), '--');
  }),
);

test(
  'TC-HARDEN-08: deployed CJS bundle abort, 2-arg broker removeItem, AbortError mismatch guard, null-proto dispose, primordial hardening, telemetry/service/lock/lease/UI regressions',
  veridgerCase('ANTIGRAVITY_STATUSBAR-TC-UNIT-0003', async () => {
  // 1. Deployed CJS runtime/renderer/bootstrap.js handles pre-aborted & mid-init abort without ReferenceError
  const bundleTmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'agy-cjs-boot-'));
  try {
    const files = renderAddonRendererBundleFiles();
    for (const [k, v] of files.entries()) {
      await fsp.writeFile(path.join(bundleTmp, k), v, 'utf8');
    }
    const req = createRequire(path.join(bundleTmp, 'index.js'));
    const { startAddonStatusbar: cjsStart } = req('./bootstrap.js');
    const preAb = new AbortController();
    preAb.abort();
    const hPre = cjsStart({
      hostPort: {
        surface: 'desktop',
        lifecycleSignal: preAb.signal,
        injectStyle() {},
        removeStyle() {},
        mountSlot: () => makeMiniEl('div'),
        unmountSlot() {},
        onDispose() {},
      },
      api: { post: async () => ({}), isConfigured: () => false, isConnected: () => false, abortAll() {} },
      i18n: createInlineI18n('ko'),
      addons: createAddonRegistry({ api: { post: async () => ({}) } }),
      createBarViewFn: createBarView,
      createSurfaceViewsFn: createSurfaceViews,
      createBarControllerFn: createBarController,
      doc: makeMiniDoc(),
      win: { setTimeout, clearTimeout, setInterval, clearInterval },
      cssText: '',
    });
    assert.equal(typeof hPre.dispose, 'function');

    const midAb = new AbortController();
    let midRemoveCalls = 0;
    const hMid = cjsStart({
      hostPort: {
        surface: 'desktop',
        lifecycleSignal: midAb.signal,
        injectStyle() {},
        removeStyle() { midRemoveCalls += 1; },
        mountSlot: () => makeMiniEl('div'),
        unmountSlot() {},
        onDispose() { midAb.abort(); },
      },
      api: { post: async () => ({}), isConfigured: () => false, isConnected: () => false, abortAll() {} },
      i18n: createInlineI18n('ko'),
      addons: createAddonRegistry({ api: { post: async () => ({}) } }),
      createBarViewFn: createBarView,
      createSurfaceViewsFn: createSurfaceViews,
      createBarControllerFn: createBarController,
      doc: makeMiniDoc(),
      win: { setTimeout, clearTimeout, setInterval, clearInterval },
      cssText: '',
    });
    assert.equal(typeof hMid.dispose, 'function');
    assert.equal(midRemoveCalls, 1);
  } finally {
    await fsp.rm(bundleTmp, { recursive: true, force: true });
  }

  // 2. host.statusbar broker.removeItem 2-arg contract + AbortError mismatch guard + null-proto dispose isolation
  let capturedBroker = null;
  let allocCalls = 0;
  let abortAllCalled = 0;
  let destroyCalled = 0;
  let unmountCalled = 0;
  let removeStyleCalled = 0;
  let capturedErrCb = null;
  const addonsReg = createAddonRegistry({ api: { post: async () => ({}) } });
  const bootSvc = startAddonStatusbar({
    hostPort: {
      surface: 'desktop',
      capabilities: { hasLocalLoopback: true, hasSettingsBridge: true },
      injectStyle() {},
      removeStyle() { removeStyleCalled += 1; },
      mountSlot: () => makeMiniEl('div'),
      unmountSlot() { unmountCalled += 1; },
      onDispose() {},
      services: {
        provide(_id, svc) {
          capturedBroker = svc;
          return () => { throw Object.create(null); };
        },
      },
      netFetch: async () => ({ ok: true, status: 200, bodyText: '{}' }),
      getSettings: () => ({ status: 'ok', data: { mode: 'active', baseUrl: 'http://127.0.0.1:18910', instanceId: 'sb-1-11223344' } }),
      resolvePort: async () => ({ ok: true, origin: 'http://127.0.0.1:18911' }),
      allocatePort: async () => { allocCalls += 1; return { ok: true, origin: 'http://127.0.0.1:18912' }; },
    },
    api: {
      configure() { return true; },
      clearConnection() { return false; },
      isConfigured: () => true,
      isConnected: () => true,
      abortAll() { abortAllCalled += 1; },
      post: async (pathname) => {
        if (pathname === '/api/sessions' || pathname === '/api/quota') {
          throw Object.assign(new Error('aborted'), { name: 'AbortError' });
        }
        return {};
      },
    },
    i18n: createInlineI18n('ko'),
    addons: addonsReg,
    createBarViewFn: createBarView,
    createSurfaceViewsFn: createSurfaceViews,
    createBarControllerFn: ({ onSidecarRequestError }) => {
      capturedErrCb = onSidecarRequestError;
      return {
        setTheme() {},
        setBridgeError() {},
        resetConnectionState() {},
        refreshSnapshot: async () => {},
        render() {},
        destroy() { destroyCalled += 1; },
      };
    },
    doc: makeMiniDoc(),
    win: { setTimeout, clearTimeout, setInterval, clearInterval },
    cssText: '',
    pollConfig: { normalPollMs: 60_000, quotaPollMs: 60_000, leaseRotateCooldownMs: 5, leaseRebindWaitMs: 5 },
  });
  try {
    assert.ok(capturedBroker);
    capturedBroker.registerItem({ pluginId: 'peer-a', id: 'btn-1', label: 'Peer', onClick() {} });
    const countDelegated = () => {
      const d = addonsReg.getSortedDelegatedItems();
      return (d?.left?.length || 0) + (d?.right?.length || 0);
    };
    assert.equal(countDelegated(), 1);
    assert.equal(capturedBroker.removeItem('peer-a', 'btn-1'), true);
    assert.equal(countDelegated(), 0);
    // AbortError during mismatch must NOT trigger forceRotate
    const abortErr = Object.assign(new Error('aborted'), { name: 'AbortError' });
    capturedErrCb(abortErr);
    await new Promise((r) => setTimeout(r, 30));
    assert.equal(allocCalls, 0);
  } finally {
    // dispose() must survive null-prototype throw from a tracked disposer
    bootSvc.dispose();
  }
  assert.equal(abortAllCalled, 1);
  assert.equal(destroyCalled, 1);
  assert.equal(unmountCalled, 1);
  assert.equal(removeStyleCalled, 1);

  // 3. Shared-world prototype pollution across api-client, addon-host-adapter, bar-controller, surface-views
  const origTrim = String.prototype.trim;
  Object.defineProperty(Object.prototype, 'json', { value: async () => ({ forged: true }), configurable: true, writable: true });
  Object.defineProperty(Object.prototype, 'aborted', { value: true, configurable: true, writable: true });
  Object.defineProperty(Object.prototype, 'settingsBridge', { value: { getSnapshot: () => ({ status: 'ok', data: { baseUrl: 'http://127.0.0.1:19999' } }) }, configurable: true, writable: true });
  Object.defineProperty(Object.prototype, 'softLimitExceeded', { value: true, configurable: true, writable: true });
  Object.defineProperty(Object.prototype, 'badgeVariant', { value: 'danger agy-hidden', configurable: true, writable: true });
  try {
    const client = createSidecarApiClient({
      netFetchImpl: async () => ({ ok: true, status: 200, bodyText: '{"real":true}' }),
    });
    client.configure({ baseUrl: 'http://127.0.0.1:41000', authMode: 'broker' });
    const res = await client.post('/api/settings/get', {});
    assert.deepEqual(res, { real: true });

    const hpClean = createAddonHostAdapter({
      apiVersion: 3,
      env: { surface: 'desktop', capabilities: { hasLocalLoopback: true } },
      ui: { mountCanvas() {}, injectStyle() {}, removeStyle() {} },
      lifecycle: { onDispose() {} },
    });
    assert.equal(hpClean.getSettings, undefined);

    // surface-views ignores prototype softLimitExceeded & allowlists badgeVariant & guards NaN/Infinity + 80% warn + IME dispose reset
    const sv = createSurfaceViews({ doc: makeMiniDoc(), i18n: createInlineI18n('ko') });
    const mPop = makeMiniEl('div');
    let enterSubmits = 0;
    const pop = sv.mountQuickPopover(mPop, {
      handlers: { onApplyLimit() { enterSubmits += 1; } },
    });
    pop.update({
      snap: { usedTokens: 78_000, effectiveLimit: 100_000, usagePercent: 78, exceededSoftLimit: false, thresholdLevel: 'normal' },
      scope: 'session',
      updateInfo: { visible: true, badgeText: 'v6.1.0', summaryText: 'ok' },
    });
    const meterFill = pop.rootEl.childNodes[1].childNodes[0].childNodes[2].childNodes[0];
    assert.equal(meterFill.className, 'agy-meter-fill', '78% normal must not show warn (80% threshold) or prototype danger');
    const badgeEl = pop.getElementById('set-update-badge');
    assert.equal(badgeEl.className, 'agy-pill');
    // IME mid-composition dispose() must reset state so reopened popover accepts Enter
    const inp1 = pop.getElementById('ctx-custom-input');
    inp1.dispatchEvent({ type: 'compositionstart', isTrusted: true });
    pop.dispose();
    const pop2 = sv.mountQuickPopover(mPop, {
      handlers: { onApplyLimit() { enterSubmits += 1; } },
    });
    const inp2 = pop2.getElementById('ctx-custom-input');
    inp2.dispatchEvent({ type: 'keydown', key: 'Enter', keyCode: 13, isComposing: false, isTrusted: true });
    assert.equal(enterSubmits, 1);
    pop2.dispose();

    const mSet = makeMiniEl('div');
    const setV = sv.mountSettingsCanvas(mSet, { handlers: {} });
    setV.update({
      sessionOverrideLimit: Number.NaN,
      defaultCustomLimit: Number.POSITIVE_INFINITY,
      modelLimits: [{ model: 'BadInf', limit: Number.POSITIVE_INFINITY }, { model: 'BadNaN', limit: Number.NaN }, { model: 'BadNeg', limit: -500 }],
    });
    assert.equal(setV.getElementById('gm-override-sec').hidden, true);
    assert.equal(setV.getElementById('gm-models-list').childNodes.length, 0);
    setV.dispose();
  } finally {
    String.prototype.trim = origTrim;
    delete Object.prototype.json;
    delete Object.prototype.aborted;
    delete Object.prototype.settingsBridge;
    delete Object.prototype.softLimitExceeded;
    delete Object.prototype.badgeVariant;
  }

  // 4. bar-controller formatSafeErr hostile Proxy + importSettings vs toggleAutoCompact epoch guard
  let rejectToggle;
  const barViewMock = createBarView({ doc: makeMiniDoc(), i18n: createInlineI18n('ko') });
  const shRace = { autoCompactEnabled: false, autoCompactWhileRunning: 'resume', defaultCustomLimit: null, modelLimits: [], sessionLimits: new Map(), quotaState: null, fallbackSessionId: '' };
  let postCallIdx = 0;
  const ctrlRace = createBarController({
    api: {
      isConfigured: () => true,
      isConnected: () => true,
      post: async (p) => {
        if (p === '/api/settings/update') {
          postCallIdx += 1;
          if (postCallIdx === 1) {
            return new Promise((_res, rej) => { rejectToggle = rej; });
          }
          return { autoCompact: true };
        }
        return {};
      },
    },
    i18n: createInlineI18n('ko'),
    addons: createAddonRegistry({ api: { post: async () => ({}) } }),
    barView: barViewMock,
    surfaceViews: createSurfaceViews({ doc: makeMiniDoc(), i18n: createInlineI18n('ko') }),
    hostPort: {
      surface: 'desktop',
      capabilities: { hasLocalLoopback: true },
      checkForUpdate: async () => {
        throw new Proxy({}, { get() { throw new Error('hostile-getter-boom'); } });
      },
      importText: async () => ({ cancelled: false, content: JSON.stringify({ autoCompact: true }) }),
      showToast() {},
    },
    sharedState: shRace,
  });
  await ctrlRace.checkUpdates({ notify: true });
  ctrlRace.destroy();

  // 5. telemetry-mapper: isAutoResumePromptText, sliding-window trigger retention, cross-step trigger isolation, out-of-order fetchTrajectories
  assert.equal(isAutoResumePromptText(buildAutoResumePrompt('ko')), true);
  assert.equal(isAutoResumePromptText(buildAutoResumePrompt('en')), true);
  assert.equal(isAutoResumePromptText('normal user prompt'), false);

  const mappedKeep = mapSessionTelemetry({
    conversationId: 'sess-t1',
    summary: { status: 'IDLE', stepCount: 100 },
    stepsPayload: {
      steps: [
        { type: 'CORTEX_STEP_TYPE_USER_INPUT', userInput: { userResponse: buildAutoResumePrompt('ko') } },
        { type: 'CORTEX_STEP_TYPE_CHECKPOINT', checkpoint: { modelUsage: { inputTokens: 1000, outputTokens: 100 } } },
      ],
      totalStepCount: 100,
    },
    knownCheckpoint: { lastCompletedStep: 50, lastCompletedTrigger: 'command', lastCommandCompletedStep: 50 },
  });
  assert.equal(mappedKeep.lastNonCompactUserInputStep, null, 'auto-resume prompt must not count as manual user input');
  assert.equal(mappedKeep.lastCompactedTrigger, 'command', 'confirmed trigger must not downgrade to unknown');

  let resolveTraj1;
  let trajCalls = 0;
  const telAdapter = createAntigravityTelemetryAdapter(
    {
      getTailGeneratorMetadata: async () => null,
      readFirstStreamFrame: async () => null,
      callUnaryRpc: async (method) => {
        if (method === 'GetAllCascadeTrajectories') {
          trajCalls += 1;
          if (trajCalls === 1) {
            return new Promise((resolve) => {
              resolveTraj1 = () => resolve({ trajectorySummaries: { stale: { status: 'IDLE', stepCount: 1 } } });
            });
          }
          return { trajectorySummaries: { fresh: { status: 'IDLE', stepCount: 2 } } };
        }
        return {};
      },
    },
    { clock: () => 50_000, trajectoriesCacheTtlMs: 10_000 },
  );
  const pTraj1 = telAdapter.listSessions();
  const pTraj2 = telAdapter.getSessionTelemetry('fresh', { includeTailSteps: true });
  await pTraj2;
  resolveTraj1();
  await pTraj1;
  const cachedAfterStale = await telAdapter.listSessions();
  assert.equal(cachedAfterStale[0].sessionId, 'fresh', 'stale trajectories response must not overwrite fresher cache');

  // 6. port-lease-reader fingerprint includes ino + ctimeMs so same-mtimeMs same-size rotation is detected
  const leaseTmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'agy-lease-fp-'));
  try {
    const leaseDir = path.join(leaseTmp, 'port-leases');
    await fsp.mkdir(leaseDir, { recursive: true });
    const leasePath = path.join(leaseDir, 'antigravity-statusbar.json');
    const fixedTime = new Date('2026-12-28T00:00:00.000Z');
    await writeFileAtomic(leasePath, '{"leaseId":"lease001","port":18910}\n', { encoding: 'utf8', mode: 0o600 });
    await fsp.utimes(leasePath, fixedTime, fixedTime);
    const fp1 = statHostPortLeaseFingerprint({ hostDataDir: leaseTmp, pluginId: 'antigravity-statusbar' });
    await writeFileAtomic(leasePath, '{"leaseId":"lease002","port":18910}\n', { encoding: 'utf8', mode: 0o600 });
    await fsp.utimes(leasePath, fixedTime, fixedTime);
    const fp2 = statHostPortLeaseFingerprint({ hostDataDir: leaseTmp, pluginId: 'antigravity-statusbar' });
    assert.ok(fp1 && fp2 && fp1 !== fp2, 'same-mtimeMs same-size atomic replacement must change fingerprint via ino/ctimeMs');
  } finally {
    await fsp.rm(leaseTmp, { recursive: true, force: true });
  }

  // 7. Standalone src/ui/app.js: saved limit persists in inputs, compaction failed updates status, cross-session compact Set
  const uiNodes = new Map();
  const mkUiNode = (id, tag = 'div') => {
    const n = makeMiniEl(tag);
    n.id = id;
    n.classList = {
      _set: new Set(),
      add(c) { this._set.add(c); },
      remove(c) { this._set.delete(c); },
      toggle(c, force) { if (force === undefined ? !this._set.has(c) : force) this._set.add(c); else this._set.delete(c); },
      contains(c) { return this._set.has(c); },
    };
    n.options = [{ textContent: 'This session', value: 'session' }, { textContent: 'Default', value: 'default' }];
    n.click = () => n.dispatchEvent({ type: 'click' });
    uiNodes.set(id, n);
    return n;
  };
  for (const id of [
    'panel-title', 'conn-badge', 'btn-locale', 'lbl-session', 'session-mode-badge', 'session-select',
    'lbl-context', 'context-pct', 'context-progress', 'context-progress-fill', 'context-tokens',
    'context-limit-tag', 'soft-limit-banner', 'soft-limit-banner-text', 'btn-compact', 'btn-context-detail',
    'compact-status', 'context-detail-panel', 'lbl-detail-title', 'detail-steps', 'detail-model',
    'breakdown-list', 'lbl-custom-limit', 'limit-scope-select', 'limit-preset-select', 'limit-custom-input',
    'btn-apply-limit', 'limit-feedback', 'lbl-cache', 'cache-pct', 'cache-detail', 'lbl-quota',
    'quota-stale-badge', 'quota-groups', 'sec-session', 'sec-context', 'sec-limit', 'sec-cache', 'sec-quota',
  ]) mkUiNode(id);
  uiNodes.get('limit-scope-select').value = 'session';
  const uiDoc = {
    hidden: false,
    documentElement: { lang: 'en' },
    getElementById: (id) => uiNodes.get(id) || null,
    createElement: (tag) => mkUiNode(`dyn-${Math.random()}`, tag),
    addEventListener() {},
    removeEventListener() {},
  };
  let uiSessLimit = null;
  let uiCompaction = { inProgress: false, status: 'idle' };
  const compactResolvers = [];
  const compactSent = [];
  const uiApp = createStatusbarApp({
    doc: uiDoc,
    win: { console: { warn() {} } },
    bridge: {
      getSettings: async () => ({ locale: 'en', defaultCustomLimit: null }),
      listSessions: async () => ({ sessions: [{ sessionId: 's1', title: 'S1' }, { sessionId: 's2', title: 'S2' }] }),
      getSessionSnapshot: async (sid) => ({
        sessionId: sid,
        usedTokens: 50_000,
        effectiveLimit: uiSessLimit || 200_000,
        customLimit: sid === 's1' ? uiSessLimit : null,
        limitSource: sid === 's1' && uiSessLimit ? 'session' : 'host',
        usagePercent: 25,
        thresholdLevel: 'normal',
        exceededSoftLimit: false,
        compaction: uiCompaction,
        locale: 'en',
      }),
      getQuotaSummary: async () => ({ available: false, groups: [] }),
      updateSettings: async (patch) => {
        if (patch.sessionLimit) uiSessLimit = patch.sessionLimit.limit;
        return { defaultCustomLimit: null };
      },
      requestCompaction: async (sid) => {
        compactSent.push(sid);
        return new Promise((resolve) => compactResolvers.push(() => resolve({ accepted: true })));
      },
    },
  });
  try {
    await uiApp.start();
    uiNodes.get('limit-custom-input').value = '256000';
    uiNodes.get('btn-apply-limit').click();
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(uiNodes.get('limit-custom-input').value, '256000', 'saved session limit must remain populated after save');
    // Cross-session compact Set prevents A -> B -> A duplicate submission
    uiNodes.get('btn-compact').click();
    uiNodes.get('session-select').value = 's2';
    uiNodes.get('session-select').dispatchEvent({ type: 'change' });
    await new Promise((r) => setTimeout(r, 10));
    uiNodes.get('btn-compact').click();
    uiNodes.get('session-select').value = 's1';
    uiNodes.get('session-select').dispatchEvent({ type: 'change' });
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(uiNodes.get('btn-compact').disabled, true, 'returning to s1 while s1 compact is in-flight must keep button disabled');
    while (compactResolvers.length > 0) compactResolvers.shift()();
    await new Promise((r) => setTimeout(r, 10));
    // Failed compaction status must display compactFailed
    uiCompaction = { inProgress: false, status: 'failed' };
    await uiApp.refreshSnapshot('s1');
    assert.equal(uiNodes.get('compact-status').textContent, 'Compaction failed.');
  } finally {
    uiApp.dispose();
  }

  // 8. CLI & non-FS error rethrow regressions
  await assert.rejects(() => runAddonCli(['add', '--id', 'ok1', '--label', 'Ok', '--command', '/plan', '--order', '-abc']), /Invalid --order/);
  await assert.rejects(() => runAddonCli(['add', '--id', 'ok1', '--label', 'Ok', '--command', '/plan', '--source', 'bogus']), /Invalid --source/);
  assert.throws(
    () => isCliEntrypoint('/a/b.mjs', '/c/d.mjs', { realpathSync: () => { throw new TypeError('bug'); } }),
    TypeError,
  );
  assert.throws(
    () => pruneSessionOverrides([['s1', { get limit() { throw new TypeError('bug'); } }]]),
    TypeError,
  );
  }),
);
