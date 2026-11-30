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
import { createSidecarServer } from '../../src/adapters/antigravity/sidecar-entry.mjs';
import { createJsonSettingsStore } from '../../src/adapters/storage/json-settings-store.mjs';
import { createStatusbarService } from '../../src/core/app/statusbar-service.mjs';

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
    // 1. Static GET with evil/malformed/mismatched-port/portless Host headers -> 403 (F8-F9, I-0039)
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

    // 5. Non-POST/OPTIONS on /api/* -> 405 Method Not Allowed & ZERO CORS headers (F8-F9)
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
