#!/usr/bin/env node
/**
 * Deterministic release archive (.tar.gz) & SHA256SUMS.txt packager for Extenra v6.1.0+.
 *
 * Produces:
 *   - `<outDir>/antigravity-statusbar-v<version>.tar.gz`
 *   - `<outDir>/SHA256SUMS.txt`
 *
 * Security & Determinism:
 * - Zero external dependencies (pure Node.js POSIX USTAR + PAX tar.gz encoder).
 * - Fixed mtime=0, uid/gid=0, sorted POSIX paths -> bit-for-bit reproducible across OSes.
 * - Direct `lstat` without `existsSync` precheck; refuses symlinks, UNC/device paths, and escapes.
 * - Embeds freshly built deterministic modular `runtime/renderer/*` bundle and verifies
 *   exact `integrity.rendererBundleSha256` Merkle digest parity with `addon-manifest.v4.json`.
 *
 * Usage:
 *   node scripts/pack-release.mjs [--out-dir <dir>] [--check]
 */

import crypto from 'node:crypto';
import { realpathSync, statSync } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';

import {
  assertSupportedNodeVersion,
  enforceEntrypointNodeVersion,
  isCliEntrypoint,
  isStrictSemver,
} from '../src/core/node-version-guard.mjs';

const isCli = isCliEntrypoint(fileURLToPath(import.meta.url), process.argv[1], {
  realpathSync: realpathSync.native || realpathSync,
  statSync,
  resolvePath: path.resolve,
});
enforceEntrypointNodeVersion({ label: 'pack-release', isCli });

const [
  {
    RENDERER_BUNDLE_FORMAT,
    computeRendererBundleSha256,
    renderAddonRendererBundleFiles,
  },
  { assertNoSymlinkAncestors, resolveSafeLocalPath, WINDOWS_DOS_DEVICE_RE },
  { writeFileAtomic },
  { FS_ERROR_CODE },
] = await Promise.all([
  import('../src/adapters/antigravity/addon/bundle-builder.mjs'),
  import('../src/adapters/shared/fs-safety.mjs'),
  import('../src/adapters/storage/fs-atomic-lock.mjs'),
  import('../src/core/model/enums.mjs'),
]);

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULT_OUT_DIR = path.join(REPO_ROOT, 'dist', 'release');
const PLUGIN_ID = 'antigravity-statusbar';
const SAFE_ASSET_FILENAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const SAFE_ARCHIVE_SEGMENT_RE = /^[A-Za-z0-9._-]+$/;
const WINDOWS_RESERVED_RE = WINDOWS_DOS_DEVICE_RE;

const RELEASE_ENTRIES = Object.freeze([
  'addon-manifest.v4.json',
  'plugin.json',
  'package.json',
  'package-lock.json',
  'sidecars',
  'src',
  'skills',
  'scripts',
  'LICENSE',
  'README.md',
  'README.ko.md',
]);

/**
 * Computes the lowercase hex SHA-256 digest of a Buffer using Node 24 `crypto.hash`.
 *
 * @param {Buffer} buf
 * @returns {string}
 */
function sha256Buffer(buf) {
  return crypto.hash('sha256', buf, 'hex');
}

function assertSafeCliPath(rawPath, flagName) {
  if (typeof rawPath !== 'string' || !rawPath.trim()) {
    throw new Error(`${flagName} requires a valid directory path.`);
  }
  const s = rawPath.trim();
  if (s.startsWith('-')) {
    throw new Error(`${flagName} rejected unsafe path.`);
  }
  return resolveSafeLocalPath(s, `${flagName} rejected unsafe path.`);
}

/**
 * Parses CLI arguments for `scripts/pack-release.mjs`.
 *
 * @param {string[]} argv
 * @returns {{ outDir: string, check: boolean }}
 */
export function parsePackArgs(argv) {
  let outDir = DEFAULT_OUT_DIR;
  let check = false;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--check') {
      check = true;
    } else if (arg === '--out-dir') {
      outDir = assertSafeCliPath(argv[i + 1], '--out-dir');
      i += 1;
    } else if (arg.startsWith('-')) {
      throw new Error(`Unknown flag: ${arg}`);
    } else {
      throw new Error(`Unexpected positional argument: ${arg}`);
    }
  }
  return { outDir, check };
}

async function lstatSafe(targetPath) {
  try {
    return await fs.lstat(targetPath);
  } catch (err) {
    if (err && err.code === FS_ERROR_CODE.ENOENT) return null;
    throw err;
  }
}

function assertWithinRoot(rootDir, targetPath) {
  const rel = path.relative(path.resolve(rootDir), path.resolve(targetPath));
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new Error(`ERR_PATH_ESCAPES_ROOT: ${targetPath}`);
  }
}

async function collectFilesFromEntry(repoRoot, entryRel, outFiles) {
  const fullPath = path.resolve(repoRoot, entryRel);
  assertWithinRoot(repoRoot, fullPath);
  const st = await lstatSafe(fullPath);
  if (!st) return;
  if (st.isSymbolicLink()) {
    throw new Error(`ERR_SYMLINK_NOT_ALLOWED: ${entryRel}`);
  }
  if (st.isFile()) {
    const posixRel = entryRel.replaceAll('\\', '/');
    const data = await fs.readFile(fullPath);
    outFiles.push({ relPath: posixRel, data });
    return;
  }
  if (!st.isDirectory()) return;

  const names = (await fs.readdir(fullPath)).toSorted((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  for (const name of names) {
    if (WINDOWS_RESERVED_RE.test(name)) {
      throw new Error(`ERR_RESERVED_FILENAME: ${name}`);
    }
    const childRel = `${entryRel.replaceAll('\\', '/')}/${name}`;
    await collectFilesFromEntry(repoRoot, childRel, outFiles);
  }
}

function writeOctal(buf, offset, length, value) {
  const oct = Math.max(0, Math.floor(value)).toString(8);
  const padded = oct.padStart(length - 1, '0').slice(-(length - 1));
  buf.write(padded, offset, length - 1, 'ascii');
  buf[offset + length - 1] = 0;
}

function truncateUtf8Bytes(str, maxBytes) {
  let bytes = 0;
  let end = 0;
  for (const ch of str) {
    const chBytes = Buffer.byteLength(ch, 'utf8');
    if (bytes + chBytes > maxBytes) break;
    bytes += chBytes;
    end += ch.length;
  }
  return Buffer.from(str.slice(0, end), 'utf8');
}

function buildTarHeader(nameStr, size, typeFlag = '0') {
  const header = Buffer.alloc(512, 0);
  const nameBytes = Buffer.from(nameStr, 'utf8');
  if (nameBytes.length <= 100) {
    nameBytes.copy(header, 0, 0, nameBytes.length);
  } else {
    const safePrefix = truncateUtf8Bytes(nameStr, 100);
    safePrefix.copy(header, 0, 0, safePrefix.length);
  }
  writeOctal(header, 100, 8, typeFlag === '5' ? 0o755 : 0o644);
  writeOctal(header, 108, 8, 0);
  writeOctal(header, 116, 8, 0);
  writeOctal(header, 124, 12, size);
  writeOctal(header, 136, 12, 0);
  header.fill(0x20, 148, 156);
  header[156] = typeFlag.charCodeAt(0);
  header.write('ustar', 257, 5, 'ascii');
  header[262] = 0;
  header.write('00', 263, 2, 'ascii');

  let checksum = 0;
  for (let i = 0; i < 512; i += 1) checksum += header[i];
  const chkStr = checksum.toString(8).padStart(6, '0');
  header.write(chkStr, 148, 6, 'ascii');
  header[154] = 0;
  header[155] = 0x20;
  return header;
}

function buildPaxRecord(key, value) {
  const body = ` ${key}=${value}\n`;
  let len = Buffer.byteLength(body, 'utf8') + 1;
  while (true) {
    const candidate = `${len}${body}`;
    const actualLen = Buffer.byteLength(candidate, 'utf8');
    if (actualLen === len) {
      return Buffer.from(candidate, 'utf8');
    }
    len = actualLen;
  }
}

function padTarBlocks(buf) {
  const rem = buf.length % 512;
  if (rem === 0) return buf;
  return Buffer.concat([buf, Buffer.alloc(512 - rem, 0)]);
}

function assertSafeAssetFilename(rawName, errorCode) {
  if (typeof rawName !== 'string') {
    throw new Error(`${errorCode}: invalid filename`);
  }
  const name = rawName.trim();
  if (
    !SAFE_ASSET_FILENAME_RE.test(name) ||
    name.includes('..') ||
    name.endsWith('.') ||
    path.basename(name) !== name ||
    WINDOWS_RESERVED_RE.test(name)
  ) {
    throw new Error(`${errorCode}: ${name}`);
  }
  return name;
}

function assertSafeArchiveRelPath(rawRel, errorCode = 'ERR_INVALID_ARCHIVE_PATH') {
  if (typeof rawRel !== 'string') {
    throw new Error(`${errorCode}: non-string path`);
  }
  const trimmed = rawRel.trim();
  if (!trimmed || trimmed.includes('\0') || trimmed.includes('\\') || trimmed.includes(':') || trimmed.startsWith('/')) {
    throw new Error(`${errorCode}: ${trimmed}`);
  }
  const segments = trimmed.split('/');
  for (const seg of segments) {
    if (
      !seg ||
      seg === '.' ||
      seg === '..' ||
      seg.endsWith('.') ||
      !SAFE_ARCHIVE_SEGMENT_RE.test(seg) ||
      WINDOWS_RESERVED_RE.test(seg)
    ) {
      throw new Error(`${errorCode}: ${trimmed}`);
    }
  }
  return segments.join('/');
}

function assertNoArchivePathCollisions(relPaths) {
  const seenFiles = new Set();
  const seenDirs = new Set();
  for (const relPath of relPaths) {
    const lower = relPath.toLowerCase();
    if (seenFiles.has(lower)) {
      throw new Error(`ERR_DUPLICATE_ARCHIVE_ENTRY: ${relPath}`);
    }
    if (seenDirs.has(lower)) {
      throw new Error(`ERR_ARCHIVE_PATH_COLLISION: ${relPath}`);
    }
    const parts = lower.split('/');
    let prefix = '';
    for (let i = 0; i < parts.length - 1; i += 1) {
      prefix = prefix ? `${prefix}/${parts[i]}` : parts[i];
      if (seenFiles.has(prefix)) {
        throw new Error(`ERR_ARCHIVE_PATH_COLLISION: ${relPath}`);
      }
      seenDirs.add(prefix);
    }
    seenFiles.add(lower);
  }
}

/**
 * Creates a deterministic cross-OS gzip-compressed POSIX USTAR + PAX archive from in-memory entries.
 *
 * @param {Array<{ relPath: string, data: Buffer | string }>} entries
 * @returns {Buffer}
 */
export function createDeterministicTarGz(entries) {
  const normalized = entries.map((ent) => ({
    entryName: assertSafeArchiveRelPath(ent.relPath, 'ERR_INVALID_TAR_ENTRY'),
    data: Buffer.isBuffer(ent.data) ? ent.data : Buffer.from(ent.data || ''),
  }));
  assertNoArchivePathCollisions(normalized.map((item) => item.entryName));
  const sorted = normalized.toSorted((a, b) =>
    a.entryName < b.entryName ? -1 : a.entryName > b.entryName ? 1 : 0,
  );
  const chunks = [];

  for (const ent of sorted) {
    const { data, entryName } = ent;
    if (Buffer.byteLength(entryName, 'utf8') > 100) {
      const paxPayload = buildPaxRecord('path', entryName);
      chunks.push(buildTarHeader('PaxHeaders.0/entry', paxPayload.length, 'x'));
      chunks.push(padTarBlocks(paxPayload));
    }
    chunks.push(buildTarHeader(entryName, data.length, '0'));
    if (data.length > 0) {
      chunks.push(padTarBlocks(data));
    }
  }

  chunks.push(Buffer.alloc(1024, 0));
  const tarBuf = Buffer.concat(chunks);
  const gzipBuf = zlib.gzipSync(tarBuf, { level: 9, mtime: 0 });
  // Pin RFC 1952 GZIP header MTIME (bytes 4..7 = 0) and OS byte (byte 9 = 0x03 Unix)
  // so Windows (0x0a) and Linux (0x03) emit identical bit-for-bit archives.
  gzipBuf[4] = 0x00;
  gzipBuf[5] = 0x00;
  gzipBuf[6] = 0x00;
  gzipBuf[7] = 0x00;
  gzipBuf[9] = 0x03;
  return gzipBuf;
}

async function readSafeRepoJsonFile(repoRoot, relFile) {
  const fullPath = path.resolve(repoRoot, relFile);
  assertWithinRoot(repoRoot, fullPath);
  assertNoSymlinkAncestors(fullPath);
  const st = await lstatSafe(fullPath);
  if (!st || !st.isFile()) {
    throw new Error(`ERR_INVALID_MANIFEST_FILE: ${relFile}`);
  }
  const raw = await fs.readFile(fullPath, 'utf8');
  return JSON.parse(raw);
}

/**
 * Validates repository version consistency, builds the deterministic static renderer, and emits
 * (or checks) the release `.tar.gz` archive and `SHA256SUMS.txt` checksum manifest.
 *
 * @param {{ repoRoot?: string, outDir?: string, check?: boolean, nodeVersion?: string }} [options]
 * @returns {Promise<{ ok: boolean, check: boolean, version: string, fileCount: number, archiveName: string, archivePath: string, archiveBytes: number, archiveSha256: string, checksumName: string, checksumPath: string, checksumContent: string }>}
 */
export async function packRelease({
  repoRoot = REPO_ROOT,
  outDir = DEFAULT_OUT_DIR,
  check = false,
  nodeVersion,
} = {}) {
  assertSupportedNodeVersion(nodeVersion);
  const safeRepoRoot = resolveSafeLocalPath(repoRoot, 'ERR_UNSAFE_REPO_ROOT');
  const safeOutDir = resolveSafeLocalPath(outDir, 'ERR_UNSAFE_OUT_DIR');
  assertNoSymlinkAncestors(safeRepoRoot);
  assertNoSymlinkAncestors(safeOutDir);
  const existingOutDir = await lstatSafe(safeOutDir);
  if (existingOutDir && !existingOutDir.isDirectory()) {
    throw new Error(`ERR_OUT_DIR_NOT_DIRECTORY: ${safeOutDir}`);
  }

  const pkg = await readSafeRepoJsonFile(safeRepoRoot, 'package.json');
  const pluginMeta = await readSafeRepoJsonFile(safeRepoRoot, 'plugin.json');
  const manifest = await readSafeRepoJsonFile(safeRepoRoot, 'addon-manifest.v4.json');

  const version = String(manifest.version || '').trim();
  if (!isStrictSemver(version)) {
    throw new Error(`ERR_INVALID_RELEASE_VERSION: ${version}`);
  }
  if (pkg.version !== version || pluginMeta.version !== version) {
    throw new Error(
      `ERR_VERSION_MISMATCH: manifest=${version}, package=${pkg.version}, plugin=${pluginMeta.version}`,
    );
  }
  if (manifest.pluginId !== PLUGIN_ID) {
    throw new Error(`ERR_INVALID_PLUGIN_ID: ${manifest.pluginId}`);
  }
  if (manifest.schemaVersion !== 4) {
    throw new Error(`ERR_INVALID_MANIFEST_SCHEMA_VERSION: ${String(manifest.schemaVersion)}`);
  }

  const files = [];
  for (const entryRel of RELEASE_ENTRIES) {
    await collectFilesFromEntry(safeRepoRoot, entryRel, files);
  }

  const bundleSpec = manifest.entry && typeof manifest.entry === 'object' ? manifest.entry.rendererBundle : null;
  if (!bundleSpec || typeof bundleSpec !== 'object') {
    throw new Error('ERR_INVALID_RENDERER_BUNDLE: missing entry.rendererBundle object');
  }
  if (typeof bundleSpec.rootDir !== 'string' || !bundleSpec.rootDir.trim()) {
    throw new Error('ERR_INVALID_RENDERER_BUNDLE_ROOT: missing or non-string rootDir');
  }
  if (typeof bundleSpec.entryFile !== 'string' || !bundleSpec.entryFile.trim()) {
    throw new Error('ERR_INVALID_RENDERER_BUNDLE_ENTRY: missing or non-string entryFile');
  }
  const bundleFormat = Object.hasOwn(bundleSpec, 'format') ? bundleSpec.format : RENDERER_BUNDLE_FORMAT;
  if (bundleFormat !== RENDERER_BUNDLE_FORMAT) {
    throw new Error(`ERR_INVALID_RENDERER_BUNDLE_FORMAT: ${String(bundleFormat)}`);
  }
  const bundleRootRel = assertSafeArchiveRelPath(bundleSpec.rootDir, 'ERR_INVALID_RENDERER_BUNDLE_ROOT');
  const bundleEntryRel = assertSafeArchiveRelPath(bundleSpec.entryFile, 'ERR_INVALID_RENDERER_BUNDLE_ENTRY');
  const archiveName = assertSafeAssetFilename(`${PLUGIN_ID}-v${version}.tar.gz`, 'ERR_INVALID_ARCHIVE_NAME');
  const rawChecksumAsset =
    manifest.update && Object.hasOwn(manifest.update, 'checksumAsset') && manifest.update.checksumAsset != null
      ? manifest.update.checksumAsset
      : 'SHA256SUMS.txt';
  const checksumName = assertSafeAssetFilename(rawChecksumAsset, 'ERR_INVALID_CHECKSUM_ASSET');
  if (checksumName.toLowerCase() === archiveName.toLowerCase()) {
    throw new Error(`ERR_CHECKSUM_ARCHIVE_COLLISION: ${checksumName}`);
  }
  const bundleFiles = renderAddonRendererBundleFiles();
  for (const [relKey, content] of bundleFiles.entries()) {
    const fileRel = assertSafeArchiveRelPath(`${bundleRootRel}/${relKey}`, 'ERR_INVALID_RENDERER_BUNDLE_FILE');
    assertWithinRoot(safeRepoRoot, path.resolve(safeRepoRoot, fileRel));
    files.push({
      relPath: fileRel,
      data: Buffer.from(String(content).replace(/\r\n/g, '\n'), 'utf8'),
    });
  }
  assertNoArchivePathCollisions(files.map((f) => f.relPath));

  const computedBundleSha = computeRendererBundleSha256(bundleFiles, bundleFormat, bundleEntryRel);
  if (
    !manifest.integrity ||
    typeof manifest.integrity !== 'object' ||
    typeof manifest.integrity.rendererBundleSha256 !== 'string' ||
    manifest.integrity.rendererBundleSha256 !== computedBundleSha
  ) {
    throw new Error(
      `ERR_RENDERER_BUNDLE_SHA256_MISMATCH: manifest=${String(manifest.integrity?.rendererBundleSha256)}, built=${computedBundleSha}`,
    );
  }

  const archivePrefix = `${PLUGIN_ID}-v${version}`;
  const prefixedEntries = files.map((f) => ({
    relPath: `${archivePrefix}/${f.relPath}`,
    data: f.data,
  }));

  const archiveBuffer = createDeterministicTarGz(prefixedEntries);
  const archiveBufferSecond = createDeterministicTarGz(prefixedEntries);
  const archiveSha256 = sha256Buffer(archiveBuffer);
  if (archiveSha256 !== sha256Buffer(archiveBufferSecond)) {
    throw new Error('ERR_NON_DETERMINISTIC_RELEASE_ARCHIVE');
  }
  const checksumContent = `${archiveSha256}  ${archiveName}\n`;

  const archivePath = path.resolve(safeOutDir, archiveName);
  const checksumPath = path.resolve(safeOutDir, checksumName);
  assertWithinRoot(safeOutDir, archivePath);
  assertWithinRoot(safeOutDir, checksumPath);

  const assertSafeOutputFile = async (targetPath) => {
    const existing = await lstatSafe(targetPath);
    if (!existing) return;
    if (existing.isSymbolicLink()) {
      throw new Error(`ERR_SYMLINK_NOT_ALLOWED: ${targetPath}`);
    }
    if (!existing.isFile()) {
      throw new Error(`ERR_OUT_PATH_NOT_FILE: ${targetPath}`);
    }
  };

  // Validate existing output file paths consistently in BOTH --check and write modes
  await assertSafeOutputFile(archivePath);
  await assertSafeOutputFile(checksumPath);

  if (!check) {
    await fs.mkdir(safeOutDir, { recursive: true });
    assertNoSymlinkAncestors(safeOutDir);
    // Re-validate immediately prior to writes (TOCTOU defense)
    await assertSafeOutputFile(archivePath);
    await assertSafeOutputFile(checksumPath);
    await writeFileAtomic(archivePath, archiveBuffer, { mode: 0o644 });
    await writeFileAtomic(checksumPath, checksumContent, { encoding: 'utf8', mode: 0o644 });
  }

  return {
    ok: true,
    check,
    version,
    fileCount: prefixedEntries.length,
    rendererBundleFileCount: bundleFiles.size,
    rendererBundleSha256: computedBundleSha,
    archiveName,
    archivePath,
    archiveBytes: archiveBuffer.length,
    archiveSha256,
    checksumName,
    checksumPath,
    checksumContent,
  };
}

if (isCli) {
  try {
    const opts = parsePackArgs(process.argv.slice(2));
    const res = await packRelease(opts);
    process.stdout.write(`${JSON.stringify(res, null, 2)}\n`);
  } catch (err) {
    process.stderr.write(`[pack-release] failed: ${err?.message || String(err)}\n`);
    process.exit(1);
  }
}
