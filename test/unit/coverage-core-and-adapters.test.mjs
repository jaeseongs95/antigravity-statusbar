import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import test from 'node:test';

import { acquireDirLock } from '../../src/adapters/storage/fs-atomic-lock.mjs';

import {
  createAntigravityCompactionAdapter,
  resolveSafeAgentApiExe,
} from '../../src/adapters/antigravity/compaction-adapter.mjs';
import {
  createLsTransport,
  encodeConnectFrame,
  parseLoopbackLsAddress,
} from '../../src/adapters/antigravity/ls-transport.mjs';
import {
  createSidecarServer,
  resolveStaticAssetPath,
  startSidecar,
} from '../../src/adapters/antigravity/sidecar-entry.mjs';
import {
  createAntigravityTelemetryAdapter,
  mapQuotaSummary,
  mapSessionTelemetry,
  normalizeResetTime,
} from '../../src/adapters/antigravity/telemetry-mapper.mjs';
import { createJsonSettingsStore } from '../../src/adapters/storage/json-settings-store.mjs';
import { createStatusbarService } from '../../src/core/app/statusbar-service.mjs';
import { DomainError, ERROR_CODES } from '../../src/core/i18n/error-codes.mjs';
import {
  MAX_CUSTOM_BUTTONS,
  normalizeAutoCompactWhileRunning,
  validateAddonDescriptor,
  validateCompactPrompt,
  validateCustomButtons,
  validateDisabledAddonIds,
  validateSessionId,
} from '../../src/core/model/context-policy.mjs';
import { veridgerKind } from '@jaeseongs95/veridger-test-adapter/veridger-sdk.js';

veridgerKind('UNIT');

const TEST_TOKEN = 'a'.repeat(32);

async function createTempDir(prefix) {
  return fs.mkdtemp(path.join(os.tmpdir(), prefix));
}

async function startHttpServer(handler) {
  const server = http.createServer(handler);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  return {
    server,
    port: addr.port,
    address: `http://127.0.0.1:${addr.port}`,
    close: () =>
      new Promise((resolve) => {
        if (typeof server.closeAllConnections === 'function') {
          server.closeAllConnections();
        }
        server.close(() => resolve());
      }),
  };
}

function sendRawHttp({ port, method = 'POST', reqPath = '/', headers = {}, body = '' }) {
  return new Promise((resolve, reject) => {
    const bodyBuf = Buffer.from(body, 'utf8');
    const finalHeaders = { ...headers };
    if (bodyBuf.length > 0 && !finalHeaders['content-length']) {
      finalHeaders['content-length'] = String(bodyBuf.length);
    }
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        method,
        path: reqPath,
        headers: finalHeaders,
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          resolve({
            status: res.statusCode,
            headers: res.headers,
            text: Buffer.concat(chunks).toString('utf8'),
          });
        });
      },
    );
    req.on('error', reject);
    if (bodyBuf.length > 0) req.write(bodyBuf);
    req.end();
  });
}

test('COV-POLICY: context-policy validation error and normalization branches', () => {
  assert.throws(() => validateSessionId(123), (e) => e.code === ERROR_CODES.INVALID_SESSION_ID);
  assert.throws(() => validateCompactPrompt(42), (e) => e.code === ERROR_CODES.INVALID_SETTINGS_PATCH);

  assert.equal(normalizeAutoCompactWhileRunning(null), 'resume');
  assert.equal(normalizeAutoCompactWhileRunning(undefined), 'resume');
  assert.equal(normalizeAutoCompactWhileRunning(''), 'resume');
  assert.equal(normalizeAutoCompactWhileRunning('DEFER'), 'defer');
  assert.throws(
    () => normalizeAutoCompactWhileRunning(123),
    (e) => e.code === ERROR_CODES.INVALID_SETTINGS_PATCH,
  );
  assert.throws(
    () => normalizeAutoCompactWhileRunning('invalid'),
    (e) => e.code === ERROR_CODES.INVALID_SETTINGS_PATCH,
  );

  assert.throws(() => validateAddonDescriptor(null), (e) => e.code === ERROR_CODES.INVALID_SETTINGS_PATCH);
  assert.throws(() => validateAddonDescriptor([]), (e) => e.code === ERROR_CODES.INVALID_SETTINGS_PATCH);
  assert.throws(
    () => validateAddonDescriptor({ id: 'btn1', label: '', command: '/x' }),
    (e) => e.code === ERROR_CODES.INVALID_SETTINGS_PATCH,
  );
  assert.throws(
    () => validateAddonDescriptor({ id: 'btn1', label: 'A'.repeat(40), command: '/x' }),
    (e) => e.code === ERROR_CODES.INVALID_SETTINGS_PATCH,
  );
  assert.throws(
    () => validateAddonDescriptor({ id: 'btn1', label: 'OK', command: '' }),
    (e) => e.code === ERROR_CODES.INVALID_SETTINGS_PATCH,
  );
  assert.throws(
    () => validateAddonDescriptor({ id: 'btn1', label: 'OK', command: 'bad\0cmd' }),
    (e) => e.code === ERROR_CODES.INVALID_SETTINGS_PATCH,
  );

  const normalized = validateAddonDescriptor({
    id: 'btn1',
    label: 'Plan',
    command: '/plan',
    description: 'Run plan',
    slot: 'left',
    order: 2000,
    enabled: false,
    source: 'plugin',
  });
  assert.equal(normalized.slot, 'left');
  assert.equal(normalized.order, 999);
  assert.equal(normalized.enabled, false);
  assert.equal(normalized.source, 'plugin');
  assert.equal(
    validateAddonDescriptor({ id: 'btn2', label: 'User', command: '/u', source: 'user' }).source,
    'user',
  );
  assert.equal(
    validateAddonDescriptor({ id: 'btn3', label: 'Other', command: '/o', source: 'weird' }).source,
    'agent',
  );

  assert.throws(() => validateCustomButtons('nope'), (e) => e.code === ERROR_CODES.INVALID_SETTINGS_PATCH);
  const tooMany = Array.from({ length: MAX_CUSTOM_BUTTONS + 1 }, (_, i) => ({
    id: `b${i}`,
    label: `B${i}`,
    command: `/cmd${i}`,
  }));
  assert.throws(() => validateCustomButtons(tooMany), (e) => e.code === ERROR_CODES.INVALID_SETTINGS_PATCH);

  assert.throws(
    () => validateDisabledAddonIds('nope'),
    (e) => e.code === ERROR_CODES.INVALID_SETTINGS_PATCH,
  );
  assert.deepEqual(validateDisabledAddonIds(['a', 'a', 'b']), ['a', 'b']);
});

test('COV-STORAGE: json-settings-store invalid root, corrupt fields, full patch fields, and ELOCKED timeout', async () => {
  assert.throws(
    () => createJsonSettingsStore({ dataDir: '' }),
    (e) => e.code === ERROR_CODES.STORAGE_IO_ERROR,
  );

  const dir = await createTempDir('agy-cov-store-');
  try {
    const store = createJsonSettingsStore({ dataDir: dir, lockRetries: 0 });

    // Non-object root JSON -> corrupt backup & clean default recovery
    await fs.writeFile(store.settingsPath, '["not-an-object"]', 'utf8');
    const fromArray = await store.read();
    assert.equal(fromArray.locale, 'en');

    // Corrupt individual fields fall back cleanly without discarding valid fields
    await fs.writeFile(
      store.settingsPath,
      JSON.stringify({
        locale: 'invalid-locale',
        defaultCustomLimit: 9999999,
        autoCompact: false,
        autoCompactWhileRunning: 'bogus',
        compactPrompt: 'bad\0prompt',
        customButtons: [{ id: 'bad id!', label: 'x', command: '/x' }],
        disabledRuntimeAddonIds: ['bad id!'],
      }),
      'utf8',
    );
    const recovered = await store.read();
    assert.equal(recovered.locale, 'en');
    assert.equal(recovered.defaultCustomLimit, null);
    assert.equal(recovered.autoCompact, false);
    assert.equal(recovered.autoCompactWhileRunning, 'resume');
    assert.equal(recovered.compactPrompt, '');
    assert.deepEqual(recovered.customButtons, []);
    assert.deepEqual(recovered.disabledRuntimeAddonIds, []);

    // Exercise all update patch fields
    const updated = await store.update({
      autoCompact: false,
      autoCompactWhileRunning: 'defer',
      compactPrompt: 'Focus on edits',
      customButtons: [
        { id: 'b1', label: 'One', command: '/one' },
        { id: 'b2', label: 'Two', command: '/two' },
      ],
      disabledRuntimeAddonIds: ['rt1'],
    });
    assert.equal(updated.autoCompact, false);
    assert.equal(updated.autoCompactWhileRunning, 'defer');
    assert.equal(updated.compactPrompt, '');
    assert.equal(updated.customButtons.length, 2);
    assert.deepEqual(updated.disabledRuntimeAddonIds, ['rt1']);

    // addonToggle updates matching button and leaves non-matching untouched; addonRemove accepts string id
    const toggled = await store.update({ addonToggle: { id: 'b1', enabled: false, runtime: false } });
    assert.equal(toggled.customButtons.find((b) => b.id === 'b1').enabled, false);
    assert.equal(toggled.customButtons.find((b) => b.id === 'b2').enabled, true);
    const removed = await store.update({ addonRemove: 'b1' });
    assert.deepEqual(removed.customButtons.map((b) => b.id), ['b2']);

    // Pre-acquire lockfile to trigger ELOCKED -> STORAGE_LOCK_TIMEOUT
    const release = await acquireDirLock(dir);
    try {
      await assert.rejects(
        () => store.update({ locale: 'en' }),
        (e) => e.code === ERROR_CODES.STORAGE_LOCK_TIMEOUT && e.httpStatus === 503,
      );
    } finally {
      await release();
    }
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('COV-COMPACTION: compaction-adapter edge paths, 64KB truncation, sendCommand, and dispose/disposeSync', async () => {
  const tmpDir = await createTempDir('agy-cov-compact-');
  const fakeExe = path.join(tmpDir, 'agentapi.exe');
  await fs.writeFile(fakeExe, 'stub', 'utf8');

  try {
    assert.equal(resolveSafeAgentApiExe(null), null);
    assert.equal(resolveSafeAgentApiExe('   '), null);
    assert.equal(resolveSafeAgentApiExe('relative/path.exe'), null);
    assert.equal(resolveSafeAgentApiExe('\\\\server\\share\\exe'), null);
    assert.equal(resolveSafeAgentApiExe('//server/share/exe'), null);
    assert.equal(resolveSafeAgentApiExe(tmpDir), null);
    assert.equal(resolveSafeAgentApiExe(path.join(tmpDir, 'missing.exe')), null);
    assert.ok(resolveSafeAgentApiExe(fakeExe));

    const makeFakeChild = ({ exitCode = null, signalCode = null, killImpl } = {}) => {
      const child = new EventEmitter();
      child.stdout = new PassThrough();
      child.stderr = new PassThrough();
      child.exitCode = exitCode;
      child.signalCode = signalCode;
      child.kill =
        killImpl ||
        ((sig) => {
          child.signalCode = sig;
          child.emit('exit', null, sig);
          child.emit('close', null, sig);
          return true;
        });
      return child;
    };

    // 1. spawnFn synchronous throw
    const throwAdapter = createAntigravityCompactionAdapter({
      lsTransport: {
        async callUnaryRpc() {
          throw new Error('rpc down');
        },
      },
      agentApiExePath: fakeExe,
      spawnFn() {
        throw new Error('sync spawn boom');
      },
    });
    const syncThrowRes = await throwAdapter.compactSession('s1');
    assert.equal(syncThrowRes.accepted, false);
    assert.match(syncThrowRes.reason, /sync spawn boom/);

    // 2. 64KB stderr truncation + child error + ambiguous AbortError
    let mode = 'trunc';
    const spawnAdapter = createAntigravityCompactionAdapter({
      lsTransport: {
        async callUnaryRpc() {
          throw new Error('rpc failed');
        },
      },
      agentApiExePath: fakeExe,
      spawnFn() {
        const child = makeFakeChild();
        queueMicrotask(() => {
          if (mode === 'trunc') {
            child.stderr.write(Buffer.alloc(40 * 1024, 'a'));
            child.stderr.write(Buffer.alloc(40 * 1024, 'b'));
            child.stderr.write(Buffer.alloc(1024, 'c'));
            child.exitCode = 2;
            child.emit('close', 2);
          } else if (mode === 'abort') {
            const err = new Error('aborted');
            err.name = 'AbortError';
            child.emit('error', err);
          } else if (mode === 'genericErr') {
            child.emit('error', new Error('enoent'));
          }
        });
        return child;
      },
    });

    const truncRes = await spawnAdapter.compactSession('s1');
    assert.equal(truncRes.accepted, false);
    assert.match(truncRes.reason, /\[truncated\]/);

    mode = 'abort';
    const abortRes = await spawnAdapter.sendCommand('s1', '/hello');
    assert.equal(abortRes.accepted, false);
    assert.equal(abortRes.ambiguous, true);

    mode = 'genericErr';
    const genericRes = await spawnAdapter.sendCommand('s1', '/hello');
    assert.equal(genericRes.accepted, false);
    assert.match(genericRes.reason, /enoent/);

    // 3. sendCommand /compact & /compact prompt routing + RPC timeout ambiguity
    const rpcCalls = [];
    const rpcAdapter = createAntigravityCompactionAdapter({
      lsTransport: {
        async callUnaryRpc(method, payload) {
          rpcCalls.push({ method, payload });
          if (payload.cascadeId === 'timeout-504') {
            throw new DomainError(ERROR_CODES.TELEMETRY_UNAVAILABLE, 504, 'slow');
          }
          if (payload.cascadeId === 'timeout-abort') {
            const e = new Error('aborted');
            e.name = 'AbortError';
            throw e;
          }
          if (payload.cascadeId === 'timeout-msg') {
            const e = new Error('Request timed out');
            e.name = 'TimeoutError';
            throw e;
          }
          if (payload.cascadeId === 'prose-only-timeout') {
            throw new Error('Upstream message mentions timed out without code');
          }
          return {};
        },
      },
      agentApiExePath: null,
    });
    const expectedPureCompactItems = [
      {
        item: {
          slashCommand: {
            info: {
              name: 'compact',
              type: 'SLASH_COMMAND_TYPE_SYSTEM',
              icon: 'collapse_all',
            },
          },
        },
      },
    ];
    assert.equal((await rpcAdapter.sendCommand('s1', '/compact')).accepted, true);
    assert.equal((await rpcAdapter.sendCommand('s1', '/compact keep summary')).accepted, true);
    assert.equal((await rpcAdapter.compactSession('timeout-504')).ambiguous, true);
    assert.equal((await rpcAdapter.compactSession('timeout-abort')).ambiguous, true);
    assert.equal((await rpcAdapter.sendCommand('timeout-msg', '/status')).ambiguous, true);
    assert.equal((await rpcAdapter.sendCommand('prose-only-timeout', '/status')).ambiguous, undefined);
    assert.equal(rpcCalls.length, 6);
    assert.equal(rpcCalls[0].method, 'SendUserCascadeMessage');
    assert.deepEqual(rpcCalls[0].payload.items, expectedPureCompactItems);
    assert.equal(rpcCalls[1].method, 'SendUserCascadeMessage');
    assert.deepEqual(rpcCalls[1].payload.items, expectedPureCompactItems);
    assert.equal('text' in rpcCalls[1].payload.items[0].item, false);
    assert.equal(rpcCalls[2].payload.cascadeId, 'timeout-504');
    assert.equal(rpcCalls[3].payload.cascadeId, 'timeout-abort');
    assert.deepEqual(rpcCalls[4].payload.items, [{ text: '/status' }]);

    // 4. dispose() edge branches (dead child, SIGTERM throws, SIGKILL escalation, SIGKILL throws) + disposeSync()
    const liveChildren = [];
    const disposeAdapter = createAntigravityCompactionAdapter({
      lsTransport: {
        async callUnaryRpc() {
          throw new Error('fail');
        },
      },
      agentApiExePath: fakeExe,
      fallbackTimeoutMs: 5_000,
      spawnFn(_exe, args) {
        const sid = args[2];
        const signals = [];
        let child;
        if (sid === 'dead') {
          child = makeFakeChild({
            exitCode: 0,
            killImpl(sig) {
              signals.push(sig);
              return true;
            },
          });
        } else if (sid === 'term-throws') {
          child = makeFakeChild({
            killImpl(sig) {
              signals.push(sig);
              throw new Error('ESRCH');
            },
          });
        } else if (sid === 'sigkill-throws') {
          child = makeFakeChild({
            killImpl(sig) {
              signals.push(sig);
              if (sig === 'SIGKILL') throw new Error('EPERM');
              return true;
            },
          });
        } else {
          child = makeFakeChild({
            killImpl(sig) {
              signals.push(sig);
              return true;
            },
          });
        }
        liveChildren.push({ sid, child, signals });
        return child;
      },
    });
    try {
      void disposeAdapter.compactSession('dead');
      void disposeAdapter.compactSession('term-throws');
      void disposeAdapter.compactSession('sigkill-throws');
      void disposeAdapter.compactSession('stubborn');
      await new Promise((r) => setImmediate(r));
      assert.equal(disposeAdapter.activeChildCount, 4);
      await disposeAdapter.dispose({ graceMs: 15 });
      assert.equal(disposeAdapter.activeChildCount, 0);
      assert.equal(liveChildren.length, 4);
      assert.deepEqual(liveChildren[0].signals, [], 'Already-exited child must not receive kill signals');
      assert.deepEqual(liveChildren[1].signals, ['SIGTERM'], 'SIGTERM ESRCH must resolve immediately without sending SIGKILL');
      assert.deepEqual(liveChildren[2].signals, ['SIGTERM', 'SIGKILL'], 'sigkill-throws child must receive SIGTERM then SIGKILL');
      assert.deepEqual(liveChildren[3].signals, ['SIGTERM', 'SIGKILL'], 'stubborn child must escalate from SIGTERM to SIGKILL');

      // disposeSync with live child whose kill throws
      void disposeAdapter.compactSession('term-throws');
      await new Promise((r) => setImmediate(r));
      assert.equal(disposeAdapter.activeChildCount, 1);
      disposeAdapter.disposeSync();
      assert.equal(disposeAdapter.activeChildCount, 0);
      assert.equal(liveChildren.length, 5);
      assert.deepEqual(liveChildren[4].signals, ['SIGKILL'], 'disposeSync must escalate immediately with SIGKILL');
    } finally {
      disposeAdapter.disposeSync();
    }
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test('COV-TRANSPORT: ls-transport unary, stream, oversize tail search, steps, and quota backoff', async () => {
  // parseLoopbackLsAddress error cases
  assert.throws(() => parseLoopbackLsAddress(''), (e) => e.code === ERROR_CODES.TELEMETRY_UNAVAILABLE);
  assert.throws(() => parseLoopbackLsAddress(null), (e) => e.code === ERROR_CODES.TELEMETRY_UNAVAILABLE);
  assert.throws(
    () => parseLoopbackLsAddress('http://[::1]:bad'),
    (e) => e.code === ERROR_CODES.TELEMETRY_UNAVAILABLE,
  );
  assert.throws(
    () => parseLoopbackLsAddress('http://127.0.0.1'),
    (e) => e.code === ERROR_CODES.TELEMETRY_UNAVAILABLE,
  );
  assert.throws(
    () => parseLoopbackLsAddress('http://127.0.0.1:0'),
    (e) => e.code === ERROR_CODES.TELEMETRY_UNAVAILABLE,
  );
  assert.equal(parseLoopbackLsAddress('[::1]:1234').hostname, '::1');
  assert.equal(encodeConnectFrame(null).readUInt32BE(1), 2);

  let mode = 'ok';
  let quotaCalls = 0;
  let metaHandler = null;
  let stepsHandler = null;

  const mock = await startHttpServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const url = req.url || '';
      if (url.endsWith('/Redirect')) {
        res.writeHead(302, { location: 'http://127.0.0.1/' });
        res.end();
        return;
      }
      if (url.endsWith('/Oversize')) {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(Buffer.alloc(4 * 1024 * 1024 + 128, 'x'));
        return;
      }
      if (url.endsWith('/RateLimit')) {
        res.writeHead(429, { 'content-type': 'application/json' });
        res.end('{}');
        return;
      }
      if (url.endsWith('/BadJson')) {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end('{not-json');
        return;
      }
      if (url.endsWith('/EmptyOk')) {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end('');
        return;
      }
      if (url.endsWith('/Timeout')) {
        // intentionally keep open until client times out
        return;
      }
      if (url.endsWith('/DropMid')) {
        res.writeHead(200, { 'content-type': 'application/json', 'content-length': '100' });
        res.write('{"partial":');
        res.socket?.destroy();
        return;
      }
      if (url.endsWith('/StreamCompressed')) {
        res.writeHead(200, { 'content-type': 'application/connect+json' });
        const f = encodeConnectFrame({ ok: true });
        f[0] = 0x01;
        res.end(f);
        return;
      }
      if (url.endsWith('/StreamTrailer')) {
        res.writeHead(200, { 'content-type': 'application/connect+json' });
        const f = encodeConnectFrame({ error: { message: 'stream ended' } });
        f[0] = 0x02;
        res.end(f);
        return;
      }
      if (url.endsWith('/StreamBadJson')) {
        res.writeHead(200, { 'content-type': 'application/connect+json' });
        const payload = Buffer.from('{bad', 'utf8');
        const frame = Buffer.alloc(5 + payload.length);
        frame[0] = 0x00;
        frame.writeUInt32BE(payload.length, 1);
        payload.copy(frame, 5);
        res.end(frame);
        return;
      }
      if (url.endsWith('/StreamEarlyEnd')) {
        res.writeHead(200, { 'content-type': 'application/connect+json' });
        res.end(Buffer.from([0x00, 0x00, 0x00, 0x00, 0x10, 0x7b]));
        return;
      }
      if (url.endsWith('/StreamSplit')) {
        res.writeHead(200, { 'content-type': 'application/connect+json' });
        const f = encodeConnectFrame({ split: true });
        res.write(f.subarray(0, 3));
        setTimeout(() => res.end(f.subarray(3)), 5);
        return;
      }
      if (url.endsWith('/GetCascadeTrajectoryGeneratorMetadata')) {
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
        metaHandler(body, res);
        return;
      }
      if (url.endsWith('/GetCascadeTrajectorySteps')) {
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
        stepsHandler(body, res);
        return;
      }
      if (url.endsWith('/RetrieveUserQuotaSummary')) {
        quotaCalls += 1;
        if (mode === 'quota-proto') {
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(
            JSON.stringify({
              response: {
                groups: [
                  {
                    buckets: [
                      { remainingFraction: 1, resetTime: { seconds: 1, nanos: 0 } },
                      {
                        remaining: { case: 'remainingFraction', value: 0.4 },
                        resetTime: { seconds: 1000, nanos: 500_000_000 },
                      },
                    ],
                  },
                ],
              },
            }),
          );
          return;
        }
        if (mode === 'quota-429') {
          res.writeHead(429, { 'content-type': 'application/json' });
          res.end('{}');
          return;
        }
        res.writeHead(500, { 'content-type': 'application/json' });
        res.end('{}');
        return;
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end('{}');
    });
  });

  try {
    let now = 1_000_000;
    const transport = createLsTransport({
      lsAddress: mock.address,
      csrfToken: 'csrf-123',
      clock: () => now,
    });

    // Unary error paths
    await assert.rejects(() => transport.callUnaryRpc('Redirect'), (e) => e.httpStatus === 502);
    await assert.rejects(
      () => transport.callUnaryRpc('Oversize'),
      (e) => e.details?.reason === 'RESPONSE_CAP_EXCEEDED',
    );
    await assert.rejects(() => transport.callUnaryRpc('RateLimit'), (e) => e.httpStatus === 429);
    await assert.rejects(() => transport.callUnaryRpc('BadJson'), (e) => e.httpStatus === 502);
    assert.deepEqual(await transport.callUnaryRpc('EmptyOk'), {});
    await assert.rejects(
      () => transport.callUnaryRpc('Timeout', {}, { timeoutMs: 25 }),
      (e) => e.httpStatus === 504,
    );
    await assert.rejects(() => transport.callUnaryRpc('DropMid'), (e) => e.httpStatus === 502);

    // Stream error paths + split chunk success
    await assert.rejects(
      () => transport.readFirstStreamFrame('StreamCompressed'),
      (e) => /compressed/i.test(e.message),
    );
    await assert.rejects(
      () => transport.readFirstStreamFrame('StreamTrailer'),
      (e) => /stream ended/i.test(e.message),
    );
    await assert.rejects(
      () => transport.readFirstStreamFrame('StreamBadJson'),
      (e) => /invalid JSON/i.test(e.message),
    );
    await assert.rejects(
      () => transport.readFirstStreamFrame('StreamEarlyEnd'),
      (e) => /before first frame/i.test(e.message),
    );
    await assert.rejects(
      () => transport.readFirstStreamFrame('Timeout', {}, { timeoutMs: 25 }),
      (e) => e.httpStatus === 504,
    );
    assert.deepEqual(await transport.readFirstStreamFrame('StreamSplit'), { split: true });

    // Connection refused on unreachable closed port
    const deadServer = await startHttpServer((_req, res) => res.end());
    const deadPort = deadServer.port;
    await deadServer.close();
    const deadTransport = createLsTransport({ lsAddress: `http://127.0.0.1:${deadPort}` });
    await assert.rejects(() => deadTransport.callUnaryRpc('Any'), (e) => e.httpStatus === 502);
    await assert.rejects(() => deadTransport.readFirstStreamFrame('Any'), (e) => e.httpStatus === 502);

    // getTailGeneratorMetadata: fast path, LRU > 64 eviction, cachedBase fallback, exponential + binary search
    const recordedMetaOffsets = [];
    const twentyFiveMetaItems = Array.from({ length: 25 }, () => ({
      chatModel: { model: 'g4', usage: { inputTokens: 100 } },
    }));
    metaHandler = (body, res) => {
      recordedMetaOffsets.push({ cascadeId: body.cascadeId, offset: body.generatorMetadataOffset });
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ generatorMetadata: twentyFiveMetaItems }));
    };
    for (let i = 0; i < 66; i += 1) {
      await transport.getTailGeneratorMetadata(`lru-${i}`, null);
    }
    // Verify 64-entry LRU eviction: lru-0 was evicted (re-probes from offset 0), while lru-65 is cached (starts at base-20 = 5)
    recordedMetaOffsets.length = 0;
    await transport.getTailGeneratorMetadata('lru-0', null);
    assert.equal(recordedMetaOffsets[0].cascadeId, 'lru-0');
    assert.equal(recordedMetaOffsets[0].offset, 0, 'Evicted session lru-0 must restart from offset 0');

    recordedMetaOffsets.length = 0;
    await transport.getTailGeneratorMetadata('lru-65', null);
    assert.equal(recordedMetaOffsets[0].cascadeId, 'lru-65');
    assert.equal(recordedMetaOffsets[0].offset, 5, 'Retained session lru-65 must start from cached base - 20');

    // Explicit base returns empty when all offsets return []
    metaHandler = (_body, res) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ generatorMetadata: [] }));
    };
    assert.deepEqual(await transport.getTailGeneratorMetadata('empty-explicit', 50), []);

    // Cached base becomes stale/empty -> clears cache and falls back to offset=0
    assert.deepEqual(await transport.getTailGeneratorMetadata('lru-65', null), []);

    // Exponential probe hitting non-chatModel slice -> wider backOffset succeeds
    metaHandler = (body, res) => {
      const off = body.generatorMetadataOffset;
      if (off === 0) {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(Buffer.alloc(4 * 1024 * 1024 + 64, 'a'));
        return;
      }
      if (off === 256) {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ generatorMetadata: [{ other: true }] }));
        return;
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify({
          generatorMetadata: [{ metadata: { case: 'chatModel', value: { modelDisplayName: 'M' } } }],
        }),
      );
    };
    const widened = await transport.getTailGeneratorMetadata('exp-widen', null);
    assert.equal(widened.length, 1);

    // Exponential probe -> highEmpty -> binary search lands on tail
    metaHandler = (body, res) => {
      const off = body.generatorMetadataOffset;
      if (off < 150) {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(Buffer.alloc(4 * 1024 * 1024 + 64, 'a'));
        return;
      }
      if (off >= 200) {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ generatorMetadata: [] }));
        return;
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify({
          generatorMetadata: [{ chatModel: { model: 'bin-found' } }],
        }),
      );
    };
    const binFound = await transport.getTailGeneratorMetadata('exp-bin', null);
    assert.equal(binFound[0].chatModel.model, 'bin-found');

    // getTailTrajectorySteps: invalid count, oversize retry succeeding, and oversize exhausting
    assert.deepEqual(await transport.getTailTrajectorySteps('s1', 0), { stepOffset: 0, steps: [] });
    stepsHandler = (body, res) => {
      if (body.stepOffset < 90) {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(Buffer.alloc(4 * 1024 * 1024 + 64, 'z'));
        return;
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ steps: [{ type: 'STEP' }] }));
    };
    const stepRes = await transport.getTailTrajectorySteps('s1', 100);
    assert.equal(stepRes.steps.length, 1);

    stepsHandler = (_body, res) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(Buffer.alloc(4 * 1024 * 1024 + 64, 'z'));
    };
    assert.deepEqual(await transport.getTailTrajectorySteps('s1', 100), { stepOffset: 0, steps: [] });

    // getQuotaSummaryRaw: error with no cache -> null; protobuf resetTime bypass; 429 backoff; 500 stale cache
    mode = 'quota-500';
    const noCacheErr = await transport.getQuotaSummaryRaw();
    assert.equal(noCacheErr.data, null);
    assert.equal(noCacheErr.stale, true);

    mode = 'quota-proto';
    const protoOk = await transport.getQuotaSummaryRaw();
    assert.equal(protoOk.stale, false);
    const countAfterFirst = quotaCalls;

    // Advance 4s past expired protobuf resetTime (1000.5s < now) -> bypasses 15s TTL
    now += 4_000;
    mode = 'quota-429';
    const rateLimited = await transport.getQuotaSummaryRaw();
    assert.equal(rateLimited.stale, true);
    assert.ok(quotaCalls > countAfterFirst);

    // Within 429 backoff window -> returns cached stale without hitting server
    const callsBeforeBackoff = quotaCalls;
    now += 1_000;
    const backedOff = await transport.getQuotaSummaryRaw({ forceRefresh: true });
    assert.equal(backedOff.stale, true);
    assert.equal(quotaCalls, callsBeforeBackoff);

    // After backoff expires, 500 returns cached stale
    now += 30_000;
    mode = 'quota-500';
    const stale500 = await transport.getQuotaSummaryRaw({ forceRefresh: true });
    assert.equal(stale500.stale, true);
    assert.ok(stale500.data);
  } finally {
    await mock.close();
  }
});

test('COV-SIDECAR: sidecar-entry static path edge cases, HEAD/405/400/malformed JSON, and startSidecar warning/stop', async () => {
  const uiDir = await createTempDir('agy-cov-ui-');
  const subDir = path.join(uiDir, 'subdir');
  await fs.mkdir(subDir);
  await fs.writeFile(path.join(uiDir, 'index.html'), '<h1>ok</h1>', 'utf8');
  await fs.writeFile(path.join(uiDir, 'secret.txt'), 'nope', 'utf8');
  const uiReal = await fs.realpath(uiDir);

  try {
    assert.deepEqual(resolveStaticAssetPath(null, uiReal), { ok: false, status: 400 });
    assert.deepEqual(resolveStaticAssetPath('/bad\0path', uiReal), { ok: false, status: 400 });
    assert.deepEqual(resolveStaticAssetPath('/%5Cevil', uiReal), { ok: false, status: 400 });
    assert.deepEqual(resolveStaticAssetPath('/subdir', uiReal), { ok: false, status: 404 });
    assert.deepEqual(resolveStaticAssetPath('/secret.txt', uiReal), { ok: false, status: 403 });

    const sidecar = createSidecarServer({
      token: TEST_TOKEN,
      uiRootDir: uiDir,
      enableStaticUi: true,
      service: {
        async listSessions() {
          return { sessions: [] };
        },
        async getSessionSnapshot() {
          return {};
        },
        async getQuotaSummary() {
          return { available: false, groups: [] };
        },
        async getSettings() {
          return {};
        },
        async updateSettings() {
          return {};
        },
        async requestCompaction() {
          return {};
        },
        async runCustomCommand() {
          return {};
        },
      },
    });
    const { port } = await sidecar.listen();
    try {
      // Static POST -> 405
      const staticPost = await sendRawHttp({
        port,
        method: 'POST',
        reqPath: '/',
        headers: { host: `127.0.0.1:${port}` },
      });
      assert.equal(staticPost.status, 405);

      // Static HEAD /bridge.js and HEAD /
      const headBridge = await sendRawHttp({
        port,
        method: 'HEAD',
        reqPath: '/bridge.js',
        headers: { host: `127.0.0.1:${port}` },
      });
      assert.equal(headBridge.status, 200);
      assert.equal(headBridge.text, '');

      const headRoot = await sendRawHttp({
        port,
        method: 'HEAD',
        reqPath: '/',
        headers: { host: `127.0.0.1:${port}` },
      });
      assert.equal(headRoot.status, 200);
      assert.equal(headRoot.text, '');

      // Empty JSON body -> {}
      const emptyBody = await sendRawHttp({
        port,
        method: 'POST',
        reqPath: '/api/sessions',
        headers: {
          host: `127.0.0.1:${port}`,
          origin: `http://127.0.0.1:${port}`,
          'x-statusbar-token': TEST_TOKEN,
        },
        body: '',
      });
      assert.equal(emptyBody.status, 200);

      // Non-object JSON body -> 400
      const arrBody = await sendRawHttp({
        port,
        method: 'POST',
        reqPath: '/api/sessions',
        headers: {
          host: `127.0.0.1:${port}`,
          origin: `http://127.0.0.1:${port}`,
          'x-statusbar-token': TEST_TOKEN,
        },
        body: '[1,2]',
      });
      assert.equal(arrBody.status, 400);

      // Malformed JSON body -> 400
      const badJson = await sendRawHttp({
        port,
        method: 'POST',
        reqPath: '/api/sessions',
        headers: {
          host: `127.0.0.1:${port}`,
          origin: `http://127.0.0.1:${port}`,
          'x-statusbar-token': TEST_TOKEN,
        },
        body: '{bad',
      });
      assert.equal(badJson.status, 400);
    } finally {
      await sidecar.close();
    }

    // startSidecar with failing rendererPublisher.publish & teardown + idempotent stop()
    const lsMock = await startHttpServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end('{}');
    });
    const dataDir = await createTempDir('agy-cov-data-');
    let publishCalls = 0;
    let teardownCalls = 0;
    try {
      const started = await startSidecar(
        {
          ANTIGRAVITY_LS_ADDRESS: lsMock.address,
          ANTIGRAVITY_PLUGIN_DATA_DIR: dataDir,
          ANTIGRAVITY_ADDON_HOST_DATA_DIR: dataDir,
          STATUSBAR_SWEEP_INTERVAL_MS: '60000',
        },
        {
          watchStdin: false,
          rendererPublisher: {
            async publish() {
              publishCalls += 1;
              throw new Error('readonly dir');
            },
            async teardown() {
              teardownCalls += 1;
              throw new Error('teardown warn');
            },
            teardownSync() {},
          },
        },
      );
      try {
        assert.equal(publishCalls, 1, 'startSidecar must invoke rendererPublisher.publish even if it fails non-fatally');
        assert.ok(Number.isInteger(started.port) && started.port > 0);
        assert.equal(started.url, `http://127.0.0.1:${started.port}`);
        await started.stop();
        assert.equal(teardownCalls, 1, 'First stop() must invoke rendererPublisher.teardown once');
        await assert.rejects(
          () =>
            sendRawHttp({
              port: started.port,
              method: 'GET',
              reqPath: '/',
              headers: { host: `127.0.0.1:${started.port}` },
            }),
          /ECONNREFUSED|socket hang up|ECONNRESET/,
          'HTTP server must be closed after first stop()',
        );
        await started.stop(); // idempotent second call
        assert.equal(teardownCalls, 1, 'Second stop() must be idempotent and not call teardown again');
      } finally {
        await started.stop();
      }
    } finally {
      await lsMock.close();
      await fs.rm(dataDir, { recursive: true, force: true });
    }
  } finally {
    await fs.rm(uiDir, { recursive: true, force: true });
  }
});

test('COV-SERVICE: statusbar-service settings patches, addons, runCustomCommand, compaction & sweep branches', async () => {
  let now = 10_000;
  let stored = {
    locale: 'ko',
    defaultCustomLimit: 100_000,
    autoCompact: true,
    autoCompactWhileRunning: 'resume',
    compactPrompt: '',
    customButtons: [],
    disabledRuntimeAddonIds: [],
    modelLimits: new Map(),
    sessions: new Map(),
  };
  let failSettingsRead = false;
  let telemetryBySession = new Map();
  let compactResult = { accepted: true, method: 'rpc' };
  let sendCommandImpl = async () => ({ accepted: true, method: 'agentapi' });

  const service = createStatusbarService({
    clock: () => now,
    telemetryPort: {
      async listSessions() {
        return [
          { sessionId: 's-fail', status: 'RUNNING', lastModifiedMs: now },
          { sessionId: 's-sub', isSubagent: true, status: 'RUNNING', lastModifiedMs: now },
        ];
      },
      async getSessionTelemetry(sid) {
        if (sid === 's-missing') return null;
        if (sid === 's-fail') throw new Error('boom');
        return telemetryBySession.get(sid) || null;
      },
      async getQuotaSummary() {
        return { available: true, groups: [], stale: false, fetchedAt: now };
      },
    },
    compactionPort: {
      async compactSession() {
        return compactResult;
      },
      sendCommand: (...args) => sendCommandImpl(...args),
    },
    settingsPort: {
      async read() {
        if (failSettingsRead) throw new Error('read failed');
        return {
          ...stored,
          modelLimits: new Map(stored.modelLimits),
          sessions: new Map(stored.sessions),
        };
      },
      async update(patch) {
        if (patch.locale !== undefined) stored.locale = patch.locale;
        if (patch.defaultCustomLimit !== undefined) stored.defaultCustomLimit = patch.defaultCustomLimit;
        if (patch.autoCompact !== undefined) stored.autoCompact = patch.autoCompact;
        if (patch.autoCompactWhileRunning !== undefined) {
          stored.autoCompactWhileRunning = patch.autoCompactWhileRunning;
        }
        if (patch.compactPrompt !== undefined) stored.compactPrompt = patch.compactPrompt;
        if (patch.customButtons !== undefined) stored.customButtons = patch.customButtons;
        if (patch.disabledRuntimeAddonIds !== undefined) {
          stored.disabledRuntimeAddonIds = patch.disabledRuntimeAddonIds;
        }
        if (patch.addonUpsert) {
          stored.customButtons = [...stored.customButtons.filter((b) => b.id !== patch.addonUpsert.id), patch.addonUpsert];
        }
        if (patch.addonToggle) {
          stored.customButtons = stored.customButtons.map((b) =>
            b.id === patch.addonToggle.id ? { ...b, enabled: patch.addonToggle.enabled } : b,
          );
        }
        if (patch.addonRemove) {
          stored.customButtons = stored.customButtons.filter((b) => b.id !== patch.addonRemove.id);
        }
        return this.read();
      },
    },
  });

  // 404 missing telemetry
  await assert.rejects(
    () => service.getSessionSnapshot('s-missing'),
    (e) => e.code === ERROR_CODES.SESSION_NOT_FOUND && e.httpStatus === 404,
  );

  // updateSettings validation errors & full field coverage
  await assert.rejects(() => service.updateSettings(null), (e) => e.code === ERROR_CODES.INVALID_SETTINGS_PATCH);
  await assert.rejects(() => service.updateSettings({}), (e) => e.code === ERROR_CODES.INVALID_SETTINGS_PATCH);
  await assert.rejects(
    () => service.updateSettings({ addonToggle: 'bad' }),
    (e) => e.code === ERROR_CODES.INVALID_SETTINGS_PATCH,
  );
  await assert.rejects(
    () => service.updateSettings({ modelLimit: 'bad' }),
    (e) => e.code === ERROR_CODES.INVALID_SETTINGS_PATCH,
  );
  await assert.rejects(
    () => service.updateSettings({ sessionLimit: 'bad' }),
    (e) => e.code === ERROR_CODES.INVALID_SETTINGS_PATCH,
  );

  const sUpd = await service.updateSettings({
    locale: 'en',
    autoCompact: false,
    autoCompactWhileRunning: 'defer',
    compactPrompt: 'short',
    customButtons: [{ id: 'c1', label: 'Run', command: '/run' }],
    disabledRuntimeAddonIds: ['rt1'],
  });
  assert.equal(sUpd.locale, 'en');
  assert.equal(sUpd.autoCompact, false);
  assert.equal(sUpd.autoCompactWhileRunning, 'defer');

  const afterUpsert = await service.upsertAddon({ id: 'c2', label: 'Two', command: '/two' });
  assert.ok(afterUpsert.customButtons.some((b) => b.id === 'c2' && b.command === '/two' && b.enabled === true));

  const afterToggle = await service.setAddonEnabled('c2', false, false);
  assert.equal(afterToggle.customButtons.find((b) => b.id === 'c2')?.enabled, false);

  const afterRemoveC2 = await service.removeAddon('c2');
  assert.equal(afterRemoveC2.customButtons.some((b) => b.id === 'c2'), false);
  assert.equal(afterRemoveC2.customButtons.some((b) => b.id === 'c1'), true);

  const afterRemoveC1 = await service.updateSettings({ addonRemove: 'c1' });
  assert.deepEqual(afterRemoveC1.customButtons, []);

  const afterReenableAuto = await service.updateSettings({ autoCompact: true });
  assert.equal(afterReenableAuto.autoCompact, true);

  // runCustomCommand branches
  await assert.rejects(
    () => service.runCustomCommand('s1', ''),
    (e) => e.code === ERROR_CODES.INVALID_SETTINGS_PATCH,
  );
  const cmdOk = await service.runCustomCommand('s1', '/hello');
  assert.equal(cmdOk.accepted, true);

  sendCommandImpl = async () => ({ accepted: false, reason: 'denied' });
  await assert.rejects(
    () => service.runCustomCommand('s1', '/hello'),
    (e) => e.code === ERROR_CODES.COMPACTION_FAILED && e.httpStatus === 502,
  );

  // /compact & /compact prompt via runCustomCommand + hostCompactionInProgress 409
  telemetryBySession.set('s-busy', {
    sessionId: 's-busy',
    hostCompactionInProgress: true,
    usedTokens: 50_000,
    maxContextTokens: 256_000,
  });
  await assert.rejects(
    () => service.runCustomCommand('s-busy', '/compact'),
    (e) => e.code === ERROR_CODES.COMPACTION_IN_PROGRESS && e.httpStatus === 409,
  );

  telemetryBySession.set('s-ok', {
    sessionId: 's-ok',
    usedTokens: 50_000,
    maxContextTokens: 256_000,
    status: 'IDLE',
  });
  failSettingsRead = true;
  const compactViaCmd = await service.runCustomCommand('s-ok', '/compact focus');
  failSettingsRead = false;
  assert.equal(compactViaCmd.accepted, true);

  // Unsupported sendCommand -> 501
  const noSendSvc = createStatusbarService({
    telemetryPort: {
      async listSessions() {
        return [];
      },
      async getSessionTelemetry() {
        return null;
      },
      async getQuotaSummary() {
        return { available: false, groups: [] };
      },
    },
    compactionPort: {
      async compactSession() {
        return { accepted: true };
      },
    },
    settingsPort: {
      async read() {
        return stored;
      },
      async update() {
        return stored;
      },
    },
  });
  await assert.rejects(
    () => noSendSvc.runCustomCommand('s1', '/hello'),
    (e) => e.code === ERROR_CODES.COMPACTION_FAILED && e.httpStatus === 501,
  );

  // sweepActiveSessions isolates failing per-session telemetry + prioritizes pendingAutoResume / deferred
  stored.autoCompact = true;
  stored.autoCompactWhileRunning = 'defer';
  telemetryBySession.set('s-def', {
    sessionId: 's-def',
    usedTokens: 120_000,
    maxContextTokens: 256_000,
    status: 'RUNNING',
    stepCount: 5,
  });
  const defSnap = await service.getSessionSnapshot('s-def');
  assert.equal(defSnap.autoCompactDeferred, true);

  // Auto-resume sendCommand rejection -> recordAutoCompactError catch path
  stored.autoCompactWhileRunning = 'resume';
  sendCommandImpl = async () => {
    throw new Error('resume boom');
  };
  telemetryBySession.set('s-res', {
    sessionId: 's-res',
    usedTokens: 120_000,
    maxContextTokens: 256_000,
    status: 'RUNNING',
    stepCount: 10,
    lastCompactedStep: 2,
  });
  await service.getSessionSnapshot('s-res');
  telemetryBySession.set('s-res', {
    sessionId: 's-res',
    usedTokens: 15_000,
    maxContextTokens: 256_000,
    status: 'IDLE',
    stepCount: 11,
    lastCompactedStep: 11,
    compactionJustCompleted: true,
  });
  const swept = await service.sweepActiveSessions();
  assert.ok(swept.checked >= 2);
  const resAfterSweep = await service.getSessionSnapshot('s-res');
  assert.ok(resAfterSweep.compaction.lastError, 'Failed auto-resume must record compaction.lastError');
  assert.match(resAfterSweep.compaction.lastError.message, /resume boom/);
});

test('COV-TELEMETRY-MAPPER: custom token labels, normalizeResetTime, quota fallbacks, and adapter LRU eviction', async () => {
  assert.equal(normalizeResetTime(null), null);
  assert.equal(normalizeResetTime({ seconds: '' }), null);
  assert.equal(normalizeResetTime({ seconds: -5 }), null);
  assert.ok(normalizeResetTime({ seconds: 1700000000, nanos: 0 }).startsWith('2023-'));

  const mapped = mapSessionTelemetry({
    requestedSessionId: 'tm-1',
    streamFrame: { update: { conversationId: 'tm-1', status: 'IDLE' } },
    generatorMetadata: [
      null,
      { other: 1 },
      { metadata: { case: 'other', value: {} } },
      {
        chatModel: {
          model: 'gpt-4o',
          apiProvider: 'API_PROVIDER_OPENAI',
          usage: { inputTokens: 1000, cacheReadTokens: 200 },
          chatStartMetadata: {
            contextWindowMetadata: {
              tokenBreakdown: {
                groups: [
                  { groupType: 'TOKEN_GROUP_CUSTOM_BUCKET', tokenCount: 100 },
                  { displayName: 'Human Readable Label', tokenCount: 200 },
                  { groupType: '', tokenCount: 50 },
                ],
              },
            },
          },
        },
      },
    ],
  });
  assert.ok(mapped.tokenBreakdown.some((b) => b.label === 'Custom Bucket'));
  assert.ok(mapped.tokenBreakdown.some((b) => b.label === 'Human Readable Label'));

  const q = mapQuotaSummary({
    data: {
      groups: [
        { name: 'FallbackName', buckets: [{ windowLabel: '5h-win', remainingFraction: 0.7 }] },
        { buckets: [{ remainingFraction: 0.5 }] },
      ],
    },
    stale: false,
    fetchedAt: 1,
  });
  assert.equal(q.groups[0].label, 'FallbackName');
  assert.equal(q.groups[0].buckets[0].window, '5h-win');
  assert.equal(q.groups[1].label, 'Quota');
  assert.equal(q.groups[1].buckets[0].window, 'unknown');

  // Exercise & assert oversizedStreamUntil & knownCheckpoints > 64 LRU eviction
  const streamCallCounts = new Map();
  let returnTailCheckpoint = true;
  const adapter = createAntigravityTelemetryAdapter({
    async readFirstStreamFrame(_method, payload) {
      const sid = payload.conversationId;
      streamCallCounts.set(sid, (streamCallCounts.get(sid) || 0) + 1);
      throw Object.assign(new Error('frame length exceeds 4MB cap'), {
        details: { reason: 'ERR_STREAM_FRAME_TOO_LARGE' },
      });
    },
    async callUnaryRpc() {
      const trajectorySummaries = {};
      for (let i = 0; i < 66; i += 1) {
        trajectorySummaries[`ov-${i}`] = { status: 'IDLE', stepCount: 10 };
      }
      return { trajectorySummaries };
    },
    async getTailGeneratorMetadata() {
      return [];
    },
    async getTailTrajectorySteps() {
      if (!returnTailCheckpoint) {
        return { stepOffset: 0, steps: [] };
      }
      return {
        stepOffset: 8,
        steps: [
          {
            type: 'CORTEX_STEP_TYPE_CHECKPOINT',
            status: 'CORTEX_STEP_STATUS_DONE',
            checkpoint: { summary: 'done' },
          },
        ],
      };
    },
    async getQuotaSummaryRaw() {
      return { data: null, stale: true, fetchedAt: 1 };
    },
  });
  for (let i = 0; i < 66; i += 1) {
    const res = await adapter.getSessionTelemetry(`ov-${i}`);
    assert.equal(res.sessionId, `ov-${i}`);
    assert.equal(res.lastCompactedStep, 8);
  }
  // 1. oversizedStreamUntil eviction: ov-65 is cached (skips stream call), ov-0 was evicted (re-attempts stream)
  returnTailCheckpoint = false;
  const retainedRes = await adapter.getSessionTelemetry('ov-65');
  assert.equal(streamCallCounts.get('ov-65'), 1, 'Retained oversized session ov-65 must skip StreamAgentStateUpdates');
  assert.equal(retainedRes.lastCompactedStep, 8, 'Retained session ov-65 must preserve knownCheckpoint=8');

  const evictedRes = await adapter.getSessionTelemetry('ov-0');
  assert.equal(streamCallCounts.get('ov-0'), 2, 'Evicted session ov-0 must re-attempt StreamAgentStateUpdates after LRU eviction');
  assert.equal(evictedRes.lastCompactedStep, null, 'Evicted session ov-0 must no longer retain knownCheckpoint after LRU eviction');
});
