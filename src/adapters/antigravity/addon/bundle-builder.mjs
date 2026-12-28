/**
 * Deterministic modular CommonJS renderer bundle builder & direct ESM setup entrypoint for AddonManifest.v4 (SRP).
 *
 * Composes the SOLID DIP factory modules into:
 * 1. `setupStatusbarV3(ctx, opts)` — direct ESM entrypoint for `@extenra/sdk` parity tests.
 * 2. `renderAddonRendererBundleFiles(opts)` — deterministic multi-file CommonJS + frozen JSON bundle
 *    (`runtime/renderer/`) verified by Extenra (`>= 6.1.0`) with Merkle SHA-256 (`integrity.rendererBundleSha256`),
 *    cross-module AST static analysis (`analyzeModuleGraph`, `AnalyzerPolicyV1`), and isolated `runStagedModuleBundle()` execution
 *    across Desktop (Electron World 998) and Remote Web surfaces.
 *
 * Security Invariants:
 * - Zero manual popover/modal slots (only `antigravity-statusbar.root` for the Tier-3 inline bar).
 * - Branches strictly on `ctx.env.surface` (NEVER raw `hostProfileId`).
 * - Validates loopback-only `baseUrl` and >= 16-char `token` when explicitly provided for tests.
 * - Seals both `ctx` and any test `token` strictly inside closure scope (never on `window` or DOM).
 */

import crypto from 'node:crypto';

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
import { ADDON_ENUMS, RENDERER_ENUMS } from './enums.mjs';
import { createInlineI18n } from './i18n.mjs';
import {
  assertAddonRegistryPort,
  assertRendererHostPort,
  assertStatusbarApiPort,
  safeLogWarn,
  trimSafe,
} from './ports.mjs';
import { STATUSBAR_STYLE_ID, STATUSBAR_STYLES } from './styles.mjs';
import { OVERLAY_SURFACE_STYLES } from './surface-styles.mjs';
import { createSurfaceViews } from './surface-views.mjs';

const LOOPBACK_URL_RE = /^http:\/\/(?:127\.0\.0\.1|localhost|\[::1\]):([1-9]\d{0,4})$/;
const MIN_TOKEN_LENGTH = 16;

function isValidLoopbackBaseUrl(baseUrl) {
  if (typeof baseUrl !== 'string') return false;
  const match = LOOPBACK_URL_RE.exec(baseUrl);
  if (!match) return false;
  const port = Number(match[1]);
  return Number.isInteger(port) && port >= 1 && port <= 65535;
}

export const ADDON_SLOT_ID = 'antigravity-statusbar.root';
export const ADDON_SLOT_IDS = Object.freeze({
  root: ADDON_SLOT_ID,
});
export const RENDERER_BUNDLE_ROOT_DIR = 'runtime/renderer';
export const RENDERER_BUNDLE_ENTRY_FILE = 'index.js';
export const RENDERER_BUNDLE_FORMAT = 'cjs';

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

function readPrevSignificantToken(buf) {
  let k = buf.length - 1;
  while (k >= 0 && (buf[k] === ' ' || buf[k] === '\t' || buf[k] === '\n' || buf[k] === '\r')) {
    k -= 1;
  }
  if (k < 0) return '';
  const chunk = buf[k];
  if (chunk.length > 1) return chunk[chunk.length - 1];
  if (!/[A-Za-z0-9_$]/.test(chunk)) return chunk;
  const chars = [chunk];
  k -= 1;
  while (k >= 0 && buf[k].length === 1 && /[A-Za-z0-9_$]/.test(buf[k])) {
    chars.push(buf[k]);
    k -= 1;
  }
  return chars.toReversed().join('');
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

function trimTrailingHorizontalSpaceBuf(buf) {
  while (buf.length > 0 && (buf[buf.length - 1] === ' ' || buf[buf.length - 1] === '\t')) {
    buf.pop();
  }
}

function tailChar(buf) {
  if (buf.length === 0) return '';
  const last = buf[buf.length - 1];
  return last[last.length - 1];
}

function tailIs(buf, ch) {
  return buf.length > 0 && buf[buf.length - 1] === ch;
}

function tailIsParenSemi(buf) {
  return buf.length >= 2 && buf[buf.length - 1] === ';' && buf[buf.length - 2] === ')';
}

const CSS_NO_SPACE_AROUND = new Set(['{', '}', ';', ',', '>', '~']);
const CSS_NO_SPACE_AFTER = new Set(['{', '}', ':', ';', ',', '>', '~', '(']);
const CSS_NO_SPACE_BEFORE = new Set([')']);

function isCssWhitespace(ch) {
  return ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r';
}

function stripBlockCommentsLinear(text) {
  const parts = [];
  let i = 0;
  while (i < text.length) {
    const start = text.indexOf('/*', i);
    if (start < 0) {
      parts.push(text.slice(i));
      break;
    }
    parts.push(text.slice(i, start));
    const end = text.indexOf('*/', start + 2);
    if (end < 0) break;
    i = end + 2;
  }
  return parts.join('');
}

function compactCssText(css) {
  const withoutComments = stripBlockCommentsLinear(String(css || ''));
  const buf = [];
  let pendingSpace = false;
  let lastChar = '';
  for (let i = 0; i < withoutComments.length; i += 1) {
    const ch = withoutComments[i];
    if (isCssWhitespace(ch)) {
      if (buf.length > 0 && !CSS_NO_SPACE_AFTER.has(lastChar)) {
        pendingSpace = true;
      }
      continue;
    }
    if (CSS_NO_SPACE_AROUND.has(ch) || CSS_NO_SPACE_BEFORE.has(ch)) {
      pendingSpace = false;
      if (ch === '}' && lastChar === ';') {
        buf.pop();
      }
    } else if (pendingSpace) {
      buf.push(' ');
      pendingSpace = false;
    }
    buf.push(ch);
    lastChar = ch;
  }
  const varMap = new Map();
  return buf
    .join('')
    .replace(/\[([a-z][a-z0-9-]*)="([a-z][a-z0-9_-]*)"\]/gi, '[$1=$2]')
    .replace(/#([0-9a-f])\1([0-9a-f])\2([0-9a-f])\3(?![0-9a-f])/gi, '#$1$2$3')
    .replace(/(^|[:,(\s])0\.(\d+)/g, '$1.$2')
    .replace(/(^|[:,(\s])0px\b/g, (_, pre) => `${pre}0`)
    .replace(/--agy-[a-z0-9-]+/g, (name) => {
      let shortName = varMap.get(name);
      if (!shortName) {
        shortName = `--a${varMap.size.toString(36)}`;
        varMap.set(name, shortName);
      }
      return shortName;
    });
}

function consumeTemplateTextChar(src, state) {
  const ch = src[state.i];
  const next = src[state.i + 1];
  if (ch === '\\') {
    state.buf.push(src.slice(state.i, state.i + 2));
    state.i += 2;
    return;
  }
  if (ch === '`') {
    state.buf.push(ch);
    state.templateBraceDepths.pop();
    state.atLineStart = false;
    state.i += 1;
    return;
  }
  if (ch === '$' && next === '{') {
    state.buf.push('${');
    state.templateBraceDepths[state.templateBraceDepths.length - 1] = 1;
    state.atLineStart = false;
    state.i += 2;
    return;
  }
  state.buf.push(ch);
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
    if (!state.atLineStart && !tailIs(state.buf, ' ')) state.buf.push(' ');
    return true;
  }
  if (canStartRegex(readPrevSignificantToken(state.buf))) {
    const end = scanRegexLiteral(src, state.i);
    state.buf.push(src.slice(state.i, end));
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
  const { buf } = state;
  const ch = src[state.i];
  if (ch === ' ' || ch === '\t') {
    if (!state.atLineStart) {
      const prev = tailChar(buf);
      const next = src[state.i + 1] || '';
      const skipAfterPlusMinus = (prev === '+' || prev === '-') && next !== prev;
      if (prev && prev !== ' ' && prev !== '\n' && !JS_NO_SPACE_AFTER.has(prev) && !skipAfterPlusMinus) {
        buf.push(' ');
      }
    }
    state.i += 1;
    return;
  }
  if (ch === '\n') {
    if (!state.atLineStart) {
      trimTrailingHorizontalSpaceBuf(buf);
      const last = tailChar(buf);
      if (last && !JS_NO_NEWLINE_AFTER.has(last) && !(state.stripBlockNewlines && last === '}')) {
        buf.push('\n');
      }
      state.atLineStart = true;
    }
    state.i += 1;
    return;
  }
  if (ch === "'" || ch === '"') {
    if (tailIs(buf, ' ')) buf.pop();
    const end = scanQuotedLiteral(src, state.i, ch);
    buf.push(src.slice(state.i, end));
    state.atLineStart = false;
    state.i = end;
    return;
  }
  if (ch === '`') {
    if (tailIs(buf, ' ')) buf.pop();
    buf.push(ch);
    state.templateBraceDepths.push(0);
    state.atLineStart = false;
    state.i += 1;
    return;
  }
  if (ch === '/' && tryConsumeSlashToken(src, state)) {
    return;
  }
  if (JS_NO_SPACE_BEFORE.has(ch) && tailIs(buf, ' ')) {
    buf.pop();
  } else if ((ch === '+' || ch === '-') && tailIs(buf, ' ')) {
    const beforeSpace = buf.length >= 2 ? buf[buf.length - 2] : '';
    const prevCh = beforeSpace ? beforeSpace[beforeSpace.length - 1] : '';
    if (prevCh !== ch) buf.pop();
  }
  if (JS_NO_NEWLINE_BEFORE.has(ch) && tailIs(buf, '\n')) {
    buf.pop();
  }
  if (ch === '}' && tailIs(buf, ';') && !tailIsParenSemi(buf)) {
    buf.pop();
  }
  if ((ch === ')' || ch === '}') && tailIs(buf, ',')) {
    buf.pop();
  }
  trackTemplateExprBrace(ch, state.templateBraceDepths);
  buf.push(ch);
  state.atLineStart = false;
  state.i += 1;
}

/**
 * Lexer-aware deterministic O(N) JS comment & indentation compactor for serialized function bodies.
 * Preserves strings (including trailing escaped backslashes), template literals with nested
 * `${...}` expressions, and regex literals verbatim while stripping comments & blank lines.
 *
 * @param {string} source
 * @param {{ stripBlockNewlines?: boolean }} [options]
 * @returns {string}
 */
export function compactJsSource(source, { stripBlockNewlines = false } = {}) {
  const src = String(source || '').replace(/\r\n/g, '\n');
  const state = { buf: [], i: 0, atLineStart: true, templateBraceDepths: [], stripBlockNewlines };

  while (state.i < src.length) {
    const depths = state.templateBraceDepths;
    const inTemplateText = depths.length > 0 && depths[depths.length - 1] === 0;
    if (inTemplateText) {
      consumeTemplateTextChar(src, state);
    } else {
      consumeCodeChar(src, state);
    }
  }

  trimTrailingHorizontalSpaceBuf(state.buf);
  return state.buf.join('').trim();
}

/**
 * Direct ESM `AddonContextV3` setup function for SDK `createTestHost` parity testing and modular consumers.
 *
 * @param {object} ctx AddonContextV3 handle
 * @param {{
 *   doc?: Document | null,
 *   win?: Window | null,
 *   baseUrl?: string | null,
 *   token?: string | null,
 *   fetchImpl?: typeof fetch | null,
 *   pollConfig?: Record<string, number>,
 * }} [opts]
 * @returns {Readonly<{
 *   hostPort: Record<string, unknown>,
 *   api: Record<string, unknown>,
 *   i18n: Record<string, unknown>,
 *   addons: Record<string, unknown>,
 *   runtime: Record<string, unknown>,
 * }>}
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
  const isRemoteWeb = hostPort.surface === ADDON_ENUMS.HOST_SURFACE.REMOTE_WEB;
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
  const i18n = createInlineI18n(RENDERER_ENUMS.LOC.KO);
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

function validateExplicitBundleCreds(opts, label) {
  const hasExplicitCreds =
    opts &&
    typeof opts === 'object' &&
    (opts.baseUrl !== undefined || opts.token !== undefined);
  if (!hasExplicitCreds) return null;
  const { baseUrl, token } = opts;
  if (!isValidLoopbackBaseUrl(baseUrl)) {
    throw new Error(`Invalid loopback baseUrl for ${label}.`);
  }
  if (typeof token !== 'string' || token.trim().length < MIN_TOKEN_LENGTH || /[\x00-\x1f\x7f]/.test(token)) {
    throw new Error(`Invalid token for ${label}.`);
  }
  return { baseUrl, token: token.trim() };
}

function buildCjsModuleSource(headerLines, bodyParts, exportNames) {
  const compactedBody = compactJsSource(bodyParts.join('\n\n'));
  const lines = [
    "'use strict';",
    ...headerLines,
    compactedBody,
    `module.exports = { ${exportNames.join(', ')} };`,
    '',
  ];
  return lines.join('\n');
}

/**
 * Computes the Extenra v6.0.0 domain-separated Merkle SHA-256 digest (`extenra-renderer-bundle-v1`)
 * over a map or plain record of modular CommonJS renderer bundle files.
 *
 * @param {Map<string, string | Buffer> | Record<string, string | Buffer>} files
 * @param {string} [format='cjs']
 * @param {string} [entryKey='index.js']
 * @returns {string}
 */
export function computeRendererBundleSha256(
  files,
  format = RENDERER_BUNDLE_FORMAT,
  entryKey = RENDERER_BUNDLE_ENTRY_FILE,
) {
  const entries =
    files instanceof Map ? Array.from(files.entries()) : Object.entries(files || {});
  entries.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  const hasher = crypto.createHash('sha256');
  hasher.update('extenra-renderer-bundle-v1\n', 'utf8');
  hasher.update(`format:${String(format || RENDERER_BUNDLE_FORMAT)}\n`, 'utf8');
  hasher.update(`entry:${String(entryKey || RENDERER_BUNDLE_ENTRY_FILE)}\n`, 'utf8');
  for (let i = 0; i < entries.length; i += 1) {
    const [posixKey, value] = entries[i];
    const buf = Buffer.isBuffer(value) ? value : Buffer.from(String(value), 'utf8');
    const fileSha = crypto.hash('sha256', buf, 'hex');
    hasher.update(posixKey, 'utf8');
    hasher.update('\0', 'utf8');
    hasher.update(fileSha, 'utf8');
    hasher.update('\n', 'utf8');
  }
  return hasher.digest('hex');
}

/**
 * Emits the deterministic `AddonManifest.v4` multi-file CommonJS + frozen JSON renderer bundle
 * (`runtime/renderer/`) consumed by Extenra `>= 6.1.0` (`entry.rendererBundle`).
 *
 * Default (`renderAddonRendererBundleFiles()` with no arguments) emits 100% static, immutable,
 * credential-free modules suitable for Merkle SHA-256 trust pinning and Remote Web packing.
 *
 * @param {{ baseUrl?: string, token?: string }} [opts]
 * @returns {Map<string, string>} Deterministically sorted map of POSIX relative paths to UTF-8 LF contents.
 */
export function renderAddonRendererBundleFiles(opts = {}) {
  const initialConnection = validateExplicitBundleCreds(opts, 'AddonManifest.v4 renderer bundle');

  const cfgPayload = {
    ...(initialConnection ? { baseUrl: initialConnection.baseUrl, token: initialConnection.token } : {}),
    slotIds: ADDON_SLOT_IDS,
    styleId: STATUSBAR_STYLE_ID,
    styles: compactCssText(STATUSBAR_STYLES),
    overlayStyles: compactCssText(OVERLAY_SURFACE_STYLES),
  };

  const indexSource = [
    '// Auto-generated by antigravity-statusbar (AddonManifest.v4 modular CJS renderer entry)',
    "'use strict';",
    "const E = require('./enums.json');",
    "const cfg = require('./config.json');",
    "const { createAddonHostAdapter } = require('./addon-host-adapter.js');",
    "const { createInlineI18n } = require('./i18n.js');",
    "const { createSidecarApiClient } = require('./api-client.js');",
    "const { createAddonRegistry } = require('./addon-bridge.js');",
    "const { createBarView } = require('./bar-view.js');",
    "const { createSurfaceViews } = require('./surface-views.js');",
    "const { createBarController } = require('./bar-controller.js');",
    "const { assertRendererHostPort, assertStatusbarApiPort, assertAddonRegistryPort } = require('./ports.js');",
    "const { startAddonStatusbar } = require('./bootstrap.js');",
    'function setup(ctx) {',
    '  const hostPort = assertRendererHostPort(createAddonHostAdapter(ctx, cfg.slotIds));',
    '  const fallbackAnchor =',
    "    typeof document === 'undefined' && ctx && ctx.dom && typeof ctx.dom.queryAnchor === 'function'",
    "      ? ctx.dom.queryAnchor(E.DA.CV) ||",
    "          ctx.dom.queryAnchor(E.DA.AC) ||",
    "          ctx.dom.queryAnchor(E.DA.SB)",
    '      : null;',
    "  const resolvedDoc = typeof document !== 'undefined' ? document : fallbackAnchor?.ownerDocument || null;",
    '  if (!resolvedDoc) return;',
    "  const resolvedWin = typeof window !== 'undefined' ? window : null;",
    '  const isRemoteWeb = hostPort.surface === E.HS.REMOTE_WEB;',
    '  const hasStaticInitialConnection = Boolean(!isRemoteWeb && cfg.baseUrl && cfg.token);',
    "  const netFetchImpl = typeof hostPort.netFetch === 'function' ? hostPort.netFetch : null;",
    '  const api = assertStatusbarApiPort(',
    '    createSidecarApiClient({',
    '      baseUrl: hasStaticInitialConnection ? cfg.baseUrl : null,',
    '      token: hasStaticInitialConnection ? cfg.token : null,',
    '      netFetchImpl,',
    '      fetchImpl: null,',
    '    }),',
    '  );',
    '  const i18n = createInlineI18n(E.LOC.KO);',
    '  let runtimeRef = null;',
    '  const addons = assertAddonRegistryPort(',
    '    createAddonRegistry({',
    '      api,',
    '      onChange() {',
    "        if (runtimeRef && typeof runtimeRef.render === 'function') runtimeRef.render();",
    '      },',
    '    }),',
    '  );',
    '  runtimeRef = startAddonStatusbar({',
    '    hostPort,',
    '    api,',
    '    i18n,',
    '    addons,',
    '    createBarViewFn: createBarView,',
    '    createSurfaceViewsFn: createSurfaceViews,',
    '    createBarControllerFn: createBarController,',
    '    doc: resolvedDoc,',
    '    win: resolvedWin,',
    '    cssText: cfg.styles,',
    '    overlayCssText: cfg.overlayStyles,',
    '    styleId: cfg.styleId,',
    '    hasStaticInitialConnection,',
    '  });',
    '  return runtimeRef;',
    '}',
    'module.exports = setup;',
    '',
  ].join('\n');

  const rawEntries = [
    [
      'addon-bridge.js',
      buildCjsModuleSource(["const E = require('./enums.json');"], [createAddonRegistry.toString()], ['createAddonRegistry']),
    ],
    [
      'addon-host-adapter.js',
      buildCjsModuleSource(
        ["const E = require('./enums.json');", "const { trimSafe } = require('./ports.js');"],
        [createAddonHostAdapter.toString()],
        ['createAddonHostAdapter'],
      ),
    ],
    [
      'api-client.js',
      buildCjsModuleSource(
        ["const E = require('./enums.json');", "const { trimSafe } = require('./ports.js');"],
        [createSidecarApiClient.toString()],
        ['createSidecarApiClient'],
      ),
    ],
    [
      'bar-controller.js',
      buildCjsModuleSource(
        ["const E = require('./enums.json');", "const { trimSafe } = require('./ports.js');"],
        [createBarController.toString()],
        ['createBarController'],
      ),
    ],
    [
      'bar-view.js',
      buildCjsModuleSource(["const E = require('./enums.json');"], [createBarView.toString()], ['createBarView']),
    ],
    [
      'bootstrap.js',
      buildCjsModuleSource(
        ["const E = require('./enums.json');", "const { trimSafe, safeLogWarn: logWarn } = require('./ports.js');"],
        [createBodyMutationObserver.toString(), startAddonStatusbar.toString()],
        ['createBodyMutationObserver', 'startAddonStatusbar'],
      ),
    ],
    ['config.json', `${JSON.stringify(cfgPayload, null, 2)}\n`],
    ['enums.json', `${JSON.stringify(RENDERER_ENUMS, null, 2)}\n`],
    [
      'i18n.js',
      buildCjsModuleSource(["const E = require('./enums.json');"], [createInlineI18n.toString()], ['createInlineI18n']),
    ],
    ['index.js', indexSource],
    ['package.json', `${JSON.stringify({ type: 'commonjs' }, null, 2)}\n`],
    [
      'ports.js',
      buildCjsModuleSource(
        [],
        [
          assertRendererHostPort.toString(),
          assertStatusbarApiPort.toString(),
          assertAddonRegistryPort.toString(),
          trimSafe.toString(),
          safeLogWarn.toString(),
        ],
        ['assertRendererHostPort', 'assertStatusbarApiPort', 'assertAddonRegistryPort', 'trimSafe', 'safeLogWarn'],
      ),
    ],
    [
      'surface-views.js',
      buildCjsModuleSource(["const E = require('./enums.json');"], [createSurfaceViews.toString()], ['createSurfaceViews']),
    ],
  ];
  rawEntries.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));

  const out = new Map();
  for (const [key, src] of rawEntries) {
    out.set(key, String(src).replace(/\r\n/g, '\n'));
  }
  return out;
}

/**
 * @deprecated Retained only for legacy single-file contract tests.
 * Production builds emit the modular `AddonManifest.v4` bundle via `renderAddonRendererBundleFiles()`.
 *
 * @param {{ baseUrl?: string, token?: string }} [opts]
 * @returns {string}
 */
export function renderAddonRendererBundle(opts = {}) {
  const initialConnection = validateExplicitBundleCreds(opts, 'AddonManifest.v4 renderer bundle');

  const serializedCfg = serializeSafeJson({
    ...(initialConnection ? { baseUrl: initialConnection.baseUrl, token: initialConnection.token } : {}),
    e: RENDERER_ENUMS,
    slotIds: ADDON_SLOT_IDS,
    styleId: STATUSBAR_STYLE_ID,
    styles: compactCssText(STATUSBAR_STYLES),
    overlayStyles: compactCssText(OVERLAY_SURFACE_STYLES),
  });

  const body = compactJsSource(
    [
      '(function(hostHandle, cfg) {',
      "  if (typeof window === 'undefined' || typeof document === 'undefined') return;",
      '  const E = cfg.e;',
      `  ${trimSafe.toString()}`,
      `  ${safeLogWarn.toString()}`,
      '  const logWarn = safeLogWarn;',
      `  ${createAddonHostAdapter.toString()}`,
      `  ${createInlineI18n.toString()}`,
      `  ${createSidecarApiClient.toString()}`,
      `  ${createAddonRegistry.toString()}`,
      `  ${createBarView.toString()}`,
      `  ${createSurfaceViews.toString()}`,
      `  ${createBarController.toString()}`,
      `  ${createBodyMutationObserver.toString()}`,
      `  ${startAddonStatusbar.toString()}`,
      '  const hostPort = createAddonHostAdapter(hostHandle, cfg.slotIds);',
      '  const isRemoteWeb = hostPort.surface === E.HS.REMOTE_WEB;',
      '  const hasStaticInitialConnection = Boolean(!isRemoteWeb && cfg.baseUrl && cfg.token);',
      "  const netFetchImpl = typeof hostPort.netFetch === 'function' ? hostPort.netFetch : null;",
      '  const api = createSidecarApiClient({',
      '    baseUrl: hasStaticInitialConnection ? cfg.baseUrl : null,',
      '    token: hasStaticInitialConnection ? cfg.token : null,',
      '    netFetchImpl,',
      '    fetchImpl: null,',
      '  });',
      '  const i18n = createInlineI18n(E.LOC.KO);',
      '  let runtimeRef = null;',
      '  const addons = createAddonRegistry({',
      '    api,',
      '    onChange() {',
      '      if (runtimeRef && typeof runtimeRef.render === "function") runtimeRef.render();',
      '    },',
      '  });',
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
    '// Auto-generated by antigravity-statusbar (legacy single-file renderer bundle)',
    "'use strict';",
    body,
    '',
  ].join('\n');
}

/**
 * Explicit alias emitting the deterministic, immutable, credential-free legacy static renderer bundle.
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
 * Builds the credential-free legacy standby renderer stub installed prior to
 * Sidecar startup and written back on Sidecar shutdown.
 *
 * @returns {string}
 */
export function renderAddonStandbyStub() {
  const serializedCfg = serializeSafeJson({
    e: RENDERER_ENUMS,
    slotIds: ADDON_SLOT_IDS,
    styleId: STATUSBAR_STYLE_ID,
    styles: STATUSBAR_STYLES,
  });

  return [
    '// antigravity-statusbar (legacy standby renderer stub — zero credentials)',
    "'use strict';",
    '(function(hostHandle, cfg) {',
    "  if (typeof window === 'undefined' || typeof document === 'undefined') return;",
    '  const E = cfg.e;',
    `  ${trimSafe.toString()}`,
    `  ${safeLogWarn.toString()}`,
    '  const logWarn = safeLogWarn;',
    `  ${assertRendererHostPort.toString()}`,
    `  ${createAddonHostAdapter.toString()}`,
    `  ${createInlineI18n.toString()}`,
    `  ${createBodyMutationObserver.toString()}`,
    `  ${startStandbyStatusbar.toString()}`,
    '  const hostPort = assertRendererHostPort(createAddonHostAdapter(hostHandle, cfg.slotIds));',
    '  const i18n = createInlineI18n(E.LOC.KO);',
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
