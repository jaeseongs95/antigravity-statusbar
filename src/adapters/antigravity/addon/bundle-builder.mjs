/**
 * Deterministic renderer script assembler & direct ESM setup entrypoint for AddonManifest.v3 (SRP).
 *
 * Composes the SOLID DIP factory modules into:
 * 1. `setupStatusbarV3(ctx, opts)` — direct ESM entrypoint for `@extenra/sdk` parity tests.
 * 2. `renderAddonRendererBundle(opts)` — deterministic self-contained script body executed by
 *    Extenra (`>= 3.9.5`) in Isolated World 998 (`(function(addonHost){ ... })(ctx)`).
 *
 * Security Invariants:
 * - Zero manual popover/modal slots (only `antigravity-statusbar.root` for the Tier-3 inline bar).
 * - Branches strictly on `ctx.env.surface` (NEVER raw `hostProfileId`).
 * - Validates loopback-only `baseUrl` and >= 16-char `token` when explicitly provided for tests.
 * - Seals both `addonHost` and `token` strictly inside closure scope (never on `window` or DOM).
 */

import {
  MAX_CUSTOM_LIMIT,
  MIN_CUSTOM_LIMIT,
  PRESET_LIMITS,
} from '../../../core/model/context-policy.mjs';
import { createAddonRegistry } from './addon-bridge.mjs';
import { createAddonHostAdapter } from './addon-host-adapter.mjs';
import { createSidecarApiClient } from './api-client.mjs';
import { createBarController } from './bar-controller.mjs';
import { createBarView } from './bar-view.mjs';
import {
  createBodyMutationObserver,
  startAddonStatusbar,
  startStandbyStatusbar,
} from './bootstrap.mjs';
import { createInlineI18n } from './i18n.mjs';
import {
  assertAddonRegistryPort,
  assertRendererHostPort,
  assertStatusbarApiPort,
} from './ports.mjs';
import { STATUSBAR_STYLE_ID, STATUSBAR_STYLES } from './styles.mjs';
import { OVERLAY_SURFACE_STYLES } from './surface-styles.mjs';
import { createSurfaceViews } from './surface-views.mjs';

const LOOPBACK_URL_RE = /^http:\/\/(?:127\.0\.0\.1|localhost|\[::1\]):\d+$/;
const MIN_TOKEN_LENGTH = 16;

export const ADDON_SLOT_ID = 'antigravity-statusbar.root';
export const ADDON_SLOT_IDS = Object.freeze({
  root: ADDON_SLOT_ID,
});

function serializeSafeJson(val) {
  return JSON.stringify(val)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

const REGEX_PRECEDING_KEYWORDS = new Set([
  'return',
  'throw',
  'case',
  'in',
  'of',
  'typeof',
  'void',
  'delete',
  'new',
  'yield',
  'await',
  'else',
  'do',
]);

function canStartRegex(prevToken) {
  if (!prevToken) return true;
  if (REGEX_PRECEDING_KEYWORDS.has(prevToken)) return true;
  return /^[([{,=;:!&|?+\-*~^%<>]$/.test(prevToken);
}

function readPrevSignificantToken(out) {
  let k = out.length - 1;
  while (k >= 0 && (out[k] === ' ' || out[k] === '\t' || out[k] === '\n' || out[k] === '\r')) {
    k -= 1;
  }
  if (k < 0) return '';
  const ch = out[k];
  if (!/[A-Za-z0-9_$]/.test(ch)) return ch;
  let start = k;
  while (start > 0 && /[A-Za-z0-9_$]/.test(out[start - 1])) {
    start -= 1;
  }
  return out.slice(start, k + 1);
}

function scanQuotedLiteral(src, start, quote) {
  let i = start + 1;
  while (i < src.length) {
    if (src[i] === '\\') {
      i += 2;
      continue;
    }
    if (src[i] === quote) {
      return i + 1;
    }
    i += 1;
  }
  return src.length;
}

function scanRegexLiteral(src, start) {
  let i = start + 1;
  let inClass = false;
  while (i < src.length) {
    const ch = src[i];
    if (ch === '\\') {
      i += 2;
      continue;
    }
    if (ch === '[') {
      inClass = true;
    } else if (ch === ']') {
      inClass = false;
    } else if (ch === '/' && !inClass) {
      i += 1;
      while (i < src.length && /[a-z]/i.test(src[i])) i += 1;
      return i;
    }
    i += 1;
  }
  return src.length;
}

function trimTrailingHorizontalSpace(text) {
  let end = text.length;
  while (end > 0 && (text[end - 1] === ' ' || text[end - 1] === '\t')) {
    end -= 1;
  }
  return end === text.length ? text : text.slice(0, end);
}

const CSS_NO_SPACE_AROUND = new Set(['{', '}', ';', ',']);
const CSS_NO_SPACE_AFTER = new Set(['{', '}', ':', ';', ',']);

function isCssWhitespace(ch) {
  return ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r';
}

function stripBlockCommentsLinear(text) {
  let out = '';
  let i = 0;
  while (i < text.length) {
    const start = text.indexOf('/*', i);
    if (start < 0) {
      out += text.slice(i);
      break;
    }
    out += text.slice(i, start);
    const end = text.indexOf('*/', start + 2);
    if (end < 0) break;
    i = end + 2;
  }
  return out;
}

function compactCssText(css) {
  const withoutComments = stripBlockCommentsLinear(String(css || ''));
  let out = '';
  let pendingSpace = false;
  let lastChar = '';
  for (const ch of withoutComments) {
    if (isCssWhitespace(ch)) {
      if (out.length > 0 && !CSS_NO_SPACE_AFTER.has(lastChar)) {
        pendingSpace = true;
      }
      continue;
    }
    if (CSS_NO_SPACE_AROUND.has(ch)) {
      pendingSpace = false;
      if (ch === '}' && lastChar === ';') {
        out = out.slice(0, -1);
      }
    } else if (pendingSpace) {
      out += ' ';
      pendingSpace = false;
    }
    out += ch;
    lastChar = ch;
  }
  return out;
}

function consumeTemplateTextChar(src, state) {
  const ch = src[state.i];
  const next = src[state.i + 1];
  if (ch === '\\') {
    state.out += src.slice(state.i, state.i + 2);
    state.i += 2;
    return;
  }
  if (ch === '`') {
    state.out += ch;
    state.templateBraceDepths.pop();
    state.atLineStart = false;
    state.i += 1;
    return;
  }
  if (ch === '$' && next === '{') {
    state.out += '${';
    state.templateBraceDepths[state.templateBraceDepths.length - 1] = 1;
    state.atLineStart = false;
    state.i += 2;
    return;
  }
  state.out += ch;
  state.i += 1;
}

function tryConsumeSlashToken(src, state) {
  const next = src[state.i + 1];
  if (next === '/') {
    state.i += 2;
    while (state.i < src.length && src[state.i] !== '\n') state.i += 1;
    return true;
  }
  if (next === '*') {
    const endIdx = src.indexOf('*/', state.i + 2);
    state.i = endIdx >= 0 ? endIdx + 2 : src.length;
    if (!state.atLineStart) state.out += ' ';
    return true;
  }
  if (canStartRegex(readPrevSignificantToken(state.out))) {
    const end = scanRegexLiteral(src, state.i);
    state.out += src.slice(state.i, end);
    state.atLineStart = false;
    state.i = end;
    return true;
  }
  return false;
}

function trackTemplateExprBrace(ch, templateBraceDepths) {
  if (templateBraceDepths.length === 0) return;
  const top = templateBraceDepths.length - 1;
  if (ch === '{') {
    templateBraceDepths[top] += 1;
  } else if (ch === '}') {
    templateBraceDepths[top] -= 1;
  }
}

const JS_NO_SPACE_AFTER = new Set(['(', ')', '{', '}', '[', ']', ',', ';', ':', '=', '&', '|', '?', '<', '>', '!', '*', '%', "'", '"', '`']);
const JS_NO_SPACE_BEFORE = new Set(['(', ')', '{', '}', '[', ']', ',', ';', ':', '=', '&', '|', '?', '<', '>', '!', '*', '%']);
const JS_NO_NEWLINE_AFTER = new Set([';', '{', ',', '(', '[', '=', '?', ':', '&', '|', '.']);
const JS_NO_NEWLINE_BEFORE = new Set([')', ']', '}', '.', '?', ':', '&', '|']);

function consumeCodeChar(src, state) {
  const ch = src[state.i];
  if (ch === ' ' || ch === '\t') {
    if (!state.atLineStart) {
      const prev = state.out[state.out.length - 1] || '';
      if (prev && prev !== ' ' && prev !== '\n' && !JS_NO_SPACE_AFTER.has(prev)) {
        state.out += ' ';
      }
    }
    state.i += 1;
    return;
  }
  if (ch === '\n') {
    if (!state.atLineStart) {
      state.out = trimTrailingHorizontalSpace(state.out);
      const last = state.out[state.out.length - 1] || '';
      if (last && !JS_NO_NEWLINE_AFTER.has(last) && !(state.stripBlockNewlines && last === '}')) {
        state.out += '\n';
      }
      state.atLineStart = true;
    }
    state.i += 1;
    return;
  }
  if (ch === "'" || ch === '"') {
    if (state.out.endsWith(' ')) state.out = state.out.slice(0, -1);
    const end = scanQuotedLiteral(src, state.i, ch);
    state.out += src.slice(state.i, end);
    state.atLineStart = false;
    state.i = end;
    return;
  }
  if (ch === '`') {
    if (state.out.endsWith(' ')) state.out = state.out.slice(0, -1);
    state.out += ch;
    state.templateBraceDepths.push(0);
    state.atLineStart = false;
    state.i += 1;
    return;
  }
  if (ch === '/' && tryConsumeSlashToken(src, state)) {
    return;
  }
  if (JS_NO_SPACE_BEFORE.has(ch) && state.out.endsWith(' ')) {
    state.out = state.out.slice(0, -1);
  }
  if (JS_NO_NEWLINE_BEFORE.has(ch) && state.out.endsWith('\n')) {
    state.out = state.out.slice(0, -1);
  }
  if (ch === '}' && state.out.endsWith(';') && !state.out.endsWith(');')) {
    state.out = state.out.slice(0, -1);
  }
  if ((ch === ')' || ch === '}') && state.out.endsWith(',')) {
    state.out = state.out.slice(0, -1);
  }
  trackTemplateExprBrace(ch, state.templateBraceDepths);
  state.out += ch;
  state.atLineStart = false;
  state.i += 1;
}

/**
 * Lexer-aware deterministic JS comment & indentation compactor for serialized function bodies.
 * Preserves strings (including trailing escaped backslashes), template literals with nested
 * `${...}` expressions, and regex literals verbatim while stripping comments & blank lines.
 *
 * @param {string} source
 * @returns {string}
 */
export function compactJsSource(source, { stripBlockNewlines = false } = {}) {
  const src = String(source || '').replace(/\r\n/g, '\n');
  const state = { out: '', i: 0, atLineStart: true, templateBraceDepths: [], stripBlockNewlines };

  while (state.i < src.length) {
    const depths = state.templateBraceDepths;
    const inTemplateText = depths.length > 0 && depths[depths.length - 1] === 0;
    if (inTemplateText) {
      consumeTemplateTextChar(src, state);
    } else {
      consumeCodeChar(src, state);
    }
  }

  return trimTrailingHorizontalSpace(state.out).trim();
}

/**
 * Direct ESM `AddonContextV3` setup function for SDK `createTestHost` parity testing and modular consumers.
 *
 * @param {object} ctx AddonContextV3 handle
 * @param {object} [opts]
 */
export function setupStatusbarV3(
  ctx,
  {
    doc = typeof document !== 'undefined' ? document : null,
    win = typeof window !== 'undefined' ? window : null,
    baseUrl = null,
    token = null,
    fetchImpl = null,
    pollConfig = {},
  } = {},
) {
  const hostPort = assertRendererHostPort(createAddonHostAdapter(ctx, ADDON_SLOT_IDS));
  const isRemoteWeb = hostPort.surface === 'remote-web';
  const hasStaticInitialConnection = Boolean(!isRemoteWeb && baseUrl && token);
  const netFetchImpl = typeof hostPort.netFetch === 'function' ? hostPort.netFetch : null;
  const api = assertStatusbarApiPort(
    createSidecarApiClient({
      baseUrl: hasStaticInitialConnection ? baseUrl : null,
      token: hasStaticInitialConnection ? token : null,
      netFetchImpl,
      fetchImpl,
    }),
  );
  const i18n = createInlineI18n('ko');
  let runtimeRef = null;
  const addons = assertAddonRegistryPort(
    createAddonRegistry({
      api,
      onChange() {
        if (runtimeRef && typeof runtimeRef.render === 'function') runtimeRef.render();
      },
    }),
  );
  runtimeRef = startAddonStatusbar({
    hostPort,
    api,
    i18n,
    addons,
    createBarViewFn: createBarView,
    createSurfaceViewsFn: createSurfaceViews,
    createBarControllerFn: createBarController,
    doc,
    win,
    cssText: STATUSBAR_STYLES,
    overlayCssText: OVERLAY_SURFACE_STYLES,
    styleId: STATUSBAR_STYLE_ID,
    pollConfig,
    hasStaticInitialConnection,
  });
  return Object.freeze({
    hostPort,
    api,
    i18n,
    addons,
    runtime: runtimeRef,
  });
}

/**
 * Builds the deterministic AddonManifest.v3 renderer script body.
 *
 * Default (`renderAddonRendererBundle()` with no arguments) emits a 100% static, immutable,
 * credential-free bundle suitable for SHA-256 trust pinning and Remote Web static packing.
 *
 * @param {{ baseUrl?: string, token?: string }} [opts]
 * @returns {string}
 */
export function renderAddonRendererBundle(opts = {}) {
  const hasExplicitCreds =
    opts &&
    typeof opts === 'object' &&
    (opts.baseUrl !== undefined || opts.token !== undefined);

  let initialConnection = null;
  if (hasExplicitCreds) {
    const { baseUrl, token } = opts;
    if (typeof baseUrl !== 'string' || !LOOPBACK_URL_RE.test(baseUrl)) {
      throw new Error('Invalid loopback baseUrl for AddonManifest.v3 renderer bundle.');
    }
    if (typeof token !== 'string' || token.length < MIN_TOKEN_LENGTH) {
      throw new Error('Invalid token for AddonManifest.v3 renderer bundle.');
    }
    initialConnection = { baseUrl, token };
  }

  const serializedCfg = serializeSafeJson({
    ...(initialConnection ? { baseUrl: initialConnection.baseUrl, token: initialConnection.token } : {}),
    slotIds: ADDON_SLOT_IDS,
    styleId: STATUSBAR_STYLE_ID,
    styles: compactCssText(STATUSBAR_STYLES),
    overlayStyles: compactCssText(OVERLAY_SURFACE_STYLES),
    limits: {
      min: MIN_CUSTOM_LIMIT,
      max: MAX_CUSTOM_LIMIT,
      presets: PRESET_LIMITS,
    },
  });

  const body = compactJsSource(
    [
      '(function(hostHandle, cfg) {',
      "  if (typeof window === 'undefined' || typeof document === 'undefined') return;",
      `  ${assertRendererHostPort.toString()}`,
      `  ${assertStatusbarApiPort.toString()}`,
      `  ${assertAddonRegistryPort.toString()}`,
      `  ${createAddonHostAdapter.toString()}`,
      `  ${createInlineI18n.toString()}`,
      `  ${createSidecarApiClient.toString()}`,
      `  ${createAddonRegistry.toString()}`,
      `  ${createBarView.toString()}`,
      `  ${createSurfaceViews.toString()}`,
      `  ${createBarController.toString()}`,
      `  ${createBodyMutationObserver.toString()}`,
      `  ${startAddonStatusbar.toString()}`,
      '  const hostPort = assertRendererHostPort(createAddonHostAdapter(hostHandle, cfg.slotIds));',
      "  const isRemoteWeb = hostPort.surface === 'remote-web';",
      '  const hasStaticInitialConnection = Boolean(!isRemoteWeb && cfg.baseUrl && cfg.token);',
      "  const netFetchImpl = typeof hostPort.netFetch === 'function' ? hostPort.netFetch : null;",
      '  const api = assertStatusbarApiPort(createSidecarApiClient({',
      '    baseUrl: hasStaticInitialConnection ? cfg.baseUrl : null,',
      '    token: hasStaticInitialConnection ? cfg.token : null,',
      '    netFetchImpl,',
      '    fetchImpl: null,',
      '  }));',
      "  const i18n = createInlineI18n('ko');",
      '  let runtimeRef = null;',
      '  const addons = assertAddonRegistryPort(createAddonRegistry({',
      '    api,',
      '    onChange() {',
      '      if (runtimeRef && typeof runtimeRef.render === "function") runtimeRef.render();',
      '    },',
      '  }));',
      '  runtimeRef = startAddonStatusbar({',
      '    hostPort,',
      '    api,',
      '    i18n,',
      '    addons,',
      '    createBarViewFn: createBarView,',
      '    createSurfaceViewsFn: createSurfaceViews,',
      '    createBarControllerFn: createBarController,',
      '    doc: document,',
      '    win: window,',
      '    cssText: cfg.styles,',
      '    overlayCssText: cfg.overlayStyles,',
      '    styleId: cfg.styleId,',
      '    hasStaticInitialConnection,',
      '  });',
      `})(typeof addonHost !== 'undefined' ? addonHost : null, ${serializedCfg});`,
    ].join('\n'),
    { stripBlockNewlines: true },
  );

  return [
    '// Auto-generated by antigravity-statusbar (AddonManifest.v3 API-First static trusted renderer bundle)',
    "'use strict';",
    body,
    '',
  ].join('\n');
}

/**
 * Explicit alias emitting the deterministic, immutable, credential-free v3 static renderer bundle.
 *
 * @returns {string}
 */
export function renderAddonStaticBundle() {
  return renderAddonRendererBundle();
}

/**
 * @deprecated Retained only for legacy standby stub contract tests (`TC-ADDON-08`).
 * Production `scripts/install-plugin.mjs` and `scripts/build-renderer.mjs` emit the single static
 * `renderAddonStaticBundle()` and rely on `settingsBridge` standby/active snapshots.
 *
 * Builds the credential-free AddonManifest.v3 standby renderer stub installed prior to
 * Sidecar startup and written back on Sidecar shutdown.
 *
 * @returns {string}
 */
export function renderAddonStandbyStub() {
  const serializedCfg = serializeSafeJson({
    slotIds: ADDON_SLOT_IDS,
    styleId: STATUSBAR_STYLE_ID,
    styles: STATUSBAR_STYLES,
  });

  return [
    '// antigravity-statusbar (AddonManifest.v3 standby renderer stub — zero credentials)',
    "'use strict';",
    '(function(hostHandle, cfg) {',
    "  if (typeof window === 'undefined' || typeof document === 'undefined') return;",
    `  ${assertRendererHostPort.toString()}`,
    `  ${createAddonHostAdapter.toString()}`,
    `  ${createInlineI18n.toString()}`,
    `  ${createBodyMutationObserver.toString()}`,
    `  ${startStandbyStatusbar.toString()}`,
    '  const hostPort = assertRendererHostPort(createAddonHostAdapter(hostHandle, cfg.slotIds));',
    "  const i18n = createInlineI18n('ko');",
    '  startStandbyStatusbar({',
    '    hostPort,',
    '    i18n,',
    '    doc: document,',
    '    win: window,',
    '    cssText: cfg.styles,',
    '    styleId: cfg.styleId,',
    '  });',
    `})(typeof addonHost !== 'undefined' ? addonHost : null, ${serializedCfg});`,
    '',
  ].join('\n');
}
