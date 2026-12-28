import assert from 'node:assert/strict';
import test from 'node:test';

import { createAddonRegistry } from '../../src/adapters/antigravity/addon/addon-bridge.mjs';
import { createSidecarApiClient } from '../../src/adapters/antigravity/addon/api-client.mjs';
import { createBarController } from '../../src/adapters/antigravity/addon/bar-controller.mjs';
import { createBarView } from '../../src/adapters/antigravity/addon/bar-view.mjs';
import { startAddonStatusbar, startStandbyStatusbar } from '../../src/adapters/antigravity/addon/bootstrap.mjs';
import { createInlineI18n } from '../../src/adapters/antigravity/addon/i18n.mjs';
import { STATUSBAR_STYLE_ID, STATUSBAR_STYLES } from '../../src/adapters/antigravity/addon/styles.mjs';
import { OVERLAY_SURFACE_STYLES } from '../../src/adapters/antigravity/addon/surface-styles.mjs';
import { createSurfaceViews } from '../../src/adapters/antigravity/addon/surface-views.mjs';
import { veridgerKind } from '@jaeseongs95/veridger-test-adapter/veridger-sdk.js';

veridgerKind('UNIT');

const TEST_TOKEN = 'unit-ui-modules-token-32-chars-ok';

function createUnitMockDom() {
  class ClassList {
    constructor() {
      this._s = new Set();
    }
    _set(str) {
      this._s = new Set(String(str || '').split(/\s+/).filter(Boolean));
    }
    _str() {
      return Array.from(this._s).join(' ');
    }
    contains(n) {
      return this._s.has(n);
    }
    toggle(n, force) {
      if (force === undefined) {
        if (this._s.has(n)) {
          this._s.delete(n);
          return false;
        }
        this._s.add(n);
        return true;
      }
      if (force) {
        this._s.add(n);
        return true;
      }
      this._s.delete(n);
      return false;
    }
  }

  class El {
    constructor(tag, doc) {
      this.tagName = String(tag).toUpperCase();
      this.nodeType = 1;
      this.ownerDocument = doc;
      this.parentNode = null;
      this.childNodes = [];
      this.attributes = new Map();
      this.style = {};
      this.classList = new ClassList();
      this._text = '';
      this.value = '';
      this.disabled = false;
      this.title = '';
      this.type = '';
      this.placeholder = '';
      this.listeners = new Map();
      this.offsetParent = {};
      this.visible = true;
    }
    get parentElement() {
      return this.parentNode && this.parentNode.nodeType === 1 ? this.parentNode : null;
    }
    get firstChild() {
      return this.childNodes[0] || null;
    }
    get className() {
      return this.classList._str();
    }
    set className(v) {
      this.classList._set(v);
    }
    get textContent() {
      if (this.childNodes.length === 0) return this._text;
      return this.childNodes.map((c) => c.textContent).join('');
    }
    set textContent(v) {
      this.childNodes = [];
      this._text = String(v ?? '');
    }
    setAttribute(k, v) {
      this.attributes.set(String(k), String(v));
    }
    getAttribute(k) {
      return this.attributes.has(String(k)) ? this.attributes.get(String(k)) : null;
    }
    removeAttribute(k) {
      this.attributes.delete(String(k));
    }
    appendChild(child) {
      if (child.parentNode) child.parentNode.removeChild(child);
      child.parentNode = this;
      this.childNodes.push(child);
      return child;
    }
    removeChild(child) {
      const i = this.childNodes.indexOf(child);
      if (i >= 0) {
        this.childNodes.splice(i, 1);
        child.parentNode = null;
      }
      return child;
    }
    remove() {
      if (this.parentNode) this.parentNode.removeChild(this);
    }
    contains(other) {
      let c = other;
      while (c) {
        if (c === this) return true;
        c = c.parentNode;
      }
      return false;
    }
    matches(sel) {
      const m = /^\[([a-zA-Z0-9_-]+)="([^"]*)"\]$/.exec(sel);
      if (m) return this.getAttribute(m[1]) === m[2];
      if (sel.startsWith('.')) return this.classList.contains(sel.slice(1));
      return this.tagName === sel.toUpperCase();
    }
    closest(sel) {
      let c = this;
      while (c && c.nodeType === 1) {
        if (c.matches(sel)) return c;
        c = c.parentNode;
      }
      return null;
    }
    querySelectorAll(sel) {
      const out = [];
      const walk = (n) => {
        for (const ch of n.childNodes) {
          if (ch.nodeType === 1) {
            if (ch.matches(sel)) out.push(ch);
            walk(ch);
          }
        }
      };
      walk(this);
      return out;
    }
    querySelector(sel) {
      return this.querySelectorAll(sel)[0] || null;
    }
    addEventListener(type, fn) {
      if (!this.listeners.has(type)) this.listeners.set(type, new Set());
      this.listeners.get(type).add(fn);
    }
    removeEventListener(type, fn) {
      this.listeners.get(type)?.delete(fn);
    }
    dispatchEvent(evt) {
      const set = this.listeners.get(evt.type);
      if (!set) return;
      for (const fn of Array.from(set)) fn(evt);
    }
    click(extra = {}) {
      this.dispatchEvent({ type: 'click', target: this, isTrusted: true, preventDefault() {}, ...extra });
    }
    focus() {
      this.ownerDocument.activeElement = this;
    }
    getClientRects() {
      return this.visible ? [{ width: 320, height: 36 }] : [];
    }
  }

  const docListeners = new Map();
  const doc = {
    body: null,
    activeElement: null,
    createElement(tag) {
      return new El(tag, doc);
    },
    querySelectorAll(sel) {
      return doc.body ? doc.body.querySelectorAll(sel) : [];
    },
    contains(node) {
      return Boolean(doc.body && doc.body.contains(node));
    },
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, new Set());
      docListeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      docListeners.get(type)?.delete(fn);
    },
    dispatchEvent(evt) {
      const set = docListeners.get(evt.type);
      if (!set) return;
      for (const fn of Array.from(set)) fn(evt);
    },
    getListenerCount(type) {
      return docListeners.get(type)?.size || 0;
    },
  };
  doc.body = new El('body', doc);
  return { doc, El };
}

function createFakeV3HostPort({ surface = 'desktop', doc = null, El = null } = {}) {
  const makeBodyEl = () => (doc && El ? new El('div', doc) : null);
  const toasts = [];
  const commands = new Map();
  const services = new Map();
  const storageMap = new Map();
  let activePopup = null;
  let activeModal = null;
  let settingsPage = null;

  const hostPort = {
    pluginId: 'antigravity-statusbar',
    apiVersion: 3,
    schemaVersion: 3,
    surface,
    layoutMode: 'desktop',
    capabilities: { hasLocalLoopback: surface === 'desktop', hasNetHttps: false, hasSettingsBridge: false },
    slotId: 'antigravity-statusbar.root',
    storage: {
      async get(key) {
        return storageMap.has(key) ? storageMap.get(key) : null;
      },
      async set(key, val) {
        storageMap.set(key, val);
      },
      async delete(key) {
        storageMap.delete(key);
      },
      onDidChange() {
        return () => {};
      },
    },
    services: {
      provide(name, impl, opts) {
        services.set(name, { impl, opts });
        return { dispose() { services.delete(name); } };
      },
    },
    mountSlot() {
      return null;
    },
    unmountSlot() {
      return true;
    },
    injectStyle() {},
    removeStyle() {
      return true;
    },
    createStyleElementSafe(cssText) {
      if (!doc || !El) return null;
      const s = new El('style', doc);
      s.setAttribute('data-mock-host-owner', 'antigravity-statusbar');
      s.textContent = String(cssText || '');
      return s;
    },
    onDispose() {},
    showToast(opts) {
      toasts.push(opts);
    },
    openPopup(opts) {
      const rec = {
        opts,
        bodyEl: makeBodyEl(),
        closed: false,
        setTitle() {},
        reposition() {},
        close() {
          if (rec.closed) return;
          rec.closed = true;
          activePopup = null;
          if (typeof opts.onClose === 'function') opts.onClose();
        },
      };
      activePopup = rec;
      return rec;
    },
    openModal(opts) {
      const rec = {
        opts,
        bodyEl: makeBodyEl(),
        closed: false,
        setTitle() {},
        close() {
          if (rec.closed) return;
          rec.closed = true;
          activeModal = null;
          if (typeof opts.onClose === 'function') opts.onClose();
        },
      };
      activeModal = rec;
      return rec;
    },
    registerCommand(id, spec) {
      commands.set(id, spec);
      return { dispose() { commands.delete(id); } };
    },
    registerSettingsPage(spec) {
      const bodyEl = makeBodyEl();
      const rec = {
        spec,
        bodyEl,
        openFlag: false,
        open() {
          rec.openFlag = true;
          if (typeof spec.render === 'function' && bodyEl) {
            spec.render(bodyEl, rec);
          }
          return rec;
        },
        close() {
          rec.openFlag = false;
          if (typeof spec.onClose === 'function') spec.onClose();
        },
        dispose() {
          rec.openFlag = false;
          settingsPage = null;
        },
      };
      settingsPage = rec;
      return rec;
    },
  };

  return {
    hostPort,
    toasts,
    commands,
    services,
    storageMap,
    getPopup: () => activePopup,
    getModal: () => activeModal,
    getSettingsPage: () => settingsPage,
  };
}

function flush(ms = 20) {
  return new Promise((r) => setTimeout(r, ms));
}

test('TC-UNIT-03: bar-view.mjs renders thresholds (warn/danger/unclamped>100%), badge precedence, quota min+stale, host.statusbar delegated items, and addon buttons', () => {
  const { doc } = createUnitMockDom();
  const i18n = createInlineI18n('ko');
  const view = createBarView({ doc, i18n });

  view.renderSnapshot({ snap: null, connected: false, compacting: false, hasSession: false, compactPrompt: '' });
  assert.ok(view.ctxBtn.textContent.includes('연결 중'));
  assert.equal(view.compactBtn.disabled, true);

  view.renderSnapshot({
    snap: null,
    connected: false,
    configured: false,
    isRemoteWeb: false,
    compacting: false,
    hasSession: false,
    compactPrompt: '',
  });
  assert.equal(view.ctxBtn.textContent, i18n.t().standby);

  view.renderSnapshot({
    snap: null,
    connected: false,
    configured: false,
    isRemoteWeb: true,
    remoteBridgeConnected: false,
    compacting: false,
    hasSession: false,
    compactPrompt: '',
  });
  assert.equal(view.ctxBtn.textContent, i18n.t().remoteSetupNeeded);

  view.renderSnapshot({
    snap: null,
    connected: false,
    configured: false,
    isRemoteWeb: true,
    remoteBridgeConnected: true,
    compacting: false,
    hasSession: false,
    compactPrompt: '',
  });
  assert.equal(view.ctxBtn.textContent, i18n.t().standby);
  view.setRemoteDockMode(true);
  assert.equal(view.barEl.classList.contains('agy-remote-dock'), true);
  view.setRemoteDockMode(false);
  assert.equal(view.barEl.classList.contains('agy-remote-dock'), false);

  view.setReconnecting();
  assert.ok(view.ctxBtn.textContent.includes('재연결'));

  const fill = view.barEl.querySelector('.agy-inline-bar-fill');
  const badge = view.barEl.querySelector('.agy-inline-badge');
  view.renderSnapshot({
    snap: { usedTokens: 150000, effectiveLimit: 200000, usagePercent: 75, cacheHitPercent: 60 },
    connected: true,
    compacting: false,
    hasSession: true,
    compactPrompt: '핵심만',
  });
  assert.equal(fill.style.width, '75%');
  assert.equal(fill.classList.contains('warn'), true);
  assert.equal(badge.style.display, 'none');
  assert.equal(view.compactBtn.style.display, '');
  assert.equal(view.compactBtn.title, '/compact');

  view.renderSnapshot({
    snap: {
      usedTokens: 234000,
      effectiveLimit: 200000,
      usagePercent: 117,
      exceededSoftLimit: true,
      autoCompactTriggered: true,
      compaction: { inProgress: true, trigger: 'auto' },
      cache: { hitRatePercent: 88.4 },
    },
    connected: true,
    compacting: false,
    hasSession: true,
    compactPrompt: '',
  });
  assert.equal(fill.style.width, '100%');
  assert.equal(fill.classList.contains('danger'), true);
  assert.ok(view.ctxBtn.textContent.includes('117%'));
  assert.equal(badge.textContent, i18n.t().autoCompacting);
  assert.equal(view.compactBtn.disabled, true);
  assert.equal(view.compactBtn.style.display, 'none', 'Must hide redundant disabled ellipsis compactBtn when compaction badge is shown');

  // host.statusbar delegated items (left & right, badge, tooltip, trusted click payload, untrusted click rejected)
  const delegatedClicks = [];
  view.renderDelegatedItems({
    leftItems: [
      {
        pluginId: 'p-left',
        id: 'sync',
        label: 'Sync',
        icon: '⚡',
        badge: '3',
        tooltip: 'Sync status',
        onClick(ev) {
          delegatedClicks.push(['left', ev]);
        },
      },
    ],
    rightItems: [
      {
        pluginId: 'p-right',
        id: 'tr',
        label: '번역:구글',
        icon: '',
        badge: '',
        tooltip: 'Translate',
        onClick(ev) {
          delegatedClicks.push(['right', ev]);
        },
      },
    ],
  });
  assert.equal(view.leftDelegatedContainer.childNodes.length, 1);
  assert.equal(view.rightDelegatedContainer.childNodes.length, 1);
  const leftBtn = view.leftDelegatedContainer.childNodes[0];
  assert.equal(leftBtn.title, 'Sync status');
  assert.ok(leftBtn.textContent.includes('⚡ Sync'));
  assert.ok(leftBtn.textContent.includes('3'));
  // Untrusted click ignored
  leftBtn.click({ isTrusted: false });
  assert.equal(delegatedClicks.length, 0);
  // Trusted click delivers modifiers + frozen anchorRect (never raw Shadow DOM anchorEl)
  leftBtn.click({ isTrusted: true, altKey: true });
  assert.equal(delegatedClicks.length, 1);
  assert.equal(delegatedClicks[0][1].altKey, true);
  assert.equal(delegatedClicks[0][1].anchorEl, undefined);
  assert.equal('anchorRect' in delegatedClicks[0][1], true);

  // Addon buttons skip disabled persisted items
  const clicks = [];
  view.renderAddonButtons({
    persistedButtons: [
      { id: 'a', label: 'A', command: '/a', enabled: true },
      { id: 'b', label: 'B', command: '/b', enabled: false },
    ],
    runtimeButtons: [{ id: 'r', label: 'R', title: 'Run R' }],
    onPersistedClick(def) { clicks.push(['p', def.id]); },
    onRuntimeClick(def) { clicks.push(['r', def.id]); },
  });
  const customContainer = view.barEl.querySelector('.agy-inline-custom-btns');
  assert.equal(customContainer.childNodes.length, 2);
  customContainer.childNodes[0].click();
  customContainer.childNodes[1].click();
  assert.deepEqual(clicks, [['p', 'a'], ['r', 'r']]);
});

test('TC-UNIT-03b (v3.3.0): localized quota tooltip timestamps, 5h HH:mm local reset display, Neon-to-Gemini matching, and subagent model pill', () => {
  const toExpectedHHMM = (iso) => {
    const d = new Date(iso);
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  };
  const toExpectedLocalDT = (iso) => {
    const d = new Date(iso);
    return (
      `${String(d.getFullYear())}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ` +
      `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
    );
  };

  const koI18n = createInlineI18n('ko');
  const iso5h = '2026-11-23T14:05:00Z';
  const isoWeekly = '2026-11-30T00:00:00Z';
  const { doc } = createUnitMockDom();
  const view = createBarView({ doc, i18n: koI18n });

  view.renderQuota(
    {
      available: true,
      stale: false,
      groups: [
        {
          label: 'Gemini Models',
          buckets: [
            { window: '5h', remainingPercent: 100, resetTime: iso5h },
            { window: 'weekly', remainingPercent: 80, resetTime: isoWeekly },
          ],
        },
        {
          label: 'Claude and GPT models',
          buckets: [
            { window: '5h', remainingPercent: 0, resetTime: iso5h },
            { window: 'weekly', remainingPercent: 58, resetTime: isoWeekly },
          ],
        },
      ],
    },
    'Neon High',
  );
  assert.equal(view.quota5hEl.textContent, `5시간 한도 100% (${toExpectedHHMM(iso5h)})`);
  assert.equal(view.quotaEl.textContent, '주간한도 80%');
  assert.ok(view.quota5hEl.title.includes(`초기화 ${toExpectedLocalDT(iso5h)}`));
  assert.equal(view.quota5hEl.title.includes(iso5h), false);

  view.renderSnapshot({
    snap: {
      usedTokens: 48000,
      effectiveLimit: 200000,
      usagePercent: 24,
      modelName: 'Gemini 4 Neon (High)',
      isSubagent: true,
      compaction: { inProgress: false, status: 'idle' },
    },
    connected: true,
    compacting: false,
    hasSession: true,
    compactPrompt: '',
    isSubagent: true,
  });
  assert.equal(view.modelEl.style.display, '');
  assert.equal(view.modelEl.textContent, 'Gemini 4 Neon (High)');
});

test('TC-UNIT-04: surface-views.mjs renders Tier-3 Quick Popover (2-tab, keyboard nav, IME safety, fail-closed isTrusted) and Unified Settings Canvas (Desktop vs Remote Web)', () => {
  const { doc, El } = createUnitMockDom();
  const i18n = createInlineI18n('ko');
  let styleInjected = 0;
  const views = createSurfaceViews({
    doc,
    i18n,
    injectOverlayStyle: () => { styleInjected += 1; },
  });

  // 1. Quick Popover: 2-tab keyboard nav, over-max preset chip annotation, sorted breakdown, IME-safe Enter, fail-closed isTrusted
  const popContainer = new El('div', doc);
  const events = [];
  const popView = views.mountQuickPopover(popContainer, {
    initialTab: 'context',
    themeMode: 'dark',
    isRemoteWeb: false,
    handlers: {
      onTabChange: (tab) => events.push(['tab', tab]),
      onScopeChange: (scope) => events.push(['scope', scope]),
      onPresetChange: (preset) => events.push(['preset', preset]),
      onCustomLimitInput: (val) => events.push(['input', val]),
      onApplyLimit: () => events.push(['apply']),
      onOpenFullSettings: () => events.push(['open-full']),
      onToggleAutoCompact: (v) => events.push(['toggle-ac', v]),
      onSetAutoCompactWhileRunning: (m) => events.push(['mode', m]),
    },
  });
  assert.equal(styleInjected, 1);
  popView.update({
    snap: {
      maxContextTokens: 512000,
      effectiveLimit: 512000,
      customLimit: 980000,
      usedTokens: 100000,
      usagePercent: 19.5,
      limitSource: 'session',
      isClampedByHost: true,
      modelName: 'Gemini Neon',
      stepCount: 120,
      tokenBreakdown: [
        { label: 'System', tokens: 20000 },
        { label: 'Zero', tokens: 0 },
        { label: 'Chat Messages', tokens: 80000 },
      ],
    },
    scope: 'session',
    customLimit: '980000',
    preset: '980000',
    popupFeedback: 'Invalid',
    popupFeedbackIsErr: true,
    isRemoteWeb: false,
    globalSummaryText: '일괄 기본값 200.0K · 모델별 1개',
    autoCompact: true,
    autoCompactWhileRunning: 'defer',
    addonsList: [
      { id: 'p1', label: 'Plan', source: 'agent', enabled: true, runtime: false, delegated: false },
      { id: 'peer:mode', label: '번역:구글', source: 'ko-thought-translator', enabled: true, runtime: true, delegated: true },
    ],
  });

  const overMaxChip = popView
    .getElementById('ctx-preset-select')
    .childNodes.find((b) => b.getAttribute('data-preset-value') === '980000');
  assert.ok(overMaxChip.title.includes('512.0K'));
  assert.equal(popView.getElementById('ctx-custom-input').type, 'text');
  const bdList = popView.getElementById('ctx-breakdown-list');
  assert.equal(bdList.childNodes.length, 2, 'Zero-token items must be omitted');
  assert.ok(bdList.childNodes[0].textContent.includes('대화 메시지'));
  assert.ok(bdList.childNodes[1].textContent.includes('시스템'));
  assert.equal(popView.getElementById('ctx-feedback').getAttribute('data-variant'), 'danger');
  assert.equal(popView.getElementById('set-remote-bridge-sec'), null, 'Desktop popover must omit Remote Host Bridge');
  // Delegated add-on displays human-readable '자동 연동' instead of raw 'host.statusbar'
  const addonsListEl = popView.getElementById('set-addons-list');
  assert.ok(addonsListEl.textContent.includes('자동 연동'));
  assert.equal(addonsListEl.textContent.includes('host.statusbar'), false);

  // Untrusted click MUST be ignored (fail-closed)
  popView.getElementById('ctx-apply-btn').dispatchEvent({ type: 'click', isTrusted: false });
  assert.equal(events.length, 0);

  // IME composition Enter MUST be ignored; normal trusted Enter submits
  const ctxInput = popView.getElementById('ctx-custom-input');
  ctxInput.dispatchEvent({ type: 'keydown', key: 'Enter', isTrusted: true, isComposing: true });
  ctxInput.dispatchEvent({ type: 'keydown', key: 'Enter', isTrusted: true, keyCode: 229 });
  assert.equal(events.length, 0);
  ctxInput.dispatchEvent({ type: 'keydown', key: 'Enter', isTrusted: true, isComposing: false });
  assert.deepEqual(events[events.length - 1], ['apply']);

  // Keyboard tablist navigation (ArrowRight -> settings, ArrowLeft -> context, End -> settings, Home -> context) + direct tab clicks
  const tabList = popView.getElementById('pop-tabs');
  tabList.dispatchEvent({ type: 'keydown', key: 'ArrowRight', isTrusted: true });
  assert.equal(popView.getActiveTab(), 'settings');
  tabList.dispatchEvent({ type: 'keydown', key: 'ArrowLeft', isTrusted: true });
  assert.equal(popView.getActiveTab(), 'context');
  tabList.dispatchEvent({ type: 'keydown', key: 'End', isTrusted: true });
  assert.equal(popView.getActiveTab(), 'settings');
  tabList.dispatchEvent({ type: 'keydown', key: 'Home', isTrusted: true });
  assert.equal(popView.getActiveTab(), 'context');
  popView.getElementById('pop-tab-settings').click();
  assert.equal(popView.getActiveTab(), 'settings');
  popView.getElementById('pop-tab-context').click();
  assert.equal(popView.getActiveTab(), 'context');
  // Default preset chip & warn/danger/model/default hero states
  popView.getElementById('ctx-preset-select').childNodes[0].click();
  assert.deepEqual(events[events.length - 1], ['preset', '']);
  popView.update({
    snap: {
      modelName: 'Gemini Warn',
      stepCount: 5,
      usedTokens: 80000,
      effectiveLimit: 100000,
      maxContextTokens: 100000,
      usagePercent: 80,
      limitSource: 'model',
      tokenBreakdown: [],
    },
    isRemoteWeb: false,
    addonsList: [],
  });
  popView.update({
    snap: {
      modelName: 'Gemini Danger',
      stepCount: 9,
      usedTokens: 99700,
      effectiveLimit: 100000,
      maxContextTokens: 100000,
      usagePercent: 99.7,
      limitSource: 'default',
      exceededSoftLimit: false,
      tokenBreakdown: [],
    },
    isRemoteWeb: false,
    addonsList: [],
  });
  assert.ok(popView.rootEl.textContent.includes('99%'));
  popView.setTheme('light');
  assert.equal(popView.rootEl.getAttribute('data-agy-theme'), 'light');
  popView.dispose();

  // 2. Unified Settings Canvas: Remote Web shows read-only Host Bridge with zero URL/token inputs; stable model row identity & IME-safe Enter
  const remContainer = new El('div', doc);
  const canvasSubmits = [];
  const remView = views.mountSettingsCanvas(remContainer, {
    themeMode: 'dark',
    mode: 'full',
    isRemoteWeb: true,
    handlers: {
      onDefaultApply: () => canvasSubmits.push('default'),
      onModelSave: () => canvasSubmits.push('model'),
    },
  });
  remView.update({
    isRemoteWeb: true,
    remoteBridgeBadgeText: 'Host Bridge 미연결',
    remoteBridgeBadgeVariant: 'warning',
    remoteBridgeStatusText: i18n.t().remoteBridgeGuideDisconnected,
    remoteBridgeStatusVariant: 'warning',
    defaultCustomLimit: 200000,
    defaultLimitInput: '200000',
    modelLimits: [{ model: 'Gemini 4 Neon (High)', limit: 128000 }],
    currentModelName: 'Gemini 4 Neon (High)',
    sessionOverrideLimit: 256000,
    autoCompact: true,
    autoCompactWhileRunning: 'resume',
    addonsList: [],
  });
  // IME-safe Enter on Global Default & Per-Model limit inputs
  remView.getElementById('gm-default-input').dispatchEvent({ type: 'keydown', key: 'Enter', isTrusted: true, isComposing: true });
  remView.getElementById('gm-model-limit-input').dispatchEvent({ type: 'keydown', key: 'Enter', isTrusted: true, keyCode: 229 });
  assert.equal(canvasSubmits.length, 0);
  remView.getElementById('gm-default-input').dispatchEvent({ type: 'keydown', key: 'Enter', isTrusted: true });
  remView.getElementById('gm-model-limit-input').dispatchEvent({ type: 'keydown', key: 'Enter', isTrusted: true });
  assert.deepEqual(canvasSubmits, ['default', 'model']);
  remView.setTheme('light');
  assert.equal(remView.rootEl.getAttribute('data-agy-theme'), 'light');
  assert.ok(remView.getElementById('set-remote-bridge-sec'));
  assert.equal(remView.getElementById('set-remote-bridge-badge').textContent, 'Host Bridge 미연결');
  assert.ok(remView.getElementById('set-remote-bridge-status').textContent.includes('호스트 브리지'));
  assert.equal(remView.getElementById('set-remote-url'), null);
  assert.equal(remView.getElementById('set-remote-token'), null);
  assert.equal(remView.getElementById('set-compact-prompt'), null);
  assert.ok(remView.getElementById('set-compact-silent-note').textContent.includes('/compact'));
  assert.ok(remView.getElementById('gm-override-alert').textContent.includes('256.0K'));
  const firstRowRef = remView.getElementById('gm-models-list').childNodes[0];
  // Re-updating with same model preserves exact DOM node identity (focus stability)
  remView.update({
    isRemoteWeb: true,
    defaultCustomLimit: 200000,
    modelLimits: [{ model: 'Gemini 4 Neon (High)', limit: 192000 }],
    currentModelName: 'Gemini 4 Neon (High)',
    autoCompact: true,
    autoCompactWhileRunning: 'resume',
    addonsList: [],
  });
  assert.equal(remView.getElementById('gm-models-list').childNodes[0], firstRowRef);
  remView.dispose();
});

test('TC-UNIT-05: bar-controller.mjs coalesces refreshes, protects dirty drafts across polls, validates limit bounds, drives Tier-3 overlays & toasts, and cleans up on destroy', async () => {
  const { doc, El } = createUnitMockDom();
  const i18n = createInlineI18n('ko');
  const barView = createBarView({ doc, i18n });
  const surfaceViews = createSurfaceViews({ doc, i18n });
  const fakeHost = createFakeV3HostPort({ surface: 'desktop', doc, El });

  const snapshotDeferred = [];
  let compactError = null;
  let settingsUpdateError = null;
  const sentRequests = [];
  const api = {
    isConnected: () => true,
    abortAll() {},
    async post(pathname, body, signal) {
      sentRequests.push({ pathname, body });
      if (pathname === '/api/snapshot') {
        return new Promise((resolve, reject) => {
          if (signal) {
            signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
          }
          snapshotDeferred.push({ body, resolve });
        });
      }
      if (pathname === '/api/compact' && compactError) {
        const e = new Error(compactError.message);
        e.code = compactError.code;
        throw e;
      }
      if (pathname === '/api/settings/update') {
        if (settingsUpdateError) {
          const errToThrow = settingsUpdateError;
          settingsUpdateError = null;
          throw errToThrow;
        }
        return {
          locale: body.locale || 'ko',
          autoCompact: body.autoCompact ?? true,
          autoCompactWhileRunning: body.autoCompactWhileRunning || sharedState.autoCompactWhileRunning || 'resume',
          compactPrompt: body.compactPrompt ?? '',
          defaultCustomLimit: body.defaultCustomLimit ?? null,
          sessions: body.sessionLimit?.limit
            ? [{ sessionId: body.sessionLimit.sessionId, limit: body.sessionLimit.limit }]
            : [],
          customButtons: [],
          disabledRuntimeAddonIds: [],
        };
      }
      return { ok: true };
    },
  };

  const sharedState = {
    autoCompactEnabled: true,
    autoCompactWhileRunning: 'resume',
    compactPrompt: 'initial',
    defaultCustomLimit: 128000,
    modelLimits: [],
    sessionLimits: new Map([['sess-1', 256000]]),
    quotaState: null,
    fallbackSessionId: '',
  };

  const addons = createAddonRegistry({ api, onChange() {} });
  addons.applyPersistedSettings({
    customButtons: [{ id: 'p1', label: 'Plan', command: '/plan', enabled: true }],
  });
  const ctrl = createBarController({
    api,
    i18n,
    addons,
    barView,
    surfaceViews,
    hostPort: fakeHost.hostPort,
    sharedState,
    onSettingsChanged(updated) {
      if (typeof updated.compactPrompt === 'string') sharedState.compactPrompt = updated.compactPrompt;
      if (updated.defaultCustomLimit !== undefined) sharedState.defaultCustomLimit = updated.defaultCustomLimit;
      if (updated.autoCompactWhileRunning === 'resume' || updated.autoCompactWhileRunning === 'defer') {
        sharedState.autoCompactWhileRunning = updated.autoCompactWhileRunning;
      }
    },
    onBurstRequested() {},
  });

  const view1 = new El('div', doc);
  view1.setAttribute('data-cascade-id', 'sess-1');
  ctrl.setTargetView(view1);

  // Coalesce concurrent refreshes
  ctrl.refreshSnapshot();
  ctrl.refreshSnapshot();
  assert.equal(snapshotDeferred.length, 1);
  snapshotDeferred.shift().resolve({
    sessionId: 'sess-1',
    usedTokens: 50000,
    effectiveLimit: 256000,
    maxContextTokens: 512000,
    usagePercent: 19.5,
    autoCompactWhileRunning: 'resume',
  });
  await flush();
  assert.equal(snapshotDeferred.length, 1);
  snapshotDeferred.shift().resolve({
    sessionId: 'sess-1',
    usedTokens: 60000,
    effectiveLimit: 256000,
    maxContextTokens: 512000,
    usagePercent: 23.4,
  });
  await flush();

  // Open Tier-3 Quick Popover & verify dirty draft preserved across render
  const popHandle = ctrl.openContextPopup(barView.ctxBtn);
  const popup = fakeHost.getPopup();
  assert.ok(popup && popHandle, 'Opening popup must return handle');
  const ctxInp = popHandle.getElementById('ctx-custom-input');
  assert.equal(ctxInp.value, '256000');
  ctxInp.value = '180000';
  ctxInp.dispatchEvent({ type: 'input', target: ctxInp });
  ctrl.render();
  assert.equal(ctxInp.value, '180000', 'Dirty draft must survive background render');

  // Limit boundary rejection (<32000 and >980000)
  ctxInp.value = '31999';
  ctxInp.dispatchEvent({ type: 'input', target: ctxInp });
  popHandle.getElementById('ctx-apply-btn').click();
  await flush();
  assert.equal(sentRequests.filter((r) => r.pathname === '/api/settings/update').length, 0);
  assert.equal(popHandle.getElementById('ctx-feedback').hidden, false);

  ctxInp.value = '980001';
  ctxInp.dispatchEvent({ type: 'input', target: ctxInp });
  popHandle.getElementById('ctx-apply-btn').click();
  await flush();
  assert.equal(sentRequests.filter((r) => r.pathname === '/api/settings/update').length, 0);

  // Scope switch to default loads 128000; blank resets to null
  ctxInp.value = '';
  ctxInp.dispatchEvent({ type: 'input', target: ctxInp });
  popHandle
    .getElementById('ctx-scope-select')
    .childNodes.find((b) => b.getAttribute('data-ag-segment-value') === 'default')
    .click();
  assert.equal(ctxInp.value, '128000');
  ctxInp.value = '';
  ctxInp.dispatchEvent({ type: 'input', target: ctxInp });
  popHandle.getElementById('ctx-apply-btn').click();
  await flush();
  if (snapshotDeferred.length > 0) {
    snapshotDeferred.shift().resolve({
      sessionId: 'sess-1',
      usedTokens: 60000,
      effectiveLimit: 512000,
      maxContextTokens: 512000,
      usagePercent: 11.7,
    });
    await flush();
  }
  assert.ok(
    sentRequests.some((r) => r.pathname === '/api/settings/update' && r.body.defaultCustomLimit === null),
  );

  // Clicking settingsBtn switches open Quick Popover to 'settings' tab; Manage Limits opens unified Settings Canvas
  barView.settingsBtn.click();
  assert.equal(popHandle.getElementById('pop-tab-settings').getAttribute('aria-selected'), 'true');
  const settingsHandle = ctrl.openSettings();
  const settingsPage = fakeHost.getSettingsPage();
  assert.equal(settingsPage.openFlag, true);
  assert.equal(settingsPage.spec.showLocaleSwitch, true);
  assert.equal(typeof settingsPage.spec.getTitle, 'function');
  assert.equal(settingsPage.spec.getTitle(), '상태바');
  i18n.setLocale('en');
  assert.equal(settingsPage.spec.getTitle(), 'Statusbar');
  i18n.setLocale('ko');
  assert.equal(settingsPage.spec.getTitle(), '상태바');
  assert.ok(settingsHandle.getElementById('set-compact-silent-note'));
  assert.equal(settingsHandle.getElementById('set-compact-prompt'), null);

  settingsHandle.getElementById('set-autocompact-toggle').click();
  await flush();
  assert.ok(
    sentRequests.some((r) => r.pathname === '/api/settings/update' && r.body.autoCompact === false),
  );
  // Turn back on to test autoCompactWhileRunning segmented control
  settingsHandle.getElementById('set-autocompact-toggle').click();
  await flush();

  const addonRowBtns = settingsHandle.getElementById('set-addons-list').querySelectorAll('button');
  addonRowBtns[0].click(); // toggle p1
  await flush();
  assert.ok(
    sentRequests.some(
      (r) =>
        r.pathname === '/api/addons/toggle' &&
        r.body?.id === 'p1' &&
        r.body?.enabled === false &&
        r.body?.runtime === false,
    ),
    'toggle-addon must POST /api/addons/toggle with exact payload',
  );
  addonRowBtns[1].click(); // remove p1
  await flush();
  assert.ok(
    sentRequests.some((r) => r.pathname === '/api/addons/remove' && r.body?.id === 'p1'),
    'remove-addon must POST /api/addons/remove with exact payload',
  );

  // Settings autoCompactWhileRunning segmented switch -> optimistic render MUST NOT be clobbered by stale snapshot + POST + rollback on API failure
  const deferBtn = settingsHandle
    .getElementById('set-autocompact-mode')
    .childNodes.find((b) => b.getAttribute('data-ag-segment-value') === 'defer');
  const resumeBtn = settingsHandle
    .getElementById('set-autocompact-mode')
    .childNodes.find((b) => b.getAttribute('data-ag-segment-value') === 'resume');
  deferBtn.click();
  assert.equal(sharedState.autoCompactWhileRunning, 'defer', 'Optimistic update must survive synchronous render() while snapshot holds old mode');
  assert.equal(deferBtn.getAttribute('aria-pressed'), 'true');
  await flush();
  assert.equal(sharedState.autoCompactWhileRunning, 'defer');
  assert.equal(deferBtn.getAttribute('aria-pressed'), 'true');
  assert.ok(
    sentRequests.some(
      (r) => r.pathname === '/api/settings/update' && r.body?.autoCompactWhileRunning === 'defer',
    ),
  );
  // API error rollback: failed switch back to 'resume' restores 'defer' and sets error feedback
  settingsUpdateError = new Error('Simulated settings save error');
  resumeBtn.click();
  await flush();
  assert.equal(sharedState.autoCompactWhileRunning, 'defer', 'Failed autoCompactWhileRunning update must roll back to previous mode');
  assert.equal(deferBtn.getAttribute('aria-pressed'), 'true');
  assert.equal(settingsHandle.getElementById('set-feedback').hidden, false);

  // Global Context Limits default reset & per-model removal directly inline in unified Settings canvas (zero modal-on-modal)
  assert.equal(fakeHost.getModal(), null, 'Must NOT open a nested second modal over Settings');
  settingsUpdateError = null;
  sharedState.modelLimits = [{ model: 'Gemini 4 Neon (High)', limit: 128000 }];
  ctrl.render();
  const reqCountBeforeGlobalReset = sentRequests.length;
  settingsHandle.getElementById('gm-default-reset-btn').click();
  await flush();
  while (snapshotDeferred.length > 0) {
    snapshotDeferred.shift().resolve({
      sessionId: 'sess-1',
      usedTokens: 60000,
      effectiveLimit: 512000,
      maxContextTokens: 512000,
      usagePercent: 11.7,
    });
    await flush();
  }
  assert.ok(
    sentRequests
      .slice(reqCountBeforeGlobalReset)
      .some((r) => r.pathname === '/api/settings/update' && r.body?.defaultCustomLimit === null),
    'reset-default-limit must POST /api/settings/update with { defaultCustomLimit: null }',
  );
  const reqCountBeforeModelRemove = sentRequests.length;
  const delModelBtn = settingsHandle
    .getElementById('gm-models-list')
    .querySelectorAll('button')
    .find((b) => b.textContent === i18n.t().delBtn);
  delModelBtn.click();
  await flush();
  while (snapshotDeferred.length > 0) {
    snapshotDeferred.shift().resolve({
      sessionId: 'sess-1',
      usedTokens: 60000,
      effectiveLimit: 512000,
      maxContextTokens: 512000,
      usagePercent: 11.7,
    });
    await flush();
  }
  assert.ok(
    sentRequests
      .slice(reqCountBeforeModelRemove)
      .some(
        (r) =>
          r.pathname === '/api/settings/update' &&
          r.body?.modelLimit?.model === 'Gemini 4 Neon (High)' &&
          r.body?.modelLimit?.limit === null,
      ),
    'remove-model-limit must POST /api/settings/update with { modelLimit: { model, limit: null } }',
  );

  // Successful compact click triggers POST /api/compact, success toast, and follow-up snapshot refresh
  compactError = null;
  barView.compactBtn.click();
  await flush();
  while (snapshotDeferred.length > 0) {
    snapshotDeferred.shift().resolve({
      sessionId: 'sess-1',
      usedTokens: 40000,
      effectiveLimit: 256000,
      maxContextTokens: 512000,
      usagePercent: 15.6,
    });
    await flush();
  }
  assert.ok(fakeHost.toasts.some((t) => t.variant === 'success' && t.message === i18n.t().compactSent));

  // COMPACTION_IN_PROGRESS emits error toast WITHOUT duplicate inline status note when host toast is available
  compactError = { code: 'COMPACTION_IN_PROGRESS', message: 'busy' };
  barView.compactBtn.click();
  await flush();
  assert.equal(barView.barEl.querySelector('.agy-inline-status-note').textContent, '');
  assert.ok(fakeHost.toasts.some((t) => t.variant === 'error' && t.message === i18n.t().compactInProgress));

  // Fallback path without hostPort.showToast still surfaces inline status note
  const fallbackBarView = createBarView({ doc, i18n });
  const fallbackHost = { ...fakeHost.hostPort, showToast: undefined };
  const fallbackCtrl = createBarController({
    api,
    i18n,
    addons,
    barView: fallbackBarView,
    surfaceViews,
    hostPort: fallbackHost,
    sharedState,
    onSettingsChanged() {},
    onBurstRequested() {},
  });
  fallbackCtrl.setTargetView(view1);
  fallbackBarView.compactBtn.click();
  await flush();
  assert.equal(fallbackBarView.barEl.querySelector('.agy-inline-status-note').textContent, i18n.t().compactInProgress);
  fallbackCtrl.destroy();

  ctrl.destroy();
  assert.equal(fakeHost.getPopup(), null);
  assert.equal(fakeHost.getSettingsPage(), null);
});

test('TC-UNIT-05b (v3.1.1): bar-controller.mjs shows read-only Host Bridge guidance when offline or on ERR_REMOTE_HOST_NOT_CONNECTED, and renders live data when Host Bridge is connected', async () => {
  const { doc, El } = createUnitMockDom();
  const i18n = createInlineI18n('ko');
  const barView = createBarView({ doc, i18n });
  const surfaceViews = createSurfaceViews({ doc, i18n });
  const fakeHost = createFakeV3HostPort({ surface: 'remote-web', doc, El });

  let bridgeConnected = false;
  let bridgeBaseUrl = '';
  let configured = false;
  let connected = false;
  let returnBridgeOfflineErr = false;
  let postCount = 0;
  const api = {
    isConfigured: () => configured,
    isConnected: () => connected,
    abortAll() {},
    async post(pathname) {
      postCount += 1;
      if (returnBridgeOfflineErr) {
        connected = false;
        const err = new Error('ERR_REMOTE_HOST_NOT_CONNECTED');
        err.code = 'ERR_REMOTE_HOST_NOT_CONNECTED';
        throw err;
      }
      connected = true;
      if (pathname === '/api/snapshot') {
        return {
          sessionId: 'sess-remote-unit',
          usedTokens: 64000,
          effectiveLimit: 200000,
          maxContextTokens: 512000,
          usagePercent: 32,
          compaction: { inProgress: false, lastError: null },
        };
      }
      return {};
    },
  };

  const sharedState = {
    autoCompactEnabled: true,
    compactPrompt: '',
    defaultCustomLimit: null,
    modelLimits: [],
    sessionLimits: new Map(),
    quotaState: null,
    fallbackSessionId: 'sess-remote-unit',
  };
  const addons = createAddonRegistry({ api, onChange() {} });
  const ctrl = createBarController({
    api,
    i18n,
    addons,
    barView,
    surfaceViews,
    hostPort: fakeHost.hostPort,
    sharedState,
    isRemoteWeb: true,
    getRemoteBridgeState: () => ({ connected: bridgeConnected, baseUrl: bridgeBaseUrl }),
    onSettingsChanged() {},
    onBurstRequested() {},
  });

  // 1. Disconnected Host Bridge: zero polling, bar shows Host Bridge offline, Settings shows read-only guidance
  ctrl.render();
  await ctrl.refreshSnapshot();
  assert.equal(postCount, 0);
  assert.equal(barView.ctxBtn.textContent, i18n.t().remoteSetupNeeded);
  const settingsHandle = ctrl.openSettings();
  const settingsPage = fakeHost.getSettingsPage();
  assert.equal(settingsPage.openFlag, true);
  assert.equal(settingsHandle.getElementById('set-remote-url'), null);
  assert.equal(settingsHandle.getElementById('set-remote-token'), null);
  assert.equal(settingsHandle.getElementById('set-remote-bridge-badge').textContent, i18n.t().remoteBridgeBadgeOffline);
  assert.equal(settingsHandle.getElementById('set-remote-bridge-status').textContent, i18n.t().remoteBridgeGuideDisconnected);

  // 2. Host Bridge connected + Sidecar active: renders snapshot and connected status inside conversation view
  const remoteConvView = new El('div', doc);
  remoteConvView.setAttribute('data-testid', 'conversation-view');
  remoteConvView.setAttribute('data-cascade-id', 'remote-session');
  ctrl.setTargetView(remoteConvView);
  bridgeConnected = true;
  bridgeBaseUrl = 'http://127.0.0.1:19384';
  configured = true;
  await ctrl.refreshSnapshot();
  assert.equal(postCount, 1);
  assert.ok(barView.ctxBtn.textContent.includes('64.0K'));
  assert.equal(settingsHandle.getElementById('set-remote-bridge-badge').textContent, i18n.t().remoteBridgeBadgeConnected);
  assert.ok(settingsHandle.getElementById('set-remote-bridge-status').textContent.includes('http://127.0.0.1:19384'));

  // 3. Runtime ERR_REMOTE_HOST_NOT_CONNECTED clears stale snapshot and displays Host Bridge guidance
  returnBridgeOfflineErr = true;
  await ctrl.refreshSnapshot();
  assert.equal(barView.ctxBtn.textContent, i18n.t().remoteSetupNeeded);
  assert.equal(settingsHandle.getElementById('set-remote-bridge-badge').textContent, i18n.t().remoteBridgeBadgeOffline);
  assert.equal(settingsHandle.getElementById('set-remote-bridge-status').textContent, i18n.t().remoteBridgeGuideDisconnected);

  ctrl.destroy();
});

test('TC-UNIT-06: bootstrap.mjs picks visible input box, provides host.statusbar service, registers commands, and tears down cleanly', async () => {
  const { doc, El } = createUnitMockDom();
  const vHidden = new El('div', doc);
  vHidden.setAttribute('data-testid', 'conversation-view');
  vHidden.setAttribute('data-cascade-id', 'sess-hidden');
  const bHidden = new El('div', doc);
  bHidden.setAttribute('data-testid', 'agent-input-box');
  bHidden.visible = false;
  bHidden.offsetParent = null;
  vHidden.appendChild(bHidden);
  doc.body.appendChild(vHidden);

  const vVis = new El('div', doc);
  vVis.setAttribute('data-testid', 'conversation-view');
  vVis.setAttribute('data-cascade-id', 'sess-visible');
  const bVis = new El('div', doc);
  bVis.setAttribute('data-testid', 'agent-input-box');
  vVis.appendChild(bVis);
  doc.body.appendChild(vVis);

  const disposers = [];
  const slotEl = new El('div', doc);
  slotEl.setAttribute('data-mock-host-owner', 'antigravity-statusbar');
  let styleRemoved = false;
  let slotUnmounted = false;
  const fakeHost = createFakeV3HostPort({ surface: 'desktop' });
  const localeListeners = new Set();
  let currentHostLocale = 'en';
  const hostPort = {
    ...fakeHost.hostPort,
    hostI18n: {
      getLocale: () => currentHostLocale,
      onDidChange(cb) {
        localeListeners.add(cb);
        return () => localeListeners.delete(cb);
      },
    },
    mountSlot(parentEl) {
      parentEl.appendChild(slotEl);
      return slotEl;
    },
    unmountSlot() {
      slotUnmounted = true;
      slotEl.remove();
      return true;
    },
    removeStyle() {
      styleRemoved = true;
      return true;
    },
    onDispose(fn) {
      disposers.push(fn);
    },
  };

  let aborted = false;
  const apiPosts = [];
  const api = {
    isConnected: () => true,
    abortAll() { aborted = true; },
    async post(pathname, body) {
      apiPosts.push({ pathname, body });
      if (pathname === '/api/settings/get') {
        // Stale Sidecar locale ('ko') must NEVER overwrite Extenra Host's authoritative 'en' locale on boot
        return { locale: 'ko', autoCompact: true, customButtons: [], disabledRuntimeAddonIds: [] };
      }
      return {};
    },
  };
  const i18n = createInlineI18n('ko');
  const addons = createAddonRegistry({ api, onChange() {} });
  const win = { location: { reload() {} } };

  const runtime = startAddonStatusbar({
    hostPort,
    api,
    i18n,
    addons,
    createBarViewFn: createBarView,
    createSurfaceViewsFn: createSurfaceViews,
    createBarControllerFn: createBarController,
    doc,
    win,
    cssText: STATUSBAR_STYLES,
    styleId: STATUSBAR_STYLE_ID,
    pollConfig: { normalPollMs: 60000, quotaPollMs: 60000 },
  });

  try {
    await flush(30);
    assert.equal(slotEl.parentNode, bVis);
    assert.equal('statusbarAddons' in win, false, 'Must never expose window.statusbarAddons global');
    assert.ok(fakeHost.services.has('host.statusbar'), 'Must provide host.statusbar service');
    assert.deepEqual(fakeHost.services.get('host.statusbar').opts, {
      allowedCallers: [],
      visibility: 'host-only',
    });
    const brokerSvc = fakeHost.services.get('host.statusbar').impl;
    const brokerHandle = brokerSvc.registerItem({ pluginId: 'host-peer', id: 'p1', label: 'Init' });
    assert.equal('ownerToken' in brokerHandle, false, 'Host broker must not expose internal ownerToken');
    assert.equal(brokerSvc.updateItem('host-peer', 'p1', { label: 'Updated' }), true);
    assert.equal(brokerSvc.updateItem('host-peer', 'missing', { label: 'Noop' }), false);
    assert.equal(brokerSvc.updateItem('host-peer', 'p1', { label: 'WrongToken' }, Symbol('wrong')), false);
    assert.equal(brokerSvc.removeItem('host-peer', 'p1', Symbol('wrong')), false);
    assert.equal(brokerSvc.removeItem('host-peer', 'p1'), true);
    assert.equal(brokerSvc.removeItem('host-peer', 'p1'), false);
    const brokerHandle2 = brokerSvc.registerItem({ pluginId: 'host-peer', id: 'p1', label: 'Init2' });
    brokerHandle2.dispose();
    assert.equal(brokerSvc.updateItem('host-peer', 'p1', { label: 'AfterDispose' }), false);
    assert.equal(fakeHost.commands.has('open-settings'), true);
    assert.equal(fakeHost.commands.has('compact-now'), true);
    assert.equal(localeListeners.size, 1, 'Must subscribe to hostPort.hostI18n.onDidChange');
    assert.equal(i18n.getLocale(), 'en', 'Boot-time stale Sidecar locale must NOT overwrite Extenra Host locale');
    assert.ok(
      apiPosts.some((p) => p.pathname === '/api/settings/update' && p.body?.locale === 'en'),
      'Must sync authoritative host locale back to Sidecar on mismatch',
    );
    currentHostLocale = 'ko';
    for (const cb of localeListeners) cb('ko');
    assert.equal(i18n.getLocale(), 'ko', 'Host global locale broadcast must switch statusbar locale immediately');
    assert.ok(fakeHost.commands.get('open-settings').getLabel().includes('설정'));
    currentHostLocale = 'en';
    for (const cb of localeListeners) cb('en');
    assert.equal(i18n.getLocale(), 'en');
    assert.ok(fakeHost.commands.get('open-settings').getLabel().includes('Settings'));

    assert.equal(disposers.length, 1);
    disposers[0]();
    assert.equal(localeListeners.size, 0, 'dispose() must unsubscribe hostI18n.onDidChange');
    assert.equal(aborted, true);
    assert.equal(slotUnmounted, true);
    assert.equal(styleRemoved, true);
    assert.equal(fakeHost.services.has('host.statusbar'), false);
    assert.equal(fakeHost.commands.size, 0);
    assert.equal(win.statusbarAddons, undefined);
    assert.equal(doc.getListenerCount('focusin'), 0);
  } finally {
    runtime.dispose();
  }

  // Standby bootstrap unit check
  const standbyDisposers = [];
  let reloaded = 0;
  const standbyHost = {
    pluginId: 'antigravity-statusbar',
    surface: 'desktop',
    slotId: 'antigravity-statusbar.root',
    mountSlot(parentEl) {
      parentEl.appendChild(slotEl);
      return slotEl;
    },
    unmountSlot() { slotEl.remove(); return true; },
    injectStyle() {},
    removeStyle() { return true; },
    onDispose(fn) { standbyDisposers.push(fn); },
  };
  startStandbyStatusbar({
    hostPort: standbyHost,
    i18n: createInlineI18n('en'),
    doc,
    win: { location: { reload() { reloaded += 1; } } },
    cssText: STATUSBAR_STYLES,
    styleId: STATUSBAR_STYLE_ID,
  });
  slotEl.querySelector('.agy-inline-btn').click();
  assert.equal(reloaded, 1);
  standbyDisposers[0]();
  assert.equal(slotEl.parentNode, null);
});

test('TC-UNIT-06c (v3.3.0): bootstrap.mjs force-refreshes /api/quota on click, visibilitychange/focus, and expired resetTime, and cleans up listeners on dispose', async () => {
  const { doc, El } = createUnitMockDom();
  doc.hidden = false;
  const viewEl = new El('div', doc);
  viewEl.setAttribute('data-testid', 'conversation-view');
  viewEl.setAttribute('data-cascade-id', 'sess-quota-1');
  const boxEl = new El('div', doc);
  boxEl.setAttribute('data-testid', 'agent-input-box');
  viewEl.appendChild(boxEl);
  doc.body.appendChild(viewEl);

  const slotEl = new El('div', doc);
  slotEl.setAttribute('data-mock-host-owner', 'antigravity-statusbar');
  const fakeHost = createFakeV3HostPort({ surface: 'desktop' });
  const hostPort = {
    ...fakeHost.hostPort,
    mountSlot(parentEl) {
      parentEl.appendChild(slotEl);
      return slotEl;
    },
    unmountSlot() {
      slotEl.remove();
      return true;
    },
  };

  const quotaCalls = [];
  let quotaReturnCount = 0;
  const pastIso = new Date(Date.now() - 60_000).toISOString();
  const futureIso = new Date(Date.now() + 3_600_000).toISOString();
  const api = {
    isConnected: () => true,
    isConfigured: () => true,
    abortAll() {},
    async post(pathname, body) {
      if (pathname === '/api/quota') {
        quotaCalls.push(body);
        quotaReturnCount += 1;
        if (quotaReturnCount === 1) {
          return {
            available: true,
            stale: false,
            groups: [
              {
                label: 'Gemini Models',
                buckets: [{ window: '5h', remainingPercent: 0, resetTime: pastIso }],
              },
            ],
          };
        }
        return {
          available: true,
          stale: false,
          groups: [
            {
              label: 'Gemini Models',
              buckets: [{ window: '5h', remainingPercent: 100, resetTime: futureIso }],
            },
          ],
        };
      }
      if (pathname === '/api/snapshot') {
        return {
          sessionId: 'sess-quota-1',
          usedTokens: 10_000,
          effectiveLimit: 200_000,
          maxContextTokens: 200_000,
          usagePercent: 5,
          modelName: 'Neon High',
          compaction: { inProgress: false, status: 'idle' },
        };
      }
      return {};
    },
  };

  const winListeners = new Map();
  const win = {
    location: { reload() {} },
    addEventListener(type, fn) {
      if (!winListeners.has(type)) winListeners.set(type, new Set());
      winListeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      winListeners.get(type)?.delete(fn);
    },
    dispatchEvent(evt) {
      for (const fn of winListeners.get(evt.type) || []) fn(evt);
    },
  };

  const runtime = startAddonStatusbar({
    hostPort,
    api,
    i18n: createInlineI18n('ko'),
    addons: createAddonRegistry({ api, onChange() {} }),
    createBarViewFn: createBarView,
    createSurfaceViewsFn: createSurfaceViews,
    createBarControllerFn: createBarController,
    doc,
    win,
    cssText: STATUSBAR_STYLES,
    styleId: STATUSBAR_STYLE_ID,
    pollConfig: {
      normalPollMs: 40,
      quotaPollMs: 60_000,
      quotaExpiredRetryMs: 10,
      quotaFocusThrottleMs: 10,
    },
  });

  try {
    await flush();
    await new Promise((r) => setTimeout(r, 80));
    await flush();
    assert.ok(quotaCalls.some((b) => b && b.forceRefresh === true));
    const metricsAfterAuto = slotEl.querySelectorAll('.agy-inline-metric');
    assert.ok(metricsAfterAuto[1].textContent.includes('5시간 한도 100%'));

    const beforeClick = quotaCalls.length;
    metricsAfterAuto[1].click();
    await flush();
    assert.equal(quotaCalls.length, beforeClick + 1);
    assert.deepEqual(quotaCalls[quotaCalls.length - 1], { forceRefresh: true });

    await new Promise((r) => setTimeout(r, 20));
    const beforeFocus = quotaCalls.length;
    win.dispatchEvent({ type: 'focus' });
    await flush();
    assert.equal(quotaCalls.length, beforeFocus + 1);
    assert.deepEqual(quotaCalls[quotaCalls.length - 1], { forceRefresh: true });
  } finally {
    runtime.dispose();
  }

  assert.equal(doc.getListenerCount('visibilitychange'), 0);
  assert.equal(winListeners.get('focus')?.size || 0, 0);
});

test('TC-UNIT-06b: subagent views stay pinned without fallback fluctuation, fail closed when unattributed, and Remote Web fallback prefers non-subagent', async () => {
  // 1. Subagent tab stays pinned to sub-A
  {
    const { doc, El } = createUnitMockDom();
    const subView = new El('div', doc);
    subView.setAttribute('data-testid', 'subagent-tab-conversation');
    subView.setAttribute('data-cascade-id', 'sub-A');
    const subBox = new El('div', doc);
    subBox.setAttribute('data-testid', 'agent-input-box');
    subView.appendChild(subBox);
    doc.body.appendChild(subView);

    const slotEl = new El('div', doc);
    slotEl.setAttribute('data-mock-host-owner', 'antigravity-statusbar');
    const fakeHost = createFakeV3HostPort({ surface: 'desktop' });
    const hostPort = {
      ...fakeHost.hostPort,
      mountSlot(parentEl) {
        parentEl.appendChild(slotEl);
        return slotEl;
      },
      unmountSlot() {
        slotEl.remove();
        return true;
      },
    };

    const requestedSnapshotIds = [];
    const api = {
      isConnected: () => true,
      abortAll() {},
      async post(pathname, body) {
        if (pathname === '/api/sessions') {
          return { sessions: [{ sessionId: 'main-1', isSubagent: false }, { sessionId: 'sub-A', isSubagent: true }] };
        }
        if (pathname === '/api/snapshot') {
          requestedSnapshotIds.push(body.sessionId);
          return { sessionId: body.sessionId, usedTokens: 45000, effectiveLimit: 200000, maxContextTokens: 512000, usagePercent: 22.5 };
        }
        return {};
      },
    };

    const runtime = startAddonStatusbar({
      hostPort,
      api,
      i18n: createInlineI18n('ko'),
      addons: createAddonRegistry({ api, onChange() {} }),
      createBarViewFn: createBarView,
      createSurfaceViewsFn: createSurfaceViews,
      createBarControllerFn: createBarController,
      doc,
      win: { location: { reload() {} } },
      cssText: STATUSBAR_STYLES,
      styleId: STATUSBAR_STYLE_ID,
      pollConfig: { normalPollMs: 25, quotaPollMs: 60000 },
    });
    try {
      await flush(100);
      assert.ok(requestedSnapshotIds.length >= 2);
      assert.ok(requestedSnapshotIds.every((id) => id === 'sub-A'));
    } finally {
      runtime.dispose();
    }
  }

  // 2. Unattributed subagent view fails closed
  {
    const { doc, El } = createUnitMockDom();
    const i18n = createInlineI18n('ko');
    const barView = createBarView({ doc, i18n });
    const surfaceViews = createSurfaceViews({ doc, i18n });
    const fakeHost = createFakeV3HostPort({ surface: 'desktop', doc, El });
    const calls = [];
    const api = {
      isConnected: () => true,
      abortAll() {},
      async post(pathname, body) {
        calls.push({ pathname, body });
        return { sessionId: 'main-1', usedTokens: 90000, effectiveLimit: 200000, maxContextTokens: 512000, usagePercent: 45 };
      },
    };
    const ctrl = createBarController({
      api,
      i18n,
      addons: createAddonRegistry({ api, onChange() {} }),
      barView,
      surfaceViews,
      hostPort: fakeHost.hostPort,
      sharedState: {
        autoCompactEnabled: true,
        compactPrompt: '',
        defaultCustomLimit: null,
        modelLimits: [],
        sessionLimits: new Map(),
        quotaState: null,
        fallbackSessionId: 'main-1',
      },
      onSettingsChanged() {},
      onBurstRequested() {},
    });
    const unattrSub = new El('div', doc);
    unattrSub.setAttribute('data-testid', 'subagent-tab-conversation');
    ctrl.setTargetView(unattrSub);
    await flush(20);
    assert.equal(calls.length, 0);
    ctrl.destroy();
  }

  // 3. Remote Web active conversation fallback prefers latest non-subagent session (while Home/no-conversation stays empty)
  {
    const { doc, El } = createUnitMockDom();
    const convView = new El('div', doc);
    convView.setAttribute('data-testid', 'conversation-view');
    convView.setAttribute('data-cascade-id', 'remote-session');
    const convBox = new El('div', doc);
    convBox.setAttribute('data-testid', 'agent-input-box');
    convBox.offsetParent = doc.body;
    convView.appendChild(convBox);
    doc.body.appendChild(convView);
    const slotEl = new El('div', doc);
    slotEl.setAttribute('data-mock-host-owner', 'antigravity-statusbar');
    const fakeHost = createFakeV3HostPort({ surface: 'remote-web' });
    const hostPort = {
      ...fakeHost.hostPort,
      capabilities: {
        hasLocalLoopback: true,
        hasRemoteHostBridge: true,
        hasNetHttps: false,
        hasSettingsBridge: true,
      },
      mountSlot() {
        doc.body.appendChild(slotEl);
        return slotEl;
      },
      unmountSlot() {
        slotEl.remove();
        return true;
      },
    };
    const snapIds = [];
    const api = {
      isConfigured: () => true,
      isConnected: () => true,
      abortAll() {},
      async post(pathname, body) {
        if (pathname === '/api/sessions') {
          return {
            sessions: [
              { sessionId: 'sub-bg-1', isSubagent: true },
              { sessionId: 'main-primary', isSubagent: false },
            ],
          };
        }
        if (pathname === '/api/snapshot') {
          snapIds.push(body.sessionId);
          return { sessionId: body.sessionId, usedTokens: 32000, effectiveLimit: 200000, maxContextTokens: 512000, usagePercent: 16 };
        }
        return {};
      },
    };
    const runtime = startAddonStatusbar({
      hostPort,
      api,
      i18n: createInlineI18n('ko'),
      addons: createAddonRegistry({ api, onChange() {} }),
      createBarViewFn: createBarView,
      createSurfaceViewsFn: createSurfaceViews,
      createBarControllerFn: createBarController,
      doc,
      win: { location: { reload() {} } },
      cssText: STATUSBAR_STYLES,
      styleId: STATUSBAR_STYLE_ID,
      pollConfig: { normalPollMs: 60000, quotaPollMs: 60000 },
    });
    try {
      await flush(40);
      assert.deepEqual(snapIds, ['main-primary']);
    } finally {
      runtime.dispose();
    }
  }
});

test('TC-UNIT-07: api-client, i18n dictionary symmetry, and slim v3 styles checks', async () => {
  assert.equal(STATUSBAR_STYLE_ID, 'statusbar-main');
  assert.ok(STATUSBAR_STYLES.includes('.agy-inline-statusbar'));
  assert.ok(STATUSBAR_STYLES.includes('--ag-accent'));
  assert.ok(STATUSBAR_STYLES.includes('margin-left: auto;'));
  assert.ok(STATUSBAR_STYLES.includes('justify-content: flex-end;'));
  assert.ok(STATUSBAR_STYLES.includes('.agy-inline-status-note:empty'));
  assert.equal(STATUSBAR_STYLES.includes('.agy-inline-popover'), false);
  assert.ok(OVERLAY_SURFACE_STYLES.includes('.agy-surface'));
  assert.ok(OVERLAY_SURFACE_STYLES.includes('prefers-reduced-motion: reduce'));
  for (const tok of [
    '--ag-accent-subtle',
    '--ag-success-subtle',
    '--ag-warning-subtle',
    '--ag-danger-subtle',
    '--ag-hover-bg',
    '--ag-surface-alt',
  ]) {
    assert.ok(OVERLAY_SURFACE_STYLES.includes(tok), `surface-styles must map ${tok}`);
  }
  assert.ok(STATUSBAR_STYLES.includes('--ag-accent-subtle'));
  assert.ok(STATUSBAR_STYLES.includes('--ag-danger-subtle'));
  assert.ok(STATUSBAR_STYLES.includes('--ag-hover-bg'));
  assert.ok(STATUSBAR_STYLES.includes('--ag-surface-alt'));

  const koI18n = createInlineI18n('ko');
  const enI18n = createInlineI18n('en');
  assert.deepEqual(Object.keys(koI18n.t()).sort(), Object.keys(enI18n.t()).sort());
  assert.equal(koI18n.formatTokens(-1), '--');
  assert.equal(koI18n.formatTokens(500), '500');

  const preAbort = new AbortController();
  preAbort.abort();
  const api = createSidecarApiClient({
    baseUrl: 'http://127.0.0.1:41111',
    token: TEST_TOKEN,
    fetchImpl: async (url) => {
      if (url.endsWith('/err-json')) {
        return {
          ok: false,
          status: 409,
          async json() { return { error: { code: 'COMPACTION_IN_PROGRESS', message: 'Busy' } }; },
        };
      }
      return { ok: true, status: 200, async json() { return { ok: true }; } };
    },
  });
  await assert.rejects(() => api.post('/any', {}, preAbort.signal), /aborted/);
  await assert.rejects(
    () => api.post('/err-json', {}),
    (err) => err.status === 409 && err.code === 'COMPACTION_IN_PROGRESS',
  );
  api.abortAll();
});

test('TC-UNIT-08 (v3.7.0): Extenra v3.5.0 adoption — Light Mode boot getMode(), api-client signal/ERR_NET_ABORTED/resp.json(), onVisibilityChange blur filter, queryAnchor fallback, auto canvas tokens, managed timers & DisposableStore, and anchorRect', async () => {
  // 1. api-client: forwards signal, converts aborted/ERR_NET_ABORTED to AbortError without flipping connected, prefers resp.json()
  let receivedSignal = null;
  let netCallMode = 'json-ok';
  const netApi = createSidecarApiClient({
    baseUrl: 'http://127.0.0.1:41234',
    token: TEST_TOKEN,
    fetchImpl: null,
    netFetchImpl: async (_url, init) => {
      receivedSignal = init.signal;
      if (netCallMode === 'json-ok') {
        return {
          ok: true,
          status: 200,
          async json() {
            return { used: 42000 };
          },
        };
      }
      if (netCallMode === 'json-bad') {
        return {
          ok: true,
          status: 200,
          async json() {
            throw new SyntaxError('invalid json');
          },
        };
      }
      return {
        ok: false,
        aborted: true,
        reason: 'ERR_NET_ABORTED',
      };
    },
  });
  const okRes = await netApi.post('/api/snapshot', { sessionId: 's1' });
  assert.deepEqual(okRes, { used: 42000 });
  assert.ok(receivedSignal && typeof receivedSignal.aborted === 'boolean');
  assert.equal(netApi.isConnected(), true);

  netCallMode = 'json-bad';
  await assert.rejects(
    () => netApi.post('/api/snapshot', { sessionId: 's1' }),
    (err) => err?.code === 'ERR_INVALID_JSON_RESPONSE',
  );

  netCallMode = 'aborted';
  await assert.rejects(
    () => netApi.post('/api/snapshot', { sessionId: 's1' }),
    (err) => err?.name === 'AbortError',
  );
  assert.equal(netApi.isConnected(), true, 'ERR_NET_ABORTED must NOT falsely disconnect API client');

  // 2. Light Mode boot via hostPort.theme.getMode() + legacy theme.get() fallback + anchorRect forwarding + managed timers
  const { doc, El } = createUnitMockDom();
  const i18n = createInlineI18n('ko');
  const barView = createBarView({ doc, i18n });
  const surfaceViews = createSurfaceViews({ doc, i18n });
  const addons = createAddonRegistry({ api: netApi, onChange() {} });
  let capturedPlacement = null;
  let managedSetTimeoutCount = 0;
  let managedClearTimeoutCount = 0;
  let nextTimerId = 1;
  const pendingTimerFns = new Map();
  const fakeLightHost = createFakeV3HostPort({ surface: 'desktop', doc, El });
  const lightHostPort = {
    ...fakeLightHost.hostPort,
    showToast: undefined,
    theme: {
      getMode: () => 'light',
      onDidChange: () => () => {},
    },
    setTimeout(fn) {
      managedSetTimeoutCount += 1;
      const id = nextTimerId++;
      pendingTimerFns.set(id, fn);
      return id;
    },
    clearTimeout(id) {
      managedClearTimeoutCount += 1;
      pendingTimerFns.delete(id);
    },
    openPopup(opts) {
      capturedPlacement = opts.placement;
      return fakeLightHost.hostPort.openPopup(opts);
    },
  };
  const flushManagedTimers = () => {
    const fns = Array.from(pendingTimerFns.values());
    pendingTimerFns.clear();
    for (const fn of fns) fn();
  };
  barView.ctxBtn.getBoundingClientRect = () => ({ left: 10, top: 20, width: 80, height: 24, right: 90, bottom: 44 });
  const timerApi = {
    isConnected: () => true,
    isConfigured: () => true,
    abortAll() {},
    async post() {
      return { autoCompact: true };
    },
  };
  const ctrl = createBarController({
    api: timerApi,
    i18n,
    addons,
    barView,
    surfaceViews,
    hostPort: lightHostPort,
    sharedState: {
      autoCompactEnabled: true,
      autoCompactWhileRunning: 'resume',
      defaultCustomLimit: null,
      modelLimits: [],
      sessionLimits: new Map(),
      quotaState: null,
      fallbackSessionId: 's-light',
    },
  });
  const lightConv = new El('div', doc);
  lightConv.setAttribute('data-testid', 'conversation-view');
  lightConv.setAttribute('data-cascade-id', 's-light');
  ctrl.setTargetView(lightConv);
  const pop = ctrl.openContextPopup(barView.ctxBtn, 'context');
  assert.ok(pop);
  assert.equal(capturedPlacement.anchorEl, barView.ctxBtn);
  assert.deepEqual(capturedPlacement.anchorRect, { left: 10, top: 20, width: 80, height: 24, right: 90, bottom: 44 });
  const popSurface = pop.bodyEl.querySelector('.agy-surface');
  assert.equal(popSurface.getAttribute('data-agy-theme'), 'light', 'Must boot directly in light mode via theme.getMode()');
  // Exercise managed setTimeout/clearTimeout replacement & expiry across note, popup, modal, and settings feedback
  await ctrl.triggerCompact();
  await ctrl.triggerCompact();
  flushManagedTimers();
  assert.equal(barView.barEl.querySelector('.agy-inline-status-note').textContent, '');

  const limitInput = pop.getElementById('ctx-custom-input');
  const applyBtn = pop.getElementById('ctx-apply-btn');
  limitInput.value = '999';
  limitInput.dispatchEvent({ type: 'input' });
  applyBtn.click({ isTrusted: true });
  applyBtn.click({ isTrusted: true });
  flushManagedTimers();

  const modal = ctrl.openGlobalLimits();
  assert.ok(modal);
  const saveModelBtn = modal.getElementById('gm-model-save-btn');
  saveModelBtn.click({ isTrusted: true });
  saveModelBtn.click({ isTrusted: true });
  flushManagedTimers();

  const settings = ctrl.openSettings();
  assert.ok(settings);
  const autoSwitch = settings.getElementById('set-autocompact-toggle');
  autoSwitch.click({ isTrusted: true });
  await flush(10);
  autoSwitch.click({ isTrusted: true });
  await flush(10);
  flushManagedTimers();

  await ctrl.triggerCompact();
  ctrl.destroy();
  assert.ok(managedSetTimeoutCount >= 8, `Expected managed timers to schedule, got ${managedSetTimeoutCount}`);
  assert.ok(managedClearTimeoutCount >= 4, `Expected managed timers to cancel/replace, got ${managedClearTimeoutCount}`);

  // Legacy theme.get() fallback
  const legacyBarView = createBarView({ doc, i18n });
  const legacyCtrl = createBarController({
    api: netApi,
    i18n,
    addons,
    barView: legacyBarView,
    surfaceViews,
    hostPort: {
      ...fakeLightHost.hostPort,
      theme: { get: () => ({ mode: 'light' }) },
    },
    sharedState: {
      autoCompactEnabled: true,
      autoCompactWhileRunning: 'resume',
      defaultCustomLimit: null,
      modelLimits: [],
      sessionLimits: new Map(),
      quotaState: null,
      fallbackSessionId: '',
    },
  });
  const legacyPop = legacyCtrl.openContextPopup(legacyBarView.ctxBtn, 'context');
  assert.equal(legacyPop.bodyEl.querySelector('.agy-surface').getAttribute('data-agy-theme'), 'light');
  legacyCtrl.destroy();

  // 3. bootstrap.mjs Extenra v3.5.0 paths: auto canvas tokens, onVisibilityChange blur filter, queryAnchor fallback,
  //    mountToActiveBox idempotency, getLanguage(), getRemoteBridgeState/onRemoteBridgeChange, DisposableStore & managed timers
  const { doc: doc35, El: El35 } = createUnitMockDom();
  const anchorView = new El35('div', doc35);
  const anchorComposer = new El35('div', doc35);
  // Note: intentionally no [data-testid="agent-input-box"] and no [data-testid="conversation-view"]
  // so both queryAnchor('active-composer') and queryAnchor('conversation-view') fallbacks trigger!
  anchorView.appendChild(anchorComposer);
  doc35.body.appendChild(anchorView);
  const queriedAnchors = [];

  const slot35 = new El35('div', doc35);
  slot35.setAttribute('data-mock-host-owner', 'antigravity-statusbar');
  let mountSlotCount = 0;
  let injectStyleCount = 0;
  let tokenCssCalls = 0;
  let visibleFlag = true;
  let visCb = null;
  let bridgeCb = null;
  let themeCb = null;
  let storeDisposed = false;
  const storeItems = [];
  let hostSetTimeoutCalls = 0;
  let hostClearTimeoutCalls = 0;
  let hostSetIntervalCalls = 0;
  let hostClearIntervalCalls = 0;

  const fakeV35 = createFakeV3HostPort({ surface: 'remote-web' });
  const v35HostPort = {
    ...fakeV35.hostPort,
    hostVersion: '3.5.0',
    capabilities: { hasLocalLoopback: true, hasRemoteHostBridge: true },
    theme: {
      getMode: () => 'light',
      getTokenCss: () => {
        tokenCssCalls += 1;
        return ':host { --ag-accent: #123; }';
      },
      onDidChange: (cb) => {
        themeCb = cb;
        return () => { themeCb = null; };
      },
    },
    hostI18n: {
      getLanguage: () => 'en',
      getLocale: () => 'ko-KR',
      onDidChange: () => () => {},
    },
    isVisible: () => visibleFlag,
    onVisibilityChange: (cb) => {
      visCb = cb;
      return () => { visCb = null; };
    },
    setTimeout(fn, ms) {
      hostSetTimeoutCalls += 1;
      return setTimeout(fn, ms);
    },
    clearTimeout(id) {
      hostClearTimeoutCalls += 1;
      clearTimeout(id);
    },
    setInterval(fn, ms) {
      hostSetIntervalCalls += 1;
      return setInterval(fn, ms);
    },
    clearInterval(id) {
      hostClearIntervalCalls += 1;
      clearInterval(id);
    },
    createDisposableStore() {
      return {
        isDisposed: false,
        add(item) {
          storeItems.push(item);
          return item;
        },
        dispose() {
          storeDisposed = true;
          while (storeItems.length > 0) {
            const it = storeItems.pop();
            if (typeof it === 'function') it();
            else if (typeof it?.dispose === 'function') it.dispose();
          }
        },
      };
    },
    getRemoteBridgeState: () => ({ available: true, connected: true, baseUrl: 'http://127.0.0.1:19384' }),
    onRemoteBridgeChange: (cb) => {
      bridgeCb = cb;
      return () => { bridgeCb = null; };
    },
    queryAnchor(key) {
      queriedAnchors.push(key);
      if (key === 'active-composer') return anchorComposer;
      if (key === 'conversation-view') return anchorView;
      return null;
    },
    mountSlot(parentEl) {
      mountSlotCount += 1;
      if (parentEl) parentEl.appendChild(slot35);
      return slot35;
    },
    injectStyle(...args) {
      injectStyleCount += 1;
      return fakeV35.hostPort.injectStyle(...args);
    },
  };

  let quotaRefreshCount = 0;
  const v35Api = {
    isConnected: () => true,
    isConfigured: () => true,
    abortAll() {},
    clearConnection() { return false; },
    async post(pathname) {
      if (pathname === '/api/quota') {
        quotaRefreshCount += 1;
        return { available: true, groups: [] };
      }
      if (pathname === '/api/settings/get') return { locale: 'en', autoCompact: true };
      return {};
    },
  };

  const v35I18n = createInlineI18n('ko');
  const v35Runtime = startAddonStatusbar({
    hostPort: v35HostPort,
    api: v35Api,
    i18n: v35I18n,
    addons: createAddonRegistry({ api: v35Api, onChange() {} }),
    createBarViewFn: createBarView,
    createSurfaceViewsFn: createSurfaceViews,
    createBarControllerFn: createBarController,
    doc: doc35,
    win: { location: { reload() {} } },
    cssText: STATUSBAR_STYLES,
    styleId: STATUSBAR_STYLE_ID,
    pollConfig: { normalPollMs: 60000, quotaPollMs: 60000, quotaFocusThrottleMs: 1 },
  });
  try {
    await flush(30);
    assert.equal(v35I18n.getLocale(), 'en', 'hostI18n.getLanguage() must take precedence');
    assert.equal(tokenCssCalls, 0, 'Extenra >= 3.5.0 relies on host auto-managed canvas tokens');
    assert.equal(injectStyleCount, 1);
    assert.equal(mountSlotCount, 1);
    assert.ok(queriedAnchors.includes('active-composer'), 'Must query active-composer anchor fallback');
    assert.ok(queriedAnchors.includes('conversation-view'), 'Must query conversation-view anchor fallback');
    // Repeated mountToActiveBox() on already healthy activeBoxEl must be a no-op for mountSlot
    assert.equal(v35Runtime.mountToActiveBox(), true);
    assert.equal(mountSlotCount, 1, 'Idempotent mountToActiveBox must skip redundant mountSlot');

    // theme.onDidChange on >= 3.5.0 updates controller theme without re-injecting style
    themeCb({ mode: 'dark', tokens: {} });
    assert.equal(injectStyleCount, 1);

    // onVisibilityChange blur event must NOT trigger spurious quota refresh
    const quotaBeforeBlur = quotaRefreshCount;
    await flush(10);
    visCb({ visible: true, reason: 'blur' });
    await flush(20);
    assert.equal(quotaRefreshCount, quotaBeforeBlur, 'reason=blur must NOT trigger quota refresh');

    // onVisibilityChange focus event DOES trigger quota refresh when visible
    visCb({ visible: true, reason: 'focus' });
    await flush(20);
    assert.equal(quotaRefreshCount, quotaBeforeBlur + 1, 'reason=focus must refresh quota');

    // Hidden state suppresses refresh
    visibleFlag = false;
    visCb({ visible: false, reason: 'visibilitychange' });
    await flush(15);
    assert.equal(quotaRefreshCount, quotaBeforeBlur + 1);
    visibleFlag = true;

    // onRemoteBridgeChange transitions cleanly
    assert.equal(typeof bridgeCb, 'function');
    bridgeCb({ available: true, connected: false, baseUrl: null });
    bridgeCb({ available: true, connected: true, baseUrl: 'http://127.0.0.1:19384' });

    assert.ok(hostSetTimeoutCalls >= 1);
    assert.ok(hostSetIntervalCalls >= 1);
  } finally {
    v35Runtime.dispose();
  }
  assert.equal(storeDisposed, true, 'DisposableStore must be disposed on teardown');
  assert.equal(visCb, null);
  assert.equal(bridgeCb, null);
  assert.equal(themeCb, null);
  assert.ok(hostClearTimeoutCalls >= 1);
  assert.ok(hostClearIntervalCalls >= 1);

  // 4. Standby statusbar queryAnchor('active-composer') & getLanguage() fallback
  const standbyI18n = createInlineI18n('ko');
  let standbyMountedTarget = null;
  const standbySlot = new El35('div', doc35);
  const standbyRt = startStandbyStatusbar({
    hostPort: {
      pluginId: 'antigravity-statusbar',
      surface: 'desktop',
      slotId: 'antigravity-statusbar.root',
      hostI18n: { getLanguage: () => 'en' },
      queryAnchor: (k) => (k === 'active-composer' ? anchorComposer : null),
      mountSlot(el) {
        standbyMountedTarget = el;
        el.appendChild(standbySlot);
        return standbySlot;
      },
      unmountSlot() {
        standbySlot.remove();
        return true;
      },
      injectStyle() {},
      removeStyle() { return true; },
      onDispose() {},
    },
    i18n: standbyI18n,
    doc: doc35,
    win: { location: { reload() {} } },
    cssText: STATUSBAR_STYLES,
    styleId: STATUSBAR_STYLE_ID,
  });
  assert.equal(standbyI18n.getLocale(), 'en');
  assert.equal(standbyMountedTarget, anchorComposer);
  standbyRt.dispose();
});

test('TC-UNIT-09 (v3.7.1): nested subagent DOM isolation, *-tab-conversation support, hidden focused box guard, and Gemini family quota matching', async () => {
  // 1. Nested unattributed subagent view inside a parent conversation-view MUST NOT leak parent's data-cascade-id
  {
    const { doc, El } = createUnitMockDom();
    const mainView = new El('div', doc);
    mainView.setAttribute('data-testid', 'conversation-view');
    mainView.setAttribute('data-cascade-id', 'main-parent-id');

    const nestedSub = new El('div', doc);
    nestedSub.setAttribute('data-testid', 'subagent-tab-conversation');
    const subBox = new El('div', doc);
    subBox.setAttribute('data-testid', 'agent-input-box');
    nestedSub.appendChild(subBox);
    mainView.appendChild(nestedSub);
    doc.body.appendChild(mainView);

    const slotEl = new El('div', doc);
    slotEl.setAttribute('data-mock-host-owner', 'antigravity-statusbar');
    const fakeHost = createFakeV3HostPort({ surface: 'desktop', doc, El });
    const hostPort = {
      ...fakeHost.hostPort,
      mountSlot(parentEl) {
        parentEl.appendChild(slotEl);
        return slotEl;
      },
      unmountSlot() {
        slotEl.remove();
        return true;
      },
    };
    const requestedIds = [];
    const api = {
      isConnected: () => true,
      abortAll() {},
      async post(pathname, body) {
        if (pathname === '/api/sessions') {
          return { sessions: [{ sessionId: 'main-parent-id', isSubagent: false }] };
        }
        if (pathname === '/api/snapshot') {
          requestedIds.push(body.sessionId);
          return { sessionId: body.sessionId, usedTokens: 50000, effectiveLimit: 200000, maxContextTokens: 512000, usagePercent: 25 };
        }
        return {};
      },
    };
    const rt = startAddonStatusbar({
      hostPort,
      api,
      i18n: createInlineI18n('ko'),
      addons: createAddonRegistry({ api, onChange() {} }),
      createBarViewFn: createBarView,
      createSurfaceViewsFn: createSurfaceViews,
      createBarControllerFn: createBarController,
      doc,
      win: { location: { reload() {} } },
      cssText: STATUSBAR_STYLES,
      styleId: STATUSBAR_STYLE_ID,
      pollConfig: { normalPollMs: 60000, quotaPollMs: 60000 },
    });
    try {
      await flush(40);
      assert.deepEqual(
        requestedIds,
        [],
        'Unattributed nested subagent view must fail closed and never leak outer main-parent-id',
      );
    } finally {
      rt.dispose();
    }
  }

  // 2. Generalized *-tab-conversation (e.g. worker-tab-conversation) shows model pill, resolves own child ID,
  //    and outer main conversation-view never steals nested subagent's data-cascade-id
  {
    const { doc, El } = createUnitMockDom();
    const mainView = new El('div', doc);
    mainView.setAttribute('data-testid', 'conversation-view');
    const mainBox = new El('div', doc);
    mainBox.setAttribute('data-testid', 'agent-input-box');
    mainView.appendChild(mainBox);

    const workerSub = new El('div', doc);
    workerSub.setAttribute('data-testid', 'worker-tab-conversation');
    const innerCarrier = new El('div', doc);
    innerCarrier.setAttribute('data-cascade-id', 'worker-sub-42');
    const workerBox = new El('div', doc);
    workerBox.setAttribute('data-testid', 'agent-input-box');
    workerSub.appendChild(innerCarrier);
    workerSub.appendChild(workerBox);
    mainView.appendChild(workerSub);
    doc.body.appendChild(mainView);

    const i18n = createInlineI18n('ko');
    const barView = createBarView({ doc, i18n });
    const surfaceViews = createSurfaceViews({ doc, i18n });
    const fakeHost = createFakeV3HostPort({ surface: 'desktop', doc, El });
    const seenIds = [];
    const api = {
      isConnected: () => true,
      abortAll() {},
      async post(pathname, body) {
        if (pathname === '/api/snapshot') {
          seenIds.push(body.sessionId);
          return {
            sessionId: body.sessionId,
            isSubagent: body.sessionId === 'worker-sub-42',
            modelName: 'Gemini 4 Neon (High)',
            usedTokens: 64000,
            effectiveLimit: 256000,
            maxContextTokens: 512000,
            usagePercent: 25,
          };
        }
        return {};
      },
    };
    const ctrl = createBarController({
      api,
      i18n,
      addons: createAddonRegistry({ api, onChange() {} }),
      barView,
      surfaceViews,
      hostPort: fakeHost.hostPort,
      sharedState: {
        autoCompactEnabled: true,
        compactPrompt: '',
        defaultCustomLimit: null,
        modelLimits: [],
        sessionLimits: new Map(),
        quotaState: null,
        fallbackSessionId: '',
      },
      onSettingsChanged() {},
      onBurstRequested() {},
    });
    try {
      // Main view without own cascade-id must NOT descend into nested worker-tab-conversation
      ctrl.setTargetView(mainView);
      await flush(20);
      assert.deepEqual(seenIds, []);

      // Switching target to worker-tab-conversation resolves worker-sub-42 and shows subagent model pill
      ctrl.setTargetView(workerSub);
      await flush(30);
      assert.deepEqual(seenIds, ['worker-sub-42']);
      assert.equal(barView.modelEl.style.display, '');
      assert.equal(barView.modelEl.textContent, 'Gemini 4 Neon (High)');
    } finally {
      ctrl.destroy();
    }
  }

  // 3. Hidden focused box does not steal mount from visible active box, and Hydrogen/Carbon match Gemini quota
  {
    const { doc, El } = createUnitMockDom();
    const hiddenView = new El('div', doc);
    hiddenView.setAttribute('data-testid', 'conversation-view');
    hiddenView.setAttribute('data-cascade-id', 'sess-hidden-focus');
    const hiddenBox = new El('div', doc);
    hiddenBox.setAttribute('data-testid', 'agent-input-box');
    hiddenBox.offsetParent = null;
    hiddenBox.getClientRects = () => [];
    const hiddenInput = new El('textarea', doc);
    hiddenBox.appendChild(hiddenInput);
    hiddenView.appendChild(hiddenBox);

    const visibleView = new El('div', doc);
    visibleView.setAttribute('data-testid', 'conversation-view');
    visibleView.setAttribute('data-cascade-id', 'sess-visible-main');
    const visibleBox = new El('div', doc);
    visibleBox.setAttribute('data-testid', 'agent-input-box');
    visibleView.appendChild(visibleBox);

    doc.body.appendChild(hiddenView);
    doc.body.appendChild(visibleView);
    doc.activeElement = hiddenInput;

    let mountedParent = null;
    const slotEl = new El('div', doc);
    slotEl.setAttribute('data-mock-host-owner', 'antigravity-statusbar');
    const fakeHost = createFakeV3HostPort({ surface: 'desktop', doc, El });
    const hostPort = {
      ...fakeHost.hostPort,
      mountSlot(parentEl) {
        mountedParent = parentEl;
        parentEl.appendChild(slotEl);
        return slotEl;
      },
      unmountSlot() {
        slotEl.remove();
        return true;
      },
    };
    const api = {
      isConnected: () => true,
      abortAll() {},
      async post() {
        return {};
      },
    };
    const rt = startAddonStatusbar({
      hostPort,
      api,
      i18n: createInlineI18n('ko'),
      addons: createAddonRegistry({ api, onChange() {} }),
      createBarViewFn: createBarView,
      createSurfaceViewsFn: createSurfaceViews,
      createBarControllerFn: createBarController,
      doc,
      win: { location: { reload() {} } },
      cssText: STATUSBAR_STYLES,
      styleId: STATUSBAR_STYLE_ID,
      pollConfig: { normalPollMs: 60000, quotaPollMs: 60000 },
    });
    try {
      assert.equal(mountedParent, visibleBox, 'Hidden focused box must not steal slot mount from visible box');
    } finally {
      rt.dispose();
    }

    // Quota group matching for Hydrogen & Carbon model variants
    const barView = createBarView({ doc, i18n: createInlineI18n('ko') });
    const quota = {
      available: true,
      stale: false,
      groups: [
        { label: 'Gemini Models', buckets: [{ window: '5h', remainingPercent: 64 }] },
        { label: 'Claude and GPT models', buckets: [{ window: '5h', remainingPercent: 100 }] },
      ],
    };
    barView.renderQuota(quota, 'Hydrogen High');
    assert.ok(barView.quota5hEl.textContent.includes('64%'));
    barView.renderQuota(quota, 'Carbon Medium');
    assert.ok(barView.quota5hEl.textContent.includes('64%'));
  }
});

test('TC-UNIT-10 (v3.8.0): ctx.updates full lifecycle across Desktop, Remote Web, errors, trust approval, duplicate guards, and dispose', async () => {
  const { doc, El } = createUnitMockDom();
  const i18n = createInlineI18n('ko');

  // 1. Legacy host without ctx.updates hides updates section cleanly
  {
    const legacyHost = createFakeV3HostPort({ surface: 'desktop', doc, El }).hostPort;
    const barView = createBarView({ doc, i18n });
    const surfaceViews = createSurfaceViews({ doc, i18n });
    const ctrl = createBarController({
      api: { post: async () => ({}), isConnected: () => true, abortAll() {} },
      i18n,
      addons: createAddonRegistry({ api: { post: async () => ({}) }, onChange() {} }),
      barView,
      surfaceViews,
      hostPort: legacyHost,
      sharedState: {
        defaultCustomLimit: null,
        modelLimits: [],
        autoCompactEnabled: true,
        autoCompactWhileRunning: 'resume',
        quotaState: null,
        fallbackSessionId: '',
      },
    });
    const setHandle = ctrl.openSettings();
    const sec = setHandle.getElementById('set-updates-sec');
    assert.equal(sec.hidden, true, 'Updates section must stay hidden when host lacks ctx.updates');
    assert.equal(await ctrl.checkUpdates({ notify: true }), null);
    assert.equal(await ctrl.requestUpdate(), null);
    ctrl.destroy();
  }

  // 2. Desktop host with full ctx.updates lifecycle
  {
    let statusCb = null;
    let unsubCalled = false;
    let checkCalls = 0;
    let applyCalls = 0;
    const openedUrls = [];
    let checkResponder = async () => ({
      ok: true,
      supported: true,
      currentVersion: '3.8.0',
      latestVersion: '3.9.0',
      updateAvailable: true,
      releaseTag: 'v3.9.0',
      releaseUrl: 'https://github.com/jaeseongs95/antigravity-statusbar/releases/tag/v3.9.0',
      checkedAt: '2026-12-01T06:00:00Z',
      pendingTrustApproval: false,
      reason: null,
    });
    let applyResponder = async () => ({
      ok: true,
      supported: true,
      applied: true,
      version: '3.9.0',
      requiresTrustApproval: true,
      reason: null,
    });

    const host = {
      ...createFakeV3HostPort({ surface: 'desktop', doc, El }).hostPort,
      pluginVersion: '3.8.0',
      openExternal: (url) => {
        openedUrls.push(url);
        return Promise.resolve({ ok: true, reason: null });
      },
      getUpdateStatus: async () => ({
        ok: true,
        supported: true,
        currentVersion: '3.8.0',
        latestVersion: '3.8.0',
        updateAvailable: false,
        releaseTag: 'v3.8.0',
        releaseUrl: 'https://github.com/jaeseongs95/antigravity-statusbar/releases/tag/v3.8.0',
        checkedAt: '2026-12-01T05:30:00Z',
        pendingTrustApproval: false,
        reason: null,
      }),
      checkForUpdate: async () => {
        checkCalls += 1;
        return checkResponder();
      },
      requestPluginUpdate: async () => {
        applyCalls += 1;
        return applyResponder();
      },
      onUpdateStatusChange: (cb) => {
        statusCb = cb;
        return () => {
          unsubCalled = true;
        };
      },
    };

    const barView = createBarView({ doc, i18n });
    const surfaceViews = createSurfaceViews({ doc, i18n });
    const ctrl = createBarController({
      api: { post: async () => ({}), isConnected: () => true, abortAll() {} },
      i18n,
      addons: createAddonRegistry({ api: { post: async () => ({}) }, onChange() {} }),
      barView,
      surfaceViews,
      hostPort: host,
      sharedState: {
        defaultCustomLimit: null,
        modelLimits: [],
        autoCompactEnabled: true,
        autoCompactWhileRunning: 'resume',
        quotaState: null,
        fallbackSessionId: '',
      },
    });

    const setHandle = ctrl.openSettings();
    await flush();

    const sec = setHandle.getElementById('set-updates-sec');
    const badge = setHandle.getElementById('set-update-badge');
    const summary = setHandle.getElementById('set-update-summary');
    const meta = setHandle.getElementById('set-update-meta');
    const checkBtn = setHandle.getElementById('set-update-check-btn');
    const applyBtn = setHandle.getElementById('set-update-apply-btn');
    const releaseBtn = setHandle.getElementById('set-update-release-btn');

    assert.equal(sec.hidden, false);
    assert.ok(badge.textContent.includes('최신 버전'));
    assert.ok(summary.textContent.includes('3.8.0'));
    assert.equal(meta.hidden, false);
    assert.equal(applyBtn.hidden, true);
    assert.equal(releaseBtn.hidden, false);

    // Untrusted click must be rejected fail-closed
    checkBtn.dispatchEvent({ type: 'click', isTrusted: false });
    await flush();
    assert.equal(checkCalls, 0);

    // Trusted click checks for update -> surfaces v3.9.0 apply button
    checkBtn.dispatchEvent({ type: 'click', isTrusted: true });
    await flush();
    assert.equal(checkCalls, 1);
    assert.ok(badge.textContent.includes('3.9.0'));
    assert.equal(applyBtn.hidden, false);
    assert.ok(applyBtn.textContent.includes('3.9.0'));

    // Release notes button opens HTTPS release URL via hostPort.openExternal
    releaseBtn.dispatchEvent({ type: 'click', isTrusted: true });
    assert.deepEqual(openedUrls, [
      'https://github.com/jaeseongs95/antigravity-statusbar/releases/tag/v3.9.0',
    ]);

    // Trusted apply click transitions to trust-approval-required state
    applyBtn.dispatchEvent({ type: 'click', isTrusted: true });
    await flush();
    assert.equal(applyCalls, 1);
    assert.ok(badge.textContent.includes('신뢰 승인 필요'));
    assert.ok(summary.textContent.includes('3.9.0'));
    assert.equal(applyBtn.hidden, true);

    // Live onStatusChange event updates surface reactively
    assert.equal(typeof statusCb, 'function');
    statusCb({
      ok: true,
      supported: true,
      currentVersion: '3.8.0',
      latestVersion: '3.10.0',
      updateAvailable: true,
      releaseUrl: 'javascript:alert(1)',
      pendingTrustApproval: false,
      reason: null,
    });
    assert.ok(badge.textContent.includes('3.10.0'));
    assert.equal(releaseBtn.hidden, true, 'Non-HTTPS release URL must never expose release notes button');

    // Failed apply must show error state and never report success
    applyResponder = async () => ({
      ok: false,
      supported: true,
      applied: false,
      reason: 'ERR_ASSET_CHECKSUM_MISMATCH',
    });
    await ctrl.requestUpdate();
    assert.ok(badge.textContent.includes('확인 실패'));
    assert.ok(summary.textContent.includes('ERR_ASSET_CHECKSUM_MISMATCH'));

    // Failed check exception must show error feedback
    checkResponder = async () => {
      throw new Error('ERR_GITHUB_TIMEOUT');
    };
    await ctrl.checkUpdates({ notify: true });
    assert.ok(summary.textContent.includes('ERR_GITHUB_TIMEOUT'));

    // Non-ok check response (e.g. untrusted asset source) must report failure explicitly
    checkResponder = async () => ({
      ok: false,
      supported: true,
      updateAvailable: false,
      reason: 'ERR_UNTRUSTED_ASSET_SOURCE',
    });
    await ctrl.checkUpdates({ notify: true });
    assert.ok(badge.textContent.includes('확인 실패'));
    assert.ok(summary.textContent.includes('ERR_UNTRUSTED_ASSET_SOURCE'));

    // Up-to-date check response reports already up to date
    checkResponder = async () => ({
      ok: true,
      supported: true,
      currentVersion: '3.8.0',
      latestVersion: '3.8.0',
      updateAvailable: false,
      reason: null,
    });
    await ctrl.checkUpdates({ notify: true });
    assert.ok(badge.textContent.includes('최신 버전'));

    // Host-only kernel event (`plugin: null`) must be ignored cleanly without clobbering status
    statusCb({ kind: 'host-update-staged', pluginId: 'antigravity-statusbar', plugin: null });
    assert.ok(badge.textContent.includes('최신 버전'));

    // Pending trust approval pushed from host renders trust-required banner
    statusCb({
      kind: 'plugin-update-status',
      pluginId: 'antigravity-statusbar',
      plugin: {
        ok: true,
        supported: true,
        currentVersion: '3.8.0',
        latestVersion: '3.9.0',
        updateAvailable: false,
        pendingTrustApproval: true,
        reason: null,
      },
    });
    assert.ok(badge.textContent.includes('신뢰 승인 필요'));

    // Apply succeeding without requiring trust approval shows standard restart guidance
    applyResponder = async () => ({
      ok: true,
      supported: true,
      applied: true,
      version: '3.9.1',
      requiresTrustApproval: false,
      reason: null,
    });
    await ctrl.requestUpdate();
    assert.ok(badge.textContent.includes('최신 버전'));
    assert.ok(summary.textContent.includes('3.9.1'));

    // Apply throwing an exception surfaces error feedback and clears busy guard
    applyResponder = async () => {
      throw new Error('ERR_PLUGIN_UPDATE_CRASH');
    };
    await ctrl.requestUpdate();
    assert.ok(summary.textContent.includes('ERR_PLUGIN_UPDATE_CRASH'));

    // Concurrent duplicate check/apply while in-flight must be ignored
    let releasePendingCheck = null;
    checkResponder = () =>
      new Promise((resolve) => {
        releasePendingCheck = resolve;
      });
    const inFlightCheck = ctrl.checkUpdates({ notify: false });
    assert.equal(await ctrl.checkUpdates({ notify: false }), null, 'Concurrent check while busy must return null');
    assert.equal(await ctrl.requestUpdate(), null, 'Concurrent apply while checking must return null');
    releasePendingCheck({
      ok: true,
      supported: true,
      currentVersion: '3.8.0',
      latestVersion: '3.8.0',
      updateAvailable: false,
    });
    await inFlightCheck;

    // Clean disposal unsubscribes onUpdateStatusChange
    ctrl.destroy();
    assert.equal(unsubCalled, true);
  }

  // 2b. Popover tab switch from Context -> Settings lazily loads update status & survives getStatus error
  {
    let statusReads = 0;
    const lazyHost = {
      ...createFakeV3HostPort({ surface: 'desktop', doc, El }).hostPort,
      pluginVersion: '3.8.0',
      getUpdateStatus: async () => {
        statusReads += 1;
        if (statusReads === 1) throw new Error('ERR_TRANSIENT_IPC');
        return { ok: true, supported: true, currentVersion: '3.8.0', latestVersion: '3.8.0', updateAvailable: false };
      },
    };
    const barView = createBarView({ doc, i18n });
    const surfaceViews = createSurfaceViews({ doc, i18n });
    const ctrl = createBarController({
      api: { post: async () => ({}), isConnected: () => true, abortAll() {} },
      i18n,
      addons: createAddonRegistry({ api: { post: async () => ({}) }, onChange() {} }),
      barView,
      surfaceViews,
      hostPort: lazyHost,
      sharedState: {
        defaultCustomLimit: null,
        modelLimits: [],
        autoCompactEnabled: true,
        autoCompactWhileRunning: 'resume',
        quotaState: null,
        fallbackSessionId: '',
      },
    });
    const popHandle = ctrl.openContextPopup(null, 'context');
    assert.equal(statusReads, 0, 'Context tab must not eagerly invoke getUpdateStatus');
    const setTabBtn = popHandle.getElementById('pop-tab-settings');
    setTabBtn.dispatchEvent({ type: 'click', isTrusted: true });
    await flush();
    assert.equal(statusReads, 1, 'Switching popover to Settings tab must lazily invoke getUpdateStatus');
    ctrl.destroy();
  }

  // 3. Remote Web host returns supported: false / ERR_UPDATE_DESKTOP_ONLY
  {
    const remoteHost = {
      ...createFakeV3HostPort({ surface: 'remote-web', doc, El }).hostPort,
      pluginVersion: '3.8.0',
      getUpdateStatus: async () => ({
        ok: true,
        supported: false,
        currentVersion: '3.8.0',
        latestVersion: null,
        updateAvailable: false,
        reason: 'ERR_UPDATE_DESKTOP_ONLY',
      }),
      checkForUpdate: async () => ({
        ok: false,
        supported: false,
        updateAvailable: false,
        reason: 'ERR_UPDATE_DESKTOP_ONLY',
      }),
      requestPluginUpdate: async () => ({
        ok: false,
        supported: false,
        applied: false,
        reason: 'ERR_UPDATE_DESKTOP_ONLY',
      }),
    };
    const barView = createBarView({ doc, i18n });
    const surfaceViews = createSurfaceViews({ doc, i18n });
    const ctrl = createBarController({
      api: { post: async () => ({}), isConnected: () => true, abortAll() {} },
      i18n,
      addons: createAddonRegistry({ api: { post: async () => ({}) }, onChange() {} }),
      barView,
      surfaceViews,
      hostPort: remoteHost,
      isRemoteWeb: true,
      sharedState: {
        defaultCustomLimit: null,
        modelLimits: [],
        autoCompactEnabled: true,
        autoCompactWhileRunning: 'resume',
        quotaState: null,
        fallbackSessionId: '',
      },
    });
    const popHandle = ctrl.openContextPopup(null, 'settings');
    await flush();
    const badge = popHandle.getElementById('set-update-badge');
    const summary = popHandle.getElementById('set-update-summary');
    const checkBtn = popHandle.getElementById('set-update-check-btn');
    const applyBtn = popHandle.getElementById('set-update-apply-btn');
    assert.ok(badge.textContent.includes('데스크톱 전용'));
    assert.ok(summary.textContent.includes('데스크톱 앱'));
    assert.equal(checkBtn.hidden, true);
    assert.equal(applyBtn.hidden, true);

    const checkRes = await ctrl.checkUpdates({ notify: true });
    assert.equal(checkRes.reason, 'ERR_UPDATE_DESKTOP_ONLY');
    const applyRes = await ctrl.requestUpdate();
    assert.equal(applyRes.reason, 'ERR_UPDATE_DESKTOP_ONLY');
    ctrl.destroy();
  }
});

test('inline settings surface styles & heading contract: dark/light color-scheme, thin scrollbar, symmetric width, flex bottom breathing room, and inline-only page title', () => {
  // 1. Stylesheet contract against Extenra mountInlinePage Shadow DOM (`:host { all: initial; }`)
  assert.match(OVERLAY_SURFACE_STYLES, /:host\s*\{[^}]*color-scheme:\s*dark;/);
  assert.match(OVERLAY_SURFACE_STYLES, /\.ag-inline-page(?:,\s*\.ag-ui-body)?\s*\{[^}]*color-scheme:\s*dark;[^}]*scrollbar-width:\s*thin;/s);
  assert.match(OVERLAY_SURFACE_STYLES, /\.ag-inline-page::-webkit-scrollbar(?:,\s*\.ag-ui-body::-webkit-scrollbar)?\s*\{[^}]*width:\s*6px;/s);
  assert.match(OVERLAY_SURFACE_STYLES, /\.ag-inline-page\[data-agy-theme="light"\](?:,\s*\.ag-ui-shell\[data-agy-theme="light"\]\s*\.ag-ui-body)?\s*\{[^}]*color-scheme:\s*light;/s);
  assert.match(OVERLAY_SURFACE_STYLES, /\.ag-inline-page--canvas\s*\{[^}]*width:\s*100%;[^}]*max-width:\s*100%;/s);
  assert.match(OVERLAY_SURFACE_STYLES, /\.ag-inline-body\s*\{[^}]*flex:\s*0 0 auto;[^}]*min-height:\s*auto;/s);
  assert.match(OVERLAY_SURFACE_STYLES, /\.agy-surface--settings\s*\{[^}]*width:\s*100%;[^}]*max-width:\s*920px;/s);
  assert.match(OVERLAY_SURFACE_STYLES, /\.agy-muted\s*\{[^}]*margin:\s*0;/s);

  const { doc, El } = createUnitMockDom();
  const i18n = createInlineI18n('ko');
  const surfaceViews = createSurfaceViews({ doc, i18n });

  // 2. Inline settings canvas renders localized title & propagates dark/light theme to parent .ag-inline-page
  const inlinePage = new El('div', doc);
  inlinePage.className = 'ag-inline-page ag-inline-page--canvas';
  const inlineBody = new El('div', doc);
  inlineBody.className = 'ag-inline-body';
  inlinePage.appendChild(inlineBody);

  const inlineView = surfaceViews.mountSettingsCanvas(inlineBody, {
    themeMode: 'dark',
    mode: 'full',
    isInlineSettings: true,
    isRemoteWeb: false,
    handlers: {},
  });
  inlineView.update({});
  assert.ok(inlineView.getElementById('set-inline-head'), 'Inline settings canvas must render page head');
  assert.equal(inlineView.getElementById('set-inline-title')?.textContent, '상태바');
  assert.equal(inlinePage.getAttribute('data-agy-theme'), 'dark');

  i18n.setLocale('en');
  inlineView.update({});
  assert.equal(inlineView.getElementById('set-inline-title')?.textContent, 'Statusbar');

  inlineView.setTheme('light');
  assert.equal(inlinePage.getAttribute('data-agy-theme'), 'light');
  assert.equal(inlineView.rootEl.getAttribute('data-agy-theme'), 'light');
  inlineView.dispose();

  // 3. Standalone modal & global-only canvas must NOT duplicate modal chrome title
  const modalBody = new El('div', doc);
  const modalView = surfaceViews.mountSettingsCanvas(modalBody, {
    themeMode: 'dark',
    mode: 'full',
    isInlineSettings: false,
  });
  modalView.update({});
  assert.equal(modalView.getElementById('set-inline-head'), null);
  assert.equal(modalView.getElementById('set-inline-title'), null);
  modalView.dispose();

  const globalView = surfaceViews.mountSettingsCanvas(modalBody, {
    themeMode: 'dark',
    mode: 'global-only',
    isInlineSettings: true,
  });
  globalView.update({});
  assert.equal(globalView.getElementById('set-inline-head'), null);
  globalView.dispose();

  // 4. Controller passes isInlineSettings strictly from overlayHandle.surfaceMode === 'inline-settings'
  i18n.setLocale('ko');
  let registeredSpec = null;
  const host = {
    ...createFakeV3HostPort({ surface: 'desktop', doc, El }).hostPort,
    registerSettingsPage(spec) {
      registeredSpec = spec;
      return { open() { return null; }, dispose() {} };
    },
  };
  const ctrl = createBarController({
    api: { post: async () => ({}), isConnected: () => true, abortAll() {} },
    i18n,
    addons: createAddonRegistry({ api: { post: async () => ({}) }, onChange() {} }),
    barView: createBarView({ doc, i18n }),
    surfaceViews,
    hostPort: host,
    sharedState: {
      defaultCustomLimit: null,
      modelLimits: [],
      autoCompactEnabled: true,
      autoCompactWhileRunning: 'resume',
      quotaState: null,
      fallbackSessionId: '',
    },
  });
  assert.ok(registeredSpec && typeof registeredSpec.render === 'function');

  const inlineCanvas = new El('div', doc);
  registeredSpec.render(inlineCanvas, { surfaceMode: 'inline-settings' });
  assert.ok(inlineCanvas.querySelector('[data-ag-node-id="set-inline-title"]'));
  assert.equal(inlineCanvas.querySelector('[data-ag-node-id="set-inline-title"]')?.textContent, '상태바');

  const modalCanvas = new El('div', doc);
  registeredSpec.render(modalCanvas, { surfaceMode: 'modal' });
  assert.equal(modalCanvas.querySelector('[data-ag-node-id="set-inline-title"]'), null);
  ctrl.destroy();
});

test('TC-UNIT-11 (v3.10.0): Home / Project List / New-Chat screen hides context, cache, and compact while keeping quota and global buttons visible (ignores hidden cached views and sidebars)', async () => {
  for (const surface of ['remote-web', 'desktop']) {
    const { doc, El } = createUnitMockDom();
    const appShell = new El('div', doc);

    // Sidebar / project list item carrying a cascade ID must NEVER be adopted by home composer
    const sidebar = new El('aside', doc);
    sidebar.setAttribute('data-testid', 'conversation-list-sidebar');
    const sidebarRow = new El('div', doc);
    sidebarRow.setAttribute('data-cascade-id', 'sess-sidebar-only');
    sidebar.appendChild(sidebarRow);
    appShell.appendChild(sidebar);

    // Hidden cached conversation view (display:none / empty rects) must NEVER leak onto home screen
    const hiddenConv = new El('div', doc);
    hiddenConv.setAttribute('data-testid', 'conversation-view');
    hiddenConv.setAttribute('data-cascade-id', 'sess-hidden-cached');
    hiddenConv.style.display = 'none';
    hiddenConv.getClientRects = () => [];
    appShell.appendChild(hiddenConv);

    // Home / Orchestrator new-conversation composer (no active conversation)
    const homeBox = new El('div', doc);
    homeBox.setAttribute('data-testid', 'agent-input-box');
    homeBox.offsetParent = doc.body;
    homeBox.getClientRects = () => [{ width: 360, height: 80 }];
    appShell.appendChild(homeBox);
    doc.body.appendChild(appShell);

    const slotEl = new El('div', doc);
    slotEl.setAttribute('data-mock-host-owner', 'antigravity-statusbar');
    const fakeHost = createFakeV3HostPort({ surface, doc, El });
    const hostPort = {
      ...fakeHost.hostPort,
      capabilities: {
        hasLocalLoopback: true,
        hasRemoteHostBridge: true,
        hasNetHttps: false,
        hasSettingsBridge: true,
      },
      mountSlot() {
        if (slotEl.parentNode !== doc.body) doc.body.appendChild(slotEl);
        return slotEl;
      },
      unmountSlot() {
        slotEl.remove();
        return true;
      },
    };

    const snapshotCalls = [];
    let connected = false;
    const api = {
      isConfigured: () => true,
      isConnected: () => connected,
      abortAll() {},
      async post(pathname, body) {
        connected = true;
        if (pathname === '/api/settings/get') {
          return { locale: 'ko', autoCompact: true, customButtons: [], disabledRuntimeAddonIds: [] };
        }
        if (pathname === '/api/quota') {
          return {
            available: true,
            stale: false,
            groups: [
              {
                label: 'Gemini',
                buckets: [
                  { window: '5h', remainingPercent: 88, resetTime: '2026-12-02T10:24:00Z' },
                  { window: 'weekly', remainingPercent: 53, resetTime: '2026-12-09T00:00:00Z' },
                ],
              },
            ],
          };
        }
        if (pathname === '/api/sessions') {
          return { sessions: [{ sessionId: 'sess-other-bg', isSubagent: false }] };
        }
        if (pathname === '/api/snapshot') {
          snapshotCalls.push(body.sessionId);
          return {
            sessionId: body.sessionId,
            usedTokens: 60300,
            effectiveLimit: 512000,
            maxContextTokens: 512000,
            usagePercent: 12,
            cacheHitPercent: 94,
          };
        }
        return {};
      },
    };

    const runtime = startAddonStatusbar({
      hostPort,
      api,
      i18n: createInlineI18n('ko'),
      addons: createAddonRegistry({ api, onChange() {} }),
      createBarViewFn: createBarView,
      createSurfaceViewsFn: createSurfaceViews,
      createBarControllerFn: createBarController,
      doc,
      win: { location: { reload() {} } },
      cssText: STATUSBAR_STYLES,
      styleId: STATUSBAR_STYLE_ID,
      pollConfig: { normalPollMs: 60000, quotaPollMs: 60000 },
    });

    try {
      await flush(40);
      assert.deepEqual(snapshotCalls, [], `${surface} Home screen must NOT poll /api/snapshot for unrelated sessions`);

      const ctxBtn = slotEl.querySelector('.agy-inline-metric-btn');
      const compactBtn = slotEl.querySelectorAll('.agy-inline-btn').find((b) => b.textContent === 'compact');
      const quota5h = slotEl.querySelectorAll('.agy-inline-quota-refreshable')[0];
      assert.equal(ctxBtn.style.display, 'none', `${surface} Home screen must hide context button`);
      assert.equal(compactBtn.style.display, 'none', `${surface} Home screen must hide compact button`);
      assert.ok(quota5h.textContent.includes('88%'), `${surface} Home screen must still show 5h quota`);

      // Opening a real active conversation immediately reveals context/cache/compact for that exact session
      const liveConv = new El('div', doc);
      liveConv.setAttribute('data-testid', 'conversation-view');
      liveConv.setAttribute('data-cascade-id', 'sess-live-real');
      liveConv.getClientRects = () => [{ width: 360, height: 600 }];
      const liveBox = new El('div', doc);
      liveBox.setAttribute('data-testid', 'agent-input-box');
      liveBox.offsetParent = doc.body;
      liveBox.getClientRects = () => [{ width: 360, height: 80 }];
      liveConv.appendChild(liveBox);
      appShell.removeChild(homeBox);
      appShell.appendChild(liveConv);

      runtime.mountToActiveBox({ force: true });
      await flush(40);
      assert.deepEqual(snapshotCalls, ['sess-live-real']);
      assert.equal(ctxBtn.style.display, '');
      assert.ok(ctxBtn.textContent.includes('12%'));
      assert.equal(compactBtn.style.display, '');

      // Navigating back to Home screen immediately clears snapshot and hides session metrics again
      appShell.removeChild(liveConv);
      appShell.appendChild(homeBox);
      runtime.mountToActiveBox({ force: true });
      await flush(30);
      assert.equal(ctxBtn.style.display, 'none');
      assert.equal(compactBtn.style.display, 'none');
    } finally {
      runtime.dispose();
    }
  }
});

test('TC-UI-COMPACT-STATE-01: auto-compaction failed/completed restores compact button immediately and manual vs auto errors use distinct ko/en templates', async () => {
  const { doc } = createUnitMockDom();
  const i18n = createInlineI18n('ko');
  const view = createBarView({ doc, i18n, isRemoteWeb: false });
  const softBadgeEl = view.barEl.querySelector('.agy-inline-badge');

  const baseSnap = {
    sessionId: 'sess-ui-compact',
    modelName: 'Gemini 4 Neon (High)',
    usedTokens: 200_000,
    effectiveLimit: 512_000,
    maxContextTokens: 512_000,
    usagePercent: 39,
    cacheHitPercent: 95,
    exceededSoftLimit: false,
  };

  // 1. Active auto-compaction shows badge & hides compact button
  view.renderSnapshot({
    snap: { ...baseSnap, compaction: { inProgress: true, status: 'running', trigger: 'auto', lastError: null } },
    connected: true,
    configured: true,
    compacting: false,
    hasSession: true,
  });
  assert.equal(softBadgeEl.style.display, '');
  assert.equal(softBadgeEl.textContent, i18n.t().autoCompacting);
  assert.equal(view.compactBtn.style.display, 'none');

  // 2. Auto-compaction failed (inProgress: false, trigger: 'auto') MUST clear badge & restore compact button
  view.renderSnapshot({
    snap: {
      ...baseSnap,
      compaction: {
        inProgress: false,
        status: 'failed',
        trigger: 'auto',
        lastError: { code: 'COMPACTION_FAILED', message: 'boom', trigger: 'auto', at: 100 },
      },
    },
    connected: true,
    configured: true,
    compacting: false,
    hasSession: true,
  });
  assert.equal(softBadgeEl.style.display, 'none', 'Failed auto-compaction must clear stuck badge');
  assert.equal(view.compactBtn.style.display, '', 'Failed auto-compaction must restore compact button');
  assert.equal(view.compactBtn.disabled, false);

  // 3. Auto-compaction completed (inProgress: false, trigger: 'auto') MUST keep badge cleared & button visible
  view.renderSnapshot({
    snap: {
      ...baseSnap,
      compaction: { inProgress: false, status: 'completed', trigger: 'auto', lastError: null },
    },
    connected: true,
    configured: true,
    compacting: false,
    hasSession: true,
  });
  assert.equal(softBadgeEl.style.display, 'none', 'Completed auto-compaction must clear badge');
  assert.equal(view.compactBtn.style.display, '', 'Completed auto-compaction must keep compact button visible');
  assert.equal(view.compactBtn.disabled, false);

  // 4. Manual vs Auto asynchronous compaction error messages in both Korean and English
  for (const locale of ['ko', 'en']) {
    const { doc: cDoc, El: CEl } = createUnitMockDom();
    const conv = new CEl('div', cDoc);
    conv.setAttribute('data-testid', 'conversation-view');
    conv.setAttribute('data-cascade-id', `sess-err-${locale}`);
    const box = new CEl('div', cDoc);
    box.setAttribute('data-testid', 'agent-input-box');
    conv.appendChild(box);
    cDoc.body.appendChild(conv);

    const toasts = [];
    const fakeHost = createFakeV3HostPort({ surface: 'desktop', doc: cDoc, El: CEl });
    const hostPort = {
      ...fakeHost.hostPort,
      showToast(opts) {
        toasts.push(opts);
        return true;
      },
    };
    const cI18n = createInlineI18n(locale);
    const cBarView = createBarView({ doc: cDoc, i18n: cI18n, isRemoteWeb: false });
    const cSurfaceViews = createSurfaceViews({ doc: cDoc, i18n: cI18n, presets: [32000, 64000, 128000] });
    let snapPayload = {
      ...baseSnap,
      sessionId: `sess-err-${locale}`,
      compaction: {
        inProgress: false,
        status: 'failed',
        trigger: 'manual',
        lastError: { code: 'COMPACTION_FAILED', message: 'plan model missing', trigger: 'manual', at: 1000 },
      },
    };
    const api = {
      isConfigured: () => true,
      isConnected: () => true,
      abortAll() {},
      async post(pathname) {
        if (pathname === '/api/snapshot') return snapPayload;
        if (pathname === '/api/settings/get') return { locale, autoCompact: true, customButtons: [], disabledRuntimeAddonIds: [] };
        return {};
      },
    };
    const ctrl = createBarController({
      api,
      i18n: cI18n,
      addons: createAddonRegistry({ api, onChange() {} }),
      barView: cBarView,
      surfaceViews: cSurfaceViews,
      hostPort,
      sharedState: {
        autoCompactEnabled: true,
        autoCompactWhileRunning: 'resume',
        defaultCustomLimit: null,
        modelLimits: [],
        sessionLimits: new Map(),
        quotaState: null,
        fallbackSessionId: '',
      },
      onSettingsChanged() {},
      onBurstRequested() {},
    });
    ctrl.setTargetView(conv, box);
    await ctrl.refreshSnapshot({ waitForFresh: true });

    const manualMsg = toasts.at(-1)?.message || '';
    if (locale === 'ko') {
      assert.equal(manualMsg, '컴팩션 실패: plan model missing');
      assert.equal(manualMsg.includes('자동 컴팩션'), false);
    } else {
      assert.equal(manualMsg, 'Compaction failed: plan model missing');
      assert.equal(manualMsg.includes('Auto-compact'), false);
    }

    // Now simulate an automatic compaction error
    snapPayload = {
      ...baseSnap,
      sessionId: `sess-err-${locale}`,
      compaction: {
        inProgress: false,
        status: 'failed',
        trigger: 'auto',
        lastError: { code: 'COMPACTION_FAILED', message: 'quota exhausted', trigger: 'auto', at: 2000 },
      },
    };
    await ctrl.refreshSnapshot({ waitForFresh: true });
    const autoMsg = toasts.at(-1)?.message || '';
    if (locale === 'ko') {
      assert.equal(autoMsg, '자동 컴팩션 실패: quota exhausted');
    } else {
      assert.equal(autoMsg, 'Auto-compact failed: quota exhausted');
    }
    ctrl.destroy();
  }
});

test('TC-UI-MODEL-FILTER-01: readComposerModelName structurally excludes file, metadata, dialog, container, and extensionless chips across dropdown and plain-button layouts', async () => {
  async function readModelFromComposer(buildComposerFn) {
    const { doc, El } = createUnitMockDom();
    const conv = new El('div', doc);
    conv.setAttribute('data-testid', 'conversation-view');
    conv.setAttribute('data-cascade-id', 'sess-model-filter');
    const box = new El('div', doc);
    box.setAttribute('data-testid', 'agent-input-box');
    buildComposerFn(doc, El, box);
    conv.appendChild(box);
    doc.body.appendChild(conv);

    const sentPayloads = [];
    const fakeHost = createFakeV3HostPort({ surface: 'desktop', doc, El });
    const i18n = createInlineI18n('ko');
    const barView = createBarView({ doc, i18n, isRemoteWeb: false });
    const surfaceViews = createSurfaceViews({ doc, i18n, presets: [32000, 64000, 128000] });
    const api = {
      isConfigured: () => true,
      isConnected: () => true,
      abortAll() {},
      async post(pathname, body) {
        if (pathname === '/api/snapshot') {
          sentPayloads.push(body);
          return {
            sessionId: 'sess-model-filter',
            modelName: 'Gemini 4 Hydrogen (High)',
            selectedModelName: body.selectedModelName || null,
            usedTokens: 100_000,
            effectiveLimit: 512_000,
            maxContextTokens: 512_000,
            usagePercent: 20,
            cacheHitPercent: 90,
            exceededSoftLimit: false,
            compaction: { inProgress: false, status: 'idle', trigger: null, lastError: null },
          };
        }
        return {};
      },
    };
    const ctrl = createBarController({
      api,
      i18n,
      addons: createAddonRegistry({ api, onChange() {} }),
      barView,
      surfaceViews,
      hostPort: fakeHost.hostPort,
      sharedState: {
        autoCompactEnabled: true,
        autoCompactWhileRunning: 'resume',
        defaultCustomLimit: null,
        modelLimits: [],
        sessionLimits: new Map(),
        quotaState: null,
        fallbackSessionId: '',
      },
      onSettingsChanged() {},
      onBurstRequested() {},
    });
    try {
      ctrl.setTargetView(conv, box);
      await ctrl.refreshSnapshot({ waitForFresh: true });
      return sentPayloads.at(-1)?.selectedModelName ?? '';
    } finally {
      ctrl.destroy();
    }
  }

  // 1. Dropdown file-extension chip placed before dropdown model selector (kills FILE_CHIP_RE extension mutation)
  assert.equal(
    await readModelFromComposer((doc, El, box) => {
      const chip = new El('button', doc);
      chip.setAttribute('aria-haspopup', 'listbox');
      chip.textContent = 'gemini-4-notes.md';
      box.appendChild(chip);
      const model = new El('button', doc);
      model.setAttribute('aria-haspopup', 'listbox');
      model.textContent = 'Gemini 4 Neon High';
      box.appendChild(model);
    }),
    'Gemini 4 Neon High',
  );

  // 2. Combobox path chip placed before combobox model selector (kills FILE_CHIP_RE path mutation)
  assert.equal(
    await readModelFromComposer((doc, El, box) => {
      const chip = new El('button', doc);
      chip.setAttribute('role', 'combobox');
      chip.textContent = 'src/claude-4';
      box.appendChild(chip);
      const model = new El('button', doc);
      model.setAttribute('role', 'combobox');
      model.textContent = 'Gemini 4 Neon High';
      box.appendChild(model);
    }),
    'Gemini 4 Neon High',
  );

  // 3. Dropdown attachment-metadata chip placed before dropdown model selector (kills ATTACH_META_RE mutation)
  assert.equal(
    await readModelFromComposer((doc, El, box) => {
      const chip = new El('button', doc);
      chip.setAttribute('aria-haspopup', 'listbox');
      chip.setAttribute('aria-label', 'Remove attachment');
      chip.textContent = 'Claude 4 Sonnet';
      box.appendChild(chip);
      const chip2 = new El('button', doc);
      chip2.setAttribute('role', 'combobox');
      chip2.setAttribute('data-testid', 'attached-file-chip');
      chip2.textContent = 'Claude 4 Opus';
      box.appendChild(chip2);
      const model = new El('button', doc);
      model.setAttribute('aria-haspopup', 'listbox');
      model.textContent = 'Gemini 4 Neon High';
      box.appendChild(model);
    }),
    'Gemini 4 Neon High',
  );

  // 4. Plain-button model selector with plain-button file & attachment metadata chips
  assert.equal(
    await readModelFromComposer((doc, El, box) => {
      const fileBtn = new El('button', doc);
      fileBtn.textContent = 'claude-4-notes.md';
      box.appendChild(fileBtn);
      const metaBtn = new El('button', doc);
      metaBtn.setAttribute('aria-label', 'Dismiss attachment');
      metaBtn.textContent = 'Claude 4 Sonnet';
      box.appendChild(metaBtn);
      const model = new El('button', doc);
      model.textContent = 'Gemini 4 Neon High';
      box.appendChild(model);
    }),
    'Gemini 4 Neon High',
  );

  // 5. aria-haspopup="dialog" extensionless folder chips (slug and non-slug) before dropdown or plain-button model selector
  assert.equal(
    await readModelFromComposer((doc, El, box) => {
      const slugDialog = new El('button', doc);
      slugDialog.setAttribute('aria-haspopup', 'dialog');
      slugDialog.textContent = 'claude-hooks';
      box.appendChild(slugDialog);
      const titleDialog = new El('button', doc);
      titleDialog.setAttribute('aria-haspopup', 'dialog');
      titleDialog.textContent = 'Claude 4 Workspace';
      box.appendChild(titleDialog);
      const model = new El('button', doc);
      model.setAttribute('aria-haspopup', 'listbox');
      model.textContent = 'Gemini 4 Neon High';
      box.appendChild(model);
    }),
    'Gemini 4 Neon High',
  );
  assert.equal(
    await readModelFromComposer((doc, El, box) => {
      const titleDialog = new El('button', doc);
      titleDialog.setAttribute('aria-haspopup', 'dialog');
      titleDialog.textContent = 'Claude 4 Workspace';
      box.appendChild(titleDialog);
      const model = new El('button', doc);
      model.textContent = 'Gemini 4 Neon High';
      box.appendChild(model);
    }),
    'Gemini 4 Neon High',
  );

  // 6. Plain-button extensionless folder slug ('opus-plan') before plain-button model selector
  assert.equal(
    await readModelFromComposer((doc, El, box) => {
      const folderChip = new El('button', doc);
      folderChip.textContent = 'opus-plan';
      box.appendChild(folderChip);
      const model = new El('button', doc);
      model.textContent = 'Claude Opus';
      box.appendChild(model);
    }),
    'Claude Opus',
  );

  // 7. Structural attachment container pruning (ATTACH_BOX_RE and data-attachment) & model-container preservation
  assert.equal(
    await readModelFromComposer((doc, El, box) => {
      const attachList = new El('div', doc);
      attachList.setAttribute('data-testid', 'attachment-list');
      const folderInList = new El('button', doc);
      folderInList.setAttribute('aria-haspopup', 'listbox');
      folderInList.textContent = 'Claude 4 Sonnet';
      attachList.appendChild(folderInList);
      box.appendChild(attachList);

      const dataAttWrap = new El('div', doc);
      dataAttWrap.setAttribute('data-attachment', 'true');
      const folderInAttr = new El('button', doc);
      folderInAttr.setAttribute('aria-haspopup', 'listbox');
      folderInAttr.textContent = 'Claude 4 Opus';
      dataAttWrap.appendChild(folderInAttr);
      box.appendChild(dataAttWrap);

      const modelWrap = new El('div', doc);
      modelWrap.setAttribute('class', 'model-chip-bar');
      const model = new El('button', doc);
      model.setAttribute('aria-haspopup', 'listbox');
      model.textContent = 'Gemini 4 Neon High';
      modelWrap.appendChild(model);
      box.appendChild(modelWrap);
    }),
    'Gemini 4 Neon High',
  );

  // 8. Chip with nested remove trigger button is excluded structurally
  assert.equal(
    await readModelFromComposer((doc, El, box) => {
      const chip = new El('div', doc);
      chip.setAttribute('role', 'button');
      chip.setAttribute('aria-haspopup', 'listbox');
      const lbl = new El('span', doc);
      lbl.textContent = 'Claude 4 Sonnet';
      const rm = new El('button', doc);
      rm.setAttribute('aria-label', 'Remove');
      rm.textContent = '×';
      chip.appendChild(lbl);
      chip.appendChild(rm);
      box.appendChild(chip);

      const model = new El('button', doc);
      model.setAttribute('aria-haspopup', 'listbox');
      model.textContent = 'Gemini 4 Neon High';
      box.appendChild(model);
    }),
    'Gemini 4 Neon High',
  );

  // 9. Structural position relative to composer textbox (buttons after textbox outrank pre-textbox chips)
  assert.equal(
    await readModelFromComposer((doc, El, box) => {
      const topChip = new El('button', doc);
      topChip.textContent = 'Claude Docs';
      box.appendChild(topChip);
      const editor = new El('div', doc);
      editor.setAttribute('contenteditable', 'true');
      editor.textContent = 'Draft prompt';
      box.appendChild(editor);
      const model = new El('button', doc);
      model.textContent = 'Claude Opus';
      box.appendChild(model);
    }),
    'Claude Opus',
  );

  // 10. Real hyphenated/decimal model identifiers are NEVER falsely excluded,
  //     and explicit aria-label model selector with DOM text node outranks generic dropdowns
  for (const realModel of ['o3-mini', 'gpt-4o', 'claude-sonnet-4', 'DeepSeek-R1', 'Gemini 2.5 Pro']) {
    assert.equal(
      await readModelFromComposer((doc, El, box) => {
        const model = new El('button', doc);
        model.setAttribute('aria-haspopup', 'listbox');
        model.textContent = realModel;
        box.appendChild(model);
      }),
      realModel,
      `Real model identifier ${realModel} must not be excluded`,
    );
  }
  assert.equal(
    await readModelFromComposer((doc, El, box) => {
      const otherDrop = new El('button', doc);
      otherDrop.setAttribute('aria-haspopup', 'listbox');
      otherDrop.textContent = 'Claude 4 Notes';
      box.appendChild(otherDrop);
      const labeledModel = new El('button', doc);
      labeledModel.setAttribute('aria-label', 'Select active model');
      labeledModel.childNodes.push({ nodeType: 3, nodeValue: 'Gemini 4 Neon High' });
      box.appendChild(labeledModel);
    }),
    'Gemini 4 Neon High',
  );
});

test('TC-BAR-A11Y-01: quota5hEl and quotaEl are native <button type="button"> controls with :focus-visible styling and ev.isTrusted forceRefresh guard', async () => {
  const { doc, El } = createUnitMockDom();
  const i18n = createInlineI18n('ko');
  const view = createBarView({ doc, i18n });

  assert.equal(view.quota5hEl.tagName, 'BUTTON', 'quota5hEl must be a native <button> for keyboard focus & Enter/Space activation');
  assert.equal(view.quota5hEl.type, 'button', 'quota5hEl must specify type="button"');
  assert.equal(view.quota5hEl.classList.contains('agy-inline-metric'), true);
  assert.equal(view.quota5hEl.classList.contains('agy-inline-quota-refreshable'), true);

  assert.equal(view.quotaEl.tagName, 'BUTTON', 'quotaEl must be a native <button> for keyboard focus & Enter/Space activation');
  assert.equal(view.quotaEl.type, 'button', 'quotaEl must specify type="button"');
  assert.equal(view.quotaEl.classList.contains('agy-inline-metric'), true);
  assert.equal(view.quotaEl.classList.contains('agy-inline-quota-refreshable'), true);

  assert.match(
    STATUSBAR_STYLES,
    /\.agy-inline-quota-refreshable:focus-visible[\s\S]*?outline:\s*2px solid/,
    'STATUSBAR_STYLES must provide visible :focus-visible outline for quota refresh buttons',
  );
  assert.match(
    STATUSBAR_STYLES,
    /@media\s*\(prefers-reduced-motion:\s*reduce\)[\s\S]*?\.agy-inline-quota-refreshable/,
    'STATUSBAR_STYLES must honor prefers-reduced-motion on quota refresh buttons',
  );

  // Verify bootstrap wires both quota buttons with ev.isTrusted === true guard
  const conv = new El('div', doc);
  conv.setAttribute('data-testid', 'conversation-view');
  conv.setAttribute('data-cascade-id', 'sess-a11y-1');
  const box = new El('div', doc);
  box.setAttribute('data-testid', 'agent-input-box');
  box.offsetParent = doc.body;
  conv.appendChild(box);
  doc.body.appendChild(conv);

  const slotEl = new El('div', doc);
  const quotaCalls = [];
  let connected = false;
  const api = {
    isConnected: () => connected,
    isConfigured: () => true,
    abortAll() {},
    async post(pathname, body) {
      connected = true;
      if (pathname === '/api/sessions') {
        return { sessions: [{ sessionId: 'sess-a11y-1' }] };
      }
      if (pathname === '/api/snapshot') {
        return {
          sessionId: body?.sessionId || 'sess-a11y-1',
          usedTokens: 10000,
          effectiveLimit: 100000,
          usagePercent: 10,
          compaction: { inProgress: false, lastError: null },
        };
      }
      if (pathname === '/api/quota') {
        quotaCalls.push(body || null);
        return {
          available: true,
          stale: false,
          groups: [
            {
              label: 'Gemini Models',
              buckets: [
                { window: '5h', remainingPercent: 85, resetTime: '2099-11-23T14:00:00Z' },
                { window: 'weekly', remainingPercent: 60, resetTime: '2099-11-30T00:00:00Z' },
              ],
            },
          ],
        };
      }
      if (pathname === '/api/settings/get') {
        return { locale: 'ko', autoCompact: true, customButtons: [], disabledRuntimeAddonIds: [] };
      }
      if (pathname === '/api/settings/update') {
        return { locale: body?.locale || 'ko', autoCompact: true, customButtons: [], disabledRuntimeAddonIds: [] };
      }
      return { accepted: true };
    },
  };

  const hostPort = {
    getSurface: () => 'desktop',
    getLayoutMode: () => 'desktop',
    hasLocalLoopback: () => true,
    hasRemoteHostBridge: () => false,
    hasSettingsBridge: () => false,
    getLocale: () => 'ko',
    onLocaleChange: () => () => {},
    getThemeMode: () => 'dark',
    onThemeChange: () => () => {},
    mountSlot: () => slotEl,
    unmountSlot: () => {},
    injectStyle: () => {},
    removeStyle: () => {},
    registerSettingsPage: () => ({ open() {}, update() {}, dispose() {} }),
    registerCommand: () => ({ dispose() {} }),
    openPopup: () => null,
    openModal: () => null,
    showToast: () => {},
    provideService: () => ({ dispose() {} }),
    onDispose: () => {},
  };

  const runtime = startAddonStatusbar({
    hostPort,
    api,
    i18n,
    addons: createAddonRegistry({ api, onChange() {} }),
    createBarViewFn: createBarView,
    createSurfaceViewsFn: createSurfaceViews,
    createBarControllerFn: createBarController,
    doc,
    win: { location: { reload() {} } },
    cssText: STATUSBAR_STYLES,
    styleId: STATUSBAR_STYLE_ID,
    pollConfig: { normalPollMs: 60000, quotaPollMs: 60000 },
  });

  try {
    await new Promise((r) => setTimeout(r, 30));
    const buttons = slotEl.querySelectorAll('.agy-inline-quota-refreshable');
    assert.equal(buttons.length, 2);
    assert.equal(buttons[0].tagName, 'BUTTON');
    assert.equal(buttons[1].tagName, 'BUTTON');

    const beforeUntrusted = quotaCalls.filter((c) => c && c.forceRefresh === true).length;
    buttons[0].click({ isTrusted: false });
    buttons[1].click({ isTrusted: false });
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(
      quotaCalls.filter((c) => c && c.forceRefresh === true).length,
      beforeUntrusted,
      'Untrusted clicks on quota buttons must be ignored',
    );

    buttons[0].click({ isTrusted: true });
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(
      quotaCalls.filter((c) => c && c.forceRefresh === true).length,
      beforeUntrusted + 1,
      'Trusted activation on quota5hEl must trigger forceRefresh',
    );

    buttons[1].click({ isTrusted: true });
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(
      quotaCalls.filter((c) => c && c.forceRefresh === true).length,
      beforeUntrusted + 2,
      'Trusted activation on quotaEl must trigger forceRefresh',
    );
  } finally {
    runtime.dispose();
  }
});
