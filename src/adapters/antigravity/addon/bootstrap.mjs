/**
 * AddonManifest.v3 / AddonContextV3 lifecycle bootstrap & host integration coordinator (SRP / DIP).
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
      } catch {}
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
      .catch(() => {});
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
 * Starts the active `AddonManifest.v3` statusbar lifecycle, wiring host services, commands,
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
  const isFn = (v) => typeof v === 'function';
  const isRemoteWeb = Boolean(hp && hp.surface === 'remote-web');
  const NORMAL_POLL_MS = pollConfig.normalPollMs || 1000;
  const BURST_POLL_MS = pollConfig.burstPollMs || 400;
  const QUOTA_POLL_MS = pollConfig.quotaPollMs || 15000;
  const QUOTA_EXPIRED_RETRY_MS = pollConfig.quotaExpiredRetryMs || 5000;
  const QUOTA_FOCUS_THROTTLE_MS = pollConfig.quotaFocusThrottleMs || 3000;
  const SESSIONS_FALLBACK_POLL_MS = pollConfig.sessionsFallbackPollMs || 15000;
  const HIDDEN_POLL_MS = pollConfig.hiddenPollMs || Math.max(NORMAL_POLL_MS * 5, 5000);
  const MAX_BURST_MS = pollConfig.maxBurstMs || 20000;
  const DOM_DEBOUNCE_MS = pollConfig.domDebounceMs || 150;

  let disposed = false;
  let burstUntil = 0;
  let snapshotPollTimer = null;
  let quotaPollTimer = null;
  let domActivityTimer = null;
  let quotaInFlight = false;
  let lastQuotaRefreshAt = 0;
  let lastExpiredQuotaRetryAt = 0;
  let lastSessionsPollAt = 0;
  let observer = null;
  let hasHostLocaleAuthority = false;
  let lastSyncedHostLocaleToSidecar = null;
  const hostDisposables = [];
  const disposableStore =
    isFn(hp.createDisposableStore) ? hp.createDisposableStore() : null;
  let currentSlotEl = null;
  let activeBoxEl = null;
  let mountedBoxEl = null;
  let preferredBoxEl = null;

  const scheduleTimeout = (fn, ms) =>
    isFn(hp.setTimeout) ? hp.setTimeout(fn, ms) : setTimeout(fn, ms);
  const cancelTimeout = (id) => {
    if (id === null || id === undefined) return;
    if (isFn(hp.clearTimeout)) hp.clearTimeout(id);
    else clearTimeout(id);
  };
  const scheduleInterval = (fn, ms) =>
    isFn(hp.setInterval) ? hp.setInterval(fn, ms) : setInterval(fn, ms);
  const cancelInterval = (id) => {
    if (id === null || id === undefined) return;
    if (isFn(hp.clearInterval)) hp.clearInterval(id);
    else clearInterval(id);
  };

  function trackDisposable(item) {
    if (!item) return;
    if (disposableStore && isFn(disposableStore.add)) {
      disposableStore.add(item);
      return;
    }
    if (isFn(item)) {
      hostDisposables.push(item);
    } else if (isFn(item.dispose)) {
      hostDisposables.push(() => item.dispose());
    } else if (isFn(item.unregister)) {
      hostDisposables.push(() => item.unregister());
    }
  }

  function isDocumentHidden() {
    if (isFn(hp.isVisible)) {
      return !hp.isVisible();
    }
    return Boolean(doc && doc.hidden === true);
  }

  function hasAutoCanvasTokens() {
    const raw = typeof hp.hostVersion === 'string' ? hp.hostVersion.trim() : '';
    const match = /^(\d+)\.(\d+)/.exec(raw);
    if (!match) return false;
    const major = Number(match[1]);
    const minor = Number(match[2]);
    return major > 3 || (major === 3 && minor >= 5);
  }

  const remoteBridgeState = {
    eventConnected: null,
    baseUrl: '',
  };

  if (isRemoteWeb && isFn(hp.getRemoteBridgeState)) {
    try {
      const initialBridge = hp.getRemoteBridgeState();
      if (initialBridge && typeof initialBridge.connected === 'boolean') {
        remoteBridgeState.eventConnected = initialBridge.connected;
      }
      if (initialBridge && typeof initialBridge.baseUrl === 'string') {
        remoteBridgeState.baseUrl = initialBridge.baseUrl.trim();
      }
    } catch {}
  }

  function isRemoteBridgeConnected() {
    if (!isRemoteWeb) return true;
    if (typeof remoteBridgeState.eventConnected === 'boolean') {
      return remoteBridgeState.eventConnected;
    }
    return Boolean(
      hp.capabilities?.hasRemoteHostBridge || hp.capabilities?.hasLocalLoopback,
    );
  }

  function getRemoteBridgeState() {
    return {
      connected: isRemoteBridgeConnected(),
      baseUrl: remoteBridgeState.baseUrl,
    };
  }

  function isConversationViewTestId(tid) {
    return tid === 'conversation-view' || tid.endsWith('-tab-conversation');
  }

  const sharedState = {
    autoCompactEnabled: true,
    autoCompactWhileRunning: 'resume',
    defaultCustomLimit: null,
    modelLimits: [],
    sessionLimits: new Map(),
    quotaState: null,
    fallbackSessionId: '',
  };

  function isApiConfigured() {
    return isFn(api.isConfigured) ? Boolean(api.isConfigured()) : true;
  }

  function canPollSidecar() {
    if (isRemoteWeb && !isRemoteBridgeConnected()) return false;
    return isApiConfigured();
  }

  function applyThemeAndStyles() {
    if (disposed) return;
    let tokenCss = '';
    if (!hasAutoCanvasTokens() && hp.theme && isFn(hp.theme.getTokenCss)) {
      try {
        tokenCss = String(hp.theme.getTokenCss() || '');
      } catch {}
    }
    const combinedCss = tokenCss ? `${tokenCss}\n${cssText || ''}` : cssText || '';
    if (hp.slotId) {
      hp.injectStyle(styleId, combinedCss, { slotId: hp.slotId });
    } else {
      hp.injectStyle(styleId, combinedCss);
    }
  }

  function normalizeHostUiLocale(raw) {
    const lower = String(raw || '').trim().toLowerCase();
    if (lower === 'en' || lower.startsWith('en-')) return 'en';
    if (lower === 'ko' || lower.startsWith('ko-')) return 'ko';
    return null;
  }

  // Extenra v3.3.2+ host i18n (header [한국어|EN] switch) is the single source of truth for UI locale
  if (hp.hostI18n) {
    try {
      const rawHostLoc =
        isFn(hp.hostI18n.getLanguage)
          ? hp.hostI18n.getLanguage()
          : isFn(hp.hostI18n.getLocale)
            ? hp.hostI18n.getLocale()
            : '';
      const hostLoc = normalizeHostUiLocale(rawHostLoc);
      if (hostLoc) {
        hasHostLocaleAuthority = true;
        i18n.setLocale(hostLoc);
      }
    } catch {}
  }

  function injectOverlayStyle(containerEl) {
    if (!containerEl || !overlayCssText || !isFn(hp.createStyleElementSafe)) {
      return;
    }
    const root = isFn(containerEl.getRootNode) ? containerEl.getRootNode() : null;
    const target = root && isFn(root.appendChild) ? root : containerEl;
    if (isFn(target.querySelector) && target.querySelector('[data-agy-surface-style="1"]')) {
      return;
    }
    const styleEl = hp.createStyleElementSafe(overlayCssText);
    if (!styleEl) return;
    styleEl.setAttribute('data-agy-surface-style', '1');
    target.appendChild(styleEl);
  }

  let controllerRef = null;
  applyThemeAndStyles();
  if (hp.theme && isFn(hp.theme.onDidChange)) {
    try {
      trackDisposable(
        hp.theme.onDidChange((snap) => {
          if (!hasAutoCanvasTokens()) {
            applyThemeAndStyles();
          }
          if (controllerRef && isFn(controllerRef.setTheme)) {
            controllerRef.setTheme(snap?.mode === 'light' ? 'light' : 'dark');
          }
        }),
      );
    } catch {}
  }

  // Provide well-known service `host.statusbar` for Extenra Host's internal status-item-registry only.
  // SEC-02 / W6-03: Default-deny allowedCallers ([]) + visibility: 'host-only' blocks peer RPC access.
  const hostBrokerHandles = new Map();
  if (hp.services && isFn(hp.services.provide) && addons.statusbarService) {
    try {
      const hostStatusbarBroker = Object.freeze({
        registerItem(spec) {
          const handle = addons.statusbarService.registerItem(spec);
          const key = `${String(spec.pluginId).trim()}:${String(spec.id).trim()}`;
          hostBrokerHandles.set(key, handle);
          return Object.freeze({
            update(patch) {
              return handle.update(patch);
            },
            dispose() {
              if (hostBrokerHandles.get(key) === handle) {
                hostBrokerHandles.delete(key);
              }
              return handle.dispose();
            },
          });
        },
        updateItem(pluginId, id, patch, ownerToken) {
          if (ownerToken !== undefined) {
            return addons.statusbarService.updateItem(pluginId, id, patch, ownerToken);
          }
          const key = `${String(pluginId || '').trim()}:${String(id || '').trim()}`;
          const handle = hostBrokerHandles.get(key);
          return handle ? handle.update(patch) : false;
        },
        removeItem(pluginId, id, ownerToken) {
          const removed = addons.statusbarService.removeItem(pluginId, id, ownerToken);
          if (removed) {
            const key = `${String(pluginId || '').trim()}:${String(id || '').trim()}`;
            hostBrokerHandles.delete(key);
          }
          return removed;
        },
      });
      trackDisposable(
        hp.services.provide('host.statusbar', hostStatusbarBroker, {
          allowedCallers: [],
          visibility: 'host-only',
        }),
      );
    } catch {}
  }

  const barView = createBarViewFn({ doc, i18n });
  const surfaceViews =
    isFn(createSurfaceViewsFn)
      ? createSurfaceViewsFn({ doc, i18n, injectOverlayStyle })
      : null;

  function applySettingsPayload(settings, { fromUser = false } = {}) {
    if (!settings || typeof settings !== 'object') return;
    if (settings.locale === 'ko' || settings.locale === 'en') {
      if (hasHostLocaleAuthority) {
        // Never allow stale Sidecar settings.locale to revert Extenra Host's authoritative locale.
        // Align Sidecar's persisted locale with the host locale once per mismatch.
        const activeHostLocale = i18n.getLocale();
        if (
          !fromUser &&
          settings.locale !== activeHostLocale &&
          lastSyncedHostLocaleToSidecar !== activeHostLocale &&
          canPollSidecar()
        ) {
          lastSyncedHostLocaleToSidecar = activeHostLocale;
          api
            .post('/api/settings/update', { locale: activeHostLocale }, hp.lifecycleSignal || undefined)
            .catch(() => {
              if (lastSyncedHostLocaleToSidecar === activeHostLocale) {
                lastSyncedHostLocaleToSidecar = null;
              }
            });
        }
      } else {
        i18n.setLocale(settings.locale);
      }
    }
    if (typeof settings.autoCompact === 'boolean') {
      sharedState.autoCompactEnabled = settings.autoCompact;
    }
    if (settings.autoCompactWhileRunning === 'resume' || settings.autoCompactWhileRunning === 'defer') {
      sharedState.autoCompactWhileRunning = settings.autoCompactWhileRunning;
    }
    if (settings.defaultCustomLimit === null || typeof settings.defaultCustomLimit === 'number') {
      sharedState.defaultCustomLimit = settings.defaultCustomLimit;
    }
    if (Array.isArray(settings.modelLimits)) {
      sharedState.modelLimits = settings.modelLimits.filter(
        (m) => m && typeof m.model === 'string' && typeof m.limit === 'number',
      );
    }
    if (Array.isArray(settings.sessions)) {
      sharedState.sessionLimits.clear();
      for (const entry of settings.sessions) {
        if (entry && typeof entry.sessionId === 'string' && typeof entry.limit === 'number') {
          sharedState.sessionLimits.set(entry.sessionId, entry.limit);
        }
      }
    }
    addons.applyPersistedSettings(settings);
  }

  function scheduleSnapshotPoll() {
    if (snapshotPollTimer) cancelTimeout(snapshotPollTimer);
    if (disposed) return;
    const isHidden = isDocumentHidden();
    const delay = isHidden
      ? HIDDEN_POLL_MS
      : Date.now() < burstUntil
        ? BURST_POLL_MS
        : NORMAL_POLL_MS;
    snapshotPollTimer = scheduleTimeout(async () => {
      if (!disposed && !isDocumentHidden()) {
        await pollSessionsAndSnapshots();
      }
      scheduleSnapshotPoll();
    }, delay);
  }

  const controller = createBarControllerFn({
    api,
    i18n,
    addons,
    barView,
    surfaceViews,
    hostPort: hp,
    sharedState,
    isRemoteWeb,
    getRemoteBridgeState,
    onSettingsChanged(updated) {
      applySettingsPayload(updated, { fromUser: true });
      controller.render();
    },
    onBurstRequested() {
      burstUntil = Date.now() + MAX_BURST_MS;
      scheduleSnapshotPoll();
    },
    onRemoteHostDisconnected() {
      handleRemoteHostDisconnected();
    },
  });
  controllerRef = controller;

  const LOOPBACK_TARGET = 'antigravity-sidecar';
  const PORT_RESOLVE_RETRY_MS = pollConfig.portResolveRetryMs || 2000;
  let lastBridgeToken = '';
  let lastBridgeBaseUrl = '';
  let resolvedHostOrigin = '';
  let portResolveInFlight = null;
  let lastPortResolveAt = 0;

  function applyResolvedSidecarConnection({ triggerPoll = true } = {}) {
    if (disposed || !isFn(api.configure)) return false;
    const effectiveBaseUrl = resolvedHostOrigin || lastBridgeBaseUrl;
    if (!effectiveBaseUrl || !lastBridgeToken) return false;
    try {
      const changed = api.configure({ baseUrl: effectiveBaseUrl, token: lastBridgeToken });
      if (changed && triggerPoll && canPollSidecar()) {
        void pollQuotaAndSettings();
        void pollSessionsAndSnapshots();
      }
      return changed;
    } catch {
      return false;
    }
  }

  function isRemoteBridgeDisconnectedReason(reason) {
    return reason === 'ERR_REMOTE_HOST_NOT_CONNECTED' || reason === 'ERR_REMOTE_HOST_DISPOSED';
  }

  function handleRemoteHostDisconnected() {
    if (disposed || !isRemoteWeb) return;
    remoteBridgeState.eventConnected = false;
    lastBridgeBaseUrl = '';
    lastBridgeToken = '';
    resolvedHostOrigin = '';
    if (isFn(api.abortAll)) api.abortAll();
    if (isFn(api.clearConnection)) api.clearConnection();
    sharedState.quotaState = null;
    if (controllerRef && isFn(controllerRef.resetConnectionState)) {
      controllerRef.resetConnectionState();
    }
  }

  function maybeHandleRemoteDisconnect(reason) {
    if (!isRemoteWeb || !isRemoteBridgeDisconnectedReason(reason)) return false;
    handleRemoteHostDisconnected();
    return true;
  }

  function resolveHostSidecarOrigin({ triggerPoll = true } = {}) {
    if (
      disposed ||
      !isFn(hp.resolvePort) ||
      (isRemoteWeb && !isRemoteBridgeConnected())
    ) {
      return Promise.resolve('');
    }
    if (portResolveInFlight) return portResolveInFlight;
    lastPortResolveAt = Date.now();
    portResolveInFlight = Promise.resolve()
      .then(() => hp.resolvePort(LOOPBACK_TARGET))
      .then((lease) => {
        if (disposed) return '';
        if (lease && lease.ok === false && maybeHandleRemoteDisconnect(lease.reason)) {
          return '';
        }
        const nextOrigin =
          lease && lease.ok && typeof lease.origin === 'string' ? lease.origin.trim() : '';
        if (nextOrigin && nextOrigin !== resolvedHostOrigin) {
          resolvedHostOrigin = nextOrigin;
          applyResolvedSidecarConnection({ triggerPoll });
          controller.render();
        }
        return nextOrigin;
      })
      .catch(() => '')
      .finally(() => {
        portResolveInFlight = null;
      });
    return portResolveInFlight;
  }

  function syncHostPortAndPoll() {
    if (isFn(hp.resolvePort)) {
      void resolveHostSidecarOrigin({ triggerPoll: false }).then((origin) => {
        if (disposed) return;
        if (!origin && (!isRemoteWeb || isRemoteBridgeConnected())) {
          applyResolvedSidecarConnection({ triggerPoll: false });
        }
        if (canPollSidecar()) {
          void pollQuotaAndSettings();
          void pollSessionsAndSnapshots();
        } else {
          controller.render();
        }
      });
    } else if (canPollSidecar()) {
      void pollQuotaAndSettings();
      void pollSessionsAndSnapshots();
    } else {
      controller.render();
    }
  }

  function applyHostSettingsBridgeSnapshot(snap, { triggerPoll = true } = {}) {
    if (disposed) return;
    if (!snap || typeof snap !== 'object') return;
    if (isRemoteWeb && snap.persistence === 'packed-initial') return;
    const data = snap.data && typeof snap.data === 'object' ? snap.data : null;
    if (snap.status !== 'ok' || !data) return;

    if (
      data.mode === 'active' &&
      typeof data.baseUrl === 'string' &&
      typeof data.token === 'string' &&
      isFn(api.configure)
    ) {
      lastBridgeBaseUrl = data.baseUrl.trim();
      lastBridgeToken = data.token.trim();
      const hasResolvePort = isFn(hp.resolvePort);
      if (hasResolvePort && !resolvedHostOrigin) {
        if (triggerPoll) {
          void resolveHostSidecarOrigin({ triggerPoll: true }).then((origin) => {
            if (!disposed && !origin && (!isRemoteWeb || isRemoteBridgeConnected())) {
              applyResolvedSidecarConnection({ triggerPoll: true });
            }
          });
        }
      } else {
        applyResolvedSidecarConnection({ triggerPoll });
        if (hasResolvePort && triggerPoll) {
          void resolveHostSidecarOrigin({ triggerPoll: true });
        }
      }
    } else if (data.mode === 'standby' && !hasStaticInitialConnection) {
      lastBridgeBaseUrl = '';
      lastBridgeToken = '';
      resolvedHostOrigin = '';
      if (isFn(api.clearConnection)) {
        const cleared = api.clearConnection();
        if (cleared && isFn(controller.resetConnectionState)) {
          controller.resetConnectionState();
        }
      }
    }
    controller.render();
  }

  function handleRemoteBridgeChanged(payload) {
    if (disposed || !isRemoteWeb) return;
    const hasExplicitFlag = payload && typeof payload.connected === 'boolean';
    remoteBridgeState.eventConnected = hasExplicitFlag
      ? payload.connected
      : Boolean(
          hp.capabilities?.hasRemoteHostBridge || hp.capabilities?.hasLocalLoopback,
        );
    remoteBridgeState.baseUrl =
      payload && typeof payload.baseUrl === 'string' ? payload.baseUrl.trim() : '';

    if (isRemoteBridgeConnected()) {
      resolvedHostOrigin = '';
      if (isFn(hp.getSettings)) {
        try {
          applyHostSettingsBridgeSnapshot(hp.getSettings(), { triggerPoll: false });
        } catch {}
      }
      if (isFn(controller.resetConnectionState)) {
        controller.resetConnectionState();
      }
      syncHostPortAndPoll();
    } else {
      handleRemoteHostDisconnected();
      controller.render();
    }
  }

  function isElementVisible(el) {
    if (!el) return false;
    if (isFn(el.getClientRects)) {
      const rects = el.getClientRects();
      if (rects && rects.length > 0) return true;
    }
    return el.offsetParent !== null;
  }

  function readCascadeId(el) {
    if (!el || !isFn(el.getAttribute)) return '';
    const raw = String(el.getAttribute('data-cascade-id') || '').trim();
    return raw && raw !== 'remote-session' ? raw : '';
  }

  function isConversationViewEl(el) {
    if (!el || !isFn(el.getAttribute)) return false;
    const tid = String(el.getAttribute('data-testid') || '').trim();
    return Boolean(tid && isConversationViewTestId(tid));
  }

  function findClosestCascadeCarrier(startEl) {
    let cur = startEl && startEl.nodeType === 3 ? startEl.parentElement : startEl;
    while (cur && cur.nodeType === 1) {
      if (readCascadeId(cur)) return cur;
      // Stop at the nearest conversation/subagent view boundary so a nested subagent view
      // without its own data-cascade-id never leaks an outer parent conversation's ID.
      if (isConversationViewEl(cur)) return null;
      cur = cur.parentElement;
    }
    return null;
  }

  function findClosestConversationView(startEl) {
    let cur = startEl && startEl.nodeType === 3 ? startEl.parentElement : startEl;
    while (cur && cur.nodeType === 1) {
      if (isConversationViewEl(cur)) return cur;
      cur = cur.parentElement;
    }
    return null;
  }

  function isElementHiddenForCascade(el) {
    if (!el) return true;
    if (el.hidden === true) return true;
    if (el.style && (el.style.display === 'none' || el.style.visibility === 'hidden')) return true;
    if (isFn(el.getAttribute) && el.getAttribute('aria-hidden') === 'true') return true;
    if (isFn(el.getClientRects)) {
      const rects = el.getClientRects();
      if (!rects || rects.length === 0) return true;
    }
    return false;
  }

  function isSidebarOrNavEl(el) {
    if (!el || el.nodeType !== 1) return false;
    const tag = typeof el.tagName === 'string' ? el.tagName.toUpperCase() : '';
    if (tag === 'ASIDE' || tag === 'NAV') return true;
    if (isFn(el.getAttribute)) {
      const tid = String(el.getAttribute('data-testid') || '').trim();
      if (
        tid === 'conversation-list-sidebar' ||
        tid === 'sidebar' ||
        tid === 'left-sidebar'
      ) {
        return true;
      }
    }
    return false;
  }

  function findSingleDescendantViewOrCarrier(rootEl) {
    if (!rootEl || !rootEl.childNodes) return null;
    let firstCarrier = null;
    let matchedCascadeId = '';
    let ambiguousCarrier = false;
    let matchedView = null;
    let viewCount = 0;

    function walk(node, insideView) {
      if (!node || !node.childNodes) return;
      for (let i = 0; i < node.childNodes.length; i += 1) {
        const ch = node.childNodes[i];
        if (!ch || ch.nodeType !== 1 || isOwnNode(ch) || isHostIgnoredNode(ch) || isSidebarOrNavEl(ch) || isElementHiddenForCascade(ch)) {
          continue;
        }
        const chIsView = isConversationViewEl(ch);
        if (chIsView && insideView) {
          // Do not descend into a nested subagent/tab conversation inside another conversation view.
          continue;
        }
        const cid = readCascadeId(ch);
        if (cid) {
          if (!firstCarrier) {
            firstCarrier = ch;
            matchedCascadeId = cid;
          } else if (cid !== matchedCascadeId) {
            ambiguousCarrier = true;
          }
        }
        if (chIsView) {
          if (!matchedView) matchedView = ch;
          viewCount += 1;
        }
        walk(ch, insideView || chIsView);
      }
    }

    walk(rootEl, isConversationViewEl(rootEl));
    if (ambiguousCarrier) return null;
    if (firstCarrier) return firstCarrier;
    if (viewCount === 1 && matchedView) return matchedView;
    return null;
  }

  function resolveConversationView(boxEl) {
    if (!boxEl) return null;
    const carrier = findClosestCascadeCarrier(boxEl);
    if (carrier) return carrier;
    const viewEl = findClosestConversationView(boxEl);
    if (viewEl) return viewEl;

    let cur = boxEl.parentElement;
    while (cur && cur.nodeType === 1 && cur !== doc.body) {
      const paneBoxes =
        isFn(cur.querySelectorAll)
          ? Array.from(cur.querySelectorAll('[data-testid="agent-input-box"]'))
          : [];
      const visiblePaneBoxes = paneBoxes.filter(isElementVisible);
      const effectiveCount =
        visiblePaneBoxes.length > 0 ? visiblePaneBoxes.length : paneBoxes.length;
      if (effectiveCount > 1) break;
      const candidate = findSingleDescendantViewOrCarrier(cur);
      if (candidate) return candidate;
      cur = cur.parentElement;
    }
    if (isFn(hp.queryAnchor)) {
      try {
        const anchorView = hp.queryAnchor('conversation-view');
        if (anchorView && isFn(anchorView.contains) && anchorView.contains(boxEl)) {
          return anchorView;
        }
      } catch {}
    }
    return boxEl;
  }

  function findBoxForView(viewEl, boxes) {
    if (!viewEl || !Array.isArray(boxes) || boxes.length === 0) return null;
    const directMatches = boxes.filter((b) => resolveConversationView(b) === viewEl);
    if (directMatches.length > 0) {
      const vis = directMatches.filter(isElementVisible);
      return vis.length > 0 ? vis[vis.length - 1] : directMatches[0];
    }
    if (isFn(viewEl.querySelector)) {
      const boxInView = viewEl.querySelector('[data-testid="agent-input-box"]');
      if (boxInView && boxes.includes(boxInView)) {
        const nearestView = findClosestConversationView(boxInView);
        if (!nearestView || nearestView === viewEl) return boxInView;
      }
    }
    return null;
  }

  function isNodeInDocument(node) {
    if (!node) return false;
    if (isFn(doc.contains)) return doc.contains(node);
    if (doc.documentElement && isFn(doc.documentElement.contains)) {
      return doc.documentElement.contains(node);
    }
    if (doc.body && isFn(doc.body.contains)) {
      return doc.body.contains(node);
    }
    return node.isConnected !== false;
  }

  function findActiveInputBox() {
    if (!doc || !doc.body) return null;
    const boxes = Array.from(doc.querySelectorAll('[data-testid="agent-input-box"]')).filter(
      (b) => !isHostIgnoredNode(b),
    );
    if (boxes.length === 0) {
      if (isFn(hp.queryAnchor)) {
        try {
          const anchorComposer = hp.queryAnchor('active-composer');
          if (anchorComposer) return anchorComposer;
        } catch {}
      }
      return null;
    }

    if (preferredBoxEl) {
      if (isNodeInDocument(preferredBoxEl) && boxes.includes(preferredBoxEl) && isElementVisible(preferredBoxEl)) {
        return preferredBoxEl;
      }
      preferredBoxEl = null;
    }

    const focused = doc.activeElement;
    if (focused && focused.nodeType === 1) {
      const focusedBox =
        isFn(focused.closest)
          ? focused.closest('[data-testid="agent-input-box"]')
          : null;
      if (focusedBox && boxes.includes(focusedBox) && isElementVisible(focusedBox)) return focusedBox;

      const focusedView =
        findClosestConversationView(focused) || findClosestCascadeCarrier(focused);
      if (focusedView) {
        const boxInView = findBoxForView(focusedView, boxes);
        if (boxInView && isElementVisible(boxInView)) return boxInView;
      }
    }

    if (activeBoxEl && isNodeInDocument(activeBoxEl) && boxes.includes(activeBoxEl)) {
      if (isElementVisible(activeBoxEl)) return activeBoxEl;
    }

    const visibleBoxes = boxes.filter(isElementVisible);
    if (visibleBoxes.length > 0) {
      return visibleBoxes[visibleBoxes.length - 1];
    }
    return boxes[boxes.length - 1];
  }

  function mountToActiveBox({ force = false } = {}) {
    if (disposed) return false;
    const boxEl = findActiveInputBox();
    if (!boxEl) {
      if (!isRemoteWeb) return false;
      activeBoxEl = null;
      mountedBoxEl = null;
      const anchorSlotEl = hp.mountSlot(null);
      if (!anchorSlotEl) return false;
      currentSlotEl = anchorSlotEl;
      if (isFn(barView.setRemoteDockMode)) {
        barView.setRemoteDockMode(true);
      }
      if (controller.rootEl.parentNode !== anchorSlotEl) {
        anchorSlotEl.appendChild(controller.rootEl);
      }
      controller.setTargetView(null, null);
      return true;
    }

    if (!force && mountedBoxEl === boxEl && isCurrentMountHealthy()) {
      activeBoxEl = boxEl;
      const viewEl = resolveConversationView(boxEl) || boxEl;
      controller.setTargetView(viewEl, boxEl);
      return true;
    }

    activeBoxEl = boxEl;
    const slotEl = hp.mountSlot(boxEl);
    if (!slotEl) return false;
    mountedBoxEl = boxEl;
    currentSlotEl = slotEl;
    if (isFn(barView.setRemoteDockMode)) {
      barView.setRemoteDockMode(false);
    }
    if (controller.rootEl.parentNode !== slotEl) {
      slotEl.appendChild(controller.rootEl);
    }
    const viewEl = resolveConversationView(boxEl) || boxEl;
    controller.setTargetView(viewEl, boxEl);
    return true;
  }

  function isCurrentMountHealthy() {
    return Boolean(
      activeBoxEl &&
        currentSlotEl &&
        isNodeInDocument(activeBoxEl) &&
        isNodeInDocument(currentSlotEl) &&
        controller.rootEl.parentNode === currentSlotEl,
    );
  }

  function triggerImmediateActivityRefresh({ structural = false } = {}) {
    if (disposed) return;
    if (structural) {
      burstUntil = Math.max(burstUntil, Date.now() + 8000);
    }
    if (domActivityTimer) return;
    domActivityTimer = scheduleTimeout(() => {
      domActivityTimer = null;
      if (disposed) return;
      if (structural || !isCurrentMountHealthy()) {
        mountToActiveBox();
      }
      if (canPollSidecar()) {
        controller.refreshSnapshot();
      }
    }, DOM_DEBOUNCE_MS);
  }

  function hasExpiredQuotaBucket(quotaState, now) {
    if (!quotaState || !quotaState.available || !Array.isArray(quotaState.groups)) return false;
    for (const g of quotaState.groups) {
      const buckets = Array.isArray(g?.buckets) ? g.buckets : [];
      for (const b of buckets) {
        if (typeof b?.remainingPercent !== 'number' || b.remainingPercent >= 100) continue;
        if (typeof b?.resetTime !== 'string' || !b.resetTime.trim()) continue;
        const resetMs = Date.parse(b.resetTime.trim());
        if (Number.isFinite(resetMs) && resetMs <= now) {
          return true;
        }
      }
    }
    return false;
  }

  async function refreshQuotaNow({ forceRefresh = false } = {}) {
    if (disposed || !canPollSidecar() || quotaInFlight) return;
    quotaInFlight = true;
    lastQuotaRefreshAt = Date.now();
    try {
      const payload = forceRefresh ? { forceRefresh: true } : {};
      sharedState.quotaState = await api.post('/api/quota', payload, hp.lifecycleSignal || undefined);
    } catch (err) {
      maybeHandleRemoteDisconnect(err?.code);
    } finally {
      quotaInFlight = false;
      if (!disposed) controller.render();
    }
  }

  async function pollSessionsAndSnapshots() {
    if (disposed) return;
    mountToActiveBox();
    if (!canPollSidecar()) {
      controller.render();
      return;
    }
    const now = Date.now();
    if (
      !api.isConnected() &&
      isFn(hp.resolvePort) &&
      now - lastPortResolveAt >= PORT_RESOLVE_RETRY_MS
    ) {
      void resolveHostSidecarOrigin({ triggerPoll: true });
    }
    if (
      hasExpiredQuotaBucket(sharedState.quotaState, now) &&
      now - lastExpiredQuotaRetryAt >= QUOTA_EXPIRED_RETRY_MS
    ) {
      lastExpiredQuotaRetryAt = now;
      void refreshQuotaNow({ forceRefresh: true });
    }
    const snapshotPromise = controller.refreshSnapshot();
    const hasExplicitSid =
      isFn(controller.hasExplicitSessionId) &&
      controller.hasExplicitSessionId();
    const shouldPollSessions =
      !hasExplicitSid ||
      !sharedState.fallbackSessionId ||
      now - lastSessionsPollAt >= SESSIONS_FALLBACK_POLL_MS;
    const sessionsPromise = shouldPollSessions
      ? ((lastSessionsPollAt = now),
        api
          .post('/api/sessions', {}, hp.lifecycleSignal || undefined)
          .then((sessRes) => {
            if (Array.isArray(sessRes?.sessions) && sessRes.sessions.length > 0) {
              const preferredSession =
                sessRes.sessions.find((s) => s && s.sessionId && !s.isSubagent) ||
                sessRes.sessions[0];
              const topSid = preferredSession?.sessionId || '';
              if (topSid && topSid !== sharedState.fallbackSessionId) {
                sharedState.fallbackSessionId = topSid;
                if (
                  !isFn(controller.hasExplicitSessionId) ||
                  !controller.hasExplicitSessionId()
                ) {
                  controller.refreshSnapshot();
                }
              }
            }
          })
          .catch((err) => {
            maybeHandleRemoteDisconnect(err?.code);
          }))
      : Promise.resolve();
    await Promise.all([snapshotPromise, sessionsPromise]);
  }

  async function pollQuotaAndSettings() {
    if (disposed || !canPollSidecar()) return;
    try {
      const settings = await api.post('/api/settings/get', {}, hp.lifecycleSignal || undefined);
      applySettingsPayload(settings);
      controller.render();
    } catch (err) {
      if (maybeHandleRemoteDisconnect(err?.code)) return;
    }
    const shouldForce = hasExpiredQuotaBucket(sharedState.quotaState, Date.now());
    await refreshQuotaNow({ forceRefresh: shouldForce });
  }

  function isHostIgnoredNode(node) {
    if (!node || !isFn(hp.isElementInsideIgnored)) return false;
    try {
      return Boolean(hp.isElementInsideIgnored(node));
    } catch {
      return false;
    }
  }

  function isOwnNode(node) {
    let cur = node && node.nodeType === 3 ? node.parentElement : node;
    while (cur && cur.nodeType === 1) {
      if (
        cur === currentSlotEl ||
        cur === controller.rootEl ||
        (cur.getAttribute && cur.getAttribute('data-addon-host-owner') === hp.pluginId)
      ) {
        return true;
      }
      cur = cur.parentElement;
    }
    return false;
  }

  function isOwnMutation(m) {
    if (isOwnNode(m.target) || isHostIgnoredNode(m.target)) return true;
    if (m.type === 'childList') {
      const added = m.addedNodes ? Array.from(m.addedNodes) : [];
      const removed = m.removedNodes ? Array.from(m.removedNodes) : [];
      const changed = added.concat(removed);
      if (changed.length > 0 && changed.every((n) => isOwnNode(n))) {
        return true;
      }
    }
    return false;
  }

  const onFocusIn = () => {
    if (disposed) return;
    preferredBoxEl = null;
    mountToActiveBox();
  };
  const onPointerDown = (e) => {
    if (disposed || !e || !e.target) return;
    const target = e.target.nodeType === 3 ? e.target.parentElement : e.target;
    if (!target || target.nodeType !== 1 || isOwnNode(target) || isHostIgnoredNode(target)) return;
    const boxes = Array.from(doc.querySelectorAll('[data-testid="agent-input-box"]'));
    if (boxes.length === 0) return;
    let targetBox =
      isFn(target.closest)
        ? target.closest('[data-testid="agent-input-box"]')
        : null;
    if (targetBox && !boxes.includes(targetBox)) {
      targetBox = null;
    }
    if (!targetBox) {
      const clickedView =
        findClosestConversationView(target) || findClosestCascadeCarrier(target);
      if (clickedView) {
        targetBox = findBoxForView(clickedView, boxes);
      }
    }
    if (targetBox && isElementVisible(targetBox)) {
      preferredBoxEl = targetBox;
      activeBoxEl = targetBox;
      mountToActiveBox();
    }
  };
  const onQuotaFocusOrVisible = () => {
    if (disposed || !canPollSidecar()) return;
    if (isDocumentHidden()) return;
    scheduleSnapshotPoll();
    const now = Date.now();
    if (now - lastQuotaRefreshAt < QUOTA_FOCUS_THROTTLE_MS) return;
    void refreshQuotaNow({ forceRefresh: true });
  };
  const onQuotaClick = (ev) => {
    if (!ev || ev.isTrusted !== true) return;
    if (disposed || !canPollSidecar()) return;
    void refreshQuotaNow({ forceRefresh: true });
  };

  function bindManaged(target, type, listener) {
    if (!target || !isFn(target.addEventListener)) return;
    if (isFn(hp.addManagedListener)) {
      trackDisposable(hp.addManagedListener(target, type, listener));
    } else {
      target.addEventListener(type, listener);
      trackDisposable(() => {
        if (isFn(target.removeEventListener)) {
          target.removeEventListener(type, listener);
        }
      });
    }
  }

  bindManaged(doc, 'focusin', onFocusIn);
  bindManaged(doc, 'pointerdown', onPointerDown);
  if (isFn(hp.onVisibilityChange)) {
    try {
      trackDisposable(
        hp.onVisibilityChange((ev) => {
          if (disposed) return;
          scheduleSnapshotPoll();
          if (ev && ev.visible && ev.reason !== 'blur') {
            onQuotaFocusOrVisible();
          }
        }),
      );
    } catch {}
  } else {
    bindManaged(doc, 'visibilitychange', onQuotaFocusOrVisible);
    if (win) bindManaged(win, 'focus', onQuotaFocusOrVisible);
  }
  if (barView.quota5hEl) bindManaged(barView.quota5hEl, 'click', onQuotaClick);
  if (barView.quotaEl) bindManaged(barView.quotaEl, 'click', onQuotaClick);

  function isStructuralNode(node) {
    if (!node || node.nodeType !== 1) return false;
    if (readCascadeId(node) || isConversationViewEl(node)) return true;
    if (isFn(node.getAttribute) && node.getAttribute('data-testid') === 'agent-input-box') {
      return true;
    }
    if (node.childNodes && node.childNodes.length === 0) return false;
    if (isFn(node.querySelector)) {
      return Boolean(node.querySelector('[data-testid="agent-input-box"], [data-cascade-id]'));
    }
    return false;
  }

  function hasStructuralNodes(mutation) {
    if (mutation.type !== 'childList') return false;
    const lists = [mutation.addedNodes, mutation.removedNodes];
    for (const list of lists) {
      if (!list) continue;
      for (let i = 0; i < list.length; i += 1) {
        if (isStructuralNode(list[i])) return true;
      }
    }
    return false;
  }

  const handleBodyMutations = (mutations) => {
    if (disposed || !Array.isArray(mutations)) return;
    let sawCascadeAttr = false;
    let sawExternalChange = false;
    let sawStructuralChange = false;
    for (const m of mutations) {
      if (isOwnMutation(m)) continue;
      sawExternalChange = true;
      if (m.type === 'attributes' && m.attributeName === 'data-cascade-id') {
        sawCascadeAttr = true;
      } else if (!sawStructuralChange && hasStructuralNodes(m)) {
        sawStructuralChange = true;
      }
    }
    if (sawCascadeAttr) {
      burstUntil = Math.max(burstUntil, Date.now() + 8000);
      mountToActiveBox({ force: true });
      if (canPollSidecar()) controller.refreshSnapshot();
    } else if (sawExternalChange) {
      const needsRemount = sawStructuralChange || !isCurrentMountHealthy();
      if (needsRemount) {
        mountToActiveBox({ force: true });
      }
      triggerImmediateActivityRefresh({ structural: needsRemount });
    }
  };

  observer = createBodyMutationObserver(
    win,
    doc,
    hp,
    handleBodyMutations,
    { childList: true, subtree: true, attributes: true, attributeFilter: ['data-cascade-id'] },
    {
      debounceMs: 0,
      maxPendingRecords: 1000,
      maxWaitMs: 250,
      ignoreHostOwned: true,
      ignoreEditable: true,
      deferDuringComposition: true,
    },
    () => {
      if (!disposed) mountToActiveBox({ force: true });
    },
  );

  // Register Tier-1 commands across both Desktop and Remote Web
  if (isFn(hp.registerCommand)) {
    const mkCmd = (id, getSuffix, run) => ({
      id,
      getLabel: () => `${i18n.t().settingsTitle}: ${getSuffix()}`,
      run,
    });
    const commands = [
      mkCmd('open-settings', () => i18n.t().tabSettings, () => !disposed && controller.openSettings()),
      mkCmd('open-global-limits', () => i18n.t().globalLimitBtn, () => !disposed && controller.openGlobalLimits()),
      mkCmd('refresh-quota', () => i18n.t().reloadNow, () => {
        if (!disposed && canPollSidecar()) void refreshQuotaNow({ forceRefresh: true });
      }),
      mkCmd('compact-now', () => '/compact', () => {
        if (!disposed && canPollSidecar() && isFn(controller.triggerCompact)) controller.triggerCompact();
      }),
      mkCmd('check-updates', () => i18n.t().updateCheckBtn, () => {
        if (!disposed && isFn(controller.checkUpdates)) void controller.checkUpdates({ notify: true });
      }),
    ];
    if (isRemoteWeb && isFn(hp.openHostBridgeDialog)) {
      commands.push(
        mkCmd('open-host-bridge', () => i18n.t().remoteBridgeOpenBtn, () => {
          if (!disposed && isFn(controller.openHostBridgeDialog)) controller.openHostBridgeDialog();
        }),
      );
    }
    if (isFn(hp.writeClipboardText)) {
      commands.push(
        mkCmd('copy-summary', () => i18n.t().copySummaryBtn, () => {
          if (!disposed && isFn(controller.copySummary)) void controller.copySummary();
        }),
      );
    }
    for (const cmd of commands) {
      try {
        trackDisposable(
          hp.registerCommand(cmd.id, {
            label: cmd.getLabel(),
            getLabel: cmd.getLabel,
            run: cmd.run,
          }),
        );
      } catch {}
    }
  }

  // Subscribe to Extenra v3.3.2+ centralized host global locale changes (Settings header, Addon Manager & Remote Web drawer)
  if (hp.hostI18n && isFn(hp.hostI18n.onDidChange)) {
    try {
      trackDisposable(
        hp.hostI18n.onDidChange((nextLocale) => {
          if (disposed) return;
          const normalized = normalizeHostUiLocale(nextLocale);
          if (!normalized) return;
          hasHostLocaleAuthority = true;
          lastSyncedHostLocaleToSidecar = normalized;
          i18n.setLocale(normalized);
          controller.render();
          if (canPollSidecar()) {
            api
              .post('/api/settings/update', { locale: normalized }, hp.lifecycleSignal || undefined)
              .catch(() => {
                if (lastSyncedHostLocaleToSidecar === normalized) {
                  lastSyncedHostLocaleToSidecar = null;
                }
              });
          }
        }),
      );
    } catch {}
  }

  // Subscribe to central Remote Host Bridge transitions on Remote Web (v3.5.0 typed API preferred)
  if (isRemoteWeb) {
    if (isFn(hp.onRemoteBridgeChange)) {
      try {
        trackDisposable(hp.onRemoteBridgeChange(handleRemoteBridgeChanged));
      } catch {}
    } else if (hp.events && isFn(hp.events.on)) {
      try {
        trackDisposable(hp.events.on('host:remote-bridge-changed', handleRemoteBridgeChanged));
      } catch {}
    }
  }

  // Host settingsBridge subscription (Desktop + Remote Web via Native Host v3.1.1 central Host Bridge)
  if (isFn(hp.getSettings)) {
    try {
      applyHostSettingsBridgeSnapshot(hp.getSettings(), { triggerPoll: false });
    } catch {}
  }
  if (isFn(hp.onSettingsChange)) {
    try {
      trackDisposable(
        hp.onSettingsChange((nextSnap) => {
          applyHostSettingsBridgeSnapshot(nextSnap, { triggerPoll: true });
        }),
      );
    } catch {}
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    if (snapshotPollTimer) cancelTimeout(snapshotPollTimer);
    if (domActivityTimer) cancelTimeout(domActivityTimer);
    if (quotaPollTimer) cancelInterval(quotaPollTimer);
    if (observer) observer.disconnect();
    if (disposableStore && isFn(disposableStore.dispose)) {
      try {
        disposableStore.dispose();
      } catch {}
    }
    while (hostDisposables.length > 0) {
      const fn = hostDisposables.pop();
      try {
        fn();
      } catch {}
    }
    api.abortAll();
    controller.destroy();
    hostBrokerHandles.clear();
    addons.clear();
    try {
      hp.unmountSlot();
    } catch {}
    try {
      hp.removeStyle(styleId);
    } catch {}
  }

  if (hp.lifecycleSignal && isFn(hp.lifecycleSignal.addEventListener)) {
    hp.lifecycleSignal.addEventListener('abort', dispose, { once: true });
  }
  hp.onDispose(dispose);

  mountToActiveBox();
  syncHostPortAndPoll();
  scheduleSnapshotPoll();
  quotaPollTimer = scheduleInterval(pollQuotaAndSettings, QUOTA_POLL_MS);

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
  const isFn = (v) => typeof v === 'function';
  if (hp && hp.surface === 'remote-web') {
    return Object.freeze({
      mountIfFound() {
        return false;
      },
      dispose() {},
    });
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
      if (hostLoc === 'en' || hostLoc.startsWith('en-')) i18n.setLocale('en');
      else if (hostLoc === 'ko' || hostLoc.startsWith('ko-')) i18n.setLocale('ko');
    } catch {}
  }

  let tokenCss = '';
  if (hp.theme && isFn(hp.theme.getTokenCss)) {
    try {
      tokenCss = String(hp.theme.getTokenCss() || '');
    } catch {}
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
  barEl.setAttribute('aria-label', 'Statusbar Standby');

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
    } catch {}
  });
  rightEl.appendChild(reloadBtn);

  barEl.appendChild(leftEl);
  barEl.appendChild(rightEl);

  if (hp.hostI18n && isFn(hp.hostI18n.onDidChange)) {
    try {
      const unsub = hp.hostI18n.onDidChange((nextLocale) => {
        if (disposed) return;
        const lower = String(nextLocale || '').trim().toLowerCase();
        if (lower === 'en' || lower.startsWith('en-')) i18n.setLocale('en');
        else if (lower === 'ko' || lower.startsWith('ko-')) i18n.setLocale('ko');
        else return;
        msgEl.textContent = i18n.t().standby;
        reloadBtn.textContent = i18n.t().reloadNow;
      });
      if (isFn(unsub)) unsubscribeI18n = unsub;
    } catch {}
  }

  function mountIfFound() {
    if (disposed || !doc || !doc.body) return false;
    const boxes = Array.from(doc.querySelectorAll('[data-testid="agent-input-box"]'));
    let boxEl = boxes.length > 0 ? boxes[boxes.length - 1] : null;
    if (!boxEl && isFn(hp.queryAnchor)) {
      try {
        boxEl = hp.queryAnchor('active-composer') || null;
      } catch {}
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
    if (observer) observer.disconnect();
    if (isFn(unsubscribeI18n)) {
      try {
        unsubscribeI18n();
      } catch {}
      unsubscribeI18n = null;
    }
    try {
      barEl.remove();
    } catch {}
    try {
      hp.unmountSlot();
    } catch {}
    try {
      hp.removeStyle(styleId);
    } catch {}
  }

  hp.onDispose(dispose);
  mountIfFound();

  return Object.freeze({
    mountIfFound,
    dispose,
  });
}
