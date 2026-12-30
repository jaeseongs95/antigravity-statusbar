import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

import { packRelease } from '../../scripts/pack-release.mjs';
import { veridgerCase, veridgerKind } from '@jaeseongs95/veridger-test-adapter/veridger-sdk.js';

veridgerKind('E2E');

const execFileAsync = promisify(execFile);
const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

async function copyCleanPackageFixture(destDir) {
  const topEntries = [
    'addon-manifest.v4.json',
    'plugin.json',
    'package.json',
    'package-lock.json',
    'LICENSE',
    'README.md',
    'README.ko.md',
    'sidecars',
    'src',
    'skills',
    'scripts',
  ];
  for (const rel of topEntries) {
    await fs.cp(path.join(REPO_ROOT, rel), path.join(destDir, rel), { recursive: true });
  }
}

test(
  'TC-E2E-PACK-01: clean checkout npm pack triggers prepack to bundle all 13 runtime/renderer files and pack-release verifies deterministic archive digest',
  veridgerCase('ANTIGRAVITY_STATUSBAR-TC-E2E-0001', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'statusbar-pack-e2e-'));
    try {
      const cleanDir = path.join(tmpDir, 'clean-checkout');
      await fs.mkdir(cleanDir, { recursive: true });
      await copyCleanPackageFixture(cleanDir);

      // Confirm runtime/renderer does NOT exist prior to npm pack (simulating clean git checkout)
      await assert.rejects(
        () => fs.lstat(path.join(cleanDir, 'runtime', 'renderer')),
        (err) => err?.code === 'ENOENT',
      );

      // Resolve npm-cli.js via capability probing so we always invoke node with shell: false (OS-neutral)
      const nodeBinDir = path.dirname(process.execPath);
      const candidates = [
        process.env.npm_execpath,
        path.join(nodeBinDir, 'node_modules', 'npm', 'bin', 'npm-cli.js'),
        path.resolve(nodeBinDir, '..', 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js'),
      ].filter((p) => typeof p === 'string' && p.endsWith('.js'));
      let npmCliJs = null;
      for (const cand of candidates) {
        try {
          await fs.access(cand);
          npmCliJs = cand;
          break;
        } catch {
          // probe next standard layout
        }
      }
      assert.ok(npmCliJs, 'Expected npm-cli.js in Node.js installation or npm_execpath');
      const isolatedNpmrc = path.join(tmpDir, 'isolated.npmrc');
      await fs.writeFile(
        isolatedNpmrc,
        'audit=false\nfund=false\nupdate-notifier=false\noffline=true\n',
        'utf8',
      );
      const { stdout } = await execFileAsync(
        process.execPath,
        [npmCliJs, 'pack', '--dry-run', '--json', '--offline', '--no-audit', '--no-fund'],
        {
          cwd: cleanDir,
          timeout: 30_000,
          maxBuffer: 4 * 1024 * 1024,
          env: {
            ...process.env,
            npm_config_userconfig: isolatedNpmrc,
            npm_config_update_notifier: 'false',
            npm_config_audit: 'false',
            npm_config_fund: 'false',
            npm_config_offline: 'true',
          },
        },
      );

      // prepack prints build-renderer JSON before npm pack appends the final JSON array
      const arrMatch = stdout.match(/(?:^|\r?\n)(\[\s*\{\s*"id"[\s\S]*\])\s*$/);
      assert.ok(arrMatch, `Expected JSON array from npm pack --dry-run --json, got tail: ${stdout.slice(-300)}`);
      const packInfo = JSON.parse(arrMatch[1]);
      assert.ok(Array.isArray(packInfo) && packInfo.length === 1);
      const packedFiles = (packInfo[0].files || []).map((f) => String(f.path || ''));
      const rendererEntries = packedFiles.filter((p) => p.startsWith('runtime/renderer/'));
      assert.equal(
        rendererEntries.length,
        13,
        `Clean checkout npm pack must trigger prepack and include all 13 runtime/renderer/* files, got ${rendererEntries.length}`,
      );
      assert.ok(rendererEntries.includes('runtime/renderer/index.js'));
      assert.ok(rendererEntries.includes('runtime/renderer/package.json'));

      // Verify deterministic release archive check on the clean checkout matches repo pack-release
      const cleanCheck = await packRelease({ repoRoot: cleanDir, outDir: path.join(tmpDir, 'dist-clean'), check: true });
      const repoCheck = await packRelease({ repoRoot: REPO_ROOT, outDir: path.join(tmpDir, 'dist-repo'), check: true });
      assert.equal(cleanCheck.ok, true);
      assert.equal(cleanCheck.rendererBundleFileCount, 13);
      assert.equal(cleanCheck.archiveSha256, repoCheck.archiveSha256);
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  }),
);
