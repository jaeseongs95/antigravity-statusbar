/**
 * Stateful AddonContextV3 statusbar controller (SRP / DIP).
 *
 * API-First 3-Tier Design:
 * - Zero manual coordinate math, resize listeners, or manual Escape/outside-click handling.
 * - Quick Popover (2-tab Context + Quick Settings) -> Tier-3 Shadow Canvas inside `hp.openPopup`
 * - Unified Settings Page (Desktop inline + Remote Web / Addon Manager modal) -> Tier-3 Shadow Canvas inside `hp.registerSettingsPage`
 * - Standalone Global Context Limits modal -> Tier-3 Shadow Canvas inside `hp.openModal`
 * - Transient notifications -> Tier-1 `hp.showToast(...)` (plus inline bar status note fallback)
 * - In-place DOM patching preserves focused inputs and row action focus across 1-second live polls.
 */

export function createBarController({
  api,
  i18n,
  addons,
  barView,
  surfaceViews,
  hostPort: hp,
  sharedState: sh,
  isRemoteWeb = false,
  getRemoteBridgeState = null,
  onSettingsChanged,
  onBurstRequested,
  onRemoteHostDisconnected = null,
  presets,
}) {
  const isFn = (v) => typeof v === 'function';
  const PRESETS =
    Array.isArray(presets) && presets.length > 0
      ? presets
      : [32000, 64000, 128000, 200000, 256000, 384000, 512000, 980000];
  const MIN_LIMIT = 32000;
  const MAX_LIMIT = 980000;

  const st = {
    disposed: false,
    viewEl: null,
    composerEl: null,
    lastComposerModel: '',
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
    notifiedRemoteDisconnect: false,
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
      currentVersion: typeof hp?.pluginVersion === 'string' ? hp.pluginVersion : '',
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
    hp &&
      (isFn(hp.getUpdateStatus) ||
        isFn(hp.checkForUpdate) ||
        isFn(hp.requestPluginUpdate)),
  );

  function resolveInitialThemeMode() {
    if (hp && hp.theme) {
      try {
        if (isFn(hp.theme.getMode)) {
          return hp.theme.getMode() === 'light' ? 'light' : 'dark';
        }
        if (isFn(hp.theme.get)) {
          const snap = hp.theme.get();
          if (snap && snap.mode === 'light') return 'light';
        }
      } catch {}
    }
    return 'dark';
  }
  st.themeMode = resolveInitialThemeMode();

  const scheduleTimeout = (fn, ms) =>
    isFn(hp?.setTimeout) ? hp.setTimeout(fn, ms) : setTimeout(fn, ms);
  const cancelTimeout = (id) => {
    if (id === null || id === undefined) return;
    if (isFn(hp?.clearTimeout)) {
      hp.clearTimeout(id);
    } else {
      clearTimeout(id);
    }
  };

  function isApiConfigured() {
    return isFn(api.isConfigured) ? Boolean(api.isConfigured()) : true;
  }

  function isRemoteHostDisconnectedCode(code) {
    return code === 'ERR_REMOTE_HOST_NOT_CONNECTED' || code === 'ERR_REMOTE_HOST_DISPOSED';
  }

  function readRemoteBridgeState() {
    if (!isRemoteWeb) {
      return { connected: true, baseUrl: '' };
    }
    const baseState =
      isFn(getRemoteBridgeState)
        ? getRemoteBridgeState()
        : {
            connected: Boolean(
              hp?.capabilities?.hasRemoteHostBridge || hp?.capabilities?.hasLocalLoopback,
            ),
            baseUrl: '',
          };
    const errDisconnected = isRemoteHostDisconnectedCode(st.lastConnectionError?.code);
    return {
      connected: Boolean(baseState?.connected) && !errDisconnected,
      baseUrl: typeof baseState?.baseUrl === 'string' ? baseState.baseUrl.trim() : '',
    };
  }

  function isRemoteBridgeConnected() {
    return readRemoteBridgeState().connected;
  }

  function redactUiText(text) {
    const raw = text ? String(text) : '';
    if (!raw || !isFn(hp?.redactText)) return raw;
    try {
      return String(hp.redactText(raw));
    } catch {
      return raw;
    }
  }

  function emitToast(message, variant = 'info', durationMs = 3500, action = null) {
    const safeMsg = redactUiText(message);
    if (!safeMsg || st.disposed) return false;
    if (hp && isFn(hp.showToast)) {
      try {
        const payload = { message: safeMsg, variant, durationMs };
        if (action && action.label && isFn(action.onClick)) {
          payload.action = { label: redactUiText(action.label), onClick: action.onClick };
        }
        hp.showToast(payload);
        return true;
      } catch {}
    }
    return false;
  }

  function showNote(text, durationMs = 4000, toastVariant = null) {
    const safeText = redactUiText(text);
    if (st.noteTimer) {
      cancelTimeout(st.noteTimer);
      st.noteTimer = null;
    }
    if (safeText && toastVariant && emitToast(safeText, toastVariant, durationMs)) {
      barView.setNote('');
      return;
    }
    barView.setNote(safeText);
    if (safeText && durationMs > 0) {
      st.noteTimer = scheduleTimeout(() => {
        st.noteTimer = null;
        if (!st.disposed) barView.setNote('');
      }, durationMs);
    }
  }

  function setDraftFeedback(kind, text, isErr = false, action = null) {
    const safeText = redactUiText(text);
    const isModal = kind === 'modal';
    const isSettings = kind === 'settings';
    const timerKey = isModal ? 'modalFeedbackTimer' : isSettings ? 'settingsFeedbackTimer' : 'popupFeedbackTimer';
    const draft = isModal ? st.modalDraft : isSettings ? st.settingsDraft : st.popupDraft;
    const ms = isModal ? 4000 : 3500;
    const sync = () => {
      if (isModal) updateGlobalModalInPlace();
      else if (isSettings) {
        updateSettingsPageInPlace();
        updateContextPopupInPlace();
      } else updateContextPopupInPlace();
    };
    if (st[timerKey]) {
      cancelTimeout(st[timerKey]);
      st[timerKey] = null;
    }
    draft.feedback = safeText;
    draft.feedbackIsErr = Boolean(isErr);
    if (safeText) {
      emitToast(safeText, isErr ? 'error' : 'success', ms, action);
      st[timerKey] = scheduleTimeout(() => {
        st[timerKey] = null;
        if (!st.disposed) {
          draft.feedback = '';
          draft.feedbackIsErr = false;
          sync();
        }
      }, ms);
    }
    sync();
  }

  const setPopupFeedback = (text, isErr = false, action = null) => setDraftFeedback('popup', text, isErr, action);
  const setModalFeedback = (text, isErr = false, action = null) => setDraftFeedback('modal', text, isErr, action);
  const setSettingsFeedback = (text, isErr = false, action = null) => setDraftFeedback('settings', text, isErr, action);

  function isConversationViewTestId(tid) {
    return tid === 'conversation-view' || tid.endsWith('-tab-conversation');
  }

  function isSubagentViewTestId(tid) {
    return tid.endsWith('-tab-conversation');
  }

  function isConversationViewEl(el) {
    if (!el || !isFn(el.getAttribute)) return false;
    const tid = String(el.getAttribute('data-testid') || '').trim();
    return Boolean(tid && isConversationViewTestId(tid));
  }

  function readCascadeId(el) {
    if (!el || !isFn(el.getAttribute)) return '';
    const raw = String(el.getAttribute('data-cascade-id') || '').trim();
    return raw && raw !== 'remote-session' ? raw : '';
  }

  function isIsolatedSubagentView(el) {
    let cur = el && el.nodeType === 3 ? el.parentElement : el;
    while (cur && cur.nodeType === 1) {
      if (isFn(cur.getAttribute)) {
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
    if (!st.viewEl) return '';
    let cur = st.viewEl;
    while (cur && cur.nodeType === 1) {
      const attr = readCascadeId(cur);
      if (attr) return attr;
      // Stop at the nearest conversation/subagent view boundary so an unattributed nested
      // subagent view never inherits an outer parent conversation's data-cascade-id.
      if (isConversationViewEl(cur)) break;
      cur = cur.parentElement;
    }
    if (isConversationViewEl(st.viewEl) && st.viewEl.childNodes) {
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
      walk(st.viewEl);
      if (!ambiguous && foundId) return foundId;
    }
    return '';
  }

  function hasRemoteSessionPlaceholder(el) {
    if (!el) return false;
    let cur = el;
    while (cur && cur.nodeType === 1) {
      if (isFn(cur.getAttribute)) {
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
    if (isIsolatedSubagentView(st.viewEl)) return '';
    if (isRemoteWeb && (hasRemoteSessionPlaceholder(st.viewEl) || isConversationViewEl(st.viewEl))) {
      return sh.fallbackSessionId || '';
    }
    return '';
  }

  const MODEL_HINT_RE = /\b(?:orchestrator|gemini|claude|gpt|openai|sonnet|opus|haiku|neon|hydrogen|carbon|o[134](?:-[a-z0-9]+)?|deepseek|llama|qwen|mistral|grok)\b/i;
  const SKIP_TAGS = new Set(['SVG', 'STYLE', 'SCRIPT', 'TEXTAREA', 'INPUT']);
  const EDGE_CHEV = ' \t\n\r+•·▸▾▴◂⌄⌃∨∧▼▲›‹';
  const ga = (el, k) => (isFn(el?.getAttribute) ? el.getAttribute(k) : null);
  const normModel = (s) => String(s || '').toLowerCase().replace(/[()]/g, ' ').replace(/\s+/g, ' ').trim();

  function isSkippedNode(el) {
    return (
      SKIP_TAGS.has(String(el.tagName || '').toUpperCase()) ||
      Boolean(
        ga(el, 'data-addon-host-owner') ||
          ga(el, 'data-addon-host-ignore') !== null ||
          ga(el, 'data-addon-host-slot') !== null ||
          ga(el, 'aria-hidden') === 'true' ||
          ga(el, 'contenteditable') === 'true' ||
          ga(el, 'role') === 'textbox',
      )
    );
  }

  function readBtnLabel(root) {
    const parts = [];
    const walk = (n) => {
      if (!n) return;
      if (n.nodeType === 3) {
        const t = String(n.nodeValue ?? n.textContent ?? '').replace(/\s+/g, ' ').trim();
        if (t) parts.push(t);
        return;
      }
      if (n.nodeType !== 1 || isSkippedNode(n)) return;
      const kids = n.childNodes;
      if (kids?.length) {
        for (let i = 0; i < kids.length; i += 1) walk(kids[i]);
      } else {
        const t = String(n.textContent || '').replace(/\s+/g, ' ').trim();
        if (t) parts.push(t);
      }
    };
    walk(root);
    let out = '';
    for (const c of parts) out = !out ? c : /[(\/-]$/.test(out) || /^[),.]/.test(c) ? out + c : `${out} ${c}`;
    let s = 0;
    let e = out.length;
    while (s < e && EDGE_CHEV.includes(out[s])) s += 1;
    while (e > s && EDGE_CHEV.includes(out[e - 1])) e -= 1;
    const clean = out.slice(s, e).trim();
    return !clean || clean.length > 96 || /^[/@]/.test(clean) || /[\x00-\x1f\x7f]/.test(clean) ? '' : clean;
  }

  function readComposerModelName() {
    if (isIsolatedSubagentView(st.viewEl)) return '';
    const box = st.composerEl || (ga(st.viewEl, 'data-testid') === 'agent-input-box' ? st.viewEl : null);
    if (!box) return '';
    let fb = '';
    const q = [box];
    for (let v = 0; q.length > 0 && v < 180; v += 1) {
      const n = q.shift();
      if (!n || n.nodeType !== 1 || isSkippedNode(n)) continue;
      if (n !== box) {
        const role = String(ga(n, 'role') || '').toLowerCase();
        if (String(n.tagName || '').toUpperCase() === 'BUTTON' || role === 'button' || role === 'combobox' || ga(n, 'aria-haspopup') !== null) {
          const txt = readBtnLabel(n);
          if (txt && MODEL_HINT_RE.test(txt)) {
            if (String(ga(n, 'data-testid') || '').toLowerCase().includes('model')) return txt;
            if (!fb) fb = txt;
          }
          continue;
        }
      }
      const kids = n.childNodes;
      if (kids?.length) for (let i = 0; i < kids.length; i += 1) q.push(kids[i]);
    }
    return fb;
  }

  function resolveModelDisplay(snap) {
    const sel = readComposerModelName() || (typeof snap?.selectedModelName === 'string' ? snap.selectedModelName.trim() : '');
    const exec = typeof snap?.modelName === 'string' ? snap.modelName.trim() : '';
    if (sel && exec && normModel(sel) !== normModel(exec)) {
      return { displayModelName: sel, runtimeModelName: exec };
    }
    return { displayModelName: exec || sel || '', runtimeModelName: '' };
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
      return typeof sh.defaultCustomLimit === 'number'
        ? sh.defaultCustomLimit
        : null;
    }
    const sid = getSessionId();
    if (sid && sh.sessionLimits.has(sid)) {
      return sh.sessionLimits.get(sid);
    }
    const snap = st.snapshot;
    if (snap && snap.limitSource === 'session' && typeof snap.customLimit === 'number') {
      return snap.customLimit;
    }
    return null;
  }

  function syncPopupLimitDraft(force = false) {
    const scope = st.popupDraft.scope === 'default' ? 'default' : 'session';
    const sid = getSessionId();
    const savedVal = getSavedLimitForScope(scope);
    const nextKey = `${sid}:${scope}:${savedVal === null ? 'null' : savedVal}`;
    if (!force && (st.popupDraft.dirty || st.popupDraft.syncedKey === nextKey)) {
      return;
    }
    st.popupDraft.syncedKey = nextKey;
    st.popupDraft.dirty = false;
    const strVal = savedVal !== null ? String(savedVal) : '';
    st.popupDraft.customLimit = strVal;
    st.popupDraft.preset = savedVal !== null && PRESETS.includes(savedVal) ? strVal : '';
  }

  function syncModalDefaultDraft(force = false) {
    if (!force && st.modalDraft.defaultDirty) return;
    const defVal = typeof sh.defaultCustomLimit === 'number' ? sh.defaultCustomLimit : null;
    const strVal = defVal !== null ? String(defVal) : '';
    st.modalDraft.defaultLimitInput = strVal;
    st.modalDraft.defaultPreset = defVal !== null && PRESETS.includes(defVal) ? strVal : '';
    st.modalDraft.defaultDirty = false;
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
    if (api.isConnected() || (st.snapshot !== null && !st.lastConnectionError)) {
      return {
        text: bridgeState.baseUrl
          ? i18n.formatTemplate(tr.remoteBridgeStatusConnectedWithHost, { url: bridgeState.baseUrl })
          : tr.remoteBridgeStatusConnected,
        variant: 'info',
        badgeText: tr.remoteBridgeBadgeConnected,
        badgeVariant: 'success',
      };
    }
    if (st.lastConnectionError) {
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
      typeof sh.defaultCustomLimit === 'number'
        ? i18n.formatTokens(sh.defaultCustomLimit)
        : tr.hostDefault;
    const modelCount = Array.isArray(sh.modelLimits) ? sh.modelLimits.length : 0;
    return i18n.formatTemplate(tr.globalLimitsSummary, {
      defaultVal: defVal,
      modelCount,
    });
  }

  function getCombinedAddonsForSettings() {
    const persistedSorted = addons.getSortedPersisted();
    const runtimeSorted = addons.getSortedRuntime();
    const delegated =
      isFn(addons.getSortedDelegatedItems)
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
    const u = st.updateState;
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
    const u = st.updateState;
    const hasHttpsRelease = Boolean(u.releaseUrl && u.releaseUrl.startsWith('https://'));
    const canOpenReleaseNotes = Boolean(hasHttpsRelease && isFn(hp?.openExternal));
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
      if (isHostApprovalRequiredVersion(hp?.hostVersion)) {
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
    if (!hasUpdatesApi || !isFn(hp?.getUpdateStatus) || st.disposed) {
      return null;
    }
    try {
      const res = await hp.getUpdateStatus();
      if (st.disposed) return null;
      applyUpdateStatusPayload(res);
      return res;
    } catch {
      return null;
    }
  }

  async function handleCheckUpdates({ notify = true } = {}) {
    if (!hasUpdatesApi || !isFn(hp?.checkForUpdate) || st.disposed) {
      return null;
    }
    if (st.updateState.checking || st.updateState.applying) return null;
    st.updateState.checking = true;
    refreshUpdateSurfaces();
    try {
      const res = await hp.checkForUpdate();
      if (st.disposed) return null;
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
            { label: tr.settingsTitle, onClick: () => openSettings() },
          );
        } else {
          setSettingsFeedback(
            i18n.formatTemplate(tr.updateCheckDoneUpToDate, {
              ver: res.currentVersion || st.updateState.currentVersion || '--',
            }),
            false,
          );
        }
      }
      return res;
    } catch (err) {
      if (!st.disposed && notify) {
        const reason = err?.message || 'ERR_UPDATE_CHECK_FAILED';
        st.updateState.ok = false;
        st.updateState.reason = reason;
        setSettingsFeedback(i18n.formatTemplate(i18n.t().updateSummaryError, { reason }), true);
      }
      return null;
    } finally {
      st.updateState.checking = false;
      if (!st.disposed) refreshUpdateSurfaces();
    }
  }

  async function handleRequestUpdate() {
    if (!hasUpdatesApi || !isFn(hp?.requestPluginUpdate) || st.disposed) {
      return null;
    }
    if (st.updateState.checking || st.updateState.applying) return null;
    st.updateState.applying = true;
    refreshUpdateSurfaces();
    try {
      const res = await hp.requestPluginUpdate();
      if (st.disposed) return null;
      const tr = i18n.t();
      if (res && (res.supported === false || res.reason === 'ERR_UPDATE_DESKTOP_ONLY')) {
        st.updateState.supported = false;
        st.updateState.reason = 'ERR_UPDATE_DESKTOP_ONLY';
        setSettingsFeedback(tr.updateSummaryDesktopOnly, true);
        return res;
      }
      if (res && res.ok && res.applied) {
        const ver =
          (typeof res.version === 'string' && res.version.trim()) ||
          st.updateState.latestVersion ||
          st.updateState.currentVersion ||
          '';
        const needsTrust = Boolean(res.requiresTrustApproval);
        st.updateState.appliedVersion = ver;
        st.updateState.requiresTrustApproval = needsTrust;
        st.updateState.pendingTrustApproval = needsTrust;
        st.updateState.updateAvailable = false;
        st.updateState.ok = true;
        st.updateState.reason = '';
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
        st.updateState.requiresHostApproval = true;
        st.updateState.ok = true;
        st.updateState.reason = failReason;
        setSettingsFeedback(
          i18n.formatTemplate(tr.updateSummaryHostApproval, {
            ver: st.updateState.latestVersion || st.updateState.currentVersion || '--',
          }),
          false,
        );
        return res;
      }
      st.updateState.ok = false;
      st.updateState.reason = failReason;
      setSettingsFeedback(
        resolveUpdateFailureMessage(tr, failReason) ||
          i18n.formatTemplate(tr.updateApplyFailed, { reason: failReason }),
        true,
      );
      return res;
    } catch (err) {
      if (!st.disposed) {
        const reason = err?.message || 'ERR_PLUGIN_UPDATE_FAILED';
        st.updateState.ok = false;
        st.updateState.reason = reason;
        setSettingsFeedback(i18n.formatTemplate(i18n.t().updateApplyFailed, { reason }), true);
      }
      return null;
    } finally {
      st.updateState.applying = false;
      if (!st.disposed) refreshUpdateSurfaces();
    }
  }

  function handleOpenReleaseNotes() {
    const url = st.updateState.releaseUrl;
    if (!url || !url.startsWith('https://') || !isFn(hp?.openExternal)) return;
    try {
      void Promise.resolve(hp.openExternal(url)).catch(() => {});
    } catch {}
  }

  function handleOpenHostBridgeDialog() {
    if (st.disposed || !isRemoteWeb || !isFn(hp?.openHostBridgeDialog)) {
      return false;
    }
    let res;
    try {
      res = hp.openHostBridgeDialog();
    } catch {
      res = { ok: false };
    }
    if (res && res.ok === false) {
      setSettingsFeedback(i18n.t().remoteBridgeOpenFailed, true);
      return false;
    }
    closeContextPopup();
    return true;
  }

  async function handleCopySummary() {
    if (st.disposed || !isFn(hp?.writeClipboardText)) return false;
    const tr = i18n.t();
    const s = st.snapshot;
    const modelInfo = resolveModelDisplay(s);
    const modelSummary = modelInfo.runtimeModelName
      ? `${modelInfo.displayModelName} (Active: ${modelInfo.runtimeModelName})`
      : modelInfo.displayModelName || '--';
    const parts = [
      `Antigravity Statusbar v${hp.pluginVersion || '--'} (${hp.surface || 'desktop'})`,
      `Model: ${modelSummary}`,
      s
        ? `Context: ${Math.round(s.usagePercent || 0)}% (${i18n.formatTokens(s.usedTokens)} / ${i18n.formatTokens(s.effectiveLimit)})`
        : 'Context: --',
    ];
    if (s && typeof s.cacheHitPercent === 'number') parts.push(`Cache: ${Math.round(s.cacheHitPercent)}%`);
    const q = sh.quotaState;
    if (q && q.available && Array.isArray(q.groups) && q.groups.length > 0) {
      const mLower = modelInfo.displayModelName.toLowerCase();
      let targetGroups = q.groups;
      if (mLower) {
        const is3p = /(?:^|[^a-z0-9])(?:claude|gpt|openai|o1|o3|o4)(?:$|[^a-z0-9])/.test(mLower);
        const isGem = /(?:^|[^a-z0-9])(?:gemini|neon|hydrogen|carbon|orchestrator)(?:$|[^a-z0-9])/.test(mLower);
        const groupRe = is3p
          ? /(?:^|[^a-z0-9])(?:claude|gpt|3p|openai)(?:$|[^a-z0-9])/i
          : isGem
            ? /(?:^|[^a-z0-9])(?:gemini|neon)(?:$|[^a-z0-9])/i
            : null;
        if (groupRe) {
          const matched = q.groups.filter((g) => groupRe.test(String(g?.label || '')));
          if (matched.length > 0) targetGroups = matched;
        }
      }
      let min5h = null;
      let minWk = null;
      for (const g of targetGroups) {
        const buckets = Array.isArray(g?.buckets) ? g.buckets : [];
        for (const b of buckets) {
          if (typeof b?.remainingPercent !== 'number') continue;
          const w = String(b.window || '').trim().toLowerCase();
          if (w === '5h' || w.includes('5h') || w.includes('5-hour') || w.includes('five hour') || w.includes('5 hour')) {
            min5h = min5h === null ? b.remainingPercent : Math.min(min5h, b.remainingPercent);
          } else if (w === 'weekly' || w.includes('week') || w === '7d') {
            minWk = minWk === null ? b.remainingPercent : Math.min(minWk, b.remainingPercent);
          }
        }
      }
      if (min5h !== null) parts.push(`5h: ${Math.round(min5h)}%`);
      if (minWk !== null) parts.push(`Weekly: ${Math.round(minWk)}%`);
    }
    const summaryText = redactUiText(parts.join(' | '));
    let res;
    try {
      res = await hp.writeClipboardText(summaryText);
    } catch {
      res = { ok: false };
    }
    const ok = Boolean(res && res.ok !== false);
    const msg = ok ? tr.summaryCopied : tr.summaryCopyFailed;
    if (st.contextPopupHandle) setPopupFeedback(msg, !ok);
    else emitToast(msg, ok ? 'success' : 'error', 3000);
    return ok;
  }

  async function handleExportSettings() {
    if (st.disposed || !isFn(hp?.exportText)) return false;
    const tr = i18n.t();
    const persistedBtns = isFn(addons.getSortedPersisted) ? addons.getSortedPersisted() : [];
    const payload = {
      schemaVersion: 1,
      defaultCustomLimit:
        typeof sh.defaultCustomLimit === 'number' ? sh.defaultCustomLimit : null,
      autoCompact: Boolean(sh.autoCompactEnabled),
      autoCompactWhileRunning: sh.autoCompactWhileRunning === 'defer' ? 'defer' : 'resume',
      modelLimits: (Array.isArray(sh.modelLimits) ? sh.modelLimits : [])
        .filter((m) => m && typeof m.model === 'string' && typeof m.limit === 'number')
        .map((m) => ({ model: m.model, limit: m.limit })),
      customButtons: persistedBtns.map((b) => ({
        id: b.id,
        label: b.label,
        command: b.command,
        description: b.description || '',
        enabled: b.enabled !== false,
      })),
    };
    let res;
    try {
      res = await hp.exportText({
        filename: 'antigravity-statusbar-settings.json',
        content: JSON.stringify(payload, null, 2),
        mimeType: 'application/json',
      });
    } catch {
      res = { ok: false };
    }
    const ok = Boolean(res && res.ok !== false);
    setSettingsFeedback(ok ? tr.settingsExported : tr.settingsExportFailed, !ok);
    return ok;
  }

  async function handleImportSettings() {
    if (st.disposed || !isFn(hp?.importText)) return false;
    const tr = i18n.t();
    let res;
    try {
      res = await hp.importText({ accept: '.json,application/json', maxBytes: 16384 });
    } catch {
      setSettingsFeedback(tr.settingsImportFailed, true);
      return false;
    }
    if (!res || res.cancelled) return false;
    if (res.ok === false || typeof res.text !== 'string') {
      setSettingsFeedback(tr.settingsImportFailed, true);
      return false;
    }
    let parsed;
    try {
      parsed = JSON.parse(res.text);
    } catch {
      setSettingsFeedback(tr.settingsImportInvalid, true);
      return false;
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      setSettingsFeedback(tr.settingsImportInvalid, true);
      return false;
    }
    const patch = {};
    if (Object.hasOwn(parsed, 'defaultCustomLimit')) {
      const v = parsed.defaultCustomLimit;
      if (v === null || (typeof v === 'number' && Number.isInteger(v) && v >= MIN_LIMIT && v <= MAX_LIMIT)) {
        patch.defaultCustomLimit = v;
      }
    }
    if (typeof parsed.autoCompact === 'boolean') patch.autoCompact = parsed.autoCompact;
    if (parsed.autoCompactWhileRunning === 'defer' || parsed.autoCompactWhileRunning === 'resume') {
      patch.autoCompactWhileRunning = parsed.autoCompactWhileRunning;
    }
    if (Array.isArray(parsed.customButtons)) patch.customButtons = parsed.customButtons;
    if (Array.isArray(parsed.disabledRuntimeAddonIds)) {
      patch.disabledRuntimeAddonIds = parsed.disabledRuntimeAddonIds;
    }
    const validModelLimits = Array.isArray(parsed.modelLimits)
      ? parsed.modelLimits
          .filter(
            (m) =>
              m &&
              typeof m.model === 'string' &&
              m.model.trim() &&
              typeof m.limit === 'number' &&
              Number.isInteger(m.limit) &&
              m.limit >= MIN_LIMIT &&
              m.limit <= MAX_LIMIT,
          )
          .slice(0, 32)
      : [];
    if (Object.keys(patch).length === 0 && validModelLimits.length === 0) {
      setSettingsFeedback(tr.settingsImportInvalid, true);
      return false;
    }
    try {
      let latest = null;
      if (Object.keys(patch).length > 0) {
        latest = await api.post('/api/settings/update', patch);
      }
      for (const ml of validModelLimits) {
        latest = await api.post('/api/settings/update', { modelLimit: { model: ml.model.trim(), limit: ml.limit } });
      }
      if (latest) {
        if (isFn(onSettingsChanged)) onSettingsChanged(latest);
        await finishSettingsMutation({ resetModalDefault: true });
      }
      setSettingsFeedback(tr.settingsImported, false);
      render();
      return true;
    } catch (err) {
      setSettingsFeedback(err?.message || tr.settingsImportFailed, true);
      return false;
    }
  }

  function buildSurfaceData() {
    const remoteBridge = buildRemoteBridgeSummary();
    const modelInfo = resolveModelDisplay(st.snapshot);
    return {
      snap: st.snapshot,
      displayModelName: modelInfo.displayModelName,
      runtimeModelName: modelInfo.runtimeModelName,
      scope: st.popupDraft.scope,
      customLimit: st.popupDraft.customLimit,
      preset: st.popupDraft.preset,
      popupFeedback: st.popupDraft.feedback,
      popupFeedbackIsErr: st.popupDraft.feedbackIsErr,
      defaultCustomLimit:
        typeof sh.defaultCustomLimit === 'number' ? sh.defaultCustomLimit : null,
      defaultLimitInput: st.modalDraft.defaultLimitInput,
      defaultPreset: st.modalDraft.defaultPreset,
      modelLimits: Array.isArray(sh.modelLimits) ? sh.modelLimits : [],
      currentModelName: modelInfo.displayModelName,
      modelNameInput: st.modalDraft.modelNameInput,
      modelLimitInput: st.modalDraft.modelLimitInput,
      modelPreset: st.modalDraft.modelPreset,
      sessionOverrideLimit: getSavedLimitForScope('session'),
      modalFeedback: st.modalDraft.feedback,
      modalFeedbackIsErr: st.modalDraft.feedbackIsErr,
      isRemoteWeb,
      remoteBridgeConnected: isRemoteBridgeConnected(),
      canOpenHostBridgeDialog: Boolean(isRemoteWeb && isFn(hp?.openHostBridgeDialog)),
      canCopySummary: isFn(hp?.writeClipboardText),
      canExportSettings: isFn(hp?.exportText),
      canImportSettings: isFn(hp?.importText),
      remoteBridgeStatusText: remoteBridge.text,
      remoteBridgeStatusVariant: remoteBridge.variant,
      remoteBridgeBadgeText: remoteBridge.badgeText,
      remoteBridgeBadgeVariant: remoteBridge.badgeVariant,
      globalSummaryText: buildGlobalLimitsSummary(),
      autoCompact: sh.autoCompactEnabled,
      autoCompactWhileRunning:
        sh.autoCompactWhileRunning === 'defer' ? 'defer' : 'resume',
      addonsList: getCombinedAddonsForSettings(),
      updateInfo: buildUpdateSummary(),
      settingsFeedback: st.settingsDraft.feedback,
      settingsFeedbackIsErr: st.settingsDraft.feedbackIsErr,
    };
  }

  function wrapCanvasHandle(handle, view) {
    if (!handle || !view) return handle;
    return Object.freeze({
      ...handle,
      getElementById: (id) =>
        view.getElementById(id) ||
        (isFn(handle.getElementById) ? handle.getElementById(id) : null),
    });
  }

  function syncExpandedBarState() {
    if (st.contextPopupHandle) {
      barView.setExpandedState({ open: true, activeTab: st.contextPopupTab });
      return;
    }
    if (st.settingsPageOpen) {
      barView.setExpandedState({ open: true, activeTab: 'settings' });
      return;
    }
    barView.setExpandedState({ open: false, activeTab: 'context' });
  }

  function syncOverlaySurface(handle, view, patchKeyProp, title, shouldReposition = false) {
    if (!view || st.disposed) return;
    try {
      const data = buildSurfaceData();
      const keyObj = title ? { loc: i18n.getLocale(), title, data } : { loc: i18n.getLocale(), data };
      const patchKey = JSON.stringify(keyObj);
      if (patchKey === st[patchKeyProp]) return;
      st[patchKeyProp] = patchKey;
      view.update(data);
      if (title && handle && isFn(handle.setTitle)) handle.setTitle(title);
      if (shouldReposition && handle && isFn(handle.reposition)) handle.reposition();
    } catch {}
  }

  function updateContextPopupInPlace() {
    if (!st.contextPopupHandle) return;
    syncOverlaySurface(st.contextPopupHandle, st.contextPopupView, 'lastPopupPatchKey', i18n.t().settingsTitle, true);
  }

  function updateGlobalModalInPlace() {
    if (st.disposed) return;
    if (st.globalModalHandle) {
      syncOverlaySurface(st.globalModalHandle, st.globalModalView, 'lastModalPatchKey', i18n.t().globalModalTitle);
    }
    if (st.settingsPageOpen && st.settingsPageView) {
      updateSettingsPageInPlace();
    }
  }

  function updateSettingsPageInPlace() {
    if (!st.settingsPageOpen) return;
    syncOverlaySurface(null, st.settingsPageView, 'lastSettingsPatchKey', '');
  }

  function setTheme(mode) {
    const normalized = mode === 'light' ? 'light' : 'dark';
    st.themeMode = normalized;
    if (st.contextPopupView) st.contextPopupView.setTheme(normalized);
    if (st.globalModalView) st.globalModalView.setTheme(normalized);
    if (st.settingsPageView) st.settingsPageView.setTheme(normalized);
  }

  function closeOverlaySlot(handleKey, viewKey, patchKeyProp) {
    const handle = st[handleKey];
    if (!handle) return false;
    const view = st[viewKey];
    st[handleKey] = null;
    st[viewKey] = null;
    st[patchKeyProp] = '';
    if (view) {
      try {
        view.dispose();
      } catch {}
    }
    try {
      handle.close();
    } catch {}
    return true;
  }

  function closeContextPopup() {
    if (closeOverlaySlot('contextPopupHandle', 'contextPopupView', 'lastPopupPatchKey')) {
      syncExpandedBarState();
    }
  }

  function closeGlobalModal() {
    closeOverlaySlot('globalModalHandle', 'globalModalView', 'lastModalPatchKey');
  }

  function buildSharedSettingsHandlers() {
    return {
      onToggleAutoCompact: (nextVal) => void handleToggleAutoCompact(nextVal),
      onSetAutoCompactWhileRunning: (nextMode) => void handleSetAutoCompactWhileRunning(nextMode),
      onToggleAddon: (id, enabled, runtime) => void handleToggleAddon(id, enabled, runtime),
      onRemoveAddon: (id, runtime) => void handleRemoveAddon(id, runtime),
      onCheckUpdates: () => void handleCheckUpdates({ notify: true }),
      onApplyUpdate: () => void handleRequestUpdate(),
      onOpenReleaseNotes: () => handleOpenReleaseNotes(),
      onOpenHostBridge: () => handleOpenHostBridgeDialog(),
    };
  }

  function buildGlobalLimitHandlers() {
    return {
      onClearSessionLimit: () => void handleClearCurrentSessionLimit(),
      onDefaultPreset: (val) => {
        st.modalDraft.defaultDirty = true;
        st.modalDraft.defaultPreset = String(val || '');
        st.modalDraft.defaultLimitInput = String(val || '');
        st.modalDraft.feedback = '';
        updateGlobalModalInPlace();
      },
      onDefaultInput: (val) => {
        st.modalDraft.defaultDirty = true;
        st.modalDraft.defaultLimitInput = String(val ?? '');
        const raw = st.modalDraft.defaultLimitInput.replace(/[\s,]/g, '').trim();
        const parsed = raw ? Number(raw) : Number.NaN;
        st.modalDraft.defaultPreset = PRESETS.includes(parsed) ? String(parsed) : '';
        st.modalDraft.feedback = '';
        updateGlobalModalInPlace();
      },
      onDefaultApply: () => void handleSaveGlobalDefault(st.modalDraft.defaultLimitInput),
      onDefaultReset: () => {
        st.modalDraft.defaultLimitInput = '';
        st.modalDraft.defaultPreset = '';
        void handleSaveGlobalDefault('');
      },
      onUseCurrentModel: () => {
        const curModel = resolveModelDisplay(st.snapshot).displayModelName;
        if (curModel) {
          st.modalDraft.modelNameInput = curModel;
          updateGlobalModalInPlace();
        }
      },
      onModelNameInput: (val) => {
        st.modalDraft.modelNameInput = String(val ?? '');
        st.modalDraft.feedback = '';
      },
      onModelPreset: (val) => {
        st.modalDraft.modelPreset = String(val || '');
        st.modalDraft.modelLimitInput = String(val || '');
        st.modalDraft.feedback = '';
        updateGlobalModalInPlace();
      },
      onModelLimitInput: (val) => {
        st.modalDraft.modelLimitInput = String(val ?? '');
        const raw = st.modalDraft.modelLimitInput.replace(/[\s,]/g, '').trim();
        const parsed = raw ? Number(raw) : Number.NaN;
        st.modalDraft.modelPreset = PRESETS.includes(parsed) ? String(parsed) : '';
        st.modalDraft.feedback = '';
        updateGlobalModalInPlace();
      },
      onModelSave: () => void handleSaveModelLimit(st.modalDraft.modelNameInput, st.modalDraft.modelLimitInput),
      onModelEdit: (item) => {
        if (!item) return;
        st.modalDraft.modelNameInput = String(item.model || '');
        st.modalDraft.modelLimitInput = String(item.limit || '');
        st.modalDraft.modelPreset = PRESETS.includes(item.limit) ? String(item.limit) : '';
        updateGlobalModalInPlace();
      },
      onModelRemove: (modelName) => void handleSaveModelLimit(modelName, null),
    };
  }

  function handlePopupScopeChange(value) {
    const nextScope = value === 'default' ? 'default' : 'session';
    st.popupDraft.scope = nextScope;
    if (
      st.popupDraft.dirty &&
      parseStrictLimitInput(st.popupDraft.customLimit, { allowBlank: false }).ok
    ) {
      st.popupDraft.feedback = '';
      updateContextPopupInPlace();
      return;
    }
    st.popupDraft.dirty = false;
    st.popupDraft.syncedKey = '';
    st.popupDraft.feedback = '';
    syncPopupLimitDraft(true);
    updateContextPopupInPlace();
  }

  function openContextPopup(anchorEl, initialTab = 'context') {
    if (st.disposed || !hp || !isFn(hp.openPopup)) return null;
    const requestedTab = initialTab === 'settings' ? 'settings' : 'context';
    if (st.contextPopupHandle) {
      if (st.contextPopupTab !== requestedTab && st.contextPopupView) {
        st.contextPopupTab = requestedTab;
        st.contextPopupView.setTab(requestedTab);
        syncExpandedBarState();
        return wrapCanvasHandle(st.contextPopupHandle, st.contextPopupView);
      }
      closeContextPopup();
      return null;
    }
    st.contextPopupTab = requestedTab;
    st.popupDraft.feedback = '';
    st.popupDraft.feedbackIsErr = false;
    st.settingsDraft.feedback = '';
    st.settingsDraft.feedbackIsErr = false;
    syncPopupLimitDraft(true);

    const prefer = requestedTab === 'settings' ? 'top-end' : 'top-start';
    const resolvedAnchor = anchorEl || (requestedTab === 'settings' ? barView.settingsBtn : barView.ctxBtn);
    let anchorRect = null;
    if (resolvedAnchor && isFn(resolvedAnchor.getBoundingClientRect)) {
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
    const handle = hp.openPopup({
      title: i18n.t().settingsTitle,
      getTitle: () => i18n.t().settingsTitle,
      showLocaleSwitch: true,
      placement,
      closeOnOutsideClick: true,
      onClose() {
        const view = st.contextPopupView;
        st.contextPopupHandle = null;
        st.contextPopupView = null;
        if (view) {
          try {
            view.dispose();
          } catch {}
        }
        syncExpandedBarState();
      },
    });
    if (!handle || !handle.bodyEl || !surfaceViews) {
      st.contextPopupHandle = handle || null;
      syncExpandedBarState();
      return handle || null;
    }
    const view = surfaceViews.mountQuickPopover(handle.bodyEl, {
      initialTab: requestedTab,
      themeMode: st.themeMode,
      isRemoteWeb,
      handlers: {
        onTabChange: (tab) => {
          st.contextPopupTab = tab === 'settings' ? 'settings' : 'context';
          if (st.contextPopupTab === 'settings' && !st.updateState.loaded) {
            void loadUpdateStatus();
          }
          syncExpandedBarState();
          if (isFn(handle.reposition)) handle.reposition();
        },
        onScopeChange: handlePopupScopeChange,
        onPresetChange: (val) => {
          st.popupDraft.dirty = true;
          st.popupDraft.preset = String(val || '');
          st.popupDraft.customLimit = String(val || '');
          st.popupDraft.feedback = '';
          updateContextPopupInPlace();
        },
        onCustomLimitInput: (val) => {
          st.popupDraft.dirty = true;
          st.popupDraft.customLimit = String(val ?? '');
          const raw = st.popupDraft.customLimit.replace(/[\s,]/g, '').trim();
          const parsed = raw ? Number(raw) : Number.NaN;
          st.popupDraft.preset = PRESETS.includes(parsed) ? String(parsed) : '';
          st.popupDraft.feedback = '';
          updateContextPopupInPlace();
        },
        onApplyLimit: () => void handleApplyLimit(),
        onOpenFullSettings: () => {
          closeContextPopup();
          openSettings();
        },
        ...buildSharedSettingsHandlers(),
        onCopySummary: () => void handleCopySummary(),
      },
    });
    const initData = buildSurfaceData();
    st.lastPopupPatchKey = JSON.stringify({
      loc: i18n.getLocale(),
      title: i18n.t().settingsTitle,
      data: initData,
    });
    view.update(initData);
    st.contextPopupHandle = handle;
    st.contextPopupView = view;
    if (requestedTab === 'settings' && !st.updateState.loaded) {
      void loadUpdateStatus();
    }
    syncExpandedBarState();
    return wrapCanvasHandle(handle, view);
  }

  function openGlobalLimits() {
    if (st.disposed || !hp || !isFn(hp.openModal)) return null;
    closeContextPopup();
    if (st.globalModalHandle) {
      updateGlobalModalInPlace();
      return wrapCanvasHandle(st.globalModalHandle, st.globalModalView);
    }
    st.modalDraft.feedback = '';
    st.modalDraft.feedbackIsErr = false;
    syncModalDefaultDraft(true);
    const handle = hp.openModal({
      title: i18n.t().globalModalTitle,
      getTitle: () => i18n.t().globalModalTitle,
      showLocaleSwitch: true,
      placement: { zone: 'surface-center', width: 560 },
      onClose() {
        const view = st.globalModalView;
        st.globalModalHandle = null;
        st.globalModalView = null;
        if (view) {
          try {
            view.dispose();
          } catch {}
        }
      },
    });
    if (!handle || !handle.bodyEl || !surfaceViews) {
      st.globalModalHandle = handle || null;
      return handle || null;
    }
    const view = surfaceViews.mountSettingsCanvas(handle.bodyEl, {
      themeMode: st.themeMode,
      mode: 'global-only',
      handlers: buildGlobalLimitHandlers(),
    });
    const initModalData = buildSurfaceData();
    st.lastModalPatchKey = JSON.stringify({
      loc: i18n.getLocale(),
      title: i18n.t().globalModalTitle,
      data: initModalData,
    });
    view.update(initModalData);
    st.globalModalHandle = handle;
    st.globalModalView = view;
    return wrapCanvasHandle(handle, view);
  }

  function registerUnifiedSettingsPage() {
    if (!hp || !isFn(hp.registerSettingsPage)) return null;
    const reg = hp.registerSettingsPage({
      id: 'settings',
      title: i18n.t().settingsTitle,
      getTitle() {
        return i18n.t().settingsTitle;
      },
      showLocaleSwitch: true,
      order: 50,
      width: 640,
      render(canvasRoot, overlayHandle) {
        if (st.settingsPageView) {
          try {
            st.settingsPageView.dispose();
          } catch {}
          st.settingsPageView = null;
        }
        st.settingsPageOpen = true;
        st.settingsPageOverlayHandle = overlayHandle || null;
        syncModalDefaultDraft(true);
        if (!canvasRoot || !surfaceViews) return;
        const isInlineSettings = Boolean(
          overlayHandle && overlayHandle.surfaceMode === 'inline-settings',
        );
        const view = surfaceViews.mountSettingsCanvas(canvasRoot, {
          themeMode: st.themeMode,
          mode: 'full',
          isInlineSettings,
          isRemoteWeb,
          handlers: {
            ...buildGlobalLimitHandlers(),
            ...buildSharedSettingsHandlers(),
            onExportSettings: () => void handleExportSettings(),
            onImportSettings: () => void handleImportSettings(),
          },
        });
        const initSettingsData = buildSurfaceData();
        st.lastSettingsPatchKey = JSON.stringify({
          loc: i18n.getLocale(),
          data: initSettingsData,
        });
        view.update(initSettingsData);
        st.settingsPageView = view;
        if (!st.updateState.loaded) {
          void loadUpdateStatus();
        }
        syncExpandedBarState();
      },
      onClose() {
        const view = st.settingsPageView;
        st.settingsPageOpen = false;
        st.settingsPageOverlayHandle = null;
        st.settingsPageView = null;
        st.lastSettingsPatchKey = '';
        if (view) {
          try {
            view.dispose();
          } catch {}
        }
        syncExpandedBarState();
      },
    });
    st.settingsPageHandle = reg;
    return reg;
  }

  function openSettings() {
    if (st.disposed) return null;
    closeContextPopup();
    closeGlobalModal();
    st.settingsDraft.feedback = '';
    st.settingsDraft.feedbackIsErr = false;
    st.modalDraft.feedback = '';
    st.modalDraft.feedbackIsErr = false;
    if (st.settingsPageHandle && isFn(st.settingsPageHandle.open)) {
      st.settingsPageOpen = true;
      const handle = st.settingsPageHandle.open();
      syncExpandedBarState();
      return wrapCanvasHandle(handle, st.settingsPageView);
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
      if (isFn(onBurstRequested)) onBurstRequested();
    } catch {
      showNote(`${btnDef.label}: ${i18n.t().cmdFail}`, 4000, 'error');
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
    if (isFn(hp?.confirm)) {
      const tr = i18n.t();
      const persisted =
        isFn(addons.getSortedPersisted)
          ? addons.getSortedPersisted().find((b) => b.id === id)
          : null;
      const btnLabel = persisted?.label || id;
      let confirmed = false;
      try {
        confirmed = Boolean(
          await hp.confirm({
            title: tr.addonRemoveConfirmTitle,
            message: i18n.formatTemplate(tr.addonRemoveConfirmMsg, { name: btnLabel }),
            codeBlock: persisted?.command || undefined,
            variant: 'danger',
            destructive: true,
            confirmLabel: tr.delBtn,
            cancelLabel: tr.cancelBtn,
          }),
        );
      } catch {
        confirmed = false;
      }
      if (!confirmed || st.disposed) return;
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
    if (isFn(addons.getVersion)) {
      const fastKey = `${i18n.getLocale()}:${addons.getVersion()}`;
      if (st.lastAddonsKey === fastKey) return;
      st.lastAddonsKey = fastKey;
    }
    const persistedSorted = addons.getSortedPersisted();
    const runtimeSorted = addons.getSortedRuntime();
    const delegated =
      isFn(addons.getSortedDelegatedItems)
        ? addons.getSortedDelegatedItems()
        : { left: [], right: [] };

    if (isFn(barView.renderDelegatedItems)) {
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
    if (st.disposed) return;
    const snap = st.snapshot;
    renderAddons();

    const configured = isApiConfigured();
    const remoteBridgeConnected = isRemoteBridgeConnected();
    const isSubagentView = Boolean(snap?.isSubagent || isIsolatedSubagentView(st.viewEl));
    barView.renderSnapshot({
      snap,
      connected: api.isConnected(),
      configured,
      isRemoteWeb,
      remoteBridgeConnected,
      compacting: st.compacting,
      hasSession: Boolean(getSessionId()),
      isSubagent: isSubagentView,
    });
    if (
      configured &&
      (!isRemoteWeb || remoteBridgeConnected) &&
      (st.consecutiveSnapshotFailures >= 2 || (snap && !api.isConnected()))
    ) {
      barView.setReconnecting();
    }
    if (snap) {
      syncPopupLimitDraft(false);
      const autoErr = snap.compaction?.lastError;
      if (autoErr && typeof autoErr.at === 'number' && autoErr.at > st.lastAutoErrAt) {
        st.lastAutoErrAt = autoErr.at;
        showNote(
          i18n.formatTemplate(i18n.t().autoCompactError, {
            msg: autoErr.message || autoErr.code || 'Error',
          }),
          6000,
          'error',
        );
      }
    }
    barView.renderQuota(sh.quotaState, resolveModelDisplay(st.snapshot).displayModelName);

    if (st.contextPopupHandle) {
      updateContextPopupInPlace();
    }
    if (st.globalModalHandle) {
      syncModalDefaultDraft(false);
      updateGlobalModalInPlace();
    }
    if (st.settingsPageOpen && st.settingsPageView) {
      syncModalDefaultDraft(false);
      updateSettingsPageInPlace();
    }
  }

  async function refreshSnapshot({ waitForFresh = false } = {}) {
    if (st.disposed) return;
    if (!isApiConfigured() || (isRemoteWeb && !isRemoteBridgeConnected())) {
      if (st.snapshot !== null) {
        st.snapshot = null;
        render();
      }
      return;
    }
    const sid = getSessionId();
    if (!sid) {
      const hadState = Boolean(st.lastSessionId || st.snapshot !== null || st.inFlight);
      if (hadState) {
        st.epoch += 1;
        if (st.abortCtrl) {
          try {
            st.abortCtrl.abort();
          } catch {}
          st.abortCtrl = null;
        }
        st.inFlight = false;
        st.inFlightPromise = null;
        st.pendingRefresh = false;
        st.lastSessionId = '';
        st.snapshot = null;
        st.popupDraft.dirty = false;
        st.popupDraft.syncedKey = '';
        render();
      }
      return;
    }
    const sessionChanged = Boolean(st.lastSessionId && st.lastSessionId !== sid);
    if (sessionChanged) {
      st.snapshot = null;
      st.popupDraft.dirty = false;
      st.popupDraft.syncedKey = '';
      render();
      if (st.abortCtrl) st.abortCtrl.abort();
    } else if (st.inFlight) {
      st.pendingRefresh = true;
      if (waitForFresh && st.inFlightPromise) {
        await st.inFlightPromise;
        if (!st.disposed && st.inFlightPromise) {
          await st.inFlightPromise;
        }
      }
      return;
    }
    st.lastSessionId = sid;
    st.inFlight = true;
    st.pendingRefresh = false;
    const reqEpoch = ++st.epoch;
    st.abortCtrl = new AbortController();
    const runPromise = (async () => {
      try {
        const composerModel = readComposerModelName();
        st.lastComposerModel = composerModel;
        const payload = composerModel
          ? { sessionId: sid, selectedModelName: composerModel }
          : { sessionId: sid };
        const snap = await api.post('/api/snapshot', payload, st.abortCtrl.signal);
        if (st.disposed || reqEpoch !== st.epoch) return;
        if (getSessionId() !== sid) return;
        if (snap && typeof snap.sessionId === 'string' && snap.sessionId && snap.sessionId !== sid) {
          return;
        }
        st.consecutiveSnapshotFailures = 0;
        st.lastConnectionError = null;
        st.notifiedRemoteDisconnect = false;
        st.snapshot = snap;
        render();
      } catch (err) {
        if (st.disposed || err?.name === 'AbortError' || err?.message === 'aborted') return;
        st.consecutiveSnapshotFailures += 1;
        st.lastConnectionError = err;
        if (isRemoteWeb && isRemoteHostDisconnectedCode(err?.code)) {
          const alreadyNotified = st.notifiedRemoteDisconnect;
          if (isFn(onRemoteHostDisconnected)) onRemoteHostDisconnected();
          st.snapshot = null;
          st.lastConnectionError = err;
          sh.quotaState = null;
          if (!alreadyNotified) {
            st.notifiedRemoteDisconnect = true;
            const tr = i18n.t();
            const action = isFn(hp?.openHostBridgeDialog)
              ? { label: tr.remoteBridgeOpenBtn, onClick: () => handleOpenHostBridgeDialog() }
              : null;
            emitToast(tr.remoteBridgeBadgeOffline, 'warning', 5000, action);
          }
          render();
        } else {
          if (!st.snapshot || st.consecutiveSnapshotFailures >= 2 || !api.isConnected()) {
            barView.setReconnecting();
          }
          if (isRemoteWeb && st.settingsPageOpen) {
            updateSettingsPageInPlace();
          }
        }
      } finally {
        if (reqEpoch === st.epoch) {
          st.inFlight = false;
          st.inFlightPromise = null;
          if (st.pendingRefresh && !st.disposed) {
            st.pendingRefresh = false;
            void refreshSnapshot();
          }
        }
      }
    })();
    st.inFlightPromise = runPromise;
    await runPromise;
  }

  async function handleCompact() {
    const sid = getSessionId();
    if (!sid || st.compacting || st.snapshot?.compaction?.inProgress) return;
    st.compacting = true;
    barView.compactBtn.disabled = true;
    render();
    try {
      await api.post('/api/compact', { sessionId: sid });
      showNote(i18n.t().compactSent, 4000, 'success');
      if (isFn(onBurstRequested)) onBurstRequested();
      void refreshSnapshot();
    } catch (err) {
      showNote(
        err?.code === 'COMPACTION_IN_PROGRESS' ? i18n.t().compactInProgress : i18n.t().compactFail,
        4000,
        'error',
      );
    } finally {
      st.compacting = false;
      render();
    }
  }

  async function finishSettingsMutation({ resetModalDefault = false } = {}) {
    st.popupDraft.dirty = false;
    st.popupDraft.syncedKey = '';
    if (resetModalDefault) st.modalDraft.defaultDirty = false;
    await refreshSnapshot({ waitForFresh: true });
    syncPopupLimitDraft(true);
    if (resetModalDefault) syncModalDefaultDraft(true);
  }

  async function handleApplyLimit() {
    const tr = i18n.t();
    const parsedLimit = parseStrictLimitInput(st.popupDraft.customLimit, { allowBlank: true });
    if (!parsedLimit.ok) {
      setPopupFeedback(tr.invalidLimit, true);
      return;
    }
    const limitVal = parsedLimit.value;
    const scope = st.popupDraft.scope === 'default' ? 'default' : 'session';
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
      if (isFn(onSettingsChanged)) onSettingsChanged(updated);
      await finishSettingsMutation();
      const hostMax = st.snapshot?.maxContextTokens || 0;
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
      if (isFn(onSettingsChanged)) onSettingsChanged(updated);
      await finishSettingsMutation({ resetModalDefault: true });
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
      if (isFn(onSettingsChanged)) onSettingsChanged(updated);
      await finishSettingsMutation();
      if (limitVal !== null) {
        st.modalDraft.modelNameInput = '';
        st.modalDraft.modelLimitInput = '';
        st.modalDraft.modelPreset = '';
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
      if (isFn(onSettingsChanged)) onSettingsChanged(updated);
      await finishSettingsMutation();
      setModalFeedback(tr.applied, false);
    } catch (err) {
      setModalFeedback(err?.message || 'Error', true);
    }
  }

  async function handleToggleAutoCompact(nextValue) {
    const prev = sh.autoCompactEnabled;
    const next = typeof nextValue === 'boolean' ? nextValue : !prev;
    sh.autoCompactEnabled = next;
    render();
    try {
      const updated = await api.post('/api/settings/update', { autoCompact: next });
      if (isFn(onSettingsChanged)) onSettingsChanged(updated);
      setSettingsFeedback(i18n.t().applied, false);
    } catch (err) {
      sh.autoCompactEnabled = prev;
      render();
      setSettingsFeedback(err?.message || 'Error', true);
    }
  }

  async function handleSetAutoCompactWhileRunning(nextMode) {
    const prev = sh.autoCompactWhileRunning === 'defer' ? 'defer' : 'resume';
    const next = nextMode === 'defer' ? 'defer' : 'resume';
    if (next === prev) return;
    sh.autoCompactWhileRunning = next;
    render();
    try {
      const updated = await api.post('/api/settings/update', { autoCompactWhileRunning: next });
      if (st.snapshot && typeof st.snapshot === 'object') {
        st.snapshot.autoCompactWhileRunning = next;
      }
      if (isFn(onSettingsChanged)) onSettingsChanged(updated);
      setSettingsFeedback(i18n.t().applied, false);
    } catch (err) {
      sh.autoCompactWhileRunning = prev;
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

  if (isFn(hp?.onUpdateStatusChange)) {
    try {
      const unsub = hp.onUpdateStatusChange((nextStatus) => {
        if (!st.disposed) {
          applyUpdateStatusPayload(nextStatus);
        }
      });
      if (isFn(unsub)) {
        st.updateStatusUnsub = unsub;
      }
    } catch {}
  }

  function setTargetView(viewEl, composerEl = undefined) {
    const nextView = viewEl || null;
    const prevView = st.viewEl;
    const prevComposer = st.composerEl;
    st.viewEl = nextView;
    if (composerEl !== undefined) {
      st.composerEl = composerEl || null;
    } else if (!nextView) {
      st.composerEl = null;
    }
    const nextSid = getSessionId();
    const nextModel = readComposerModelName();
    const modelChanged = nextModel !== st.lastComposerModel;
    st.lastComposerModel = nextModel;
    if (prevView === nextView && prevComposer === st.composerEl && nextSid === st.lastSessionId && !modelChanged) return;
    void refreshSnapshot();
  }

  function resetConnectionState() {
    if (st.abortCtrl) {
      try {
        st.abortCtrl.abort();
      } catch {}
      st.abortCtrl = null;
    }
    st.snapshot = null;
    st.consecutiveSnapshotFailures = 0;
    st.lastConnectionError = null;
    st.notifiedRemoteDisconnect = false;
    sh.quotaState = null;
    render();
  }

  function destroy() {
    if (st.disposed) return;
    st.disposed = true;
    if (st.noteTimer) cancelTimeout(st.noteTimer);
    if (st.popupFeedbackTimer) cancelTimeout(st.popupFeedbackTimer);
    if (st.modalFeedbackTimer) cancelTimeout(st.modalFeedbackTimer);
    if (st.settingsFeedbackTimer) cancelTimeout(st.settingsFeedbackTimer);
    if (isFn(st.updateStatusUnsub)) {
      try {
        st.updateStatusUnsub();
      } catch {}
      st.updateStatusUnsub = null;
    }
    if (st.abortCtrl) st.abortCtrl.abort();
    closeGlobalModal();
    closeContextPopup();
    if (st.settingsPageView) {
      try {
        st.settingsPageView.dispose();
      } catch {}
      st.settingsPageView = null;
    }
    st.settingsPageOverlayHandle = null;
    if (st.settingsPageHandle && isFn(st.settingsPageHandle.dispose)) {
      try {
        st.settingsPageHandle.dispose();
      } catch {}
    }
    st.settingsPageHandle = null;
    st.settingsPageOpen = false;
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
    openHostBridgeDialog: handleOpenHostBridgeDialog,
    copySummary: handleCopySummary,
    exportSettings: handleExportSettings,
    importSettings: handleImportSettings,
    triggerCompact: handleCompact,
    checkUpdates: handleCheckUpdates,
    requestUpdate: handleRequestUpdate,
    destroy,
  });
}
