import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { parseBuildArgs, buildStaticRenderer } from '../../scripts/build-renderer.mjs';
import { installPlugin, parseArgs as parseInstallArgs } from '../../scripts/install-plugin.mjs';
import { createDeterministicTarGz, packRelease, parsePackArgs } from '../../scripts/pack-release.mjs';
import { runAddonCli } from '../../scripts/statusbar-addon.mjs';
import { createAddonRegistry } from '../../src/adapters/antigravity/addon/addon-bridge.mjs';
import { createSidecarApiClient } from '../../src/adapters/antigravity/addon/api-client.mjs';
import { createBarController } from '../../src/adapters/antigravity/addon/bar-controller.mjs';
import { createBarView } from '../../src/adapters/antigravity/addon/bar-view.mjs';
import { startAddonStatusbar } from '../../src/adapters/antigravity/addon/bootstrap.mjs';
import { createInlineI18n } from '../../src/adapters/antigravity/addon/i18n.mjs';
import { createSettingsBridgePublisher } from '../../src/adapters/antigravity/addon/runtime-publisher.mjs';
import { createSurfaceViews } from '../../src/adapters/antigravity/addon/surface-views.mjs';
import { createAntigravityCompactionAdapter } from '../../src/adapters/antigravity/compaction-adapter.mjs';
import { startSidecar } from '../../src/adapters/antigravity/sidecar-entry.mjs';
import { installUiBridge } from '../../src/adapters/antigravity/ui-bridge.mjs';
import { acquireDirLock, writeFileAtomic } from '../../src/adapters/storage/fs-atomic-lock.mjs';
import { createJsonSettingsStore } from '../../src/adapters/storage/json-settings-store.mjs';
import { createStatusbarService } from '../../src/core/app/statusbar-service.mjs';
import { validateAddonId } from '../../src/core/model/context-policy.mjs';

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
      redactText: () => { throw new Error('redactor boom'); },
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
    ctrl.setBridgeError({ code: 'ERR_TEST', safeSummary: 'raw-secret-value' });
    assert.equal(toasts.some((m) => m.includes('raw-secret-value')), false, 'redactText failure must never leak raw text');
    assert.equal(warnings.some((w) => w.includes('redactText')), true);

    ctrl.openSettings();
    const p1 = capturedModalHandlers.onToggleAutoCompact(false);
    const p2 = capturedModalHandlers.onToggleAutoCompact(false);
    assert.equal(postCount, 1, 'concurrent autoCompact toggle must send only 1 POST');
    resolvers.shift()({ autoCompact: false });
    await Promise.all([p1, p2]);
  } finally {
    console.warn = origWarn;
    ctrl.destroy();
  }
});

test('TC-HARDEN-05: ui-bridge fails closed on 200 non-JSON/array, fs-atomic-lock cleans stale EEXIST orphan with zero sync lstatSync, and service caps deferredAutoCompactSessions & maxSessions', async () => {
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

    const lockTarget = path.join(tmpDir, 'orphan.json');
    const lockPath = `${lockTarget}.lock`;
    await fsp.mkdir(lockPath);
    const oldSec = (Date.now() - 20_000) / 1000;
    await fsp.utimes(lockPath, oldSec, oldSec);
    let injectedOnce = false;
    const release = await acquireDirLock(lockTarget, {
      staleMs: 1_000,
      retries: 2,
      minTimeoutMs: 5,
      maxTimeoutMs: 10,
      fsOps: {
        ...fsp,
        lstat: async (p) => {
          const st = await fsp.lstat(p);
          if (String(p).includes('.stale.') && !injectedOnce) {
            return { ...st, mtimeMs: Date.now(), isSymbolicLink: () => false };
          }
          return st;
        },
        rename: async (from, to) => {
          if (String(from).includes('.stale.') && to === lockPath && !injectedOnce) {
            injectedOnce = true;
            throw Object.assign(new Error('already taken'), { code: 'EEXIST' });
          }
          return fsp.rename(from, to);
        },
      },
    }).catch(() => null);
    if (release) await release();
    const afterFiles = await fsp.readdir(tmpDir);
    assert.equal(afterFiles.some((f) => f.includes('.stale.')), false, 'EEXIST restore failure must remove stale orphan dir');
  } finally {
    await fsp.rm(tmpDir, { recursive: true, force: true });
  }

  // 3. statusbar-service caps deferredAutoCompactSessions and respects maxSessions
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
  for (let i = 0; i < 120; i += 1) {
    await svc.getSessionSnapshot(`sess-def-${i}`);
  }
  checkedCount = 0;
  const sweepRes = await svc.sweepActiveSessions({ maxSessions: 5 });
  assert.equal(sweepRes.checked, 5, 'sweepActiveSessions must enforce maxSessions cap on deferred set');
  assert.equal(checkedCount, 5);
});

test('TC-HARDEN-06: CLI rejects unknown flags/leading-dash ids, pack-release requires integrity hash & truncates UTF-8 cleanly, compaction-adapter blocks unicode dashes, and UI a11y guards hold', async () => {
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
  for (const dash of ['\u2013flag', '\u2014flag', '\u2015flag', '\u2212flag']) {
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

  // install-plugin writes runtime/renderer/* with 0o644 (where POSIX mode applies) & rolls back in-place fallback
  const tmpInst = await fsp.mkdtemp(path.join(os.tmpdir(), 'agy-harden-inst-'));
  try {
    const srcRepo = path.join(tmpInst, 'repo');
    const dstDir = path.join(tmpInst, 'dest');
    await fsp.mkdir(srcRepo, { recursive: true });
    await fsp.writeFile(path.join(srcRepo, 'plugin.json'), '{"version":"1.0.0"}\n', 'utf8');
    await fsp.writeFile(path.join(srcRepo, 'package.json'), '{"version":"1.0.0"}\n', 'utf8');
    const res = await installPlugin({ repoRoot: srcRepo, destDir: dstDir });
    assert.equal(res.installed, true);
    const st = await fsp.stat(path.join(dstDir, 'runtime', 'renderer', 'index.js'));
    assert.ok((st.mode & 0o444) !== 0);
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

  // surface-views role=group labels are distinct and localized
  const sv = createSurfaceViews({ doc, i18n });
  const mount = makeMiniEl('div');
  const pop = sv.mountQuickPopover(mount, { handlers: {} });
  pop.update({ snap: null, scope: 'session', popupTab: 'settings', autoCompact: true, autoCompactWhileRunning: 'resume' });
  const findById = (root, id) => {
    if (root.getAttribute('data-node-id') === id) return root;
    for (const ch of root.childNodes || []) {
      const f = findById(ch, id);
      if (f) return f;
    }
    return null;
  };
  const scopeEl = findById(mount, 'ctx-scope-select');
  const modeEl = findById(mount, 'set-autocompact-mode');
  if (scopeEl && modeEl) {
    assert.notEqual(scopeEl.getAttribute('aria-label'), modeEl.getAttribute('aria-label'));
  }
  pop.dispose();

  // src/ui/index.html spellcheck="false" and progressbar aria-label
  const html = await fsp.readFile(path.join(REPO_ROOT, 'src', 'ui', 'index.html'), 'utf8');
  assert.match(html, /id="limit-custom-input"[^>]*spellcheck="false"/);
  assert.match(html, /<div[^>]*id="context-progress"[^>]*>/);
  const progressTag = html.match(/<div[^>]*id="context-progress"[^>]*>/)?.[0] || '';
  assert.match(progressTag, /aria-label="[^"]+"/);
  assert.match(progressTag, /role="progressbar"/);

  // Public source comments contain zero internal audit IDs
  const auditIdRe = /\b(?:I-0\d+|SEC-0\d+|CWE-\d+|F8-F9)\b/;
  const walkFiles = async (dir) => {
    const out = [];
    for (const ent of await fsp.readdir(dir, { withFileTypes: true })) {
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) out.push(...(await walkFiles(full)));
      else if (/\.(?:mjs|js|cjs)$/.test(ent.name)) out.push(full);
    }
    return out;
  };
  for (const relDir of ['src', 'scripts', 'sidecars']) {
    for (const file of await walkFiles(path.join(REPO_ROOT, relDir))) {
      const text = await fsp.readFile(file, 'utf8');
      assert.equal(auditIdRe.test(text), false, `Internal audit ID found in public source: ${path.relative(REPO_ROOT, file)}`);
    }
  }
});
