/**
 * Dedicated CSS stylesheet module for the AddonManifest.v4 Tier-3 inline statusbar canvas (SRP).
 *
 * All popover, modal, settings-page, and toast styling is now 100% owned by the host Tier 1/2
 * declarative UI renderer (`ui-schema-renderer.js`). This stylesheet covers ONLY the compact
 * inline statusbar strip mounted in `antigravity-statusbar.root` and adapts to Dark/Light
 * themes via `--ag-*` semantic host CSS tokens.
 */

/**
 * Stable style identifier registered via `ctx.ui.injectStyle`.
 *
 * @type {string}
 */
export const STATUSBAR_STYLE_ID = 'statusbar-main';

/**
 * Compact Tier-3 inline statusbar stylesheet scoped to `antigravity-statusbar.root`.
 *
 * @type {string}
 */
export const STATUSBAR_STYLES = `
.agy-inline-statusbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px 8px;
  padding: 4px 10px;
  margin-top: 4px;
  border-top: 1px solid var(--ag-border, rgba(255, 255, 255, 0.08));
  font-family: var(--ag-font, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif);
  font-size: 11px;
  line-height: 1.3;
  font-variant-numeric: tabular-nums;
  color: var(--ag-text-muted, rgba(255, 255, 255, 0.72));
  user-select: none;
  position: relative;
  flex-wrap: wrap;
  word-break: keep-all;
  overflow-wrap: break-word;
}
.agy-inline-statusbar.agy-remote-dock {
  margin-top: 0;
  padding: 6px 12px;
  border: 1px solid var(--ag-border, rgba(255, 255, 255, 0.14));
  border-radius: var(--ag-radius, 10px);
  background: var(--ag-surface, rgba(14, 16, 21, 0.96));
  color: var(--ag-text, #f3f4f6);
  box-shadow: var(--ag-shadow, 0 8px 24px rgba(0, 0, 0, 0.45));
}
.agy-inline-left {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  flex-wrap: wrap;
}
.agy-inline-right {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 6px;
  min-width: 0;
  flex-wrap: wrap;
  margin-left: auto;
}
.agy-inline-metric {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  white-space: nowrap;
}
.agy-inline-model-pill {
  display: inline-flex;
  align-items: center;
  font-size: 10px;
  font-weight: 600;
  padding: 1px 6px;
  border-radius: 999px;
  background: var(--ag-accent-subtle, rgba(78, 161, 255, 0.14));
  border: 1px solid var(--ag-accent-border, rgba(78, 161, 255, 0.34));
  color: var(--ag-accent, #b7d7ff);
  max-width: 180px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  flex-shrink: 1;
}
.agy-inline-metric-btn,
.agy-inline-quota-refreshable {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  background: transparent;
  border: none;
  min-width: 24px;
  min-height: 24px;
  padding: 2px 6px;
  border-radius: 5px;
  color: inherit;
  font: inherit;
  cursor: pointer;
  transition: background-color 120ms ease, color 120ms ease;
}
.agy-inline-metric-btn:hover,
.agy-inline-quota-refreshable:hover {
  background: var(--ag-hover-bg, var(--ag-surface-elevated, rgba(255, 255, 255, 0.08)));
  color: var(--ag-text, rgba(255, 255, 255, 0.94));
}
.agy-inline-metric-btn:focus-visible,
.agy-inline-quota-refreshable:focus-visible {
  background: var(--ag-hover-bg, var(--ag-surface-elevated, rgba(255, 255, 255, 0.1)));
  outline: 2px solid var(--ag-primary, #3b82f6);
  outline-offset: 1px;
}
.agy-inline-bar-track {
  display: inline-block;
  width: 48px;
  height: 5px;
  border-radius: 999px;
  background: var(--ag-border, rgba(255, 255, 255, 0.14));
  overflow: hidden;
  flex-shrink: 0;
}
.agy-inline-bar-fill {
  display: block;
  height: 100%;
  width: 0%;
  border-radius: 999px;
  background: var(--ag-accent, #4ea1ff);
  transition: width 160ms ease, background-color 160ms ease;
}
.agy-inline-bar-fill.warn {
  background: var(--ag-warning, #f5b942);
}
.agy-inline-bar-fill.danger {
  background: var(--ag-danger, #f06565);
}
.agy-inline-sep {
  opacity: 0.35;
}
.agy-inline-badge {
  font-size: 10px;
  padding: 1px 5px;
  border-radius: 999px;
  background: var(--ag-danger-subtle, rgba(240, 101, 101, 0.2));
  color: var(--ag-danger, #ff9c9c);
  font-weight: 600;
}
.agy-inline-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  background: var(--ag-surface-alt, var(--ag-surface-elevated, rgba(255, 255, 255, 0.06)));
  border: 1px solid color-mix(in srgb, var(--ag-text-muted, #64748b) 72%, transparent);
  border-radius: 6px;
  color: var(--ag-text, rgba(255, 255, 255, 0.88));
  font: inherit;
  font-size: 11px;
  min-width: 24px;
  min-height: 24px;
  padding: 2px 8px;
  cursor: pointer;
  line-height: 1.35;
  transition: background-color 120ms ease, border-color 120ms ease, color 120ms ease;
}
.agy-inline-btn:hover:not(:disabled) {
  background: var(--ag-hover-bg, rgba(255, 255, 255, 0.13));
  border-color: var(--ag-border-strong, var(--ag-border, rgba(148, 163, 184, 0.34)));
}
.agy-inline-btn:focus-visible:not(:disabled) {
  background: var(--ag-hover-bg, rgba(255, 255, 255, 0.13));
  outline: 2px solid var(--ag-primary, #3b82f6);
  outline-offset: 1px;
}
.agy-inline-btn[aria-expanded="true"] {
  background: var(--ag-accent-subtle, rgba(59, 130, 246, 0.18));
  border-color: var(--ag-accent-border, rgba(59, 130, 246, 0.45));
  color: var(--ag-text, #f3f4f6);
}
.agy-inline-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}
.agy-inline-item-badge {
  display: inline-flex;
  align-items: center;
  font-size: 9.5px;
  font-weight: 700;
  padding: 0 4px;
  border-radius: 999px;
  background: var(--ag-accent-subtle, rgba(56, 189, 248, 0.22));
  color: var(--ag-accent, #7dd3fc);
}
.agy-inline-custom-btns,
.agy-inline-delegated-btns {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  flex-wrap: wrap;
}
.agy-inline-status-note {
  font-size: 10px;
  color: var(--ag-text-muted, rgba(255, 255, 255, 0.6));
}
.agy-inline-status-note:empty,
.agy-inline-delegated-btns:empty,
.agy-inline-custom-btns:empty {
  display: none;
}
@media (prefers-reduced-motion: reduce) {
  .agy-inline-bar-fill,
  .agy-inline-metric-btn,
  .agy-inline-quota-refreshable,
  .agy-inline-btn {
    transition: none;
  }
}
`;
