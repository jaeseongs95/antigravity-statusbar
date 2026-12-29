import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';

import { buildStaticRenderer } from '../../scripts/build-renderer.mjs';
import { installPlugin } from '../../scripts/install-plugin.mjs';
import { createDeterministicTarGz, packRelease } from '../../scripts/pack-release.mjs';
import { runAddonCli } from '../../scripts/statusbar-addon.mjs';
import { createAddonRegistry } from '../../src/adapters/antigravity/addon/addon-bridge.mjs';
import { createSidecarApiClient } from '../../src/adapters/antigravity/addon/api-client.mjs';
import { compactJsSource, renderAddonRendererBundle } from '../../src/adapters/antigravity/addon/bundle-builder.mjs';
import { createInlineI18n } from '../../src/adapters/antigravity/addon/i18n.mjs';
import { readHostPortLease } from '../../src/adapters/antigravity/addon/port-lease-reader.mjs';
import {
  createAddonRuntimePublisher,
  createSettingsBridgePublisher,
} from '../../src/adapters/antigravity/addon/runtime-publisher.mjs';
import { createAntigravityCompactionAdapter } from '../../src/adapters/antigravity/compaction-adapter.mjs';
import { createLsTransport, parseLoopbackLsAddress } from '../../src/adapters/antigravity/ls-transport.mjs';
import { createSidecarServer, startSidecar } from '../../src/adapters/antigravity/sidecar-entry.mjs';
import {
  createAntigravityTelemetryAdapter,
  extractLatestUsageMetadata,
  mapQuotaSummary,
  mapSessionTelemetry,
  mapTrajectorySummaries,
} from '../../src/adapters/antigravity/telemetry-mapper.mjs';
import { createJsonSettingsStore } from '../../src/adapters/storage/json-settings-store.mjs';
import { createStatusbarService } from '../../src/core/app/statusbar-service.mjs';
import {
  evaluateContextThreshold,
  resolveEffectiveLimit,
  validateCustomButtons,
} from '../../src/core/model/context-policy.mjs';
import { normalizeTokenGroups } from '../../src/core/model/telemetry.mjs';
import {
  assertSupportedNodeVersion,
  checkNodeVersion,
  enforceEntrypointNodeVersion,
  isCliEntrypoint,
  isStrictSemver,
  MIN_NODE_MAJOR,
  MIN_NODE_RANGE,
  parseNodeMajor,
} from '../../src/core/node-version-guard.mjs';
import { createStatusbarApp } from '../../src/ui/app.js';
import { createHostBridgeClient } from '../../src/ui/bridge/host-bridge.mjs';
import { veridgerKind } from '@jaeseongs95/veridger-test-adapter/veridger-sdk.js';

veridgerKind('UNIT');

const execFileAsync = promisify(execFile);
const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

function walkProdFiles(dirRel) {
  const results = [];
  const root = path.join(REPO_ROOT, dirRel);
  if (!fs.existsSync(root)) return results;
  for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
    const full = path.join(root, entry.name);
    const rel = path.relative(REPO_ROOT, full).replaceAll('\\', '/');
    if (entry.isDirectory()) {
      results.push(...walkProdFiles(rel));
    } else if (entry.isFile() && /\.(?:m?js)$/.test(entry.name)) {
      results.push(rel);
    }
  }
  return results;
}

/**
 * Extracts `@property {type} name` declarations from a `@typedef {object} <typedefName>` JSDoc block.
 */
function extractTypedefProperties(source, typedefName) {
  const blocks = source.match(/\/\*\*[\s\S]*?\*\//g) || [];
  const block = blocks.find((b) =>
    new RegExp(`@typedef\\s*\\{[^}]*\\}\\s*${typedefName}\\b`).test(b),
  );
  assert.ok(block, `Missing @typedef ${typedefName} JSDoc block`);
  const props = new Map();
  for (const rawLine of block.split(/\r?\n/)) {
    const line = rawLine.replace(/^\s*\*\s?/, '').trim();
    if (!line.startsWith('@property')) continue;
    const braceStart = line.indexOf('{');
    assert.ok(braceStart !== -1, `Malformed @property line in ${typedefName}: ${line}`);
    let depth = 0;
    let braceEnd = -1;
    for (let i = braceStart; i < line.length; i += 1) {
      if (line[i] === '{') depth += 1;
      else if (line[i] === '}') {
        depth -= 1;
        if (depth === 0) {
          braceEnd = i;
          break;
        }
      }
    }
    assert.ok(braceEnd !== -1, `Unbalanced braces in @property for ${typedefName}: ${line}`);
    const typeExpr = line.slice(braceStart + 1, braceEnd).trim();
    const rest = line.slice(braceEnd + 1).trim();
    const nameMatch = /^\[?([A-Za-z0-9_$]+)/.exec(rest);
    assert.ok(nameMatch, `Missing property name in ${typedefName}: ${line}`);
    props.set(nameMatch[1], typeExpr);
  }
  return props;
}

/**
 * Extracts the JSDoc block immediately preceding `export [async] function <fnName>`.
 * Fails if any non-blank code (such as an unrelated helper function) sits between the JSDoc and export.
 */
function extractExportFunctionJsDoc(source, fnName) {
  const lines = source.split(/\r?\n/);
  const declRe = new RegExp(`^export\\s+(?:async\\s+)?function\\s+${fnName}\\b`);
  const declIdx = lines.findIndex((l) => declRe.test(l));
  assert.ok(declIdx !== -1, `Exported function ${fnName} not found`);
  let endIdx = declIdx - 1;
  while (endIdx >= 0 && lines[endIdx].trim() === '') endIdx -= 1;
  assert.ok(
    endIdx >= 0 && lines[endIdx].trim().endsWith('*/'),
    `Expected JSDoc block immediately before export function ${fnName}`,
  );
  let startIdx = endIdx;
  while (startIdx >= 0) {
    const trimmed = lines[startIdx].trim();
    if (trimmed.startsWith('/**')) break;
    assert.ok(
      startIdx === endIdx ? trimmed.endsWith('*/') && !trimmed.startsWith('/*') : trimmed.startsWith('*') && !trimmed.startsWith('*/'),
      `Expected contiguous JSDoc block immediately before export function ${fnName} (unexpected line: ${trimmed})`,
    );
    startIdx -= 1;
  }
  assert.ok(startIdx >= 0 && lines[startIdx].trim().startsWith('/**'), `Malformed JSDoc start before export function ${fnName}`);
  return lines.slice(startIdx, endIdx + 1).join('\n');
}

/**
 * Parses top-level property entries from a `@returns { [Promise<][Readonly<]{ prop: type, ... }[>][>] }` block.
 */
function extractReturnsObjectProperties(jsdoc, contextLabel) {
  const retIdx = jsdoc.indexOf('@returns');
  assert.ok(retIdx !== -1, `Missing @returns in ${contextLabel}`);
  const outerStart = jsdoc.indexOf('{', retIdx);
  assert.ok(outerStart !== -1, `Missing @returns type braces in ${contextLabel}`);
  let depth = 0;
  let outerEnd = -1;
  for (let i = outerStart; i < jsdoc.length; i += 1) {
    if (jsdoc[i] === '{') depth += 1;
    else if (jsdoc[i] === '}') {
      depth -= 1;
      if (depth === 0) {
        outerEnd = i;
        break;
      }
    }
  }
  assert.ok(outerEnd !== -1, `Unbalanced @returns braces in ${contextLabel}`);
  const cleaned = jsdoc
    .slice(outerStart + 1, outerEnd)
    .split(/\r?\n/)
    .map((l) => l.replace(/^\s*\*\s?/, ''))
    .join('\n')
    .trim();

  // Locate the innermost top-level object literal `{ ... }` inside optional Promise<...> / Readonly<...>
  const objStart = cleaned.indexOf('{');
  assert.ok(objStart !== -1, `Expected object literal in @returns of ${contextLabel}: ${cleaned}`);
  let objDepth = 0;
  let objEnd = -1;
  for (let i = objStart; i < cleaned.length; i += 1) {
    if (cleaned[i] === '{') objDepth += 1;
    else if (cleaned[i] === '}') {
      objDepth -= 1;
      if (objDepth === 0) {
        objEnd = i;
        break;
      }
    }
  }
  assert.ok(objEnd !== -1, `Unbalanced object literal in @returns of ${contextLabel}`);
  const body = cleaned.slice(objStart + 1, objEnd);

  // Split top-level comma-separated entries (respecting nested {}, (), <>)
  const props = new Map();
  let cur = '';
  let dBrace = 0;
  let dParen = 0;
  let dAngle = 0;
  const flush = () => {
    const trimmed = cur.trim();
    cur = '';
    if (!trimmed) return;
    const m = /^(?:readonly\s+)?([A-Za-z0-9_$]+)\??\s*:\s*([\s\S]+)$/.exec(trimmed);
    assert.ok(m, `Malformed @returns property in ${contextLabel}: ${trimmed}`);
    props.set(m[1], m[2].trim());
  };
  for (let i = 0; i < body.length; i += 1) {
    const ch = body[i];
    if (ch === '{') dBrace += 1;
    else if (ch === '}') dBrace -= 1;
    else if (ch === '(') dParen += 1;
    else if (ch === ')') dParen -= 1;
    else if (ch === '<') dAngle += 1;
    else if (ch === '>' && body[i - 1] !== '=') dAngle = Math.max(0, dAngle - 1);
    else if (ch === ',' && dBrace === 0 && dParen === 0 && dAngle === 0) {
      flush();
      continue;
    }
    cur += ch;
  }
  flush();
  return props;
}

function splitTopLevelTokens(str, sep = ',') {
  const parts = [];
  let cur = '';
  let dp = 0;
  let db = 0;
  let dk = 0;
  let da = 0;
  let quote = null;
  for (let i = 0; i < str.length; i += 1) {
    const ch = str[i];
    if (quote) {
      cur += ch;
      if (ch === '\\' && i + 1 < str.length) {
        cur += str[i + 1];
        i += 1;
        continue;
      }
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      quote = ch;
      cur += ch;
      continue;
    }
    if (ch === '(') dp += 1;
    else if (ch === ')') dp -= 1;
    else if (ch === '{') db += 1;
    else if (ch === '}') db -= 1;
    else if (ch === '[') dk += 1;
    else if (ch === ']') dk -= 1;
    else if (ch === '<') da += 1;
    else if (ch === '>' && str[i - 1] !== '=') da = Math.max(0, da - 1);
    else if (ch === sep && dp === 0 && db === 0 && dk === 0 && da === 0) {
      parts.push(cur.trim());
      cur = '';
      continue;
    }
    cur += ch;
  }
  if (cur.trim()) parts.push(cur.trim());
  return parts;
}

function parseSignatureParams(sig) {
  const clean = sig.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '').trim();
  if (!clean) return [];
  return splitTopLevelTokens(clean, ',').map((p) => {
    let eqIdx = -1;
    let dp = 0;
    let db = 0;
    let dk = 0;
    let quote = null;
    for (let i = 0; i < p.length; i += 1) {
      const ch = p[i];
      if (quote) {
        if (ch === '\\') {
          i += 1;
          continue;
        }
        if (ch === quote) quote = null;
        continue;
      }
      if (ch === "'" || ch === '"' || ch === '`') {
        quote = ch;
        continue;
      }
      if (ch === '(') dp += 1;
      else if (ch === ')') dp -= 1;
      else if (ch === '{') db += 1;
      else if (ch === '}') db -= 1;
      else if (ch === '[') dk += 1;
      else if (ch === ']') dk -= 1;
      else if (
        ch === '=' &&
        dp === 0 &&
        db === 0 &&
        dk === 0 &&
        p[i + 1] !== '>' &&
        p[i - 1] !== '!' &&
        p[i - 1] !== '='
      ) {
        eqIdx = i;
        break;
      }
    }
    const lhs = (eqIdx === -1 ? p : p.slice(0, eqIdx)).trim();
    const hasDefault = eqIdx !== -1;
    let destructuredKeys = null;
    let name = lhs;
    if (lhs.startsWith('{') && lhs.endsWith('}')) {
      destructuredKeys = splitTopLevelTokens(lhs.slice(1, -1), ',').map((item) => {
        if (item.startsWith('...')) return item;
        const km = /^([A-Za-z0-9_$]+)/.exec(item);
        return km ? km[1] : item;
      });
      name = '{...}';
    } else if (lhs.startsWith('...')) {
      name = lhs.slice(3).trim();
    }
    return { name, hasDefault, destructuredKeys };
  });
}

function parseJsDocBlockContract(block) {
  const text = block
    .replace(/^\/\*\*/, '')
    .replace(/\*\/$/, '')
    .split(/\r?\n/)
    .map((l) => l.replace(/^\s*\*\s?/, ''))
    .join('\n');
  const hasReturns = /@returns?\b/.test(text);
  const params = [];
  const re = /@param\s*/g;
  let m;
  while ((m = re.exec(text)) !== null) {
    let idx = m.index + m[0].length;
    let typeExpr = '';
    if (text[idx] === '{') {
      let depth = 0;
      const start = idx;
      for (; idx < text.length; idx += 1) {
        if (text[idx] === '{') depth += 1;
        else if (text[idx] === '}') {
          depth -= 1;
          if (depth === 0) {
            typeExpr = text.slice(start + 1, idx).trim();
            idx += 1;
            break;
          }
        }
      }
    }
    while (idx < text.length && /[ \t]/.test(text[idx])) idx += 1;
    let optional = typeExpr.endsWith('=');
    let paramName = '';
    if (text[idx] === '[') {
      optional = true;
      const close = text.indexOf(']', idx);
      const inside = close !== -1 ? text.slice(idx + 1, close) : text.slice(idx + 1);
      paramName = inside.split('=')[0].trim();
    } else {
      const nm = /^([A-Za-z0-9_$.]+)/.exec(text.slice(idx));
      if (nm) paramName = nm[1];
    }
    let inlineObjKeys = null;
    const stripped = typeExpr.replace(/^(?:Readonly|Partial)<([\s\S]+)>$/, '$1').trim();
    if (stripped.startsWith('{')) {
      let depth = 0;
      let objEnd = -1;
      for (let i = 0; i < stripped.length; i += 1) {
        if (stripped[i] === '{') depth += 1;
        else if (stripped[i] === '}') {
          depth -= 1;
          if (depth === 0) {
            objEnd = i;
            break;
          }
        }
      }
      if (objEnd !== -1) {
        inlineObjKeys = splitTopLevelTokens(stripped.slice(1, objEnd), ',')
          .map((entry) => {
            const km = /^(?:readonly\s+)?([A-Za-z0-9_$]+)\??\s*:/.exec(entry.trim());
            return km ? km[1] : null;
          })
          .filter(Boolean);
      }
    }
    params.push({ paramName, optional, inlineObjKeys });
  }
  return { hasReturns, params };
}

function assertAllExportedFunctionJsDocContracts(source, relPath) {
  const fnRe = /^export\s+(?:async\s+)?function\s+([A-Za-z0-9_$]+)\s*\(/gm;
  let m;
  let count = 0;
  while ((m = fnRe.exec(source)) !== null) {
    count += 1;
    const fnName = m[1];
    let i = m.index + m[0].length;
    let depth = 1;
    let quote = null;
    for (; i < source.length && depth > 0; i += 1) {
      const ch = source[i];
      if (quote) {
        if (ch === '\\') {
          i += 1;
          continue;
        }
        if (ch === quote) quote = null;
        continue;
      }
      if (ch === "'" || ch === '"' || ch === '`') {
        quote = ch;
        continue;
      }
      if (ch === '(') depth += 1;
      else if (ch === ')') depth -= 1;
    }
    const sigParams = parseSignatureParams(source.slice(m.index + m[0].length, i - 1));
    const docBlock = extractExportFunctionJsDoc(source, fnName);
    const parsed = parseJsDocBlockContract(docBlock);
    assert.equal(
      parsed.hasReturns,
      true,
      `${relPath}:${fnName} JSDoc must declare @returns`,
    );
    const topDocParams = parsed.params.filter((p) => !p.paramName.includes('.'));
    const subDocParams = parsed.params.filter((p) => p.paramName.includes('.'));
    assert.equal(
      topDocParams.length,
      sigParams.length,
      `${relPath}:${fnName} @param count (${topDocParams.length}) must match signature (${sigParams.length})`,
    );
    for (let idx = 0; idx < sigParams.length; idx += 1) {
      const sp = sigParams[idx];
      const dp = topDocParams[idx];
      if (sp.hasDefault) {
        assert.equal(
          dp.optional,
          true,
          `${relPath}:${fnName} param #${idx + 1} (${dp.paramName}) has default value and must be marked optional ([...]) in JSDoc`,
        );
      }
      if (sp.name !== '{...}') {
        assert.equal(
          dp.paramName,
          sp.name,
          `${relPath}:${fnName} param #${idx + 1} name mismatch (sig=${sp.name}, doc=${dp.paramName})`,
        );
      }
      if (sp.destructuredKeys) {
        const subKeys = subDocParams
          .filter((p) => p.paramName.startsWith(`${dp.paramName}.`))
          .map((p) => p.paramName.slice(dp.paramName.length + 1).split('.')[0]);
        const declared = new Set([...(dp.inlineObjKeys || []), ...subKeys]);
        const sigKeys = sp.destructuredKeys.filter((k) => !k.startsWith('...'));
        assert.deepEqual(
          Array.from(declared).toSorted(),
          sigKeys.toSorted(),
          `${relPath}:${fnName} destructured option keys must match JSDoc @param keys 1:1`,
        );
      }
    }
  }
  return count;
}

function createMinimalUiMocks() {
  const makeEl = () => ({
    textContent: '',
    value: '',
    disabled: false,
    checked: false,
    className: '',
    style: {},
    children: [],
    options: [],
    classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
    setAttribute() {},
    removeAttribute() {},
    addEventListener() {},
    removeEventListener() {},
    appendChild() {},
    removeChild() {},
    get firstChild() {
      return null;
    },
  });
  const doc = {
    getElementById: () => makeEl(),
    createElement: () => makeEl(),
    addEventListener() {},
    removeEventListener() {},
    visibilityState: 'visible',
  };
  const win = {
    addEventListener() {},
    removeEventListener() {},
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
  };
  const bridge = {
    hasToken: () => true,
    listSessions: async () => ({ sessions: [] }),
    getSessionSnapshot: async () => ({}),
    getQuotaSummary: async () => ({ available: false, groups: [] }),
    getSettings: async () => ({ locale: 'ko' }),
    updateSettings: async () => ({ locale: 'ko' }),
    requestCompaction: async () => ({ accepted: true }),
  };
  return { doc, win, bridge };
}

// ============================================================================
// TC-V400-01: Node.js >= 24.0.0 strict SemVer guard & fail-fast entry guards
// ============================================================================
test('TC-V400-01: node-version-guard enforces strict SemVer >= 24.0.0 (rejecting 24.0.0-pre and malformed suffixes) across all entry points', async () => {
  assert.equal(MIN_NODE_MAJOR, 24);
  assert.equal(MIN_NODE_RANGE, '>=24.0.0');

  // parseNodeMajor strict SemVer boundaries
  assert.equal(parseNodeMajor('24.0.0'), 24);
  assert.equal(parseNodeMajor('v24.19.0'), 24);
  assert.equal(parseNodeMajor('24.0.0+build.1'), 24);
  assert.equal(parseNodeMajor('24.0.0+01'), 24);
  assert.equal(parseNodeMajor('24.0.0-pre'), 24);
  assert.equal(parseNodeMajor('24.0.1-rc.1'), 24);
  assert.equal(parseNodeMajor('24.0.1-0'), 24);
  assert.equal(parseNodeMajor('24.0.1-01a'), 24);
  assert.equal(parseNodeMajor('24.0.1-0-1'), 24);
  assert.equal(parseNodeMajor('25.1.0-nightly'), 25);
  assert.equal(parseNodeMajor('22.18.0'), 22);
  for (const malformed of [
    '',
    'invalid',
    '24.0.0garbage',
    '24.0.0.1',
    '024.0.0',
    '24.00.0',
    '24.0.0-',
    '24.0.0+',
    '24.0.0..1',
    '24.0.0 extra',
    '24.0.1-01',
    '24.0.0-01',
    '24.0.1-00',
    '24.0.1-alpha.01',
    'v24.0.1-rc.007+build.1',
    `24.0.0-${'a'.repeat(300)}`,
    '999999999999999999999.0.0',
    null,
    24,
  ]) {
    assert.equal(
      parseNodeMajor(malformed),
      null,
      `Expected parseNodeMajor(${JSON.stringify(malformed)}) === null`,
    );
  }

  // isStrictSemver enforces SemVer 2.0.0 §9 without leading `v`
  for (const okSemver of ['4.0.2', '24.0.1-0', '24.0.1-01a', '24.0.1-0-1', '24.0.0+01']) {
    assert.equal(isStrictSemver(okSemver), true, `Expected isStrictSemver(${okSemver}) === true`);
  }
  for (const badSemver of ['v4.0.2', '4.0.2-01', '4.0.2-00', '4.0.2-alpha.01', '4.0.2-', '', null]) {
    assert.equal(isStrictSemver(badSemver), false, `Expected isStrictSemver(${String(badSemver)}) === false`);
  }

  // checkNodeVersion & assertSupportedNodeVersion valid >= 24.0.0 boundaries
  for (const okVer of [
    '24.0.0',
    'v24.19.0',
    '24.0.0+build.1',
    '24.0.0+01',
    '24.0.1-0',
    '24.0.1-01a',
    '24.0.1-0-1',
    '24.0.1-rc.0+001',
    '24.0.1-rc.1',
    '24.1.0-pre',
    '24.22.3',
    '25.0.0',
    '25.0.0-nightly',
  ]) {
    const res = checkNodeVersion(okVer);
    assert.equal(res.ok, true, `Expected ${okVer} to pass`);
    assert.equal(res.reason, null);
    assert.equal(res.message, null);
    assert.equal(assertSupportedNodeVersion(okVer).ok, true);
  }

  // checkNodeVersion & assertSupportedNodeVersion rejections:
  // - major < 24
  // - 24.0.0 pre-releases (< 24.0.0 under SemVer 2.0.0)
  // - malformed trailing garbage / 4-part versions / empty / non-string
  for (const { ver, expectedMajor } of [
    { ver: '18.20.0', expectedMajor: 18 },
    { ver: '20.19.0', expectedMajor: 20 },
    { ver: '22.18.0', expectedMajor: 22 },
    { ver: '23.11.0', expectedMajor: 23 },
    { ver: '24.0.0-pre', expectedMajor: 24 },
    { ver: '24.0.0-rc.1', expectedMajor: 24 },
    { ver: 'v24.0.0-alpha.0+sha.1', expectedMajor: 24 },
    { ver: '24.0.0garbage', expectedMajor: null },
    { ver: '24.0.0.1', expectedMajor: null },
    { ver: '024.0.0', expectedMajor: null },
    { ver: '24.0.0-', expectedMajor: null },
    { ver: '24.0.1-01', expectedMajor: null },
    { ver: '24.0.0-01', expectedMajor: null },
    { ver: '24.0.1-00', expectedMajor: null },
    { ver: '24.0.1-alpha.01', expectedMajor: null },
    { ver: '', expectedMajor: null },
    { ver: 'not-a-semver', expectedMajor: null },
    { ver: null, expectedMajor: null },
  ]) {
    const res = checkNodeVersion(ver);
    assert.equal(res.ok, false, `Expected ${String(ver)} to fail`);
    assert.equal(res.major, expectedMajor, `Unexpected parsed major for ${String(ver)}`);
    assert.equal(res.reason, 'ERR_UNSUPPORTED_NODE_VERSION');
    assert.match(res.message, /Node\.js >= 24\.0\.0/);
    assert.throws(
      () => assertSupportedNodeVersion(ver),
      (err) => err && err.code === 'ERR_UNSUPPORTED_NODE_VERSION' && /24\.0\.0/.test(err.message),
    );
  }

  // enforceEntrypointNodeVersion CLI vs programmatic branches
  assert.equal(
    enforceEntrypointNodeVersion({ label: 'unit-cli', isCli: true, versionStr: '24.19.0' }).ok,
    true,
  );
  assert.throws(
    () => enforceEntrypointNodeVersion({ label: 'unit-cli', isCli: false, versionStr: '20.19.0' }),
    (err) => err && err.code === 'ERR_UNSUPPORTED_NODE_VERSION',
  );
  let capturedStderr = '';
  let capturedExitCode = null;
  enforceEntrypointNodeVersion({
    label: 'unit-cli',
    isCli: true,
    versionStr: '24.0.0-pre',
    stderrWrite: (msg) => {
      capturedStderr += msg;
    },
    exit: (code) => {
      capturedExitCode = code;
      return /** @type {never} */ (undefined);
    },
  });
  assert.equal(capturedExitCode, 1);
  assert.match(capturedStderr, /^\[unit-cli\] failed: Statusbar runtime requires Node\.js >= 24\.0\.0/);

  // Current active runtime must satisfy default guard
  assert.equal(assertSupportedNodeVersion().ok, true);

  // Fail-fast on Node < 24 and 24.0.0-pre across every Sidecar & CLI entry point
  await assert.rejects(
    () => startSidecar({}, { nodeVersion: '24.0.0-pre' }),
    (err) => err && err.code === 'ERR_UNSUPPORTED_NODE_VERSION',
  );
  await assert.rejects(
    () => buildStaticRenderer({ check: true, nodeVersion: '20.19.0' }),
    (err) => err && err.code === 'ERR_UNSUPPORTED_NODE_VERSION',
  );
  await assert.rejects(
    () =>
      installPlugin({
        repoRoot: REPO_ROOT,
        destDir: path.join(os.tmpdir(), 'v400-dry'),
        dryRun: true,
        nodeVersion: '24.0.0garbage',
      }),
    (err) => err && err.code === 'ERR_UNSUPPORTED_NODE_VERSION',
  );
  await assert.rejects(
    () => packRelease({ repoRoot: REPO_ROOT, check: true, nodeVersion: '22.18.0' }),
    (err) => err && err.code === 'ERR_UNSUPPORTED_NODE_VERSION',
  );
  await assert.rejects(
    () => runAddonCli(['list'], { nodeVersion: '24.0.0-rc.1' }),
    (err) => err && err.code === 'ERR_UNSUPPORTED_NODE_VERSION',
  );
});

// ============================================================================
// TC-V400-02: Node 24 native APIs (crypto.hash, URL.parse, AbortSignal.any,
//             Object.hasOwn, toSorted/toReversed) equivalence & safety
// ============================================================================
test('TC-V400-02: Node 24 modernized APIs preserve security, abort, hashing, own-property, and immutability semantics', async () => {
  // 1) URL.parse fail-closed paths in ls-transport and sidecar-entry
  assert.throws(
    () => parseLoopbackLsAddress('http://[invalid-ls-host'),
    (err) => err && err.code === 'TELEMETRY_UNAVAILABLE',
  );
  let ranCustomCommand = null;
  const sidecar = createSidecarServer({
    token: 'v400-valid-sidecar-token-32chars',
    service: {
      listSessions: async () => ({ sessions: [] }),
      getSessionSnapshot: async () => ({}),
      getQuotaSummary: async () => ({ available: false, groups: [] }),
      getSettings: async () => ({}),
      updateSettings: async () => ({}),
      upsertAddon: async () => ({}),
      setAddonEnabled: async () => ({}),
      removeAddon: async () => ({}),
      requestCompaction: async () => ({ accepted: true }),
      runCustomCommand: async (sessionId, command) => {
        ranCustomCommand = { sessionId, command };
        return { accepted: true, sessionId, command };
      },
      sweepActiveSessions: async () => ({ checked: 0, triggered: 0, resumed: 0 }),
    },
    port: 0,
  });
  const info = await sidecar.listen();
  try {
    const res = await fetch(`http://127.0.0.1:${info.port}/api/settings/get`, {
      method: 'POST',
      headers: {
        origin: `http://127.0.0.1:${info.port}`,
        'content-type': 'application/json',
        'x-statusbar-token': 'v400-valid-sidecar-token-32chars',
      },
      body: '{}',
    });
    assert.equal(res.status, 200);

    // Verify real /api/command route invokes service.runCustomCommand
    const runRes = await fetch(`http://127.0.0.1:${info.port}/api/command`, {
      method: 'POST',
      headers: {
        origin: `http://127.0.0.1:${info.port}`,
        'content-type': 'application/json',
        'x-statusbar-token': 'v400-valid-sidecar-token-32chars',
      },
      body: JSON.stringify({ sessionId: 'sess-v400', command: '/status' }),
    });
    assert.equal(runRes.status, 200);
    assert.deepEqual(ranCustomCommand, { sessionId: 'sess-v400', command: '/status' });

    // Malformed request target hits URL.parse() === null fail-closed 400 BAD_REQUEST
    const rawResp = await new Promise((resolve, reject) => {
      const sock = net.connect(info.port, '127.0.0.1', () => {
        sock.write(`GET http://[bad-url HTTP/1.1\r\nHost: 127.0.0.1:${info.port}\r\nConnection: close\r\n\r\n`);
      });
      sock.setTimeout(3_000, () => {
        sock.destroy(new Error('Raw socket timed out waiting for 400 BAD_REQUEST'));
      });
      let out = '';
      sock.on('data', (chunk) => {
        out += chunk.toString('utf8');
      });
      sock.on('end', () => resolve(out));
      sock.on('error', reject);
    });
    assert.match(rawResp, /^HTTP\/1\.1 400 /);
    assert.match(rawResp, /BAD_REQUEST/);
  } finally {
    await sidecar.close();
  }

  // 2) AbortSignal.any() native AbortSignal, already-aborted fast path, and duck-typed mock signal fallback in api-client
  let observedSignal = null;
  const slowFetch = async (_url, init) => {
    observedSignal = init.signal;
    return await new Promise((resolve, reject) => {
      const onAbort = () => {
        const err = new Error('aborted');
        err.name = 'AbortError';
        reject(err);
      };
      if (init.signal.aborted) {
        onAbort();
        return;
      }
      init.signal.addEventListener('abort', onAbort, { once: true });
    });
  };
  const api = createSidecarApiClient({
    baseUrl: 'http://127.0.0.1:43210',
    token: 'v400-api-client-token-32chars',
    fetchImpl: slowFetch,
  });

  // 2a. Native AbortSignal -> AbortSignal.any() path preserves custom abort reason without listener forwarding
  const nativeCtrl = new AbortController();
  const nativePromise = api.post('/api/quota', {}, nativeCtrl.signal);
  assert.ok(observedSignal instanceof AbortSignal);
  assert.notEqual(observedSignal, nativeCtrl.signal, 'Expected composed AbortSignal.any() instance');
  nativeCtrl.abort('v400-custom-reason');
  await assert.rejects(nativePromise, (err) => err && err.name === 'AbortError');
  assert.equal(observedSignal.reason, 'v400-custom-reason', 'AbortSignal.any() must propagate external abort reason');

  // 2b. Already-aborted native AbortSignal fast path
  await assert.rejects(
    () => api.post('/api/quota', {}, AbortSignal.abort()),
    (err) => err && err.name === 'AbortError',
  );

  // 2c. Duck-typed mock signal backward-compat fallback path
  let mockAbortListener = null;
  let removedListener = false;
  const mockSignal = {
    aborted: false,
    addEventListener(_ev, fn) {
      mockAbortListener = fn;
    },
    removeEventListener(_ev, fn) {
      if (fn === mockAbortListener) removedListener = true;
    },
  };
  const mockPromise = api.post('/api/quota', {}, mockSignal);
  assert.equal(typeof mockAbortListener, 'function');
  mockSignal.aborted = true;
  mockAbortListener();
  await assert.rejects(mockPromise, (err) => err && err.name === 'AbortError');
  assert.equal(removedListener, true);

  // 3) crypto.hash + toSorted/toReversed determinism & immutability
  const tar1 = createDeterministicTarGz([
    { relPath: 'pkg/b.txt', data: 'beta' },
    { relPath: 'pkg/a.txt', data: 'alpha' },
  ]);
  const tar2 = createDeterministicTarGz([
    { relPath: 'pkg/a.txt', data: 'alpha' },
    { relPath: 'pkg/b.txt', data: 'beta' },
  ]);
  assert.equal(crypto.hash('sha256', tar1, 'hex'), crypto.hash('sha256', tar2, 'hex'));

  const buildCheck = await buildStaticRenderer({ check: true });
  assert.equal(buildCheck.ok, true);
  assert.match(buildCheck.sha256, /^[0-9a-f]{64}$/);
  assert.equal(compactJsSource('function f(x){ return /abc/.test(x); }'), 'function f(x){return /abc/.test(x);}');

  // 3b) renderAddonRendererBundle enforces loopback port integer range 1..65535 at build time
  for (const invalidBaseUrl of [
    'http://127.0.0.1:0',
    'http://127.0.0.1:080',
    'http://127.0.0.1:65536',
    'http://127.0.0.1:99999',
    'http://127.0.0.1:100000',
    'http://localhost:0',
    'http://[::1]:65536',
  ]) {
    assert.throws(
      () => renderAddonRendererBundle({ baseUrl: invalidBaseUrl, token: '0123456789abcdef' }),
      /Invalid loopback baseUrl/,
      `renderAddonRendererBundle must reject out-of-range loopback port ${invalidBaseUrl}`,
    );
  }
  for (const validBaseUrl of [
    'http://127.0.0.1:1',
    'http://127.0.0.1:43210',
    'http://127.0.0.1:65535',
    'http://localhost:8080',
    'http://[::1]:18910',
  ]) {
    const bundle = renderAddonRendererBundle({ baseUrl: validBaseUrl, token: '0123456789abcdef' });
    assert.ok(bundle.includes(validBaseUrl), `Expected bundle to include valid baseUrl ${validBaseUrl}`);
  }

  const reg = createAddonRegistry({ api: { post: async () => ({}) } });
  const rawButtons = [
    { id: 'z-btn', label: 'Z', command: '/z', order: 20, enabled: true },
    { id: 'a-btn', label: 'A', command: '/a', order: 10, enabled: true },
  ];
  reg.applyPersistedSettings({ customButtons: rawButtons });
  const sortedBtns = reg.getSortedPersisted();
  assert.deepEqual(sortedBtns.map((b) => b.id), ['a-btn', 'z-btn']);
  assert.deepEqual(rawButtons.map((b) => b.id), ['z-btn', 'a-btn'], 'toSorted must not mutate backing array');

  // 4) Object.hasOwn null-prototype safety across settings-store, statusbar-service, and port-lease-reader
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-v400-own-'));
  try {
    const store = createJsonSettingsStore({ dataDir: tmpDir });
    const nullProtoPatch = Object.assign(Object.create(null), { autoCompact: false, locale: 'en' });
    const updated = await store.update(nullProtoPatch);
    assert.equal(updated.autoCompact, false);
    assert.equal(updated.locale, 'en');

    const svc = createStatusbarService({
      telemetryPort: {
        listSessions: async () => [],
        getSessionTelemetry: async () => ({}),
        getQuotaSummary: async () => ({ available: false, groups: [] }),
      },
      compactionPort: { compactSession: async () => ({ accepted: true }) },
      settingsPort: store,
    });
    const svcPatch = Object.assign(Object.create(null), { autoCompact: true });
    const svcUpdated = await svc.updateSettings(svcPatch);
    assert.equal(svcUpdated.autoCompact, true);

    assert.equal(readHostPortLease({ hostDataDir: tmpDir }), null);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

// ============================================================================
// TC-V400-03: Node >=24.0.0 & Extenra >=4.0.0 policy alignment, CI pins,
//             docs synchronization, and runtime-verified JSDoc type contracts
// ============================================================================
test('TC-V400-03: metadata, CI pins, docs, security policy, and runtime JSDoc contracts stay 1:1 aligned', async () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf8'));
  const lock = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'package-lock.json'), 'utf8'));
  const plugin = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'plugin.json'), 'utf8'));
  const manifest = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'addon-manifest.v4.json'), 'utf8'));

  assert.equal(pkg.version, '6.1.1');
  assert.equal(pkg.engines.node, '>=24.0.0');
  assert.equal(lock.version, pkg.version);
  assert.equal(lock.packages[''].version, pkg.version);
  assert.equal(lock.packages[''].engines.node, '>=24.0.0');
  assert.equal(plugin.version, pkg.version);
  assert.equal(manifest.version, pkg.version);
  assert.equal(manifest.schemaVersion, 4);
  assert.equal(manifest.compatibility.minHostVersion, '6.1.0');
  assert.equal(manifest.settingsBridge.rejectSecrets, true);

  // CI workflow pins Node 24, 40-char commit SHAs, Extenra v6.1.0, and @extenra/sdk ag-addon check --policy 1
  const ciYml = fs.readFileSync(path.join(REPO_ROOT, '.github/workflows/ci.yml'), 'utf8');
  assert.match(ciYml, /node:\s*\['24'\]/, 'ci.yml must run matrix on Node 24');
  assert.doesNotMatch(ciYml, /node:\s*\['(?:18|20|22)'\]/, 'ci.yml must not retain legacy Node matrix');
  assert.match(ciYml, /3449efd94fbc5254d774ec5e8c118b2b2bc58f83/, 'ci.yml must pin Extenra v6.1.0 commit SHA');
  assert.doesNotMatch(ciYml, /10842a10cba5e2a33b1b8fde147fe561f3c4cf2b/, 'ci.yml must not retain stale Extenra v6.0.1 SHA');
  assert.doesNotMatch(ciYml, /826c9baedd7983e8d3d482f1af27b3b2331a732d/, 'ci.yml must not retain stale Extenra v6.0.0 SHA');
  assert.doesNotMatch(ciYml, /cf5ad056472f429139abf709a83a8021748298b4/, 'ci.yml must not retain stale Extenra v5.0.0 SHA');
  assert.match(ciYml, /node scripts\/build-renderer\.mjs --no-sync-manifest/, 'ci.yml must build modular renderer without mutating manifest');
  assert.match(ciYml, /node scripts\/build-renderer\.mjs --check/, 'ci.yml must verify modular renderer & manifest Merkle SHA-256');
  assert.match(ciYml, /node \.\.\/extenra\/packages\/sdk\/bin\/ag-addon\.js check --policy 1/, 'ci.yml must run @extenra/sdk ag-addon check --policy 1');

  // Primary EN/KO docs require Node.js 24.0.0+ and Extenra 6.1.0+
  for (const rel of [
    'README.md',
    'README.ko.md',
    'docs/tutorials/getting-started.md',
    'docs/tutorials/getting-started.ko.md',
    'docs/guides/installation.md',
    'docs/guides/installation.ko.md',
    'docs/guides/migration.md',
    'docs/guides/migration.ko.md',
  ]) {
    const doc = fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8');
    assert.match(doc, /24\.0\.0/, `${rel} must document Node.js 24.0.0+ requirement`);
    assert.match(doc, /6\.1\.0/, `${rel} must document Extenra 6.1.0+ requirement`);
    assert.doesNotMatch(doc, /Node\.js\s*`?(?:>=\s*)?20\.0\.0`?/i, `${rel} must not retain stale Node 20 prerequisite`);
    assert.doesNotMatch(doc, /3\.9\.5/, `${rel} must not retain stale Extenra 3.9.5 prerequisite`);
  }

  for (const rel of ['docs/guides/operations.md', 'docs/guides/operations.ko.md']) {
    const doc = fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8');
    assert.match(doc, /24\.0\.0/, `${rel} must document Node.js 24.0.0+ requirement`);
    assert.match(doc, /ERR_UNSUPPORTED_NODE_VERSION/, `${rel} must document ERR_UNSUPPORTED_NODE_VERSION troubleshooting`);
  }

  for (const rel of ['SECURITY.md', 'SECURITY.ko.md']) {
    const sec = fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8');
    assert.match(sec, /`6\.1\.x`/, `${rel} must list 6.1.x as supported`);
    assert.match(sec, /`< 6\.1\.0`/, `${rel} must list < 6.1.0 as unsupported`);
  }

  // 1) Every exported function across all 36+ production modules must satisfy full JSDoc contract parity:
  //    contiguous JSDoc, @returns present, @param count/names match, default params marked [...],
  //    and destructured option keys match 1:1.
  const prodFiles = [
    ...walkProdFiles('src'),
    ...walkProdFiles('sidecars'),
    ...walkProdFiles('scripts'),
  ];
  assert.ok(prodFiles.length >= 36, `Expected at least 36 production modules, got ${prodFiles.length}`);
  let totalExportedFunctions = 0;
  for (const rel of prodFiles) {
    const content = fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8');
    assert.match(content, /@(?:param|returns|typedef|type)\b/, `${rel} must include structured JSDoc`);
    totalExportedFunctions += assertAllExportedFunctionJsDocContracts(content, rel);
  }
  assert.ok(
    totalExportedFunctions >= 100,
    `Expected >= 100 audited exported functions across production modules, got ${totalExportedFunctions}`,
  );

  // 2) 1:1 Runtime <-> JSDoc Contract Verification for all core ports and factories
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-v400-jsdoc-'));
  try {
    // 2a. StatusbarService (src/core/app/statusbar-service.mjs)
    const serviceSrc = fs.readFileSync(path.join(REPO_ROOT, 'src/core/app/statusbar-service.mjs'), 'utf8');
    const serviceJsDocProps = extractTypedefProperties(serviceSrc, 'StatusbarService');
    const store = createJsonSettingsStore({ dataDir: tmpDir });
    const svc = createStatusbarService({
      telemetryPort: {
        listSessions: async () => [],
        getSessionTelemetry: async () => ({}),
        getQuotaSummary: async () => ({ available: false, groups: [] }),
      },
      compactionPort: { compactSession: async () => ({ accepted: true }) },
      settingsPort: store,
    });
    assert.deepEqual(
      Array.from(serviceJsDocProps.keys()).toSorted(),
      Object.keys(svc).toSorted(),
      'StatusbarService JSDoc properties must match runtime keys 1:1',
    );
    assert.equal(serviceJsDocProps.has('sendCustomCommand'), false);
    assert.equal(typeof svc.runCustomCommand, 'function');
    assert.equal(typeof svc.sweepActiveSessions, 'function');

    // 2b. startSidecar & createSidecarServer (src/adapters/antigravity/sidecar-entry.mjs)
    const sidecarSrc = fs.readFileSync(path.join(REPO_ROOT, 'src/adapters/antigravity/sidecar-entry.mjs'), 'utf8');
    const startSidecarDoc = extractExportFunctionJsDoc(sidecarSrc, 'startSidecar');
    const startSidecarProps = extractReturnsObjectProperties(startSidecarDoc, 'startSidecar');
    assert.match(startSidecarProps.get('shutdown') || '', /exitCode\?\s*:\s*number/);
    assert.equal(startSidecarProps.has('hostDataDir'), false);
    assert.equal(startSidecarProps.has('hostLease'), false);

    const started = await startSidecar(
      {
        ANTIGRAVITY_LS_ADDRESS: 'http://127.0.0.1:43219',
        ANTIGRAVITY_SIDECAR_UI_TOKEN: 'v400-contract-sidecar-token-32ch',
        ANTIGRAVITY_ADDON_HOST_DATA_DIR: tmpDir,
        ANTIGRAVITY_PLUGIN_DATA_DIR: path.join(tmpDir, 'plugin-data'),
        STATUSBAR_SIDECAR_PORT: '0',
        STATUSBAR_DISABLE_ADDON_PUBLISH: '1',
      },
      { watchStdin: false },
    );
    try {
      assert.deepEqual(
        Array.from(startSidecarProps.keys()).toSorted(),
        Object.keys(started).toSorted(),
        'startSidecar @returns JSDoc must match runtime object keys 1:1',
      );
      assert.equal(typeof started.getActiveLease, 'function');
      assert.equal(typeof started.stop, 'function');

      const serverDoc = extractExportFunctionJsDoc(sidecarSrc, 'createSidecarServer');
      const serverProps = extractReturnsObjectProperties(serverDoc, 'createSidecarServer');
      assert.deepEqual(
        Array.from(serverProps.keys()).toSorted(),
        Object.keys(started.sidecar).toSorted(),
        'createSidecarServer @returns JSDoc must match runtime object keys 1:1',
      );
    } finally {
      await started.stop();
    }

    // 2c. createInlineI18n (src/adapters/antigravity/addon/i18n.mjs) + formatTemplate optional vars
    const i18nSrc = fs.readFileSync(path.join(REPO_ROOT, 'src/adapters/antigravity/addon/i18n.mjs'), 'utf8');
    const i18nDoc = extractExportFunctionJsDoc(i18nSrc, 'createInlineI18n');
    const i18nProps = extractReturnsObjectProperties(i18nDoc, 'createInlineI18n');
    const i18n = createInlineI18n('en');
    assert.deepEqual(
      Array.from(i18nProps.keys()).toSorted(),
      Object.keys(i18n).toSorted(),
      'createInlineI18n @returns JSDoc must match runtime keys 1:1',
    );
    assert.equal(i18nProps.has('formatReset'), false);
    assert.equal(i18nProps.has('getPresetLabel'), false);
    assert.equal(i18n.formatTemplate('Hello {name}'), 'Hello ');
    assert.equal(i18n.formatTemplate('Hello {name}', null), 'Hello ');
    assert.equal(i18n.formatTemplate('Hello {0}', 'abc'), 'Hello ');
    assert.equal(i18n.formatTemplate('Hello {toString}', {}), 'Hello ');
    assert.equal(i18n.formatTemplate('Hello {name}', { name: 'World' }), 'Hello World');

    // 2d. createStatusbarApp (src/ui/app.js)
    const uiAppSrc = fs.readFileSync(path.join(REPO_ROOT, 'src/ui/app.js'), 'utf8');
    const uiAppDoc = extractExportFunctionJsDoc(uiAppSrc, 'createStatusbarApp');
    const uiAppProps = extractReturnsObjectProperties(uiAppDoc, 'createStatusbarApp');
    const app = createStatusbarApp(createMinimalUiMocks());
    try {
      assert.deepEqual(
        Array.from(uiAppProps.keys()).toSorted(),
        Object.keys(app).toSorted(),
        'createStatusbarApp @returns JSDoc must match runtime keys 1:1',
      );
      assert.equal(uiAppProps.has('destroy'), false);
      assert.equal(uiAppProps.has('getState'), false);
      assert.equal(uiAppProps.has('refreshAll'), false);
    } finally {
      app.dispose();
    }

    // 2e. AddonRegistryPort (src/adapters/antigravity/addon/addon-bridge.mjs)
    const bridgeSrc = fs.readFileSync(path.join(REPO_ROOT, 'src/adapters/antigravity/addon/addon-bridge.mjs'), 'utf8');
    const regProps = extractTypedefProperties(bridgeSrc, 'AddonRegistryPort');
    const reg = createAddonRegistry({ api: { post: async () => ({}) } });
    assert.deepEqual(
      Array.from(regProps.keys()).toSorted(),
      Object.keys(reg).toSorted(),
      'AddonRegistryPort JSDoc must match runtime keys 1:1',
    );
    const regType = regProps.get('register') || '';
    assert.match(regType, /\|\s*false\b/, 'register JSDoc must declare `| false` failure return');
    assert.doesNotMatch(regType, /\|\s*null\b/, 'register JSDoc must not declare `| null`');
    assert.match(regType, /\bdispose\s*:\s*\(\)\s*=>\s*boolean\b/, 'register JSDoc must declare `dispose`');
    assert.equal(reg.register(null), false);
    const handle = reg.register({ id: 'v400-btn', label: 'V4', onClick: () => {} });
    assert.ok(handle && typeof handle === 'object');
    assert.deepEqual(Object.keys(handle).toSorted(), ['dispose', 'id', 'ownerToken', 'unregister']);
    assert.equal(handle.dispose(), true);
    const delegatedType = regProps.get('getSortedDelegatedItems') || '';
    assert.match(delegatedType, /\{\s*left\s*:[\s\S]*right\s*:/, 'getSortedDelegatedItems JSDoc must declare { left, right }');
    const delegated = reg.getSortedDelegatedItems();
    assert.equal(Array.isArray(delegated), false);
    assert.deepEqual(delegated, { left: [], right: [] });

    // 2f. StatusbarApiPort (src/adapters/antigravity/addon/api-client.mjs)
    const apiSrc = fs.readFileSync(path.join(REPO_ROOT, 'src/adapters/antigravity/addon/api-client.mjs'), 'utf8');
    const apiProps = extractTypedefProperties(apiSrc, 'StatusbarApiPort');
    const apiClient = createSidecarApiClient();
    assert.deepEqual(
      Array.from(apiProps.keys()).toSorted(),
      Object.keys(apiClient).toSorted(),
      'StatusbarApiPort JSDoc must match runtime keys 1:1',
    );
    assert.match(apiProps.get('configure') || '', /authMode\?:\s*'broker'\s*\|\s*'token'/);
    assert.match(apiProps.get('configure') || '', /=>\s*boolean$/);
    assert.match(apiProps.get('clearConnection') || '', /=>\s*boolean$/);
    const cfgChanged = apiClient.configure({
      baseUrl: 'http://127.0.0.1:43210',
      token: 'v400-api-contract-token-32chars',
    });
    assert.equal(cfgChanged, true);
    assert.equal(
      apiClient.configure({
        baseUrl: 'http://127.0.0.1:43210',
        token: 'v400-api-contract-token-32chars',
      }),
      false,
    );
    assert.equal(apiClient.clearConnection(), true);
    assert.equal(apiClient.clearConnection(), false);

    // 2g. runtime-publisher.mjs JSDoc attachment & publisher return keys
    const pubSrc = fs.readFileSync(path.join(REPO_ROOT, 'src/adapters/antigravity/addon/runtime-publisher.mjs'), 'utf8');
    const bridgeTargetDoc = extractExportFunctionJsDoc(pubSrc, 'resolveConfinedSettingsBridgeTarget');
    assert.match(bridgeTargetDoc, /@param\s+\{string\}\s+hostDataDir/);
    assert.match(bridgeTargetDoc, /@param\s+\{string\}\s+\[fileName/);
    assert.match(bridgeTargetDoc, /@param\s+\{typeof fs\}\s+\[fsApi/);
    assert.doesNotMatch(
      pubSrc.slice(0, pubSrc.indexOf('function lstatSyncOrNull')),
      /hostDataDir[\s\S]*function lstatSyncOrNull/,
      'lstatSyncOrNull must not carry resolveConfinedSettingsBridgeTarget JSDoc',
    );
    const sbPubDoc = extractExportFunctionJsDoc(pubSrc, 'createSettingsBridgePublisher');
    assert.match(sbPubDoc, /instanceId:\s*string/, 'createSettingsBridgePublisher JSDoc must document { baseUrl, instanceId }');
    assert.doesNotMatch(sbPubDoc, /token:\s*string/, 'createSettingsBridgePublisher JSDoc must not require token');
    const sbPubProps = extractReturnsObjectProperties(sbPubDoc, 'createSettingsBridgePublisher');
    const sbPub = createSettingsBridgePublisher({ hostDataDir: tmpDir });
    assert.deepEqual(Array.from(sbPubProps.keys()).toSorted(), Object.keys(sbPub).toSorted());
    const adapterSrc = fs.readFileSync(path.join(REPO_ROOT, 'src/adapters/antigravity/addon/addon-host-adapter.mjs'), 'utf8');
    assert.match(adapterSrc, /hasStructuredDiagnostics/, 'addon-host-adapter.mjs must expose hasStructuredDiagnostics');
    assert.match(adapterSrc, /sanitizeError/, 'addon-host-adapter.mjs must bind sanitizeError');
    const legacyPubDoc = extractExportFunctionJsDoc(pubSrc, 'createAddonRuntimePublisher');
    const legacyPubProps = extractReturnsObjectProperties(legacyPubDoc, 'createAddonRuntimePublisher');
    const legacyPub = createAddonRuntimePublisher({ pluginRootDir: tmpDir });
    assert.deepEqual(Array.from(legacyPubProps.keys()).toSorted(), Object.keys(legacyPub).toSorted());

    // 2h. HostBridgeClient, createLsTransport, createAntigravityCompactionAdapter, createJsonSettingsStore, createAntigravityTelemetryAdapter
    const hbSrc = fs.readFileSync(path.join(REPO_ROOT, 'src/ui/bridge/host-bridge.mjs'), 'utf8');
    const hbProps = extractTypedefProperties(hbSrc, 'HostBridgeClient');
    assert.deepEqual(Array.from(hbProps.keys()).toSorted(), Object.keys(createHostBridgeClient({})).toSorted());

    const lsSrc = fs.readFileSync(path.join(REPO_ROOT, 'src/adapters/antigravity/ls-transport.mjs'), 'utf8');
    const lsProps = extractReturnsObjectProperties(extractExportFunctionJsDoc(lsSrc, 'createLsTransport'), 'createLsTransport');
    const ls = createLsTransport({ lsAddress: 'http://127.0.0.1:43211' });
    try {
      assert.deepEqual(Array.from(lsProps.keys()).toSorted(), Object.keys(ls).toSorted());

      const cmpSrc = fs.readFileSync(path.join(REPO_ROOT, 'src/adapters/antigravity/compaction-adapter.mjs'), 'utf8');
      const cmpProps = extractReturnsObjectProperties(
        extractExportFunctionJsDoc(cmpSrc, 'createAntigravityCompactionAdapter'),
        'createAntigravityCompactionAdapter',
      );
      const cmp = createAntigravityCompactionAdapter({ lsTransport: ls });
      assert.deepEqual(Array.from(cmpProps.keys()).toSorted(), Object.keys(cmp).toSorted());

      const telAdapterSrc = fs.readFileSync(path.join(REPO_ROOT, 'src/adapters/antigravity/telemetry-mapper.mjs'), 'utf8');
      const telAdapterProps = extractReturnsObjectProperties(
        extractExportFunctionJsDoc(telAdapterSrc, 'createAntigravityTelemetryAdapter'),
        'createAntigravityTelemetryAdapter',
      );
      const telAdapter = createAntigravityTelemetryAdapter(ls);
      assert.deepEqual(Array.from(telAdapterProps.keys()).toSorted(), Object.keys(telAdapter).toSorted());
    } finally {
      ls.dispose();
    }

    const storeSrc = fs.readFileSync(path.join(REPO_ROOT, 'src/adapters/storage/json-settings-store.mjs'), 'utf8');
    const storeProps = extractReturnsObjectProperties(
      extractExportFunctionJsDoc(storeSrc, 'createJsonSettingsStore'),
      'createJsonSettingsStore',
    );
    assert.deepEqual(Array.from(storeProps.keys()).toSorted(), Object.keys(store).toSorted());

    // 2i. normalizeTokenGroups JSDoc contract matches insertion-order implementation
    const coreTelSrc = fs.readFileSync(path.join(REPO_ROOT, 'src/core/model/telemetry.mjs'), 'utf8');
    const normDoc = extractExportFunctionJsDoc(coreTelSrc, 'normalizeTokenGroups');
    assert.doesNotMatch(normDoc, /sorting descending/i);
    assert.match(normDoc, /insertion order/i);
    assert.deepEqual(
      normalizeTokenGroups([
        { key: 'a', label: 'A', tokens: 10 },
        { key: 'b', label: 'B', tokens: 100 },
      ]).map((g) => g.key),
      ['a', 'b'],
    );

    // 2j. Runtime <-> @returns JSDoc 1:1 key alignment for telemetry-mapper & context-policy
    const tmSrc = fs.readFileSync(path.join(REPO_ROOT, 'src/adapters/antigravity/telemetry-mapper.mjs'), 'utf8');
    const trajProps = extractReturnsObjectProperties(extractExportFunctionJsDoc(tmSrc, 'mapTrajectorySummaries'), 'mapTrajectorySummaries');
    const trajItem = mapTrajectorySummaries({ trajectorySummaries: { s1: { summary: 'Hello', stepCount: 1, status: 'IDLE' } } })[0];
    assert.deepEqual(Array.from(trajProps.keys()).toSorted(), Object.keys(trajItem).toSorted());

    const usageProps = extractReturnsObjectProperties(extractExportFunctionJsDoc(tmSrc, 'extractLatestUsageMetadata'), 'extractLatestUsageMetadata');
    const usageObj = extractLatestUsageMetadata([
      { chatModel: { model: 'Gemini', usage: { inputTokens: 100, outputTokens: 20 } } },
    ]);
    assert.deepEqual(Array.from(usageProps.keys()).toSorted(), Object.keys(usageObj).toSorted());

    const sessionProps = extractReturnsObjectProperties(extractExportFunctionJsDoc(tmSrc, 'mapSessionTelemetry'), 'mapSessionTelemetry');
    const sessionObj = mapSessionTelemetry({
      requestedSessionId: 's1',
      streamFrame: { update: { conversationId: 's1', status: 'IDLE' } },
      hasActiveSubagents: true,
      verifiedStepBounds: null,
    });
    assert.deepEqual(Array.from(sessionProps.keys()).toSorted(), Object.keys(sessionObj).toSorted());

    const quotaProps = extractReturnsObjectProperties(extractExportFunctionJsDoc(tmSrc, 'mapQuotaSummary'), 'mapQuotaSummary');
    const quotaObj = mapQuotaSummary({ data: { groups: [] }, stale: false, fetchedAt: 1 });
    assert.deepEqual(Array.from(quotaProps.keys()).toSorted(), Object.keys(quotaObj).toSorted());

    const cpSrc = fs.readFileSync(path.join(REPO_ROOT, 'src/core/model/context-policy.mjs'), 'utf8');
    const customBtnProps = extractReturnsObjectProperties(extractExportFunctionJsDoc(cpSrc, 'validateCustomButtons'), 'validateCustomButtons');
    const customBtnItem = validateCustomButtons([{ id: 'b1', label: 'B1', command: '/b1' }])[0];
    assert.deepEqual(Array.from(customBtnProps.keys()).toSorted(), Object.keys(customBtnItem).toSorted());

    const effLimitProps = extractReturnsObjectProperties(extractExportFunctionJsDoc(cpSrc, 'resolveEffectiveLimit'), 'resolveEffectiveLimit');
    const effLimitObj = resolveEffectiveLimit({
      hostMaxTokens: 200_000,
      sessionCustomLimit: null,
      modelCustomLimit: null,
      defaultCustomLimit: null,
    });
    assert.deepEqual(Array.from(effLimitProps.keys()).toSorted(), Object.keys(effLimitObj).toSorted());

    const threshProps = extractReturnsObjectProperties(extractExportFunctionJsDoc(cpSrc, 'evaluateContextThreshold'), 'evaluateContextThreshold');
    const threshObj = evaluateContextThreshold({ usedTokens: 50_000, effectiveLimit: 200_000 });
    assert.deepEqual(Array.from(threshProps.keys()).toSorted(), Object.keys(threshObj).toSorted());
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

// ============================================================================
// TC-V400-04: 5 ESM CLI/Sidecar entrypoints prevent static import hoisting
//             before assertSupportedNodeVersion() runs
// ============================================================================
test('TC-V400-04: all 5 ESM CLI/Sidecar entrypoints defer implementation imports until after Node >= 24 guard', async () => {
  const entrypoints = [
    { rel: 'sidecars/statusbar/main.mjs', prefix: '[antigravity-statusbar] fatal startup error:' },
    { rel: 'scripts/build-renderer.mjs', prefix: '[build-renderer] failed:' },
    { rel: 'scripts/install-plugin.mjs', prefix: '[install-plugin] failed:' },
    { rel: 'scripts/pack-release.mjs', prefix: '[pack-release] failed:' },
    { rel: 'scripts/statusbar-addon.mjs', prefix: '[statusbar-addon] failed:' },
  ];

  // 1) Static check: only project-local static import allowed is node-version-guard.mjs
  for (const ep of entrypoints) {
    const src = fs.readFileSync(path.join(REPO_ROOT, ep.rel), 'utf8');
    const localImports = [...src.matchAll(/^\s*import\s[\s\S]*?from\s+['"](\.[^'"]+)['"]/gm)].map(
      (m) => m[1],
    );
    assert.equal(
      localImports.length,
      1,
      `${ep.rel} must statically import only node-version-guard.mjs (found: ${JSON.stringify(localImports)})`,
    );
    assert.match(localImports[0], /node-version-guard\.mjs$/);
  }

  // 2) Isolated runtime proof: plant top-level crashing submodules simulating Node 24-only top-level APIs
  //    and simulate Node 20.19.0 via preload; every entrypoint must exit with ERR_UNSUPPORTED_NODE_VERSION
  //    BEFORE evaluating any submodule.
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-v400-hoist-'));
  try {
    const copyFile = (rel) => {
      const dst = path.join(tmpDir, rel);
      fs.mkdirSync(path.dirname(dst), { recursive: true });
      fs.copyFileSync(path.join(REPO_ROOT, rel), dst);
    };
    copyFile('src/core/node-version-guard.mjs');
    for (const ep of entrypoints) copyFile(ep.rel);

    const poisonSubmodules = [
      'src/adapters/antigravity/sidecar-entry.mjs',
      'src/adapters/antigravity/addon/bundle-builder.mjs',
      'src/adapters/antigravity/addon/runtime-publisher.mjs',
      'src/adapters/shared/fs-safety.mjs',
      'src/adapters/storage/fs-atomic-lock.mjs',
      'src/adapters/storage/json-settings-store.mjs',
      'src/core/model/context-policy.mjs',
    ];
    for (const rel of poisonSubmodules) {
      const dst = path.join(tmpDir, rel);
      fs.mkdirSync(path.dirname(dst), { recursive: true });
      fs.writeFileSync(
        dst,
        "throw new Error('SUBMODULE_HOISTED_BEFORE_GUARD');\n",
        'utf8',
      );
    }

    const preloadPath = path.join(tmpDir, 'mock-node20.mjs');
    fs.writeFileSync(
      preloadPath,
      "Object.defineProperty(process.versions, 'node', { value: '20.19.0', configurable: true });\n",
      'utf8',
    );
    const preloadUrl = pathToFileURL(preloadPath).href;

    for (const ep of entrypoints) {
      const scriptPath = path.join(tmpDir, ep.rel);
      await assert.rejects(
        () => execFileAsync(process.execPath, ['--import', preloadUrl, scriptPath], { cwd: tmpDir }),
        (err) => {
          assert.equal(err.code, 1, `${ep.rel} must exit with code 1 under simulated Node 20`);
          const stderr = String(err.stderr || '');
          assert.ok(
            stderr.includes(ep.prefix),
            `${ep.rel} stderr missing uniform prefix "${ep.prefix}": ${stderr}`,
          );
          assert.match(stderr, /Node\.js >= 24\.0\.0 \(detected: 20\.19\.0\)/);
          assert.ok(
            !stderr.includes('SUBMODULE_HOISTED_BEFORE_GUARD'),
            `${ep.rel} evaluated a submodule before assertSupportedNodeVersion(): ${stderr}`,
          );
          return true;
        },
      );
    }

    // 3) Programmatic import mode (isCli === false) under simulated Node 20 must also throw
    //    ERR_UNSUPPORTED_NODE_VERSION before dynamically importing submodules.
    const buildUrl = pathToFileURL(path.join(tmpDir, 'scripts/build-renderer.mjs')).href;
    const { stdout: progOut } = await execFileAsync(
      process.execPath,
      [
        '--import',
        preloadUrl,
        '--input-type=module',
        '-e',
        `try { await import(${JSON.stringify(buildUrl)}); console.log('UNEXPECTED_OK'); } catch (e) { console.log(e && e.code ? e.code : e.message); }`,
      ],
      { cwd: tmpDir },
    );
    assert.equal(progOut.trim(), 'ERR_UNSUPPORTED_NODE_VERSION');

    // 4) isCliEntrypoint unit branches + live symlink/NTFS-junction CLI invocation for all 4 scripts
    assert.equal(isCliEntrypoint('', '/a.mjs'), false);
    assert.equal(isCliEntrypoint('/a.mjs', null), false);
    assert.equal(
      isCliEntrypoint('/real/cli.mjs', '/link/cli.mjs', {
        realpathSync: (p) => (p === '/link/cli.mjs' ? '/real/cli.mjs' : p),
        caseInsensitive: false,
      }),
      true,
    );
    assert.equal(
      isCliEntrypoint('D:\\Repo\\cli.mjs', 'd:\\repo\\cli.mjs', {
        realpathSync: () => {
          throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
        },
        resolvePath: (p) => p,
        caseInsensitive: true,
      }),
      true,
    );
    assert.equal(
      isCliEntrypoint('/Real/cli.mjs', '/real/cli.mjs', {
        caseInsensitive: false,
      }),
      false,
    );
    assert.equal(
      isCliEntrypoint('/Real/cli.mjs', '/real/cli.mjs', {
        statSync: () => ({ dev: 7n, ino: 42n }),
      }),
      true,
    );
    assert.equal(
      isCliEntrypoint('/Real/cli.mjs', '/real/cli.mjs', {
        statSync: (p) => (p === '/Real/cli.mjs' ? { dev: 7n, ino: 42n } : { dev: 7n, ino: 99n }),
      }),
      false,
    );

    const repoJunction = path.join(tmpDir, 'repo-alias');
    fs.symlinkSync(REPO_ROOT, repoJunction, 'junction');

    const juncBuild = await execFileAsync(
      process.execPath,
      [path.join(repoJunction, 'scripts/build-renderer.mjs'), '--check'],
      { cwd: REPO_ROOT },
    );
    assert.equal(JSON.parse(juncBuild.stdout).ok, true, 'build-renderer must execute via symlink/junction');

    const juncPack = await execFileAsync(
      process.execPath,
      [path.join(repoJunction, 'scripts/pack-release.mjs'), '--check'],
      { cwd: REPO_ROOT },
    );
    assert.equal(JSON.parse(juncPack.stdout).ok, true, 'pack-release must execute via symlink/junction');

    const juncInstall = await execFileAsync(
      process.execPath,
      [
        path.join(repoJunction, 'scripts/install-plugin.mjs'),
        '--dry-run',
        '--target',
        path.join(tmpDir, 'junc-install-dry'),
      ],
      { cwd: REPO_ROOT },
    );
    assert.equal(JSON.parse(juncInstall.stdout).dryRun, true, 'install-plugin must execute via symlink/junction');

    const juncAddon = await execFileAsync(
      process.execPath,
      [
        path.join(repoJunction, 'scripts/statusbar-addon.mjs'),
        'list',
        '--data-dir',
        path.join(tmpDir, 'junc-addon-data'),
      ],
      { cwd: REPO_ROOT },
    );
    assert.equal(JSON.parse(juncAddon.stdout).ok, true, 'statusbar-addon must execute via symlink/junction');

    // Symlink/junction invocation under simulated Node 20 must emit uniform CLI error format (never silent exit or raw stack)
    for (const ep of entrypoints) {
      await assert.rejects(
        () =>
          execFileAsync(
            process.execPath,
            ['--import', preloadUrl, path.join(repoJunction, ep.rel)],
            { cwd: REPO_ROOT },
          ),
        (err) => {
          const stderr = String(err.stderr || '');
          return (
            err.code === 1 &&
            stderr.includes(ep.prefix) &&
            /Node\.js >= 24\.0\.0 \(detected: 20\.19\.0\)/.test(stderr) &&
            !stderr.includes('Error: Statusbar runtime requires')
          );
        },
      );
    }

    // 5) Live repository sidecars/statusbar/main.mjs entrypoint also exits cleanly with code 1 under simulated Node 20
    await assert.rejects(
      () =>
        execFileAsync(
          process.execPath,
          ['--import', preloadUrl, path.join(REPO_ROOT, 'sidecars/statusbar/main.mjs')],
          { cwd: REPO_ROOT },
        ),
      (err) =>
        err.code === 1 &&
        String(err.stderr || '').includes('[antigravity-statusbar] fatal startup error:') &&
        /Node\.js >= 24\.0\.0/.test(String(err.stderr || '')),
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
