import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import http from 'node:http';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import zlib from 'node:zlib';

import { buildStaticRenderer } from '../../scripts/build-renderer.mjs';
import { installPlugin, resolveInstallWorkParent } from '../../scripts/install-plugin.mjs';
import {
  createDeterministicTarGz,
  packRelease,
  parsePackArgs,
} from '../../scripts/pack-release.mjs';

import { createAddonRegistry } from '../../src/adapters/antigravity/addon/addon-bridge.mjs';
import { createBarController } from '../../src/adapters/antigravity/addon/bar-controller.mjs';
import { createBarView } from '../../src/adapters/antigravity/addon/bar-view.mjs';
import {
  startAddonStatusbar,
  startStandbyStatusbar,
} from '../../src/adapters/antigravity/addon/bootstrap.mjs';
import {
  renderAddonRendererBundle,
  setupStatusbarV3,
} from '../../src/adapters/antigravity/addon/bundle-builder.mjs';
import { createInlineI18n } from '../../src/adapters/antigravity/addon/i18n.mjs';
import {
  createSettingsBridgePublisher,
  resolveConfinedRendererTarget,
  resolveConfinedSettingsBridgeTarget,
} from '../../src/adapters/antigravity/addon/runtime-publisher.mjs';
import { createSurfaceViews } from '../../src/adapters/antigravity/addon/surface-views.mjs';
import {
  createAntigravityCompactionAdapter,
  resolveSafeAgentApiExe,
} from '../../src/adapters/antigravity/compaction-adapter.mjs';
import {
  assertNoSymlinkAncestors,
  isUnsafeWindowsOrUncPath,
  isWindowsReservedDeviceSegment,
  resolveSafeLocalPath,
} from '../../src/adapters/shared/fs-safety.mjs';
import { createAntigravityTelemetryAdapter } from '../../src/adapters/antigravity/telemetry-mapper.mjs';
import { createJsonSettingsStore } from '../../src/adapters/storage/json-settings-store.mjs';
import { validateSessionId } from '../../src/core/model/context-policy.mjs';
import { veridgerCase, veridgerKind } from '@jaeseongs95/veridger-test-adapter/veridger-sdk.js';

veridgerKind('SEC');

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

function createTinyElement(tagName) {
  const listeners = new Map();
  const attrs = new Map();
  const el = {
    tagName: String(tagName || 'div').toUpperCase(),
    className: '',
    textContent: '',
    title: '',
    type: '',
    disabled: false,
    style: {},
    childNodes: [],
    parentNode: null,
    get firstChild() {
      return this.childNodes[0] || null;
    },
    appendChild(child) {
      child.parentNode = this;
      this.childNodes.push(child);
      return child;
    },
    removeChild(child) {
      const idx = this.childNodes.indexOf(child);
      if (idx >= 0) {
        this.childNodes.splice(idx, 1);
        child.parentNode = null;
      }
      return child;
    },
    setAttribute(k, v) {
      attrs.set(k, String(v));
    },
    getAttribute(k) {
      return attrs.has(k) ? attrs.get(k) : null;
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      const list = listeners.get(type);
      if (!list) return;
      const idx = list.indexOf(fn);
      if (idx >= 0) list.splice(idx, 1);
    },
    getBoundingClientRect() {
      return { top: 10, right: 110, bottom: 34, left: 10, width: 100, height: 24 };
    },
    click(ev) {
      const list = listeners.get('click') || [];
      for (const fn of list) fn(ev);
    },
  };
  return el;
}

function findAll(root, predicate, out = []) {
  if (!root || typeof root !== 'object') return out;
  if (predicate(root)) out.push(root);
  const children = Array.isArray(root.childNodes) ? root.childNodes : [];
  for (const child of children) {
    findAll(child, predicate, out);
  }
  return out;
}

function createTinyDoc() {
  return {
    createElement(tag) {
      return createTinyElement(tag);
    },
  };
}

function createTinyDocument() {
  const body = createTinyElement('body');
  const listeners = new Map();
  return {
    body,
    documentElement: body,
    visibilityState: 'visible',
    createElement(tag) {
      return createTinyElement(tag);
    },
    querySelectorAll(sel) {
      if (sel === '[data-testid="agent-input-box"]') {
        return findAll(body, (n) => n.getAttribute('data-testid') === 'agent-input-box');
      }
      if (sel === '[data-cascade-id]') {
        return findAll(body, (n) => Boolean(n.getAttribute('data-cascade-id')));
      }
      return [];
    },
    querySelector(sel) {
      return this.querySelectorAll(sel)[0] || null;
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      const list = listeners.get(type);
      if (!list) return;
      const idx = list.indexOf(fn);
      if (idx >= 0) list.splice(idx, 1);
    },
  };
}

test('TC-TRUST-01: delegated onClick exposes frozen anchorRect only and ALL 8 privileged click handlers fail-closed on missing/forged/untrusted events', async () => {
  const doc = createTinyDoc();
  const i18n = createInlineI18n('en');
  const barView = createBarView({ doc, i18n });
  const untrustedPayloads = [undefined, null, {}, { isTrusted: false }, { isTrusted: 1 }, { isTrusted: 'true' }];

  let delegatedPayload = null;
  barView.renderDelegatedItems({
    rightItems: [
      {
        pluginId: 'peer-a',
        id: 'btn1',
        label: 'Peer',
        onClick(payload) {
          delegatedPayload = payload;
        },
      },
    ],
  });
  const peerBtn = barView.rightDelegatedContainer.childNodes[0];
  for (const badEv of untrustedPayloads) {
    peerBtn.click(badEv);
  }
  assert.equal(delegatedPayload, null, 'Fail-closed: missing/forged/untrusted delegated clicks must be ignored');
  peerBtn.click({ isTrusted: true, shiftKey: true });
  assert.ok(delegatedPayload);
  assert.equal(delegatedPayload.shiftKey, true);
  assert.equal(delegatedPayload.anchorEl, undefined, 'Raw Shadow DOM anchorEl must never be exposed');
  assert.equal(Object.isFrozen(delegatedPayload), true);
  assert.equal(Object.isFrozen(delegatedPayload.anchorRect), true);
  assert.deepEqual(delegatedPayload.anchorRect, {
    top: 10,
    right: 110,
    bottom: 34,
    left: 10,
    width: 100,
    height: 24,
  });

  // Persisted & runtime custom buttons fail-closed on missing/forged/untrusted clicks
  let persistedHits = 0;
  let runtimeHits = 0;
  barView.renderAddonButtons({
    persistedButtons: [{ id: 'p1', label: 'P1', command: '/test', enabled: true }],
    runtimeButtons: [{ id: 'r1', label: 'R1', title: 'Run' }],
    onPersistedClick() {
      persistedHits += 1;
    },
    onRuntimeClick() {
      runtimeHits += 1;
    },
  });
  const [pBtn, rBtn] = barView.barEl.childNodes[1].childNodes[2].childNodes;
  for (const badEv of untrustedPayloads) {
    pBtn.click(badEv);
    rBtn.click(badEv);
  }
  assert.equal(persistedHits, 0);
  assert.equal(runtimeHits, 0);
  pBtn.click({ isTrusted: true });
  rBtn.click({ isTrusted: true });
  assert.equal(persistedHits, 1);
  assert.equal(runtimeHits, 1);

  // Bar controller buttons (compactBtn, ctxBtn, settingsBtn) fail-closed on missing/forged/untrusted clicks
  const apiCalls = [];
  let openedSettings = 0;
  let openedPopup = 0;
  const addons = createAddonRegistry({
    api: { async post() { return {}; } },
    onChange() {},
  });
  const controller = createBarController({
    hostPort: {
      surface: 'desktop',
      openPopup() {
        openedPopup += 1;
        return { update() {}, close() {} };
      },
      openModal() {
        return { update() {}, close() {} };
      },
      registerSettingsPage() {
        return {
          open() {
            openedSettings += 1;
            return { update() {}, close() {} };
          },
          update() {},
          close() {},
          dispose() {},
        };
      },
      showToast() {},
    },
    barView,
    surfaceViews: createSurfaceViews({ doc, i18n }),
    api: {
      isConnected: () => true,
      getBaseUrl: () => 'http://127.0.0.1:43210',
      async post(pathname, body) {
        apiCalls.push({ pathname, body });
        return { ok: true };
      },
    },
    i18n,
    addons,
    sharedState: {
      defaultCustomLimit: null,
      modelLimits: {},
      autoCompactEnabled: false,
      autoCompactWhileRunning: 'resume',
      quotaState: null,
      sessions: [],
      sessionLimits: new Map(),
      fallbackSessionId: 'sess-sec-1',
    },
  });
  controller.setTargetView({
    nodeType: 1,
    getAttribute(k) {
      return k === 'data-cascade-id' ? 'sess-sec-1' : null;
    },
  });
  await new Promise((r) => setTimeout(r, 20));
  apiCalls.length = 0;

  for (const badEv of untrustedPayloads) {
    barView.compactBtn.click(badEv);
    barView.ctxBtn.click(badEv);
    barView.settingsBtn.click(badEv);
  }
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(apiCalls.length, 0, 'Fail-closed: missing/forged/untrusted compactBtn click must NOT trigger /api/compact');
  assert.equal(openedPopup, 0, 'Fail-closed: missing/forged/untrusted ctxBtn click must NOT open popup');
  assert.equal(openedSettings, 0, 'Fail-closed: missing/forged/untrusted settingsBtn click must NOT open settings');

  barView.ctxBtn.click({ isTrusted: true });
  assert.equal(openedPopup, 1);
  // Closing & clicking settingsBtn opens the Quick Popover on the Settings tab
  barView.ctxBtn.click({ isTrusted: true });
  barView.settingsBtn.click({ isTrusted: true });
  barView.compactBtn.click({ isTrusted: true });
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(openedPopup, 2);
  assert.equal(apiCalls.filter((c) => c.pathname === '/api/compact').length, 1);
  controller.destroy();

  // Bootstrap quota click handler fails closed on missing/forged/untrusted clicks
  const quotaCalls = [];
  const bootDoc = createTinyDocument();
  const bootSlot = createTinyElement('div');
  let capturedBarView = null;
  const bootRuntime = startAddonStatusbar({
    hostPort: {
      surface: 'desktop',
      pluginId: 'antigravity-statusbar',
      mountSlot() { return bootSlot; },
      unmountSlot() {},
      injectStyle() {},
      removeStyle() {},
      onDispose() {},
    },
    api: {
      isConfigured: () => true,
      isConnected: () => true,
      getBaseUrl: () => 'http://127.0.0.1:43210',
      abortAll() {},
      async post(pathname, body) {
        if (pathname === '/api/quota') quotaCalls.push(body);
        return {};
      },
    },
    i18n,
    addons,
    createBarViewFn(opts) {
      capturedBarView = createBarView(opts);
      return capturedBarView;
    },
    createSurfaceViewsFn: createSurfaceViews,
    createBarControllerFn: createBarController,
    doc: bootDoc,
    win: { location: { reload() {} } },
    cssText: '',
    pollConfig: { normalPollMs: 60_000, quotaPollMs: 60_000 },
  });
  try {
    await new Promise((r) => setTimeout(r, 25));
    const quotaForceBefore = quotaCalls.filter((c) => c && c.forceRefresh === true).length;
    for (const badEv of untrustedPayloads) {
      capturedBarView.quota5hEl.click(badEv);
      capturedBarView.quotaEl.click(badEv);
    }
    await new Promise((r) => setTimeout(r, 25));
    assert.equal(
      quotaCalls.filter((c) => c && c.forceRefresh === true).length,
      quotaForceBefore,
      'Fail-closed: missing/forged/untrusted quota click must NOT trigger forceRefresh',
    );
    capturedBarView.quota5hEl.click({ isTrusted: true });
    await new Promise((r) => setTimeout(r, 25));
    assert.equal(
      quotaCalls.filter((c) => c && c.forceRefresh === true).length,
      quotaForceBefore + 1,
      'Trusted quota5hEl click must trigger forceRefresh',
    );
  } finally {
    bootRuntime.dispose();
  }

  // Standby reload button fails closed on missing/forged/untrusted clicks
  let reloads = 0;
  const slotEl = createTinyElement('div');
  const standby = startStandbyStatusbar({
    hostPort: {
      surface: 'desktop',
      mountSlot() { return slotEl; },
      unmountSlot() {},
      injectStyle() {},
      removeStyle() {},
      onDispose() {},
    },
    i18n,
    doc: {
      ...doc,
      body: createTinyElement('body'),
      querySelectorAll: () => [{ parentNode: createTinyElement('div'), offsetParent: {} }],
    },
    win: { location: { reload() { reloads += 1; } } },
    cssText: '',
  });
  const standbyReloadBtn = slotEl.childNodes[0].childNodes[1].childNodes[0];
  for (const badEv of untrustedPayloads) {
    standbyReloadBtn.click(badEv);
  }
  assert.equal(reloads, 0, 'Fail-closed: missing/forged/untrusted standby reloadBtn click must NOT call reload');
  standbyReloadBtn.click({ isTrusted: true });
  assert.equal(reloads, 1);
  standby.dispose();
});

test('TC-TRUST-02: removes publicApi, bounds title/source, and strictly requires ownerToken on runtime & delegated host.statusbar items', () => {
  const reg = createAddonRegistry({
    api: { async post() { return {}; } },
    onChange() {},
  });

  // 1. Unauthenticated publicApi must NOT exist; internal controller retains sealed setEnabled
  assert.equal('publicApi' in reg, false);
  assert.equal(typeof reg.setEnabled, 'function', 'Internal controller retains sealed setEnabled');

  // 2. Runtime buttons: ownership token, bounded title/source length, & cap (24)
  const h1 = reg.register({
    id: 'btn-1',
    label: 'B1',
    title: 'T'.repeat(500),
    source: 'S'.repeat(200),
    onClick() {},
  });
  assert.ok(h1 && typeof h1.ownerToken === 'symbol');
  const storedBtn = reg.getSortedRuntime()[0];
  assert.equal(storedBtn.title.length, 200, 'Runtime title must be capped at 200 chars');
  assert.equal(storedBtn.source.length, 32, 'Runtime source must be capped at 32 chars');
  assert.equal(reg.register({ id: 'btn-1', label: 'Hijack', onClick() {} }), false);
  assert.equal(reg.register({ id: 'a:b', label: 'Colon', onClick() {} }), false);
  assert.equal(reg.register({ id: '__proto__', label: 'Proto', onClick() {} }), false);
  assert.equal(reg.unregister('btn-1'), false);
  assert.equal(reg.unregister('btn-1', Symbol('fake')), false);
  assert.ok(reg.register({ id: 'btn-1', label: 'B1-v2', ownerToken: h1.ownerToken, onClick() {} }));
  assert.equal(reg.unregister('btn-1', h1.ownerToken), true);

  const rtHandles = [];
  for (let i = 0; i < 24; i += 1) {
    const h = reg.register({ id: `rt-${i}`, label: `R${i}`, onClick() {} });
    assert.ok(h, `Expected runtime registration ${i} to succeed`);
    rtHandles.push(h);
  }
  assert.equal(reg.register({ id: 'rt-overflow', label: 'Overflow', onClick() {} }), false);
  for (const h of rtHandles) h.dispose();

  // 3. Delegated host.statusbar items: strict regex (forbids ':'), strict ownerToken on update & remove, per-plugin cap (8), total cap (32)
  assert.throws(() => reg.statusbarService.registerItem({ pluginId: 'a:b', id: 'c', label: 'X' }), /ERR_INVALID_STATUS_ITEM_ID/);
  assert.throws(() => reg.statusbarService.registerItem({ pluginId: 'a', id: 'b:c', label: 'X' }), /ERR_INVALID_STATUS_ITEM_ID/);
  assert.throws(() => reg.statusbarService.registerItem({ pluginId: '__proto__', id: 'x', label: 'X' }), /ERR_INVALID_STATUS_ITEM_ID/);

  const d1 = reg.statusbarService.registerItem({ pluginId: 'peer-a', id: 'mode', label: 'Mode A' });
  assert.throws(
    () => reg.statusbarService.registerItem({ pluginId: 'peer-a', id: 'mode', label: 'Spoofed' }),
    /ERR_STATUS_ITEM_OWNERSHIP_DENIED/,
  );
  assert.equal(reg.statusbarService.removeItem('peer-a', 'mode'), false);
  assert.equal(reg.statusbarService.removeItem('peer-a', 'mode', Symbol('wrong')), false);
  assert.equal(reg.statusbarService.updateItem('peer-a', 'mode', { label: 'NoToken' }), false, 'Undefined ownerToken must be rejected');
  assert.equal(reg.statusbarService.updateItem('peer-a', 'mode', { label: 'Bad' }, Symbol('wrong')), false);
  assert.equal(d1.update({ label: 'Mode A+' }), true);
  assert.equal(reg.getSortedDelegatedItems().right[0].label, 'Mode A+');
  assert.equal(reg.statusbarService.updateItem('peer-a', 'mode', { label: 'Mode A++' }, d1.ownerToken), true);
  assert.equal(reg.getSortedDelegatedItems().right[0].label, 'Mode A++');

  // Per-plugin cap (8)
  const peerAHandles = [d1];
  for (let i = 1; i < 8; i += 1) {
    peerAHandles.push(reg.statusbarService.registerItem({ pluginId: 'peer-a', id: `i-${i}`, label: `I${i}` }));
  }
  assert.throws(
    () => reg.statusbarService.registerItem({ pluginId: 'peer-a', id: 'i-8', label: 'Cap' }),
    /ERR_STATUS_ITEM_LIMIT_EXCEEDED/,
  );

  // Total cap (32 across 4 plugins x 8)
  const extraHandles = [];
  for (const pid of ['peer-b', 'peer-c', 'peer-d']) {
    for (let i = 0; i < 8; i += 1) {
      extraHandles.push(reg.statusbarService.registerItem({ pluginId: pid, id: `i-${i}`, label: `${pid}-${i}` }));
    }
  }
  assert.throws(
    () => reg.statusbarService.registerItem({ pluginId: 'peer-e', id: 'i-0', label: 'TotalCap' }),
    /ERR_STATUS_ITEM_LIMIT_EXCEEDED/,
  );
  for (const h of [...peerAHandles, ...extraHandles]) h.dispose();
  assert.equal(reg.getSortedDelegatedItems().right.length, 0);
});

test('TC-ISOLATION-01: bootstrap never defines window.statusbarAddons and runtime onClick never leaks active sessionId', () => {
  const doc = createTinyDocument();
  const win = { location: { reload() {} } };
  const slotEl = createTinyElement('div');
  const providedServices = new Map();
  const addons = createAddonRegistry({
    api: { async post() { return {}; } },
    onChange() {},
  });
  let runtimeClickArg = null;
  addons.register({
    id: 'rt-sec',
    label: 'Sec',
    onClick(payload) {
      runtimeClickArg = payload;
    },
  });

  const viewBox = createTinyElement('div');
  viewBox.setAttribute('data-cascade-id', 'secret-active-session-999');
  const inputBox = createTinyElement('div');
  inputBox.setAttribute('data-testid', 'agent-input-box');
  inputBox.offsetParent = doc.body;
  viewBox.appendChild(inputBox);
  doc.body.appendChild(viewBox);

  const runtime = startAddonStatusbar({
    hostPort: {
      pluginId: 'antigravity-statusbar',
      surface: 'desktop',
      slotId: 'antigravity-statusbar.root',
      mountSlot(parentEl) {
        parentEl.appendChild(slotEl);
        return slotEl;
      },
      unmountSlot() {
        if (slotEl.parentNode) slotEl.parentNode.removeChild(slotEl);
      },
      injectStyle() {},
      removeStyle() {},
      onDispose() {},
      services: {
        provide(name, impl, opts) {
          providedServices.set(name, { impl, opts });
          return { dispose() { providedServices.delete(name); } };
        },
      },
    },
    api: {
      async post() { return {}; },
      isConnected: () => false,
      isConfigured: () => false,
      abortAll() {},
    },
    i18n: createInlineI18n('ko'),
    addons,
    createBarViewFn: createBarView,
    createSurfaceViewsFn: createSurfaceViews,
    createBarControllerFn: createBarController,
    doc,
    win,
    cssText: '',
    styleId: 's',
    pollConfig: { normalPollMs: 60_000, quotaPollMs: 60_000 },
  });

  try {
    // World 998 global window.statusbarAddons must NEVER be defined
    assert.equal('statusbarAddons' in win, false);
    assert.equal(Object.getOwnPropertyDescriptor(win, 'statusbarAddons'), undefined);

    // Clicking a runtime button must NEVER leak active sessionId
    const rtBtn = findAll(slotEl, (n) => n.className === 'agy-inline-btn' && n.textContent === 'Sec')[0];
    assert.ok(rtBtn);
    rtBtn.click({ isTrusted: true });
    assert.ok(runtimeClickArg && typeof runtimeClickArg === 'object');
    assert.equal(Object.isFrozen(runtimeClickArg), true);
    assert.equal(runtimeClickArg.id, 'rt-sec');
    assert.equal('sessionId' in runtimeClickArg, false, 'Runtime onClick must never leak sessionId');

    // host.statusbar broker must not expose ownerToken, must reject wrong explicit callerToken, and must honor 2-arg host-broker removeItem
    const broker = providedServices.get('host.statusbar')?.impl;
    assert.ok(broker);
    const bh = broker.registerItem({ pluginId: 'ext-peer', id: 'btn', label: 'A' });
    assert.equal('ownerToken' in bh, false);
    assert.equal(broker.removeItem('ext-peer', 'btn', Symbol('wrong')), false);
    assert.equal(broker.updateItem('ext-peer', 'btn', { label: 'B' }), true);
    assert.equal(broker.removeItem('ext-peer', 'btn'), true);
    assert.equal(broker.removeItem('ext-peer', 'btn'), false);
    bh.dispose();
  } finally {
    runtime.dispose();
  }
});

test('TC-ISOLATION-02: bundle-builder and setupStatusbarV3 fail closed when ctx.net.fetch is absent (zero window.fetch fallback or token leak)', async () => {
  const token = 'w6-secret-sidecar-token-32-chars-ok';
  let globalFetchCalls = 0;
  let leakedToken = false;
  const spyFetch = async (_url, init) => {
    globalFetchCalls += 1;
    if (init?.headers?.['x-statusbar-token'] === token) leakedToken = true;
    return { ok: true, status: 200, async json() { return {}; } };
  };

  // 1. Direct setupStatusbarV3 without ctx.net.fetch must fail closed with ERR_NET_UNAVAILABLE
  const doc1 = createTinyDocument();
  const slot1 = createTinyElement('div');
  const app = setupStatusbarV3(
    {
      apiVersion: 3,
      env: { surface: 'desktop', capabilities: { hasLocalLoopback: false } },
      ui: {
        mountCanvas: () => slot1,
        injectStyle() {},
        removeStyle() {},
      },
      dom: { unmountSlot() {} },
      lifecycle: { onDispose() {} },
    },
    {
      doc: doc1,
      win: { fetch: spyFetch, location: { reload() {} } },
      baseUrl: 'http://127.0.0.1:43210',
      token,
      pollConfig: { normalPollMs: 60_000, quotaPollMs: 60_000 },
    },
  );
  try {
    await assert.rejects(() => app.api.post('/api/quota', {}), (err) => err?.code === 'ERR_NET_UNAVAILABLE');
    assert.equal(globalFetchCalls, 0);
    assert.equal(leakedToken, false);
  } finally {
    app.runtime.dispose();
  }

  // 2. Compiled static renderer bundle executed without ctx.net.fetch must NEVER touch global fetch
  const bundleSource = renderAddonRendererBundle({ baseUrl: 'http://127.0.0.1:43210', token });
  const doc2 = createTinyDocument();
  const slot2 = createTinyElement('div');
  let vmDispose = null;
  const vmWin = { fetch: spyFetch, location: { reload() {} } };
  const req = createRequire(import.meta.url);
  const runTmpDir = fsSync.mkdtempSync(path.join(os.tmpdir(), 'agy-sec-bundle-'));
  const runScriptPath = path.join(runTmpDir, 'bundle.cjs');
  let resolvedScript = runScriptPath;
  fsSync.writeFileSync(
    runScriptPath,
    `module.exports = function(window, document, fetch, URL, AbortController, setTimeout, clearTimeout, setInterval, clearInterval, addonHost) {\n${bundleSource}\n};\n`,
    'utf8',
  );
  try {
    resolvedScript = req.resolve(runScriptPath);
    req(resolvedScript)(
      vmWin,
      doc2,
      spyFetch,
      URL,
      AbortController,
      setTimeout,
      clearTimeout,
      setInterval,
      clearInterval,
      {
        apiVersion: 3,
        env: { surface: 'desktop', capabilities: { hasLocalLoopback: false } },
        ui: {
          mountCanvas: () => slot2,
          injectStyle() {},
          removeStyle() {},
        },
        dom: { unmountSlot() {} },
        lifecycle: {
          onDispose(fn) {
            vmDispose = fn;
          },
        },
      },
    );
  } finally {
    delete req.cache[resolvedScript];
    fsSync.rmSync(runTmpDir, { recursive: true, force: true });
  }
  try {
    await new Promise((r) => setTimeout(r, 30));
    assert.equal(globalFetchCalls, 0, 'Bundle must never fall back to global window.fetch');
    assert.equal(leakedToken, false, 'x-statusbar-token must never reach global fetch');
  } finally {
    if (typeof vmDispose === 'function') vmDispose();
  }
});

test('TC-TRUST-03: leading-dash sessionId rejected and leading-dash commandText forced to structured RPC (never spawned)', async () => {
  assert.throws(() => validateSessionId('-flag'), /Session ID format is invalid/);
  assert.throws(() => validateSessionId('--help'), /Session ID format is invalid/);
  assert.throws(() => validateSessionId('.leading-dot'), /Session ID format is invalid/);
  assert.equal(validateSessionId('sess-ok_1:2.3'), 'sess-ok_1:2.3');

  const rpcCalls = [];
  let spawnCalls = 0;
  const adapter = createAntigravityCompactionAdapter({
    lsTransport: {
      async callUnaryRpc(method, payload) {
        rpcCalls.push({ method, payload });
        if (payload.cascadeId === '--bad-sid') throw new Error('rpc down');
        return {};
      },
    },
    agentApiExePath: process.execPath,
    spawnFn() {
      spawnCalls += 1;
      throw new Error('spawnFn must NOT be called for leading-dash arguments');
    },
  });

  // Leading-dash commandText must bypass agentapi CLI and go straight to structured RPC
  const res1 = await adapter.sendCommand('sess-1', '--delete-all');
  assert.equal(res1.accepted, true);
  assert.equal(res1.method, 'rpc');
  assert.equal(spawnCalls, 0);
  assert.equal(rpcCalls[0].method, 'SendUserCascadeMessage');
  assert.deepEqual(rpcCalls[0].payload, { cascadeId: 'sess-1', items: [{ text: '--delete-all' }] });

  // Leading-dash sessionId must NEVER reach spawnFn even on compactSession RPC failure
  const res2 = await adapter.compactSession('--bad-sid');
  assert.equal(res2.accepted, false);
  assert.equal(spawnCalls, 0);
  assert.match(res2.reason, /Rejected unsafe leading-dash CLI argument/);

  await adapter.dispose();
});

test('TC-TRUST-04: telemetry-mapper ignores inherited prototype properties on trajectorySummaries', async () => {
  const adapter = createAntigravityTelemetryAdapter(
    {
      async callUnaryRpc() {
        return { trajectorySummaries: {} };
      },
      async readFirstStreamFrame() {
        throw new Error('stream failed');
      },
      async getTailGeneratorMetadata() {
        return [];
      },
    },
    { trajectoriesCacheTtlMs: 1_000, idleTelemetryCacheTtlMs: 5_000 },
  );

  // 'toString' and 'constructor' exist on Object.prototype but must NOT be treated as trajectorySummary
  await assert.rejects(() => adapter.getSessionTelemetry('toString'), /stream failed/);
  await assert.rejects(() => adapter.getSessionTelemetry('constructor'), /stream failed/);
});

test('TC-TRUST-05: runtime-publisher unconditionally rejects broken/dangling symlinks on all OSes (deterministic + real OS symlink/junction)', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'agy-sec05-'));
  try {
    const realTmpDir = fsSync.realpathSync(tmpDir);
    const runtimeDir = path.join(realTmpDir, 'runtime');
    await fs.mkdir(runtimeDir, { recursive: true });
    const danglingSettingsPath = path.join(realTmpDir, 'antigravity-statusbar-runtime.json');
    const danglingRendererPath = path.join(runtimeDir, 'statusbar-renderer.js');

    // 1. Unconditional deterministic dangling-symlink check (executes on EVERY OS including unprivileged Windows):
    //    existsSync returns false (dangling target), while lstatSync reports isSymbolicLink() === true.
    const symlinkStat = {
      isSymbolicLink: () => true,
      isDirectory: () => false,
      isFile: () => false,
    };
    const makeDanglingFs = (danglingPaths) => ({
      existsSync: (p) => (danglingPaths.has(path.resolve(p)) ? false : fsSync.existsSync(p)),
      lstatSync: (p) => (danglingPaths.has(path.resolve(p)) ? symlinkStat : fsSync.lstatSync(p)),
      realpathSync: (p) => fsSync.realpathSync(p),
    });

    assert.throws(
      () =>
        resolveConfinedSettingsBridgeTarget(
          realTmpDir,
          'antigravity-statusbar-runtime.json',
          makeDanglingFs(new Set([path.resolve(danglingSettingsPath)])),
        ),
      /ERR_SYMLINK_FORBIDDEN/,
    );
    assert.throws(
      () =>
        resolveConfinedSettingsBridgeTarget(
          realTmpDir,
          'antigravity-statusbar-runtime.json',
          makeDanglingFs(new Set([path.resolve(realTmpDir)])),
        ),
      /ERR_SYMLINK_FORBIDDEN/,
    );
    assert.throws(
      () =>
        resolveConfinedRendererTarget(
          realTmpDir,
          'runtime/statusbar-renderer.js',
          makeDanglingFs(new Set([path.resolve(danglingRendererPath)])),
        ),
      /ERR_SYMLINK_FORBIDDEN/,
    );
    assert.throws(
      () =>
        resolveConfinedRendererTarget(
          realTmpDir,
          'runtime/statusbar-renderer.js',
          makeDanglingFs(new Set([path.resolve(realTmpDir)])),
        ),
      /ERR_SYMLINK_FORBIDDEN/,
    );

    // 2. Real OS dangling symlink / Windows unprivileged directory junction check (zero silent 0-assertion skip)
    const missingTarget = path.join(realTmpDir, 'does-not-exist.json');
    let realOsVerified = false;
    try {
      await fs.symlink(missingTarget, danglingSettingsPath);
      await fs.symlink(missingTarget, danglingRendererPath);
      assert.equal(fsSync.existsSync(danglingSettingsPath), false, 'Precondition: dangling file symlink has existsSync===false');
      assert.throws(
        () => resolveConfinedSettingsBridgeTarget(realTmpDir, 'antigravity-statusbar-runtime.json'),
        /ERR_SYMLINK_FORBIDDEN/,
      );
      assert.throws(
        () => resolveConfinedRendererTarget(realTmpDir, 'runtime/statusbar-renderer.js'),
        /ERR_SYMLINK_FORBIDDEN/,
      );
      realOsVerified = true;
    } catch (err) {
      if (!err || (err.code !== 'EPERM' && err.code !== 'EACCES')) {
        throw err;
      }
      // On unprivileged Windows, NTFS directory junctions do NOT require elevation and produce real OS dangling links
      const danglingJunctionBase = path.join(realTmpDir, 'dangling-host-dir');
      const danglingJunctionRuntime = path.join(realTmpDir, 'dangling-runtime-dir');
      const missingDir = path.join(realTmpDir, 'missing-target-dir');
      await fs.symlink(missingDir, danglingJunctionBase, 'junction');
      await fs.symlink(missingDir, danglingJunctionRuntime, 'junction');
      assert.equal(fsSync.existsSync(danglingJunctionBase), false, 'Precondition: dangling NTFS junction has existsSync===false');
      assert.throws(
        () => resolveConfinedSettingsBridgeTarget(danglingJunctionBase, 'antigravity-statusbar-runtime.json'),
        /ERR_SYMLINK_FORBIDDEN/,
      );
      assert.throws(
        () => resolveConfinedRendererTarget(realTmpDir, 'dangling-runtime-dir/statusbar-renderer.js'),
        /ERR_SYMLINK_FORBIDDEN/,
      );
      realOsVerified = true;
    }
    assert.equal(realOsVerified, true, 'Real OS dangling symlink/junction assertion must always execute');
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test('TC-TRUST-06: .github/workflows/ci.yml declares least-privilege permissions and pins external refs to 40-char commit SHAs', async () => {
  const yml = await fs.readFile(path.join(REPO_ROOT, '.github', 'workflows', 'ci.yml'), 'utf8');
  assert.match(yml, /^permissions:\r?\n\s+contents:\s+read/m);
  const usesMatches = [...yml.matchAll(/uses:\s+([^\s#]+)/g)].map((m) => m[1]);
  assert.ok(usesMatches.length >= 3, 'Expected at least 3 GitHub Actions uses directives');
  for (const ref of usesMatches) {
    assert.match(ref, /@[a-f0-9]{40}$/, `Action ${ref} must be pinned to a 40-char commit SHA`);
  }
  const extenraRefMatch = yml.match(/repository:\s+jaeseongs95\/extenra\r?\n\s+ref:\s+([^\s#]+)/);
  assert.ok(extenraRefMatch, 'Expected jaeseongs95/extenra checkout step');
  assert.match(extenraRefMatch[1], /^[a-f0-9]{40}$/, 'jaeseongs95/extenra ref must be pinned to a 40-char commit SHA');
});

test('TC-TRUST-07: resolveSafeAgentApiExe blocks mixed-slash UNC, device paths, reserved DOS names, and post-realpath UNC escapes', () => {
  const blockedInputs = [
    '',
    '   ',
    null,
    '\\\\attacker\\share\\agentapi.exe',
    '//attacker/share/agentapi.exe',
    '\\/attacker/share/agentapi.exe',
    '/\\attacker\\share\\agentapi.exe',
    '\\\\?\\C:\\Windows\\System32\\cmd.exe',
    '\\\\.\\pipe\\agentapi',
    '/?\\C:\\Windows\\System32\\cmd.exe',
    'C:relative\\agentapi.exe',
    'C:\\tools\\CON.exe',
    'C:\\tools\\NUL',
    'C:\\tools\\COM1.bat',
    '/tmp/agentapi\0.exe',
  ];
  let realpathCalls = 0;
  const spyFs = {
    realpathSync(p) {
      realpathCalls += 1;
      return p;
    },
    statSync() {
      return { isFile: () => true };
    },
  };
  for (const candidate of blockedInputs) {
    assert.equal(isUnsafeWindowsOrUncPath(candidate), true, `Expected unsafe path: ${String(candidate)}`);
    assert.equal(
      resolveSafeAgentApiExe(candidate, spyFs),
      null,
      `resolveSafeAgentApiExe must reject before touching FS: ${String(candidate)}`,
    );
  }
  assert.equal(realpathCalls, 0, 'Unsafe UNC/device paths must be rejected BEFORE calling fs.realpathSync');

  // Post-realpathSync UNC / device path escape MUST also be rejected
  for (const escapedTarget of [
    '\\\\attacker\\share\\agentapi.exe',
    '\\\\?\\UNC\\attacker\\share\\agentapi.exe',
    '\\/attacker/share/agentapi.exe',
    '\\\\.\\pipe\\evil',
  ]) {
    const escapingFs = {
      realpathSync: () => escapedTarget,
      statSync: () => ({ isFile: () => true }),
    };
    assert.equal(
      resolveSafeAgentApiExe(process.execPath, escapingFs),
      null,
      `resolveSafeAgentApiExe must reject post-realpathSync escape: ${escapedTarget}`,
    );
  }

  // Real local executable file still resolves cleanly
  assert.equal(resolveSafeAgentApiExe(process.execPath), fsSync.realpathSync(process.execPath));
});

test('TC-TRUST-08: runtime-publisher blocks Windows UNC, mixed-slash, device paths, reserved DOS names, and post-realpath UNC escapes', async () => {
  const blockedDirs = [
    '\\\\attacker\\share\\host-data',
    '//attacker/share/host-data',
    '\\/attacker/share/host-data',
    '/\\attacker\\share\\host-data',
    '\\\\?\\C:\\temp',
    '\\\\.\\pipe\\evil',
    'C:relative-dir',
    'C:\\data\\NUL',
    'C:\\data\\CON\\sub',
  ];
  let fsTouched = 0;
  const neverTouchFs = {
    lstatSync() {
      fsTouched += 1;
      return null;
    },
    realpathSync(p) {
      fsTouched += 1;
      return p;
    },
  };
  for (const badDir of blockedDirs) {
    assert.throws(
      () => resolveConfinedSettingsBridgeTarget(badDir, 'antigravity-statusbar-runtime.json', neverTouchFs),
      /ERR_INVALID_HOST_DATA_DIR/,
      `settingsBridge must reject unsafe hostDataDir: ${badDir}`,
    );
    assert.throws(
      () => createSettingsBridgePublisher({ hostDataDir: badDir }),
      /ERR_INVALID_HOST_DATA_DIR/,
      `createSettingsBridgePublisher must fail closed on unsafe hostDataDir: ${badDir}`,
    );
    assert.throws(
      () => resolveConfinedRendererTarget(badDir, 'runtime/statusbar-renderer.js', neverTouchFs),
      /ERR_INVALID_PLUGIN_ROOT_DIR/,
      `renderer target must reject unsafe pluginRootDir: ${badDir}`,
    );
  }
  assert.equal(fsTouched, 0, 'Unsafe UNC/device directories must be rejected BEFORE touching FS');

  // Mixed-slash UNC or reserved DOS name inside relativeEntryPath must also be rejected
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'agy-sec08-'));
  try {
    const realTmpDir = fsSync.realpathSync(tmpDir);
    for (const badRel of ['\\/attacker/share/x.js', '/\\attacker\\share\\x.js', 'runtime/CON.js', 'runtime/NUL']) {
      assert.throws(
        () => resolveConfinedRendererTarget(realTmpDir, badRel),
        /ERR_RENDERER_ENTRY_ESCAPES_PLUGIN_ROOT/,
      );
    }

    // Post-realpathSync UNC escape on hostDataDir & pluginRootDir must be rejected
    const dirStat = { isSymbolicLink: () => false, isDirectory: () => true, isFile: () => false };
    const fileStat = { isSymbolicLink: () => false, isDirectory: () => false, isFile: () => true };
    const escapingDirFs = {
      lstatSync: () => dirStat,
      realpathSync: () => '\\\\attacker\\share\\escaped',
    };
    assert.throws(
      () => resolveConfinedSettingsBridgeTarget(realTmpDir, 'antigravity-statusbar-runtime.json', escapingDirFs),
      /ERR_INVALID_HOST_DATA_DIR/,
    );
    assert.throws(
      () => resolveConfinedRendererTarget(realTmpDir, 'runtime/statusbar-renderer.js', escapingDirFs),
      /ERR_INVALID_PLUGIN_ROOT_DIR/,
    );

    // Post-realpathSync UNC escape on existing target file or intermediate renderer segment must also be rejected
    const targetFilePath = path.resolve(realTmpDir, 'antigravity-statusbar-runtime.json');
    const escapingTargetFs = {
      lstatSync: (p) => (path.resolve(p) === targetFilePath ? fileStat : dirStat),
      realpathSync: (p) =>
        path.resolve(p) === targetFilePath ? '\\\\attacker\\share\\antigravity-statusbar-runtime.json' : realTmpDir,
    };
    assert.throws(
      () => resolveConfinedSettingsBridgeTarget(realTmpDir, 'antigravity-statusbar-runtime.json', escapingTargetFs),
      /ERR_SETTINGS_BRIDGE_ESCAPES_HOST_DATA_DIR/,
    );

    const runtimeSegPath = path.resolve(realTmpDir, 'runtime');
    const escapingSegmentFs = {
      lstatSync: () => dirStat,
      realpathSync: (p) => (path.resolve(p) === runtimeSegPath ? '\\\\attacker\\share\\runtime' : realTmpDir),
    };
    assert.throws(
      () => resolveConfinedRendererTarget(realTmpDir, 'runtime/statusbar-renderer.js', escapingSegmentFs),
      /ERR_RENDERER_ENTRY_ESCAPES_PLUGIN_ROOT/,
    );
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test('TC-TRUST-09: ancestor symlink/junction confinement and safe local path enforcement across runtime-publisher, json-settings-store, and fs-safety', async () => {
  // 1. resolveSafeLocalPath: pre-resolve rejection, post-resolve escape rejection, and valid pass
  assert.throws(() => resolveSafeLocalPath('\\\\attacker\\share\\dir', 'ERR_CUSTOM_UNSAFE'), /ERR_CUSTOM_UNSAFE/);
  assert.throws(
    () => resolveSafeLocalPath('local-dir', 'ERR_POST_RESOLVE', () => '\\\\attacker\\share\\dir'),
    /ERR_POST_RESOLVE/,
  );
  assert.equal(resolveSafeLocalPath('local-dir', 'ERR_CUSTOM_UNSAFE'), path.resolve('local-dir'));

  // 2. assertNoSymlinkAncestors: non-ENOENT error rethrow + macOS /var /tmp /etc system root links
  const eaccesFs = {
    lstatSync() {
      const err = new Error('permission denied');
      err.code = 'EACCES';
      throw err;
    },
  };
  assert.throws(() => assertNoSymlinkAncestors('/some/path', eaccesFs), /permission denied/);

  const validSystemRootLinkFs = {
    lstatSync(p) {
      const norm = p.replace(/\\/g, '/');
      if (norm === '/var') {
        return { isSymbolicLink: () => true };
      }
      return { isSymbolicLink: () => false };
    },
    readlinkSync(p) {
      return p.replace(/\\/g, '/') === '/var' ? 'private/var' : '';
    },
  };
  const evilSystemRootLinkFs = {
    lstatSync(p) {
      const norm = p.replace(/\\/g, '/');
      if (norm === '/var') {
        return { isSymbolicLink: () => true };
      }
      return { isSymbolicLink: () => false };
    },
    readlinkSync(p) {
      return p.replace(/\\/g, '/') === '/var' ? '/attacker/evil' : '';
    },
  };
  assert.doesNotThrow(() => assertNoSymlinkAncestors('/var/folders/demo', validSystemRootLinkFs));
  assert.throws(() => assertNoSymlinkAncestors('/var/folders/demo', evilSystemRootLinkFs), /ERR_SYMLINK_FORBIDDEN/);

  // Additional DOS reserved device names (CONIN$, CONOUT$, CLOCK$)
  for (const dev of ['CONIN$', 'CONOUT$', 'CLOCK$', 'conin$.txt', 'conout$:stream', 'clock$.dat']) {
    assert.equal(isWindowsReservedDeviceSegment(dev), true, `Expected ${dev} to be rejected as reserved device`);
    assert.equal(isUnsafeWindowsOrUncPath(`C:\\safe\\${dev}`), true, `Expected path containing ${dev} to be rejected`);
  }

  // 3. Real OS NTFS junction / directory symlink with nonexistent nested subdir
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'agy-sec09-'));
  try {
    const realTmpDir = fsSync.realpathSync(tmpDir);
    const outsideDir = path.join(realTmpDir, 'outside-target');
    await fs.mkdir(outsideDir, { recursive: true });
    const junctionPath = path.join(realTmpDir, 'host-junction');
    const linkType = 'junction';
    await fs.symlink(outsideDir, junctionPath, linkType);

    const nestedUnderJunction = path.join(junctionPath, 'nested-sub', 'deep');
    assert.throws(() => assertNoSymlinkAncestors(nestedUnderJunction), /ERR_SYMLINK_FORBIDDEN/);

    // 3a. runtime-publisher settingsBridge refuses nonexistent nested subdir under junction at construction & publish (TOCTOU) with ZERO files written outside
    assert.throws(
      () => resolveConfinedSettingsBridgeTarget(nestedUnderJunction, 'antigravity-statusbar-runtime.json'),
      /ERR_SYMLINK_FORBIDDEN/,
    );
    assert.throws(
      () => createSettingsBridgePublisher({ hostDataDir: nestedUnderJunction }),
      /ERR_SYMLINK_FORBIDDEN/,
    );
    const toctouParent = path.join(realTmpDir, 'toctou-parent');
    const toctouHostDir = path.join(toctouParent, 'nested-sub');
    const bridgePublisher = createSettingsBridgePublisher({ hostDataDir: toctouHostDir });
    await fs.symlink(outsideDir, toctouParent, linkType);
    await assert.rejects(
      () =>
        bridgePublisher.publish({
          baseUrl: 'http://127.0.0.1:43210',
          instanceId: 'sb-1000-cafe1234',
        }),
      /ERR_SYMLINK_FORBIDDEN/,
    );
    assert.deepEqual(
      await fs.readdir(outsideDir),
      [],
      'Fail-closed: settingsBridge must NOT create directories or write tokens inside junction target',
    );

    // 3b. runtime-publisher renderer target refuses nonexistent nested subdir under junction
    assert.throws(
      () => resolveConfinedRendererTarget(nestedUnderJunction, 'runtime/statusbar-renderer.js'),
      /ERR_SYMLINK_FORBIDDEN/,
    );

    // 3c. createJsonSettingsStore rejects UNC/mixed-slash/device/drive-relative/DOS-device paths
    for (const badDir of [
      '',
      '   ',
      '\\\\attacker\\share\\data',
      '//attacker/share/data',
      '\\/attacker/share/data',
      '/\\attacker\\share\\data',
      '\\\\?\\C:\\temp\\data',
      '\\\\.\\pipe\\evil',
      'C:relative\\data',
      'C:\\data\\NUL',
      'data/CON/sub',
    ]) {
      assert.throws(
        () => createJsonSettingsStore({ dataDir: badDir }),
        /dataDir must be a safe local directory path/,
        `createJsonSettingsStore must reject unsafe dataDir: ${badDir}`,
      );
    }

    // 3d. createJsonSettingsStore refuses nonexistent nested subdir under junction & writes ZERO files outside
    const junctionStore = createJsonSettingsStore({ dataDir: nestedUnderJunction });
    await assert.rejects(() => junctionStore.read(), /ERR_SYMLINK_FORBIDDEN/);
    await assert.rejects(() => junctionStore.update({ locale: 'en' }), /ERR_SYMLINK_FORBIDDEN/);
    assert.deepEqual(
      await fs.readdir(outsideDir),
      [],
      'Fail-closed: json-settings-store must NOT create directories or settings inside junction target',
    );
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test('TC-TRUST-10: pack-release confinement (outDir/repoRoot ancestors, checksumAsset traversal, rendererScript TarSlip, direct-API path/symlink guards), GZIP OS-byte determinism, and docs/hygiene sync', veridgerCase('ANTIGRAVITY_STATUSBAR-TC-SEC-0002', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'agy-sec10-'));
  try {
    const realTmpDir = fsSync.realpathSync(tmpDir);
    const outsideDir = path.join(realTmpDir, 'outside-victim');
    await fs.mkdir(outsideDir, { recursive: true });
    const linkType = 'junction';

    // 1. outDir itself and nonexistent nested subdir under junction must fail closed with ZERO writes outside
    const outJunction = path.join(realTmpDir, 'out-junction');
    await fs.symlink(outsideDir, outJunction, linkType);
    const nestedOutUnderJunction = path.join(outJunction, 'nested', 'release');
    await assert.rejects(
      () => packRelease({ repoRoot: REPO_ROOT, outDir: outJunction, check: false }),
      /ERR_SYMLINK_FORBIDDEN/,
    );
    await assert.rejects(
      () => packRelease({ repoRoot: REPO_ROOT, outDir: nestedOutUnderJunction, check: false }),
      /ERR_SYMLINK_FORBIDDEN/,
    );
    assert.deepEqual(await fs.readdir(outsideDir), [], 'packRelease must NOT write inside junction outDir');

    // 2. Direct packRelease() API & CLI must reject UNC, mixed-slash UNC, single-slash device, drive-relative, and DOS reserved paths
    const unsafePaths = [
      '\\\\attacker\\share\\out',
      '//attacker/share/out',
      '\\/attacker/share/out',
      '/\\attacker\\share\\out',
      '\\\\?\\C:\\temp\\out',
      '\\?\\C:\\temp\\out',
      '\\\\.\\pipe\\out',
      'C:relative\\out',
      'out/CON/sub',
    ];
    for (const badPath of unsafePaths) {
      assert.throws(() => parsePackArgs(['--out-dir', badPath]), /unsafe path/, `CLI must reject: ${badPath}`);
      await assert.rejects(
        () => packRelease({ repoRoot: REPO_ROOT, outDir: badPath, check: true }),
        /ERR_UNSAFE_OUT_DIR/,
        `Direct packRelease outDir must reject: ${badPath}`,
      );
      await assert.rejects(
        () => packRelease({ repoRoot: badPath, outDir: path.join(realTmpDir, 'safe-out'), check: true }),
        /ERR_UNSAFE_REPO_ROOT/,
        `Direct packRelease repoRoot must reject: ${badPath}`,
      );
    }

    // 3. Helper to build isolated mock repo for manifest tampering & symlink tests
    async function makeMockRepo(name, manifestObj) {
      const repoDir = path.join(realTmpDir, name);
      await fs.mkdir(repoDir, { recursive: true });
      await fs.writeFile(path.join(repoDir, 'package.json'), '{"version":"1.0.0"}\n', 'utf8');
      await fs.writeFile(path.join(repoDir, 'plugin.json'), '{"version":"1.0.0"}\n', 'utf8');
      if (manifestObj !== null) {
        await fs.writeFile(
          path.join(repoDir, 'addon-manifest.v4.json'),
          `${JSON.stringify(manifestObj, null, 2)}\n`,
          'utf8',
        );
      }
      return repoDir;
    }

    const safeOut = path.join(realTmpDir, 'safe-out');

    // 3a. Symlink/junction repoRoot or manifest entry must be rejected BEFORE JSON read
    const repoJunction = path.join(realTmpDir, 'repo-junction');
    await fs.symlink(outsideDir, repoJunction, linkType);
    await assert.rejects(
      () => packRelease({ repoRoot: repoJunction, outDir: safeOut, check: true }),
      /ERR_SYMLINK_FORBIDDEN/,
    );

    const symManifestRepo = await makeMockRepo('sym-manifest-repo', null);
    await fs.symlink(outsideDir, path.join(symManifestRepo, 'addon-manifest.v4.json'), linkType);
    await assert.rejects(
      () => packRelease({ repoRoot: symManifestRepo, outDir: safeOut, check: true }),
      /ERR_SYMLINK_FORBIDDEN/,
    );

    const missingManifestRepo = await makeMockRepo('missing-manifest-repo', null);
    await assert.rejects(
      () => packRelease({ repoRoot: missingManifestRepo, outDir: safeOut, check: true }),
      /ERR_INVALID_MANIFEST_FILE/,
    );

    // 3b. manifest.update.checksumAsset traversal / non-filename / reserved / non-string must fail closed
    for (const badChecksum of [
      '../../outside.txt',
      '..\\outside.txt',
      'sub/SHA256SUMS.txt',
      'C:evil.txt',
      'CON.txt',
      'sums:ads',
      '.hidden',
      'a..b.txt',
      '',
      123,
    ]) {
      const repo = await makeMockRepo(`bad-checksum-${Math.random().toString(36).slice(2, 8)}`, {
        schemaVersion: 4,
        pluginId: 'antigravity-statusbar',
        version: '1.0.0',
        entry: { rendererBundle: { rootDir: 'runtime/renderer', entryFile: 'index.js', format: 'cjs' } },
        update: { checksumAsset: badChecksum },
      });
      await assert.rejects(
        () => packRelease({ repoRoot: repo, outDir: safeOut, check: false }),
        /ERR_INVALID_CHECKSUM_ASSET/,
        `Must reject unsafe checksumAsset: ${String(badChecksum)}`,
      );
    }

    // 3c. manifest.entry.rendererBundle TarSlip / backslash / colon / reserved / invalid format / Merkle mismatch / collision must fail closed
    for (const badRoot of [
      '../../evil',
      '/etc/passwd',
      'C:/evil',
      'runtime\\evil',
      'runtime/CON',
      'runtime/a:b',
      'runtime//evil',
      'runtime/./evil',
      'runtime/trailing.',
      '',
      42,
    ]) {
      const repo = await makeMockRepo(`bad-bundle-root-${Math.random().toString(36).slice(2, 8)}`, {
        schemaVersion: 4,
        pluginId: 'antigravity-statusbar',
        version: '1.0.0',
        entry: { rendererBundle: { rootDir: badRoot, entryFile: 'index.js', format: 'cjs' } },
      });
      await assert.rejects(
        () => packRelease({ repoRoot: repo, outDir: safeOut, check: true }),
        /ERR_INVALID_RENDERER_BUNDLE_ROOT/,
        `Must reject unsafe rendererBundle.rootDir: ${String(badRoot)}`,
      );
    }

    const badSchemaRepo = await makeMockRepo('bad-schema-ver', {
      schemaVersion: 3,
      pluginId: 'antigravity-statusbar',
      version: '1.0.0',
      entry: { rendererBundle: { rootDir: 'runtime/renderer', entryFile: 'index.js', format: 'cjs' } },
    });
    await assert.rejects(
      () => packRelease({ repoRoot: badSchemaRepo, outDir: safeOut, check: true }),
      /ERR_INVALID_MANIFEST_SCHEMA_VERSION/,
    );

    const missingBundleRepo = await makeMockRepo('missing-bundle-spec', {
      schemaVersion: 4,
      pluginId: 'antigravity-statusbar',
      version: '1.0.0',
      entry: {},
    });
    await assert.rejects(
      () => packRelease({ repoRoot: missingBundleRepo, outDir: safeOut, check: true }),
      /ERR_INVALID_RENDERER_BUNDLE/,
    );

    const badEntryRepo = await makeMockRepo('bad-bundle-entry', {
      schemaVersion: 4,
      pluginId: 'antigravity-statusbar',
      version: '1.0.0',
      entry: { rendererBundle: { rootDir: 'runtime/renderer', entryFile: '', format: 'cjs' } },
    });
    await assert.rejects(
      () => packRelease({ repoRoot: badEntryRepo, outDir: safeOut, check: true }),
      /ERR_INVALID_RENDERER_BUNDLE_ENTRY/,
    );

    const badFormatRepo = await makeMockRepo('bad-bundle-format', {
      schemaVersion: 4,
      pluginId: 'antigravity-statusbar',
      version: '1.0.0',
      entry: { rendererBundle: { rootDir: 'runtime/renderer', entryFile: 'index.js', format: 'esm' } },
    });
    await assert.rejects(
      () => packRelease({ repoRoot: badFormatRepo, outDir: safeOut, check: true }),
      /ERR_INVALID_RENDERER_BUNDLE_FORMAT/,
    );

    const badShaRepo = await makeMockRepo('bad-bundle-sha', {
      schemaVersion: 4,
      pluginId: 'antigravity-statusbar',
      version: '1.0.0',
      entry: { rendererBundle: { rootDir: 'runtime/renderer', entryFile: 'index.js', format: 'cjs' } },
      integrity: { rendererBundleSha256: '0'.repeat(64) },
    });
    await assert.rejects(
      () => packRelease({ repoRoot: badShaRepo, outDir: safeOut, check: true }),
      /ERR_RENDERER_BUNDLE_SHA256_MISMATCH/,
    );

    const dupRendererRepo = await makeMockRepo('dup-renderer-repo', {
      schemaVersion: 4,
      pluginId: 'antigravity-statusbar',
      version: '1.0.0',
      entry: { rendererBundle: { rootDir: 'package.json', entryFile: 'index.js', format: 'cjs' } },
    });
    await assert.rejects(
      () => packRelease({ repoRoot: dupRendererRepo, outDir: safeOut, check: true }),
      /ERR_ARCHIVE_PATH_COLLISION|ERR_DUPLICATE_ARCHIVE_ENTRY/,
    );

    // Direct createDeterministicTarGz defense-in-depth against TarSlip entries
    assert.throws(
      () => createDeterministicTarGz([{ relPath: '../escape.txt', data: 'nope' }]),
      /ERR_INVALID_TAR_ENTRY/,
    );
    assert.throws(
      () => createDeterministicTarGz([{ relPath: 123, data: 'nope' }]),
      /ERR_INVALID_TAR_ENTRY/,
    );

    // 4. Cross-OS GZIP header determinism (RFC 1952: MTIME=0 bytes 4..7, OS=0x03 Unix byte 9) & gunzip round-trip
    const packOut = path.join(realTmpDir, 'valid-release');
    const packRes = await packRelease({ repoRoot: REPO_ROOT, outDir: packOut, check: false });
    const archiveBytes = await fs.readFile(packRes.archivePath);
    assert.equal(archiveBytes[0], 0x1f);
    assert.equal(archiveBytes[1], 0x8b);
    assert.equal(archiveBytes.readUInt32LE(4), 0, 'GZIP header MTIME must be pinned to 0');
    assert.equal(archiveBytes[9], 0x03, 'GZIP header OS byte must be pinned to 0x03 (Unix) for cross-OS determinism');
    const tarBytes = zlib.gunzipSync(archiveBytes);
    assert.ok(tarBytes.toString('utf8').includes(`antigravity-statusbar-v${packRes.version}/addon-manifest.v4.json`));
    assert.ok(tarBytes.toString('utf8').includes(`antigravity-statusbar-v${packRes.version}/runtime/renderer/index.js`));

    // 5. Documentation, security policy, JSDoc, and RELEASE_NOTES hygiene regression checks
    const manifestJson = JSON.parse(await fs.readFile(path.join(REPO_ROOT, 'addon-manifest.v4.json'), 'utf8'));
    const minHost = manifestJson.compatibility.minHostVersion;
    assert.equal(minHost, '6.1.0');

    const docsRequiringMinHost = [
      'README.md',
      'README.ko.md',
      'skills/statusbar-addon/SKILL.md',
      'docs/reference/configuration.md',
      'docs/reference/configuration.ko.md',
      'docs/guides/installation.md',
      'docs/guides/installation.ko.md',
      'docs/guides/migration.md',
      'docs/guides/migration.ko.md',
      'docs/tutorials/getting-started.md',
      'docs/tutorials/getting-started.ko.md',
    ];
    for (const relDoc of docsRequiringMinHost) {
      const content = await fs.readFile(path.join(REPO_ROOT, relDoc), 'utf8');
      assert.ok(content.includes(minHost), `${relDoc} must reference minHostVersion ${minHost}`);
      assert.ok(!content.includes('3.3.2'), `${relDoc} must not retain stale Extenra 3.3.2 requirement`);
    }

    for (const relSec of ['SECURITY.md', 'SECURITY.ko.md']) {
      const content = await fs.readFile(path.join(REPO_ROOT, relSec), 'utf8');
      assert.ok(content.includes('6.1.x'), `${relSec} must list 6.1.x as supported`);
      assert.ok(content.includes('< 6.1.0'), `${relSec} must list < 6.1.0 as unsupported`);
      assert.ok(!content.includes('3.11.x'), `${relSec} must not retain stale 3.11.x supported line`);
    }

    for (const relCli of ['docs/reference/cli.md', 'docs/reference/cli.ko.md']) {
      const content = await fs.readFile(path.join(REPO_ROOT, relCli), 'utf8');
      assert.ok(content.includes('scripts/pack-release.mjs'), `${relCli} must document scripts/pack-release.mjs`);
      assert.ok(content.includes('pack:release'), `${relCli} must document npm run pack:release`);
    }

    for (const relOverview of ['docs/architecture/overview.md', 'docs/architecture/overview.ko.md']) {
      const content = await fs.readFile(path.join(REPO_ROOT, relOverview), 'utf8');
      assert.ok(content.includes('check-updates'), `${relOverview} must document check-updates command`);
      assert.ok(content.includes('ctx.updates'), `${relOverview} must document ctx.updates`);
    }

    const bootstrapSrc = await fs.readFile(
      path.join(REPO_ROOT, 'src/adapters/antigravity/addon/bootstrap.mjs'),
      'utf8',
    );
    assert.ok(!bootstrapSrc.includes('allowedCallers: ["*"]'), 'bootstrap.mjs JSDoc must not claim allowedCallers: ["*"]');
    assert.ok(bootstrapSrc.includes('check-updates'), 'bootstrap.mjs JSDoc must include check-updates');

    const releaseNotes = await fs.readFile(path.join(REPO_ROOT, 'RELEASE_NOTES.md'), 'utf8');
    assert.ok(!/[a-zA-Z]:\\gemini\\|C:\\Users\\/i.test(releaseNotes), 'RELEASE_NOTES.md must not expose local developer paths');
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
}));

test('TC-TRUST-11: install-plugin & build-renderer ancestor/leaf symlink confinement, pack-release checksum collision & trailing-dot guards, and build-renderer/configuration docs parity', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'agy-sec11-'));
  try {
    const realTmpDir = fsSync.realpathSync(tmpDir);
    const outsideDir = path.join(realTmpDir, 'outside-target');
    await fs.mkdir(outsideDir, { recursive: true });
    const linkType = 'junction';

    // 1. Minimal valid repo for installPlugin
    const miniRepo = path.join(realTmpDir, 'mini-repo');
    await fs.mkdir(path.join(miniRepo, 'node_modules', 'proper-lockfile'), { recursive: true });
    await fs.mkdir(path.join(miniRepo, 'node_modules', 'write-file-atomic'), { recursive: true });
    await fs.writeFile(path.join(miniRepo, 'plugin.json'), '{"name":"antigravity-statusbar","version":"1.0.0"}\n', 'utf8');
    await fs.writeFile(path.join(miniRepo, 'package.json'), '{"name":"antigravity-statusbar","version":"1.0.0"}\n', 'utf8');

    // 1a. installPlugin: destDir ancestor junction/symlink must fail closed with ZERO writes outside
    const destAncestorJunction = path.join(realTmpDir, 'dest-ancestor-junction');
    await fs.symlink(outsideDir, destAncestorJunction, linkType);
    const nestedDestUnderJunction = path.join(destAncestorJunction, 'nested', 'antigravity-statusbar');
    await assert.rejects(
      () => installPlugin({ repoRoot: miniRepo, destDir: nestedDestUnderJunction, dryRun: true }),
      /ERR_SYMLINK_FORBIDDEN/,
    );
    await assert.rejects(
      () => installPlugin({ repoRoot: miniRepo, destDir: nestedDestUnderJunction, dryRun: false }),
      /ERR_SYMLINK_FORBIDDEN/,
    );
    assert.deepEqual(
      await fs.readdir(outsideDir),
      [],
      'installPlugin must NOT create directories or files inside a junctioned destDir ancestor',
    );

    // 1b. installPlugin: repoRoot itself or ancestor junction/symlink must fail closed
    const repoJunction = path.join(realTmpDir, 'repo-junction');
    await fs.symlink(miniRepo, repoJunction, linkType);
    await assert.rejects(
      () => installPlugin({ repoRoot: repoJunction, destDir: path.join(realTmpDir, 'safe-dest'), dryRun: true }),
      /ERR_SYMLINK_FORBIDDEN/,
    );
    await assert.rejects(
      () =>
        installPlugin({
          repoRoot: path.join(repoJunction, 'nested'),
          destDir: path.join(realTmpDir, 'safe-dest'),
          dryRun: false,
        }),
      /ERR_SYMLINK_FORBIDDEN/,
    );

    // 1c. installPlugin: TOCTOU replacement of destDir during rename fallback must fail closed with ZERO writes outside
    const toctouDest = path.join(realTmpDir, 'toctou-dest');
    await fs.mkdir(toctouDest, { recursive: true });
    let renameAttempt = 0;
    await assert.rejects(
      () =>
        installPlugin({
          repoRoot: miniRepo,
          destDir: toctouDest,
          renameFn: async (src, dst) => {
            renameAttempt += 1;
            if (renameAttempt === 1) {
              // Simulate destDir swapped to a junction before in-place fallback executes
              await fs.rm(toctouDest, { recursive: true, force: true });
              await fs.symlink(outsideDir, toctouDest, linkType);
              const err = new Error('cross-device link');
              err.code = 'EXDEV';
              throw err;
            }
            return fs.rename(src, dst);
          },
          renameMaxTotalMs: 50,
        }),
      /Refusing to install over symlink destination|ERR_SYMLINK_FORBIDDEN/,
    );
    assert.deepEqual(
      await fs.readdir(outsideDir),
      [],
      'installPlugin in-place fallback must NOT write into a TOCTOU-swapped junction destination',
    );

    // 2. buildStaticRenderer: outDir ancestor & leaf junction/symlink must fail closed with ZERO writes outside
    const buildAncestorJunction = path.join(realTmpDir, 'build-ancestor-junction');
    await fs.symlink(outsideDir, buildAncestorJunction, linkType);
    const nestedOutUnderJunction = path.join(buildAncestorJunction, 'runtime', 'renderer');
    await assert.rejects(
      () => buildStaticRenderer({ outDir: nestedOutUnderJunction, check: true }),
      /ERR_SYMLINK_FORBIDDEN/,
    );
    await assert.rejects(
      () => buildStaticRenderer({ outDir: nestedOutUnderJunction, check: false }),
      /ERR_SYMLINK_FORBIDDEN/,
    );
    const leafJunctionOut = path.join(realTmpDir, 'leaf-renderer-junction');
    await fs.symlink(outsideDir, leafJunctionOut, linkType);
    await assert.rejects(
      () => buildStaticRenderer({ outDir: leafJunctionOut, check: false }),
      /ERR_SYMLINK_FORBIDDEN/,
    );
    assert.deepEqual(
      await fs.readdir(outsideDir),
      [],
      'buildStaticRenderer must NOT write through ancestor or leaf symlink/junction',
    );

    // 3. packRelease: checksumAsset === archiveName collision (exact & case-insensitive) and Windows trailing dot rejected
    const packSafeOut = path.join(realTmpDir, 'pack-safe-out');
    for (const collidingName of [
      'antigravity-statusbar-v1.0.0.tar.gz',
      'ANTIGRAVITY-STATUSBAR-V1.0.0.TAR.GZ',
    ]) {
      const colRepo = path.join(realTmpDir, `col-repo-${Math.random().toString(36).slice(2, 8)}`);
      await fs.mkdir(colRepo, { recursive: true });
      await fs.writeFile(path.join(colRepo, 'package.json'), '{"version":"1.0.0"}\n', 'utf8');
      await fs.writeFile(path.join(colRepo, 'plugin.json'), '{"version":"1.0.0"}\n', 'utf8');
      await fs.writeFile(
        path.join(colRepo, 'addon-manifest.v4.json'),
        `${JSON.stringify({
          schemaVersion: 4,
          pluginId: 'antigravity-statusbar',
          version: '1.0.0',
          entry: { rendererBundle: { rootDir: 'runtime/renderer', entryFile: 'index.js', format: 'cjs' } },
          update: { checksumAsset: collidingName },
        })}\n`,
        'utf8',
      );
      await assert.rejects(
        () => packRelease({ repoRoot: colRepo, outDir: packSafeOut, check: false }),
        /ERR_CHECKSUM_ARCHIVE_COLLISION/,
        `packRelease must reject checksumAsset colliding with archiveName: ${collidingName}`,
      );
    }

    for (const trailingDotName of ['foo.', 'SHA256SUMS.', 'checksum.txt.']) {
      const dotRepo = path.join(realTmpDir, `dot-repo-${Math.random().toString(36).slice(2, 8)}`);
      await fs.mkdir(dotRepo, { recursive: true });
      await fs.writeFile(path.join(dotRepo, 'package.json'), '{"version":"1.0.0"}\n', 'utf8');
      await fs.writeFile(path.join(dotRepo, 'plugin.json'), '{"version":"1.0.0"}\n', 'utf8');
      await fs.writeFile(
        path.join(dotRepo, 'addon-manifest.v4.json'),
        `${JSON.stringify({
          schemaVersion: 4,
          pluginId: 'antigravity-statusbar',
          version: '1.0.0',
          entry: { rendererBundle: { rootDir: 'runtime/renderer', entryFile: 'index.js', format: 'cjs' } },
          update: { checksumAsset: trailingDotName },
        })}\n`,
        'utf8',
      );
      await assert.rejects(
        () => packRelease({ repoRoot: dotRepo, outDir: packSafeOut, check: true }),
        /ERR_INVALID_CHECKSUM_ASSET/,
        `packRelease must reject Windows trailing-dot checksumAsset: ${trailingDotName}`,
      );
    }

    // 4. scripts/build-renderer.mjs header comment Extenra version parity
    const buildRendererSrc = await fs.readFile(path.join(REPO_ROOT, 'scripts/build-renderer.mjs'), 'utf8');
    assert.ok(buildRendererSrc.includes('>= 6.1.0'), 'scripts/build-renderer.mjs must document Extenra >= 6.1.0');
    assert.ok(!buildRendererSrc.includes('3.3.2'), 'scripts/build-renderer.mjs must not retain stale Extenra 3.3.2');

    // 5. docs/reference/configuration*.md autoCompact default matches runtime store default (true)
    const defaultStore = createJsonSettingsStore({ dataDir: path.join(realTmpDir, 'cfg-default-store') });
    const defaultSettings = await defaultStore.read();
    assert.equal(defaultSettings.autoCompact, true);
    for (const cfgDoc of ['docs/reference/configuration.md', 'docs/reference/configuration.ko.md']) {
      const content = await fs.readFile(path.join(REPO_ROOT, cfgDoc), 'utf8');
      assert.match(
        content,
        /\|\s*`autoCompact`\s*\|\s*`boolean`\s*\|\s*`true`\s*\|/,
        `${cfgDoc} must document autoCompact default as true`,
      );
    }
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test('TC-TRUST-12 (v3.9.0): NTFS ADS colon rejection, trailing-space DOS device bypass guard, case-insensitive rendererScript duplicate check, UNC tmpDir stat guard, and bundle-builder host version parity', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'statusbar-sec12-'));
  const realTmpDir = await fs.realpath(tmpDir);
  try {
    // 1. Non-drive colon (NTFS ADS / CON:stream) rejected everywhere while valid drive paths pass
    assert.equal(isUnsafeWindowsOrUncPath('C:\\tmp\\ads-base.js:evilstream'), true);
    assert.equal(isUnsafeWindowsOrUncPath('C:\\tmp\\CON:stream'), true);
    assert.equal(isUnsafeWindowsOrUncPath('/tmp/output.js:evil'), true);
    assert.equal(isUnsafeWindowsOrUncPath('C:\\Users\\dev\\statusbar-renderer.js'), false);

    const adsOutPath = path.join(realTmpDir, 'ads-base:evilstream');
    await assert.rejects(
      () => buildStaticRenderer({ outDir: adsOutPath, check: false }),
      /--out requires a valid output directory path/,
      'buildStaticRenderer must block NTFS ADS colon paths before writing',
    );
    assert.equal(fsSync.existsSync(path.join(realTmpDir, 'ads-base')), false);

    // 2. Intermediate segment trailing-space/dot Windows DOS device bypass rejected without false positives
    for (const badPath of [
      'C:\\tmp\\CON \\out.js',
      'C:\\tmp\\nul   \\a.js',
      'C:\\tmp\\COM1 .txt',
      'C:\\tmp\\LPT9. \\x.js',
      'C:\\tmp\\prn\t\\file.js',
    ]) {
      assert.equal(
        isUnsafeWindowsOrUncPath(badPath),
        true,
        `Must block trailing-space/dot reserved DOS device segment: ${badPath}`,
      );
    }
    for (const okPath of [
      'C:\\tmp\\console.js',
      'C:\\tmp\\aux_helper.mjs',
      'C:\\tmp\\com10\\index.js',
    ]) {
      assert.equal(isUnsafeWindowsOrUncPath(okPath), false, `Must not false-positive on safe path: ${okPath}`);
    }

    // 3. packRelease case-insensitive rendererBundle.rootDir collision check (Windows/macOS safety)
    const packOut = path.join(realTmpDir, 'pack-out');
    for (const dupRoot of ['PACKAGE.JSON', 'license', 'Addon-Manifest.V4.JSON']) {
      const dupRepo = path.join(realTmpDir, `dup-repo-${Math.random().toString(36).slice(2, 8)}`);
      await fs.mkdir(dupRepo, { recursive: true });
      await fs.writeFile(path.join(dupRepo, 'package.json'), '{"version":"1.0.0"}\n', 'utf8');
      await fs.writeFile(path.join(dupRepo, 'plugin.json'), '{"version":"1.0.0"}\n', 'utf8');
      await fs.writeFile(path.join(dupRepo, 'LICENSE'), 'MIT\n', 'utf8');
      await fs.writeFile(
        path.join(dupRepo, 'addon-manifest.v4.json'),
        `${JSON.stringify({
          schemaVersion: 4,
          pluginId: 'antigravity-statusbar',
          version: '1.0.0',
          entry: { rendererBundle: { rootDir: dupRoot, entryFile: 'index.js', format: 'cjs' } },
          update: { checksumAsset: 'SHA256SUMS.txt' },
        })}\n`,
        'utf8',
      );
      await assert.rejects(
        () => packRelease({ repoRoot: dupRepo, outDir: packOut, check: true }),
        /ERR_ARCHIVE_PATH_COLLISION|ERR_DUPLICATE_ARCHIVE_ENTRY/,
        `packRelease must reject case-insensitive rendererBundle collision: ${dupRoot}`,
      );
    }

    // 4. resolveInstallWorkParent & installPlugin must reject UNC/mixed-slash tmpDir BEFORE any statFn call
    const safeParent = path.join(realTmpDir, 'plugins');
    await fs.mkdir(safeParent, { recursive: true });
    for (const unsafeTmp of ['\\\\evil-smb\\share\\tmp', '\\/evil-smb/share/tmp', '/\\evil-smb\\share']) {
      const statCalls = [];
      const spyStat = async (targetPath) => {
        statCalls.push(targetPath);
        return fs.stat(targetPath);
      };
      await assert.rejects(
        () => resolveInstallWorkParent(safeParent, { tmpDir: unsafeTmp, statFn: spyStat }),
        /ERR_UNSAFE_TMP_DIR/,
        `resolveInstallWorkParent must reject unsafe tmpDir before stat: ${unsafeTmp}`,
      );
      assert.equal(
        statCalls.length,
        0,
        `statFn must never be called for unsafe UNC tmpDir (${unsafeTmp}), got calls: ${JSON.stringify(statCalls)}`,
      );
    }

    const fakeRepo = path.join(realTmpDir, 'install-repo');
    await fs.mkdir(fakeRepo, { recursive: true });
    await fs.writeFile(path.join(fakeRepo, 'package.json'), '{"version":"1.0.0"}\n', 'utf8');
    const installStatCalls = [];
    await assert.rejects(
      () =>
        installPlugin({
          repoRoot: fakeRepo,
          destDir: path.join(safeParent, 'antigravity-statusbar'),
          tmpDir: '\\\\evil-smb\\share\\tmp',
          dryRun: false,
          statFn: async (p) => {
            installStatCalls.push(p);
            return fs.stat(p);
          },
        }),
      /ERR_UNSAFE_TMP_DIR/,
    );
    assert.equal(installStatCalls.length, 0);

    // 5. bundle-builder.mjs header JSDoc Extenra version parity & v3.9.2 fs-safety boundary guards
    const bundleBuilderSrc = await fs.readFile(
      path.join(REPO_ROOT, 'src/adapters/antigravity/addon/bundle-builder.mjs'),
      'utf8',
    );
    assert.ok(bundleBuilderSrc.includes('>= 6.1.0'), 'bundle-builder.mjs must document Extenra >= 6.1.0');
    assert.ok(!bundleBuilderSrc.includes('3.3.2'), 'bundle-builder.mjs must not retain stale Extenra 3.3.2');

    // Extenra v3.9.5 fs-safety parity: trailing-dot/space & colon-stream DOS devices, normalized UNC, and hop cap
    assert.equal(isWindowsReservedDeviceSegment(null), false);
    assert.equal(isWindowsReservedDeviceSegment('...   '), false);
    assert.equal(isWindowsReservedDeviceSegment('CON..'), true);
    assert.equal(isWindowsReservedDeviceSegment('NUL . .'), true);
    assert.equal(isWindowsReservedDeviceSegment('COM1 .txt.'), true);
    assert.equal(isWindowsReservedDeviceSegment('CON:foo.txt'), true);
    assert.equal(isWindowsReservedDeviceSegment('NUL :stream'), true);
    assert.equal(isWindowsReservedDeviceSegment('LPT1.:data'), true);
    assert.equal(isWindowsReservedDeviceSegment('config.json'), false);
    assert.equal(isUnsafeWindowsOrUncPath('C:\\tmp\\CON..\\a.js'), true);
    assert.equal(isUnsafeWindowsOrUncPath('C:\\tmp\\NUL . .\\a.js'), true);
    assert.equal(isUnsafeWindowsOrUncPath('\\\\server\\share\\file.json'), true);

    const deepPath = `/${Array.from({ length: 260 }, (_, idx) => `d${idx}`).join('/')}`;
    assert.throws(
      () => assertNoSymlinkAncestors(deepPath, { lstatSync: () => ({ isSymbolicLink: () => false }) }, 'linux'),
      /ERR_PATH_TOO_DEEP/,
      'assertNoSymlinkAncestors must fail closed beyond MAX_ANCESTOR_HOPS',
    );
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test('TC-TRUST-16 (v3.11.1): leaf settings.json symlink/junction confinement, archive path collision checks, and leading-separator colon rejection', async () => {
  // 1. fs-safety: leading-separator /C:/, \C:\, and single-backslash NT namespace \??\... forms must be rejected while C:\ and POSIX paths remain valid
  assert.equal(isUnsafeWindowsOrUncPath('/C:/tmp/out.js'), true);
  assert.equal(isUnsafeWindowsOrUncPath('\\C:\\tmp\\out.js'), true);
  assert.equal(isUnsafeWindowsOrUncPath('\\??\\GLOBALROOT\\Device\\HarddiskVolume1'), true);
  assert.equal(isUnsafeWindowsOrUncPath('\\??\\foo'), true);
  assert.equal(isUnsafeWindowsOrUncPath('/?/foo'), true);
  assert.equal(isUnsafeWindowsOrUncPath('/./foo'), true);
  assert.equal(isUnsafeWindowsOrUncPath('C:\\tmp\\out.js'), false);
  assert.equal(isUnsafeWindowsOrUncPath('/tmp/out.js'), false);
  assert.equal(isUnsafeWindowsOrUncPath('/.gemini/antigravity'), false);

  // 2. pack-release: createDeterministicTarGz rejects archive-wide case-insensitive duplicates and file-vs-dir prefix collisions
  assert.throws(
    () =>
      createDeterministicTarGz([
        { relPath: 'README.md', data: 'a' },
        { relPath: 'readme.md', data: 'b' },
      ]),
    /ERR_DUPLICATE_ARCHIVE_ENTRY/,
  );
  assert.throws(
    () =>
      createDeterministicTarGz([
        { relPath: 'src', data: 'a' },
        { relPath: 'src/a.js', data: 'b' },
      ]),
    /ERR_ARCHIVE_PATH_COLLISION/,
  );
  assert.throws(
    () =>
      createDeterministicTarGz([
        { relPath: 'src/a.js', data: 'b' },
        { relPath: 'SRC', data: 'a' },
      ]),
    /ERR_ARCHIVE_PATH_COLLISION/,
  );
  assert.throws(
    () =>
      createDeterministicTarGz([
        { relPath: 'package.json', data: '{}' },
        { relPath: 'package.json/evil.js', data: 'x' },
      ]),
    /ERR_ARCHIVE_PATH_COLLISION/,
  );

  // 3. json-settings-store: leaf settings.json lstat symlink, non-file, realpath escape, and OS junction/symlink checks
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'statusbar-leaf-confinement-'));
  try {
    const dataDir = path.join(tmpDir, 'data');
    const outsideDir = path.join(tmpDir, 'outside');
    await fs.mkdir(dataDir, { recursive: true });
    await fs.mkdir(outsideDir, { recursive: true });
    const outsideSecret = path.join(outsideDir, 'secret.json');
    await fs.writeFile(outsideSecret, '{"locale":"en"}\n', 'utf8');

    // 3a. Mocked lstat symlink rejection (works identically across OSes regardless of privileges)
    const symStore = createJsonSettingsStore({
      dataDir,
      fsOps: {
        ...fs,
        lstat: async () => ({ isSymbolicLink: () => true, isFile: () => false }),
      },
    });
    await assert.rejects(() => symStore.read(), /ERR_SYMLINK_FORBIDDEN/);
    await assert.rejects(() => symStore.update({ autoCompact: false }), /ERR_SYMLINK_FORBIDDEN/);

    // 3b. Mocked non-regular file (e.g. FIFO/dir) rejection
    const nonFileStore = createJsonSettingsStore({
      dataDir,
      fsOps: {
        ...fs,
        lstat: async () => ({ isSymbolicLink: () => false, isFile: () => false }),
      },
    });
    await assert.rejects(() => nonFileStore.read(), /ERR_SYMLINK_FORBIDDEN/);

    // 3c. Mocked realpath boundary escape rejection
    const escapeStore = createJsonSettingsStore({
      dataDir,
      fsOps: {
        ...fs,
        lstat: async () => ({ isSymbolicLink: () => false, isFile: () => true }),
        realpath: async (p) => (p.endsWith('settings.json') ? outsideSecret : fs.realpath(p)),
      },
    });
    await assert.rejects(() => escapeStore.read(), /ERR_SYMLINK_FORBIDDEN/);

    // 3d. Real OS symlink (POSIX/elevated Windows) or NTFS junction (unprivileged Windows) at leaf settings.json
    const realLeafDir = path.join(tmpDir, 'real-leaf-data');
    await fs.mkdir(realLeafDir, { recursive: true });
    const realLeafSettings = path.join(realLeafDir, 'settings.json');
    let osLeafVerified = false;
    try {
      await fs.symlink(outsideSecret, realLeafSettings);
      const osStore = createJsonSettingsStore({ dataDir: realLeafDir });
      await assert.rejects(() => osStore.read(), /ERR_SYMLINK_FORBIDDEN/);
      await assert.rejects(() => osStore.update({ autoCompact: false }), /ERR_SYMLINK_FORBIDDEN/);
      osLeafVerified = true;
    } catch (err) {
      if (!err || (err.code !== 'EPERM' && err.code !== 'EACCES')) throw err;
      await fs.symlink(outsideDir, realLeafSettings, 'junction');
      const osStore = createJsonSettingsStore({ dataDir: realLeafDir });
      await assert.rejects(() => osStore.read(), /ERR_SYMLINK_FORBIDDEN/);
      await assert.rejects(() => osStore.update({ autoCompact: false }), /ERR_SYMLINK_FORBIDDEN/);
      osLeafVerified = true;
    }
    assert.equal(osLeafVerified, true, 'Real OS leaf symlink/junction rejection must execute');

    // 3e. json-settings-store single-pass leaf verification on cache miss & fsOps.lstat in update()
    const singlePassDir = path.join(tmpDir, 'single-pass-data');
    await fs.mkdir(singlePassDir, { recursive: true });
    const singlePassFile = path.join(singlePassDir, 'settings.json');
    await fs.writeFile(singlePassFile, JSON.stringify({ autoCompact: true }), 'utf8');
    let lstatCount = 0;
    let settingsLstatCount = 0;
    let symlinkOnSettingsLstatCall = -1;
    const trackedStore = createJsonSettingsStore({
      dataDir: singlePassDir,
      fsOps: {
        ...fs,
        lstat: async (p) => {
          lstatCount += 1;
          const isSettingsLeaf = p === singlePassFile;
          if (isSettingsLeaf) {
            settingsLstatCount += 1;
          }
          const st = await fs.lstat(p);
          if (
            isSettingsLeaf &&
            symlinkOnSettingsLstatCall > 0 &&
            settingsLstatCount >= symlinkOnSettingsLstatCall
          ) {
            return { ...st, isSymbolicLink: () => true, isFile: () => false };
          }
          return st;
        },
      },
    });
    lstatCount = 0;
    settingsLstatCount = 0;
    await trackedStore.read();
    assert.equal(settingsLstatCount, 1, 'read() cache miss must run assertSafeSettingsLeaf() once on settings.json');
    assert.ok(lstatCount >= settingsLstatCount, 'read() must route ancestor symlink checks through injected async fsOps.lstat');

    // update() forwards injected fsOps across store leaf checks (3), async ancestor check in writeFileAtomic (1), writeFileAtomic leaf checks (2) = 6, plus lock release checks
    lstatCount = 0;
    settingsLstatCount = 0;
    await trackedStore.update({ autoCompact: false });
    assert.equal(settingsLstatCount, 6, 'update() must verify settings.json via fsOps.lstat on read, pre-write, writeFileAtomic ancestor+leaf (3x), and post-write refresh');
    assert.ok(lstatCount >= 8, 'update() must also route lock release and async ancestor lstat checks through injected fsOps');

    // If post-write lstat (6th settings.json lstat) detects a symlink during update(), readCache must be cleared and subsequent read must fail closed
    lstatCount = 0;
    settingsLstatCount = 0;
    symlinkOnSettingsLstatCall = 6;
    await trackedStore.update({ autoCompact: true });
    assert.equal(settingsLstatCount, 6);
    assert.ok(lstatCount >= 8);
    await assert.rejects(() => trackedStore.read(), /ERR_SYMLINK_FORBIDDEN/);
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test(
  'TC-SEC-NPM-LEAK-01: CI workflow and project .npmrc retain Nexus mirror registry while enforcing npm caching, offline-first resolution, zero audit/fund/update-notifier leaks, immediate npmrc cleanup, and zero warm-cache requests',
  veridgerCase('ANTIGRAVITY_STATUSBAR-TC-SEC-0003', async () => {
    const ciYml = await fs.readFile(path.join(REPO_ROOT, '.github', 'workflows', 'ci.yml'), 'utf8');
    const rootNpmrc = await fs.readFile(path.join(REPO_ROOT, '.npmrc'), 'utf8');

    // 1. Project .npmrc must disable audit/fund/update-notifier, prefer offline cache, and contain zero secrets or URLs
    assert.match(rootNpmrc, /^audit=false$/m);
    assert.match(rootNpmrc, /^fund=false$/m);
    assert.match(rootNpmrc, /^update-notifier=false$/m);
    assert.match(rootNpmrc, /^prefer-offline=true$/m);
    assert.doesNotMatch(rootNpmrc, /https?:\/\/|_authToken|_auth\b|password|registry=/i);

    // 2. CI workflow must keep Nexus mirror registry= while enabling npm cache, passing offline/no-audit/no-fund flags,
    //    and removing temporary $HOME/.npmrc immediately after npm ci (before any test/build/pack steps)
    assert.match(ciYml, /cache:\s*['"]npm['"]/);
    assert.match(ciYml, /cache-dependency-path:\s*antigravity-statusbar\/package-lock\.json/);
    assert.match(ciYml, /printf\s+'registry=%s\/repository\/npm-group\//);
    assert.match(ciYml, /npm ci --ignore-scripts --prefer-offline --no-audit --no-fund/);

    const installIdx = ciYml.indexOf('npm ci --ignore-scripts --prefer-offline --no-audit --no-fund');
    const removeIdx = ciYml.indexOf('rm -f "$HOME/.npmrc"');
    const firstTestIdx = ciYml.indexOf('npm run test:static');
    assert.ok(installIdx > 0, 'Expected npm ci step in ci.yml');
    assert.ok(removeIdx > installIdx, 'Temporary $HOME/.npmrc cleanup must run after npm ci');
    assert.ok(
      firstTestIdx > removeIdx,
      'Temporary $HOME/.npmrc cleanup must run BEFORE test/build/pack steps so no subsequent step can read credentials or contact registry',
    );

    // 3. Empirical local loopback HTTP spy test: verify zero audit requests on cold cache and zero requests on expired warm cache
    const execFileAsync = promisify(execFile);
    const nodeBinDir = path.dirname(process.execPath);
    const npmCliCandidates = [
      process.env.npm_execpath,
      path.join(nodeBinDir, 'node_modules', 'npm', 'bin', 'npm-cli.js'),
      path.resolve(nodeBinDir, '..', 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js'),
    ].filter((p) => typeof p === 'string' && p.endsWith('.js'));
    let npmCliJs = null;
    for (const cand of npmCliCandidates) {
      try {
        await fs.access(cand);
        npmCliJs = cand;
        break;
      } catch {
        // probe next standard layout
      }
    }
    assert.ok(npmCliJs, 'Expected npm-cli.js for empirical registry request leak verification');

    const pkgTarGz = createDeterministicTarGz([
      {
        relPath: 'package/package.json',
        data: JSON.stringify({ name: '@jaeseongs95/veridger-test-adapter', version: '18.1.1' }),
      },
    ]);
    const integrity = `sha512-${crypto.hash('sha512', pkgTarGz, 'base64')}`;
    const requests = [];
    const spyServer = http.createServer((req, res) => {
      requests.push(`${req.method} ${req.url}`);
      if (req.url && req.url.endsWith('.tgz')) {
        res.writeHead(200, {
          'content-type': 'application/octet-stream',
          'cache-control': 'no-cache, max-age=0',
        });
        res.end(pkgTarGz);
        return;
      }
      if (req.url && req.url.includes('veridger-test-adapter')) {
        const addr = spyServer.address();
        const body = JSON.stringify({
          name: '@jaeseongs95/veridger-test-adapter',
          versions: {
            '18.1.1': {
              name: '@jaeseongs95/veridger-test-adapter',
              version: '18.1.1',
              dist: {
                integrity,
                tarball: `http://127.0.0.1:${addr.port}/repository/npm-group/@jaeseongs95/veridger-test-adapter/-/veridger-test-adapter-18.1.1.tgz`,
              },
            },
          },
          'dist-tags': { latest: '18.1.1' },
        });
        res.writeHead(200, {
          'content-type': 'application/json',
          'cache-control': 'no-cache, max-age=0',
        });
        res.end(body);
        return;
      }
      res.writeHead(400, { 'content-type': 'application/json' });
      res.end('{}');
    });

    await new Promise((resolve) => spyServer.listen(0, '127.0.0.1', resolve));
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'statusbar-npm-leak-'));
    try {
      const port = spyServer.address().port;
      const fixtureDir = path.join(tmpDir, 'fixture');
      const cacheDir = path.join(tmpDir, 'cache');
      const userRc = path.join(tmpDir, 'user.npmrc');
      await fs.mkdir(fixtureDir, { recursive: true });
      await fs.writeFile(path.join(fixtureDir, '.npmrc'), rootNpmrc, 'utf8');
      await fs.writeFile(
        path.join(fixtureDir, 'package.json'),
        JSON.stringify({
          name: 'statusbar-npm-leak-fixture',
          version: '1.0.0',
          devDependencies: { '@jaeseongs95/veridger-test-adapter': '18.1.1' },
        }),
        'utf8',
      );
      await fs.writeFile(
        path.join(fixtureDir, 'package-lock.json'),
        JSON.stringify({
          name: 'statusbar-npm-leak-fixture',
          version: '1.0.0',
          lockfileVersion: 3,
          requires: true,
          packages: {
            '': {
              name: 'statusbar-npm-leak-fixture',
              version: '1.0.0',
              devDependencies: { '@jaeseongs95/veridger-test-adapter': '18.1.1' },
            },
            'node_modules/@jaeseongs95/veridger-test-adapter': {
              version: '18.1.1',
              integrity,
              dev: true,
            },
          },
        }),
        'utf8',
      );
      await fs.writeFile(
        userRc,
        `registry=http://127.0.0.1:${port}/repository/npm-group/\n`,
        'utf8',
      );

      const npmEnv = {
        ...process.env,
        npm_config_userconfig: userRc,
        npm_config_cache: cacheDir,
        CI: 'true',
      };
      const ciArgs = [npmCliJs, 'ci', '--ignore-scripts', '--prefer-offline', '--no-audit', '--no-fund'];

      // Cold cache: must only fetch scoped packument + tarball, zero audit/advisories/update-notifier calls
      requests.length = 0;
      await execFileAsync(process.execPath, ciArgs, { cwd: fixtureDir, env: npmEnv, timeout: 30_000 });
      assert.equal(
        requests.some((r) => /advisories|audit|fund|\/npm$/i.test(r)),
        false,
        `Cold npm ci must not send audit/fund/update-notifier requests: ${JSON.stringify(requests)}`,
      );
      assert.equal(requests.length, 2, `Expected exactly packument + tarball on cold cache, got: ${JSON.stringify(requests)}`);

      // Warm cache (even with max-age=0 expired response headers): must make ZERO requests to registry
      requests.length = 0;
      await execFileAsync(process.execPath, ciArgs, { cwd: fixtureDir, env: npmEnv, timeout: 30_000 });
      assert.deepEqual(requests, [], 'Warm-cache npm ci with --prefer-offline must make 0 requests to private registry');
    } finally {
      await new Promise((resolve) => spyServer.close(resolve));
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  }),
);
