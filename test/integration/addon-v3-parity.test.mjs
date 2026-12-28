import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

import { setupStatusbarV3 } from '../../src/adapters/antigravity/addon/bundle-builder.mjs';
import { veridgerCase, veridgerKind } from '@jaeseongs95/veridger-test-adapter/veridger-sdk.js';

veridgerKind('INT');

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const MANIFEST_PATH = path.join(REPO_ROOT, 'addon-manifest.v4.json');
const TEST_TOKEN = 'v3-parity-sdk-secret-token-32-ok';

function loadAddonsSdk() {
  const req = createRequire(import.meta.url);
  const candidates = [
    '@extenra/sdk',
    path.resolve(REPO_ROOT, '..', 'extenra', 'packages', 'sdk', 'src', 'index.js'),
  ];
  for (const cand of candidates) {
    try {
      return req(cand);
    } catch {
      // Try next candidate
    }
  }
  return null;
}

function flush(ms = 25) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function queryDeep(root, selector) {
  if (!root) return null;
  if (typeof root.querySelector === 'function') {
    const direct = root.querySelector(selector);
    if (direct) return direct;
  }
  const nodes = Array.isArray(root.childNodes) ? root.childNodes : [];
  for (const child of nodes) {
    if (child && child.shadowRoot) {
      const inShadow = queryDeep(child.shadowRoot, selector);
      if (inShadow) return inShadow;
    }
    const nested = queryDeep(child, selector);
    if (nested) return nested;
  }
  return null;
}

function findDeepByClass(root, className) {
  if (!root) return null;
  if (typeof root.className === 'string' && root.className.split(/\s+/).includes(className)) {
    return root;
  }
  if (root.shadowRoot) {
    const inShadow = findDeepByClass(root.shadowRoot, className);
    if (inShadow) return inShadow;
  }
  const nodes = Array.isArray(root.childNodes) ? root.childNodes : [];
  for (const child of nodes) {
    const found = findDeepByClass(child, className);
    if (found) return found;
  }
  return null;
}

function appendConversationInputBox(doc, sessionId) {
  const view = doc.createElement('div');
  view.setAttribute('data-testid', 'conversation-view');
  view.setAttribute('data-cascade-id', sessionId);
  const box = doc.createElement('div');
  box.setAttribute('data-testid', 'agent-input-box');
  box.offsetParent = doc.body;
  view.appendChild(box);
  doc.body.appendChild(view);
  return { view, box };
}

test('TC-V3-PARITY-01 (Desktop): @extenra/sdk createTestHost({ surface: "desktop" }) verifies host.statusbar delegation, ctx.net.fetch, Tier 1/2 overlays, mobile sheet, and clean dispose', async (t) => {
  const sdk = loadAddonsSdk();
  if (!sdk || typeof sdk.createTestHost !== 'function') {
    if (process.env.REQUIRE_ADDONS_SDK === '1') {
      assert.fail('REQUIRE_ADDONS_SDK=1 set, but @extenra/sdk could not be loaded');
    }
    t.skip('@extenra/sdk sibling repo is not present on this CI runner');
    return;
  }

  const manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));
  const netCalls = [];
  let storedSettings = {
    locale: 'ko',
    autoCompact: true,
    compactPrompt: '핵심만 요약',
    defaultCustomLimit: 200000,
    modelLimits: [{ model: 'Gemini 4 Neon (High)', limit: 128000 }],
    sessions: [{ sessionId: 'sess-sdk-desktop', limit: 256000 }],
    customButtons: [],
    disabledRuntimeAddonIds: [],
  };

  const host = sdk.createTestHost({
    surface: 'desktop',
    viewport: { width: 1280, height: 800 },
    locale: 'ko',
    themeMode: 'dark',
    initialPortAllocations: {
      'antigravity-statusbar': {
        'antigravity-sidecar': 43210,
      },
    },
    initialSettings: {
      'antigravity-statusbar': {
        status: 'ok',
        data: {
          mode: 'active',
          baseUrl: 'http://127.0.0.1:43210',
          instanceId: 'sb-4101-11112222',
        },
      },
    },
    netHandler: (_pluginId, url, init) => {
      const pathname = new URL(url).pathname;
      const body = JSON.parse(init?.body || '{}');
      netCalls.push({ url, pathname, body, token: init?.headers?.['x-statusbar-token'] });
      if (pathname === '/api/settings/get') {
        return { ok: true, status: 200, bodyText: JSON.stringify(storedSettings) };
      }
      if (pathname === '/api/settings/update') {
        if (typeof body.autoCompact === 'boolean') storedSettings = { ...storedSettings, autoCompact: body.autoCompact };
        if (typeof body.compactPrompt === 'string') storedSettings = { ...storedSettings, compactPrompt: body.compactPrompt };
        if (body.defaultCustomLimit !== undefined) storedSettings = { ...storedSettings, defaultCustomLimit: body.defaultCustomLimit };
        if (Array.isArray(body.modelLimits)) {
          storedSettings = { ...storedSettings, modelLimits: body.modelLimits.map((m) => ({ model: m.model, limit: m.limit })) };
        }
        if (body.modelLimit) {
          const rest = storedSettings.modelLimits.filter((m) => m.model !== body.modelLimit.model);
          if (body.modelLimit.limit !== null) rest.push({ model: body.modelLimit.model, limit: body.modelLimit.limit });
          storedSettings = { ...storedSettings, modelLimits: rest };
        }
        if (body.sessionLimit) {
          const rest = storedSettings.sessions.filter((s) => s.sessionId !== body.sessionLimit.sessionId);
          if (body.sessionLimit.limit !== null) rest.push({ sessionId: body.sessionLimit.sessionId, limit: body.sessionLimit.limit });
          storedSettings = { ...storedSettings, sessions: rest };
        }
        return { ok: true, status: 200, bodyText: JSON.stringify(storedSettings) };
      }
      if (pathname === '/api/quota') {
        return {
          ok: true,
          status: 200,
          bodyText: JSON.stringify({
            available: true,
            stale: false,
            groups: [
              {
                label: 'Gemini Models',
                buckets: [
                  { window: '5h', remainingPercent: 88, resetTime: '2026-11-26T15:00:00Z' },
                  { window: 'weekly', remainingPercent: 72, resetTime: '2026-11-30T00:00:00Z' },
                ],
              },
            ],
          }),
        };
      }
      if (pathname === '/api/sessions') {
        return { ok: true, status: 200, bodyText: JSON.stringify({ sessions: [{ sessionId: 'sess-sdk-desktop' }] }) };
      }
      if (pathname === '/api/snapshot') {
        return {
          ok: true,
          status: 200,
          bodyText: JSON.stringify({
            sessionId: body.sessionId,
            usedTokens: 128000,
            effectiveLimit: 256000,
            maxContextTokens: 512000,
            usagePercent: 50,
            cacheHitPercent: 91,
            modelName: 'Gemini 4 Neon (High)',
            stepCount: 18,
            limitSource: 'session',
            customLimit: 256000,
            isClampedByHost: false,
            compactPrompt: storedSettings.compactPrompt,
            compaction: { inProgress: false, lastError: null },
            tokenBreakdown: [
              { label: 'Chat Messages', tokens: 96000 },
              { label: 'System', tokens: 32000 },
            ],
          }),
        };
      }
      return { ok: true, status: 200, bodyText: JSON.stringify({ ok: true }) };
    },
  });

  appendConversationInputBox(host.doc, 'sess-sdk-desktop');

  let mountedApp = null;
  const ctx = await host.mountPlugin(manifest, (pluginCtx) => {
    // v3.0.3: Boot credential-free and receive dynamic Sidecar port + token strictly via ctx.settingsBridge
    mountedApp = setupStatusbarV3(pluginCtx, {
      doc: host.doc,
      win: host.win,
      pollConfig: { normalPollMs: 60_000, quotaPollMs: 60_000 },
    });
  });

  try {
    await flush(40);

    // 1. Desktop env capabilities, TestHarnessV1 contract, ctx.settingsBridge & tokenless ctx.net.fetch routing
    assert.equal(host.testHarnessVersion, 1, '@extenra/sdk v6.1.0 must expose TestHarnessV1');
    assert.equal(ctx.env.surface, 'desktop');
    assert.equal(ctx.env.capabilities.hasLocalLoopback, true);
    assert.equal(ctx.env.capabilities.hasSettingsBridge, true);
    assert.equal(ctx.env.capabilities.hasStructuredDiagnostics, true);
    assert.equal(mountedApp.hostPort.capabilities.hasStructuredDiagnostics, true);
    assert.equal(typeof mountedApp.hostPort.sanitizeError, 'function');
    assert.ok(ctx.settingsBridge, 'v3.0.3 trusted Desktop context must expose ctx.settingsBridge');
    assert.ok(
      netCalls.some((c) => c.url === 'http://127.0.0.1:43210/api/snapshot' && c.token === undefined),
      'Statusbar v5.0.0 must route dynamic port from ctx.settingsBridge via tokenless broker ctx.net.fetch',
    );
    assert.ok(netCalls.some((c) => c.url === 'http://127.0.0.1:43210/api/quota'));

    // settingsBridge.rejectSecrets: true MUST reject any attempt to persist plaintext token
    const rejectedSecretSave = await ctx.settingsBridge.save({
      mode: 'active',
      baseUrl: 'http://127.0.0.1:43210',
      token: TEST_TOKEN,
    });
    assert.equal(rejectedSecretSave.ok, false);
    assert.equal(rejectedSecretSave.reason, 'ERR_SETTINGS_PLAINTEXT_SECRET_FORBIDDEN');

    // Dynamic host-owned port rotation + secret-free ctx.settingsBridge update switches live target without restart
    const rotatedLease = await ctx.net.allocatePort('antigravity-sidecar', { forceRotate: true });
    assert.equal(rotatedLease.ok, true);
    const savedRotated = await ctx.settingsBridge.save({
      mode: 'active',
      baseUrl: rotatedLease.origin,
      instanceId: 'sb-4101-11112222',
    });
    assert.equal(savedRotated.ok, true);
    await flush(50);
    assert.ok(
      netCalls.some((c) => c.url === `${rotatedLease.origin}/api/snapshot` && c.token === undefined),
      'Host port rotation + live secret-free ctx.settingsBridge update must switch Sidecar loopback port cleanly',
    );

    // 2. Well-known `host.statusbar` delegation accepts another plugin's `ctx.ui.registerStatusItem()`
    const peerManifest = {
      schemaVersion: 4,
      apiVersion: 3,
      pluginId: 'peer-translator',
      displayName: 'Peer Translator',
      version: '1.0.0',
      trustLevel: 'restricted',
      capabilities: ['renderer'],
      entry: { rendererBundle: { rootDir: 'src', entryFile: 'index.js', format: 'cjs' }, mainHookScript: null },
      permissions: { ui: { statusItems: true } },
    };
    let peerClickPayload = null;
    let peerItemHandle = null;
    let peerHasDirectService = null;
    let peerDirectCallError = null;
    await host.mountPlugin(peerManifest, (peerCtx) => {
      peerHasDirectService = peerCtx.services.has('host.statusbar');
      try {
        peerCtx.services.call('host.statusbar', 'removeItem', 'peer-translator', 'mode');
      } catch (err) {
        peerDirectCallError = err?.message || String(err);
      }
      peerItemHandle = peerCtx.ui.registerStatusItem({
        id: 'mode',
        label: '번역:구글',
        icon: '🌐',
        badge: 'KO',
        tooltip: 'Translator mode',
        align: 'right',
        priority: 15,
        onClick(ev) {
          peerClickPayload = ev;
        },
      });
    });

    assert.equal(peerHasDirectService, false, 'Peer plugin must NOT have direct service access to host.statusbar');
    assert.match(String(peerDirectCallError || ''), /ERR_SERVICE_CALLER_FORBIDDEN|ERR_SERVICE_CONSUME_NOT_DECLARED/);
    assert.equal(
      host.getStatusItems({ pluginId: 'peer-translator' })[0]?.delegated,
      true,
      'Host must delegate to host.statusbar instead of creating fallback bar items',
    );
    const delegatedBtn = queryDeep(host.doc.body, '[data-status-plugin-id="peer-translator"]');
    assert.ok(delegatedBtn, 'Peer plugin status item must render inside statusbar ShadowRoot via host.statusbar service');
    assert.ok(delegatedBtn.textContent.includes('번역:구글'));
    assert.ok(delegatedBtn.textContent.includes('KO'));

    // Update delegated item in place
    peerItemHandle.update({ label: '번역:DeepL', badge: 'EN' });
    const updatedBtn = queryDeep(host.doc.body, '[data-status-plugin-id="peer-translator"]');
    assert.ok(updatedBtn.textContent.includes('번역:DeepL'));
    assert.ok(updatedBtn.textContent.includes('EN'));

    // Trusted click forwards modifiers back to peer plugin WITHOUT leaking raw Shadow DOM anchorEl
    updatedBtn.click({ shiftKey: true });
    assert.ok(peerClickPayload, 'Clicking delegated status item must invoke peer plugin onClick');
    assert.equal(peerClickPayload.shiftKey, true);
    assert.equal(peerClickPayload.anchorEl, null, 'Peer plugin must NEVER receive raw Shadow DOM anchorEl');

    // Dispose peer status item removes it from statusbar
    peerItemHandle.dispose();
    assert.equal(queryDeep(host.doc.body, '[data-status-plugin-id="peer-translator"]'), null);

    // 3. Tier-1 Unified Settings Page registered with Extenra v3.3.2+ header locale switch & dynamic getTitle
    const pages = host.getSettingsPages();
    const statusbarPageMeta = pages.find((p) => p.pluginId === 'antigravity-statusbar' && p.id === 'settings');
    assert.ok(statusbarPageMeta);
    assert.equal(statusbarPageMeta.title, '상태바');
    assert.equal(statusbarPageMeta.showLocaleSwitch, true);
    const settingsHandle = mountedApp.runtime.openSettings();
    assert.ok(settingsHandle, 'openSettings must open Tier-1 registered settings page');
    assert.equal(settingsHandle.getElementById('set-remote-bridge-sec'), null, 'Desktop settings page must NOT render Remote Host Bridge section');
    assert.equal(settingsHandle.getElementById('set-remote-url'), null);
    assert.equal(settingsHandle.getElementById('set-remote-token'), null);
    assert.equal(settingsHandle.getElementById('set-lang-sec'), null, 'Settings body must NOT render redundant bottom language section');
    assert.equal(settingsHandle.getElementById('set-lang-select'), null, 'Settings body must NOT render duplicate language control');
    const defaultStatusEl = settingsHandle.getElementById('gm-default-status');
    assert.ok(defaultStatusEl, 'Unified Desktop settings canvas must show live global default directly inline');
    assert.ok(defaultStatusEl.textContent.includes('200.0K'));
    const modelsListEl = settingsHandle.getElementById('gm-models-list');
    assert.ok(modelsListEl && modelsListEl.textContent.includes('Gemini 4 Neon (High)'));
    assert.ok(settingsHandle.getElementById('set-autocompact-toggle'));

    // Extenra v6.1.0 closed Shadow DOM header [한국어|EN] switch & dynamic getTitle sync via TestHarnessV1
    const getSettingsOverlay = () =>
      host
        .getOverlays({ pluginId: 'antigravity-statusbar' })
        .find((ov) => ov.id === settingsHandle.overlayId);
    let settingsOv = getSettingsOverlay();
    assert.ok(settingsOv, 'TestHarnessV1 getOverlays() must expose open Settings overlay');
    assert.equal(settingsOv.title, '상태바');
    assert.equal(settingsOv.localeSwitch?.visible, true, 'Settings header must mount host-owned [한국어|EN] locale switch');
    assert.equal(settingsOv.localeSwitch?.koLabel, '한국어');
    assert.equal(settingsOv.localeSwitch?.enLabel, 'EN');
    assert.equal(settingsOv.localeSwitch?.koPressed, true);
    assert.equal(settingsOv.localeSwitch?.enPressed, false);

    // Clicking EN in the host header via TestHarnessV1 updates global host locale, Settings header title, and body schema
    const enClick = host.triggerOverlayNode(
      settingsHandle.overlayId,
      { headerControl: 'locale-en' },
      { type: 'click', trusted: true },
    );
    assert.equal(enClick.ok, true);
    assert.equal(mountedApp.i18n.getLocale(), 'en');
    assert.equal(host.getHostLocale(), 'en');
    settingsOv = getSettingsOverlay();
    assert.equal(settingsOv?.title, 'Statusbar');
    assert.equal(settingsOv?.localeSwitch?.enPressed, true);
    assert.equal(settingsOv?.localeSwitch?.koPressed, false);
    assert.ok(
      netCalls.some((c) => c.pathname === '/api/settings/update' && c.body?.locale === 'en'),
      'Header locale change must sync persisted locale to Sidecar',
    );
    // Clicking 한국어 in the host header switches back cleanly
    const koClick = host.triggerOverlayNode(
      settingsHandle.overlayId,
      { headerControl: 'locale-ko' },
      { type: 'click', trusted: true },
    );
    assert.equal(koClick.ok, true);
    assert.equal(mountedApp.i18n.getLocale(), 'ko');
    settingsOv = getSettingsOverlay();
    assert.equal(settingsOv?.title, '상태바');
    assert.equal(settingsOv?.localeSwitch?.koPressed, true);
    assert.equal(settingsOv?.localeSwitch?.enPressed, false);

    // External host.setLocale('en' -> 'ko') broadcast (e.g. from Addon Manager) stays synchronized
    assert.equal(typeof host.setLocale, 'function', '@extenra/sdk test host must expose setLocale()');
    host.setLocale('en');
    assert.equal(mountedApp.i18n.getLocale(), 'en');
    settingsOv = getSettingsOverlay();
    assert.equal(settingsOv?.title, 'Statusbar');
    assert.equal(settingsOv?.localeSwitch?.enPressed, true);
    assert.equal(settingsOv?.localeSwitch?.koPressed, false);
    host.setLocale('ko');
    assert.equal(mountedApp.i18n.getLocale(), 'ko');
    settingsOv = getSettingsOverlay();
    assert.equal(settingsOv?.title, '상태바');
    assert.equal(settingsOv?.localeSwitch?.koPressed, true);
    assert.equal(settingsOv?.localeSwitch?.enPressed, false);
    assert.equal(settingsHandle.getElementById('set-compact-prompt'), null);
    assert.ok(settingsHandle.getElementById('set-compact-silent-note'), 'Settings must render pure /compact silent note');
    // Global Context Limits default & per-model editors are directly inline (zero nested modal or extra hop)
    assert.ok(settingsHandle.getElementById('gm-default-input'), 'Unified Settings canvas must expose inline global default input');
    assert.ok(settingsHandle.getElementById('gm-model-save-btn'), 'Unified Settings canvas must expose inline per-model save button');
    assert.equal(settingsHandle.getElementById('set-lang-select'), null);
    settingsHandle.close();

    // 4. Tier-3 Quick Popover via ui.openPopup (2-tab Context/Settings) + focus stability + <=640px mobile sheet
    const popupHandle = mountedApp.runtime.openContextPopup();
    assert.ok(popupHandle, 'openContextPopup must return OverlayHandle');
    assert.ok(popupHandle.getElementById('pop-tab-context'));
    assert.ok(popupHandle.getElementById('pop-tab-settings'));
    assert.ok(popupHandle.getElementById('set-global-summary')?.textContent?.includes('200.0K'));
    const customInputNode = popupHandle.getElementById('ctx-custom-input');
    assert.ok(customInputNode);
    const inputControl =
      String(customInputNode.tagName || '').toLowerCase() === 'input'
        ? customInputNode
        : customInputNode.querySelector('input');
    assert.ok(inputControl);
    inputControl.focus();
    inputControl.value = '180000';
    // Background render/update must NOT overwrite focused input
    mountedApp.runtime.render();
    assert.equal(inputControl.value, '180000', 'In-place update must preserve focused input value');
    // Mobile viewport switch triggers host PlacementEngine bottom-sheet layout
    host.setViewport(480, 800);
    const mobilePlacement = popupHandle.getPlacement();
    assert.equal(mobilePlacement.zone, 'sheet', 'Narrow viewport <=640px must switch popup to bottom sheet');
    assert.equal(mobilePlacement.autoMobileSheet, true);
    popupHandle.close();

    // 5. Tier-2 Global Limits Modal via ui.openModal
    const modalHandle = mountedApp.runtime.openGlobalLimits();
    assert.ok(modalHandle);
    assert.ok(modalHandle.getElementById('gm-override-alert'));
    assert.ok(modalHandle.getElementById('gm-default-input'));
    modalHandle.close();

    // 6. Tier-1 Commands registered
    const cmds = ctx.ui.listCommands();
    for (const actionId of ['open-settings', 'open-global-limits', 'refresh-quota', 'compact-now', 'check-updates']) {
      assert.ok(
        cmds.some((c) => c.pluginId === 'antigravity-statusbar' && c.actionId === actionId),
        `Expected Tier-1 command "${actionId}"`,
      );
    }

    // 7. Dispose cleans up signal, services, and ALL mounted artifacts (TestHarnessV1 zero-leak check)
    assert.deepEqual(host.getErrors({ pluginId: 'antigravity-statusbar' }), []);
    host.disposePlugin('antigravity-statusbar');
    assert.equal(ctx.lifecycle.signal.aborted, true, 'disposePlugin must abort ctx.lifecycle.signal');
    const postDisposeArtifacts = host.getMountedArtifactSummary('antigravity-statusbar');
    assert.equal(postDisposeArtifacts.ownerNodeCount, 0);
    assert.equal(postDisposeArtifacts.slotCount, 0);
    assert.equal(postDisposeArtifacts.overlayCount, 0);
    assert.equal(postDisposeArtifacts.toastCount, 0);
    assert.equal(postDisposeArtifacts.dialogCount, 0);
    assert.equal(postDisposeArtifacts.settingsPageCount, 0);
    assert.equal(postDisposeArtifacts.styleCount, 0);
    assert.equal(postDisposeArtifacts.activeObserverCount, 0);
    assert.equal(postDisposeArtifacts.activeListenerCount, 0);
    assert.equal(postDisposeArtifacts.activeTimerCount, 0);
  } finally {
    host.disposePlugin('antigravity-statusbar');
  }
});

test('TC-V3-PARITY-02 (Remote Web, Host Bridge Disconnected): @extenra/sdk v3.1.1 createTestHost({ surface: "remote-web", remoteBridgeConnected: false }) renders read-only Host Bridge guidance with zero URL/token inputs and zero fetches', async (t) => {
  const sdk = loadAddonsSdk();
  if (!sdk || typeof sdk.createTestHost !== 'function') {
    if (process.env.REQUIRE_ADDONS_SDK === '1') {
      assert.fail('REQUIRE_ADDONS_SDK=1 set, but @extenra/sdk could not be loaded');
    }
    t.skip('@extenra/sdk sibling repo is not present on this CI runner');
    return;
  }

  const manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));
  const netCalls = [];
  const host = sdk.createTestHost({
    surface: 'remote-web',
    remoteBridgeConnected: false,
    viewport: { width: 390, height: 844 },
    locale: 'ko',
    themeMode: 'light',
    netHandler: (_pluginId, url) => {
      netCalls.push(url);
      return { ok: false, reason: 'ERR_REMOTE_HOST_NOT_CONNECTED' };
    },
  });

  let mountedApp = null;
  const hostEventListeners = new Map();
  const remoteBridgeListeners = new Set();
  const ctx = await host.mountPlugin(manifest, (pluginCtx) => {
    const wrappedEnv =
      pluginCtx?.env && typeof pluginCtx.env.onRemoteBridgeChange === 'function'
        ? {
            ...pluginCtx.env,
            onRemoteBridgeChange(handler) {
              remoteBridgeListeners.add(handler);
              const unsub = pluginCtx.env.onRemoteBridgeChange(handler);
              return () => {
                remoteBridgeListeners.delete(handler);
                if (typeof unsub === 'function') unsub();
              };
            },
          }
        : pluginCtx?.env;
    const wrappedEvents =
      pluginCtx?.events && typeof pluginCtx.events.on === 'function'
        ? {
            ...pluginCtx.events,
            on(topic, handler) {
              if (!hostEventListeners.has(topic)) hostEventListeners.set(topic, new Set());
              hostEventListeners.get(topic).add(handler);
              const unsub = pluginCtx.events.on(topic, handler);
              return () => {
                hostEventListeners.get(topic)?.delete(handler);
                if (typeof unsub === 'function') unsub();
              };
            },
          }
        : pluginCtx?.events;
    const wrappedCtx = {
      ...pluginCtx,
      env: wrappedEnv,
      events: wrappedEvents,
    };
    mountedApp = setupStatusbarV3(wrappedCtx, {
      doc: host.doc,
      win: host.win,
      pollConfig: { normalPollMs: 60_000, quotaPollMs: 60_000 },
    });
  });

  const emitRemoteBridgeChanged = (payload) => {
    if (typeof host.emitHostEvent === 'function') {
      host.emitHostEvent('host:remote-bridge-changed', payload);
      return;
    }
    if (remoteBridgeListeners.size > 0) {
      for (const cb of remoteBridgeListeners) {
        cb(payload);
      }
      return;
    }
    try {
      ctx.events.emit('host:remote-bridge-changed', payload);
    } catch (err) {
      if (String(err?.message || '').includes('ERR_RESERVED_HOST_EVENT_TOPIC')) {
        for (const cb of hostEventListeners.get('host:remote-bridge-changed') || []) {
          cb(payload);
        }
        return;
      }
      throw err;
    }
  };

  try {
    await flush(40);

    // 1. Remote Web v3.1.1 offline capabilities & zero network calls
    assert.equal(ctx.env.surface, 'remote-web');
    assert.equal(ctx.env.capabilities.hasRemoteHostBridge, false);
    assert.equal(ctx.env.capabilities.hasLocalLoopback, false);
    assert.equal(ctx.env.capabilities.hasNetHttps, false);
    assert.equal(netCalls.length, 0, 'Disconnected Remote Web Host Bridge must issue zero Sidecar calls');

    // 2. Settings page shows read-only Host Bridge guidance and ZERO URL/token inputs
    const settingsHandle = mountedApp.runtime.openSettings();
    assert.ok(settingsHandle);
    const bridgeSec = settingsHandle.getElementById('set-remote-bridge-sec');
    assert.ok(bridgeSec, 'Remote Web settings page must show read-only Remote Host Bridge section');
    assert.equal(bridgeSec.hidden, false);
    assert.equal(settingsHandle.getElementById('set-remote-url'), null, 'Plugin-owned Sidecar URL input must be removed');
    assert.equal(settingsHandle.getElementById('set-remote-token'), null, 'Plugin-owned X-Statusbar-Token input must be removed');
    assert.equal(settingsHandle.getElementById('set-remote-connect-btn'), null);
    assert.equal(settingsHandle.getElementById('set-remote-disconnect-btn'), null);

    const badgeEl = settingsHandle.getElementById('set-remote-bridge-badge');
    const statusEl = settingsHandle.getElementById('set-remote-bridge-status');
    assert.ok(badgeEl && badgeEl.textContent.includes('Host Bridge 미연결'));
    assert.ok(statusEl && statusEl.textContent.includes('호스트 브리지'));
    settingsHandle.close();

    // 3. host.statusbar delegation still works on Remote Web while offline
    const peerManifest = {
      schemaVersion: 4,
      apiVersion: 3,
      pluginId: 'remote-peer-offline',
      displayName: 'Remote Peer Offline',
      version: '1.0.0',
      trustLevel: 'restricted',
      capabilities: ['renderer'],
      entry: { rendererBundle: { rootDir: 'src', entryFile: 'index.js', format: 'cjs' }, mainHookScript: null },
      permissions: { ui: { statusItems: true } },
    };
    await host.mountPlugin(peerManifest, (peerCtx) => {
      peerCtx.ui.registerStatusItem({ id: 'ping', label: 'Ping', badge: 'OK' });
    });
    assert.equal(
      host.getStatusItems({ pluginId: 'remote-peer-offline' })[0]?.delegated,
      true,
    );
    assert.ok(queryDeep(host.doc.body, '[data-status-plugin-id="remote-peer-offline"]'));

    host.disposePlugin('antigravity-statusbar');
    assert.equal(ctx.lifecycle.signal.aborted, true);
  } finally {
    host.disposePlugin('antigravity-statusbar');
  }
});

test('TC-V3-PARITY-03 (Remote Web, Host Bridge Connected): @extenra/sdk v3.1.1 createTestHost({ surface: "remote-web", remoteBridgeConnected: true }) routes localLoopback transparently via ctx.net.fetch + ctx.settingsBridge and reacts to host:remote-bridge-changed & ERR_REMOTE_HOST_NOT_CONNECTED', async (t) => {
  const sdk = loadAddonsSdk();
  if (!sdk || typeof sdk.createTestHost !== 'function') {
    if (process.env.REQUIRE_ADDONS_SDK === '1') {
      assert.fail('REQUIRE_ADDONS_SDK=1 set, but @extenra/sdk could not be loaded');
    }
    t.skip('@extenra/sdk sibling repo is not present on this CI runner');
    return;
  }

  const manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));
  const netCalls = [];
  let simulateBridgeDropped = false;
  const host = sdk.createTestHost({
    surface: 'remote-web',
    remoteBridgeConnected: true,
    viewport: { width: 390, height: 844 },
    locale: 'ko',
    themeMode: 'light',
    initialSettings: {
      'antigravity-statusbar': {
        status: 'ok',
        data: {
          mode: 'active',
          baseUrl: 'http://127.0.0.1:43210',
          instanceId: 'sb-4101-11112222',
        },
      },
    },
    netHandler: (_pluginId, url, init) => {
      const parsed = new URL(url);
      netCalls.push({ url, pathname: parsed.pathname, token: init?.headers?.['x-statusbar-token'] });
      if (simulateBridgeDropped) {
        return { ok: false, reason: 'ERR_REMOTE_HOST_NOT_CONNECTED' };
      }
      if (parsed.pathname === '/api/settings/get') {
        return { ok: true, status: 200, bodyText: JSON.stringify({ locale: 'ko', autoCompact: true, customButtons: [], disabledRuntimeAddonIds: [] }) };
      }
      if (parsed.pathname === '/api/quota') {
        return { ok: true, status: 200, bodyText: JSON.stringify({ available: false, groups: [], stale: false }) };
      }
      if (parsed.pathname === '/api/sessions') {
        return { ok: true, status: 200, bodyText: JSON.stringify({ sessions: [{ sessionId: 'sess-remote-sdk' }] }) };
      }
      return {
        ok: true,
        status: 200,
        bodyText: JSON.stringify({
          sessionId: 'sess-remote-sdk',
          usedTokens: 64000,
          effectiveLimit: 200000,
          maxContextTokens: 512000,
          usagePercent: 32,
          compaction: { inProgress: false, lastError: null },
        }),
      };
    },
  });

  let mountedApp = null;
  const hostEventListeners = new Map();
  const remoteBridgeListeners = new Set();
  const ctx = await host.mountPlugin(manifest, (pluginCtx) => {
    const wrappedEnv =
      pluginCtx?.env && typeof pluginCtx.env.onRemoteBridgeChange === 'function'
        ? {
            ...pluginCtx.env,
            onRemoteBridgeChange(handler) {
              remoteBridgeListeners.add(handler);
              const unsub = pluginCtx.env.onRemoteBridgeChange(handler);
              return () => {
                remoteBridgeListeners.delete(handler);
                if (typeof unsub === 'function') unsub();
              };
            },
          }
        : pluginCtx?.env;
    const wrappedEvents =
      pluginCtx?.events && typeof pluginCtx.events.on === 'function'
        ? {
            ...pluginCtx.events,
            on(topic, handler) {
              if (!hostEventListeners.has(topic)) hostEventListeners.set(topic, new Set());
              hostEventListeners.get(topic).add(handler);
              const unsub = pluginCtx.events.on(topic, handler);
              return () => {
                hostEventListeners.get(topic)?.delete(handler);
                if (typeof unsub === 'function') unsub();
              };
            },
          }
        : pluginCtx?.events;
    const wrappedCtx = {
      ...pluginCtx,
      env: wrappedEnv,
      events: wrappedEvents,
    };
    mountedApp = setupStatusbarV3(wrappedCtx, {
      doc: host.doc,
      win: host.win,
      pollConfig: { normalPollMs: 60_000, quotaPollMs: 60_000 },
    });
  });

  const emitRemoteBridgeChanged = (payload) => {
    if (typeof host.emitHostEvent === 'function') {
      host.emitHostEvent('host:remote-bridge-changed', payload);
      return;
    }
    if (remoteBridgeListeners.size > 0) {
      for (const cb of remoteBridgeListeners) {
        cb(payload);
      }
      return;
    }
    try {
      ctx.events.emit('host:remote-bridge-changed', payload);
    } catch (err) {
      if (String(err?.message || '').includes('ERR_RESERVED_HOST_EVENT_TOPIC')) {
        for (const cb of hostEventListeners.get('host:remote-bridge-changed') || []) {
          cb(payload);
        }
        return;
      }
      throw err;
    }
  };

  try {
    // Mount an active Remote Web conversation view (with remote-session placeholder)
    const remoteConv = host.doc.createElement('div');
    remoteConv.setAttribute('data-testid', 'conversation-view');
    remoteConv.setAttribute('data-cascade-id', 'remote-session');
    const remoteBox = host.doc.createElement('div');
    remoteBox.setAttribute('data-testid', 'agent-input-box');
    remoteBox.offsetParent = host.doc.body;
    remoteConv.appendChild(remoteBox);
    host.doc.body.appendChild(remoteConv);
    mountedApp.runtime.mountToActiveBox({ force: true });
    await flush(50);

    // 1. Remote Web v3.1.1 connected capabilities mirror Desktop localLoopback + settingsBridge transparently
    assert.equal(ctx.env.surface, 'remote-web');
    assert.equal(ctx.env.capabilities.hasRemoteHostBridge, true);
    assert.equal(ctx.env.capabilities.hasLocalLoopback, true);
    assert.equal(ctx.env.capabilities.hasNetHttps, false);
    assert.equal(typeof ctx.net?.fetch, 'function');
    assert.ok(
      netCalls.some((c) => c.url === 'http://127.0.0.1:43210/api/snapshot' && c.token === undefined),
      'Remote Web with connected Host Bridge must route Sidecar loopback calls via tokenless broker ctx.net.fetch identically to Desktop',
    );
    assert.equal((await ctx.storage.keys()).length, 0, 'Plugin must NOT store any remote credentials in ctx.storage');

    // 2. Settings page displays read-only connected status with ZERO URL/token inputs
    const settingsHandle = mountedApp.runtime.openSettings();
    assert.ok(settingsHandle);
    assert.equal(settingsHandle.getElementById('set-remote-url'), null);
    assert.equal(settingsHandle.getElementById('set-remote-token'), null);
    const badgeEl = settingsHandle.getElementById('set-remote-bridge-badge');
    const statusEl = settingsHandle.getElementById('set-remote-bridge-status');
    assert.ok(badgeEl && badgeEl.textContent.includes('Host Bridge 연결됨'));
    assert.ok(statusEl && statusEl.textContent.includes('Native Host 원격 브리지'));

    // 3. host:remote-bridge-changed disconnect event immediately transitions UI to offline guidance
    emitRemoteBridgeChanged({ connected: false, baseUrl: null });
    await flush(30);
    assert.ok(badgeEl.textContent.includes('Host Bridge 미연결'));
    assert.ok(statusEl.textContent.includes('호스트 브리지'));

    // 4. host:remote-bridge-changed reconnect event immediately resumes Sidecar polling & updates badge/URL
    const callsBeforeReconnect = netCalls.length;
    emitRemoteBridgeChanged({ connected: true, baseUrl: 'http://127.0.0.1:19384' });
    await flush(50);
    assert.ok(netCalls.length > callsBeforeReconnect, 'Reconnecting Host Bridge must immediately resume Sidecar polling');
    assert.ok(badgeEl.textContent.includes('Host Bridge 연결됨'));
    assert.ok(statusEl.textContent.includes('http://127.0.0.1:19384'));

    // 5. Runtime ERR_REMOTE_HOST_NOT_CONNECTED from ctx.net.fetch drops cleanly back to offline guidance
    simulateBridgeDropped = true;
    await ctx.settingsBridge.save({
      mode: 'active',
      baseUrl: 'http://127.0.0.1:43211',
      instanceId: 'sb-4103-33334444',
    });
    await flush(50);
    assert.ok(badgeEl.textContent.includes('Host Bridge 미연결'));
    assert.ok(statusEl.textContent.includes('호스트 브리지'));
    settingsHandle.close();

    // 6. Clean disposal
    host.disposePlugin('antigravity-statusbar');
    assert.equal(ctx.lifecycle.signal.aborted, true);
  } finally {
    host.disposePlugin('antigravity-statusbar');
  }
});

test('TC-V3-PARITY-05 (Extenra v3.7.0 ctx.updates): Desktop & Remote Web update status, check, apply, onStatusChange, and release archive verification', async (t) => {
  const sdk = loadAddonsSdk();
  if (!sdk || typeof sdk.createTestHost !== 'function') {
    if (process.env.REQUIRE_ADDONS_SDK === '1') {
      assert.fail('REQUIRE_ADDONS_SDK=1 set, but @extenra/sdk could not be loaded');
    }
    t.skip('@extenra/sdk sibling repo is not present on this CI runner');
    return;
  }

  const manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));
  const openedExternal = [];
  let applyRequestedCount = 0;

  // 1. Desktop surface: ctx.updates check -> apply -> trust approval + live emitUpdateStatus
  const desktopHost = sdk.createTestHost({
    surface: 'desktop',
    hostVersion: '3.7.0',
    locale: 'ko',
    themeMode: 'dark',
    onOpenExternal: (url) => {
      openedExternal.push(url);
      return { ok: true, reason: null };
    },
    updateState: {
      'antigravity-statusbar': {
        ok: true,
        supported: true,
        currentVersion: manifest.version,
        latestVersion: '3.10.0',
        updateAvailable: true,
        releaseTag: 'v3.10.0',
        releaseUrl: 'https://github.com/jaeseongs95/antigravity-statusbar/releases/tag/v3.10.0',
        checkedAt: '2026-12-01T06:00:00Z',
        trustedSource: true,
        reason: null,
      },
    },
    onPluginUpdateRequest: (pluginId) => {
      assert.equal(pluginId, 'antigravity-statusbar');
      applyRequestedCount += 1;
      return {
        ok: true,
        supported: true,
        applied: true,
        version: '3.10.0',
        requiresTrustApproval: true,
        verifiedTier: 'release-checksum-verified',
        reason: null,
      };
    },
    initialSettings: {
      'antigravity-statusbar': {
        status: 'ok',
        data: { mode: 'active', baseUrl: 'http://127.0.0.1:43210', instanceId: 'sb-4100-aabbccdd' },
      },
    },
    netHandler: () => ({ ok: true, status: 200, bodyText: '{}' }),
  });

  try {
    appendConversationInputBox(desktopHost.doc, 'sess-upd-desktop');
    let mountedApp = null;
    await desktopHost.mountPlugin(manifest, (addonCtx) => {
      mountedApp = setupStatusbarV3(addonCtx, {
        doc: desktopHost.doc,
        win: desktopHost.win,
        pollConfig: { normalPollMs: 60000, quotaPollMs: 60000 },
      });
    });
    await flush(30);

    const settingsHandle = mountedApp.runtime.openSettings();
    await flush(30);

    const badge = settingsHandle.getElementById('set-update-badge');
    const summary = settingsHandle.getElementById('set-update-summary');
    const checkBtn = settingsHandle.getElementById('set-update-check-btn');
    const applyBtn = settingsHandle.getElementById('set-update-apply-btn');
    const releaseBtn = settingsHandle.getElementById('set-update-release-btn');

    assert.ok(badge && badge.textContent.includes('3.10.0'));
    assert.equal(applyBtn.hidden, false);
    assert.equal(releaseBtn.hidden, false);

    releaseBtn.click();
    assert.deepEqual(openedExternal, [
      'https://github.com/jaeseongs95/antigravity-statusbar/releases/tag/v3.10.0',
    ]);

    applyBtn.click();
    await flush(30);
    assert.equal(applyRequestedCount, 1);
    assert.ok(badge.textContent.includes('신뢰 승인 필요'));
    assert.ok(summary.textContent.includes('3.10.0'));

    if (typeof desktopHost.emitUpdateStatus === 'function') {
      desktopHost.emitUpdateStatus('antigravity-statusbar', {
        ok: true,
        supported: true,
        currentVersion: manifest.version,
        latestVersion: '3.11.0',
        updateAvailable: true,
        releaseTag: 'v3.11.0',
        releaseUrl: 'https://github.com/jaeseongs95/antigravity-statusbar/releases/tag/v3.11.0',
        pendingTrustApproval: false,
      });
      await flush(20);
      assert.ok(badge.textContent.includes('3.11.0'));
      assert.equal(checkBtn.hidden, false);
    }
    settingsHandle.close();
  } finally {
    desktopHost.disposePlugin('antigravity-statusbar');
  }

  // 2. Remote Web surface: ctx.updates returns supported: false / ERR_UPDATE_DESKTOP_ONLY
  const remoteHost = sdk.createTestHost({
    surface: 'remote-web',
    hostVersion: '3.7.0',
    remoteBridgeConnected: false,
    locale: 'ko',
    themeMode: 'dark',
  });
  try {
    let mountedRemote = null;
    await remoteHost.mountPlugin(manifest, (addonCtx) => {
      mountedRemote = setupStatusbarV3(addonCtx, {
        doc: remoteHost.doc,
        win: remoteHost.win,
        pollConfig: { normalPollMs: 60000, quotaPollMs: 60000 },
      });
    });
    await flush(30);
    const remoteSettings = mountedRemote.runtime.openSettings();
    await flush(30);
    const badge = remoteSettings.getElementById('set-update-badge');
    const checkBtn = remoteSettings.getElementById('set-update-check-btn');
    const applyBtn = remoteSettings.getElementById('set-update-apply-btn');
    assert.ok(badge && badge.textContent.includes('데스크톱 전용'));
    assert.equal(checkBtn.hidden, true);
    assert.equal(applyBtn.hidden, true);
    remoteSettings.close();
  } finally {
    remoteHost.disposePlugin('antigravity-statusbar');
  }

  // 3. End-to-end Extenra v3.7.0 strict asset & manifest verification of pack-release.mjs output
  const req = createRequire(import.meta.url);
  const extenraRoot = path.resolve(REPO_ROOT, '..', 'extenra');
  const { extractTarGzSafe } = req(path.join(extenraRoot, 'src', 'runtime', 'main', 'github-addon-installer.js'));
  const {
    createDefaultTrustedSourcesPolicy,
    evaluateTrustedSource,
    verifyReleaseChecksumsAndSignature,
    verifyDownloadedAssetIntegrity,
  } = req(path.join(extenraRoot, 'src', 'runtime', 'main', 'trusted-asset-verifier.js'));
  const { validateAddonManifest } = req(path.join(extenraRoot, 'src', 'core', 'manifest-validator.js'));
  const { createNodeFileSystemPort } = req(path.join(extenraRoot, 'src', 'adapters', 'node-fs-port.js'));
  const { packRelease } = await import('../../scripts/pack-release.mjs');

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'extenra-pack-verify-'));
  try {
    const outDir = path.join(tmpDir, 'release');
    const packed = await packRelease({ repoRoot: REPO_ROOT, outDir, check: false });
    const archiveBuf = fs.readFileSync(packed.archivePath);
    const checksumBuf = fs.readFileSync(packed.checksumPath);

    const policy = createDefaultTrustedSourcesPolicy();
    const sourceRule = evaluateTrustedSource(
      { owner: 'jaeseongs95', repo: 'antigravity-statusbar', pluginId: 'antigravity-statusbar' },
      policy,
    );
    assert.equal(sourceRule.ok, true);

    const releaseAssets = [
      {
        name: packed.archiveName,
        browser_download_url: `https://github.com/jaeseongs95/antigravity-statusbar/releases/download/v${packed.version}/${packed.archiveName}`,
        digest: `sha256:${packed.archiveSha256}`,
      },
      {
        name: packed.checksumName,
        browser_download_url: `https://github.com/jaeseongs95/antigravity-statusbar/releases/download/v${packed.version}/${packed.checksumName}`,
      },
    ];
    const verifyRes = await verifyReleaseChecksumsAndSignature({
      releaseAssets,
      sourceRule,
      policy,
      preferredChecksumName: manifest.update.checksumAsset,
      fetchBufferFn: async () => ({ ok: true, buffer: checksumBuf }),
    });
    assert.equal(verifyRes.ok, true);
    assert.equal(verifyRes.checksumsMap.get(packed.archiveName), packed.archiveSha256);

    const assetCheck = verifyDownloadedAssetIntegrity({
      assetName: packed.archiveName,
      buffer: archiveBuf,
      releaseAsset: releaseAssets[0],
      checksumsMap: verifyRes.checksumsMap,
      requireInChecksums: true,
    });
    assert.equal(assetCheck.ok, true);
    assert.equal(assetCheck.verifiedByChecksums, true);

    const pluginsRoot = path.join(tmpDir, 'plugins');
    const pluginDir = path.join(pluginsRoot, 'antigravity-statusbar');
    const extracted = extractTarGzSafe(archiveBuf, pluginDir);
    assert.ok(extracted.fileCount >= 20);
    assert.equal(fs.existsSync(path.join(pluginDir, 'addon-manifest.v4.json')), true);
    assert.equal(fs.existsSync(path.join(pluginDir, 'package.json')), true);
    assert.equal(fs.existsSync(path.join(pluginDir, 'runtime', 'renderer', 'index.js')), true);
    assert.equal(fs.existsSync(path.join(pluginDir, 'runtime', 'renderer', 'enums.json')), true);
    assert.equal(fs.existsSync(path.join(pluginDir, 'runtime', 'renderer', 'config.json')), true);

    const extractedManifest = JSON.parse(
      fs.readFileSync(path.join(pluginDir, 'addon-manifest.v4.json'), 'utf8'),
    );
    const manifestValidation = validateAddonManifest(extractedManifest, {
      pluginsRootDir: pluginsRoot,
      checkFilesExist: true,
      hostVersion: '6.1.0',
      strictTrustPolicy: true,
      fsPort: createNodeFileSystemPort(),
    });
    assert.equal(manifestValidation.ok, true, `Manifest validation failed: ${JSON.stringify(manifestValidation.errors)}`);

    // 4. Extenra v6.1.0 Merkle renderer bundle snapshot & bundled Acorn 8.19 AnalyzerPolicyV1 must report zero diagnostics
    const { snapshotRendererBundleInMemory } = req(
      path.join(extenraRoot, 'src', 'runtime', 'shared', 'renderer-bundle-snapshot.js'),
    );
    const snap = snapshotRendererBundleInMemory(pluginDir, extractedManifest.entry.rendererBundle);
    assert.equal(snap.fileCount, 13);
    assert.equal(snap.bundleSha256, extractedManifest.integrity.rendererBundleSha256);
    assert.equal(snap.bundleSha256, packed.rendererBundleSha256);
    assert.equal(
      fs.existsSync(path.join(extenraRoot, 'packages', 'sdk', 'dist', 'acorn.cjs')),
      true,
      'Extenra v6.1.0 @extenra/sdk must ship standalone bundled Acorn parser',
    );
    const sdkCli = req(path.join(extenraRoot, 'packages', 'sdk', 'bin', 'ag-addon.js'));
    for (const [relKey, meta] of snap.files.entries()) {
      if (!relKey.endsWith('.js')) continue;
      const astScan = sdkCli.scanUnsafeSinksAst(meta.buf.toString('utf8'));
      assert.deepEqual(
        astScan,
        { ok: true, violations: [], diagnostics: [], policyVersion: 1, policyRevision: '1.0' },
        `Unexpected AST sink violation in ${relKey}`,
      );
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('TC-V3-PARITY-06 (Extenra v3.8.3): trusted addon host-approval update UX, rate-limit/gesture messages, localized bridge copy, and overlay safe-area styles', async (t) => {
  const sdk = loadAddonsSdk();
  if (!sdk || typeof sdk.createTestHost !== 'function') {
    if (process.env.REQUIRE_ADDONS_SDK === '1') {
      assert.fail('REQUIRE_ADDONS_SDK=1 set, but @extenra/sdk could not be loaded');
    }
    t.skip('@extenra/sdk sibling repo is not present on this CI runner');
    return;
  }

  const manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));
  const responses = [
    {
      ok: false,
      supported: true,
      applied: false,
      requiresHostApproval: true,
      reason: 'ERR_TRUSTED_PLUGIN_REQUIRES_HOST_APPROVAL',
    },
    {
      ok: false,
      supported: true,
      applied: false,
      reason: 'ERR_UPDATE_REQUEST_RATE_LIMITED',
    },
    {
      ok: false,
      supported: true,
      applied: false,
      reason: 'ERR_UPDATE_USER_GESTURE_REQUIRED',
    },
  ];
  let respIdx = 0;

  const desktopHost = sdk.createTestHost({
    surface: 'desktop',
    hostVersion: '3.9.2',
    locale: 'ko',
    themeMode: 'dark',
    updateState: {
      'antigravity-statusbar': {
        ok: true,
        supported: true,
        currentVersion: manifest.version,
        latestVersion: '3.11.0',
        updateAvailable: true,
        releaseTag: 'v3.11.0',
        releaseUrl: 'https://github.com/jaeseongs95/antigravity-statusbar/releases/tag/v3.11.0',
        checkedAt: '2026-12-02T04:00:00Z',
        trustedSource: true,
        reason: null,
      },
    },
    onPluginUpdateRequest: () => responses[Math.min(respIdx++, responses.length - 1)],
    initialSettings: {
      'antigravity-statusbar': {
        status: 'ok',
        data: { mode: 'active', baseUrl: 'http://127.0.0.1:43210', instanceId: 'sb-4100-aabbccdd' },
      },
    },
    netHandler: () => ({ ok: true, status: 200, bodyText: '{}' }),
  });

  try {
    appendConversationInputBox(desktopHost.doc, 'sess-v383-upd');
    let mountedApp = null;
    await desktopHost.mountPlugin(manifest, (addonCtx) => {
      mountedApp = setupStatusbarV3(addonCtx, {
        doc: desktopHost.doc,
        win: desktopHost.win,
        pollConfig: { normalPollMs: 60000, quotaPollMs: 60000 },
      });
    });
    await flush(30);

    const settingsHandle = mountedApp.runtime.openSettings();
    await flush(30);

    const badge = settingsHandle.getElementById('set-update-badge');
    const summary = settingsHandle.getElementById('set-update-summary');
    const applyBtn = settingsHandle.getElementById('set-update-apply-btn');
    const feedback = settingsHandle.getElementById('set-feedback');

    // On Extenra >= 3.8.2, trusted addon shows host-approval guidance and hides self-apply CTA
    assert.ok(badge && badge.textContent.includes('3.11.0'));
    assert.equal(applyBtn.hidden, true, 'Self-apply button must stay hidden for trusted addon on Extenra >= 3.8.2');
    assert.ok(summary.textContent.includes('애드온 관리'));

    // Direct requestUpdate returning ERR_TRUSTED_PLUGIN_REQUIRES_HOST_APPROVAL transitions cleanly to warn guidance
    await mountedApp.runtime.requestUpdate();
    await flush(20);
    assert.ok(badge.textContent.includes('호스트 승인 필요'));
    assert.ok(summary.textContent.includes('애드온 관리'));
    assert.equal(feedback.getAttribute('data-variant'), 'success');

    // Clearing updateAvailable without explicit requiresHostApproval flag resets host-approval state back to up-to-date
    desktopHost.emitUpdateStatus('antigravity-statusbar', {
      ok: true,
      supported: true,
      currentVersion: '3.11.0',
      latestVersion: '3.11.0',
      updateAvailable: false,
    });
    await flush(20);
    assert.ok(badge.textContent.includes('최신 버전'));

    // Rate-limited and user-gesture error reasons produce friendly localized guidance (not raw error codes)
    desktopHost.emitUpdateStatus('antigravity-statusbar', {
      ok: true,
      supported: true,
      currentVersion: manifest.version,
      latestVersion: '3.11.0',
      updateAvailable: true,
      requiresHostApproval: false,
    });
    await flush(20);
    await mountedApp.runtime.requestUpdate();
    await flush(20);
    assert.ok(summary.textContent.includes('잠시 후 다시 시도'));

    await mountedApp.runtime.requestUpdate();
    await flush(20);
    assert.ok(summary.textContent.includes('직접 클릭'));

    settingsHandle.close();
  } finally {
    desktopHost.disposePlugin('antigravity-statusbar');
  }

  // Verify Remote Web localized bridge copy & overlay safe-area / max-height CSS hooks
  const { OVERLAY_SURFACE_STYLES } = await import('../../src/adapters/antigravity/addon/surface-styles.mjs');
  const { createInlineI18n } = await import('../../src/adapters/antigravity/addon/i18n.mjs');
  assert.ok(OVERLAY_SURFACE_STYLES.includes('var(--ag-overlay-max-height, inherit)'));
  assert.ok(OVERLAY_SURFACE_STYLES.includes('env(safe-area-inset-bottom, 0px)'));
  assert.ok(OVERLAY_SURFACE_STYLES.includes('.ag-ui-body::-webkit-scrollbar'));
  assert.ok(createInlineI18n('ko').t().remoteBridgeGuideDisconnected.includes('호스트 브리지'));
  assert.ok(createInlineI18n('en').t().remoteBridgeGuideDisconnected.includes('Addon Manager'));
});

test('TC-V3-PARITY-07 (Extenra v3.9.0): Host-Owned Loopback Port Allocation routes Desktop & Remote Web via ctx.net.resolvePort and self-heals on forceRotate', async (t) => {
  const sdk = loadAddonsSdk();
  if (!sdk || typeof sdk.createTestHost !== 'function') {
    if (process.env.REQUIRE_ADDONS_SDK === '1') {
      assert.fail('REQUIRE_ADDONS_SDK=1 set, but @extenra/sdk could not be loaded');
    }
    t.skip('@extenra/sdk sibling repo is not present on this CI runner');
    return;
  }

  const manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));

  // 1. Desktop: settingsBridge holds stale 18910, while Extenra v3.9.0 allocated port 49201
  const desktopUrls = [];
  let activeDesktopPort = 49201;
  const desktopHost = sdk.createTestHost({
    surface: 'desktop',
    hostVersion: '3.9.2',
    locale: 'ko',
    themeMode: 'dark',
    initialPortAllocations: {
      'antigravity-statusbar': {
        'antigravity-sidecar': 49201,
      },
    },
    initialSettings: {
      'antigravity-statusbar': {
        status: 'ok',
        data: { mode: 'active', baseUrl: 'http://127.0.0.1:18910', instanceId: 'sb-4100-aabbccdd' },
      },
    },
    netHandler: (_pluginId, url) => {
      desktopUrls.push(url);
      const parsed = new URL(url);
      if (Number(parsed.port) !== activeDesktopPort) {
        return { ok: false, reason: 'ERR_NET_LOOPBACK_PORT_NOT_ALLOWED' };
      }
      if (parsed.pathname === '/api/settings/get') {
        return {
          ok: true,
          status: 200,
          bodyText: JSON.stringify({ locale: 'ko', autoCompact: true, customButtons: [], disabledRuntimeAddonIds: [] }),
        };
      }
      if (parsed.pathname === '/api/quota') {
        return { ok: true, status: 200, bodyText: JSON.stringify({ available: false, groups: [] }) };
      }
      if (parsed.pathname === '/api/sessions') {
        return { ok: true, status: 200, bodyText: JSON.stringify({ sessions: [{ sessionId: 'sess-port-desktop' }] }) };
      }
      return {
        ok: true,
        status: 200,
        bodyText: JSON.stringify({
          sessionId: 'sess-port-desktop',
          modelName: 'Gemini 4 Neon (High)',
          usedTokens: 42000,
          effectiveLimit: 200000,
          usagePercent: 21,
          cacheHitRate: 0.9,
          status: 'IDLE',
        }),
      };
    },
  });

  try {
    appendConversationInputBox(desktopHost.doc, 'sess-port-desktop');
    let desktopCtx = null;
    let desktopApp = null;
    await desktopHost.mountPlugin(manifest, (addonCtx) => {
      desktopCtx = addonCtx;
      desktopApp = setupStatusbarV3(addonCtx, {
        doc: desktopHost.doc,
        win: desktopHost.win,
        pollConfig: { normalPollMs: 40, quotaPollMs: 60000, portResolveRetryMs: 10 },
      });
    });
    await flush(60);

    assert.ok(desktopUrls.length > 0, 'Desktop must poll Sidecar after resolving host-owned port');
    assert.ok(
      desktopUrls.every((u) => u.startsWith('http://127.0.0.1:49201/')),
      `All Desktop requests must target host-allocated 49201 (never stale 18910): ${JSON.stringify(desktopUrls)}`,
    );
    assert.equal(desktopApp.api.getBaseUrl(), 'http://127.0.0.1:49201');

    // Host rotates port lease via allocatePort({ forceRotate: true }) -> disconnected poll auto-heals via resolvePort
    const rotated = await desktopCtx.net.allocatePort('antigravity-sidecar', { forceRotate: true });
    assert.equal(rotated.ok, true);
    assert.notEqual(rotated.port, 49201);
    activeDesktopPort = rotated.port;
    const listed = await desktopCtx.net.listPorts();
    assert.equal(listed.ok, true);
    assert.equal(listed.ports[0].port, rotated.port);

    desktopUrls.length = 0;
    await flush(160);
    assert.ok(
      desktopUrls.some((u) => u.startsWith(`http://127.0.0.1:${rotated.port}/`)),
      `Disconnected poll must auto-re-resolve rotated host port ${rotated.port}: ${JSON.stringify(desktopUrls)}`,
    );
    assert.equal(desktopApp.api.getBaseUrl(), `http://127.0.0.1:${rotated.port}`);
  } finally {
    desktopHost.disposePlugin('antigravity-statusbar');
  }

  // 2. Remote Web (Host Bridge Connected): resolves host-allocated port 49202 via ctx.net.resolvePort
  const remoteUrls = [];
  const remoteHost = sdk.createTestHost({
    surface: 'remote-web',
    hostVersion: '3.9.2',
    remoteBridgeConnected: true,
    locale: 'ko',
    themeMode: 'dark',
    initialPortAllocations: {
      'antigravity-statusbar': {
        'antigravity-sidecar': 49202,
      },
    },
    initialSettings: {
      'antigravity-statusbar': {
        status: 'ok',
        data: { mode: 'active', baseUrl: 'http://127.0.0.1:18910', instanceId: 'sb-4100-aabbccdd' },
      },
    },
    netHandler: (_pluginId, url) => {
      remoteUrls.push(url);
      return { ok: true, status: 200, bodyText: '{}' };
    },
  });

  try {
    let remoteCtx = null;
    let remoteApp = null;
    await remoteHost.mountPlugin(manifest, (addonCtx) => {
      remoteCtx = addonCtx;
      remoteApp = setupStatusbarV3(addonCtx, {
        doc: remoteHost.doc,
        win: remoteHost.win,
        pollConfig: { normalPollMs: 60000, quotaPollMs: 60000 },
      });
    });
    await flush(50);

    assert.ok(remoteUrls.length > 0);
    assert.ok(
      remoteUrls.every((u) => u.startsWith('http://127.0.0.1:49202/')),
      `Remote Web must target host-allocated 49202 (never stale 18910): ${JSON.stringify(remoteUrls)}`,
    );
    assert.equal(remoteApp.api.getBaseUrl(), 'http://127.0.0.1:49202');

    // Remote Web mutations remain strictly desktop-only
    const mutateAttempt = await remoteCtx.net.allocatePort('antigravity-sidecar');
    assert.equal(mutateAttempt.ok, false);
    assert.equal(mutateAttempt.reason, 'ERR_PORT_MUTATION_DESKTOP_ONLY');
  } finally {
    remoteHost.disposePlugin('antigravity-statusbar');
  }
});

test('TC-V3-PARITY-08 (Extenra v6.1.0): enforces minHostVersion 6.1.0, AddonManifest.v4-only schema, frozen port descriptors, and ERR_REMOTE_HOST_DISPOSED offline fail-closed', async (t) => {
  const sdk = loadAddonsSdk();
  if (!sdk || typeof sdk.createTestHost !== 'function') {
    if (process.env.REQUIRE_ADDONS_SDK === '1') {
      assert.fail('REQUIRE_ADDONS_SDK=1 set, but @extenra/sdk could not be loaded');
    }
    t.skip('@extenra/sdk sibling repo is not present on this CI runner');
    return;
  }

  const manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));
  const req = createRequire(import.meta.url);
  const extenraRoot = path.resolve(REPO_ROOT, '..', 'extenra');
  const { validateAddonManifest } = req(path.join(extenraRoot, 'src', 'core', 'manifest-validator.js'));

  // 1. minHostVersion 6.1.0 gate rejects < 6.1.0 and accepts 6.1.0; schemaVersion !== 4 rejected
  for (const oldVer of ['3.9.5', '4.0.0', '4.1.0', '5.0.0', '5.0.1', '6.0.0', '6.0.1']) {
    const res = validateAddonManifest(manifest, {
      checkFilesExist: false,
      hostVersion: oldVer,
      strictTrustPolicy: false,
    });
    assert.equal(res.ok, false, `Manifest must reject Extenra ${oldVer}`);
  }
  const accept610 = validateAddonManifest(manifest, {
    checkFilesExist: false,
    hostVersion: '6.1.0',
    strictTrustPolicy: false,
  });
  const rejectV3 = validateAddonManifest(
    { ...manifest, schemaVersion: 3 },
    { checkFilesExist: false, hostVersion: '6.1.0', strictTrustPolicy: false },
  );
  assert.equal(accept610.ok, true, `Manifest must accept Extenra 6.1.0: ${JSON.stringify(accept610.errors)}`);
  assert.equal(rejectV3.ok, false, 'Extenra v6.1.0 must reject legacy schemaVersion 3 fail-closed');

  // 2. Extenra v3.9.2 frozen port descriptors + ERR_REMOTE_HOST_DISPOSED during snapshot polling
  let simulateDisposed = false;
  const hostDisposed = sdk.createTestHost({
    surface: 'remote-web',
    hostVersion: '3.9.2',
    remoteBridgeConnected: true,
    locale: 'ko',
    themeMode: 'dark',
    initialPortAllocations: {
      'antigravity-statusbar': {
        'antigravity-sidecar': 49208,
      },
    },
    initialSettings: {
      'antigravity-statusbar': {
        status: 'ok',
        data: { mode: 'active', baseUrl: 'http://127.0.0.1:49208', instanceId: 'sb-4100-aabbccdd' },
      },
    },
    netHandler: (_pluginId, url) => {
      if (simulateDisposed) {
        return { ok: false, reason: 'ERR_REMOTE_HOST_DISPOSED' };
      }
      const pathname = new URL(url).pathname;
      if (pathname === '/api/sessions') {
        return { ok: true, status: 200, bodyText: JSON.stringify({ sessions: [{ sessionId: 'sess-v392-rem' }] }) };
      }
      if (pathname === '/api/snapshot') {
        return {
          ok: true,
          status: 200,
          bodyText: JSON.stringify({
            sessionId: 'sess-v392-rem',
            usedTokens: 32000,
            effectiveLimit: 200000,
            usagePercent: 16,
            compaction: { inProgress: false, lastError: null },
          }),
        };
      }
      return { ok: true, status: 200, bodyText: '{}' };
    },
  });

  try {
    appendConversationInputBox(hostDisposed.doc, 'sess-v392-rem');
    let remCtx = null;
    let remApp = null;
    await hostDisposed.mountPlugin(manifest, (addonCtx) => {
      remCtx = addonCtx;
      remApp = setupStatusbarV3(addonCtx, {
        doc: hostDisposed.doc,
        win: hostDisposed.win,
        pollConfig: { normalPollMs: 25, quotaPollMs: 60000 },
      });
    });
    await flush(50);

    // Extenra v3.9.2 Isolated-World frozen descriptor guarantees
    const resolved = await remCtx.net.resolvePort('antigravity-sidecar');
    const listed = await remCtx.net.listPorts();
    assert.equal(resolved.ok, true);
    assert.equal(resolved.port, 49208);
    assert.equal(Object.isFrozen(resolved), true, 'Extenra v3.9.2 resolvePort descriptor must be frozen');
    assert.equal(Object.isFrozen(listed), true, 'Extenra v3.9.2 listPorts result must be frozen');

    const settingsHandle = remApp.runtime.openSettings();
    const badgeEl = settingsHandle.getElementById('set-remote-bridge-badge');
    assert.ok(badgeEl && badgeEl.textContent.includes('Host Bridge 연결됨'));

    // Runtime ERR_REMOTE_HOST_DISPOSED during live polling transitions Remote Web cleanly to offline state
    simulateDisposed = true;
    await flush(80);
    assert.ok(
      badgeEl.textContent.includes('Host Bridge 미연결'),
      `ERR_REMOTE_HOST_DISPOSED must transition badge to offline, got: ${badgeEl.textContent}`,
    );
    settingsHandle.close();
  } finally {
    hostDisposed.disposePlugin('antigravity-statusbar');
  }

  // 3. resolvePort returning ERR_REMOTE_HOST_DISPOSED during boot must NOT fall back to stale settingsBridge URL
  const leakedUrls = [];
  const disposedBootHost = sdk.createTestHost({
    surface: 'remote-web',
    hostVersion: '3.9.2',
    remoteBridgeConnected: true,
    locale: 'ko',
    themeMode: 'dark',
    initialSettings: {
      'antigravity-statusbar': {
        status: 'ok',
        data: { mode: 'active', baseUrl: 'http://127.0.0.1:18910', instanceId: 'sb-4100-aabbccdd' },
      },
    },
    netHandler: (_pluginId, url) => {
      leakedUrls.push(url);
      return { ok: true, status: 200, bodyText: '{}' };
    },
  });

  try {
    let bootApp = null;
    await disposedBootHost.mountPlugin(manifest, (addonCtx) => {
      const wrappedCtx = {
        ...addonCtx,
        net: {
          ...addonCtx.net,
          resolvePort: () =>
            Promise.resolve(
              Object.freeze({
                ok: false,
                target: 'antigravity-sidecar',
                reason: 'ERR_REMOTE_HOST_DISPOSED',
              }),
            ),
        },
      };
      bootApp = setupStatusbarV3(wrappedCtx, {
        doc: disposedBootHost.doc,
        win: disposedBootHost.win,
        pollConfig: { normalPollMs: 60000, quotaPollMs: 60000 },
      });
    });
    await flush(50);
    assert.equal(
      leakedUrls.length,
      0,
      `ERR_REMOTE_HOST_DISPOSED from resolvePort must not fall back to stale URL: ${JSON.stringify(leakedUrls)}`,
    );
    const settingsHandle = bootApp.runtime.openSettings();
    const badgeEl = settingsHandle.getElementById('set-remote-bridge-badge');
    assert.ok(badgeEl && badgeEl.textContent.includes('Host Bridge 미연결'));
    settingsHandle.close();
  } finally {
    disposedBootHost.disposePlugin('antigravity-statusbar');
  }
});

test('TC-V3-PARITY-09 (Extenra v3.9.3): uses ctx.dom.observeMutations (IME deferral & host-ignored filtering), ctx.dom.isElementInsideIgnored, and skips leaf querySelector scans', async (t) => {
  const sdk = loadAddonsSdk();
  if (!sdk || typeof sdk.createTestHost !== 'function') {
    if (process.env.REQUIRE_ADDONS_SDK === '1') {
      assert.fail('REQUIRE_ADDONS_SDK=1 set, but @extenra/sdk could not be loaded');
    }
    t.skip('@extenra/sdk sibling repo is not present on this CI runner');
    return;
  }

  const manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));
  const req = createRequire(import.meta.url);
  const extenraRoot = path.resolve(REPO_ROOT, '..', 'extenra');
  const { isInsideSelectorList } = req(path.join(extenraRoot, 'src', 'runtime', 'renderer', 'ignore-guard.js'));
  assert.equal(typeof isInsideSelectorList, 'function', 'Extenra v3.9.3 must export isInsideSelectorList');

  const host = sdk.createTestHost({
    surface: 'desktop',
    hostVersion: '3.9.5',
    locale: 'ko',
    themeMode: 'dark',
    initialPortAllocations: {
      'antigravity-statusbar': {
        'antigravity-sidecar': 49213,
      },
    },
    initialSettings: {
      'antigravity-statusbar': {
        status: 'ok',
        data: { mode: 'active', baseUrl: 'http://127.0.0.1:49213', instanceId: 'sb-4100-aabbccdd' },
      },
    },
    netHandler: () => ({ ok: true, status: 200, bodyText: '{}' }),
  });

  const observedCalls = [];
  let capturedObserveCb = null;
  let capturedObserveOpts = null;

  try {
    // 1. Place a decoy agent-input-box inside a non-translatable ignored overlay (translate="no")
    //    and a real conversation input box; statusbar must ignore the decoy via ctx.dom.isElementInsideIgnored
    const { view, box: realBox } = appendConversationInputBox(host.doc, 'sess-v393-stream');
    const ignoredOverlay = host.markHostIgnored(host.doc.createElement('div'));
    ignoredOverlay.setAttribute('translate', 'no');
    const decoyBox = host.doc.createElement('div');
    decoyBox.setAttribute('data-testid', 'agent-input-box');
    decoyBox.offsetParent = host.doc.body;
    ignoredOverlay.appendChild(decoyBox);
    host.doc.body.appendChild(ignoredOverlay);

    let mountedCtx = null;
    await host.mountPlugin(manifest, (addonCtx) => {
      mountedCtx = addonCtx;
      const wrappedCtx = {
        ...addonCtx,
        dom: {
          ...addonCtx.dom,
          observeMutations(target, cb, opts) {
            observedCalls.push({ target, opts });
            capturedObserveCb = cb;
            capturedObserveOpts = opts;
            return addonCtx.dom.observeMutations(target, cb, opts);
          },
        },
      };
      setupStatusbarV3(wrappedCtx, {
        doc: host.doc,
        win: host.win,
        pollConfig: { normalPollMs: 60000, quotaPollMs: 60000 },
      });
    });
    await flush(30);

    assert.equal(mountedCtx.env.hostVersion, '3.9.5');
    assert.equal(observedCalls.length, 1, 'Statusbar bootstrap must delegate MutationObserver to ctx.dom.observeMutations');
    assert.equal(capturedObserveOpts?.ignoreHostOwned, true);
    assert.equal(capturedObserveOpts?.ignoreEditable, true);
    assert.equal(capturedObserveOpts?.deferDuringComposition, true);
    assert.equal(capturedObserveOpts?.maxPendingRecords, 1000);
    assert.equal(capturedObserveOpts?.maxWaitMs, 250);
    assert.equal(
      decoyBox.childNodes.length,
      0,
      'Host-ignored overlay decoy input box must never be mounted',
    );
    assert.ok(
      realBox.childNodes.length > 0 &&
        host.getMountedArtifactSummary('antigravity-statusbar').slotCount >= 1,
      'Real conversation input box must host the statusbar',
    );

    // 2. Verify Extenra v3.9.3 shared conversation-view ancestor exclusion recognizes both primary & subagent views
    const subagentView = host.doc.createElement('div');
    subagentView.setAttribute('data-testid', 'subagent-tab-conversation');
    const nestedMsg = host.doc.createElement('span');
    subagentView.appendChild(nestedMsg);
    const convExclude = ['[data-testid="conversation-view"]', '[data-testid$="-tab-conversation"]'];
    assert.equal(isInsideSelectorList(nestedMsg, convExclude), true);
    assert.equal(isInsideSelectorList(view, convExclude), true);

    // 3. Simulate conversation history loading / token streaming leaf nodes with zero children
    let leafQuerySelectorCalls = 0;
    const leafNodes = [];
    for (let i = 0; i < 12; i += 1) {
      const span = host.doc.createElement('span');
      const origQs = span.querySelector?.bind(span);
      span.querySelector = (...args) => {
        leafQuerySelectorCalls += 1;
        return origQs ? origQs(...args) : null;
      };
      leafNodes.push(span);
    }
    capturedObserveCb([{ type: 'childList', target: view, addedNodes: leafNodes, removedNodes: [] }]);
    assert.equal(
      leafQuerySelectorCalls,
      0,
      'Conversation streaming leaf nodes with zero children must skip synchronous querySelector scans',
    );
  } finally {
    host.disposePlugin('antigravity-statusbar');
  }

  // 4. Fail-safe fallback: if ctx.dom.observeMutations or ctx.dom.isElementInsideIgnored throws,
  //    bootstrap degrades cleanly to MutationObserver and still mounts the statusbar
  const fallbackHost = sdk.createTestHost({
    surface: 'desktop',
    hostVersion: '3.9.5',
    locale: 'ko',
    themeMode: 'dark',
    initialSettings: {
      'antigravity-statusbar': {
        status: 'ok',
        data: { mode: 'active', baseUrl: 'http://127.0.0.1:49213', instanceId: 'sb-4100-aabbccdd' },
      },
    },
    netHandler: () => ({ ok: true, status: 200, bodyText: '{}' }),
  });
  let fallbackMoObserveCalls = 0;
  fallbackHost.win.MutationObserver = class FallbackMO {
    constructor(cb) {
      this._cb = cb;
    }
    observe() {
      fallbackMoObserveCalls += 1;
    }
    disconnect() {}
  };
  try {
    const { box: fbBox } = appendConversationInputBox(fallbackHost.doc, 'sess-v393-fallback');
    await fallbackHost.mountPlugin(manifest, (addonCtx) => {
      const throwingCtx = {
        ...addonCtx,
        dom: {
          ...addonCtx.dom,
          observeMutations() {
            throw new Error('simulated-observe-failure');
          },
          isElementInsideIgnored() {
            throw new Error('simulated-ignore-failure');
          },
        },
      };
      setupStatusbarV3(throwingCtx, {
        doc: fallbackHost.doc,
        win: fallbackHost.win,
        pollConfig: { normalPollMs: 60000, quotaPollMs: 60000 },
      });
    });
    await flush(30);
    assert.equal(fallbackMoObserveCalls, 1, 'Must fall back to MutationObserver when observeMutations throws');
    assert.ok(
      fbBox.childNodes.length > 0 &&
        fallbackHost.getMountedArtifactSummary('antigravity-statusbar').slotCount >= 1,
    );
  } finally {
    fallbackHost.disposePlugin('antigravity-statusbar');
  }

  // 5. Early-boot whenDomReady(): when doc.body is initially absent, observer & mount defer until whenDomReady resolves
  const earlyHost = sdk.createTestHost({
    surface: 'desktop',
    hostVersion: '3.9.5',
    locale: 'ko',
    themeMode: 'dark',
    netHandler: () => ({ ok: true, status: 200, bodyText: '{}' }),
  });
  let resolveDomReady = null;
  let deferredObserveCalls = 0;
  const savedBody = earlyHost.doc.body;
  earlyHost.doc.body = null;
  try {
    await earlyHost.mountPlugin(manifest, (addonCtx) => {
      const earlyCtx = {
        ...addonCtx,
        lifecycle: {
          ...addonCtx.lifecycle,
          whenDomReady() {
            return new Promise((resolve) => {
              resolveDomReady = resolve;
            });
          },
        },
        dom: {
          ...addonCtx.dom,
          observeMutations(target, cb, opts) {
            deferredObserveCalls += 1;
            return addonCtx.dom.observeMutations(target, cb, opts);
          },
        },
      };
      setupStatusbarV3(earlyCtx, {
        doc: earlyHost.doc,
        win: earlyHost.win,
        pollConfig: { normalPollMs: 60000, quotaPollMs: 60000 },
      });
    });
    assert.equal(deferredObserveCalls, 0, 'Observer must wait until doc.body is ready');
    earlyHost.doc.body = savedBody;
    const { box: lateBox } = appendConversationInputBox(earlyHost.doc, 'sess-v393-late');
    resolveDomReady(true);
    await flush(30);
    assert.equal(deferredObserveCalls, 1, 'Observer must attach once whenDomReady resolves');
    assert.ok(
      lateBox.childNodes.length > 0 &&
        earlyHost.getMountedArtifactSummary('antigravity-statusbar').slotCount >= 1,
    );
  } finally {
    earlyHost.doc.body = savedBody;
    earlyHost.disposePlugin('antigravity-statusbar');
  }
});

test('TC-V3-PARITY-10 (v3.11.0): Remote Web one-click ctx.ui.openHostBridgeDialog CTA works across offline/connected/failure states and stays hidden on Desktop', async (t) => {
  const sdk = loadAddonsSdk();
  if (!sdk || typeof sdk.createTestHost !== 'function') {
    if (process.env.REQUIRE_ADDONS_SDK === '1') {
      assert.fail('REQUIRE_ADDONS_SDK=1 set, but @extenra/sdk could not be loaded');
    }
    t.skip('@extenra/sdk sibling repo is not present on this CI runner');
    return;
  }

  const manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));
  let openDialogCalls = 0;
  let dialogMode = 'ok';

  // 1. Remote Web offline: primary CTA opens Extenra Host Bridge dialog on trusted click and surfaces error on unavailable/throw
  const remoteHost = sdk.createTestHost({
    surface: 'remote-web',
    hostVersion: '3.9.5',
    remoteBridgeConnected: false,
    locale: 'ko',
    themeMode: 'dark',
    onOpenHostBridgeDialog: () => {
      openDialogCalls += 1;
      if (dialogMode === 'throw') throw new Error('simulated-dialog-throw');
      return dialogMode === 'ok';
    },
  });

  try {
    let remApp = null;
    await remoteHost.mountPlugin(manifest, (addonCtx) => {
      remApp = setupStatusbarV3(addonCtx, {
        doc: remoteHost.doc,
        win: remoteHost.win,
        pollConfig: { normalPollMs: 60000, quotaPollMs: 60000 },
      });
    });
    await flush(30);

    // Quick popover settings tab exposes primary one-click CTA
    const popHandle = remApp.runtime.openContextPopup(null, 'settings');
    const popBtn = popHandle.getElementById('set-remote-bridge-open-btn');
    assert.ok(popBtn, 'Remote Web quick popover must render set-remote-bridge-open-btn');
    assert.equal(popBtn.hidden, false);
    assert.equal(popBtn.textContent, 'Host Bridge 연결 열기');
    assert.ok(popBtn.className.includes('agy-btn--primary'));

    // Untrusted synthetic click is blocked (fail-closed)
    popBtn.click({ isTrusted: false });
    assert.equal(openDialogCalls, 0, 'Untrusted click must not invoke openHostBridgeDialog');

    // Trusted click opens Extenra Host Bridge dialog and closes popover cleanly
    popBtn.click({ isTrusted: true });
    assert.equal(openDialogCalls, 1, 'Trusted click must invoke ctx.ui.openHostBridgeDialog()');

    // Settings page also exposes the CTA and surfaces error feedback when host returns unavailable or throws
    const settingsHandle = remApp.runtime.openSettings();
    const setBtn = settingsHandle.getElementById('set-remote-bridge-open-btn');
    assert.ok(setBtn && setBtn.hidden === false);
    dialogMode = 'deny';
    setBtn.click({ isTrusted: true });
    assert.equal(openDialogCalls, 2);
    const fb = settingsHandle.getElementById('set-feedback');
    assert.ok(fb && fb.textContent.includes('Host Bridge 설정 창을 열 수 없습니다'));
    dialogMode = 'throw';
    assert.equal(remApp.runtime.openHostBridgeDialog(), false);
    assert.equal(openDialogCalls, 3);
    assert.ok(fb && fb.textContent.includes('Host Bridge 설정 창을 열 수 없습니다'));
    settingsHandle.close();
  } finally {
    remoteHost.disposePlugin('antigravity-statusbar');
  }

  // 2. Remote Web connected: CTA switches to secondary "Host Bridge 설정" button
  const connectedHost = sdk.createTestHost({
    surface: 'remote-web',
    hostVersion: '3.9.5',
    remoteBridgeConnected: true,
    locale: 'ko',
    themeMode: 'dark',
    onOpenHostBridgeDialog: () => true,
    netHandler: () => ({ ok: true, status: 200, bodyText: '{}' }),
  });
  try {
    let connApp = null;
    await connectedHost.mountPlugin(manifest, (addonCtx) => {
      connApp = setupStatusbarV3(addonCtx, {
        doc: connectedHost.doc,
        win: connectedHost.win,
        pollConfig: { normalPollMs: 60000, quotaPollMs: 60000 },
      });
    });
    await flush(30);
    const settingsHandle = connApp.runtime.openSettings();
    const connBtn = settingsHandle.getElementById('set-remote-bridge-open-btn');
    assert.ok(connBtn && connBtn.hidden === false);
    assert.equal(connBtn.textContent, 'Host Bridge 설정');
    assert.equal(connBtn.className.includes('agy-btn--primary'), false);
    settingsHandle.close();
  } finally {
    connectedHost.disposePlugin('antigravity-statusbar');
  }

  // 3. Desktop: openHostBridgeDialog CTA is never rendered
  const desktopHost = sdk.createTestHost({
    surface: 'desktop',
    hostVersion: '3.9.5',
    locale: 'ko',
    themeMode: 'dark',
  });
  try {
    let deskApp = null;
    await desktopHost.mountPlugin(manifest, (addonCtx) => {
      deskApp = setupStatusbarV3(addonCtx, {
        doc: desktopHost.doc,
        win: desktopHost.win,
        pollConfig: { normalPollMs: 60000, quotaPollMs: 60000 },
      });
    });
    await flush(30);
    const settingsHandle = deskApp.runtime.openSettings();
    assert.equal(settingsHandle.getElementById('set-remote-bridge-open-btn'), null);
    assert.equal(deskApp.runtime.openHostBridgeDialog(), false);
    settingsHandle.close();
  } finally {
    desktopHost.disposePlugin('antigravity-statusbar');
  }
});

test('TC-V3-PARITY-11 (v3.11.0): ctx.security.redactText, open-host-bridge/copy-summary commands, ctx.ui.confirm delete guard, toast actions, ctx.files export/import, and ctx.clipboard summary', async (t) => {
  const sdk = loadAddonsSdk();
  if (!sdk || typeof sdk.createTestHost !== 'function') {
    if (process.env.REQUIRE_ADDONS_SDK === '1') {
      assert.fail('REQUIRE_ADDONS_SDK=1 set, but @extenra/sdk could not be loaded');
    }
    t.skip('@extenra/sdk sibling repo is not present on this CI runner');
    return;
  }

  const manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));

  // 1. Desktop: confirm delete guard, exportText/importText backup, clipboard writeText summary, redactText, and update toast action
  const confirmCalls = [];
  let confirmResult = false;
  let confirmThrow = false;
  const toastCalls = [];
  const clipboardWrites = [];
  let clipboardFail = false;
  const exportedFiles = [];
  let exportMode = 'ok';
  let redactThrow = false;
  let importResponse = { ok: true, cancelled: true };
  let importThrow = false;
  const apiUpdates = [];
  let removeApiCalls = 0;
  let currentEffectiveLimit = 256000;
  let currentModelName = 'Gemini 4 Neon';
  let snapshotApiCalls = 0;

  const host = sdk.createTestHost({
    surface: 'desktop',
    hostVersion: '3.9.5',
    locale: 'ko',
    themeMode: 'dark',
    updateState: {
      'antigravity-statusbar': {
        ok: true,
        supported: true,
        currentVersion: manifest.version,
        latestVersion: '3.12.0',
        updateAvailable: true,
      },
    },
    initialSettings: {
      'antigravity-statusbar': {
        status: 'ok',
        data: { mode: 'active', baseUrl: 'http://127.0.0.1:49222', instanceId: 'sb-4100-aabbccdd' },
      },
    },
    netHandler: (_pluginId, url, init) => {
      const parsed = new URL(url);
      const body = init?.body ? JSON.parse(init.body) : {};
      if (parsed.pathname === '/api/settings/get') {
        return {
          ok: true,
          status: 200,
          bodyText: JSON.stringify({
            locale: 'ko',
            defaultCustomLimit: 256000,
            autoCompact: true,
            autoCompactWhileRunning: 'resume',
            modelLimits: [{ model: 'Gemini 4 Neon', limit: 384000 }],
            customButtons: [{ id: 'btn-clean', label: 'Clean', command: '/clean', enabled: true }],
            disabledRuntimeAddonIds: [],
          }),
        };
      }
      if (parsed.pathname === '/api/snapshot') {
        snapshotApiCalls += 1;
        return {
          ok: true,
          status: 200,
          bodyText: JSON.stringify({
            sessionId: body.sessionId || 'sess-p11',
            modelName: currentModelName,
            usedTokens: 64000,
            effectiveLimit: currentEffectiveLimit,
            usagePercent: Math.round((64000 / currentEffectiveLimit) * 100),
            cacheHitPercent: 88,
            status: 'IDLE',
          }),
        };
      }
      if (parsed.pathname === '/api/quota') {
        return {
          ok: true,
          status: 200,
          bodyText: JSON.stringify({
            available: true,
            groups: [
              {
                label: 'Gemini',
                buckets: [
                  { window: '5h', remainingPercent: null, resetTime: null },
                  { window: '5h', remainingPercent: 80, resetTime: '2099-01-01T05:00:00Z' },
                  { window: 'weekly', remainingPercent: 60, resetTime: '2099-01-07T00:00:00Z' },
                ],
              },
              {
                label: 'Claude',
                buckets: [
                  { window: '5h', remainingPercent: 40, resetTime: '2099-01-01T05:00:00Z' },
                  { window: '5h', remainingPercent: 35, resetTime: '2099-01-01T06:00:00Z' },
                  { window: 'weekly', remainingPercent: 30, resetTime: '2099-01-07T00:00:00Z' },
                  { window: '7d', remainingPercent: 25, resetTime: '2099-01-08T00:00:00Z' },
                ],
              },
            ],
          }),
        };
      }
      if (parsed.pathname === '/api/addons/remove') {
        removeApiCalls += 1;
        return { ok: true, status: 200, bodyText: JSON.stringify({ customButtons: [], disabledRuntimeAddonIds: [] }) };
      }
      if (parsed.pathname === '/api/settings/update') {
        apiUpdates.push(body);
        if (body.autoCompact === false) {
          return {
            ok: true,
            status: 500,
            bodyText: JSON.stringify({ error: 'Failed with Authorization: Bearer ghp_secretToken1234567890abcd' }),
          };
        }
        const importedModelLimit = Array.isArray(body.modelLimits)
          ? body.modelLimits.find((m) => m && typeof m.limit === 'number')
          : null;
        if (body.modelLimit && typeof body.modelLimit.limit === 'number') {
          currentEffectiveLimit = body.modelLimit.limit;
        } else if (importedModelLimit) {
          currentEffectiveLimit = importedModelLimit.limit;
        } else if (typeof body.defaultCustomLimit === 'number') {
          currentEffectiveLimit = body.defaultCustomLimit;
        }
        return {
          ok: true,
          status: 200,
          bodyText: JSON.stringify({
            defaultCustomLimit: body.defaultCustomLimit ?? 256000,
            autoCompact: body.autoCompact ?? true,
            autoCompactWhileRunning: body.autoCompactWhileRunning ?? 'defer',
            modelLimits: Array.isArray(body.modelLimits)
              ? body.modelLimits
              : body.modelLimit
                ? [body.modelLimit]
                : [],
            customButtons: body.customButtons ?? [],
            disabledRuntimeAddonIds: body.disabledRuntimeAddonIds ?? [],
          }),
        };
      }
      return { ok: true, status: 200, bodyText: '{}' };
    },
  });

  let app = null;
  try {
    appendConversationInputBox(host.doc, 'sess-p11');
    let mountedCtx = null;
    let capturedOnThemeChange = null;
    await host.mountPlugin(manifest, (addonCtx) => {
      mountedCtx = addonCtx;
      const origOnTheme = addonCtx.theme?.onDidChange?.bind(addonCtx.theme);
      const wrappedCtx = {
        ...addonCtx,
        theme: addonCtx.theme
          ? {
              ...addonCtx.theme,
              onDidChange(cb) {
                capturedOnThemeChange = cb;
                return origOnTheme ? origOnTheme(cb) : () => {};
              },
            }
          : addonCtx.theme,
        ui: {
          ...addonCtx.ui,
          showToast(opts) {
            toastCalls.push(opts);
            return addonCtx.ui.showToast(opts);
          },
          async confirm(opts) {
            confirmCalls.push(opts);
            if (confirmThrow) throw new Error('confirm-err');
            return confirmResult;
          },
        },
        clipboard: {
          async writeText(text) {
            clipboardWrites.push(text);
            if (clipboardFail) throw new Error('clip-err');
            return { ok: true, reason: null };
          },
        },
        security: {
          redactText(text) {
            if (redactThrow) throw new Error('redact-err');
            return addonCtx.security.redactText(text);
          },
        },
        files: {
          async exportText(opts) {
            exportedFiles.push(opts);
            if (exportMode === 'throw') throw new Error('export-throw');
            if (exportMode === 'fail') return { ok: false, reason: 'ERR_EXPORT_FAILED' };
            return { ok: true, filename: opts.filename, reason: null };
          },
          async importText(opts) {
            if (importThrow) throw new Error('import-err');
            return importResponse;
          },
        },
      };
      app = setupStatusbarV3(wrappedCtx, {
        doc: host.doc,
        win: host.win,
        pollConfig: { normalPollMs: 60000, quotaPollMs: 60000 },
      });
    });
    await flush(60);

    // #7 Clipboard summary via Quick Popover button & Tier-1 command
    const popHandle = app.runtime.openContextPopup(null, 'context');
    const copyBtn = popHandle.getElementById('ctx-copy-summary-btn');
    assert.ok(copyBtn && copyBtn.hidden === false, 'Quick popover must render ctx-copy-summary-btn');
    copyBtn.click({ isTrusted: true });
    await flush(20);
    assert.equal(clipboardWrites.length, 1);
    assert.ok(clipboardWrites[0].includes('Gemini 4 Neon') && clipboardWrites[0].includes('25%'));
    assert.ok(clipboardWrites[0].includes('5h: 80%'), `Copied summary must include 5h quota from real QuotaSummary buckets: ${clipboardWrites[0]}`);
    assert.ok(clipboardWrites[0].includes('Weekly: 60%'), `Copied summary must include Weekly quota from real QuotaSummary buckets: ${clipboardWrites[0]}`);
    assert.ok(!clipboardWrites[0].includes('5h: 40%'), 'Gemini model must prefer Gemini quota group over Claude group');
    assert.ok(!clipboardWrites[0].includes(TEST_TOKEN), 'Copied summary must never include sidecar token');

    // Tier-1 'copy-summary' command is registered and works; failure path surfaces error feedback
    const cmds = mountedCtx.ui.listCommands();
    assert.ok(cmds.some((c) => c.actionId === 'copy-summary'), 'Must register copy-summary Tier-1 command');
    assert.equal(cmds.some((c) => c.actionId === 'open-host-bridge'), false, 'Desktop must not register open-host-bridge');
    clipboardFail = true;
    assert.equal(await app.runtime.copySummary(), false);
    clipboardFail = false;
    popHandle.close();

    // Invoking copy-summary command while popover is closed emits a direct toast (success + error on clipboard failure)
    mountedCtx.ui.invokeCommand('antigravity-statusbar', 'copy-summary');
    await flush(20);
    assert.equal(clipboardWrites.length, 3);
    clipboardFail = true;
    assert.equal(await app.runtime.copySummary(), false);
    clipboardFail = false;

    // #6 Export settings BEFORE deleting custom button so persisted customButtons serialization is verified
    const settingsHandle = app.runtime.openSettings();
    await flush(20);
    const exportBtn = settingsHandle.getElementById('set-export-settings-btn');
    const importBtn = settingsHandle.getElementById('set-import-settings-btn');
    assert.ok(exportBtn && exportBtn.hidden === false && importBtn && importBtn.hidden === false);
    exportBtn.click({ isTrusted: true });
    await flush(20);
    assert.equal(exportedFiles.length, 1);
    const exportedJson = JSON.parse(exportedFiles[0].content);
    assert.equal(exportedJson.schemaVersion, 1);
    assert.equal(exportedJson.defaultCustomLimit, 256000);
    assert.equal(exportedJson.customButtons.length, 1);
    assert.equal(exportedJson.customButtons[0].id, 'btn-clean');
    assert.equal(exportedFiles[0].content.includes(TEST_TOKEN), false, 'Exported JSON must never include credentials');

    exportMode = 'fail';
    assert.equal(await app.runtime.exportSettings(), false);
    exportMode = 'throw';
    assert.equal(await app.runtime.exportSettings(), false);
    exportMode = 'ok';

    // #4 Destructive confirm guard on custom button removal
    const addonsListEl = settingsHandle.getElementById('set-addons-list');
    const delBtn = Array.from(addonsListEl.querySelectorAll('button')).find((b) =>
      String(b.className || '').includes('agy-btn--danger'),
    );
    assert.ok(delBtn, 'Custom button row must render delete button');
    confirmResult = false;
    delBtn.click({ isTrusted: true });
    await flush(20);
    assert.equal(confirmCalls.length, 1);
    assert.equal(confirmCalls[0].destructive, true);
    assert.equal(confirmCalls[0].variant, 'danger');
    assert.equal(confirmCalls[0].codeBlock, '/clean');
    assert.equal(confirmCalls[0].confirmLabel, '삭제', 'Korean locale confirmLabel must use localized delBtn (not undefined/OK)');
    assert.equal(confirmCalls[0].cancelLabel, '취소', 'Korean locale cancelLabel must use localized cancelBtn');
    assert.equal(removeApiCalls, 0, 'Canceling confirm dialog must abort custom button removal');

    // Verify English locale confirmLabel & cancelLabel before accepting deletion
    host.setLocale('en');
    await flush(15);
    confirmResult = false;
    delBtn.click({ isTrusted: true });
    await flush(20);
    assert.equal(confirmCalls.length, 2);
    assert.equal(confirmCalls[1].confirmLabel, 'Remove', 'English locale confirmLabel must be Remove (not undefined/OK)');
    assert.equal(confirmCalls[1].cancelLabel, 'Cancel', 'English locale cancelLabel must be Cancel');
    host.setLocale('ko');
    await flush(15);

    confirmThrow = true;
    delBtn.click({ isTrusted: true });
    await flush(20);
    assert.equal(removeApiCalls, 0, 'Throwing confirm dialog must fail closed');
    confirmThrow = false;

    confirmResult = true;
    delBtn.click({ isTrusted: true });
    await flush(20);
    assert.equal(removeApiCalls, 1, 'Confirming delete dialog must invoke /api/addons/remove');

    // Import cancel, failure, throw, invalid JSON, empty patch, then valid import
    importResponse = { ok: true, cancelled: true };
    assert.equal(await app.runtime.importSettings(), false);
    importResponse = { ok: false, reason: 'ERR_READ' };
    assert.equal(await app.runtime.importSettings(), false);
    importThrow = true;
    assert.equal(await app.runtime.importSettings(), false);
    importThrow = false;
    importResponse = { ok: true, text: '{bad-json' };
    assert.equal(await app.runtime.importSettings(), false);
    importResponse = { ok: true, text: '[]' };
    assert.equal(await app.runtime.importSettings(), false);
    importResponse = { ok: true, text: JSON.stringify({ unknownOnly: true }) };
    assert.equal(await app.runtime.importSettings(), false);

    importResponse = {
      ok: true,
      text: JSON.stringify({
        schemaVersion: 1,
        defaultCustomLimit: 128000,
        autoCompact: true,
        autoCompactWhileRunning: 'defer',
        disabledRuntimeAddonIds: [],
        customButtons: [],
        modelLimits: [{ model: 'Gemini 4 Neon', limit: 200000 }],
      }),
    };
    const snapshotsBeforeImport = snapshotApiCalls;
    importBtn.click({ isTrusted: true });
    await flush(40);
    assert.ok(apiUpdates.some((u) => u.defaultCustomLimit === 128000 && u.autoCompactWhileRunning === 'defer'));
    assert.ok(apiUpdates.some((u) => Array.isArray(u.modelLimits) && u.modelLimits.some((m) => m.model === 'Gemini 4 Neon' && m.limit === 200000)));
    assert.ok(snapshotApiCalls > snapshotsBeforeImport, 'Successful settings import must refresh /api/snapshot immediately');
    const postImportPop = app.runtime.openContextPopup(null, 'context');
    assert.ok(
      postImportPop.getElementById('ctx-hero-card').textContent.includes('32%'),
      'Quick popover hero must reflect newly imported effectiveLimit immediately',
    );
    postImportPop.close();

    // Interactive global-limit form controls in settings canvas (presets, custom input, Enter submit, use current model, edit saved model)
    const defaultPresetBtns = settingsHandle.getElementById('gm-default-preset').querySelectorAll('button');
    assert.ok(defaultPresetBtns.length >= 2, 'Global default preset chips must render');
    defaultPresetBtns[0].click({ isTrusted: true });
    const defaultInput = settingsHandle.getElementById('gm-default-input');
    assert.equal(defaultInput.value, '', 'Default preset chip clears custom limit input');
    defaultInput.value = '256000';
    defaultInput.dispatchEvent({ type: 'input', isTrusted: true });
    defaultInput.dispatchEvent({ type: 'keydown', key: 'Enter', isTrusted: true, preventDefault() {} });
    await flush(20);

    const useCurBtn = settingsHandle.getElementById('gm-use-current-model-btn');
    useCurBtn.click({ isTrusted: true });
    const modelNameInput = settingsHandle.getElementById('gm-model-name-input');
    assert.equal(modelNameInput.value, 'Gemini 4 Neon', 'Use-current-model button must populate active model name');
    modelNameInput.value = 'Gemini 4 Neon';
    modelNameInput.dispatchEvent({ type: 'input', isTrusted: true });
    const modelPresetBtns = settingsHandle.getElementById('gm-model-preset').querySelectorAll('button');
    assert.ok(modelPresetBtns.length >= 1, 'Model preset chips must render');
    modelPresetBtns[0].click({ isTrusted: true });
    const modelLimitInput = settingsHandle.getElementById('gm-model-limit-input');
    assert.ok(Number(modelLimitInput.value) > 0, 'Model preset chip must populate limit input');
    modelLimitInput.value = '175000';
    modelLimitInput.dispatchEvent({ type: 'input', isTrusted: true });
    modelLimitInput.dispatchEvent({ type: 'keydown', key: 'Enter', isTrusted: true, preventDefault() {} });
    await flush(20);
    const modelsListEl = settingsHandle.getElementById('gm-models-list');
    const editModelBtn = Array.from(modelsListEl.querySelectorAll('button')).find(
      (b) => !String(b.className || '').includes('agy-btn--danger'),
    );
    assert.ok(editModelBtn, 'Saved model limit row must render an edit button');
    editModelBtn.click({ isTrusted: true });
    assert.equal(modelNameInput.value, 'Gemini 4 Neon');
    assert.equal(modelLimitInput.value, '175000');

    // Live theme propagation updates open quick popover, global modal, and settings page cleanly
    assert.equal(typeof capturedOnThemeChange, 'function', 'Host theme change listener must be registered');
    const themePop = app.runtime.openContextPopup(null, 'context');
    capturedOnThemeChange({ mode: 'light' });
    assert.equal(
      themePop.getElementById('pop-panel-context').parentNode.getAttribute('data-agy-theme'),
      'light',
      'Open quick popover must reflect light theme',
    );
    capturedOnThemeChange({ mode: 'dark' });
    assert.equal(
      themePop.getElementById('pop-panel-context').parentNode.getAttribute('data-agy-theme'),
      'dark',
      'Open quick popover must restore dark theme',
    );
    themePop.close();

    const themeModal = app.runtime.openGlobalLimits();
    capturedOnThemeChange({ mode: 'light' });
    assert.equal(
      themeModal.getElementById('gm-default-sec').parentNode.getAttribute('data-agy-theme'),
      'light',
      'Open global modal must reflect light theme',
    );
    capturedOnThemeChange({ mode: 'dark' });
    themeModal.close();

    // #1 ctx.security.redactText masks leaked Bearer tokens in UI error feedback and degrades safely if redactText throws
    importResponse = { ok: true, text: JSON.stringify({ autoCompact: false }) };
    assert.equal(await app.runtime.importSettings(), false);
    const fb = settingsHandle.getElementById('set-feedback');
    assert.ok(fb && !fb.textContent.includes('ghp_secretToken1234567890abcd'), 'UI feedback must redact secret tokens');
    redactThrow = true;
    assert.equal(await app.runtime.exportSettings(), true);
    redactThrow = false;

    // #5 Toast action on update-available check
    toastCalls.length = 0;
    await app.runtime.checkUpdates({ notify: true });
    const updToast = toastCalls.find((x) => x && x.action && typeof x.action.onClick === 'function');
    assert.ok(updToast, 'Update-available check toast must include an action button');
    updToast.action.onClick();

    // Switching active model to a 3P Claude model selects Claude quota group and takes Math.min across buckets
    currentModelName = 'Claude 3.7 Sonnet';
    importResponse = { ok: true, text: JSON.stringify({ autoCompact: true }) };
    assert.equal(await app.runtime.importSettings(), true);
    assert.equal(await app.runtime.copySummary(), true);
    assert.ok(clipboardWrites.at(-1).includes('Claude 3.7 Sonnet'), 'Summary must reflect active Claude model');
    assert.ok(clipboardWrites.at(-1).includes('5h: 35%'), 'Claude model must take minimum 5h bucket (35%) from Claude group');
    assert.ok(clipboardWrites.at(-1).includes('Weekly: 25%'), 'Claude model must take minimum weekly/7d bucket (25%) from Claude group');

    // Unrecognized custom model name falls back across all quota groups cleanly
    currentModelName = 'Custom Lab Model';
    assert.equal(await app.runtime.importSettings(), true);
    assert.equal(await app.runtime.copySummary(), true);
    assert.ok(clipboardWrites.at(-1).includes('Custom Lab Model'));
    assert.ok(clipboardWrites.at(-1).includes('5h: 35%'), 'Fallback across all groups must take global minimum 5h (35%)');
    settingsHandle.close();
  } finally {
    host.disposePlugin('antigravity-statusbar');
  }

  // Post-dispose fail-closed guard: disposed runtime refuses UI/clipboard/file actions cleanly
  assert.equal(await app.runtime.copySummary(), false);
  assert.equal(await app.runtime.exportSettings(), false);
  assert.equal(await app.runtime.importSettings(), false);
  assert.equal(app.runtime.openContextPopup(null, 'context'), null);
  assert.equal(app.runtime.openGlobalLimits(), null);
  assert.equal(app.runtime.openSettings(), null);

  // 2. Remote Web: open-host-bridge Tier-1 command + disconnect toast with one-click action
  let remDialogOpens = 0;
  const remToasts = [];
  const remoteHost = sdk.createTestHost({
    surface: 'remote-web',
    hostVersion: '3.9.5',
    remoteBridgeConnected: true,
    locale: 'ko',
    themeMode: 'dark',
    initialSettings: {
      'antigravity-statusbar': {
        status: 'ok',
        data: { mode: 'active', baseUrl: 'http://127.0.0.1:49222', instanceId: 'sb-4100-aabbccdd' },
      },
    },
    onOpenHostBridgeDialog: () => {
      remDialogOpens += 1;
      return true;
    },
    netHandler: (_pluginId, url) => {
      if (String(url).includes('/api/snapshot')) {
        return { ok: false, reason: 'ERR_REMOTE_HOST_DISPOSED' };
      }
      return { ok: true, status: 200, bodyText: '{}' };
    },
  });
  try {
    appendConversationInputBox(remoteHost.doc, 'sess-rem-toast');
    let remCtx = null;
    await remoteHost.mountPlugin(manifest, (addonCtx) => {
      remCtx = addonCtx;
      setupStatusbarV3(
        {
          ...addonCtx,
          ui: {
            ...addonCtx.ui,
            showToast(opts) {
              remToasts.push(opts);
              return addonCtx.ui.showToast(opts);
            },
          },
        },
        { doc: remoteHost.doc, win: remoteHost.win, pollConfig: { normalPollMs: 60000, quotaPollMs: 60000 } },
      );
    });
    await flush(60);

    // #3 Remote Web registers open-host-bridge Tier-1 command
    assert.ok(
      remCtx.ui.listCommands().some((c) => c.actionId === 'open-host-bridge'),
      'Remote Web must register open-host-bridge Tier-1 command',
    );
    remCtx.ui.invokeCommand('antigravity-statusbar', 'open-host-bridge');
    assert.equal(remDialogOpens, 1);

    // #5 Disconnect toast carries one-click Host Bridge action button
    const discToast = remToasts.find((x) => x && x.variant === 'warning' && x.action && typeof x.action.onClick === 'function');
    assert.ok(discToast, 'Remote Web disconnect toast must offer one-click Host Bridge action');
    discToast.action.onClick();
    assert.equal(remDialogOpens, 2);
  } finally {
    remoteHost.disposePlugin('antigravity-statusbar');
  }
});

test('TC-V3-PARITY-12 (v3.11.1): Remote Web resolvePort and poller ERR_REMOTE_HOST_DISPOSED fail closed (clears stale snapshot, quotaState, credentials, and halts polling)', async (t) => {
  const sdk = loadAddonsSdk();
  if (!sdk || typeof sdk.createTestHost !== 'function') {
    if (process.env.REQUIRE_ADDONS_SDK === '1') {
      assert.fail('REQUIRE_ADDONS_SDK=1 set, but @extenra/sdk could not be loaded');
    }
    t.skip('@extenra/sdk sibling repo is not present on this CI runner');
    return;
  }

  const manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));
  let bridgeDisposed = false;
  let postDisposeFetchCount = 0;

  const remoteHost = sdk.createTestHost({
    surface: 'remote-web',
    hostVersion: '3.9.5',
    remoteBridgeConnected: true,
    locale: 'ko',
    themeMode: 'dark',
    initialPortAllocations: {
      'antigravity-statusbar': { 'antigravity-sidecar': 49230 },
    },
    initialSettings: {
      'antigravity-statusbar': {
        status: 'ok',
        data: { mode: 'active', baseUrl: 'http://127.0.0.1:49230', instanceId: 'sb-4100-aabbccdd' },
      },
    },
    netHandler: (_pluginId, url) => {
      if (bridgeDisposed) {
        postDisposeFetchCount += 1;
        return { ok: false, reason: 'ERR_REMOTE_HOST_DISPOSED' };
      }
      const parsed = new URL(url);
      if (parsed.pathname === '/api/snapshot') {
        return {
          ok: true,
          status: 200,
          bodyText: JSON.stringify({
            sessionId: 'sess-disposed-check',
            modelName: 'Gemini 4 Neon',
            usedTokens: 64000,
            effectiveLimit: 256000,
            usagePercent: 25,
            cacheHitPercent: 90,
            status: 'IDLE',
          }),
        };
      }
      if (parsed.pathname === '/api/quota') {
        return {
          ok: true,
          status: 200,
          bodyText: JSON.stringify({
            available: true,
            groups: [
              {
                label: 'Gemini',
                buckets: [
                  { window: '5h', remainingPercent: 85, resetTime: '2099-01-01T05:00:00Z' },
                  { window: 'weekly', remainingPercent: 70, resetTime: '2099-01-07T00:00:00Z' },
                ],
              },
            ],
          }),
        };
      }
      return { ok: true, status: 200, bodyText: '{}' };
    },
  });

  try {
    appendConversationInputBox(remoteHost.doc, 'sess-disposed-check');
    let app = null;
    await remoteHost.mountPlugin(manifest, (addonCtx) => {
      const wrappedCtx = {
        ...addonCtx,
        net: {
          ...addonCtx.net,
          async resolvePort(target) {
            if (bridgeDisposed) {
              return Object.freeze({ ok: false, target, reason: 'ERR_REMOTE_HOST_DISPOSED' });
            }
            return addonCtx.net.resolvePort(target);
          },
        },
      };
      app = setupStatusbarV3(wrappedCtx, {
        doc: remoteHost.doc,
        win: remoteHost.win,
        pollConfig: { normalPollMs: 30, quotaPollMs: 60000, portResolveRetryMs: 10 },
      });
    });
    await flush(60);

    // Precondition: live snapshot + quota loaded and API configured
    assert.equal(app.api.isConfigured(), true);
    const prePop = app.runtime.openContextPopup(null, 'context');
    assert.ok(prePop.getElementById('ctx-hero-card').textContent.includes('25%'));
    prePop.close();

    // 1. Live polling hits ERR_REMOTE_HOST_DISPOSED -> clears credentials, snapshot, quota, and halts polling
    bridgeDisposed = true;
    await flush(90);

    assert.equal(app.api.isConfigured(), false, 'ERR_REMOTE_HOST_DISPOSED must clear in-memory API credentials');
    const postPop = app.runtime.openContextPopup(null, 'context');
    assert.equal(postPop.getElementById('ctx-hero-card').textContent.includes('25%'), false, 'Stale context percentage must be cleared');
    postPop.close();
    const settingsHandle = app.runtime.openSettings();
    const badge = settingsHandle.getElementById('set-remote-bridge-badge');
    assert.ok(badge && badge.textContent.includes('미연결'), 'Settings badge must display Host Bridge offline');
    settingsHandle.close();

    // Background polling must remain halted while disconnected
    postDisposeFetchCount = 0;
    await flush(90);
    assert.equal(postDisposeFetchCount, 0, 'No further Sidecar fetches may fire after fail-closed transition');
  } finally {
    remoteHost.disposePlugin('antigravity-statusbar');
  }

  // 2. resolvePort() returning ERR_REMOTE_HOST_DISPOSED after a live session clears credentials & stale state immediately
  let failResolveNow = false;
  let capturedOnSettings = null;
  let postResolveFetchCount = 0;
  const resolveHost = sdk.createTestHost({
    surface: 'remote-web',
    hostVersion: '3.9.5',
    remoteBridgeConnected: true,
    locale: 'ko',
    themeMode: 'dark',
    initialPortAllocations: {
      'antigravity-statusbar': { 'antigravity-sidecar': 49231 },
    },
    initialSettings: {
      'antigravity-statusbar': {
        status: 'ok',
        data: { mode: 'active', baseUrl: 'http://127.0.0.1:49231', instanceId: 'sb-4100-aabbccdd' },
      },
    },
    netHandler: (_pluginId, url) => {
      if (failResolveNow) {
        postResolveFetchCount += 1;
      }
      const parsed = new URL(url);
      if (parsed.pathname === '/api/snapshot') {
        return {
          ok: true,
          status: 200,
          bodyText: JSON.stringify({
            sessionId: 'sess-resolve-dispose',
            modelName: 'Gemini 4 Neon',
            usedTokens: 96000,
            effectiveLimit: 256000,
            usagePercent: 38,
            cacheHitPercent: 91,
            status: 'IDLE',
          }),
        };
      }
      if (parsed.pathname === '/api/quota') {
        return {
          ok: true,
          status: 200,
          bodyText: JSON.stringify({
            available: true,
            groups: [
              {
                label: 'Gemini',
                buckets: [
                  { window: '5h', remainingPercent: 77, resetTime: '2099-01-01T05:00:00Z' },
                  { window: 'weekly', remainingPercent: 55, resetTime: '2099-01-07T00:00:00Z' },
                ],
              },
            ],
          }),
        };
      }
      return { ok: true, status: 200, bodyText: '{}' };
    },
  });
  try {
    appendConversationInputBox(resolveHost.doc, 'sess-resolve-dispose');
    let resApp = null;
    await resolveHost.mountPlugin(manifest, (addonCtx) => {
      const origOnDidChange = addonCtx.settingsBridge.onDidChange.bind(addonCtx.settingsBridge);
      const wrappedCtx = {
        ...addonCtx,
        settingsBridge: {
          ...addonCtx.settingsBridge,
          onDidChange(cb) {
            capturedOnSettings = cb;
            return origOnDidChange(cb);
          },
        },
        net: {
          ...addonCtx.net,
          async resolvePort(target) {
            if (failResolveNow) {
              return Object.freeze({ ok: false, target, reason: 'ERR_REMOTE_HOST_DISPOSED' });
            }
            return addonCtx.net.resolvePort(target);
          },
        },
      };
      resApp = setupStatusbarV3(wrappedCtx, {
        doc: resolveHost.doc,
        win: resolveHost.win,
        pollConfig: { normalPollMs: 30, quotaPollMs: 60000, portResolveRetryMs: 10 },
      });
    });
    await flush(60);
    assert.equal(resApp.api.isConfigured(), true);
    const livePop = resApp.runtime.openContextPopup(null, 'context');
    assert.ok(livePop.getElementById('ctx-hero-card').textContent.includes('38%'));
    livePop.close();

    // Trigger settingsBridge active update while resolvePort returns ERR_REMOTE_HOST_DISPOSED
    failResolveNow = true;
    capturedOnSettings({
      status: 'ok',
      data: { mode: 'active', baseUrl: 'http://127.0.0.1:49231', instanceId: 'sb-4100-aabbccdd' },
    });
    await flush(40);
    assert.equal(resApp.api.isConfigured(), false, 'resolvePort ERR_REMOTE_HOST_DISPOSED must clear API credentials');
    const clearedPop = resApp.runtime.openContextPopup(null, 'context');
    assert.equal(clearedPop.getElementById('ctx-hero-card').textContent.includes('38%'), false, 'resolvePort ERR_REMOTE_HOST_DISPOSED must clear stale snapshot');
    clearedPop.close();
    postResolveFetchCount = 0;
    await flush(80);
    assert.equal(postResolveFetchCount, 0, 'resolvePort ERR_REMOTE_HOST_DISPOSED must halt background polling');
  } finally {
    resolveHost.disposePlugin('antigravity-statusbar');
  }
});

test('TC-V3-PARITY-13 (Extenra v6.1.0 TestHarnessV1): error toasts render with variant="error" & ariaLive="assertive" via host toast-manager (never downgraded to info)', async (t) => {
  const sdk = loadAddonsSdk();
  if (!sdk || typeof sdk.createTestHost !== 'function') {
    if (process.env.REQUIRE_ADDONS_SDK === '1') {
      assert.fail('REQUIRE_ADDONS_SDK=1 set, but @extenra/sdk could not be loaded');
    }
    t.skip('@extenra/sdk unavailable');
    return;
  }

  const manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));
  const host = sdk.createTestHost({
    surface: 'desktop',
    hostVersion: '3.9.5',
    locale: 'ko',
    themeMode: 'dark',
    initialPortAllocations: {
      'antigravity-statusbar': {
        'antigravity-sidecar': { port: 49240, preferredPort: 49240, fallbackUsed: false, leaseId: 'lease-v395-toast' },
      },
    },
    initialSettings: {
      'antigravity-statusbar': {
        status: 'ok',
        data: { mode: 'active', baseUrl: 'http://127.0.0.1:49240', instanceId: 'sb-4100-aabbccdd' },
      },
    },
    async netHandler(_pluginId, url) {
      const { pathname } = new URL(url);
      if (pathname === '/api/sessions') {
        return { ok: true, status: 200, bodyText: JSON.stringify({ sessions: [{ sessionId: 'sess-toast-395' }] }) };
      }
      if (pathname === '/api/snapshot') {
        return {
          ok: true,
          status: 200,
          bodyText: JSON.stringify({
            sessionId: 'sess-toast-395',
            modelName: 'Gemini 4 Neon',
            usedTokens: 50000,
            maxContextTokens: 200000,
            effectiveLimit: 200000,
            usagePercent: 25,
            status: 'IDLE',
            compaction: {
              inProgress: false,
              lastError: { code: 'COMPACTION_FAILED', message: 'Compaction RPC failed', at: Date.now() },
            },
          }),
        };
      }
      if (pathname === '/api/quota') {
        return { ok: true, status: 200, bodyText: JSON.stringify({ available: true, groups: [] }) };
      }
      if (pathname === '/api/settings/get') {
        return { ok: true, status: 200, bodyText: JSON.stringify({ autoCompact: true }) };
      }
      return { ok: false, status: 500, bodyText: JSON.stringify({ error: 'FAIL' }) };
    },
  });

  try {
    appendConversationInputBox(host.doc, 'sess-toast-395');

    await host.mountPlugin(manifest, (addonCtx) => {
      setupStatusbarV3(addonCtx, {
        doc: host.doc,
        win: host.win,
        pollConfig: { normalPollMs: 60000, quotaPollMs: 60000 },
      });
    });
    await flush(80);

    const toastCards = host.getToasts({ pluginId: 'antigravity-statusbar' });
    assert.ok(toastCards.length >= 1, 'Expected host toast card for auto-compact error');
    const errToast = toastCards.find((toast) => String(toast.message || '').includes('Compaction RPC failed'));
    assert.ok(errToast, 'Expected toast containing auto-compact error message');
    assert.equal(errToast.variant, 'error', 'Error toast must use official Extenra "error" variant, not downgraded "info"');
    assert.equal(errToast.ariaLive, 'assertive', 'Error toast must carry ariaLive="assertive"');
    assert.equal(errToast.role, 'alert', 'Error toast must carry role="alert"');
  } finally {
    host.disposePlugin('antigravity-statusbar');
  }
});

test('TC-V3-PARITY-14 (v3.11.4): Orchestrator composer model syncs primary badge, shows localized active-turn sub-badge, forwards selectedModelName, and isolates subagents', async (t) => {
  const sdk = loadAddonsSdk();
  if (!sdk || typeof sdk.createTestHost !== 'function') {
    if (process.env.REQUIRE_ADDONS_SDK === '1') {
      assert.fail('REQUIRE_ADDONS_SDK=1 set, but @extenra/sdk could not be loaded');
    }
    t.skip('@extenra/sdk unavailable');
    return;
  }

  const manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));
  const snapshotPayloads = [];
  const clipboardWrites = [];
  const host = sdk.createTestHost({
    surface: 'desktop',
    hostVersion: '3.9.5',
    locale: 'ko',
    themeMode: 'dark',
    initialPortAllocations: {
      'antigravity-statusbar': {
        'antigravity-sidecar': { port: 49241, preferredPort: 49241, fallbackUsed: false, leaseId: 'lease-v3114-orch' },
      },
    },
    initialSettings: {
      'antigravity-statusbar': {
        status: 'ok',
        data: { mode: 'active', baseUrl: 'http://127.0.0.1:49241', instanceId: 'sb-4100-aabbccdd' },
      },
    },
    async netHandler(_pluginId, url, opts) {
      const { pathname } = new URL(url);
      const body = opts?.body ? JSON.parse(String(opts.body)) : {};
      if (pathname === '/api/sessions') {
        return {
          ok: true,
          status: 200,
          bodyText: JSON.stringify({
            sessions: [
              { sessionId: 'sess-orch-main', isSubagent: false },
              { sessionId: 'sess-orch-sub', isSubagent: true },
            ],
          }),
        };
      }
      if (pathname === '/api/snapshot') {
        snapshotPayloads.push(body);
        const isSub = body.sessionId === 'sess-orch-sub';
        return {
          ok: true,
          status: 200,
          bodyText: JSON.stringify({
            sessionId: body.sessionId,
            isSubagent: isSub,
            modelName: 'Gemini 4 Hydrogen (High)',
            selectedModelName: body.selectedModelName || null,
            stepCount: isSub ? 42 : 20424,
            usedTokens: 269100,
            maxContextTokens: 512000,
            effectiveLimit: 512000,
            usagePercent: 53,
            limitSource: 'default',
            cacheHitPercent: 99,
            status: 'CASCADE_RUN_STATUS_RUNNING',
          }),
        };
      }
      if (pathname === '/api/quota') {
        return {
          ok: true,
          status: 200,
          bodyText: JSON.stringify({
            available: true,
            groups: [
              {
                label: 'Gemini',
                buckets: [
                  { window: '5h', remainingPercent: 87, resetTime: '2099-01-01T10:30:00Z' },
                  { window: 'weekly', remainingPercent: 21, resetTime: '2099-01-07T00:00:00Z' },
                ],
              },
              {
                label: 'Claude',
                buckets: [{ window: '5h', remainingPercent: 12, resetTime: '2099-01-01T10:30:00Z' }],
              },
            ],
          }),
        };
      }
      if (pathname === '/api/settings/get') {
        return { ok: true, status: 200, bodyText: JSON.stringify({ autoCompact: true, defaultCustomLimit: 512000 }) };
      }
      return { ok: true, status: 200, bodyText: '{}' };
    },
  });

  try {
    const { view, box } = appendConversationInputBox(host.doc, 'sess-orch-main');

    // Noise elements that MUST be ignored (contenteditable draft, slash chip, attach button)
    const draft = host.doc.createElement('div');
    draft.setAttribute('contenteditable', 'true');
    draft.textContent = 'Claude Opus 999';
    box.appendChild(draft);

    const slashBtn = host.doc.createElement('button');
    slashBtn.textContent = '/gemini-helper';
    box.appendChild(slashBtn);

    const plusBtn = host.doc.createElement('button');
    plusBtn.textContent = '+';
    box.appendChild(plusBtn);

    // Attachment file chips & generic non-dropdown buttons placed BEFORE the model selector
    // MUST NOT hijack selectedModelName, quota group, or per-model context limit
    const fileChipBtn = host.doc.createElement('button');
    fileChipBtn.setAttribute('aria-haspopup', 'listbox');
    fileChipBtn.textContent = 'gemini-4-notes.md';
    box.appendChild(fileChipBtn);

    const extlessChipBtn = host.doc.createElement('button');
    extlessChipBtn.setAttribute('aria-haspopup', 'listbox');
    extlessChipBtn.setAttribute('data-testid', 'attached-file-chip');
    extlessChipBtn.textContent = 'Claude 4 Sonnet';
    box.appendChild(extlessChipBtn);

    const removeChipBtn = host.doc.createElement('button');
    removeChipBtn.setAttribute('aria-haspopup', 'listbox');
    removeChipBtn.setAttribute('aria-label', 'Remove attachment sonnet');
    removeChipBtn.textContent = 'Claude 4 Opus';
    box.appendChild(removeChipBtn);

    const dialogFolderChip = host.doc.createElement('button');
    dialogFolderChip.setAttribute('aria-haspopup', 'dialog');
    dialogFolderChip.textContent = 'claude-hooks';
    box.appendChild(dialogFolderChip);

    const attachListWrap = host.doc.createElement('div');
    attachListWrap.setAttribute('data-testid', 'attachment-list');
    const containerChip = host.doc.createElement('button');
    containerChip.setAttribute('aria-haspopup', 'listbox');
    containerChip.textContent = 'Claude 4.6 Opus';
    attachListWrap.appendChild(containerChip);
    box.appendChild(attachListWrap);

    const genericBtn = host.doc.createElement('button');
    genericBtn.textContent = 'opus-plan';
    box.appendChild(genericBtn);

    // Real Orchestrator model selector button with nested spans + hidden SVG icon
    const modelBtn = host.doc.createElement('button');
    modelBtn.setAttribute('aria-haspopup', 'listbox');
    const orchSpan = host.doc.createElement('span');
    orchSpan.textContent = 'Orchestrator';
    const nameSpan = host.doc.createElement('span');
    nameSpan.textContent = 'Gemini 4 Neon High';
    const chevSvg = host.doc.createElement('svg');
    chevSvg.textContent = 'v';
    modelBtn.appendChild(orchSpan);
    modelBtn.appendChild(nameSpan);
    modelBtn.appendChild(chevSvg);
    box.appendChild(modelBtn);

    let app = null;
    await host.mountPlugin(manifest, (addonCtx) => {
      const wrappedCtx = {
        ...addonCtx,
        clipboard: {
          async writeText(text) {
            clipboardWrites.push(text);
            return { ok: true, reason: null };
          },
        },
      };
      app = setupStatusbarV3(wrappedCtx, {
        doc: host.doc,
        win: host.win,
        pollConfig: { normalPollMs: 60000, quotaPollMs: 60000 },
      });
    });
    await flush(80);

    // 1. /api/snapshot receives selectedModelName from composer
    assert.ok(
      snapshotPayloads.some((p) => p.sessionId === 'sess-orch-main' && p.selectedModelName === 'Orchestrator Gemini 4 Neon High'),
      `Expected /api/snapshot to include selectedModelName, got ${JSON.stringify(snapshotPayloads)}`,
    );

    // 2. Quick popover primary badge matches composer & shows localized active-turn sub-badge
    const pop = app.runtime.openContextPopup(null, 'context');
    assert.equal(pop.getElementById('ctx-model-badge').textContent, 'Orchestrator Gemini 4 Neon High');
    const runtimeBadge = pop.getElementById('ctx-model-runtime');
    assert.equal(runtimeBadge.hidden, false);
    assert.equal(runtimeBadge.textContent, '실행: Gemini 4 Hydrogen (High)');

    // English locale updates active-turn sub-badge cleanly
    host.setLocale('en');
    await flush(20);
    assert.equal(runtimeBadge.textContent, 'Active: Gemini 4 Hydrogen (High)');
    host.setLocale('ko');
    await flush(20);

    // 3. Copy summary includes both selected Orchestrator model and active executed model + Gemini quota
    assert.equal(await app.runtime.copySummary(), true);
    assert.ok(
      clipboardWrites.at(-1).includes('Model: Orchestrator Gemini 4 Neon High (Active: Gemini 4 Hydrogen (High))'),
      `Unexpected summary: ${clipboardWrites.at(-1)}`,
    );
    assert.ok(clipboardWrites.at(-1).includes('5h: 87%'));
    pop.close();

    // 4. "Use current model" button populates Orchestrator composer model
    const modal = app.runtime.openGlobalLimits();
    modal.getElementById('gm-use-current-model-btn').click({ isTrusted: true });
    assert.equal(modal.getElementById('gm-model-name-input').value, 'Orchestrator Gemini 4 Neon High');
    modal.close();

    // 5. Explicit data-testid="model-selector" takes priority and matching model hides runtime sub-badge;
    //    decimal version names (e.g., Gemini 2.5 Pro) are never misclassified as attachment filenames
    const explicitBtn = host.doc.createElement('button');
    explicitBtn.setAttribute('data-testid', 'model-selector-btn');
    explicitBtn.textContent = 'Gemini 2.5 Pro ▾';
    box.appendChild(explicitBtn);
    app.runtime.mountToActiveBox();
    await flush(50);
    assert.ok(
      snapshotPayloads.some((p) => p.sessionId === 'sess-orch-main' && p.selectedModelName === 'Gemini 2.5 Pro'),
      'Decimal model versions like Gemini 2.5 Pro must not be excluded by file extension filter',
    );
    explicitBtn.textContent = 'Gemini 4 Hydrogen High ▾';
    app.runtime.mountToActiveBox();
    await flush(50);
    const popMatched = app.runtime.openContextPopup(null, 'context');
    assert.equal(popMatched.getElementById('ctx-model-badge').textContent, 'Gemini 4 Hydrogen (High)');
    assert.equal(popMatched.getElementById('ctx-model-runtime').hidden, true);
    popMatched.close();

    // 6. Subagent view NEVER inherits composer model (isolated subagent keeps exact LS modelName)
    const subView = host.doc.createElement('div');
    subView.setAttribute('data-testid', 'subagent-tab-conversation');
    subView.setAttribute('data-cascade-id', 'sess-orch-sub');
    const subBox = host.doc.createElement('div');
    subBox.setAttribute('data-testid', 'agent-input-box');
    const subFakeBtn = host.doc.createElement('button');
    subFakeBtn.setAttribute('data-testid', 'model-selector-btn');
    subFakeBtn.textContent = 'Orchestrator Gemini 4 Neon High';
    subBox.appendChild(subFakeBtn);
    subView.appendChild(subBox);
    host.doc.body.appendChild(subView);
    host.doc.dispatchEvent({ type: 'pointerdown', target: subBox, isTrusted: true });
    await flush(60);
    const subPop = app.runtime.openContextPopup(null, 'context');
    assert.equal(subPop.getElementById('ctx-model-badge').textContent, 'Gemini 4 Hydrogen (High)');
    assert.equal(subPop.getElementById('ctx-model-runtime').hidden, true);
    subPop.close();
  } finally {
    host.disposePlugin('antigravity-statusbar');
  }
});

test('TC-V3-PARITY-15: mismatched boot locale (host="en" vs Sidecar="ko") preserves host locale authority ("Statusbar") and reverse-syncs { locale: "en" } to Sidecar', async (t) => {
  const sdk = loadAddonsSdk();
  if (!sdk || typeof sdk.createTestHost !== 'function') {
    if (process.env.REQUIRE_ADDONS_SDK === '1') {
      assert.fail('REQUIRE_ADDONS_SDK=1 set, but @extenra/sdk could not be loaded');
    }
    t.skip('@extenra/sdk sibling repo is not present on this CI runner');
    return;
  }

  const manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));
  const netCalls = [];
  let storedSettings = {
    locale: 'ko',
    autoCompact: true,
    compactPrompt: '',
    defaultCustomLimit: 200000,
    modelLimits: [],
    sessions: [],
    customButtons: [],
    disabledRuntimeAddonIds: [],
  };

  const host = sdk.createTestHost({
    surface: 'desktop',
    viewport: { width: 1280, height: 800 },
    locale: 'en',
    themeMode: 'dark',
    initialPortAllocations: {
      'antigravity-statusbar': {
        'antigravity-sidecar': 43219,
      },
    },
    initialSettings: {
      'antigravity-statusbar': {
        status: 'ok',
        data: {
          mode: 'active',
          baseUrl: 'http://127.0.0.1:43219',
          instanceId: 'sb-4100-aabbccdd',
        },
      },
    },
    netHandler: (_pluginId, url, init) => {
      const pathname = new URL(url).pathname;
      const body = JSON.parse(init?.body || '{}');
      netCalls.push({ pathname, body });
      if (pathname === '/api/settings/get') {
        return { ok: true, status: 200, bodyText: JSON.stringify(storedSettings) };
      }
      if (pathname === '/api/settings/update') {
        if (body.locale === 'ko' || body.locale === 'en') {
          storedSettings = { ...storedSettings, locale: body.locale };
        }
        return { ok: true, status: 200, bodyText: JSON.stringify(storedSettings) };
      }
      if (pathname === '/api/quota') {
        return {
          ok: true,
          status: 200,
          bodyText: JSON.stringify({
            available: true,
            stale: false,
            groups: [
              {
                label: 'Gemini Models',
                buckets: [
                  { window: '5h', remainingPercent: 84, resetTime: '2099-11-26T15:00:00Z' },
                  { window: 'weekly', remainingPercent: 71, resetTime: '2099-11-30T00:00:00Z' },
                ],
              },
            ],
          }),
        };
      }
      if (pathname === '/api/sessions') {
        return { ok: true, status: 200, bodyText: JSON.stringify({ sessions: [{ sessionId: 'sess-locale-boot' }] }) };
      }
      if (pathname === '/api/snapshot') {
        return {
          ok: true,
          status: 200,
          bodyText: JSON.stringify({
            sessionId: body.sessionId,
            usedTokens: 64000,
            effectiveLimit: 200000,
            maxContextTokens: 512000,
            usagePercent: 32,
            cacheHitPercent: 90,
            modelName: 'Gemini 4 Neon (High)',
            stepCount: 8,
            limitSource: 'default',
            compaction: { inProgress: false, lastError: null },
          }),
        };
      }
      return { ok: true, status: 200, bodyText: JSON.stringify({ ok: true }) };
    },
  });

  appendConversationInputBox(host.doc, 'sess-locale-boot');

  let mountedApp = null;
  await host.mountPlugin(manifest, (pluginCtx) => {
    mountedApp = setupStatusbarV3(pluginCtx, {
      doc: host.doc,
      win: host.win,
      pollConfig: { normalPollMs: 60_000, quotaPollMs: 60_000 },
    });
  });

  try {
    await flush(60);

    // 1. Sidecar settings were fetched with stale locale='ko', but host locale='en' keeps authority
    assert.ok(netCalls.some((c) => c.pathname === '/api/settings/get'));
    assert.equal(mountedApp.i18n.getLocale(), 'en', 'Host locale "en" must win over Sidecar stale locale "ko" at boot');

    // 2. Settings metadata and opened Settings header render "Statusbar" with EN active
    const pageMeta = host
      .getSettingsPages()
      .find((p) => p.pluginId === 'antigravity-statusbar' && p.id === 'settings');
    assert.equal(pageMeta?.title, 'Statusbar');

    const settingsHandle = mountedApp.runtime.openSettings();
    const getSettingsOv = () =>
      host
        .getOverlays({ pluginId: 'antigravity-statusbar' })
        .find((ov) => ov.id === settingsHandle.overlayId);
    const initialOv = getSettingsOv();
    assert.equal(initialOv?.title, 'Statusbar');
    assert.equal(initialOv?.localeSwitch?.enPressed, true);
    assert.equal(initialOv?.localeSwitch?.koPressed, false);

    // 3. Inline bar reflects English labels (not overwritten by Sidecar "ko")
    const barEl = findDeepByClass(host.doc.body, 'agy-inline-statusbar');
    assert.ok(
      barEl &&
        barEl.textContent.includes('Ctx') &&
        barEl.textContent.includes('Cache') &&
        barEl.textContent.includes('5h Limit') &&
        barEl.textContent.includes('Weekly'),
      `Expected English bar text, got: ${barEl?.textContent}`,
    );
    assert.equal(barEl.textContent.includes('컨텍스트'), false);
    assert.equal(barEl.textContent.includes('5시간 한도'), false);

    // 4. Boot reverse-sync persisted { locale: 'en' } back to Sidecar
    assert.ok(
      netCalls.some((c) => c.pathname === '/api/settings/update' && c.body?.locale === 'en'),
      `Expected boot reverse-sync /api/settings/update { locale: "en" }, got: ${JSON.stringify(netCalls)}`,
    );
    assert.equal(storedSettings.locale, 'en');

    // 5. Runtime host locale switch to 'ko' updates title and persists { locale: 'ko' }
    host.setLocale('ko');
    await flush(30);
    assert.equal(mountedApp.i18n.getLocale(), 'ko');
    assert.equal(getSettingsOv()?.title, '상태바');
    assert.equal(storedSettings.locale, 'ko');
    settingsHandle.close();
  } finally {
    host.disposePlugin('antigravity-statusbar');
  }
});

test('TC-V3-PARITY-16 (Extenra v5.0.0): settingsBridge default-deny rejectSecrets + ctx.security.sanitizeError surface sanitized bar errors, sanitizeNetHeaders null-proto safety, and Desktop EADDRINUSE recovers via allocatePort forceRotate + real Sidecar rebindToLease', async (t) => {
  const sdk = loadAddonsSdk();
  if (!sdk || typeof sdk.createTestHost !== 'function') {
    if (process.env.REQUIRE_ADDONS_SDK === '1') {
      assert.fail('REQUIRE_ADDONS_SDK=1 set, but @extenra/sdk could not be loaded');
    }
    t.skip('@extenra/sdk sibling repo is not present on this CI runner');
    return;
  }

  const http = await import('node:http');
  const { startSidecar } = await import('../../src/adapters/antigravity/sidecar-entry.mjs');
  const manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'statusbar-v410-eaddrinuse-'));
  const hostDataDir = path.join(tmpDir, 'host-data');
  const pluginDataDir = path.join(tmpDir, 'plugin-data');
  fs.mkdirSync(path.join(hostDataDir, 'port-leases'), { recursive: true });
  fs.mkdirSync(pluginDataDir, { recursive: true });

  // Occupy a loopback port so Sidecar hits EADDRINUSE on initial host-allocated port
  const blocker = http.createServer((_req, res) => {
    res.writeHead(404);
    res.end();
  });
  await new Promise((resolve) => blocker.listen(0, '127.0.0.1', resolve));
  const blockedPort = blocker.address().port;

  const leasePath = path.join(hostDataDir, 'port-leases', 'antigravity-statusbar.json');
  const writeLease = (port, leaseId, leaseToken) => {
    fs.writeFileSync(
      leasePath,
      `${JSON.stringify(
        {
          schemaVersion: 1,
          pluginId: 'antigravity-statusbar',
          targets: {
            'antigravity-sidecar': {
              host: '127.0.0.1',
              port,
              origin: `http://127.0.0.1:${port}`,
              leaseId,
              leaseToken,
            },
          },
        },
        null,
        2,
      )}\n`,
      'utf8',
    );
  };

  let activeLeaseRecord = {
    port: blockedPort,
    leaseId: 'v410-lease-blocked-0001',
    leaseToken: 'v410-lease-token-blocked-0123456789abcdef',
  };
  writeLease(activeLeaseRecord.port, activeLeaseRecord.leaseId, activeLeaseRecord.leaseToken);

  // Minimal Connect/JSON LS stub so post-rebind /api/sessions & /api/snapshot return 200 deterministically
  // instead of racing 502 ECONNREFUSED against /api/quota (200) on api.isConnected()
  const lsStub = http.createServer((req, res) => {
    req.resume();
    req.on('end', () => {
      if (req.url?.endsWith('/GetAllCascadeTrajectories')) {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(
          JSON.stringify({
            trajectorySummaries: {
              'sess-v500-recover': {
                summary: 'Recovery Session',
                stepCount: 4,
                status: 'CASCADE_RUN_STATUS_IDLE',
                lastModifiedTime: '2026-12-28T00:00:00Z',
              },
            },
          }),
        );
        return;
      }
      if (req.url?.endsWith('/StreamAgentStateUpdates')) {
        const payload = Buffer.from(
          JSON.stringify({
            update: {
              conversationId: 'sess-v500-recover',
              status: 'CASCADE_RUN_STATUS_IDLE',
              trajectorySlice: { totalGeneratorMetadataLength: 1200 },
              contextWindowUsage: {
                estimatedTokensUsed: 12_000,
                maxContextTokens: 200_000,
                lastStepIndex: 3,
              },
            },
          }),
          'utf8',
        );
        const header = Buffer.alloc(5);
        header[0] = 0;
        header.writeUInt32BE(payload.length, 1);
        res.writeHead(200, { 'content-type': 'application/connect+json' });
        res.end(Buffer.concat([header, payload]));
        return;
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end('{}');
    });
  });
  await new Promise((resolve) => lsStub.listen(0, '127.0.0.1', resolve));
  const lsStubPort = lsStub.address().port;

  let started = null;
  let host = null;
  try {
    started = await startSidecar(
      {
        ANTIGRAVITY_LS_ADDRESS: `127.0.0.1:${lsStubPort}`,
        ANTIGRAVITY_CSRF_TOKEN: 'test-csrf',
        ANTIGRAVITY_PLUGIN_DATA_DIR: pluginDataDir,
        ANTIGRAVITY_ADDON_HOST_DATA_DIR: hostDataDir,
        STATUSBAR_SWEEP_INTERVAL_MS: '600000',
      },
      { leaseSyncIntervalMs: 600_000 },
    );

    // Sidecar hit EADDRINUSE on blockedPort -> fell back to ephemeral port with lease === null
    assert.notEqual(started.port, blockedPort);
    assert.equal(started.getActiveLease(), null);

    const runtimeJson = JSON.parse(
      fs.readFileSync(path.join(hostDataDir, 'antigravity-statusbar-runtime.json'), 'utf8'),
    );
    assert.equal(runtimeJson.mode, 'active');
    assert.equal(runtimeJson.baseUrl, started.url);
    assert.equal(runtimeJson.token, undefined);
    assert.match(runtimeJson.instanceId, /^sb-[1-9]\d{0,9}-[a-f0-9]{8}$/);

    // Let Extenra SDK createTestHost allocate & authorize the rotated port directly
    const forceRotateCalls = [];
    const brokerRequestLogs = [];

    const req = createRequire(import.meta.url);
    const extenraRoot = path.resolve(REPO_ROOT, '..', 'extenra');
    const { sanitizeNetHeaders } = req(path.join(extenraRoot, 'src', 'core', 'net-policy.js'));
    const nullProtoHeaders = sanitizeNetHeaders({ 'content-type': 'application/json' });
    assert.equal(
      Object.getPrototypeOf(nullProtoHeaders),
      null,
      'Extenra v5.0.0 sanitizeNetHeaders() must return null-prototype dictionary',
    );
    assert.equal(Object.hasOwn(nullProtoHeaders, 'content-type'), true);

    host = sdk.createTestHost({
      surface: 'desktop',
      hostVersion: '6.1.0',
      viewport: { width: 1280, height: 800 },
      locale: 'ko',
      themeMode: 'dark',
      initialPortAllocations: {
        'antigravity-statusbar': {
          'antigravity-sidecar': blockedPort,
        },
      },
      initialSettings: {
        'antigravity-statusbar': {
          status: 'ok',
          data: runtimeJson,
        },
      },
      netHandler: async (_pluginId, url, init) => {
        const parsed = new URL(url);
        const sentHeaders = init?.headers || {};
        brokerRequestLogs.push({
          port: Number(parsed.port),
          pathname: parsed.pathname,
          hasStatusbarToken: Object.hasOwn(sentHeaders, 'x-statusbar-token'),
        });
        // Real Node HTTP forwarding mirroring Extenra Main net-fetch-broker (injects X-Addon-Host-Broker + lease headers)
        return new Promise((resolve) => {
          const req = http.request(
            {
              hostname: '127.0.0.1',
              port: Number(parsed.port),
              method: init?.method || 'POST',
              path: parsed.pathname,
              headers: {
                host: `127.0.0.1:${parsed.port}`,
                origin: `http://127.0.0.1:${parsed.port}`,
                'content-type': 'application/json',
                'x-addon-host-broker': '1',
                'x-addon-host-plugin': 'antigravity-statusbar',
                'x-addon-host-port-target': 'antigravity-sidecar',
                'x-addon-host-lease-id': activeLeaseRecord.leaseId,
                'x-addon-host-lease-token': activeLeaseRecord.leaseToken,
              },
            },
            (res) => {
              const chunks = [];
              res.on('data', (c) => chunks.push(c));
              res.on('end', () => {
                const bodyText = Buffer.concat(chunks).toString('utf8');
                resolve({
                  ok: res.statusCode >= 200 && res.statusCode < 300,
                  status: res.statusCode,
                  bodyText,
                });
              });
            },
          );
          req.on('error', () => resolve({ ok: false, reason: 'ERR_NET_REQUEST_FAILED' }));
          req.end(init?.body || '{}');
        });
      },
    });

    appendConversationInputBox(host.doc, 'sess-v500-recover');
    let mountedApp = null;
    let capturedCtx = null;
    let sanitizeCallCount = 0;
    const settingsListeners = new Set();
    await host.mountPlugin(manifest, (addonCtx) => {
      capturedCtx = addonCtx;
      assert.equal(addonCtx.env.capabilities.hasStructuredDiagnostics, true);
      assert.equal(typeof addonCtx.security.sanitizeError, 'function');
      const wrappedNet = {
        ...addonCtx.net,
        async allocatePort(target, opts) {
          forceRotateCalls.push({ target, opts });
          const sdkLease = await addonCtx.net.allocatePort(target, opts);
          if (sdkLease && sdkLease.ok) {
            activeLeaseRecord = {
              port: sdkLease.port,
              leaseId: sdkLease.leaseId || 'v500-lease-rotated-0002',
              leaseToken: 'v500-lease-token-rotated-fedcba9876543210',
            };
            writeLease(activeLeaseRecord.port, activeLeaseRecord.leaseId, activeLeaseRecord.leaseToken);
            // Deterministically await Sidecar hot-rebind so recovery does not race on timer/mtime granularity
            const rebound = await started.reconcileHostLease({ force: true });
            assert.equal(rebound, true, 'Sidecar reconcileHostLease({ force: true }) must rebind to rotated lease');
          }
          return sdkLease;
        },
      };
      const wrappedSecurity = {
        ...addonCtx.security,
        sanitizeError(err, opts) {
          sanitizeCallCount += 1;
          return addonCtx.security.sanitizeError(err, opts);
        },
      };
      const subscribeSettings = (fnName) => (cb) => {
        settingsListeners.add(cb);
        const unsub = addonCtx.settingsBridge[fnName](cb);
        return () => {
          settingsListeners.delete(cb);
          unsub();
        };
      };
      const runtimeJsonPath = path.join(hostDataDir, 'antigravity-statusbar-runtime.json');
      const readLiveSettings = () => {
        try {
          const liveData = JSON.parse(fs.readFileSync(runtimeJsonPath, 'utf8'));
          return { status: 'ok', data: liveData };
        } catch {
          return typeof addonCtx.settingsBridge.getSnapshot === 'function'
            ? addonCtx.settingsBridge.getSnapshot()
            : addonCtx.settingsBridge.getSettings();
        }
      };
      const wrappedSettingsBridge = {
        ...addonCtx.settingsBridge,
        getSnapshot: readLiveSettings,
        getSettings: readLiveSettings,
        onChange: subscribeSettings('onChange'),
        onSettingsChange: subscribeSettings('onSettingsChange'),
        onDidChange: subscribeSettings('onDidChange'),
      };
      mountedApp = setupStatusbarV3(
        { ...addonCtx, net: wrappedNet, security: wrappedSecurity, settingsBridge: wrappedSettingsBridge },
        {
          doc: host.doc,
          win: host.win,
          pollConfig: {
            normalPollMs: 60_000,
            quotaPollMs: 60_000,
            leaseRebindWaitMs: 350,
            leaseRotateCooldownMs: 400,
          },
        },
      );
    });

    // Wait deterministically for initial failure on blockedPort -> forceRotate -> Sidecar rebindToLease -> 200 OK
    const waitDeadline = Date.now() + 4_000;
    while (
      Date.now() < waitDeadline &&
      !(
        forceRotateCalls.length >= 1 &&
        started.port === activeLeaseRecord.port &&
        mountedApp.api.getBaseUrl() === `http://127.0.0.1:${activeLeaseRecord.port}` &&
        mountedApp.api.isConnected()
      )
    ) {
      await flush(25);
    }
    await flush(50);

    assert.equal(forceRotateCalls.length, 1, 'Renderer must call allocatePort({ forceRotate: true }) once on EADDRINUSE mismatch');
    assert.deepEqual(forceRotateCalls[0], { target: 'antigravity-sidecar', opts: { forceRotate: true } });
    assert.notEqual(activeLeaseRecord.port, blockedPort);
    assert.equal(started.port, activeLeaseRecord.port, 'Sidecar must hot-rebind to newly allocated host lease port');
    assert.equal(started.getActiveLease()?.leaseId, activeLeaseRecord.leaseId);
    assert.equal(mountedApp.api.getBaseUrl(), `http://127.0.0.1:${activeLeaseRecord.port}`);
    assert.equal(mountedApp.api.isConnected(), true, 'Tokenless brokered connection must succeed after rebind');
    assert.equal(capturedCtx.services.has('host.statusbar'), true, 'Unconditional service-bus declaration must allow host.statusbar');
    assert.ok(
      brokerRequestLogs.every((r) => r.hasStatusbarToken === false),
      'Zero x-statusbar-token headers may be sent in v5.0.0 broker mode',
    );
    const updatedRuntimeJson = JSON.parse(
      fs.readFileSync(path.join(hostDataDir, 'antigravity-statusbar-runtime.json'), 'utf8'),
    );
    assert.equal(updatedRuntimeJson.baseUrl, `http://127.0.0.1:${activeLeaseRecord.port}`);
    assert.equal(updatedRuntimeJson.token, undefined);

    // Real @extenra/sdk v5.0.0 rejectSecrets enforcement + ctx.security.sanitizeError statusbar UI surfacing
    const secretSaveRes = await capturedCtx.settingsBridge.saveSettings({
      mode: 'active',
      baseUrl: updatedRuntimeJson.baseUrl,
      token: 'sk-ant-raw-secret-must-never-leak-0123456789',
    });
    assert.equal(secretSaveRes.ok, false, 'Extenra v5.0.0 settingsBridge must reject plaintext tokens by default');
    assert.equal(secretSaveRes.reason, 'ERR_SETTINGS_PLAINTEXT_SECRET_FORBIDDEN');
    assert.equal(secretSaveRes.diagnostic?.code, 'ERR_SETTINGS_PLAINTEXT_SECRET_FORBIDDEN');

    // Emit settingsBridge error snapshot containing both canonical diagnostic and raw secret text
    for (const listener of settingsListeners) {
      listener({
        status: 'error',
        data: null,
        reason: secretSaveRes.reason,
        diagnostic: secretSaveRes.diagnostic,
        message: 'sk-ant-raw-secret-must-never-leak-0123456789 C:\\Users\\secret\\path',
      });
    }
    await flush(30);
    assert.ok(sanitizeCallCount >= 1, 'Real @extenra/sdk ctx.security.sanitizeError must be invoked on settingsBridge error');
    assert.equal(mountedApp.api.isConfigured(), false, 'Bridge error must clear stale connection');
    const barEl = findDeepByClass(host.doc.body, 'agy-inline-statusbar');
    assert.ok(barEl, 'Mounted statusbar element must exist in Shadow DOM');
    assert.equal(barEl.getAttribute('data-bridge-error'), 'ERR_SETTINGS_PLAINTEXT_SECRET_FORBIDDEN');
    assert.ok(barEl.textContent.includes('ERR_SETTINGS_PLAINTEXT_SECRET_FORBIDDEN'));
    assert.equal(barEl.textContent.includes('sk-ant-raw-secret'), false, 'Raw secret must never leak to statusbar DOM');
    assert.equal(barEl.textContent.includes('C:\\Users\\secret'), false, 'Raw local path must never leak to statusbar DOM');
    const toastEls = host.getToasts({ pluginId: 'antigravity-statusbar', variant: 'error' });
    assert.ok(
      toastEls.some((toast) => String(toast.message || '').includes('ERR_SETTINGS_PLAINTEXT_SECRET_FORBIDDEN')),
      'Host toast manager must render variant="error" toast with sanitized bridge error code',
    );
    assert.equal(
      toastEls.some((toast) => String(toast.message || '').includes('sk-ant-raw-secret')),
      false,
      'Host error toast must never echo raw secret text',
    );

    // Emit raw-only untrusted error snapshot -> SDK sanitizeError must still sanitize without leaking raw text
    for (const listener of settingsListeners) {
      listener({
        status: 'error',
        data: null,
        reason: 'raw unformatted secret sk-ant-raw-secret-second',
      });
    }
    await flush(20);
    assert.equal(barEl.textContent.includes('sk-ant-raw-secret-second'), false);

    // Restoring standby clears data-bridge-error and ctxBtn.title tooltip completely
    for (const listener of settingsListeners) {
      listener({ status: 'missing', data: null });
    }
    await flush(20);
    assert.equal(barEl.getAttribute('data-bridge-error') || '', '');
    const ctxBtn = findDeepByClass(barEl, 'agy-inline-metric-btn');
    assert.equal(ctxBtn?.title || '', '', 'ctxBtn.title error tooltip must clear on recovery to standby');
  } finally {
    if (host) host.disposePlugin('antigravity-statusbar');
    if (started) await started.stop();
    blocker.closeAllConnections?.();
    await new Promise((resolve) => blocker.close(resolve));
    lsStub.closeAllConnections?.();
    await new Promise((resolve) => lsStub.close(resolve));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('TC-V6-PARITY-01 (Extenra v6.1.0): createTestHost().mountPluginDir() loads modular runtime/renderer/ bundle with TestHarnessV1 zero-leak disposal and AnalyzerPolicyV1 check', veridgerCase('ANTIGRAVITY_STATUSBAR-TC-INT-0001', async (t) => {
  const sdk = loadAddonsSdk();
  if (!sdk || typeof sdk.createTestHost !== 'function') {
    if (process.env.REQUIRE_ADDONS_SDK === '1') {
      assert.fail('REQUIRE_ADDONS_SDK=1 set, but @extenra/sdk could not be loaded');
    }
    t.skip('@extenra/sdk sibling repo is not present on this CI runner');
    return;
  }

  const manifestOnDisk = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));

  for (const surface of ['desktop', 'remote-web']) {
    const netCalls = [];
    const host = sdk.createTestHost({
      surface,
      hostVersion: '6.1.0',
      viewport: { width: 1280, height: 800 },
      locale: 'ko',
      themeMode: 'dark',
      remoteBridgeConnected: surface === 'remote-web',
      uiAnchors: {
        'conversation-view': ['[data-testid="conversation-view"]'],
        'active-composer': ['[data-testid="agent-input-box"]'],
      },
      initialPortAllocations: {
        'antigravity-statusbar': {
          'antigravity-sidecar': 43222,
        },
      },
      initialSettings: {
        'antigravity-statusbar': {
          status: 'ok',
          data: {
            mode: 'active',
            baseUrl: 'http://127.0.0.1:43222',
            instanceId: 'sb-6100-11223344',
          },
        },
      },
      netHandler: (_pluginId, url, init) => {
        const pathname = new URL(url).pathname;
        netCalls.push({ url, pathname, hasToken: Boolean(init?.headers?.['x-statusbar-token']) });
        if (pathname === '/api/settings/get') {
          return { ok: true, status: 200, bodyText: JSON.stringify({ locale: 'ko', autoCompact: false }) };
        }
        if (pathname === '/api/quota') {
          return { ok: true, status: 200, bodyText: JSON.stringify({ available: true, stale: false, groups: [] }) };
        }
        if (pathname === '/api/sessions') {
          return { ok: true, status: 200, bodyText: JSON.stringify({ sessions: [{ sessionId: `sess-v6-${surface}` }] }) };
        }
        if (pathname === '/api/snapshot') {
          return {
            ok: true,
            status: 200,
            bodyText: JSON.stringify({
              sessionId: `sess-v6-${surface}`,
              usedTokens: 64000,
              effectiveLimit: 200000,
              maxContextTokens: 512000,
              usagePercent: 32,
              cacheHitPercent: 85,
              modelName: 'Gemini 4 Neon (High)',
              stepCount: 6,
              limitSource: 'default',
              compaction: { inProgress: false, lastError: null },
              tokenBreakdown: [],
            }),
          };
        }
        return { ok: true, status: 200, bodyText: JSON.stringify({ ok: true }) };
      },
    });

    appendConversationInputBox(host.doc, `sess-v6-${surface}`);
    try {
      assert.equal(host.testHarnessVersion, 1);
      const mounted = await host.mountPluginDir(REPO_ROOT);
      assert.equal(mounted.ok, true);
      assert.equal(mounted.pluginId, 'antigravity-statusbar');
      assert.equal(mounted.entryKey, 'index.js');
      assert.equal(mounted.fileCount, 13);
      assert.equal(mounted.manifest.schemaVersion, 4);
      assert.equal(
        mounted.rendererBundleSha256,
        manifestOnDisk.integrity.rendererBundleSha256,
        `mountPluginDir(${surface}) Merkle SHA-256 must match addon-manifest.v4.json`,
      );
      await flush(50);
      assert.ok(
        netCalls.some((c) => c.pathname === '/api/snapshot' && c.hasToken === false),
        `Mounted modular v4 bundle on ${surface} must poll /api/snapshot via tokenless broker`,
      );
      const settingsPages = host.getSettingsPages();
      assert.ok(
        settingsPages.some((p) => p.pluginId === 'antigravity-statusbar'),
        `Mounted modular v4 bundle on ${surface} must register Tier-1 settings page`,
      );
      // Open Settings via TestHarnessV1, inspect closed Shadow DOM overlay, then dispose and prove zero leaked artifacts
      const opened = host.openSettingsPage('antigravity-statusbar', 'settings');
      assert.equal(opened.ok, true);
      const overlays = host.getOverlays({ pluginId: 'antigravity-statusbar' });
      assert.ok(overlays.length >= 1, `Expected open Settings overlay on ${surface}`);
      assert.equal(overlays[0].hasCanvasBody, true);
      assert.deepEqual(host.getErrors({ pluginId: 'antigravity-statusbar' }), []);
      host.disposePlugin('antigravity-statusbar');
      const afterDispose = host.getMountedArtifactSummary('antigravity-statusbar');
      assert.equal(afterDispose.ownerNodeCount, 0);
      assert.equal(afterDispose.slotCount, 0);
      assert.equal(afterDispose.overlayCount, 0);
      assert.equal(afterDispose.toastCount, 0);
      assert.equal(afterDispose.settingsPageCount, 0);
      assert.equal(afterDispose.styleCount, 0);
      assert.equal(afterDispose.activeObserverCount, 0);
      assert.equal(afterDispose.activeListenerCount, 0);
      assert.equal(afterDispose.activeTimerCount, 0);
    } finally {
      host.disposePlugin('antigravity-statusbar');
    }
  }

  // Verify full cross-module AnalyzerPolicyV1 & AddonManifest.v4 check via @extenra/sdk v6.1.0 CLI
  const agAddonBin = path.resolve(REPO_ROOT, '..', 'extenra', 'packages', 'sdk', 'bin', 'ag-addon.js');
  if (fs.existsSync(agAddonBin)) {
    const { stdout } = await execFileAsync(
      process.execPath,
      [agAddonBin, 'check', '--policy', '1', '--format', 'json'],
      {
        cwd: REPO_ROOT,
        maxBuffer: 4 * 1024 * 1024,
      },
    );
    const checkResult = JSON.parse(stdout);
    assert.equal(checkResult.ok, true);
    assert.equal(checkResult.pluginId, 'antigravity-statusbar');
    assert.equal(checkResult.schemaVersion, 4);
    assert.equal(checkResult.manifestFileName, 'addon-manifest.v4.json');
    assert.equal(checkResult.rendererBundleFileCount, 13);
    assert.equal(checkResult.rendererBundleSha256, manifestOnDisk.integrity.rendererBundleSha256);
    assert.equal(checkResult.policyVersion, 1);
    assert.equal(checkResult.policyRevision, '1.0');
    assert.deepEqual(checkResult.diagnostics, []);
    assert.deepEqual(checkResult.errors, []);

    const { stdout: textOut } = await execFileAsync(
      process.execPath,
      [agAddonBin, 'check', '--policy', '1', '--format', 'text'],
      {
        cwd: REPO_ROOT,
        maxBuffer: 4 * 1024 * 1024,
      },
    );
    assert.match(textOut, /ok=true/);

    await assert.rejects(
      execFileAsync(process.execPath, [agAddonBin, 'check', '--policy', '99', '--format', 'json'], {
        cwd: REPO_ROOT,
      }),
      (err) => {
        const combined = `${err?.stdout || ''}${err?.stderr || ''}${err?.message || ''}`;
        return combined.includes('ERR_SDK_UNSUPPORTED_POLICY_VERSION');
      },
      'Unsupported --policy version must fail closed with ERR_SDK_UNSUPPORTED_POLICY_VERSION',
    );
  }
}));
