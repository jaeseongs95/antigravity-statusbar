import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { buildStaticRenderer } from '../../scripts/build-renderer.mjs';
import { installPlugin } from '../../scripts/install-plugin.mjs';
import { createDeterministicTarGz, packRelease } from '../../scripts/pack-release.mjs';
import { runAddonCli } from '../../scripts/statusbar-addon.mjs';
import { createAddonRegistry } from '../../src/adapters/antigravity/addon/addon-bridge.mjs';
import { createSidecarApiClient } from '../../src/adapters/antigravity/addon/api-client.mjs';
import { compactJsSource } from '../../src/adapters/antigravity/addon/bundle-builder.mjs';
import { readHostPortLease } from '../../src/adapters/antigravity/addon/port-lease-reader.mjs';
import { parseLoopbackLsAddress } from '../../src/adapters/antigravity/ls-transport.mjs';
import { createSidecarServer, startSidecar } from '../../src/adapters/antigravity/sidecar-entry.mjs';
import { createJsonSettingsStore } from '../../src/adapters/storage/json-settings-store.mjs';
import { createStatusbarService } from '../../src/core/app/statusbar-service.mjs';
import {
  assertSupportedNodeVersion,
  checkNodeVersion,
  MIN_NODE_MAJOR,
  MIN_NODE_RANGE,
  parseNodeMajor,
} from '../../src/core/node-version-guard.mjs';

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

// ============================================================================
// TC-V400-01: Node.js >= 24.0.0 minimum-version policy & fail-fast entry guards
// ============================================================================
test('TC-V400-01: node-version-guard and all Sidecar/CLI entry points enforce Node.js >= 24.0.0 fail-fast', async () => {
  assert.equal(MIN_NODE_MAJOR, 24);
  assert.equal(MIN_NODE_RANGE, '>=24.0.0');

  // parseNodeMajor boundaries
  assert.equal(parseNodeMajor('24.0.0'), 24);
  assert.equal(parseNodeMajor('v24.19.0'), 24);
  assert.equal(parseNodeMajor('25.1.0-nightly'), 25);
  assert.equal(parseNodeMajor('22.18.0'), 22);
  assert.equal(parseNodeMajor(''), null);
  assert.equal(parseNodeMajor('invalid'), null);
  assert.equal(parseNodeMajor('999999999999999999999.0.0'), null);
  assert.equal(parseNodeMajor(null), null);
  assert.equal(parseNodeMajor(24), null);

  // checkNodeVersion & assertSupportedNodeVersion boundaries
  for (const okVer of ['24.0.0', 'v24.19.0', '24.22.3', '25.0.0']) {
    const res = checkNodeVersion(okVer);
    assert.equal(res.ok, true, `Expected ${okVer} to pass`);
    assert.equal(res.reason, null);
    assert.equal(res.message, null);
    assert.equal(assertSupportedNodeVersion(okVer).ok, true);
  }
  for (const badVer of ['18.20.0', '20.19.0', '22.18.0', '23.11.0', '', 'not-a-semver', null]) {
    const res = checkNodeVersion(badVer);
    assert.equal(res.ok, false, `Expected ${String(badVer)} to fail`);
    assert.equal(res.reason, 'ERR_UNSUPPORTED_NODE_VERSION');
    assert.match(res.message, /Node\.js >= 24\.0\.0/);
    assert.throws(
      () => assertSupportedNodeVersion(badVer),
      (err) => err && err.code === 'ERR_UNSUPPORTED_NODE_VERSION' && /24\.0\.0/.test(err.message),
    );
  }

  // Current active runtime must satisfy default guard
  assert.equal(assertSupportedNodeVersion().ok, true);

  // Fail-fast on Node < 24 across every Sidecar & CLI entry point
  await assert.rejects(
    () => startSidecar({}, { nodeVersion: '22.18.0' }),
    (err) => err && err.code === 'ERR_UNSUPPORTED_NODE_VERSION',
  );
  await assert.rejects(
    () => buildStaticRenderer({ check: true, nodeVersion: '20.19.0' }),
    (err) => err && err.code === 'ERR_UNSUPPORTED_NODE_VERSION',
  );
  await assert.rejects(
    () => installPlugin({ repoRoot: REPO_ROOT, destDir: path.join(os.tmpdir(), 'v400-dry'), dryRun: true, nodeVersion: '20.19.0' }),
    (err) => err && err.code === 'ERR_UNSUPPORTED_NODE_VERSION',
  );
  await assert.rejects(
    () => packRelease({ repoRoot: REPO_ROOT, check: true, nodeVersion: '22.18.0' }),
    (err) => err && err.code === 'ERR_UNSUPPORTED_NODE_VERSION',
  );
  await assert.rejects(
    () => runAddonCli(['list'], { nodeVersion: '20.19.0' }),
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
  const sidecar = createSidecarServer({
    token: 'v400-valid-sidecar-token-32chars',
    service: {
      listSessions: async () => ({ sessions: [] }),
      getSessionSnapshot: async () => ({}),
      getQuotaSummary: async () => ({ available: false, groups: [] }),
      getSettings: async () => ({}),
      updateSettings: async () => ({}),
      requestCompaction: async () => ({ accepted: true }),
      sendCustomCommand: async () => ({ accepted: true }),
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
//             docs synchronization, and 100% production JSDoc coverage
// ============================================================================
test('TC-V400-03: Node >=24.0.0 & Extenra >=4.0.0 metadata, CI pins, docs, security policy, and JSDoc stay aligned', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf8'));
  const lock = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'package-lock.json'), 'utf8'));
  const plugin = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'plugin.json'), 'utf8'));
  const manifest = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'addon-manifest.v3.json'), 'utf8'));

  assert.equal(pkg.version, '4.0.0');
  assert.equal(pkg.engines.node, '>=24.0.0');
  assert.equal(lock.version, pkg.version);
  assert.equal(lock.packages[''].version, pkg.version);
  assert.equal(lock.packages[''].engines.node, '>=24.0.0');
  assert.equal(plugin.version, pkg.version);
  assert.equal(manifest.version, pkg.version);
  assert.equal(manifest.compatibility.minHostVersion, '4.0.0');

  // CI workflow pins Node 24, 40-char commit SHAs, and Extenra v4.0.0
  const ciYml = fs.readFileSync(path.join(REPO_ROOT, '.github/workflows/ci.yml'), 'utf8');
  assert.match(ciYml, /node:\s*\['24'\]/, 'ci.yml must run matrix on Node 24');
  assert.doesNotMatch(ciYml, /node:\s*\['(?:18|20|22)'\]/, 'ci.yml must not retain legacy Node matrix');
  assert.match(ciYml, /9d20f95bde39e03356ac9de1e0a9296a0f4aa191/, 'ci.yml must pin Extenra v4.0.0 commit SHA');
  assert.doesNotMatch(ciYml, /204b96e7e4c0a24e23ba43d69f58b175949a2040/, 'ci.yml must not retain stale Extenra v3.9.5 SHA');

  // Primary EN/KO docs require Node.js 24.0.0+ and Extenra 4.0.0+ (zero stale Node 20 or Extenra 3.9.5 prerequisites)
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
    assert.match(doc, /4\.0\.0/, `${rel} must document Extenra 4.0.0+ requirement`);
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
    assert.match(sec, /`4\.0\.x`/, `${rel} must list 4.0.x as supported`);
    assert.match(sec, /`< 4\.0\.0`/, `${rel} must list < 4.0.0 as unsupported`);
  }

  // 100% JSDoc coverage across every production module in src/, sidecars/, and scripts/
  const prodFiles = [
    ...walkProdFiles('src'),
    ...walkProdFiles('sidecars'),
    ...walkProdFiles('scripts'),
  ];
  assert.ok(prodFiles.length >= 36, `Expected at least 36 production modules, got ${prodFiles.length}`);
  for (const rel of prodFiles) {
    const content = fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8');
    assert.match(
      content,
      /@(?:param|returns|typedef|type)\b/,
      `${rel} must include structured JSDoc type annotations`,
    );
  }
});
