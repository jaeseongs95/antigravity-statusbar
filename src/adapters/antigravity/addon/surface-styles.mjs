/**
 * Dedicated CSS stylesheet for AddonManifest.v4 Tier-3 Shadow Canvas surfaces (SRP):
 * - Quick Popover (2-tab Context & Settings anchored above the statusbar)
 * - Unified Settings Page (Desktop inline settings canvas & standalone modal)
 * - Global Context Limits Modal
 *
 * Injected strictly through `hostPort.createStyleElementSafe(OVERLAY_SURFACE_STYLES)`
 * into host-owned overlay ShadowRoots (zero raw `<style>` creation, zero unsafe CSS).
 */

/**
 * Shared Shadow-DOM overlay stylesheet for Quick Popover, Settings Canvas, and Global Limits Modal.
 *
 * @type {string}
 */
export const OVERLAY_SURFACE_STYLES = `
:host {
  color-scheme: dark;
  --agy-bg: #0d0f14;
  --agy-surface: #14171f;
  --agy-surface-2: var(--ag-surface-alt, rgba(255, 255, 255, 0.035));
  --agy-surface-hover: var(--ag-hover-bg, rgba(255, 255, 255, 0.075));
  --agy-input-bg: #0a0c10;
  --agy-border: rgba(255, 255, 255, 0.08);
  --agy-border-strong: rgba(255, 255, 255, 0.14);
  --agy-control-border: #6f7a8f;
  --agy-text: #f3f4f6;
  --agy-text-sec: #a1a8b5;
  --agy-text-muted: #939cad;
  --agy-accent: #2563eb;
  --agy-accent-text: #60a5fa;
  --agy-accent-hover: #1d4ed8;
  --agy-accent-soft: var(--ag-accent-subtle, rgba(59, 130, 246, 0.14));
  --agy-accent-border: rgba(59, 130, 246, 0.34);
  --agy-success: #34d399;
  --agy-success-soft: var(--ag-success-subtle, rgba(52, 211, 153, 0.12));
  --agy-success-border: rgba(52, 211, 153, 0.28);
  --agy-warn: #fbbf24;
  --agy-warn-soft: var(--ag-warning-subtle, rgba(251, 191, 36, 0.12));
  --agy-warn-border: rgba(251, 191, 36, 0.3);
  --agy-danger: #fca5a5;
  --agy-danger-bg-hover: #b91c1c;
  --agy-danger-soft: var(--ag-danger-subtle, rgba(248, 113, 113, 0.12));
  --agy-danger-border: rgba(248, 113, 113, 0.32);
  --agy-focus: rgba(59, 130, 246, 0.38);
  --agy-switch-off-bg: #475569;
  --agy-meter-accent: #3b82f6;
  --agy-bd-c3: #14b8a6;
  --agy-bd-c4: #f59e0b;
  --agy-tab-shadow: 0 1px 2px rgba(0, 0, 0, 0.28), inset 0 0 0 1px var(--agy-border-strong);
}

.ag-ui-shell {
  color-scheme: dark;
  max-height: var(--ag-overlay-max-height, inherit);
  background: var(--agy-bg);
  border: 1px solid var(--agy-border-strong);
  border-radius: 12px;
  box-shadow: 0 18px 44px rgba(0, 0, 0, 0.62), 0 0 0 1px rgba(255, 255, 255, 0.03);
}

.ag-ui-shell[data-agy-theme="light"] {
  box-shadow: 0 16px 36px rgba(15, 23, 42, 0.16), 0 0 0 1px rgba(15, 23, 42, 0.06);
}

.ag-inline-page,
.ag-ui-body {
  color-scheme: dark;
  scrollbar-width: thin;
  scrollbar-color: var(--ag-scrollbar-thumb, rgba(148, 163, 184, 0.28)) transparent;
}

.ag-inline-page::-webkit-scrollbar,
.ag-ui-body::-webkit-scrollbar {
  width: 6px;
  height: 6px;
}

.ag-inline-page::-webkit-scrollbar-track,
.ag-inline-page::-webkit-scrollbar-corner,
.ag-ui-body::-webkit-scrollbar-track,
.ag-ui-body::-webkit-scrollbar-corner {
  background: transparent;
}

.ag-inline-page::-webkit-scrollbar-thumb,
.ag-ui-body::-webkit-scrollbar-thumb {
  background: var(--ag-scrollbar-thumb, rgba(148, 163, 184, 0.28));
  border-radius: 999px;
}

.ag-inline-page::-webkit-scrollbar-thumb:hover,
.ag-ui-body::-webkit-scrollbar-thumb:hover {
  background: var(--ag-scrollbar-thumb-hover, rgba(148, 163, 184, 0.46));
}

.ag-inline-page[data-agy-theme="light"],
.ag-ui-shell[data-agy-theme="light"] .ag-ui-body {
  color-scheme: light;
  scrollbar-color: rgba(15, 23, 42, 0.22) transparent;
}

.ag-inline-page[data-agy-theme="light"]::-webkit-scrollbar-thumb,
.ag-ui-shell[data-agy-theme="light"] .ag-ui-body::-webkit-scrollbar-thumb {
  background: rgba(15, 23, 42, 0.22);
}

.ag-inline-page[data-agy-theme="light"]::-webkit-scrollbar-thumb:hover,
.ag-ui-shell[data-agy-theme="light"] .ag-ui-body::-webkit-scrollbar-thumb:hover {
  background: rgba(15, 23, 42, 0.38);
}

.ag-inline-page--canvas {
  width: 100%;
  max-width: 100%;
  padding: 18px 24px 28px 24px;
  gap: 10px;
}

.ag-inline-header--compact {
  padding-right: 40px;
  padding-bottom: 4px;
}

.ag-inline-body {
  flex: 0 0 auto;
  min-height: auto;
  width: 100%;
  padding-bottom: 12px;
}

.ag-ui-header {
  padding: 10px 14px;
  background: var(--agy-surface-2);
  border-bottom: 1px solid var(--agy-border);
}

.ag-ui-title {
  font-size: 13.5px;
  font-weight: 600;
  color: var(--agy-text);
  flex-shrink: 0;
}

.ag-ui-attribution {
  font-size: 10px;
  padding: 1px 7px;
  color: var(--agy-text-muted);
  background: var(--agy-surface-2);
  border: 1px solid var(--agy-border);
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ag-ui-shell[data-agy-theme="light"] .ag-ui-lang-switch,
.ag-inline-page[data-agy-theme="light"] .ag-ui-lang-switch {
  border-color: var(--agy-border-strong);
  background: var(--agy-surface);
}

.ag-ui-shell[data-agy-theme="light"] .ag-ui-lang-btn:not([aria-pressed="true"]),
.ag-inline-page[data-agy-theme="light"] .ag-ui-lang-btn:not([aria-pressed="true"]) {
  color: var(--agy-text-sec);
}

.ag-inline-page[data-agy-theme="light"] .ag-ui-attribution {
  color: var(--agy-text-muted);
  background: var(--agy-surface-2);
  border-color: var(--agy-border);
}

.ag-ui-shell[data-agy-theme="light"] .ag-ui-close {
  color: var(--agy-text-sec);
}

.ag-ui-body {
  padding: 12px 14px calc(14px + env(safe-area-inset-bottom, 0px));
  gap: 0;
}

.agy-surface {
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  gap: 10px;
  width: 100%;
  font-family: var(--ag-font, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif);
  font-size: 12.5px;
  line-height: 1.45;
  color: var(--agy-text);
  font-variant-numeric: tabular-nums;
  word-break: keep-all;
  overflow-wrap: break-word;
}

.agy-surface *,
.agy-surface *::before,
.agy-surface *::after {
  box-sizing: border-box;
}

.ag-ui-shell[data-agy-theme="light"],
.ag-inline-page[data-agy-theme="light"],
.agy-surface[data-agy-theme="light"] {
  color-scheme: light;
  --agy-bg: #ffffff;
  --agy-surface: #f8fafc;
  --agy-surface-2: var(--ag-surface-alt, rgba(15, 23, 42, 0.03));
  --agy-surface-hover: var(--ag-hover-bg, rgba(15, 23, 42, 0.06));
  --agy-input-bg: #ffffff;
  --agy-border: rgba(15, 23, 42, 0.1);
  --agy-border-strong: rgba(15, 23, 42, 0.16);
  --agy-control-border: #64748b;
  --agy-text: #0f172a;
  --agy-text-sec: #475569;
  --agy-text-muted: #4f5d70;
  --agy-accent: #1d4ed8;
  --agy-accent-text: #1d4ed8;
  --agy-accent-hover: #1e40af;
  --agy-accent-soft: var(--ag-accent-subtle, rgba(37, 99, 235, 0.1));
  --agy-accent-border: rgba(37, 99, 235, 0.28);
  --agy-success: #065f46;
  --agy-success-soft: var(--ag-success-subtle, rgba(5, 150, 105, 0.1));
  --agy-success-border: rgba(5, 150, 105, 0.25);
  --agy-warn: #92400e;
  --agy-warn-soft: var(--ag-warning-subtle, rgba(217, 119, 6, 0.1));
  --agy-warn-border: rgba(217, 119, 6, 0.28);
  --agy-danger: #b91c1c;
  --agy-danger-bg-hover: #991b1b;
  --agy-danger-soft: var(--ag-danger-subtle, rgba(220, 38, 38, 0.1));
  --agy-danger-border: rgba(220, 38, 38, 0.28);
  --agy-focus: rgba(37, 99, 235, 0.28);
  --agy-switch-off-bg: var(--ag-toggle-off-bg, #64748b);
  --agy-meter-accent: #1d4ed8;
  --agy-bd-c3: #0f766e;
  --agy-bd-c4: #b45309;
  --agy-tab-shadow: 0 1px 2px rgba(15, 23, 42, 0.08), inset 0 0 0 1px var(--agy-border-strong);
}

.agy-surface--settings {
  width: 100%;
  max-width: 920px;
  gap: 12px;
}

.agy-inline-page-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 10px;
  padding-bottom: 6px;
  border-bottom: 1px solid var(--agy-border);
}

.agy-inline-page-title {
  margin: 0;
  font-size: 18px;
  font-weight: 700;
  letter-spacing: -0.015em;
  color: var(--agy-text);
}

.agy-tabs {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 3px;
  padding: 3px;
  border-radius: 9px;
  background: var(--agy-input-bg);
  border: 1px solid var(--agy-border);
}

.agy-tab {
  appearance: none;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--agy-text-sec);
  font: inherit;
  font-size: 12px;
  font-weight: 600;
  padding: 6px 10px;
  cursor: pointer;
  transition: background-color 130ms ease, color 130ms ease;
}

.agy-tab:hover:not([aria-selected="true"]) {
  color: var(--agy-text);
  background: var(--agy-surface-2);
}

.agy-tab[aria-selected="true"] {
  background: var(--agy-accent);
  color: #ffffff;
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.25);
}

.agy-tab:focus-visible,
.agy-btn:focus-visible,
.agy-switch:focus-visible {
  outline: 2px solid var(--agy-accent);
  outline-offset: 2px;
}

.agy-tabpanel {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

[hidden],
.agy-tabpanel[hidden] {
  display: none !important;
}

.agy-card {
  display: flex;
  flex-direction: column;
  gap: 9px;
  padding: 12px 13px;
  border-radius: 10px;
  background: var(--agy-surface);
  border: 1px solid var(--agy-border);
}

.agy-card--compact {
  padding: 10px 12px;
  gap: 7px;
}

.agy-card-head,
.agy-hero-meta {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
}

.agy-card-title {
  margin: 0;
  font-size: 12.5px;
  font-weight: 600;
  color: var(--agy-text);
}

.agy-card-desc {
  margin: 0;
  font-size: 11.5px;
  color: var(--agy-text-muted);
  line-height: 1.45;
}

.agy-hero-model-wrap {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
  min-width: 0;
  max-width: 100%;
}

.agy-model-badge,
.agy-model-runtime {
  display: inline-block;
  vertical-align: middle;
  max-width: 100%;
  padding: 2px 8px;
  border-radius: 6px;
  font-size: 11.5px;
  font-weight: 600;
  color: var(--agy-text);
  background: var(--agy-surface-2);
  border: 1px solid var(--agy-border);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.agy-model-runtime {
  padding: 2px 7px;
  font-size: 10.5px;
  font-weight: 500;
  color: var(--agy-text-sec);
}

.agy-muted {
  margin: 0;
  font-size: 11.5px;
  color: var(--agy-text-muted);
}

.agy-hero-stats {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
}

.agy-hero-pct {
  font-size: 20px;
  font-weight: 700;
  letter-spacing: -0.02em;
  color: var(--agy-text);
}

.agy-hero-tokens {
  font-size: 12px;
  color: var(--agy-text-sec);
}

.agy-meter-track {
  width: 100%;
  height: 6px;
  border-radius: 999px;
  background: rgba(148, 163, 184, 0.16);
  overflow: hidden;
}

.agy-meter-fill {
  height: 100%;
  width: 0%;
  border-radius: 999px;
  background: var(--agy-meter-accent);
  transition: width 160ms ease, background-color 160ms ease;
}

.agy-meter-fill--warn {
  background: var(--agy-warn);
}

.agy-meter-fill--danger {
  background: var(--agy-danger);
}

.agy-bd-list {
  display: flex;
  flex-direction: column;
  gap: 7px;
}

.agy-bd-row {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.agy-bd-meta {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 11.5px;
}

.agy-bd-label {
  color: var(--agy-text-sec);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.agy-bd-val {
  color: var(--agy-text);
  font-weight: 500;
  white-space: nowrap;
  flex-shrink: 0;
}

.agy-bd-track {
  width: 100%;
  height: 4px;
  border-radius: 999px;
  background: rgba(148, 163, 184, 0.14);
  overflow: hidden;
}

.agy-bd-bar {
  height: 100%;
  border-radius: 999px;
  background: var(--agy-accent);
  transition: width 160ms ease;
}

.agy-bd-bar--c1 { background: #3b82f6; }
.agy-bd-bar--c2 { background: #6366f1; }
.agy-bd-bar--c3 { background: var(--agy-bd-c3); }
.agy-bd-bar--c4 { background: var(--agy-bd-c4); }
.agy-bd-bar--c5 { background: #8b5cf6; }

.agy-seg {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  padding: 2px;
  border-radius: 8px;
  background: var(--agy-input-bg);
  border: 1px solid var(--agy-border);
  width: fit-content;
  max-width: 100%;
  flex-wrap: wrap;
}

.agy-seg--full {
  display: grid;
  grid-template-columns: 1fr 1fr;
  width: 100%;
}

.agy-seg-btn {
  appearance: none;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--agy-text-sec);
  font: inherit;
  font-size: 11.5px;
  font-weight: 600;
  padding: 5px 10px;
  min-height: 27px;
  cursor: pointer;
  line-height: 1.25;
  transition: background-color 120ms ease, color 120ms ease;
}

.agy-seg-btn:hover:not(:disabled):not([aria-pressed="true"]) {
  color: var(--agy-text);
  background: var(--agy-surface-hover);
}

.agy-seg-btn[aria-pressed="true"] {
  background: var(--agy-accent);
  color: #ffffff;
}

.agy-seg-btn:focus-visible {
  outline: 2px solid var(--agy-accent);
  outline-offset: 1px;
}

.agy-seg-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.agy-chips {
  display: flex;
  align-items: center;
  gap: 5px;
  flex-wrap: wrap;
}

.agy-chip {
  appearance: none;
  border: 1px solid var(--agy-control-border);
  background: var(--agy-surface-2);
  color: var(--agy-text-sec);
  border-radius: 6px;
  font: inherit;
  font-size: 11px;
  font-weight: 500;
  min-width: 24px;
  min-height: 24px;
  padding: 3px 8px;
  cursor: pointer;
  line-height: 1.3;
  transition: background-color 120ms ease, border-color 120ms ease, color 120ms ease;
}

.agy-chip:hover:not(:disabled) {
  background: var(--agy-surface-hover);
  border-color: var(--agy-text-sec);
  color: var(--agy-text);
}

.agy-chip[aria-pressed="true"] {
  background: var(--agy-accent-soft);
  border-color: var(--agy-accent-text);
  color: var(--agy-text);
  font-weight: 600;
}

.agy-chip--over {
  color: var(--agy-text-sec);
  border-style: dashed;
  border-color: var(--agy-control-border);
}

.agy-chip:focus-visible {
  outline: 2px solid var(--agy-accent);
  outline-offset: 1px;
}

.agy-inline-form {
  display: flex;
  align-items: center;
  gap: 6px;
  width: 100%;
}

.agy-input {
  flex: 1 1 auto;
  min-width: 0;
  width: 100%;
  background: var(--agy-input-bg);
  color: var(--agy-text);
  border: 1px solid var(--agy-control-border);
  border-radius: 7px;
  padding: 6px 10px;
  font: inherit;
  font-size: 12.5px;
  line-height: 1.4;
  transition: border-color 120ms ease, box-shadow 120ms ease;
}

.agy-input::placeholder {
  color: var(--agy-text-muted);
}

.agy-input:hover:not(:disabled):not(:focus) {
  border-color: var(--agy-text-sec);
}

.agy-input:focus {
  outline: 2px solid var(--agy-accent);
  outline-offset: 1px;
  border-color: var(--agy-accent);
  box-shadow: 0 0 0 2.5px var(--agy-focus);
}

.agy-actions {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}

.agy-btn {
  appearance: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  border: 1px solid var(--agy-control-border);
  background: var(--agy-surface-2);
  color: var(--agy-text);
  border-radius: 7px;
  padding: 6px 11px;
  min-height: 31px;
  font: inherit;
  font-size: 12px;
  font-weight: 500;
  white-space: nowrap;
  cursor: pointer;
  transition: background-color 120ms ease, border-color 120ms ease, color 120ms ease, opacity 120ms ease;
}

.agy-btn:hover:not(:disabled) {
  background: var(--agy-surface-hover);
  border-color: var(--agy-text-sec);
}

.agy-btn:disabled {
  opacity: 0.42;
  cursor: not-allowed;
}

.agy-btn--primary {
  background: var(--agy-accent);
  border-color: transparent;
  color: #ffffff;
  font-weight: 600;
}

.agy-btn--primary:hover:not(:disabled) {
  background: var(--agy-accent-hover);
  border-color: transparent;
}

.agy-btn--ghost {
  background: transparent;
  border-color: transparent;
  color: var(--agy-text-sec);
  padding: 4px 8px;
  min-height: 26px;
  font-size: 11.5px;
}

.agy-btn--ghost:hover:not(:disabled) {
  background: var(--agy-surface-hover);
  border-color: transparent;
  color: var(--agy-text);
}

.agy-btn--sm {
  padding: 4px 9px;
  min-height: 26px;
  font-size: 11.5px;
}

.agy-btn--danger {
  background: var(--agy-danger-soft);
  border-color: var(--agy-danger);
  color: var(--agy-danger);
}

.agy-btn--danger:hover:not(:disabled) {
  background: var(--agy-danger-bg-hover);
  border-color: transparent;
  color: #ffffff;
}

.agy-switch-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.agy-switch-label {
  font-size: 12.5px;
  font-weight: 500;
  color: var(--agy-text);
}

.agy-switch {
  appearance: none;
  position: relative;
  display: inline-flex;
  align-items: center;
  width: 40px;
  height: 24px;
  padding: 0;
  border-radius: 999px;
  border: 1px solid var(--agy-control-border);
  background: var(--agy-switch-off-bg);
  cursor: pointer;
  flex-shrink: 0;
  transition: background-color 140ms ease, border-color 140ms ease;
}

.agy-switch-thumb {
  display: block;
  width: 16px;
  height: 16px;
  border-radius: 50%;
  background: #ffffff;
  transform: translateX(3px);
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.32);
  transition: transform 140ms ease;
}

.agy-switch[aria-checked="true"] {
  background: var(--agy-accent);
  border-color: transparent;
}

.agy-switch[aria-checked="true"] .agy-switch-thumb {
  transform: translateX(19px);
}

.agy-field-group {
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.agy-field-label {
  font-size: 11.5px;
  font-weight: 500;
  color: var(--agy-text-sec);
}

.agy-priority-bar {
  display: flex;
  align-items: center;
  gap: 5px;
  flex-wrap: wrap;
  padding: 7px 10px;
  border-radius: 8px;
  background: var(--agy-surface-2);
  border: 1px solid var(--agy-border);
  font-size: 11.5px;
  color: var(--agy-text-sec);
}

.agy-priority-step {
  padding: 1px 6px;
  border-radius: 5px;
  background: var(--agy-surface);
  border: 1px solid var(--agy-border);
  color: var(--agy-text);
  font-weight: 500;
  font-size: 11px;
}

.agy-priority-sep {
  color: var(--agy-text-muted);
  font-size: 10.5px;
}

.agy-pill {
  display: inline-flex;
  align-items: center;
  padding: 2px 7px;
  border-radius: 999px;
  font-size: 10.5px;
  font-weight: 600;
  background: var(--agy-surface-2);
  border: 1px solid var(--agy-border);
  color: var(--agy-text-sec);
  white-space: nowrap;
}

.agy-banner,
.agy-summary-strip {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
}

.agy-banner {
  gap: 10px;
  padding: 8px 11px;
  border-radius: 8px;
  font-size: 11.5px;
  line-height: 1.45;
  background: var(--agy-accent-soft);
  border: 1px solid var(--agy-accent-border);
  color: var(--agy-text);
}

.agy-pill--accent {
  background: var(--agy-accent-soft);
  border-color: var(--agy-accent-border);
  color: var(--agy-accent-text);
}

.agy-pill--success,
.agy-banner--success {
  background: var(--agy-success-soft);
  border-color: var(--agy-success-border);
  color: var(--agy-success);
}

.agy-pill--warn,
.agy-banner--warn {
  background: var(--agy-warn-soft);
  border-color: var(--agy-warn-border);
  color: var(--agy-warn);
}

.agy-pill--danger,
.agy-banner--danger {
  background: var(--agy-danger-soft);
  border-color: var(--agy-danger-border);
  color: var(--agy-danger);
}

.agy-list,
.agy-list-main {
  display: flex;
  flex-direction: column;
}

.agy-list {
  gap: 6px;
}

.agy-list-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 7px 9px;
  border-radius: 8px;
  background: var(--agy-surface-2);
  border: 1px solid var(--agy-border);
}

.agy-list-main {
  gap: 1px;
  min-width: 0;
  flex: 1 1 auto;
}

.agy-list-title,
.agy-list-sub {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.agy-list-title {
  font-size: 12px;
  font-weight: 500;
  color: var(--agy-text);
}

.agy-list-sub {
  font-size: 11px;
  color: var(--agy-text-muted);
}

.agy-row-actions {
  display: inline-flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 5px;
  max-width: 100%;
  flex-shrink: 1;
}

.agy-divider {
  height: 1px;
  width: 100%;
  background: var(--agy-border);
}

.agy-summary-strip {
  gap: 10px;
}

@media (max-width: 480px) {
  .ag-ui-attribution {
    max-width: 112px;
  }
  .agy-inline-form {
    flex-wrap: wrap;
  }
  .agy-list-row {
    flex-wrap: wrap;
  }
}

@media (prefers-reduced-motion: reduce) {
  .agy-tab,
  .agy-meter-fill,
  .agy-bd-bar,
  .agy-seg-btn,
  .agy-chip,
  .agy-input,
  .agy-btn,
  .agy-switch,
  .agy-switch-thumb {
    transition: none;
  }
}
`;
