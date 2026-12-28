import { RENDERER_ENUMS as E } from './enums.mjs';

/**
 * Main Tier-3 inline statusbar DOM view (SRP).
 * Safe DOM construction via createElement + textContent only (no HTML string injection).
 *
 * Renders:
 * - Core metrics (subagent model pill, context progress bar, cache %, 5h limit + HH:mm reset, weekly limit)
 * - Well-known `host.statusbar` delegated status items (`left` & `right` alignments with icon/label/badge/tooltip)
 * - Persisted custom command buttons & legacy runtime buttons
 * - Compact & Settings trigger buttons
 *
 * @param {{ doc: Document, i18n: Record<string, unknown> }} deps
 * @returns {Record<string, unknown>}
 */
export function createBarView({ doc, i18n }) {

  const isFn = (v) => typeof v === 'function';
  function el(tag, cls = '', text = '') {
    const node = doc.createElement(tag);
    if (cls) node.className = cls;
    if (text) node.textContent = text;
    return node;
  }

  function setText(el, text) {
    if (el && el.textContent !== text) {
      el.textContent = text;
    }
  }

  function clampPct(raw) {
    if (typeof raw !== 'number' || !Number.isFinite(raw)) return null;
    return Math.max(0, Math.min(100, raw));
  }

  const barEl = el('div', 'agy-inline-statusbar');
  barEl.setAttribute('role', 'region');
  barEl.setAttribute('aria-label', i18n.t().settingsTitle || 'Statusbar');

  const leftEl = el('div', 'agy-inline-left');

  const leftDelegatedContainer = el('div', 'agy-inline-delegated-btns');
  leftDelegatedContainer.setAttribute('data-statusbar-align', E.SL.L);

  const modelEl = el('span', 'agy-inline-model-pill');
  modelEl.style.display = 'none';

  const ctxBtn = doc.createElement('button');
  ctxBtn.type = 'button';
  ctxBtn.className = 'agy-inline-metric-btn';
  ctxBtn.setAttribute('aria-expanded', 'false');

  const trackEl = el('span', 'agy-inline-bar-track');
  const fillEl = el('span', 'agy-inline-bar-fill');
  trackEl.appendChild(fillEl);

  const ctxTextEl = doc.createElement('span');
  ctxTextEl.textContent = i18n.t().connecting;

  ctxBtn.appendChild(trackEl);
  ctxBtn.appendChild(ctxTextEl);

  const softBadgeEl = el('span', 'agy-inline-badge');
  softBadgeEl.style.display = 'none';

  const sep1 = el('span', 'agy-inline-sep');
  sep1.textContent = '·';
  sep1.setAttribute('aria-hidden', 'true');

  const cacheEl = el('span', 'agy-inline-metric');
  cacheEl.textContent = `${i18n.t().cache} --`;

  const sep2 = el('span', 'agy-inline-sep');
  sep2.textContent = '·';
  sep2.setAttribute('aria-hidden', 'true');

  const quota5hEl = el('button', 'agy-inline-metric agy-inline-quota-refreshable');
  quota5hEl.type = 'button';
  quota5hEl.textContent = `${i18n.t().quota5h} --`;

  const sep3 = el('span', 'agy-inline-sep');
  sep3.textContent = '·';
  sep3.setAttribute('aria-hidden', 'true');

  const quotaEl = el('button', 'agy-inline-metric agy-inline-quota-refreshable');
  quotaEl.type = 'button';
  quotaEl.textContent = `${i18n.t().quotaWeekly} --`;

  leftEl.appendChild(leftDelegatedContainer);
  leftEl.appendChild(modelEl);
  leftEl.appendChild(ctxBtn);
  leftEl.appendChild(softBadgeEl);
  leftEl.appendChild(sep1);
  leftEl.appendChild(cacheEl);
  leftEl.appendChild(sep2);
  leftEl.appendChild(quota5hEl);
  leftEl.appendChild(sep3);
  leftEl.appendChild(quotaEl);

  const rightEl = el('div', 'agy-inline-right');

  const noteEl = el('span', 'agy-inline-status-note');

  const rightDelegatedContainer = el('div', 'agy-inline-delegated-btns');
  rightDelegatedContainer.setAttribute('data-statusbar-align', E.SL.R);

  const customBtnsContainer = el('div', 'agy-inline-custom-btns');

  const compactBtn = doc.createElement('button');
  compactBtn.type = 'button';
  compactBtn.className = 'agy-inline-btn';
  compactBtn.textContent = i18n.t().compact;

  const settingsBtn = doc.createElement('button');
  settingsBtn.type = 'button';
  settingsBtn.className = 'agy-inline-btn';
  settingsBtn.textContent = '⚙';
  settingsBtn.setAttribute('aria-label', i18n.t().settingsTitle);
  settingsBtn.setAttribute('aria-expanded', 'false');

  rightEl.appendChild(noteEl);
  rightEl.appendChild(rightDelegatedContainer);
  rightEl.appendChild(customBtnsContainer);
  rightEl.appendChild(compactBtn);
  rightEl.appendChild(settingsBtn);

  barEl.appendChild(leftEl);
  barEl.appendChild(rightEl);

  let lastSnapshotRenderKey = '';
  let lastQuotaRenderKey = '';

  function buildSnapshotRenderKey(params) {
    const snap = params.snap;
    const loc = isFn(i18n.getLocale) ? i18n.getLocale() : '';
    if (!snap) {
      return `null|${loc}|${params.connected ? 1 : 0}|${params.configured ? 1 : 0}|${params.isRemoteWeb ? 1 : 0}|${params.remoteBridgeConnected ? 1 : 0}|${params.compacting ? 1 : 0}|${params.hasSession ? 1 : 0}|${params.isSubagent ? 1 : 0}|${params.bridgeError?.code || ''}|${params.bridgeError?.safeSummary || ''}`;
    }
    const cachePct =
      typeof snap.cacheHitPercent === 'number'
        ? snap.cacheHitPercent
        : snap.cache && typeof snap.cache.hitRatePercent === 'number'
          ? snap.cache.hitRatePercent
          : '';
    return [
      loc,
      params.connected ? 1 : 0,
      params.configured ? 1 : 0,
      params.isRemoteWeb ? 1 : 0,
      params.remoteBridgeConnected ? 1 : 0,
      params.compacting ? 1 : 0,
      params.hasSession ? 1 : 0,
      params.isSubagent || snap.isSubagent ? 1 : 0,
      snap.modelName || '',
      snap.usedTokens ?? '',
      snap.effectiveLimit ?? '',
      snap.usagePercent ?? '',
      snap.exceededSoftLimit || snap.softLimitExceeded ? 1 : 0,
      snap.autoResumeTriggered ? 1 : 0,
      snap.autoResumePending ? 1 : 0,
      snap.autoCompactTriggered ? 1 : 0,
      snap.autoCompactDeferred ? 1 : 0,
      snap.compaction?.inProgress ? 1 : 0,
      snap.compaction?.trigger || '',
      cachePct,
      params.bridgeError?.code || '',
      params.bridgeError?.safeSummary || '',
    ].join('|');
  }

  function renderSnapshot({
    snap,
    connected,
    configured = true,
    isRemoteWeb = false,
    remoteBridgeConnected = true,
    compacting,
    hasSession,
    isSubagent = false,
    bridgeError = null,
  }) {
    const nextKey = buildSnapshotRenderKey({
      snap,
      connected,
      configured,
      isRemoteWeb,
      remoteBridgeConnected,
      compacting,
      hasSession,
      isSubagent,
      bridgeError,
    });
    if (nextKey === lastSnapshotRenderKey) return;
    lastSnapshotRenderKey = nextKey;

    const tr = i18n.t();
    const isBackendCompacting = Boolean(snap?.compaction?.inProgress);
    const isAutoCompacting = Boolean(
      snap && (snap.autoCompactTriggered || (isBackendCompacting && snap.compaction?.trigger === E.CT.AUTO)),
    );
    const hasCompactionBadge = Boolean(
      snap &&
        (snap.autoResumeTriggered ||
          snap.autoResumePending ||
          isAutoCompacting ||
          isBackendCompacting),
    );
    const isCompactingNow = Boolean(compacting || isBackendCompacting);
    const effectiveConfigured = Boolean(configured && (!isRemoteWeb || remoteBridgeConnected));
    const hideSessionMetrics = Boolean(!hasSession && !snap && effectiveConfigured && connected);
    ctxBtn.style.display = hideSessionMetrics ? 'none' : '';
    sep1.style.display = hideSessionMetrics ? 'none' : '';
    cacheEl.style.display = hideSessionMetrics ? 'none' : '';
    sep2.style.display = hideSessionMetrics ? 'none' : '';
    compactBtn.disabled = isCompactingNow || !hasSession || !effectiveConfigured;
    compactBtn.style.display = hasCompactionBadge || hideSessionMetrics ? 'none' : '';
    setText(compactBtn, isCompactingNow && !hasCompactionBadge ? tr.compacting : tr.compact);
    compactBtn.title = '/compact';
    barEl.setAttribute('aria-label', tr.settingsTitle || 'Statusbar');
    settingsBtn.setAttribute('aria-label', tr.settingsTitle);

    const rawModelName = typeof snap?.modelName === 'string' ? snap.modelName.trim() : '';
    const showSubagentModel = Boolean((isSubagent || snap?.isSubagent) && rawModelName);
    if (showSubagentModel) {
      const modelLabel = `${tr.model}: ${rawModelName}`;
      modelEl.style.display = '';
      setText(modelEl, rawModelName);
      modelEl.title = modelLabel;
      modelEl.setAttribute('aria-label', modelLabel);
    } else {
      modelEl.style.display = 'none';
      setText(modelEl, '');
      modelEl.title = '';
      if (isFn(modelEl.removeAttribute)) {
        modelEl.removeAttribute('aria-label');
      } else if (isFn(modelEl.setAttribute)) {
        modelEl.setAttribute('aria-label', '');
      }
    }

    if (bridgeError && bridgeError.code) {
      barEl.setAttribute('data-bridge-error', bridgeError.code);
    } else if (isFn(barEl.removeAttribute)) {
      barEl.removeAttribute('data-bridge-error');
    } else {
      barEl.setAttribute('data-bridge-error', '');
    }

    if (!snap) {
      if (bridgeError && bridgeError.code) {
        setText(
          ctxTextEl,
          i18n.formatTemplate(tr.bridgeError || 'Statusbar error ({code})', {
            code: bridgeError.code,
          }),
        );
        ctxBtn.title = bridgeError.safeSummary || bridgeError.code;
      } else {
        ctxBtn.title = '';
        if (isRemoteWeb && !remoteBridgeConnected) {
          setText(ctxTextEl, tr.remoteSetupNeeded);
        } else if (!configured) {
          setText(ctxTextEl, tr.standby);
        } else {
          setText(ctxTextEl, connected ? `${tr.ctx} --` : tr.connecting);
        }
      }
      fillEl.style.width = '0%';
      fillEl.className = 'agy-inline-bar-fill';
      softBadgeEl.style.display = 'none';
      setText(cacheEl, `${tr.cache} --`);
      return;
    }

    ctxBtn.title = '';

    const hasUsagePct =
      typeof snap.usagePercent === 'number' &&
      Number.isFinite(snap.usagePercent) &&
      snap.usagePercent >= 0;
    const rawPct = hasUsagePct ? snap.usagePercent : 0;
    const isSoftExceeded = Boolean(snap.exceededSoftLimit || snap.softLimitExceeded);
    const displayPctText = hasUsagePct
      ? `${!isSoftExceeded && rawPct >= 99.5 && rawPct < 100 ? Math.floor(rawPct) : Math.round(rawPct)}%`
      : '--%';
    const barPct = hasUsagePct ? Math.min(100, rawPct) : 0;
    const usedStr = i18n.formatTokens(snap.usedTokens);
    const limitStr = i18n.formatTokens(snap.effectiveLimit);
    setText(ctxTextEl, `${tr.ctx} ${displayPctText} (${usedStr} / ${limitStr})`);

    fillEl.style.width = `${barPct}%`;
    fillEl.className =
      'agy-inline-bar-fill' +
      (isSoftExceeded || rawPct >= 90 ? ' danger' : rawPct >= 75 ? ' warn' : '');

    if (snap.autoResumeTriggered || snap.autoResumePending) {
      softBadgeEl.style.display = '';
      setText(softBadgeEl, tr.autoResuming || tr.autoCompacting);
    } else if (isAutoCompacting) {
      softBadgeEl.style.display = '';
      setText(softBadgeEl, tr.autoCompacting);
    } else if (isBackendCompacting) {
      softBadgeEl.style.display = '';
      setText(softBadgeEl, tr.compactingBadge);
    } else if (snap.autoCompactDeferred) {
      softBadgeEl.style.display = '';
      setText(softBadgeEl, tr.autoCompactDeferred || tr.softLimit);
    } else if (isSoftExceeded) {
      softBadgeEl.style.display = '';
      setText(softBadgeEl, tr.softLimit);
    } else {
      softBadgeEl.style.display = 'none';
    }

    const rawCachePct =
      typeof snap.cacheHitPercent === 'number'
        ? snap.cacheHitPercent
        : snap.cache && typeof snap.cache.hitRatePercent === 'number'
          ? snap.cache.hitRatePercent
          : null;
    const safeCachePct = clampPct(rawCachePct);
    const cachePct = safeCachePct !== null ? `${Math.round(safeCachePct)}%` : '--';
    setText(cacheEl, `${tr.cache} ${cachePct}`);
  }

  function classifyQuotaWindow(rawWindow) {
    const w = String(rawWindow || '').trim().toLowerCase();
    if (
      w === E.QW.H5 ||
      w.includes(E.QW.H5) ||
      w.includes(E.QK.FIVE_HOUR_HYPHEN) ||
      w.includes(E.QK.FIVE_HOUR_WORD) ||
      w.includes(E.QK.FIVE_HOUR_SPACE)
    ) {
      return E.QW.H5;
    }
    if (w === E.QW.W || w.includes(E.QK.WEEK) || w === E.QW.D7) {
      return E.QW.W;
    }
    return E.QW.O;
  }

  function matchQuotaGroupsForModel(groups, modelName) {
    const lowerModel = typeof modelName === 'string' ? modelName.toLowerCase() : '';
    if (!lowerModel) return groups;
    const isThirdParty = /(?:^|[^a-z0-9])(?:claude|gpt|openai|o1|o3|o4)(?:$|[^a-z0-9])/.test(lowerModel);
    const isGemini = /(?:^|[^a-z0-9])(?:gemini|neon|hydrogen|carbon|orchestrator)(?:$|[^a-z0-9])/.test(lowerModel);
    if (isThirdParty) {
      const matched = groups.filter((g) =>
        /(?:^|[^a-z0-9])(?:claude|gpt|3p|openai)(?:$|[^a-z0-9])/i.test(String(g?.label || '')),
      );
      if (matched.length > 0) return matched;
    } else if (isGemini) {
      const matched = groups.filter((g) =>
        /(?:^|[^a-z0-9])(?:gemini|neon)(?:$|[^a-z0-9])/i.test(String(g?.label || '')),
      );
      if (matched.length > 0) return matched;
    }
    return groups;
  }

  function buildQuotaRenderKey(quotaState, modelName) {
    const loc = isFn(i18n.getLocale) ? i18n.getLocale() : '';
    if (!quotaState || !quotaState.available || !Array.isArray(quotaState.groups) || quotaState.groups.length === 0) {
      return `empty|${loc}|${modelName || ''}`;
    }
    const parts = [loc, modelName || '', quotaState.stale ? '1' : '0'];
    for (const g of quotaState.groups) {
      parts.push(g?.label || '');
      const buckets = Array.isArray(g?.buckets) ? g.buckets : [];
      for (const b of buckets) {
        parts.push(`${b?.window || ''}:${b?.remainingPercent ?? ''}:${b?.resetTime || ''}`);
      }
    }
    return parts.join('|');
  }

  function renderQuota(quotaState, modelName = '') {
    const nextKey = buildQuotaRenderKey(quotaState, modelName);
    if (nextKey === lastQuotaRenderKey) return;
    lastQuotaRenderKey = nextKey;

    const tr = i18n.t();
    if (quotaState && quotaState.available && Array.isArray(quotaState.groups) && quotaState.groups.length > 0) {
      const allBuckets = [];
      for (const g of quotaState.groups) {
        const buckets = Array.isArray(g.buckets) ? g.buckets : [];
        for (const b of buckets) {
          const pctVal = clampPct(b?.remainingPercent);
          if (pctVal !== null) {
            allBuckets.push({
              label: g.label || 'Quota',
              window: b.window || '',
              pct: pctVal,
              resetTime: typeof b.resetTime === 'string' ? b.resetTime : '',
            });
          }
        }
      }
      if (allBuckets.length > 0) {
        const targetGroups = matchQuotaGroupsForModel(quotaState.groups, modelName);
        const fiveHourBuckets = [];
        const weeklyPcts = [];
        const otherBuckets = [];
        for (const g of targetGroups) {
          const buckets = Array.isArray(g.buckets) ? g.buckets : [];
          for (const b of buckets) {
            const pctVal = clampPct(b?.remainingPercent);
            if (pctVal === null) continue;
            const kind = classifyQuotaWindow(b.window);
            if (kind === E.QW.H5) {
              fiveHourBuckets.push({
                pct: pctVal,
                resetTime: typeof b.resetTime === 'string' ? b.resetTime : '',
              });
            } else if (kind === E.QW.W) {
              weeklyPcts.push(pctVal);
            } else {
              otherBuckets.push({ window: String(b.window || '').trim(), pct: pctVal });
            }
          }
        }

        let bindingFiveHour = null;
        for (const fb of fiveHourBuckets) {
          if (bindingFiveHour === null || fb.pct < bindingFiveHour.pct) {
            bindingFiveHour = fb;
          } else if (fb.pct === bindingFiveHour.pct) {
            const curMs = fb.resetTime ? Date.parse(fb.resetTime) : Number.NaN;
            const bestMs = bindingFiveHour.resetTime ? Date.parse(bindingFiveHour.resetTime) : Number.NaN;
            if (Number.isFinite(curMs) && (!Number.isFinite(bestMs) || curMs < bestMs)) {
              bindingFiveHour = fb;
            }
          }
        }
        const fiveHourPct = bindingFiveHour !== null ? bindingFiveHour.pct : null;
        const fiveHourResetHHMM =
          bindingFiveHour && bindingFiveHour.resetTime && isFn(i18n.formatLocalTimeHHMM)
            ? i18n.formatLocalTimeHHMM(bindingFiveHour.resetTime)
            : '';
        const fiveHourResetPart = fiveHourResetHHMM ? ` (${fiveHourResetHHMM})` : '';
        const weeklyPct = weeklyPcts.length > 0 ? Math.min(...weeklyPcts) : null;
        let otherMin = null;
        for (const ob of otherBuckets) {
          if (otherMin === null || ob.pct < otherMin.pct) otherMin = ob;
        }

        const staleTag = quotaState.stale ? ` (${tr.stale})` : '';
        const resetLabel = tr.quotaReset || tr.reset || 'Reset';
        const tooltip = allBuckets
          .map((b) => {
            const winPart = b.window ? ` (${b.window})` : '';
            const formattedReset =
              b.resetTime && isFn(i18n.formatLocalDateTime)
                ? i18n.formatLocalDateTime(b.resetTime)
                : b.resetTime;
            const resetPart = formattedReset ? ` · ${resetLabel} ${formattedReset}` : '';
            return `${b.label}${winPart}: ${Math.round(b.pct)}%${resetPart}`;
          })
          .join('\n');

        const secondaryLabel =
          weeklyPct !== null
            ? tr.quotaWeekly
            : otherMin && otherMin.window && otherMin.window.toLowerCase() !== E.FB.UNKNOWN
              ? otherMin.window
              : tr.quotaOther || tr.quota;
        const secondaryPct = weeklyPct !== null ? weeklyPct : otherMin ? otherMin.pct : null;

        if (fiveHourPct !== null && secondaryPct !== null) {
          quota5hEl.style.display = '';
          sep3.style.display = '';
          quotaEl.style.display = '';
          setText(quota5hEl, `${tr.quota5h} ${Math.round(fiveHourPct)}%${fiveHourResetPart}`);
          setText(quotaEl, `${secondaryLabel} ${Math.round(secondaryPct)}%${staleTag}`);
        } else if (fiveHourPct !== null) {
          quota5hEl.style.display = '';
          sep3.style.display = 'none';
          quotaEl.style.display = 'none';
          setText(quota5hEl, `${tr.quota5h} ${Math.round(fiveHourPct)}%${fiveHourResetPart}${staleTag}`);
        } else if (secondaryPct !== null) {
          quota5hEl.style.display = 'none';
          sep3.style.display = 'none';
          quotaEl.style.display = '';
          setText(quotaEl, `${secondaryLabel} ${Math.round(secondaryPct)}%${staleTag}`);
        }
        quota5hEl.title = tooltip;
        quotaEl.title = tooltip;
        return;
      }
    }
    quota5hEl.style.display = '';
    sep3.style.display = '';
    quotaEl.style.display = '';
    setText(quota5hEl, `${tr.quota5h} --`);
    setText(quotaEl, `${tr.quotaWeekly} --`);
    quota5hEl.title = '';
    quotaEl.title = '';
  }

  function buildFrozenAnchorRect(rect) {
    if (!rect || typeof rect !== 'object') return null;
    return Object.freeze({
      top: Number.isFinite(Number(rect.top)) ? Number(rect.top) : 0,
      right: Number.isFinite(Number(rect.right)) ? Number(rect.right) : 0,
      bottom: Number.isFinite(Number(rect.bottom)) ? Number(rect.bottom) : 0,
      left: Number.isFinite(Number(rect.left)) ? Number(rect.left) : 0,
      width: Number.isFinite(Number(rect.width)) ? Number(rect.width) : 0,
      height: Number.isFinite(Number(rect.height)) ? Number(rect.height) : 0,
    });
  }

  function buildDelegatedButton(item) {
    const b = doc.createElement('button');
    b.type = 'button';
    b.className = 'agy-inline-btn agy-delegated-status-item';
    b.setAttribute('data-status-plugin-id', item.pluginId);
    b.setAttribute('data-status-item-id', item.id);
    if (item.tooltip) b.title = item.tooltip;
    const textLabel = item.icon ? `${item.icon} ${item.label}` : item.label;
    const labelSpan = doc.createElement('span');
    labelSpan.textContent = textLabel;
    b.appendChild(labelSpan);
    if (item.badge) {
      const badgeSpan = el('span', 'agy-inline-item-badge');
      badgeSpan.textContent = item.badge;
      b.appendChild(badgeSpan);
    }
    b.addEventListener('click', (ev) => {
      if (!ev || ev.isTrusted !== true) return;
      if (isFn(item.onClick)) {
        try {
          let anchorRect = null;
          if (typeof b.getBoundingClientRect === 'function') {
            try {
              anchorRect = buildFrozenAnchorRect(b.getBoundingClientRect());
            } catch (rectErr) {
              if (typeof console !== 'undefined' && typeof console.warn === 'function') {
                console.warn('[statusbar] getBoundingClientRect:', rectErr?.message || rectErr);
              }
            }
          }
          // Never pass raw Shadow DOM node (anchorEl) to peer plugins; pass frozen geometry snapshot only.
          item.onClick(
            Object.freeze({
              shiftKey: Boolean(ev?.shiftKey),
              ctrlKey: Boolean(ev?.ctrlKey),
              metaKey: Boolean(ev?.metaKey),
              altKey: Boolean(ev?.altKey),
              anchorRect,
            }),
          );
        } catch (cbErr) {
          if (typeof console !== 'undefined' && typeof console.warn === 'function') {
            console.warn('[statusbar] delegated item onClick:', cbErr?.message || cbErr);
          }
        }
      }
    });
    return b;
  }

  function renderDelegatedItems({ leftItems = [], rightItems = [] } = {}) {
    while (leftDelegatedContainer.firstChild) {
      leftDelegatedContainer.removeChild(leftDelegatedContainer.firstChild);
    }
    while (rightDelegatedContainer.firstChild) {
      rightDelegatedContainer.removeChild(rightDelegatedContainer.firstChild);
    }
    for (let i = 0; i < leftItems.length; i += 1) {
      leftDelegatedContainer.appendChild(buildDelegatedButton(leftItems[i]));
    }
    for (let i = 0; i < rightItems.length; i += 1) {
      rightDelegatedContainer.appendChild(buildDelegatedButton(rightItems[i]));
    }
  }

  function renderAddonButtons({ persistedButtons, runtimeButtons, onPersistedClick, onRuntimeClick }) {
    let focusedKey = null;
    const root = isFn(customBtnsContainer.getRootNode) ? customBtnsContainer.getRootNode() : null;
    const activeEl = (root && root.activeElement) || doc.activeElement || null;
    if (activeEl && isFn(activeEl.getAttribute)) {
      const k = activeEl.getAttribute('data-addon-btn-key');
      if (k) focusedKey = k;
    }
    while (customBtnsContainer.firstChild) {
      customBtnsContainer.removeChild(customBtnsContainer.firstChild);
    }
    let restoreFocusEl = null;
    for (const btnDef of persistedButtons) {
      if (btnDef.enabled === false) continue;
      const key = `p:${btnDef.id}`;
      const b = doc.createElement('button');
      b.type = 'button';
      b.className = 'agy-inline-btn';
      b.setAttribute('data-addon-btn-key', key);
      b.textContent = btnDef.label;
      b.title = btnDef.description
        ? `${btnDef.description} (${btnDef.command})`
        : btnDef.command;
      b.addEventListener('click', (ev) => {
        if (!ev || ev.isTrusted !== true) return;
        onPersistedClick(btnDef, b);
      });
      customBtnsContainer.appendChild(b);
      if (focusedKey && key === focusedKey) restoreFocusEl = b;
    }
    for (const rtDef of runtimeButtons) {
      const key = `r:${rtDef.id}`;
      const b = doc.createElement('button');
      b.type = 'button';
      b.className = 'agy-inline-btn';
      b.setAttribute('data-addon-btn-key', key);
      b.textContent = rtDef.label;
      if (rtDef.title || rtDef.description) b.title = rtDef.title || rtDef.description;
      b.addEventListener('click', (ev) => {
        if (!ev || ev.isTrusted !== true) return;
        onRuntimeClick(rtDef, b);
      });
      customBtnsContainer.appendChild(b);
      if (focusedKey && key === focusedKey) restoreFocusEl = b;
    }
    if (restoreFocusEl && isFn(restoreFocusEl.focus)) {
      restoreFocusEl.focus();
    }
  }

  function setNote(text) {
    setText(noteEl, text);
  }

  function setReconnecting() {
    lastSnapshotRenderKey = '';
    const tr = i18n.t();
    ctxBtn.style.display = '';
    ctxBtn.title = '';
    sep1.style.display = '';
    cacheEl.style.display = '';
    setText(cacheEl, `${tr.cache} --`);
    sep2.style.display = '';
    modelEl.style.display = 'none';
    setText(modelEl, '');
    modelEl.title = '';
    if (isFn(modelEl.removeAttribute)) {
      modelEl.removeAttribute('aria-label');
    } else if (isFn(modelEl.setAttribute)) {
      modelEl.setAttribute('aria-label', '');
    }
    compactBtn.disabled = true;
    fillEl.style.width = '0%';
    fillEl.className = 'agy-inline-bar-fill';
    softBadgeEl.style.display = 'none';
    setText(ctxTextEl, tr.reconnecting);
  }

  function setExpandedState({ open, activeTab }) {
    ctxBtn.setAttribute('aria-expanded', String(Boolean(open && activeTab === E.PT.CONTEXT)));
    settingsBtn.setAttribute('aria-expanded', String(Boolean(open && activeTab === E.PT.SETTINGS)));
  }

  function setRemoteDockMode(active) {
    if (barEl.classList && isFn(barEl.classList.toggle)) {
      barEl.classList.toggle('agy-remote-dock', Boolean(active));
    } else if (active) {
      if (!String(barEl.className || '').includes('agy-remote-dock')) {
        barEl.className = `${barEl.className || ''} agy-remote-dock`.trim();
      }
    } else {
      barEl.className = String(barEl.className || '')
        .replace(/\bagy-remote-dock\b/g, '')
        .replace(/\s+/g, ' ')
        .trim();
    }
  }

  return Object.freeze({
    barEl,
    modelEl,
    ctxBtn,
    ctxTextEl,
    quota5hEl,
    quotaEl,
    leftDelegatedContainer,
    rightDelegatedContainer,
    customBtnsContainer,
    compactBtn,
    settingsBtn,
    renderSnapshot,
    renderQuota,
    renderDelegatedItems,
    renderAddonButtons,
    setNote,
    setReconnecting,
    setExpandedState,
    setRemoteDockMode,
    classifyQuotaWindow,
    matchQuotaGroupsForModel,
  });
}
