import { createHostBridgeClient } from './bridge/host-bridge.mjs';
import { UI_LOCALE, formatResetTime, formatTokenCount, getStrings } from './i18n.mjs';

const NORMAL_POLL_MS = 3_000;
const BURST_POLL_MS = 1_000;
const QUOTA_POLL_MS = 15_000;
const MAX_BURST_MS = 30_000;
const PRESETS = [32_000, 64_000, 128_000, 200_000, 256_000, 384_000, 512_000, 980_000];

/**
 * Pure controller factory so UI logic can be tested both in a browser and in Node unit/DOM tests.
 * Uses only textContent and explicit DOM element creation.
 * Strict per-channel epoch + AbortController cancellation.
 *
 * @param {{
 *   doc?: Document,
 *   win?: Window,
 *   bridge?: ReturnType<typeof createHostBridgeClient>,
 * }} [deps={}]
 * @returns {{
 *   state: Record<string, unknown>,
 *   start: () => Promise<void>,
 *   dispose: () => void,
 *   refreshSessions: () => Promise<void>,
 *   refreshSnapshot: (sessionId: string) => Promise<void>,
 *   refreshQuota: () => Promise<void>,
 * }}
 */
export function createStatusbarApp({
  doc = globalThis.document,
  win = globalThis.window,
  bridge = createHostBridgeClient(globalThis),
} = {}) {
  const el = {
    panelTitle: doc.getElementById('panel-title'),
    connBadge: doc.getElementById('conn-badge'),
    btnLocale: doc.getElementById('btn-locale'),
    lblSession: doc.getElementById('lbl-session'),
    sessionModeBadge: doc.getElementById('session-mode-badge'),
    sessionSelect: doc.getElementById('session-select'),
    lblContext: doc.getElementById('lbl-context'),
    contextPct: doc.getElementById('context-pct'),
    contextProgress: doc.getElementById('context-progress'),
    contextProgressFill: doc.getElementById('context-progress-fill'),
    contextTokens: doc.getElementById('context-tokens'),
    contextLimitTag: doc.getElementById('context-limit-tag'),
    softLimitBanner: doc.getElementById('soft-limit-banner'),
    softLimitBannerText: doc.getElementById('soft-limit-banner-text'),
    btnCompact: doc.getElementById('btn-compact'),
    btnContextDetail: doc.getElementById('btn-context-detail'),
    compactStatus: doc.getElementById('compact-status'),
    contextDetailPanel: doc.getElementById('context-detail-panel'),
    lblDetailTitle: doc.getElementById('lbl-detail-title'),
    detailSteps: doc.getElementById('detail-steps'),
    detailModel: doc.getElementById('detail-model'),
    breakdownList: doc.getElementById('breakdown-list'),
    lblCustomLimit: doc.getElementById('lbl-custom-limit'),
    limitScopeSelect: doc.getElementById('limit-scope-select'),
    limitPresetSelect: doc.getElementById('limit-preset-select'),
    limitCustomInput: doc.getElementById('limit-custom-input'),
    btnApplyLimit: doc.getElementById('btn-apply-limit'),
    limitFeedback: doc.getElementById('limit-feedback'),
    lblCache: doc.getElementById('lbl-cache'),
    cachePct: doc.getElementById('cache-pct'),
    cacheDetail: doc.getElementById('cache-detail'),
    lblQuota: doc.getElementById('lbl-quota'),
    quotaStaleBadge: doc.getElementById('quota-stale-badge'),
    quotaGroups: doc.getElementById('quota-groups'),
    secSession: doc.getElementById('sec-session'),
    secContext: doc.getElementById('sec-context'),
    secLimit: doc.getElementById('sec-limit'),
    secCache: doc.getElementById('sec-cache'),
    secQuota: doc.getElementById('sec-quota'),
  };

  const UI_ENUMS = Object.freeze({
    SELECTION_MODE: Object.freeze({ AUTO: 'auto', MANUAL: 'manual' }),
    COMPACTION_STATUS: Object.freeze({ IDLE: 'idle', COMPACTING: 'compacting', COMPLETED: 'completed', FAILED: 'failed' }),
    LIMIT_SOURCE: Object.freeze({ SESSION: 'session', MODEL: 'model', DEFAULT: 'default', HOST: 'host' }),
    THRESHOLD_LEVEL: Object.freeze({ NORMAL: 'normal', WARNING: 'warning', CRITICAL: 'critical', EXCEEDED: 'exceeded', UNKNOWN: 'unknown' }),
    ERROR_CODE: Object.freeze({ COMPACTION_IN_PROGRESS: 'COMPACTION_IN_PROGRESS' }),
    ERROR_NAME: Object.freeze({ ABORT: 'AbortError' }),
  });

  function clampPercent(raw) {
    if (typeof raw !== 'number' || !Number.isFinite(raw)) return null;
    return Math.max(0, Math.min(100, raw));
  }

  function warnUi(scope, err) {
    if (win && win.console && typeof win.console.warn === 'function') {
      win.console.warn(`[statusbar-ui] ${scope}:`, err?.message || String(err));
    }
  }

  const state = {
    locale: UI_LOCALE.EN,
    selectionMode: UI_ENUMS.SELECTION_MODE.AUTO,
    selectedSessionId: null,
    sessions: [],
    snapshot: null,
    defaultCustomLimit: null,
    quota: null,
    detailExpanded: false,
    burstUntil: 0,
    sawRunningDuringBurst: false,
    connected: false,
    disposed: false,
  };

  // Per-channel epochs & AbortControllers for strict cross-session isolation
  let sessionListEpoch = 0;
  let snapshotEpoch = 0;
  let quotaEpoch = 0;
  let localeUpdateEpoch = 0;
  let activeLocaleUpdates = 0;
  let isSwitchingLocale = false;
  let isApplyingLimit = false;
  const compactingRequestSessionIds = new Set();
  let limitImeComposing = false;
  let limitImeLastEndAt = 0;
  let snapshotController = null;
  let pollTimer = null;
  let quotaTimer = null;
  let lastSessionOptionsKey = '';
  const listenerController = new AbortController();

  function setTextIfChanged(node, text) {
    if (node && node.textContent !== text) {
      node.textContent = text;
    }
  }

  function setLimitValidationError(message) {
    setTextIfChanged(el.limitFeedback, message);
    el.limitFeedback.classList.remove('hidden');
    el.limitCustomInput?.setAttribute('aria-invalid', 'true');
    el.limitCustomInput?.setAttribute('aria-describedby', 'limit-feedback');
  }

  function clearLimitValidationError() {
    el.limitCustomInput?.removeAttribute?.('aria-invalid');
    el.limitCustomInput?.removeAttribute?.('aria-describedby');
  }

  function clearTransientFeedback() {
    setTextIfChanged(el.compactStatus, '');
    el.compactStatus.classList.add('hidden');
    setTextIfChanged(el.limitFeedback, '');
    el.limitFeedback.classList.add('hidden');
    clearLimitValidationError();
  }

  function syncLimitInputs(snap) {
    // Sync limit preset/input strictly to the active scope (never leak model limit into session input)
    const scope = el.limitScopeSelect?.value === UI_ENUMS.LIMIT_SOURCE.DEFAULT ? UI_ENUMS.LIMIT_SOURCE.DEFAULT : UI_ENUMS.LIMIT_SOURCE.SESSION;
    const rawLimit =
      scope === UI_ENUMS.LIMIT_SOURCE.DEFAULT
        ? state.defaultCustomLimit
        : snap && snap.limitSource === UI_ENUMS.LIMIT_SOURCE.SESSION && typeof snap.customLimit === 'number'
          ? snap.customLimit
          : null;
    const val = typeof rawLimit === 'number' ? String(rawLimit) : '';
    if (el.limitCustomInput) el.limitCustomInput.value = val;
    if (el.limitPresetSelect) {
      el.limitPresetSelect.value = typeof rawLimit === 'number' && PRESETS.includes(rawLimit) ? val : '';
    }
  }

  function clearChildren(node) {
    if (!node) return;
    while (node.firstChild) {
      node.removeChild(node.firstChild);
    }
  }

  function renderPresetOptions() {
    const t = getStrings(state.locale);
    const prevValue = el.limitPresetSelect.value;
    clearChildren(el.limitPresetSelect);

    const hostOpt = doc.createElement('option');
    hostOpt.value = '';
    hostOpt.textContent = t.presetHostDefault;
    el.limitPresetSelect.appendChild(hostOpt);

    for (const preset of PRESETS) {
      const opt = doc.createElement('option');
      opt.value = String(preset);
      opt.textContent = `${Math.round(preset / 1000)}K`;
      el.limitPresetSelect.appendChild(opt);
    }
    el.limitPresetSelect.value = prevValue;
  }

  function applyLocaleStrings() {
    const t = getStrings(state.locale);
    doc.documentElement.lang = state.locale;
    setTextIfChanged(el.panelTitle, t.title);
    setTextIfChanged(el.btnLocale, t.toggleLocaleLabel);
    setTextIfChanged(el.lblSession, t.session);
    setTextIfChanged(
      el.sessionModeBadge,
      state.selectionMode === UI_ENUMS.SELECTION_MODE.MANUAL ? t.modeManual : t.modeAuto,
    );
    setTextIfChanged(el.lblContext, t.contextWindow);
    el.contextProgress?.setAttribute('aria-label', t.ariaContext);
    el.secSession?.setAttribute('aria-label', t.ariaSession);
    el.secContext?.setAttribute('aria-label', t.ariaContext);
    el.contextDetailPanel?.setAttribute('aria-label', t.ariaBreakdown);
    el.secLimit?.setAttribute('aria-label', t.ariaCustomLimit);
    el.limitScopeSelect?.setAttribute('aria-label', t.ariaLimitScope);
    el.limitCustomInput?.setAttribute('aria-label', t.ariaCustomLimit);
    el.secCache?.setAttribute('aria-label', t.ariaCache);
    el.secQuota?.setAttribute('aria-label', t.ariaQuota);
    setTextIfChanged(el.softLimitBannerText, t.softLimitExceeded);
    setTextIfChanged(el.btnContextDetail, t.contextBtn);
    setTextIfChanged(el.lblDetailTitle, t.tokenBreakdown);
    setTextIfChanged(el.lblCustomLimit, t.customLimit);
    setTextIfChanged(el.btnApplyLimit, t.applyBtn);
    setTextIfChanged(el.lblCache, t.cacheHit);
    setTextIfChanged(el.lblQuota, t.quotaTitle);
    setTextIfChanged(el.quotaStaleBadge, t.quotaStale);

    if (el.limitScopeSelect && el.limitScopeSelect.options.length >= 2) {
      el.limitScopeSelect.options[0].textContent = t.scopeSession;
      el.limitScopeSelect.options[1].textContent = t.scopeDefault;
    }

    renderPresetOptions();
    renderSessionSelect();
    renderConnectionBadge();
    renderSnapshot();
    renderQuota();
  }

  function renderConnectionBadge() {
    const t = getStrings(state.locale);
    if (state.connected) {
      setTextIfChanged(el.connBadge, t.connected);
      el.connBadge.className = 'badge badge-ok';
    } else {
      setTextIfChanged(el.connBadge, t.offline);
      el.connBadge.className = 'badge badge-muted';
    }
  }

  function renderSessionSelect() {
    const t = getStrings(state.locale);
    // Avoid destroying/recreating <option> nodes on every 3s poll when session list is unchanged
    const nextKey =
      state.sessions.length === 0
        ? `__empty__:${state.locale}`
        : state.sessions.map((s) => `${s.sessionId}\0${s.title || ''}`).join('\n');

    if (nextKey !== lastSessionOptionsKey) {
      lastSessionOptionsKey = nextKey;
      clearChildren(el.sessionSelect);

      if (state.sessions.length === 0) {
        const emptyOpt = doc.createElement('option');
        emptyOpt.value = '';
        emptyOpt.textContent = t.noSessions;
        el.sessionSelect.appendChild(emptyOpt);
        el.sessionSelect.disabled = true;
        // Keep sessionModeBadge synchronized even when session list is empty
        setTextIfChanged(
          el.sessionModeBadge,
          state.selectionMode === UI_ENUMS.SELECTION_MODE.MANUAL ? t.modeManual : t.modeAuto,
        );
        return;
      }

      el.sessionSelect.disabled = false;
      for (const s of state.sessions) {
        const opt = doc.createElement('option');
        opt.value = s.sessionId;
        const shortId = s.sessionId.slice(0, 8);
        opt.textContent = s.title ? `${s.title} (${shortId})` : shortId;
        el.sessionSelect.appendChild(opt);
      }
    }

    if (state.selectedSessionId && el.sessionSelect.value !== state.selectedSessionId) {
      el.sessionSelect.value = state.selectedSessionId;
    }
    setTextIfChanged(
      el.sessionModeBadge,
      state.selectionMode === UI_ENUMS.SELECTION_MODE.MANUAL ? t.modeManual : t.modeAuto,
    );
  }

  function renderSnapshot() {
    const t = getStrings(state.locale);
    const snap = state.snapshot;

    if (!snap) {
      setTextIfChanged(el.contextPct, '--%');
      setTextIfChanged(el.contextTokens, '-- / --');
      setTextIfChanged(el.contextLimitTag, t.sourceHost);
      el.contextProgressFill.style.width = '0%';
      el.contextProgressFill.className = 'progress-fill';
      el.contextProgress.setAttribute('aria-valuenow', '0');
      el.softLimitBanner.classList.add('hidden');
      setTextIfChanged(el.btnCompact, t.compactBtn);
      el.btnCompact.disabled = true;
      // Clear stale compactStatus & limitFeedback when snapshot is empty
      clearTransientFeedback();
      setTextIfChanged(el.cachePct, '--%');
      setTextIfChanged(el.cacheDetail, t.cacheUnavailable);
      setTextIfChanged(el.detailModel, t.modelUnavailable);
      setTextIfChanged(el.detailSteps, '--');
      clearChildren(el.breakdownList);
      return;
    }

    el.contextProgress?.setAttribute('aria-label', t.ariaContext);
    const safeUsagePct =
      typeof snap.usagePercent === 'number' && Number.isFinite(snap.usagePercent) && snap.usagePercent >= 0
        ? snap.usagePercent
        : null;
    const pctText = safeUsagePct !== null ? `${safeUsagePct.toFixed(1)}%` : '--%';
    setTextIfChanged(el.contextPct, pctText);

    const usedText = formatTokenCount(snap.usedTokens);
    const limitText = snap.effectiveLimit > 0 ? formatTokenCount(snap.effectiveLimit) : '--';
    setTextIfChanged(el.contextTokens, `${usedText} / ${limitText}`);

    const sourceLabel =
      snap.limitSource === UI_ENUMS.LIMIT_SOURCE.SESSION
        ? t.sourceSession
        : snap.limitSource === UI_ENUMS.LIMIT_SOURCE.MODEL
          ? t.sourceModel
          : snap.limitSource === UI_ENUMS.LIMIT_SOURCE.DEFAULT
            ? t.sourceDefault
            : t.sourceHost;
    setTextIfChanged(el.contextLimitTag, sourceLabel);

    const clampedPct = safeUsagePct !== null ? Math.min(100, safeUsagePct) : 0;
    el.contextProgressFill.style.width = `${clampedPct}%`;
    el.contextProgressFill.className = `progress-fill level-${snap.thresholdLevel || UI_ENUMS.THRESHOLD_LEVEL.NORMAL}`;
    el.contextProgress.setAttribute('aria-valuenow', String(Math.round(clampedPct)));

    if (snap.exceededSoftLimit) {
      el.softLimitBanner.classList.remove('hidden');
    } else {
      el.softLimitBanner.classList.add('hidden');
    }

    const isCompacting = Boolean(
      snap.compaction?.inProgress ||
        (state.selectedSessionId !== null && compactingRequestSessionIds.has(state.selectedSessionId)),
    );
    setTextIfChanged(el.btnCompact, isCompacting ? t.compactingBtn : t.compactBtn);
    el.btnCompact.disabled = isCompacting || !state.selectedSessionId;

    if (snap.compaction?.status === UI_ENUMS.COMPACTION_STATUS.COMPLETED) {
      setTextIfChanged(el.compactStatus, t.compactCompleted);
      el.compactStatus.classList.remove('hidden');
    } else if (snap.compaction?.status === UI_ENUMS.COMPACTION_STATUS.FAILED && !isCompacting) {
      setTextIfChanged(el.compactStatus, t.compactFailed);
      el.compactStatus.classList.remove('hidden');
    } else if (isCompacting) {
      setTextIfChanged(el.compactStatus, t.compactAccepted);
      el.compactStatus.classList.remove('hidden');
    } else if (!isCompacting && snap.compaction?.status === UI_ENUMS.COMPACTION_STATUS.IDLE) {
      // Clear stale compact status when session is idle
      setTextIfChanged(el.compactStatus, '');
      el.compactStatus.classList.add('hidden');
    }

    // Prompt cache hit
    const safeCachePct = clampPercent(snap.cacheHitPercent);
    if (safeCachePct !== null) {
      setTextIfChanged(el.cachePct, `${safeCachePct.toFixed(1)}%`);
      setTextIfChanged(
        el.cacheDetail,
        `cache: ${formatTokenCount(snap.cacheReadTokens)} / input: ${formatTokenCount(snap.inputTokens)}`,
      );
    } else {
      setTextIfChanged(el.cachePct, '--%');
      setTextIfChanged(el.cacheDetail, t.cacheUnavailable);
    }

    // Detail panel
    setTextIfChanged(el.detailModel, snap.modelName ? snap.modelName : t.modelUnavailable);
    setTextIfChanged(
      el.detailSteps,
      typeof snap.stepCount === 'number' && Number.isFinite(snap.stepCount) && snap.stepCount >= 0
        ? `${Math.floor(snap.stepCount)} ${t.stepsLabel}`
        : '--',
    );

    clearChildren(el.breakdownList);
    if (Array.isArray(snap.tokenBreakdown) && snap.tokenBreakdown.length > 0) {
      for (const item of snap.tokenBreakdown) {
        const li = doc.createElement('li');
        li.className = 'breakdown-item';
        const nameSpan = doc.createElement('span');
        nameSpan.textContent = item.label;
        const valSpan = doc.createElement('span');
        valSpan.className = 'muted';
        valSpan.textContent = formatTokenCount(item.tokens);
        li.appendChild(nameSpan);
        li.appendChild(valSpan);
        el.breakdownList.appendChild(li);
      }
    } else {
      const li = doc.createElement('li');
      li.className = 'muted';
      li.textContent = t.noBreakdown;
      el.breakdownList.appendChild(li);
    }
  }

  function renderQuota() {
    const t = getStrings(state.locale);
    const quota = state.quota;
    clearChildren(el.quotaGroups);

    if (!quota || !quota.available || !Array.isArray(quota.groups) || quota.groups.length === 0) {
      el.quotaStaleBadge.classList.add('hidden');
      const empty = doc.createElement('div');
      empty.className = 'muted';
      empty.textContent = t.quotaUnavailable;
      el.quotaGroups.appendChild(empty);
      return;
    }

    if (quota.stale) {
      el.quotaStaleBadge.classList.remove('hidden');
    } else {
      el.quotaStaleBadge.classList.add('hidden');
    }

    for (const group of quota.groups) {
      const groupDiv = doc.createElement('div');
      groupDiv.className = 'quota-group';

      const titleDiv = doc.createElement('div');
      titleDiv.className = 'quota-group-title';
      titleDiv.textContent = group.label;
      groupDiv.appendChild(titleDiv);

      for (const bucket of group.buckets || []) {
        const row = doc.createElement('div');
        row.className = 'quota-bucket-row';

        const left = doc.createElement('span');
        const safeQuotaPct = clampPercent(bucket.remainingPercent);
        const pct = safeQuotaPct !== null ? `${safeQuotaPct.toFixed(0)}%` : '--%';
        left.textContent = `${bucket.window}: ${pct}`;

        const right = doc.createElement('span');
        right.className = 'muted';
        right.textContent = `${t.resetPrefix} ${formatResetTime(bucket.resetTime)}`;

        row.appendChild(left);
        row.appendChild(right);
        groupDiv.appendChild(row);
      }

      el.quotaGroups.appendChild(groupDiv);
    }
  }

  async function refreshSnapshot(sessionId) {
    if (!sessionId || state.disposed) return;

    const myEpoch = ++snapshotEpoch;
    const myLocaleEpoch = localeUpdateEpoch;
    if (snapshotController) {
      snapshotController.abort();
    }
    snapshotController = new AbortController();

    try {
      const snap = await bridge.getSessionSnapshot(sessionId, snapshotController.signal);
      if (state.disposed || myEpoch !== snapshotEpoch || state.selectedSessionId !== sessionId) {
        return;
      }
      if (snap.sessionId !== sessionId) {
        return;
      }
      state.connected = true;
      const isNewSessionLoad = !state.snapshot || state.snapshot.sessionId !== snap.sessionId;
      state.snapshot = snap;
      if (isNewSessionLoad) {
        syncLimitInputs(snap);
      }
      if (
        snap.locale &&
        snap.locale !== state.locale &&
        activeLocaleUpdates === 0 &&
        myLocaleEpoch === localeUpdateEpoch
      ) {
        state.locale = snap.locale;
        applyLocaleStrings();
      } else {
        renderConnectionBadge();
        renderSnapshot();
      }

      // Burst polling completion state machine (sawRunning)
      if (state.burstUntil > Date.now()) {
        if (snap.compaction?.inProgress) {
          state.sawRunningDuringBurst = true;
        } else if (state.sawRunningDuringBurst || snap.compaction?.status === UI_ENUMS.COMPACTION_STATUS.COMPLETED) {
          state.burstUntil = 0;
          state.sawRunningDuringBurst = false;
        }
      }
    } catch (err) {
      if (err?.name === UI_ENUMS.ERROR_NAME.ABORT || state.disposed || myEpoch !== snapshotEpoch) {
        return;
      }
      state.connected = false;
      renderConnectionBadge();
    }
  }

  async function refreshSessions() {
    if (state.disposed) return;
    const myEpoch = ++sessionListEpoch;
    try {
      const resp = await bridge.listSessions();
      if (state.disposed || myEpoch !== sessionListEpoch) return;
      state.connected = true;
      state.sessions = Array.isArray(resp?.sessions) ? resp.sessions : [];

      if (state.sessions.length === 0) {
        state.selectedSessionId = null;
        state.snapshot = null;
        clearTransientFeedback();
      } else if (state.selectionMode === UI_ENUMS.SELECTION_MODE.AUTO) {
        const newestId = state.sessions[0].sessionId;
        if (state.selectedSessionId !== newestId) {
          state.selectedSessionId = newestId;
          state.snapshot = null;
          clearTransientFeedback();
        }
      } else {
        const stillExists = state.sessions.some((s) => s.sessionId === state.selectedSessionId);
        if (!stillExists) {
          state.selectionMode = UI_ENUMS.SELECTION_MODE.AUTO;
          state.selectedSessionId = state.sessions[0].sessionId;
          state.snapshot = null;
          clearTransientFeedback();
        }
      }

      renderConnectionBadge();
      renderSessionSelect();
      if (state.selectedSessionId) {
        await refreshSnapshot(state.selectedSessionId);
      } else {
        renderSnapshot();
      }
    } catch (err) {
      if (state.disposed || myEpoch !== sessionListEpoch) return;
      warnUi('refreshSessions', err);
      state.connected = false;
      renderConnectionBadge();
    }
  }

  async function refreshQuota() {
    if (state.disposed) return;
    const myEpoch = ++quotaEpoch;
    try {
      const resp = await bridge.getQuotaSummary();
      if (state.disposed || myEpoch !== quotaEpoch) return;
      state.quota = resp;
      renderQuota();
    } catch (err) {
      warnUi('refreshQuota', err);
    }
  }

  function scheduleNextPoll() {
    if (state.disposed) return;
    clearTimeout(pollTimer);
    if (doc.hidden) return;
    const delay = state.burstUntil > Date.now() ? BURST_POLL_MS : NORMAL_POLL_MS;
    pollTimer = setTimeout(async () => {
      await refreshSessions();
      scheduleNextPoll();
    }, delay);
  }

  function startQuotaTimer() {
    clearInterval(quotaTimer);
    if (state.disposed || doc.hidden) return;
    quotaTimer = setInterval(() => {
      void refreshQuota();
    }, QUOTA_POLL_MS);
  }

  function bindEvents() {
    const sig = listenerController.signal;

    el.sessionSelect.addEventListener(
      'change',
      async () => {
        const nextId = el.sessionSelect.value;
        if (!nextId) return;
        state.selectionMode = UI_ENUMS.SELECTION_MODE.MANUAL;
        state.selectedSessionId = nextId;
        state.snapshot = null;
        // Clear previous session's transient feedback & limit inputs immediately on switch
        clearTransientFeedback();
        syncLimitInputs(null);
        renderSessionSelect();
        renderSnapshot();
        await refreshSnapshot(nextId);
      },
      { signal: sig },
    );

    el.btnLocale.addEventListener(
      'click',
      async () => {
        if (isSwitchingLocale || state.disposed) return;
        isSwitchingLocale = true;
        el.btnLocale.disabled = true;
        const nextLocale = state.locale === UI_LOCALE.KO ? UI_LOCALE.EN : UI_LOCALE.KO;
        state.locale = nextLocale;
        localeUpdateEpoch += 1;
        activeLocaleUpdates += 1;
        applyLocaleStrings();
        try {
          await bridge.updateSettings({ locale: nextLocale });
        } catch (err) {
          warnUi('updateLocale', err);
        } finally {
          activeLocaleUpdates = Math.max(0, activeLocaleUpdates - 1);
          isSwitchingLocale = false;
          if (!state.disposed) {
            el.btnLocale.disabled = false;
          }
        }
      },
      { signal: sig },
    );

    el.btnContextDetail.addEventListener(
      'click',
      () => {
        state.detailExpanded = !state.detailExpanded;
        el.btnContextDetail.setAttribute('aria-expanded', String(state.detailExpanded));
        el.contextDetailPanel.classList.toggle('hidden', !state.detailExpanded);
      },
      { signal: sig },
    );

    if (el.limitScopeSelect) {
      el.limitScopeSelect.addEventListener(
        'change',
        () => {
          syncLimitInputs(state.snapshot);
        },
        { signal: sig },
      );
    }

    el.limitPresetSelect.addEventListener(
      'change',
      () => {
        el.limitCustomInput.value = el.limitPresetSelect.value;
      },
      { signal: sig },
    );

    el.limitCustomInput.addEventListener(
      'input',
      () => {
        // Keep preset dropdown synchronized when user types custom value
        clearLimitValidationError();
        const cleaned = el.limitCustomInput.value.replace(/[\s,]/g, '').trim();
        const parsed = cleaned ? Number(cleaned) : Number.NaN;
        el.limitPresetSelect.value = PRESETS.includes(parsed) ? String(parsed) : '';
      },
      { signal: sig },
    );

    el.limitCustomInput.addEventListener(
      'compositionstart',
      () => {
        limitImeComposing = true;
      },
      { signal: sig },
    );

    el.limitCustomInput.addEventListener(
      'compositionend',
      () => {
        limitImeComposing = false;
        limitImeLastEndAt = Date.now();
      },
      { signal: sig },
    );

    el.limitCustomInput.addEventListener(
      'blur',
      () => {
        limitImeComposing = false;
        limitImeLastEndAt = 0;
      },
      { signal: sig },
    );

    el.limitCustomInput.addEventListener(
      'keydown',
      (ev) => {
        if (!ev || ev.key !== 'Enter') return;
        if (ev.isComposing || ev.keyCode === 229 || limitImeComposing) return;
        if (Date.now() - limitImeLastEndAt < 50) return;
        ev.preventDefault?.();
        el.btnApplyLimit.click();
      },
      { signal: sig },
    );

    el.btnApplyLimit.addEventListener(
      'click',
      async () => {
        if (isApplyingLimit || state.disposed) return;
        const targetSessionId = state.selectedSessionId;
        const t = getStrings(state.locale);
        if (el.limitCustomInput?.validity?.badInput) {
          setLimitValidationError(t.limitInvalid);
          return;
        }
        const rawStr = el.limitCustomInput.value.trim();
        let limit = null;
        if (rawStr !== '') {
          const normalizedStr = rawStr.replace(/[\s,]/g, '');
          const parsed = /^\d+$/.test(normalizedStr) ? Number(normalizedStr) : Number.NaN;
          if (!Number.isSafeInteger(parsed) || parsed < 32_000 || parsed > 980_000) {
            setLimitValidationError(t.limitInvalid);
            return;
          }
          limit = parsed;
        }
        clearLimitValidationError();

        const scope = el.limitScopeSelect.value;
        const patch =
          scope === UI_ENUMS.LIMIT_SOURCE.DEFAULT
            ? { defaultCustomLimit: limit }
            : targetSessionId
              ? { sessionLimit: { sessionId: targetSessionId, limit } }
              : { defaultCustomLimit: limit };

        isApplyingLimit = true;
        el.btnApplyLimit.disabled = true;
        try {
          const updatedSettings = await bridge.updateSettings(patch);
          if (
            updatedSettings &&
            (updatedSettings.defaultCustomLimit === null ||
              typeof updatedSettings.defaultCustomLimit === 'number')
          ) {
            state.defaultCustomLimit = updatedSettings.defaultCustomLimit;
          } else if (scope === UI_ENUMS.LIMIT_SOURCE.DEFAULT) {
            state.defaultCustomLimit = limit;
          }
          // Guard against session switch during async settings update
          if (state.disposed || (scope !== UI_ENUMS.LIMIT_SOURCE.DEFAULT && state.selectedSessionId !== targetSessionId)) {
            return;
          }
          setTextIfChanged(el.limitFeedback, getStrings(state.locale).limitSaved);
          el.limitFeedback.classList.remove('hidden');
          if (state.selectedSessionId) {
            await refreshSnapshot(state.selectedSessionId);
          }
          if (state.disposed || (scope !== UI_ENUMS.LIMIT_SOURCE.DEFAULT && state.selectedSessionId !== targetSessionId)) {
            return;
          }
          syncLimitInputs(state.snapshot);
        } catch (err) {
          // Guard against session switch & show backend save error (NOT integer validation error)
          if (state.disposed || (scope !== UI_ENUMS.LIMIT_SOURCE.DEFAULT && state.selectedSessionId !== targetSessionId)) {
            return;
          }
          warnUi('saveLimit', err);
          setTextIfChanged(el.limitFeedback, getStrings(state.locale).limitSaveFailed);
          el.limitFeedback.classList.remove('hidden');
        } finally {
          isApplyingLimit = false;
          if (!state.disposed) {
            el.btnApplyLimit.disabled = false;
          }
        }
      },
      { signal: sig },
    );

    el.btnCompact.addEventListener(
      'click',
      async () => {
        const targetSessionId = state.selectedSessionId;
        if (!targetSessionId || compactingRequestSessionIds.has(targetSessionId) || state.disposed) return;
        const t = getStrings(state.locale);
        compactingRequestSessionIds.add(targetSessionId);
        el.btnCompact.disabled = true;
        setTextIfChanged(el.btnCompact, t.compactingBtn);
        setTextIfChanged(el.compactStatus, t.compactAccepted);
        el.compactStatus.classList.remove('hidden');

        try {
          await bridge.requestCompaction(targetSessionId);
          // Guard against session switch during async compaction request
          if (state.disposed || state.selectedSessionId !== targetSessionId) return;
          state.burstUntil = Date.now() + MAX_BURST_MS;
          state.sawRunningDuringBurst = false;
          scheduleNextPoll();
          await refreshSnapshot(targetSessionId);
        } catch (err) {
          // Guard against session switch on async failure so target session error never contaminates another session
          if (state.disposed || state.selectedSessionId !== targetSessionId) return;
          const msg = err?.code === UI_ENUMS.ERROR_CODE.COMPACTION_IN_PROGRESS ? t.compactInProgress : t.compactFailed;
          setTextIfChanged(el.compactStatus, msg);
          el.compactStatus.classList.remove('hidden');
          el.btnCompact.disabled = false;
          setTextIfChanged(el.btnCompact, t.compactBtn);
        } finally {
          compactingRequestSessionIds.delete(targetSessionId);
          if (!state.disposed && state.snapshot && state.selectedSessionId === targetSessionId) {
            const stillCompacting = Boolean(state.snapshot.compaction?.inProgress);
            el.btnCompact.disabled = stillCompacting || !state.selectedSessionId;
            setTextIfChanged(el.btnCompact, stillCompacting ? getStrings(state.locale).compactingBtn : getStrings(state.locale).compactBtn);
          }
        }
      },
      { signal: sig },
    );

    doc.addEventListener(
      'visibilitychange',
      () => {
        if (doc.hidden) {
          clearTimeout(pollTimer);
          clearInterval(quotaTimer);
        } else {
          void refreshSessions().then(() => scheduleNextPoll());
          void refreshQuota();
          startQuotaTimer();
        }
      },
      { signal: sig },
    );

    if (win && typeof win.addEventListener === 'function') {
      win.addEventListener('pagehide', dispose, { signal: sig });
      win.addEventListener('beforeunload', dispose, { signal: sig });
    }
  }

  function dispose() {
    if (state.disposed) return;
    state.disposed = true;
    limitImeComposing = false;
    limitImeLastEndAt = 0;
    compactingRequestSessionIds.clear();
    clearTimeout(pollTimer);
    clearInterval(quotaTimer);
    if (snapshotController) {
      snapshotController.abort();
      snapshotController = null;
    }
    listenerController.abort();
  }

  async function start() {
    bindEvents();
    applyLocaleStrings();
    try {
      const settings = await bridge.getSettings();
      if (state.disposed) return;
      if (
        settings &&
        (settings.defaultCustomLimit === null || typeof settings.defaultCustomLimit === 'number')
      ) {
        state.defaultCustomLimit = settings.defaultCustomLimit;
      }
      if (settings?.locale) {
        state.locale = settings.locale;
        applyLocaleStrings();
      }
      syncLimitInputs(state.snapshot);
    } catch (err) {
      warnUi('loadSettings', err);
    }
    if (state.disposed) return;
    await Promise.all([refreshSessions(), refreshQuota()]);
    if (state.disposed) return;
    scheduleNextPoll();
    startQuotaTimer();
  }

  return {
    state,
    start,
    dispose,
    refreshSessions,
    refreshSnapshot,
    refreshQuota,
  };
}

// Auto-bootstrap when running inside a real browser document
if (typeof document !== 'undefined' && document.getElementById('app')) {
  const app = createStatusbarApp({ doc: document, win: window });
  void app.start();
}
