import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

import { buildStaticRenderer, parseBuildArgs } from '../../scripts/build-renderer.mjs';
import { installPlugin, parseArgs, resolveInstallWorkParent } from '../../scripts/install-plugin.mjs';
import { createDeterministicTarGz, packRelease, parsePackArgs } from '../../scripts/pack-release.mjs';
import { runAddonCli } from '../../scripts/statusbar-addon.mjs';

const execFileAsync = promisify(execFile);
const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const BUILD_SCRIPT = path.join(REPO_ROOT, 'scripts', 'build-renderer.mjs');
const PACK_SCRIPT = path.join(REPO_ROOT, 'scripts', 'pack-release.mjs');
const INSTALL_SCRIPT = path.join(REPO_ROOT, 'scripts', 'install-plugin.mjs');
const ADDON_CLI_SCRIPT = path.join(REPO_ROOT, 'scripts', 'statusbar-addon.mjs');

async function createMinimalInstallRepo(rootDir) {
  await fs.mkdir(rootDir, { recursive: true });
  await fs.writeFile(path.join(rootDir, 'plugin.json'), '{"name":"antigravity-statusbar"}\n', 'utf8');
  await fs.writeFile(path.join(rootDir, 'package.json'), '{"name":"antigravity-statusbar"}\n', 'utf8');
}

test('COV-SCRIPTS-01: scripts/build-renderer.mjs args, check/write modes, and CLI output', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ag-sb-build-'));
  try {
    const outDir = path.join(tmpDir, 'nested', 'renderer');
    assert.deepEqual(parseBuildArgs(['--check', '--out', outDir]), {
      outDir: path.resolve(outDir),
      outPath: path.resolve(outDir),
      manifestPath: null,
      check: true,
    });
    assert.throws(() => parseBuildArgs(['--out']), /requires a valid output directory path/);
    assert.throws(() => parseBuildArgs(['--out', '--check']), /requires a valid output directory path/);
    assert.throws(() => parseBuildArgs(['--out', 'bad\0path']), /requires a valid output directory path/);
    for (const unsafeOut of [
      '\\\\attacker\\share\\renderer',
      '\\/attacker/share/renderer',
      '\\\\?\\C:\\temp\\renderer',
      'C:relative\\renderer',
      'runtime/CON',
    ]) {
      assert.throws(() => parseBuildArgs(['--out', unsafeOut]), /requires a valid output directory path/);
      await assert.rejects(
        () => buildStaticRenderer({ outDir: unsafeOut, check: true }),
        /requires a valid output directory path/,
      );
    }

    // Missing explicit --out directory must fail closed in --check mode
    await assert.rejects(
      () => buildStaticRenderer({ outDir, check: true }),
      /ERR_RENDERER_BUNDLE_MISSING/,
    );

    const writeRes = await buildStaticRenderer({ outDir, check: false });
    assert.equal(writeRes.ok, true);
    assert.equal(writeRes.check, false);
    assert.match(writeRes.sha256, /^[0-9a-f]{64}$/);
    assert.equal(writeRes.fileCount, 12);
    assert.ok(writeRes.bytes > 1000);

    const checkRes = await buildStaticRenderer({ outDir, check: true });
    assert.equal(checkRes.ok, true);
    assert.equal(checkRes.check, true);
    assert.equal(checkRes.fileCount, 12);
    assert.equal(checkRes.sha256, writeRes.sha256);
    assert.equal(checkRes.bytes, writeRes.bytes);
    let sumBytes = 0;
    for (const fileName of writeRes.files) {
      const content = await fs.readFile(path.join(outDir, fileName), 'utf8');
      sumBytes += Buffer.byteLength(content, 'utf8');
    }
    assert.equal(sumBytes, writeRes.bytes);

    // Existing regular file or symlink/junction at outDir must be rejected in BOTH check & write modes
    const fileAsOut = path.join(tmpDir, 'file-as-out');
    await fs.writeFile(fileAsOut, 'not-a-dir', 'utf8');
    for (const checkMode of [true, false]) {
      await assert.rejects(
        () => buildStaticRenderer({ outDir: fileAsOut, check: checkMode }),
        /ERR_OUT_PATH_NOT_DIRECTORY/,
      );
    }
    const symOutTarget = path.join(tmpDir, 'sym-out-target');
    await fs.mkdir(symOutTarget, { recursive: true });
    const symOutPath = path.join(tmpDir, 'sym-out-link');
    await fs.symlink(symOutTarget, symOutPath, process.platform === 'win32' ? 'junction' : 'dir');
    for (const checkMode of [true, false]) {
      await assert.rejects(
        () => buildStaticRenderer({ outDir: symOutPath, check: checkMode }),
        /ERR_SYMLINK_FORBIDDEN/,
      );
    }

    // Exercise CLI entry branch (`if (isCli)`)
    const { stdout } = await execFileAsync(process.execPath, [BUILD_SCRIPT, '--check'], {
      cwd: REPO_ROOT,
    });
    const parsed = JSON.parse(stdout);
    assert.equal(parsed.ok, true);
    assert.equal(parsed.check, true);
    assert.equal(parsed.sha256, checkRes.sha256);

    // Uniform CLI error output & exit code 1
    await assert.rejects(
      () => execFileAsync(process.execPath, [BUILD_SCRIPT, '--out', '--bad'], { cwd: REPO_ROOT }),
      (err) => err.code === 1 && /\[build-renderer\] failed:/.test(err.stderr || ''),
    );
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test('COV-SCRIPTS-02: scripts/install-plugin.mjs parseArgs, resolveInstallWorkParent, symlink guards, retries, and CLI', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ag-sb-install-'));
  const prevPluginsDir = process.env.ANTIGRAVITY_PLUGINS_DIR;
  try {
    // 1. parseArgs flags, env default, and rejection cases
    process.env.ANTIGRAVITY_PLUGINS_DIR = path.join(tmpDir, 'custom-plugins');
    const envParsed = parseArgs(['--dry-run']);
    assert.equal(envParsed.dryRun, true);
    assert.equal(envParsed.destDir, path.resolve(tmpDir, 'custom-plugins', 'antigravity-statusbar'));

    delete process.env.ANTIGRAVITY_PLUGINS_DIR;
    const defaultParsed = parseArgs([]);
    assert.equal(defaultParsed.dryRun, false);
    assert.ok(defaultParsed.destDir.endsWith(path.join('.gemini', 'config', 'plugins', 'antigravity-statusbar')));

    const targetParsed = parseArgs(['--target', path.join(tmpDir, 't1'), '--dry-run']);
    assert.equal(targetParsed.dryRun, true);
    assert.equal(targetParsed.destDir, path.resolve(tmpDir, 't1'));

    assert.throws(() => parseArgs(['--target']), /valid destination directory/);
    assert.throws(() => parseArgs(['--target', '--dry-run']), /valid destination directory/);
    assert.throws(() => parseArgs(['--target', 'bad\0dir']), /valid destination directory/);
    for (const unsafeDir of [
      '\\\\attacker\\share\\plugins',
      '\\/attacker/share/plugins',
      '\\\\?\\C:\\temp\\plugins',
      'C:relative\\plugins',
      'plugins/NUL',
    ]) {
      assert.throws(() => parseArgs(['--target', unsafeDir]), /valid destination directory/);
      process.env.ANTIGRAVITY_PLUGINS_DIR = unsafeDir;
      assert.throws(() => parseArgs(['--dry-run']), /ANTIGRAVITY_PLUGINS_DIR must be a valid local directory path/);
      delete process.env.ANTIGRAVITY_PLUGINS_DIR;
      await assert.rejects(
        () => installPlugin({ repoRoot: REPO_ROOT, destDir: unsafeDir, dryRun: true }),
        /installPlugin requires valid safe local directory paths/,
      );
      await assert.rejects(
        () => installPlugin({ repoRoot: unsafeDir, destDir: path.join(tmpDir, 'ok-dest'), dryRun: true }),
        /installPlugin requires valid safe local directory paths/,
      );
    }

    // 2. resolveInstallWorkParent branches: stat fail, access fail, cross-dev fallback, win32 different root
    const parentDir = path.join(tmpDir, 'root', 'plugins');
    await fs.mkdir(parentDir, { recursive: true });
    const fakeTmp = path.join(tmpDir, 'other-tmp');
    await fs.mkdir(fakeTmp, { recursive: true });

    const onParentStatFail = await resolveInstallWorkParent(parentDir, {
      tmpDir: fakeTmp,
      statFn: async () => {
        throw new Error('ENOENT');
      },
    });
    assert.equal(onParentStatFail, path.resolve(fakeTmp));

    const onTmpAccessFail = await resolveInstallWorkParent(parentDir, {
      tmpDir: fakeTmp,
      statFn: async () => ({ dev: 7 }),
      accessFn: async (p) => {
        if (path.resolve(p) === path.resolve(fakeTmp)) throw new Error('EACCES');
      },
    });
    assert.equal(onTmpAccessFail, path.dirname(path.resolve(parentDir)));

    const onAllAccessFail = await resolveInstallWorkParent(parentDir, {
      tmpDir: fakeTmp,
      statFn: async () => ({ dev: 7 }),
      accessFn: async () => {
        throw new Error('EACCES');
      },
    });
    assert.equal(onAllAccessFail, path.resolve(fakeTmp));

    // Cross-drive Windows fallback verified unconditionally via drive-letter syntax detection
    const winDiffDrive = await resolveInstallWorkParent('C:\\Users\\test\\plugins', {
      tmpDir: 'D:\\tmp-alt',
      statFn: async () => ({ dev: 7 }),
      accessFn: async () => {},
    });
    assert.equal(winDiffDrive, 'C:\\Users\\test');

    // 3. installPlugin dryRun & zero-node_modules real install succeeds cleanly
    const emptyRepo = path.join(tmpDir, 'empty-repo');
    await fs.mkdir(emptyRepo, { recursive: true });
    await fs.writeFile(path.join(emptyRepo, 'plugin.json'), '{}', 'utf8');
    const dryRes = await installPlugin({
      repoRoot: emptyRepo,
      destDir: path.join(tmpDir, 'dest-dry'),
      dryRun: true,
    });
    assert.equal(dryRes.installed, false);
    assert.equal(dryRes.dryRun, true);
    assert.deepEqual(dryRes.entries, ['plugin.json']);

    const zeroDepInstall = await installPlugin({
      repoRoot: emptyRepo,
      destDir: path.join(tmpDir, 'dest-zero-dep'),
    });
    assert.equal(zeroDepInstall.installed, true);
    assert.equal(zeroDepInstall.entries.includes('node_modules'), false);

    // 4. Minimal valid repo for symlink / non-dir data / retry / non-fallback rename tests
    const miniRepo = path.join(tmpDir, 'mini-repo');
    await createMinimalInstallRepo(miniRepo);

    // 4a. Existing data path is a file (not directory) -> rejected
    const badDataDest = path.join(tmpDir, 'dest-file-data');
    await fs.mkdir(badDataDest, { recursive: true });
    await fs.writeFile(path.join(badDataDest, 'data'), 'not-a-dir', 'utf8');
    await assert.rejects(
      () => installPlugin({ repoRoot: miniRepo, destDir: badDataDest }),
      /not a directory/,
    );

    // 4b. Symlinked destination & symlinked data/ -> rejected (junction works without admin on Windows)
    const linkType = process.platform === 'win32' ? 'junction' : 'dir';
    const realTarget = path.join(tmpDir, 'real-target');
    await fs.mkdir(realTarget, { recursive: true });

    const symlinkDest = path.join(tmpDir, 'dest-symlink');
    await fs.symlink(realTarget, symlinkDest, linkType);
    await assert.rejects(
      () => installPlugin({ repoRoot: miniRepo, destDir: symlinkDest }),
      /Refusing to install over symlink destination/,
    );

    const symlinkDataDest = path.join(tmpDir, 'dest-symlink-data');
    await fs.mkdir(symlinkDataDest, { recursive: true });
    await fs.symlink(realTarget, path.join(symlinkDataDest, 'data'), linkType);
    await assert.rejects(
      () => installPlugin({ repoRoot: miniRepo, destDir: symlinkDataDest }),
      /Refusing to follow symlinked plugin data directory/,
    );

    // 4c. Retryable EPERM on first rename succeeds on second attempt
    const retryDest = path.join(tmpDir, 'dest-retry');
    let renameCalls = 0;
    const retryRes = await installPlugin({
      repoRoot: miniRepo,
      destDir: retryDest,
      renameFn: async (src, dst) => {
        renameCalls += 1;
        if (renameCalls === 1) {
          const err = new Error('transient lock');
          err.code = 'EPERM';
          throw err;
        }
        return fs.rename(src, dst);
      },
      renameMaxTotalMs: 500,
    });
    assert.equal(retryRes.installed, true);
    assert.equal(retryRes.mode, 'atomic-rename');
    assert.equal(renameCalls, 2);

    // 4d. Non-fallback rename error (EINVAL) restores backup and rethrows
    const existingDest = path.join(tmpDir, 'dest-einval');
    await fs.mkdir(path.join(existingDest, 'data'), { recursive: true });
    await fs.writeFile(path.join(existingDest, 'data', 'settings.json'), '{"keep":true}', 'utf8');
    let einvalStep = 0;
    await assert.rejects(
      () =>
        installPlugin({
          repoRoot: miniRepo,
          destDir: existingDest,
          renameFn: async (src, dst) => {
            einvalStep += 1;
            if (einvalStep === 2) {
              const err = new Error('invalid swap');
              err.code = 'EINVAL';
              throw err;
            }
            return fs.rename(src, dst);
          },
          renameMaxTotalMs: 100,
        }),
      /invalid swap/,
    );
    const restored = await fs.readFile(path.join(existingDest, 'data', 'settings.json'), 'utf8');
    assert.equal(restored, '{"keep":true}');

    // 4e. Symlink/junction inside source repo -> rejected in BOTH dryRun and actual install
    const symSrcRepo = path.join(tmpDir, 'sym-src-repo');
    await createMinimalInstallRepo(symSrcRepo);
    await fs.symlink(realTarget, path.join(symSrcRepo, 'src'), linkType);
    await assert.rejects(
      () => installPlugin({ repoRoot: symSrcRepo, destDir: path.join(tmpDir, 'dest-sym-src-dry'), dryRun: true }),
      /Refusing to copy symlink/,
    );
    await assert.rejects(
      () => installPlugin({ repoRoot: symSrcRepo, destDir: path.join(tmpDir, 'dest-sym-src') }),
      /Refusing to copy symlink/,
    );

    // 4f. Dangling symlink / Windows NTFS junction inside INCLUDE_ENTRIES -> lstat rejects in BOTH dryRun and real install
    const danglingRepo = path.join(tmpDir, 'dangling-src-repo');
    await createMinimalInstallRepo(danglingRepo);
    const danglingTarget = path.join(tmpDir, 'dangling-target-dir');
    if (process.platform === 'win32') {
      await fs.mkdir(danglingTarget, { recursive: true });
      await fs.symlink(danglingTarget, path.join(danglingRepo, 'src'), 'junction');
      await fs.rm(danglingTarget, { recursive: true, force: true });
    } else {
      await fs.symlink(danglingTarget, path.join(danglingRepo, 'src'), 'dir');
    }
    const danglingStat = await fs.lstat(path.join(danglingRepo, 'src'));
    assert.equal(danglingStat.isSymbolicLink(), true, 'Fixture src must be a real dangling symlink/junction');
    await assert.rejects(
      () => installPlugin({ repoRoot: danglingRepo, destDir: path.join(tmpDir, 'dest-dangling-dry'), dryRun: true }),
      /Refusing to copy symlink/,
    );
    await assert.rejects(
      () => installPlugin({ repoRoot: danglingRepo, destDir: path.join(tmpDir, 'dest-dangling-real'), dryRun: false }),
      /Refusing to copy symlink/,
    );

    // 4g. Non-ENOENT lstat errors (EACCES / ELOOP) during INCLUDE_ENTRIES discovery must NOT be swallowed
    for (const errCode of ['EACCES', 'ELOOP']) {
      await assert.rejects(
        () =>
          installPlugin({
            repoRoot: miniRepo,
            destDir: path.join(tmpDir, `dest-lstat-${errCode}`),
            dryRun: true,
            lstatFn: async (p) => {
              if (path.basename(p) === 'src') {
                const err = new Error(`simulated ${errCode}`);
                err.code = errCode;
                throw err;
              }
              return fs.lstat(p);
            },
          }),
        new RegExp(`simulated ${errCode}`),
      );
    }

    // 4h. Nested symlinks / Windows NTFS junctions (valid & dangling) and nested non-ENOENT errors inside INCLUDE_ENTRIES
    //     directories must be rejected identically in BOTH dryRun: true and dryRun: false
    const nestedJuncRepo = path.join(tmpDir, 'nested-junc-repo');
    await createMinimalInstallRepo(nestedJuncRepo);
    await fs.mkdir(path.join(nestedJuncRepo, 'src', 'deep'), { recursive: true });
    await fs.symlink(realTarget, path.join(nestedJuncRepo, 'src', 'deep', 'nested-junc'), linkType);
    await assert.rejects(
      () => installPlugin({ repoRoot: nestedJuncRepo, destDir: path.join(tmpDir, 'dest-nested-dry'), dryRun: true }),
      /Refusing to copy symlink/,
      'dryRun: true must reject nested symlink/junction inside src/',
    );
    await assert.rejects(
      () => installPlugin({ repoRoot: nestedJuncRepo, destDir: path.join(tmpDir, 'dest-nested-real'), dryRun: false }),
      /Refusing to copy symlink/,
      'dryRun: false must reject nested symlink/junction inside src/',
    );

    const nestedDanglingRepo = path.join(tmpDir, 'nested-dangling-repo');
    await createMinimalInstallRepo(nestedDanglingRepo);
    await fs.mkdir(path.join(nestedDanglingRepo, 'scripts'), { recursive: true });
    const nestedDanglingTarget = path.join(tmpDir, 'nested-dangling-target');
    if (process.platform === 'win32') {
      await fs.mkdir(nestedDanglingTarget, { recursive: true });
      await fs.symlink(nestedDanglingTarget, path.join(nestedDanglingRepo, 'scripts', 'broken-junc'), 'junction');
      await fs.rm(nestedDanglingTarget, { recursive: true, force: true });
    } else {
      await fs.symlink(nestedDanglingTarget, path.join(nestedDanglingRepo, 'scripts', 'broken-junc'), 'dir');
    }
    assert.equal((await fs.lstat(path.join(nestedDanglingRepo, 'scripts', 'broken-junc'))).isSymbolicLink(), true);
    await assert.rejects(
      () => installPlugin({ repoRoot: nestedDanglingRepo, destDir: path.join(tmpDir, 'dest-ndang-dry'), dryRun: true }),
      /Refusing to copy symlink/,
      'dryRun: true must reject dangling nested symlink/junction inside scripts/',
    );

    await assert.rejects(
      () =>
        installPlugin({
          repoRoot: nestedJuncRepo,
          destDir: path.join(tmpDir, 'dest-nested-eacces'),
          dryRun: true,
          lstatFn: async (p) => {
            if (path.basename(p) === 'deep') {
              const err = new Error('simulated nested EACCES');
              err.code = 'EACCES';
              throw err;
            }
            return fs.lstat(p);
          },
        }),
      /simulated nested EACCES/,
    );

    // Depth cap guard against cyclic or excessively deep virtual trees
    const deepMockRepo = path.join(tmpDir, 'deep-mock-repo');
    await createMinimalInstallRepo(deepMockRepo);
    await fs.mkdir(path.join(deepMockRepo, 'src'), { recursive: true });
    await assert.rejects(
      () =>
        installPlugin({
          repoRoot: deepMockRepo,
          destDir: path.join(tmpDir, 'dest-deep-cap'),
          dryRun: true,
          lstatFn: async (p) => {
            if (p.includes(`${path.sep}src${path.sep}`)) {
              return { isSymbolicLink: () => false, isDirectory: () => true };
            }
            return fs.lstat(p);
          },
          readdirFn: async (p) => (p.includes(`${path.sep}src`) ? ['loop'] : fs.readdir(p)),
        }),
      /ERR_SOURCE_TREE_TOO_DEEP/,
    );

    // 4i. Existing destDir/data symlink/NTFS junction (top-level, nested, dangling),
    //     non-directory, and non-ENOENT error parity across dryRun: true and dryRun: false
    const okSourceRepo = path.join(tmpDir, 'ok-src-for-data-checks');
    await createMinimalInstallRepo(okSourceRepo);
    const externalDataTarget = path.join(tmpDir, 'external-data-target');
    await fs.mkdir(externalDataTarget, { recursive: true });
    await fs.writeFile(path.join(externalDataTarget, 'secret.json'), '{"secret":true}\n', 'utf8');
    const juncType = process.platform === 'win32' ? 'junction' : 'dir';

    // 4i-1. Top-level destDir/data is an NTFS junction / symlink
    const destDataJunc = path.join(tmpDir, 'dest-data-junc');
    await fs.mkdir(destDataJunc, { recursive: true });
    await fs.symlink(externalDataTarget, path.join(destDataJunc, 'data'), juncType);
    for (const dryRunMode of [true, false]) {
      await assert.rejects(
        () => installPlugin({ repoRoot: okSourceRepo, destDir: destDataJunc, dryRun: dryRunMode }),
        /Refusing to follow symlinked plugin data directory/,
        `dryRun=${dryRunMode} must reject top-level destDir/data symlink/junction`,
      );
    }

    // 4i-2. Nested junction inside destDir/data/sub/escape-link (live and dangling)
    const destDataNestedJunc = path.join(tmpDir, 'dest-data-nested-junc');
    await fs.mkdir(path.join(destDataNestedJunc, 'data', 'sub'), { recursive: true });
    await fs.symlink(externalDataTarget, path.join(destDataNestedJunc, 'data', 'sub', 'escape-link'), juncType);
    for (const dryRunMode of [true, false]) {
      await assert.rejects(
        () => installPlugin({ repoRoot: okSourceRepo, destDir: destDataNestedJunc, dryRun: dryRunMode }),
        /Refusing to copy symlink/,
        `dryRun=${dryRunMode} must reject nested symlink/junction inside destDir/data`,
      );
    }
    const danglingDataTarget = path.join(tmpDir, 'removed-data-target');
    await fs.mkdir(danglingDataTarget, { recursive: true });
    const destDataDangling = path.join(tmpDir, 'dest-data-dangling-junc');
    await fs.mkdir(path.join(destDataDangling, 'data'), { recursive: true });
    await fs.symlink(danglingDataTarget, path.join(destDataDangling, 'data', 'dangling-link'), juncType);
    await fs.rm(danglingDataTarget, { recursive: true, force: true });
    for (const dryRunMode of [true, false]) {
      await assert.rejects(
        () => installPlugin({ repoRoot: okSourceRepo, destDir: destDataDangling, dryRun: dryRunMode }),
        /Refusing to copy symlink/,
        `dryRun=${dryRunMode} must reject dangling symlink/junction inside destDir/data`,
      );
    }

    // 4i-3. destDir/data is a regular file (non-directory)
    const destDataFile = path.join(tmpDir, 'dest-data-file');
    await fs.mkdir(destDataFile, { recursive: true });
    await fs.writeFile(path.join(destDataFile, 'data'), 'not-a-dir', 'utf8');
    for (const dryRunMode of [true, false]) {
      await assert.rejects(
        () => installPlugin({ repoRoot: okSourceRepo, destDir: destDataFile, dryRun: dryRunMode }),
        /Existing plugin data path is not a directory/,
        `dryRun=${dryRunMode} must reject non-directory destDir/data`,
      );
    }

    // 4i-4. Non-ENOENT filesystem error on destDir/data propagates identically in dryRun & full install
    const destDataEacces = path.join(tmpDir, 'dest-data-eacces');
    await fs.mkdir(path.join(destDataEacces, 'data'), { recursive: true });
    for (const dryRunMode of [true, false]) {
      await assert.rejects(
        () =>
          installPlugin({
            repoRoot: okSourceRepo,
            destDir: destDataEacces,
            dryRun: dryRunMode,
            lstatFn: async (p) => {
              if (path.resolve(p) === path.resolve(path.join(destDataEacces, 'data'))) {
                const err = new Error('simulated data dir EACCES');
                err.code = 'EACCES';
                throw err;
              }
              return fs.lstat(p);
            },
          }),
        /simulated data dir EACCES/,
        `dryRun=${dryRunMode} must propagate non-ENOENT errors on destDir/data`,
      );
    }

    // 4i-5. Safe existing destDir/data passes dryRun cleanly
    const destDataSafe = path.join(tmpDir, 'dest-data-safe');
    await fs.mkdir(path.join(destDataSafe, 'data'), { recursive: true });
    await fs.writeFile(path.join(destDataSafe, 'data', 'settings.json'), '{"locale":"ko"}\n', 'utf8');
    const safeDryRes = await installPlugin({ repoRoot: okSourceRepo, destDir: destDataSafe, dryRun: true });
    assert.equal(safeDryRes.dryRun, true);
    assert.equal(safeDryRes.installed, false);

    // 4i-6. Non-directory, missing, or manifest-less repoRoot must fail closed across dryRun: true & false
    const fileAsRepoRoot = path.join(tmpDir, 'repo-is-regular-file');
    await fs.writeFile(fileAsRepoRoot, 'not-a-repo-dir', 'utf8');
    const missingRepoRoot = path.join(tmpDir, 'repo-does-not-exist');
    const manifestLessRepo = path.join(tmpDir, 'repo-missing-manifest');
    await fs.mkdir(manifestLessRepo, { recursive: true });
    const protectedDest = path.join(tmpDir, 'protected-existing-install');
    await fs.mkdir(protectedDest, { recursive: true });
    await fs.writeFile(path.join(protectedDest, 'plugin.json'), '{"version":"keep"}\n', 'utf8');
    for (const dryRunMode of [true, false]) {
      await assert.rejects(
        () => installPlugin({ repoRoot: fileAsRepoRoot, destDir: protectedDest, dryRun: dryRunMode }),
        /Refusing to install from non-directory source/,
      );
      await assert.rejects(
        () => installPlugin({ repoRoot: missingRepoRoot, destDir: protectedDest, dryRun: dryRunMode }),
        /Source repository directory not found/,
      );
      await assert.rejects(
        () => installPlugin({ repoRoot: manifestLessRepo, destDir: protectedDest, dryRun: dryRunMode }),
        /Source repository is missing plugin manifest/,
      );
    }
    assert.equal(
      await fs.readFile(path.join(protectedDest, 'plugin.json'), 'utf8'),
      '{"version":"keep"}\n',
      'Rejected invalid repoRoot must leave existing installation untouched',
    );

    // 4j. Existing regular file at destDir (or parent/ancestor) must fail closed across
    //     dryRun, atomic-rename, in-place-fallback, and TOCTOU swaps with zero byte loss
    const regularDestFile = path.join(tmpDir, 'existing-regular-dest-file');
    const sentinelBytes = 'PRESERVED_USER_FILE_BYTES_V402_DO_NOT_DELETE\n';
    await fs.writeFile(regularDestFile, sentinelBytes, 'utf8');

    // 4j-1. dryRun: true refuses regular-file destDir and preserves bytes
    await assert.rejects(
      () => installPlugin({ repoRoot: okSourceRepo, destDir: regularDestFile, dryRun: true }),
      /Refusing to install over non-directory destination/,
    );
    assert.equal(await fs.readFile(regularDestFile, 'utf8'), sentinelBytes);

    // 4j-2. atomic-rename path refuses regular-file destDir and preserves bytes
    await assert.rejects(
      () => installPlugin({ repoRoot: okSourceRepo, destDir: regularDestFile, dryRun: false }),
      /Refusing to install over non-directory destination/,
    );
    assert.equal(await fs.readFile(regularDestFile, 'utf8'), sentinelBytes);

    // 4j-3. in-place-fallback (EXDEV) path refuses regular-file destDir and preserves bytes
    await assert.rejects(
      () =>
        installPlugin({
          repoRoot: okSourceRepo,
          destDir: regularDestFile,
          dryRun: false,
          renameFn: async () => {
            const err = new Error('cross-device link');
            err.code = 'EXDEV';
            throw err;
          },
        }),
      /Refusing to install over non-directory destination/,
    );
    assert.equal(await fs.readFile(regularDestFile, 'utf8'), sentinelBytes);

    // 4j-4. TOCTOU before atomic-rename swap: destDir replaced by regular file after initial pre-check
    const toctouAtomicDest = path.join(tmpDir, 'toctou-atomic-regular-file');
    let plantedToctouFile = false;
    await assert.rejects(
      () =>
        installPlugin({
          repoRoot: okSourceRepo,
          destDir: toctouAtomicDest,
          dryRun: false,
          accessFn: async (p, mode) => {
            await fs.access(p, mode);
            if (!plantedToctouFile) {
              plantedToctouFile = true;
              await fs.writeFile(toctouAtomicDest, sentinelBytes, 'utf8');
            }
          },
        }),
      /Refusing to install over non-directory destination/,
    );
    assert.equal(plantedToctouFile, true);
    assert.equal(
      await fs.readFile(toctouAtomicDest, 'utf8'),
      sentinelBytes,
      'TOCTOU pre-swap guard must keep regular file intact instead of moving to backup and deleting',
    );

    // 4j-5. TOCTOU before in-place-fallback: destDir swapped to regular file right as rename fails with EXDEV
    const toctouFallbackDest = path.join(tmpDir, 'toctou-fallback-regular-file');
    await fs.mkdir(toctouFallbackDest, { recursive: true });
    await assert.rejects(
      () =>
        installPlugin({
          repoRoot: okSourceRepo,
          destDir: toctouFallbackDest,
          dryRun: false,
          renameFn: async () => {
            await fs.rm(toctouFallbackDest, { recursive: true, force: true });
            await fs.writeFile(toctouFallbackDest, sentinelBytes, 'utf8');
            const err = new Error('cross-device link');
            err.code = 'EXDEV';
            throw err;
          },
        }),
      /Refusing to install over non-directory destination/,
    );
    assert.equal(await fs.readFile(toctouFallbackDest, 'utf8'), sentinelBytes);

    // 4j-6. Regular file as parentDir or intermediate ancestor -> rejected in both dryRun and full install
    for (const badNestedDest of [
      path.join(regularDestFile, 'plugin'),
      path.join(regularDestFile, 'deep', 'plugin'),
    ]) {
      for (const dryRunMode of [true, false]) {
        await assert.rejects(
          () => installPlugin({ repoRoot: okSourceRepo, destDir: badNestedDest, dryRun: dryRunMode }),
          /Refusing to install into non-directory parent|ERR_NOT_A_DIRECTORY|ENOTDIR/,
        );
      }
    }
    assert.equal(await fs.readFile(regularDestFile, 'utf8'), sentinelBytes);

    // 4j-7. in-place-fallback rejects non-file renderer entry (directory at runtime/renderer/index.js)
    const dirRendererDest = path.join(tmpDir, 'dest-dir-renderer-fallback');
    await fs.mkdir(path.join(dirRendererDest, 'runtime', 'renderer', 'index.js'), { recursive: true });
    await assert.rejects(
      () =>
        installPlugin({
          repoRoot: okSourceRepo,
          destDir: dirRendererDest,
          dryRun: false,
          renameFn: async () => {
            const err = new Error('cross-device link');
            err.code = 'EXDEV';
            throw err;
          },
        }),
      /Refusing to overwrite non-file renderer/,
    );

    // 5. CLI entry success (`--dry-run`) and error exit (`--target --bad`)
    const { stdout: cliOut } = await execFileAsync(
      process.execPath,
      [INSTALL_SCRIPT, '--dry-run', '--target', path.join(tmpDir, 'cli-dry')],
      { cwd: REPO_ROOT },
    );
    const cliParsed = JSON.parse(cliOut);
    assert.equal(cliParsed.dryRun, true);
    assert.equal(cliParsed.installed, false);

    await assert.rejects(
      () => execFileAsync(process.execPath, [INSTALL_SCRIPT, '--target', '--bad'], { cwd: REPO_ROOT }),
      (err) => err.code === 1,
    );
  } finally {
    if (prevPluginsDir === undefined) {
      delete process.env.ANTIGRAVITY_PLUGINS_DIR;
    } else {
      process.env.ANTIGRAVITY_PLUGINS_DIR = prevPluginsDir;
    }
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test('COV-SCRIPTS-03: scripts/statusbar-addon.mjs CLI flags, env data-dir, actions, errors, and main entry', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ag-sb-cli-'));
  const prevEnvDir = process.env.ANTIGRAVITY_PLUGIN_DATA_DIR;
  try {
    const dataDir = path.join(tmpDir, 'data');

    // Error paths: invalid / forbidden / unknown / missing-value flags
    await assert.rejects(() => runAddonCli(['list', '--']), /Invalid flag/);
    await assert.rejects(() => runAddonCli(['list', '--__proto__', 'x']), /Invalid flag/);
    await assert.rejects(() => runAddonCli(['list', '--bogus', '1']), /Unknown flag/);
    await assert.rejects(() => runAddonCli(['list', '--data-dir']), /requires a valid value/);
    await assert.rejects(() => runAddonCli(['list', '--data-dir', '--id']), /requires a valid value/);
    await assert.rejects(() => runAddonCli(['list', '--data-dir', '   ']), /non-empty directory path/);

    // Env ANTIGRAVITY_PLUGIN_DATA_DIR valid + null byte rejection
    process.env.ANTIGRAVITY_PLUGIN_DATA_DIR = dataDir;
    const envList = await runAddonCli(['list']);
    assert.equal(envList.ok, true);
    assert.equal(envList.dataDir, path.resolve(dataDir));
    await assert.rejects(
      () => runAddonCli(['list'], { env: { ANTIGRAVITY_PLUGIN_DATA_DIR: 'bad\0dir' } }),
      /cannot contain null bytes/,
    );
    for (const unsafeDir of [
      '\\\\attacker\\share\\data',
      '\\/attacker/share/data',
      '\\\\?\\C:\\temp\\data',
      'C:relative\\data',
      'data/CON',
    ]) {
      await assert.rejects(
        () => runAddonCli(['list', '--data-dir', unsafeDir]),
        /Flag --data-dir requires a valid safe local directory path/,
      );
      await assert.rejects(
        () => runAddonCli(['list'], { env: { ANTIGRAVITY_PLUGIN_DATA_DIR: unsafeDir } }),
        /ANTIGRAVITY_PLUGIN_DATA_DIR must be a valid safe local directory path/,
      );
    }

    // add with full flags (`--slot left`, `--order`, `--description`, `--source`, `--enabled 1`)
    const added = await runAddonCli([
      'add',
      '--id',
      'plan',
      '--label',
      'Plan',
      '--command',
      '/plan',
      '--description',
      'Run planner',
      '--slot',
      'left',
      '--order',
      '25',
      '--enabled',
      '1',
      '--source',
      'user',
    ]);
    assert.equal(added.ok, true);
    assert.equal(added.addon.slot, 'left');
    assert.equal(added.addon.order, 25);
    assert.equal(added.addon.enabled, true);

    // toggle error cases (missing --enabled, invalid --enabled) and valid false/0 + runtime
    await assert.rejects(() => runAddonCli(['toggle', '--id', 'plan']), /Flag --enabled requires/);
    await assert.rejects(
      () => runAddonCli(['toggle', '--id', 'plan', '--enabled', 'maybe']),
      /Invalid --enabled value/,
    );
    const toggledOff = await runAddonCli(['toggle', '--id', 'plan', '--enabled', '0']);
    assert.equal(toggledOff.enabled, false);
    assert.equal(toggledOff.runtime, false);

    const toggledRt = await runAddonCli(['toggle', '--id', 'rt-btn', '--enabled', 'false', '--runtime']);
    assert.equal(toggledRt.runtime, true);
    assert.ok(toggledRt.disabledRuntimeAddonIds.includes('rt-btn'));

    // delete alias & unknown action
    const deleted = await runAddonCli(['delete', '--id', 'plan']);
    assert.equal(deleted.ok, true);
    assert.equal(deleted.addons.length, 0);
    await assert.rejects(() => runAddonCli(['bogus-action']), /Unknown action/);

    // Exercise CLI entry (`if (isMain)`) success and failure exit
    const { stdout } = await execFileAsync(
      process.execPath,
      [ADDON_CLI_SCRIPT, 'list', '--data-dir', dataDir],
      { cwd: REPO_ROOT },
    );
    const cliList = JSON.parse(stdout);
    assert.equal(cliList.ok, true);
    assert.equal(cliList.action, 'list');

    await assert.rejects(
      () => execFileAsync(process.execPath, [ADDON_CLI_SCRIPT, 'bad-action', '--data-dir', dataDir], { cwd: REPO_ROOT }),
      (err) => err.code === 1,
    );
  } finally {
    if (prevEnvDir === undefined) {
      delete process.env.ANTIGRAVITY_PLUGIN_DATA_DIR;
    } else {
      process.env.ANTIGRAVITY_PLUGIN_DATA_DIR = prevEnvDir;
    }
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test('COV-SCRIPTS-04: scripts/pack-release.mjs determinism, PAX long paths, CLI validation, and symlink/junction blocking', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ag-sb-pack-'));
  try {
    // 1. CLI arg validation (valid, missing, leading dash, UNC/mixed slash, reserved name)
    const outDir = path.join(tmpDir, 'out');
    assert.deepEqual(parsePackArgs(['--check', '--out-dir', outDir]), {
      outDir: path.resolve(outDir),
      check: true,
    });
    assert.throws(() => parsePackArgs(['--out-dir']), /valid directory path/);
    assert.throws(() => parsePackArgs(['--out-dir', '--check']), /unsafe path/);
    assert.throws(() => parsePackArgs(['--out-dir', '\\\\evil\\share']), /unsafe path/);
    assert.throws(() => parsePackArgs(['--out-dir', '\\/evil/share']), /unsafe path/);
    assert.throws(() => parsePackArgs(['--out-dir', 'foo/CON/bar']), /unsafe path/);

    // 2. Deterministic tar.gz including >100-byte PAX path entry
    const longPath = `antigravity-statusbar-v3.8.0/${'deep-nested-segment/'.repeat(6)}file.txt`;
    assert.ok(Buffer.byteLength(longPath, 'utf8') > 100);
    const gz1 = createDeterministicTarGz([
      { relPath: longPath, data: Buffer.from('hello-pax\n', 'utf8') },
      { relPath: 'antigravity-statusbar-v3.8.0/empty.txt', data: Buffer.alloc(0) },
    ]);
    const gz2 = createDeterministicTarGz([
      { relPath: 'antigravity-statusbar-v3.8.0/empty.txt', data: Buffer.alloc(0) },
      { relPath: longPath, data: Buffer.from('hello-pax\n', 'utf8') },
    ]);
    assert.deepEqual(gz1, gz2, 'createDeterministicTarGz must produce identical bytes regardless of input order');

    // 3. Full packRelease check + disk write + CLI execution
    const checkRes = await packRelease({ repoRoot: REPO_ROOT, outDir, check: true });
    assert.equal(checkRes.ok, true);
    assert.equal(checkRes.check, true);
    assert.equal(checkRes.archiveName, `antigravity-statusbar-v${checkRes.version}.tar.gz`);
    assert.equal(checkRes.checksumName, 'SHA256SUMS.txt');
    assert.match(checkRes.archiveSha256, /^[0-9a-f]{64}$/);
    assert.equal(checkRes.checksumContent, `${checkRes.archiveSha256}  ${checkRes.archiveName}\n`);

    const writeRes = await packRelease({ repoRoot: REPO_ROOT, outDir, check: false });
    assert.equal(writeRes.archiveSha256, checkRes.archiveSha256);
    const diskChecksum = await fs.readFile(writeRes.checksumPath, 'utf8');
    assert.equal(diskChecksum, checkRes.checksumContent);

    const { stdout } = await execFileAsync(process.execPath, [PACK_SCRIPT, '--check'], {
      cwd: REPO_ROOT,
    });
    const cliParsed = JSON.parse(stdout);
    assert.equal(cliParsed.ok, true);
    assert.equal(cliParsed.archiveSha256, checkRes.archiveSha256);

    // Uniform CLI error output & exit code 1
    await assert.rejects(
      () => execFileAsync(process.execPath, [PACK_SCRIPT, '--out-dir', '--bad'], { cwd: REPO_ROOT }),
      (err) => err.code === 1 && /\[pack-release\] failed:/.test(err.stderr || ''),
    );

    // 4. Fail-closed metadata & directory symlink/junction guards
    const badRepo = path.join(tmpDir, 'bad-repo');
    await fs.mkdir(badRepo, { recursive: true });
    await fs.writeFile(path.join(badRepo, 'package.json'), '{"version":"not-semver"}\n', 'utf8');
    await fs.writeFile(path.join(badRepo, 'plugin.json'), '{"version":"not-semver"}\n', 'utf8');
    await fs.writeFile(
      path.join(badRepo, 'addon-manifest.v4.json'),
      '{"schemaVersion":4,"pluginId":"antigravity-statusbar","version":"not-semver"}\n',
      'utf8',
    );
    await assert.rejects(() => packRelease({ repoRoot: badRepo, outDir, check: true }), /ERR_INVALID_RELEASE_VERSION/);

    await fs.writeFile(path.join(badRepo, 'package.json'), '{"version":"4.0.2-01"}\n', 'utf8');
    await fs.writeFile(path.join(badRepo, 'plugin.json'), '{"version":"4.0.2-01"}\n', 'utf8');
    await fs.writeFile(
      path.join(badRepo, 'addon-manifest.v4.json'),
      '{"schemaVersion":4,"pluginId":"antigravity-statusbar","version":"4.0.2-01"}\n',
      'utf8',
    );
    await assert.rejects(() => packRelease({ repoRoot: badRepo, outDir, check: true }), /ERR_INVALID_RELEASE_VERSION/);

    // Existing regular file as outDir must be rejected in BOTH check: true and check: false
    const fileAsOutDir = path.join(tmpDir, 'out-dir-is-file');
    await fs.writeFile(fileAsOutDir, 'keep-me', 'utf8');
    for (const checkMode of [true, false]) {
      await assert.rejects(
        () => packRelease({ repoRoot: REPO_ROOT, outDir: fileAsOutDir, check: checkMode }),
        /ERR_OUT_DIR_NOT_DIRECTORY/,
      );
    }
    assert.equal(await fs.readFile(fileAsOutDir, 'utf8'), 'keep-me');

    // Existing directory at archivePath or checksumPath must be rejected in BOTH check: true and check: false
    const dirArchiveOut = path.join(tmpDir, 'dir-archive-out');
    await fs.mkdir(path.join(dirArchiveOut, checkRes.archiveName), { recursive: true });
    const dirChecksumOut = path.join(tmpDir, 'dir-checksum-out');
    await fs.mkdir(path.join(dirChecksumOut, checkRes.checksumName), { recursive: true });
    for (const checkMode of [true, false]) {
      await assert.rejects(
        () => packRelease({ repoRoot: REPO_ROOT, outDir: dirArchiveOut, check: checkMode }),
        /ERR_OUT_PATH_NOT_FILE/,
      );
      await assert.rejects(
        () => packRelease({ repoRoot: REPO_ROOT, outDir: dirChecksumOut, check: checkMode }),
        /ERR_OUT_PATH_NOT_FILE/,
      );
    }

    await fs.writeFile(path.join(badRepo, 'package.json'), '{"version":"1.0.0"}\n', 'utf8');
    await fs.writeFile(path.join(badRepo, 'plugin.json'), '{"version":"2.0.0"}\n', 'utf8');
    await fs.writeFile(
      path.join(badRepo, 'addon-manifest.v4.json'),
      '{"schemaVersion":4,"pluginId":"antigravity-statusbar","version":"1.0.0"}\n',
      'utf8',
    );
    await assert.rejects(() => packRelease({ repoRoot: badRepo, outDir, check: true }), /ERR_VERSION_MISMATCH/);

    await fs.writeFile(path.join(badRepo, 'plugin.json'), '{"version":"1.0.0"}\n', 'utf8');
    await fs.writeFile(
      path.join(badRepo, 'addon-manifest.v4.json'),
      '{"schemaVersion":4,"pluginId":"other-plugin","version":"1.0.0"}\n',
      'utf8',
    );
    await assert.rejects(() => packRelease({ repoRoot: badRepo, outDir, check: true }), /ERR_INVALID_PLUGIN_ID/);

    // Junction/symlink inside included entry must be rejected (works unprivileged on Windows)
    const symRepo = path.join(tmpDir, 'sym-repo');
    const outsideDir = path.join(tmpDir, 'outside-secret');
    await fs.mkdir(path.join(symRepo, 'src'), { recursive: true });
    await fs.mkdir(outsideDir, { recursive: true });
    await fs.writeFile(path.join(outsideDir, 'secret.txt'), 'secret', 'utf8');
    await fs.writeFile(path.join(symRepo, 'package.json'), '{"version":"1.0.0"}\n', 'utf8');
    await fs.writeFile(path.join(symRepo, 'plugin.json'), '{"version":"1.0.0"}\n', 'utf8');
    await fs.writeFile(
      path.join(symRepo, 'addon-manifest.v4.json'),
      '{"schemaVersion":4,"pluginId":"antigravity-statusbar","version":"1.0.0"}\n',
      'utf8',
    );
    await fs.symlink(
      outsideDir,
      path.join(symRepo, 'src', 'escape-link'),
      process.platform === 'win32' ? 'junction' : 'dir',
    );
    await assert.rejects(
      () => packRelease({ repoRoot: symRepo, outDir, check: true }),
      /ERR_SYMLINK_NOT_ALLOWED/,
    );

    // Output path that is an existing junction/symlink must be rejected in BOTH check: true and check: false
    const symOutDir = path.join(tmpDir, 'sym-out');
    await fs.mkdir(symOutDir, { recursive: true });
    await fs.symlink(
      outsideDir,
      path.join(symOutDir, checkRes.archiveName),
      process.platform === 'win32' ? 'junction' : 'dir',
    );
    const symChecksumOutDir = path.join(tmpDir, 'sym-checksum-out');
    await fs.mkdir(symChecksumOutDir, { recursive: true });
    await fs.symlink(
      outsideDir,
      path.join(symChecksumOutDir, checkRes.checksumName),
      process.platform === 'win32' ? 'junction' : 'dir',
    );
    for (const checkMode of [true, false]) {
      await assert.rejects(
        () => packRelease({ repoRoot: REPO_ROOT, outDir: symOutDir, check: checkMode }),
        /ERR_SYMLINK_NOT_ALLOWED/,
      );
      await assert.rejects(
        () => packRelease({ repoRoot: REPO_ROOT, outDir: symChecksumOutDir, check: checkMode }),
        /ERR_SYMLINK_NOT_ALLOWED/,
      );
    }
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});
