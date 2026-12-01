#!/usr/bin/env node
/**
 * Deterministic release archive (.tar.gz) & SHA256SUMS.txt packager for Extenra v3.7.0+.
 *
 * Produces:
 *   - `<outDir>/antigravity-statusbar-v<version>.tar.gz`
 *   - `<outDir>/SHA256SUMS.txt`
 *
 * Security & Determinism:
 * - Zero external dependencies (pure Node.js POSIX USTAR + PAX tar.gz encoder).
 * - Fixed mtime=0, uid/gid=0, sorted POSIX paths -> bit-for-bit reproducible across OSes.
 * - Direct `lstat` without `existsSync` precheck; refuses symlinks, UNC/device paths, and escapes.
 * - Embeds freshly built deterministic `runtime/statusbar-renderer.js` directly in the archive.
 *
 * Usage:
 *   node scripts/pack-release.mjs [--out-dir <dir>] [--check]
 */

import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';

import { renderAddonStaticBundle } from '../src/adapters/antigravity/addon/bundle-builder.mjs';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULT_OUT_DIR = path.join(REPO_ROOT, 'dist', 'release');
const PLUGIN_ID = 'antigravity-statusbar';
const SEMVER_RE = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;
const WINDOWS_RESERVED_RE = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i;

const RELEASE_ENTRIES = Object.freeze([
  'addon-manifest.v3.json',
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

function sha256Buffer(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function assertSafeCliPath(rawPath, flagName) {
  if (typeof rawPath !== 'string' || !rawPath.trim()) {
    throw new Error(`${flagName} requires a valid directory path.`);
  }
  const s = rawPath.trim();
  if (
    s.startsWith('-') ||
    s.includes('\0') ||
    /^[\\/]{2}/.test(s) ||
    s.startsWith('\\\\?\\') ||
    s.startsWith('\\\\.\\')
  ) {
    throw new Error(`${flagName} rejected unsafe path.`);
  }
  const segs = s.split(/[\\/]+/).filter(Boolean);
  if (segs.some((seg) => WINDOWS_RESERVED_RE.test(seg))) {
    throw new Error(`${flagName} rejected reserved device name.`);
  }
  return path.resolve(s);
}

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
    }
  }
  return { outDir, check };
}

async function lstatSafe(targetPath) {
  try {
    return await fs.lstat(targetPath);
  } catch (err) {
    if (err && err.code === 'ENOENT') return null;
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

  const names = (await fs.readdir(fullPath)).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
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

function buildTarHeader(nameStr, size, typeFlag = '0') {
  const header = Buffer.alloc(512, 0);
  const nameBytes = Buffer.from(nameStr, 'utf8');
  if (nameBytes.length <= 100) {
    nameBytes.copy(header, 0, 0, nameBytes.length);
  } else {
    nameBytes.copy(header, 0, 0, 100);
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

export function createDeterministicTarGz(entries) {
  const sorted = [...entries].sort((a, b) => (a.relPath < b.relPath ? -1 : a.relPath > b.relPath ? 1 : 0));
  const chunks = [];

  for (const ent of sorted) {
    const data = Buffer.isBuffer(ent.data) ? ent.data : Buffer.from(ent.data || '');
    const entryName = ent.relPath;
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
  return zlib.gzipSync(tarBuf, { level: 9, mtime: 0 });
}

async function readJsonFile(filePath) {
  const raw = await fs.readFile(filePath, 'utf8');
  return JSON.parse(raw);
}

export async function packRelease({ repoRoot = REPO_ROOT, outDir = DEFAULT_OUT_DIR, check = false } = {}) {
  const pkg = await readJsonFile(path.join(repoRoot, 'package.json'));
  const pluginMeta = await readJsonFile(path.join(repoRoot, 'plugin.json'));
  const manifest = await readJsonFile(path.join(repoRoot, 'addon-manifest.v3.json'));

  const version = String(manifest.version || '').trim();
  if (!SEMVER_RE.test(version)) {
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

  const files = [];
  for (const entryRel of RELEASE_ENTRIES) {
    await collectFilesFromEntry(repoRoot, entryRel, files);
  }

  const rendererBundle = String(renderAddonStaticBundle() || '').replace(/\r\n/g, '\n');
  const rendererRel = String(manifest.entry?.rendererScript || 'runtime/statusbar-renderer.js').replaceAll('\\', '/');
  files.push({
    relPath: rendererRel,
    data: Buffer.from(rendererBundle, 'utf8'),
  });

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

  const archiveName = `${PLUGIN_ID}-v${version}.tar.gz`;
  const checksumName =
    (manifest.update && typeof manifest.update.checksumAsset === 'string' && manifest.update.checksumAsset.trim()) ||
    'SHA256SUMS.txt';
  const checksumContent = `${archiveSha256}  ${archiveName}\n`;

  const archivePath = path.join(outDir, archiveName);
  const checksumPath = path.join(outDir, checksumName);

  if (!check) {
    await fs.mkdir(outDir, { recursive: true });
    const existingArchive = await lstatSafe(archivePath);
    if (existingArchive && existingArchive.isSymbolicLink()) {
      throw new Error(`ERR_SYMLINK_NOT_ALLOWED: ${archivePath}`);
    }
    const existingChecksum = await lstatSafe(checksumPath);
    if (existingChecksum && existingChecksum.isSymbolicLink()) {
      throw new Error(`ERR_SYMLINK_NOT_ALLOWED: ${checksumPath}`);
    }
    await fs.writeFile(archivePath, archiveBuffer);
    await fs.writeFile(checksumPath, checksumContent, 'utf8');
  }

  return {
    ok: true,
    check,
    version,
    fileCount: prefixedEntries.length,
    archiveName,
    archivePath,
    archiveBytes: archiveBuffer.length,
    archiveSha256,
    checksumName,
    checksumPath,
    checksumContent,
  };
}

const isCli =
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isCli) {
  const opts = parsePackArgs(process.argv.slice(2));
  const res = await packRelease(opts);
  process.stdout.write(`${JSON.stringify(res, null, 2)}\n`);
}
