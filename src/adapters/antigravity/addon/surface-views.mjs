import { RENDERER_ENUMS as E } from './enums.mjs';

/**
 * Tier-3 Shadow-DOM Canvas Surface Views for AddonManifest.v4 (SRP / DIP).
 *
 * Renders two cohesive, token-aware surfaces using pure DOM construction (`createElement` + `textContent`
 * ONLY; zero HTML sinks, zero raw `<style>` tags):
 * 1. `mountQuickPopover` — Compact 2-tab (`Context` | `Settings`) anchored popover above the statusbar.
 * 2. `mountSettingsCanvas` — Full unified Settings & Global Context Limits canvas (used inline inside
 *    Antigravity Settings, standalone modal from Addon Manager / Command Palette, and `openGlobalLimits`).
 *
 * Security & Accessibility Invariants:
 * - Fail-closed `if (!ev || ev.isTrusted !== true) return;` on every interactive click/key handler.
 * - Korean IME-safe Enter handling (`ev.isComposing || ev.keyCode === 229`).
 * - Focus-preserving in-place DOM patching across live 1-second snapshot polls.
 * - Keyboard-accessible tablist (`ArrowLeft`/`ArrowRight`/`Home`/`End`), `role="switch"`, `role="status"`.
 */

/**
 * Creates the Tier-3 Shadow-DOM Canvas surface builders (`mountQuickPopover`, `mountSettingsCanvas`).
 *
 * @param {{
 *   doc: Document,
 *   i18n: Record<string, unknown>,
 *   presets?: number[],
 *   injectOverlayStyle?: ((shadowRoot: ShadowRoot) => void) | null,
 * }} deps
 * @returns {{
 *   mountQuickPopover: (root: Element, opts?: Record<string, unknown>) => Record<string, unknown>,
 *   mountSettingsCanvas: (root: Element, opts?: Record<string, unknown>) => Record<string, unknown>,
 * }}
 */
export function createSurfaceViews({ doc, i18n, presets, injectOverlayStyle = null }) {

  const isFn = (v) => typeof v === 'function';
  const ownHas = Object.hasOwn;
  const hasOwn = (obj, key) => obj !== null && (typeof obj === 'object' || typeof obj === 'function') && ownHas(obj, key);
  const isPosFinite = (v) => typeof v === 'number' && Number.isFinite(v) && v > 0;
  const isNonNegFinite = (v) => typeof v === 'number' && Number.isFinite(v) && v >= 0;
  const PRESETS =
    Array.isArray(presets) && presets.length > 0
      ? presets
      : [32000, 64000, 128000, 200000, 256000, 384000, 512000, 980000];

  const BREAKDOWN_CLASSES = [
    'agy-bd-bar--c1',
    'agy-bd-bar--c2',
    'agy-bd-bar--c3',
    'agy-bd-bar--c4',
    'agy-bd-bar--c5',
  ];

  function createSafeElement(tag) {
    if (tag === 'button') return doc.createElement('button');
    if (tag === 'span') return doc.createElement('span');
    if (tag === 'input') return doc.createElement('input');
    if (tag === 'section') return doc.createElement('section');
    if (tag === 'h2') return doc.createElement('h2');
    if (tag === 'h3') return doc.createElement('h3');
    if (tag === 'p') return doc.createElement('p');
    return doc.createElement('div');
  }

  function createEl(tag, className = '', text = '') {
    const el = createSafeElement(tag);
    if (className) el.className = className;
    if (text) el.textContent = text;
    return el;
  }

  function setNodeId(el, nodeId) {
    if (!el || !nodeId) return el;
    el.setAttribute('data-ag-node-id', nodeId);
    return el;
  }

  function elId(tag, cls, id) {
    return setNodeId(createEl(tag, cls), id);
  }

  function indexSurfaceNodes(rootEl) {
    const map = new Map();
    if (!rootEl) return map;
    const stack = [rootEl];
    while (stack.length > 0) {
      const cur = stack.pop();
      if (!cur || cur.nodeType !== 1) continue;
      if (isFn(cur.getAttribute)) {
        const nid = cur.getAttribute('data-ag-node-id');
        if (nid) map.set(nid, cur);
      }
      const kids = cur.childNodes;
      if (kids) {
        for (const ch of kids) {
          stack.push(ch);
        }
      }
    }
    return map;
  }

  function createBtn(className, nodeId, onClick, text = '') {
    const btn = setNodeId(createEl('button', className, text), nodeId);
    btn.type = 'button';
    if (isFn(onClick)) {
      btn.addEventListener('click', (ev) => {
        if (!isTrustedEvent(ev)) return;
        onClick(ev);
      });
    }
    return btn;
  }

  function setText(el, text) {
    const next = String(text ?? '');
    if (el && el.textContent !== next) {
      el.textContent = next;
    }
  }

  function setHidden(el, hidden) {
    if (!el) return;
    const next = Boolean(hidden);
    if (next) {
      el.setAttribute('hidden', 'true');
      el.hidden = true;
    } else {
      if (isFn(el.removeAttribute)) {
        el.removeAttribute('hidden');
      }
      el.hidden = false;
    }
  }

  function isElementFocused(el) {
    if (!el) return false;
    if (doc && doc.activeElement === el) return true;
    if (isFn(el.getRootNode)) {
      try {
        const root = el.getRootNode();
        if (root && root.activeElement === el) return true;
      } catch (rootErr) {
        if (typeof console !== 'undefined' && typeof console.warn === 'function') {
          console.warn('[statusbar] getRootNode:', rootErr?.message || rootErr);
        }
      }
    }
    return false;
  }

  function syncInputValue(inputEl, nextVal) {
    if (!inputEl || isElementFocused(inputEl)) return;
    const str = String(nextVal ?? '');
    if (inputEl.value !== str) {
      inputEl.value = str;
    }
  }

  function isTrustedEvent(ev) {
    return Boolean(ev && ev.isTrusted === true);
  }

  function bindTrustedEnterInput(inputEl, onEnter, resetters) {
    let composing = false;
    let lastEndAt = 0;
    const reset = () => {
      composing = false;
      lastEndAt = 0;
    };
    if (Array.isArray(resetters)) resetters.push(reset);
    inputEl.addEventListener('compositionstart', (ev) => {
      if (!isTrustedEvent(ev)) return;
      composing = true;
    });
    inputEl.addEventListener('compositionend', (ev) => {
      if (!isTrustedEvent(ev)) return;
      composing = false;
      lastEndAt = Date.now();
    });
    inputEl.addEventListener('blur', reset);
    inputEl.addEventListener('keydown', (ev) => {
      if (!isTrustedEvent(ev)) return;
      if (ev.key !== 'Enter') return;
      if (ev.isComposing || ev.keyCode === 229 || composing) return;
      if (Date.now() - lastEndAt < 50) return;
      ev.preventDefault?.();
      if (isFn(onEnter)) onEnter();
    });
    return reset;
  }

  function resolvePillVariantClass(variant) {
    if (variant === E.UV.S) return 'agy-pill agy-pill--success';
    if (variant === E.UV.D || variant === E.UV.E) return 'agy-pill agy-pill--danger';
    if (variant === E.UV.W || variant === E.UV.WN) return 'agy-pill agy-pill--warn';
    if (variant === E.UV.A) return 'agy-pill agy-pill--accent';
    return 'agy-pill';
  }

  function formatCompactPresetLabel(value) {
    if (value >= 1000000) return `${(value / 1000000).toFixed(1)}M`;
    return `${Math.round(value / 1000)}K`;
  }

  function buildLimitStatusText(snap) {
    if (!snap) return '';
    const tr = i18n.t();
    const rawMax = (hasOwn(snap, 'maxContextTokens') ? snap.maxContextTokens : undefined);
    const maxTokens = isPosFinite(rawMax) ? rawMax : 0;
    const rawCustom = (hasOwn(snap, 'customLimit') ? snap.customLimit : undefined);
    if ((hasOwn(snap, 'isClampedByHost') ? snap.isClampedByHost : undefined) && isPosFinite(rawCustom) && maxTokens > 0) {
      return i18n.formatTemplate(tr.limitStatusClamped, {
        custom: i18n.formatTokens(rawCustom),
        max: i18n.formatTokens(maxTokens),
      });
    }
    if (maxTokens > 0) {
      return i18n.formatTemplate(tr.limitStatusMaxOnly, {
        max: i18n.formatTokens(maxTokens),
      });
    }
    return '';
  }

  function resolveSourceLabel(snap, tr) {
    if (!snap) return tr.sourceHost;
    const src = (hasOwn(snap, 'limitSource') ? snap.limitSource : undefined);
    if (src === E.LS.SESSION) return tr.sourceSession;
    if (src === E.LS.MODEL) return tr.sourceModel;
    if (src === E.LS.DEFAULT) return tr.sourceDefault;
    return tr.sourceHost;
  }

  function createBanner(nodeId) {
    const el = elId('div', 'agy-banner', nodeId);
    const textEl = createEl('span');
    el.appendChild(textEl);
    setHidden(el, true);

    function sync({ text = '', variant = E.UV.I } = {}) {
      const hasText = Boolean(text);
      setHidden(el, !hasText);
      if (!hasText) return;
      setText(textEl, text);
      const isDanger = variant === E.UV.D || variant === E.UV.E;
      const isWarn = variant === E.UV.W || variant === E.UV.WN;
      const isSuccess = variant === E.UV.S;
      el.setAttribute('data-variant', variant);
      el.setAttribute('role', isDanger || isWarn ? 'alert' : 'status');
      el.setAttribute('aria-live', isDanger ? 'assertive' : 'polite');
      const modifier = isDanger
        ? ' agy-banner--danger'
        : isWarn
          ? ' agy-banner--warn'
          : isSuccess
            ? ' agy-banner--success'
            : '';
      el.className = `agy-banner${modifier}`;
    }

    return { el, sync };
  }

  function createSegmentedControl({ nodeId, fullWidth = false, getAriaLabel = null, onSelect }) {
    const el = elId('div', fullWidth ? 'agy-seg agy-seg--full' : 'agy-seg', nodeId);
    el.setAttribute('role', 'group');
    const resolveLabel = () => (typeof getAriaLabel === 'function' ? getAriaLabel() : '') || i18n.t().settingsTitle || nodeId;
    el.setAttribute('aria-label', resolveLabel());
    const buttons = new Map();

    function ensureOptions(options) {
      const nextKey = options.map((o) => o.value).join('|');
      if (el.getAttribute('data-opt-key') === nextKey) {
        for (const opt of options) {
          const btn = buttons.get(opt.value);
          if (btn) setText(btn, opt.label);
        }
        return;
      }
      el.setAttribute('data-opt-key', nextKey);
      while (el.firstChild) el.removeChild(el.firstChild);
      buttons.clear();
      for (const opt of options) {
        const btn = createBtn(
          'agy-seg-btn',
          null,
          () => {
            if (!btn.disabled && isFn(onSelect)) onSelect(opt.value);
          },
          opt.label,
        );
        btn.setAttribute('data-ag-segment-value', opt.value);
        btn.setAttribute('aria-pressed', 'false');
        buttons.set(opt.value, btn);
        el.appendChild(btn);
      }
    }

    function sync({ options = [], value = '', disabled = false }) {
      el.setAttribute('aria-label', resolveLabel());
      ensureOptions(options);
      const active = String(value ?? '');
      for (const [optVal, btn] of buttons.entries()) {
        btn.setAttribute('aria-pressed', optVal === active ? 'true' : 'false');
        btn.disabled = Boolean(disabled);
      }
    }

    return { el, sync };
  }

  function createPresetChipRow({ nodeId, includeDefault = true, onPick }) {
    const el = elId('div', 'agy-chips', nodeId);
    el.setAttribute('role', 'group');
    el.setAttribute('aria-label', i18n.t().limitTitle || nodeId);
    let defBtn = null;

    if (includeDefault) {
      defBtn = createBtn(
        'agy-chip',
        null,
        () => {
          if (isFn(onPick)) onPick('');
        },
        i18n.t().defaultPresetChip,
      );
      defBtn.setAttribute('data-preset-value', '');
      defBtn.setAttribute('aria-pressed', 'false');
      el.appendChild(defBtn);
    }
    for (let i = 0; i < PRESETS.length; i += 1) {
      const p = PRESETS[i];
      const strVal = String(p);
      const btn = createBtn(
        'agy-chip',
        null,
        () => {
          if (isFn(onPick)) onPick(strVal);
        },
        formatCompactPresetLabel(p),
      );
      btn.setAttribute('data-preset-value', strVal);
      btn.setAttribute('aria-pressed', 'false');
      el.appendChild(btn);
    }

    function sync({ activeValue = '', maxTokens = 0 }) {
      const tr = i18n.t();
      el.setAttribute('aria-label', tr.limitTitle || nodeId);
      const activeStr = String(activeValue ?? '');
      const kids = el.childNodes;
      if (!kids) return;
      for (const btn of kids) {
        if (!btn || !isFn(btn.getAttribute)) continue;
        const strVal = String(btn.getAttribute('data-preset-value') ?? '');
        if (strVal === '') {
          setText(btn, tr.defaultPresetChip);
          btn.title = tr.hostDefault;
          btn.setAttribute('aria-pressed', activeStr === '' ? 'true' : 'false');
          continue;
        }
        const p = Number(strVal);
        const overMax = typeof maxTokens === 'number' && maxTokens > 0 && p > maxTokens;
        btn.className = overMax ? 'agy-chip agy-chip--over' : 'agy-chip';
        btn.title = overMax
          ? `${p.toLocaleString()} (${i18n.formatTemplate(tr.overModelMax, { max: i18n.formatTokens(maxTokens) })})`
          : p.toLocaleString();
        btn.setAttribute('aria-pressed', activeStr === strVal ? 'true' : 'false');
      }
    }

    return { el, sync };
  }

  function createRemoteBridgeSection(onOpenHostBridge) {
    const sec = elId('section', 'agy-card agy-card--compact', 'set-remote-bridge-sec');
    const head = createEl('div', 'agy-card-head');
    const titleEl = createEl('h3', 'agy-card-title');
    const badgeEl = elId('span', 'agy-pill', 'set-remote-bridge-badge');
    head.appendChild(titleEl);
    head.appendChild(badgeEl);
    const alertBanner = createBanner('set-remote-bridge-status');
    const actionsRow = createEl('div', 'agy-actions');
    const openBtn = createBtn('agy-btn agy-btn--primary agy-btn--sm', 'set-remote-bridge-open-btn', () => {
      if (isFn(onOpenHostBridge)) onOpenHostBridge();
    });
    actionsRow.appendChild(openBtn);
    setHidden(actionsRow, true);
    setHidden(openBtn, true);
    sec.appendChild(head);
    sec.appendChild(alertBanner.el);
    sec.appendChild(actionsRow);
    setHidden(sec, true);

    function sync({ isRemoteWeb, connected, canOpenDialog, badgeText, badgeVariant, statusText, statusVariant }) {
      const tr = i18n.t();
      setHidden(sec, !isRemoteWeb);
      if (!isRemoteWeb) return;
      setText(titleEl, tr.remoteBridgeTitle);
      setHidden(badgeEl, !badgeText);
      if (badgeText) {
        setText(badgeEl, badgeText);
        badgeEl.className = resolvePillVariantClass(badgeVariant);
      }
      alertBanner.sync({
        text: statusText || tr.remoteBridgeGuideDisconnected,
        variant: statusVariant || E.UV.W,
      });
      const showBtn = Boolean(canOpenDialog && isFn(onOpenHostBridge));
      setHidden(actionsRow, !showBtn);
      setHidden(openBtn, !showBtn);
      if (showBtn) {
        setText(openBtn, connected ? tr.remoteBridgeManageBtn : tr.remoteBridgeOpenBtn);
        openBtn.className = connected ? 'agy-btn agy-btn--sm' : 'agy-btn agy-btn--primary agy-btn--sm';
      }
    }

    return { el: sec, sync };
  }

  function createBackupSection({ onExportSettings, onImportSettings }) {
    const sec = elId('section', 'agy-card agy-card--compact', 'set-backup-sec');
    const titleEl = createEl('h3', 'agy-card-title');
    const actionsRow = createEl('div', 'agy-actions');
    const exportBtn = createBtn('agy-btn agy-btn--sm', 'set-export-settings-btn', () => {
      if (isFn(onExportSettings)) onExportSettings();
    });
    const importBtn = createBtn('agy-btn agy-btn--sm', 'set-import-settings-btn', () => {
      if (isFn(onImportSettings)) onImportSettings();
    });
    actionsRow.appendChild(exportBtn);
    actionsRow.appendChild(importBtn);
    sec.appendChild(titleEl);
    sec.appendChild(actionsRow);
    setHidden(sec, true);

    function sync({ canExport, canImport }) {
      const tr = i18n.t();
      const show = Boolean((canExport && onExportSettings) || (canImport && onImportSettings));
      setHidden(sec, !show);
      if (!show) return;
      setText(titleEl, tr.backupTitle);
      setHidden(exportBtn, !(canExport && onExportSettings));
      setHidden(importBtn, !(canImport && onImportSettings));
      setText(exportBtn, tr.exportSettingsBtn);
      setText(importBtn, tr.importSettingsBtn);
    }

    return { el: sec, sync };
  }

  function createCompactionSection({ onToggleAutoCompact, onSetRunningMode }) {
    const sec = elId('section', 'agy-card', 'set-compact-sec');
    const head = createEl('div', 'agy-card-head');
    const titleEl = createEl('h3', 'agy-card-title');
    head.appendChild(titleEl);
    sec.appendChild(head);

    const toggleRow = createEl('div', 'agy-switch-row');
    const toggleLabel = createEl('span', 'agy-switch-label');
    const toggleBtn = elId('button', 'agy-switch', 'set-autocompact-toggle');
    toggleBtn.type = 'button';
    toggleBtn.setAttribute('role', 'switch');
    toggleBtn.setAttribute('aria-checked', 'true');
    const thumb = createEl('span', 'agy-switch-thumb');
    toggleBtn.appendChild(thumb);
    toggleBtn.addEventListener('click', (ev) => {
      if (!isTrustedEvent(ev)) return;
      const cur = toggleBtn.getAttribute('aria-checked') === 'true';
      if (isFn(onToggleAutoCompact)) onToggleAutoCompact(!cur);
    });
    toggleRow.appendChild(toggleLabel);
    toggleRow.appendChild(toggleBtn);
    sec.appendChild(toggleRow);

    const modeGroup = createEl('div', 'agy-field-group');
    const modeLabel = createEl('span', 'agy-field-label');
    const modeSeg = createSegmentedControl({
      nodeId: 'set-autocompact-mode',
      fullWidth: true,
      getAriaLabel: () => i18n.t().autoCompactRunningModeLabel,
      onSelect: onSetRunningMode,
    });
    modeGroup.appendChild(modeLabel);
    modeGroup.appendChild(modeSeg.el);
    sec.appendChild(modeGroup);

    const silentNote = elId('p', 'agy-card-desc', 'set-compact-silent-note');
    sec.appendChild(silentNote);

    function sync({ autoCompact, autoCompactWhileRunning }) {
      const tr = i18n.t();
      setText(titleEl, tr.compactionSettingsTitle);
      setText(toggleLabel, tr.autoCompactLabel);
      toggleBtn.setAttribute('aria-label', tr.autoCompactLabel);
      toggleBtn.setAttribute('aria-checked', autoCompact ? 'true' : 'false');
      setHidden(modeGroup, !autoCompact);
      setText(modeLabel, tr.autoCompactRunningModeLabel);
      modeSeg.sync({
        value: autoCompactWhileRunning === E.AC.DEFER ? E.AC.DEFER : E.AC.RESUME,
        options: [
          { value: E.AC.RESUME, label: tr.autoCompactModeResume },
          { value: E.AC.DEFER, label: tr.autoCompactModeDefer },
        ],
      });
      setText(silentNote, tr.compactSilentNote);
    }

    return { el: sec, sync };
  }

  function createAddonsSection({ onToggleAddon, onRemoveAddon }) {
    const sec = elId('section', 'agy-card', 'set-addons-sec');
    const head = createEl('div', 'agy-card-head');
    const titleEl = createEl('h3', 'agy-card-title');
    const countPill = createEl('span', 'agy-pill');
    head.appendChild(titleEl);
    head.appendChild(countPill);
    sec.appendChild(head);

    const listEl = elId('div', 'agy-list', 'set-addons-list');
    const emptyEl = elId('p', 'agy-card-desc', 'set-addons-empty');
    sec.appendChild(listEl);
    sec.appendChild(emptyEl);

    const rowMap = new Map();

    function createAddonRow(itemKey, item) {
      const row = createEl('div', 'agy-list-row');
      const main = createEl('div', 'agy-list-main');
      const labelEl = createEl('span', 'agy-list-title');
      const sourceEl = createEl('span', 'agy-list-sub');
      main.appendChild(labelEl);
      main.appendChild(sourceEl);
      const actions = createEl('div', 'agy-row-actions');
      row.appendChild(main);
      row.appendChild(actions);

      const ref = {
        key: itemKey,
        row,
        labelEl,
        sourceEl,
        actions,
        item,
        badgeEl: null,
        togBtn: null,
        delBtn: null,
      };

      if ((hasOwn(item, 'delegated') ? item.delegated : undefined)) {
        ref.badgeEl = createEl('span', 'agy-pill agy-pill--success');
        actions.appendChild(ref.badgeEl);
      } else {
        ref.togBtn = createBtn('agy-btn agy-btn--sm', null, () => {
          if (isFn(onToggleAddon)) {
            onToggleAddon((hasOwn(ref.item, 'id') ? ref.item.id : undefined), !(hasOwn(ref.item, 'enabled') ? ref.item.enabled : undefined), Boolean((hasOwn(ref.item, 'runtime') ? ref.item.runtime : undefined)));
          }
        });
        ref.delBtn = createBtn('agy-btn agy-btn--sm agy-btn--danger', null, () => {
          if (isFn(onRemoveAddon)) onRemoveAddon((hasOwn(ref.item, 'id') ? ref.item.id : undefined), Boolean((hasOwn(ref.item, 'runtime') ? ref.item.runtime : undefined)));
        });
        actions.appendChild(ref.togBtn);
        actions.appendChild(ref.delBtn);
      }
      return ref;
    }

    function sync({ addonsList = [] }) {
      const tr = i18n.t();
      const visible = Array.isArray(addonsList) ? addonsList.slice(0, 25) : [];
      setText(titleEl, tr.addonsTitle);
      setText(countPill, String(visible.length));
      setHidden(countPill, visible.length === 0);
      setHidden(emptyEl, visible.length > 0);
      setText(emptyEl, tr.addonEmpty);
      setHidden(listEl, visible.length === 0);

      const nextKeys = new Set();
      for (const item of visible) {
        const isDelegated = Boolean((hasOwn(item, 'delegated') ? item.delegated : undefined));
        const isRuntime = Boolean((hasOwn(item, 'runtime') ? item.runtime : undefined));
        const itemId = (hasOwn(item, 'id') ? item.id : undefined);
        const itemLabel = String((hasOwn(item, 'label') ? item.label : undefined) ?? '');
        const itemSource = (hasOwn(item, 'source') ? item.source : undefined) || E.AS.P;
        const itemEnabled = Boolean((hasOwn(item, 'enabled') ? item.enabled : undefined));
        const key = `${isDelegated ? 'd' : isRuntime ? 'r' : 'p'}:${itemId}`;
        nextKeys.add(key);
        let ref = rowMap.get(key);
        if (!ref) {
          ref = createAddonRow(key, item);
          rowMap.set(key, ref);
        }
        ref.item = item;
        setText(ref.labelEl, itemLabel);
        setText(ref.sourceEl, itemSource);
        if (ref.badgeEl) {
          setText(ref.badgeEl, tr.addonLinked);
        }
        if (ref.togBtn) {
          const togLabel = itemEnabled ? tr.addonOn : tr.addonOff;
          setText(ref.togBtn, togLabel);
          ref.togBtn.setAttribute('aria-pressed', itemEnabled ? 'true' : 'false');
          ref.togBtn.setAttribute('aria-label', `${itemLabel}: ${togLabel}`);
          ref.togBtn.className = itemEnabled
            ? 'agy-btn agy-btn--sm agy-btn--primary'
            : 'agy-btn agy-btn--sm';
        }
        if (ref.delBtn) {
          setText(ref.delBtn, tr.delBtn);
          ref.delBtn.setAttribute('aria-label', `${itemLabel}: ${tr.delBtn}`);
        }
      }

      for (const [k, ref] of Array.from(rowMap.entries())) {
        if (!nextKeys.has(k)) {
          if (ref.row.parentNode === listEl) listEl.removeChild(ref.row);
          rowMap.delete(k);
        }
      }

      let cursorIdx = 0;
      for (const item of visible) {
        const key = `${(hasOwn(item, 'delegated') ? item.delegated : undefined) ? 'd' : (hasOwn(item, 'runtime') ? item.runtime : undefined) ? 'r' : 'p'}:${(hasOwn(item, 'id') ? item.id : undefined)}`;
        const ref = rowMap.get(key);
        if (!ref) continue;
        const currentAtIdx = listEl.childNodes[cursorIdx] || null;
        if (currentAtIdx !== ref.row) {
          if (isFn(listEl.insertBefore)) {
            listEl.insertBefore(ref.row, currentAtIdx);
          } else {
            listEl.appendChild(ref.row);
          }
        }
        cursorIdx += 1;
      }
    }

    return { el: sec, sync };
  }

  function createUpdatesSection({ onCheckUpdates, onApplyUpdate, onOpenReleaseNotes } = {}) {
    const sec = elId('section', 'agy-card agy-card--compact', 'set-updates-sec');
    const head = createEl('div', 'agy-card-head');
    const titleEl = createEl('h3', 'agy-card-title');
    const badgeEl = elId('span', 'agy-pill', 'set-update-badge');
    head.appendChild(titleEl);
    head.appendChild(badgeEl);

    const summaryEl = elId('p', 'agy-card-desc', 'set-update-summary');
    const metaEl = elId('p', 'agy-muted', 'set-update-meta');
    setHidden(metaEl, true);

    const actionsRow = createEl('div', 'agy-row-actions');
    const checkBtn = createBtn('agy-btn agy-btn--sm', 'set-update-check-btn', () => {
      if (isFn(onCheckUpdates)) onCheckUpdates();
    });

    const applyBtn = createBtn('agy-btn agy-btn--sm agy-btn--primary', 'set-update-apply-btn', () => {
      if (isFn(onApplyUpdate)) onApplyUpdate();
    });
    setHidden(applyBtn, true);

    const releaseBtn = createBtn('agy-btn agy-btn--sm agy-btn--ghost', 'set-update-release-btn', () => {
      if (isFn(onOpenReleaseNotes)) onOpenReleaseNotes();
    });
    setHidden(releaseBtn, true);

    actionsRow.appendChild(checkBtn);
    actionsRow.appendChild(applyBtn);
    actionsRow.appendChild(releaseBtn);

    sec.appendChild(head);
    sec.appendChild(summaryEl);
    sec.appendChild(metaEl);
    sec.appendChild(actionsRow);
    setHidden(sec, true);

    function sync(updateInfo) {
      const tr = i18n.t();
      const visible = Boolean((hasOwn(updateInfo, 'visible') ? updateInfo.visible : undefined));
      setHidden(sec, !visible);
      if (!visible) return;

      setText(titleEl, tr.updatesTitle);
      setText(badgeEl, (hasOwn(updateInfo, 'badgeText') ? updateInfo.badgeText : undefined) || '');
      badgeEl.className = resolvePillVariantClass((hasOwn(updateInfo, 'badgeVariant') ? updateInfo.badgeVariant : undefined));
      setText(summaryEl, (hasOwn(updateInfo, 'summaryText') ? updateInfo.summaryText : undefined) || '');

      const metaText = (hasOwn(updateInfo, 'metaText') ? updateInfo.metaText : undefined);
      const hasMeta = Boolean(metaText);
      setHidden(metaEl, !hasMeta);
      if (hasMeta) setText(metaEl, metaText);

      const supported = Boolean((hasOwn(updateInfo, 'supported') ? updateInfo.supported : undefined));
      const checking = Boolean((hasOwn(updateInfo, 'checking') ? updateInfo.checking : undefined));
      const applying = Boolean((hasOwn(updateInfo, 'applying') ? updateInfo.applying : undefined));
      const busy = Boolean(checking || applying);

      setHidden(checkBtn, !supported);
      if (supported) {
        setText(checkBtn, checking ? tr.updateChecking : tr.updateCheckBtn);
        checkBtn.disabled = busy;
      }

      const showApply = Boolean(supported && (hasOwn(updateInfo, 'canApply') ? updateInfo.canApply : undefined));
      setHidden(applyBtn, !showApply);
      if (showApply) {
        setText(
          applyBtn,
          applying
            ? tr.updateApplying
            : i18n.formatTemplate(tr.updateApplyBtn, { ver: (hasOwn(updateInfo, 'latestVersion') ? updateInfo.latestVersion : undefined) || '' }),
        );
        applyBtn.disabled = busy;
      }

      const showRelease = Boolean((hasOwn(updateInfo, 'canOpenReleaseNotes') ? updateInfo.canOpenReleaseNotes : undefined));
      setHidden(releaseBtn, !showRelease);
      if (showRelease) {
        setText(releaseBtn, tr.updateReleaseNotesBtn);
      }
      setHidden(actionsRow, !supported && !showRelease);
    }

    return { el: sec, sync };
  }

  function createBreakdownList() {
    const listEl = elId('div', 'agy-bd-list', 'ctx-breakdown-list');
    const emptyEl = elId('p', 'agy-card-desc', 'ctx-bd-empty');
    const rows = [];

    function ensureRow(idx) {
      if (rows[idx]) return rows[idx];
      const row = createEl('div', 'agy-bd-row');
      const meta = createEl('div', 'agy-bd-meta');
      const labelEl = createEl('span', 'agy-bd-label');
      const valEl = createEl('span', 'agy-bd-val');
      meta.appendChild(labelEl);
      meta.appendChild(valEl);
      const track = createEl('div', 'agy-bd-track');
      const bar = createEl('div', `agy-bd-bar ${BREAKDOWN_CLASSES[idx % BREAKDOWN_CLASSES.length]}`);
      track.appendChild(bar);
      row.appendChild(meta);
      row.appendChild(track);
      const ref = { row, labelEl, valEl, bar };
      rows[idx] = ref;
      return ref;
    }

    function sync(snap) {
      const tr = i18n.t();
      const rawBdVal = (hasOwn(snap, 'tokenBreakdown') ? snap.tokenBreakdown : undefined);
      const rawBd = Array.isArray(rawBdVal) ? rawBdVal : [];
      const sorted = rawBd
        .filter((item) => {
          const toks = (hasOwn(item, 'tokens') ? item.tokens : undefined);
          return isPosFinite(toks);
        })
        .sort((a, b) => (hasOwn(b, 'tokens') ? b.tokens : undefined) - (hasOwn(a, 'tokens') ? a.tokens : undefined))
        .slice(0, 8);
      const rawTotal = sorted.reduce((sum, item) => sum + (hasOwn(item, 'tokens') ? item.tokens : undefined), 0);
      const total = isPosFinite(rawTotal) ? rawTotal : 1;

      setText(emptyEl, tr.breakdownEmpty);
      setHidden(emptyEl, sorted.length > 0);
      setHidden(listEl, sorted.length === 0);

      for (let i = 0; i < sorted.length; i += 1) {
        const item = sorted[i];
        const toks = (hasOwn(item, 'tokens') ? item.tokens : undefined);
        const pct = Math.min(100, Math.round((toks / total) * 100));
        const label = i18n.localizeBreakdownLabel((hasOwn(item, 'label') ? item.label : undefined) || (hasOwn(item, 'key') ? item.key : undefined) || 'Other');
        const ref = ensureRow(i);
        setText(ref.labelEl, label);
        setText(ref.valEl, `${i18n.formatTokens(toks)} (${pct}%)`);
        ref.bar.style.width = `${pct}%`;
        if (ref.row.parentNode !== listEl) {
          listEl.appendChild(ref.row);
        }
      }
      for (let i = sorted.length; i < rows.length; i += 1) {
        if (rows[i] && rows[i].row.parentNode === listEl) {
          listEl.removeChild(rows[i].row);
        }
      }
    }

    return { listEl, emptyEl, sync };
  }

  function createGlobalLimitSections({
    imeResetters,
    onClearSessionLimit,
    onDefaultPreset,
    onDefaultInput,
    onDefaultApply,
    onDefaultReset,
    onUseCurrentModel,
    onModelNameInput,
    onModelPreset,
    onModelLimitInput,
    onModelSave,
    onModelEdit,
    onModelRemove,
  }) {
    // 1. Session override warning banner (conditional)
    const overrideSec = elId('div', 'agy-banner agy-banner--warn', 'gm-override-sec');
    overrideSec.setAttribute('role', 'status');
    overrideSec.setAttribute('aria-live', 'polite');
    const overrideText = setNodeId(createEl('span'), 'gm-override-alert');
    const clearSessionBtn = createBtn('agy-btn agy-btn--sm', 'gm-clear-session-btn', () => {
      if (isFn(onClearSessionLimit)) onClearSessionLimit();
    });
    overrideSec.appendChild(overrideText);
    overrideSec.appendChild(clearSessionBtn);
    setHidden(overrideSec, true);

    // 2. All-Models Global Default card
    const defaultCard = elId('section', 'agy-card', 'gm-default-sec');
    const defaultHead = createEl('div', 'agy-card-head');
    const defaultTitle = createEl('h3', 'agy-card-title');
    const defaultStatusPill = elId('span', 'agy-pill agy-pill--accent', 'gm-default-status');
    defaultHead.appendChild(defaultTitle);
    defaultHead.appendChild(defaultStatusPill);
    const defaultHint = createEl('p', 'agy-card-desc');
    const defaultChips = createPresetChipRow({
      nodeId: 'gm-default-preset',
      includeDefault: true,
      onPick: onDefaultPreset,
    });
    const defaultForm = createEl('div', 'agy-inline-form');
    const defaultInput = elId('input', 'agy-input', 'gm-default-input');
    defaultInput.type = 'text';
    defaultInput.setAttribute('inputmode', 'numeric');
    defaultInput.setAttribute('spellcheck', 'false');
    defaultInput.addEventListener('input', () => {
      if (isFn(onDefaultInput)) onDefaultInput(defaultInput.value);
    });
    bindTrustedEnterInput(defaultInput, onDefaultApply, imeResetters);
    const defaultApplyBtn = createBtn('agy-btn agy-btn--primary', 'gm-default-apply-btn', () => {
      if (isFn(onDefaultApply)) onDefaultApply();
    });
    const defaultResetBtn = createBtn('agy-btn', 'gm-default-reset-btn', () => {
      if (isFn(onDefaultReset)) onDefaultReset();
    });
    defaultForm.appendChild(defaultInput);
    defaultForm.appendChild(defaultApplyBtn);
    defaultForm.appendChild(defaultResetBtn);
    defaultCard.appendChild(defaultHead);
    defaultCard.appendChild(defaultHint);
    defaultCard.appendChild(defaultChips.el);
    defaultCard.appendChild(defaultForm);

    // 3. Per-Model Global Limits card
    const modelCard = elId('section', 'agy-card', 'gm-model-sec');
    const modelHead = createEl('div', 'agy-card-head');
    const modelTitle = createEl('h3', 'agy-card-title');
    const useCurrentBtn = elId('button', 'agy-btn agy-btn--sm', 'gm-use-current-model-btn');
    useCurrentBtn.type = 'button';
    useCurrentBtn.addEventListener('click', (ev) => {
      if (!isTrustedEvent(ev) || useCurrentBtn.disabled) return;
      if (isFn(onUseCurrentModel)) onUseCurrentModel();
    });
    modelHead.appendChild(modelTitle);
    modelHead.appendChild(useCurrentBtn);
    const modelHint = createEl('p', 'agy-card-desc');

    const modelNameInput = elId('input', 'agy-input', 'gm-model-name-input');
    modelNameInput.type = 'text';
    modelNameInput.setAttribute('spellcheck', 'false');
    modelNameInput.addEventListener('input', () => {
      if (isFn(onModelNameInput)) onModelNameInput(modelNameInput.value);
    });

    const modelChips = createPresetChipRow({
      nodeId: 'gm-model-preset',
      includeDefault: false,
      onPick: onModelPreset,
    });

    const modelLimitForm = createEl('div', 'agy-inline-form');
    const modelLimitInput = elId('input', 'agy-input', 'gm-model-limit-input');
    modelLimitInput.type = 'text';
    modelLimitInput.setAttribute('inputmode', 'numeric');
    modelLimitInput.setAttribute('spellcheck', 'false');
    modelLimitInput.addEventListener('input', () => {
      if (isFn(onModelLimitInput)) onModelLimitInput(modelLimitInput.value);
    });
    bindTrustedEnterInput(modelLimitInput, onModelSave, imeResetters);
    const modelSaveBtn = createBtn('agy-btn agy-btn--primary', 'gm-model-save-btn', () => {
      if (isFn(onModelSave)) onModelSave();
    });
    modelLimitForm.appendChild(modelLimitInput);
    modelLimitForm.appendChild(modelSaveBtn);

    const divider = createEl('div', 'agy-divider');
    const modelsList = elId('div', 'agy-list', 'gm-models-list');
    const modelsEmpty = elId('p', 'agy-card-desc', 'gm-models-empty');

    modelCard.appendChild(modelHead);
    modelCard.appendChild(modelHint);
    modelCard.appendChild(modelNameInput);
    modelCard.appendChild(modelChips.el);
    modelCard.appendChild(modelLimitForm);
    modelCard.appendChild(divider);
    modelCard.appendChild(modelsList);
    modelCard.appendChild(modelsEmpty);

    const modelRowMap = new Map();

    function createModelRow(modelKey, limitVal) {
      const row = createEl('div', 'agy-list-row');
      const main = createEl('div', 'agy-list-main');
      const nameEl = createEl('span', 'agy-list-title');
      const valEl = createEl('span', 'agy-list-sub');
      main.appendChild(nameEl);
      main.appendChild(valEl);
      const actions = createEl('div', 'agy-row-actions');
      const ref = { key: modelKey, row, nameEl, valEl, editBtn: null, delBtn: null, model: modelKey, limit: limitVal };
      ref.editBtn = createBtn('agy-btn agy-btn--sm', null, () => {
        if (isFn(onModelEdit)) onModelEdit({ model: ref.model, limit: ref.limit });
      });
      ref.delBtn = createBtn('agy-btn agy-btn--sm agy-btn--danger', null, () => {
        if (isFn(onModelRemove)) onModelRemove(ref.model);
      });
      actions.appendChild(ref.editBtn);
      actions.appendChild(ref.delBtn);
      row.appendChild(main);
      row.appendChild(actions);
      return ref;
    }

    function sync(data) {
      const tr = i18n.t();
      const sessionOverrideLimit = (hasOwn(data, 'sessionOverrideLimit') ? data.sessionOverrideLimit : undefined);
      const hasSessionOverride = isPosFinite(sessionOverrideLimit);
      setHidden(overrideSec, !hasSessionOverride);
      if (hasSessionOverride) {
        setText(
          overrideText,
          i18n.formatTemplate(tr.sessionOverrideWarning, {
            val: i18n.formatTokens(sessionOverrideLimit),
          }),
        );
        setText(clearSessionBtn, tr.clearSessionLimit);
      }

      setText(defaultTitle, tr.globalDefaultCardTitle);
      setText(defaultHint, tr.globalDefaultCardHint);
      const defaultCustomLimit = (hasOwn(data, 'defaultCustomLimit') ? data.defaultCustomLimit : undefined);
      if (isPosFinite(defaultCustomLimit)) {
        setText(
          defaultStatusPill,
          i18n.formatTemplate(tr.globalDefaultCurrent, {
            val: i18n.formatTokens(defaultCustomLimit),
          }),
        );
        defaultStatusPill.className = 'agy-pill agy-pill--accent';
      } else {
        setText(defaultStatusPill, tr.globalDefaultUnset);
        defaultStatusPill.className = 'agy-pill';
      }
      defaultChips.sync({ activeValue: (hasOwn(data, 'defaultPreset') ? data.defaultPreset : undefined) || '', maxTokens: 0 });
      defaultInput.placeholder = tr.limitPlaceholder;
      defaultInput.setAttribute('aria-label', tr.globalDefaultCardTitle);
      syncInputValue(defaultInput, (hasOwn(data, 'defaultLimitInput') ? data.defaultLimitInput : undefined) || '');
      setText(defaultApplyBtn, tr.apply);
      setText(defaultResetBtn, tr.reset);

      setText(modelTitle, tr.modelLimitsCardTitle);
      setText(modelHint, tr.modelLimitsCardHint);
      setText(useCurrentBtn, tr.useCurrentModel);
      const currentModelName = (hasOwn(data, 'currentModelName') ? data.currentModelName : undefined);
      useCurrentBtn.disabled = !Boolean(currentModelName && String(currentModelName).trim());
      modelNameInput.placeholder = tr.modelNamePlaceholder;
      modelNameInput.setAttribute('aria-label', tr.model);
      syncInputValue(modelNameInput, (hasOwn(data, 'modelNameInput') ? data.modelNameInput : undefined) || '');
      modelChips.sync({ activeValue: (hasOwn(data, 'modelPreset') ? data.modelPreset : undefined) || '', maxTokens: 0 });
      modelLimitInput.placeholder = tr.limitPlaceholder;
      modelLimitInput.setAttribute('aria-label', tr.limitTitle);
      syncInputValue(modelLimitInput, (hasOwn(data, 'modelLimitInput') ? data.modelLimitInput : undefined) || '');
      setText(modelSaveBtn, tr.save);

      const sortedModels = [];
      const rawModelLimits = (hasOwn(data, 'modelLimits') ? data.modelLimits : undefined);
      if (Array.isArray(rawModelLimits)) {
        for (let i = 0; i < rawModelLimits.length; i += 1) {
          const m = rawModelLimits[i];
          const mName = (hasOwn(m, 'model') ? m.model : undefined);
          const mLim = (hasOwn(m, 'limit') ? m.limit : undefined);
          if (typeof mName === 'string' && isPosFinite(mLim)) {
            sortedModels.push({ model: mName, limit: mLim });
          }
        }
        sortedModels.sort((a, b) => a.model.localeCompare(b.model));
        if (sortedModels.length > 25) sortedModels.length = 25;
      }
      setText(modelsEmpty, tr.modelEmpty);
      setHidden(modelsEmpty, sortedModels.length > 0);
      setHidden(modelsList, sortedModels.length === 0);

      const activeKeys = new Set();
      for (let i = 0; i < sortedModels.length; i += 1) {
        const item = sortedModels[i];
        const mKey = String(item.model);
        const mLim = Number(item.limit);
        activeKeys.add(mKey);
        let ref = modelRowMap.get(mKey);
        if (!ref) {
          ref = createModelRow(mKey, mLim);
          modelRowMap.set(mKey, ref);
        }
        ref.model = mKey;
        ref.limit = mLim;
        setText(ref.nameEl, mKey);
        setText(ref.valEl, `${i18n.formatTokens(mLim)} (${mLim.toLocaleString()})`);
        setText(ref.editBtn, tr.editBtn);
        ref.editBtn.setAttribute('aria-label', `${mKey}: ${tr.editBtn}`);
        setText(ref.delBtn, tr.delBtn);
        ref.delBtn.setAttribute('aria-label', `${mKey}: ${tr.delBtn}`);
      }

      for (const [k, ref] of Array.from(modelRowMap.entries())) {
        if (!activeKeys.has(k)) {
          if (ref.row.parentNode === modelsList) modelsList.removeChild(ref.row);
          modelRowMap.delete(k);
        }
      }

      let cursorIdx = 0;
      for (let i = 0; i < sortedModels.length; i += 1) {
        const ref = modelRowMap.get(String(sortedModels[i].model));
        if (!ref) continue;
        const currentAtIdx = modelsList.childNodes[cursorIdx] || null;
        if (currentAtIdx !== ref.row) {
          if (isFn(modelsList.insertBefore)) {
            modelsList.insertBefore(ref.row, currentAtIdx);
          } else {
            modelsList.appendChild(ref.row);
          }
        }
        cursorIdx += 1;
      }
    }

    return { overrideSec, defaultCard, modelCard, sync };
  }

  function applySurfaceStyle(containerEl) {
    if (isFn(injectOverlayStyle)) {
      try {
        injectOverlayStyle(containerEl);
      } catch (styleErr) {
        if (typeof console !== 'undefined' && typeof console.warn === 'function') {
          console.warn('[statusbar] injectOverlayStyle:', styleErr?.message || styleErr);
        }
      }
    }
  }

  function applyTheme(containerEl, root, mode) {
    const normalized = mode === E.TM.LIGHT ? E.TM.LIGHT : E.TM.DARK;
    root.setAttribute('data-agy-theme', normalized);
    const parent = containerEl && containerEl.parentElement;
    if (parent && isFn(parent.setAttribute)) {
      parent.setAttribute('data-agy-theme', normalized);
    }
  }

  function buildPriorityBar() {
    const bar = elId('div', 'agy-priority-bar', 'gm-priority-hint');
    const labelEl = createEl('span', 'agy-muted');
    const stepSession = createEl('span', 'agy-priority-step');
    const sep1 = createEl('span', 'agy-priority-sep', '›');
    sep1.setAttribute('aria-hidden', 'true');
    const stepModel = createEl('span', 'agy-priority-step');
    const sep2 = createEl('span', 'agy-priority-sep', '›');
    sep2.setAttribute('aria-hidden', 'true');
    const stepDefault = createEl('span', 'agy-priority-step');
    const sep3 = createEl('span', 'agy-priority-sep', '›');
    sep3.setAttribute('aria-hidden', 'true');
    const stepHost = createEl('span', 'agy-priority-step');
    bar.appendChild(labelEl);
    bar.appendChild(stepSession);
    bar.appendChild(sep1);
    bar.appendChild(stepModel);
    bar.appendChild(sep2);
    bar.appendChild(stepDefault);
    bar.appendChild(sep3);
    bar.appendChild(stepHost);

    function sync() {
      const tr = i18n.t();
      setText(labelEl, `${tr.priorityLabel}:`);
      setText(stepSession, tr.sourceSession);
      setText(stepModel, tr.sourceModel);
      setText(stepDefault, tr.sourceDefault);
      setText(stepHost, tr.sourceHost);
    }

    return { el: bar, sync };
  }

  function mountQuickPopover(
    containerEl,
    { initialTab = E.PT.CONTEXT, themeMode = E.TM.DARK, isRemoteWeb = false, handlers = {} } = {},
  ) {
    applySurfaceStyle(containerEl);
    if (containerEl) {
      while (containerEl.firstChild) containerEl.removeChild(containerEl.firstChild);
    }

    const root = createEl('div', 'agy-surface');
    applyTheme(containerEl, root, themeMode);
    const imeResetters = [];
    const resetAllIme = () => {
      for (let i = 0; i < imeResetters.length; i += 1) imeResetters[i]();
    };

    // 2-Tab Navigation Bar
    const tabList = elId('div', 'agy-tabs', 'pop-tabs');
    tabList.setAttribute('role', 'tablist');
    tabList.setAttribute('aria-label', i18n.t().settingsTitle || 'Statusbar');
    const tabCtxBtn = elId('button', 'agy-tab', 'pop-tab-context');
    tabCtxBtn.type = 'button';
    tabCtxBtn.setAttribute('id', 'agy-pop-tab-context');
    tabCtxBtn.setAttribute('role', 'tab');
    tabCtxBtn.setAttribute('aria-controls', 'agy-pop-panel-context');
    const tabSetBtn = elId('button', 'agy-tab', 'pop-tab-settings');
    tabSetBtn.type = 'button';
    tabSetBtn.setAttribute('id', 'agy-pop-tab-settings');
    tabSetBtn.setAttribute('role', 'tab');
    tabSetBtn.setAttribute('aria-controls', 'agy-pop-panel-settings');
    tabList.appendChild(tabCtxBtn);
    tabList.appendChild(tabSetBtn);
    root.appendChild(tabList);

    // Tab Panel 1: Context & Session Limit
    const ctxPanel = elId('div', 'agy-tabpanel', 'pop-panel-context');
    ctxPanel.setAttribute('id', 'agy-pop-panel-context');
    ctxPanel.setAttribute('role', 'tabpanel');
    ctxPanel.setAttribute('aria-labelledby', 'agy-pop-tab-context');

    // Hero Context Telemetry Card
    const heroCard = elId('section', 'agy-card agy-card--compact', 'ctx-hero-card');
    const heroMeta = createEl('div', 'agy-hero-meta');
    const heroModelWrap = createEl('div', 'agy-hero-model-wrap');
    const modelBadge = elId('span', 'agy-model-badge', 'ctx-model-badge');
    const modelRuntimeBadge = elId('span', 'agy-model-runtime', 'ctx-model-runtime');
    setHidden(modelRuntimeBadge, true);
    heroModelWrap.appendChild(modelBadge);
    heroModelWrap.appendChild(modelRuntimeBadge);
    const stepsText = elId('span', 'agy-muted', 'ctx-steps-text');
    heroMeta.appendChild(heroModelWrap);
    heroMeta.appendChild(stepsText);

    const heroStats = createEl('div', 'agy-hero-stats');
    const heroPct = createEl('span', 'agy-hero-pct', '--%');
    const heroTokens = createEl('span', 'agy-hero-tokens', '-- / --');
    heroStats.appendChild(heroPct);
    heroStats.appendChild(heroTokens);

    const meterTrack = createEl('div', 'agy-meter-track');
    meterTrack.setAttribute('aria-hidden', 'true');
    const meterFill = createEl('div', 'agy-meter-fill');
    meterTrack.appendChild(meterFill);

    const heroFoot = createEl('div', 'agy-hero-meta');
    const sourcePill = createEl('span', 'agy-pill agy-pill--accent');
    const limitStatusText = elId('span', 'agy-muted', 'ctx-limit-status');
    const copySummaryBtn = createBtn('agy-btn agy-btn--ghost agy-btn--sm', 'ctx-copy-summary-btn', () => {
      if (isFn(handlers.onCopySummary)) handlers.onCopySummary();
    });
    setHidden(copySummaryBtn, true);
    heroFoot.appendChild(sourcePill);
    heroFoot.appendChild(limitStatusText);
    heroFoot.appendChild(copySummaryBtn);

    heroCard.appendChild(heroMeta);
    heroCard.appendChild(heroStats);
    heroCard.appendChild(meterTrack);
    heroCard.appendChild(heroFoot);
    ctxPanel.appendChild(heroCard);

    // Token Breakdown Card
    const bdCard = elId('section', 'agy-card agy-card--compact', 'ctx-breakdown-sec');
    const bdTitle = createEl('h3', 'agy-card-title');
    const breakdown = createBreakdownList();
    bdCard.appendChild(bdTitle);
    bdCard.appendChild(breakdown.listEl);
    bdCard.appendChild(breakdown.emptyEl);
    ctxPanel.appendChild(bdCard);

    // Quick Limit Editor Card
    const limitCard = elId('section', 'agy-card agy-card--compact', 'ctx-limit-sec');
    const limitHead = createEl('div', 'agy-card-head');
    const limitTitle = createEl('h3', 'agy-card-title');
    const openFullFromCtxBtn = createBtn('agy-btn agy-btn--ghost', 'ctx-open-settings-btn', () => {
      if (isFn(handlers.onOpenFullSettings)) handlers.onOpenFullSettings();
    });
    limitHead.appendChild(limitTitle);
    limitHead.appendChild(openFullFromCtxBtn);

    const scopeSeg = createSegmentedControl({
      nodeId: 'ctx-scope-select',
      fullWidth: true,
      getAriaLabel: () => i18n.t().limitTitle,
      onSelect: (val) => {
        if (isFn(handlers.onScopeChange)) handlers.onScopeChange(val);
      },
    });
    const presetChips = createPresetChipRow({
      nodeId: 'ctx-preset-select',
      includeDefault: true,
      onPick: (val) => {
        if (isFn(handlers.onPresetChange)) handlers.onPresetChange(val);
      },
    });
    const limitForm = createEl('div', 'agy-inline-form');
    const customInput = elId('input', 'agy-input', 'ctx-custom-input');
    customInput.type = 'text';
    customInput.setAttribute('inputmode', 'numeric');
    customInput.setAttribute('spellcheck', 'false');
    customInput.addEventListener('input', () => {
      if (isFn(handlers.onCustomLimitInput)) handlers.onCustomLimitInput(customInput.value);
    });
    bindTrustedEnterInput(customInput, handlers.onApplyLimit, imeResetters);
    const applyBtn = createBtn('agy-btn agy-btn--primary', 'ctx-apply-btn', () => {
      if (isFn(handlers.onApplyLimit)) handlers.onApplyLimit();
    });
    limitForm.appendChild(customInput);
    limitForm.appendChild(applyBtn);

    const ctxFeedback = createBanner('ctx-feedback');
    limitCard.appendChild(limitHead);
    limitCard.appendChild(scopeSeg.el);
    limitCard.appendChild(presetChips.el);
    limitCard.appendChild(limitForm);
    limitCard.appendChild(ctxFeedback.el);
    ctxPanel.appendChild(limitCard);
    root.appendChild(ctxPanel);

    // Tab Panel 2: Quick Settings
    const setPanel = elId('div', 'agy-tabpanel', 'pop-panel-settings');
    setPanel.setAttribute('id', 'agy-pop-panel-settings');
    setPanel.setAttribute('role', 'tabpanel');
    setPanel.setAttribute('aria-labelledby', 'agy-pop-tab-settings');

    const remoteSec = isRemoteWeb ? createRemoteBridgeSection(handlers.onOpenHostBridge) : null;
    if (remoteSec) setPanel.appendChild(remoteSec.el);

    const globalQuickCard = elId('section', 'agy-card agy-card--compact', 'set-global-sec');
    const globalQuickRow = createEl('div', 'agy-summary-strip');
    const globalQuickInfo = createEl('div', 'agy-list-main');
    const globalQuickTitle = createEl('h3', 'agy-card-title');
    const globalQuickSummary = elId('span', 'agy-list-sub', 'set-global-summary');
    globalQuickInfo.appendChild(globalQuickTitle);
    globalQuickInfo.appendChild(globalQuickSummary);
    const manageGlobalBtn = createBtn('agy-btn agy-btn--sm', 'set-open-global-btn', () => {
      if (isFn(handlers.onOpenFullSettings)) handlers.onOpenFullSettings();
    });
    globalQuickRow.appendChild(globalQuickInfo);
    globalQuickRow.appendChild(manageGlobalBtn);
    globalQuickCard.appendChild(globalQuickRow);
    setPanel.appendChild(globalQuickCard);

    const compactSec = createCompactionSection({
      onToggleAutoCompact: handlers.onToggleAutoCompact,
      onSetRunningMode: handlers.onSetAutoCompactWhileRunning,
    });
    setPanel.appendChild(compactSec.el);

    const addonsSec = createAddonsSection({
      onToggleAddon: handlers.onToggleAddon,
      onRemoveAddon: handlers.onRemoveAddon,
    });
    setPanel.appendChild(addonsSec.el);

    const updatesSec = createUpdatesSection({
      onCheckUpdates: handlers.onCheckUpdates,
      onApplyUpdate: handlers.onApplyUpdate,
      onOpenReleaseNotes: handlers.onOpenReleaseNotes,
    });
    setPanel.appendChild(updatesSec.el);

    const setFeedback = createBanner('set-feedback');
    setPanel.appendChild(setFeedback.el);
    root.appendChild(setPanel);

    if (containerEl) containerEl.appendChild(root);
    const nodeMap = indexSurfaceNodes(root);

    let activeTab = initialTab === E.PT.SETTINGS ? E.PT.SETTINGS : E.PT.CONTEXT;

    function applyTabState(focusTab = false) {
      resetAllIme();
      const isCtx = activeTab === E.PT.CONTEXT;
      tabCtxBtn.setAttribute('aria-selected', isCtx ? 'true' : 'false');
      tabCtxBtn.tabIndex = isCtx ? 0 : -1;
      tabSetBtn.setAttribute('aria-selected', isCtx ? 'false' : 'true');
      tabSetBtn.tabIndex = isCtx ? -1 : 0;
      setHidden(ctxPanel, !isCtx);
      setHidden(setPanel, isCtx);
      if (focusTab) {
        const target = isCtx ? tabCtxBtn : tabSetBtn;
        target.focus?.();
      }
    }

    function switchTab(nextTab, focusTab = false) {
      const normalized = nextTab === E.PT.SETTINGS ? E.PT.SETTINGS : E.PT.CONTEXT;
      if (normalized === activeTab) return;
      activeTab = normalized;
      applyTabState(focusTab);
      if (isFn(handlers.onTabChange)) handlers.onTabChange(activeTab);
    }

    tabCtxBtn.addEventListener('click', (ev) => {
      if (!isTrustedEvent(ev)) return;
      switchTab(E.PT.CONTEXT, false);
    });
    tabSetBtn.addEventListener('click', (ev) => {
      if (!isTrustedEvent(ev)) return;
      switchTab(E.PT.SETTINGS, false);
    });
    tabList.addEventListener('keydown', (ev) => {
      if (!isTrustedEvent(ev)) return;
      if (ev.key === 'ArrowRight' || ev.key === 'ArrowLeft') {
        ev.preventDefault?.();
        switchTab(activeTab === E.PT.CONTEXT ? E.PT.SETTINGS : E.PT.CONTEXT, true);
      } else if (ev.key === 'Home') {
        ev.preventDefault?.();
        switchTab(E.PT.CONTEXT, true);
      } else if (ev.key === 'End') {
        ev.preventDefault?.();
        switchTab(E.PT.SETTINGS, true);
      }
    });

    applyTabState(false);

    function syncHero(snap, tr, data) {
      const dataDisplayName = (hasOwn(data, 'displayModelName') ? data.displayModelName : undefined);
      const snapModelName = (hasOwn(snap, 'modelName') ? snap.modelName : undefined);
      const displayName =
        (typeof dataDisplayName === 'string' && dataDisplayName) ||
        (typeof snapModelName === 'string' && snapModelName) ||
        '--';
      const dataRuntimeName = (hasOwn(data, 'runtimeModelName') ? data.runtimeModelName : undefined);
      const runtimeName = typeof dataRuntimeName === 'string' ? dataRuntimeName : '';
      const rawStepCount = (hasOwn(snap, 'stepCount') ? snap.stepCount : undefined);
      const stepCount = isNonNegFinite(rawStepCount) ? Math.floor(rawStepCount).toLocaleString() : '--';
      setText(modelBadge, displayName);
      if (runtimeName) {
        const runtimeText = i18n.formatTemplate(tr.runtimeModelLabel, { model: runtimeName });
        setText(modelRuntimeBadge, runtimeText);
        setHidden(modelRuntimeBadge, false);
        modelBadge.setAttribute('title', displayName !== '--' ? `${displayName} (${runtimeText})` : runtimeText);
      } else {
        setText(modelRuntimeBadge, '');
        setHidden(modelRuntimeBadge, true);
        if (displayName && displayName !== '--') {
          modelBadge.setAttribute('title', displayName);
        } else if (isFn(modelBadge.removeAttribute)) {
          modelBadge.removeAttribute('title');
        }
      }
      setText(stepsText, `${tr.steps}: ${stepCount}`);
      if (!snap) {
        setText(heroPct, '--%');
        setText(heroTokens, '-- / --');
        meterFill.style.width = '0%';
        meterFill.className = 'agy-meter-fill';
        setText(sourcePill, tr.sourceHost);
        setText(limitStatusText, '');
        return;
      }
      const rawUsagePct = (hasOwn(snap, 'usagePercent') ? snap.usagePercent : undefined);
      const hasUsagePct = isNonNegFinite(rawUsagePct);
      const rawPct = hasUsagePct ? rawUsagePct : 0;
      const isSoftExceeded = Boolean((hasOwn(snap, 'exceededSoftLimit') ? snap.exceededSoftLimit : undefined) || (hasOwn(snap, 'softLimitExceeded') ? snap.softLimitExceeded : undefined));
      const displayPctText = hasUsagePct
        ? `${!isSoftExceeded && rawPct >= 99.5 && rawPct < 100 ? Math.floor(rawPct) : Math.round(rawPct)}%`
        : '--%';
      setText(heroPct, displayPctText);
      const rawUsed = (hasOwn(snap, 'usedTokens') ? snap.usedTokens : undefined);
      const rawEff = (hasOwn(snap, 'effectiveLimit') ? snap.effectiveLimit : undefined);
      const effText = isPosFinite(rawEff) ? i18n.formatTokens(rawEff) : '--';
      setText(heroTokens, `${i18n.formatTokens(rawUsed)} / ${effText}`);
      meterFill.style.width = `${hasUsagePct ? Math.min(100, rawPct) : 0}%`;
      const thresholdLevel = (hasOwn(snap, 'thresholdLevel') ? snap.thresholdLevel : undefined);
      const isDanger =
        isSoftExceeded ||
        thresholdLevel === E.TL.EXCEEDED ||
        thresholdLevel === E.TL.CRITICAL ||
        rawPct >= 90;
      const isWarn = !isDanger && (thresholdLevel === E.TL.WARNING || rawPct >= 80);
      meterFill.className =
        'agy-meter-fill' + (isDanger ? ' agy-meter-fill--danger' : isWarn ? ' agy-meter-fill--warn' : '');
      setText(sourcePill, resolveSourceLabel(snap, tr));
      setText(limitStatusText, buildLimitStatusText(snap));
    }

    function update(data) {
      const tr = i18n.t();
      tabList.setAttribute('aria-label', tr.settingsTitle || 'Statusbar');
      const showCopy = Boolean((hasOwn(data, 'canCopySummary') ? data.canCopySummary : undefined) && isFn(handlers.onCopySummary));
      setHidden(copySummaryBtn, !showCopy);
      if (showCopy) setText(copySummaryBtn, tr.copySummaryBtn);
      setText(tabCtxBtn, tr.tabContext);
      setText(tabSetBtn, tr.tabSettings);

      syncHero(data.snap || null, tr, data);
      setText(bdTitle, tr.breakdownTitle);
      breakdown.sync(data.snap || null);

      setText(limitTitle, tr.limitTitle);
      setText(openFullFromCtxBtn, tr.globalLimitBtn);
      scopeSeg.sync({
        value: data.scope === E.LS.DEFAULT ? E.LS.DEFAULT : E.LS.SESSION,
        options: [
          { value: E.LS.SESSION, label: tr.scopeSession },
          { value: E.LS.DEFAULT, label: tr.scopeDefault },
        ],
      });
      presetChips.sync({
        activeValue: data.preset || '',
        maxTokens: typeof data.snap?.maxContextTokens === 'number' ? data.snap.maxContextTokens : 0,
      });
      customInput.placeholder = tr.limitPlaceholder;
      customInput.setAttribute('aria-label', tr.limitTitle);
      syncInputValue(customInput, data.customLimit || '');
      setText(applyBtn, tr.apply);
      ctxFeedback.sync({
        text: data.popupFeedback || '',
        variant: data.popupFeedbackIsErr ? E.UV.D : E.UV.S,
      });

      if (remoteSec) {
        remoteSec.sync({
          isRemoteWeb: Boolean(data.isRemoteWeb),
          connected: Boolean(data.remoteBridgeConnected),
          canOpenDialog: Boolean(data.canOpenHostBridgeDialog),
          badgeText: data.remoteBridgeBadgeText || '',
          badgeVariant: data.remoteBridgeBadgeVariant || '',
          statusText: data.remoteBridgeStatusText || '',
          statusVariant: data.remoteBridgeStatusVariant || E.UV.I,
        });
      }
      setText(globalQuickTitle, tr.globalModalTitle);
      setText(globalQuickSummary, data.globalSummaryText || '');
      setText(manageGlobalBtn, tr.globalLimitSettingsBtn);
      compactSec.sync({
        autoCompact: Boolean(data.autoCompact),
        autoCompactWhileRunning: data.autoCompactWhileRunning,
      });
      addonsSec.sync({ addonsList: data.addonsList || [] });
      updatesSec.sync(data.updateInfo || null);
      setFeedback.sync({
        text: data.settingsFeedback || '',
        variant: data.settingsFeedbackIsErr ? E.UV.D : E.UV.S,
      });
    }

    return Object.freeze({
      rootEl: root,
      update,
      setTab(nextTab) {
        activeTab = nextTab === E.PT.SETTINGS ? E.PT.SETTINGS : E.PT.CONTEXT;
        applyTabState(false);
      },
      getActiveTab: () => activeTab,
      setTheme(mode) {
        applyTheme(containerEl, root, mode);
      },
      getElementById: (id) => nodeMap.get(id) || null,
      dispose() {
        resetAllIme();
        nodeMap.clear();
        if (containerEl) {
          while (containerEl.firstChild) containerEl.removeChild(containerEl.firstChild);
        }
      },
    });
  }

  function mountSettingsCanvas(
    containerEl,
    { themeMode = E.TM.DARK, mode = E.CM.F, isInlineSettings = false, isRemoteWeb = false, handlers = {} } = {},
  ) {
    applySurfaceStyle(containerEl);
    if (containerEl) {
      while (containerEl.firstChild) containerEl.removeChild(containerEl.firstChild);
    }

    const isGlobalOnly = mode === E.CM.G;
    const root = createEl('div', 'agy-surface agy-surface--settings');
    applyTheme(containerEl, root, themeMode);
    const imeResetters = [];
    const resetAllIme = () => {
      for (let i = 0; i < imeResetters.length; i += 1) imeResetters[i]();
    };

    let inlineTitleEl = null;
    if (!isGlobalOnly && isInlineSettings) {
      const pageHead = elId('div', 'agy-inline-page-head', 'set-inline-head');
      inlineTitleEl = elId('h2', 'agy-inline-page-title', 'set-inline-title');
      pageHead.appendChild(inlineTitleEl);
      root.appendChild(pageHead);
    }

    const remoteSec = !isGlobalOnly && isRemoteWeb ? createRemoteBridgeSection(handlers.onOpenHostBridge) : null;
    if (remoteSec) root.appendChild(remoteSec.el);

    const priorityBar = buildPriorityBar();
    root.appendChild(priorityBar.el);

    const globalSections = createGlobalLimitSections({
      imeResetters,
      onClearSessionLimit: handlers.onClearSessionLimit,
      onDefaultPreset: handlers.onDefaultPreset,
      onDefaultInput: handlers.onDefaultInput,
      onDefaultApply: handlers.onDefaultApply,
      onDefaultReset: handlers.onDefaultReset,
      onUseCurrentModel: handlers.onUseCurrentModel,
      onModelNameInput: handlers.onModelNameInput,
      onModelPreset: handlers.onModelPreset,
      onModelLimitInput: handlers.onModelLimitInput,
      onModelSave: handlers.onModelSave,
      onModelEdit: handlers.onModelEdit,
      onModelRemove: handlers.onModelRemove,
    });
    root.appendChild(globalSections.overrideSec);
    root.appendChild(globalSections.defaultCard);
    root.appendChild(globalSections.modelCard);

    const compactSec = isGlobalOnly
      ? null
      : createCompactionSection({
          onToggleAutoCompact: handlers.onToggleAutoCompact,
          onSetRunningMode: handlers.onSetAutoCompactWhileRunning,
        });
    if (compactSec) root.appendChild(compactSec.el);

    const addonsSec = isGlobalOnly
      ? null
      : createAddonsSection({
          onToggleAddon: handlers.onToggleAddon,
          onRemoveAddon: handlers.onRemoveAddon,
        });
    if (addonsSec) root.appendChild(addonsSec.el);

    const backupSec = isGlobalOnly
      ? null
      : createBackupSection({
          onExportSettings: handlers.onExportSettings,
          onImportSettings: handlers.onImportSettings,
        });
    if (backupSec) root.appendChild(backupSec.el);

    const updatesSec = isGlobalOnly
      ? null
      : createUpdatesSection({
          onCheckUpdates: handlers.onCheckUpdates,
          onApplyUpdate: handlers.onApplyUpdate,
          onOpenReleaseNotes: handlers.onOpenReleaseNotes,
        });
    if (updatesSec) root.appendChild(updatesSec.el);

    const feedbackBanner = createBanner(isGlobalOnly ? 'gm-feedback' : 'set-feedback');
    root.appendChild(feedbackBanner.el);

    if (containerEl) containerEl.appendChild(root);
    const nodeMap = indexSurfaceNodes(root);

    function update(data) {
      if (inlineTitleEl) {
        setText(inlineTitleEl, i18n.t().settingsTitle);
      }
      priorityBar.sync();
      globalSections.sync(data);
      if (remoteSec) {
        remoteSec.sync({
          isRemoteWeb: Boolean(data.isRemoteWeb),
          connected: Boolean(data.remoteBridgeConnected),
          canOpenDialog: Boolean(data.canOpenHostBridgeDialog),
          badgeText: data.remoteBridgeBadgeText || '',
          badgeVariant: data.remoteBridgeBadgeVariant || '',
          statusText: data.remoteBridgeStatusText || '',
          statusVariant: data.remoteBridgeStatusVariant || E.UV.I,
        });
      }
      if (compactSec) {
        compactSec.sync({
          autoCompact: Boolean(data.autoCompact),
          autoCompactWhileRunning: data.autoCompactWhileRunning,
        });
      }
      if (addonsSec) {
        addonsSec.sync({ addonsList: data.addonsList || [] });
      }
      if (backupSec) {
        backupSec.sync({
          canExport: Boolean(data.canExportSettings),
          canImport: Boolean(data.canImportSettings),
        });
      }
      if (updatesSec) {
        updatesSec.sync(data.updateInfo || null);
      }
      const fbText = isGlobalOnly ? data.modalFeedback || '' : data.settingsFeedback || data.modalFeedback || '';
      const fbErr = isGlobalOnly
        ? Boolean(data.modalFeedbackIsErr)
        : Boolean(data.settingsFeedback ? data.settingsFeedbackIsErr : data.modalFeedbackIsErr);
      feedbackBanner.sync({
        text: fbText,
        variant: fbErr ? E.UV.D : E.UV.S,
      });
    }

    return Object.freeze({
      rootEl: root,
      update,
      setTheme(nextMode) {
        applyTheme(containerEl, root, nextMode);
      },
      getElementById: (id) => nodeMap.get(id) || null,
      dispose() {
        resetAllIme();
        nodeMap.clear();
        if (containerEl) {
          while (containerEl.firstChild) containerEl.removeChild(containerEl.firstChild);
        }
      },
    });
  }

  return Object.freeze({
    mountQuickPopover,
    mountSettingsCanvas,
  });
}
