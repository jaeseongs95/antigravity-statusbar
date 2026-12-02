/**
 * Stateful AddonContextV3 statusbar controller (SRP / DIP).
 *
 * API-First 3-Tier Design:
 * - Zero manual coordinate math, resize listeners, or manual Escape/outside-click handling.
 * - Quick Popover (2-tab Context + Quick Settings) -> Tier-3 Shadow Canvas inside `hostPort.openPopup`
 * - Unified Settings Page (Desktop inline + Remote Web / Addon Manager modal) -> Tier-3 Shadow Canvas inside `hostPort.registerSettingsPage`
 * - Standalone Global Context Limits modal -> Tier-3 Shadow Canvas inside `hostPort.openModal`
 * - Transient notifications -> Tier-1 `hostPort.showToast(...)` (plus inline bar status note fallback)
 * - In-place DOM patching preserves focused inputs and row action focus across 1-second live polls.
 */

export function createBarController({
  api,
  i18n,
  addons,
  barView,
  surfaceViews,
  hostPort,
  sharedState,
  isRemoteWeb = false,
  getRemoteBridgeState = null,
  onSettingsChanged,
  onBurstRequested,
  presets,
}) {
  const PRESETS =
    Array.isArray(presets) && presets.length > 0
      ? presets
      : [32000, 64000, 128000, 200000, 256000, 384000, 512000, 980000];

  const state = {
    disposed: false,
    viewEl: null,
    themeMode: 'dark',
    contextPopupHandle: null,
    contextPopupView: null,
    contextPopupTab: 'context',
    globalModalHandle: null,
    globalModalView: null,
    settingsPageHandle: null,
    settingsPageOverlayHandle: null,
    settingsPageView: null,
    settingsPageOpen: false,
    noteTimer: null,
    popupFeedbackTimer: null,
    modalFeedbackTimer: null,
    settingsFeedbackTimer: null,
    lastSessionId: '',
    snapshot: null,
    epoch: 0,
    abortCtrl: null,
    inFlight: false,
    inFlightPromise: null,
    pendingRefresh: false,
    compacting: false,
    lastAddonsKey: '',
    lastPopupPatchKey: '',
    lastModalPatchKey: '',
    lastSettingsPatchKey: '',
    lastAutoErrAt: 0,
    consecutiveSnapshotFailures: 0,
    lastConnectionError: null,
    // Controlled form drafts (preserved across live poll updates)
    popupDraft: {
      scope: 'session',
      preset: '',
      customLimit: '',
      dirty: false,
      syncedKey: '',
      feedback: '',
      feedbackIsErr: false,
    },
    modalDraft: {
      defaultPreset: '',
      defaultLimitInput: '',
      defaultDirty: false,
      modelNameInput: '',
      modelPreset: '',
      modelLimitInput: '',
      feedback: '',
      feedbackIsErr: false,
    },
    settingsDraft: {
      feedback: '',
      feedbackIsErr: false,
    },
    updateStatusUnsub: null,
    updateState: {
      loaded: false,
      supported: !isRemoteWeb,
      ok: true,
      currentVersion: typeof hostPort?.pluginVersion === 'string' ? hostPort.pluginVersion : '',
      latestVersion: '',
      updateAvailable: false,
      releaseTag: '',
      releaseUrl: '',
      checkedAt: '',
      pendingTrustApproval: false,
      reason: '',
      checking: false,
      applying: false,
      appliedVersion: '',
      requiresTrustApproval: false,
      requiresHostApproval: false,
    },
  };

  const HOST_APPROVAL_UPDATE_REASONS = new Set([
    'ERR_TRUSTED_PLUGIN_REQUIRES_HOST_APPROVAL',
    'ERR_AUTO_UPDATE_DISABLED_BY_POLICY',
    'ERR_SELF_UPDATE_POLICY_DISABLED',
    'ERR_UPDATE_PERMISSION_EXPANSION_REQUIRES_USER',
  ]);

  function isHostApprovalRequiredVersion(ver) {
    const m = /^(\d+)\.(\d+)\.(\d+)/.exec(String(ver || '').trim());
    if (!m) return false;
    const maj = Number(m[1]);
    const min = Number(m[2]);
    const pat = Number(m[3]);
    return maj > 3 || (maj === 3 && (min > 8 || (min === 8 && pat >= 2)));
  }

  function resolveUpdateFailureMessage(tr, reason) {
    if (reason === 'ERR_UPDATE_REQUEST_RATE_LIMITED') return tr.updateSummaryRateLimited;
    if (reason === 'ERR_UPDATE_USER_GESTURE_REQUIRED') return tr.updateSummaryUserGesture;
    return null;
  }

  const hasUpdatesApi = Boolean(
    hostPort &&
      (typeof hostPort.getUpdateStatus === 'function' ||
        typeof hostPort.checkForUpdate === 'function' ||
        typeof hostPort.requestPluginUpdate === 'function'),
  );

  function resolveInitialThemeMode() {
    if (hostPort && hostPort.theme) {
      try {
        if (typeof hostPort.theme.getMode === 'function') {
          return hostPort.theme.getMode() === 'light' ? 'light' : 'dark';
        }
        if (typeof hostPort.theme.get === 'function') {
          const snap = hostPort.theme.get();
          if (snap && snap.mode === 'light') return 'light';
        }
      } catch {}
    }
    return 'dark';
  }
  state.themeMode = resolveInitialThemeMode();

  const scheduleTimeout = (fn, ms) =>
    typeof hostPort?.setTimeout === 'function' ? hostPort.setTimeout(fn, ms) : setTimeout(fn, ms);
  const cancelTimeout = (id) => {
    if (id === null || id === undefined) return;
    if (typeof hostPort?.clearTimeout === 'function') {
      hostPort.clearTimeout(id);
    } else {
      clearTimeout(id);
    }
  };

  function isApiConfigured() {
    return typeof api.isConfigured === 'function' ? Boolean(api.isConfigured()) : true;
  }

  function isRemoteHostDisconnectedCode(code) {
    return code === 'ERR_REMOTE_HOST_NOT_CONNECTED' || code === 'ERR_REMOTE_HOST_DISPOSED';
  }

  function readRemoteBridgeState() {
    if (!isRemoteWeb) {
      return { connected: true, baseUrl: '' };
    }
    const baseState =
      typeof getRemoteBridgeState === 'function'
        ? getRemoteBridgeState()
        : {
            connected: Boolean(
              hostPort?.capabilities?.hasRemoteHostBridge || hostPort?.capabilities?.hasLocalLoopback,
            ),
            baseUrl: '',
          };
    const errDisconnected = isRemoteHostDisconnectedCode(state.lastConnectionError?.code);
    return {
      connected: Boolean(baseState?.connected) && !errDisconnected,
      baseUrl: typeof baseState?.baseUrl === 'string' ? baseState.baseUrl.trim() : '',
    };
  }

  function isRemoteBridgeConnected() {
    return readRemoteBridgeState().connected;
  }

  function emitToast(message, variant = 'info', durationMs = 3500) {
    if (!message || state.disposed) return false;
    if (hostPort && typeof hostPort.showToast === 'function') {
      try {
        hostPort.showToast({ message, variant, durationMs });
        return true;
      } catch {}
    }
    return false;
  }

  function showNote(text, durationMs = 4000, toastVariant = null) {
    if (state.noteTimer) {
      cancelTimeout(state.noteTimer);
      state.noteTimer = null;
    }
    if (text && toastVariant && emitToast(text, toastVariant, durationMs)) {
      barView.setNote('');
      return;
    }
    barView.setNote(text);
    if (text && durationMs > 0) {
      state.noteTimer = scheduleTimeout(() => {
        state.noteTimer = null;
        if (!state.disposed) barView.setNote('');
      }, durationMs);
    }
  }

  function setPopupFeedback(text, isErr = false) {
    if (state.popupFeedbackTimer) {
      cancelTimeout(state.popupFeedbackTimer);
      state.popupFeedbackTimer = null;
    }
    state.popupDraft.feedback = text || '';
    state.popupDraft.feedbackIsErr = Boolean(isErr);
    if (text) {
      emitToast(text, isErr ? 'danger' : 'success', 3500);
      state.popupFeedbackTimer = scheduleTimeout(() => {
        state.popupFeedbackTimer = null;
        if (!state.disposed) {
          state.popupDraft.feedback = '';
          state.popupDraft.feedbackIsErr = false;
          updateContextPopupInPlace();
        }
      }, 3500);
    }
    updateContextPopupInPlace();
  }

  function setModalFeedback(text, isErr = false) {
    if (state.modalFeedbackTimer) {
      cancelTimeout(state.modalFeedbackTimer);
      state.modalFeedbackTimer = null;
    }
    state.modalDraft.feedback = text || '';
    state.modalDraft.feedbackIsErr = Boolean(isErr);
    if (text) {
      emitToast(text, isErr ? 'danger' : 'success', 4000);
      state.modalFeedbackTimer = scheduleTimeout(() => {
        state.modalFeedbackTimer = null;
        if (!state.disposed) {
          state.modalDraft.feedback = '';
          state.modalDraft.feedbackIsErr = false;
          updateGlobalModalInPlace();
        }
      }, 4000);
    }
    updateGlobalModalInPlace();
  }

  function setSettingsFeedback(text, isErr = false) {
    if (state.settingsFeedbackTimer) {
      cancelTimeout(state.settingsFeedbackTimer);
      state.settingsFeedbackTimer = null;
    }
    state.settingsDraft.feedback = text || '';
    state.settingsDraft.feedbackIsErr = Boolean(isErr);
    if (text) {
      emitToast(text, isErr ? 'danger' : 'success', 3500);
      state.settingsFeedbackTimer = scheduleTimeout(() => {
        state.settingsFeedbackTimer = null;
        if (!state.disposed) {
          state.settingsDraft.feedback = '';
          state.settingsDraft.feedbackIsErr = false;
          updateSettingsPageInPlace();
          updateContextPopupInPlace();
        }
      }, 3500);
    }
    updateSettingsPageInPlace();
    updateContextPopupInPlace();
  }

  function isConversationViewTestId(tid) {
    return tid === 'conversation-view' || tid.endsWith('-tab-conversation');
  }

  function isSubagentViewTestId(tid) {
    return tid.endsWith('-tab-conversation');
  }

  function isConversationViewEl(el) {
    if (!el || typeof el.getAttribute !== 'function') return false;
    const tid = String(el.getAttribute('data-testid') || '').trim();
    return Boolean(tid && isConversationViewTestId(tid));
  }

  function readCascadeId(el) {
    if (!el || typeof el.getAttribute !== 'function') return '';
    const raw = String(el.getAttribute('data-cascade-id') || '').trim();
    return raw && raw !== 'remote-session' ? raw : '';
  }

  function isIsolatedSubagentView(el) {
    let cur = el && el.nodeType === 3 ? el.parentElement : el;
    while (cur && cur.nodeType === 1) {
      if (typeof cur.getAttribute === 'function') {
        const tid = String(cur.getAttribute('data-testid') || '').trim();
        if (tid && isConversationViewTestId(tid)) {
          return isSubagentViewTestId(tid);
        }
      }
      cur = cur.parentElement;
    }
    return false;
  }

  function resolveDomSessionId() {
    if (!state.viewEl) return '';
    let cur = state.viewEl;
    while (cur && cur.nodeType === 1) {
      const attr = readCascadeId(cur);
      if (attr) return attr;
      // Stop at the nearest conversation/subagent view boundary so an unattributed nested
      // subagent view never inherits an outer parent conversation's data-cascade-id.
      if (isConversationViewEl(cur)) break;
      cur = cur.parentElement;
    }
    if (isConversationViewEl(state.viewEl) && state.viewEl.childNodes) {
      let foundId = '';
      let ambiguous = false;
      const walk = (node) => {
        if (ambiguous || !node || !node.childNodes) return;
        for (let i = 0; i < node.childNodes.length; i += 1) {
          const ch = node.childNodes[i];
          if (!ch || ch.nodeType !== 1) continue;
          // Never descend into nested conversation/subagent views when resolving the parent's ID.
          if (isConversationViewEl(ch)) continue;
          const cid = readCascadeId(ch);
          if (cid) {
            if (!foundId) foundId = cid;
            else if (cid !== foundId) {
              ambiguous = true;
              return;
            }
          }
          walk(ch);
        }
      };
      walk(state.viewEl);
      if (!ambiguous && foundId) return foundId;
    }
    return '';
  }

  function hasRemoteSessionPlaceholder(el) {
    if (!el) return false;
    let cur = el;
    while (cur && cur.nodeType === 1) {
      if (typeof cur.getAttribute === 'function') {
        if (String(cur.getAttribute('data-cascade-id') || '').trim() === 'remote-session') {
          return true;
        }
      }
      if (isConversationViewEl(cur)) break;
      cur = cur.parentElement;
    }
    return false;
  }

  function hasExplicitSessionId() {
    return Boolean(resolveDomSessionId());
  }

  function getSessionId() {
    const domSid = resolveDomSessionId();
    if (domSid) return domSid;
    if (isIsolatedSubagentView(state.viewEl)) return '';
    if (isRemoteWeb && (hasRemoteSessionPlaceholder(state.viewEl) || isConversationViewEl(state.viewEl))) {
      return sharedState.fallbackSessionId || '';
    }
    return '';
  }

  function parseStrictLimitInput(rawValue, { allowBlank = true } = {}) {
    const raw = String(rawValue ?? '').replace(/[\s,]/g, '').trim();
    if (raw === '') {
      return allowBlank ? { ok: true, value: null } : { ok: false, value: null };
    }
    if (!/^\d+$/.test(raw)) {
      return { ok: false, value: null };
    }
    const parsed = Number(raw);
    if (!Number.isSafeInteger(parsed) || parsed < 32000 || parsed > 980000) {
      return { ok: false, value: null };
    }
    return { ok: true, value: parsed };
  }

  function getSavedLimitForScope(scope) {
    if (scope === 'default') {
      return typeof sharedState.defaultCustomLimit === 'number'
        ? sharedState.defaultCustomLimit
        : null;
    }
    const sid = getSessionId();
    if (sid && sharedState.sessionLimits.has(sid)) {
      return sharedState.sessionLimits.get(sid);
    }
    const snap = state.snapshot;
    if (snap && snap.limitSource === 'session' && typeof snap.customLimit === 'number') {
      return snap.customLimit;
    }
    return null;
  }

  function syncPopupLimitDraft(force = false) {
    const scope = state.popupDraft.scope === 'default' ? 'default' : 'session';
    const sid = getSessionId();
    const savedVal = getSavedLimitForScope(scope);
    const nextKey = `${sid}:${scope}:${savedVal === null ? 'null' : savedVal}`;
    if (!force && (state.popupDraft.dirty || state.popupDraft.syncedKey === nextKey)) {
      return;
    }
    state.popupDraft.syncedKey = nextKey;
    state.popupDraft.dirty = false;
    const strVal = savedVal !== null ? String(savedVal) : '';
    state.popupDraft.customLimit = strVal;
    state.popupDraft.preset = savedVal !== null && PRESETS.includes(savedVal) ? strVal : '';
  }

  function syncModalDefaultDraft(force = false) {
    if (!force && state.modalDraft.defaultDirty) return;
    const defVal = typeof sharedState.defaultCustomLimit === 'number' ? sharedState.defaultCustomLimit : null;
    const strVal = defVal !== null ? String(defVal) : '';
    state.modalDraft.defaultLimitInput = strVal;
    state.modalDraft.defaultPreset = defVal !== null && PRESETS.includes(defVal) ? strVal : '';
    state.modalDraft.defaultDirty = false;
  }

  function buildRemoteBridgeSummary() {
    const tr = i18n.t();
    const bridgeState = readRemoteBridgeState();
    if (!bridgeState.connected) {
      return {
        text: tr.remoteBridgeGuideDisconnected,
        variant: 'warning',
        badgeText: tr.remoteBridgeBadgeOffline,
        badgeVariant: 'warning',
      };
    }
    if (!isApiConfigured()) {
      return {
        text: tr.remoteBridgeStatusStandby,
        variant: 'info',
        badgeText: tr.remoteBridgeBadgeStandby,
        badgeVariant: 'warning',
      };
    }
    if (api.isConnected() || (state.snapshot !== null && !state.lastConnectionError)) {
      return {
        text: bridgeState.baseUrl
          ? i18n.formatTemplate(tr.remoteBridgeStatusConnectedWithHost, { url: bridgeState.baseUrl })
          : tr.remoteBridgeStatusConnected,
        variant: 'info',
        badgeText: tr.remoteBridgeBadgeConnected,
        badgeVariant: 'success',
      };
    }
    if (state.lastConnectionError) {
      return {
        text: tr.remoteBridgeStatusUnreachable,
        variant: 'danger',
        badgeText: tr.remoteBridgeBadgeStandby,
        badgeVariant: 'danger',
      };
    }
    return {
      text: tr.connecting,
      variant: 'info',
      badgeText: tr.remoteBridgeBadgeConnected,
      badgeVariant: 'success',
    };
  }

  function buildGlobalLimitsSummary() {
    const tr = i18n.t();
    const defVal =
      typeof sharedState.defaultCustomLimit === 'number'
        ? i18n.formatTokens(sharedState.defaultCustomLimit)
        : tr.hostDefault;
    const modelCount = Array.isArray(sharedState.modelLimits) ? sharedState.modelLimits.length : 0;
    return i18n.formatTemplate(tr.globalLimitsSummary, {
      defaultVal: defVal,
      modelCount,
    });
  }

  function getCombinedAddonsForSettings() {
    const persistedSorted = addons.getSortedPersisted();
    const runtimeSorted = addons.getSortedRuntime();
    const delegated =
      typeof addons.getSortedDelegatedItems === 'function'
        ? addons.getSortedDelegatedItems()
        : { left: [], right: [] };
    const allDelegated = [...delegated.left, ...delegated.right];
    return [
      ...persistedSorted.map((b) => ({
        id: b.id,
        label: b.label,
        source: b.source || 'agent',
        detail: b.description || b.command,
        enabled: b.enabled !== false,
        runtime: false,
        delegated: false,
      })),
      ...runtimeSorted.map((r) => ({
        id: r.id,
        label: r.label,
        source: r.source || 'plugin',
        detail: r.description || r.title || r.id,
        enabled: !addons.isRuntimeDisabled(r.id),
        runtime: true,
        delegated: false,
      })),
      ...allDelegated.map((d) => ({
        id: d.key,
        label: d.label,
        source: d.pluginId,
        detail: d.tooltip || d.id,
        enabled: true,
        runtime: true,
        delegated: true,
      })),
    ];
  }

  function refreshUpdateSurfaces() {
    updateSettingsPageInPlace();
    updateContextPopupInPlace();
  }

  function applyUpdateStatusPayload(rawPayload) {
    if (!rawPayload || typeof rawPayload !== 'object') return;
    const isKernelEvent = Object.hasOwn(rawPayload, 'plugin');
    const payload = isKernelEvent ? rawPayload.plugin : rawPayload;
    if (!payload || typeof payload !== 'object') return;
    const u = state.updateState;
    u.loaded = true;
    if (typeof payload.supported === 'boolean') u.supported = payload.supported;
    if (typeof payload.ok === 'boolean') u.ok = payload.ok;
    if (typeof payload.currentVersion === 'string' && payload.currentVersion.trim()) {
      u.currentVersion = payload.currentVersion.trim();
    }
    if (typeof payload.latestVersion === 'string') {
      u.latestVersion = payload.latestVersion.trim();
    }
    if (typeof payload.updateAvailable === 'boolean') {
      u.updateAvailable = payload.updateAvailable;
    }
    if (typeof payload.releaseTag === 'string') {
      u.releaseTag = payload.releaseTag.trim();
    }
    if (typeof payload.releaseUrl === 'string') {
      u.releaseUrl = payload.releaseUrl.trim();
    }
    if (typeof payload.checkedAt === 'string') {
      u.checkedAt = payload.checkedAt.trim();
    }
    if (typeof payload.pendingTrustApproval === 'boolean') {
      u.pendingTrustApproval = payload.pendingTrustApproval;
    }
    if (typeof payload.requiresHostApproval === 'boolean') {
      u.requiresHostApproval = payload.requiresHostApproval;
    } else if (!u.updateAvailable) {
      u.requiresHostApproval = false;
    }
    u.reason = typeof payload.reason === 'string' ? payload.reason.trim() : '';
    if (u.updateAvailable && u.appliedVersion && u.latestVersion !== u.appliedVersion) {
      u.appliedVersion = '';
      u.requiresTrustApproval = false;
      if (typeof payload.requiresHostApproval !== 'boolean') {
        u.requiresHostApproval = false;
      }
    }
    refreshUpdateSurfaces();
  }

  function buildUpdateSummary() {
    const tr = i18n.t();
    const u = state.updateState;
    const hasHttpsRelease = Boolean(u.releaseUrl && u.releaseUrl.startsWith('https://'));
    const canOpenReleaseNotes = Boolean(hasHttpsRelease && typeof hostPort?.openExternal === 'function');
    const curVer = u.currentVersion || '--';
    const metaText = u.checkedAt
      ? i18n.formatTemplate(tr.updateLastChecked, { time: i18n.formatLocalDateTime(u.checkedAt) })
      : '';

    const base = {
      visible: hasUpdatesApi,
      supported: Boolean(u.supported),
      checking: Boolean(u.checking),
      applying: Boolean(u.applying),
      latestVersion: u.latestVersion || '',
      canApply: false,
      canOpenReleaseNotes,
      metaText,
      badgeText: '',
      badgeVariant: '',
      summaryText: '',
    };
    if (!hasUpdatesApi) return base;

    if (!u.supported || u.reason === 'ERR_UPDATE_DESKTOP_ONLY') {
      return {
        ...base,
        supported: false,
        badgeText: tr.updateBadgeDesktopOnly,
        badgeVariant: '',
        summaryText: tr.updateSummaryDesktopOnly,
      };
    }
    if (u.requiresHostApproval || HOST_APPROVAL_UPDATE_REASONS.has(u.reason)) {
      return {
        ...base,
        badgeText: tr.updateBadgeHostApproval,
        badgeVariant: 'warn',
        summaryText: i18n.formatTemplate(tr.updateSummaryHostApproval, {
          ver: u.latestVersion || curVer,
        }),
      };
    }
    if (!u.ok && u.reason) {
      return {
        ...base,
        badgeText: tr.updateBadgeError,
        badgeVariant: 'danger',
        summaryText:
          resolveUpdateFailureMessage(tr, u.reason) ||
          i18n.formatTemplate(tr.updateSummaryError, { reason: u.reason }),
      };
    }
    if (u.appliedVersion) {
      const needsTrust = Boolean(u.requiresTrustApproval || u.pendingTrustApproval);
      return {
        ...base,
        badgeText: needsTrust ? tr.updateBadgeTrustRequired : tr.updateBadgeUpToDate,
        badgeVariant: needsTrust ? 'warn' : 'success',
        summaryText: i18n.formatTemplate(
          needsTrust ? tr.updateSummaryAppliedTrust : tr.updateSummaryApplied,
          { ver: u.appliedVersion },
        ),
      };
    }
    if (u.pendingTrustApproval) {
      return {
        ...base,
        badgeText: tr.updateBadgeTrustRequired,
        badgeVariant: 'warn',
        summaryText: i18n.formatTemplate(tr.updateSummaryAppliedTrust, {
          ver: u.latestVersion || curVer,
        }),
      };
    }
    if (u.updateAvailable && u.latestVersion) {
      if (isHostApprovalRequiredVersion(hostPort?.hostVersion)) {
        return {
          ...base,
          badgeText: i18n.formatTemplate(tr.updateBadgeAvailable, { ver: u.latestVersion }),
          badgeVariant: 'accent',
          summaryText: i18n.formatTemplate(tr.updateSummaryHostApproval, {
            ver: u.latestVersion,
          }),
          canApply: false,
        };
      }
      return {
        ...base,
        badgeText: i18n.formatTemplate(tr.updateBadgeAvailable, { ver: u.latestVersion }),
        badgeVariant: 'accent',
        summaryText: i18n.formatTemplate(tr.updateSummaryAvailable, {
          cur: curVer,
          latest: u.latestVersion,
        }),
        canApply: true,
      };
    }
    return {
      ...base,
      badgeText: tr.updateBadgeUpToDate,
      badgeVariant: 'success',
      summaryText: i18n.formatTemplate(tr.updateSummaryUpToDate, { ver: curVer }),
    };
  }

  async function loadUpdateStatus() {
    if (!hasUpdatesApi || typeof hostPort?.getUpdateStatus !== 'function' || state.disposed) {
      return null;
    }
    try {
      const res = await hostPort.getUpdateStatus();
      if (state.disposed) return null;
      applyUpdateStatusPayload(res);
      return res;
    } catch {
      return null;
    }
  }

  async function handleCheckUpdates({ notify = true } = {}) {
    if (!hasUpdatesApi || typeof hostPort?.checkForUpdate !== 'function' || state.disposed) {
      return null;
    }
    if (state.updateState.checking || state.updateState.applying) return null;
    state.updateState.checking = true;
    refreshUpdateSurfaces();
    try {
      const res = await hostPort.checkForUpdate();
      if (state.disposed) return null;
      applyUpdateStatusPayload(res);
      if (notify) {
        const tr = i18n.t();
        if (res && (res.supported === false || res.reason === 'ERR_UPDATE_DESKTOP_ONLY')) {
          setSettingsFeedback(tr.updateSummaryDesktopOnly, true);
        } else if (!res || res.ok === false) {
          setSettingsFeedback(
            i18n.formatTemplate(tr.updateSummaryError, {
              reason: (res && res.reason) || 'ERR_UPDATE_CHECK_FAILED',
            }),
            true,
          );
        } else if (res.updateAvailable && res.latestVersion) {
          setSettingsFeedback(
            i18n.formatTemplate(tr.updateCheckDoneAvailable, { ver: res.latestVersion }),
            false,
          );
        } else {
          setSettingsFeedback(
            i18n.formatTemplate(tr.updateCheckDoneUpToDate, {
              ver: res.currentVersion || state.updateState.currentVersion || '--',
            }),
            false,
          );
        }
      }
      return res;
    } catch (err) {
      if (!state.disposed && notify) {
        const reason = err?.message || 'ERR_UPDATE_CHECK_FAILED';
        state.updateState.ok = false;
        state.updateState.reason = reason;
        setSettingsFeedback(i18n.formatTemplate(i18n.t().updateSummaryError, { reason }), true);
      }
      return null;
    } finally {
      state.updateState.checking = false;
      if (!state.disposed) refreshUpdateSurfaces();
    }
  }

  async function handleRequestUpdate() {
    if (!hasUpdatesApi || typeof hostPort?.requestPluginUpdate !== 'function' || state.disposed) {
      return null;
    }
    if (state.updateState.checking || state.updateState.applying) return null;
    state.updateState.applying = true;
    refreshUpdateSurfaces();
    try {
      const res = await hostPort.requestPluginUpdate();
      if (state.disposed) return null;
      const tr = i18n.t();
      if (res && (res.supported === false || res.reason === 'ERR_UPDATE_DESKTOP_ONLY')) {
        state.updateState.supported = false;
        state.updateState.reason = 'ERR_UPDATE_DESKTOP_ONLY';
        setSettingsFeedback(tr.updateSummaryDesktopOnly, true);
        return res;
      }
      if (res && res.ok && res.applied) {
        const ver =
          (typeof res.version === 'string' && res.version.trim()) ||
          state.updateState.latestVersion ||
          state.updateState.currentVersion ||
          '';
        const needsTrust = Boolean(res.requiresTrustApproval);
        state.updateState.appliedVersion = ver;
        state.updateState.requiresTrustApproval = needsTrust;
        state.updateState.pendingTrustApproval = needsTrust;
        state.updateState.updateAvailable = false;
        state.updateState.ok = true;
        state.updateState.reason = '';
        setSettingsFeedback(
          i18n.formatTemplate(
            needsTrust ? tr.updateSummaryAppliedTrust : tr.updateSummaryApplied,
            { ver },
          ),
          false,
        );
        return res;
      }
      const failReason = (res && res.reason) || 'ERR_PLUGIN_UPDATE_FAILED';
      if ((res && res.requiresHostApproval === true) || HOST_APPROVAL_UPDATE_REASONS.has(failReason)) {
        state.updateState.requiresHostApproval = true;
        state.updateState.ok = true;
        state.updateState.reason = failReason;
        setSettingsFeedback(
          i18n.formatTemplate(tr.updateSummaryHostApproval, {
            ver: state.updateState.latestVersion || state.updateState.currentVersion || '--',
          }),
          false,
        );
        return res;
      }
      state.updateState.ok = false;
      state.updateState.reason = failReason;
      setSettingsFeedback(
        resolveUpdateFailureMessage(tr, failReason) ||
          i18n.formatTemplate(tr.updateApplyFailed, { reason: failReason }),
        true,
      );
      return res;
    } catch (err) {
      if (!state.disposed) {
        const reason = err?.message || 'ERR_PLUGIN_UPDATE_FAILED';
        state.updateState.ok = false;
        state.updateState.reason = reason;
        setSettingsFeedback(i18n.formatTemplate(i18n.t().updateApplyFailed, { reason }), true);
      }
      return null;
    } finally {
      state.updateState.applying = false;
      if (!state.disposed) refreshUpdateSurfaces();
    }
  }

  function handleOpenReleaseNotes() {
    const url = state.updateState.releaseUrl;
    if (!url || !url.startsWith('https://') || typeof hostPort?.openExternal !== 'function') return;
    try {
      void Promise.resolve(hostPort.openExternal(url)).catch(() => {});
    } catch {}
  }

  function buildSurfaceData() {
    const remoteBridge = buildRemoteBridgeSummary();
    return {
      snap: state.snapshot,
      scope: state.popupDraft.scope,
      customLimit: state.popupDraft.customLimit,
      preset: state.popupDraft.preset,
      popupFeedback: state.popupDraft.feedback,
      popupFeedbackIsErr: state.popupDraft.feedbackIsErr,
      defaultCustomLimit:
        typeof sharedState.defaultCustomLimit === 'number' ? sharedState.defaultCustomLimit : null,
      defaultLimitInput: state.modalDraft.defaultLimitInput,
      defaultPreset: state.modalDraft.defaultPreset,
      modelLimits: Array.isArray(sharedState.modelLimits) ? sharedState.modelLimits : [],
      currentModelName: state.snapshot?.modelName || '',
      modelNameInput: state.modalDraft.modelNameInput,
      modelLimitInput: state.modalDraft.modelLimitInput,
      modelPreset: state.modalDraft.modelPreset,
      sessionOverrideLimit: getSavedLimitForScope('session'),
      modalFeedback: state.modalDraft.feedback,
      modalFeedbackIsErr: state.modalDraft.feedbackIsErr,
      isRemoteWeb,
      remoteBridgeStatusText: remoteBridge.text,
      remoteBridgeStatusVariant: remoteBridge.variant,
      remoteBridgeBadgeText: remoteBridge.badgeText,
      remoteBridgeBadgeVariant: remoteBridge.badgeVariant,
      globalSummaryText: buildGlobalLimitsSummary(),
      autoCompact: sharedState.autoCompactEnabled,
      autoCompactWhileRunning:
        sharedState.autoCompactWhileRunning === 'defer' ? 'defer' : 'resume',
      addonsList: getCombinedAddonsForSettings(),
      updateInfo: buildUpdateSummary(),
      settingsFeedback: state.settingsDraft.feedback,
      settingsFeedbackIsErr: state.settingsDraft.feedbackIsErr,
    };
  }

  function wrapCanvasHandle(handle, view) {
    if (!handle || !view) return handle;
    return Object.freeze({
      ...handle,
      getElementById: (id) =>
        view.getElementById(id) ||
        (typeof handle.getElementById === 'function' ? handle.getElementById(id) : null),
    });
  }

  function syncExpandedBarState() {
    if (state.contextPopupHandle) {
      barView.setExpandedState({ open: true, activeTab: state.contextPopupTab });
      return;
    }
    if (state.settingsPageOpen) {
      barView.setExpandedState({ open: true, activeTab: 'settings' });
      return;
    }
    barView.setExpandedState({ open: false, activeTab: 'context' });
  }

  function updateContextPopupInPlace() {
    if (!state.contextPopupHandle || !state.contextPopupView || state.disposed) return;
    try {
      const data = buildSurfaceData();
      const title = i18n.t().settingsTitle;
      const patchKey = JSON.stringify({ loc: i18n.getLocale(), title, data });
      if (patchKey === state.lastPopupPatchKey) return;
      state.lastPopupPatchKey = patchKey;
      state.contextPopupView.update(data);
      if (typeof state.contextPopupHandle.setTitle === 'function') {
        state.contextPopupHandle.setTitle(title);
      }
      if (typeof state.contextPopupHandle.reposition === 'function') {
        state.contextPopupHandle.reposition();
      }
    } catch {}
  }

  function updateGlobalModalInPlace() {
    if (state.disposed) return;
    const data = buildSurfaceData();
    if (state.globalModalHandle && state.globalModalView) {
      try {
        const title = i18n.t().globalModalTitle;
        const patchKey = JSON.stringify({ loc: i18n.getLocale(), title, data });
        if (patchKey !== state.lastModalPatchKey) {
          state.lastModalPatchKey = patchKey;
          state.globalModalView.update(data);
          if (typeof state.globalModalHandle.setTitle === 'function') {
            state.globalModalHandle.setTitle(title);
          }
        }
      } catch {}
    }
    if (state.settingsPageOpen && state.settingsPageView) {
      updateSettingsPageInPlace();
    }
  }

  function updateSettingsPageInPlace() {
    if (!state.settingsPageOpen || !state.settingsPageView || state.disposed) return;
    try {
      const data = buildSurfaceData();
      const patchKey = JSON.stringify({ loc: i18n.getLocale(), data });
      if (patchKey === state.lastSettingsPatchKey) return;
      state.lastSettingsPatchKey = patchKey;
      state.settingsPageView.update(data);
    } catch {}
  }

  function setTheme(mode) {
    const normalized = mode === 'light' ? 'light' : 'dark';
    state.themeMode = normalized;
    if (state.contextPopupView) state.contextPopupView.setTheme(normalized);
    if (state.globalModalView) state.globalModalView.setTheme(normalized);
    if (state.settingsPageView) state.settingsPageView.setTheme(normalized);
  }

  function closeContextPopup() {
    if (!state.contextPopupHandle) return;
    const handle = state.contextPopupHandle;
    const view = state.contextPopupView;
    state.contextPopupHandle = null;
    state.contextPopupView = null;
    state.lastPopupPatchKey = '';
    if (view) {
      try {
        view.dispose();
      } catch {}
    }
    try {
      handle.close();
    } catch {}
    syncExpandedBarState();
  }

  function closeGlobalModal() {
    if (!state.globalModalHandle) return;
    const handle = state.globalModalHandle;
    const view = state.globalModalView;
    state.globalModalHandle = null;
    state.globalModalView = null;
    state.lastModalPatchKey = '';
    if (view) {
      try {
        view.dispose();
      } catch {}
    }
    try {
      handle.close();
    } catch {}
  }

  function buildGlobalLimitHandlers() {
    return {
      onClearSessionLimit: () => void handleClearCurrentSessionLimit(),
      onDefaultPreset: (val) => {
        state.modalDraft.defaultDirty = true;
        state.modalDraft.defaultPreset = String(val || '');
        state.modalDraft.defaultLimitInput = String(val || '');
        state.modalDraft.feedback = '';
        updateGlobalModalInPlace();
      },
      onDefaultInput: (val) => {
        state.modalDraft.defaultDirty = true;
        state.modalDraft.defaultLimitInput = String(val ?? '');
        const raw = state.modalDraft.defaultLimitInput.replace(/[\s,]/g, '').trim();
        const parsed = raw ? Number(raw) : Number.NaN;
        state.modalDraft.defaultPreset = PRESETS.includes(parsed) ? String(parsed) : '';
        state.modalDraft.feedback = '';
        updateGlobalModalInPlace();
      },
      onDefaultApply: () => void handleSaveGlobalDefault(state.modalDraft.defaultLimitInput),
      onDefaultReset: () => {
        state.modalDraft.defaultLimitInput = '';
        state.modalDraft.defaultPreset = '';
        void handleSaveGlobalDefault('');
      },
      onUseCurrentModel: () => {
        const curModel = state.snapshot?.modelName || '';
        if (curModel) {
          state.modalDraft.modelNameInput = curModel;
          updateGlobalModalInPlace();
        }
      },
      onModelNameInput: (val) => {
        state.modalDraft.modelNameInput = String(val ?? '');
        state.modalDraft.feedback = '';
      },
      onModelPreset: (val) => {
        state.modalDraft.modelPreset = String(val || '');
        state.modalDraft.modelLimitInput = String(val || '');
        state.modalDraft.feedback = '';
        updateGlobalModalInPlace();
      },
      onModelLimitInput: (val) => {
        state.modalDraft.modelLimitInput = String(val ?? '');
        const raw = state.modalDraft.modelLimitInput.replace(/[\s,]/g, '').trim();
        const parsed = raw ? Number(raw) : Number.NaN;
        state.modalDraft.modelPreset = PRESETS.includes(parsed) ? String(parsed) : '';
        state.modalDraft.feedback = '';
        updateGlobalModalInPlace();
      },
      onModelSave: () => void handleSaveModelLimit(state.modalDraft.modelNameInput, state.modalDraft.modelLimitInput),
      onModelEdit: (item) => {
        if (!item) return;
        state.modalDraft.modelNameInput = String(item.model || '');
        state.modalDraft.modelLimitInput = String(item.limit || '');
        state.modalDraft.modelPreset = PRESETS.includes(item.limit) ? String(item.limit) : '';
        updateGlobalModalInPlace();
      },
      onModelRemove: (modelName) => void handleSaveModelLimit(modelName, null),
    };
  }

  function handlePopupScopeChange(value) {
    const nextScope = value === 'default' ? 'default' : 'session';
    state.popupDraft.scope = nextScope;
    if (
      state.popupDraft.dirty &&
      parseStrictLimitInput(state.popupDraft.customLimit, { allowBlank: false }).ok
    ) {
      state.popupDraft.feedback = '';
      updateContextPopupInPlace();
      return;
    }
    state.popupDraft.dirty = false;
    state.popupDraft.syncedKey = '';
    state.popupDraft.feedback = '';
    syncPopupLimitDraft(true);
    updateContextPopupInPlace();
  }

  function openContextPopup(anchorEl, initialTab = 'context') {
    if (state.disposed || !hostPort || typeof hostPort.openPopup !== 'function') return null;
    const requestedTab = initialTab === 'settings' ? 'settings' : 'context';
    if (state.contextPopupHandle) {
      if (state.contextPopupTab !== requestedTab && state.contextPopupView) {
        state.contextPopupTab = requestedTab;
        state.contextPopupView.setTab(requestedTab);
        syncExpandedBarState();
        return wrapCanvasHandle(state.contextPopupHandle, state.contextPopupView);
      }
      closeContextPopup();
      return null;
    }
    state.contextPopupTab = requestedTab;
    state.popupDraft.feedback = '';
    state.popupDraft.feedbackIsErr = false;
    state.settingsDraft.feedback = '';
    state.settingsDraft.feedbackIsErr = false;
    syncPopupLimitDraft(true);

    const prefer = requestedTab === 'settings' ? 'top-end' : 'top-start';
    const resolvedAnchor = anchorEl || (requestedTab === 'settings' ? barView.settingsBtn : barView.ctxBtn);
    let anchorRect = null;
    if (resolvedAnchor && typeof resolvedAnchor.getBoundingClientRect === 'function') {
      try {
        const rect = resolvedAnchor.getBoundingClientRect();
        if (
          rect &&
          Number.isFinite(rect.width) &&
          Number.isFinite(rect.height) &&
          (rect.width > 0 || rect.height > 0)
        ) {
          anchorRect = {
            left: rect.left,
            top: rect.top,
            width: rect.width,
            height: rect.height,
            right: rect.right,
            bottom: rect.bottom,
          };
        }
      } catch {}
    }
    const placement = {
      zone: 'anchor',
      anchorEl: resolvedAnchor,
      prefer,
      width: 404,
    };
    if (anchorRect) {
      placement.anchorRect = anchorRect;
    }
    const handle = hostPort.openPopup({
      title: i18n.t().settingsTitle,
      getTitle: () => i18n.t().settingsTitle,
      showLocaleSwitch: true,
      placement,
      closeOnOutsideClick: true,
      onClose() {
        const view = state.contextPopupView;
        state.contextPopupHandle = null;
        state.contextPopupView = null;
        if (view) {
          try {
            view.dispose();
          } catch {}
        }
        syncExpandedBarState();
      },
    });
    if (!handle || !handle.bodyEl || !surfaceViews) {
      state.contextPopupHandle = handle || null;
      syncExpandedBarState();
      return handle || null;
    }
    const view = surfaceViews.mountQuickPopover(handle.bodyEl, {
      initialTab: requestedTab,
      themeMode: state.themeMode,
      isRemoteWeb,
      handlers: {
        onTabChange: (tab) => {
          state.contextPopupTab = tab === 'settings' ? 'settings' : 'context';
          if (state.contextPopupTab === 'settings' && !state.updateState.loaded) {
            void loadUpdateStatus();
          }
          syncExpandedBarState();
          if (typeof handle.reposition === 'function') handle.reposition();
        },
        onScopeChange: handlePopupScopeChange,
        onPresetChange: (val) => {
          state.popupDraft.dirty = true;
          state.popupDraft.preset = String(val || '');
          state.popupDraft.customLimit = String(val || '');
          state.popupDraft.feedback = '';
          updateContextPopupInPlace();
        },
        onCustomLimitInput: (val) => {
          state.popupDraft.dirty = true;
          state.popupDraft.customLimit = String(val ?? '');
          const raw = state.popupDraft.customLimit.replace(/[\s,]/g, '').trim();
          const parsed = raw ? Number(raw) : Number.NaN;
          state.popupDraft.preset = PRESETS.includes(parsed) ? String(parsed) : '';
          state.popupDraft.feedback = '';
          updateContextPopupInPlace();
        },
        onApplyLimit: () => void handleApplyLimit(),
        onOpenFullSettings: () => {
          closeContextPopup();
          openSettings();
        },
        onToggleAutoCompact: (nextVal) => void handleToggleAutoCompact(nextVal),
        onSetAutoCompactWhileRunning: (nextMode) => void handleSetAutoCompactWhileRunning(nextMode),
        onToggleAddon: (id, enabled, runtime) => void handleToggleAddon(id, enabled, runtime),
        onRemoveAddon: (id, runtime) => void handleRemoveAddon(id, runtime),
        onCheckUpdates: () => void handleCheckUpdates({ notify: true }),
        onApplyUpdate: () => void handleRequestUpdate(),
        onOpenReleaseNotes: () => handleOpenReleaseNotes(),
      },
    });
    const initData = buildSurfaceData();
    state.lastPopupPatchKey = JSON.stringify({
      loc: i18n.getLocale(),
      title: i18n.t().settingsTitle,
      data: initData,
    });
    view.update(initData);
    state.contextPopupHandle = handle;
    state.contextPopupView = view;
    if (requestedTab === 'settings' && !state.updateState.loaded) {
      void loadUpdateStatus();
    }
    syncExpandedBarState();
    return wrapCanvasHandle(handle, view);
  }

  function openGlobalLimits() {
    if (state.disposed || !hostPort || typeof hostPort.openModal !== 'function') return null;
    closeContextPopup();
    if (state.globalModalHandle) {
      updateGlobalModalInPlace();
      return wrapCanvasHandle(state.globalModalHandle, state.globalModalView);
    }
    state.modalDraft.feedback = '';
    state.modalDraft.feedbackIsErr = false;
    syncModalDefaultDraft(true);
    const handle = hostPort.openModal({
      title: i18n.t().globalModalTitle,
      getTitle: () => i18n.t().globalModalTitle,
      showLocaleSwitch: true,
      placement: { zone: 'surface-center', width: 560 },
      onClose() {
        const view = state.globalModalView;
        state.globalModalHandle = null;
        state.globalModalView = null;
        if (view) {
          try {
            view.dispose();
          } catch {}
        }
      },
    });
    if (!handle || !handle.bodyEl || !surfaceViews) {
      state.globalModalHandle = handle || null;
      return handle || null;
    }
    const view = surfaceViews.mountSettingsCanvas(handle.bodyEl, {
      themeMode: state.themeMode,
      mode: 'global-only',
      handlers: buildGlobalLimitHandlers(),
    });
    const initModalData = buildSurfaceData();
    state.lastModalPatchKey = JSON.stringify({
      loc: i18n.getLocale(),
      title: i18n.t().globalModalTitle,
      data: initModalData,
    });
    view.update(initModalData);
    state.globalModalHandle = handle;
    state.globalModalView = view;
    return wrapCanvasHandle(handle, view);
  }

  function registerUnifiedSettingsPage() {
    if (!hostPort || typeof hostPort.registerSettingsPage !== 'function') return null;
    const reg = hostPort.registerSettingsPage({
      id: 'settings',
      title: i18n.t().settingsTitle,
      getTitle() {
        return i18n.t().settingsTitle;
      },
      showLocaleSwitch: true,
      order: 50,
      width: 640,
      render(canvasRoot, overlayHandle) {
        if (state.settingsPageView) {
          try {
            state.settingsPageView.dispose();
          } catch {}
          state.settingsPageView = null;
        }
        state.settingsPageOpen = true;
        state.settingsPageOverlayHandle = overlayHandle || null;
        syncModalDefaultDraft(true);
        if (!canvasRoot || !surfaceViews) return;
        const isInlineSettings = Boolean(
          overlayHandle && overlayHandle.surfaceMode === 'inline-settings',
        );
        const view = surfaceViews.mountSettingsCanvas(canvasRoot, {
          themeMode: state.themeMode,
          mode: 'full',
          isInlineSettings,
          isRemoteWeb,
          handlers: {
            ...buildGlobalLimitHandlers(),
            onToggleAutoCompact: (nextVal) => void handleToggleAutoCompact(nextVal),
            onSetAutoCompactWhileRunning: (nextMode) => void handleSetAutoCompactWhileRunning(nextMode),
            onToggleAddon: (id, enabled, runtime) => void handleToggleAddon(id, enabled, runtime),
            onRemoveAddon: (id, runtime) => void handleRemoveAddon(id, runtime),
            onCheckUpdates: () => void handleCheckUpdates({ notify: true }),
            onApplyUpdate: () => void handleRequestUpdate(),
            onOpenReleaseNotes: () => handleOpenReleaseNotes(),
          },
        });
        const initSettingsData = buildSurfaceData();
        state.lastSettingsPatchKey = JSON.stringify({
          loc: i18n.getLocale(),
          data: initSettingsData,
        });
        view.update(initSettingsData);
        state.settingsPageView = view;
        if (!state.updateState.loaded) {
          void loadUpdateStatus();
        }
        syncExpandedBarState();
      },
      onClose() {
        const view = state.settingsPageView;
        state.settingsPageOpen = false;
        state.settingsPageOverlayHandle = null;
        state.settingsPageView = null;
        state.lastSettingsPatchKey = '';
        if (view) {
          try {
            view.dispose();
          } catch {}
        }
        syncExpandedBarState();
      },
    });
    state.settingsPageHandle = reg;
    return reg;
  }

  function openSettings() {
    if (state.disposed) return null;
    closeContextPopup();
    closeGlobalModal();
    state.settingsDraft.feedback = '';
    state.settingsDraft.feedbackIsErr = false;
    state.modalDraft.feedback = '';
    state.modalDraft.feedbackIsErr = false;
    if (state.settingsPageHandle && typeof state.settingsPageHandle.open === 'function') {
      state.settingsPageOpen = true;
      const handle = state.settingsPageHandle.open();
      syncExpandedBarState();
      return wrapCanvasHandle(handle, state.settingsPageView);
    }
    return null;
  }

  async function handleCustomCommand(btnDef, btnEl) {
    const sid = getSessionId();
    if (!sid || !btnDef?.command) return;
    if (btnEl) btnEl.disabled = true;
    try {
      await api.post('/api/command', { sessionId: sid, command: btnDef.command });
      showNote(`${btnDef.label}: ${i18n.t().cmdSent}`, 4000, 'success');
      if (typeof onBurstRequested === 'function') onBurstRequested();
    } catch {
      showNote(`${btnDef.label}: ${i18n.t().cmdFail}`, 4000, 'danger');
    } finally {
      if (btnEl) btnEl.disabled = false;
    }
  }

  async function handleToggleAddon(id, enabled, isRuntime) {
    try {
      const updated = await api.post('/api/addons/toggle', { id, enabled, runtime: isRuntime });
      addons.applyPersistedSettings(updated);
      setSettingsFeedback(i18n.t().applied, false);
      render();
    } catch (err) {
      setSettingsFeedback(err?.message || 'Error', true);
    }
  }

  async function handleRemoveAddon(id, isRuntime) {
    if (isRuntime) {
      addons.removeRuntime(id);
      render();
      return;
    }
    try {
      const updated = await api.post('/api/addons/remove', { id });
      addons.applyPersistedSettings(updated);
      setSettingsFeedback(i18n.t().applied, false);
      render();
    } catch (err) {
      setSettingsFeedback(err?.message || 'Error', true);
    }
  }

  function renderAddons() {
    if (typeof addons.getVersion === 'function') {
      const fastKey = `${i18n.getLocale()}:${addons.getVersion()}`;
      if (state.lastAddonsKey === fastKey) return;
      state.lastAddonsKey = fastKey;
    }
    const persistedSorted = addons.getSortedPersisted();
    const runtimeSorted = addons.getSortedRuntime();
    const delegated =
      typeof addons.getSortedDelegatedItems === 'function'
        ? addons.getSortedDelegatedItems()
        : { left: [], right: [] };
    if (typeof addons.getVersion !== 'function') {
      const nextAddonsKey = JSON.stringify({
        locale: i18n.getLocale(),
        p: persistedSorted.map((b) => [
          b.id,
          b.label,
          b.command,
          b.description,
          b.enabled !== false,
          b.source,
        ]),
        r: runtimeSorted.map((r) => [
          r.id,
          r.label,
          r.title,
          r.description,
          !addons.isRuntimeDisabled(r.id),
          r.source,
        ]),
        dl: delegated.left.map((d) => [d.key, d.label, d.icon, d.badge, d.tooltip, d.priority]),
        dr: delegated.right.map((d) => [d.key, d.label, d.icon, d.badge, d.tooltip, d.priority]),
      });
      if (state.lastAddonsKey === nextAddonsKey) return;
      state.lastAddonsKey = nextAddonsKey;
    }

    if (typeof barView.renderDelegatedItems === 'function') {
      barView.renderDelegatedItems({
        leftItems: delegated.left,
        rightItems: delegated.right,
      });
    }

    const visibleRuntime = runtimeSorted.filter((r) => !addons.isRuntimeDisabled(r.id));
    barView.renderAddonButtons({
      persistedButtons: persistedSorted,
      runtimeButtons: visibleRuntime,
      onPersistedClick: handleCustomCommand,
      onRuntimeClick(rtDef) {
        try {
          rtDef.onClick(Object.freeze({ id: rtDef.id }));
        } catch {}
      },
    });
  }

  function render() {
    if (state.disposed) return;
    const snap = state.snapshot;
    renderAddons();

    const configured = isApiConfigured();
    const remoteBridgeConnected = isRemoteBridgeConnected();
    const isSubagentView = Boolean(snap?.isSubagent || isIsolatedSubagentView(state.viewEl));
    barView.renderSnapshot({
      snap,
      connected: api.isConnected(),
      configured,
      isRemoteWeb,
      remoteBridgeConnected,
      compacting: state.compacting,
      hasSession: Boolean(getSessionId()),
      isSubagent: isSubagentView,
    });
    if (
      configured &&
      (!isRemoteWeb || remoteBridgeConnected) &&
      (state.consecutiveSnapshotFailures >= 2 || (snap && !api.isConnected()))
    ) {
      barView.setReconnecting();
    }
    if (snap) {
      syncPopupLimitDraft(false);
      const autoErr = snap.compaction?.lastError;
      if (autoErr && typeof autoErr.at === 'number' && autoErr.at > state.lastAutoErrAt) {
        state.lastAutoErrAt = autoErr.at;
        showNote(
          i18n.formatTemplate(i18n.t().autoCompactError, {
            msg: autoErr.message || autoErr.code || 'Error',
          }),
          6000,
          'danger',
        );
      }
    }
    barView.renderQuota(sharedState.quotaState, state.snapshot?.modelName || '');

    if (state.contextPopupHandle) {
      updateContextPopupInPlace();
    }
    if (state.globalModalHandle) {
      syncModalDefaultDraft(false);
      updateGlobalModalInPlace();
    }
    if (state.settingsPageOpen && state.settingsPageView) {
      syncModalDefaultDraft(false);
      updateSettingsPageInPlace();
    }
  }

  async function refreshSnapshot({ waitForFresh = false } = {}) {
    if (state.disposed) return;
    if (!isApiConfigured() || (isRemoteWeb && !isRemoteBridgeConnected())) {
      if (state.snapshot !== null) {
        state.snapshot = null;
        render();
      }
      return;
    }
    const sid = getSessionId();
    if (!sid) {
      const hadState = Boolean(state.lastSessionId || state.snapshot !== null || state.inFlight);
      if (hadState) {
        state.epoch += 1;
        if (state.abortCtrl) {
          try {
            state.abortCtrl.abort();
          } catch {}
          state.abortCtrl = null;
        }
        state.inFlight = false;
        state.inFlightPromise = null;
        state.pendingRefresh = false;
        state.lastSessionId = '';
        state.snapshot = null;
        state.popupDraft.dirty = false;
        state.popupDraft.syncedKey = '';
        render();
      }
      return;
    }
    const sessionChanged = Boolean(state.lastSessionId && state.lastSessionId !== sid);
    if (sessionChanged) {
      state.snapshot = null;
      state.popupDraft.dirty = false;
      state.popupDraft.syncedKey = '';
      render();
      if (state.abortCtrl) state.abortCtrl.abort();
    } else if (state.inFlight) {
      state.pendingRefresh = true;
      if (waitForFresh && state.inFlightPromise) {
        await state.inFlightPromise;
        if (!state.disposed && state.inFlightPromise) {
          await state.inFlightPromise;
        }
      }
      return;
    }
    state.lastSessionId = sid;
    state.inFlight = true;
    state.pendingRefresh = false;
    const reqEpoch = ++state.epoch;
    state.abortCtrl = new AbortController();
    const runPromise = (async () => {
      try {
        const snap = await api.post('/api/snapshot', { sessionId: sid }, state.abortCtrl.signal);
        if (state.disposed || reqEpoch !== state.epoch) return;
        if (getSessionId() !== sid) return;
        if (snap && typeof snap.sessionId === 'string' && snap.sessionId && snap.sessionId !== sid) {
          return;
        }
        state.consecutiveSnapshotFailures = 0;
        state.lastConnectionError = null;
        state.snapshot = snap;
        render();
      } catch (err) {
        if (state.disposed || err?.name === 'AbortError' || err?.message === 'aborted') return;
        state.consecutiveSnapshotFailures += 1;
        state.lastConnectionError = err;
        if (isRemoteWeb && isRemoteHostDisconnectedCode(err?.code)) {
          state.snapshot = null;
          render();
        } else {
          if (!state.snapshot || state.consecutiveSnapshotFailures >= 2 || !api.isConnected()) {
            barView.setReconnecting();
          }
          if (isRemoteWeb && state.settingsPageOpen) {
            updateSettingsPageInPlace();
          }
        }
      } finally {
        if (reqEpoch === state.epoch) {
          state.inFlight = false;
          state.inFlightPromise = null;
          if (state.pendingRefresh && !state.disposed) {
            state.pendingRefresh = false;
            void refreshSnapshot();
          }
        }
      }
    })();
    state.inFlightPromise = runPromise;
    await runPromise;
  }

  async function handleCompact() {
    const sid = getSessionId();
    if (!sid || state.compacting || state.snapshot?.compaction?.inProgress) return;
    state.compacting = true;
    barView.compactBtn.disabled = true;
    render();
    try {
      await api.post('/api/compact', { sessionId: sid });
      showNote(i18n.t().compactSent, 4000, 'success');
      if (typeof onBurstRequested === 'function') onBurstRequested();
      void refreshSnapshot();
    } catch (err) {
      showNote(
        err?.code === 'COMPACTION_IN_PROGRESS' ? i18n.t().compactInProgress : i18n.t().compactFail,
        4000,
        'danger',
      );
    } finally {
      state.compacting = false;
      render();
    }
  }

  async function handleApplyLimit() {
    const tr = i18n.t();
    const parsedLimit = parseStrictLimitInput(state.popupDraft.customLimit, { allowBlank: true });
    if (!parsedLimit.ok) {
      setPopupFeedback(tr.invalidLimit, true);
      return;
    }
    const limitVal = parsedLimit.value;
    const scope = state.popupDraft.scope === 'default' ? 'default' : 'session';
    const sid = getSessionId();
    if (scope === 'session' && !sid) {
      setPopupFeedback(tr.noActiveSession, true);
      return;
    }
    const payload =
      scope === 'default'
        ? { defaultCustomLimit: limitVal }
        : { sessionLimit: { sessionId: sid, limit: limitVal } };
    try {
      const updated = await api.post('/api/settings/update', payload);
      if (typeof onSettingsChanged === 'function') onSettingsChanged(updated);
      state.popupDraft.dirty = false;
      state.popupDraft.syncedKey = '';
      await refreshSnapshot({ waitForFresh: true });
      syncPopupLimitDraft(true);
      const hostMax = state.snapshot?.maxContextTokens || 0;
      const sessionOverrideVal = getSavedLimitForScope('session');
      if (scope === 'default' && limitVal !== null && typeof sessionOverrideVal === 'number') {
        setPopupFeedback(
          i18n.formatTemplate(tr.appliedMaskedBySession, {
            val: i18n.formatTokens(limitVal),
            sessionVal: i18n.formatTokens(sessionOverrideVal),
          }),
          false,
        );
      } else if (limitVal !== null && hostMax > 0 && limitVal > hostMax) {
        setPopupFeedback(
          i18n.formatTemplate(tr.appliedClamped, {
            val: i18n.formatTokens(limitVal),
            max: i18n.formatTokens(hostMax),
          }),
          false,
        );
      } else {
        setPopupFeedback(tr.applied, false);
      }
    } catch (err) {
      setPopupFeedback(err?.message || 'Error', true);
    }
  }

  async function handleSaveGlobalDefault(rawInputValue) {
    const tr = i18n.t();
    const parsedLimit = parseStrictLimitInput(rawInputValue, { allowBlank: true });
    if (!parsedLimit.ok) {
      setModalFeedback(tr.invalidLimit, true);
      return;
    }
    const limitVal = parsedLimit.value;
    try {
      const updated = await api.post('/api/settings/update', { defaultCustomLimit: limitVal });
      if (typeof onSettingsChanged === 'function') onSettingsChanged(updated);
      state.popupDraft.dirty = false;
      state.popupDraft.syncedKey = '';
      state.modalDraft.defaultDirty = false;
      await refreshSnapshot({ waitForFresh: true });
      syncPopupLimitDraft(true);
      syncModalDefaultDraft(true);
      const sessionOverrideVal = getSavedLimitForScope('session');
      if (limitVal !== null && typeof sessionOverrideVal === 'number') {
        setModalFeedback(
          i18n.formatTemplate(tr.appliedMaskedBySession, {
            val: i18n.formatTokens(limitVal),
            sessionVal: i18n.formatTokens(sessionOverrideVal),
          }),
          false,
        );
      } else {
        setModalFeedback(tr.applied, false);
      }
    } catch (err) {
      setModalFeedback(err?.message || 'Error', true);
    }
  }

  async function handleSaveModelLimit(rawModelName, rawLimitValue) {
    const tr = i18n.t();
    const model = String(rawModelName || '').trim();
    if (!model || model.length > 128) {
      setModalFeedback(tr.invalidModelName, true);
      return;
    }
    let limitVal = null;
    if (rawLimitValue !== null) {
      const parsedLimit = parseStrictLimitInput(rawLimitValue, { allowBlank: false });
      if (!parsedLimit.ok) {
        setModalFeedback(tr.invalidLimit, true);
        return;
      }
      limitVal = parsedLimit.value;
    }
    try {
      const updated = await api.post('/api/settings/update', {
        modelLimit: { model, limit: limitVal },
      });
      if (typeof onSettingsChanged === 'function') onSettingsChanged(updated);
      state.popupDraft.dirty = false;
      state.popupDraft.syncedKey = '';
      await refreshSnapshot({ waitForFresh: true });
      syncPopupLimitDraft(true);
      if (limitVal !== null) {
        state.modalDraft.modelNameInput = '';
        state.modalDraft.modelLimitInput = '';
        state.modalDraft.modelPreset = '';
      }
      setModalFeedback(tr.applied, false);
    } catch (err) {
      setModalFeedback(err?.message || 'Error', true);
    }
  }

  async function handleClearCurrentSessionLimit() {
    const tr = i18n.t();
    const sid = getSessionId();
    if (!sid) {
      setModalFeedback(tr.noActiveSession, true);
      return;
    }
    try {
      const updated = await api.post('/api/settings/update', {
        sessionLimit: { sessionId: sid, limit: null },
      });
      if (typeof onSettingsChanged === 'function') onSettingsChanged(updated);
      state.popupDraft.dirty = false;
      state.popupDraft.syncedKey = '';
      await refreshSnapshot({ waitForFresh: true });
      syncPopupLimitDraft(true);
      setModalFeedback(tr.applied, false);
    } catch (err) {
      setModalFeedback(err?.message || 'Error', true);
    }
  }

  async function handleToggleAutoCompact(nextValue) {
    const prev = sharedState.autoCompactEnabled;
    const next = typeof nextValue === 'boolean' ? nextValue : !prev;
    sharedState.autoCompactEnabled = next;
    render();
    try {
      const updated = await api.post('/api/settings/update', { autoCompact: next });
      if (typeof onSettingsChanged === 'function') onSettingsChanged(updated);
      setSettingsFeedback(i18n.t().applied, false);
    } catch (err) {
      sharedState.autoCompactEnabled = prev;
      render();
      setSettingsFeedback(err?.message || 'Error', true);
    }
  }

  async function handleSetAutoCompactWhileRunning(nextMode) {
    const prev = sharedState.autoCompactWhileRunning === 'defer' ? 'defer' : 'resume';
    const next = nextMode === 'defer' ? 'defer' : 'resume';
    if (next === prev) return;
    sharedState.autoCompactWhileRunning = next;
    render();
    try {
      const updated = await api.post('/api/settings/update', { autoCompactWhileRunning: next });
      if (state.snapshot && typeof state.snapshot === 'object') {
        state.snapshot.autoCompactWhileRunning = next;
      }
      if (typeof onSettingsChanged === 'function') onSettingsChanged(updated);
      setSettingsFeedback(i18n.t().applied, false);
    } catch (err) {
      sharedState.autoCompactWhileRunning = prev;
      render();
      setSettingsFeedback(err?.message || 'Error', true);
    }
  }

  barView.ctxBtn.addEventListener('click', (ev) => {
    if (!ev || ev.isTrusted !== true) return;
    if (isRemoteWeb && (!isRemoteBridgeConnected() || !isApiConfigured())) {
      openContextPopup(barView.ctxBtn, 'settings');
      return;
    }
    openContextPopup(barView.ctxBtn, 'context');
  });
  barView.settingsBtn.addEventListener('click', (ev) => {
    if (!ev || ev.isTrusted !== true) return;
    openContextPopup(barView.settingsBtn, 'settings');
  });
  barView.compactBtn.addEventListener('click', (ev) => {
    if (!ev || ev.isTrusted !== true) return;
    void handleCompact();
  });

  registerUnifiedSettingsPage();

  if (typeof hostPort?.onUpdateStatusChange === 'function') {
    try {
      const unsub = hostPort.onUpdateStatusChange((nextStatus) => {
        if (!state.disposed) {
          applyUpdateStatusPayload(nextStatus);
        }
      });
      if (typeof unsub === 'function') {
        state.updateStatusUnsub = unsub;
      }
    } catch {}
  }

  function setTargetView(viewEl) {
    const nextView = viewEl || null;
    const prevView = state.viewEl;
    state.viewEl = nextView;
    const nextSid = getSessionId();
    if (prevView === nextView && nextSid === state.lastSessionId) return;
    void refreshSnapshot();
  }

  function resetConnectionState() {
    if (state.abortCtrl) {
      try {
        state.abortCtrl.abort();
      } catch {}
      state.abortCtrl = null;
    }
    state.snapshot = null;
    state.consecutiveSnapshotFailures = 0;
    state.lastConnectionError = null;
    sharedState.quotaState = null;
    render();
  }

  function destroy() {
    if (state.disposed) return;
    state.disposed = true;
    if (state.noteTimer) cancelTimeout(state.noteTimer);
    if (state.popupFeedbackTimer) cancelTimeout(state.popupFeedbackTimer);
    if (state.modalFeedbackTimer) cancelTimeout(state.modalFeedbackTimer);
    if (state.settingsFeedbackTimer) cancelTimeout(state.settingsFeedbackTimer);
    if (typeof state.updateStatusUnsub === 'function') {
      try {
        state.updateStatusUnsub();
      } catch {}
      state.updateStatusUnsub = null;
    }
    if (state.abortCtrl) state.abortCtrl.abort();
    closeGlobalModal();
    closeContextPopup();
    if (state.settingsPageView) {
      try {
        state.settingsPageView.dispose();
      } catch {}
      state.settingsPageView = null;
    }
    state.settingsPageOverlayHandle = null;
    if (state.settingsPageHandle && typeof state.settingsPageHandle.dispose === 'function') {
      try {
        state.settingsPageHandle.dispose();
      } catch {}
    }
    state.settingsPageHandle = null;
    state.settingsPageOpen = false;
    try {
      barView.barEl.remove();
    } catch {}
  }

  render();

  return Object.freeze({
    rootEl: barView.barEl,
    setTargetView,
    hasExplicitSessionId,
    render,
    setTheme,
    refreshSnapshot,
    resetConnectionState,
    openContextPopup,
    openSettings,
    openGlobalLimits,
    triggerCompact: handleCompact,
    checkUpdates: handleCheckUpdates,
    requestUpdate: handleRequestUpdate,
    destroy,
  });
}
