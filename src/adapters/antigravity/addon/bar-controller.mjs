import { RENDERER_ENUMS as E } from './enums.mjs';
import { trimSafe } from './ports.mjs';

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
 *
 * @param {{
 *   api: Record<string, unknown>,
 *   i18n: Record<string, unknown>,
 *   addons: Record<string, unknown>,
 *   barView: Record<string, unknown>,
 *   surfaceViews: Record<string, unknown>,
 *   hostPort: Record<string, unknown>,
 *   sharedState: Record<string, unknown>,
 *   isRemoteWeb?: boolean,
 *   getRemoteBridgeState?: (() => Record<string, unknown>) | null,
 *   onSettingsChanged?: (settings: Record<string, unknown>) => void,
 *   onBurstRequested?: () => void,
 *   onRemoteHostDisconnected?: () => void,
 *   onSidecarRequestError?: ((err: unknown) => void) | null,
 *   presets?: number[],
 * }} deps
 * @returns {Record<string, unknown>}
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
  onSidecarRequestError = null,
  presets,
}) {

  const isFn = (v) => typeof v === 'function';
  const fmt = (tpl, vars) => i18n.formatTemplate(tpl, vars);
  const PRESETS =
    Array.isArray(presets) && presets.length > 0
      ? presets
      : [32000, 64000, 128000, 200000, 256000, 384000, 512000, 980000];
  const MIN_LIMIT = 32000;
  const MAX_LIMIT = 980000;

  let viewEl = null;
  let composerEl = null;
  const st = {
    disposed: false,
    lastComposerModel: '',
    themeMode: E.TM.DARK,
    lastSessionId: '',
    snapshot: null,
    epoch: 0,
    abortCtrl: null,
    inFlight: false,
    inFlightPromise: null,
    pendingRefresh: false,
    savingAutoCompact: false,
    savingAutoCompactMode: false,
    lastAddonsKey: '',
    lastAutoErrAt: 0,
    snapFails: 0,
    connErr: null,
    bridgeErr: null,
    notifiedDisc: false,
    updUnsub: null,
  };
  const locks = {
    compacting: false,
    savingLimit: false,
    togglingAddons: new Set(),
    removingAddons: new Set(),
    importingSettings: false,
  };
  const ov = {
    popH: null,
    popV: null,
    popOut: null,
    popTab: E.PT.CONTEXT,
    modH: null,
    modV: null,
    modOut: null,
    setH: null,
    setOv: null,
    setV: null,
    setOpen: false,
    popKey: '',
    modKey: '',
    setKey: '',
  };
  const timers = {
    note: null,
    pop: null,
    mod: null,
    set: null,
  };
  // Controlled form drafts (preserved across live poll updates)
  const popupDraft = {
    scope: E.LS.SESSION,
    preset: '',
    customLimit: '',
    dirty: false,
    syncedKey: '',
    feedback: '',
    feedbackIsErr: false,
  };
  const modalDraft = {
    defaultPreset: '',
    defaultLimitInput: '',
    defaultDirty: false,
    modelNameInput: '',
    modelPreset: '',
    modelLimitInput: '',
    feedback: '',
    feedbackIsErr: false,
  };
  const settingsDraft = {
    feedback: '',
    feedbackIsErr: false,
  };
  const updateState = {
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
  };

  const HOST_APPROVAL_UPDATE_REASONS = new Set([
    E.UE.H,
    E.UE.P,
    E.UE.S,
    E.UE.E,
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
    if (reason === E.UE.R) return tr.updateSummaryRateLimited;
    if (reason === E.UE.G) return tr.updateSummaryUserGesture;
    return null;
  }

  const ownHas = Object.hasOwn;
  const hasOwn = (obj, key) => obj !== null && (typeof obj === 'object' || typeof obj === 'function') && ownHas(obj, key);
  const clampPct = (v) => Math.max(0, Math.min(100, Math.round(v)));
  let settingsMutEpoch = 0;

  const hasUpdatesApi = Boolean(
    hp &&
      ((hasOwn(hp, 'getUpdateStatus') && typeof hp.getUpdateStatus === 'function' ? hp.getUpdateStatus : null) ||
        (hasOwn(hp, 'checkForUpdate') && typeof hp.checkForUpdate === 'function' ? hp.checkForUpdate : null) ||
        (hasOwn(hp, 'requestPluginUpdate') && typeof hp.requestPluginUpdate === 'function' ? hp.requestPluginUpdate : null)),
  );

  function formatSafeErr(err, fallback = E.RE.RF) {
    const sanitizeFn = (hasOwn(hp, 'sanitizeError') && typeof hp.sanitizeError === 'function' ? hp.sanitizeError : null);
    if (sanitizeFn) {
      try {
        const sanitized = sanitizeFn(err, { fallbackCode: fallback });
        const safeSummary = (hasOwn(sanitized, 'safeSummary') ? sanitized.safeSummary : undefined);
        if (typeof safeSummary === 'string' && safeSummary) {
          return safeSummary;
        }
        const safeCode = (hasOwn(sanitized, 'code') ? sanitized.code : undefined);
        if (typeof safeCode === 'string' && safeCode) {
          return safeCode;
        }
      } catch (sanErr) {
        logWarn('sanitizeError', sanErr);
      }
    }
    try {
      const diag = (hasOwn(err, 'diagnostic') ? err.diagnostic : undefined);
      const raw = (hasOwn(diag, 'code') ? diag.code : undefined) || (hasOwn(err, 'code') ? err.code : undefined) || (hasOwn(err, 'reason') ? err.reason : undefined) || '';
      const match = typeof raw === 'string' ? /^([A-Z][A-Z0-9_]{1,63})(?::|$)/.exec(trimSafe(raw)) : null;
      if (match) return match[1];
      const errMsg = (hasOwn(err, 'message') ? err.message : undefined);
      const msgCode = typeof errMsg === 'string' ? trimSafe(errMsg) : '';
      return /^[A-Z][A-Z0-9_]{1,63}$/.test(msgCode) ? msgCode : fallback;
    } catch (readErr) {
      logWarn('formatSafeErr', readErr);
      return fallback;
    }
  }

  function logWarn(scope, err) {
    if (typeof console === 'undefined' || typeof console.warn !== 'function') return;
    let safeDetail = 'ERR_UNKNOWN';
    try {
      if (typeof err === 'string') {
        const trimmed = err.trim();
        safeDetail = /^[A-Z][A-Z0-9_]{1,63}$/.test(trimmed) ? trimmed : 'ERR_UNKNOWN';
      } else if (err && typeof err === 'object') {
        const rawCode = err.code;
        const rawName = err.name;
        if (typeof rawCode === 'string' && /^[A-Z][A-Z0-9_]{1,63}$/.test(rawCode.trim())) {
          safeDetail = rawCode.trim();
        } else if (typeof rawName === 'string' && /^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(rawName.trim())) {
          safeDetail = rawName.trim();
        }
      }
    } catch {
      safeDetail = 'ERR_UNREADABLE';
    }
    try {
      console.warn(`[statusbar] ${scope}:`, safeDetail);
    } catch {
      // Never propagate console logging errors across UI boundaries
    }
  }

  function resolveInitialThemeMode() {
    if (hp && hp.theme) {
      try {
        if (isFn(hp.theme.getMode)) {
          return hp.theme.getMode() === E.TM.LIGHT ? E.TM.LIGHT : E.TM.DARK;
        }
        if (isFn(hp.theme.get)) {
          const snap = hp.theme.get();
          if (snap && snap.mode === E.TM.LIGHT) return E.TM.LIGHT;
        }
      } catch (themeErr) {
        logWarn('theme.getMode', themeErr);
      }
    }
    return E.TM.DARK;
  }
  st.themeMode = resolveInitialThemeMode();

  const scheduleTimeout = (fn, ms) =>
    isFn(hp?.setTimeout) ? hp.setTimeout(() => fn(), ms) : setTimeout(() => fn(), ms);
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
    return code === E.RE.NC || code === E.RE.DP;
  }

  function readBridge() {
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
    const errDisconnected = isRemoteHostDisconnectedCode(st.connErr?.code);
    return {
      connected: Boolean(baseState?.connected) && !errDisconnected,
      baseUrl: typeof baseState?.baseUrl === 'string' ? baseState.baseUrl.trim() : '',
    };
  }

  function isBridgeOn() {
    return readBridge().connected;
  }

  function redactUiText(text) {
    const fallback = i18n.t().redactedFallback || '[REDACTED]';
    try {
      const raw = text ? String(text) : '';
      if (!raw) return '';
      const redactFn = (hasOwn(hp, 'redactText') && typeof hp.redactText === 'function' ? hp.redactText : null);
      if (!redactFn) return raw;
      const out = redactFn(raw);
      if (typeof out !== 'string') {
        logWarn('redactText', 'ERR_REDACT_NON_STRING');
        return fallback;
      }
      return out;
    } catch (redactErr) {
      logWarn('redactText', redactErr);
      return fallback;
    }
  }

  function emitToast(message, variant = E.UV.I, durationMs = 3500, action = null) {
    const safeMsg = redactUiText(message);
    if (!safeMsg || st.disposed) return false;
    if (hp && isFn(hp.showToast)) {
      try {
        const hasAction = Boolean(action && action.label && isFn(action.onClick));
        const payload = hasAction
          ? {
              message: safeMsg,
              variant,
              durationMs,
              action: { label: redactUiText(action.label), onClick: action.onClick },
            }
          : { message: safeMsg, variant, durationMs };
        hp.showToast(payload);
        return true;
      } catch (err) {
        logWarn('showToast', err);
      }
    }
    return false;
  }

  function showNote(text, durationMs = 4000, toastVariant = null) {
    if (st.disposed) return;
    const safeText = redactUiText(text);
    if (timers.note !== null && timers.note !== undefined) {
      cancelTimeout(timers.note);
      timers.note = null;
    }
    if (safeText && toastVariant && emitToast(safeText, toastVariant, durationMs)) {
      barView.setNote('');
      return;
    }
    barView.setNote(safeText);
    if (safeText && durationMs > 0) {
      timers.note = scheduleTimeout(() => {
        timers.note = null;
        if (!st.disposed) barView.setNote('');
      }, durationMs);
    }
  }

  function getFeedbackTimer(kind) {
    if (kind === E.FT.M) return timers.mod;
    if (kind === E.FT.S) return timers.set;
    return timers.pop;
  }

  function setFeedbackTimer(kind, timerId) {
    if (kind === E.FT.M) timers.mod = timerId;
    else if (kind === E.FT.S) timers.set = timerId;
    else timers.pop = timerId;
  }

  function setDraftFeedback(kind, text, isErr = false, action = null) {
    if (st.disposed) return;
    const safeText = redactUiText(text);
    const isModal = kind === E.FT.M;
    const isSettings = kind === E.FT.S;
    const draft = isModal ? modalDraft : isSettings ? settingsDraft : popupDraft;
    const ms = isModal ? 4000 : 3500;
    const sync = () => {
      if (isModal) patchModal();
      else if (isSettings) {
        patchSettings();
        patchPopup();
      } else patchPopup();
    };
    const prevTimer = getFeedbackTimer(kind);
    if (prevTimer !== null && prevTimer !== undefined) {
      cancelTimeout(prevTimer);
      setFeedbackTimer(kind, null);
    }
    draft.feedback = safeText;
    draft.feedbackIsErr = Boolean(isErr);
    if (safeText) {
      emitToast(safeText, isErr ? E.UV.E : E.UV.S, ms, action);
      setFeedbackTimer(
        kind,
        scheduleTimeout(() => {
          setFeedbackTimer(kind, null);
          if (!st.disposed) {
            draft.feedback = '';
            draft.feedbackIsErr = false;
            sync();
          }
        }, ms),
      );
    }
    sync();
  }

  const setPf = (text, isErr = false, action = null) => setDraftFeedback(E.FT.P, text, isErr, action);
  const setMf = (text, isErr = false, action = null) => setDraftFeedback(E.FT.M, text, isErr, action);
  const setSf = (text, isErr = false, action = null) => setDraftFeedback(E.FT.S, text, isErr, action);

  function isConversationViewTestId(tid) {
    return tid === E.TD.CV || tid.endsWith(E.TD.TC);
  }

  function isSubagentViewTestId(tid) {
    return tid.endsWith(E.TD.TC);
  }

  function isConvEl(el) {
    if (!el || !isFn(el.getAttribute)) return false;
    const tid = String(el.getAttribute('data-testid') || '').trim();
    return Boolean(tid && isConversationViewTestId(tid));
  }

  function readCascadeId(el) {
    if (!el || !isFn(el.getAttribute)) return '';
    const raw = String(el.getAttribute('data-cascade-id') || '').trim();
    return raw && raw !== E.SS.RS ? raw : '';
  }

  function isSubView(el) {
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
    if (!viewEl) return '';
    let cur = viewEl;
    while (cur && cur.nodeType === 1) {
      const attr = readCascadeId(cur);
      if (attr) return attr;
      // Stop at the nearest conversation/subagent view boundary so an unattributed nested
      // subagent view never inherits an outer parent conversation's data-cascade-id.
      if (isConvEl(cur)) break;
      cur = cur.parentElement;
    }
    if (isConvEl(viewEl) && viewEl.childNodes) {
      let foundId = '';
      let ambiguous = false;
      const stack = [viewEl];
      let visited = 0;
      const MAX_DOM_WALK_NODES = 5000;
      while (stack.length > 0 && !ambiguous && visited < MAX_DOM_WALK_NODES) {
        const node = stack.pop();
        if (!node || !node.childNodes) continue;
        const kids = node.childNodes;
        for (let i = kids.length - 1; i >= 0; i -= 1) {
          const ch = kids[i];
          if (!ch || ch.nodeType !== 1) continue;
          visited += 1;
          if (visited > MAX_DOM_WALK_NODES) break;
          // Never descend into nested conversation/subagent views when resolving the parent's ID.
          if (isConvEl(ch)) continue;
          const cid = readCascadeId(ch);
          if (cid) {
            if (!foundId) foundId = cid;
            else if (cid !== foundId) {
              ambiguous = true;
              break;
            }
          }
          if (ch.childNodes && ch.childNodes.length > 0) {
            stack.push(ch);
          }
        }
      }
      if (!ambiguous && foundId) return foundId;
    }
    return '';
  }

  function hasRemoteSessionPlaceholder(el) {
    if (!el) return false;
    let cur = el;
    while (cur && cur.nodeType === 1) {
      if (isFn(cur.getAttribute)) {
        if (String(cur.getAttribute('data-cascade-id') || '').trim() === E.SS.RS) {
          return true;
        }
      }
      if (isConvEl(cur)) break;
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
    if (isSubView(viewEl)) return '';
    if (isRemoteWeb && (hasRemoteSessionPlaceholder(viewEl) || isConvEl(viewEl))) {
      return sh.fallbackSessionId || '';
    }
    return '';
  }

  const MODEL_HINT_RE = /\b(?:orchestrator|gemini|claude|gpt|openai|sonnet|opus|haiku|neon|hydrogen|carbon|o[134](?:-[a-z0-9]+)?|deepseek|llama|qwen|mistral|grok)\b/i;
  const FILE_CHIP_RE = /[\\/]|\.[a-z][a-z0-9]{0,7}(?:$|\s|\))/i;
  const ATTACH_META_RE = /attach|file|folder|dir|chip|pill|mention|context[-_ ]?item|remove|dismiss|delete|close|clear/i;
  const ATTACH_BOX_RE = /\b(?:attach\w*|folder\w*|mention\w*|chips?|chip[-_ ]?(?:list|bar|group|row|item)|pill[-_ ]?(?:list|item)|(?:file|context)[-_ ]?(?:chip|list|bar|pill|item))\b/i;
  const SLUG_RE = /^[a-z0-9]+(?:[-_][a-z0-9]+)+$/i;
  const MODEL_MOD_RE = /^(?:\d[\da-z.]*|v\d[\da-z.]*|r\d+|mini|pro|flash|ultra|turbo|nano|lite|max|high|low|medium|thinking|preview|latest|chat|coder|reasoner|large|small|instant|fast|exp)$/i;
  const MODEL_SPEC_RE = /\b(?:\d+(?:\.\d+)?|orchestrator)\b/i;
  const SKIP_TAGS = new Set(['SVG', 'STYLE', 'SCRIPT', 'TEXTAREA', 'INPUT']);
  const EDGE_CHEV = ' \t\n\r+•·▸▾▴◂⌄⌃∨∧▼▲›‹';
  const ga = (el, k) => (isFn(el?.getAttribute) ? el.getAttribute(k) : null);
  const elMeta = (el) => `${ga(el, 'data-testid') || ''} ${ga(el, 'aria-label') || ''} ${ga(el, 'title') || ''} ${ga(el, 'class') || (typeof el.className === 'string' ? el.className : '')}`.toLowerCase();
  const hasAttAttr = (el) => ga(el, 'data-attachment') !== null || ga(el, 'data-chip') !== null || ga(el, 'data-file-path') !== null || ga(el, 'data-context-item') !== null;
  const normModel = (s) => String(s || '').toLowerCase().replace(/[()]/g, ' ').replace(/\s+/g, ' ').trim();

  function isInputEl(el) {
    const t = String(el.tagName || '').toUpperCase();
    return t === 'TEXTAREA' || t === 'INPUT' || ga(el, 'contenteditable') === 'true' || String(ga(el, 'role') || '').toLowerCase() === 'textbox';
  }

  function isSkippedNode(el) {
    if (SKIP_TAGS.has(String(el.tagName || '').toUpperCase())) return true;
    if (el === barView.barEl) return true;
    if (isFn(hp?.isElementInsideIgnored)) {
      try {
        if (hp.isElementInsideIgnored(el)) return true;
      } catch (ignErr) {
        logWarn('isElementInsideIgnored', ignErr);
      }
    }
    return Boolean(
      ga(el, 'aria-hidden') === 'true' ||
        ga(el, 'contenteditable') === 'true' ||
        ga(el, 'role') === 'textbox',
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

  function isChipSlug(txt) {
    return SLUG_RE.test(txt) && txt.split(/[-_]/).some((p) => !MODEL_HINT_RE.test(p) && !MODEL_MOD_RE.test(p));
  }

  function scanBtnChildren(root) {
    let hasSvg = false;
    let hasRem = false;
    const kids = root.childNodes;
    if (!kids?.length) return { hasSvg, hasRem };
    for (let i = 0; i < kids.length && i < 12; i += 1) {
      const ch = kids[i];
      if (!ch || ch.nodeType !== 1) continue;
      const tag = String(ch.tagName || '').toUpperCase();
      if (tag === 'SVG') hasSvg = true;
      else if (tag === 'BUTTON' || String(ga(ch, 'role') || '').toLowerCase() === 'button') {
        const ct = String(ch.textContent || '').trim();
        if (ATTACH_META_RE.test(elMeta(ch)) || ct === '×' || ct === '✕') hasRem = true;
      }
    }
    return { hasSvg, hasRem };
  }

  function scoreModelBtn(n, hp, isDrop, afterInput) {
    const tid = String(ga(n, 'data-testid') || '').toLowerCase();
    const meta = elMeta(n);
    const isModelId = tid.includes('model');
    const isModelMeta = isModelId || meta.includes('model');
    const txt = readBtnLabel(n);
    if (!txt || !MODEL_HINT_RE.test(txt) || FILE_CHIP_RE.test(txt)) return null;
    if (isModelId) return { txt, score: 100 };
    const { hasSvg, hasRem } = scanBtnChildren(n);
    if (!isModelMeta && (ATTACH_META_RE.test(meta) || hasAttAttr(n) || hasRem || hp === 'dialog' || isChipSlug(txt))) {
      return null;
    }
    let score = 10;
    if (isModelMeta) score = 40;
    else if (isDrop) score = 30;
    else if (ga(n, 'aria-expanded') !== null || ga(n, 'aria-controls') !== null || hasSvg) score = 20;
    if (afterInput) score += 4;
    if (MODEL_SPEC_RE.test(txt)) score += 2;
    return { txt, score };
  }

  function readComposerModelName() {
    if (isSubView(viewEl)) return '';
    const box = composerEl || (ga(viewEl, 'data-testid') === E.TD.IB ? viewEl : null);
    if (!box) return '';
    let best = null;
    let seenInput = false;
    const stk = [box];
    for (let v = 0; stk.length > 0 && v < 180; v += 1) {
      const n = stk.pop();
      if (!n || n.nodeType !== 1) continue;
      if (n !== box) {
        if (isInputEl(n)) { seenInput = true; continue; }
        if (isSkippedNode(n)) continue;
        const role = String(ga(n, 'role') || '').toLowerCase();
        const hpAttr = ga(n, 'aria-haspopup');
        const hp = hpAttr === null ? '' : String(hpAttr).toLowerCase();
        const isDrop = role === 'combobox' || hp === 'listbox' || hp === 'menu' || hp === 'true' || (hpAttr !== null && hp === '');
        if (String(n.tagName || '').toUpperCase() === 'BUTTON' || role === 'button' || isDrop || hp === 'dialog') {
          const cand = scoreModelBtn(n, hp, isDrop, seenInput);
          if (cand) {
            if (cand.score >= 100) return cand.txt;
            if (!best || cand.score > best.score) best = cand;
          }
          continue;
        }
        const meta = elMeta(n);
        if (!meta.includes('model') && (hasAttAttr(n) || ATTACH_BOX_RE.test(meta))) continue;
      }
      const kids = n.childNodes;
      if (kids) {
        const rev = [];
        for (const ch of kids) rev.push(ch);
        while (rev.length > 0) stk.push(rev.pop());
      }
    }
    return best ? best.txt : '';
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
    if (scope === E.LS.DEFAULT) {
      return typeof sh.defaultCustomLimit === 'number'
        ? sh.defaultCustomLimit
        : null;
    }
    const sid = getSessionId();
    if (sid && sh.sessionLimits.has(sid)) {
      return sh.sessionLimits.get(sid);
    }
    const snap = st.snapshot;
    if (snap && snap.limitSource === E.LS.SESSION && typeof snap.customLimit === 'number') {
      return snap.customLimit;
    }
    return null;
  }

  function syncPopDraft(force = false) {
    const scope = popupDraft.scope === E.LS.DEFAULT ? E.LS.DEFAULT : E.LS.SESSION;
    const sid = getSessionId();
    const savedVal = getSavedLimitForScope(scope);
    const nextKey = `${sid}:${scope}:${savedVal === null ? 'null' : savedVal}`;
    if (!force && (popupDraft.dirty || popupDraft.syncedKey === nextKey)) {
      return;
    }
    popupDraft.syncedKey = nextKey;
    popupDraft.dirty = false;
    const strVal = savedVal !== null ? String(savedVal) : '';
    popupDraft.customLimit = strVal;
    popupDraft.preset = savedVal !== null && PRESETS.includes(savedVal) ? strVal : '';
  }

  function syncModDraft(force = false) {
    if (!force && modalDraft.defaultDirty) return;
    const defVal = typeof sh.defaultCustomLimit === 'number' ? sh.defaultCustomLimit : null;
    const strVal = defVal !== null ? String(defVal) : '';
    modalDraft.defaultLimitInput = strVal;
    modalDraft.defaultPreset = defVal !== null && PRESETS.includes(defVal) ? strVal : '';
    modalDraft.defaultDirty = false;
  }

  function buildRemoteBridgeSummary() {
    const tr = i18n.t();
    const bridgeState = readBridge();
    if (!bridgeState.connected) {
      return {
        text: tr.remoteBridgeGuideDisconnected,
        variant: E.UV.W,
        badgeText: tr.remoteBridgeBadgeOffline,
        badgeVariant: E.UV.W,
      };
    }
    if (!isApiConfigured()) {
      return {
        text: tr.remoteBridgeStatusStandby,
        variant: E.UV.I,
        badgeText: tr.remoteBridgeBadgeStandby,
        badgeVariant: E.UV.W,
      };
    }
    if (api.isConnected() || (st.snapshot !== null && !st.connErr)) {
      return {
        text: bridgeState.baseUrl
          ? fmt(tr.remoteBridgeStatusConnectedWithHost, { url: bridgeState.baseUrl })
          : tr.remoteBridgeStatusConnected,
        variant: E.UV.I,
        badgeText: tr.remoteBridgeBadgeConnected,
        badgeVariant: E.UV.S,
      };
    }
    if (st.connErr) {
      return {
        text: tr.remoteBridgeStatusUnreachable,
        variant: E.UV.D,
        badgeText: tr.remoteBridgeBadgeStandby,
        badgeVariant: E.UV.D,
      };
    }
    return {
      text: tr.connecting,
      variant: E.UV.I,
      badgeText: tr.remoteBridgeBadgeConnected,
      badgeVariant: E.UV.S,
    };
  }

  function buildGlobalLimitsSummary() {
    const tr = i18n.t();
    const defVal =
      typeof sh.defaultCustomLimit === 'number'
        ? i18n.formatTokens(sh.defaultCustomLimit)
        : tr.hostDefault;
    const modelCount = Array.isArray(sh.modelLimits) ? sh.modelLimits.length : 0;
    return fmt(tr.globalLimitsSummary, {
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
        source: (hasOwn(b, 'source') ? b.source : undefined) || E.AS.A,
        detail: (hasOwn(b, 'description') ? b.description : undefined) || b.command,
        enabled: (hasOwn(b, 'enabled') ? b.enabled : undefined) !== false,
        runtime: false,
        delegated: false,
      })),
      ...runtimeSorted.map((r) => ({
        id: r.id,
        label: r.label,
        source: (hasOwn(r, 'source') ? r.source : undefined) || E.AS.P,
        detail: (hasOwn(r, 'description') ? r.description : undefined) || (hasOwn(r, 'title') ? r.title : undefined) || r.id,
        enabled: !addons.isRuntimeDisabled(r.id),
        runtime: true,
        delegated: false,
      })),
      ...allDelegated.map((d) => ({
        id: d.key,
        label: d.label,
        source: d.pluginId,
        detail: (hasOwn(d, 'tooltip') ? d.tooltip : undefined) || d.id,
        enabled: true,
        runtime: true,
        delegated: true,
      })),
    ];
  }

  function refreshUpdateSurfaces() {
    patchSettings();
    patchPopup();
  }

  function applyUpdateStatusPayload(rawPayload) {
    if (!rawPayload || typeof rawPayload !== 'object') return;
    const isKernelEvent = ownHas(rawPayload, 'plugin');
    const payload = isKernelEvent ? rawPayload.plugin : rawPayload;
    if (!payload || typeof payload !== 'object') return;
    const u = updateState;
    u.loaded = true;
    const pSupported = (hasOwn(payload, 'supported') ? payload.supported : undefined);
    const pOk = (hasOwn(payload, 'ok') ? payload.ok : undefined);
    const pCurVer = (hasOwn(payload, 'currentVersion') ? payload.currentVersion : undefined);
    const pLatVer = (hasOwn(payload, 'latestVersion') ? payload.latestVersion : undefined);
    const pUpdAvail = (hasOwn(payload, 'updateAvailable') ? payload.updateAvailable : undefined);
    const pRelTag = (hasOwn(payload, 'releaseTag') ? payload.releaseTag : undefined);
    const pRelUrl = (hasOwn(payload, 'releaseUrl') ? payload.releaseUrl : undefined);
    const pCheckedAt = (hasOwn(payload, 'checkedAt') ? payload.checkedAt : undefined);
    const pPendingTrust = (hasOwn(payload, 'pendingTrustApproval') ? payload.pendingTrustApproval : undefined);
    const pReqHost = (hasOwn(payload, 'requiresHostApproval') ? payload.requiresHostApproval : undefined);
    const pReason = (hasOwn(payload, 'reason') ? payload.reason : undefined);
    if (typeof pSupported === 'boolean') u.supported = pSupported;
    if (typeof pOk === 'boolean') u.ok = pOk;
    if (typeof pCurVer === 'string' && trimSafe(pCurVer)) {
      u.currentVersion = trimSafe(pCurVer);
    }
    if (typeof pLatVer === 'string') {
      u.latestVersion = trimSafe(pLatVer);
    }
    if (typeof pUpdAvail === 'boolean') {
      u.updateAvailable = pUpdAvail;
    }
    if (typeof pRelTag === 'string') {
      u.releaseTag = trimSafe(pRelTag);
    }
    if (typeof pRelUrl === 'string') {
      u.releaseUrl = trimSafe(pRelUrl);
    }
    if (typeof pCheckedAt === 'string') {
      u.checkedAt = trimSafe(pCheckedAt);
    }
    if (typeof pPendingTrust === 'boolean') {
      u.pendingTrustApproval = pPendingTrust;
    }
    if (typeof pReqHost === 'boolean') {
      u.requiresHostApproval = pReqHost;
    } else if (!u.updateAvailable) {
      u.requiresHostApproval = false;
    }
    u.reason = typeof pReason === 'string' ? trimSafe(pReason) : '';
    if (u.updateAvailable && u.appliedVersion && u.latestVersion !== u.appliedVersion) {
      u.appliedVersion = '';
      u.requiresTrustApproval = false;
      if (typeof pReqHost !== 'boolean') {
        u.requiresHostApproval = false;
      }
    }
    refreshUpdateSurfaces();
  }

  function buildUpdateSummary() {
    const tr = i18n.t();
    const u = updateState;
    const hasHttpsRelease = Boolean(u.releaseUrl && /^https:\/\//.test(u.releaseUrl));
    const canOpenReleaseNotes = Boolean(hasHttpsRelease && isFn(hp?.openExternal));
    const curVer = u.currentVersion || '--';
    const metaText = u.checkedAt
      ? fmt(tr.updateLastChecked, { time: i18n.formatLocalDateTime(u.checkedAt) })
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

    if (!u.supported || u.reason === E.UE.D) {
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
        badgeVariant: E.UV.WN,
        summaryText: fmt(tr.updateSummaryHostApproval, {
          ver: u.latestVersion || curVer,
        }),
      };
    }
    if (!u.ok && u.reason) {
      const safeReason = redactUiText(u.reason);
      return {
        ...base,
        badgeText: tr.updateBadgeError,
        badgeVariant: E.UV.D,
        summaryText:
          resolveUpdateFailureMessage(tr, u.reason) ||
          fmt(tr.updateSummaryError, { reason: safeReason }),
      };
    }
    if (u.appliedVersion) {
      const needsTrust = Boolean(u.requiresTrustApproval || u.pendingTrustApproval);
      return {
        ...base,
        badgeText: needsTrust ? tr.updateBadgeTrustRequired : tr.updateBadgeUpToDate,
        badgeVariant: needsTrust ? E.UV.WN : E.UV.S,
        summaryText: fmt(
          needsTrust ? tr.updateSummaryAppliedTrust : tr.updateSummaryApplied,
          { ver: u.appliedVersion },
        ),
      };
    }
    if (u.pendingTrustApproval) {
      return {
        ...base,
        badgeText: tr.updateBadgeTrustRequired,
        badgeVariant: E.UV.WN,
        summaryText: fmt(tr.updateSummaryAppliedTrust, {
          ver: u.latestVersion || curVer,
        }),
      };
    }
    if (u.updateAvailable && u.latestVersion) {
      if (isHostApprovalRequiredVersion(hp?.hostVersion)) {
        return {
          ...base,
          badgeText: fmt(tr.updateBadgeAvailable, { ver: u.latestVersion }),
          badgeVariant: E.UV.A,
          summaryText: fmt(tr.updateSummaryHostApproval, {
            ver: u.latestVersion,
          }),
          canApply: false,
        };
      }
      return {
        ...base,
        badgeText: fmt(tr.updateBadgeAvailable, { ver: u.latestVersion }),
        badgeVariant: E.UV.A,
        summaryText: fmt(tr.updateSummaryAvailable, {
          cur: curVer,
          latest: u.latestVersion,
        }),
        canApply: true,
      };
    }
    return {
      ...base,
      badgeText: tr.updateBadgeUpToDate,
      badgeVariant: E.UV.S,
      summaryText: fmt(tr.updateSummaryUpToDate, { ver: curVer }),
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
    } catch (updStatusErr) {
      logWarn('loadUpdateStatus', updStatusErr);
      return null;
    }
  }

  async function handleCheckUpdates({ notify = true } = {}) {
    const checkFn = (hasOwn(hp, 'checkForUpdate') && typeof hp.checkForUpdate === 'function' ? hp.checkForUpdate : null);
    if (!hasUpdatesApi || !checkFn || st.disposed) {
      return null;
    }
    if (updateState.checking || updateState.applying) return null;
    updateState.checking = true;
    refreshUpdateSurfaces();
    try {
      const res = await checkFn();
      if (st.disposed) return null;
      applyUpdateStatusPayload(res);
      if (notify) {
        const tr = i18n.t();
        const rSupported = (hasOwn(res, 'supported') ? res.supported : undefined);
        const rReason = (hasOwn(res, 'reason') ? res.reason : undefined);
        const rOk = (hasOwn(res, 'ok') ? res.ok : undefined);
        const rAvail = (hasOwn(res, 'updateAvailable') ? res.updateAvailable : undefined);
        const rLatest = (hasOwn(res, 'latestVersion') ? res.latestVersion : undefined);
        const rCur = (hasOwn(res, 'currentVersion') ? res.currentVersion : undefined);
        if (res && (rSupported === false || rReason === E.UE.D)) {
          setSf(tr.updateSummaryDesktopOnly, true);
        } else if (!res || rOk === false) {
          setSf(
            fmt(tr.updateSummaryError, {
              reason: (typeof rReason === 'string' && rReason) || E.UE.C,
            }),
            true,
          );
        } else if (rAvail && rLatest) {
          setSf(
            fmt(tr.updateCheckDoneAvailable, { ver: rLatest }),
            false,
            { label: tr.settingsTitle, onClick: () => openSettings() },
          );
        } else {
          setSf(
            fmt(tr.updateCheckDoneUpToDate, {
              ver: rCur || updateState.currentVersion || '--',
            }),
            false,
          );
        }
      }
      return res;
    } catch (err) {
      logWarn('checkUpdates', err);
      if (!st.disposed) {
        const reason = formatSafeErr(err, E.UE.C);
        updateState.ok = false;
        updateState.reason = reason;
        if (notify) {
          setSf(fmt(i18n.t().updateSummaryError, { reason }), true);
        }
      }
      return null;
    } finally {
      updateState.checking = false;
      if (!st.disposed) refreshUpdateSurfaces();
    }
  }

  async function handleRequestUpdate() {
    const reqUpdFn = (hasOwn(hp, 'requestPluginUpdate') && typeof hp.requestPluginUpdate === 'function' ? hp.requestPluginUpdate : null);
    if (!hasUpdatesApi || !reqUpdFn || st.disposed) {
      return null;
    }
    if (updateState.checking || updateState.applying) return null;
    updateState.applying = true;
    refreshUpdateSurfaces();
    try {
      const res = await reqUpdFn();
      if (st.disposed) return null;
      const tr = i18n.t();
      const rSupported = (hasOwn(res, 'supported') ? res.supported : undefined);
      const rReason = (hasOwn(res, 'reason') ? res.reason : undefined);
      const rOk = (hasOwn(res, 'ok') ? res.ok : undefined);
      const rApplied = (hasOwn(res, 'applied') ? res.applied : undefined);
      const rVersion = (hasOwn(res, 'version') ? res.version : undefined);
      const rNeedsTrust = (hasOwn(res, 'requiresTrustApproval') ? res.requiresTrustApproval : undefined);
      const rReqHost = (hasOwn(res, 'requiresHostApproval') ? res.requiresHostApproval : undefined);
      if (res && (rSupported === false || rReason === E.UE.D)) {
        updateState.supported = false;
        updateState.reason = E.UE.D;
        setSf(tr.updateSummaryDesktopOnly, true);
        return res;
      }
      if (res && rOk && rApplied) {
        const ver =
          (typeof rVersion === 'string' && trimSafe(rVersion)) ||
          updateState.latestVersion ||
          updateState.currentVersion ||
          '';
        const needsTrust = Boolean(rNeedsTrust);
        updateState.appliedVersion = ver;
        updateState.requiresTrustApproval = needsTrust;
        updateState.pendingTrustApproval = needsTrust;
        updateState.updateAvailable = false;
        updateState.ok = true;
        updateState.reason = '';
        setSf(
          fmt(
            needsTrust ? tr.updateSummaryAppliedTrust : tr.updateSummaryApplied,
            { ver },
          ),
          false,
        );
        return res;
      }
      const failReason = (typeof rReason === 'string' && rReason) || E.UE.A;
      if (rReqHost === true || HOST_APPROVAL_UPDATE_REASONS.has(failReason)) {
        updateState.requiresHostApproval = true;
        updateState.ok = true;
        updateState.reason = failReason;
        setSf(
          fmt(tr.updateSummaryHostApproval, {
            ver: updateState.latestVersion || updateState.currentVersion || '--',
          }),
          false,
        );
        return res;
      }
      updateState.ok = false;
      updateState.reason = failReason;
      setSf(
        resolveUpdateFailureMessage(tr, failReason) ||
          fmt(tr.updateApplyFailed, { reason: failReason }),
        true,
      );
      return res;
    } catch (err) {
      if (!st.disposed) {
        const reason = formatSafeErr(err, E.UE.A);
        updateState.ok = false;
        updateState.reason = reason;
        setSf(fmt(i18n.t().updateApplyFailed, { reason }), true);
      }
      return null;
    } finally {
      updateState.applying = false;
      if (!st.disposed) refreshUpdateSurfaces();
    }
  }

  function handleOpenReleaseNotes() {
    const url = updateState.releaseUrl;
    if (!url || !/^https:\/\//.test(url) || !isFn(hp?.openExternal)) return;
    try {
      void Promise.resolve(hp.openExternal(url)).catch((openErr) => logWarn('openExternal', openErr));
    } catch (openErr) {
      logWarn('openExternal', openErr);
    }
  }

  function handleOpenHostBridgeDialog() {
    if (st.disposed || !isRemoteWeb || !isFn(hp?.openHostBridgeDialog)) {
      return false;
    }
    let res;
    try {
      res = hp.openHostBridgeDialog();
    } catch (dlgErr) {
      logWarn('openHostBridgeDialog', dlgErr);
      res = { ok: false };
    }
    if (res && res.ok === false) {
      setSf(i18n.t().remoteBridgeOpenFailed, true);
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
      `Antigravity Statusbar v${hp.pluginVersion || '--'} (${hp.surface || E.HS.DESKTOP})`,
      `Model: ${modelSummary}`,
      s
        ? `Context: ${Number.isFinite(s.usagePercent) ? clampPct(s.usagePercent) : 0}% (${i18n.formatTokens(s.usedTokens)} / ${i18n.formatTokens(s.effectiveLimit)})`
        : 'Context: --',
    ];
    if (s && typeof s.cacheHitPercent === 'number' && Number.isFinite(s.cacheHitPercent)) {
      parts.push(`Cache: ${clampPct(s.cacheHitPercent)}%`);
    }
    const q = sh.quotaState;
    if (q && q.available && Array.isArray(q.groups) && q.groups.length > 0) {
      const targetGroups = barView.matchQuotaGroupsForModel(q.groups, modelInfo.displayModelName);
      let min5h = null;
      let minWk = null;
      for (const g of targetGroups) {
        const buckets = Array.isArray(g?.buckets) ? g.buckets : [];
        for (const b of buckets) {
          if (typeof b?.remainingPercent !== 'number' || !Number.isFinite(b.remainingPercent)) continue;
          const kind = barView.classifyQuotaWindow(b.window);
          if (kind === E.QW.H5) {
            min5h = min5h === null ? b.remainingPercent : Math.min(min5h, b.remainingPercent);
          } else if (kind === E.QW.W) {
            minWk = minWk === null ? b.remainingPercent : Math.min(minWk, b.remainingPercent);
          }
        }
      }
      if (min5h !== null) parts.push(`5h: ${clampPct(min5h)}%`);
      if (minWk !== null) parts.push(`Weekly: ${clampPct(minWk)}%`);
    }
    const summaryText = redactUiText(parts.join(' | '));
    let res;
    try {
      res = await hp.writeClipboardText(summaryText);
    } catch (clipErr) {
      logWarn('writeClipboardText', clipErr);
      res = { ok: false };
    }
    if (st.disposed) return false;
    const ok = Boolean(res && res.ok !== false);
    const msg = ok ? tr.summaryCopied : tr.summaryCopyFailed;
    if (ov.popH) setPf(msg, !ok);
    else emitToast(msg, ok ? E.UV.S : E.UV.E, 3000);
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
      autoCompactWhileRunning: sh.autoCompactWhileRunning === E.AC.DEFER ? E.AC.DEFER : E.AC.RESUME,
      modelLimits: (Array.isArray(sh.modelLimits) ? sh.modelLimits : [])
        .filter((m) => m && typeof m.model === 'string' && typeof m.limit === 'number')
        .map((m) => ({ model: m.model, limit: m.limit })),
      customButtons: persistedBtns.map((b) => ({
        id: b.id,
        label: b.label,
        command: b.command,
        description: (hasOwn(b, 'description') ? b.description : undefined) || '',
        enabled: (hasOwn(b, 'enabled') ? b.enabled : undefined) !== false,
      })),
    };
    let res;
    try {
      res = await hp.exportText({
        filename: 'antigravity-statusbar-settings.json',
        content: JSON.stringify(payload, null, 2),
        mimeType: 'application/json',
      });
    } catch (expErr) {
      logWarn('exportText', expErr);
      res = { ok: false };
    }
    if (st.disposed) return false;
    const ok = Boolean(res && (hasOwn(res, 'ok') ? res.ok : undefined) !== false);
    setSf(ok ? tr.settingsExported : tr.settingsExportFailed, !ok);
    return ok;
  }

  async function handleImportSettings() {
    const importFn = (hasOwn(hp, 'importText') && typeof hp.importText === 'function' ? hp.importText : null);
    if (
      st.disposed ||
      locks.importingSettings ||
      locks.savingLimit ||
      st.savingAutoCompact ||
      st.savingAutoCompactMode ||
      !importFn
    ) {
      return false;
    }
    locks.importingSettings = true;
    const tr = i18n.t();
    try {
      let res;
      try {
        res = await importFn({ accept: '.json,application/json', maxBytes: 16384 });
      } catch (impErr) {
        logWarn('importText', impErr);
        if (!st.disposed) setSf(tr.settingsImportFailed, true);
        return false;
      }
      if (st.disposed || !res || (hasOwn(res, 'cancelled') ? res.cancelled : undefined) === true) return false;
      const resOk = (hasOwn(res, 'ok') ? res.ok : undefined);
      const resText = (hasOwn(res, 'text') ? res.text : undefined);
      if (resOk === false || typeof resText !== 'string') {
        setSf(tr.settingsImportFailed, true);
        return false;
      }
      let parsed;
      try {
        parsed = JSON.parse(resText);
      } catch (parseErr) {
        logWarn('importSettings.parse', parseErr);
        setSf(tr.settingsImportInvalid, true);
        return false;
      }
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        setSf(tr.settingsImportInvalid, true);
        return false;
      }
      const patch = {};
      if (ownHas(parsed, 'defaultCustomLimit')) {
        const v = parsed.defaultCustomLimit;
        if (v === null || (typeof v === 'number' && Number.isInteger(v) && v >= MIN_LIMIT && v <= MAX_LIMIT)) {
          patch.defaultCustomLimit = v;
        }
      }
      const pAutoCompact = (hasOwn(parsed, 'autoCompact') ? parsed.autoCompact : undefined);
      if (typeof pAutoCompact === 'boolean') patch.autoCompact = pAutoCompact;
      const pRunningMode = (hasOwn(parsed, 'autoCompactWhileRunning') ? parsed.autoCompactWhileRunning : undefined);
      if (pRunningMode === E.AC.DEFER || pRunningMode === E.AC.RESUME) {
        patch.autoCompactWhileRunning = pRunningMode;
      }
      const pCustomButtons = (hasOwn(parsed, 'customButtons') ? parsed.customButtons : undefined);
      if (Array.isArray(pCustomButtons)) patch.customButtons = pCustomButtons;
      const pDisabledAddons = (hasOwn(parsed, 'disabledRuntimeAddonIds') ? parsed.disabledRuntimeAddonIds : undefined);
      if (Array.isArray(pDisabledAddons)) {
        patch.disabledRuntimeAddonIds = pDisabledAddons;
      }
      const pModelLimits = (hasOwn(parsed, 'modelLimits') ? parsed.modelLimits : undefined);
      const validModelLimits = Array.isArray(pModelLimits)
        ? pModelLimits
            .filter((m) => {
              const mName = (hasOwn(m, 'model') ? m.model : undefined);
              const mLim = (hasOwn(m, 'limit') ? m.limit : undefined);
              return (
                typeof mName === 'string' &&
                trimSafe(mName) &&
                typeof mLim === 'number' &&
                Number.isInteger(mLim) &&
                mLim >= MIN_LIMIT &&
                mLim <= MAX_LIMIT
              );
            })
            .slice(0, 32)
        : [];
      if (validModelLimits.length > 0) {
        patch.modelLimits = validModelLimits.map((ml) => ({
          model: trimSafe(ml.model),
          limit: ml.limit,
        }));
      }
      if (Object.keys(patch).length === 0) {
        setSf(tr.settingsImportInvalid, true);
        return false;
      }
      if (st.disposed || locks.savingLimit || st.savingAutoCompact || st.savingAutoCompactMode) return false;
      const latest = await postLockedSettingsUpdate(patch, { resetModalDefault: true });
      if (st.disposed) return false;
      if (latest) {
        setSf(tr.settingsImported, false);
        render();
      }
      return true;
    } catch (err) {
      if (!st.disposed) setSf(formatSafeErr(err, tr.settingsImportFailed), true);
      return false;
    } finally {
      locks.importingSettings = false;
    }
  }

  function buildSurfaceData() {
    const remoteBridge = buildRemoteBridgeSummary();
    const modelInfo = resolveModelDisplay(st.snapshot);
    return {
      snap: st.snapshot,
      displayModelName: modelInfo.displayModelName,
      runtimeModelName: modelInfo.runtimeModelName,
      scope: popupDraft.scope,
      customLimit: popupDraft.customLimit,
      preset: popupDraft.preset,
      popupFeedback: popupDraft.feedback,
      popupFeedbackIsErr: popupDraft.feedbackIsErr,
      defaultCustomLimit:
        typeof sh.defaultCustomLimit === 'number' ? sh.defaultCustomLimit : null,
      defaultLimitInput: modalDraft.defaultLimitInput,
      defaultPreset: modalDraft.defaultPreset,
      modelLimits: Array.isArray(sh.modelLimits) ? sh.modelLimits : [],
      currentModelName: modelInfo.displayModelName,
      modelNameInput: modalDraft.modelNameInput,
      modelLimitInput: modalDraft.modelLimitInput,
      modelPreset: modalDraft.modelPreset,
      sessionOverrideLimit: getSavedLimitForScope(E.LS.SESSION),
      modalFeedback: modalDraft.feedback,
      modalFeedbackIsErr: modalDraft.feedbackIsErr,
      isRemoteWeb,
      remoteBridgeConnected: isBridgeOn(),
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
        sh.autoCompactWhileRunning === E.AC.DEFER ? E.AC.DEFER : E.AC.RESUME,
      addonsList: getCombinedAddonsForSettings(),
      updateInfo: buildUpdateSummary(),
      settingsFeedback: settingsDraft.feedback,
      settingsFeedbackIsErr: settingsDraft.feedbackIsErr,
    };
  }

  function buildWrappedCanvasHandle(rawHandle, view) {
    if (!rawHandle || !view) return rawHandle;
    const rawGetById = isFn(rawHandle.getElementById) ? rawHandle.getElementById : null;
    return Object.freeze({
      overlayId: rawHandle.overlayId,
      kind: rawHandle.kind,
      surfaceMode: rawHandle.surfaceMode,
      element: rawHandle.element,
      bodyEl: rawHandle.bodyEl,
      attributionBadge: rawHandle.attributionBadge,
      pushEscapeHandler: rawHandle.pushEscapeHandler,
      getPlacement: rawHandle.getPlacement,
      reposition: rawHandle.reposition,
      update: rawHandle.update,
      setTitle: rawHandle.setTitle,
      getState: rawHandle.getState,
      getElementById: (id) => view.getElementById(id) || (rawGetById ? rawGetById(id) : null),
      close: rawHandle.close,
    });
  }

  function syncBar() {
    if (ov.popH) {
      barView.setExpandedState({ open: true, activeTab: ov.popTab });
      return;
    }
    if (ov.setOpen) {
      barView.setExpandedState({ open: true, activeTab: E.PT.SETTINGS });
      return;
    }
    barView.setExpandedState({ open: false, activeTab: E.PT.CONTEXT });
  }

  function syncOverlaySurface(view, getKey, setKey, title) {
    if (!view || st.disposed) return false;
    try {
      const data = buildSurfaceData();
      const keyObj = title ? { loc: i18n.getLocale(), title, data } : { loc: i18n.getLocale(), data };
      const patchKey = JSON.stringify(keyObj);
      if (patchKey === getKey()) return false;
      setKey(patchKey);
      view.update(data);
      return true;
    } catch (syncErr) {
      logWarn('syncOverlaySurface', syncErr);
      return false;
    }
  }

  function patchPopup() {
    if (!ov.popH) return;
    const title = i18n.t().settingsTitle;
    const updated = syncOverlaySurface(
      ov.popV,
      () => ov.popKey,
      (k) => {
        ov.popKey = k;
      },
      title,
    );
    if (updated) {
      if (title && isFn(ov.popH.setTitle)) ov.popH.setTitle(title);
      if (isFn(ov.popH.reposition)) ov.popH.reposition();
    }
  }

  function patchModal() {
    if (st.disposed) return;
    if (ov.modH) {
      const title = i18n.t().globalModalTitle;
      const updated = syncOverlaySurface(
        ov.modV,
        () => ov.modKey,
        (k) => {
          ov.modKey = k;
        },
        title,
      );
      if (updated && title && isFn(ov.modH.setTitle)) {
        ov.modH.setTitle(title);
      }
    }
    if (ov.setOpen && ov.setV) {
      patchSettings();
    }
  }

  function patchSettings() {
    if (!ov.setOpen) return;
    syncOverlaySurface(
      ov.setV,
      () => ov.setKey,
      (k) => {
        ov.setKey = k;
      },
      '',
    );
  }

  function setTheme(mode) {
    const normalized = mode === E.TM.LIGHT ? E.TM.LIGHT : E.TM.DARK;
    st.themeMode = normalized;
    if (ov.popV) ov.popV.setTheme(normalized);
    if (ov.modV) ov.modV.setTheme(normalized);
    if (ov.setV) ov.setV.setTheme(normalized);
  }

  function closeContextPopup() {
    const handle = ov.popH;
    if (!handle) return;
    const view = ov.popV;
    ov.popH = null;
    ov.popV = null;
    ov.popOut = null;
    ov.popKey = '';
    if (view) {
      try {
        view.dispose();
      } catch (dispErr) {
        logWarn('view.dispose', dispErr);
      }
    }
    try {
      handle.close();
    } catch (closeErr) {
      logWarn('handle.close', closeErr);
    }
    syncBar();
  }

  function closeGlobalModal() {
    const handle = ov.modH;
    if (!handle) return;
    const view = ov.modV;
    ov.modH = null;
    ov.modV = null;
    ov.modOut = null;
    ov.modKey = '';
    if (view) {
      try {
        view.dispose();
      } catch (dispErr) {
        logWarn('view.dispose', dispErr);
      }
    }
    try {
      handle.close();
    } catch (closeErr) {
      logWarn('handle.close', closeErr);
    }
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
        modalDraft.defaultDirty = true;
        modalDraft.defaultPreset = String(val || '');
        modalDraft.defaultLimitInput = String(val || '');
        modalDraft.feedback = '';
        patchModal();
      },
      onDefaultInput: (val) => {
        const nextInput = String(val ?? '');
        modalDraft.defaultDirty = true;
        modalDraft.defaultLimitInput = nextInput;
        const raw = nextInput.replace(/[\s,]/g, '').trim();
        const parsed = raw ? Number(raw) : Number.NaN;
        modalDraft.defaultPreset = PRESETS.includes(parsed) ? String(parsed) : '';
        modalDraft.feedback = '';
        patchModal();
      },
      onDefaultApply: () => void handleSaveGlobalDefault(modalDraft.defaultLimitInput),
      onDefaultReset: () => {
        modalDraft.defaultLimitInput = '';
        modalDraft.defaultPreset = '';
        void handleSaveGlobalDefault('');
      },
      onUseCurrentModel: () => {
        const curModel = resolveModelDisplay(st.snapshot).displayModelName;
        if (curModel) {
          modalDraft.modelNameInput = curModel;
          patchModal();
        }
      },
      onModelNameInput: (val) => {
        modalDraft.modelNameInput = String(val ?? '');
        modalDraft.feedback = '';
      },
      onModelPreset: (val) => {
        modalDraft.modelPreset = String(val || '');
        modalDraft.modelLimitInput = String(val || '');
        modalDraft.feedback = '';
        patchModal();
      },
      onModelLimitInput: (val) => {
        const nextInput = String(val ?? '');
        modalDraft.modelLimitInput = nextInput;
        const raw = nextInput.replace(/[\s,]/g, '').trim();
        const parsed = raw ? Number(raw) : Number.NaN;
        modalDraft.modelPreset = PRESETS.includes(parsed) ? String(parsed) : '';
        modalDraft.feedback = '';
        patchModal();
      },
      onModelSave: () => void handleSaveModelLimit(modalDraft.modelNameInput, modalDraft.modelLimitInput),
      onModelEdit: (item) => {
        if (!item) return;
        modalDraft.modelNameInput = String(item.model || '');
        modalDraft.modelLimitInput = String(item.limit || '');
        modalDraft.modelPreset = PRESETS.includes(item.limit) ? String(item.limit) : '';
        patchModal();
      },
      onModelRemove: (modelName) => void handleSaveModelLimit(modelName, null),
    };
  }

  function handlePopupScopeChange(value) {
    popupDraft.scope = value === E.LS.DEFAULT ? E.LS.DEFAULT : E.LS.SESSION;
    if (
      popupDraft.dirty &&
      parseStrictLimitInput(popupDraft.customLimit, { allowBlank: false }).ok
    ) {
      popupDraft.feedback = '';
      patchPopup();
      return;
    }
    popupDraft.dirty = false;
    popupDraft.syncedKey = '';
    popupDraft.feedback = '';
    syncPopDraft(true);
    patchPopup();
  }

  function openContextPopup(anchorEl, initialTab = E.PT.CONTEXT) {
    if (st.disposed || !hp || !isFn(hp.openPopup)) return null;
    const requestedTab = initialTab === E.PT.SETTINGS ? E.PT.SETTINGS : E.PT.CONTEXT;
    if (ov.popH) {
      if (ov.popTab !== requestedTab && ov.popV) {
        ov.popTab = requestedTab;
        ov.popV.setTab(requestedTab);
        syncBar();
        return ov.popOut || ov.popH;
      }
      closeContextPopup();
      return null;
    }
    ov.popTab = requestedTab;
    popupDraft.feedback = '';
    popupDraft.feedbackIsErr = false;
    settingsDraft.feedback = '';
    settingsDraft.feedbackIsErr = false;
    syncPopDraft(true);

    const prefer = requestedTab === E.PT.SETTINGS ? 'top-end' : 'top-start';
    const resolvedAnchor = anchorEl || (requestedTab === E.PT.SETTINGS ? barView.settingsBtn : barView.ctxBtn);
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
      } catch (err) {
        logWarn('openContextPopup.getBoundingClientRect', err);
      }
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
    let skipFocusRestore = false;
    const handle = hp.openPopup({
      title: i18n.t().settingsTitle,
      getTitle: () => i18n.t().settingsTitle,
      showLocaleSwitch: true,
      placement,
      closeOnOutsideClick: true,
      onClose() {
        const view = ov.popV;
        ov.popH = null;
        ov.popV = null;
        ov.popOut = null;
        if (view) {
          try {
            view.dispose();
          } catch (dispErr) {
            logWarn('popV.dispose', dispErr);
          }
        }
        syncBar();
        if (
          !skipFocusRestore &&
          !st.disposed &&
          !ov.modH &&
          !ov.setOpen &&
          resolvedAnchor &&
          resolvedAnchor.isConnected !== false &&
          isFn(resolvedAnchor.focus)
        ) {
          try {
            resolvedAnchor.focus();
          } catch (focErr) {
            logWarn('openContextPopup.restoreFocus', focErr);
          }
        }
      },
    });
    if (!handle || !handle.bodyEl || !surfaceViews) {
      ov.popH = handle || null;
      syncBar();
      return handle || null;
    }
    const view = surfaceViews.mountQuickPopover(handle.bodyEl, {
      initialTab: requestedTab,
      themeMode: st.themeMode,
      isRemoteWeb,
      handlers: {
        onTabChange: (tab) => {
          ov.popTab = tab === E.PT.SETTINGS ? E.PT.SETTINGS : E.PT.CONTEXT;
          if (ov.popTab === E.PT.SETTINGS && !updateState.loaded) {
            void loadUpdateStatus();
          }
          syncBar();
          if (isFn(handle.reposition)) handle.reposition();
        },
        onScopeChange: handlePopupScopeChange,
        onPresetChange: (val) => {
          popupDraft.dirty = true;
          popupDraft.preset = String(val || '');
          popupDraft.customLimit = String(val || '');
          popupDraft.feedback = '';
          patchPopup();
        },
        onCustomLimitInput: (val) => {
          const nextInput = String(val ?? '');
          popupDraft.dirty = true;
          popupDraft.customLimit = nextInput;
          const raw = nextInput.replace(/[\s,]/g, '').trim();
          const parsed = raw ? Number(raw) : Number.NaN;
          popupDraft.preset = PRESETS.includes(parsed) ? String(parsed) : '';
          popupDraft.feedback = '';
          patchPopup();
        },
        onApplyLimit: () => void handleApplyLimit(),
        onOpenFullSettings: () => {
          skipFocusRestore = true;
          closeContextPopup();
          openSettings();
        },
        ...buildSharedSettingsHandlers(),
        onCopySummary: () => void handleCopySummary(),
      },
    });
    const initData = buildSurfaceData();
    ov.popKey = JSON.stringify({
      loc: i18n.getLocale(),
      title: i18n.t().settingsTitle,
      data: initData,
    });
    view.update(initData);
    ov.popH = handle;
    ov.popV = view;
    const popOut = buildWrappedCanvasHandle(handle, view);
    ov.popOut = popOut;
    if (requestedTab === E.PT.SETTINGS && !updateState.loaded) {
      void loadUpdateStatus();
    }
    syncBar();
    const initialFocusEl = isFn(view.getElementById)
      ? view.getElementById(requestedTab === E.PT.SETTINGS ? 'pop-tab-settings' : 'pop-tab-context') ||
        view.getElementById('pop-tab-context')
      : null;
    if (initialFocusEl && isFn(initialFocusEl.focus)) {
      try {
        initialFocusEl.focus();
      } catch (focErr) {
        logWarn('openContextPopup.initialFocus', focErr);
      }
    }
    return popOut;
  }

  function openGlobalLimits() {
    if (st.disposed || !hp || !isFn(hp.openModal)) return null;
    closeContextPopup();
    if (ov.modH) {
      patchModal();
      return ov.modOut || ov.modH;
    }
    modalDraft.feedback = '';
    modalDraft.feedbackIsErr = false;
    syncModDraft(true);
    const handle = hp.openModal({
      title: i18n.t().globalModalTitle,
      getTitle: () => i18n.t().globalModalTitle,
      showLocaleSwitch: true,
      placement: { zone: 'surface-center', width: 560 },
      onClose() {
        const view = ov.modV;
        ov.modH = null;
        ov.modV = null;
        ov.modOut = null;
        if (view) {
          try {
            view.dispose();
          } catch (dispErr) {
            logWarn('modV.dispose', dispErr);
          }
        }
      },
    });
    if (!handle || !handle.bodyEl || !surfaceViews) {
      ov.modH = handle || null;
      return handle || null;
    }
    const view = surfaceViews.mountSettingsCanvas(handle.bodyEl, {
      themeMode: st.themeMode,
      mode: E.CM.G,
      handlers: buildGlobalLimitHandlers(),
    });
    const initModalData = buildSurfaceData();
    ov.modKey = JSON.stringify({
      loc: i18n.getLocale(),
      title: i18n.t().globalModalTitle,
      data: initModalData,
    });
    view.update(initModalData);
    ov.modH = handle;
    ov.modV = view;
    const modOut = buildWrappedCanvasHandle(handle, view);
    ov.modOut = modOut;
    return modOut;
  }

  function registerUnifiedSettingsPage() {
    if (!hp || !isFn(hp.registerSettingsPage)) return null;
    const reg = hp.registerSettingsPage({
      id: E.PT.SETTINGS,
      title: i18n.t().settingsTitle,
      getTitle() {
        return i18n.t().settingsTitle;
      },
      showLocaleSwitch: true,
      order: 50,
      width: 640,
      render(canvasRoot, overlayHandle) {
        if (ov.setV) {
          try {
            ov.setV.dispose();
          } catch (dispErr) {
            logWarn('setV.dispose', dispErr);
          }
          ov.setV = null;
        }
        ov.setOpen = true;
        ov.setOv = overlayHandle || null;
        syncModDraft(true);
        if (!canvasRoot || !surfaceViews) return;
        const isInlineSettings = Boolean(
          overlayHandle && overlayHandle.surfaceMode === E.CM.I,
        );
        const view = surfaceViews.mountSettingsCanvas(canvasRoot, {
          themeMode: st.themeMode,
          mode: E.CM.F,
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
        ov.setKey = JSON.stringify({
          loc: i18n.getLocale(),
          data: initSettingsData,
        });
        view.update(initSettingsData);
        ov.setV = view;
        if (!updateState.loaded) {
          void loadUpdateStatus();
        }
        syncBar();
      },
      onClose() {
        const view = ov.setV;
        ov.setOpen = false;
        ov.setOv = null;
        ov.setV = null;
        ov.setKey = '';
        if (view) {
          try {
            view.dispose();
          } catch (dispErr) {
            logWarn('setV.dispose', dispErr);
          }
        }
        syncBar();
      },
    });
    ov.setH = reg;
    return reg;
  }

  function openSettings() {
    if (st.disposed) return null;
    closeContextPopup();
    closeGlobalModal();
    settingsDraft.feedback = '';
    settingsDraft.feedbackIsErr = false;
    modalDraft.feedback = '';
    modalDraft.feedbackIsErr = false;
    if (ov.setH && isFn(ov.setH.open)) {
      const handle = ov.setH.open();
      if (!handle) {
        ov.setOpen = false;
        syncBar();
        return null;
      }
      ov.setOpen = true;
      syncBar();
      return buildWrappedCanvasHandle(handle, ov.setV);
    }
    return null;
  }

  async function handleCustomCommand(btnDef, btnEl) {
    if (st.disposed) return;
    const sid = getSessionId();
    if (!sid || !btnDef?.command) return;
    if (btnEl) btnEl.disabled = true;
    try {
      await api.post(E.AP.COMMAND, { sessionId: sid, command: btnDef.command }, hp?.lifecycleSignal || undefined);
      if (st.disposed) return;
      showNote(`${btnDef.label}: ${i18n.t().cmdSent}`, 4000, E.UV.S);
      if (isFn(onBurstRequested)) onBurstRequested();
    } catch (cmdErr) {
      if (st.disposed) return;
      logWarn('customCommand', cmdErr);
      if (isFn(onSidecarRequestError)) onSidecarRequestError(cmdErr);
      const code = formatSafeErr(cmdErr, i18n.t().genericError);
      showNote(`${btnDef.label}: ${i18n.t().cmdFail} (${code})`, 4000, E.UV.E);
    } finally {
      if (btnEl) btnEl.disabled = false;
    }
  }

  async function handleToggleAddon(id, enabled, isRuntime) {
    if (st.disposed) return;
    const key = `${isRuntime ? 'r' : 'p'}:${id}`;
    if (locks.togglingAddons.has(key)) return;
    locks.togglingAddons.add(key);
    try {
      const updated = await api.post(
        E.AP.ADDONS_TOGGLE,
        { id, enabled, runtime: isRuntime },
        hp?.lifecycleSignal || undefined,
      );
      if (st.disposed) return;
      addons.applyPersistedSettings(updated);
      setSf(i18n.t().applied, false);
      render();
    } catch (err) {
      if (!st.disposed) setSf(formatSafeErr(err, i18n.t().genericError), true);
    } finally {
      locks.togglingAddons.delete(key);
    }
  }

  async function handleRemoveAddon(id, isRuntime) {
    if (st.disposed) return;
    if (isRuntime) {
      addons.removeRuntime(id);
      render();
      return;
    }
    if (locks.removingAddons.has(id)) return;
    locks.removingAddons.add(id);
    try {
      if (isFn(hp?.confirm)) {
        const tr = i18n.t();
        const persisted =
          isFn(addons.getSortedPersisted)
            ? addons.getSortedPersisted().find((b) => b.id === id)
            : null;
        const btnLabel = persisted?.label || id;
        let confirmed;
        try {
          confirmed = Boolean(
            await hp.confirm({
              title: tr.addonRemoveConfirmTitle,
              message: fmt(tr.addonRemoveConfirmMsg, { name: btnLabel }),
              codeBlock: persisted?.command || undefined,
              variant: E.UV.D,
              destructive: true,
              confirmLabel: tr.delBtn,
              cancelLabel: tr.cancelBtn,
            }),
          );
        } catch (confirmErr) {
          logWarn('addonRemove.confirm', confirmErr);
          confirmed = false;
        }
        if (!confirmed || st.disposed) return;
      }
      const updated = await api.post(E.AP.ADDONS_REMOVE, { id }, hp?.lifecycleSignal || undefined);
      if (st.disposed) return;
      addons.applyPersistedSettings(updated);
      setSf(i18n.t().applied, false);
      render();
    } catch (err) {
      if (!st.disposed) setSf(formatSafeErr(err, i18n.t().genericError), true);
    } finally {
      locks.removingAddons.delete(id);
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
        } catch (rtErr) {
          logWarn('runtimeAddon.onClick', rtErr);
        }
      },
    });
  }

  function render() {
    if (st.disposed) return;
    const snap = st.snapshot;
    renderAddons();

    const configured = isApiConfigured();
    const remoteBridgeConnected = isBridgeOn();
    const isSubagentView = Boolean(snap?.isSubagent || isSubView(viewEl));
    barView.renderSnapshot({
      snap,
      connected: api.isConnected(),
      configured,
      isRemoteWeb,
      remoteBridgeConnected,
      compacting: locks.compacting,
      hasSession: Boolean(getSessionId()),
      isSubagent: isSubagentView,
      bridgeError: st.bridgeErr,
    });
    if (
      configured &&
      (!isRemoteWeb || remoteBridgeConnected) &&
      (st.snapFails >= 2 || (snap && !api.isConnected()))
    ) {
      barView.setReconnecting();
    }
    if (snap) {
      syncPopDraft(false);
      const snapCompaction = (hasOwn(snap, 'compaction') ? snap.compaction : undefined);
      const compactErr = (hasOwn(snapCompaction, 'lastError') ? snapCompaction.lastError : undefined);
      const compactErrAt = (hasOwn(compactErr, 'at') ? compactErr.at : undefined);
      if (compactErr && typeof compactErrAt === 'number' && compactErrAt > st.lastAutoErrAt) {
        st.lastAutoErrAt = compactErrAt;
        const errTpl =
          ((hasOwn(compactErr, 'trigger') ? compactErr.trigger : undefined) || (hasOwn(snapCompaction, 'trigger') ? snapCompaction.trigger : undefined)) === E.CT.MANUAL
            ? i18n.t().compactError
            : i18n.t().autoCompactError;
        showNote(
          fmt(errTpl, {
            msg: (hasOwn(compactErr, 'message') ? compactErr.message : undefined) || (hasOwn(compactErr, 'code') ? compactErr.code : undefined) || i18n.t().genericError,
          }),
          6000,
          E.UV.E,
        );
      }
    }
    barView.renderQuota(sh.quotaState, resolveModelDisplay(st.snapshot).displayModelName);

    if (ov.popH) {
      patchPopup();
    }
    if (ov.modH) {
      syncModDraft(false);
      patchModal();
    }
    if (ov.setOpen && ov.setV) {
      syncModDraft(false);
      patchSettings();
    }
  }

  async function refreshSnapshot({ waitForFresh = false } = {}) {
    if (st.disposed) return;
    if (!isApiConfigured() || (isRemoteWeb && !isBridgeOn())) {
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
          } catch (abErr) {
            logWarn('abortCtrl.abort', abErr);
          }
          st.abortCtrl = null;
        }
        st.inFlight = false;
        st.inFlightPromise = null;
        st.pendingRefresh = false;
        st.lastSessionId = '';
        st.snapshot = null;
        popupDraft.dirty = false;
        popupDraft.syncedKey = '';
        render();
      }
      return;
    }
    const sessionChanged = Boolean(st.lastSessionId && st.lastSessionId !== sid);
    if (sessionChanged) {
      st.snapshot = null;
      st.snapFails = 0;
      st.connErr = null;
      popupDraft.dirty = false;
      popupDraft.syncedKey = '';
      render();
      if (st.abortCtrl) {
        try {
          st.abortCtrl.abort();
        } catch (abErr) {
          logWarn('refreshSnapshot.abort', abErr);
        }
      }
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
        const snap = await api.post(E.AP.SNAPSHOT, payload, st.abortCtrl.signal);
        if (st.disposed || reqEpoch !== st.epoch) return;
        if (getSessionId() !== sid) return;
        if (snap && typeof snap.sessionId === 'string' && snap.sessionId && snap.sessionId !== sid) {
          return;
        }
        st.snapFails = 0;
        st.connErr = null;
        st.notifiedDisc = false;
        st.snapshot = snap;
        render();
      } catch (err) {
        if (st.disposed || reqEpoch !== st.epoch || err?.name === E.EN.ABORT || err?.message === E.EN.ABORT_MSG) return;
        st.snapFails += 1;
        st.connErr = err;
        if (isRemoteWeb && isRemoteHostDisconnectedCode(err?.code)) {
          const alreadyNotified = st.notifiedDisc;
          if (isFn(onRemoteHostDisconnected)) onRemoteHostDisconnected();
          st.snapshot = null;
          st.connErr = err;
          sh.quotaState = null;
          if (!alreadyNotified) {
            st.notifiedDisc = true;
            const tr = i18n.t();
            const action = isFn(hp?.openHostBridgeDialog)
              ? { label: tr.remoteBridgeOpenBtn, onClick: () => handleOpenHostBridgeDialog() }
              : null;
            emitToast(tr.remoteBridgeBadgeOffline, E.UV.W, 5000, action);
          }
          render();
        } else {
          if (isFn(onSidecarRequestError)) onSidecarRequestError(err);
          if (!st.snapshot || st.snapFails >= 2 || !api.isConnected()) {
            barView.setReconnecting();
          }
          if (isRemoteWeb && ov.setOpen) {
            patchSettings();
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
    if (st.disposed) return;
    const sid = getSessionId();
    if (!sid || locks.compacting || st.snapshot?.compaction?.inProgress) return;
    locks.compacting = true;
    barView.compactBtn.disabled = true;
    render();
    try {
      if (
        st.snapshot?.sessionId === sid &&
        st.snapshot?.compactionJustCompleted === true &&
        isFn(hp?.confirm)
      ) {
        const tr = i18n.t();
        let confirmed = false;
        try {
          confirmed = Boolean(
            await hp.confirm({
              title: tr.compactAgainConfirmTitle,
              message: tr.compactAgainConfirmMsg,
              variant: E.UV.W,
              confirmLabel: tr.compactAgainConfirmBtn,
              cancelLabel: tr.cancelBtn,
            }),
          );
        } catch (confirmErr) {
          logWarn('handleCompact.confirm', confirmErr);
          confirmed = false;
        }
        if (!confirmed || st.disposed || getSessionId() !== sid) return;
      }
      await api.post(E.AP.COMPACT, { sessionId: sid }, hp?.lifecycleSignal || undefined);
      if (st.disposed) return;
      if (st.snapshot && st.snapshot.sessionId === sid && getSessionId() === sid) {
        st.snapshot = {
          ...st.snapshot,
          compaction: {
            ...(st.snapshot.compaction && typeof st.snapshot.compaction === 'object'
              ? st.snapshot.compaction
              : {}),
            inProgress: true,
            status: E.CS.ACCEPTED,
            trigger: E.CT.MANUAL,
          },
        };
        render();
      }
      showNote(i18n.t().compactSent, 4000, E.UV.S);
      if (isFn(onBurstRequested)) onBurstRequested();
      await refreshSnapshot({ waitForFresh: true });
    } catch (err) {
      if (!st.disposed) {
        logWarn('handleCompact', err);
        if (isFn(onSidecarRequestError)) onSidecarRequestError(err);
        showNote(
          (hasOwn(err, 'code') ? err.code : undefined) === E.SE.CIP ? i18n.t().compactInProgress : i18n.t().compactFail,
          4000,
          E.UV.E,
        );
      }
    } finally {
      locks.compacting = false;
      if (!st.disposed) render();
    }
  }

  async function finSetMut({ resetModalDefault = false } = {}) {
    if (st.disposed) return;
    popupDraft.dirty = false;
    popupDraft.syncedKey = '';
    if (resetModalDefault) modalDraft.defaultDirty = false;
    await refreshSnapshot({ waitForFresh: true });
    if (st.disposed) return;
    syncPopDraft(true);
    if (resetModalDefault) syncModDraft(true);
  }

  async function postLockedSettingsUpdate(payload, finOpts) {
    locks.savingLimit = true;
    try {
      const updated = await api.post(E.AP.SETTINGS_UPDATE, payload, hp?.lifecycleSignal || undefined);
      if (st.disposed) return null;
      settingsMutEpoch += 1;
      if (isFn(onSettingsChanged)) onSettingsChanged(updated);
      await finSetMut(finOpts);
      return st.disposed ? null : updated;
    } finally {
      locks.savingLimit = false;
    }
  }

  async function handleApplyLimit() {
    if (st.disposed || locks.savingLimit) return;
    const tr = i18n.t();
    const parsedLimit = parseStrictLimitInput(popupDraft.customLimit, { allowBlank: true });
    if (!parsedLimit.ok) {
      setPf(tr.invalidLimit, true);
      return;
    }
    const limitVal = parsedLimit.value;
    const scope = popupDraft.scope === E.LS.DEFAULT ? E.LS.DEFAULT : E.LS.SESSION;
    const sid = getSessionId();
    if (scope === E.LS.SESSION && !sid) {
      setPf(tr.noActiveSession, true);
      return;
    }
    const payload =
      scope === E.LS.DEFAULT
        ? { defaultCustomLimit: limitVal }
        : { sessionLimit: { sessionId: sid, limit: limitVal } };
    try {
      await postLockedSettingsUpdate(payload);
      if (st.disposed) return;
      const hostMax = st.snapshot?.maxContextTokens || 0;
      const sessionOverrideVal = getSavedLimitForScope(E.LS.SESSION);
      if (scope === E.LS.DEFAULT && limitVal !== null && typeof sessionOverrideVal === 'number') {
        setPf(
          fmt(tr.appliedMaskedBySession, {
            val: i18n.formatTokens(limitVal),
            sessionVal: i18n.formatTokens(sessionOverrideVal),
          }),
          false,
        );
      } else if (limitVal !== null && hostMax > 0 && limitVal > hostMax) {
        setPf(
          fmt(tr.appliedClamped, {
            val: i18n.formatTokens(limitVal),
            max: i18n.formatTokens(hostMax),
          }),
          false,
        );
      } else {
        setPf(tr.applied, false);
      }
    } catch (err) {
      if (!st.disposed) setPf(formatSafeErr(err, tr.genericError), true);
    }
  }

  async function handleSaveGlobalDefault(rawInputValue) {
    if (st.disposed || locks.savingLimit) return;
    const tr = i18n.t();
    const parsedLimit = parseStrictLimitInput(rawInputValue, { allowBlank: true });
    if (!parsedLimit.ok) {
      setMf(tr.invalidLimit, true);
      return;
    }
    const limitVal = parsedLimit.value;
    try {
      await postLockedSettingsUpdate({ defaultCustomLimit: limitVal }, { resetModalDefault: true });
      if (st.disposed) return;
      const sessionOverrideVal = getSavedLimitForScope(E.LS.SESSION);
      if (limitVal !== null && typeof sessionOverrideVal === 'number') {
        setMf(
          fmt(tr.appliedMaskedBySession, {
            val: i18n.formatTokens(limitVal),
            sessionVal: i18n.formatTokens(sessionOverrideVal),
          }),
          false,
        );
      } else {
        setMf(tr.applied, false);
      }
    } catch (err) {
      if (!st.disposed) setMf(formatSafeErr(err, tr.genericError), true);
    }
  }

  async function handleSaveModelLimit(rawModelName, rawLimitValue) {
    if (st.disposed || locks.savingLimit) return;
    const tr = i18n.t();
    const model = String(rawModelName || '').trim();
    if (!model || model.length > 128) {
      setMf(tr.invalidModelName, true);
      return;
    }
    let limitVal = null;
    if (rawLimitValue !== null) {
      const parsedLimit = parseStrictLimitInput(rawLimitValue, { allowBlank: false });
      if (!parsedLimit.ok) {
        setMf(tr.invalidLimit, true);
        return;
      }
      limitVal = parsedLimit.value;
    }
    try {
      await postLockedSettingsUpdate({ modelLimit: { model, limit: limitVal } });
      if (st.disposed) return;
      if (limitVal !== null) {
        modalDraft.modelNameInput = '';
        modalDraft.modelLimitInput = '';
        modalDraft.modelPreset = '';
      }
      setMf(tr.applied, false);
    } catch (err) {
      if (!st.disposed) setMf(formatSafeErr(err, tr.genericError), true);
    }
  }

  async function handleClearCurrentSessionLimit() {
    if (st.disposed || locks.savingLimit) return;
    const tr = i18n.t();
    const sid = getSessionId();
    if (!sid) {
      setMf(tr.noActiveSession, true);
      return;
    }
    try {
      await postLockedSettingsUpdate({ sessionLimit: { sessionId: sid, limit: null } });
      if (st.disposed) return;
      setMf(tr.applied, false);
    } catch (err) {
      if (!st.disposed) setMf(formatSafeErr(err, tr.genericError), true);
    }
  }

  async function handleToggleAutoCompact(nextValue) {
    if (st.disposed || st.savingAutoCompact || locks.savingLimit || locks.importingSettings) return;
    st.savingAutoCompact = true;
    const reqEpoch = settingsMutEpoch;
    const prev = sh.autoCompactEnabled;
    const next = typeof nextValue === 'boolean' ? nextValue : !prev;
    sh.autoCompactEnabled = next;
    render();
    try {
      const updated = await api.post(
        E.AP.SETTINGS_UPDATE,
        { autoCompact: next },
        hp?.lifecycleSignal || undefined,
      );
      if (st.disposed) return;
      settingsMutEpoch += 1;
      if (isFn(onSettingsChanged)) onSettingsChanged(updated);
      setSf(i18n.t().applied, false);
    } catch (err) {
      if (settingsMutEpoch === reqEpoch) {
        sh.autoCompactEnabled = prev;
      }
      if (!st.disposed) {
        render();
        setSf(formatSafeErr(err, i18n.t().genericError), true);
      }
    } finally {
      st.savingAutoCompact = false;
    }
  }

  async function handleSetAutoCompactWhileRunning(nextMode) {
    if (st.disposed || st.savingAutoCompactMode || locks.savingLimit || locks.importingSettings) return;
    const prev = sh.autoCompactWhileRunning === E.AC.DEFER ? E.AC.DEFER : E.AC.RESUME;
    const next = nextMode === E.AC.DEFER ? E.AC.DEFER : E.AC.RESUME;
    if (next === prev) return;
    st.savingAutoCompactMode = true;
    const reqEpoch = settingsMutEpoch;
    sh.autoCompactWhileRunning = next;
    render();
    try {
      const updated = await api.post(
        E.AP.SETTINGS_UPDATE,
        { autoCompactWhileRunning: next },
        hp?.lifecycleSignal || undefined,
      );
      if (st.disposed) return;
      settingsMutEpoch += 1;
      if (st.snapshot && typeof st.snapshot === 'object') {
        st.snapshot.autoCompactWhileRunning = next;
      }
      if (isFn(onSettingsChanged)) onSettingsChanged(updated);
      setSf(i18n.t().applied, false);
    } catch (err) {
      if (settingsMutEpoch === reqEpoch) {
        sh.autoCompactWhileRunning = prev;
      }
      if (!st.disposed) {
        render();
        setSf(formatSafeErr(err, i18n.t().genericError), true);
      }
    } finally {
      st.savingAutoCompactMode = false;
    }
  }

  barView.ctxBtn.addEventListener('click', (ev) => {
    if (!ev || ev.isTrusted !== true) return;
    if (isRemoteWeb && (!isBridgeOn() || !isApiConfigured())) {
      openContextPopup(barView.ctxBtn, E.PT.SETTINGS);
      return;
    }
    openContextPopup(barView.ctxBtn, E.PT.CONTEXT);
  });
  barView.settingsBtn.addEventListener('click', (ev) => {
    if (!ev || ev.isTrusted !== true) return;
    openContextPopup(barView.settingsBtn, E.PT.SETTINGS);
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
        st.updUnsub = unsub;
      } else if (unsub && isFn(unsub.dispose)) {
        st.updUnsub = () => unsub.dispose();
      }
    } catch (updErr) {
      logWarn('onUpdateStatusChange', updErr);
    }
  }

  function setTargetView(nextTargetView, nextComposer = undefined) {
    const nextView = nextTargetView || null;
    const prevView = viewEl;
    const prevComposer = composerEl;
    viewEl = nextView;
    if (nextComposer !== undefined) {
      composerEl = nextComposer || null;
    } else if (!nextView) {
      composerEl = null;
    }
    const nextSid = getSessionId();
    const nextModel = readComposerModelName();
    const modelChanged = nextModel !== st.lastComposerModel;
    st.lastComposerModel = nextModel;
    if (prevView === nextView && prevComposer === composerEl && nextSid === st.lastSessionId && !modelChanged) return;
    void refreshSnapshot();
  }

  function setBridgeError(diag) {
    const prevCode = st.bridgeErr?.code || '';
    const nextDiag =
      diag && typeof diag === 'object' && typeof diag.code === 'string' && diag.code
        ? {
            code: diag.code,
            safeSummary:
              typeof diag.safeSummary === 'string' && diag.safeSummary
                ? diag.safeSummary
                : diag.code,
          }
        : null;
    st.bridgeErr = nextDiag;
    if (nextDiag && nextDiag.code !== prevCode) {
      emitToast(
        fmt(i18n.t().bridgeError || 'Statusbar error ({code})', { code: nextDiag.code }),
        E.UV.E,
        5000,
      );
    }
    render();
  }

  function resetConnectionState() {
    st.epoch += 1;
    if (st.abortCtrl) {
      try {
        st.abortCtrl.abort();
      } catch (abErr) {
        logWarn('resetConnectionState.abort', abErr);
      }
      st.abortCtrl = null;
    }
    st.inFlight = false;
    st.inFlightPromise = null;
    st.pendingRefresh = false;
    st.snapshot = null;
    st.snapFails = 0;
    st.connErr = null;
    st.notifiedDisc = false;
    sh.quotaState = null;
    render();
  }

  function destroy() {
    if (st.disposed) return;
    st.disposed = true;
    if (timers.note !== null && timers.note !== undefined) cancelTimeout(timers.note);
    if (timers.pop !== null && timers.pop !== undefined) cancelTimeout(timers.pop);
    if (timers.mod !== null && timers.mod !== undefined) cancelTimeout(timers.mod);
    if (timers.set !== null && timers.set !== undefined) cancelTimeout(timers.set);
    if (isFn(st.updUnsub)) {
      try {
        st.updUnsub();
      } catch (unsubErr) {
        logWarn('updUnsub', unsubErr);
      }
      st.updUnsub = null;
    }
    if (st.abortCtrl) {
      try {
        st.abortCtrl.abort();
      } catch (abErr) {
        logWarn('destroy.abort', abErr);
      }
    }
    closeGlobalModal();
    closeContextPopup();
    if (ov.setV) {
      try {
        ov.setV.dispose();
      } catch (dispErr) {
        logWarn('destroy.setV', dispErr);
      }
      ov.setV = null;
    }
    ov.setOv = null;
    if (ov.setH && isFn(ov.setH.dispose)) {
      try {
        ov.setH.dispose();
      } catch (dispErr) {
        logWarn('destroy.setH', dispErr);
      }
    }
    ov.setH = null;
    ov.setOpen = false;
    try {
      if (isFn(barView.barEl?.remove)) barView.barEl.remove();
    } catch (rmErr) {
      logWarn('destroy.barEl.remove', rmErr);
    }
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
    setBridgeError,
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
