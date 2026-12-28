import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import {
  renderAddonRendererBundle,
  renderAddonStandbyStub,
  renderAddonStaticBundle,
} from '../../src/adapters/antigravity/addon/bundle-builder.mjs';
import {
  MAX_LEASE_FILE_BYTES,
  readHostPortLease,
  resolveConfinedPortLeaseFile,
  statHostPortLeaseFingerprint,
} from '../../src/adapters/antigravity/addon/port-lease-reader.mjs';
import {
  createSidecarServer,
  resolveStaticAssetPath,
} from '../../src/adapters/antigravity/sidecar-entry.mjs';
import { createJsonSettingsStore } from '../../src/adapters/storage/json-settings-store.mjs';
import { createStatusbarService } from '../../src/core/app/statusbar-service.mjs';
import { veridgerKind } from '@jaeseongs95/veridger-test-adapter/veridger-sdk.js';

veridgerKind('SEC');

const TEST_TOKEN = 'statusbar-test-token-32-chars-ok';

function rawHttpRequest({ port, method = 'GET', path = '/', headers = {}, body = null }) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        method,
        path,
        headers,
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          resolve({
            status: res.statusCode,
            headers: res.headers,
            body: Buffer.concat(chunks).toString('utf8'),
          });
        });
      },
    );
    req.on('error', reject);
    if (body !== null) {
      req.write(body);
    }
    req.end();
  });
}

function createFakeService() {
  return {
    listSessions: async () => ({ sessions: [{ sessionId: 'sess-1', title: 'Demo' }], fetchedAt: 1 }),
    getSessionSnapshot: async (sid) => ({ sessionId: sid, usedTokens: 1000, effectiveLimit: 10000 }),
    getQuotaSummary: async () => ({ available: true, groups: [], stale: false, fetchedAt: 1 }),
    getSettings: async () => ({ locale: 'en', defaultCustomLimit: null, sessions: [] }),
    updateSettings: async (p) => ({ locale: p.locale || 'en', defaultCustomLimit: null, sessions: [] }),
    requestCompaction: async (sid) => ({ accepted: true, sessionId: sid, method: 'rpc' }),
    runCustomCommand: async (sid, cmd) => ({ accepted: true, sessionId: sid, command: cmd, method: 'agentapi' }),
  };
}

test('createSidecarServer fails closed when token is missing or < 16 chars', () => {
  assert.throws(() => createSidecarServer({ token: '', service: createFakeService() }));
  assert.throws(() => createSidecarServer({ token: 'short-token-15c', service: createFakeService() }));
});

test('sidecar HTTP security: Host check on GET & POST, POST-only API w/ 405 & zero CORS, Origin/Token/16KB/Path jail (F2, F8, F9)', async () => {
  const sidecar = createSidecarServer({
    token: TEST_TOKEN,
    service: createFakeService(),
  });
  const { port } = await sidecar.listen();
  const validHost = `127.0.0.1:${port}`;
  const validOrigin = `http://127.0.0.1:${port}`;

  try {
    // 1. Static GET with evil/malformed/mismatched-port/portless Host headers -> 403
    const wrongPort = port === 9999 ? 9998 : 9999;
    const wrongProxyPort = port === 54321 ? 54322 : 54321;
    for (const badHost of [
      'evil.attacker.example:80',
      '127.0.0.1.evil.com:80',
      'localhost.evil.com:80',
      `127.0.0.1:${wrongPort}`,
      `localhost:${wrongProxyPort}`,
      'localhost',
      '[::1]',
      '127.0.0.1',
      '127.0.0.1:00080',
      `127.0.0.1:0${port}`,
      'localhost:0',
      '127.0.0.1:65536',
      '[::1]:0',
      'localhost:99999',
    ]) {
      const badHostStatic = await rawHttpRequest({
        port,
        method: 'GET',
        path: '/',
        headers: { host: badHost },
      });
      assert.equal(badHostStatic.status, 403, `Expected 403 for Host ${badHost}`);
    }
    for (const okHost of [`127.0.0.1:${port}`, `localhost:${port}`, `[::1]:${port}`]) {
      const okHostStatic = await rawHttpRequest({
        port,
        method: 'GET',
        path: '/',
        headers: { host: okHost },
      });
      assert.equal(okHostStatic.status, 200, `Expected 200 for exact boundPort Host ${okHost}`);
    }

    // 2. Static GET / returns index.html with strict CSP (including vscode-file:), Referrer-Policy, Cache-Control, nosniff
    const indexRes = await rawHttpRequest({
      port,
      method: 'GET',
      path: '/',
      headers: { host: validHost },
    });
    assert.equal(indexRes.status, 200);
    assert.ok(indexRes.headers['content-security-policy']?.includes("default-src 'none'"));
    assert.ok(indexRes.headers['content-security-policy']?.includes('vscode-file:'));
    assert.equal(indexRes.headers['referrer-policy'], 'no-referrer');
    assert.equal(indexRes.headers['cache-control'], 'no-store');
    assert.equal(indexRes.headers['x-content-type-options'], 'nosniff');

    // 3. F2: /preload.js is NOT served (404)
    const preloadRes = await rawHttpRequest({
      port,
      method: 'GET',
      path: '/preload.js',
      headers: { host: validHost },
    });
    assert.equal(preloadRes.status, 404);

    // 4. F9: Path traversal, malformed %, and null byte blocked
    const traversalRes = await rawHttpRequest({
      port,
      method: 'GET',
      path: '/..%2f..%2fpackage.json',
      headers: { host: validHost },
    });
    assert.equal(traversalRes.status, 403);

    const malformedPctRes = await rawHttpRequest({
      port,
      method: 'GET',
      path: '/%E0%A4%A',
      headers: { host: validHost },
    });
    assert.equal(malformedPctRes.status, 400);

    const nullByteEncodedRes = await rawHttpRequest({
      port,
      method: 'GET',
      path: '/index.html%00.js',
      headers: { host: validHost },
    });
    assert.equal(nullByteEncodedRes.status, 400);

    const nullByteRootRes = await rawHttpRequest({
      port,
      method: 'GET',
      path: '/%00',
      headers: { host: validHost },
    });
    assert.equal(nullByteRootRes.status, 400);

    // 5. Non-POST/OPTIONS on /api/* -> 405 Method Not Allowed & ZERO CORS headers
    for (const m of ['GET', 'PUT', 'DELETE']) {
      const nonPost = await rawHttpRequest({
        port,
        method: m,
        path: '/api/sessions',
        headers: { host: validHost, origin: validOrigin },
      });
      assert.equal(nonPost.status, 405, `Expected 405 for ${m} /api/sessions`);
      assert.equal(nonPost.headers['access-control-allow-origin'], undefined);
      assert.equal(nonPost.headers['access-control-allow-methods'], undefined);
    }

    // 5b. OPTIONS preflight: allowed ONLY for loopback or HTTPS antigravity.google.com Origin;
    // foreign, HTTP downgrade, domain spoofing, or invalid port -> 403 & ZERO CORS
    const forbiddenOrigins = [
      'https://evil.example',
      'http://app.antigravity.google.com',
      'http://antigravity.google.com',
      'https://app.antigravity.google.com.evil.com',
      'https://evil-antigravity.google.com',
      'https://notantigravity.google.com',
      'http://127.0.0.1.evil.com',
      'http://localhost.evil.com',
      'http://127.0.0.1:0',
      'http://127.0.0.1:65536',
      'http://127.0.0.1:00080',
    ];
    for (const badOrigin of forbiddenOrigins) {
      const badPreflight = await rawHttpRequest({
        port,
        method: 'OPTIONS',
        path: '/api/sessions',
        headers: { host: validHost, origin: badOrigin },
      });
      assert.equal(badPreflight.status, 403, `Expected 403 preflight for forbidden origin ${badOrigin}`);
      assert.equal(badPreflight.headers['access-control-allow-origin'], undefined);
    }

    const loopbackCrossPortOrigin = 'http://localhost:54321';
    const okPreflight = await rawHttpRequest({
      port,
      method: 'OPTIONS',
      path: '/api/sessions',
      headers: { host: validHost, origin: loopbackCrossPortOrigin },
    });
    assert.equal(okPreflight.status, 204);
    assert.equal(okPreflight.headers['access-control-allow-origin'], loopbackCrossPortOrigin);
    assert.equal(okPreflight.headers['access-control-allow-private-network'], 'true');
    assert.equal(okPreflight.headers.vary, 'Origin');

    const httpsPreflight = await rawHttpRequest({
      port,
      method: 'OPTIONS',
      path: '/api/command',
      headers: { host: validHost, origin: 'https://app.antigravity.google.com' },
    });
    assert.equal(httpsPreflight.status, 204);
    assert.equal(httpsPreflight.headers['access-control-allow-origin'], 'https://app.antigravity.google.com');

    // 6. Missing, null, foreign, HTTP-downgraded, or spoofed Origin on API POST -> 403
    for (const badOrigin of [undefined, 'null', ...forbiddenOrigins]) {
      const headers = {
        host: validHost,
        'x-statusbar-token': TEST_TOKEN,
        'content-type': 'application/json',
      };
      if (badOrigin !== undefined) headers.origin = badOrigin;
      const res = await rawHttpRequest({
        port,
        method: 'POST',
        path: '/api/sessions',
        headers,
        body: '{}',
      });
      assert.equal(res.status, 403, `Expected 403 POST for forbidden origin ${String(badOrigin)}`);
      assert.equal(res.headers['access-control-allow-origin'], undefined);
    }

    // 7. Wrong token -> 401
    const badToken = await rawHttpRequest({
      port,
      method: 'POST',
      path: '/api/sessions',
      headers: {
        host: validHost,
        origin: validOrigin,
        'x-statusbar-token': 'wrong-token-of-sufficient-length-123',
        'content-type': 'application/json',
      },
      body: '{}',
    });
    assert.equal(badToken.status, 401);

    // 8. Body > 16KB -> 413 Payload Too Large + Connection: close (NB1)
    const hugeBody = JSON.stringify({ pad: 'a'.repeat(20 * 1024) });
    const tooLarge = await rawHttpRequest({
      port,
      method: 'POST',
      path: '/api/settings/update',
      headers: {
        host: validHost,
        origin: validOrigin,
        'x-statusbar-token': TEST_TOKEN,
        'content-type': 'application/json',
      },
      body: hugeBody,
    });
    assert.equal(tooLarge.status, 413);
    assert.equal(String(tooLarge.headers.connection || '').toLowerCase(), 'close');

    // 9. Valid authenticated POST /api/sessions -> 200 (both same-port & cross-port loopback origin)
    const okRes = await rawHttpRequest({
      port,
      method: 'POST',
      path: '/api/sessions',
      headers: {
        host: validHost,
        origin: loopbackCrossPortOrigin,
        'x-statusbar-token': TEST_TOKEN,
        'content-type': 'application/json',
      },
      body: '{}',
    });
    assert.equal(okRes.status, 200);
    assert.equal(okRes.headers['access-control-allow-origin'], loopbackCrossPortOrigin);
    const parsed = JSON.parse(okRes.body);
    assert.equal(parsed.sessions[0].sessionId, 'sess-1');

    // 10. Authenticated POST /api/command -> 200
    const cmdRes = await rawHttpRequest({
      port,
      method: 'POST',
      path: '/api/command',
      headers: {
        host: validHost,
        origin: 'https://localhost:54321',
        'x-statusbar-token': TEST_TOKEN,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ sessionId: 'sess-1', command: '/plan' }),
    });
    assert.equal(cmdRes.status, 200);
    assert.equal(JSON.parse(cmdRes.body).command, '/plan');
  } finally {
    await sidecar.close();
  }
});

test('headless sidecar (enableStaticUi: false) disables static web UI and /bridge.js while serving authenticated POST /api/*', async () => {
  const sidecar = createSidecarServer({
    token: TEST_TOKEN,
    service: createFakeService(),
    enableStaticUi: false,
  });
  const { port } = await sidecar.listen();
  const validHost = `127.0.0.1:${port}`;
  const validOrigin = `http://127.0.0.1:${port}`;
  try {
    const rootRes = await rawHttpRequest({
      port,
      method: 'GET',
      path: '/',
      headers: { host: validHost },
    });
    assert.equal(rootRes.status, 404);
    assert.equal(JSON.parse(rootRes.body).error.code, 'STATIC_UI_DISABLED');

    const bridgeRes = await rawHttpRequest({
      port,
      method: 'GET',
      path: '/bridge.js',
      headers: { host: validHost },
    });
    assert.equal(bridgeRes.status, 404);
    assert.equal(JSON.parse(bridgeRes.body).error.code, 'STATIC_UI_DISABLED');

    const apiRes = await rawHttpRequest({
      port,
      method: 'POST',
      path: '/api/sessions',
      headers: {
        host: validHost,
        origin: validOrigin,
        'x-statusbar-token': TEST_TOKEN,
        'content-type': 'application/json',
      },
      body: '{}',
    });
    assert.equal(apiRes.status, 200);
    assert.equal(JSON.parse(apiRes.body).sessions[0].sessionId, 'sess-1');
  } finally {
    await sidecar.close();
  }
});

test('v3.2.0 static renderer bundle is deterministic, credential-free, AST-safe, and legacy test bundle still validates loopback/token', () => {
  const staticBundleA = renderAddonRendererBundle();
  const staticBundleB = renderAddonStaticBundle();
  assert.equal(staticBundleA, staticBundleB, 'renderAddonRendererBundle() without args must emit deterministic static bundle');
  assert.equal(staticBundleA.includes(TEST_TOKEN), false);
  assert.equal(/http:\/\/127\.0\.0\.1:\d+/.test(staticBundleA), false, 'Static bundle must never embed concrete loopback ports');
  assert.ok(staticBundleA.includes('antigravity-statusbar.root'));
  assert.ok(staticBundleA.includes('startAddonStatusbar'));

  // Host v2.5.3 verifyRemoteBundleAst banned sink & dynamic execution checks
  const bannedAstPatterns = [
    /\binnerHTML\b/,
    /\bouterHTML\b/,
    /\binsertAdjacentHTML\b/,
    /\bdocument\.write\b/,
    /\beval\s*\(/,
    /\bnew\s+Function\b/,
    /\brequire\s*\(/,
    /createPolicy\s*\(\s*['"]default['"]\s*\)/,
    /SetMendelFlagOverrides/,
    /createElement\s*\(\s*['"]style['"]\s*\)/,
    /window\.__agyStatusbarInline/,
  ];
  for (const pat of bannedAstPatterns) {
    assert.equal(pat.test(staticBundleA), false, `Static bundle matched forbidden pattern ${pat}`);
  }

  // Legacy explicit credentials validation (used by existing local E2E harnesses)
  assert.throws(() =>
    renderAddonRendererBundle({ baseUrl: 'https://evil.example:443', token: TEST_TOKEN }),
  );
  assert.throws(() =>
    renderAddonRendererBundle({ baseUrl: 'http://127.0.0.1:43210', token: 'short' }),
  );
  assert.throws(() =>
    renderAddonRendererBundle({ baseUrl: 'http://127.0.0.1:43210', token: ' '.repeat(16) }),
  );
  assert.throws(() =>
    renderAddonRendererBundle({ baseUrl: 'http://127.0.0.1:43210', token: '0123456789abcdef\n' }),
  );
  const script = renderAddonRendererBundle({
    baseUrl: 'http://127.0.0.1:43210',
    token: TEST_TOKEN,
  });
  assert.ok(script.includes('http://127.0.0.1:43210'));
  assert.ok(script.includes('antigravity-statusbar.root'));
  for (const pat of bannedAstPatterns) {
    assert.equal(pat.test(script), false, `Explicit bundle matched forbidden pattern ${pat}`);
  }

  const stub = renderAddonStandbyStub();
  assert.equal(stub.includes(TEST_TOKEN), false);
  assert.equal(stub.includes('http://127.0.0.1'), false);
  assert.ok(stub.includes('antigravity-statusbar.root'));
  assert.ok(stub.includes('startStandbyStatusbar'));
});

test('POST /api/addons/upsert, /toggle, /remove enforce auth, Origin, method, validation, and atomic persistence', async () => {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'statusbar-addons-http-'));
  const settingsStore = createJsonSettingsStore({ dataDir });
  const service = createStatusbarService({
    telemetryPort: {
      listSessions: async () => [],
      getSessionTelemetry: async () => null,
      getQuotaSummary: async () => ({ available: false, groups: [], stale: false, fetchedAt: 0 }),
    },
    compactionPort: {
      compactSession: async () => ({ accepted: true, method: 'rpc' }),
    },
    settingsPort: settingsStore,
  });
  const sidecar = createSidecarServer({
    token: TEST_TOKEN,
    service,
    enableStaticUi: false,
  });
  const { port } = await sidecar.listen();
  const validHost = `127.0.0.1:${port}`;
  const validOrigin = `http://127.0.0.1:${port}`;

  const postApi = (reqPath, body, { token = TEST_TOKEN, origin = validOrigin, method = 'POST' } = {}) => {
    const headers = {
      host: validHost,
      'content-type': 'application/json',
    };
    if (origin !== undefined) headers.origin = origin;
    if (token !== undefined) headers['x-statusbar-token'] = token;
    return rawHttpRequest({
      port,
      method,
      path: reqPath,
      headers,
      body: method === 'POST' ? JSON.stringify(body) : null,
    });
  };

  try {
    // 1. Security gates on all 3 state-mutating addon endpoints: 405 non-POST, 403 bad Origin, 401 bad token
    for (const ep of ['/api/addons/upsert', '/api/addons/toggle', '/api/addons/remove']) {
      const getRes = await postApi(ep, null, { method: 'GET' });
      assert.equal(getRes.status, 405, `GET ${ep} must return 405`);
      const badOriginRes = await postApi(ep, {}, { origin: 'http://app.antigravity.google.com' });
      assert.equal(badOriginRes.status, 403, `Downgraded origin on ${ep} must return 403`);
      const badTokenRes = await postApi(ep, {}, { token: 'wrong-token-of-sufficient-length-999' });
      assert.equal(badTokenRes.status, 401, `Wrong token on ${ep} must return 401`);
    }

    // 2. Validation rejection (400 INVALID_SETTINGS_PATCH) on malformed payloads
    const badUpsert = await postApi('/api/addons/upsert', { id: 'bad id!', label: 'X', command: '/x' });
    assert.equal(badUpsert.status, 400);
    assert.equal(JSON.parse(badUpsert.body).error.code, 'INVALID_SETTINGS_PATCH');

    const badToggle = await postApi('/api/addons/toggle', { id: '', enabled: true, runtime: false });
    assert.equal(badToggle.status, 400);
    assert.equal(JSON.parse(badToggle.body).error.code, 'INVALID_SETTINGS_PATCH');

    const badRemove = await postApi('/api/addons/remove', { id: 'bad id!' });
    assert.equal(badRemove.status, 400);
    assert.equal(JSON.parse(badRemove.body).error.code, 'INVALID_SETTINGS_PATCH');

    // 3. Valid POST /api/addons/upsert persists new addon and updates existing addon
    const upsert1 = await postApi('/api/addons/upsert', {
      id: 'plan-btn',
      label: 'Plan',
      command: '/plan',
      description: 'Run planner',
      slot: 'left',
      order: 10,
      enabled: true,
    });
    assert.equal(upsert1.status, 200);
    const upsert1Body = JSON.parse(upsert1.body);
    assert.equal(upsert1Body.customButtons.length, 1);
    assert.equal(upsert1Body.customButtons[0].id, 'plan-btn');
    assert.equal(upsert1Body.customButtons[0].command, '/plan');
    assert.equal(upsert1Body.customButtons[0].enabled, true);

    const upsert2 = await postApi('/api/addons/upsert', {
      id: 'plan-btn',
      label: 'Plan Updated',
      command: '/plan-v2',
      slot: 'right',
      order: 20,
      enabled: true,
    });
    assert.equal(upsert2.status, 200);
    const upsert2Body = JSON.parse(upsert2.body);
    assert.equal(upsert2Body.customButtons.length, 1);
    assert.equal(upsert2Body.customButtons[0].label, 'Plan Updated');
    assert.equal(upsert2Body.customButtons[0].command, '/plan-v2');

    // 4. Valid POST /api/addons/toggle flips persisted addon AND toggles runtime disabledRuntimeAddonIds
    const togglePersisted = await postApi('/api/addons/toggle', {
      id: 'plan-btn',
      enabled: false,
      runtime: false,
    });
    assert.equal(togglePersisted.status, 200);
    assert.equal(JSON.parse(togglePersisted.body).customButtons[0].enabled, false);

    const toggleRuntimeOff = await postApi('/api/addons/toggle', {
      id: 'ext-rt',
      enabled: false,
      runtime: true,
    });
    assert.equal(toggleRuntimeOff.status, 200);
    assert.deepEqual(JSON.parse(toggleRuntimeOff.body).disabledRuntimeAddonIds, ['ext-rt']);

    const toggleRuntimeOn = await postApi('/api/addons/toggle', {
      id: 'ext-rt',
      enabled: true,
      runtime: true,
    });
    assert.equal(toggleRuntimeOn.status, 200);
    assert.deepEqual(JSON.parse(toggleRuntimeOn.body).disabledRuntimeAddonIds, []);

    // Verify persisted state via POST /api/settings/get
    const settingsBeforeRemove = await postApi('/api/settings/get', {});
    assert.equal(settingsBeforeRemove.status, 200);
    const settingsJson = JSON.parse(settingsBeforeRemove.body);
    assert.equal(settingsJson.customButtons.length, 1);
    assert.equal(settingsJson.customButtons[0].id, 'plan-btn');
    assert.equal(settingsJson.customButtons[0].enabled, false);

    // 5. Valid POST /api/addons/remove deletes addon from persisted store
    const removeRes = await postApi('/api/addons/remove', { id: 'plan-btn' });
    assert.equal(removeRes.status, 200);
    assert.deepEqual(JSON.parse(removeRes.body).customButtons, []);

    const settingsAfterRemove = await postApi('/api/settings/get', {});
    assert.equal(settingsAfterRemove.status, 200);
    assert.deepEqual(JSON.parse(settingsAfterRemove.body).customButtons, []);
  } finally {
    await sidecar.close();
    await fs.rm(dataDir, { recursive: true, force: true });
  }
});

test('TC-LEASE-GUARD-01 (v3.10.0): port-lease-reader enforces path/symlink/schema confinement and Sidecar verifies broker lease headers with zero-race refresh', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'statusbar-lease-sec-'));
  const realTmpDir = await fs.realpath(tmpDir);
  try {
    // 1. Missing hostDataDir & missing lease dir/file return null cleanly
    const missingBase = path.join(realTmpDir, 'does-not-exist');
    assert.equal(resolveConfinedPortLeaseFile(missingBase).exists, false);
    assert.equal(readHostPortLease({ hostDataDir: realTmpDir }), null);
    assert.equal(statHostPortLeaseFingerprint({ hostDataDir: realTmpDir }), null);
    assert.equal(statHostPortLeaseFingerprint({ hostDataDir: '\\\\evil\\share' }), null);
    assert.equal(resolveConfinedPortLeaseFile(realTmpDir).exists, false);

    // 2. Rejects unsafe UNC / device / DOS-reserved paths and invalid pluginId / target
    for (const unsafeDir of ['\\\\evil\\share\\data', '\\/evil/share', 'C:\\tmp\\CON\\data', '']) {
      assert.throws(() => resolveConfinedPortLeaseFile(unsafeDir), /ERR_INVALID_HOST_DATA_DIR/);
      assert.equal(readHostPortLease({ hostDataDir: unsafeDir }), null);
    }
    for (const badPlugin of [
      '../escape',
      'CON',
      'CON..',
      'NUL . .',
      'BadCaps',
      'a/b',
      'a',
      '__proto__',
      'constructor',
      'prototype',
    ]) {
      assert.throws(() => resolveConfinedPortLeaseFile(realTmpDir, badPlugin), /ERR_INVALID_PLUGIN_ID/);
      assert.equal(readHostPortLease({ hostDataDir: realTmpDir, pluginId: badPlugin }), null);
    }
    assert.equal(readHostPortLease({ hostDataDir: realTmpDir, target: '../bad' }), null);
    assert.equal(readHostPortLease({ hostDataDir: realTmpDir, target: '__proto__' }), null);
    assert.equal(readHostPortLease({ hostDataDir: realTmpDir, target: 'constructor' }), null);
    assert.equal(readHostPortLease({ hostDataDir: realTmpDir, target: 'prototype' }), null);

    // 3. Deterministic mock fsApi symlink, non-directory, non-file, oversize, and realpath escape checks
    const makeStat = ({ isSym = false, isDir = false, isFile = false, size = 128 } = {}) => ({
      isSymbolicLink: () => isSym,
      isDirectory: () => isDir,
      isFile: () => isFile,
      size,
      mtimeMs: 1000,
    });
    const fakeBase = path.resolve(realTmpDir, 'mock-host');
    const fakeLeasesDir = path.join(fakeBase, 'port-leases');
    const fakeLeaseFile = path.join(fakeLeasesDir, 'antigravity-statusbar.json');

    assert.throws(
      () =>
        resolveConfinedPortLeaseFile(fakeBase, 'antigravity-statusbar', {
          lstatSync: (p) => (p === fakeBase ? makeStat({ isSym: true }) : makeStat({ isDir: true })),
          realpathSync: (p) => p,
        }),
      /ERR_SYMLINK_FORBIDDEN/,
    );
    assert.throws(
      () =>
        resolveConfinedPortLeaseFile(fakeBase, 'antigravity-statusbar', {
          lstatSync: (p) =>
            p === fakeLeasesDir
              ? makeStat({ isSym: true })
              : makeStat({ isDir: true }),
          realpathSync: (p) => p,
        }),
      /ERR_SYMLINK_FORBIDDEN/,
    );
    assert.throws(
      () =>
        resolveConfinedPortLeaseFile(fakeBase, 'antigravity-statusbar', {
          lstatSync: (p) =>
            p === fakeLeaseFile
              ? makeStat({ isSym: true })
              : makeStat({ isDir: true }),
          realpathSync: (p) => p,
        }),
      /ERR_SYMLINK_FORBIDDEN/,
    );
    assert.throws(
      () =>
        resolveConfinedPortLeaseFile(fakeBase, 'antigravity-statusbar', {
          lstatSync: (p) =>
            p === fakeLeaseFile
              ? makeStat({ isFile: true, size: MAX_LEASE_FILE_BYTES + 1 })
              : makeStat({ isDir: true }),
          realpathSync: (p) => p,
        }),
      /ERR_PORT_LEASE_FILE_TOO_LARGE/,
    );
    assert.throws(
      () =>
        resolveConfinedPortLeaseFile(fakeBase, 'antigravity-statusbar', {
          lstatSync: (p) =>
            p === fakeLeaseFile
              ? makeStat({ isFile: true, size: 64 })
              : makeStat({ isDir: true }),
          realpathSync: (p) => (p === fakeLeaseFile ? path.join(realTmpDir, 'escaped.json') : p),
        }),
      /ERR_PORT_LEASE_ESCAPES_HOST_DATA_DIR/,
    );
    assert.throws(
      () =>
        resolveConfinedPortLeaseFile(fakeBase, 'antigravity-statusbar', {
          lstatSync: (p) => (p === fakeBase ? makeStat({ isFile: true }) : makeStat({ isDir: true })),
          realpathSync: (p) => p,
        }),
      /ERR_INVALID_HOST_DATA_DIR/,
    );
    assert.throws(
      () =>
        resolveConfinedPortLeaseFile(fakeBase, 'antigravity-statusbar', {
          lstatSync: (p) => (p === fakeLeasesDir ? makeStat({ isFile: true }) : makeStat({ isDir: true })),
          realpathSync: (p) => p,
        }),
      /ERR_INVALID_PORT_LEASES_DIR/,
    );
    assert.throws(
      () =>
        resolveConfinedPortLeaseFile(fakeBase, 'antigravity-statusbar', {
          lstatSync: (p) => (p === fakeLeaseFile ? makeStat({ isDir: true }) : makeStat({ isDir: true })),
          realpathSync: (p) => p,
        }),
      /ERR_INVALID_PORT_LEASE_FILE/,
    );
    assert.throws(
      () =>
        resolveConfinedPortLeaseFile(fakeBase, 'antigravity-statusbar', {
          lstatSync: () => makeStat({ isDir: true }),
          realpathSync: (p) => (p === fakeLeasesDir ? path.join(realTmpDir, 'escaped-dir') : p),
        }),
      /ERR_PORT_LEASE_ESCAPES_HOST_DATA_DIR/,
    );
    // TOCTOU growth between lstatSync and readFileSync (> MAX_LEASE_FILE_BYTES) fails closed
    assert.equal(
      readHostPortLease({
        hostDataDir: fakeBase,
        fsApi: {
          lstatSync: (p) => (p === fakeLeaseFile ? makeStat({ isFile: true, size: 64 }) : makeStat({ isDir: true })),
          realpathSync: (p) => p,
          readFileSync: () => 'x'.repeat(MAX_LEASE_FILE_BYTES + 16),
        },
      }),
      null,
    );

    // 4. Valid lease file parsing + malformed / tampered payloads fail closed
    const leasesDir = path.join(realTmpDir, 'port-leases');
    await fs.mkdir(leasesDir, { recursive: true });
    const leasePath = path.join(leasesDir, 'antigravity-statusbar.json');

    const badPayloads = [
      '{not-json',
      '[]',
      'null',
      JSON.stringify({ schemaVersion: 2, pluginId: 'antigravity-statusbar', targets: {} }),
      JSON.stringify({ schemaVersion: 1, pluginId: 'other-plugin', targets: {} }),
      JSON.stringify({ schemaVersion: 1, pluginId: 'antigravity-statusbar', targets: null }),
      JSON.stringify({ schemaVersion: 1, pluginId: 'antigravity-statusbar', targets: {} }),
      JSON.stringify({ schemaVersion: 1, pluginId: 'antigravity-statusbar', targets: { 'antigravity-sidecar': null } }),
      JSON.stringify({
        schemaVersion: 1,
        pluginId: 'antigravity-statusbar',
        targets: {
          'antigravity-sidecar': {
            host: '127.0.0.1',
            port: 49201,
            origin: 'http://127.0.0.1:49201',
            leaseId: 12345,
            leaseToken: null,
          },
        },
      }),
      JSON.stringify({
        schemaVersion: 1,
        pluginId: 'antigravity-statusbar',
        targets: {
          'antigravity-sidecar': {
            host: '0.0.0.0',
            port: 49201,
            origin: 'http://127.0.0.1:49201',
            leaseId: 'lease-id-1234',
            leaseToken: 'lease-token-valid-16-chars-ok',
          },
        },
      }),
      JSON.stringify({
        schemaVersion: 1,
        pluginId: 'antigravity-statusbar',
        targets: {
          'antigravity-sidecar': {
            host: '127.0.0.1',
            port: 80,
            origin: 'http://127.0.0.1:80',
            leaseId: 'lease-id-1234',
            leaseToken: 'lease-token-valid-16-chars-ok',
          },
        },
      }),
      JSON.stringify({
        schemaVersion: 1,
        pluginId: 'antigravity-statusbar',
        targets: {
          'antigravity-sidecar': {
            host: '127.0.0.1',
            port: 49201,
            origin: 'http://127.0.0.1:49999',
            leaseId: 'lease-id-1234',
            leaseToken: 'lease-token-valid-16-chars-ok',
          },
        },
      }),
      JSON.stringify({
        schemaVersion: 1,
        pluginId: 'antigravity-statusbar',
        targets: {
          'antigravity-sidecar': {
            host: '127.0.0.1',
            port: 49201,
            origin: 'http://127.0.0.1:49201',
            leaseId: 'short',
            leaseToken: 'short',
          },
        },
      }),
    ];
    for (const raw of badPayloads) {
      await fs.writeFile(leasePath, raw, 'utf8');
      assert.equal(readHostPortLease({ hostDataDir: realTmpDir }), null);
    }

    const minimalLeaseDoc = {
      schemaVersion: 1,
      pluginId: 'antigravity-statusbar',
      targets: {
        'antigravity-sidecar': {
          host: '127.0.0.1',
          port: 49205,
          origin: 'http://127.0.0.1:49205',
          leaseId: 'lease-id-minimal-123456',
          leaseToken: 'lease-token-minimal-0123456789abcdef',
        },
      },
    };
    await fs.writeFile(leasePath, JSON.stringify(minimalLeaseDoc), 'utf8');
    const parsedMinimal = readHostPortLease({ hostDataDir: realTmpDir });
    assert.ok(parsedMinimal);
    assert.equal(parsedMinimal.preferredPort, null);
    assert.equal(parsedMinimal.allocatedAt, null);
    assert.equal(parsedMinimal.hostPid, null);
    assert.equal(parsedMinimal.hostInstanceId, null);

    const validLeaseDoc = {
      schemaVersion: 1,
      hostPid: process.pid,
      hostInstanceId: 'inst-abc123',
      pluginId: 'antigravity-statusbar',
      updatedAt: '2026-12-02T05:00:00.000Z',
      targets: {
        'antigravity-sidecar': {
          host: '127.0.0.1',
          port: 49201,
          origin: 'http://127.0.0.1:49201',
          leaseId: 'lease-id-0123456789abcdef',
          leaseToken: 'lease-token-0123456789abcdef0123456789abcdef',
          preferredPort: 18910,
          fallbackUsed: true,
          allocatedAt: '2026-12-02T05:00:00.000Z',
        },
      },
    };
    await fs.writeFile(leasePath, JSON.stringify(validLeaseDoc, null, 2), 'utf8');
    const parsedLease = readHostPortLease({ hostDataDir: realTmpDir });
    assert.ok(parsedLease);
    assert.equal(parsedLease.port, 49201);
    assert.equal(parsedLease.origin, 'http://127.0.0.1:49201');
    assert.equal(parsedLease.fallbackUsed, true);
    assert.equal(parsedLease.preferredPort, 18910);
    assert.ok(statHostPortLeaseFingerprint({ hostDataDir: realTmpDir }));

    // 5. Sidecar HTTP server broker lease verification & zero-race onLeaseMismatch refresh
    let rotatedLease = null;
    const sidecar = createSidecarServer({
      token: TEST_TOKEN,
      service: createFakeService(),
      port: 0,
      enableStaticUi: false,
      hostLease: parsedLease,
      onLeaseMismatch: () => rotatedLease,
    });
    const { port } = await sidecar.listen();
    try {
      const baseHeaders = {
        host: `127.0.0.1:${port}`,
        origin: `http://127.0.0.1:${port}`,
        'x-statusbar-token': TEST_TOKEN,
        'content-type': 'application/json',
      };

      // Valid broker headers -> 200
      const okBroker = await rawHttpRequest({
        port,
        method: 'POST',
        path: '/api/sessions',
        headers: {
          ...baseHeaders,
          'x-addon-host-broker': '1',
          'x-addon-host-plugin': 'antigravity-statusbar',
          'x-addon-host-port-target': 'antigravity-sidecar',
          'x-addon-host-lease-id': parsedLease.leaseId,
          'x-addon-host-lease-token': parsedLease.leaseToken,
        },
        body: '{}',
      });
      assert.equal(okBroker.status, 200);

      // Wrong/missing/forged lease headers when X-Addon-Host-Broker: 1 -> 403 FORBIDDEN_LEASE
      for (const badExtra of [
        { 'x-addon-host-broker': '1' },
        {
          'x-addon-host-broker': '1',
          'x-addon-host-plugin': 'other-plugin',
          'x-addon-host-port-target': 'antigravity-sidecar',
          'x-addon-host-lease-id': parsedLease.leaseId,
          'x-addon-host-lease-token': parsedLease.leaseToken,
        },
        {
          'x-addon-host-broker': '1',
          'x-addon-host-plugin': 'antigravity-statusbar',
          'x-addon-host-port-target': 'antigravity-sidecar',
          'x-addon-host-lease-id': parsedLease.leaseId,
          'x-addon-host-lease-token': 'forged-lease-token-of-valid-length-123',
        },
      ]) {
        const denied = await rawHttpRequest({
          port,
          method: 'POST',
          path: '/api/sessions',
          headers: { ...baseHeaders, ...badExtra },
          body: '{}',
        });
        assert.equal(denied.status, 403);
        assert.equal(JSON.parse(denied.body).error.code, 'FORBIDDEN_LEASE');
      }

      // Zero-race same-port rotation via onLeaseMismatch -> first request with rotated lease succeeds immediately
      rotatedLease = {
        ...parsedLease,
        leaseId: 'lease-id-rotated-9876543210',
        leaseToken: 'lease-token-rotated-9876543210fedcba9876543210',
      };
      const rotatedRes = await rawHttpRequest({
        port,
        method: 'POST',
        path: '/api/sessions',
        headers: {
          ...baseHeaders,
          'x-addon-host-broker': '1',
          'x-addon-host-plugin': 'antigravity-statusbar',
          'x-addon-host-port-target': 'antigravity-sidecar',
          'x-addon-host-lease-id': rotatedLease.leaseId,
          'x-addon-host-lease-token': rotatedLease.leaseToken,
        },
        body: '{}',
      });
      assert.equal(rotatedRes.status, 200);

      // Tokenless brokered request (NO x-statusbar-token) with valid lease headers MUST succeed (200)
      const tokenlessHeaders = {
        host: `127.0.0.1:${port}`,
        origin: `http://127.0.0.1:${port}`,
        'content-type': 'application/json',
      };
      const okTokenlessBroker = await rawHttpRequest({
        port,
        method: 'POST',
        path: '/api/sessions',
        headers: {
          ...tokenlessHeaders,
          'x-addon-host-broker': '1',
          'x-addon-host-plugin': 'antigravity-statusbar',
          'x-addon-host-port-target': 'antigravity-sidecar',
          'x-addon-host-lease-id': rotatedLease.leaseId,
          'x-addon-host-lease-token': rotatedLease.leaseToken,
        },
        body: '{}',
      });
      assert.equal(okTokenlessBroker.status, 200);

      // OPTIONS preflight must keep access-control-allow-headers strictly limited to content-type, x-statusbar-token
      const preflight = await rawHttpRequest({
        port,
        method: 'OPTIONS',
        path: '/api/sessions',
        headers: {
          host: `127.0.0.1:${port}`,
          origin: `http://127.0.0.1:${port}`,
        },
      });
      assert.equal(preflight.status, 204);
      assert.equal(preflight.headers['access-control-allow-headers'], 'content-type, x-statusbar-token');

      // Direct non-broker local API call with valid token still succeeds
      const directRes = await rawHttpRequest({
        port,
        method: 'POST',
        path: '/api/sessions',
        headers: baseHeaders,
        body: '{}',
      });
      assert.equal(directRes.status, 200);

      // v5.0.0 Fail-Closed: when activeLease is cleared to null and onLeaseMismatch returns null,
      // x-addon-host-broker: 1 MUST fail closed with 403 FORBIDDEN_LEASE (even if x-statusbar-token is present!)
      rotatedLease = null;
      sidecar.setHostLease({ pluginId: null, target: 123, leaseId: 456, leaseToken: null });
      const afterClearedLease = await rawHttpRequest({
        port,
        method: 'POST',
        path: '/api/sessions',
        headers: { ...baseHeaders, 'x-addon-host-broker': '1' },
        body: '{}',
      });
      assert.equal(afterClearedLease.status, 403);
      assert.equal(JSON.parse(afterClearedLease.body).error.code, 'FORBIDDEN_LEASE');

      // Revoked lease invalidation: when onLeaseMismatch() returns null on mismatch,
      // activeLease MUST be cleared immediately so the old revoked lease cannot be reused before next reconcile tick
      const validLeaseHeaders = {
        host: `127.0.0.1:${port}`,
        origin: `http://127.0.0.1:${port}`,
        'content-type': 'application/json',
        'x-addon-host-broker': '1',
        'x-addon-host-plugin': 'antigravity-statusbar',
        'x-addon-host-port-target': 'antigravity-sidecar',
        'x-addon-host-lease-id': 'lease-revoke-0001',
        'x-addon-host-lease-token': 'lease-revoke-token-0123456789abcdef01234567',
      };
      const liveLeaseObj = {
        pluginId: 'antigravity-statusbar',
        target: 'antigravity-sidecar',
        leaseId: 'lease-revoke-0001',
        leaseToken: 'lease-revoke-token-0123456789abcdef01234567',
      };
      sidecar.setHostLease(liveLeaseObj);
      rotatedLease = liveLeaseObj;
      // Forged wrong header when lease file still holds valid live lease -> 403, but valid lease stays intact
      const forgedWhileValid = await rawHttpRequest({
        port,
        method: 'POST',
        path: '/api/sessions',
        headers: { ...validLeaseHeaders, 'x-addon-host-lease-token': 'forged-wrong-token-aaaaaaaaaaaaaaaaaaaaaaaa' },
        body: '{}',
      });
      assert.equal(forgedWhileValid.status, 403);
      const validStillWorks = await rawHttpRequest({
        port,
        method: 'POST',
        path: '/api/sessions',
        headers: validLeaseHeaders,
        body: '{}',
      });
      assert.equal(validStillWorks.status, 200, 'Valid lease must stay intact when onLeaseMismatch confirms active lease');

      // Now lease file is removed (onLeaseMismatch returns null): mismatch immediately clears activeLease
      rotatedLease = null;
      const triggerRevoke = await rawHttpRequest({
        port,
        method: 'POST',
        path: '/api/sessions',
        headers: { ...validLeaseHeaders, 'x-addon-host-lease-token': 'forged-wrong-token-bbbbbbbbbbbbbbbbbbbbbbbb' },
        body: '{}',
      });
      assert.equal(triggerRevoke.status, 403);
      const reuseOldAfterRevoke = await rawHttpRequest({
        port,
        method: 'POST',
        path: '/api/sessions',
        headers: validLeaseHeaders,
        body: '{}',
      });
      assert.equal(reuseOldAfterRevoke.status, 403, 'Revoked activeLease must be invalidated immediately on null onLeaseMismatch');
      assert.equal(JSON.parse(reuseOldAfterRevoke.body).error.code, 'FORBIDDEN_LEASE');

      // Boot-order race recovery: activeLease === null -> single onLeaseMismatch() reload succeeds (200)
      let reloadCalls = 0;
      const bootRaceLease = {
        pluginId: 'antigravity-statusbar',
        target: 'antigravity-sidecar',
        leaseId: 'lease-boot-race-1234567890',
        leaseToken: 'lease-boot-race-token-1234567890abcdef123456',
      };
      const bootSidecar = createSidecarServer({
        token: TEST_TOKEN,
        service: createFakeService(),
        hostLease: null,
        onLeaseMismatch: () => {
          reloadCalls += 1;
          return bootRaceLease;
        },
      });
      const { port: bootPort } = await bootSidecar.listen();
      try {
        const bootOk = await rawHttpRequest({
          port: bootPort,
          method: 'POST',
          path: '/api/sessions',
          headers: {
            host: `127.0.0.1:${bootPort}`,
            origin: `http://127.0.0.1:${bootPort}`,
            'content-type': 'application/json',
            'x-addon-host-broker': '1',
            'x-addon-host-plugin': bootRaceLease.pluginId,
            'x-addon-host-port-target': bootRaceLease.target,
            'x-addon-host-lease-id': bootRaceLease.leaseId,
            'x-addon-host-lease-token': bootRaceLease.leaseToken,
          },
          body: '{}',
        });
        assert.equal(bootOk.status, 200);
        assert.equal(reloadCalls, 1, 'Boot-order activeLease===null must perform single lazy reload');
      } finally {
        await bootSidecar.close();
      }
    } finally {
      await sidecar.close();
    }
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test('TC-SIDECAR-ADS-01: static asset path jail blocks Windows NTFS ADS colons, ::$DATA, encoded colons, and reserved DOS device segments with 400 before filesystem lookup', async () => {
  const uiRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'statusbar-static-ads-'));
  const uiRootReal = await fs.realpath(uiRoot);
  try {
    await fs.writeFile(path.join(uiRoot, 'index.html'), '<!doctype html><title>ok</title>', 'utf8');
    await fs.writeFile(path.join(uiRoot, 'styles.css'), 'body { color: #fff; }', 'utf8');
    await fs.writeFile(path.join(uiRoot, 'note.txt'), 'plain-note', 'utf8');

    const adsPath = path.join(uiRoot, 'note.txt:evil.js');
    try {
      await fs.writeFile(adsPath, 'console.log("ads-served");', 'utf8');
      const writtenAds = await fs.readFile(adsPath, 'utf8');
      assert.equal(writtenAds, 'console.log("ads-served");');
    } catch (adsErr) {
      if (adsErr?.code !== 'EINVAL' && adsErr?.code !== 'ENOENT' && adsErr?.code !== 'EPERM') {
        throw adsErr;
      }
    }

    const sidecar = createSidecarServer({
      token: TEST_TOKEN,
      service: createFakeService(),
      uiRootDir: uiRoot,
      enableStaticUi: true,
    });
    const { port } = await sidecar.listen();
    const validHost = `127.0.0.1:${port}`;

    try {
      // Baseline: allowed MIME returns 200, disallowed .txt returns 403
      const okHtml = await rawHttpRequest({
        port,
        method: 'GET',
        path: '/index.html',
        headers: { host: validHost },
      });
      assert.equal(okHtml.status, 200);
      assert.equal(okHtml.headers['content-type'], 'text/html; charset=utf-8');

      const blockedTxt = await rawHttpRequest({
        port,
        method: 'GET',
        path: '/note.txt',
        headers: { host: validHost },
      });
      assert.equal(blockedTxt.status, 403);

      // NTFS ADS colons (real stream, ::$DATA, encoded %3a/%3A, and nonexistent ADS) MUST return 400 (never 200 or 404)
      const colonPaths = [
        '/note.txt:evil.js',
        '/note.txt%3aevil.js',
        '/note.txt%3Aevil.js',
        '/index.html::$DATA',
        '/note.txt::$DATA',
        '/index.html:stream.js',
        '/styles.css:ads.css',
        '/:hidden.js',
      ];
      for (const reqPath of colonPaths) {
        const res = await rawHttpRequest({
          port,
          method: 'GET',
          path: reqPath,
          headers: { host: validHost },
        });
        assert.equal(res.status, 400, `Expected 400 (not 200/404) for colon/ADS path ${reqPath}, got ${res.status}`);
        assert.equal(res.body.includes('ads-served'), false, `ADS payload must never be served for ${reqPath}`);
      }

      // Windows reserved DOS device names MUST return 400 before path.resolve/realpathSync
      const reservedDevicePaths = [
        '/CON',
        '/CON.js',
        '/con.html',
        '/PRN.css',
        '/aux.js',
        '/sub/NUL.html',
        '/COM1.js',
        '/LPT9.svg',
        '/COM1%20.js',
        '/NUL..',
      ];
      for (const reqPath of reservedDevicePaths) {
        const res = await rawHttpRequest({
          port,
          method: 'GET',
          path: reqPath,
          headers: { host: validHost },
        });
        assert.equal(res.status, 400, `Expected 400 for reserved DOS device path ${reqPath}, got ${res.status}`);
      }

      // Direct unit assertions on exported resolveStaticAssetPath
      assert.deepEqual(resolveStaticAssetPath('/note.txt:evil.js', uiRootReal), { ok: false, status: 400 });
      assert.deepEqual(resolveStaticAssetPath('/index.html::$DATA', uiRootReal), { ok: false, status: 400 });
      assert.deepEqual(resolveStaticAssetPath('/CON.js', uiRootReal), { ok: false, status: 400 });
      assert.deepEqual(resolveStaticAssetPath('/sub/nul.css', uiRootReal), { ok: false, status: 400 });
      const validAsset = resolveStaticAssetPath('/index.html', uiRootReal);
      assert.equal(validAsset.ok, true);
      assert.equal(validAsset.ext, '.html');
    } finally {
      await sidecar.close();
    }
  } finally {
    await fs.rm(uiRoot, { recursive: true, force: true });
  }
});
