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
import { createSurfaceViews } from '../../src/adapters/antigravity/addon/surface-views.mjs';
import { createStatusbarApp } from '../../src/ui/app.js';
import { createHostBridgeClient } from '../../src/ui/bridge/host-bridge.mjs';
import { formatResetTime, formatTokenCount, getStrings } from '../../src/ui/i18n.mjs';
import { veridgerKind } from '@jaeseongs95/veridger-test-adapter/veridger-sdk.js';

veridgerKind('UNIT');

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
    _syncFromString(v) {
      this._set = new Set(String(v || '').split(/\s+/).filter(Boolean));
    }
    _toString() {
      return Array.from(this._set).join(' ');
    }
    add(...cls) {
      for (const c of cls) this._set.add(c);
    }
    remove(...cls) {
      for (const c of cls) this._set.delete(c);
    }
    toggle(c, force) {
      const next = force === undefined ? !this._set.has(c) : Boolean(force);
      if (next) this._set.add(c);
      else this._set.delete(c);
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
      this.classList = new MockClassList(this);
      this._text = '';
      this.value = '';
      this.disabled = false;
      this.offsetParent = {};
      this.isConnected = true;
      this.listeners = new Map();
      this.validity = { badInput: false };
    }
    get textContent() {
      return this.childNodes.length === 0
        ? this._text
        : this.childNodes.map((c) => c.textContent).join('');
    }
    set textContent(v) {
      this.childNodes = [];
      this._text = String(v ?? '');
    }
    get className() {
      return this.classList._toString();
    }
    set className(v) {
      this.classList._syncFromString(v);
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
      this.dispatchEvent({ type: 'click', target: this, isTrusted: true, preventDefault() {}, stopPropagation() {} });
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
        hasStructuredDiagnostics: true,
      },
    },
    security: {
      redactText: (s) => String(s),
      sanitizeError: (e) => ({ code: e?.code || 'ERR_UNKNOWN', reason: e?.code || 'ERR_UNKNOWN', safeSummary: 'sanitized' }),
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
  assert.equal(adapted.capabilities.hasStructuredDiagnostics, true);
  assert.equal(typeof adapted.sanitizeError, 'function');
  assert.equal(adapted.sanitizeError({ code: 'ERR_TEST' }).code, 'ERR_TEST');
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
  await assert.rejects(() => noNetApi.post('/api/x', {}), (e) => e.code === 'ERR_NET_UNAVAILABLE');
  assert.throws(() => noNetApi.configure({ baseUrl: 'http://127.0.0.1:8080', authMode: 'broker' }), /ERR_BROKER_NET_FETCH_REQUIRED/);
  assert.equal(noNetApi.clearConnection(), true);

  // postViaNetBroker pre-aborted, post-aborted, invalid JSON, 500 error, diagnostic propagation, and broker tokenless mode
  let brokerMode = 'ok';
  const brokerSeenHeaders = [];
  const brokerClient = createSidecarApiClient({
    baseUrl: 'http://127.0.0.1:8080',
    authMode: 'broker',
    netFetchImpl: async (_url, init) => {
      brokerSeenHeaders.push(init?.headers || {});
      if (brokerMode === 'badjson') return { ok: true, status: 200, bodyText: '{bad' };
      if (brokerMode === 'err500') {
        return {
          ok: false,
          status: 500,
          bodyText: '{"error":{"code":"BOOM","message":"boom"}}',
          diagnostic: { code: 'ERR_INTERNAL', category: 'internal', httpStatus: 500, retryable: false, safeSummary: 'Internal error.' },
        };
      }
      return { ok: true, status: 200, bodyText: '{}' };
    },
  });
  assert.equal(brokerClient.isConfigured(), true);
  const preAborted = new AbortController();
  preAborted.abort();
  await assert.rejects(() => brokerClient.post('/api/x', {}, preAborted.signal), (e) => e.name === 'AbortError');
  brokerMode = 'badjson';
  await assert.rejects(
    () => brokerClient.post('/api/x', {}),
    (err) => err?.code === 'ERR_INVALID_JSON_RESPONSE',
  );
  assert.equal(Object.hasOwn(brokerSeenHeaders[0], 'x-statusbar-token'), false);
  brokerMode = 'err500';
  await assert.rejects(
    () => brokerClient.post('/api/x', {}),
    (e) => e.status === 500 && e.code === 'BOOM' && e.diagnostic?.code === 'ERR_INTERNAL',
  );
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
  const rtHandle = reg.register({ id: 'rt1', label: 'RT1', title: 'T', description: 'D', order: 5, source: 'ext', onClick() {} });
  assert.ok(rtHandle && typeof rtHandle.ownerToken === 'symbol');
  assert.equal('publicApi' in reg, false, 'Registry must not expose unauthenticated publicApi');
  assert.throws(() => reg.statusbarService.registerItem(null), /ERR_INVALID_STATUS_ITEM_SPEC/);
  assert.throws(() => reg.statusbarService.registerItem({ pluginId: '', id: '' }), /ERR_INVALID_STATUS_ITEM_ID/);
  const d1 = reg.statusbarService.registerItem({ pluginId: 'b-plug', id: 'i1', label: 'B1', priority: 10, align: 'left', badge: 2 });
  const d2 = reg.statusbarService.registerItem({ pluginId: 'a-plug', id: 'i2', label: 'A2', priority: 10, align: 'right' });
  const d3 = reg.statusbarService.registerItem({ pluginId: 'a-plug', id: 'i1', label: 'A1', priority: 10, align: 'right' });
  assert.equal(reg.statusbarService.updateItem('a-plug', 'i1', { label: 'NoToken' }), false);
  assert.equal(reg.statusbarService.updateItem('a-plug', 'i1', { label: 'A1+', icon: '*', tooltip: 'tip', badge: null, priority: 5 }, d3.ownerToken), true);
  assert.equal(reg.statusbarService.updateItem('missing', 'x', {}, Symbol('x')), false);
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
  const tr = i18n.t();
  const barView = createBarView({ doc, i18n });
  const fillEl = barView.barEl.querySelector('.agy-inline-bar-fill');
  const badgeEl = barView.barEl.querySelector('.agy-inline-badge');
  const findNode = (node, id) => {
    if (!node || typeof node !== 'object') return null;
    if (node.id === id) return node;
    for (const ch of node.children || []) {
      const hit = findNode(ch, id);
      if (hit) return hit;
    }
    return null;
  };

  // Exercise & assert ALL bar-view badge precedence branches, bar fill classes, cache %, and compact button hiding
  const badgeCases = [
    {
      snap: { usedTokens: 95000, effectiveLimit: 100000, usagePercent: 95, autoResumePending: true, cache: { hitRatePercent: 55 } },
      expectedBadge: tr.autoResuming,
      expectedFillClass: 'danger',
      expectedCache: `${tr.cache} 55%`,
      expectCompactHidden: true,
    },
    {
      snap: { usedTokens: 80000, effectiveLimit: 100000, usagePercent: 80, autoCompactTriggered: true },
      expectedBadge: tr.autoCompacting,
      expectedFillClass: 'warn',
      expectedCache: `${tr.cache} --`,
      expectCompactHidden: true,
    },
    {
      snap: { usedTokens: 76000, effectiveLimit: 100000, usagePercent: 76, compaction: { inProgress: true } },
      expectedBadge: tr.compactingBadge,
      expectedFillClass: 'warn',
      expectedCache: `${tr.cache} --`,
      expectCompactHidden: true,
    },
    {
      snap: { usedTokens: 76000, effectiveLimit: 100000, usagePercent: 76, autoCompactDeferred: true },
      expectedBadge: tr.autoCompactDeferred,
      expectedFillClass: 'warn',
      expectedCache: `${tr.cache} --`,
      expectCompactHidden: false,
    },
    {
      snap: { usedTokens: 100000, effectiveLimit: 100000, usagePercent: 100, exceededSoftLimit: true },
      expectedBadge: tr.softLimit,
      expectedFillClass: 'danger',
      expectedCache: `${tr.cache} --`,
      expectCompactHidden: false,
    },
  ];
  for (const tc of badgeCases) {
    barView.renderSnapshot({ snap: tc.snap, connected: true, configured: true, hasSession: true });
    assert.equal(badgeEl.style.display, '', `Expected visible badge for ${tc.expectedBadge}`);
    assert.equal(badgeEl.textContent, tc.expectedBadge);
    assert.equal(fillEl.classList.contains(tc.expectedFillClass), true);
    assert.equal(barView.barEl.querySelectorAll('.agy-inline-metric')[0].textContent, tc.expectedCache);
    assert.equal(barView.compactBtn.style.display, tc.expectCompactHidden ? 'none' : '');
  }

  // Quota model matching (Claude 3P over Other) & 5h earliest-reset tie-breaker
  const expectedEarlierHHMM = i18n.formatLocalTimeHHMM('2026-11-30T14:00:00Z');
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
  assert.equal(barView.quota5hEl.textContent, `${tr.quota5h} 50% (${expectedEarlierHHMM})`);
  assert.equal(barView.quotaEl.textContent, `${tr.quotaWeekly} 80%`);
  assert.equal(barView.quotaEl.style.display, '');
  assert.ok(barView.quota5hEl.title.includes('Claude 3P'));

  barView.renderQuota(
    { available: true, groups: [{ label: 'Unmatched', buckets: [{ window: '5h', remainingPercent: 70 }] }] },
    'UnknownModel',
  );
  assert.equal(barView.quota5hEl.textContent, `${tr.quota5h} 70%`);
  assert.equal(barView.quotaEl.style.display, 'none');

  // Full bar-controller modal, popup, settings, custom commands, and API error rollback coverage
  let popupObj = null;
  let modalObj = null;
  let settingsObj = null;
  let modalOpenCount = 0;
  const toasts = [];
  const hostPort = {
    surface: 'desktop',
    capabilities: { hasLocalLoopback: true, hasRemoteHostBridge: false },
    showToast(t) {
      toasts.push(t);
    },
    openPopup(opts) {
      popupObj = {
        opts,
        bodyEl: new El('div', doc),
        close() {
          popupObj = null;
          opts.onClose?.();
        },
      };
      return popupObj;
    },
    openModal(opts) {
      modalOpenCount += 1;
      modalObj = {
        opts,
        bodyEl: new El('div', doc),
        close() {
          modalObj = null;
          opts.onClose?.();
        },
      };
      return modalObj;
    },
    registerSettingsPage(spec) {
      const bodyEl = new El('div', doc);
      settingsObj = {
        spec,
        bodyEl,
        opened: false,
        open() {
          this.opened = true;
          if (typeof spec.render === 'function') spec.render(bodyEl, this);
          return this;
        },
        close() {
          this.opened = false;
          spec.onClose?.();
        },
      };
      return settingsObj;
    },
  };

  let failNext = false;
  let mismatchNextSnap = false;
  const apiCalls = [];
  const api = {
    isConnected: () => true,
    isConfigured: () => true,
    abortAll() {},
    async post(pathname, body) {
      apiCalls.push({ pathname, body });
      if (failNext) {
        failNext = false;
        throw new Error('simulated api fail');
      }
      if (pathname === '/api/snapshot') {
        return {
          sessionId: mismatchNextSnap ? 'other-session' : body.sessionId,
          modelName: 'Gemini 4 Neon',
          usedTokens: body.sessionId === 'sess-b' ? 88000 : 50000,
          effectiveLimit: 128000,
          maxContextTokens: 256000,
          usagePercent: body.sessionId === 'sess-b' ? 68.75 : 39,
          compaction: { inProgress: false, lastError: { at: Date.now(), code: 'ERR', message: 'auto err' } },
        };
      }
      return { defaultCustomLimit: body.defaultCustomLimit ?? null, compactPrompt: '' };
    },
  };

  const sharedState = {
    autoCompactEnabled: true,
    autoCompactWhileRunning: 'resume',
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
    surfaceViews: createSurfaceViews({ doc, i18n }),
    hostPort,
    sharedState,
    onSettingsChanged() {},
    onBurstRequested() {},
  });

  try {
    // Descendant cascade walk: single resolves sess-a and fetches snapshot + surfaces auto-compact lastError toast
    const convView = new El('div', doc);
    convView.setAttribute('data-testid', 'conversation-view');
    const childCarrier = new El('div', doc);
    childCarrier.setAttribute('data-cascade-id', 'sess-a');
    convView.appendChild(childCarrier);
    ctrl.setTargetView(convView);
    await flush();
    assert.ok(apiCalls.some((c) => c.pathname === '/api/snapshot' && c.body?.sessionId === 'sess-a'));
    assert.ok(barView.ctxBtn.textContent.includes('50.0K'));
    assert.ok(toasts.some((t) => t.variant === 'error' && t.message.includes('auto err')));

    // Click persisted custom command button (success + fail) and runtime button
    const addonBtns = barView.barEl
      .querySelectorAll('button')
      .filter((b) => b !== barView.ctxBtn && b !== barView.settingsBtn && b !== barView.compactBtn);
    for (const b of addonBtns) b.click();
    await flush();
    assert.equal(rtClicked, true);
    assert.ok(
      apiCalls.some((c) => c.pathname === '/api/command' && c.body?.sessionId === 'sess-a' && c.body?.command === '/do'),
      'Persisted addon click must dispatch POST /api/command',
    );
    const toastsBeforeCmdErr = toasts.length;
    failNext = true;
    const persistedBtn = addonBtns.find((b) => b.textContent.includes('Cmd1'));
    assert.ok(persistedBtn, 'Expected Cmd1 persisted addon button in statusbar');
    persistedBtn.click();
    await flush();
    assert.ok(
      toasts.slice(toastsBeforeCmdErr).some((t) => t.variant === 'error' && t.message.includes(`Cmd1: ${tr.cmdFail}`)),
      'Failed custom command must surface error toast with localized failure message',
    );

    // Ambiguous second carrier clears sessionId and issues zero /api/snapshot calls
    const snapCountBeforeAmbig = apiCalls.filter((c) => c.pathname === '/api/snapshot').length;
    const childCarrier2 = new El('div', doc);
    childCarrier2.setAttribute('data-cascade-id', 'sess-b');
    convView.appendChild(childCarrier2);
    ctrl.setTargetView(new El('div', doc));
    ctrl.setTargetView(convView);
    await flush();
    assert.equal(
      apiCalls.filter((c) => c.pathname === '/api/snapshot').length,
      snapCountBeforeAmbig,
      'Ambiguous multiple data-cascade-id descendants must fail closed without polling',
    );
    convView.removeChild(childCarrier2);

    // Switch back to sess-a, verify snapshot mismatch guard discards wrong sessionId
    mismatchNextSnap = true;
    ctrl.setTargetView(new El('div', doc));
    ctrl.setTargetView(convView);
    await flush();
    assert.equal(barView.ctxBtn.textContent.includes('50.0K'), false, 'Mismatched session snapshot must be discarded');
    mismatchNextSnap = false;
    await ctrl.refreshSnapshot();
    assert.ok(barView.ctxBtn.textContent.includes('50.0K'));

    // Context popup preset change, masked-by-session feedback, API error, open-settings
    const popHandle = ctrl.openContextPopup(barView.ctxBtn);
    assert.ok(popupObj && popHandle);
    popHandle.getElementById('ctx-preset-select').childNodes.find((b) => b.getAttribute('data-preset-value') === '200000').click();
    assert.equal(popHandle.getElementById('ctx-custom-input').value, '200000');
    popHandle.getElementById('ctx-scope-select').childNodes.find((b) => b.getAttribute('data-ag-segment-value') === 'default').click();
    const ctxInp = popHandle.getElementById('ctx-custom-input');
    ctxInp.value = '200000';
    ctxInp.dispatchEvent({ type: 'input', target: ctxInp });
    popHandle.getElementById('ctx-apply-btn').click();
    await flush();
    assert.ok(apiCalls.some((c) => c.pathname === '/api/settings/update' && c.body?.defaultCustomLimit === 200000));
    const popFb = popHandle.getElementById('ctx-feedback');
    assert.equal(popFb.hidden, false);
    assert.equal(
      popFb.textContent,
      i18n.formatTemplate(tr.appliedMaskedBySession, {
        val: i18n.formatTokens(200000),
        sessionVal: i18n.formatTokens(128000),
      }),
    );

    failNext = true;
    popHandle.getElementById('ctx-apply-btn').click();
    await flush();
    assert.equal(popFb.getAttribute('data-variant'), 'danger');
    assert.equal(popFb.textContent.includes('simulated api fail'), false, 'Unsanitized raw error text must not leak into UI feedback');
    assert.ok(popFb.textContent.includes(tr.genericError));
    popHandle.getElementById('ctx-open-settings-btn').click();
    assert.equal(popupObj, null, 'open-settings action must close context popup');
    assert.equal(settingsObj.opened, true, 'open-settings action must open unified settings page');

    // Standalone Global Limit modal: single-instance reuse, invalid input rejection, API errors
    const modalHandle = ctrl.openGlobalLimits();
    ctrl.openGlobalLimits(); // already open -> single instance
    assert.equal(modalOpenCount, 1);

    modalHandle.getElementById('gm-default-preset').childNodes.find((b) => b.getAttribute('data-preset-value') === '128000').click();
    assert.equal(modalHandle.getElementById('gm-default-input').value, '128000');
    const updatesBeforeBadDef = apiCalls.filter((c) => c.pathname === '/api/settings/update').length;
    const defInp = modalHandle.getElementById('gm-default-input');
    defInp.value = 'bad';
    defInp.dispatchEvent({ type: 'input', target: defInp });
    modalHandle.getElementById('gm-default-apply-btn').click();
    assert.equal(apiCalls.filter((c) => c.pathname === '/api/settings/update').length, updatesBeforeBadDef);
    const modalFb = modalHandle.getElementById('gm-feedback');
    assert.equal(modalFb.getAttribute('data-variant'), 'danger');

    defInp.value = '200000';
    defInp.dispatchEvent({ type: 'input', target: defInp });
    failNext = true;
    modalHandle.getElementById('gm-default-apply-btn').click();
    await flush();
    assert.equal(modalFb.getAttribute('data-variant'), 'danger');
    assert.equal(modalFb.textContent.includes('simulated api fail'), false, 'Unsanitized raw error text must not leak into UI feedback');
    assert.ok(modalFb.textContent.includes(tr.genericError));

    modalHandle.getElementById('gm-use-current-model-btn').click();
    assert.equal(modalHandle.getElementById('gm-model-name-input').value, 'Gemini 4 Neon');

    const updatesBeforeBadModel = apiCalls.filter((c) => c.pathname === '/api/settings/update').length;
    const mNameInp = modalHandle.getElementById('gm-model-name-input');
    const mLimInp = modalHandle.getElementById('gm-model-limit-input');
    mNameInp.value = '';
    mNameInp.dispatchEvent({ type: 'input', target: mNameInp });
    modalHandle.getElementById('gm-model-save-btn').click();
    assert.equal(modalFb.getAttribute('data-variant'), 'danger');
    mNameInp.value = 'Gemini 4 Neon';
    mNameInp.dispatchEvent({ type: 'input', target: mNameInp });
    mLimInp.value = '100';
    mLimInp.dispatchEvent({ type: 'input', target: mLimInp });
    modalHandle.getElementById('gm-model-save-btn').click();
    assert.equal(apiCalls.filter((c) => c.pathname === '/api/settings/update').length, updatesBeforeBadModel);
    assert.equal(modalFb.getAttribute('data-variant'), 'danger');

    modalHandle.getElementById('gm-model-preset').childNodes.find((b) => b.getAttribute('data-preset-value') === '256000').click();
    assert.equal(mLimInp.value, '256000');
    failNext = true;
    modalHandle.getElementById('gm-model-save-btn').click();
    await flush();
    assert.equal(modalFb.getAttribute('data-variant'), 'danger');
    assert.equal(modalFb.textContent.includes('simulated api fail'), false, 'Unsanitized raw error text must not leak into UI feedback');
    assert.ok(modalFb.textContent.includes(tr.genericError));

    const editBtn = modalHandle.getElementById('gm-models-list').querySelectorAll('button').find((b) => b.textContent === tr.editBtn);
    assert.ok(editBtn);
    editBtn.click();
    assert.equal(mNameInp.value, 'Gemini 4 Neon');
    assert.equal(mLimInp.value, '200000');

    failNext = true;
    modalHandle.getElementById('gm-clear-session-btn').click();
    await flush();
    assert.equal(modalFb.getAttribute('data-variant'), 'danger');
    assert.equal(modalFb.textContent.includes('simulated api fail'), false, 'Unsanitized raw error text must not leak into UI feedback');
    assert.ok(modalFb.textContent.includes(tr.genericError));

    // Unified settings canvas inline global-limits controls + clear-session-limit with no active session
    const settingsHandle1 = ctrl.openSettings();
    settingsHandle1.getElementById('gm-default-preset').childNodes.find((b) => b.getAttribute('data-preset-value') === '256000').click();
    assert.equal(settingsHandle1.getElementById('gm-default-input').value, '256000');
    const updatesBeforeClearNoSess = apiCalls.filter((c) => c.pathname === '/api/settings/update').length;
    ctrl.setTargetView(new El('div', doc));
    settingsHandle1.getElementById('gm-clear-session-btn').click();
    await flush();
    assert.equal(apiCalls.filter((c) => c.pathname === '/api/settings/update').length, updatesBeforeClearNoSess);
    assert.equal(settingsHandle1.getElementById('set-feedback').getAttribute('data-variant'), 'danger');

    // Session switch from sess-a -> sess-b covers sessionChanged reset path and fetches sess-b
    const viewA = new El('div', doc);
    viewA.setAttribute('data-cascade-id', 'sess-a');
    const viewB = new El('div', doc);
    viewB.setAttribute('data-cascade-id', 'sess-b');
    ctrl.setTargetView(viewA);
    await flush();
    assert.ok(barView.ctxBtn.textContent.includes('50.0K'));
    ctrl.setTargetView(viewB);
    await flush();
    assert.ok(apiCalls.some((c) => c.pathname === '/api/snapshot' && c.body?.sessionId === 'sess-b'));
    assert.ok(barView.ctxBtn.textContent.includes('88.0K'));

    // Settings error rollbacks (toggleAddon, removeAddon runtime + persisted error, toggleAutoCompact error, autoCompactWhileRunning error)
    const settingsHandle2 = ctrl.openSettings();
    const setFb = settingsHandle2.getElementById('set-feedback');
    const addonButtons = settingsHandle2.getElementById('set-addons-list').querySelectorAll('button');
    failNext = true;
    addonButtons[0].click(); // toggle cmd1
    await flush();
    assert.equal(setFb.getAttribute('data-variant'), 'danger');

    assert.ok(addons.list().some((a) => a.id === 'rt1'));
    const rtDelBtn = settingsHandle2
      .getElementById('set-addons-list')
      .childNodes.find((r) => r.textContent.includes('RT1'))
      .querySelectorAll('button')
      .find((b) => b.textContent === tr.delBtn);
    rtDelBtn.click();
    assert.equal(addons.list().some((a) => a.id === 'rt1'), false, 'Runtime addon must be removed immediately');

    failNext = true;
    const cmdDelBtn = settingsHandle2
      .getElementById('set-addons-list')
      .childNodes.find((r) => r.textContent.includes('Cmd1'))
      .querySelectorAll('button')
      .find((b) => b.textContent === tr.delBtn);
    cmdDelBtn.click();
    await flush();
    assert.ok(addons.list().some((a) => a.id === 'cmd1'), 'Failed persisted removal must retain addon');
    assert.equal(setFb.getAttribute('data-variant'), 'danger');

    sharedState.autoCompactEnabled = true;
    failNext = true;
    settingsHandle2.getElementById('set-autocompact-toggle').click();
    await flush();
    assert.equal(sharedState.autoCompactEnabled, true, 'Failed autoCompact toggle must roll back');
    assert.equal(settingsHandle2.getElementById('set-autocompact-toggle').getAttribute('aria-checked'), 'true');
    assert.equal(setFb.getAttribute('data-variant'), 'danger');

    sharedState.autoCompactWhileRunning = 'resume';
    failNext = true;
    settingsHandle2
      .getElementById('set-autocompact-mode')
      .childNodes.find((b) => b.getAttribute('data-ag-segment-value') === 'defer')
      .click();
    await flush();
    assert.equal(sharedState.autoCompactWhileRunning, 'resume', 'Failed autoCompactWhileRunning change must roll back');
    assert.equal(
      settingsHandle2
        .getElementById('set-autocompact-mode')
        .childNodes.find((b) => b.getAttribute('data-ag-segment-value') === 'resume')
        .getAttribute('aria-pressed'),
      'true',
    );
    assert.equal(setFb.getAttribute('data-variant'), 'danger');

    // Remote-web controller without getRemoteBridgeState + unreachable snapshot error
    const remoteBarView = createBarView({ doc, i18n });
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
      barView: remoteBarView,
      surfaceViews: createSurfaceViews({ doc, i18n }),
      hostPort: { ...hostPort, surface: 'remote-web', capabilities: { hasRemoteHostBridge: true } },
      sharedState: { ...sharedState, fallbackSessionId: 'rem-1' },
      isRemoteWeb: true,
    });
    try {
      const remConvView = new El('div', doc);
      remConvView.setAttribute('data-testid', 'conversation-view');
      remConvView.setAttribute('data-cascade-id', 'remote-session');
      remoteCtrl.setTargetView(remConvView);
      await remoteCtrl.refreshSnapshot();
      const remSettings = remoteCtrl.openSettings();
      remoteCtrl.render();
      assert.equal(settingsObj.opened, true);
      assert.equal(remSettings.getElementById('set-remote-bridge-badge')?.textContent, tr.remoteBridgeBadgeStandby);
      assert.ok(remoteBarView.ctxBtn.textContent.includes('연결') || remoteBarView.ctxBtn.textContent.includes('재연결'));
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
  let mountSlotCalls = 0;
  let settingsOpenedCount = 0;
  let modalOpenedCount = 0;
  const hostPort = {
    pluginId: 'antigravity-statusbar',
    surface: 'desktop',
    slotId: 'root',
    capabilities: { hasLocalLoopback: true, hasRemoteHostBridge: false },
    theme: { getTokenCss: () => ':root { --x: 1; }' },
    hostI18n: { getLocale: () => 'en-US', onDidChange: (cb) => { cb('ko-KR'); return () => {}; } },
    events: { on: (ev, cb) => { if (ev === 'host:remote-bridge-changed') bridgeChangeCb = cb; return () => {}; } },
    services: { provide: () => () => {} },
    mountSlot() {
      mountSlotCalls += 1;
      return slotEl;
    },
    unmountSlot() {},
    injectStyle() {},
    removeStyle() {},
    onDispose() {},
    openModal() {
      modalOpenedCount += 1;
      return { update() {}, close() {} };
    },
    registerSettingsPage() {
      return {
        open() {
          settingsOpenedCount += 1;
          return this;
        },
        update() {},
        close() {},
      };
    },
    registerCommand(id, spec) {
      registeredCommands.set(id, spec);
      return () => {};
    },
    getSettings: () => ({ status: 'ok', data: { mode: 'active', baseUrl: 'http://127.0.0.1:19999', token: 't'.repeat(24) } }),
    onSettingsChange: (cb) => { settingsBridgeCb = cb; return () => {}; },
  };

  let observerCb = null;
  let observerDisconnectCount = 0;
  class MockMO {
    constructor(cb) {
      observerCb = cb;
    }
    observe() {}
    disconnect() {
      observerDisconnectCount += 1;
    }
  }

  const netCalls = [];
  const i18n = createInlineI18n('ko');
  const api = createSidecarApiClient({
    baseUrl: 'http://127.0.0.1:19999',
    token: 't'.repeat(24),
    netFetchImpl: async (url, init) => {
      const pathname = new URL(url).pathname;
      const body = init?.body ? JSON.parse(init.body) : {};
      netCalls.push({ pathname, body });
      if (pathname === '/api/snapshot') {
        return {
          ok: true,
          status: 200,
          bodyText: JSON.stringify({
            sessionId: body.sessionId,
            usedTokens: 12000,
            effectiveLimit: 128000,
            maxContextTokens: 256000,
            usagePercent: 9.4,
          }),
        };
      }
      return {
        ok: true,
        status: 200,
        bodyText: JSON.stringify({
          sessions: [{ sessionId: 'sess-boot' }],
          available: false,
          groups: [],
          accepted: true,
        }),
      };
    },
  });
  const addons = createAddonRegistry({ api, onChange() {} });
  const win = {
    MutationObserver: MockMO,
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
    createSurfaceViewsFn: createSurfaceViews,
    createBarControllerFn: createBarController,
    doc,
    win,
    cssText: '.x{}',
    pollConfig: { domDebounceMs: 10, normalPollMs: 60_000, quotaPollMs: 60_000 },
  });
  try {
    await flush();
    assert.ok(mountSlotCalls >= 1, 'Bootstrap must mount statusbar into host slot');
    assert.ok(slotEl.querySelector('.agy-inline-statusbar'), 'Mounted slot must contain statusbar DOM');
    assert.equal(i18n.getLocale(), 'ko', 'hostI18n.onDidChange("ko-KR") must sync locale to ko');

    // Pointerdown & focusin & hidden box fallback
    const mountsBeforePointer = mountSlotCalls;
    doc.dispatchEvent({ type: 'pointerdown', target: box });
    doc.dispatchEvent({ type: 'pointerdown', target: carrier });
    assert.ok(mountSlotCalls >= mountsBeforePointer);

    box.offsetParent = null;
    rt.mountToActiveBox();
    assert.ok(slotEl.querySelector('.agy-inline-statusbar'), 'Hidden-only box fallback must keep statusbar mounted');
    box.offsetParent = {};
    doc.dispatchEvent({ type: 'focusin', target: box });
    doc.dispatchEvent({ type: 'visibilitychange' });

    // MutationObserver ignores own mutations inside slotEl, but reacts to external data-cascade-id & childList
    assert.equal(typeof observerCb, 'function');
    const snapsBeforeOwnMut = netCalls.filter((c) => c.pathname === '/api/snapshot').length;
    observerCb([{ type: 'childList', target: pane, addedNodes: [slotEl], removedNodes: [] }]);
    observerCb([{ type: 'childList', target: slotEl, addedNodes: [], removedNodes: [] }]);
    await flush();
    assert.equal(
      netCalls.filter((c) => c.pathname === '/api/snapshot').length,
      snapsBeforeOwnMut,
      'Own statusbar mutations must NOT trigger extra snapshot polls',
    );

    observerCb([{ type: 'attributes', attributeName: 'data-cascade-id', target: carrier, addedNodes: [], removedNodes: [] }]);
    await flush();
    assert.ok(
      netCalls.filter((c) => c.pathname === '/api/snapshot').length > snapsBeforeOwnMut,
      'External data-cascade-id attribute mutation must trigger immediate snapshot refresh',
    );

    const snapsBeforeExternalChild = netCalls.filter((c) => c.pathname === '/api/snapshot').length;
    observerCb([{ type: 'childList', target: pane, addedNodes: [carrier], removedNodes: [] }]);
    await new Promise((r) => setTimeout(r, 30));
    assert.ok(
      netCalls.filter((c) => c.pathname === '/api/snapshot').length > snapsBeforeExternalChild,
      'External childList mutation must trigger debounced activity refresh',
    );

    // Ambiguous second carrier inside conv -> fails closed (does NOT poll sess-other)
    const carrier2 = new El('div', doc);
    carrier2.setAttribute('data-cascade-id', 'sess-other');
    conv.appendChild(carrier2);
    rt.mountToActiveBox();
    await flush();
    assert.equal(
      netCalls.some((c) => c.pathname === '/api/snapshot' && c.body?.sessionId === 'sess-other'),
      false,
      'Ambiguous second data-cascade-id descendant must not be polled',
    );
    conv.removeChild(carrier2);
    rt.mountToActiveBox();
    await flush();

    // All 5 Tier-1 commands must invoke their respective actions
    assert.deepEqual(
      Array.from(registeredCommands.keys()).sort(),
      ['check-updates', 'compact-now', 'open-global-limits', 'open-settings', 'refresh-quota'],
    );
    const quotaBeforeCmd = netCalls.filter((c) => c.pathname === '/api/quota' && c.body?.forceRefresh === true).length;
    const compactBeforeCmd = netCalls.filter((c) => c.pathname === '/api/compact').length;
    for (const cmd of registeredCommands.values()) {
      cmd.run();
    }
    await flush();
    assert.ok(settingsOpenedCount >= 1, 'open-settings command must open settings');
    assert.ok(modalOpenedCount >= 1, 'open-global-limits command must open global limits modal');
    assert.equal(
      netCalls.filter((c) => c.pathname === '/api/quota' && c.body?.forceRefresh === true).length,
      quotaBeforeCmd + 1,
      'refresh-quota command must send POST /api/quota { forceRefresh: true }',
    );
    assert.equal(
      netCalls.filter((c) => c.pathname === '/api/compact').length,
      compactBeforeCmd + 1,
      'compact-now command must dispatch POST /api/compact',
    );

    // Standby settingsBridge payload clears live Sidecar connection
    assert.equal(api.isConfigured(), true);
    assert.equal(typeof settingsBridgeCb, 'function');
    settingsBridgeCb({ status: 'ok', data: { mode: 'standby' } });
    assert.equal(api.isConfigured(), false, 'Standby settingsBridge update must clear Sidecar credentials');
  } finally {
    rt.dispose();
  }
  assert.ok(observerDisconnectCount >= 1, 'dispose() must disconnect MutationObserver');

  // Remote-web handleRemoteBridgeChanged branches (connected without config -> standby, then disconnected -> setup needed)
  const remoteSlotEl = new El('div', doc);
  const remoteI18n = createInlineI18n('ko');
  const remoteRt = startAddonStatusbar({
    hostPort: {
      ...hostPort,
      surface: 'remote-web',
      capabilities: { hasLocalLoopback: false, hasRemoteHostBridge: false },
      mountSlot: () => remoteSlotEl,
      getSettings: () => ({ status: 'ok', data: { mode: 'standby' } }),
    },
    api: createSidecarApiClient({ netFetchImpl: async () => ({ ok: true, status: 200, bodyText: '{}' }) }),
    i18n: remoteI18n,
    addons: createAddonRegistry({ api, onChange() {} }),
    createBarViewFn: createBarView,
    createSurfaceViewsFn: createSurfaceViews,
    createBarControllerFn: createBarController,
    doc,
    win,
    cssText: '.r{}',
  });
  try {
    assert.equal(typeof bridgeChangeCb, 'function');
    const remoteCtxBtn = remoteSlotEl.querySelector('.agy-inline-metric-btn');
    assert.ok(remoteCtxBtn);
    bridgeChangeCb({ connected: true, baseUrl: 'http://127.0.0.1:19999' });
    assert.equal(remoteCtxBtn.textContent, remoteI18n.t().standby);
    bridgeChangeCb({ connected: false });
    assert.equal(remoteCtxBtn.textContent, remoteI18n.t().remoteSetupNeeded);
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
  let standbyMountCalls = 0;
  const standbySlotEl = new El('div', doc);
  const standbyI18n = createInlineI18n('ko');
  const desktopStandby = startStandbyStatusbar({
    hostPort: {
      ...hostPort,
      slotId: '',
      mountSlot() {
        standbyMountCalls += 1;
        return standbySlotEl;
      },
      hostI18n: {
        getLocale: () => 'en-US',
        onDidChange: (cb) => {
          standbyI18nCb = cb;
          return () => {};
        },
      },
    },
    i18n: standbyI18n,
    doc,
    win: { MutationObserver: MockMO, location: { reload() { reloaded = true; } } },
    cssText: '.s{}',
  });
  assert.equal(desktopStandby.mountIfFound(), true);
  const standbyMsg = standbySlotEl.querySelector('.agy-inline-metric');
  const reloadBtn = standbySlotEl.querySelector('.agy-inline-btn');
  assert.equal(standbyI18n.getLocale(), 'en');
  standbyI18nCb?.('ko-KR');
  assert.equal(standbyI18n.getLocale(), 'ko');
  assert.equal(standbyMsg.textContent, standbyI18n.t().standby);
  assert.equal(reloadBtn.textContent, standbyI18n.t().reloadNow);
  standbyI18nCb?.('en-US');
  assert.equal(standbyI18n.getLocale(), 'en');
  assert.equal(standbyMsg.textContent, standbyI18n.t().standby);
  standbyI18nCb?.('fr-FR');
  assert.equal(standbyI18n.getLocale(), 'en', 'Unsupported locale must be ignored');
  reloadBtn?.click();
  assert.equal(reloaded, true);

  const mountsBeforeReconnect = standbyMountCalls;
  standbySlotEl.isConnected = false;
  observerCb?.([]);
  assert.equal(standbyMountCalls, mountsBeforeReconnect + 1, 'Disconnected standby slot must trigger remount via observer');
  desktopStandby.dispose();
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
  const updateCalls = [];
  let compactCalls = 0;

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
    async updateSettings(patch) {
      updateCalls.push(patch);
      if (failUpdate) throw new Error('upd err');
      return { defaultCustomLimit: 200000 };
    },
    async requestCompaction() {
      compactCalls += 1;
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
    assert.equal(app.state.snapshot.sessionId, 's1');
    assert.equal(app.state.snapshot.usedTokens, 5000);

    // Mismatched sessionId ignored (does NOT overwrite valid snapshot) + snapshot error -> Offline
    snapResp = { sessionId: 'wrong-id', usedTokens: 99999 };
    await app.refreshSnapshot('s1');
    assert.equal(app.state.snapshot.sessionId, 's1', 'Mismatched snapshot must not overwrite current session snapshot');
    assert.equal(app.state.snapshot.usedTokens, 5000);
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
    assert.equal(app.state.selectedSessionId, 's1');

    // Quota error non-fatal (keeps connected true)
    failQuota = true;
    await app.refreshQuota();
    assert.equal(app.state.connected, true);
    failQuota = false;

    // UI interactions: detail toggle, locale fail fallback, preset/input sync, invalid limit, default save, compact success & error
    const detailPanel = doc.getElementById('context-detail-panel');
    const detailBtn = doc.getElementById('btn-context-detail');
    detailPanel.classList.add('hidden');
    detailBtn.click();
    assert.equal(detailPanel.classList.contains('hidden'), false, 'Clicking detail button must unhide breakdown panel');
    assert.equal(detailBtn.getAttribute('aria-expanded'), 'true');

    const localeBefore = app.state.locale;
    failUpdate = true;
    doc.getElementById('btn-locale').click();
    await flush();
    assert.notEqual(app.state.locale, localeBefore, 'Locale UI toggle must still apply locally even if updateSettings fails');
    assert.equal(doc.getElementById('panel-title').textContent, getStrings(app.state.locale).title);
    failUpdate = false;

    const presetSel = doc.getElementById('limit-preset-select');
    const customIn = doc.getElementById('limit-custom-input');
    const limitFeedback = doc.getElementById('limit-feedback');
    presetSel.value = '128000';
    presetSel.dispatchEvent('change');
    assert.equal(customIn.value, '128000');
    customIn.dispatchEvent('input');

    const updatesBeforeInvalid = updateCalls.length;
    customIn.validity.badInput = true;
    doc.getElementById('btn-apply-limit').click();
    await flush();
    assert.equal(updateCalls.length, updatesBeforeInvalid, 'badInput must be rejected without calling updateSettings');
    assert.equal(limitFeedback.classList.contains('hidden'), false);
    assert.equal(limitFeedback.textContent, getStrings(app.state.locale).limitInvalid);

    customIn.validity.badInput = false;
    customIn.value = 'abc';
    doc.getElementById('btn-apply-limit').click();
    await flush();
    assert.equal(updateCalls.length, updatesBeforeInvalid, 'Non-numeric limit input must be rejected without calling updateSettings');
    assert.equal(limitFeedback.textContent, getStrings(app.state.locale).limitInvalid);

    doc.getElementById('limit-scope-select').value = 'default';
    customIn.value = '200000';
    doc.getElementById('btn-apply-limit').click();
    await flush();
    assert.deepEqual(updateCalls.at(-1), { defaultCustomLimit: 200000 });
    assert.equal(limitFeedback.textContent, getStrings(app.state.locale).limitSaved);

    // Compact success (enters burst polling + shows accepted status while running) + COMPACTION_IN_PROGRESS error
    const compactStatusEl = doc.getElementById('compact-status');
    snapResp = { sessionId: 's1', usedTokens: 5000, effectiveLimit: 100000, usagePercent: 5, compaction: { inProgress: true, status: 'running' } };
    doc.getElementById('btn-compact').click();
    await flush();
    assert.equal(compactCalls, 1);
    assert.ok(app.state.burstUntil > Date.now(), 'Accepted compaction must enter burst polling');
    assert.equal(compactStatusEl.classList.contains('hidden'), false);
    assert.equal(compactStatusEl.textContent, getStrings(app.state.locale).compactAccepted);

    snapResp = { sessionId: 's1', usedTokens: 5000, effectiveLimit: 100000, usagePercent: 5, compaction: { inProgress: false, status: 'idle' } };
    await app.refreshSnapshot('s1');
    compactErr = Object.assign(new Error('busy'), { code: 'COMPACTION_IN_PROGRESS' });
    doc.getElementById('btn-compact').click();
    await flush();
    assert.equal(compactCalls, 2);
    assert.equal(compactStatusEl.classList.contains('hidden'), false);
    assert.equal(compactStatusEl.textContent, getStrings(app.state.locale).compactInProgress);
    assert.equal(doc.getElementById('btn-compact').disabled, false);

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

test('TC-COV-V410-01: bootstrap handles settingsBridge error/missing via hp.sanitizeError, recovers EADDRINUSE/403 with max-2 forceRotate + cooldown, and clears timers on dispose', async () => {
  const { doc } = createMockDom();
  const box = doc.createElement('div');
  box.setAttribute('data-testid', 'agent-input-box');
  box.offsetParent = doc.body;
  doc.body.appendChild(box);

  let settingsSub = null;
  let currentSnap = {
    status: 'ok',
    data: { mode: 'active', baseUrl: 'http://127.0.0.1:54321', instanceId: 'sb-4100-11223344' },
  };
  let resolvedPort = 18910;
  let activeSidecarPort = 54321;
  const rotateCalls = [];
  const toasts = [];
  const slotContainer = doc.createElement('div');
  doc.body.appendChild(slotContainer);

  let failWith403 = true;
  const netFetch = async (url) => {
    const port = Number(new URL(url).port);
    if (failWith403 || port !== activeSidecarPort) {
      return { ok: false, status: 403, bodyText: JSON.stringify({ error: { code: 'FORBIDDEN_LEASE', message: 'lease mismatch' } }) };
    }
    return { ok: true, status: 200, bodyText: JSON.stringify({ locale: 'ko', autoCompact: true, customButtons: [], disabledRuntimeAddonIds: [] }) };
  };

  const hp = {
    surface: 'desktop',
    hostVersion: '5.0.0',
    pluginId: 'antigravity-statusbar',
    capabilities: { hasLocalLoopback: true, hasSettingsBridge: true, hasStructuredDiagnostics: true },
    mountSlot: () => slotContainer,
    unmountSlot: () => true,
    injectStyle: () => {},
    removeStyle: () => {},
    onDispose: () => {},
    showToast: (t) => toasts.push(t),
    sanitizeError: (err, opts) => {
      const raw = err?.diagnostic?.code || err?.code || err?.reason || opts?.fallbackCode || 'ERR_UNKNOWN';
      const code = /^[A-Z][A-Z0-9_]{1,63}$/.test(raw) ? raw : opts?.fallbackCode || 'ERR_UNKNOWN';
      return { code, reason: code, safeSummary: `Safe(${code})` };
    },
    netFetch,
    resolvePort: async () => ({ ok: true, origin: `http://127.0.0.1:${resolvedPort}`, port: resolvedPort }),
    allocatePort: async (_target, opts) => {
      rotateCalls.push({ at: Date.now(), opts });
      resolvedPort += 1;
      // 1st rotate still fails (double EADDRINUSE); 2nd rotate succeeds
      if (rotateCalls.length === 2) {
        activeSidecarPort = resolvedPort;
        failWith403 = false;
        currentSnap = {
          status: 'ok',
          data: { mode: 'active', baseUrl: `http://127.0.0.1:${resolvedPort}`, instanceId: 'sb-4100-11223344' },
        };
      }
      return { ok: true, origin: `http://127.0.0.1:${resolvedPort}`, port: resolvedPort };
    },
    getSettings: () => currentSnap,
    onSettingsChange: (cb) => {
      settingsSub = cb;
      return () => { settingsSub = null; };
    },
  };

  const api = createSidecarApiClient({ netFetchImpl: netFetch, fetchImpl: null });
  const i18n = createInlineI18n('ko');
  const addons = createAddonRegistry({ api, onChange() {} });
  const app = startAddonStatusbar({
    hostPort: hp,
    api,
    i18n,
    addons,
    createBarViewFn: createBarView,
    createSurfaceViewsFn: createSurfaceViews,
    createBarControllerFn: createBarController,
    doc,
    win: {},
    cssText: '',
    pollConfig: {
      normalPollMs: 60_000,
      quotaPollMs: 60_000,
      leaseRebindWaitMs: 30,
      leaseRotateCooldownMs: 80,
    },
  });

  try {
    // Wait for 1st rotate + 30ms rebind wait + >=80ms cooldown + 2nd rotate + 30ms rebind wait
    await new Promise((r) => setTimeout(r, 260));
    assert.equal(rotateCalls.length, 2, 'Should perform up to 2 forceRotate attempts to recover double EADDRINUSE');
    assert.deepEqual(rotateCalls[0].opts, { forceRotate: true });
    assert.deepEqual(rotateCalls[1].opts, { forceRotate: true });
    assert.ok(
      rotateCalls[1].at - rotateCalls[0].at >= 65,
      `2nd forceRotate must respect cooldown backoff (gap=${rotateCalls[1].at - rotateCalls[0].at}ms)`,
    );
    assert.equal(api.getBaseUrl(), `http://127.0.0.1:${activeSidecarPort}`);
    assert.equal(api.isConnected(), true);

    // Trigger settingsBridge status='error' with secret-laden raw text -> MUST sanitize and render error on statusbar (no silent return)
    settingsSub({
      status: 'error',
      reason: 'ERR_SETTINGS_PLAINTEXT_SECRET_FORBIDDEN',
      message: 'sk-ant-raw-secret-must-never-leak',
    });
    assert.equal(api.isConfigured(), false, 'Bridge error must clear stale connection');
    const barEl = slotContainer.querySelector('.agy-inline-statusbar');
    assert.equal(barEl.getAttribute('data-bridge-error'), 'ERR_SETTINGS_PLAINTEXT_SECRET_FORBIDDEN');
    assert.ok(barEl.textContent.includes('ERR_SETTINGS_PLAINTEXT_SECRET_FORBIDDEN'));
    assert.equal(barEl.textContent.includes('sk-ant-raw-secret'), false);
    assert.ok(toasts.some((t) => t.variant === 'error' && t.message.includes('ERR_SETTINGS_PLAINTEXT_SECRET_FORBIDDEN')));

    // Trigger settingsBridge status='missing' -> clears bridge error back to standby cleanly
    settingsSub({ status: 'missing', data: null });
    assert.equal(barEl.getAttribute('data-bridge-error') || '', '');
    assert.equal(api.isConfigured(), false);
  } finally {
    app.dispose();
  }

  // Verify max-2 cap stops rotating on persistent failure AND dispose() cancels pending cooldown wait immediately
  let persistentRotates = 0;
  const hpCap = {
    ...hp,
    sanitizeError: undefined, // Also exercise Fail-Closed local fallback without hp.sanitizeError
    resolvePort: async () => ({ ok: true, origin: 'http://127.0.0.1:18910', port: 18910 }),
    allocatePort: async () => {
      persistentRotates += 1;
      return { ok: true, origin: `http://127.0.0.1:${18910 + persistentRotates}`, port: 18910 + persistentRotates };
    },
    netFetch: async () => ({ ok: false, status: 403, bodyText: JSON.stringify({ error: { code: 'FORBIDDEN_LEASE' } }) }),
    getSettings: () => ({ status: 'ok', data: { mode: 'active', baseUrl: 'http://127.0.0.1:59999', instanceId: 'sb-4100-55667788' } }),
    onSettingsChange: (cb) => {
      settingsSub = cb;
      return () => { settingsSub = null; };
    },
  };
  const apiCap = createSidecarApiClient({ netFetchImpl: hpCap.netFetch, fetchImpl: null });
  const appCap = startAddonStatusbar({
    hostPort: hpCap,
    api: apiCap,
    i18n: createInlineI18n('en'),
    addons: createAddonRegistry({ api: apiCap, onChange() {} }),
    createBarViewFn: createBarView,
    createSurfaceViewsFn: createSurfaceViews,
    createBarControllerFn: createBarController,
    doc,
    win: {},
    cssText: '',
    pollConfig: {
      normalPollMs: 30,
      quotaPollMs: 60_000,
      leaseRebindWaitMs: 15,
      leaseRotateCooldownMs: 25,
    },
  });
  try {
    await new Promise((r) => setTimeout(r, 180));
    assert.equal(persistentRotates, 2, 'Persistent failure must cap forceRotate at max 2 attempts');
    // Local sanitize fallback on untrusted raw reason string -> closed fallback code, zero raw echo
    settingsSub({ status: 'error', reason: 'raw secret C:\\Users\\leak\\token=abc' });
    assert.ok(slotContainer.textContent.includes('ERR_SETTINGS_BRIDGE_UNAVAILABLE'));
    assert.equal(slotContainer.textContent.includes('C:\\Users'), false);
    // status='ok' with null data & no reason clears bridge error safely
    settingsSub({ status: 'ok', data: null });
    assert.equal(apiCap.isConfigured(), false);
    // Malformed baseUrl in settingsBridge must be caught cleanly without throwing
    settingsSub({ status: 'ok', data: { mode: 'active', baseUrl: 'https://not-loopback.example', instanceId: 'sb-4100-55667788' } });
    assert.equal(apiCap.isConfigured(), false);
  } finally {
    appCap.dispose();
  }

  // Verify dispose() mid-rebind wait cancels pending rotation timer cleanly with ZERO post-dispose calls or leaked timers
  let midWaitRotates = 0;
  let midWaitPosts = 0;
  const midActiveTimers = new Map();
  let midTimerSeq = 1;
  const hpMidDispose = {
    ...hp,
    setTimeout: (fn, ms) => {
      const id = midTimerSeq++;
      const realId = setTimeout(() => {
        midActiveTimers.delete(id);
        fn();
      }, ms);
      midActiveTimers.set(id, { realId, ms });
      return id;
    },
    clearTimeout: (id) => {
      const entry = midActiveTimers.get(id);
      if (entry) {
        clearTimeout(entry.realId);
        midActiveTimers.delete(id);
      }
    },
    sanitizeError: () => {
      throw new Error('host sanitizer crashed');
    },
    resolvePort: async () => ({ ok: true, origin: 'http://127.0.0.1:18910', port: 18910 }),
    allocatePort: async () => {
      midWaitRotates += 1;
      return { ok: true, origin: 'http://127.0.0.1:18990', port: 18990 };
    },
    netFetch: async () => {
      midWaitPosts += 1;
      return { ok: false, status: 403, bodyText: JSON.stringify({ error: { code: 'FORBIDDEN_LEASE' } }) };
    },
    getSettings: () => ({ status: 'ok', data: { mode: 'active', baseUrl: 'http://127.0.0.1:59998', instanceId: 'sb-4100-99887766' } }),
    onSettingsChange: (cb) => {
      settingsSub = cb;
      return () => { settingsSub = null; };
    },
  };
  const apiMid = createSidecarApiClient({ netFetchImpl: hpMidDispose.netFetch, fetchImpl: null });
  const notesSeen = [];
  const appMid = startAddonStatusbar({
    hostPort: hpMidDispose,
    api: apiMid,
    i18n: createInlineI18n('en'),
    addons: createAddonRegistry({ api: apiMid, onChange() {} }),
    createBarViewFn: ({ doc: d, i18n: i }) => {
      const bv = createBarView({ doc: d, i18n: i });
      return {
        ...bv,
        setNote: (txt) => {
          notesSeen.push(txt);
          bv.setNote(txt);
        },
      };
    },
    createSurfaceViewsFn: createSurfaceViews,
    createBarControllerFn: (deps) => {
      const ctrl = createBarController(deps);
      // Omit setBridgeError to verify barView.setNote fallback path
      const { setBridgeError: _omitted, ...minimalCtrl } = ctrl;
      return minimalCtrl;
    },
    doc,
    win: {},
    cssText: '',
    pollConfig: {
      normalPollMs: 60_000,
      quotaPollMs: 60_000,
      leaseRebindWaitMs: 5_000,
      leaseRotateCooldownMs: 5_000,
    },
  });
  await new Promise((r) => setTimeout(r, 40));
  assert.equal(midWaitRotates, 1, '1st forceRotate should be waiting inside 5s rebind window');
  // Trigger bridge error with crashing hp.sanitizeError -> falls back to closed code via barView.setNote
  settingsSub({ status: 'error', reason: 'ERR_SETTINGS_READ_FAILED' });
  assert.ok(notesSeen.some((n) => n.includes('ERR_SETTINGS_READ_FAILED')));
  const postsAtDispose = midWaitPosts;
  assert.ok(
    Array.from(midActiveTimers.values()).some((e) => e.ms === 5_000),
    '5s rotation rebind timer must be active before dispose()',
  );
  appMid.dispose();
  assert.equal(midActiveTimers.size, 0, 'dispose() must cancel active 5s rotWaits timer with ZERO leaked handles');
  await new Promise((r) => setTimeout(r, 40));
  assert.equal(midWaitRotates, 1, 'dispose() must cancel active rebind timer with zero additional rotations');
  assert.equal(midWaitPosts, postsAtDispose, 'dispose() must prevent post-dispose Sidecar calls');

  // Verify resolvePort returning a fresh origin on ERR_NET_REQUEST_FAILED heals WITHOUT calling allocatePort
  let healRotates = 0;
  let healPort = 18910;
  const hpHeal = {
    ...hp,
    resolvePort: async () => ({ ok: true, origin: `http://127.0.0.1:${healPort}`, port: healPort }),
    allocatePort: async () => {
      healRotates += 1;
      throw new Error('allocatePort boom');
    },
    netFetch: async (url) => {
      const port = Number(new URL(url).port);
      if (port === 18910) {
        healPort = 18955; // Host already rotated before recovery calls resolvePort
        return { ok: false, reason: 'ERR_NET_REQUEST_FAILED' };
      }
      const { pathname } = new URL(url);
      if (pathname === '/api/sessions') {
        return { ok: true, status: 200, bodyText: JSON.stringify({ sessions: [{ sessionId: 'sess-heal' }] }) };
      }
      if (pathname === '/api/quota') {
        return { ok: true, status: 200, bodyText: JSON.stringify({ available: true, groups: [] }) };
      }
      return { ok: true, status: 200, bodyText: JSON.stringify({ locale: 'en', autoCompact: true, customButtons: [], disabledRuntimeAddonIds: [] }) };
    },
    getSettings: () => ({ status: 'ok', data: { mode: 'active', baseUrl: 'http://127.0.0.1:18910', instanceId: 'sb-4100-12121212' } }),
    onSettingsChange: () => () => {},
  };
  const apiHeal = createSidecarApiClient({ netFetchImpl: hpHeal.netFetch, fetchImpl: null });
  const appHeal = startAddonStatusbar({
    hostPort: hpHeal,
    api: apiHeal,
    i18n: createInlineI18n('en'),
    addons: createAddonRegistry({ api: apiHeal, onChange() {} }),
    createBarViewFn: createBarView,
    createSurfaceViewsFn: createSurfaceViews,
    createBarControllerFn: createBarController,
    doc,
    win: {},
    cssText: '',
    pollConfig: { normalPollMs: 60_000, quotaPollMs: 60_000, leaseRebindWaitMs: 10, leaseRotateCooldownMs: 10 },
  });
  try {
    await new Promise((r) => setTimeout(r, 80));
    assert.equal(healRotates, 0, 'Fresh resolvePort origin must heal without invoking forceRotate');
    assert.equal(apiHeal.getBaseUrl(), 'http://127.0.0.1:18955');
    assert.equal(apiHeal.isConnected(), true);
  } finally {
    appHeal.dispose();
  }

  // Verify allocatePort throwing does not crash or deadlock recovery
  let throwRotates = 0;
  const hpThrow = {
    ...hp,
    resolvePort: async () => ({ ok: true, origin: 'http://127.0.0.1:18910', port: 18910 }),
    allocatePort: async () => {
      throwRotates += 1;
      throw new Error('ERR_PORT_ALLOC_IO_FAILED');
    },
    netFetch: async () => ({ ok: false, status: 403, bodyText: JSON.stringify({ error: { code: 'FORBIDDEN_LEASE' } }) }),
    getSettings: () => ({ status: 'ok', data: { mode: 'active', baseUrl: 'http://127.0.0.1:59997', instanceId: 'sb-4100-34343434' } }),
    onSettingsChange: () => () => {},
  };
  const apiThrow = createSidecarApiClient({ netFetchImpl: hpThrow.netFetch, fetchImpl: null });
  const appThrow = startAddonStatusbar({
    hostPort: hpThrow,
    api: apiThrow,
    i18n: createInlineI18n('en'),
    addons: createAddonRegistry({ api: apiThrow, onChange() {} }),
    createBarViewFn: createBarView,
    createSurfaceViewsFn: createSurfaceViews,
    createBarControllerFn: createBarController,
    doc,
    win: {},
    cssText: '',
    pollConfig: { normalPollMs: 60_000, quotaPollMs: 60_000, leaseRebindWaitMs: 10, leaseRotateCooldownMs: 10 },
  });
  try {
    await new Promise((r) => setTimeout(r, 60));
    assert.equal(throwRotates, 1);
  } finally {
    appThrow.dispose();
  }

  // High-frequency concurrent pollers during persistent 403 must preserve single-flight lock
  // (allocatePort <= 2, 2nd gap >= COOL_MS) and leave ZERO active wait timers after dispose()
  const activeTimers = new Map();
  let nextTimerId = 1;
  const concRotateTimes = [];
  const hpConc = {
    ...hp,
    setTimeout: (fn, ms) => {
      const id = nextTimerId++;
      const realId = setTimeout(() => {
        activeTimers.delete(id);
        fn();
      }, ms);
      activeTimers.set(id, realId);
      return id;
    },
    clearTimeout: (id) => {
      const realId = activeTimers.get(id);
      if (realId !== undefined) {
        clearTimeout(realId);
        activeTimers.delete(id);
      }
    },
    resolvePort: async () => ({ ok: true, origin: 'http://127.0.0.1:18910', port: 18910 }),
    allocatePort: async () => {
      concRotateTimes.push(Date.now());
      const p = 18970 + concRotateTimes.length;
      return { ok: true, origin: `http://127.0.0.1:${p}`, port: p };
    },
    netFetch: async () => ({ ok: false, status: 403, bodyText: JSON.stringify({ error: { code: 'FORBIDDEN_LEASE' } }) }),
    getSettings: () => ({ status: 'ok', data: { mode: 'active', baseUrl: 'http://127.0.0.1:59990', instanceId: 'sb-5000-aa11bb22' } }),
    onSettingsChange: () => () => {},
  };
  const apiConc = createSidecarApiClient({ netFetchImpl: hpConc.netFetch, fetchImpl: null });
  const appConc = startAddonStatusbar({
    hostPort: hpConc,
    api: apiConc,
    i18n: createInlineI18n('en'),
    addons: createAddonRegistry({ api: apiConc, onChange() {} }),
    createBarViewFn: createBarView,
    createSurfaceViewsFn: createSurfaceViews,
    createBarControllerFn: createBarController,
    doc,
    win: {},
    cssText: '',
    pollConfig: {
      normalPollMs: 5,
      quotaPollMs: 60_000,
      leaseRebindWaitMs: 20,
      leaseRotateCooldownMs: 60,
    },
  });
  try {
    await new Promise((r) => setTimeout(r, 170));
    assert.equal(concRotateTimes.length, 2, 'Concurrent pollers must never bypass MAX_ROT=2');
    assert.ok(
      concRotateTimes[1] - concRotateTimes[0] >= 45,
      `Concurrent pollers must never bypass COOL_MS (gap=${concRotateTimes[1] - concRotateTimes[0]}ms)`,
    );
  } finally {
    appConc.dispose();
  }
  assert.equal(activeTimers.size, 0, 'dispose() must clear 100% of tracked rotation/poll timers');

  // Production default REBIND_MS (>1000ms) and COOL_MS (>=2000ms) without pollConfig override
  const recordedDelays = [];
  let defRotCount = 0;
  const hpDefaults = {
    ...hp,
    setTimeout: (fn, ms) => {
      recordedDelays.push(ms);
      // Fire rotation wait timers synchronously/next-tick while leaving long normal poll timers deferred
      if (ms !== 1000 && ms !== 5000 && ms !== 150) {
        return setTimeout(fn, 0);
      }
      return setTimeout(() => {}, 60_000);
    },
    clearTimeout: (id) => clearTimeout(id),
    setInterval: () => 0,
    clearInterval: () => {},
    resolvePort: async () => ({ ok: true, origin: 'http://127.0.0.1:18910', port: 18910 }),
    allocatePort: async () => {
      defRotCount += 1;
      return { ok: true, origin: `http://127.0.0.1:${18980 + defRotCount}`, port: 18980 + defRotCount };
    },
    netFetch: async () => ({ ok: false, status: 403, bodyText: JSON.stringify({ error: { code: 'FORBIDDEN_LEASE' } }) }),
    getSettings: () => ({ status: 'ok', data: { mode: 'active', baseUrl: 'http://127.0.0.1:59991', instanceId: 'sb-5000-cc33dd44' } }),
    onSettingsChange: () => () => {},
  };
  const apiDef = createSidecarApiClient({ netFetchImpl: hpDefaults.netFetch, fetchImpl: null });
  const appDef = startAddonStatusbar({
    hostPort: hpDefaults,
    api: apiDef,
    i18n: createInlineI18n('en'),
    addons: createAddonRegistry({ api: apiDef, onChange() {} }),
    createBarViewFn: createBarView,
    createSurfaceViewsFn: createSurfaceViews,
    createBarControllerFn: createBarController,
    doc,
    win: {},
    cssText: '',
  });
  try {
    await new Promise((r) => setTimeout(r, 80));
    assert.equal(defRotCount, 2, 'Default pollConfig must attempt 2 forceRotates on persistent 403');
    const rotWaitDelays = recordedDelays.filter((ms) => ms > 1000 && ms < 5000);
    assert.ok(
      rotWaitDelays.some((ms) => ms === 1250),
      `Production default REBIND_MS must be >1000ms (1250ms), saw delays: ${JSON.stringify(recordedDelays)}`,
    );
    assert.ok(
      rotWaitDelays.some((ms) => ms >= 1900 && ms <= 2000),
      `Production default COOL_MS must enforce >=2000ms cooldown before 2nd rotate, saw delays: ${JSON.stringify(recordedDelays)}`,
    );
  } finally {
    appDef.dispose();
  }

  // On 403 FORBIDDEN_LEASE, if resolvePort already returns a fresh working origin, probe it first with 0 forceRotates
  let rot403Fresh = 0;
  let port403Fresh = 18910;
  const hp403Fresh = {
    ...hp,
    resolvePort: async () => ({ ok: true, origin: `http://127.0.0.1:${port403Fresh}`, port: port403Fresh }),
    allocatePort: async () => {
      rot403Fresh += 1;
      return { ok: true, origin: 'http://127.0.0.1:18999', port: 18999 };
    },
    netFetch: async (url) => {
      const p = Number(new URL(url).port);
      if (p === 18910) {
        port403Fresh = 18966; // Host already rotated before 403 recovery runs resolvePort
        return { ok: false, status: 403, bodyText: JSON.stringify({ error: { code: 'FORBIDDEN_LEASE' } }) };
      }
      const { pathname } = new URL(url);
      if (pathname === '/api/sessions') {
        return { ok: true, status: 200, bodyText: JSON.stringify({ sessions: [{ sessionId: 'sess-403-fresh' }] }) };
      }
      if (pathname === '/api/quota') {
        return { ok: true, status: 200, bodyText: JSON.stringify({ available: true, groups: [] }) };
      }
      return { ok: true, status: 200, bodyText: JSON.stringify({ locale: 'en', autoCompact: true, customButtons: [], disabledRuntimeAddonIds: [] }) };
    },
    getSettings: () => ({ status: 'ok', data: { mode: 'active', baseUrl: 'http://127.0.0.1:18910', instanceId: 'sb-5000-ee55ff66' } }),
    onSettingsChange: () => () => {},
  };
  const api403Fresh = createSidecarApiClient({ netFetchImpl: hp403Fresh.netFetch, fetchImpl: null });
  const app403Fresh = startAddonStatusbar({
    hostPort: hp403Fresh,
    api: api403Fresh,
    i18n: createInlineI18n('en'),
    addons: createAddonRegistry({ api: api403Fresh, onChange() {} }),
    createBarViewFn: createBarView,
    createSurfaceViewsFn: createSurfaceViews,
    createBarControllerFn: createBarController,
    doc,
    win: {},
    cssText: '',
    pollConfig: { normalPollMs: 60_000, quotaPollMs: 60_000, leaseRebindWaitMs: 10, leaseRotateCooldownMs: 10 },
  });
  try {
    await new Promise((r) => setTimeout(r, 80));
    assert.equal(rot403Fresh, 0, '403 recovery must probe fresh resolvePort origin first without spurious forceRotate');
    assert.equal(api403Fresh.getBaseUrl(), 'http://127.0.0.1:18966');
    assert.equal(api403Fresh.isConnected(), true);
  } finally {
    app403Fresh.dispose();
  }

  // Synchronous hp.getSettings() exception must NOT be swallowed silently; surfaces sanitized error on bar
  const syncThrowSlot = doc.createElement('div');
  doc.body.appendChild(syncThrowSlot);
  const hpSyncThrow = {
    ...hp,
    mountSlot: () => syncThrowSlot,
    unmountSlot: () => {
      syncThrowSlot.textContent = '';
    },
    getSettings: () => {
      const err = new Error('raw disk path C:\\Users\\secret\\bridge-crash');
      err.code = 'ERR_SETTINGS_BRIDGE_READ_FAILED';
      throw err;
    },
    onSettingsChange: () => () => {},
  };
  const apiSyncThrow = createSidecarApiClient({ netFetchImpl: hpSyncThrow.netFetch, fetchImpl: null });
  const appSyncThrow = startAddonStatusbar({
    hostPort: hpSyncThrow,
    api: apiSyncThrow,
    i18n: createInlineI18n('en'),
    addons: createAddonRegistry({ api: apiSyncThrow, onChange() {} }),
    createBarViewFn: createBarView,
    createSurfaceViewsFn: createSurfaceViews,
    createBarControllerFn: createBarController,
    doc,
    win: {},
    cssText: '',
    pollConfig: { normalPollMs: 60_000, quotaPollMs: 60_000 },
  });
  try {
    const errBar = syncThrowSlot.querySelector('.agy-inline-statusbar');
    assert.equal(errBar.getAttribute('data-bridge-error'), 'ERR_SETTINGS_BRIDGE_READ_FAILED');
    assert.ok(errBar.textContent.includes('ERR_SETTINGS_BRIDGE_READ_FAILED'));
    assert.equal(errBar.textContent.includes('C:\\Users\\secret'), false);
  } finally {
    appSyncThrow.dispose();
    syncThrowSlot.remove();
  }

  // barView ctxBtn.title clears cleanly across error -> standby -> active snap transitions
  const bvTest = createBarView({ doc, i18n: createInlineI18n('en') });
  bvTest.renderSnapshot({
    snap: null,
    connected: false,
    configured: false,
    compacting: false,
    hasSession: false,
    bridgeError: { code: 'ERR_SETTINGS_PLAINTEXT_SECRET_FORBIDDEN', safeSummary: 'Plaintext secret rejected' },
  });
  assert.equal(bvTest.ctxBtn.title, 'Plaintext secret rejected');
  // Transition error -> standby clears ctxBtn.title
  bvTest.renderSnapshot({
    snap: null,
    connected: false,
    configured: false,
    compacting: false,
    hasSession: false,
    bridgeError: null,
  });
  assert.equal(bvTest.ctxBtn.title, '', 'ctxBtn.title must clear when bridgeError resets to standby');
  // Transition error -> active snap directly also clears ctxBtn.title
  bvTest.renderSnapshot({
    snap: null,
    connected: false,
    configured: false,
    compacting: false,
    hasSession: false,
    bridgeError: { code: 'ERR_SETTINGS_BRIDGE_UNAVAILABLE', safeSummary: 'Bridge unavailable' },
  });
  assert.equal(bvTest.ctxBtn.title, 'Bridge unavailable');
  bvTest.renderSnapshot({
    snap: { usedTokens: 1000, effectiveLimit: 100000, usagePercent: 1, cacheHitPercent: 50 },
    connected: true,
    configured: true,
    compacting: false,
    hasSession: true,
    bridgeError: null,
  });
  assert.equal(bvTest.ctxBtn.title, '', 'ctxBtn.title must clear when normal snapshot renders');
});
