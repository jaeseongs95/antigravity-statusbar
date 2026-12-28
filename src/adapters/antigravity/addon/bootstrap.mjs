import { RENDERER_ENUMS as E } from './enums.mjs';

/**
 * AddonManifest.v4 / AddonContextV3 lifecycle bootstrap & host integration coordinator (SRP / DIP).
 *
 * API-First Architecture:
 * - Branches strictly on `hostPort.surface === 'remote-web'` (NEVER raw `hostProfileId`).
 * - Uses Extenra's centralized Remote Host Bridge on Remote Web (`hasRemoteHostBridge`,
 *   `hasLocalLoopback`, `onRemoteBridgeChange` / `host:remote-bridge-changed`, `ctx.settingsBridge`,
 *   `ctx.net.fetch`), identical to Desktop's `localLoopback` + `settingsBridge` path
 *   (zero plugin-owned remote URL/token storage).
 * - Provides well-known service `host.statusbar` (`allowedCallers: []`, `visibility: 'host-only'`)
 *   via `ctx.services.provide` so Extenra's internal status-item registry delegates peer
 *   `ctx.ui.registerStatusItem(...)` items onto this statusbar.
 * - Registers Tier-1 commands (`open-settings`, `open-global-limits`, `refresh-quota`,
 *   `compact-now`, `check-updates`) and Tier-1 unified settings page (including Extenra v3.8.3+
 *   `ctx.updates` status/check/apply integration) across Desktop and Remote Web.
 * - Syncs `ctx.theme` (`getTokenCss()` + `onDidChange`) into the Tier-3 statusbar canvas style.
 * - Uses `ctx.lifecycle.signal` (`AbortSignal`), `addManagedListener`, and `onDispose` for cleanup.
 */

/**
 * Observes `document.body` mutations through Extenra's `ctx.dom.observeMutations` when available,
 * falling back to native `MutationObserver` and deferring via `whenDomReady()` if `document.body` is not yet attached.
 *
 * @param {Window | null} win
 * @param {Document | null} doc
 * @param {Record<string, unknown>} hostPort
 * @param {(records: unknown[]) => void} handler
 * @param {MutationObserverInit} baseOpts
 * @param {Record<string, unknown>} [hostExtraOpts={}]
 * @param {(() => void) | null} [onReady=null]
 * @returns {{ disconnect: () => void } | null}
 */
export function createBodyMutationObserver(
  win,
  doc,
  hostPort,
  handler,
  baseOpts,
  hostExtraOpts = {},
  onReady = null,
) {
  if (!doc) return null;
  let activeHandle = null;
  let stopped = false;
  const attach = () => {
    if (stopped || !doc.body) return null;
    if (typeof hostPort?.observeMutations === 'function') {
      try {
        const handle = hostPort.observeMutations(doc.body, handler, { ...baseOpts, ...hostExtraOpts });
        if (handle) return handle;
      } catch (obsErr) {
        if (typeof console !== 'undefined' && typeof console.warn === 'function') {
          console.warn('[statusbar] observeMutations:', obsErr?.message || obsErr);
        }
      }
    }
    const Ctor =
      (win && typeof win.MutationObserver === 'function' && win.MutationObserver) ||
      (typeof MutationObserver !== 'undefined' ? MutationObserver : null);
    if (!Ctor) return null;
    const fallback = new Ctor(handler);
    fallback.observe(doc.body, baseOpts);
    return fallback;
  };
  activeHandle = attach();
  if (!activeHandle && !doc.body && typeof hostPort?.whenDomReady === 'function') {
    Promise.resolve(hostPort.whenDomReady())
      .then((ready) => {
        if (stopped || !ready) return;
        activeHandle = attach();
        if (typeof onReady === 'function') onReady();
      })
      .catch((readyErr) => {
        if (typeof console !== 'undefined' && typeof console.warn === 'function') {
          console.warn('[statusbar] whenDomReady:', readyErr?.message || readyErr);
        }
      });
  }
  return {
    disconnect() {
      stopped = true;
      if (activeHandle && typeof activeHandle.disconnect === 'function') {
        activeHandle.disconnect();
      }
      activeHandle = null;
    },
  };
}

/**
 * Starts the active `AddonManifest.v4` statusbar lifecycle, wiring host services, commands,
 * settings pages, theme sync, polling, and deterministic disposal.
 *
 * @param {{
 *   hostPort: Record<string, unknown>,
 *   api: Record<string, unknown>,
 *   i18n: Record<string, unknown>,
 *   addons: Record<string, unknown>,
 *   createBarViewFn: Function,
 *   createSurfaceViewsFn: Function,
 *   createBarControllerFn: Function,
 *   doc: Document | null,
 *   win: Window | null,
 *   cssText: string,
 *   overlayCssText?: string,
 *   styleId?: string,
 *   pollConfig?: Record<string, number>,
 *   hasStaticInitialConnection?: boolean,
 * }} deps
 * @returns {Record<string, unknown>}
 */
export function startAddonStatusbar({
  hostPort: hp,
  api,
  i18n,
  addons,
  createBarViewFn,
  createSurfaceViewsFn,
  createBarControllerFn,
  doc,
  win,
  cssText,
  overlayCssText = '',
  styleId = 'statusbar-main',
  pollConfig = {},
  hasStaticInitialConnection = false,
}) {
  const createNoopStatusbarHandle = () =>
    Object.freeze({
      render() {},
      mountToActiveBox: () => false,
      openContextPopup: () => null,
      openSettings: () => null,
      openGlobalLimits: () => null,
      openHostBridgeDialog: () => false,
      copySummary: async () => false,
      exportSettings: async () => false,
      importSettings: async () => false,
      checkUpdates: async () => null,
      requestUpdate: async () => null,
      dispose() {},
    });

  if (hp?.lifecycleSignal?.aborted) {
    return createNoopStatusbarHandle();
  }

  const ownHas = Object.hasOwn;
  const hasOwn = (obj, key) => obj !== null && (typeof obj === 'object' || typeof obj === 'function') && ownHas(obj, key);
  const trimSafe = (raw) => {
    if (typeof raw !== 'string') return '';
    let s = 0;
    let e = raw.length;
    while (s < e) {
      const ch = raw[s];
      if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r' || ch === '\f' || ch === '\v' || ch === '\u00a0' || ch === '\ufeff') s += 1;
      else break;
    }
    while (e > s) {
      const ch = raw[e - 1];
      if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r' || ch === '\f' || ch === '\v' || ch === '\u00a0' || ch === '\ufeff') e -= 1;
      else break;
    }
    if (s === 0 && e === raw.length) return raw;
    let out = '';
    for (let i = s; i < e; i += 1) out += raw[i];
    return out;
  };
  const isFn = (v) => typeof v === 'function';
  const logWarn = (scope, err) => {
    if (typeof console === 'undefined' || typeof console.warn !== 'function') return;
    let safeDetail = 'ERR_UNKNOWN';
    try {
      if (typeof err === 'string') {
        safeDetail = trimSafe(err) || 'ERR_UNKNOWN';
      } else if (err && typeof err === 'object') {
        const msg = (hasOwn(err, 'message') ? err.message : undefined);
        const code = (hasOwn(err, 'code') ? err.code : undefined);
        const name = (hasOwn(err, 'name') ? err.name : undefined);
        if (typeof msg === 'string' && trimSafe(msg)) safeDetail = trimSafe(msg);
        else if (typeof code === 'string' && trimSafe(code)) safeDetail = trimSafe(code);
        else if (typeof name === 'string' && trimSafe(name)) safeDetail = trimSafe(name);
        else safeDetail = String(err);
      } else if (err !== undefined && err !== null) {
        safeDetail = String(err);
      }
    } catch {
      safeDetail = 'ERR_UNSERIALIZABLE_ERROR';
    }
    try {
      console.warn(`[statusbar] ${scope}:`, safeDetail);
    } catch {
      // Never propagate console failures across lifecycle teardown
    }
  };
  const isRem = Boolean(hp && hp.surface === E.HS.REMOTE_WEB);
  const hasStatInit = hasStaticInitialConnection;
  const NORM_MS = (hasOwn(pollConfig, 'normalPollMs') ? pollConfig.normalPollMs : undefined) || 1000;
  const BURST_MS = (hasOwn(pollConfig, 'burstPollMs') ? pollConfig.burstPollMs : undefined) || 400;
  const Q_MS = (hasOwn(pollConfig, 'quotaPollMs') ? pollConfig.quotaPollMs : undefined) || 15000;
  const Q_EXP_MS = (hasOwn(pollConfig, 'quotaExpiredRetryMs') ? pollConfig.quotaExpiredRetryMs : undefined) || 5000;
  const Q_FOC_MS = (hasOwn(pollConfig, 'quotaFocusThrottleMs') ? pollConfig.quotaFocusThrottleMs : undefined) || 3000;
  const SESS_MS = (hasOwn(pollConfig, 'sessionsFallbackPollMs') ? pollConfig.sessionsFallbackPollMs : undefined) || 15000;
  const HID_MS = (hasOwn(pollConfig, 'hiddenPollMs') ? pollConfig.hiddenPollMs : undefined) || Math.max(NORM_MS * 5, 5000);
  const MAX_BURST = (hasOwn(pollConfig, 'maxBurstMs') ? pollConfig.maxBurstMs : undefined) || 20000;
  const DOM_DEB = (hasOwn(pollConfig, 'domDebounceMs') ? pollConfig.domDebounceMs : undefined) || 150;
  const TARGET = 'antigravity-sidecar';
  const PORT_MS = (hasOwn(pollConfig, 'portResolveRetryMs') ? pollConfig.portResolveRetryMs : undefined) || 2000;
  const rawRebindMs = (hasOwn(pollConfig, 'leaseRebindWaitMs') ? pollConfig.leaseRebindWaitMs : undefined);
  const rawCoolMs = (hasOwn(pollConfig, 'leaseRotateCooldownMs') ? pollConfig.leaseRotateCooldownMs : undefined);
  const REBIND_MS = typeof rawRebindMs === 'number' && rawRebindMs >= 0 ? rawRebindMs : 1250;
  const COOL_MS = typeof rawCoolMs === 'number' && rawCoolMs >= 0 ? rawCoolMs : 2000;
  const MAX_ROT = 2;

  let disposed = false;
  let burstUntil = 0;
  let snapT = null;
  let quotaT = null;
  let domT = null;
  let qFlight = false;
  let lastQAt = 0;
  let lastExpQAt = 0;
  let lastSessAt = 0;
  let obs = null;
  let locAuth = false;
  let syncedLoc = null;
  let hDispsHead = null;
  const dStore = isFn(hp.createDisposableStore) ? hp.createDisposableStore() : null;
  let slotEl = null;
  let activeBox = null;
  let mountedBox = null;
  let prefBox = null;
  let brTok = '';
  let brUrl = '';
  let hostOrig = '';
  let verifiedOrig = '';
  let portFlight = null;
  let lastPortAt = 0;
  let rotTries = 0;
  let rotFlight = null;
  let lastRotAt = 0;
  let rotWaitsHead = null;

  const setT = (fn, ms) => (isFn(hp.setTimeout) ? hp.setTimeout(() => fn(), ms) : setTimeout(() => fn(), ms));
  const clrT = (id) => {
    if (id !== null && id !== undefined) (isFn(hp.clearTimeout) ? hp.clearTimeout : clearTimeout)(id);
  };
  const setI = (fn, ms) => (isFn(hp.setInterval) ? hp.setInterval(() => fn(), ms) : setInterval(() => fn(), ms));
  const clrI = (id) => {
    if (id !== null && id !== undefined) (isFn(hp.clearInterval) ? hp.clearInterval : clearInterval)(id);
  };

  function addDisp(fn) {
    const node = Object.create(null);
    node.fn = fn;
    node.next = hDispsHead;
    hDispsHead = node;
  }

  function track(item) {
    if (!item) return;
    if (dStore && isFn(dStore.add)) {
      dStore.add(item);
      return;
    }
    if (isFn(item)) addDisp(item);
    else if (isFn(item.dispose)) addDisp(() => item.dispose());
    else if (isFn(item.unregister)) addDisp(() => item.unregister());
  }

  const isHidden = () => (isFn(hp.isVisible) ? !hp.isVisible() : Boolean(doc && doc.hidden === true));

  function hasAutoTokens() {
    const m = /^(\d+)\.(\d+)/.exec(typeof hp.hostVersion === 'string' ? trimSafe(hp.hostVersion) : '');
    return Boolean(m && (Number(m[1]) > 3 || (Number(m[1]) === 3 && Number(m[2]) >= 5)));
  }

  const remSt = { on: null, baseUrl: '' };
  if (isRem && isFn(hp.getRemoteBridgeState)) {
    try {
      const b = hp.getRemoteBridgeState();
      const bConn = (hasOwn(b, 'connected') ? b.connected : undefined);
      const bBase = (hasOwn(b, 'baseUrl') ? b.baseUrl : undefined);
      if (typeof bConn === 'boolean') remSt.on = bConn;
      if (typeof bBase === 'string') remSt.baseUrl = trimSafe(bBase);
    } catch (bridgeErr) {
      logWarn('getRemoteBridgeState', bridgeErr);
    }
  }

  const isRemOn = () =>
    !isRem
      ? true
      : typeof remSt.on === 'boolean'
        ? remSt.on
        : Boolean(hp.capabilities?.hasRemoteHostBridge || hp.capabilities?.hasLocalLoopback);

  const getRemState = () => ({ connected: isRemOn(), baseUrl: remSt.baseUrl });
  const isConvTid = (tid) => tid === E.TD.CV || tid.endsWith(E.TD.TC);

  const sh = {
    autoCompactEnabled: true,
    autoCompactWhileRunning: E.AC.RESUME,
    defaultCustomLimit: null,
    modelLimits: [],
    sessionLimits: new Map(),
    quotaState: null,
    fallbackSessionId: '',
  };

  const isApiCfg = () => (isFn(api.isConfigured) ? Boolean(api.isConfigured()) : true);
  const canPoll = () => (!isRem || isRemOn()) && isApiCfg();
  const hasBroker = () => Boolean((hp.capabilities?.hasLocalLoopback || hp.capabilities?.hasRemoteHostBridge) && isFn(hp.netFetch));

  function applyTheme() {
    if (disposed) return;
    let tok = '';
    if (!hasAutoTokens() && hp.theme && isFn(hp.theme.getTokenCss)) {
      try {
        tok = String(hp.theme.getTokenCss() || '');
      } catch (tokErr) {
        logWarn('theme.getTokenCss', tokErr);
      }
    }
    const css = tok ? `${tok}\n${cssText || ''}` : cssText || '';
    if (hp.slotId) hp.injectStyle(styleId, css, { slotId: hp.slotId });
    else hp.injectStyle(styleId, css);
  }

  function normLoc(raw) {
    const l = String(raw || '').trim().toLowerCase();
    if (l === E.LOC.EN || l.startsWith(`${E.LOC.EN}-`)) return E.LOC.EN;
    if (l === E.LOC.KO || l.startsWith(`${E.LOC.KO}-`)) return E.LOC.KO;
    return null;
  }

  if (hp.hostI18n) {
    try {
      const r = isFn(hp.hostI18n.getLanguage)
        ? hp.hostI18n.getLanguage()
        : isFn(hp.hostI18n.getLocale)
          ? hp.hostI18n.getLocale()
          : '';
      const hl = normLoc(r);
      if (hl) {
        locAuth = true;
        i18n.setLocale(hl);
      }
    } catch (locErr) {
      logWarn('hostI18n.getLocale', locErr);
    }
  }

  function injectOvStyle(cEl) {
    if (!cEl || !overlayCssText || !isFn(hp.createStyleElementSafe)) return;
    const root = isFn(cEl.getRootNode) ? cEl.getRootNode() : null;
    const tgt = root && isFn(root.appendChild) ? root : cEl;
    if (isFn(tgt.querySelector) && tgt.querySelector('[data-agy-surface-style="1"]')) return;
    const sEl = hp.createStyleElementSafe(overlayCssText);
    if (!sEl) return;
    sEl.setAttribute('data-agy-surface-style', '1');
    tgt.appendChild(sEl);
  }

  let ctrlRef = null;
  applyTheme();
  if (hp.theme && isFn(hp.theme.onDidChange)) {
    try {
      track(
        hp.theme.onDidChange((snap) => {
          if (disposed) return;
          if (!hasAutoTokens()) applyTheme();
          if (ctrlRef && isFn(ctrlRef.setTheme)) {
            ctrlRef.setTheme((hasOwn(snap, 'mode') ? snap.mode : undefined) === E.TM.LIGHT ? E.TM.LIGHT : E.TM.DARK);
          }
        }),
      );
    } catch (themeSubErr) {
      logWarn('theme.onDidChange', themeSubErr);
    }
  }

  let brokerHead = null;
  function findBrokerHandle(k) {
    let cur = brokerHead;
    while (cur) {
      if (cur.key === k) return cur.handle;
      cur = cur.next;
    }
    return null;
  }
  function setBrokerHandle(k, h) {
    let cur = brokerHead;
    while (cur) {
      if (cur.key === k) {
        cur.handle = h;
        return;
      }
      cur = cur.next;
    }
    const node = Object.create(null);
    node.key = k;
    node.handle = h;
    node.next = brokerHead;
    brokerHead = node;
  }
  function delBrokerHandle(k, expectedHandle = null) {
    let prev = null;
    let cur = brokerHead;
    while (cur) {
      if (cur.key === k && (expectedHandle === null || cur.handle === expectedHandle)) {
        if (prev) prev.next = cur.next;
        else brokerHead = cur.next;
        cur.next = null;
        return;
      }
      prev = cur;
      cur = cur.next;
    }
  }
  if (hp.services && isFn(hp.services.provide) && addons.statusbarService) {
    try {
      const broker = Object.freeze({
        registerItem(spec) {
          const h = addons.statusbarService.registerItem(spec);
          const rawPid = hasOwn(spec, 'pluginId') ? spec.pluginId : undefined;
          const rawId = hasOwn(spec, 'id') ? spec.id : undefined;
          const k = `${trimSafe(String(rawPid ?? ''))}:${trimSafe(String(rawId ?? ''))}`;
          setBrokerHandle(k, h);
          return Object.freeze({
            update: (p) => h.update(p),
            dispose() {
              delBrokerHandle(k, h);
              return h.dispose();
            },
          });
        },
        updateItem(pid, id, p, tok) {
          if (tok !== undefined) return addons.statusbarService.updateItem(pid, id, p, tok);
          const k = `${trimSafe(String(pid || ''))}:${trimSafe(String(id || ''))}`;
          const h = findBrokerHandle(k);
          return h ? h.update(p) : false;
        },
        removeItem(pid, id, tok) {
          const k = `${trimSafe(String(pid || ''))}:${trimSafe(String(id || ''))}`;
          if (tok !== undefined) {
            const rm = addons.statusbarService.removeItem(pid, id, tok);
            if (rm) delBrokerHandle(k);
            return rm;
          }
          const h = findBrokerHandle(k);
          if (!h) return false;
          delBrokerHandle(k, h);
          return Boolean(h.dispose());
        },
      });
      track(hp.services.provide('host.statusbar', broker, { allowedCallers: [], visibility: 'host-only' }));
    } catch (svcErr) {
      logWarn('services.provide', svcErr);
    }
  }

  const barView = createBarViewFn({ doc, i18n });
  const surfaceViews = isFn(createSurfaceViewsFn) ? createSurfaceViewsFn({ doc, i18n, injectOverlayStyle: injectOvStyle }) : null;

  function applyCfg(s, { fromUser = false } = {}) {
    if (!s || typeof s !== 'object') return;
    const sLocale = (hasOwn(s, 'locale') ? s.locale : undefined);
    if (sLocale === E.LOC.KO || sLocale === E.LOC.EN) {
      if (locAuth) {
        const hl = i18n.getLocale();
        if (!fromUser && sLocale !== hl && syncedLoc !== hl && canPoll()) {
          syncedLoc = hl;
          api.post(E.AP.SETTINGS_UPDATE, { locale: hl }, hp.lifecycleSignal || undefined).catch((locErr) => {
            if (syncedLoc === hl) syncedLoc = null;
            if ((hasOwn(locErr, 'name') ? locErr.name : undefined) !== E.EN.ABORT) logWarn('applyCfg.localeSync', locErr);
          });
        }
      } else {
        i18n.setLocale(sLocale);
      }
    }
    const sAutoCompact = (hasOwn(s, 'autoCompact') ? s.autoCompact : undefined);
    if (typeof sAutoCompact === 'boolean') sh.autoCompactEnabled = sAutoCompact;
    const sWhileRunning = (hasOwn(s, 'autoCompactWhileRunning') ? s.autoCompactWhileRunning : undefined);
    if (sWhileRunning === E.AC.RESUME || sWhileRunning === E.AC.DEFER) {
      sh.autoCompactWhileRunning = sWhileRunning;
    }
    const sDefaultLimit = (hasOwn(s, 'defaultCustomLimit') ? s.defaultCustomLimit : undefined);
    if (sDefaultLimit === null || typeof sDefaultLimit === 'number') {
      sh.defaultCustomLimit = sDefaultLimit;
    }
    const sModelLimits = (hasOwn(s, 'modelLimits') ? s.modelLimits : undefined);
    if (Array.isArray(sModelLimits)) {
      sh.modelLimits = sModelLimits.filter(
        (m) => m && typeof (hasOwn(m, 'model') ? m.model : undefined) === 'string' && typeof (hasOwn(m, 'limit') ? m.limit : undefined) === 'number',
      );
    }
    const sSessions = (hasOwn(s, 'sessions') ? s.sessions : undefined);
    if (Array.isArray(sSessions)) {
      sh.sessionLimits.clear();
      for (const e of sSessions) {
        const sid = (hasOwn(e, 'sessionId') ? e.sessionId : undefined);
        const lim = (hasOwn(e, 'limit') ? e.limit : undefined);
        if (typeof sid === 'string' && typeof lim === 'number') {
          sh.sessionLimits.set(sid, lim);
        }
      }
    }
    addons.applyPersistedSettings(s);
  }

  function schedPoll() {
    if (snapT) clrT(snapT);
    if (disposed) return;
    const delay = isHidden() ? HID_MS : Date.now() < burstUntil ? BURST_MS : NORM_MS;
    snapT = setT(async () => {
      try {
        if (!disposed && !isHidden()) await pollSnapSess();
      } catch (pollErr) {
        logWarn('schedPoll', pollErr);
      } finally {
        schedPoll();
      }
    }, delay);
  }

  const controller = createBarControllerFn({
    api,
    i18n,
    addons,
    barView,
    surfaceViews,
    hostPort: hp,
    sharedState: sh,
    isRemoteWeb: isRem,
    getRemoteBridgeState: getRemState,
    onSettingsChanged(u) {
      applyCfg(u, { fromUser: true });
      controller.render();
    },
    onBurstRequested() {
      burstUntil = Date.now() + MAX_BURST;
      schedPoll();
    },
    onRemoteHostDisconnected: () => onRemDisc(),
    onSidecarRequestError: (err) => {
      void recoverLease(err);
    },
  });
  ctrlRef = controller;

  function cleanErr(inp, fb = E.RE.SB) {
    const sanFn = (hasOwn(hp, 'sanitizeError') ? hp.sanitizeError : undefined);
    if (isFn(sanFn)) {
      try {
        const r = sanFn(inp, { fallbackCode: fb });
        const rCode = (hasOwn(r, 'code') ? r.code : undefined);
        if (typeof rCode === 'string' && rCode) {
          const code = String(rCode);
          const rReason = (hasOwn(r, 'reason') ? r.reason : undefined);
          const rSafe = (hasOwn(r, 'safeSummary') ? r.safeSummary : undefined);
          return {
            code,
            reason: typeof rReason === 'string' && rReason ? String(rReason) : code,
            safeSummary: typeof rSafe === 'string' && rSafe ? String(rSafe) : code,
          };
        }
      } catch (sanErr) {
        logWarn('sanitizeError', sanErr);
      }
    }
    let raw = '';
    try {
      if (typeof inp === 'string') {
        raw = inp;
      } else if (inp && typeof inp === 'object') {
        const diag = (hasOwn(inp, 'diagnostic') ? inp.diagnostic : undefined);
        raw = (hasOwn(diag, 'code') ? diag.code : undefined) || (hasOwn(inp, 'code') ? inp.code : undefined) || (hasOwn(inp, 'reason') ? inp.reason : undefined) || '';
      }
    } catch {
      raw = '';
    }
    const match = typeof raw === 'string' ? /^([A-Z][A-Z0-9_]{1,63})(?::|$)/.exec(trimSafe(raw)) : null;
    const code = match ? match[1] : fb;
    return { code, reason: code, safeSummary: code };
  }

  function setBridgeErr(diag) {
    if (isFn(controller.setBridgeError)) controller.setBridgeError(diag);
    else if (isFn(barView.setNote)) {
      barView.setNote(diag?.code ? i18n.formatTemplate(i18n.t().bridgeError || 'Statusbar error ({code})', { code: diag.code }) : '');
    }
  }

  function clearConn() {
    brUrl = '';
    brTok = '';
    hostOrig = '';
    verifiedOrig = '';
    if (!rotFlight) rotTries = 0;
    sh.fallbackSessionId = '';
    if (!hasStatInit && isFn(api.clearConnection)) {
      if (api.clearConnection() && isFn(controller.resetConnectionState)) controller.resetConnectionState();
    }
  }

  function removeRotWait(target) {
    let prev = null;
    let cur = rotWaitsHead;
    while (cur) {
      if (cur === target) {
        if (prev) prev.next = cur.next;
        else rotWaitsHead = cur.next;
        cur.next = null;
        return;
      }
      prev = cur;
      cur = cur.next;
    }
  }

  function waitRot(ms) {
    if (disposed || ms <= 0) return Promise.resolve();
    return new Promise((res) => {
      const entry = Object.create(null);
      entry.id = null;
      entry.res = res;
      entry.next = rotWaitsHead;
      rotWaitsHead = entry;
      entry.id = setT(() => {
        removeRotWait(entry);
        res();
      }, ms);
    });
  }

  function isLeaseErr(err) {
    if (!err || typeof err !== 'object') return false;
    const name = (hasOwn(err, 'name') ? err.name : undefined);
    const cRaw = (hasOwn(err, 'code') ? err.code : undefined);
    const msg = (hasOwn(err, 'message') ? err.message : undefined);
    if (name === E.EN.ABORT || cRaw === E.RE.AB || msg === E.EN.ABORT_MSG) return false;
    const c = typeof cRaw === 'string' ? String(cRaw) : '';
    const status = (hasOwn(err, 'status') ? err.status : undefined);
    if (c === E.SE.FL || status === 403) return true;
    if (hostOrig && brUrl && hostOrig !== brUrl && hostOrig !== verifiedOrig) return true;
    return c === E.RE.RF || c === E.RE.CR || String(c).startsWith(E.RE.LP);
  }

  function readBridgeSnap(opts) {
    if (disposed || !isFn(hp.getSettings)) return;
    try {
      applyBridgeSnap(hp.getSettings(), opts);
    } catch (err) {
      if (!disposed) {
        clearConn();
        setBridgeErr(cleanErr(err, E.RE.SB));
      }
    }
  }

  function markVerifiedOrig({ allowMismatch = false } = {}) {
    if (!hostOrig) return;
    if (!allowMismatch && brUrl && hostOrig !== brUrl) return;
    verifiedOrig = hostOrig;
    rotTries = 0;
  }

  async function probeRecoveredOrig({ requireLsProofOnMismatch = true } = {}) {
    const sig = hp.lifecycleSignal || undefined;
    const s = await api.post(E.AP.SETTINGS_GET, {}, sig);
    if (disposed) return false;
    const isMismatched = Boolean(hostOrig && brUrl && hostOrig !== brUrl);
    if (isMismatched && requireLsProofOnMismatch) {
      const sessRes = await api.post(E.AP.SESSIONS, {}, sig);
      if (disposed) return false;
      const sessList = (hasOwn(sessRes, 'sessions') ? sessRes.sessions : undefined);
      const hasSessions = Array.isArray(sessList) && sessList.length > 0;
      if (!hasSessions) {
        const qRes = await api.post(E.AP.QUOTA, {}, sig);
        if (disposed) return false;
        if ((hasOwn(qRes, 'available') ? qRes.available : undefined) !== true) {
          const e = new Error(E.RE.RF);
          e.code = E.RE.RF;
          throw e;
        }
        sh.quotaState = qRes;
      }
      markVerifiedOrig({ allowMismatch: true });
    } else if (isMismatched) {
      markVerifiedOrig({ allowMismatch: true });
    } else {
      markVerifiedOrig({ allowMismatch: false });
    }
    applyCfg(s);
    controller.render();
    void refreshQuota({ forceRefresh: hasExpQuota(sh.quotaState, Date.now()) });
    void pollSnapSess();
    return true;
  }

  function recoverLease(err) {
    if (disposed || isRem || !brUrl || !isFn(hp.allocatePort) || rotTries >= MAX_ROT || !isLeaseErr(err)) {
      return Promise.resolve(false);
    }
    if (rotFlight) return rotFlight;
    const prevOrig = hostOrig || brUrl;
    let settled = false;
    let flight = null;
    flight = (async () => {
      try {
        await Promise.resolve();
        if (disposed) return false;
        if (isFn(hp.resolvePort)) {
          const fresh = await resolveOrigin({ triggerPoll: false });
          if (disposed) return false;
          if (fresh && fresh !== prevOrig) {
            if (!canPoll()) return true;
            try {
              return await probeRecoveredOrig();
            } catch (e) {
              if (disposed || checkRemDisc((hasOwn(e, 'code') ? e.code : undefined)) || !isLeaseErr(e)) return false;
            }
          }
        }
        while (!disposed && brUrl && rotTries < MAX_ROT) {
          if (lastRotAt > 0) {
            const el = Date.now() - lastRotAt;
            if (el < COOL_MS) {
              await waitRot(COOL_MS - el);
              if (disposed || !brUrl) return false;
            }
          }
          if (disposed || !brUrl || rotTries >= MAX_ROT) return false;
          rotTries += 1;
          lastRotAt = Date.now();
          const rot = await hp.allocatePort(TARGET, { forceRotate: true });
          if (disposed || !brUrl) return false;
          const rotOk = (hasOwn(rot, 'ok') ? rot.ok : undefined) === true;
          const rotOrig = (hasOwn(rot, 'origin') ? rot.origin : undefined);
          const nextO = rotOk && typeof rotOrig === 'string' ? trimSafe(rotOrig) : '';
          await waitRot(REBIND_MS);
          if (disposed || !brUrl) return false;
          if (nextO) {
            hostOrig = nextO;
            applyConn({ triggerPoll: false });
          }
          readBridgeSnap({ triggerPoll: false });
          if (disposed || !brUrl) return false;
          if (isFn(hp.resolvePort)) await resolveOrigin({ triggerPoll: false });
          if (disposed || !brUrl) return false;
          if (!canPoll()) return Boolean(nextO);
          try {
            return await probeRecoveredOrig({ requireLsProofOnMismatch: true });
          } catch (probeErr) {
            if (disposed || !brUrl || checkRemDisc((hasOwn(probeErr, 'code') ? probeErr.code : undefined)) || !isLeaseErr(probeErr)) return false;
          }
        }
        return false;
      } catch (recErr) {
        logWarn('recoverLease', recErr);
        return false;
      } finally {
        settled = true;
        if (rotFlight === flight) rotFlight = null;
      }
    })();
    if (!settled) rotFlight = flight;
    return flight;
  }

  function applyConn({ triggerPoll = true } = {}) {
    if (disposed || !isFn(api.configure) || !brUrl) return false;
    const effUrl = hostOrig || brUrl;
    if (!effUrl) return false;
    const useBr = !brTok && hasBroker();
    if (!useBr && !brTok) return false;
    try {
      const ch = useBr
        ? api.configure({ baseUrl: effUrl, token: null, authMode: E.AM.BROKER })
        : api.configure({ baseUrl: effUrl, token: brTok, authMode: E.AM.TOKEN });
      if (ch && triggerPoll && canPoll()) {
        void pollQuotaCfg();
        void pollSnapSess();
      }
      return ch;
    } catch (cfgErr) {
      logWarn('applyConn', cfgErr);
      return false;
    }
  }

  const isRemDisc = (r) => r === E.RE.NC || r === E.RE.DP;

  function onRemDisc() {
    if (disposed || !isRem) return;
    remSt.on = false;
    brUrl = '';
    brTok = '';
    hostOrig = '';
    verifiedOrig = '';
    rotTries = 0;
    sh.fallbackSessionId = '';
    if (isFn(api.abortAll)) api.abortAll();
    if (isFn(api.clearConnection)) api.clearConnection();
    sh.quotaState = null;
    if (ctrlRef && isFn(ctrlRef.resetConnectionState)) ctrlRef.resetConnectionState();
  }

  function checkRemDisc(r) {
    if (!isRem || !isRemDisc(r)) return false;
    onRemDisc();
    return true;
  }

  function resolveOrigin({ triggerPoll = true } = {}) {
    if (disposed || !isFn(hp.resolvePort) || (isRem && !isRemOn())) return Promise.resolve('');
    if (portFlight) return portFlight;
    lastPortAt = Date.now();
    portFlight = Promise.resolve()
      .then(() => hp.resolvePort(TARGET))
      .then((lease) => {
        if (disposed) return '';
        const leaseOk = (hasOwn(lease, 'ok') ? lease.ok : undefined);
        const leaseReason = (hasOwn(lease, 'reason') ? lease.reason : undefined);
        if (leaseOk === false && checkRemDisc(leaseReason)) return '';
        const leaseOrig = (hasOwn(lease, 'origin') ? lease.origin : undefined);
        const nextO = leaseOk === true && typeof leaseOrig === 'string' ? trimSafe(leaseOrig) : '';
        if (nextO && nextO !== hostOrig) {
          hostOrig = nextO;
          applyConn({ triggerPoll });
          controller.render();
        }
        return nextO;
      })
      .catch((rpErr) => {
        logWarn('resolvePort', rpErr);
        return '';
      })
      .finally(() => {
        portFlight = null;
      });
    return portFlight;
  }

  function syncPortAndPoll() {
    if (isFn(hp.resolvePort)) {
      void resolveOrigin({ triggerPoll: false }).then((orig) => {
        if (disposed) return;
        if (!orig && (!isRem || isRemOn())) applyConn({ triggerPoll: false });
        if (canPoll()) {
          void pollQuotaCfg();
          void pollSnapSess();
        } else {
          controller.render();
        }
      });
    } else if (canPoll()) {
      void pollQuotaCfg();
      void pollSnapSess();
    } else {
      controller.render();
    }
  }

  function applyBridgeSnap(snap, { triggerPoll = true } = {}) {
    if (disposed || !snap || typeof snap !== 'object') return;
    const snapPersistence = (hasOwn(snap, 'persistence') ? snap.persistence : undefined);
    if (isRem && snapPersistence === E.BS.PI) return;
    const rawData = (hasOwn(snap, 'data') ? snap.data : undefined) ?? null;
    const data = rawData && typeof rawData === 'object' ? rawData : null;
    const snapStatus = (hasOwn(snap, 'status') ? snap.status : undefined);
    const snapReason = (hasOwn(snap, 'reason') ? snap.reason : undefined);
    const snapDiagnostic = (hasOwn(snap, 'diagnostic') ? snap.diagnostic : undefined);
    if (snapStatus === E.BS.M) {
      setBridgeErr(null);
      clearConn();
      controller.render();
      return;
    }
    if (snapStatus !== E.BS.OK || !data) {
      clearConn();
      if (snapStatus !== E.BS.OK || snapReason || snapDiagnostic) {
        setBridgeErr(cleanErr(snap, E.RE.SB));
      } else {
        setBridgeErr(null);
        controller.render();
      }
      return;
    }

    setBridgeErr(null);
    const rawUrl = (hasOwn(data, 'baseUrl') ? data.baseUrl : undefined) ?? '';
    const rawTok = (hasOwn(data, 'token') ? data.token : undefined) ?? '';
    const rawMode = (hasOwn(data, 'mode') ? data.mode : undefined);
    const nUrl = typeof rawUrl === 'string' ? trimSafe(rawUrl) : '';
    const nTok = typeof rawTok === 'string' ? trimSafe(rawTok) : '';
    if (rawMode === E.SB.ACTIVE && nUrl && (nTok || hasBroker()) && isFn(api.configure)) {
      const brChanged = Boolean(brUrl && nUrl !== brUrl);
      if (brChanged) {
        verifiedOrig = '';
        sh.fallbackSessionId = '';
        if (!rotFlight) rotTries = 0;
      }
      brUrl = nUrl;
      brTok = nTok;
      if (hostOrig && hostOrig === nUrl && !rotFlight) rotTries = 0;
      const hasRP = isFn(hp.resolvePort);
      if (hasRP && !hostOrig) {
        if (triggerPoll) {
          void resolveOrigin({ triggerPoll: true }).then((o) => {
            if (!disposed && !o && (!isRem || isRemOn())) applyConn({ triggerPoll: true });
          });
        }
      } else {
        const reconfigured = applyConn({ triggerPoll });
        if (brChanged && !reconfigured && triggerPoll && canPoll()) {
          void pollQuotaCfg();
          void pollSnapSess();
        }
        if (hasRP && triggerPoll) void resolveOrigin({ triggerPoll: true });
      }
    } else if (rawMode === E.SB.STANDBY && !hasStatInit) {
      clearConn();
    }
    controller.render();
  }

  function onRemChange(p) {
    if (disposed || !isRem) return;
    const pConn = (hasOwn(p, 'connected') ? p.connected : undefined);
    const pBase = (hasOwn(p, 'baseUrl') ? p.baseUrl : undefined);
    remSt.on =
      typeof pConn === 'boolean'
        ? pConn
        : Boolean(hp.capabilities?.hasRemoteHostBridge || hp.capabilities?.hasLocalLoopback);
    remSt.baseUrl = typeof pBase === 'string' ? trimSafe(pBase) : '';

    if (isRemOn()) {
      hostOrig = '';
      readBridgeSnap({ triggerPoll: false });
      if (isFn(controller.resetConnectionState)) controller.resetConnectionState();
      syncPortAndPoll();
    } else {
      onRemDisc();
      controller.render();
    }
  }

  function isVis(el) {
    if (!el) return false;
    if (isFn(el.getClientRects)) {
      const r = el.getClientRects();
      if (r && r.length > 0) return true;
    }
    return el.offsetParent !== null;
  }

  function readCid(el) {
    if (!el || !isFn(el.getAttribute)) return '';
    const raw = String(el.getAttribute('data-cascade-id') || '').trim();
    return raw && raw !== E.SS.RS ? raw : '';
  }

  function isConvEl(el) {
    if (!el || !isFn(el.getAttribute)) return false;
    const tid = String(el.getAttribute('data-testid') || '').trim();
    return Boolean(tid && isConvTid(tid));
  }

  function closestCid(sEl) {
    let cur = sEl?.nodeType === 3 ? sEl.parentElement : sEl;
    while (cur && cur.nodeType === 1) {
      if (readCid(cur)) return cur;
      if (isConvEl(cur)) return null;
      cur = cur.parentElement;
    }
    return null;
  }

  function closestView(sEl) {
    let cur = sEl?.nodeType === 3 ? sEl.parentElement : sEl;
    while (cur && cur.nodeType === 1) {
      if (isConvEl(cur)) return cur;
      cur = cur.parentElement;
    }
    return null;
  }

  function isHiddenEl(el) {
    if (!el || el.hidden === true) return true;
    if (el.style && (el.style.display === 'none' || el.style.visibility === 'hidden')) return true;
    if (isFn(el.getAttribute) && el.getAttribute('aria-hidden') === 'true') return true;
    if (isFn(el.getClientRects)) {
      const r = el.getClientRects();
      if (!r || r.length === 0) return true;
    }
    return false;
  }

  function isNavEl(el) {
    if (!el || el.nodeType !== 1) return false;
    const tag = typeof el.tagName === 'string' ? el.tagName.toUpperCase() : '';
    if (tag === 'ASIDE' || tag === 'NAV') return true;
    if (isFn(el.getAttribute)) {
      const t = String(el.getAttribute('data-testid') || '').trim();
      if (t === 'conversation-list-sidebar' || t === 'sidebar' || t === 'left-sidebar') return true;
    }
    return false;
  }

  function singleDesc(rootEl) {
    if (!rootEl || !rootEl.childNodes) return null;
    let c1 = null;
    let cid1 = '';
    let ambig = false;
    let v1 = null;
    let vCnt = 0;

    const stack = [{ node: rootEl, inV: isConvEl(rootEl) }];
    while (stack.length > 0) {
      const entry = stack.pop();
      const kids = entry?.node?.childNodes;
      if (!kids) continue;
      for (const ch of kids) {
        if (!ch || ch.nodeType !== 1 || isOwnNode(ch) || isIgnNode(ch) || isNavEl(ch) || isHiddenEl(ch)) continue;
        const chV = isConvEl(ch);
        if (chV && entry.inV) continue;
        const cid = readCid(ch);
        if (cid) {
          if (!c1) {
            c1 = ch;
            cid1 = cid;
          } else if (cid !== cid1) ambig = true;
        }
        if (chV) {
          if (!v1) v1 = ch;
          vCnt += 1;
        }
        if (ch.childNodes && ch.childNodes.length > 0) {
          stack.push({ node: ch, inV: entry.inV || chV });
        }
      }
    }

    if (ambig) return null;
    return c1 || (vCnt === 1 ? v1 : null);
  }

  function resolveView(boxEl) {
    if (!boxEl) return null;
    const c = closestCid(boxEl);
    if (c) return c;
    const v = closestView(boxEl);
    if (v) return v;

    let cur = boxEl.parentElement;
    while (cur && cur.nodeType === 1 && cur !== doc.body) {
      let totalBoxes = 0;
      let visibleBoxes = 0;
      if (isFn(cur.querySelectorAll)) {
        const pList = cur.querySelectorAll(`[data-testid="${E.TD.IB}"]`);
        if (pList) {
          for (const pb of pList) {
            if (!pb) continue;
            totalBoxes += 1;
            if (isVis(pb)) visibleBoxes += 1;
          }
        }
      }
      if ((visibleBoxes > 0 ? visibleBoxes : totalBoxes) > 1) break;
      const cand = singleDesc(cur);
      if (cand) return cand;
      cur = cur.parentElement;
    }
    if (isFn(hp.queryAnchor)) {
      try {
        const av = hp.queryAnchor(E.TD.CV);
        if (av && isFn(av.contains) && av.contains(boxEl)) return av;
      } catch (ancErr) {
        logWarn('queryAnchor(conversation-view)', ancErr);
      }
    }
    return boxEl;
  }

  function findBox(vEl, boxes) {
    if (!vEl || !Array.isArray(boxes) || boxes.length === 0) return null;
    let firstDir = null;
    let lastVisDir = null;
    for (const b of boxes) {
      if (resolveView(b) !== vEl) continue;
      if (!firstDir) firstDir = b;
      if (isVis(b)) lastVisDir = b;
    }
    if (firstDir) {
      return lastVisDir || firstDir;
    }
    if (isFn(vEl.querySelector)) {
      const b = vEl.querySelector(`[data-testid="${E.TD.IB}"]`);
      if (b && boxes.includes(b)) {
        const nv = closestView(b);
        if (!nv || nv === vEl) return b;
      }
    }
    return null;
  }

  function inDoc(node) {
    if (!node) return false;
    if (isFn(doc.contains)) return doc.contains(node);
    if (doc.documentElement && isFn(doc.documentElement.contains)) return doc.documentElement.contains(node);
    if (doc.body && isFn(doc.body.contains)) return doc.body.contains(node);
    return node.isConnected !== false;
  }

  function queryDocInputBoxes() {
    if (!doc || !isFn(doc.querySelectorAll)) return [];
    const list = doc.querySelectorAll(`[data-testid="${E.TD.IB}"]`);
    const out = [];
    if (list) {
      for (const item of list) {
        if (item) out.push(item);
      }
    }
    return out;
  }

  function findActiveBox() {
    if (!doc || !doc.body) return null;
    const rawBoxes = queryDocInputBoxes();
    const boxes = [];
    for (const b of rawBoxes) {
      if (!isIgnNode(b)) boxes.push(b);
    }
    if (boxes.length === 0) {
      if (isFn(hp.queryAnchor)) {
        try {
          const ac = hp.queryAnchor(E.DA.AC);
          if (ac) return ac;
        } catch (ancErr) {
          logWarn('queryAnchor', ancErr);
        }
      }
      return null;
    }

    if (prefBox) {
      if (inDoc(prefBox) && boxes.includes(prefBox) && isVis(prefBox)) return prefBox;
      prefBox = null;
    }

    const foc = doc.activeElement;
    if (foc && foc.nodeType === 1) {
      const fb = isFn(foc.closest) ? foc.closest(`[data-testid="${E.TD.IB}"]`) : null;
      if (fb && boxes.includes(fb) && isVis(fb)) return fb;
      const fv = closestView(foc) || closestCid(foc);
      if (fv) {
        const bv = findBox(fv, boxes);
        if (bv && isVis(bv)) return bv;
      }
    }

    if (activeBox && inDoc(activeBox) && boxes.includes(activeBox) && isVis(activeBox)) return activeBox;
    let lastVis = null;
    for (const b of boxes) {
      if (isVis(b)) lastVis = b;
    }
    return lastVis || boxes[boxes.length - 1];
  }

  function mountToActiveBox({ force = false } = {}) {
    if (disposed) return false;
    const boxEl = findActiveBox();
    if (!boxEl) {
      if (!isRem) return false;
      activeBox = null;
      mountedBox = null;
      const aSlot = hp.mountSlot(null);
      if (!aSlot) return false;
      slotEl = aSlot;
      if (isFn(barView.setRemoteDockMode)) barView.setRemoteDockMode(true);
      if (controller.rootEl.parentNode !== aSlot) aSlot.appendChild(controller.rootEl);
      controller.setTargetView(null, null);
      return true;
    }

    if (!force && mountedBox === boxEl && mountOk()) {
      activeBox = boxEl;
      controller.setTargetView(resolveView(boxEl) || boxEl, boxEl);
      return true;
    }

    activeBox = boxEl;
    const sEl = hp.mountSlot(boxEl);
    if (!sEl) return false;
    mountedBox = boxEl;
    slotEl = sEl;
    if (isFn(barView.setRemoteDockMode)) barView.setRemoteDockMode(false);
    if (controller.rootEl.parentNode !== sEl) sEl.appendChild(controller.rootEl);
    controller.setTargetView(resolveView(boxEl) || boxEl, boxEl);
    return true;
  }

  function mountOk() {
    return Boolean(activeBox && slotEl && inDoc(activeBox) && inDoc(slotEl) && controller.rootEl.parentNode === slotEl);
  }

  function triggerRefresh({ structural = false } = {}) {
    if (disposed) return;
    if (structural) burstUntil = Math.max(burstUntil, Date.now() + 8000);
    if (domT) return;
    domT = setT(() => {
      domT = null;
      if (disposed) return;
      if (structural || !mountOk()) mountToActiveBox();
      if (canPoll()) controller.refreshSnapshot();
    }, DOM_DEB);
  }

  function hasExpQuota(qs, now) {
    if (!qs?.available || !Array.isArray(qs.groups)) return false;
    for (const g of qs.groups) {
      for (const b of Array.isArray(g?.buckets) ? g.buckets : []) {
        if (typeof b?.remainingPercent !== 'number' || b.remainingPercent >= 100) continue;
        if (typeof b?.resetTime !== 'string' || !b.resetTime.trim()) continue;
        const ms = Date.parse(b.resetTime.trim());
        if (Number.isFinite(ms) && ms <= now) return true;
      }
    }
    return false;
  }

  async function refreshQuota({ forceRefresh = false } = {}) {
    if (disposed || !canPoll() || qFlight) return;
    qFlight = true;
    lastQAt = Date.now();
    try {
      const qRes = await api.post(E.AP.QUOTA, forceRefresh ? { forceRefresh: true } : {}, hp.lifecycleSignal || undefined);
      if (disposed) return;
      sh.quotaState = qRes;
      if (hasOwn(sh.quotaState, 'available') && sh.quotaState.available === true) {
        markVerifiedOrig({ allowMismatch: true });
      } else if (hostOrig && brUrl && hostOrig !== brUrl && hostOrig !== verifiedOrig) {
        const e = new Error(E.RE.RF);
        e.code = E.RE.RF;
        void recoverLease(e);
      } else {
        markVerifiedOrig({ allowMismatch: false });
      }
    } catch (err) {
      if (!disposed && !checkRemDisc((hasOwn(err, 'code') ? err.code : undefined))) void recoverLease(err);
    } finally {
      qFlight = false;
      if (!disposed) controller.render();
    }
  }

  async function pollSnapSess() {
    if (disposed) return;
    mountToActiveBox();
    if (!canPoll()) {
      controller.render();
      return;
    }
    const now = Date.now();
    if (!api.isConnected() && isFn(hp.resolvePort) && now - lastPortAt >= PORT_MS) {
      void resolveOrigin({ triggerPoll: true });
    }
    if (hasExpQuota(sh.quotaState, now) && now - lastExpQAt >= Q_EXP_MS) {
      lastExpQAt = now;
      void refreshQuota({ forceRefresh: true });
    }
    const snapP = controller.refreshSnapshot();
    const hasSid = isFn(controller.hasExplicitSessionId) && controller.hasExplicitSessionId();
    const needSess = !hasSid || !sh.fallbackSessionId || now - lastSessAt >= SESS_MS;
    let sessP = Promise.resolve();
    if (needSess) {
      lastSessAt = now;
      sessP = api
        .post(E.AP.SESSIONS, {}, hp.lifecycleSignal || undefined)
        .then((res) => {
          if (disposed) return;
          const sessList = (hasOwn(res, 'sessions') ? res.sessions : undefined);
          if (Array.isArray(sessList) && sessList.length > 0) {
            markVerifiedOrig({ allowMismatch: true });
            const pref =
              sessList.find((s) => (hasOwn(s, 'sessionId') ? s.sessionId : undefined) && !(hasOwn(s, 'isSubagent') ? s.isSubagent : undefined)) || sessList[0];
            const top = (hasOwn(pref, 'sessionId') ? pref.sessionId : undefined) || '';
            if (typeof top === 'string' && top && top !== sh.fallbackSessionId) {
              sh.fallbackSessionId = top;
              if (!isFn(controller.hasExplicitSessionId) || !controller.hasExplicitSessionId()) {
                controller.refreshSnapshot();
              }
            }
          }
        })
        .catch((err) => {
          if (!disposed && !checkRemDisc((hasOwn(err, 'code') ? err.code : undefined))) void recoverLease(err);
        });
    }
    await Promise.all([snapP, sessP]);
    if (disposed) return;
    if (api.isConnected()) {
      markVerifiedOrig({ allowMismatch: false });
    }
  }

  async function pollQuotaCfg() {
    if (disposed || !canPoll()) return;
    try {
      const s = await api.post(E.AP.SETTINGS_GET, {}, hp.lifecycleSignal || undefined);
      if (disposed) return;
      markVerifiedOrig({ allowMismatch: false });
      applyCfg(s);
      controller.render();
    } catch (err) {
      if (disposed || checkRemDisc((hasOwn(err, 'code') ? err.code : undefined))) return;
      void recoverLease(err);
    }
    if (disposed) return;
    await refreshQuota({ forceRefresh: hasExpQuota(sh.quotaState, Date.now()) });
  }

  function isIgnNode(node) {
    if (!node || !isFn(hp.isElementInsideIgnored)) return false;
    try {
      return Boolean(hp.isElementInsideIgnored(node));
    } catch (ignErr) {
      logWarn('isElementInsideIgnored', ignErr);
      return false;
    }
  }

  function isOwnNode(node) {
    let cur = node?.nodeType === 3 ? node.parentElement : node;
    while (cur && cur.nodeType === 1) {
      if (cur === slotEl || cur === controller.rootEl) {
        return true;
      }
      cur = cur.parentElement;
    }
    return false;
  }

  function isOwnMut(m) {
    if (isOwnNode(m.target) || isIgnNode(m.target)) return true;
    if (m.type === 'childList') {
      const ch = [...(m.addedNodes ? Array.from(m.addedNodes) : []), ...(m.removedNodes ? Array.from(m.removedNodes) : [])];
      if (ch.length > 0 && ch.every((n) => isOwnNode(n) || isIgnNode(n))) return true;
    }
    return false;
  }

  const onFocusIn = () => {
    if (disposed) return;
    prefBox = null;
    mountToActiveBox();
  };
  const onPointerDown = (e) => {
    if (disposed || !e?.target) return;
    const tgt = e.target.nodeType === 3 ? e.target.parentElement : e.target;
    if (!tgt || tgt.nodeType !== 1 || isOwnNode(tgt) || isIgnNode(tgt)) return;
    const rawBoxes = queryDocInputBoxes();
    const boxes = [];
    for (const b of rawBoxes) {
      if (!isIgnNode(b)) boxes.push(b);
    }
    if (boxes.length === 0) return;
    let tb = isFn(tgt.closest) ? tgt.closest(`[data-testid="${E.TD.IB}"]`) : null;
    if (tb && !boxes.includes(tb)) tb = null;
    if (!tb) {
      const cv = closestView(tgt) || closestCid(tgt);
      if (cv) tb = findBox(cv, boxes);
    }
    if (tb && isVis(tb)) {
      prefBox = tb;
      activeBox = tb;
      mountToActiveBox();
    }
  };
  const onQVis = () => {
    if (disposed || !canPoll() || isHidden()) return;
    schedPoll();
    if (Date.now() - lastQAt < Q_FOC_MS) return;
    void refreshQuota({ forceRefresh: true });
  };
  const onQClick = (ev) => {
    if (!ev || ev.isTrusted !== true || disposed || !canPoll()) return;
    void refreshQuota({ forceRefresh: true });
  };

  function bindDoc(type, fn) {
    if (!doc || !isFn(doc.addEventListener)) return;
    if (isFn(hp.addManagedListener)) {
      track(hp.addManagedListener(doc, type, fn));
    } else {
      doc.addEventListener(type, fn);
      track(() => {
        if (isFn(doc.removeEventListener)) doc.removeEventListener(type, fn);
      });
    }
  }

  function bindWin(type, fn) {
    if (!win || !isFn(win.addEventListener)) return;
    if (isFn(hp.addManagedListener)) {
      track(hp.addManagedListener(win, type, fn));
    } else {
      win.addEventListener(type, fn);
      track(() => {
        if (isFn(win.removeEventListener)) win.removeEventListener(type, fn);
      });
    }
  }

  bindDoc('focusin', onFocusIn);
  bindDoc('pointerdown', onPointerDown);
  if (isFn(hp.onVisibilityChange)) {
    try {
      track(
        hp.onVisibilityChange((ev) => {
          if (disposed) return;
          schedPoll();
          if (ev?.visible && ev.reason !== 'blur') onQVis();
        }),
      );
    } catch (visErr) {
      logWarn('onVisibilityChange', visErr);
    }
  } else {
    bindDoc('visibilitychange', onQVis);
    bindWin('focus', onQVis);
  }
  if (barView.quota5hEl && isFn(barView.quota5hEl.addEventListener)) {
    if (isFn(hp.addManagedListener)) {
      track(hp.addManagedListener(barView.quota5hEl, 'click', onQClick));
    } else {
      barView.quota5hEl.addEventListener('click', onQClick);
      track(() => {
        if (isFn(barView.quota5hEl.removeEventListener)) barView.quota5hEl.removeEventListener('click', onQClick);
      });
    }
  }
  if (barView.quotaEl && isFn(barView.quotaEl.addEventListener)) {
    if (isFn(hp.addManagedListener)) {
      track(hp.addManagedListener(barView.quotaEl, 'click', onQClick));
    } else {
      barView.quotaEl.addEventListener('click', onQClick);
      track(() => {
        if (isFn(barView.quotaEl.removeEventListener)) barView.quotaEl.removeEventListener('click', onQClick);
      });
    }
  }

  function isStructNode(n) {
    if (!n || n.nodeType !== 1) return false;
    if (readCid(n) || isConvEl(n) || n.getAttribute?.('data-testid') === E.TD.IB) return true;
    if (n.childNodes && n.childNodes.length === 0) return false;
    return Boolean(isFn(n.querySelector) && n.querySelector(`[data-testid="${E.TD.IB}"], [data-cascade-id]`));
  }

  function hasStructNodes(m) {
    if (m.type !== 'childList') return false;
    for (const list of [m.addedNodes, m.removedNodes]) {
      if (!list) continue;
      for (const item of Array.from(list)) {
        if (isStructNode(item)) return true;
      }
    }
    return false;
  }

  const onBodyMut = (muts) => {
    if (disposed || !Array.isArray(muts)) return;
    let sawCid = false;
    let sawExt = false;
    let sawStr = false;
    for (const m of muts) {
      if (isOwnMut(m)) continue;
      sawExt = true;
      if (m.type === 'attributes' && m.attributeName === 'data-cascade-id') sawCid = true;
      else if (!sawStr && hasStructNodes(m)) sawStr = true;
    }
    if (sawCid) {
      burstUntil = Math.max(burstUntil, Date.now() + 8000);
      mountToActiveBox({ force: true });
      if (canPoll()) controller.refreshSnapshot();
    } else if (sawExt) {
      const remount = sawStr || !mountOk();
      if (remount) mountToActiveBox({ force: true });
      triggerRefresh({ structural: remount });
    }
  };

  obs = createBodyMutationObserver(
    win,
    doc,
    hp,
    onBodyMut,
    { childList: true, subtree: true, attributes: true, attributeFilter: ['data-cascade-id'] },
    { debounceMs: 0, maxPendingRecords: 1000, maxWaitMs: 250, ignoreHostOwned: true, ignoreEditable: true, deferDuringComposition: true },
    () => {
      if (!disposed) mountToActiveBox({ force: true });
    },
  );

  if (isFn(hp.registerCommand)) {
    const mk = (id, getS, run) => ({ id, getLabel: () => `${i18n.t().settingsTitle}: ${getS()}`, run });
    const cmds = [
      mk('open-settings', () => i18n.t().tabSettings, () => !disposed && controller.openSettings()),
      mk('open-global-limits', () => i18n.t().globalLimitBtn, () => !disposed && controller.openGlobalLimits()),
      mk('refresh-quota', () => i18n.t().reloadNow, () => {
        if (!disposed && canPoll()) void refreshQuota({ forceRefresh: true });
      }),
      mk('compact-now', () => '/compact', () => {
        if (!disposed && canPoll() && isFn(controller.triggerCompact)) controller.triggerCompact();
      }),
      mk('check-updates', () => i18n.t().updateCheckBtn, () => {
        if (!disposed && isFn(controller.checkUpdates)) void controller.checkUpdates({ notify: true });
      }),
    ];
    if (isRem && isFn(hp.openHostBridgeDialog)) {
      cmds.push(mk('open-host-bridge', () => i18n.t().remoteBridgeOpenBtn, () => {
        if (!disposed && isFn(controller.openHostBridgeDialog)) controller.openHostBridgeDialog();
      }));
    }
    if (isFn(hp.writeClipboardText)) {
      cmds.push(mk('copy-summary', () => i18n.t().copySummaryBtn, () => {
        if (!disposed && isFn(controller.copySummary)) void controller.copySummary();
      }));
    }
    for (const c of cmds) {
      try {
        track(hp.registerCommand(c.id, { label: c.getLabel(), getLabel: c.getLabel, run: c.run }));
      } catch (cmdErr) {
        logWarn(`registerCommand(${c.id})`, cmdErr);
      }
    }
  }

  if (hp.hostI18n && isFn(hp.hostI18n.onDidChange)) {
    try {
      track(
        hp.hostI18n.onDidChange((nextL) => {
          if (disposed) return;
          const n = normLoc(nextL);
          if (!n) return;
          locAuth = true;
          syncedLoc = n;
          i18n.setLocale(n);
          controller.render();
          if (canPoll()) {
            api.post(E.AP.SETTINGS_UPDATE, { locale: n }, hp.lifecycleSignal || undefined).catch((locErr) => {
              if (syncedLoc === n) syncedLoc = null;
              if ((hasOwn(locErr, 'name') ? locErr.name : undefined) !== E.EN.ABORT) logWarn('hostI18n.localeSync', locErr);
            });
          }
        }),
      );
    } catch (i18nSubErr) {
      logWarn('hostI18n.onDidChange', i18nSubErr);
    }
  }

  if (isRem) {
    if (isFn(hp.onRemoteBridgeChange)) {
      try {
        track(hp.onRemoteBridgeChange(onRemChange));
      } catch (remSubErr) {
        logWarn('onRemoteBridgeChange', remSubErr);
      }
    } else if (hp.events && isFn(hp.events.on)) {
      try {
        track(hp.events.on('host:remote-bridge-changed', onRemChange));
      } catch (evSubErr) {
        logWarn('events.on(remote-bridge)', evSubErr);
      }
    }
  }

  readBridgeSnap({ triggerPoll: false });
  if (isFn(hp.onSettingsChange)) {
    try {
      track(hp.onSettingsChange((s) => applyBridgeSnap(s, { triggerPoll: true })));
    } catch (sbSubErr) {
      logWarn('onSettingsChange', sbSubErr);
    }
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    if (hp.lifecycleSignal && isFn(hp.lifecycleSignal.removeEventListener)) {
      try {
        hp.lifecycleSignal.removeEventListener('abort', dispose);
      } catch (sigErr) {
        logWarn('lifecycleSignal.removeEventListener', sigErr);
      }
    }
    clrT(snapT);
    clrT(domT);
    let rwCur = rotWaitsHead;
    rotWaitsHead = null;
    while (rwCur) {
      const next = rwCur.next;
      rwCur.next = null;
      clrT(rwCur.id);
      rwCur.res();
      rwCur = next;
    }
    clrI(quotaT);
    if (obs) {
      try {
        obs.disconnect();
      } catch (obsErr) {
        logWarn('obs.disconnect', obsErr);
      }
    }
    if (dStore && isFn(dStore.dispose)) {
      try {
        dStore.dispose();
      } catch (dispErr) {
        logWarn('dStore.dispose', dispErr);
      }
    }
    let hdCur = hDispsHead;
    hDispsHead = null;
    while (hdCur) {
      const next = hdCur.next;
      hdCur.next = null;
      const fn = hdCur.fn;
      hdCur = next;
      try {
        if (isFn(fn)) fn();
      } catch (dispErr) {
        logWarn('hDisps.dispose', dispErr);
      }
    }
    try {
      api.abortAll();
    } catch (abErr) {
      logWarn('api.abortAll', abErr);
    }
    try {
      controller.destroy();
    } catch (ctrlErr) {
      logWarn('controller.destroy', ctrlErr);
    }
    brokerHead = null;
    try {
      addons.clear();
    } catch (adErr) {
      logWarn('addons.clear', adErr);
    }
    try {
      hp.unmountSlot();
    } catch (unmountErr) {
      logWarn('unmountSlot', unmountErr);
    }
    try {
      hp.removeStyle(styleId);
    } catch (styleErr) {
      logWarn('removeStyle', styleErr);
    }
  }

  if (hp.lifecycleSignal && isFn(hp.lifecycleSignal.addEventListener)) {
    hp.lifecycleSignal.addEventListener('abort', dispose, { once: true });
  }
  hp.onDispose(dispose);

  if (hp.lifecycleSignal?.aborted) {
    dispose();
    return createNoopStatusbarHandle();
  }

  mountToActiveBox();
  syncPortAndPoll();
  schedPoll();
  quotaT = setI(pollQuotaCfg, Q_MS);

  return Object.freeze({
    render: controller.render,
    mountToActiveBox,
    openContextPopup: controller.openContextPopup,
    openSettings: controller.openSettings,
    openGlobalLimits: controller.openGlobalLimits,
    openHostBridgeDialog: controller.openHostBridgeDialog,
    copySummary: controller.copySummary,
    exportSettings: controller.exportSettings,
    importSettings: controller.importSettings,
    checkUpdates: controller.checkUpdates,
    requestUpdate: controller.requestUpdate,
    dispose,
  });
}

/**
 * Credential-free standby renderer shown on Desktop when the Sidecar has not yet published
 * its runtime credentials before `dom-ready`/`did-finish-load` or after shutdown.
 *
 * @param {{
 *   hostPort: Record<string, unknown>,
 *   i18n: Record<string, unknown>,
 *   doc: Document | null,
 *   win: Window | null,
 *   cssText: string,
 *   styleId?: string,
 * }} deps
 * @returns {{ mountIfFound: () => boolean, dispose: () => void }}
 */
export function startStandbyStatusbar({
  hostPort: hp,
  i18n,
  doc,
  win,
  cssText,
  styleId = 'statusbar-main',
}) {
  const createStandbyNoopHandle = () =>
    Object.freeze({
      mountIfFound() {
        return false;
      },
      dispose() {},
    });

  if (hp?.lifecycleSignal?.aborted) {
    return createStandbyNoopHandle();
  }

  const isFn = (v) => typeof v === 'function';
  const ownHas = Object.hasOwn;
  const hasOwn = (obj, key) => obj !== null && (typeof obj === 'object' || typeof obj === 'function') && ownHas(obj, key);
  const logWarn = (scope, err) => {
    if (typeof console === 'undefined' || typeof console.warn !== 'function') return;
    let safeDetail = 'ERR_UNKNOWN';
    try {
      if (typeof err === 'string') {
        safeDetail = err || 'ERR_UNKNOWN';
      } else if (err && typeof err === 'object') {
        const msg = (hasOwn(err, 'message') ? err.message : undefined);
        const code = (hasOwn(err, 'code') ? err.code : undefined);
        const name = (hasOwn(err, 'name') ? err.name : undefined);
        if (typeof msg === 'string' && msg) safeDetail = msg;
        else if (typeof code === 'string' && code) safeDetail = code;
        else if (typeof name === 'string' && name) safeDetail = name;
        else safeDetail = String(err);
      } else if (err !== undefined && err !== null) {
        safeDetail = String(err);
      }
    } catch {
      safeDetail = 'ERR_UNSERIALIZABLE_ERROR';
    }
    try {
      console.warn(`[statusbar] ${scope}:`, safeDetail);
    } catch {
      // Never propagate console errors across standby lifecycle
    }
  };
  const isIgnNode = (node) => {
    if (!node || !isFn(hp.isElementInsideIgnored)) return false;
    try {
      return Boolean(hp.isElementInsideIgnored(node));
    } catch (ignErr) {
      logWarn('standby.isElementInsideIgnored', ignErr);
      return false;
    }
  };
  if (hp && hp.surface === E.HS.REMOTE_WEB) {
    return createStandbyNoopHandle();
  }

  let disposed = false;
  let observer = null;
  let currentSlotEl = null;
  let unsubscribeI18n = null;

  if (hp.hostI18n) {
    try {
      const rawHostLoc =
        isFn(hp.hostI18n.getLanguage)
          ? hp.hostI18n.getLanguage()
          : isFn(hp.hostI18n.getLocale)
            ? hp.hostI18n.getLocale()
            : '';
      const hostLoc = String(rawHostLoc || '').trim().toLowerCase();
      if (hostLoc === E.LOC.EN || hostLoc.startsWith(`${E.LOC.EN}-`)) i18n.setLocale(E.LOC.EN);
      else if (hostLoc === E.LOC.KO || hostLoc.startsWith(`${E.LOC.KO}-`)) i18n.setLocale(E.LOC.KO);
    } catch (locErr) {
      logWarn('standby.hostI18n', locErr);
    }
  }

  let tokenCss = '';
  if (hp.theme && isFn(hp.theme.getTokenCss)) {
    try {
      tokenCss = String(hp.theme.getTokenCss() || '');
    } catch (tokErr) {
      logWarn('standby.theme.getTokenCss', tokErr);
    }
  }
  const combinedCss = tokenCss ? `${tokenCss}\n${cssText || ''}` : cssText || '';
  if (hp.slotId) {
    hp.injectStyle(styleId, combinedCss, { slotId: hp.slotId });
  } else {
    hp.injectStyle(styleId, combinedCss);
  }

  const barEl = doc.createElement('div');
  barEl.className = 'agy-inline-statusbar';
  barEl.setAttribute('role', 'region');
  barEl.setAttribute('aria-label', i18n.t().standby || i18n.t().settingsTitle || 'Statusbar Standby');

  const leftEl = doc.createElement('div');
  leftEl.className = 'agy-inline-left';
  const msgEl = doc.createElement('span');
  msgEl.className = 'agy-inline-metric';
  msgEl.textContent = i18n.t().standby;
  leftEl.appendChild(msgEl);

  const rightEl = doc.createElement('div');
  rightEl.className = 'agy-inline-right';
  const reloadBtn = doc.createElement('button');
  reloadBtn.type = 'button';
  reloadBtn.className = 'agy-inline-btn';
  reloadBtn.textContent = i18n.t().reloadNow;
  reloadBtn.addEventListener('click', (ev) => {
    if (!ev || ev.isTrusted !== true) return;
    try {
      if (win && win.location && isFn(win.location.reload)) {
        win.location.reload();
      }
    } catch (relErr) {
      logWarn('standby.reload', relErr);
    }
  });
  rightEl.appendChild(reloadBtn);

  barEl.appendChild(leftEl);
  barEl.appendChild(rightEl);

  if (hp.hostI18n && isFn(hp.hostI18n.onDidChange)) {
    try {
      const unsub = hp.hostI18n.onDidChange((nextLocale) => {
        if (disposed) return;
        const lower = String(nextLocale || '').trim().toLowerCase();
        if (lower === E.LOC.EN || lower.startsWith(`${E.LOC.EN}-`)) i18n.setLocale(E.LOC.EN);
        else if (lower === E.LOC.KO || lower.startsWith(`${E.LOC.KO}-`)) i18n.setLocale(E.LOC.KO);
        else return;
        msgEl.textContent = i18n.t().standby;
        barEl.setAttribute('aria-label', i18n.t().standby || i18n.t().settingsTitle || 'Statusbar Standby');
        reloadBtn.textContent = i18n.t().reloadNow;
      });
      if (isFn(unsub)) unsubscribeI18n = unsub;
      else if (unsub && isFn(unsub.dispose)) unsubscribeI18n = () => unsub.dispose();
    } catch (subErr) {
      logWarn('standby.hostI18n.onDidChange', subErr);
    }
  }

  function mountIfFound() {
    if (disposed || !doc || !doc.body) return false;
    const rawBoxes = Array.from(doc.querySelectorAll(`[data-testid="${E.TD.IB}"]`));
    const boxes = rawBoxes.filter((b) => b && !isIgnNode(b));
    let boxEl = boxes.length > 0 ? boxes[boxes.length - 1] : null;
    if (!boxEl && isFn(hp.queryAnchor)) {
      try {
        boxEl = hp.queryAnchor(E.DA.AC) || null;
      } catch (ancErr) {
        logWarn('standby.queryAnchor', ancErr);
      }
    }
    if (!boxEl) return false;
    const slotEl = hp.mountSlot(boxEl);
    if (!slotEl) return false;
    currentSlotEl = slotEl;
    if (barEl.parentNode !== slotEl) {
      slotEl.appendChild(barEl);
    }
    return true;
  }

  const handleStandbyMutations = () => {
    if (disposed) return;
    const connected = Boolean(
      currentSlotEl &&
        (currentSlotEl.isConnected !== undefined
          ? currentSlotEl.isConnected
          : isFn(doc.contains)
            ? doc.contains(currentSlotEl)
            : Boolean(doc.body && isFn(doc.body.contains) && doc.body.contains(currentSlotEl))),
    );
    if (!connected) mountIfFound();
  };
  observer = createBodyMutationObserver(
    win,
    doc,
    hp,
    handleStandbyMutations,
    { childList: true, subtree: true },
    { debounceMs: 0, maxPendingRecords: 1000, maxWaitMs: 250, ignoreHostOwned: true },
    () => {
      if (!disposed) mountIfFound();
    },
  );

  function dispose() {
    if (disposed) return;
    disposed = true;
    if (hp.lifecycleSignal && isFn(hp.lifecycleSignal.removeEventListener)) {
      try {
        hp.lifecycleSignal.removeEventListener('abort', dispose);
      } catch (sigErr) {
        logWarn('standby.lifecycleSignal.removeEventListener', sigErr);
      }
    }
    if (observer) observer.disconnect();
    if (isFn(unsubscribeI18n)) {
      try {
        unsubscribeI18n();
      } catch (unsubErr) {
        logWarn('standby.unsubscribeI18n', unsubErr);
      }
      unsubscribeI18n = null;
    }
    try {
      barEl.remove();
    } catch (rmErr) {
      logWarn('standby.barEl.remove', rmErr);
    }
    try {
      hp.unmountSlot();
    } catch (unmountErr) {
      logWarn('standby.unmountSlot', unmountErr);
    }
    try {
      hp.removeStyle(styleId);
    } catch (styleErr) {
      logWarn('standby.removeStyle', styleErr);
    }
  }

  if (hp.lifecycleSignal && isFn(hp.lifecycleSignal.addEventListener)) {
    hp.lifecycleSignal.addEventListener('abort', dispose, { once: true });
  }
  hp.onDispose(dispose);

  if (hp.lifecycleSignal?.aborted) {
    dispose();
    return createStandbyNoopHandle();
  }

  mountIfFound();

  return Object.freeze({
    mountIfFound,
    dispose,
  });
}
