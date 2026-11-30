import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { createAddonRegistry } from '../../src/adapters/antigravity/addon/addon-bridge.mjs';
import { createAddonHostAdapter } from '../../src/adapters/antigravity/addon/addon-host-adapter.mjs';
import { createSidecarApiClient } from '../../src/adapters/antigravity/addon/api-client.mjs';
import { createBarController } from '../../src/adapters/antigravity/addon/bar-controller.mjs';
import { createBarView } from '../../src/adapters/antigravity/addon/bar-view.mjs';
import {
  startAddonStatusbar,
  startStandbyStatusbar,
} from '../../src/adapters/antigravity/addon/bootstrap.mjs';
import { createInlineI18n } from '../../src/adapters/antigravity/addon/i18n.mjs';
import {
  assertAddonRegistryPort,
  assertOverlayHostPort,
  assertRendererHostPort,
  assertRendererPublisherPort,
  assertStatusbarApiPort,
} from '../../src/adapters/antigravity/addon/ports.mjs';
import {
  createSettingsBridgePublisher,
  resolveConfinedRendererTarget,
  resolveConfinedSettingsBridgeTarget,
} from '../../src/adapters/antigravity/addon/runtime-publisher.mjs';
import { createDeclarativeUiSchemas } from '../../src/adapters/antigravity/addon/ui-schemas.mjs';
import { createStatusbarApp } from '../../src/ui/app.js';
import { createHostBridgeClient } from '../../src/ui/bridge/host-bridge.mjs';
import { formatResetTime, formatTokenCount, getStrings } from '../../src/ui/i18n.mjs';

const flush = async (n = 4) => {
  for (let i = 0; i < n; i += 1) {
    await new Promise((r) => setImmediate(r));
  }
};

function createMockDom() {
  class MockClassList {
    constructor(el) {
      this._el = el;
      this._set = new Set();
    }
    add(...cls) {
      for (const c of cls) this._set.add(c);
      this._el.className = Array.from(this._set).join(' ');
    }
    remove(...cls) {
      for (const c of cls) this._set.delete(c);
      this._el.className = Array.from(this._set).join(' ');
    }
    toggle(c, force) {
      const next = force === undefined ? !this._set.has(c) : Boolean(force);
      if (next) this._set.add(c);
      else this._set.delete(c);
      this._el.className = Array.from(this._set).join(' ');
      return next;
    }
    contains(c) {
      return this._set.has(c);
    }
  }

  class El {
    constructor(tag, doc) {
      this.tagName = String(tag).toUpperCase();
      this.nodeType = 1;
      this.ownerDocument = doc;
      this.parentNode = null;
      this.parentElement = null;
      this.childNodes = [];
      this.attributes = new Map();
      this.style = {};
      this.className = '';
      this.classList = new MockClassList(this);
      this.textContent = '';
      this.value = '';
      this.disabled = false;
      this.offsetParent = {};
      this.isConnected = true;
      this.listeners = new Map();
      this.validity = { badInput: false };
    }
    get firstChild() {
      return this.childNodes[0] || null;
    }
    get options() {
      return this.childNodes;
    }
    setAttribute(k, v) {
      this.attributes.set(k, String(v));
      if (k === 'id') this.id = String(v);
    }
    getAttribute(k) {
      return this.attributes.has(k) ? this.attributes.get(k) : null;
    }
    removeAttribute(k) {
      this.attributes.delete(k);
    }
    appendChild(child) {
      if (child.parentNode) child.parentNode.removeChild(child);
      child.parentNode = this;
      child.parentElement = this;
      this.childNodes.push(child);
      return child;
    }
    removeChild(child) {
      const idx = this.childNodes.indexOf(child);
      if (idx >= 0) {
        this.childNodes.splice(idx, 1);
        child.parentNode = null;
        child.parentElement = null;
      }
      return child;
    }
    remove() {
      if (this.parentNode) this.parentNode.removeChild(this);
      this.isConnected = false;
    }
    addEventListener(type, fn, opts) {
      if (!this.listeners.has(type)) this.listeners.set(type, new Set());
      this.listeners.get(type).add(fn);
      if (opts && opts.signal) {
        opts.signal.addEventListener('abort', () => this.removeEventListener(type, fn), { once: true });
      }
    }
    removeEventListener(type, fn) {
      this.listeners.get(type)?.delete(fn);
    }
    dispatchEvent(ev) {
      const e = typeof ev === 'string' ? { type: ev, target: this } : ev;
      for (const fn of Array.from(this.listeners.get(e.type) || [])) {
        fn(e);
      }
    }
    click() {
      if (this.disabled) return;
      this.dispatchEvent({ type: 'click', target: this, preventDefault() {}, stopPropagation() {} });
    }
    getClientRects() {
      return this.offsetParent ? [{ width: 100, height: 24 }] : [];
    }
    matches(sel) {
      if (sel.startsWith('#')) return this.id === sel.slice(1);
      if (sel.startsWith('.')) return this.className.split(/\s+/).includes(sel.slice(1));
      const m = /^\[([^=\]]+)="([^"]+)"\]$/.exec(sel);
      if (m) return this.getAttribute(m[1]) === m[2];
      return this.tagName.toLowerCase() === sel.toLowerCase();
    }
    closest(sel) {
      let cur = this;
      while (cur) {
        if (cur.matches(sel)) return cur;
        cur = cur.parentElement;
      }
      return null;
    }
    querySelectorAll(sel) {
      const out = [];
      const walk = (node) => {
        for (const ch of node.childNodes) {
          if (ch.matches && ch.matches(sel)) out.push(ch);
          walk(ch);
        }
      };
      walk(this);
      return out;
    }
    querySelector(sel) {
      return this.querySelectorAll(sel)[0] || null;
    }
    contains(target) {
      let cur = target;
      while (cur) {
        if (cur === this) return true;
        cur = cur.parentElement;
      }
      return false;
    }
  }

  const doc = {
    hidden: false,
    activeElement: null,
    documentElement: { lang: 'en', contains(node) { return doc.body.contains(node); } },
    listeners: new Map(),
    createElement(tag) {
      return new El(tag, doc);
    },
    getElementById(id) {
      return doc.body.querySelector(`#${id}`);
    },
    querySelectorAll(sel) {
      return doc.body.querySelectorAll(sel);
    },
    querySelector(sel) {
      return doc.body.querySelector(sel);
    },
    contains(node) {
      return doc.body.contains(node);
    },
    addEventListener(type, fn, opts) {
      if (!doc.listeners.has(type)) doc.listeners.set(type, new Set());
      doc.listeners.get(type).add(fn);
      if (opts && opts.signal) {
        opts.signal.addEventListener('abort', () => doc.removeEventListener(type, fn), { once: true });
      }
    },
    removeEventListener(type, fn) {
      doc.listeners.get(type)?.delete(fn);
    },
    dispatchEvent(ev) {
      for (const fn of Array.from(doc.listeners.get(ev.type) || [])) {
        fn(ev);
      }
    },
  };
  doc.body = new El('body', doc);
  return { doc, El };
}

test('COV-UI-BRIDGE-I18N: host-bridge client & src/ui/i18n full branches', async () => {
  const missingClient = createHostBridgeClient({});
  assert.equal(missingClient.hasToken(), false);
  assert.throws(() => missingClient.listSessions(), /unavailable/i);

  const calls = [];
  const fakeGlobal = {
    __STATUSBAR_HOST_BRIDGE__: {
      hasToken: () => true,
      request(pathname, body, signal) {
        calls.push({ pathname, body, signal });
        return Promise.resolve({ ok: true });
      },
    },
  };
  const client = createHostBridgeClient(fakeGlobal);
  assert.equal(client.hasToken(), true);
  const ac = new AbortController();
  await client.listSessions(ac.signal);
  await client.getSessionSnapshot('s1', ac.signal);
  await client.getQuotaSummary(ac.signal);
  await client.getSettings(ac.signal);
  await client.updateSettings({ locale: 'ko' }, ac.signal);
  await client.requestCompaction('s1', ac.signal);
  assert.deepEqual(
    calls.map((c) => c.pathname),
    ['/api/sessions', '/api/snapshot', '/api/quota', '/api/settings/get', '/api/settings/update', '/api/compact'],
  );

  assert.equal(getStrings('ko').title, '상태바');
  assert.equal(getStrings('en').title, 'Statusbar');
  assert.equal(formatTokenCount(null), '--');
  assert.equal(formatTokenCount(1_500_000), '1.50M');
  assert.equal(formatTokenCount(12_500), '12.5K');
  assert.equal(formatTokenCount(42), '42');
  assert.equal(formatResetTime(''), '--');
  assert.equal(formatResetTime('not-a-date'), 'not-a-date');
  assert.equal(formatResetTime(new Date(Date.now() - 60_000).toISOString()), '0m');
  assert.match(formatResetTime(new Date(Date.now() + 25 * 60_000).toISOString()), /^\d+m$/);
  assert.match(formatResetTime(new Date(Date.now() + 3 * 3600_000).toISOString()), /^\d+h \d+m$/);
  assert.match(formatResetTime(new Date(Date.now() + 30 * 3600_000).toISOString()), /^\d+d \d+h$/);
});

test('COV-PORTS-HOST: ports assertions, addon-host-adapter, api-client, addon-bridge, runtime-publisher', async () => {
  // ports.mjs error branches
  assert.throws(() => assertRendererHostPort(null), /ERR_INVALID_RENDERER_HOST_PORT/);
  assert.throws(() => assertOverlayHostPort(null), /ERR_INVALID_OVERLAY_HOST_PORT/);
  assert.throws(() => assertOverlayHostPort({ openPopup() {} }), /missing_openModal/);
  assert.ok(assertOverlayHostPort({ openPopup() {}, openModal() {} }));
  assert.throws(() => assertStatusbarApiPort(null), /ERR_INVALID_STATUSBAR_API_PORT/);
  assert.throws(
    () => assertStatusbarApiPort({ post() {}, isConnected() {}, abortAll() {}, configure: 'bad' }),
    /invalid_configure/,
  );
  assert.throws(() => assertAddonRegistryPort(null), /ERR_INVALID_ADDON_REGISTRY_PORT/);
  assert.throws(
    () =>
      assertAddonRegistryPort({
        register() {},
        unregister() {},
        list() {},
        setEnabled() {},
        getSortedPersisted() {},
        getSortedRuntime() {},
        isRuntimeDisabled() {},
        applyPersistedSettings() {},
        removeRuntime() {},
        getSortedDelegatedItems() {},
        statusbarService: null,
        clear() {},
        publicApi: {},
      }),
    /missing_statusbarService/,
  );
  assert.throws(() => assertRendererPublisherPort(null), /ERR_INVALID_RENDERER_PUBLISHER_PORT/);

  // addon-host-adapter.mjs edge branches
  assert.throws(() => createAddonHostAdapter({ apiVersion: 3, ui: {}, lifecycle: {} }, { root: '' }), /ERR_INVALID_SLOT_ID/);
  assert.throws(
    () => createAddonHostAdapter({ apiVersion: 3, ui: {}, lifecycle: {} }, 's1'),
    /ERR_MISSING_ADDON_HOST_CAPABILITY_HANDLE/,
  );
  const styleCalls = [];
  const mountCalls = [];
  const rawHost = {
    apiVersion: 3,
    env: {
      surface: 'remote-web',
      layoutMode: 'mobile',
      capabilities: {
        hasLocalLoopback: true,
        hasRemoteHostBridge: true,
        hasNetHttps: true,
        hasConfigBridge: true,
        hasSettingsBridge: true,
        hasDocumentTransform: true,
      },
    },
    ui: {
      mountCanvas(id, opts) {
        mountCalls.push({ id, opts });
        return {};
      },
      injectStyle(...args) {
        styleCalls.push(args);
      },
      removeStyle() {},
      openPanel() {},
    },
    lifecycle: { onDispose() {} },
    settingsBridge: {
      getSettings: () => ({ status: 'ok' }),
      onSettingsChange: () => () => {},
      saveSettings: () => true,
    },
  };
  const adapted = createAddonHostAdapter(rawHost, { root: 'root-slot' });
  assert.equal(adapted.layoutMode, 'mobile');
  assert.equal(adapted.capabilities.hasNetHttps, true);
  assert.equal(adapted.capabilities.hasConfigBridge, true);
  assert.equal(adapted.capabilities.hasSettingsBridge, true);
  assert.equal(adapted.capabilities.hasDocumentTransform, true);
  assert.equal(adapted.unmountSlot(), false);
  adapted.injectStyle('st1', '.a{}');
  assert.equal(styleCalls[0].length, 2);
  adapted.mountSlot(null);
  adapted.mountSlot({ tag: 'div' });
  assert.equal(mountCalls[0].opts.fallbackToBody, true);
  assert.deepEqual(adapted.getSettings(), { status: 'ok' });
  assert.equal(adapted.saveSettings({}), true);

  // api-client.mjs edge branches
  assert.throws(() => createSidecarApiClient({ baseUrl: 123, token: 't'.repeat(20) }), /ERR_INVALID_LOOPBACK_BASE_URL/);
  assert.throws(() => createSidecarApiClient({ baseUrl: 'http://127.0.0.1:0', token: 't'.repeat(20) }), /ERR_INVALID_LOOPBACK_BASE_URL/);
  const uncfgApi = createSidecarApiClient({ fetchImpl: null });
  await assert.rejects(() => uncfgApi.post('/api/x', {}), (e) => e.code === 'ERR_SIDECAR_NOT_CONFIGURED');
  assert.equal(uncfgApi.configure({ baseUrl: 'http://127.0.0.1:8080/', token: 'x'.repeat(20) }), true);
  assert.equal(uncfgApi.configure({ baseUrl: 'http://127.0.0.1:8080', token: 'x'.repeat(20) }), false);
  assert.equal(uncfgApi.getBaseUrl(), 'http://127.0.0.1:8080');

  const noNetApi = createSidecarApiClient({
    baseUrl: 'http://127.0.0.1:8080',
    token: 'x'.repeat(20),
    netFetchImpl: null,
    fetchImpl: null,
  });
  // Temporarily hide global fetch to cover ERR_NET_UNAVAILABLE
  const origFetch = globalThis.fetch;
  globalThis.fetch = undefined;
  try {
    const noFetchClient = createSidecarApiClient({
      baseUrl: 'http://127.0.0.1:8080',
      token: 'x'.repeat(20),
    });
    await assert.rejects(() => noFetchClient.post('/api/x', {}), (e) => e.code === 'ERR_NET_UNAVAILABLE');
  } finally {
    globalThis.fetch = origFetch;
  }
  assert.equal(noNetApi.clearConnection(), true);

  // postViaNetBroker pre-aborted, post-aborted, invalid JSON, 500 error
  let brokerMode = 'ok';
  const brokerClient = createSidecarApiClient({
    baseUrl: 'http://127.0.0.1:8080',
    token: 'x'.repeat(20),
    netFetchImpl: async () => {
      if (brokerMode === 'badjson') return { ok: true, status: 200, bodyText: '{bad' };
      if (brokerMode === 'err500') return { ok: false, status: 500, bodyText: '{"error":{"code":"BOOM","message":"boom"}}' };
      return { ok: true, status: 200, bodyText: '{}' };
    },
  });
  const preAborted = new AbortController();
  preAborted.abort();
  await assert.rejects(() => brokerClient.post('/api/x', {}, preAborted.signal), (e) => e.name === 'AbortError');
  brokerMode = 'badjson';
  assert.deepEqual(await brokerClient.post('/api/x', {}), {});
  brokerMode = 'err500';
  await assert.rejects(() => brokerClient.post('/api/x', {}), (e) => e.status === 500 && e.code === 'BOOM');
  assert.equal(brokerClient.isConnected(), false);

  // fetchImpl 500 error path
  const fetchErrClient = createSidecarApiClient({
    baseUrl: 'http://127.0.0.1:8080',
    token: 'x'.repeat(20),
    fetchImpl: async () => ({ ok: false, status: 502, json: async () => ({ error: { code: 'BAD_GW', message: 'gw' } }) }),
  });
  await assert.rejects(() => fetchErrClient.post('/api/x', {}), (e) => e.status === 502);

  // addon-bridge.mjs full branches
  let toggleFail = false;
  const reg = createAddonRegistry({
    api: {
      async post() {
        if (toggleFail) throw new Error('toggle failed');
        return { customButtons: [{ id: 'p1', label: 'P1', command: '/p1', enabled: false }], disabledRuntimeAddonIds: ['rt1'] };
      },
    },
    onChange() {},
  });
  assert.equal(reg.register(null), false);
  assert.equal(reg.register({ id: 'bad id!', label: 'x', onClick() {} }), false);
  assert.equal(reg.register({ id: 'rt1', label: 'RT1', title: 'T', description: 'D', order: 5, source: 'ext', onClick() {} }), true);
  assert.throws(() => reg.statusbarService.registerItem(null), /ERR_INVALID_STATUS_ITEM_SPEC/);
  assert.throws(() => reg.statusbarService.registerItem({ pluginId: '', id: '' }), /ERR_INVALID_STATUS_ITEM_ID/);
  const d1 = reg.statusbarService.registerItem({ pluginId: 'b-plug', id: 'i1', label: 'B1', priority: 10, align: 'left', badge: 2 });
  const d2 = reg.statusbarService.registerItem({ pluginId: 'a-plug', id: 'i2', label: 'A2', priority: 10, align: 'right' });
  const d3 = reg.statusbarService.registerItem({ pluginId: 'a-plug', id: 'i1', label: 'A1', priority: 10, align: 'right' });
  assert.equal(reg.statusbarService.updateItem('a-plug', 'i1', { label: 'A1+', icon: '*', tooltip: 'tip', badge: null, priority: 5 }), true);
  assert.equal(reg.statusbarService.updateItem('missing', 'x', {}), false);
  assert.equal(reg.getSortedDelegatedItems().right[0].id, 'i1');
  assert.equal(reg.list().length, 4);
  assert.equal(await reg.setEnabled('', true), false);
  assert.equal(await reg.setEnabled('rt1', false), true);
  assert.equal(reg.isRuntimeDisabled('rt1'), true);
  toggleFail = true;
  assert.equal(await reg.setEnabled('rt1', true), false);
  assert.equal(reg.removeRuntime('rt1'), true);
  assert.equal(reg.unregister('nonexistent'), false);
  d1.dispose();
  d2.dispose();
  d3.dispose();
  reg.clear();

  // runtime-publisher.mjs edge branches
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'agy-cov-pub-'));
  try {
    const fileAsDir = path.join(tmpDir, 'file.txt');
    await fs.writeFile(fileAsDir, 'x', 'utf8');
    const subAsFile = path.join(tmpDir, 'as-dir.json');
    await fs.mkdir(subAsFile);

    assert.throws(() => resolveConfinedSettingsBridgeTarget(''), /ERR_INVALID_HOST_DATA_DIR/);
    assert.throws(() => resolveConfinedSettingsBridgeTarget(fileAsDir), /ERR_INVALID_HOST_DATA_DIR/);
    assert.throws(() => resolveConfinedSettingsBridgeTarget(tmpDir, 'as-dir.json'), /ERR_INVALID_SETTINGS_BRIDGE_FILE/);
    assert.throws(() => resolveConfinedSettingsBridgeTarget(tmpDir, 'trust-policy.json'), /ERR_RESERVED_SETTINGS_BRIDGE_FILE/);
    assert.ok(resolveConfinedSettingsBridgeTarget(path.join(tmpDir, 'nonexistent-sub'), 'ok.json').endsWith('ok.json'));

    const pub = createSettingsBridgePublisher({ hostDataDir: tmpDir, fileName: 'ok.json' });
    pub.teardownSync();

    assert.throws(() => resolveConfinedRendererTarget(''), /ERR_INVALID_PLUGIN_ROOT_DIR/);
    assert.throws(() => resolveConfinedRendererTarget(path.join(tmpDir, 'missing')), /ERR_PLUGIN_ROOT_NOT_FOUND/);
    assert.throws(() => resolveConfinedRendererTarget(tmpDir, '.'), /ERR_RENDERER_ENTRY_ESCAPES_PLUGIN_ROOT/);
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test('COV-BARVIEW-CONTROLLER: bar-view badges/quota matching & bar-controller modal/settings/error paths', async () => {
  const { doc, El } = createMockDom();
  const i18n = createInlineI18n('ko');
  const barView = createBarView({ doc, i18n });

  // Exercise all bar-view badge branches & quota model matching / 5h tie-break
  for (const snap of [
    { usedTokens: 95000, effectiveLimit: 100000, usagePercent: 95, autoResumePending: true, cache: { hitRatePercent: 55 } },
    { usedTokens: 80000, effectiveLimit: 100000, usagePercent: 80, autoCompactTriggered: true },
    { usedTokens: 76000, effectiveLimit: 100000, usagePercent: 76, compaction: { inProgress: true } },
    { usedTokens: 76000, effectiveLimit: 100000, usagePercent: 76, autoCompactDeferred: true },
    { usedTokens: 100000, effectiveLimit: 100000, usagePercent: 100, isSoftLimitExceeded: true },
  ]) {
    barView.renderSnapshot({ snap, connected: true, configured: true, hasSession: true });
  }
  barView.renderQuota(
    {
      available: true,
      groups: [
        {
          label: 'Claude 3P',
          buckets: [
            { window: '5h', remainingPercent: 50, resetTime: '2026-11-30T15:00:00Z' },
            { window: '5h', remainingPercent: 50, resetTime: '2026-11-30T14:00:00Z' },
            { window: 'weekly', remainingPercent: 80 },
            { window: 'daily', remainingPercent: 90 },
          ],
        },
        { label: 'Other', buckets: [{ window: '5h', remainingPercent: 99 }] },
      ],
    },
    'Claude Sonnet 4',
  );
  barView.renderQuota(
    { available: true, groups: [{ label: 'Unmatched', buckets: [{ window: '5h', remainingPercent: 70 }] }] },
    'UnknownModel',
  );

  // Full bar-controller modal, popup, settings, custom commands, and API error coverage
  let popupObj = null;
  let modalObj = null;
  let settingsObj = null;
  const hostPort = {
    surface: 'desktop',
    capabilities: { hasLocalLoopback: true, hasRemoteHostBridge: false },
    showToast() {},
    openPopup(opts) {
      popupObj = { opts, state: opts.state, update(u) { this.state = u.state || this.state; }, close() { opts.onClose?.(); } };
      return popupObj;
    },
    openModal(opts) {
      modalObj = { opts, state: opts.state, update(u) { this.state = u.state || this.state; }, close() { opts.onClose?.(); } };
      return modalObj;
    },
    registerSettingsPage(spec) {
      settingsObj = { spec, open() {}, update() {}, close() { spec.onClose?.(); } };
      return settingsObj;
    },
  };

  let failNext = false;
  let mismatchNextSnap = false;
  const api = {
    isConnected: () => true,
    isConfigured: () => true,
    abortAll() {},
    async post(pathname, body) {
      if (failNext) {
        failNext = false;
        throw new Error('simulated api fail');
      }
      if (pathname === '/api/snapshot') {
        return {
          sessionId: mismatchNextSnap ? 'other-session' : body.sessionId,
          modelName: 'Gemini 4 Neon',
          usedTokens: 50000,
          effectiveLimit: 128000,
          maxContextTokens: 256000,
          usagePercent: 39,
          compaction: { inProgress: false, lastError: { at: Date.now(), code: 'ERR', message: 'auto err' } },
        };
      }
      return { defaultCustomLimit: body.defaultCustomLimit ?? null, compactPrompt: body.compactPrompt ?? '' };
    },
  };

  const sharedState = {
    autoCompactEnabled: true,
    autoCompactWhileRunning: 'resume',
    compactPrompt: '',
    defaultCustomLimit: 128000,
    modelLimits: [{ model: 'Gemini 4 Neon', limit: 200000 }],
    sessionLimits: new Map([['sess-a', 128000]]),
    quotaState: null,
    fallbackSessionId: '',
  };
  const addons = createAddonRegistry({ api, onChange() {} });
  addons.applyPersistedSettings({
    customButtons: [{ id: 'cmd1', label: 'Cmd1', command: '/do', description: 'desc', enabled: true }],
  });
  let rtClicked = false;
  addons.register({ id: 'rt1', label: 'RT1', onClick: () => { rtClicked = true; } });
  addons.statusbarService.registerItem({ pluginId: 'p', id: 'd1', label: 'D1', align: 'right' });

  const ctrl = createBarController({
    api,
    i18n,
    addons,
    barView,
    uiSchemas: createDeclarativeUiSchemas({ i18n }),
    hostPort,
    sharedState,
    onSettingsChanged() {},
    onBurstRequested() {},
  });

  try {
    // Descendant cascade walk: single & ambiguous
    const convView = new El('div', doc);
    convView.setAttribute('data-testid', 'conversation-view');
    const childCarrier = new El('div', doc);
    childCarrier.setAttribute('data-cascade-id', 'sess-a');
    convView.appendChild(childCarrier);
    ctrl.setTargetView(convView);
    await flush();

    // Click persisted custom command button (success + fail) and runtime button
    const addonBtns = barView.barEl
      .querySelectorAll('button')
      .filter((b) => b !== barView.ctxBtn && b !== barView.settingsBtn && b !== barView.compactBtn);
    for (const b of addonBtns) b.click();
    await flush();
    assert.equal(rtClicked, true);
    failNext = true;
    const persistedBtn = addonBtns.find((b) => b.textContent.includes('Cmd1'));
    if (persistedBtn) persistedBtn.click();
    await flush();

    // Ambiguous second carrier clears sessionId
    const childCarrier2 = new El('div', doc);
    childCarrier2.setAttribute('data-cascade-id', 'sess-b');
    convView.appendChild(childCarrier2);
    ctrl.setTargetView(new El('div', doc));
    ctrl.setTargetView(convView);
    await flush();
    convView.removeChild(childCarrier2);

    // Switch back to sess-a, test snapshot mismatch guard & session switch
    mismatchNextSnap = true;
    ctrl.setTargetView(new El('div', doc));
    ctrl.setTargetView(convView);
    await flush();
    mismatchNextSnap = false;
    await ctrl.refreshSnapshot();

    // Context popup preset change, masked-by-session feedback, API error, open-global-limits, open-settings
    ctrl.openContextPopup(barView.ctxBtn);
    popupObj.opts.onChange({ field: 'preset', value: '200000' });
    popupObj.opts.onChange({ field: 'scope', value: 'default' });
    popupObj.opts.onChange({ field: 'customLimit', value: '200000' });
    popupObj.opts.onAction({ actionId: 'apply-limit' });
    await flush();
    failNext = true;
    popupObj.opts.onAction({ actionId: 'apply-limit' });
    await flush();
    popupObj.opts.onAction({ actionId: 'open-settings' });

    // Standalone Global Limit modal: all field changes, invalid inputs, API errors
    ctrl.openGlobalLimits();
    ctrl.openGlobalLimits(); // already open -> update in place
    modalObj.opts.onChange({ field: 'defaultPreset', value: '128000' });
    modalObj.opts.onChange({ field: 'defaultLimitInput', value: 'bad' });
    modalObj.opts.onAction({ actionId: 'save-default-limit' });
    modalObj.opts.onChange({ field: 'defaultLimitInput', value: '200000' });
    failNext = true;
    modalObj.opts.onAction({ actionId: 'save-default-limit' });
    await flush();
    modalObj.opts.onAction({ actionId: 'use-current-model' });
    modalObj.opts.onChange({ field: 'modelNameInput', value: '' });
    modalObj.opts.onAction({ actionId: 'save-model-limit' });
    modalObj.opts.onChange({ field: 'modelNameInput', value: 'Gemini 4 Neon' });
    modalObj.opts.onChange({ field: 'modelLimitInput', value: '100' });
    modalObj.opts.onAction({ actionId: 'save-model-limit' });
    modalObj.opts.onChange({ field: 'modelPreset', value: '256000' });
    failNext = true;
    modalObj.opts.onAction({ actionId: 'save-model-limit' });
    await flush();
    modalObj.opts.onAction({ actionId: 'edit-model-limit', payload: { model: 'Gemini 4 Neon', limit: 200000 } });
    failNext = true;
    modalObj.opts.onAction({ actionId: 'clear-session-limit' });
    await flush();

    // Settings subview global-limits onChange forwarding + clear-session-limit with no active session
    settingsObj.spec.onAction({ actionId: 'open-global-limits' });
    settingsObj.spec.onChange({ field: 'defaultPreset', value: '256000' });
    ctrl.setTargetView(new El('div', doc));
    settingsObj.spec.onAction({ actionId: 'clear-session-limit' });
    await flush();

    // Session switch from sess-a -> sess-b covers sessionChanged reset path
    const viewA = new El('div', doc);
    viewA.setAttribute('data-cascade-id', 'sess-a');
    const viewB = new El('div', doc);
    viewB.setAttribute('data-cascade-id', 'sess-b');
    ctrl.setTargetView(viewA);
    await flush();
    ctrl.setTargetView(viewB);
    await flush();

    // Settings error paths (toggleAddon, removeAddon runtime + persisted error, toggleAutoCompact error, autoCompactWhileRunning error)
    ctrl.openSettings();
    failNext = true;
    settingsObj.spec.onAction({ actionId: 'toggle-addon', payload: { id: 'cmd1', enabled: false, runtime: false } });
    await flush();
    settingsObj.spec.onAction({ actionId: 'remove-addon', payload: { id: 'rt1', runtime: true } });
    failNext = true;
    settingsObj.spec.onAction({ actionId: 'remove-addon', payload: { id: 'cmd1', runtime: false } });
    await flush();
    failNext = true;
    settingsObj.spec.onChange({ field: 'autoCompact', value: false });
    await flush();
    failNext = true;
    settingsObj.spec.onChange({ field: 'autoCompactWhileRunning', value: 'defer' });
    await flush();

    // Remote-web controller without getRemoteBridgeState + unreachable snapshot error
    const remoteCtrl = createBarController({
      api: {
        isConnected: () => false,
        isConfigured: () => true,
        abortAll() {},
        async post() {
          throw new Error('unreachable');
        },
      },
      i18n,
      addons,
      barView: createBarView({ doc, i18n }),
      uiSchemas: createDeclarativeUiSchemas({ i18n }),
      hostPort: { ...hostPort, surface: 'remote-web', capabilities: { hasRemoteHostBridge: true } },
      sharedState: { ...sharedState, fallbackSessionId: 'rem-1' },
      isRemoteWeb: true,
    });
    try {
      await remoteCtrl.refreshSnapshot();
      remoteCtrl.openSettings();
      remoteCtrl.render();
    } finally {
      remoteCtrl.destroy();
    }
  } finally {
    ctrl.destroy();
  }
});

test('COV-BOOTSTRAP: startAddonStatusbar DOM resolution, events, commands, MutationObserver & startStandbyStatusbar', async () => {
  const { doc, El } = createMockDom();
  const slotEl = new El('div', doc);
  const pane = new El('div', doc);
  const conv = new El('div', doc);
  conv.setAttribute('data-testid', 'conversation-view');
  const carrier = new El('div', doc);
  carrier.setAttribute('data-cascade-id', 'sess-boot');
  conv.appendChild(carrier);
  const box = new El('div', doc);
  box.setAttribute('data-testid', 'agent-input-box');
  pane.appendChild(conv);
  pane.appendChild(box);
  doc.body.appendChild(pane);
  doc.activeElement = carrier;

  const registeredCommands = new Map();
  let bridgeChangeCb = null;
  let settingsBridgeCb = null;
  const hostPort = {
    pluginId: 'antigravity-statusbar',
    surface: 'desktop',
    slotId: 'root',
    capabilities: { hasLocalLoopback: true, hasRemoteHostBridge: false },
    theme: { getTokenCss: () => ':root { --x: 1; }' },
    hostI18n: { getLocale: () => 'en-US', onDidChange: (cb) => { cb('ko-KR'); return () => {}; } },
    events: { on: (ev, cb) => { if (ev === 'host:remote-bridge-changed') bridgeChangeCb = cb; return () => {}; } },
    services: { provide: () => () => {} },
    mountSlot: () => slotEl,
    unmountSlot() {},
    injectStyle() {},
    removeStyle() {},
    onDispose() {},
    registerCommand(id, spec) {
      registeredCommands.set(id, spec);
      return () => {};
    },
    getSettings: () => ({ status: 'ok', data: { mode: 'active', baseUrl: 'http://127.0.0.1:19999', token: 't'.repeat(24) } }),
    onSettingsChange: (cb) => { settingsBridgeCb = cb; return () => {}; },
  };

  let observerCb = null;
  const OrigMO = globalThis.MutationObserver;
  globalThis.MutationObserver = class MockMO {
    constructor(cb) {
      observerCb = cb;
    }
    observe() {}
    disconnect() {}
  };

  try {
    const i18n = createInlineI18n('ko');
    const api = createSidecarApiClient({
      baseUrl: 'http://127.0.0.1:19999',
      token: 't'.repeat(24),
      netFetchImpl: async () => ({ ok: true, status: 200, bodyText: JSON.stringify({ sessions: [{ sessionId: 'sess-boot' }], available: false, groups: [] }) }),
    });
    const addons = createAddonRegistry({ api, onChange() {} });
    const win = {
      addEventListener() {},
      removeEventListener() {},
      location: { reload() {} },
    };

    const rt = startAddonStatusbar({
      hostPort,
      api,
      i18n,
      addons,
      createBarViewFn: createBarView,
      createDeclarativeUiSchemasFn: createDeclarativeUiSchemas,
      createBarControllerFn: createBarController,
      doc,
      win,
      cssText: '.x{}',
    });
    try {
      await flush();

      // Pointerdown & focusin & MutationObserver & Tier-1 commands & standby settingsBridge
      doc.dispatchEvent({ type: 'pointerdown', target: box });
      doc.dispatchEvent({ type: 'pointerdown', target: carrier });
      // Hidden preferred box resets preferredBoxEl; hidden-only box falls back cleanly
      box.offsetParent = null;
      rt.mountToActiveBox();
      box.offsetParent = {};
      doc.dispatchEvent({ type: 'focusin', target: box });
      doc.dispatchEvent({ type: 'visibilitychange' });
      if (observerCb) {
        observerCb([{ type: 'childList', target: pane, addedNodes: [slotEl], removedNodes: [] }]);
        observerCb([{ type: 'childList', target: slotEl, addedNodes: [], removedNodes: [] }]);
        observerCb([{ type: 'attributes', attributeName: 'data-cascade-id', target: carrier, addedNodes: [], removedNodes: [] }]);
        observerCb([{ type: 'childList', target: pane, addedNodes: [carrier], removedNodes: [] }]);
      }
      // Ambiguous second carrier inside conv -> null descendant carrier fallback
      const carrier2 = new El('div', doc);
      carrier2.setAttribute('data-cascade-id', 'sess-other');
      conv.appendChild(carrier2);
      rt.mountToActiveBox();
      conv.removeChild(carrier2);
      for (const cmd of registeredCommands.values()) {
        cmd.run();
      }
      if (settingsBridgeCb) {
        settingsBridgeCb({ status: 'ok', data: { mode: 'standby' } });
      }
    } finally {
      rt.dispose();
    }

    // Remote-web handleRemoteBridgeChanged branches (connected without config, then disconnected)
    const remoteRt = startAddonStatusbar({
      hostPort: {
        ...hostPort,
        surface: 'remote-web',
        capabilities: { hasLocalLoopback: false, hasRemoteHostBridge: false },
        getSettings: () => ({ status: 'ok', data: { mode: 'standby' } }),
      },
      api: createSidecarApiClient({ netFetchImpl: async () => ({ ok: true, status: 200, bodyText: '{}' }) }),
      i18n: createInlineI18n('ko'),
      addons: createAddonRegistry({ api, onChange() {} }),
      createBarViewFn: createBarView,
      createDeclarativeUiSchemasFn: createDeclarativeUiSchemas,
      createBarControllerFn: createBarController,
      doc,
      win,
      cssText: '.r{}',
    });
    try {
      assert.equal(typeof bridgeChangeCb, 'function');
      bridgeChangeCb({ connected: true, baseUrl: 'http://127.0.0.1:19999' });
      bridgeChangeCb({ connected: false });
    } finally {
      remoteRt.dispose();
    }

    // startStandbyStatusbar: remote-web no-op + desktop full lifecycle
    const remoteStandby = startStandbyStatusbar({
      hostPort: { ...hostPort, surface: 'remote-web' },
      i18n: createInlineI18n('ko'),
      doc,
      win,
    });
    assert.equal(remoteStandby.mountIfFound(), false);
    remoteStandby.dispose();

    let reloaded = false;
    let standbyI18nCb = null;
    const desktopStandby = startStandbyStatusbar({
      hostPort: {
        ...hostPort,
        slotId: '',
        hostI18n: {
          getLocale: () => 'en-US',
          onDidChange: (cb) => {
            standbyI18nCb = cb;
            return () => {};
          },
        },
      },
      i18n: createInlineI18n('ko'),
      doc,
      win: { location: { reload() { reloaded = true; } } },
      cssText: '.s{}',
    });
    assert.equal(desktopStandby.mountIfFound(), true);
    standbyI18nCb?.('ko-KR');
    standbyI18nCb?.('en-US');
    standbyI18nCb?.('fr-FR');
    const reloadBtn = slotEl.querySelector('.agy-inline-btn');
    reloadBtn?.click();
    assert.equal(reloaded, true);
    slotEl.isConnected = false;
    observerCb?.([]);
    desktopStandby.dispose();
  } finally {
    globalThis.MutationObserver = OrigMO;
  }
});

test('COV-UI-APP: src/ui/app.js compaction, error, empty-sessions, burst, and visibilitychange branches', async () => {
  const { doc, El } = createMockDom();
  const ids = [
    'app',
    'panel-title',
    'conn-badge',
    'btn-locale',
    'lbl-session',
    'session-select',
    'session-mode-badge',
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
  for (const id of ids) {
    const el = new El(id.includes('select') ? 'select' : id.includes('input') ? 'input' : 'div', doc);
    el.setAttribute('id', id);
    doc.body.appendChild(el);
  }
  const scopeSel = doc.getElementById('limit-scope-select');
  const optSess = new El('option', doc);
  optSess.value = 'session';
  const optDef = new El('option', doc);
  optDef.value = 'default';
  scopeSel.appendChild(optSess);
  scopeSel.appendChild(optDef);
  scopeSel.value = 'session';

  let sessionsResp = { sessions: [{ sessionId: 's1', title: 'S1' }] };
  let snapResp = {
    sessionId: 's1',
    usedTokens: 10000,
    effectiveLimit: 100000,
    usagePercent: 10,
    compaction: { inProgress: true, status: 'running' },
  };
  let failList = false;
  let failSnap = false;
  let failQuota = false;
  let failUpdate = false;
  let compactErr = null;
  let quotaCalls = 0;

  const bridge = {
    async getSettings() {
      throw new Error('settings err');
    },
    async listSessions() {
      if (failList) throw new Error('list err');
      return sessionsResp;
    },
    async getSessionSnapshot() {
      if (failSnap) throw new Error('snap err');
      return snapResp;
    },
    async getQuotaSummary() {
      quotaCalls += 1;
      if (failQuota) throw new Error('quota err');
      return { available: true, stale: true, groups: [{ label: 'G', buckets: [{ window: '5h', remainingPercent: 50, resetTime: '' }] }] };
    },
    async updateSettings() {
      if (failUpdate) throw new Error('upd err');
      return { defaultCustomLimit: 200000 };
    },
    async requestCompaction() {
      if (compactErr) throw compactErr;
      return { accepted: true };
    },
  };

  const app = createStatusbarApp({ doc, win: { addEventListener() {} }, bridge });
  try {
    await app.start();

    // Completed compaction banner + burst completion
    app.state.burstUntil = Date.now() + 30_000;
    await app.refreshSnapshot('s1');
    snapResp = { sessionId: 's1', usedTokens: 5000, effectiveLimit: 100000, usagePercent: 5, compaction: { inProgress: false, status: 'completed' } };
    await app.refreshSnapshot('s1');
    assert.equal(app.state.burstUntil, 0);

    // Mismatched sessionId ignored + snapshot error -> Offline
    snapResp = { sessionId: 'wrong-id' };
    await app.refreshSnapshot('s1');
    failSnap = true;
    await app.refreshSnapshot('s1');
    assert.equal(app.state.connected, false);
    failSnap = false;
    snapResp = { sessionId: 's1', usedTokens: 5000, effectiveLimit: 100000, usagePercent: 5, compaction: { inProgress: false, status: 'idle' } };

    // Manual pinned session removed -> reverts to auto; empty sessions clears state; list error -> Offline
    app.state.selectionMode = 'manual';
    app.state.selectedSessionId = 'gone-session';
    await app.refreshSessions();
    assert.equal(app.state.selectionMode, 'auto');
    sessionsResp = { sessions: [] };
    await app.refreshSessions();
    assert.equal(app.state.selectedSessionId, null);
    failList = true;
    await app.refreshSessions();
    assert.equal(app.state.connected, false);
    failList = false;
    sessionsResp = { sessions: [{ sessionId: 's1', title: 'S1' }] };
    await app.refreshSessions();

    // Quota error non-fatal
    failQuota = true;
    await app.refreshQuota();
    failQuota = false;

    // UI interactions: detail toggle, locale fail fallback, preset/input sync, invalid limit, default save, compact success & error
    doc.getElementById('btn-context-detail').click();
    failUpdate = true;
    doc.getElementById('btn-locale').click();
    await flush();
    failUpdate = false;

    const presetSel = doc.getElementById('limit-preset-select');
    const customIn = doc.getElementById('limit-custom-input');
    presetSel.value = '128000';
    presetSel.dispatchEvent('change');
    assert.equal(customIn.value, '128000');
    customIn.dispatchEvent('input');

    customIn.validity.badInput = true;
    doc.getElementById('btn-apply-limit').click();
    await flush();
    customIn.validity.badInput = false;
    customIn.value = 'abc';
    doc.getElementById('btn-apply-limit').click();
    await flush();

    doc.getElementById('limit-scope-select').value = 'default';
    customIn.value = '200000';
    doc.getElementById('btn-apply-limit').click();
    await flush();

    // Compact success + error
    doc.getElementById('btn-compact').click();
    await flush();
    compactErr = Object.assign(new Error('busy'), { code: 'COMPACTION_IN_PROGRESS' });
    doc.getElementById('btn-compact').click();
    await flush();

    // Visibility hidden -> visible triggers refreshSessions & refreshQuota
    const prevQuota = quotaCalls;
    doc.hidden = true;
    doc.dispatchEvent({ type: 'visibilitychange' });
    doc.hidden = false;
    doc.dispatchEvent({ type: 'visibilitychange' });
    await flush();
    assert.ok(quotaCalls > prevQuota);
  } finally {
    app.dispose();
  }
});
