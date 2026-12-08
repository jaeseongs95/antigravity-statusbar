/**
 * Zero-dependency cross-platform atomic file write and directory lock primitives (Node.js >= 24).
 *
 * Replaces external npm packages (`proper-lockfile`, `write-file-atomic`) so Extenra's
 * zero-dependency GitHub Release installer/updater (`DEV_SKIP_TOP_DIRS: ['node_modules']`)
 * can run the Sidecar and storage adapter cleanly with zero `node_modules`.
 *
 * Security & Concurrency Invariants:
 * - Validates target/lock paths via `resolveSafeLocalPath` and `assertNoSymlinkAncestors`.
 * - Direct `lstat` / `lstatSync` (never `existsSync` precheck) refuses symlink targets.
 * - Creates same-directory temp files with `O_CREAT | O_EXCL` (`wx`) and `0o600` mode.
 * - Flushes data to disk (`datasync` / `fsyncSync`) before atomic `rename` with Windows
 *   transient `EPERM` / `EBUSY` / `EACCES` retry backoff.
 * - Cross-process directory lock uses kernel-atomic `mkdir` (non-recursive), unref'd mtime
 *   heartbeat, ownership-checked idempotent `release()`, and rename-to-reap stale recovery.
 */

import crypto from 'node:crypto';
import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';

import {
  assertNoSymlinkAncestors,
  resolveSafeLocalPath,
} from '../antigravity/fs-safety.mjs';

const RETRYABLE_WIN_CODES = new Set(['EPERM', 'EBUSY', 'EACCES']);
const SYNC_SLEEP_BUF = new Int32Array(new SharedArrayBuffer(4));

function sleepAsync(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function sleepSync(ms) {
  if (ms > 0) {
    Atomics.wait(SYNC_SLEEP_BUF, 0, 0, ms);
  }
}

function makeTempPath(targetPath) {
  const dir = path.dirname(targetPath);
  const base = path.basename(targetPath);
  const rand = crypto.randomBytes(8).toString('hex');
  return path.join(dir, `.${base}.tmp.${process.pid}.${rand}`);
}

async function assertLeafNotSymlinkAsync(targetPath, fsOps = fs) {
  let st;
  try {
    st = await fsOps.lstat(targetPath);
  } catch (err) {
    if (err?.code === 'ENOENT') return null;
    throw err;
  }
  if (st.isSymbolicLink()) {
    throw new Error('ERR_SYMLINK_FORBIDDEN');
  }
  return st;
}

function assertLeafNotSymlinkSync(targetPath, fsApi = fsSync) {
  let st;
  try {
    st = fsApi.lstatSync(targetPath);
  } catch (err) {
    if (err?.code === 'ENOENT') return null;
    throw err;
  }
  if (st.isSymbolicLink()) {
    throw new Error('ERR_SYMLINK_FORBIDDEN');
  }
  return st;
}

async function renameWithWindowsRetryAsync(srcPath, destPath, fsOps = fs, maxAttempts = 6) {
  let delayMs = 15;
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    try {
      await fsOps.rename(srcPath, destPath);
      return;
    } catch (err) {
      if (!RETRYABLE_WIN_CODES.has(err?.code) || attempt + 1 >= maxAttempts) {
        throw err;
      }
      await sleepAsync(delayMs);
      delayMs = Math.min(delayMs * 2, 240);
    }
  }
}

function renameWithWindowsRetrySync(srcPath, destPath, fsApi = fsSync, maxAttempts = 6) {
  let delayMs = 10;
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    try {
      fsApi.renameSync(srcPath, destPath);
      return;
    } catch (err) {
      if (!RETRYABLE_WIN_CODES.has(err?.code) || attempt + 1 >= maxAttempts) {
        throw err;
      }
      sleepSync(delayMs);
      delayMs = Math.min(delayMs * 2, 100);
    }
  }
}

function toWriteBuffer(data, encoding) {
  if (Buffer.isBuffer(data)) {
    return data;
  }
  if (ArrayBuffer.isView(data)) {
    return Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  }
  return Buffer.from(String(data), encoding);
}

/**
 * Atomically writes `data` to `targetPath` using a same-directory exclusive temp file,
 * optional fsync/datasync, and Windows-retryable atomic rename.
 *
 * @param {string} targetPath
 * @param {string | Uint8Array} data
 * @param {{ encoding?: BufferEncoding, mode?: number, fsync?: boolean, fsOps?: typeof fs, platform?: string }} [opts={}]
 * @returns {Promise<void>}
 */
export async function writeFileAtomic(
  targetPath,
  data,
  { encoding = 'utf8', mode = 0o600, fsync = true, fsOps = fs, platform = process.platform } = {},
) {
  const resolvedTarget = resolveSafeLocalPath(targetPath, 'ERR_UNSAFE_PATH');
  assertNoSymlinkAncestors(
    resolvedTarget,
    typeof fsOps?.lstatSync === 'function' ? fsOps : undefined,
  );
  await assertLeafNotSymlinkAsync(resolvedTarget, fsOps);

  const tmpPath = makeTempPath(resolvedTarget);
  let handle = null;
  try {
    handle = await fsOps.open(tmpPath, 'wx', mode);
    const buf = toWriteBuffer(data, encoding);
    await handle.writeFile(buf);
    if (fsync) {
      await handle.sync();
    }
    await handle.close();
    handle = null;

    if (platform !== 'win32' && typeof fsOps.chmod === 'function') {
      await fsOps.chmod(tmpPath, mode).catch(() => {});
    }
    await assertLeafNotSymlinkAsync(resolvedTarget, fsOps);
    await renameWithWindowsRetryAsync(tmpPath, resolvedTarget, fsOps);
  } catch (err) {
    if (handle) {
      await handle.close().catch(() => {});
    }
    await fsOps.unlink(tmpPath).catch(() => {});
    throw err;
  }
}

/**
 * Synchronous atomic file write for process exit / signal teardown paths.
 *
 * @param {string} targetPath
 * @param {string | Uint8Array} data
 * @param {{ encoding?: BufferEncoding, mode?: number, fsync?: boolean, fsApi?: typeof fsSync, platform?: string }} [opts={}]
 * @returns {void}
 */
export function writeFileAtomicSync(
  targetPath,
  data,
  { encoding = 'utf8', mode = 0o600, fsync = true, fsApi = fsSync, platform = process.platform } = {},
) {
  const resolvedTarget = resolveSafeLocalPath(targetPath, 'ERR_UNSAFE_PATH');
  assertNoSymlinkAncestors(resolvedTarget, fsApi);
  assertLeafNotSymlinkSync(resolvedTarget, fsApi);

  const tmpPath = makeTempPath(resolvedTarget);
  let fd = null;
  try {
    fd = fsApi.openSync(tmpPath, 'wx', mode);
    const buf = toWriteBuffer(data, encoding);
    let offset = 0;
    while (offset < buf.length) {
      offset += fsApi.writeSync(fd, buf, offset, buf.length - offset);
    }
    if (fsync) {
      fsApi.fsyncSync(fd);
    }
    fsApi.closeSync(fd);
    fd = null;

    if (platform !== 'win32' && typeof fsApi.chmodSync === 'function') {
      try {
        fsApi.chmodSync(tmpPath, mode);
      } catch {
        // Ignore non-fatal chmod error on restricted filesystems
      }
    }
    assertLeafNotSymlinkSync(resolvedTarget, fsApi);
    renameWithWindowsRetrySync(tmpPath, resolvedTarget, fsApi);
  } catch (err) {
    if (fd !== null) {
      try {
        fsApi.closeSync(fd);
      } catch {
        // Ignore close error during failure cleanup
      }
    }
    try {
      fsApi.unlinkSync(tmpPath);
    } catch {
      // Ignore cleanup unlink error
    }
    throw err;
  }
}

async function tryReapStaleLockDir(lockPath, staleMs, nowFn, fsOps) {
  let st;
  try {
    st = await fsOps.lstat(lockPath);
  } catch (err) {
    return err?.code === 'ENOENT';
  }
  if (st.isSymbolicLink()) {
    throw new Error('ERR_SYMLINK_FORBIDDEN');
  }
  if (nowFn() - st.mtimeMs <= staleMs) {
    return false;
  }
  const stalePath = `${lockPath}.stale.${process.pid}.${crypto.randomBytes(6).toString('hex')}`;
  try {
    await fsOps.rename(lockPath, stalePath);
  } catch (err) {
    if (err?.code === 'ENOENT' || RETRYABLE_WIN_CODES.has(err?.code)) {
      return false;
    }
    throw err;
  }
  try {
    const movedStat = await fsOps.lstat(stalePath);
    if (!movedStat.isSymbolicLink() && nowFn() - movedStat.mtimeMs <= staleMs) {
      await fsOps.rename(stalePath, lockPath).catch(() => {});
      return false;
    }
    await fsOps.rm(stalePath, { recursive: true, force: true });
    return true;
  } catch {
    return false;
  }
}

function createLockReleaser(lockPath, ownerToken, staleMs, nowFn, fsOps) {
  let released = false;
  const ownerFile = path.join(lockPath, 'owner');
  const heartbeatIntervalMs = Math.max(25, Math.min(5_000, Math.floor(staleMs / 2)));
  const timer = setInterval(() => {
    if (released) return;
    const nowSec = nowFn() / 1000;
    fsOps.utimes(lockPath, nowSec, nowSec).catch(() => {});
  }, heartbeatIntervalMs);
  if (typeof timer.unref === 'function') {
    timer.unref();
  }

  return async function release() {
    if (released) return;
    released = true;
    clearInterval(timer);
    let st;
    try {
      st = await fsOps.lstat(lockPath);
    } catch (err) {
      if (err?.code === 'ENOENT') return;
      throw err;
    }
    if (st.isSymbolicLink() || !st.isDirectory()) return;
    let currentOwner = '';
    try {
      const ownerStat = await fsOps.lstat(ownerFile);
      if (ownerStat.isSymbolicLink() || !ownerStat.isFile()) return;
      currentOwner = (await fsOps.readFile(ownerFile, 'utf8')).trim();
    } catch (err) {
      if (err?.code === 'ENOENT') return;
      throw err;
    }
    if (currentOwner !== ownerToken) return;
    const relPath = `${lockPath}.rel.${process.pid}.${crypto.randomBytes(6).toString('hex')}`;
    try {
      await fsOps.rename(lockPath, relPath);
      await fsOps.rm(relPath, { recursive: true, force: true });
    } catch (err) {
      if (err?.code !== 'ENOENT') {
        await fsOps.unlink(ownerFile).catch(() => {});
        await fsOps.rmdir(lockPath).catch(() => {});
      }
    }
  };
}

/**
 * Acquires a cross-process atomic directory lock at `${resolvedTarget}.lock` (matching
 * `proper-lockfile` layout) with 128-bit owner fencing, bounded retry backoff, stale
 * recovery, and unref'd heartbeat.
 *
 * Throws an Error with `code = 'ELOCKED'` if retries are exhausted.
 *
 * @param {string} targetPath
 * @param {{
 *   staleMs?: number,
 *   retries?: number,
 *   minTimeoutMs?: number,
 *   maxTimeoutMs?: number,
 *   factor?: number,
 *   nowFn?: () => number,
 *   fsOps?: typeof fs,
 * }} [opts]
 * @returns {Promise<() => Promise<void>>}
 */
export async function acquireDirLock(
  targetPath,
  {
    staleMs = 15_000,
    retries = 25,
    minTimeoutMs = 15,
    maxTimeoutMs = 150,
    factor = 1.4,
    nowFn = () => Date.now(),
    fsOps = fs,
  } = {},
) {
  const resolvedTarget = resolveSafeLocalPath(targetPath, 'ERR_UNSAFE_PATH');
  const lockPath = `${resolvedTarget}.lock`;
  assertNoSymlinkAncestors(
    lockPath,
    typeof fsOps?.lstatSync === 'function' ? fsOps : undefined,
  );

  const effectiveStaleMs = Math.max(50, Number(staleMs) || 15_000);
  const maxRetries = Math.max(0, Math.floor(Number(retries) || 0));

  let attempt = 0;
  let reapCount = 0;
  while (true) {
    try {
      await fsOps.mkdir(lockPath, { mode: 0o700 });
      const ownerToken = crypto.randomBytes(16).toString('hex');
      const ownerFile = path.join(lockPath, 'owner');
      try {
        await fsOps.writeFile(ownerFile, ownerToken, { encoding: 'utf8', mode: 0o600, flag: 'wx' });
      } catch (writeErr) {
        await fsOps.rm(lockPath, { recursive: true, force: true }).catch(() => {});
        throw writeErr;
      }
      return createLockReleaser(lockPath, ownerToken, effectiveStaleMs, nowFn, fsOps);
    } catch (err) {
      if (err?.code !== 'EEXIST') {
        throw err;
      }
      const reaped =
        reapCount < 3 && (await tryReapStaleLockDir(lockPath, effectiveStaleMs, nowFn, fsOps));
      if (reaped) {
        reapCount += 1;
        continue;
      }
      if (attempt >= maxRetries) {
        const lockedErr = new Error(`Lock file is already being held: ${lockPath}`);
        lockedErr.code = 'ELOCKED';
        throw lockedErr;
      }
      const baseDelay = Math.min(maxTimeoutMs, Math.round(minTimeoutMs * Math.pow(factor, attempt)));
      const jitter = crypto.randomInt(0, 10);
      attempt += 1;
      await sleepAsync(baseDelay + jitter);
    }
  }
}
