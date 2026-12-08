#!/usr/bin/env node
/**
 * Deterministic static renderer bundle builder for AddonManifest.v3.
 *
 * Emits the credential-free `runtime/statusbar-renderer.js` expected by
 * Extenra (`>= 5.0.0`) (`--build-addon-userscript` and Desktop trusted SHA-256 pinning).
 *
 * Usage:
 *   node scripts/build-renderer.mjs [--out <path>] [--check]
 */

import crypto from 'node:crypto';
import { realpathSync } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  assertSupportedNodeVersion,
  enforceEntrypointNodeVersion,
  isCliEntrypoint,
} from '../src/core/node-version-guard.mjs';

const isCli = isCliEntrypoint(fileURLToPath(import.meta.url), process.argv[1], {
  realpathSync,
  resolvePath: path.resolve,
});
enforceEntrypointNodeVersion({ label: 'build-renderer', isCli });

const [{ renderAddonStaticBundle }, { assertNoSymlinkAncestors, resolveSafeLocalPath }] =
  await Promise.all([
    import('../src/adapters/antigravity/addon/bundle-builder.mjs'),
    import('../src/adapters/antigravity/fs-safety.mjs'),
  ]);

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULT_OUT_PATH = path.join(REPO_ROOT, 'runtime', 'statusbar-renderer.js');

function toLf(text) {
  return String(text || '').replace(/\r\n/g, '\n');
}

/**
 * Computes the lowercase hex SHA-256 digest of a UTF-8 string using Node 24 `crypto.hash`.
 *
 * @param {string} text
 * @returns {string}
 */
function sha256Hex(text) {
  return crypto.hash('sha256', text, 'hex');
}

/**
 * Parses CLI flags for `scripts/build-renderer.mjs`.
 *
 * @param {string[]} argv
 * @returns {{ outPath: string, check: boolean }}
 */
export function parseBuildArgs(argv) {
  let outPath = DEFAULT_OUT_PATH;
  let check = false;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--check') {
      check = true;
    } else if (arg === '--out') {
      const next = argv[i + 1];
      if (!next || next.startsWith('-')) {
        throw new Error('--out requires a valid output file path.');
      }
      outPath = resolveSafeLocalPath(next, '--out requires a valid output file path.');
      i += 1;
    }
  }
  return { outPath, check };
}

/**
 * Builds or verifies the deterministic static `AddonManifest.v3` renderer bundle.
 *
 * @param {{ outPath?: string, check?: boolean, nodeVersion?: string }} [options]
 * @returns {Promise<{ ok: boolean, check: boolean, outPath: string, bytes: number, sha256: string }>}
 */
export async function buildStaticRenderer({
  outPath = DEFAULT_OUT_PATH,
  check = false,
  nodeVersion,
} = {}) {
  assertSupportedNodeVersion(nodeVersion);
  const safeOutPath = resolveSafeLocalPath(outPath, '--out requires a valid output file path.');
  assertNoSymlinkAncestors(safeOutPath);
  try {
    const existingOut = await fs.lstat(safeOutPath);
    if (!existingOut.isFile()) {
      throw new Error(`ERR_OUT_PATH_NOT_FILE: ${safeOutPath}`);
    }
  } catch (err) {
    if (err?.code !== 'ENOENT') throw err;
  }
  const first = toLf(renderAddonStaticBundle());
  const second = toLf(renderAddonStaticBundle());
  const shaFirst = sha256Hex(first);
  const shaSecond = sha256Hex(second);
  if (first !== second || shaFirst !== shaSecond) {
    throw new Error('ERR_NON_DETERMINISTIC_RENDERER_BUNDLE');
  }
  const result = {
    ok: true,
    check,
    outPath: safeOutPath,
    bytes: Buffer.byteLength(first, 'utf8'),
    sha256: shaFirst,
  };
  if (check) {
    return result;
  }
  await fs.mkdir(path.dirname(safeOutPath), { recursive: true });
  assertNoSymlinkAncestors(safeOutPath);
  await fs.writeFile(safeOutPath, first, 'utf8');
  return result;
}

if (isCli) {
  try {
    const opts = parseBuildArgs(process.argv.slice(2));
    const res = await buildStaticRenderer(opts);
    process.stdout.write(`${JSON.stringify(res, null, 2)}\n`);
  } catch (err) {
    process.stderr.write(`[build-renderer] failed: ${err?.message || String(err)}\n`);
    process.exit(1);
  }
}
