#!/usr/bin/env node
import { constants as fsConstants, realpathSync, statSync } from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  assertSupportedNodeVersion,
  enforceEntrypointNodeVersion,
  isCliEntrypoint,
} from '../src/core/node-version-guard.mjs';

const isMain = isCliEntrypoint(fileURLToPath(import.meta.url), process.argv[1], {
  realpathSync: realpathSync.native || realpathSync,
  statSync,
  resolvePath: path.resolve,
});
enforceEntrypointNodeVersion({ label: 'install-plugin', isCli: isMain });

const [
  { writeFileAtomic },
  { RENDERER_BUNDLE_ROOT_DIR, renderAddonRendererBundleFiles },
  { resolveConfinedRendererTarget },
  { assertNoSymlinkAncestors, resolveSafeLocalPath },
  { FS_ERROR_CODE, INSTALL_MODE },
] = await Promise.all([
  import('../src/adapters/storage/fs-atomic-lock.mjs'),
  import('../src/adapters/antigravity/addon/bundle-builder.mjs'),
  import('../src/adapters/antigravity/addon/runtime-publisher.mjs'),
  import('../src/adapters/shared/fs-safety.mjs'),
  import('../src/core/model/enums.mjs'),
]);

const PLUGIN_NAME = 'antigravity-statusbar';
const INCLUDE_ENTRIES = [
  'plugin.json',
  'addon-manifest.v4.json',
  'package.json',
  'package-lock.json',
  'sidecars',
  'skills',
  'scripts',
  'src',
  'LICENSE',
  'README.md',
  'README.ko.md',
];
const RETRYABLE_RENAME_CODES = new Set([
  FS_ERROR_CODE.EPERM,
  FS_ERROR_CODE.EBUSY,
  FS_ERROR_CODE.EACCES,
]);
const FALLBACK_RENAME_CODES = new Set([
  FS_ERROR_CODE.EPERM,
  FS_ERROR_CODE.EBUSY,
  FS_ERROR_CODE.EACCES,
  FS_ERROR_CODE.EXDEV,
]);
const UNSUPPORTED_CHMOD_CODES = new Set([
  FS_ERROR_CODE.ENOSYS,
  FS_ERROR_CODE.EOPNOTSUPP,
  FS_ERROR_CODE.EINVAL,
]);
const RENAME_MAX_TOTAL_MS = 2_500;
const MAX_SOURCE_TREE_DEPTH = 64;
const RM_CLEANUP_OPTIONS = { recursive: true, force: true, maxRetries: 5, retryDelay: 100 };

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isSameOrSubpath(candidate, parent, pathApi = path) {
  const rel = pathApi.relative(pathApi.resolve(parent), pathApi.resolve(candidate));
  return rel === '' || (!rel.startsWith('..') && !pathApi.isAbsolute(rel));
}

function extractDriveRoot(resolvedPath) {
  const match = /^([A-Za-z]:)[\\/]/.exec(resolvedPath);
  return match ? match[1].toLowerCase() : null;
}

function isSameFilesystem(statA, pathA, statB, pathB, pathApi = path) {
  if (!statA || !statB) return false;
  if (statA.dev !== statB.dev) return false;
  const driveA = extractDriveRoot(pathApi.resolve(pathA));
  const driveB = extractDriveRoot(pathApi.resolve(pathB));
  if (driveA && driveB && driveA !== driveB) {
    return false;
  }
  return true;
}

/**
 * Resolves a staging/backup parent directory outside `parentDir` (e.g. outside watched
 * `~/.gemini/config/plugins/`) so the host app never discovers staging artifacts as plugins
 * or creates `plugin_data/.antigravity-statusbar.staging.*` entries.
 *
 * Prefers `os.tmpdir()` when on the same filesystem for atomic `fs.rename`; falls back to
 * `path.dirname(parentDir)` on cross-filesystem `/tmp` (e.g. Linux tmpfs) if writable on
 * the same filesystem; otherwise returns `os.tmpdir()` and relies on `EXDEV` in-place fallback.
 *
 * @param {string} parentDir
 * @param {{ tmpDir?: string, statFn?: typeof fs.stat, accessFn?: typeof fs.access }} [options]
 * @returns {Promise<string>}
 */
export async function resolveInstallWorkParent(
  parentDir,
  { tmpDir = os.tmpdir(), statFn = fs.stat, accessFn = fs.access } = {},
) {
  const hasDrivePath =
    /^[A-Za-z]:[\\/]/.test(String(parentDir || '')) || /^[A-Za-z]:[\\/]/.test(String(tmpDir || ''));
  const pathApi = hasDrivePath ? path.win32 : path;
  const resolvedParent = resolveSafeLocalPath(parentDir, 'ERR_UNSAFE_DEST_DIR', pathApi.resolve);
  const resolvedTmp = resolveSafeLocalPath(tmpDir, 'ERR_UNSAFE_TMP_DIR', pathApi.resolve);

  let parentStat = null;
  try {
    parentStat = await statFn(resolvedParent);
  } catch (parentErr) {
    if (parentErr?.code !== FS_ERROR_CODE.ENOENT) {
      process.stderr.write(`[install-plugin] parent stat warning: ${parentErr?.code || parentErr?.message || String(parentErr)}\n`);
    }
    parentStat = null;
  }

  if (!isSameOrSubpath(resolvedTmp, resolvedParent, pathApi)) {
    try {
      const tmpStat = await statFn(resolvedTmp);
      if (isSameFilesystem(tmpStat, resolvedTmp, parentStat, resolvedParent, pathApi)) {
        await accessFn(resolvedTmp, fsConstants.W_OK);
        return resolvedTmp;
      }
    } catch (tmpErr) {
      if (tmpErr?.code !== FS_ERROR_CODE.ENOENT) {
        process.stderr.write(`[install-plugin] tmpDir probe warning: ${tmpErr?.code || tmpErr?.message || String(tmpErr)}\n`);
      }
    }
  }

  const grandParent = pathApi.dirname(resolvedParent);
  if (
    grandParent &&
    grandParent !== resolvedParent &&
    !isSameOrSubpath(grandParent, resolvedParent, pathApi)
  ) {
    try {
      const grandStat = await statFn(grandParent);
      if (isSameFilesystem(grandStat, grandParent, parentStat, resolvedParent, pathApi)) {
        await accessFn(grandParent, fsConstants.W_OK);
        return grandParent;
      }
    } catch (gpErr) {
      if (gpErr?.code !== FS_ERROR_CODE.ENOENT) {
        process.stderr.write(`[install-plugin] grandparent probe warning: ${gpErr?.code || gpErr?.message || String(gpErr)}\n`);
      }
    }
  }

  return resolvedTmp;
}

async function renameWithRetry(
  srcPath,
  destPath,
  { renameFn = fs.rename, maxTotalMs = RENAME_MAX_TOTAL_MS } = {},
) {
  const startedAt = Date.now();
  let delayMs = 20;

  while (true) {
    try {
      await renameFn(srcPath, destPath);
      return;
    } catch (err) {
      const elapsed = Date.now() - startedAt;
      if (!RETRYABLE_RENAME_CODES.has(err?.code) || elapsed + delayMs >= maxTotalMs) {
        throw err;
      }
      await sleep(delayMs);
      delayMs = Math.min(delayMs * 2, 400);
    }
  }
}

/**
 * Parses CLI flags (`--dry-run`, `--target <dir>`) for `scripts/install-plugin.mjs`.
 *
 * @param {string[]} argv
 * @returns {{ destDir: string, dryRun: boolean }}
 */
export function parseArgs(argv) {
  let targetDir = null;
  let dryRun = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--dry-run') {
      dryRun = true;
    } else if (arg === '--target') {
      const next = argv[i + 1];
      // Reject missing, single/double-dash flag-like, UNC/device, or null-byte --target values
      if (!next || next.startsWith('-')) {
        throw new Error('--target requires a valid destination directory path.');
      }
      targetDir = resolveSafeLocalPath(next, '--target requires a valid destination directory path.');
      i += 1;
    } else if (arg.startsWith('-')) {
      throw new Error(`Unknown flag: ${arg}`);
    } else {
      throw new Error(`Unexpected positional argument: ${arg}`);
    }
  }

  const envPluginsDir = process.env.ANTIGRAVITY_PLUGINS_DIR;
  const defaultPluginsRoot =
    envPluginsDir !== undefined && envPluginsDir !== ''
      ? resolveSafeLocalPath(envPluginsDir, 'ANTIGRAVITY_PLUGINS_DIR must be a valid local directory path.')
      : path.join(os.homedir(), '.gemini', 'config', 'plugins');

  const destDir = targetDir || path.resolve(path.join(defaultPluginsRoot, PLUGIN_NAME));
  return { destDir, dryRun };
}

/**
 * Verifies that an existing destination path (if any) is not a symlink.
 * Returns `true` if the path exists and is not a symlink, or `false` if ENOENT.
 *
 * @param {string} targetPath
 * @param {string} [messagePrefix]
 * @param {typeof fs.lstat} [lstatFn]
 * @returns {Promise<boolean>}
 */
async function assertNotSymlinkIfExists(
  targetPath,
  messagePrefix = 'Refusing to write through symlink destination',
  lstatFn = fs.lstat,
) {
  try {
    const stat = await lstatFn(targetPath);
    if (stat.isSymbolicLink()) {
      throw new Error(`${messagePrefix}: ${targetPath}`);
    }
    return true;
  } catch (err) {
    if (err?.code === FS_ERROR_CODE.ENOENT) return false;
    throw err;
  }
}

/**
 * Verifies that an existing directory target (if present) is neither a symlink/NTFS junction
 * nor a non-directory (e.g. regular file). Returns `true` when the path exists and is a real
 * directory, or `false` when `ENOENT`.
 *
 * @param {string} targetPath
 * @param {string} [nonDirMessagePrefix]
 * @param {typeof fs.lstat} [lstatFn]
 * @returns {Promise<boolean>}
 */
async function assertSafeDirectoryTarget(
  targetPath,
  nonDirMessagePrefix = 'Refusing to install over non-directory destination',
  lstatFn = fs.lstat,
) {
  try {
    const stat = await lstatFn(targetPath);
    if (stat.isSymbolicLink()) {
      throw new Error(`Refusing to install over symlink destination: ${targetPath}`);
    }
    if (typeof stat.isDirectory !== 'function' || !stat.isDirectory()) {
      throw new Error(`${nonDirMessagePrefix}: ${targetPath}`);
    }
    return true;
  } catch (err) {
    if (err?.code === FS_ERROR_CODE.ENOENT) return false;
    throw err;
  }
}

/**
 * Recursively inspects a directory tree via `lstatFn` and `readdirFn` (never `existsSync`),
 * refusing any nested symlink or Windows NTFS junction (including dangling links) and propagating
 * filesystem errors consistently across `--dry-run` and full installs.
 *
 * @param {string} targetPath
 * @param {{ lstatFn?: typeof fs.lstat, readdirFn?: typeof fs.readdir, depth?: number }} [options]
 * @returns {Promise<void>}
 */
async function assertNoSymlinksInSourceTree(
  targetPath,
  { lstatFn = fs.lstat, readdirFn = fs.readdir, depth = 0 } = {},
) {
  if (depth > MAX_SOURCE_TREE_DEPTH) {
    throw new Error(`ERR_SOURCE_TREE_TOO_DEEP: ${targetPath}`);
  }
  const st = await lstatFn(targetPath);
  if (st.isSymbolicLink()) {
    throw new Error(`Refusing to copy symlink: ${targetPath}`);
  }
  if (typeof st.isDirectory !== 'function' || !st.isDirectory()) return;
  const names = await readdirFn(targetPath);
  for (const name of names) {
    await assertNoSymlinksInSourceTree(path.join(targetPath, name), {
      lstatFn,
      readdirFn,
      depth: depth + 1,
    });
  }
}

/**
 * Validates an existing destination `data/` directory (if present) across both `--dry-run`
 * and full installs: refuses symlinks/NTFS junctions (top-level or nested), non-directories,
 * and non-`ENOENT` filesystem errors.
 *
 * @param {string} preservedDataDir
 * @param {{ lstatFn?: typeof fs.lstat, readdirFn?: typeof fs.readdir }} [options]
 * @returns {Promise<boolean>} `true` when `preservedDataDir` exists and is a safe directory tree.
 */
async function assertSafePreservedDataDir(
  preservedDataDir,
  { lstatFn = fs.lstat, readdirFn = fs.readdir } = {},
) {
  let dataStat = null;
  try {
    dataStat = await lstatFn(preservedDataDir);
  } catch (statErr) {
    if (statErr?.code === FS_ERROR_CODE.ENOENT) {
      return false;
    }
    throw statErr;
  }
  if (dataStat.isSymbolicLink()) {
    throw new Error(`Refusing to follow symlinked plugin data directory: ${preservedDataDir}`);
  }
  if (typeof dataStat.isDirectory !== 'function' || !dataStat.isDirectory()) {
    throw new Error(`Existing plugin data path is not a directory: ${preservedDataDir}`);
  }
  const children = await readdirFn(preservedDataDir);
  for (const childName of children) {
    await assertNoSymlinksInSourceTree(path.join(preservedDataDir, childName), {
      lstatFn,
      readdirFn,
      depth: 1,
    });
  }
  return true;
}

/**
 * Copies files/directories using Node 24 built-in `fs.cp` with explicit symlink refusal
 * on both source and destination sides.
 *
 * @param {string} src
 * @param {string} dest
 * @returns {Promise<void>}
 */
async function copySafe(src, dest) {
  const rootStat = await fs.lstat(src);
  if (rootStat.isSymbolicLink()) {
    throw new Error(`Refusing to copy symlink: ${src}`);
  }
  await assertNotSymlinkIfExists(dest);
  await fs.cp(src, dest, {
    recursive: true,
    force: true,
    verbatimSymlinks: true,
    filter: async (srcPath, destPath) => {
      const stat = await fs.lstat(srcPath);
      if (stat.isSymbolicLink()) {
        throw new Error(`Refusing to copy symlink: ${srcPath}`);
      }
      if (destPath) {
        await assertNotSymlinkIfExists(destPath);
      }
      return true;
    },
  });
}

/**
 * Installs `antigravity-statusbar` as an official Antigravity Native Plugin.
 * Preserves existing plugin `data/` directory (`settings.json`) and never touches
 * host installation binaries or global host configuration files.
 *
 * @param {{
 *   repoRoot: string,
 *   destDir: string,
 *   dryRun?: boolean,
 *   renameFn?: typeof fs.rename,
 *   renameMaxTotalMs?: number,
 *   tmpDir?: string,
 *   statFn?: typeof fs.stat,
 *   accessFn?: typeof fs.access,
 *   lstatFn?: typeof fs.lstat,
 *   readdirFn?: typeof fs.readdir,
 *   nodeVersion?: string,
 * }} options
 * @returns {Promise<{ installed: boolean, dryRun: boolean, mode?: 'atomic-rename' | 'in-place-fallback', destDir: string, entries: string[] }>}
 */
export async function installPlugin({
  repoRoot,
  destDir,
  dryRun = false,
  renameFn = fs.rename,
  renameMaxTotalMs = RENAME_MAX_TOTAL_MS,
  tmpDir = os.tmpdir(),
  statFn = fs.stat,
  accessFn = fs.access,
  lstatFn = fs.lstat,
  readdirFn = fs.readdir,
  nodeVersion,
}) {
  assertSupportedNodeVersion(nodeVersion);
  const safeRepoRoot = resolveSafeLocalPath(
    repoRoot,
    'installPlugin requires valid safe local directory paths.',
  );
  const safeDestDir = resolveSafeLocalPath(
    destDir,
    'installPlugin requires valid safe local directory paths.',
  );
  const safeTmpDir = resolveSafeLocalPath(tmpDir, 'ERR_UNSAFE_TMP_DIR');
  const parentDir = path.dirname(safeDestDir);
  assertNoSymlinkAncestors(safeRepoRoot);
  let repoStat;
  try {
    repoStat = await lstatFn(safeRepoRoot);
  } catch (err) {
    if (err?.code === FS_ERROR_CODE.ENOENT) {
      throw new Error(`Source repository directory not found: ${safeRepoRoot}`, { cause: err });
    }
    throw err;
  }
  if (repoStat.isSymbolicLink()) {
    throw new Error(`Refusing to install from symlink source directory: ${safeRepoRoot}`);
  }
  if (typeof repoStat.isDirectory !== 'function' || !repoStat.isDirectory()) {
    throw new Error(`Refusing to install from non-directory source: ${safeRepoRoot}`);
  }
  assertNoSymlinkAncestors(parentDir);
  await assertSafeDirectoryTarget(
    parentDir,
    'Refusing to install into non-directory parent',
    lstatFn,
  );
  await assertSafeDirectoryTarget(
    safeDestDir,
    'Refusing to install over non-directory destination',
    lstatFn,
  );

  const plannedFiles = [];
  for (const rel of INCLUDE_ENTRIES) {
    const full = path.join(safeRepoRoot, rel);
    let entryStat;
    try {
      entryStat = await lstatFn(full);
    } catch (err) {
      if (err?.code === FS_ERROR_CODE.ENOENT) {
        // Optional entry not present in source repo (e.g. LICENSE in minimal fixture)
        continue;
      }
      throw err;
    }
    if (entryStat.isSymbolicLink()) {
      throw new Error(`Refusing to copy symlink: ${full}`);
    }
    if (typeof entryStat.isDirectory === 'function' && entryStat.isDirectory()) {
      const children = await readdirFn(full);
      for (const childName of children) {
        await assertNoSymlinksInSourceTree(path.join(full, childName), {
          lstatFn,
          readdirFn,
          depth: 1,
        });
      }
    }
    plannedFiles.push(rel);
  }

  if (!plannedFiles.includes('plugin.json') && !plannedFiles.includes('addon-manifest.v4.json')) {
    throw new Error(`Source repository is missing plugin manifest: ${safeRepoRoot}`);
  }

  const preservedDataDir = path.join(safeDestDir, 'data');
  await assertSafePreservedDataDir(preservedDataDir, { lstatFn, readdirFn });

  if (dryRun) {
    return { installed: false, dryRun: true, destDir: safeDestDir, entries: plannedFiles };
  }

  await fs.mkdir(parentDir, { recursive: true });
  assertNoSymlinkAncestors(parentDir);

  const workParent = await resolveInstallWorkParent(parentDir, { tmpDir: safeTmpDir, statFn, accessFn });
  assertNoSymlinkAncestors(workParent);
  await fs.mkdir(workParent, { recursive: true });
  assertNoSymlinkAncestors(workParent);
  const workRoot = await fs.mkdtemp(path.join(workParent, `.${PLUGIN_NAME}-install-`));
  const stagingDir = path.join(workRoot, 'staging');
  const backupDir = path.join(workRoot, 'backup');
  const stagedDataDir = path.join(stagingDir, 'data');
  let preserveWorkRoot = false;

  try {
    await fs.mkdir(stagingDir, { recursive: true });
    for (const rel of plannedFiles) {
      await copySafe(path.join(safeRepoRoot, rel), path.join(stagingDir, rel));
    }

    // Write deterministic, immutable, credential-free AddonManifest.v4 modular renderer bundle
    // inside confined runtime/renderer/ so `trustLevel: "trusted"` Merkle SHA-256 pinning never drifts.
    const staticBundleFiles = renderAddonRendererBundleFiles();
    const stagedBundleDir = path.join(stagingDir, ...RENDERER_BUNDLE_ROOT_DIR.split('/'));
    await fs.mkdir(stagedBundleDir, { recursive: true });
    for (const [relKey, content] of staticBundleFiles.entries()) {
      const stagedFile = path.join(stagedBundleDir, ...relKey.split('/'));
      await fs.writeFile(stagedFile, content, {
        encoding: 'utf8',
        mode: 0o644,
      });
      try {
        await fs.chmod(stagedFile, 0o644);
      } catch (chmodErr) {
        if (!UNSUPPORTED_CHMOD_CODES.has(chmodErr?.code)) {
          throw chmodErr;
        }
      }
    }

    // Re-verify destination directory immediately before preserving data/ and swapping (TOCTOU)
    assertNoSymlinkAncestors(parentDir);
    await assertSafeDirectoryTarget(parentDir, 'Refusing to install into non-directory parent');
    const hadExisting = await assertSafeDirectoryTarget(
      safeDestDir,
      'Refusing to install over non-directory destination',
    );
    if (hadExisting && (await assertSafePreservedDataDir(preservedDataDir))) {
      await copySafe(preservedDataDir, stagedDataDir);
    }

    let movedExistingToBackup = false;
    const renameOpts = { renameFn, maxTotalMs: renameMaxTotalMs };
    try {
      if (hadExisting) {
        await renameWithRetry(safeDestDir, backupDir, renameOpts);
        movedExistingToBackup = true;
      }
      await renameWithRetry(stagingDir, safeDestDir, renameOpts);
      return {
        installed: true,
        dryRun: false,
        mode: INSTALL_MODE.ATOMIC_RENAME,
        destDir: safeDestDir,
        entries: plannedFiles,
      };
    } catch (renameErr) {
      if (movedExistingToBackup) {
        try {
          await renameWithRetry(backupDir, safeDestDir, renameOpts);
        } catch (restoreErr) {
          preserveWorkRoot = true;
          throw new Error(
            `Install swap failed (${renameErr?.message || renameErr}) and restoring backup failed (${restoreErr?.message || restoreErr}). Your preserved plugin data remains at: ${backupDir}`,
            { cause: restoreErr },
          );
        }
      }
      // On Windows, a running host app watching ~/.gemini/config/plugins/ may hold a directory handle
      // causing EPERM/EBUSY/EACCES on directory rename; cross-device rename throws EXDEV.
      // Fall back to direct in-place copy preserving data/.
      if (!FALLBACK_RENAME_CODES.has(renameErr?.code)) {
        throw renameErr;
      }
      assertNoSymlinkAncestors(safeRepoRoot);
      assertNoSymlinkAncestors(parentDir);
      await assertSafeDirectoryTarget(parentDir, 'Refusing to install into non-directory parent');
      await assertSafeDirectoryTarget(
        safeDestDir,
        'Refusing to install over non-directory destination',
      );
      await fs.mkdir(safeDestDir, { recursive: true });
      const inPlaceBackupDir = path.join(workRoot, 'in-place-backup');
      const backedUpEntries = [];
      const backedUpSet = new Set();
      const createdEntries = [];
      const fallbackBundleDir = resolveConfinedRendererTarget(safeDestDir, RENDERER_BUNDLE_ROOT_DIR);
      const runtimeParentRel = RENDERER_BUNDLE_ROOT_DIR.split('/')[0];
      const runtimeParentPath = path.join(safeDestDir, runtimeParentRel);
      const hadRuntimeDir = await lstatFn(runtimeParentPath).then(
        () => true,
        (err) => {
          if (err?.code === FS_ERROR_CODE.ENOENT) return false;
          throw err;
        },
      );
      const backupItems = [...plannedFiles, RENDERER_BUNDLE_ROOT_DIR];
      let mutationStarted = false;
      try {
        await fs.mkdir(inPlaceBackupDir, { recursive: true });
        for (const rel of backupItems) {
          const srcItem = path.join(safeDestDir, rel);
          const itemStat = await lstatFn(srcItem).catch((err) => {
            if (err?.code === FS_ERROR_CODE.ENOENT) return null;
            throw err;
          });
          if (!itemStat) continue;
          const bakItem = path.join(inPlaceBackupDir, rel);
          await fs.mkdir(path.dirname(bakItem), { recursive: true });
          await copySafe(srcItem, bakItem);
          backedUpEntries.push(rel);
          backedUpSet.add(rel);
        }
        mutationStarted = true;
        for (const rel of plannedFiles) {
          const srcEntry = path.join(safeRepoRoot, rel);
          const destEntry = path.join(safeDestDir, rel);
          if (!backedUpSet.has(rel)) {
            createdEntries.push(rel);
          } else {
            const srcSt = await lstatFn(srcEntry);
            if (typeof srcSt.isDirectory === 'function' && srcSt.isDirectory()) {
              await assertNotSymlinkIfExists(destEntry);
              await fs.rm(destEntry, RM_CLEANUP_OPTIONS);
            }
          }
          await copySafe(srcEntry, destEntry);
        }
        // Atomically write every file of the deterministic modular renderer bundle into confined runtime/renderer/.
        await assertSafeDirectoryTarget(
          fallbackBundleDir,
          'Refusing to overwrite non-directory renderer bundle',
        );
        if (!backedUpSet.has(RENDERER_BUNDLE_ROOT_DIR)) {
          createdEntries.push(RENDERER_BUNDLE_ROOT_DIR);
        }
        await fs.mkdir(fallbackBundleDir, { recursive: true });
        const existingFallbackEntries = await fs.readdir(fallbackBundleDir);
        for (const existingName of existingFallbackEntries) {
          if (!staticBundleFiles.has(existingName)) {
            const staleFile = resolveConfinedRendererTarget(
              safeDestDir,
              `${RENDERER_BUNDLE_ROOT_DIR}/${existingName}`,
            );
            await assertNotSymlinkIfExists(staleFile, 'Refusing to remove symlink renderer entry');
            await fs.rm(staleFile, RM_CLEANUP_OPTIONS);
          }
        }
        for (const [relKey, content] of staticBundleFiles.entries()) {
          const fallbackFilePath = resolveConfinedRendererTarget(
            safeDestDir,
            `${RENDERER_BUNDLE_ROOT_DIR}/${relKey}`,
          );
          try {
            const rStat = await fs.lstat(fallbackFilePath);
            if (rStat.isSymbolicLink()) {
              throw new Error(`Refusing to overwrite symlink renderer: ${fallbackFilePath}`);
            }
            if (typeof rStat.isFile === 'function' && !rStat.isFile()) {
              throw new Error(`Refusing to overwrite non-file renderer: ${fallbackFilePath}`);
            }
          } catch (rErr) {
            if (rErr?.code !== FS_ERROR_CODE.ENOENT) throw rErr;
          }
          await writeFileAtomic(fallbackFilePath, content, {
            encoding: 'utf8',
            mode: 0o644,
          });
        }
        // Only remove obsolete legacy manifests & monolithic renderer script AFTER all new files & bundle succeeded
        for (const legacyRel of ['addon-manifest.v2.json', 'addon-manifest.v3.json', path.join('runtime', 'statusbar-renderer.js')]) {
          try {
            await fs.rm(path.join(safeDestDir, legacyRel), { force: true });
          } catch (rmErr) {
            if (rmErr?.code !== FS_ERROR_CODE.ENOENT) {
              process.stderr.write(`[install-plugin] legacy cleanup warning (${legacyRel}): ${rmErr?.code || rmErr?.message || String(rmErr)}\n`);
            }
          }
        }
      } catch (fallbackErr) {
        if (!mutationStarted) {
          if (!hadExisting) {
            await fs.rm(safeDestDir, RM_CLEANUP_OPTIONS).catch((rmEmptyErr) => {
              if (rmEmptyErr?.code !== FS_ERROR_CODE.ENOENT) {
                process.stderr.write(`[install-plugin] empty dest cleanup warning: ${rmEmptyErr?.code || rmEmptyErr?.message || String(rmEmptyErr)}\n`);
              }
            });
          }
          throw fallbackErr;
        }
        let rollbackFailed = false;
        for (const rel of createdEntries) {
          try {
            await fs.rm(path.join(safeDestDir, rel), RM_CLEANUP_OPTIONS);
          } catch (rmNewErr) {
            if (rmNewErr?.code !== FS_ERROR_CODE.ENOENT) {
              rollbackFailed = true;
              process.stderr.write(`[install-plugin] in-place rollback cleanup warning (${rel}): ${rmNewErr?.code || rmNewErr?.message || String(rmNewErr)}\n`);
            }
          }
        }
        for (const rel of backedUpEntries) {
          try {
            const destItem = path.join(safeDestDir, rel);
            await fs.rm(destItem, RM_CLEANUP_OPTIONS);
            await copySafe(path.join(inPlaceBackupDir, rel), destItem);
          } catch (rbErr) {
            rollbackFailed = true;
            process.stderr.write(`[install-plugin] in-place rollback warning (${rel}): ${rbErr?.code || rbErr?.message || String(rbErr)}\n`);
          }
        }
        if (!hadRuntimeDir) {
          try {
            await fs.rmdir(runtimeParentPath);
          } catch (rmRtErr) {
            if (rmRtErr?.code !== FS_ERROR_CODE.ENOENT && rmRtErr?.code !== FS_ERROR_CODE.ENOTEMPTY) {
              process.stderr.write(`[install-plugin] runtime dir cleanup warning: ${rmRtErr?.code || rmRtErr?.message || String(rmRtErr)}\n`);
            }
          }
        }
        if (!hadExisting && !rollbackFailed) {
          try {
            await fs.rmdir(safeDestDir);
          } catch (rmDestErr) {
            if (rmDestErr?.code !== FS_ERROR_CODE.ENOENT && rmDestErr?.code !== FS_ERROR_CODE.ENOTEMPTY) {
              process.stderr.write(`[install-plugin] dest dir cleanup warning: ${rmDestErr?.code || rmDestErr?.message || String(rmDestErr)}\n`);
            }
          }
        }
        if (rollbackFailed) {
          preserveWorkRoot = true;
          throw new Error(
            `In-place install failed (${fallbackErr?.message || fallbackErr}) and rollback was incomplete. Backup remains at: ${inPlaceBackupDir}`,
            { cause: fallbackErr },
          );
        }
        throw fallbackErr;
      }
      return {
        installed: true,
        dryRun: false,
        mode: INSTALL_MODE.IN_PLACE_FALLBACK,
        destDir: safeDestDir,
        entries: plannedFiles,
      };
    }
  } finally {
    if (!preserveWorkRoot) {
      try {
        await fs.rm(workRoot, RM_CLEANUP_OPTIONS);
      } catch (cleanErr) {
        if (cleanErr?.code !== FS_ERROR_CODE.ENOENT) {
          process.stderr.write(`[install-plugin] temp cleanup warning: ${cleanErr?.code || cleanErr?.message || String(cleanErr)}\n`);
        }
      }
    }
  }
}

if (isMain) {
  Promise.resolve()
    .then(() => {
      const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
      const { destDir, dryRun } = parseArgs(process.argv.slice(2));
      return installPlugin({ repoRoot, destDir, dryRun });
    })
    .then((res) => {
      process.stdout.write(`${JSON.stringify(res, null, 2)}\n`);
    })
    .catch((err) => {
      process.stderr.write(`[install-plugin] failed: ${err?.message || String(err)}\n`);
      process.exit(1);
    });
}
