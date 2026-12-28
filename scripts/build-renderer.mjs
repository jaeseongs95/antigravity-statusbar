#!/usr/bin/env node
/**
 * Deterministic modular CommonJS renderer bundle builder for AddonManifest.v4.
 *
 * Emits the credential-free modular `runtime/renderer/` directory tree expected by
 * Extenra (`>= 6.1.0`) (`entry.rendererBundle`, `integrity.rendererBundleSha256`,
 * cross-module AST verification, and Desktop/Remote Web execution).
 *
 * Usage:
 *   node scripts/build-renderer.mjs [--out <dir> | --out-dir <dir>] [--manifest <path>] [--check]
 */

import { realpathSync, statSync } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  assertSupportedNodeVersion,
  enforceEntrypointNodeVersion,
  isCliEntrypoint,
} from '../src/core/node-version-guard.mjs';

const isCli = isCliEntrypoint(fileURLToPath(import.meta.url), process.argv[1], {
  realpathSync: realpathSync.native || realpathSync,
  statSync,
  resolvePath: path.resolve,
});
enforceEntrypointNodeVersion({ label: 'build-renderer', isCli });

const [
  {
    RENDERER_BUNDLE_ENTRY_FILE,
    RENDERER_BUNDLE_FORMAT,
    RENDERER_BUNDLE_ROOT_DIR,
    computeRendererBundleSha256,
    renderAddonRendererBundleFiles,
  },
  { writeFileAtomic },
  { assertNoSymlinkAncestors, resolveSafeLocalPath },
  { FS_ERROR_CODE },
] = await Promise.all([
  import('../src/adapters/antigravity/addon/bundle-builder.mjs'),
  import('../src/adapters/storage/fs-atomic-lock.mjs'),
  import('../src/adapters/shared/fs-safety.mjs'),
  import('../src/core/model/enums.mjs'),
]);

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULT_OUT_DIR = path.join(REPO_ROOT, ...RENDERER_BUNDLE_ROOT_DIR.split('/'));
const DEFAULT_MANIFEST_PATH = path.join(REPO_ROOT, 'addon-manifest.v4.json');

function assertWithinDir(rootDir, targetPath) {
  const rel = path.relative(path.resolve(rootDir), path.resolve(targetPath));
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new Error(`ERR_RENDERER_BUNDLE_PATH_ESCAPE: ${targetPath}`);
  }
}

async function lstatOrNull(targetPath) {
  try {
    return await fs.lstat(targetPath, { bigint: true });
  } catch (err) {
    if (err?.code === FS_ERROR_CODE.ENOENT) return null;
    throw err;
  }
}

async function assertSafeExistingBundleDir(outDir) {
  const existing = await lstatOrNull(outDir);
  if (!existing) return null;
  if (existing.isSymbolicLink() || !existing.isDirectory()) {
    throw new Error(`ERR_OUT_PATH_NOT_DIRECTORY: ${outDir}`);
  }
  return existing;
}

async function listExistingBundleFiles(outDir) {
  const entries = await fs.readdir(outDir, { withFileTypes: true });
  const files = new Map();
  for (const ent of entries) {
    const full = path.join(outDir, ent.name);
    assertWithinDir(outDir, full);
    const st = await fs.lstat(full, { bigint: true });
    if (st.isSymbolicLink() || !st.isFile() || st.nlink > 1n) {
      throw new Error(`ERR_UNSAFE_BUNDLE_ENTRY: ${ent.name}`);
    }
    files.set(ent.name, await fs.readFile(full, 'utf8'));
  }
  return files;
}

/**
 * Parses CLI flags for `scripts/build-renderer.mjs`.
 *
 * @param {string[]} argv
 * @returns {{ outDir: string, outPath: string, manifestPath: string | null, check: boolean }}
 */
export function parseBuildArgs(argv) {
  let outDir = DEFAULT_OUT_DIR;
  let explicitOut = false;
  let manifestPath = DEFAULT_MANIFEST_PATH;
  let explicitManifest = false;
  let noSyncManifest = false;
  let check = false;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--check') {
      check = true;
    } else if (arg === '--no-sync-manifest') {
      noSyncManifest = true;
    } else if (arg === '--out' || arg === '--out-dir') {
      const next = argv[i + 1];
      if (!next || next.startsWith('-')) {
        throw new Error(`${arg} requires a valid output directory path.`);
      }
      outDir = resolveSafeLocalPath(next, `${arg} requires a valid output directory path.`);
      explicitOut = true;
      i += 1;
    } else if (arg === '--manifest') {
      const next = argv[i + 1];
      if (!next || next.startsWith('-')) {
        throw new Error('--manifest requires a valid manifest file path.');
      }
      manifestPath = resolveSafeLocalPath(next, '--manifest requires a valid manifest file path.');
      explicitManifest = true;
      i += 1;
    } else if (arg.startsWith('-')) {
      throw new Error(`Unknown flag: ${arg}`);
    } else {
      throw new Error(`Unexpected positional argument: ${arg}`);
    }
  }
  if (noSyncManifest || (explicitOut && !explicitManifest)) {
    manifestPath = null;
  }
  return { outDir, outPath: outDir, manifestPath, check };
}

async function readSafeManifest(manifestPath) {
  const safeManifestPath = resolveSafeLocalPath(manifestPath, '--manifest requires a valid manifest file path.');
  assertNoSymlinkAncestors(safeManifestPath);
  const st = await lstatOrNull(safeManifestPath);
  if (!st || st.isSymbolicLink() || !st.isFile()) {
    throw new Error(`ERR_INVALID_MANIFEST_FILE: ${safeManifestPath}`);
  }
  const parsed = JSON.parse(await fs.readFile(safeManifestPath, 'utf8'));
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(`ERR_INVALID_MANIFEST_OBJECT: ${safeManifestPath}`);
  }
  return {
    safeManifestPath,
    manifest: parsed,
  };
}

/**
 * Builds or verifies the deterministic modular `AddonManifest.v4` CommonJS renderer bundle.
 *
 * @param {{ outDir?: string, outPath?: string, manifestPath?: string | null, check?: boolean, nodeVersion?: string }} [options]
 * @returns {Promise<{
 *   ok: boolean,
 *   check: boolean,
 *   outDir: string,
 *   outPath: string,
 *   entryFile: string,
 *   fileCount: number,
 *   bytes: number,
 *   sha256: string,
 *   rendererBundleSha256: string,
 *   files: string[],
 * }>}
 */
export async function buildStaticRenderer({
  outDir,
  outPath,
  manifestPath,
  check = false,
  nodeVersion,
} = {}) {
  assertSupportedNodeVersion(nodeVersion);
  const rawOut = outDir ?? outPath ?? DEFAULT_OUT_DIR;
  const safeOutDir = resolveSafeLocalPath(rawOut, '--out requires a valid output directory path.');
  const isDefaultOut = path.resolve(safeOutDir) === path.resolve(DEFAULT_OUT_DIR);
  const effectiveManifestPath =
    manifestPath === undefined ? (isDefaultOut ? DEFAULT_MANIFEST_PATH : null) : manifestPath;

  assertNoSymlinkAncestors(safeOutDir);
  const existingDir = await assertSafeExistingBundleDir(safeOutDir);

  const firstFiles = renderAddonRendererBundleFiles();
  const secondFiles = renderAddonRendererBundleFiles();
  const shaFirst = computeRendererBundleSha256(firstFiles, RENDERER_BUNDLE_FORMAT, RENDERER_BUNDLE_ENTRY_FILE);
  const shaSecond = computeRendererBundleSha256(secondFiles, RENDERER_BUNDLE_FORMAT, RENDERER_BUNDLE_ENTRY_FILE);

  if (shaFirst !== shaSecond || firstFiles.size !== secondFiles.size) {
    throw new Error('ERR_NON_DETERMINISTIC_RENDERER_BUNDLE');
  }
  let totalBytes = 0;
  const fileNames = [];
  for (const [key, content] of firstFiles.entries()) {
    if (secondFiles.get(key) !== content) {
      throw new Error('ERR_NON_DETERMINISTIC_RENDERER_BUNDLE');
    }
    totalBytes += Buffer.byteLength(content, 'utf8');
    fileNames.push(key);
  }

  if (check) {
    if (!existingDir) {
      throw new Error(`ERR_RENDERER_BUNDLE_MISSING: ${safeOutDir}`);
    }
    const onDisk = await listExistingBundleFiles(safeOutDir);
    if (onDisk.size !== firstFiles.size) {
      throw new Error(`ERR_RENDERER_BUNDLE_OUT_OF_SYNC: expected ${firstFiles.size} files, found ${onDisk.size}`);
    }
    for (const [key, expectedContent] of firstFiles.entries()) {
      if (onDisk.get(key) !== expectedContent) {
        throw new Error(`ERR_RENDERER_BUNDLE_OUT_OF_SYNC: mismatch in ${key}`);
      }
    }
    if (effectiveManifestPath) {
      const { manifest } = await readSafeManifest(effectiveManifestPath);
      if (manifest.integrity?.rendererBundleSha256 !== shaFirst) {
        throw new Error(
          `ERR_MANIFEST_INTEGRITY_DRIFT: expected ${shaFirst}, got ${String(manifest.integrity?.rendererBundleSha256)}`,
        );
      }
    }
    return {
      ok: true,
      check: true,
      outDir: safeOutDir,
      outPath: safeOutDir,
      entryFile: RENDERER_BUNDLE_ENTRY_FILE,
      fileCount: fileNames.length,
      bytes: totalBytes,
      sha256: shaFirst,
      rendererBundleSha256: shaFirst,
      files: fileNames,
    };
  }

  await fs.mkdir(safeOutDir, { recursive: true });
  assertNoSymlinkAncestors(safeOutDir);
  await assertSafeExistingBundleDir(safeOutDir);

  const existingFiles = await listExistingBundleFiles(safeOutDir);
  for (const staleName of existingFiles.keys()) {
    if (!firstFiles.has(staleName)) {
      const stalePath = path.join(safeOutDir, staleName);
      assertWithinDir(safeOutDir, stalePath);
      await fs.unlink(stalePath);
    }
  }

  for (const [key, content] of firstFiles.entries()) {
    const targetPath = path.join(safeOutDir, ...key.split('/'));
    assertWithinDir(safeOutDir, targetPath);
    await writeFileAtomic(targetPath, content, { encoding: 'utf8', mode: 0o644 });
  }

  if (effectiveManifestPath) {
    const { safeManifestPath, manifest } = await readSafeManifest(effectiveManifestPath);
    const nextManifest = {
      ...manifest,
      integrity: {
        ...(manifest.integrity && typeof manifest.integrity === 'object' ? manifest.integrity : {}),
        rendererBundleSha256: shaFirst,
      },
    };
    const nextText = `${JSON.stringify(nextManifest, null, 2)}\n`;
    await writeFileAtomic(safeManifestPath, nextText, { encoding: 'utf8', mode: 0o644 });
  }

  return {
    ok: true,
    check: false,
    outDir: safeOutDir,
    outPath: safeOutDir,
    entryFile: RENDERER_BUNDLE_ENTRY_FILE,
    fileCount: fileNames.length,
    bytes: totalBytes,
    sha256: shaFirst,
    rendererBundleSha256: shaFirst,
    files: fileNames,
  };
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
