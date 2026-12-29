import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { buildStaticRenderer, parseBuildArgs } from '../../scripts/build-renderer.mjs';
import { createAddonRegistry } from '../../src/adapters/antigravity/addon/addon-bridge.mjs';
import { createAddonHostAdapter } from '../../src/adapters/antigravity/addon/addon-host-adapter.mjs';
import { createSidecarApiClient } from '../../src/adapters/antigravity/addon/api-client.mjs';
import { createInlineI18n } from '../../src/adapters/antigravity/addon/i18n.mjs';
import {
  assertAddonRegistryPort,
  assertOverlayHostPort,
  assertRendererHostPort,
  assertRendererPublisherPort,
  assertStatusbarApiPort,
} from '../../src/adapters/antigravity/addon/ports.mjs';
import {
  DEFAULT_SETTINGS_BRIDGE_FILE,
  createAddonRuntimePublisher,
  createSettingsBridgePublisher,
  resolveConfinedRendererTarget,
  resolveConfinedSettingsBridgeTarget,
} from '../../src/adapters/antigravity/addon/runtime-publisher.mjs';
import { veridgerCase, veridgerKind } from '@jaeseongs95/veridger-test-adapter/veridger-sdk.js';

veridgerKind('UNIT');

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const TEST_TOKEN = 'addon-unit-test-token-32-chars-ok';

test('TC-ADDON-01: addon-manifest.v4.json conforms strictly to AddonManifest.v4 least-privilege modular schema', async () => {
  const manifest = JSON.parse(
    await fs.readFile(path.join(REPO_ROOT, 'addon-manifest.v4.json'), 'utf8'),
  );

  const allowedTopKeys = new Set([
    '$schema',
    'schemaVersion',
    'apiVersion',
    'pluginId',
    'displayName',
    'description',
    'version',
    'trustLevel',
    'compatibility',
    'capabilities',
    'entry',
    'integrity',
    'permissions',
    'uiSlots',
    'isolation',
    'settingsBridge',
    'configBridge',
    'update',
    'loadOrder',
  ]);
  for (const key of Object.keys(manifest)) {
    assert.ok(allowedTopKeys.has(key), `Unexpected manifest top-level property: ${key}`);
  }

  assert.equal(manifest.schemaVersion, 4);
  assert.equal(manifest.apiVersion, 3);
  assert.equal(manifest.pluginId, 'antigravity-statusbar');
  assert.equal(manifest.displayName, 'Antigravity Statusbar');
  assert.match(manifest.version, /^\d+\.\d+\.\d+$/);
  assert.equal(manifest.version, '6.1.1');
  assert.equal(manifest.trustLevel, 'trusted');
  assert.deepEqual(manifest.settingsBridge, {
    fileName: DEFAULT_SETTINGS_BRIDGE_FILE,
    maxBytes: 16384,
    rejectSecrets: true,
  });
  assert.deepEqual(manifest.update, {
    github: 'jaeseongs95/antigravity-statusbar',
    checksumAsset: 'SHA256SUMS.txt',
    channel: 'stable',
  });
  assert.equal(manifest.configBridge, undefined);
  assert.equal(manifest.permissions?.events, undefined, 'Unused events permission must be omitted');
  assert.equal(manifest.permissions?.storage, undefined, 'Unused storage permission must be omitted (no plugin-owned remote URL/token storage)');
  assert.equal(manifest.permissions?.configBridge, undefined, 'Unused configBridge permission must be omitted');
  assert.equal(manifest.permissions?.ui?.dialogs, true);
  assert.equal(manifest.permissions?.ui?.statusItems, false);
  assert.deepEqual(manifest.permissions?.services, {
    provide: [{ name: 'host.statusbar', allowedCallers: [] }],
  });
  assert.deepEqual(manifest.permissions?.net, {
    localLoopback: ['antigravity-sidecar'],
  });
  assert.deepEqual(manifest.permissions?.dom, {
    documentTransform: false,
    anchors: ['status-bar', 'active-composer', 'conversation-view'],
  });
  assert.deepEqual(manifest.compatibility, {
    surfaces: ['desktop', 'remote-web'],
    hostProfile: 'antigravity-desktop',
    hostProfiles: ['antigravity-desktop', 'antigravity-remote-web'],
    minHostVersion: '6.1.0',
  });
  assert.deepEqual(manifest.capabilities, ['renderer']);
  assert.deepEqual(manifest.entry, {
    rendererBundle: {
      rootDir: 'runtime/renderer',
      entryFile: 'index.js',
      format: 'cjs',
    },
    mainHookScript: null,
  });
  assert.match(manifest.integrity?.rendererBundleSha256 || '', /^[a-f0-9]{64}$/);
  assert.deepEqual(manifest.uiSlots, [
    {
      slot: 'status-bar',
      slotId: 'antigravity-statusbar.root',
      anchor: 'status-bar',
      exclusive: true,
      scope: 'addon-owned-slot',
      shadow: true,
    },
  ]);
  assert.deepEqual(manifest.isolation, {
    noTranslate: true,
    i18nSelfManaged: true,
    respectsNoTranslate: true,
    storageNamespace: 'antigravity-statusbar',
  });
  assert.equal(manifest.loadOrder, 50);
});

test('TC-ADDON-02: ports.mjs enforces segregated v3 ISP/DIP contracts', () => {
  assert.throws(() => assertRendererHostPort(null), /ERR_INVALID_RENDERER_HOST_PORT/);
  assert.throws(() => assertRendererHostPort({ mountSlot() {} }), /missing_unmountSlot/);
  const validHost = {
    mountSlot() {},
    unmountSlot() {},
    injectStyle() {},
    removeStyle() {},
    onDispose() {},
    showToast() {},
    openPopup() {},
    openModal() {},
    openPanel() {},
    registerCommand() {},
    registerSettingsPage() {},
    addManagedListener() {},
    netFetch() {},
  };
  assert.equal(assertRendererHostPort(validHost), validHost);
  assert.throws(() => assertRendererHostPort({ ...validHost, openModal: 'not-fn' }), /invalid_openModal/);
  assert.throws(() => assertRendererHostPort({ ...validHost, openPopup: 123 }), /invalid_openPopup/);
  assert.throws(() => assertRendererHostPort({ ...validHost, showToast: true }), /invalid_showToast/);
  assert.throws(() => assertRendererHostPort({ ...validHost, registerCommand: 'bad' }), /invalid_registerCommand/);
  assert.throws(() => assertRendererHostPort({ ...validHost, registerSettingsPage: 42 }), /invalid_registerSettingsPage/);
  assert.throws(() => assertRendererHostPort({ ...validHost, netFetch: {} }), /invalid_netFetch/);

  assert.throws(() => assertOverlayHostPort({ openPopup() {} }), /missing_openModal/);
  assert.equal(assertOverlayHostPort({ openPopup() {}, openModal() {} }).openModal !== undefined, true);

  assert.throws(() => assertStatusbarApiPort({}), /missing_post/);
  const validApi = {
    post() {},
    isConnected() {},
    abortAll() {},
    isConfigured() {},
    getBaseUrl() {},
    configure() {},
    clearConnection() {},
  };
  assert.equal(assertStatusbarApiPort(validApi), validApi);
  assert.throws(() => assertStatusbarApiPort({ ...validApi, configure: 'bad' }), /invalid_configure/);

  assert.throws(() => assertAddonRegistryPort({ register() {} }), /ERR_INVALID_ADDON_REGISTRY_PORT/);
  assert.throws(() => assertRendererPublisherPort({ publish() {} }), /missing_teardown/);
  const validPublisher = { publish() {}, teardown() {} };
  assert.equal(assertRendererPublisherPort(validPublisher), validPublisher);
});

test('TC-ADDON-03: addon-host-adapter.mjs adapts AddonContextV3 (surface/capabilities, Tier 1/2/3 UI, services, storage, net, lifecycle) and rejects non-v3 handles', () => {
  assert.throws(() => createAddonHostAdapter(null), /ERR_MISSING_ADDON_HOST_CAPABILITY_HANDLE/);
  assert.throws(
    () => createAddonHostAdapter({ schemaVersion: 2, mountSlot() {} }),
    /ERR_UNSUPPORTED_ADDON_HOST_VERSION/,
  );

  const calls = [];
  const box1 = { id: 'box-1' };
  const box2 = { id: 'box-2' };
  const abortCtrl = new AbortController();

  const fakeV3Ctx = {
    apiVersion: 3,
    meta: { pluginId: 'antigravity-statusbar', displayName: 'Antigravity Statusbar', version: '3.7.0', trustLevel: 'trusted' },
    env: {
      surface: 'desktop',
      hostVersion: '3.5.0',
      layoutMode: 'desktop',
      capabilities: {
        hasLocalLoopback: true,
        hasNetHttps: false,
        hasConfigBridge: false,
        hasSettingsBridge: true,
        hasDocumentTransform: false,
      },
      getRemoteBridgeState: () => ({ available: false, connected: false, baseUrl: null }),
      onRemoteBridgeChange: (cb) => {
        calls.push(['onRemoteBridgeChange', typeof cb]);
        return () => calls.push(['offRemoteBridgeChange']);
      },
      openExternal: (url) => {
        calls.push(['openExternal', url]);
        return Promise.resolve({ ok: true, reason: null });
      },
    },
    updates: {
      getStatus: () => {
        calls.push(['updates.getStatus']);
        return Promise.resolve({ ok: true, supported: true, updateAvailable: false });
      },
      check: () => {
        calls.push(['updates.check']);
        return Promise.resolve({ ok: true, supported: true, updateAvailable: true, latestVersion: '3.9.0' });
      },
      requestUpdate: () => {
        calls.push(['updates.requestUpdate']);
        return Promise.resolve({ ok: true, supported: true, applied: true, version: '3.9.0' });
      },
      onStatusChange: (cb) => {
        calls.push(['updates.onStatusChange', typeof cb]);
        return () => calls.push(['updates.offStatusChange']);
      },
    },
    theme: {
      getMode: () => 'dark',
      getTokenCss: () => ':host { --ag-accent: #38bdf8; }',
      onDidChange: () => () => {},
    },
    i18n: {
      getLocale: () => 'ko',
      getLanguage: () => 'ko',
      onDidChange: () => () => {},
    },
    ui: {
      showToast(opts) {
        calls.push(['showToast', opts.message]);
      },
      openPopup(opts) {
        calls.push(['openPopup', opts.title]);
        return { update() {}, close() {} };
      },
      openModal(opts) {
        calls.push(['openModal', opts.title]);
        return { update() {}, close() {} };
      },
      registerCommand(id, spec) {
        calls.push(['registerCommand', id, spec.label]);
        return { dispose() { calls.push(['disposeCommand', id]); } };
      },
      registerSettingsPage(spec) {
        calls.push(['registerSettingsPage', spec.id]);
        return { open() {}, update() {}, dispose() {} };
      },
      mountCanvas(slotId, opts) {
        calls.push(['mountCanvas', slotId, opts]);
        return { id: `canvas-${opts?.container?.id || 'anchor'}` };
      },
      injectStyle(styleId, css, opts) {
        calls.push(['injectStyle', styleId, opts]);
      },
      removeStyle(styleId) {
        calls.push(['removeStyle', styleId]);
        return true;
      },
    },
    dom: {
      queryAnchor(key) {
        calls.push(['queryAnchor', key]);
        return key === 'active-composer' ? box1 : null;
      },
      listAnchors: () => ['status-bar', 'active-composer', 'conversation-view'],
      unmountSlot(slotId) {
        calls.push(['unmountSlot', slotId]);
        return true;
      },
    },
    storage: {
      async get() { return null; },
      async set() {},
      async delete() {},
      onDidChange: () => () => {},
    },
    services: {
      provide(name, _impl, opts) {
        calls.push(['provide', name, opts]);
        return { dispose() {} };
      },
    },
    net: {
      canFetch(url, opts) {
        calls.push(['canFetch', url, opts?.target ?? null]);
        return { allowed: true, reason: null };
      },
      async fetch(url, init) {
        calls.push(['netFetch', url, init.method]);
        return { ok: true, status: 200, bodyText: '{"ok":true}' };
      },
    },
    lifecycle: {
      signal: abortCtrl.signal,
      isVisible: true,
      onVisibilityChange(cb) {
        calls.push(['onVisibilityChange', typeof cb]);
        return () => calls.push(['offVisibilityChange']);
      },
      setTimeout(fn, delayMs) {
        calls.push(['setTimeout', delayMs]);
        return { fn, delayMs };
      },
      clearTimeout(id) {
        calls.push(['clearTimeout', Boolean(id)]);
      },
      setInterval(fn, intervalMs) {
        calls.push(['setInterval', intervalMs]);
        return { fn, intervalMs };
      },
      clearInterval(id) {
        calls.push(['clearInterval', Boolean(id)]);
      },
      createDisposableStore() {
        calls.push(['createDisposableStore']);
        return { isDisposed: false, add: (d) => d, dispose() {} };
      },
      onDispose(fn) {
        calls.push(['onDispose', typeof fn]);
      },
      addManagedListener(_target, type) {
        calls.push(['addManagedListener', type]);
        return () => {};
      },
    },
  };

  const port = assertOverlayHostPort(
    assertRendererHostPort(createAddonHostAdapter(fakeV3Ctx, { root: 'antigravity-statusbar.root' })),
  );
  assert.equal(port.apiVersion, 3);
  assert.equal(port.pluginVersion, '3.7.0');
  assert.equal(port.surface, 'desktop');
  assert.equal(port.hostVersion, '3.5.0');
  assert.equal(port.layoutMode, 'desktop');
  assert.equal(port.capabilities.hasLocalLoopback, true);
  assert.equal(port.lifecycleSignal, abortCtrl.signal);
  assert.equal(port.isVisible(), true);
  const offVis = port.onVisibilityChange(() => {});
  offVis();
  const tid = port.setTimeout(() => {}, 25);
  port.clearTimeout(tid);
  const iid = port.setInterval(() => {}, 50);
  port.clearInterval(iid);
  assert.equal(typeof port.createDisposableStore().dispose, 'function');
  assert.deepEqual(port.getRemoteBridgeState(), { available: false, connected: false, baseUrl: null });
  const offRb = port.onRemoteBridgeChange(() => {});
  offRb();
  assert.equal(port.queryAnchor('active-composer'), box1);
  assert.deepEqual(port.listAnchors(), ['status-bar', 'active-composer', 'conversation-view']);
  port.openExternal('https://github.com/jaeseongs95/antigravity-statusbar/releases');
  port.getUpdateStatus();
  port.checkForUpdate();
  port.requestPluginUpdate();
  const offUpd = port.onUpdateStatusChange(() => {});
  offUpd();
  assert.deepEqual(calls, [
    ['onVisibilityChange', 'function'],
    ['offVisibilityChange'],
    ['setTimeout', 25],
    ['clearTimeout', true],
    ['setInterval', 50],
    ['clearInterval', true],
    ['createDisposableStore'],
    ['onRemoteBridgeChange', 'function'],
    ['offRemoteBridgeChange'],
    ['queryAnchor', 'active-composer'],
    ['openExternal', 'https://github.com/jaeseongs95/antigravity-statusbar/releases'],
    ['updates.getStatus'],
    ['updates.check'],
    ['updates.requestUpdate'],
    ['updates.onStatusChange', 'function'],
    ['updates.offStatusChange'],
  ]);
  calls.length = 0;

  let liveBridgeConnected = false;
  const remotePort = createAddonHostAdapter({
    ...fakeV3Ctx,
    env: {
      surface: 'remote-web',
      layoutMode: 'compact',
      capabilities: {
        get hasLocalLoopback() {
          return liveBridgeConnected;
        },
        get hasRemoteHostBridge() {
          return liveBridgeConnected;
        },
      },
    },
  });
  assert.equal(remotePort.surface, 'remote-web');
  assert.equal(remotePort.layoutMode, 'compact');
  assert.equal(remotePort.capabilities.hasLocalLoopback, false);
  assert.equal(remotePort.capabilities.hasRemoteHostBridge, false);
  liveBridgeConnected = true;
  assert.equal(remotePort.capabilities.hasLocalLoopback, true);
  assert.equal(remotePort.capabilities.hasRemoteHostBridge, true);

  port.mountSlot(box1);
  port.mountSlot(box1);
  port.mountSlot(box2);
  port.mountSlot(null);
  port.injectStyle('statusbar-main', '.x{}', { slotId: 'antigravity-statusbar.root' });
  port.showToast({ message: 'Saved' });
  port.openPopup({ title: 'Context' });
  port.openModal({ title: 'Limits' });
  const cmdReg = port.registerCommand('open-settings', { label: 'Settings', run() {} });
  port.registerSettingsPage({ id: 'settings', schema: { type: 'stack' } });
  assert.deepEqual(port.canFetch('http://127.0.0.1:18910/api/quota', { target: 'antigravity-sidecar' }), {
    allowed: true,
    reason: null,
  });
  port.netFetch('http://127.0.0.1:18910/api/quota', { method: 'POST' });
  port.onDispose(() => {});
  cmdReg.dispose();
  port.removeStyle('statusbar-main');

  assert.deepEqual(calls, [
    ['mountCanvas', 'antigravity-statusbar.root', { container: box1 }],
    ['mountCanvas', 'antigravity-statusbar.root', { container: box1 }],
    ['unmountSlot', 'antigravity-statusbar.root'],
    ['mountCanvas', 'antigravity-statusbar.root', { container: box2 }],
    ['unmountSlot', 'antigravity-statusbar.root'],
    ['mountCanvas', 'antigravity-statusbar.root', {}],
    ['injectStyle', 'statusbar-main', { slotId: 'antigravity-statusbar.root' }],
    ['showToast', 'Saved'],
    ['openPopup', 'Context'],
    ['openModal', 'Limits'],
    ['registerCommand', 'open-settings', 'Settings'],
    ['registerSettingsPage', 'settings'],
    ['canFetch', 'http://127.0.0.1:18910/api/quota', 'antigravity-sidecar'],
    ['netFetch', 'http://127.0.0.1:18910/api/quota', 'POST'],
    ['onDispose', 'function'],
    ['disposeCommand', 'open-settings'],
    ['removeStyle', 'statusbar-main'],
  ]);
});

test('TC-ADDON-04: runtime-publisher.mjs enforces confinement for both settingsBridge and legacy renderer publisher', async () => {
  const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'statusbar-publisher-test-'));
  const pluginDir = path.join(tempRoot, 'antigravity-statusbar');
  const hostDataDir = path.join(tempRoot, 'host-data');
  const outsideFile = path.join(tempRoot, 'outside.js');
  await fs.mkdir(pluginDir, { recursive: true });
  await fs.mkdir(hostDataDir, { recursive: true });
  await fs.writeFile(outsideFile, '// outside', 'utf8');

  try {
    assert.throws(
      () => resolveConfinedSettingsBridgeTarget(hostDataDir, '../escape.json'),
      /ERR_INVALID_SETTINGS_BRIDGE_FILE/,
    );
    assert.throws(
      () => resolveConfinedSettingsBridgeTarget(hostDataDir, 'sub/runtime.json'),
      /ERR_INVALID_SETTINGS_BRIDGE_FILE/,
    );
    for (const reserved of [
      'trust-policy.json',
      'trusted-sources.json',
      'plugin-sources.json',
      'update-state.json',
      'remote-bridge.json',
      'remote-preferences.json',
      'host-preferences.json',
      'secrets-vault.json',
      'port-allocations.json',
      'host-cli.json',
      'config.json',
      'index.json',
      'build-manifest.json',
      'package.json',
      'foo.orig.json',
      'nul.json',
    ]) {
      assert.throws(
        () => resolveConfinedSettingsBridgeTarget(hostDataDir, reserved),
        /ERR_RESERVED_SETTINGS_BRIDGE_FILE/,
      );
    }

    const bridgePublisher = assertRendererPublisherPort(
      createSettingsBridgePublisher({ hostDataDir }),
    );
    await assert.rejects(
      () => bridgePublisher.publish({ baseUrl: 'https://evil.example:443', instanceId: 'sb-12345-a1b2c3d4' }),
      /ERR_INVALID_LOOPBACK_BASE_URL/,
    );
    for (const badId of ['', 'short', TEST_TOKEN, 'sb-0-a1b2c3d4', 'sb-123-zzzzzzzz']) {
      await assert.rejects(
        () => bridgePublisher.publish({ baseUrl: 'http://127.0.0.1:44123', instanceId: badId }),
        /ERR_INVALID_INSTANCE_ID/,
      );
    }

    const bridgePath = await bridgePublisher.publish({
      baseUrl: 'http://127.0.0.1:44123',
      instanceId: 'sb-12345-a1b2c3d4',
    });
    assert.equal(path.basename(bridgePath), DEFAULT_SETTINGS_BRIDGE_FILE);
    const activeJson = JSON.parse(await fs.readFile(bridgePath, 'utf8'));
    assert.equal(activeJson.mode, 'active');
    assert.equal(activeJson.baseUrl, 'http://127.0.0.1:44123');
    assert.equal(activeJson.instanceId, 'sb-12345-a1b2c3d4');
    assert.equal(activeJson.token, undefined);

    await bridgePublisher.teardown();
    const standbyJson = JSON.parse(await fs.readFile(bridgePath, 'utf8'));
    assert.equal(standbyJson.mode, 'standby');
    assert.equal(standbyJson.baseUrl, null);
    assert.equal(standbyJson.instanceId, null);
    assert.equal(standbyJson.token, undefined);

    assert.throws(
      () => resolveConfinedRendererTarget(pluginDir, '../outside.js'),
      /ERR_RENDERER_ENTRY_ESCAPES_PLUGIN_ROOT/,
    );
    assert.throws(
      () => resolveConfinedRendererTarget(pluginDir, outsideFile),
      /ERR_RENDERER_ENTRY_ESCAPES_PLUGIN_ROOT/,
    );
    // Intermediate non-directory file must throw ERR_NOT_A_DIRECTORY (ENOTDIR) on Windows & POSIX
    const fileAsDirRoot = path.join(tempRoot, 'file-as-dir-plugin');
    await fs.mkdir(fileAsDirRoot, { recursive: true });
    await fs.writeFile(path.join(fileAsDirRoot, 'runtime'), 'not-a-dir', 'utf8');
    assert.throws(
      () => resolveConfinedRendererTarget(fileAsDirRoot, 'runtime/statusbar-renderer.js'),
      (err) => err && err.message === 'ERR_NOT_A_DIRECTORY' && err.code === 'ENOTDIR',
      'Intermediate regular file must fail closed with ERR_NOT_A_DIRECTORY / ENOTDIR across Windows & POSIX',
    );

    const publisher = assertRendererPublisherPort(
      createAddonRuntimePublisher({ pluginRootDir: pluginDir }),
    );
    await assert.rejects(
      () => publisher.publish({ baseUrl: 'http://127.0.0.1:44123', token: ' '.repeat(20) }),
      /ERR_INVALID_SIDECAR_TOKEN/,
      'Whitespace-only token must be rejected immediately at publish time',
    );
    await assert.rejects(
      () => publisher.publish({ baseUrl: 'http://127.0.0.1:44123', token: '0123456789abcdef\n' }),
      /ERR_INVALID_SIDECAR_TOKEN/,
      'Control characters in token must be rejected immediately at publish time',
    );
    const writtenPath = await publisher.publish({
      baseUrl: 'http://127.0.0.1:44123',
      token: TEST_TOKEN,
    });
    const activeSrc = await fs.readFile(writtenPath, 'utf8');
    assert.ok(activeSrc.includes('http://127.0.0.1:44123'));
    assert.ok(activeSrc.includes('startAddonStatusbar'));

    await publisher.teardown();
    const standbySrc = await fs.readFile(writtenPath, 'utf8');
    assert.equal(standbySrc.includes(TEST_TOKEN), false);
    assert.ok(standbySrc.includes('startStandbyStatusbar'));
  } finally {
    await fs.rm(tempRoot, { recursive: true, force: true });
  }
});

test('TC-ADDON-05: i18n.mjs, api-client.mjs (ctx.net.fetch + fetchImpl), and addon-bridge.mjs (host.statusbar service) satisfy unit contracts', async () => {
  const i18n = createInlineI18n('ko');
  assert.equal(i18n.getLocale(), 'ko');
  assert.equal(i18n.formatTokens(256000), '256.0K');
  assert.equal(i18n.formatTokens(1500000), '1.50M');
  assert.equal(i18n.localizeBreakdownLabel('Chat Messages'), '대화 메시지');
  i18n.setLocale('en');
  assert.equal(i18n.localizeBreakdownLabel('Chat Messages'), 'Chat Messages');

  assert.throws(
    () => createSidecarApiClient({ baseUrl: 'https://evil.example:443', token: TEST_TOKEN }),
    /ERR_INVALID_LOOPBACK_BASE_URL/,
  );
  assert.throws(
    () => createSidecarApiClient({ baseUrl: 'http://127.0.0.1:080', token: TEST_TOKEN }),
    /ERR_INVALID_LOOPBACK_BASE_URL/,
    'Leading-zero port :080 must be rejected consistently with sibling validators',
  );
  assert.throws(
    () => createSidecarApiClient({ baseUrl: 'http://127.0.0.1:00001', token: TEST_TOKEN }),
    /ERR_INVALID_LOOPBACK_BASE_URL/,
  );
  assert.throws(
    () => createSidecarApiClient({ baseUrl: 'http://127.0.0.1:45555', token: 'short' }),
    /ERR_INVALID_SIDECAR_TOKEN/,
  );
  assert.throws(
    () => createSidecarApiClient({ baseUrl: 'http://127.0.0.1:45555', token: ' '.repeat(20) }),
    /ERR_INVALID_SIDECAR_TOKEN/,
  );
  assert.throws(
    () => createSidecarApiClient({ baseUrl: 'http://127.0.0.1:45555', token: '0123456789abcdef\r\n' }),
    /ERR_INVALID_SIDECAR_TOKEN/,
  );
  assert.throws(
    () => createSidecarApiClient({ baseUrl: 'http://127.0.0.1:45555', authMode: 'broker', netFetchImpl: null }),
    /ERR_BROKER_NET_FETCH_REQUIRED/,
  );
  assert.throws(
    () => createSidecarApiClient({ authMode: 'invalid' }),
    /ERR_INVALID_AUTH_MODE/,
  );
  const noBrokerApi = createSidecarApiClient({ netFetchImpl: null, fetchImpl: null });
  assert.throws(
    () => noBrokerApi.configure({ baseUrl: 'http://127.0.0.1:45555', authMode: 'broker' }),
    /ERR_BROKER_NET_FETCH_REQUIRED/,
  );

  // 1b. v5.0.0 tokenless broker mode via ctx.net.fetch omits x-statusbar-token
  const brokerOnlyCalls = [];
  const brokerOnlyApi = assertStatusbarApiPort(
    createSidecarApiClient({
      netFetchImpl: async (url, init) => {
        brokerOnlyCalls.push({ url, init });
        return { ok: true, status: 200, bodyText: JSON.stringify({ ok: true, via: 'broker-lease' }) };
      },
      fetchImpl: null,
    }),
  );
  assert.equal(brokerOnlyApi.isConfigured(), false);
  assert.equal(
    brokerOnlyApi.configure({ baseUrl: 'http://127.0.0.1:43219/', token: null, authMode: 'broker' }),
    true,
  );
  assert.equal(
    brokerOnlyApi.configure({ baseUrl: 'http://127.0.0.1:43219', authMode: 'broker' }),
    false,
  );
  assert.equal(brokerOnlyApi.isConfigured(), true);
  const brokerOnlyRes = await brokerOnlyApi.post('/api/settings/get', {});
  assert.equal(brokerOnlyRes.via, 'broker-lease');
  assert.equal(Object.hasOwn(brokerOnlyCalls[0].init.headers, 'x-statusbar-token'), false);

  // 1. v3 ctx.net.fetch broker transport (success + policy rejection propagation)
  const netCalls = [];
  const netApi = assertStatusbarApiPort(
    createSidecarApiClient({
      baseUrl: 'http://127.0.0.1:18910',
      token: TEST_TOKEN,
      netFetchImpl: async (url, init) => {
        netCalls.push({ url, init });
        if (url.endsWith('/blocked')) {
          return { ok: false, reason: 'ERR_NET_LOOPBACK_PORT_NOT_ALLOWED:18910' };
        }
        return { ok: true, status: 200, bodyText: JSON.stringify({ ok: true, via: 'net-broker' }) };
      },
    }),
  );
  const netRes = await netApi.post('/api/settings/get', {});
  assert.equal(netRes.via, 'net-broker');
  assert.equal(netApi.isConnected(), true);
  assert.equal(netCalls[0].init.headers['x-statusbar-token'], TEST_TOKEN);
  await assert.rejects(
    () => netApi.post('/blocked', {}),
    (err) => err?.code === 'ERR_NET_LOOPBACK_PORT_NOT_ALLOWED:18910',
  );
  assert.equal(netApi.isConnected(), false);

  // 2. Strictly loopback-only validation (non-loopback HTTPS rejected; ERR_REMOTE_HOST_NOT_CONNECTED propagated)
  const bridgeApi = assertStatusbarApiPort(
    createSidecarApiClient({
      netFetchImpl: async (url) => {
        if (url.endsWith('/offline')) {
          return { ok: false, reason: 'ERR_REMOTE_HOST_NOT_CONNECTED' };
        }
        return { ok: true, status: 200, bodyText: JSON.stringify({ ok: true }) };
      },
    }),
  );
  assert.equal(bridgeApi.isConfigured(), false);
  assert.throws(
    () => bridgeApi.configure({ baseUrl: 'https://sidecar.example.com', token: TEST_TOKEN }),
    /ERR_INVALID_LOOPBACK_BASE_URL/,
  );
  assert.throws(
    () => bridgeApi.configure({ baseUrl: 'http://remote.example.com:8080', token: TEST_TOKEN }),
    /ERR_INVALID_LOOPBACK_BASE_URL/,
  );
  assert.equal(
    bridgeApi.configure({ baseUrl: 'http://127.0.0.1:43210/', token: TEST_TOKEN }),
    true,
  );
  assert.equal(bridgeApi.getBaseUrl(), 'http://127.0.0.1:43210');
  await bridgeApi.post('/api/settings/get', {});
  assert.equal(bridgeApi.isConnected(), true);
  await assert.rejects(
    () => bridgeApi.post('/offline', {}),
    (err) => err?.code === 'ERR_REMOTE_HOST_NOT_CONNECTED',
  );
  assert.equal(bridgeApi.isConnected(), false);
  assert.equal(bridgeApi.clearConnection(), true);

  // 3. addon-bridge well-known `host.statusbar` service contract
  let changes = 0;
  const registry = assertAddonRegistryPort(
    createAddonRegistry({
      api: netApi,
      onChange() {
        changes += 1;
      },
    }),
  );
  const itemHandle = registry.statusbarService.registerItem({
    pluginId: 'peer-translator',
    id: 'mode',
    label: '번역:구글',
    icon: '🌐',
    badge: 'KO',
    tooltip: 'Translation mode',
    align: 'right',
    priority: 20,
    onClick() {},
  });
  const leftHandle = registry.statusbarService.registerItem({
    pluginId: 'peer-sync',
    id: 'cloud',
    label: 'Sync',
    align: 'left',
    priority: 10,
    onClick() {},
  });
  assert.equal(changes, 2);
  let sorted = registry.getSortedDelegatedItems();
  assert.equal(sorted.left.length, 1);
  assert.equal(sorted.right.length, 1);
  assert.equal(sorted.right[0].badge, 'KO');

  assert.equal(
    registry.statusbarService.updateItem('peer-translator', 'mode', { label: 'Spoofed' }),
    false,
    'updateItem without ownerToken must fail closed',
  );
  assert.equal(
    registry.statusbarService.updateItem(
      'peer-translator',
      'mode',
      { label: '번역:DeepL', badge: 'EN' },
      itemHandle.ownerToken,
    ),
    true,
  );
  sorted = registry.getSortedDelegatedItems();
  assert.equal(sorted.right[0].label, '번역:DeepL');
  assert.equal(sorted.right[0].badge, 'EN');

  itemHandle.dispose();
  assert.equal(registry.getSortedDelegatedItems().right.length, 0);
  assert.equal(registry.statusbarService.removeItem('peer-sync', 'cloud'), false);
  assert.equal(registry.statusbarService.removeItem('peer-sync', 'cloud', leftHandle.ownerToken), true);
  assert.equal(registry.getSortedDelegatedItems().left.length, 0);
  leftHandle.dispose();
});

test('TC-ADDON-13 (v6.0.0): build-renderer.mjs emits deterministic credential-free AddonManifest.v4 modular runtime/renderer/ bundle', veridgerCase('ANTIGRAVITY_STATUSBAR-TC-UNIT-0001', async () => {
  assert.throws(() => parseBuildArgs(['--out']), /valid output directory path/);
  assert.throws(() => parseBuildArgs(['--manifest']), /valid manifest file path/);
  const parsed = parseBuildArgs(['--check', '--out', 'runtime/test-out']);
  assert.equal(parsed.check, true);
  assert.equal(parsed.manifestPath, null);
  assert.ok(parsed.outDir.endsWith(path.join('runtime', 'test-out')));
  const noSyncParsed = parseBuildArgs(['--no-sync-manifest']);
  assert.equal(noSyncParsed.manifestPath, null);

  const checkRes = await buildStaticRenderer({ check: true });
  assert.equal(checkRes.ok, true);
  assert.match(checkRes.sha256, /^[a-f0-9]{64}$/);
  assert.equal(checkRes.rendererBundleSha256, checkRes.sha256);
  assert.equal(checkRes.fileCount, 13);
  assert.ok(checkRes.bytes > 1000);

  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'statusbar-build-renderer-'));
  try {
    const outDir = path.join(tmpDir, 'runtime', 'renderer');
    const writeRes = await buildStaticRenderer({ outDir, check: false });
    assert.equal(writeRes.sha256, checkRes.sha256);
    assert.equal(writeRes.fileCount, 13);
    const indexContent = await fs.readFile(path.join(outDir, 'index.js'), 'utf8');
    const bootstrapContent = await fs.readFile(path.join(outDir, 'bootstrap.js'), 'utf8');
    const outFiles = (await fs.readdir(outDir)).sort();
    assert.equal(outFiles.length, 13);
    const allContents = await Promise.all(
      outFiles.map((fileName) => fs.readFile(path.join(outDir, fileName), 'utf8')),
    );
    const allContent = allContents.join('\n');
    assert.equal(allContent.includes('\r\n'), false);
    assert.equal(/http:\/\/127\.0\.0\.1:\d+/.test(allContent), false);
    assert.ok(indexContent.includes('module.exports = setup;'), 'v4 bundle entry must export setup function');
    assert.ok(bootstrapContent.includes('host.statusbar'), 'v4 bundle must provide host.statusbar service');
    assert.ok(allContent.includes('registerSettingsPage'), 'v4 bundle must register Tier-1 settings page');
    assert.ok(allContent.includes('registerCommand'), 'v4 bundle must register Tier-1 commands');
    assert.equal(/hostProfileId/.test(allContent), false, 'v4 bundle must not inspect raw hostProfileId');
    assert.equal(/GM_xmlhttpRequest/.test(allContent), false, 'v4 bundle must not probe GM_xmlhttpRequest directly');
    const verifyRes = await buildStaticRenderer({ outDir, check: true });
    assert.equal(verifyRes.ok, true);
    assert.equal(verifyRes.sha256, writeRes.sha256);

    // Tampered file on disk must fail --check with ERR_RENDERER_BUNDLE_OUT_OF_SYNC
    const indexPath = path.join(outDir, 'index.js');
    const origIndex = await fs.readFile(indexPath, 'utf8');
    await fs.writeFile(indexPath, `${origIndex}// drift\n`, 'utf8');
    await assert.rejects(
      () => buildStaticRenderer({ outDir, check: true }),
      /ERR_RENDERER_BUNDLE_OUT_OF_SYNC: mismatch in index\.js/,
    );
    await fs.writeFile(indexPath, origIndex, 'utf8');

    // Extra stale file on disk must fail --check and be removed on rebuild
    const staleFile = path.join(outDir, 'obsolete-legacy.js');
    await fs.writeFile(staleFile, '// stale\n', 'utf8');
    await assert.rejects(
      () => buildStaticRenderer({ outDir, check: true }),
      /ERR_RENDERER_BUNDLE_OUT_OF_SYNC: expected 13 files, found 14/,
    );
    await buildStaticRenderer({ outDir, check: false });
    await assert.rejects(() => fs.stat(staleFile));

    // Manifest integrity.rendererBundleSha256 drift fails --check and auto-syncs on build
    const mockManifestPath = path.join(tmpDir, 'addon-manifest.v4.json');
    await fs.writeFile(
      mockManifestPath,
      `${JSON.stringify({ schemaVersion: 4, integrity: { rendererBundleSha256: '0'.repeat(64) } }, null, 2)}\n`,
      'utf8',
    );
    await assert.rejects(
      () => buildStaticRenderer({ outDir, manifestPath: mockManifestPath, check: true }),
      /ERR_MANIFEST_INTEGRITY_DRIFT/,
    );
    await buildStaticRenderer({ outDir, manifestPath: mockManifestPath, check: false });
    const syncedManifest = JSON.parse(await fs.readFile(mockManifestPath, 'utf8'));
    assert.equal(syncedManifest.integrity.rendererBundleSha256, writeRes.sha256);
    const verifiedManifestRes = await buildStaticRenderer({ outDir, manifestPath: mockManifestPath, check: true });
    assert.equal(verifiedManifestRes.ok, true);
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
}));

test('TC-ADDON-14 (v3.10.0): addon-host-adapter forwards ctx.net port allocation APIs, ports.mjs validates them, and runtime-publisher teardown is race-safe across live Sidecar instances', async () => {
  // 1. addon-host-adapter forwards Extenra v3.9.0 ctx.net port allocation methods & ports.mjs enforces function types
  const calls = [];
  const v3Ctx = {
    apiVersion: 3,
    meta: { pluginId: 'antigravity-statusbar', version: '3.10.0' },
    env: { surface: 'desktop', hostVersion: '3.9.0', layoutMode: 'desktop', capabilities: { hasLocalLoopback: true } },
    ui: {
      mountCanvas: () => ({}),
      injectStyle: () => {},
      removeStyle: () => {},
      openHostBridgeDialog: () => {
        calls.push(['openHostBridgeDialog']);
        return { ok: true, reason: null };
      },
      confirm: async (opts) => {
        calls.push(['confirm', opts.title]);
        return true;
      },
    },
    clipboard: {
      writeText: async (text) => {
        calls.push(['writeClipboardText', text]);
        return { ok: true, reason: null };
      },
    },
    files: {
      exportText: async (opts) => {
        calls.push(['exportText', opts.filename]);
        return { ok: true, filename: opts.filename, reason: null };
      },
      importText: async (opts) => {
        calls.push(['importText', opts.accept]);
        return { ok: true, text: '{}', reason: null };
      },
    },
    dom: {
      unmountSlot: () => true,
      observeMutations: (target, cb, opts) => {
        calls.push(['observeMutations', target, opts]);
        return { takeRecords: () => [], pauseWhile: (fn) => fn(), disconnect: () => {} };
      },
      isElementInsideIgnored: (node) => {
        calls.push(['isElementInsideIgnored', node]);
        return Boolean(node && node.ignored);
      },
    },
    security: {
      redactText: (text) => {
        calls.push(['redactText', text]);
        return String(text).replace(/Bearer\s+\S+/gi, 'Bearer [REDACTED]');
      },
    },
    lifecycle: {
      onDispose: () => {},
      whenDomReady: async () => {
        calls.push(['whenDomReady']);
        return true;
      },
    },
    net: {
      fetch: async (url) => ({ ok: true, url }),
      resolvePort: async (target) => {
        calls.push(['resolvePort', target]);
        return { ok: true, host: '127.0.0.1', port: 49201, origin: 'http://127.0.0.1:49201' };
      },
      allocatePort: async (target, opts) => {
        calls.push(['allocatePort', target, opts]);
        return { ok: true, host: '127.0.0.1', port: 49202, origin: 'http://127.0.0.1:49202' };
      },
      releasePort: async (target) => {
        calls.push(['releasePort', target]);
        return { ok: true, released: true };
      },
      listPorts: async () => {
        calls.push(['listPorts']);
        return { ok: true, ports: [] };
      },
    },
  };
  const adapted = assertRendererHostPort(createAddonHostAdapter(v3Ctx));
  const resolved = await adapted.resolvePort('antigravity-sidecar');
  assert.equal(resolved.port, 49201);
  const allocated = await adapted.allocatePort('antigravity-sidecar', { forceRotate: true });
  assert.equal(allocated.port, 49202);
  const released = await adapted.releasePort('antigravity-sidecar');
  assert.equal(released.released, true);
  const listed = await adapted.listPorts();
  assert.equal(listed.ok, true);
  assert.deepEqual(adapted.openHostBridgeDialog(), { ok: true, reason: null });
  const obsHandle = adapted.observeMutations('body', () => {}, { ignoreHostOwned: true });
  assert.equal(typeof obsHandle.disconnect, 'function');
  assert.equal(adapted.isElementInsideIgnored({ ignored: true }), true);
  assert.equal(adapted.redactText('Authorization: Bearer secret123'), 'Authorization: Bearer [REDACTED]');
  assert.equal(await adapted.whenDomReady(), true);
  assert.equal(await adapted.confirm({ title: 'Delete' }), true);
  assert.deepEqual(await adapted.writeClipboardText('summary'), { ok: true, reason: null });
  assert.deepEqual(await adapted.exportText({ filename: 's.json', content: '{}' }), { ok: true, filename: 's.json', reason: null });
  assert.deepEqual(await adapted.importText({ accept: '.json' }), { ok: true, text: '{}', reason: null });
  assert.deepEqual(calls, [
    ['resolvePort', 'antigravity-sidecar'],
    ['allocatePort', 'antigravity-sidecar', { forceRotate: true }],
    ['releasePort', 'antigravity-sidecar'],
    ['listPorts'],
    ['openHostBridgeDialog'],
    ['observeMutations', 'body', { ignoreHostOwned: true }],
    ['isElementInsideIgnored', { ignored: true }],
    ['redactText', 'Authorization: Bearer secret123'],
    ['whenDomReady'],
    ['confirm', 'Delete'],
    ['writeClipboardText', 'summary'],
    ['exportText', 's.json'],
    ['importText', '.json'],
  ]);

  assert.throws(
    () => assertRendererHostPort({ ...adapted, resolvePort: 'not-a-fn' }),
    /ERR_INVALID_RENDERER_HOST_PORT:invalid_resolvePort/,
  );
  assert.throws(
    () => assertRendererHostPort({ ...adapted, openHostBridgeDialog: 'not-a-fn' }),
    /ERR_INVALID_RENDERER_HOST_PORT:invalid_openHostBridgeDialog/,
  );
  assert.throws(
    () => assertRendererHostPort({ ...adapted, observeMutations: 'not-a-fn' }),
    /ERR_INVALID_RENDERER_HOST_PORT:invalid_observeMutations/,
  );
  assert.throws(
    () => assertRendererHostPort({ ...adapted, isElementInsideIgnored: 'not-a-fn' }),
    /ERR_INVALID_RENDERER_HOST_PORT:invalid_isElementInsideIgnored/,
  );
  assert.throws(
    () => assertRendererHostPort({ ...adapted, redactText: 'not-a-fn' }),
    /ERR_INVALID_RENDERER_HOST_PORT:invalid_redactText/,
  );
  assert.throws(
    () => assertRendererHostPort({ ...adapted, whenDomReady: 'not-a-fn' }),
    /ERR_INVALID_RENDERER_HOST_PORT:invalid_whenDomReady/,
  );
  assert.throws(
    () => assertRendererHostPort({ ...adapted, confirm: 'not-a-fn' }),
    /ERR_INVALID_RENDERER_HOST_PORT:invalid_confirm/,
  );
  assert.throws(
    () => assertRendererHostPort({ ...adapted, writeClipboardText: 'not-a-fn' }),
    /ERR_INVALID_RENDERER_HOST_PORT:invalid_writeClipboardText/,
  );
  assert.throws(
    () => assertRendererHostPort({ ...adapted, exportText: 'not-a-fn' }),
    /ERR_INVALID_RENDERER_HOST_PORT:invalid_exportText/,
  );
  assert.throws(
    () => assertRendererHostPort({ ...adapted, importText: 'not-a-fn' }),
    /ERR_INVALID_RENDERER_HOST_PORT:invalid_importText/,
  );
  assert.throws(
    () => assertRendererHostPort({ ...adapted, sanitizeError: 'not-a-fn' }),
    /ERR_INVALID_RENDERER_HOST_PORT:invalid_sanitizeError/,
  );
  assert.throws(
    () =>
      assertRendererHostPort({
        ...adapted,
        capabilities: { hasStructuredDiagnostics: 'yes' },
      }),
    /ERR_INVALID_RENDERER_HOST_PORT:invalid_hasStructuredDiagnostics/,
  );
  assert.equal(typeof adapted.capabilities.hasStructuredDiagnostics, 'boolean');

  // 2. Race-safe settingsBridge teardown: stale publisher A never clobbers live publisher B (non-secret instanceId)
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'statusbar-race-teardown-'));
  try {
    const pubA = createSettingsBridgePublisher({ hostDataDir: tmpDir });
    const pubB = createSettingsBridgePublisher({ hostDataDir: tmpDir });
    const instanceA = 'sb-1001-aaaa1111';
    const instanceB = 'sb-1002-bbbb2222';

    const bridgePath = await pubA.publish({ baseUrl: 'http://127.0.0.1:49210', instanceId: instanceA });
    await pubB.publish({ baseUrl: 'http://127.0.0.1:49211', instanceId: instanceB });

    // Exiting older instance A calls both teardown() and teardownSync() -> B's active state must survive
    await pubA.teardown();
    let current = JSON.parse(await fs.readFile(bridgePath, 'utf8'));
    assert.equal(current.mode, 'active');
    assert.equal(current.baseUrl, 'http://127.0.0.1:49211');
    assert.equal(current.instanceId, instanceB);
    assert.equal(current.token, undefined);

    pubA.teardownSync();
    current = JSON.parse(await fs.readFile(bridgePath, 'utf8'));
    assert.equal(current.mode, 'active');
    assert.equal(current.instanceId, instanceB);
    assert.equal(current.token, undefined);

    // Unpublished secondary instance C (lastPublishedInstanceId === null) must NEVER clobber active B
    const pubC = createSettingsBridgePublisher({ hostDataDir: tmpDir });
    await pubC.teardown();
    current = JSON.parse(await fs.readFile(bridgePath, 'utf8'));
    assert.equal(current.mode, 'active');
    assert.equal(current.instanceId, instanceB);
    pubC.teardownSync();
    current = JSON.parse(await fs.readFile(bridgePath, 'utf8'));
    assert.equal(current.mode, 'active');
    assert.equal(current.instanceId, instanceB);

    // Live instance B calls teardown() -> cleanly transitions back to standby
    await pubB.teardown();
    current = JSON.parse(await fs.readFile(bridgePath, 'utf8'));
    assert.equal(current.mode, 'standby');
    assert.equal(current.baseUrl, null);
    assert.equal(current.instanceId, null);
    assert.equal(current.token, undefined);

    // Serialized publish + teardown race: teardown queued behind in-flight publish leaves standby,
    // and any subsequent publish after teardown is ignored
    const pubRace = createSettingsBridgePublisher({ hostDataDir: tmpDir });
    const raceInstance = 'sb-1003-cccc3333';
    const p1 = pubRace.publish({ baseUrl: 'http://127.0.0.1:49212', instanceId: raceInstance });
    const t1 = pubRace.teardown();
    const pLate = pubRace.publish({ baseUrl: 'http://127.0.0.1:49213', instanceId: raceInstance });
    await Promise.all([p1, t1, pLate]);
    current = JSON.parse(await fs.readFile(bridgePath, 'utf8'));
    assert.equal(current.mode, 'standby');
    assert.equal(current.instanceId, null);
    assert.equal(current.token, undefined);

    // If runtime bridge file was externally corrupted or removed, teardown recovers cleanly to standby
    await fs.writeFile(bridgePath, '{corrupt', 'utf8');
    await pubA.teardown();
    current = JSON.parse(await fs.readFile(bridgePath, 'utf8'));
    assert.equal(current.mode, 'standby');
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});
