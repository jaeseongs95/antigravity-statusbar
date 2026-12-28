import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import zlib from 'node:zlib';

import { packRelease } from '../../scripts/pack-release.mjs';
import {
  acquireDirLock,
  writeFileAtomic,
  writeFileAtomicSync,
} from '../../src/adapters/storage/fs-atomic-lock.mjs';
import { createJsonSettingsStore } from '../../src/adapters/storage/json-settings-store.mjs';
import { veridgerKind } from '@jaeseongs95/veridger-test-adapter/veridger-sdk.js';

veridgerKind('INT');

const execFileAsync = promisify(execFile);
const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const STORE_MODULE_URL = pathToFileURL(
  path.resolve(REPO_ROOT, 'src/adapters/storage/json-settings-store.mjs'),
).href;

async function withTempDir(fn) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'statusbar-store-test-'));
  try {
    await fn(dir);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

test('json-settings-store supports concurrent field-level merges and monotonic timestamps (F10)', async () => {
  await withTempDir(async (dir) => {
    const fixedClock = () => 1_700_000_000_000;
    const store = createJsonSettingsStore({ dataDir: dir, clock: fixedClock });

    await Promise.all([
      store.update({ locale: 'ko' }),
      store.update({ defaultCustomLimit: 256_000 }),
      store.update({ sessionLimit: { sessionId: 'sess-1', limit: 128_000 } }),
      store.update({ sessionLimit: { sessionId: 'sess-2', limit: 384_000 } }),
    ]);

    const finalState = await store.read();
    assert.equal(finalState.locale, 'ko');
    assert.equal(finalState.defaultCustomLimit, 256_000);
    assert.equal(finalState.sessions.get('sess-1')?.limit, 128_000);
    assert.equal(finalState.sessions.get('sess-2')?.limit, 384_000);

    // Same-ms rapid update advances updatedAt monotonically
    const t1 = finalState.sessions.get('sess-1').updatedAt;
    const afterUpdate = await store.update({ sessionLimit: { sessionId: 'sess-1', limit: 512_000 } });
    const t2 = afterUpdate.sessions.get('sess-1').updatedAt;
    assert.ok(t2 > t1, `Expected monotonic timestamp ${t2} > ${t1}`);
  });
});

test('json-settings-store backs up corrupt settings.json inside lock and recovers cleanly', async () => {
  await withTempDir(async (dir) => {
    const store = createJsonSettingsStore({ dataDir: dir });
    await fs.writeFile(store.settingsPath, '{not-valid-json', 'utf8');

    const updated = await store.update({ locale: 'ko' });
    assert.equal(updated.locale, 'ko');

    const files = await fs.readdir(dir);
    assert.ok(files.some((f) => f.startsWith('settings.json.corrupt.')), 'Expected .corrupt.<ts> backup');
  });
});

test('R2-F2: zero-dependency acquireDirLock + writeFileAtomic prevents lost updates across concurrent child processes', async () => {
  await withTempDir(async (dir) => {
    const runWorker = (sessionId, limit, locale) =>
      new Promise((resolve, reject) => {
        const script = `
          import { createJsonSettingsStore } from ${JSON.stringify(STORE_MODULE_URL)};
          const store = createJsonSettingsStore({ dataDir: ${JSON.stringify(dir)} });
          await store.update({ sessionLimit: { sessionId: ${JSON.stringify(sessionId)}, limit: ${limit} } });
          if (${JSON.stringify(Boolean(locale))}) {
            await store.update({ locale: ${JSON.stringify(locale || 'en')} });
          }
        `;
        const child = spawn(process.execPath, ['--input-type=module', '-e', script], {
          stdio: ['ignore', 'pipe', 'pipe'],
        });
        let stderr = '';
        child.stderr.on('data', (c) => {
          stderr += c.toString('utf8');
        });
        child.on('exit', (code) => {
          if (code === 0) resolve();
          else reject(new Error(`Worker ${sessionId} exited ${code}: ${stderr}`));
        });
      });

    await Promise.all([
      runWorker('proc-sess-1', 128_000, 'ko'),
      runWorker('proc-sess-2', 256_000, null),
      runWorker('proc-sess-3', 384_000, null),
    ]);

    const store = createJsonSettingsStore({ dataDir: dir });
    const state = await store.read();
    assert.equal(state.locale, 'ko');
    assert.equal(state.sessions.get('proc-sess-1')?.limit, 128_000);
    assert.equal(state.sessions.get('proc-sess-2')?.limit, 256_000);
    assert.equal(state.sessions.get('proc-sess-3')?.limit, 384_000);
  });
});

test('TC-FS-ATOMIC-01: writeFileAtomic & writeFileAtomicSync enforce symlink refusal, retry transient EPERM/EBUSY, and clean up temp files on error', async () => {
  await withTempDir(async (dir) => {
    const fileA = path.join(dir, 'settings.json');
    await writeFileAtomic(fileA, '{"step":1}\n', { encoding: 'utf8', mode: 0o600, fsync: true });
    assert.equal(await fs.readFile(fileA, 'utf8'), '{"step":1}\n');

    writeFileAtomicSync(fileA, Buffer.from('{"step":2}\n'), { mode: 0o600, fsync: true });
    assert.equal(await fs.readFile(fileA, 'utf8'), '{"step":2}\n');

    // Unsafe UNC path refused
    await assert.rejects(() => writeFileAtomic('\\\\evil\\share\\a.json', '{}'), /ERR_UNSAFE_PATH/);
    assert.throws(() => writeFileAtomicSync('\\\\evil\\share\\a.json', '{}'), /ERR_UNSAFE_PATH/);

    // Symlink/junction ancestor refused without writing outside
    const outsideDir = path.join(dir, 'outside');
    await fs.mkdir(outsideDir, { recursive: true });
    const linkDir = path.join(dir, 'linked-dir');
    await fs.symlink(outsideDir, linkDir, 'junction');
    await assert.rejects(() => writeFileAtomic(path.join(linkDir, 'x.json'), '{}'), /ERR_SYMLINK_FORBIDDEN/);
    assert.throws(() => writeFileAtomicSync(path.join(linkDir, 'x.json'), '{}'), /ERR_SYMLINK_FORBIDDEN/);
    assert.deepEqual(await fs.readdir(outsideDir), []);

    // Transient EPERM on async rename succeeds on retry
    let asyncRenameAttempts = 0;
    const asyncFsOps = {
      lstat: fs.lstat,
      open: fs.open,
      chmod: fs.chmod,
      unlink: fs.unlink,
      rename: async (src, dst) => {
        asyncRenameAttempts += 1;
        if (asyncRenameAttempts === 1) {
          const e = new Error('transient lock');
          e.code = 'EPERM';
          throw e;
        }
        return fs.rename(src, dst);
      },
    };
    await writeFileAtomic(fileA, '{"step":3}\n', { fsync: false, fsOps: asyncFsOps });
    assert.equal(asyncRenameAttempts, 2);
    assert.equal(await fs.readFile(fileA, 'utf8'), '{"step":3}\n');

    // Exhausted rename error cleans up temp file cleanly
    const failAsyncFsOps = {
      lstat: fs.lstat,
      open: fs.open,
      chmod: fs.chmod,
      unlink: fs.unlink,
      rename: async () => {
        const e = new Error('persistent ebusy');
        e.code = 'EBUSY';
        throw e;
      },
    };
    await assert.rejects(
      () => writeFileAtomic(fileA, '{"step":4}\n', { fsync: false, fsOps: failAsyncFsOps }),
      /persistent ebusy/,
    );
    const filesAfterAsyncFail = await fs.readdir(dir);
    assert.equal(filesAfterAsyncFail.some((f) => f.includes('.tmp.')), false);

    // Transient EBUSY on sync rename succeeds on retry, and non-retryable error cleans up temp file
    let syncRenameAttempts = 0;
    const syncFsApi = {
      lstatSync: fsSync.lstatSync,
      openSync: fsSync.openSync,
      writeSync: fsSync.writeSync,
      fsyncSync: fsSync.fsyncSync,
      closeSync: fsSync.closeSync,
      chmodSync: fsSync.chmodSync,
      unlinkSync: fsSync.unlinkSync,
      renameSync: (src, dst) => {
        syncRenameAttempts += 1;
        if (syncRenameAttempts === 1) {
          const e = new Error('busy');
          e.code = 'EBUSY';
          throw e;
        }
        return fsSync.renameSync(src, dst);
      },
    };
    writeFileAtomicSync(fileA, '{"step":5}\n', { fsync: false, fsApi: syncFsApi });
    assert.equal(syncRenameAttempts, 2);
    assert.equal(await fs.readFile(fileA, 'utf8'), '{"step":5}\n');

    const failSyncFsApi = {
      ...syncFsApi,
      writeSync: () => {
        throw new Error('disk full');
      },
    };
    assert.throws(
      () => writeFileAtomicSync(fileA, '{"step":6}\n', { fsApi: failSyncFsApi }),
      /disk full/,
    );
    const filesAfterSyncFail = await fs.readdir(dir);
    assert.equal(filesAfterSyncFail.some((f) => f.includes('.tmp.')), false);

    // Leaf symlink refusal via injected lstat/lstatSync
    const fakeSymStat = { isSymbolicLink: () => true };
    await assert.rejects(
      () => writeFileAtomic(fileA, '{}', { fsOps: { ...fs, lstat: async () => fakeSymStat } }),
      /ERR_SYMLINK_FORBIDDEN/,
    );
    assert.throws(
      () => writeFileAtomicSync(fileA, '{}', { fsApi: { ...fsSync, lstatSync: () => fakeSymStat } }),
      /ERR_SYMLINK_FORBIDDEN/,
    );

    // Mode enforcement (chmod / chmodSync) runs unconditionally via capability detection
    const chmodModes = [];
    await writeFileAtomic(fileA, '{"posix":1}\n', {
      mode: 0o600,
      fsync: false,
      fsOps: {
        ...fs,
        chmod: async (_p, m) => {
          chmodModes.push(m);
        },
      },
    });
    writeFileAtomicSync(fileA, '{"posix":2}\n', {
      mode: 0o600,
      fsync: false,
      fsApi: {
        ...fsSync,
        chmodSync: (_p, m) => {
          chmodModes.push(m);
        },
      },
    });
    assert.deepEqual(chmodModes, [0o600, 0o600]);

    // Permission errors from chmod / chmodSync must propagate (never swallowed)
    const epermErr = Object.assign(new Error('operation not permitted'), { code: 'EPERM' });
    await assert.rejects(
      () =>
        writeFileAtomic(fileA, '{"eperm":1}\n', {
          mode: 0o600,
          fsync: false,
          fsOps: {
            ...fs,
            chmod: async () => {
              throw epermErr;
            },
          },
        }),
      /operation not permitted/,
    );
    assert.throws(
      () =>
        writeFileAtomicSync(fileA, '{"eperm":2}\n', {
          mode: 0o600,
          fsync: false,
          fsApi: {
            ...fsSync,
            chmodSync: () => {
              throw epermErr;
            },
          },
        }),
      /operation not permitted/,
    );
    // Unsupported filesystem errors (ENOSYS) are tolerated
    const enosysErr = Object.assign(new Error('not implemented'), { code: 'ENOSYS' });
    await assert.doesNotReject(() =>
      writeFileAtomic(fileA, '{"enosys":1}\n', {
        mode: 0o600,
        fsync: false,
        fsOps: {
          ...fs,
          chmod: async () => {
            throw enosysErr;
          },
        },
      }),
    );
  });
});

test('TC-FS-LOCK-01: acquireDirLock handles ELOCKED, idempotent release, stale recovery with retries=0, ownership check, and symlink refusal', async () => {
  await withTempDir(async (dir) => {
    const targetDir = path.join(dir, 'store');
    await fs.mkdir(targetDir, { recursive: true });
    const lockPath = `${targetDir}.lock`;

    // 1. Mutual exclusion -> ELOCKED when held, and double release() is idempotent
    const rel1 = await acquireDirLock(targetDir, { staleMs: 5_000, retries: 0 });
    await assert.rejects(
      () => acquireDirLock(targetDir, { staleMs: 5_000, retries: 1, minTimeoutMs: 5, maxTimeoutMs: 10 }),
      (err) => err?.code === 'ELOCKED',
    );
    await rel1();
    await rel1();

    // 2. Stale lock recovery works even when retries=0, and old owner release() does NOT delete stolen lock
    // Disable heartbeat utimes on oldHolderRelease to model a frozen/crashed holder deterministically.
    const oldHolderRelease = await acquireDirLock(targetDir, {
      staleMs: 10_000,
      retries: 0,
      fsOps: {
        ...fs,
        utimes: async () => {},
      },
    });
    const pastSec = (Date.now() - 10_000) / 1000;
    await fs.utimes(lockPath, pastSec, pastSec);

    const newHolderRelease = await acquireDirLock(targetDir, { staleMs: 100, retries: 0 });
    await oldHolderRelease();
    const lockStillOwned = await fs.lstat(lockPath);
    assert.equal(lockStillOwned.isDirectory(), true, 'Stale old holder release must NOT delete new holder lock');
    await newHolderRelease();

    // 3. Symlinked lock path is refused (ERR_SYMLINK_FORBIDDEN)
    const outsideDir = path.join(dir, 'outside-lock-target');
    await fs.mkdir(outsideDir, { recursive: true });
    await fs.symlink(outsideDir, lockPath, 'junction');
    await assert.rejects(
      () => acquireDirLock(targetDir, { staleMs: 100, retries: 0 }),
      /ERR_SYMLINK_FORBIDDEN/,
    );
    await fs.rm(lockPath, { recursive: true, force: true });

    // 4. Non-EEXIST mkdir error propagates cleanly
    await assert.rejects(
      () =>
        acquireDirLock(targetDir, {
          retries: 0,
          fsOps: {
            ...fs,
            mkdir: async () => {
              const e = new Error('permission denied');
              e.code = 'EACCES';
              throw e;
            },
          },
        }),
      /permission denied/,
    );

    // 5. Heartbeat keeps a long-held lock alive past staleMs
    let utimesCount = 0;
    const hbRelease = await acquireDirLock(targetDir, {
      staleMs: 80,
      retries: 0,
      fsOps: {
        ...fs,
        utimes: async (p, a, m) => {
          utimesCount += 1;
          return fs.utimes(p, a, m);
        },
      },
    });
    await new Promise((resolve) => setTimeout(resolve, 110));
    assert.ok(utimesCount >= 1, 'Expected lock heartbeat to refresh mtime via utimes');
    await hbRelease();

    // 6. Write failure on owner file cleans up orphan lock directory and rethrows
    await assert.rejects(
      () =>
        acquireDirLock(targetDir, {
          retries: 0,
          fsOps: {
            ...fs,
            writeFile: async () => {
              throw new Error('owner write failed');
            },
          },
        }),
      /owner write failed/,
    );
    assert.equal(fsSync.existsSync(lockPath), false, 'Orphan lock dir must be cleaned up on owner write failure');

    // 7. Reap race conditions: TOCTOU symlink on lstat, concurrent reaper ENOENT, fresh-lock restore, and release fallbacks
    await assert.rejects(
      () =>
        acquireDirLock(targetDir, {
          retries: 0,
          fsOps: {
            ...fs,
            mkdir: async () => {
              const e = new Error('exists');
              e.code = 'EEXIST';
              throw e;
            },
            lstat: async () => ({ isSymbolicLink: () => true }),
          },
        }),
      /ERR_SYMLINK_FORBIDDEN/,
    );

    // Concurrent reaper already moved lock (rename -> ENOENT) -> returns false and hits ELOCKED with retries=0
    await assert.rejects(
      () =>
        acquireDirLock(targetDir, {
          staleMs: 50,
          retries: 0,
          fsOps: {
            ...fs,
            mkdir: async () => {
              const e = new Error('exists');
              e.code = 'EEXIST';
              throw e;
            },
            lstat: async () => ({ isSymbolicLink: () => false, mtimeMs: 0 }),
            rename: async () => {
              const e = new Error('already reaped');
              e.code = 'ENOENT';
              throw e;
            },
          },
        }),
      (err) => err?.code === 'ELOCKED',
    );

    // Fresh lock swapped in between initial lstat and moved lstat -> restored via rename
    let restoredFreshLock = false;
    await assert.rejects(
      () =>
        acquireDirLock(targetDir, {
          staleMs: 50,
          retries: 0,
          nowFn: () => 10_000,
          fsOps: {
            ...fs,
            mkdir: async () => {
              const e = new Error('exists');
              e.code = 'EEXIST';
              throw e;
            },
            lstat: async (p) => {
              if (p === lockPath) {
                return { isSymbolicLink: () => false, mtimeMs: 0 };
              }
              if (String(p).includes('.stale.')) {
                return { isSymbolicLink: () => false, mtimeMs: 9_995 };
              }
              return fs.lstat(p);
            },
            rename: async (_src, dst) => {
              if (dst === lockPath) restoredFreshLock = true;
            },
          },
        }),
      (err) => err?.code === 'ELOCKED',
    );
    assert.equal(restoredFreshLock, true, 'Fresh lock observed after rename must be restored');

    // Release handles vanished lock/owner cleanly and falls back to unlink+rmdir when rename fails
    const vanishedRel = await acquireDirLock(targetDir, { staleMs: 5_000, retries: 0 });
    await fs.rm(lockPath, { recursive: true, force: true });
    await vanishedRel();

    const missingOwnerRel = await acquireDirLock(targetDir, { staleMs: 5_000, retries: 0 });
    await fs.unlink(path.join(lockPath, 'owner'));
    await missingOwnerRel();
    await fs.rm(lockPath, { recursive: true, force: true });

    const fallbackRel = await acquireDirLock(targetDir, {
      staleMs: 5_000,
      retries: 0,
      fsOps: {
        ...fs,
        rename: async () => {
          const e = new Error('rename blocked');
          e.code = 'EPERM';
          throw e;
        },
      },
    });
    await fallbackRel();
    assert.equal(fsSync.existsSync(lockPath), false, 'Release fallback must remove owner + lock dir when rename fails');
  });
});

function extractPosixTarGzToDir(tarGzBuf, destRoot) {
  const tar = zlib.gunzipSync(tarGzBuf);
  let offset = 0;
  let pendingPaxPath = null;
  while (offset + 512 <= tar.length) {
    const header = tar.subarray(offset, offset + 512);
    offset += 512;
    if (header.every((b) => b === 0)) break;
    const rawName = header.subarray(0, 100).toString('utf8').replace(/\0.*$/, '');
    const sizeOct = header.subarray(124, 136).toString('ascii').replace(/\0.*$/, '').trim();
    const size = Number.parseInt(sizeOct || '0', 8);
    const typeFlag = String.fromCharCode(header[156]);
    const data = tar.subarray(offset, offset + size);
    offset += Math.ceil(size / 512) * 512;
    if (typeFlag === 'x') {
      const m = /\bpath=([^\n]+)\n/.exec(data.toString('utf8'));
      if (m) pendingPaxPath = m[1];
      continue;
    }
    const relPath = pendingPaxPath || rawName;
    pendingPaxPath = null;
    if (typeFlag !== '0' && typeFlag !== '\0') continue;
    const outPath = path.resolve(destRoot, relPath);
    fsSync.mkdirSync(path.dirname(outPath), { recursive: true });
    fsSync.writeFileSync(outPath, data);
  }
}

test('TC-ZERO-DEP-BOOT-01: extracted release archive boots storage, runtime-publisher, and sidecar modules with zero node_modules', async () => {
  await withTempDir(async (dir) => {
    const outDir = path.join(dir, 'release-out');
    const packed = await packRelease({ repoRoot: REPO_ROOT, outDir, check: false });
    const extractDir = path.join(dir, 'extracted');
    extractPosixTarGzToDir(await fs.readFile(packed.archivePath), extractDir);

    const pluginDir = path.join(extractDir, `antigravity-statusbar-v${packed.version}`);
    assert.equal(fsSync.existsSync(path.join(pluginDir, 'node_modules')), false);

    const dataDir = path.join(dir, 'plugin-data');
    const hostDataDir = path.join(dir, 'host-data');
    const probeScript = `
      import { createJsonSettingsStore } from './src/adapters/storage/json-settings-store.mjs';
      import { createSettingsBridgePublisher } from './src/adapters/antigravity/addon/runtime-publisher.mjs';
      import { createSidecarServer } from './src/adapters/antigravity/sidecar-entry.mjs';
      const store = createJsonSettingsStore({ dataDir: ${JSON.stringify(dataDir)} });
      const updated = await store.update({ locale: 'ko', defaultCustomLimit: 256000 });
      const pub = createSettingsBridgePublisher({ hostDataDir: ${JSON.stringify(hostDataDir)} });
      await pub.publish({ baseUrl: 'http://127.0.0.1:18910', instanceId: 'sb-1000-deadbeef' });
      await pub.teardown();
      console.log(JSON.stringify({ ok: true, locale: updated.locale, limit: updated.defaultCustomLimit, hasServerFn: typeof createSidecarServer === 'function' }));
    `;
    const { stdout } = await execFileAsync(process.execPath, ['--input-type=module', '-e', probeScript], {
      cwd: pluginDir,
    });
    const parsed = JSON.parse(stdout.trim());
    assert.deepEqual(parsed, { ok: true, locale: 'ko', limit: 256000, hasServerFn: true });
  });
});

test('TC-STORE-PORT-01: json-settings-store forwards injected clock and fsOps to acquireDirLock, heartbeat, corrupt backup, and writeFileAtomic', async () => {
  await withTempDir(async (dir) => {
    // 1. Injected clock controls stale lock reaping (nowFn: clock) and .corrupt.<ts> backup naming without wall-clock sleep
    const dataDir = path.join(dir, 'clock-port-data');
    await fs.mkdir(dataDir, { recursive: true });
    const lockDir = `${dataDir}.lock`;
    await fs.mkdir(lockDir);
    await fs.writeFile(path.join(lockDir, 'owner'), 'stale-foreign-owner', 'utf8');
    const lockCreatedSec = 1_700_000_000;
    await fs.utimes(lockDir, lockCreatedSec, lockCreatedSec);

    let fakeNow = 1_700_000_001_000; // +1s (< 5,000ms minimum stale threshold)
    const clockStore = createJsonSettingsStore({
      dataDir,
      clock: () => fakeNow,
      staleLockMs: 5_000,
      lockRetries: 1,
    });

    await assert.rejects(
      () => clockStore.update({ locale: 'ko' }),
      (err) => err?.httpStatus === 503 && err?.code === 'STORAGE_LOCK_TIMEOUT',
      'Frozen injected clock within staleMs must NOT reap active lock via global Date.now()',
    );

    // Advance injected clock past staleMs (+20s) without sleeping -> lock is reaped immediately
    fakeNow = 1_700_000_020_000;
    const afterReap = await clockStore.update({ locale: 'ko' });
    assert.equal(afterReap.locale, 'ko');

    // Corrupt settings backup filename uses injected clock timestamp
    await fs.writeFile(clockStore.settingsPath, '{broken-json', 'utf8');
    fakeNow = 1_700_000_099_777;
    await clockStore.update({ locale: 'en' });
    const entries = await fs.readdir(dataDir);
    assert.ok(
      entries.includes('settings.json.corrupt.1700000099777'),
      `Expected corrupt backup timestamp from injected clock, got: ${entries.join(', ')}`,
    );

    // 2. Injected fsOps intercepts ALL lock, heartbeat, ancestor, and atomic-write I/O
    const portDir = path.join(dir, 'fsops-port-data');
    const opsLog = [];
    let heartbeatNow = 1_700_500_000_000;
    const utimesArgs = [];

    const customFsOps = {
      ...fs,
      lstatSync: (p) => {
        opsLog.push(['lstatSync', path.basename(p)]);
        return fsSync.lstatSync(p);
      },
      mkdir: async (p, opts) => {
        opsLog.push(['mkdir', path.basename(p)]);
        return fs.mkdir(p, opts);
      },
      writeFile: async (p, data, opts) => {
        opsLog.push(['writeFile', path.basename(p)]);
        return fs.writeFile(p, data, opts);
      },
      lstat: async (p) => {
        opsLog.push(['lstat', path.basename(p)]);
        return fs.lstat(p);
      },
      realpath: async (p) => {
        opsLog.push(['realpath', path.basename(p)]);
        return fs.realpath(p);
      },
      readFile: async (p, enc) => {
        opsLog.push(['readFile', path.basename(p)]);
        return fs.readFile(p, enc);
      },
      open: async (p, flags, mode) => {
        opsLog.push(['open', path.basename(p)]);
        const realHandle = await fs.open(p, flags, mode);
        return {
          writeFile: async (buf) => {
            opsLog.push(['handle.writeFile', path.basename(p)]);
            return realHandle.writeFile(buf);
          },
          sync: async () => {
            opsLog.push(['handle.sync', path.basename(p)]);
            return realHandle.sync();
          },
          close: async () => {
            opsLog.push(['handle.close', path.basename(p)]);
            return realHandle.close();
          },
        };
      },
      rename: async (src, dest) => {
        opsLog.push(['rename', path.basename(src), path.basename(dest)]);
        return fs.rename(src, dest);
      },
      rm: async (p, opts) => {
        opsLog.push(['rm', path.basename(p)]);
        return fs.rm(p, opts);
      },
      utimes: async (p, atime, mtime) => {
        utimesArgs.push({ base: path.basename(p), atime, mtime });
        return fs.utimes(p, atime, mtime);
      },
    };

    const portStore = createJsonSettingsStore({
      dataDir: portDir,
      clock: () => heartbeatNow,
      fsOps: customFsOps,
    });
    await portStore.update({ defaultCustomLimit: 320_000, locale: 'ko' });

    assert.ok(
      opsLog.some(([op, base]) => op === 'mkdir' && base === 'fsops-port-data.lock'),
      'acquireDirLock must create .lock directory through injected fsOps.mkdir',
    );
    assert.ok(
      opsLog.some(([op, base]) => op === 'writeFile' && base === 'owner'),
      'acquireDirLock must write owner token through injected fsOps.writeFile',
    );
    assert.ok(
      opsLog.some(([op, base]) => op === 'readFile' && base === 'owner'),
      'acquireDirLock release must verify owner token through injected fsOps.readFile',
    );
    assert.ok(
      opsLog.some(([op, base]) => op === 'open' && base.startsWith('.settings.json.tmp.')),
      'writeFileAtomic must open temp file through injected fsOps.open',
    );
    assert.ok(
      opsLog.some(([op]) => op === 'handle.sync'),
      'writeFileAtomic must flush temp file handle obtained from injected fsOps.open',
    );
    assert.ok(
      opsLog.some(
        ([op, src, dest]) =>
          op === 'rename' && src.startsWith('.settings.json.tmp.') && dest === 'settings.json',
      ),
      'writeFileAtomic must atomically rename temp file through injected fsOps.rename',
    );
    assert.ok(
      opsLog.some(([op]) => op === 'lstat'),
      'Ancestor symlink checks must use async fsOps.lstat when provided',
    );
    assert.equal(
      opsLog.some(([op]) => op === 'lstatSync'),
      false,
      'Async storage paths must not fall back to synchronous lstatSync',
    );

    // Also verify createLockReleaser heartbeat uses injected nowFn & fsOps.utimes
    const hbTarget = path.join(dir, 'hb-target');
    await fs.mkdir(hbTarget, { recursive: true });
    const releaseHb = await acquireDirLock(hbTarget, {
      staleMs: 60,
      nowFn: () => heartbeatNow,
      fsOps: customFsOps,
    });
    try {
      await new Promise((resolve) => setTimeout(resolve, 45));
      assert.ok(utimesArgs.length >= 1, 'Lock heartbeat must invoke injected fsOps.utimes');
      assert.equal(utimesArgs[0].atime, heartbeatNow / 1000);
      assert.equal(utimesArgs[0].mtime, heartbeatNow / 1000);
    } finally {
      await releaseHb();
    }

    // 3. writeFileAtomic & writeFileAtomicSync preserve exact bytes for Buffer, Uint8Array, subarray, and string
    const binDir = path.join(dir, 'atomic-bytes');
    await fs.mkdir(binDir, { recursive: true });
    const rawU8 = new Uint8Array([0x41, 0x42, 0x43]); // "ABC" (3 bytes, never CSV "65,66,67")
    const fullU8 = new Uint8Array([0x00, 0x58, 0x59, 0x5a, 0xff]);
    const subU8 = fullU8.subarray(1, 4); // "XYZ" with byteOffset=1, byteLength=3
    const rawBuf = Buffer.from([0xde, 0xad, 0xbe, 0xef]);

    const asyncU8Path = path.join(binDir, 'async-u8.bin');
    const asyncSubPath = path.join(binDir, 'async-sub.bin');
    const asyncBufPath = path.join(binDir, 'async-buf.bin');
    const asyncStrPath = path.join(binDir, 'async-str.txt');
    await writeFileAtomic(asyncU8Path, rawU8);
    await writeFileAtomic(asyncSubPath, subU8);
    await writeFileAtomic(asyncBufPath, rawBuf);
    await writeFileAtomic(asyncStrPath, 'hello-utf8-한글');
    assert.deepEqual(await fs.readFile(asyncU8Path), Buffer.from([0x41, 0x42, 0x43]));
    assert.deepEqual(await fs.readFile(asyncSubPath), Buffer.from([0x58, 0x59, 0x5a]));
    assert.deepEqual(await fs.readFile(asyncBufPath), rawBuf);
    assert.equal(await fs.readFile(asyncStrPath, 'utf8'), 'hello-utf8-한글');

    const syncU8Path = path.join(binDir, 'sync-u8.bin');
    const syncSubPath = path.join(binDir, 'sync-sub.bin');
    const syncBufPath = path.join(binDir, 'sync-buf.bin');
    const syncStrPath = path.join(binDir, 'sync-str.txt');
    writeFileAtomicSync(syncU8Path, rawU8);
    writeFileAtomicSync(syncSubPath, subU8);
    writeFileAtomicSync(syncBufPath, rawBuf);
    writeFileAtomicSync(syncStrPath, 'sync-utf8-한글');
    assert.deepEqual(await fs.readFile(syncU8Path), Buffer.from([0x41, 0x42, 0x43]));
    assert.deepEqual(await fs.readFile(syncSubPath), Buffer.from([0x58, 0x59, 0x5a]));
    assert.deepEqual(await fs.readFile(syncBufPath), rawBuf);
    assert.equal(await fs.readFile(syncStrPath, 'utf8'), 'sync-utf8-한글');
  });
});
