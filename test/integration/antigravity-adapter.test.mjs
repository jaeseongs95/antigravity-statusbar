import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { installPlugin, parseArgs } from '../../scripts/install-plugin.mjs';
import { createAntigravityCompactionAdapter, resolveSafeAgentApiExe } from '../../src/adapters/antigravity/compaction-adapter.mjs';
import { createLsTransport, encodeConnectFrame, parseLoopbackLsAddress } from '../../src/adapters/antigravity/ls-transport.mjs';
import {
  createSidecarServer,
  resolveExplicitSidecarPort,
  resolvePreferredSidecarPort,
  startSidecar,
} from '../../src/adapters/antigravity/sidecar-entry.mjs';
import {
  buildStreamAgentStatePayload,
  computeReportedPromptTokens,
  createAntigravityTelemetryAdapter,
  extractLatestCascadeConfig,
  extractLatestUsageMetadata,
  extractParentSessionId,
  extractTailCheckpoint,
  hasActiveSubagentsForSession,
  mapQuotaSummary,
  mapSessionTelemetry,
  mapTrajectorySummaries,
  normalizeResetTime,
  sanitizeCascadeConfig,
  scaleTokenBreakdownGroups,
} from '../../src/adapters/antigravity/telemetry-mapper.mjs';
import { createStatusbarService } from '../../src/core/app/statusbar-service.mjs';
import { veridgerCase, veridgerKind } from '@jaeseongs95/veridger-test-adapter/veridger-sdk.js';

veridgerKind('INT');

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

async function stopSidecarChildGracefully(child) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  const exitPromise = new Promise((resolve) => child.once('exit', resolve));
  if (child.stdin && !child.stdin.destroyed) {
    child.stdin.end();
  } else {
    child.kill('SIGTERM');
  }
  let fallbackTimer = null;
  await Promise.race([
    exitPromise,
    new Promise((resolve) => {
      fallbackTimer = setTimeout(() => {
        try {
          child.kill('SIGTERM');
        } catch {}
        resolve();
      }, 4_000);
    }),
  ]);
  if (fallbackTimer) clearTimeout(fallbackTimer);
  if (child.exitCode === null && child.signalCode === null) {
    await exitPromise;
  }
}

test('parseLoopbackLsAddress normalizes schemeless loopback and rejects non-loopback hosts', () => {
  const norm = parseLoopbackLsAddress('localhost:42424');
  assert.equal(norm.protocol, 'http:');
  assert.equal(norm.hostname, 'localhost');
  assert.equal(norm.port, 42424);

  assert.throws(() => parseLoopbackLsAddress('http://192.168.1.10:42424'));
  assert.throws(() => parseLoopbackLsAddress('https://evil.example:443'));
  assert.throws(() => parseLoopbackLsAddress('localhost:99999'));
});

test('Connect 5B stream enforces status===200, 4MB frame cap, and safe early destroy', async () => {
  let mode = 'ok';
  const server = http.createServer((req, res) => {
    if (mode === 'bad_status') {
      res.writeHead(500, { 'content-type': 'application/connect+json' });
      res.end();
      return;
    }
    if (mode === 'oversize_frame') {
      res.writeHead(200, { 'content-type': 'application/connect+json' });
      const hdr = Buffer.alloc(5);
      hdr[0] = 0;
      hdr.writeUInt32BE(5 * 1024 * 1024, 1); // 5MB > 4MB cap
      res.write(hdr);
      res.end();
      return;
    }
    // mode === 'ok': send 1st snapshot frame and keep stream open to verify clean early destroy()
    res.writeHead(200, { 'content-type': 'application/connect+json' });
    res.write(
      encodeConnectFrame({
        update: {
          conversationId: 'sess-1',
          contextWindowUsage: { estimatedTokensUsed: 42000, maxContextTokens: 200000 },
        },
      }),
    );
    // Intentionally do not end() immediately; client must destroy() without unhandled error
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();

  try {
    const transport = createLsTransport({ lsAddress: `127.0.0.1:${port}`, csrfToken: 'csrf-1' });

    // 1. Valid 1st frame + safe early destroy
    const frame = await transport.readFirstStreamFrame('StreamAgentStateUpdates', {
      conversationId: 'sess-1',
    });
    assert.equal(frame.update.conversationId, 'sess-1');

    // 2. Non-200 status rejected before buffering
    mode = 'bad_status';
    await assert.rejects(() =>
      transport.readFirstStreamFrame('StreamAgentStateUpdates', { conversationId: 'sess-1' }),
    );

    // 3. > 4MB frame length rejected before buffering
    mode = 'oversize_frame';
    await assert.rejects(() =>
      transport.readFirstStreamFrame('StreamAgentStateUpdates', { conversationId: 'sess-1' }),
    );
  } finally {
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(resolve));
  }
});

test('mapSessionTelemetry enforces post-compaction guard and Gemini cache formula', () => {
  // Post-compaction active: lastCompactedStep >= max(lastMetaStepIndex, lastStepIndex) && afterCompact > 0
  const postCompact = mapSessionTelemetry({
    requestedSessionId: 'sess-1',
    streamFrame: {
      update: {
        conversationId: 'sess-1',
        compactionInfo: { lastCompactedStepIndex: 10 },
        contextWindowUsage: {
          estimatedTokensUsed: 190_000,
          estimatedAfterCompaction: 25_000,
          maxContextTokens: 200_000,
          lastStepIndex: 10,
          tokenGroups: [{ groupType: 'TOKEN_GROUP_SYSTEM_PROMPT', estimatedTokens: 4000 }],
        },
      },
    },
    generatorMetadata: [
      {
        stepIndex: 9,
        chatModel: {
          model: 'gemini-2.5-pro',
          usage: {
            apiProvider: 'API_PROVIDER_GOOGLE_GEMINI',
            inputTokens: '7049',
            cacheReadTokens: '452934',
          },
        },
      },
    ],
  });

  assert.equal(postCompact.usedTokens, 25_000);
  assert.equal(postCompact.usedTokensSource, 'after_compaction');
  assert.equal(postCompact.cacheHitPercent, 98.5);
  assert.equal(postCompact.tokenBreakdown.length, 1);

  // When new steps occurred after compaction (lastStepIndex 12 > lastCompactedStep 10), use estimatedTokensUsed
  const afterNewTurn = mapSessionTelemetry({
    requestedSessionId: 'sess-1',
    streamFrame: {
      update: {
        conversationId: 'sess-1',
        compactionInfo: { lastCompactedStepIndex: 10 },
        contextWindowUsage: {
          estimatedTokensUsed: 55_000,
          estimatedAfterCompaction: 25_000,
          maxContextTokens: 200_000,
          lastStepIndex: 12,
        },
      },
    },
  });
  assert.equal(afterNewTurn.usedTokens, 55_000);
  assert.equal(afterNewTurn.usedTokensSource, 'estimated');
});

test('compaction-adapter rejects UNC exe paths and runs bounded spawn fallback only on RPC failure', async () => {
  assert.equal(resolveSafeAgentApiExe('\\\\evil-server\\share\\agentapi.exe'), null);
  assert.equal(resolveSafeAgentApiExe('//evil-server/share/agentapi'), null);
  assert.equal(resolveSafeAgentApiExe('relative/path/agentapi'), null);

  // Use current Node binary as a safe existing executable for bounded spawn test
  let rpcShouldFail = false;
  const fakeTransport = {
    callUnaryRpc: async () => {
      if (rpcShouldFail) throw new Error('RPC unavailable');
      return {};
    },
  };

  let spawnCalled = 0;
  const adapter = createAntigravityCompactionAdapter({
    lsTransport: fakeTransport,
    agentApiExePath: process.execPath,
    spawnFn: (_exe, _args, opts) => {
      spawnCalled += 1;
      assert.equal(opts.shell, false);
      assert.equal(opts.windowsHide, true);
      assert.deepEqual(opts.stdio, ['ignore', 'pipe', 'pipe']);
      // Emit > 64KB to verify bounded drain does not crash or exceed cap
      return spawn(
        process.execPath,
        ['-e', "process.stdout.write('x'.repeat(100000)); process.stderr.write('e'.repeat(100000));"],
        { shell: false, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], signal: opts.signal },
      );
    },
  });

  // 1. Primary RPC succeeds -> fallback MUST NOT run
  const primaryRes = await adapter.compactSession('sess-1');
  assert.equal(primaryRes.accepted, true);
  assert.equal(primaryRes.method, 'rpc');
  assert.equal(spawnCalled, 0);

  // 2. Primary RPC fails -> bounded spawn fallback runs and succeeds even with > 64KB stdio
  rpcShouldFail = true;
  const fallbackRes = await adapter.compactSession('sess-1');
  assert.equal(fallbackRes.accepted, true);
  assert.equal(fallbackRes.method, 'agentapi');
  assert.equal(spawnCalled, 1);
  assert.equal(adapter.activeChildCount, 0);

  // 3. When both primary RPC fails and no valid exe -> accepted: false
  const failAdapter = createAntigravityCompactionAdapter({
    lsTransport: fakeTransport,
    agentApiExePath: null,
  });
  const failRes = await failAdapter.compactSession('sess-1');
  assert.equal(failRes.accepted, false);
  await failAdapter.dispose();
  await adapter.dispose();
});

test('compaction-adapter always sends pure /compact with zero trailing text in RPC and agentapi fallback', async () => {
  const rpcCalls = [];
  let rpcShouldFail = false;
  const fakeTransport = {
    callUnaryRpc: async (method, payload) => {
      rpcCalls.push({ method, payload });
      if (rpcShouldFail) throw new Error('RPC unavailable');
      return {};
    },
  };

  const spawnArgsList = [];
  const adapter = createAntigravityCompactionAdapter({
    lsTransport: fakeTransport,
    agentApiExePath: process.execPath,
    spawnFn: (_exe, args, opts) => {
      spawnArgsList.push(args);
      return spawn(process.execPath, ['-e', 'process.exit(0)'], {
        shell: false,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
        signal: opts.signal,
      });
    },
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

  // 1. Primary RPC strips any trailing prompt text and sends ONLY slashCommand: compact
  const res1 = await adapter.compactSession('sess-p', { prompt: '핵심 결정사항만 유지해줘' });
  assert.equal(res1.accepted, true);
  assert.equal(rpcCalls.length, 1);
  assert.equal(rpcCalls[0].method, 'SendUserCascadeMessage');
  assert.equal(rpcCalls[0].payload.cascadeId, 'sess-p');
  assert.deepEqual(rpcCalls[0].payload.items, expectedPureCompactItems);
  assert.equal('text' in rpcCalls[0].payload.items[0].item, false);

  // 2. sendCommand('/compact extra text') also delegates to pure /compact slashCommand (never raw { text })
  const resCmd = await adapter.sendCommand('sess-p', '/compact trailing text must be dropped');
  assert.equal(resCmd.accepted, true);
  assert.equal(rpcCalls.length, 2);
  assert.equal(rpcCalls[1].method, 'SendUserCascadeMessage');
  assert.equal(rpcCalls[1].payload.cascadeId, 'sess-p');
  assert.deepEqual(rpcCalls[1].payload.items, expectedPureCompactItems);
  assert.equal('text' in rpcCalls[1].payload.items[0].item, false);

  // 3. Fallback spawn receives strictly `/compact` with zero trailing text
  rpcShouldFail = true;
  const res2 = await adapter.compactSession('sess-p', { prompt: '핵심 결정사항만 유지해줘' });
  assert.equal(res2.accepted, true);
  assert.equal(res2.method, 'agentapi');
  assert.deepEqual(spawnArgsList[0], ['agentapi', 'send-message', 'sess-p', '/compact']);

  await adapter.dispose();
});

test('compaction-adapter async dispose() terminates live SIGTERM-trapping child via SIGKILL escalation', async () => {
  let spawnedChild = null;
  const adapter = createAntigravityCompactionAdapter({
    lsTransport: {
      callUnaryRpc: async () => {
        throw new Error('RPC unavailable');
      },
    },
    agentApiExePath: process.execPath,
    fallbackTimeoutMs: 15_000,
    spawnFn: (_exe, _args, opts) => {
      // Child intentionally ignores SIGTERM (on POSIX) and stays alive until SIGKILL
      spawnedChild = spawn(
        process.execPath,
        [
          '-e',
          "process.on('SIGTERM', () => {}); process.stdout.write('READY\\n'); setInterval(() => {}, 10000);",
        ],
        { shell: false, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], signal: opts.signal },
      );
      return spawnedChild;
    },
  });

  const compactPromise = adapter.compactSession('sess-kill-test');

  // Wait until child prints READY so SIGTERM trap is registered
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Child did not emit READY')), 5_000);
    const check = setInterval(() => {
      if (spawnedChild && spawnedChild.stdout) {
        clearInterval(check);
        spawnedChild.stdout.on('data', (chunk) => {
          if (chunk.toString('utf8').includes('READY')) {
            clearTimeout(timer);
            resolve();
          }
        });
      }
    }, 10);
  });

  assert.equal(adapter.activeChildCount, 1);

  // Dispose MUST escalate SIGTERM -> SIGKILL after graceMs and await full exit
  await adapter.dispose({ graceMs: 150 });
  assert.equal(adapter.activeChildCount, 0);
  assert.ok(
    spawnedChild.exitCode !== null || spawnedChild.signalCode !== null,
    'Expected child process to have exited after dispose()',
  );

  const compactRes = await compactPromise;
  assert.equal(compactRes.accepted, false);
});

test('mapSessionTelemetry is Fail-Closed on missing conversationId and parses real Antigravity LS fields', () => {
  // 1. Missing conversationId -> sessionId is '' (NOT requestedSessionId!) so statusbar-service rejects 409
  const missingId = mapSessionTelemetry({
    requestedSessionId: 'sess-1',
    streamFrame: { update: { contextWindowUsage: { estimatedTokensUsed: 1000 } } },
  });
  assert.equal(missingId.sessionId, '');

  // 2. Real Antigravity LS schema: compactedAtStepIndices[], boolean estimatedAfterCompaction,
  //    chatStartMetadata.contextWindowMetadata.tokenBreakdown.groups[].numTokens
  const realSchema = mapSessionTelemetry({
    requestedSessionId: 'sess-1',
    streamFrame: {
      update: {
        conversationId: 'sess-1',
        compactionInfo: { compactedAtStepIndices: [4, 14] },
        contextWindowUsage: {
          estimatedTokensUsed: 28_500,
          estimatedAfterCompaction: true,
          maxContextTokens: 200_000,
          lastStepIndex: 14,
        },
      },
    },
    generatorMetadata: [
      {
        stepIndex: 13,
        chatModel: {
          model: 'gemini-2.5-pro',
          usage: {
            apiProvider: 'API_PROVIDER_GOOGLE_GEMINI',
            inputTokens: '7049',
            cacheReadTokens: '452934',
          },
          chatStartMetadata: {
            contextWindowMetadata: {
              tokenBreakdown: {
                groups: [
                  { groupType: 'TOKEN_GROUP_SYSTEM_PROMPT', numTokens: '4200' },
                  { groupType: 'TOKEN_GROUP_USER_MESSAGES', numTokens: '9100' },
                ],
              },
            },
          },
        },
      },
    ],
  });

  assert.equal(realSchema.sessionId, 'sess-1');
  assert.equal(realSchema.lastCompactedStep, 14);
  assert.equal(realSchema.usedTokens, 28_500);
  assert.equal(realSchema.usedTokensSource, 'after_compaction');
  assert.equal(realSchema.compactionJustCompleted, true);
  assert.equal(realSchema.cacheHitPercent, 98.5);
  assert.equal(realSchema.tokenBreakdown.length, 2);
  // Partial stream missing cwu.tokenGroups scales metaGroups (4200:9100) proportionally to usedTokens (28500)
  assert.equal(realSchema.tokenBreakdown[0].tokens, 9_000);
  assert.equal(realSchema.tokenBreakdown[1].tokens, 19_500);

  // 3. estimatedAfterCompaction: true with newer steps (lastStepIndex 18 > lastCompactedStep 14) -> compactionJustCompleted MUST be false
  const staleAfterCompact = mapSessionTelemetry({
    requestedSessionId: 'sess-1',
    streamFrame: {
      update: {
        conversationId: 'sess-1',
        compactionInfo: { compactedAtStepIndices: [14] },
        contextWindowUsage: {
          estimatedTokensUsed: 52_000,
          estimatedAfterCompaction: true,
          maxContextTokens: 200_000,
          lastStepIndex: 18,
        },
      },
    },
  });
  assert.equal(staleAfterCompact.compactionJustCompleted, false);
  assert.equal(staleAfterCompact.usedTokensSource, 'estimated');

  // 4. protobuf-es oneof { metadata: { case: 'chatModel', value } },
  //    chatModel.chatStartMetadata.startStepIndex, stepIndices[last], contextWindowMetadata.{estimatedTokensUsed, maxContextTokens} fallback,
  //    and skipping empty usage: {} to find earlier valid usage
  const oneofSchema = mapSessionTelemetry({
    requestedSessionId: 'sess-oneof',
    streamFrame: {
      update: {
        conversationId: 'sess-oneof',
        contextWindowUsage: { lastStepIndex: 8 },
      },
    },
    generatorMetadata: [
      {
        stepIndices: [3, 5],
        chatModel: {
          usage: {
            apiProvider: 'API_PROVIDER_GOOGLE_GEMINI',
            inputTokens: '5000',
            cacheReadTokens: '45000',
          },
        },
      },
      {
        stepIndices: [6, 8],
        metadata: {
          case: 'chatModel',
          value: {
            modelDisplayName: 'Gemini 2.5 Pro',
            usage: {},
            chatStartMetadata: {
              startStepIndex: 8,
              contextWindowMetadata: {
                estimatedTokensUsed: 44_000,
                maxContextTokens: 256_000,
                tokenBreakdown: {
                  groups: [{ source: 'TOKEN_GROUP_FILES', numTokens: '6500' }],
                },
              },
            },
          },
        },
      },
    ],
  });
  assert.equal(oneofSchema.modelName, 'Gemini 2.5 Pro');
  assert.equal(oneofSchema.usedTokens, 44_000);
  assert.equal(oneofSchema.maxContextTokens, 256_000);
  assert.equal(oneofSchema.cacheHitPercent, 90);
  assert.equal(oneofSchema.tokenBreakdown[0].key, 'TOKEN_GROUP_FILES');
  // Standalone CWM estimate scales metaGroups proportionally so sum(tokenBreakdown) === usedTokens
  assert.equal(oneofSchema.tokenBreakdown[0].tokens, 44_000);

  // 5. Real oversized >4MB session post-compaction sync:
  //    `stepIndices[last]` (18861) takes precedence over `chatStartMetadata.startStepIndex` (18527),
  //    and a completed CORTEX_STEP_TYPE_CHECKPOINT (18866 > 18861) immediately drops stale pre-compaction tokens!
  const preCompactMeta = [
    {
      stepIndices: [18861],
      chatModel: {
        modelDisplayName: 'Gemini 4 Neon (High)',
        usage: {
          apiProvider: 'API_PROVIDER_GOOGLE_GEMINI',
          inputTokens: '2832',
          cacheReadTokens: '350492',
        },
        chatStartMetadata: {
          startStepIndex: 18527,
          contextWindowMetadata: {
            estimatedTokensUsed: 324_643,
            maxContextTokens: 512_000,
            tokenBreakdown: {
              groups: [
                { source: 'TOKEN_SOURCE_SYSTEM', numTokens: '26360' },
                { source: 'TOKEN_TYPE_CHAT_MESSAGES', numTokens: '298283' },
              ],
            },
          },
        },
      },
    },
  ];
  assert.equal(extractLatestUsageMetadata(preCompactMeta)?.stepIndex, 18861);

  const postCompactOversized = mapSessionTelemetry({
    requestedSessionId: 'sess-oversized',
    streamFrame: { update: { conversationId: 'sess-oversized', status: 'CASCADE_RUN_STATUS_IDLE' } },
    trajectorySummary: { summary: 'Big', stepCount: 18867, status: 'CASCADE_RUN_STATUS_IDLE' },
    generatorMetadata: preCompactMeta,
    tailStepsOffset: 18860,
    tailSteps: [
      {
        type: 'CORTEX_STEP_TYPE_CHECKPOINT',
        status: 'CORTEX_STEP_STATUS_DONE',
        metadata: { sourceTrajectoryStepInfo: { stepIndex: 18866 } },
        checkpoint: { includedStepIndexEnd: 18866, sessionSummary: 'x'.repeat(15_718) },
      },
    ],
  });
  assert.equal(postCompactOversized.lastCompactedStep, 18866);
  assert.equal(postCompactOversized.compactionJustCompleted, true);
  assert.equal(postCompactOversized.usedTokensSource, 'after_compaction');
  assert.equal(postCompactOversized.usedTokens, 31_600);
  assert.equal(postCompactOversized.cacheHitPercent, null);
  assert.equal(postCompactOversized.hostCompactionInProgress, false);

  // Once the next post-compaction PLANNER_RESPONSE runs (stepIndices [18872] > 18866),
  // switch seamlessly back to calibrated live usage (33,061 reported prompt tokens rather than
  // uncalibrated pre-call heuristic 41,065) even though startStepIndex stays 18866.
  const nextTurnAfterCompact = mapSessionTelemetry({
    requestedSessionId: 'sess-oversized',
    streamFrame: { update: { conversationId: 'sess-oversized', status: 'CASCADE_RUN_STATUS_IDLE' } },
    trajectorySummary: { summary: 'Big', stepCount: 18873, status: 'CASCADE_RUN_STATUS_IDLE' },
    generatorMetadata: [
      ...preCompactMeta,
      {
        stepIndices: [18872],
        chatModel: {
          modelDisplayName: 'Gemini 4 Neon (High)',
          usage: { apiProvider: 'API_PROVIDER_GOOGLE_GEMINI', inputTokens: '33061', cacheReadTokens: '0' },
          chatStartMetadata: {
            startStepIndex: 18866,
            contextWindowMetadata: { estimatedTokensUsed: 41_065, maxContextTokens: 512_000 },
          },
        },
      },
    ],
    tailStepsOffset: 18866,
    tailSteps: [
      {
        type: 'CORTEX_STEP_TYPE_CHECKPOINT',
        status: 'CORTEX_STEP_STATUS_DONE',
        checkpoint: { includedStepIndexEnd: 18866, sessionSummary: 'x'.repeat(15_718) },
      },
    ],
  });
  assert.equal(nextTurnAfterCompact.usedTokens, 33_061);
  assert.equal(nextTurnAfterCompact.usedTokensSource, 'estimated');
  assert.equal(nextTurnAfterCompact.compactionJustCompleted, false);

  // Running CHECKPOINT step surfaces hostCompactionInProgress: true
  const runningCp = extractTailCheckpoint([
    { type: 'CORTEX_STEP_TYPE_CHECKPOINT', status: 'CORTEX_STEP_STATUS_RUNNING' },
  ], 18866);
  assert.equal(runningCp.inProgress, true);
  assert.equal(runningCp.lastCompletedStep, null);
});

test('mapQuotaSummary parses real response.groups, displayName, remaining.case, and protobuf Timestamp resetTime', () => {
  const isoFromProto = normalizeResetTime({ seconds: '1795070000', nanos: 0 });
  assert.ok(isoFromProto && isoFromProto.endsWith('Z'));
  // null/empty seconds must return null (not 1970 epoch)
  assert.equal(normalizeResetTime({ seconds: null }), null);
  assert.equal(normalizeResetTime({ seconds: '' }), null);
  assert.equal(normalizeResetTime({ seconds: '   ' }), null);

  const mapped = mapQuotaSummary({
    data: {
      response: {
        groups: [
          {
            displayName: 'Gemini Models',
            buckets: [
              {
                window: '5h',
                remaining: { case: 'remainingFraction', value: 0.85 },
                resetTime: { seconds: '1795070000', nanos: 0 },
              },
              {
                window: 'weekly',
                remaining: { case: 'remainingFraction', value: 0.92 },
                resetTime: '2026-11-25T00:00:00Z',
              },
            ],
          },
        ],
      },
    },
    stale: false,
    fetchedAt: 1000,
  });
  assert.equal(mapped.available, true);
  assert.equal(mapped.groups[0].label, 'Gemini Models');
  assert.equal(mapped.groups[0].buckets[0].remainingPercent, 85);
  assert.equal(mapped.groups[0].buckets[0].resetTime, isoFromProto);
  assert.equal(mapped.groups[0].buckets[1].remainingPercent, 92);

  const empty = mapQuotaSummary({ data: null, stale: true, fetchedAt: 1000 });
  assert.equal(empty.available, false);
});

test('real sidecars/statusbar/main.mjs (startSidecar + createAntigravityTelemetryAdapter + callUnaryRpc) end-to-end', async () => {
  const seenOffsets = [];
  const seenCompactPayloads = [];
  const lsServer = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const bodyStr = Buffer.concat(chunks).toString('utf8');
      if (req.url?.endsWith('/GetAllCascadeTrajectories')) {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(
          JSON.stringify({
            trajectorySummaries: {
              'sess-live-1': {
                summary: 'Live E2E Session',
                stepCount: 22,
                status: 'CASCADE_RUN_STATUS_IDLE',
                lastModifiedTime: '2026-11-19T02:00:00Z',
              },
            },
          }),
        );
        return;
      }
      if (req.url?.endsWith('/StreamAgentStateUpdates')) {
        res.writeHead(200, { 'content-type': 'application/connect+json' });
        res.write(
          encodeConnectFrame({
            update: {
              conversationId: 'sess-live-1',
              status: 'CASCADE_RUN_STATUS_IDLE',
              compactionInfo: { compactedAtStepIndices: [10] },
              trajectorySlice: { totalGeneratorMetadataLength: 5100 },
              contextWindowUsage: {
                estimatedTokensUsed: 64_000,
                estimatedAfterCompaction: false,
                maxContextTokens: 200_000,
                lastStepIndex: 21,
              },
            },
          }),
        );
        return;
      }
      if (req.url?.endsWith('/GetCascadeTrajectoryGeneratorMetadata')) {
        const parsed = JSON.parse(bodyStr || '{}');
        seenOffsets.push(parsed.generatorMetadataOffset);
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(
          JSON.stringify({
            generatorMetadata: [
              {
                stepIndex: 21,
                chatModel: {
                  model: 'gemini-2.5-pro',
                  usage: {
                    apiProvider: 'API_PROVIDER_GOOGLE_GEMINI',
                    inputTokens: '10000',
                    cacheReadTokens: '90000',
                  },
                  chatStartMetadata: {
                    contextWindowMetadata: {
                      tokenBreakdown: {
                        groups: [{ groupType: 'TOKEN_GROUP_SYSTEM_PROMPT', numTokens: '3500' }],
                      },
                    },
                  },
                },
              },
            ],
          }),
        );
        return;
      }
      if (req.url?.endsWith('/RetrieveUserQuotaSummary')) {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(
          JSON.stringify({
            response: {
              groups: [
                {
                  displayName: 'Gemini Models',
                  buckets: [
                    {
                      window: '5h',
                      remaining: { case: 'remainingFraction', value: 0.77 },
                      resetTime: '2026-11-19T08:00:00Z',
                    },
                  ],
                },
              ],
            },
          }),
        );
        return;
      }
      if (req.url?.endsWith('/SendUserCascadeMessage')) {
        seenCompactPayloads.push(JSON.parse(bodyStr || '{}'));
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end('{}');
        return;
      }
      res.writeHead(404);
      res.end();
    });
  });

  await new Promise((resolve) => lsServer.listen(0, '127.0.0.1', resolve));
  const lsPort = lsServer.address().port;
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'statusbar-e2e-data-'));
  const hostDataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'statusbar-e2e-host-'));
  const token = 'e2e-real-sidecar-token-32chars-ok';

  const child = spawn(process.execPath, [path.join(REPO_ROOT, 'sidecars', 'statusbar', 'main.mjs')], {
    env: {
      ...process.env,
      ANTIGRAVITY_SIDECAR_UI_TOKEN: token,
      ANTIGRAVITY_LS_ADDRESS: `localhost:${lsPort}`,
      ANTIGRAVITY_LS_CSRF_TOKEN: 'e2e-csrf',
      ANTIGRAVITY_PLUGIN_DATA_DIR: dataDir,
      ANTIGRAVITY_ADDON_HOST_DATA_DIR: hostDataDir,
    },
    stdio: ['pipe', 'pipe', 'pipe'],
  });

  try {
    const readyLine = await new Promise((resolve, reject) => {
      let buf = '';
      const timer = setTimeout(() => reject(new Error('Sidecar ready timeout')), 8_000);
      child.stdout.on('data', (chunk) => {
        buf += chunk.toString('utf8');
        const nl = buf.indexOf('\n');
        if (nl >= 0) {
          clearTimeout(timer);
          resolve(buf.slice(0, nl));
        }
      });
      child.on('exit', (code) => {
        clearTimeout(timer);
        reject(new Error(`Sidecar exited prematurely with code ${code}`));
      });
    });

    const ready = JSON.parse(readyLine);
    assert.equal(ready.type, 'sidecar_ready');
    const port = ready.port;
    const origin = `http://127.0.0.1:${port}`;
    const apiHeaders = {
      'content-type': 'application/json',
      origin,
      'x-statusbar-token': token,
    };

    const sessionsRes = await fetch(`${origin}/api/sessions`, {
      method: 'POST',
      headers: apiHeaders,
      body: '{}',
    });
    assert.equal(sessionsRes.status, 200);
    const sessionsData = await sessionsRes.json();
    assert.equal(sessionsData.sessions[0].sessionId, 'sess-live-1');

    const snapRes = await fetch(`${origin}/api/snapshot`, {
      method: 'POST',
      headers: apiHeaders,
      body: JSON.stringify({ sessionId: 'sess-live-1' }),
    });
    assert.equal(snapRes.status, 200);
    const snap = await snapRes.json();
    assert.equal(snap.usedTokens, 64_000);
    assert.equal(snap.cacheHitPercent, 90);
    // Partial stream omitting cwu.tokenGroups scales metaGroups to match usedTokens (64_000)
    assert.equal(snap.tokenBreakdown[0].tokens, 64_000);
    // Verify tail offset used trajectorySlice.totalGeneratorMetadataLength (5100 - 20 = 5080), NOT 0!
    assert.equal(seenOffsets[0], 5080);

    const quotaRes = await fetch(`${origin}/api/quota`, {
      method: 'POST',
      headers: apiHeaders,
      body: '{}',
    });
    assert.equal(quotaRes.status, 200);
    const quota = await quotaRes.json();
    assert.equal(quota.groups[0].label, 'Gemini Models');
    assert.equal(quota.groups[0].buckets[0].remainingPercent, 77);

    const compactRes = await fetch(`${origin}/api/compact`, {
      method: 'POST',
      headers: apiHeaders,
      body: JSON.stringify({ sessionId: 'sess-live-1' }),
    });
    assert.equal(compactRes.status, 200);
    const compactData = await compactRes.json();
    assert.equal(compactData.accepted, true);
    // Verify exact structured slashCommand ContextScopeItem + resolved cascadeConfig received by LS
    assert.deepEqual(seenCompactPayloads[0], {
      cascadeId: 'sess-live-1',
      items: [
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
      ],
      cascadeConfig: {
        plannerConfig: {
          planModel: 'gemini-2.5-pro',
        },
      },
    });
    // Verify secret-free settingsBridge active payload was published strictly in isolated hostDataDir
    const bridgeRuntimePath = path.join(hostDataDir, 'antigravity-statusbar-runtime.json');
    const publishedBridge = JSON.parse(await fs.readFile(bridgeRuntimePath, 'utf8'));
    assert.equal(publishedBridge.mode, 'active');
    assert.equal(publishedBridge.baseUrl, origin);
    assert.equal(publishedBridge.token, undefined);
    assert.match(publishedBridge.instanceId, /^sb-[1-9]\d{0,9}-[a-f0-9]{8}$/);

    await stopSidecarChildGracefully(child);
    const afterStopBridge = JSON.parse(
      await fs.readFile(path.join(hostDataDir, 'antigravity-statusbar-runtime.json'), 'utf8'),
    );
    assert.equal(afterStopBridge.mode, 'standby');
    assert.equal(afterStopBridge.baseUrl, null);
    assert.equal(afterStopBridge.instanceId, null);
    assert.equal(afterStopBridge.token, undefined);
  } finally {
    await stopSidecarChildGracefully(child);
    lsServer.closeAllConnections?.();
    await new Promise((resolve) => lsServer.close(resolve));
    await fs.rm(dataDir, { recursive: true, force: true });
    await fs.rm(hostDataDir, { recursive: true, force: true });
  }
});

test('v3.2.0 trusted SHA-256 immutability: install-plugin writes static credential-free renderer untouched by live Sidecar lifecycle while settingsBridge publishes/tears down', async () => {
  assert.throws(() => parseArgs(['--target']), /--target requires/);
  assert.throws(() => parseArgs(['--target', '-x']), /--target requires/);
  assert.throws(() => parseArgs(['--target', '--dry-run']), /--target requires/);

  const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'statusbar-install-test-'));
  const emptyRepo = path.join(tempRoot, 'empty-repo');
  const destDir = path.join(tempRoot, 'antigravity-statusbar');
  const dataDir = path.join(destDir, 'data');
  const hostDataDir = path.join(tempRoot, 'host-data');

  try {
    // 1. Zero-dependency install succeeds cleanly without node_modules
    await fs.mkdir(emptyRepo, { recursive: true });
    await fs.mkdir(hostDataDir, { recursive: true });
    await fs.writeFile(path.join(emptyRepo, 'plugin.json'), '{}', 'utf8');
    const emptyInstall = await installPlugin({ repoRoot: emptyRepo, destDir, dryRun: false });
    assert.equal(emptyInstall.installed, true);
    assert.equal(emptyInstall.entries.includes('node_modules'), false);

    // 2. Full install from REPO_ROOT preserves existing data/settings.json
    await fs.mkdir(dataDir, { recursive: true });
    await fs.writeFile(path.join(dataDir, 'settings.json'), '{"locale":"ko"}', 'utf8');

    const res = await installPlugin({ repoRoot: REPO_ROOT, destDir, dryRun: false });
    assert.equal(res.installed, true);

    const parentEntries = await fs.readdir(tempRoot);
    assert.deepEqual(
      parentEntries.filter((name) => name !== 'empty-repo' && name !== 'host-data'),
      ['antigravity-statusbar'],
      'installPlugin must never leave staging or backup directories inside parentDir',
    );

    const preserved = await fs.readFile(path.join(dataDir, 'settings.json'), 'utf8');
    assert.equal(preserved, '{"locale":"ko"}');
    const manifest = JSON.parse(await fs.readFile(path.join(destDir, 'plugin.json'), 'utf8'));
    assert.equal(manifest.version, '6.1.1');
    const addonManifest = JSON.parse(
      await fs.readFile(path.join(destDir, 'addon-manifest.v4.json'), 'utf8'),
    );
    assert.equal(addonManifest.schemaVersion, 4);
    assert.equal(addonManifest.apiVersion, 3);
    assert.equal(addonManifest.pluginId, 'antigravity-statusbar');
    assert.equal(addonManifest.version, '6.1.1');
    assert.equal(addonManifest.trustLevel, 'trusted');
    assert.deepEqual(addonManifest.compatibility.surfaces, ['desktop', 'remote-web']);
    assert.deepEqual(addonManifest.compatibility.hostProfiles, [
      'antigravity-desktop',
      'antigravity-remote-web',
    ]);
    assert.equal(addonManifest.compatibility.excludeHostProfiles, undefined);
    assert.equal(addonManifest.compatibility.minHostVersion, '6.1.0');
    assert.deepEqual(addonManifest.permissions.net, {
      localLoopback: ['antigravity-sidecar'],
    });
    assert.equal(addonManifest.permissions.storage, undefined);
    assert.deepEqual(addonManifest.permissions.services, {
      provide: [{ name: 'host.statusbar', allowedCallers: [] }],
    });
    assert.deepEqual(addonManifest.settingsBridge, {
      fileName: 'antigravity-statusbar-runtime.json',
      maxBytes: 16384,
      rejectSecrets: true,
    });
    assert.equal(addonManifest.uiSlots.length, 1);
    assert.equal(addonManifest.uiSlots[0].anchor, 'status-bar');
    assert.deepEqual(addonManifest.entry.rendererBundle, {
      rootDir: 'runtime/renderer',
      entryFile: 'index.js',
      format: 'cjs',
    });

    const installedRendererPath = path.join(destDir, 'runtime', 'renderer', 'index.js');
    const installedSource = await fs.readFile(installedRendererPath, 'utf8');
    assert.ok(installedSource.includes('startAddonStatusbar'));
    assert.equal(installedSource.includes('installed-dest-token-32-chars-ok'), false);
    assert.equal(/http:\/\/127\.0\.0\.1:\d+/.test(installedSource), false);
    const shaBefore = crypto.createHash('sha256').update(installedSource).digest('hex');

    // 3. Boot installed sidecar directly from destDir: rendererScript SHA-256 MUST stay 100% immutable!
    const installedChild = spawn(
      process.execPath,
      [path.join(destDir, 'sidecars', 'statusbar', 'main.mjs')],
      {
        env: {
          ...process.env,
          ANTIGRAVITY_SIDECAR_UI_TOKEN: 'installed-dest-token-32-chars-ok',
          ANTIGRAVITY_LS_ADDRESS: 'localhost:49999',
          ANTIGRAVITY_PLUGIN_DATA_DIR: dataDir,
          ANTIGRAVITY_ADDON_HOST_DATA_DIR: hostDataDir,
        },
        stdio: ['pipe', 'pipe', 'pipe'],
      },
    );
    try {
      const readyLine = await new Promise((resolve, reject) => {
        let out = '';
        let errOut = '';
        const timer = setTimeout(() => reject(new Error(`Installed sidecar timeout: ${errOut}`)), 8_000);
        installedChild.stdout.on('data', (c) => {
          out += c.toString('utf8');
          const nl = out.indexOf('\n');
          if (nl >= 0) {
            clearTimeout(timer);
            resolve(out.slice(0, nl));
          }
        });
        installedChild.stderr.on('data', (c) => {
          errOut += c.toString('utf8');
        });
        installedChild.once('exit', (code) => {
          clearTimeout(timer);
          reject(new Error(`Installed sidecar exited ${code}: ${errOut}`));
        });
      });
      const ready = JSON.parse(readyLine);
      assert.equal(ready.type, 'sidecar_ready');
      assert.ok(ready.port > 0);

      const shaDuring = crypto
        .createHash('sha256')
        .update(await fs.readFile(installedRendererPath, 'utf8'))
        .digest('hex');
      assert.equal(shaDuring, shaBefore, 'trusted runtime/statusbar-renderer.js SHA-256 must never change on Sidecar start');

      const bridgeData = JSON.parse(
        await fs.readFile(path.join(hostDataDir, 'antigravity-statusbar-runtime.json'), 'utf8'),
      );
      assert.equal(bridgeData.mode, 'active');
      assert.equal(bridgeData.baseUrl, `http://127.0.0.1:${ready.port}`);
      assert.equal(bridgeData.token, undefined);
      assert.match(bridgeData.instanceId, /^sb-[1-9]\d{0,9}-[a-f0-9]{8}$/);
    } finally {
      await stopSidecarChildGracefully(installedChild);
    }

    const shaAfter = crypto
      .createHash('sha256')
      .update(await fs.readFile(installedRendererPath, 'utf8'))
      .digest('hex');
    assert.equal(shaAfter, shaBefore, 'trusted runtime/statusbar-renderer.js SHA-256 must never change on Sidecar shutdown');

    const bridgeAfter = JSON.parse(
      await fs.readFile(path.join(hostDataDir, 'antigravity-statusbar-runtime.json'), 'utf8'),
    );
    assert.equal(bridgeAfter.mode, 'standby');
    assert.equal(bridgeAfter.baseUrl, null);
    assert.equal(bridgeAfter.instanceId, null);
    assert.equal(bridgeAfter.token, undefined);
  } finally {
    await fs.rm(tempRoot, { recursive: true, force: true });
  }
});

test('TC-ADDON-11 (v3.2.0 / v3.5.4): resolvePreferredSidecarPort defaults to 18910, ignores host-injected ephemeral ANTIGRAVITY_SIDECAR_WEB_PORT, honors explicit STATUSBAR_SIDECAR_PORT, and falls back on EADDRINUSE', async () => {
  assert.equal(resolvePreferredSidecarPort({}), 18910);
  assert.equal(resolvePreferredSidecarPort({ STATUSBAR_SIDECAR_PORT: '0' }), 0);
  assert.equal(resolvePreferredSidecarPort({ STATUSBAR_SIDECAR_PORT: '80' }), 18910);
  assert.equal(resolvePreferredSidecarPort({ STATUSBAR_SIDECAR_PORT: '70000' }), 18910);
  assert.equal(resolvePreferredSidecarPort({ STATUSBAR_SIDECAR_PORT: 'abc' }), 18910);
  assert.equal(
    resolvePreferredSidecarPort({
      STATUSBAR_SIDECAR_PORT: '43120',
      ANTIGRAVITY_SIDECAR_WEB_PORT: '58683',
    }),
    43120,
  );
  // Antigravity language_server injects random ephemeral ANTIGRAVITY_SIDECAR_WEB_PORT even when has_web_ui=false;
  // Sidecar must stay pinned to 18910 so Extenra v3.3.14+ pre-authorized antigravity-sidecar target matches.
  assert.equal(resolvePreferredSidecarPort({ ANTIGRAVITY_SIDECAR_WEB_PORT: '58683' }), 18910);
  assert.equal(resolvePreferredSidecarPort({ ANTIGRAVITY_SIDECAR_PORT: '58684' }), 18910);

  // Occupy a loopback port so startSidecar must detect EADDRINUSE and fall back to an ephemeral port
  const blocker = http.createServer((_req, res) => res.end());
  await new Promise((resolve) => blocker.listen(0, '127.0.0.1', resolve));
  const occupiedPort = blocker.address().port;
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'statusbar-port-fallback-'));

  let started = null;
  try {
    started = await startSidecar(
      {
        STATUSBAR_SIDECAR_PORT: String(occupiedPort),
        ANTIGRAVITY_LS_ADDRESS: '127.0.0.1:1',
        ANTIGRAVITY_CSRF_TOKEN: 'csrf-port-test',
        ANTIGRAVITY_PLUGIN_DATA_DIR: tmpDir,
        STATUSBAR_DISABLE_ADDON_PUBLISH: '1',
        STATUSBAR_SWEEP_INTERVAL_MS: '600000',
      },
      { watchStdin: false },
    );
    assert.ok(started.port > 0);
    assert.notEqual(started.port, occupiedPort, 'EADDRINUSE must fall back to an ephemeral loopback port');
  } finally {
    if (started) await started.stop();
    blocker.closeAllConnections?.();
    await new Promise((resolve) => blocker.close(resolve));
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test('TC-ADAPTER-SUBAGENT-MODEL (v3.3.0): mapSessionTelemetry and statusbar-service propagate isSubagent and fallback modelName cleanly', async () => {
  const subMapped = mapSessionTelemetry({
    requestedSessionId: 'sess-sub-1',
    streamFrame: { update: { conversationId: 'sess-sub-1', status: 'CASCADE_RUN_STATUS_RUNNING' } },
    trajectorySummary: {
      summary: 'Subagent worker',
      status: 'CASCADE_RUN_STATUS_RUNNING',
      parentCascadeId: 'sess-main-1',
      modelDisplayName: 'Gemini 4 Neon (High)',
    },
    generatorMetadata: [],
  });
  assert.equal(subMapped.isSubagent, true);
  assert.equal(subMapped.modelName, 'Gemini 4 Neon (High)');

  const mainMapped = mapSessionTelemetry({
    requestedSessionId: 'sess-main-1',
    streamFrame: { update: { conversationId: 'sess-main-1', status: 'CASCADE_RUN_STATUS_IDLE' } },
    trajectorySummary: { summary: 'Main chat', status: 'CASCADE_RUN_STATUS_IDLE' },
    generatorMetadata: [
      {
        stepIndices: [1],
        chatModel: { modelDisplayName: 'Claude Opus 5.5' },
      },
    ],
  });
  assert.equal(mainMapped.isSubagent, false);
  assert.equal(mainMapped.modelName, 'Claude Opus 5.5');

  const service = createStatusbarService({
    telemetryPort: {
      listSessions: async () => [],
      getSessionTelemetry: async (sid) => (sid === 'sess-sub-1' ? subMapped : mainMapped),
      getQuotaSummary: async () => ({ available: false, groups: [], stale: false, fetchedAt: Date.now() }),
    },
    compactionPort: { compactSession: async () => ({ accepted: true, method: 'rpc' }) },
    settingsPort: {
      read: async () => ({
        locale: 'ko',
        autoCompact: true,
        autoCompactWhileRunning: 'resume',
        compactPrompt: '',
        defaultCustomLimit: null,
        modelLimits: new Map(),
        sessions: new Map(),
        customButtons: [],
        disabledRuntimeAddonIds: [],
      }),
      update: async () => ({}),
    },
  });

  const subSnap = await service.getSessionSnapshot('sess-sub-1');
  assert.equal(subSnap.isSubagent, true);
  assert.equal(subSnap.modelName, 'Gemini 4 Neon (High)');

  const mainSnap = await service.getSessionSnapshot('sess-main-1');
  assert.equal(mainSnap.isSubagent, false);
  assert.equal(mainSnap.modelName, 'Claude Opus 5.5');
});

test('TC-ADAPTER-QUOTA-REFRESH (v3.3.0): ls-transport bypasses 15s quotaCache on expired resetTime or forceRefresh and /api/quota forwards forceRefresh', async () => {
  let rpcCount = 0;
  let nowMs = Date.parse('2026-11-25T08:00:00Z');
  const resetAtIso = '2026-11-25T08:00:10Z';
  const nextResetIso = '2026-11-25T13:00:00Z';

  const mockLs = http.createServer((req, res) => {
    req.resume();
    req.on('end', () => {
      if (req.url?.includes('RetrieveUserQuotaSummary')) {
        rpcCount += 1;
        const payload =
          rpcCount === 1
            ? {
                response: {
                  groups: [
                    {
                      displayName: 'Gemini Models',
                      buckets: [
                        {
                          window: '5h',
                          remainingFraction: 0,
                          resetTime: resetAtIso,
                        },
                      ],
                    },
                  ],
                },
              }
            : {
                response: {
                  groups: [
                    {
                      displayName: 'Gemini Models',
                      buckets: [
                        {
                          window: '5h',
                          remainingFraction: 1,
                          resetTime: nextResetIso,
                        },
                      ],
                    },
                  ],
                },
              };
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify(payload));
        return;
      }
      res.writeHead(404);
      res.end();
    });
  });

  await new Promise((resolve) => mockLs.listen(0, '127.0.0.1', resolve));
  const lsPort = mockLs.address().port;

  let sidecar = null;
  try {
    const transport = createLsTransport({
      lsAddress: `127.0.0.1:${lsPort}`,
      csrfToken: 'csrf-quota-refresh',
      clock: () => nowMs,
    });

    // 1. Initial fetch populates cache with 0% bucket expiring at +10s
    const r1 = await transport.getQuotaSummaryRaw();
    assert.equal(rpcCount, 1);
    assert.equal(r1.data.response.groups[0].buckets[0].remainingFraction, 0);

    // 2. At +2s (before resetTime & within 15s TTL) -> served from cache
    nowMs += 2_000;
    const r2 = await transport.getQuotaSummaryRaw();
    assert.equal(rpcCount, 1);
    assert.equal(r2.data.response.groups[0].buckets[0].remainingFraction, 0);

    // 3. At +11s (still within 15s TTL, but resetTime has passed and >=3s since last fetch) -> auto bypasses cache!
    nowMs += 9_000;
    const r3 = await transport.getQuotaSummaryRaw();
    assert.equal(rpcCount, 2, 'Expired bucket resetTime must bypass 15s quotaCache');
    assert.equal(r3.data.response.groups[0].buckets[0].remainingFraction, 1);

    // 4. At +12s (fresh 100% bucket, future resetTime) -> served from cache
    nowMs += 1_000;
    await transport.getQuotaSummaryRaw();
    assert.equal(rpcCount, 2);

    // 5. Explicit forceRefresh: true bypasses cache immediately
    nowMs += 500;
    await transport.getQuotaSummaryRaw({ forceRefresh: true });
    assert.equal(rpcCount, 3, 'forceRefresh: true must bypass 15s quotaCache');

    // 6. Sidecar POST /api/quota forwards { forceRefresh: true } cleanly
    const seenOpts = [];
    const token = 'quota-refresh-test-token-32chars!';
    sidecar = createSidecarServer({
      token,
      service: {
        listSessions: async () => ({ sessions: [], fetchedAt: nowMs }),
        getSessionSnapshot: async () => ({}),
        getQuotaSummary: async (opts) => {
          seenOpts.push(opts);
          return { available: true, groups: [], stale: false, fetchedAt: nowMs };
        },
        getSettings: async () => ({}),
        updateSettings: async () => ({}),
        requestCompaction: async () => ({ accepted: true }),
      },
    });
    const { url } = await sidecar.listen();
    const resNormal = await fetch(`${url}/api/quota`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        origin: url,
        'x-statusbar-token': token,
      },
      body: JSON.stringify({}),
    });
    assert.equal(resNormal.status, 200);
    const resForce = await fetch(`${url}/api/quota`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        origin: url,
        'x-statusbar-token': token,
      },
      body: JSON.stringify({ forceRefresh: true }),
    });
    assert.equal(resForce.status, 200);
    assert.deepEqual(seenOpts, [undefined, { forceRefresh: true }]);
  } finally {
    if (sidecar) await sidecar.close();
    mockLs.closeAllConnections?.();
    await new Promise((resolve) => mockLs.close(resolve));
  }
});

test('TC-ADAPTER-SUBAGENT-NESTED-AND-ACTIVE (v3.4.7): detects nested trajectoryMetadata/metadata subagents and active descendant subagents without false positives', async () => {
  // 1. Real Antigravity LS nested trajectoryMetadata.parentConversationId & rootConversationId
  const summaries = {
    'sess-main': {
      summary: 'Main Lead',
      status: 'CASCADE_RUN_STATUS_IDLE',
      notFullyIdle: true,
      stepCount: 500,
      lastModifiedTime: '2026-11-30T11:00:00Z',
      trajectoryType: 'CORTEX_TRAJECTORY_TYPE_CASCADE',
      trajectoryMetadata: {
        rootConversationId: 'sess-main',
      },
    },
    'sess-sub-running': {
      summary: '',
      status: 'CASCADE_RUN_STATUS_RUNNING',
      stepCount: 120,
      lastModifiedTime: '2026-11-30T11:00:05Z',
      trajectoryType: 'CORTEX_TRAJECTORY_TYPE_CASCADE',
      trajectoryMetadata: {
        parentConversationId: 'sess-main',
        rootConversationId: 'sess-main',
      },
    },
    'sess-sub-bg-wait': {
      summary: '',
      status: 'CASCADE_RUN_STATUS_IDLE',
      notFullyIdle: true,
      stepCount: 80,
      lastModifiedTime: '2026-11-30T11:00:04Z',
      trajectoryMetadata: {
        parentConversationId: 'sess-main-bg',
        rootConversationId: 'sess-main-bg',
      },
    },
    'sess-main-bg': {
      summary: 'Waiting on BG Subagent',
      status: 'CASCADE_RUN_STATUS_IDLE',
      stepCount: 200,
      lastModifiedTime: '2026-11-30T11:00:03Z',
      trajectoryMetadata: {
        rootConversationId: 'sess-main-bg',
      },
    },
    'sess-main-daemon-only': {
      summary: 'Daemon Only Main',
      status: 'CASCADE_RUN_STATUS_IDLE',
      notFullyIdle: true,
      stepCount: 150,
      lastModifiedTime: '2026-11-30T11:00:02Z',
      trajectoryMetadata: {
        rootConversationId: 'sess-main-daemon-only',
      },
    },
    'sess-sub-done': {
      summary: '',
      status: 'CASCADE_RUN_STATUS_IDLE',
      notFullyIdle: false,
      stepCount: 90,
      lastModifiedTime: '2026-11-30T10:55:00Z',
      trajectoryMetadata: {
        parentConversationId: 'sess-main-daemon-only',
        rootConversationId: 'sess-main-daemon-only',
      },
    },
    'sess-grandchild-root-only': {
      summary: '',
      status: 'CASCADE_RUN_STATUS_RUNNING',
      stepCount: 15,
      lastModifiedTime: '2026-11-30T11:00:06Z',
      trajectoryMetadata: {
        rootConversationId: 'sess-main-grandparent',
      },
    },
    'sess-main-grandparent': {
      summary: 'Grandparent',
      status: 'CASCADE_RUN_STATUS_IDLE',
      stepCount: 300,
      lastModifiedTime: '2026-11-30T11:00:01Z',
      trajectoryMetadata: {
        rootConversationId: 'sess-main-grandparent',
      },
    },
    'sess-type-subagent': {
      summary: '',
      status: 'CASCADE_RUN_STATUS_IDLE',
      stepCount: 10,
      lastModifiedTime: '2026-11-30T10:50:00Z',
      trajectoryType: 'CORTEX_TRAJECTORY_TYPE_SUBAGENT',
    },
  };

  assert.equal(extractParentSessionId(summaries['sess-main'], 'sess-main'), null);
  assert.equal(extractParentSessionId(summaries['sess-sub-running'], 'sess-sub-running'), 'sess-main');
  assert.equal(
    extractParentSessionId(summaries['sess-grandchild-root-only'], 'sess-grandchild-root-only'),
    'sess-main-grandparent',
  );
  assert.equal(extractParentSessionId(null, 'sess-x'), null);

  assert.equal(hasActiveSubagentsForSession(summaries, 'sess-main'), true);
  assert.equal(hasActiveSubagentsForSession(summaries, 'sess-main-bg'), true);
  assert.equal(hasActiveSubagentsForSession(summaries, 'sess-main-grandparent'), true);
  assert.equal(
    hasActiveSubagentsForSession(summaries, 'sess-main-daemon-only'),
    false,
    'Own notFullyIdle (e.g. daemon) with only idle child subagents must not set hasActiveSubagents',
  );
  assert.equal(hasActiveSubagentsForSession(null, 'sess-main'), false);
  assert.equal(hasActiveSubagentsForSession(summaries, ''), false);

  const list = mapTrajectorySummaries({ trajectorySummaries: summaries });
  const byId = new Map(list.map((s) => [s.sessionId, s]));
  assert.equal(byId.get('sess-main').isSubagent, false);
  assert.equal(byId.get('sess-main').hasActiveSubagents, true);
  assert.equal(byId.get('sess-sub-running').isSubagent, true);
  assert.equal(byId.get('sess-sub-running').hasActiveSubagents, false);
  assert.equal(byId.get('sess-sub-bg-wait').isSubagent, true);
  assert.equal(byId.get('sess-main-bg').hasActiveSubagents, true);
  assert.equal(byId.get('sess-main-daemon-only').isSubagent, false);
  assert.equal(byId.get('sess-main-daemon-only').hasActiveSubagents, false);
  assert.equal(byId.get('sess-grandchild-root-only').isSubagent, true);
  assert.equal(byId.get('sess-main-grandparent').hasActiveSubagents, true);
  assert.equal(byId.get('sess-type-subagent').isSubagent, true);

  // 2. StreamAgentStateUpdates nested metadata.parentConversationId & trajectorySlice.metadata
  const fromStreamMeta = mapSessionTelemetry({
    requestedSessionId: 'sess-stream-sub',
    streamFrame: {
      update: {
        conversationId: 'sess-stream-sub',
        status: 'CASCADE_RUN_STATUS_RUNNING',
        metadata: { parentConversationId: 'sess-main' },
      },
    },
  });
  assert.equal(fromStreamMeta.isSubagent, true);

  const fromSliceMeta = mapSessionTelemetry({
    requestedSessionId: 'sess-slice-sub',
    streamFrame: {
      update: {
        conversationId: 'sess-slice-sub',
        status: 'CASCADE_RUN_STATUS_RUNNING',
        trajectorySlice: { metadata: { rootConversationId: 'sess-main' } },
      },
    },
  });
  assert.equal(fromSliceMeta.isSubagent, true);

  // 3. createAntigravityTelemetryAdapter propagates hasActiveSubagents dynamically from GetAllCascadeTrajectories
  let childActive = true;
  const adapter = createAntigravityTelemetryAdapter({
    callUnaryRpc: async (method) => {
      if (method === 'GetAllCascadeTrajectories') {
        return {
          trajectorySummaries: {
            'sess-main': {
              summary: 'Main',
              status: 'CASCADE_RUN_STATUS_IDLE',
              stepCount: 50,
              trajectoryMetadata: { rootConversationId: 'sess-main' },
            },
            'sess-child': {
              summary: '',
              status: childActive ? 'CASCADE_RUN_STATUS_RUNNING' : 'CASCADE_RUN_STATUS_IDLE',
              notFullyIdle: childActive,
              stepCount: 20,
              trajectoryMetadata: {
                parentConversationId: 'sess-main',
                rootConversationId: 'sess-main',
              },
            },
          },
        };
      }
      return {};
    },
    readFirstStreamFrame: async (_method, payload) => ({
      update: {
        conversationId: payload.conversationId,
        status: 'CASCADE_RUN_STATUS_IDLE',
        contextWindowUsage: { estimatedTokensUsed: 250_000, maxContextTokens: 512_000 },
      },
    }),
    getTailGeneratorMetadata: async () => [],
    getQuotaSummaryRaw: async () => ({ data: {}, stale: false, fetchedAt: 0 }),
  });

  const tActive = await adapter.getSessionTelemetry('sess-main');
  assert.equal(tActive.isSubagent, false);
  assert.equal(tActive.hasActiveSubagents, true);

  const tChild = await adapter.getSessionTelemetry('sess-child');
  assert.equal(tChild.isSubagent, true);
  assert.equal(tChild.hasActiveSubagents, false);

  childActive = false;
  const tDone = await adapter.getSessionTelemetry('sess-main');
  assert.equal(tDone.isSubagent, false);
  assert.equal(tDone.hasActiveSubagents, false);
});

test('TC-ADAPTER-MODEL-CHECKPOINT-ISOLATION (v3.7.1): checkpoint summarization and auxiliary calls never hijack conversation or subagent modelName', () => {
  const mainTurn = {
    stepIndices: [48530],
    chatModel: {
      modelDisplayName: 'Gemini 4 Neon (High)',
      usage: {
        apiProvider: 'API_PROVIDER_GOOGLE_GEMINI',
        inputTokens: '4200',
        cacheReadTokens: '355800',
      },
      chatStartMetadata: {
        startStepIndex: 48000,
        contextWindowMetadata: {
          estimatedTokensUsed: 380_000,
          maxContextTokens: 512_000,
          tokenBreakdown: {
            groups: [
              { source: 'TOKEN_SOURCE_SYSTEM', numTokens: '26200' },
              { source: 'TOKEN_TYPE_CHAT_MESSAGES', numTokens: '353800' },
            ],
          },
        },
      },
    },
  };

  // 1. Oversized >4MB session right after /compact where checkpoint summarization call ran on another model
  const checkpointSummaryOtherModel = {
    stepIndices: [48532],
    chatModel: {
      modelDisplayName: 'Gemini 4 Hydrogen (High)',
      usage: {
        apiProvider: 'API_PROVIDER_GOOGLE_GEMINI',
        inputTokens: '3382',
        cacheReadTokens: '257818',
      },
      chatStartMetadata: {
        startStepIndex: 48000,
        contextWindowMetadata: {
          estimatedTokensUsed: 261_200,
          maxContextTokens: 512_000,
        },
      },
    },
  };

  const postCompactMapped = mapSessionTelemetry({
    requestedSessionId: 'sess-oversized-cp-model',
    streamFrame: { update: { conversationId: 'sess-oversized-cp-model', status: 'CASCADE_RUN_STATUS_IDLE' } },
    trajectorySummary: { summary: 'Lead', stepCount: 48534, status: 'CASCADE_RUN_STATUS_IDLE' },
    generatorMetadata: [mainTurn, checkpointSummaryOtherModel],
    tailStepsOffset: 48530,
    tailSteps: [
      { type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE', status: 'CORTEX_STEP_STATUS_DONE' },
      { type: 'CORTEX_STEP_TYPE_USER_INPUT', status: 'CORTEX_STEP_STATUS_DONE' },
      {
        type: 'CORTEX_STEP_TYPE_CHECKPOINT',
        status: 'CORTEX_STEP_STATUS_DONE',
        metadata: { sourceTrajectoryStepInfo: { stepIndex: 48532 } },
        checkpoint: { includedStepIndexEnd: 48532, sessionSummary: 'x'.repeat(15_300) },
      },
    ],
  });
  assert.equal(
    postCompactMapped.modelName,
    'Gemini 4 Neon (High)',
    'Checkpoint summarization model must NEVER overwrite the main conversation modelName',
  );
  assert.equal(postCompactMapped.usedTokensSource, 'after_compaction');
  assert.equal(postCompactMapped.usedTokens, 31_300);
  assert.equal(postCompactMapped.cacheHitPercent, null);

  // 2. Normal <4MB stream with compactedAtStepIndices (no tailSteps) and running checkpoint step
  const streamCompacted = mapSessionTelemetry({
    requestedSessionId: 'sess-stream-cp-model',
    streamFrame: {
      update: {
        conversationId: 'sess-stream-cp-model',
        status: 'CASCADE_RUN_STATUS_IDLE',
        compactionInfo: { compactedAtStepIndices: [48532] },
        contextWindowUsage: {
          estimatedTokensUsed: 31_300,
          estimatedAfterCompaction: true,
          maxContextTokens: 512_000,
          lastStepIndex: 48532,
        },
      },
    },
    generatorMetadata: [mainTurn, checkpointSummaryOtherModel],
  });
  assert.equal(streamCompacted.modelName, 'Gemini 4 Neon (High)');
  assert.equal(streamCompacted.usedTokens, 31_300);

  // 3. Auxiliary chatModel call without contextWindowMetadata (e.g., title/utility call) on main & subagent
  const auxiliaryCall = {
    stepIndices: [48535],
    chatModel: {
      modelDisplayName: 'Gemini 4 Hydrogen (High)',
      usage: {
        apiProvider: 'API_PROVIDER_GOOGLE_GEMINI',
        inputTokens: '800',
        cacheReadTokens: '0',
      },
    },
  };
  const subagentWithAux = mapSessionTelemetry({
    requestedSessionId: 'sess-sub-aux',
    streamFrame: {
      update: {
        conversationId: 'sess-sub-aux',
        status: 'CASCADE_RUN_STATUS_RUNNING',
        metadata: { parentConversationId: 'sess-parent-1' },
      },
    },
    generatorMetadata: [mainTurn, auxiliaryCall],
    tailStepsOffset: 48535,
    tailSteps: [
      {
        type: 'CORTEX_STEP_TYPE_CHECKPOINT',
        status: 'CORTEX_STEP_STATUS_RUNNING',
        stepIndex: 48536,
      },
    ],
  });
  assert.equal(subagentWithAux.isSubagent, true);
  assert.equal(subagentWithAux.hostCompactionInProgress, true);
  assert.equal(
    subagentWithAux.modelName,
    'Gemini 4 Neon (High)',
    'Context-bearing conversation turn model must take precedence over auxiliary non-CWM calls',
  );

  // 4. Array skipCheckpointSteps + checkpoint-only fallback keeps honest model/usage when no other turn exists
  const directSkip = extractLatestUsageMetadata([mainTurn, checkpointSummaryOtherModel], {
    skipCheckpointSteps: [48532],
  });
  assert.equal(directSkip?.modelName, 'Gemini 4 Neon (High)');
  assert.equal(directSkip?.contextWindowEstimatedTokens, 380_000);

  const checkpointOnlyFallback = extractLatestUsageMetadata([checkpointSummaryOtherModel], {
    skipCheckpointSteps: [48532],
  });
  assert.equal(checkpointOnlyFallback?.modelName, null);
  assert.equal(checkpointOnlyFallback?.modelId, null);
  assert.equal(checkpointOnlyFallback?.contextWindowEstimatedTokens, 261_200);
  assert.equal(checkpointOnlyFallback?.inputTokens, 3382);
});

async function allocateFreeEphemeralPort() {
  const srv = http.createServer((_req, res) => res.end());
  await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve));
  const { port } = srv.address();
  await new Promise((resolve) => srv.close(resolve));
  return port;
}

async function writePortLeaseFile(hostDataDir, { port, leaseId, leaseToken }) {
  const leasesDir = path.join(hostDataDir, 'port-leases');
  await fs.mkdir(leasesDir, { recursive: true });
  const payload = {
    schemaVersion: 1,
    hostPid: process.pid,
    hostInstanceId: 'test-host-inst',
    pluginId: 'antigravity-statusbar',
    updatedAt: new Date().toISOString(),
    targets: {
      'antigravity-sidecar': {
        host: '127.0.0.1',
        port,
        origin: `http://127.0.0.1:${port}`,
        leaseId,
        leaseToken,
        preferredPort: 18910,
        fallbackUsed: port !== 18910,
        allocatedAt: new Date().toISOString(),
      },
    },
  };
  await fs.writeFile(
    path.join(leasesDir, 'antigravity-statusbar.json'),
    `${JSON.stringify(payload, null, 2)}\n`,
    'utf8',
  );
}

test('TC-ADDON-15 (v3.10.0): Sidecar binds Extenra v3.9.0 host-owned port lease, hot-rebinds on lease rotation, updates credentials in-place, and survives transient EADDRINUSE', async () => {
  assert.equal(resolveExplicitSidecarPort({}), null);
  assert.equal(resolveExplicitSidecarPort({ STATUSBAR_SIDECAR_PORT: '0' }), 0);
  assert.equal(resolveExplicitSidecarPort({ STATUSBAR_SIDECAR_PORT: '49250' }), 49250);
  assert.equal(resolveExplicitSidecarPort({ STATUSBAR_SIDECAR_PORT: '80' }), null);

  const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'statusbar-host-lease-int-'));
  const hostDataDir = path.join(tmpRoot, 'host-data');
  const dataDir = path.join(tmpRoot, 'plugin-data');
  await fs.mkdir(hostDataDir, { recursive: true });
  await fs.mkdir(dataDir, { recursive: true });

  const port1 = await allocateFreeEphemeralPort();
  const port2 = await allocateFreeEphemeralPort();
  const lease1 = {
    port: port1,
    leaseId: 'lease-int-1-0123456789',
    leaseToken: 'lease-int-token-1-0123456789abcdef',
  };
  await writePortLeaseFile(hostDataDir, lease1);

  const sidecarToken = 'sidecar-lease-int-token-32-chars';
  let started = null;
  let blocker = null;
  try {
    // 1. Starts directly on host-allocated port1 (ignoring default 18910)
    started = await startSidecar(
      {
        ANTIGRAVITY_SIDECAR_UI_TOKEN: sidecarToken,
        ANTIGRAVITY_ADDON_HOST_DATA_DIR: hostDataDir,
        ANTIGRAVITY_PLUGIN_DATA_DIR: dataDir,
        ANTIGRAVITY_LS_ADDRESS: '127.0.0.1:1',
        ANTIGRAVITY_CSRF_TOKEN: 'csrf-lease-test',
        STATUSBAR_SWEEP_INTERVAL_MS: '600000',
        STATUSBAR_LEASE_SYNC_INTERVAL_MS: '600000',
      },
      { watchStdin: false },
    );
    assert.equal(started.port, port1);
    assert.equal(started.url, `http://127.0.0.1:${port1}`);
    assert.equal(started.getActiveLease()?.leaseId, lease1.leaseId);
    // No-op reconcile on unchanged lease returns false
    assert.equal(await started.reconcileHostLease({ force: true }), false);

    const bridge1 = JSON.parse(
      await fs.readFile(path.join(hostDataDir, 'antigravity-statusbar-runtime.json'), 'utf8'),
    );
    assert.equal(bridge1.baseUrl, `http://127.0.0.1:${port1}`);

    // 2. Same-port lease credential rotation updates active lease in-place without changing port
    const lease1b = {
      port: port1,
      leaseId: 'lease-int-1b-9876543210',
      leaseToken: 'lease-int-token-1b-fedcba9876543210',
    };
    await writePortLeaseFile(hostDataDir, lease1b);
    const updatedInPlace = await started.reconcileHostLease({ force: true });
    assert.equal(updatedInPlace, true);
    assert.equal(started.port, port1);
    assert.equal(started.getActiveLease()?.leaseId, lease1b.leaseId);

    // 3. Transient EADDRINUSE on port2 keeps port1 alive; once port2 frees, hot-rebind succeeds atomically
    blocker = http.createServer((_req, res) => res.end());
    await new Promise((resolve) => blocker.listen(port2, '127.0.0.1', resolve));

    const lease2 = {
      port: port2,
      leaseId: 'lease-int-2-abcdef012345',
      leaseToken: 'lease-int-token-2-abcdef0123456789',
    };
    await writePortLeaseFile(hostDataDir, lease2);
    const blockedRebind = await started.reconcileHostLease({ force: true });
    assert.equal(blockedRebind, false, 'Transient EADDRINUSE must keep previous server alive');
    assert.equal(started.port, port1);

    await new Promise((resolve) => blocker.close(resolve));
    blocker = null;

    const rebound = await started.reconcileHostLease({ force: true });
    assert.equal(rebound, true, 'Once target lease port is free, Sidecar must hot-rebind atomically');
    assert.equal(started.port, port2);
    assert.equal(started.url, `http://127.0.0.1:${port2}`);
    assert.equal(started.getActiveLease()?.leaseId, lease2.leaseId);

    const bridge2 = JSON.parse(
      await fs.readFile(path.join(hostDataDir, 'antigravity-statusbar-runtime.json'), 'utf8'),
    );
    assert.equal(bridge2.baseUrl, `http://127.0.0.1:${port2}`);

    // Verify tokenless brokered POST on newly bound port2 succeeds with lease2 headers and rejects lease1 headers
    const postToPort2 = (leaseHeaders) =>
      new Promise((resolve, reject) => {
        const req = http.request(
          {
            hostname: '127.0.0.1',
            port: port2,
            method: 'POST',
            path: '/api/settings/get',
            headers: {
              host: `127.0.0.1:${port2}`,
              origin: `http://127.0.0.1:${port2}`,
              'content-type': 'application/json',
              'x-addon-host-broker': '1',
              'x-addon-host-plugin': 'antigravity-statusbar',
              'x-addon-host-port-target': 'antigravity-sidecar',
              ...leaseHeaders,
            },
          },
          (res) => {
            res.resume();
            res.on('end', () => resolve(res.statusCode));
          },
        );
        req.on('error', reject);
        req.end('{}');
      });

    assert.equal(
      await postToPort2({
        'x-addon-host-lease-id': lease2.leaseId,
        'x-addon-host-lease-token': lease2.leaseToken,
      }),
      200,
    );
    assert.equal(
      await postToPort2({
        'x-addon-host-lease-id': lease1.leaseId,
        'x-addon-host-lease-token': lease1.leaseToken,
      }),
      403,
    );

    // Zero-race same-port credential rotation detected directly via onLeaseMismatch before timer fires
    const lease2b = {
      port: port2,
      leaseId: 'lease-int-2b-1122334455',
      leaseToken: 'lease-int-token-2b-1122334455667788',
    };
    await writePortLeaseFile(hostDataDir, lease2b);
    assert.equal(
      await postToPort2({
        'x-addon-host-lease-id': lease2b.leaseId,
        'x-addon-host-lease-token': lease2b.leaseToken,
      }),
      200,
    );
    assert.equal(started.getActiveLease()?.leaseId, lease2b.leaseId);

    // 4. Removing lease file clears active host lease cleanly
    await fs.unlink(path.join(hostDataDir, 'port-leases', 'antigravity-statusbar.json'));
    // Unmatched broker credentials after lease deletion return 403 (onLeaseMismatch -> null)
    assert.equal(
      await postToPort2({
        'x-addon-host-lease-id': lease1.leaseId,
        'x-addon-host-lease-token': lease1.leaseToken,
      }),
      403,
    );
    const clearedRes = await started.reconcileHostLease({ force: true });
    assert.equal(clearedRes, false);
    assert.equal(started.getActiveLease(), null);
  } finally {
    if (blocker) {
      blocker.closeAllConnections?.();
      await new Promise((resolve) => blocker.close(resolve));
    }
    if (started) await started.stop();
    await fs.rm(tmpRoot, { recursive: true, force: true });
  }

  // 5. Non-fatal publisher failure during hot-rebind still swaps Sidecar cleanly
  const tmpPubFail = await fs.mkdtemp(path.join(os.tmpdir(), 'statusbar-lease-pubfail-'));
  const pubHostDir = path.join(tmpPubFail, 'host-data');
  const pubDataDir = path.join(tmpPubFail, 'plugin-data');
  await fs.mkdir(pubHostDir, { recursive: true });
  await fs.mkdir(pubDataDir, { recursive: true });
  const pA = await allocateFreeEphemeralPort();
  const pB = await allocateFreeEphemeralPort();
  await writePortLeaseFile(pubHostDir, {
    port: pA,
    leaseId: 'lease-pubfail-a-012345',
    leaseToken: 'lease-pubfail-token-a-0123456789',
  });
  let publishCalls = 0;
  let startedPubFail = null;
  try {
    startedPubFail = await startSidecar(
      {
        ANTIGRAVITY_SIDECAR_UI_TOKEN: sidecarToken,
        ANTIGRAVITY_ADDON_HOST_DATA_DIR: pubHostDir,
        ANTIGRAVITY_PLUGIN_DATA_DIR: pubDataDir,
        ANTIGRAVITY_LS_ADDRESS: '127.0.0.1:1',
        ANTIGRAVITY_CSRF_TOKEN: 'csrf-pubfail',
        STATUSBAR_SWEEP_INTERVAL_MS: '600000',
        STATUSBAR_LEASE_SYNC_INTERVAL_MS: '600000',
      },
      {
        watchStdin: false,
        rendererPublisher: {
          async publish() {
            publishCalls += 1;
            if (publishCalls > 1) throw new Error('EACCES_SIMULATED');
            return 'ok';
          },
          async teardown() {},
          teardownSync() {},
        },
      },
    );
    assert.equal(startedPubFail.port, pA);
    await writePortLeaseFile(pubHostDir, {
      port: pB,
      leaseId: 'lease-pubfail-b-012345',
      leaseToken: 'lease-pubfail-token-b-0123456789',
    });
    assert.equal(await startedPubFail.reconcileHostLease({ force: true }), true);
    assert.equal(startedPubFail.port, pB);
  } finally {
    if (startedPubFail) await startedPubFail.stop();
    await fs.rm(tmpPubFail, { recursive: true, force: true });
  }

  // 6. Initial EADDRINUSE fallback must NOT lock lastFingerprint: once the leased port frees up,
  //    the next non-forced reconcileHostLease({ force: false }) with the same fingerprint rebinds cleanly
  const tmpFallback = await fs.mkdtemp(path.join(os.tmpdir(), 'statusbar-lease-eaddrinuse-'));
  const fbHostDir = path.join(tmpFallback, 'host-data');
  const fbDataDir = path.join(tmpFallback, 'plugin-data');
  await fs.mkdir(fbHostDir, { recursive: true });
  await fs.mkdir(fbDataDir, { recursive: true });
  const fbLeasePort = await allocateFreeEphemeralPort();
  await writePortLeaseFile(fbHostDir, {
    port: fbLeasePort,
    leaseId: 'lease-eaddrinuse-012345',
    leaseToken: 'lease-eaddrinuse-token-0123456789',
  });
  let fbBlocker = http.createServer((_req, res) => res.end('busy'));
  await new Promise((resolve) => fbBlocker.listen(fbLeasePort, '127.0.0.1', resolve));
  let startedFb = null;
  try {
    startedFb = await startSidecar(
      {
        ANTIGRAVITY_SIDECAR_UI_TOKEN: sidecarToken,
        ANTIGRAVITY_ADDON_HOST_DATA_DIR: fbHostDir,
        ANTIGRAVITY_PLUGIN_DATA_DIR: fbDataDir,
        ANTIGRAVITY_LS_ADDRESS: '127.0.0.1:1',
        ANTIGRAVITY_CSRF_TOKEN: 'csrf-fb',
        STATUSBAR_DISABLE_ADDON_PUBLISH: '1',
        STATUSBAR_SWEEP_INTERVAL_MS: '600000',
        STATUSBAR_LEASE_SYNC_INTERVAL_MS: '600000',
      },
      {
        watchStdin: false,
        statHostPortLeaseFingerprint: () => 'constant-fp-v1',
      },
    );
    assert.notEqual(startedFb.port, fbLeasePort, 'Sidecar must fall back to ephemeral port on initial EADDRINUSE');
    assert.equal(startedFb.getActiveLease(), null);

    // Free the leased port without changing the lease file fingerprint
    fbBlocker.closeAllConnections?.();
    await new Promise((resolve) => fbBlocker.close(resolve));
    fbBlocker = null;

    const recovered = await startedFb.reconcileHostLease({ force: false });
    assert.equal(recovered, true, 'Non-forced reconcileHostLease must recover after initial EADDRINUSE fallback');
    assert.equal(startedFb.port, fbLeasePort);
    assert.equal(startedFb.getActiveLease()?.leaseId, 'lease-eaddrinuse-012345');

    // Once bound to the host-leased port, unchanged fingerprint short-circuits cleanly
    assert.equal(await startedFb.reconcileHostLease({ force: false }), false);
  } finally {
    if (fbBlocker) {
      fbBlocker.closeAllConnections?.();
      await new Promise((resolve) => fbBlocker.close(resolve));
    }
    if (startedFb) await startedFb.stop();
    await fs.rm(tmpFallback, { recursive: true, force: true });
  }

  // 7. Background leaseSyncTimer automatically reconciles lease rotation without manual calls
  const tmpTimer = await fs.mkdtemp(path.join(os.tmpdir(), 'statusbar-lease-timer-'));
  const timerHostDir = path.join(tmpTimer, 'host-data');
  const timerDataDir = path.join(tmpTimer, 'plugin-data');
  await fs.mkdir(timerHostDir, { recursive: true });
  await fs.mkdir(timerDataDir, { recursive: true });
  const timerPort = await allocateFreeEphemeralPort();
  await writePortLeaseFile(timerHostDir, {
    port: timerPort,
    leaseId: 'lease-timer-1-012345',
    leaseToken: 'lease-timer-token-1-0123456789',
  });
  let startedTimer = null;
  try {
    startedTimer = await startSidecar(
      {
        ANTIGRAVITY_SIDECAR_UI_TOKEN: sidecarToken,
        ANTIGRAVITY_ADDON_HOST_DATA_DIR: timerHostDir,
        ANTIGRAVITY_PLUGIN_DATA_DIR: timerDataDir,
        ANTIGRAVITY_LS_ADDRESS: '127.0.0.1:1',
        ANTIGRAVITY_CSRF_TOKEN: 'csrf-timer',
        STATUSBAR_DISABLE_ADDON_PUBLISH: '1',
        STATUSBAR_SWEEP_INTERVAL_MS: '600000',
        STATUSBAR_LEASE_SYNC_INTERVAL_MS: '200',
      },
      { watchStdin: false },
    );
    assert.equal(startedTimer.getActiveLease()?.leaseId, 'lease-timer-1-012345');

    await writePortLeaseFile(timerHostDir, {
      port: timerPort,
      leaseId: 'lease-timer-2-987654',
      leaseToken: 'lease-timer-token-2-9876543210',
    });

    const deadline = Date.now() + 3_000;
    while (
      startedTimer.getActiveLease()?.leaseId !== 'lease-timer-2-987654' &&
      Date.now() < deadline
    ) {
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    assert.equal(
      startedTimer.getActiveLease()?.leaseId,
      'lease-timer-2-987654',
      'Background leaseSyncTimer must detect and apply rotated host lease automatically',
    );
  } finally {
    if (startedTimer) await startedTimer.stop();
    await fs.rm(tmpTimer, { recursive: true, force: true });
  }
});

test('TC-COMPACT-CFG-01: sanitizeCascadeConfig, extractLatestCascadeConfig, and extractTailCheckpoint handle CoreDirect configs and superseded/error steps', () => {
  // 1. Rejects non-objects, arrays, missing model, oversized payloads, and strips prototype-polluting keys
  assert.equal(sanitizeCascadeConfig(null), null);
  assert.equal(sanitizeCascadeConfig([]), null);
  assert.equal(sanitizeCascadeConfig({ plannerConfig: {} }), null);
  assert.equal(
    sanitizeCascadeConfig({
      plannerConfig: { planModel: 'MODEL_PLACEHOLDER_M532', bigBlob: 'x'.repeat(70_000) },
    }),
    null,
  );

  const polluted = JSON.parse(
    '{"__proto__":{"polluted":true},"plannerConfig":{"planModel":"MODEL_PLACEHOLDER_M532","nested":[1,{"constructor":"bad","ok":true}]},"executorConfig":{"useCoreDirect":true}}',
  );
  const cleaned = sanitizeCascadeConfig(polluted);
  assert.equal(cleaned.plannerConfig.planModel, 'MODEL_PLACEHOLDER_M532');
  assert.equal(cleaned.executorConfig.useCoreDirect, true);
  assert.equal(Object.hasOwn(cleaned, '__proto__'), false);
  assert.equal(Object.hasOwn(cleaned.plannerConfig.nested[1], 'constructor'), false);
  assert.equal(cleaned.plannerConfig.nested[1].ok, true);

  // Depth boundary (>16): must truncate (fail-closed) without returning raw references or bypassing forbidden-key filtering
  const deepPoison = JSON.parse('{"__proto__":{"polluted":true},"constructor":"bad","prototype":"bad","leaf":1}');
  let nested = deepPoison;
  for (let d = 0; d < 18; d += 1) {
    nested = { child: nested };
  }
  const deepConfig = {
    plannerConfig: { planModel: 'MODEL_PLACEHOLDER_M532' },
    deepBranch: nested,
    deepArrayBranch: [nested],
  };
  const deepCleaned = sanitizeCascadeConfig(deepConfig);
  assert.equal(deepCleaned?.plannerConfig?.planModel, 'MODEL_PLACEHOLDER_M532');
  let cursor = deepCleaned.deepBranch;
  let reachedDepth = 0;
  let foundSharedRef = false;
  while (cursor && typeof cursor === 'object' && 'child' in cursor) {
    if (cursor === deepPoison) foundSharedRef = true;
    cursor = cursor.child;
    reachedDepth += 1;
  }
  assert.equal(foundSharedRef, false, 'Depth > 16 must NEVER return raw object reference');
  assert.ok(reachedDepth <= 16, `Expected depth truncation at <= 16, got ${reachedDepth}`);
  assert.equal(JSON.stringify(deepCleaned).includes('"polluted"'), false, 'Forbidden keys beyond depth 16 must be stripped');
  assert.equal(JSON.stringify(deepCleaned).includes('"constructor"'), false, 'Forbidden constructor key beyond depth 16 must be stripped');
  assert.equal(Array.isArray(deepCleaned.deepArrayBranch), true);

  // Supports requestedModel (string and object forms) in addition to planModel
  assert.equal(
    sanitizeCascadeConfig({ plannerConfig: { requestedModel: 'MODEL_PLACEHOLDER_M525' } })
      ?.plannerConfig?.requestedModel,
    'MODEL_PLACEHOLDER_M525',
  );
  assert.equal(
    sanitizeCascadeConfig({ plannerConfig: { requestedModel: { model: 'MODEL_PLACEHOLDER_M533' } } })
      ?.plannerConfig?.requestedModel?.model,
    'MODEL_PLACEHOLDER_M533',
  );

  // 2. extractLatestCascadeConfig scans backwards and skips model-less USER_INPUT steps (e.g., bare /compact)
  assert.equal(extractLatestCascadeConfig([]), null);
  const steps = [
    {
      type: 'CORTEX_STEP_TYPE_USER_INPUT',
      userInput: {
        lastUserConfig: { plannerConfig: { planModel: 'MODEL_PLACEHOLDER_M532' } },
      },
    },
    {
      type: 'CORTEX_STEP_TYPE_USER_INPUT',
      userInput: {
        userConfig: { plannerConfig: {} }, // model-less must be skipped
      },
    },
    {
      type: 'CORTEX_STEP_TYPE_USER_INPUT',
      userInput: { items: [{ text: '/compact' }] }, // no userConfig must be skipped
    },
  ];
  assert.equal(extractLatestCascadeConfig(steps)?.plannerConfig?.planModel, 'MODEL_PLACEHOLDER_M532');

  // 3. extractTailCheckpoint tracks ERROR_MESSAGE steps and prevents superseded RUNNING checkpoints from sticking
  const cpWithError = extractTailCheckpoint(
    [
      { type: 'CORTEX_STEP_TYPE_CHECKPOINT', status: 'CORTEX_STEP_STATUS_RUNNING' },
      {
        type: 'CORTEX_STEP_TYPE_ERROR_MESSAGE',
        status: 'CORTEX_STEP_STATUS_DONE',
        errorMessage: {
          error: {
            shortError: 'failed to construct executor: plan model not specified',
            userErrorMessage: 'Agent execution terminated due to error.',
          },
        },
      },
    ],
    20995,
  );
  assert.equal(cpWithError.inProgress, false, 'RUNNING checkpoint superseded by ERROR_MESSAGE must NOT stick inProgress');
  assert.equal(cpWithError.lastErrorStep, 20996);
  assert.match(cpWithError.lastErrorMessage, /plan model not specified/);

  // Completed checkpoint after an older RUNNING checkpoint also clears inProgress
  const cpSupersededByDone = extractTailCheckpoint(
    [
      { type: 'CORTEX_STEP_TYPE_CHECKPOINT', status: 'CORTEX_STEP_STATUS_PENDING' },
      {
        type: 'CORTEX_STEP_TYPE_CHECKPOINT',
        status: 'CORTEX_STEP_STATUS_DONE',
        checkpoint: { includedStepIndexEnd: 105, sessionSummary: 'summary' },
      },
    ],
    104,
  );
  assert.equal(cpSupersededByDone.inProgress, false);
  assert.equal(cpSupersededByDone.lastCompletedStep, 105);
  assert.equal(cpSupersededByDone.lastErrorStep, null);
});

test('TC-COMPACT-CFG-02: telemetryAdapter.getCascadeConfig resolves via lastUserInputStepIndex -> cache -> tailSteps -> generatorMetadata fallback and compactionAdapter attaches cascadeConfig', async () => {
  const stepCalls = [];
  let failLastUiLookup = false;
  let tailStepsForSession = [];
  let metaForSession = [];

  const mockTransport = {
    callUnaryRpc: async (method, payload) => {
      if (method === 'GetAllCascadeTrajectories') {
        return {
          trajectorySummaries: {
            'sess-direct': { stepCount: 120, lastUserInputStepIndex: 115, status: 'CASCADE_RUN_STATUS_IDLE' },
            'sess-tail': { stepCount: 200, lastUserInputStepIndex: 10, status: 'CASCADE_RUN_STATUS_IDLE' },
            'sess-meta': { stepCount: 500, lastUserInputStepIndex: 5, status: 'CASCADE_RUN_STATUS_IDLE' },
            'sess-empty': { stepCount: 10, status: 'CASCADE_RUN_STATUS_IDLE' },
          },
        };
      }
      if (method === 'GetCascadeTrajectorySteps') {
        stepCalls.push(payload);
        if (payload.cascadeId === 'sess-direct' && !failLastUiLookup) {
          return {
            steps: [
              {
                type: 'CORTEX_STEP_TYPE_USER_INPUT',
                userInput: {
                  userConfig: {
                    plannerConfig: { planModel: 'MODEL_PLACEHOLDER_M532' },
                    executorConfig: { useCoreDirect: true },
                  },
                },
              },
            ],
          };
        }
        throw Object.assign(new Error('LS RPC GetCascadeTrajectorySteps exceeded 4MB response cap.'), {
          details: { reason: 'RESPONSE_CAP_EXCEEDED' },
        });
      }
      return {};
    },
    readFirstStreamFrame: async () => {
      throw Object.assign(new Error('exceeds 4MB cap'), {
        details: { reason: 'ERR_STREAM_FRAME_TOO_LARGE' },
      });
    },
    getTailTrajectorySteps: async (cid) => {
      if (cid === 'sess-tail') {
        return { stepOffset: 160, steps: tailStepsForSession };
      }
      if (cid === 'sess-meta') {
        return {
          stepOffset: 498,
          steps: [
            { type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE', status: 'CORTEX_STEP_STATUS_DONE' },
            {
              type: 'CORTEX_STEP_TYPE_CHECKPOINT',
              status: 'CORTEX_STEP_STATUS_DONE',
              checkpoint: { includedStepIndexEnd: 499, sessionSummary: 'summary' },
            },
          ],
        };
      }
      return { stepOffset: 0, steps: [] };
    },
    getTailGeneratorMetadata: async (cid) => (cid === 'sess-meta' ? metaForSession : []),
    getQuotaSummaryRaw: async () => ({ data: null, stale: false, fetchedAt: 0 }),
  };

  const telemetryAdapter = createAntigravityTelemetryAdapter(mockTransport);

  // 1. Priority 1: Direct lastUserInputStepIndex lookup
  const cfgDirect = await telemetryAdapter.getCascadeConfig('sess-direct');
  assert.equal(cfgDirect?.plannerConfig?.planModel, 'MODEL_PLACEHOLDER_M532');
  assert.equal(cfgDirect?.executorConfig?.useCoreDirect, true);
  assert.equal(stepCalls.some((c) => c.cascadeId === 'sess-direct' && c.stepOffset === 115), true);

  // 2. Priority 2: Cached config survives subsequent >4MB lastUserInputStepIndex overflow
  failLastUiLookup = true;
  const cfgCached = await telemetryAdapter.getCascadeConfig('sess-direct');
  assert.equal(cfgCached?.plannerConfig?.planModel, 'MODEL_PLACEHOLDER_M532');
  assert.equal(cfgCached?.executorConfig?.useCoreDirect, true);

  // 3. Priority 3: Tail steps scan when lastUserInputStepIndex overflows and cache is cold
  tailStepsForSession = [
    {
      type: 'CORTEX_STEP_TYPE_USER_INPUT',
      userInput: {
        lastUserConfig: { plannerConfig: { planModel: 'MODEL_PLACEHOLDER_M533' } },
      },
    },
  ];
  const cfgTail = await telemetryAdapter.getCascadeConfig('sess-tail');
  assert.equal(cfgTail?.plannerConfig?.planModel, 'MODEL_PLACEHOLDER_M533');

  // 4. Priority 4: Minimal planModel fallback from generatorMetadata chatModel.model when steps yield no config
  //    AND checkpoint summarization model IDs MUST be skipped in both getSessionTelemetry() and getCascadeConfig()
  metaForSession = [
    {
      stepIndices: [498],
      chatModel: {
        model: 'MODEL_PLACEHOLDER_M525',
        modelDisplayName: 'Gemini 4 Hydrogen (High)',
        chatStartMetadata: { contextWindowMetadata: { estimatedTokensUsed: 100_000, maxContextTokens: 512_000 } },
      },
    },
    {
      stepIndices: [499],
      chatModel: {
        model: 'MODEL_CHECKPOINT_SUMMARIZER_FLASH',
        modelDisplayName: 'Gemini Flash Summarizer',
      },
    },
  ];
  const cfgMeta = await telemetryAdapter.getCascadeConfig('sess-meta');
  assert.deepEqual(cfgMeta, { plannerConfig: { planModel: 'MODEL_PLACEHOLDER_M525' } });

  // Verify skipCheckpointSteps on getSessionTelemetry() & cold getCascadeConfig() when checkpoint step is in tailSteps
  const cpMetaList = [
    {
      stepIndices: [10],
      chatModel: {
        model: 'MODEL_CONVERSATION_MAIN',
        modelDisplayName: 'Gemini 4 Neon (High)',
        chatStartMetadata: { contextWindowMetadata: { estimatedTokensUsed: 90_000, maxContextTokens: 512_000 } },
      },
    },
    {
      stepIndices: [11],
      chatModel: {
        model: 'MODEL_CHECKPOINT_SUMMARIZER_FLASH',
        modelDisplayName: 'Gemini Flash Summarizer',
        chatStartMetadata: { contextWindowMetadata: { estimatedTokensUsed: 12_000, maxContextTokens: 512_000 } },
      },
    },
  ];
  const cpTransport = {
    callUnaryRpc: async (method) => {
      if (method === 'GetAllCascadeTrajectories') {
        return {
          trajectorySummaries: {
            'sess-cp-tel': { stepCount: 12, status: 'CASCADE_RUN_STATUS_IDLE' },
            'sess-cp-cold': { stepCount: 12, status: 'CASCADE_RUN_STATUS_IDLE' },
            'sess-cp-only': { stepCount: 12, status: 'CASCADE_RUN_STATUS_IDLE' },
          },
        };
      }
      throw new Error('oversize');
    },
    readFirstStreamFrame: async (_method, payload) => ({
      update: {
        conversationId: payload?.conversationId,
        status: 'CASCADE_RUN_STATUS_IDLE',
        compactionInfo: { compactedAtStepIndices: [11] },
      },
    }),
    getTailTrajectorySteps: async () => ({
      stepOffset: 11,
      steps: [
        {
          type: 'CORTEX_STEP_TYPE_CHECKPOINT',
          status: 'CORTEX_STEP_STATUS_DONE',
          checkpoint: { includedStepIndexEnd: 11, sessionSummary: 'summary' },
        },
      ],
    }),
    getTailGeneratorMetadata: async (cid) => (cid === 'sess-cp-only' ? [cpMetaList[1]] : cpMetaList),
    getQuotaSummaryRaw: async () => ({ data: null, stale: false, fetchedAt: 0 }),
  };
  const cpAdapter = createAntigravityTelemetryAdapter(cpTransport);
  await cpAdapter.getSessionTelemetry('sess-cp-tel', { includeTailSteps: true });
  assert.deepEqual(
    await cpAdapter.getCascadeConfig('sess-cp-tel'),
    { plannerConfig: { planModel: 'MODEL_CONVERSATION_MAIN' } },
    'getSessionTelemetry() must skip checkpoint summarizer modelId when populating knownRawModelIds',
  );
  assert.deepEqual(
    await cpAdapter.getCascadeConfig('sess-cp-cold'),
    { plannerConfig: { planModel: 'MODEL_CONVERSATION_MAIN' } },
    'Cold getCascadeConfig() fallback must pass skipCheckpointSteps and exclude summarizer modelId',
  );
  assert.equal(
    await cpAdapter.getCascadeConfig('sess-cp-only'),
    null,
    'Checkpoint-only generatorMetadata must NOT fall back to summarizer modelId',
  );

  // 5. Priority 5: Empty/invalid session returns null cleanly
  assert.equal(await telemetryAdapter.getCascadeConfig('sess-empty'), null);
  assert.equal(await telemetryAdapter.getCascadeConfig('   '), null);

  // 6. Compaction adapter attaches resolved cascadeConfig to BOTH compactSession and sendCommand RPC
  const sentRpcPayloads = [];
  const compactAdapter = createAntigravityCompactionAdapter({
    lsTransport: {
      callUnaryRpc: async (method, payload) => {
        sentRpcPayloads.push({ method, payload });
        return {};
      },
    },
    resolveCascadeConfig: (sid) => telemetryAdapter.getCascadeConfig(sid),
  });

  const cRes = await compactAdapter.compactSession('sess-direct');
  assert.equal(cRes.accepted, true);
  assert.equal(sentRpcPayloads[0].method, 'SendUserCascadeMessage');
  assert.equal(sentRpcPayloads[0].payload.cascadeConfig?.plannerConfig?.planModel, 'MODEL_PLACEHOLDER_M532');
  assert.equal(sentRpcPayloads[0].payload.cascadeConfig?.executorConfig?.useCoreDirect, true);

  const cmdRes = await compactAdapter.sendCommand('sess-meta', '-leading-dash-command');
  assert.equal(cmdRes.accepted, true);
  assert.equal(sentRpcPayloads[1].method, 'SendUserCascadeMessage');
  assert.deepEqual(sentRpcPayloads[1].payload.cascadeConfig, {
    plannerConfig: { planModel: 'MODEL_PLACEHOLDER_M525' },
  });

  // 7. Resolver error is fail-open (still dispatches RPC without throwing)
  const throwingAdapter = createAntigravityCompactionAdapter({
    lsTransport: {
      callUnaryRpc: async (method, payload) => {
        sentRpcPayloads.push({ method, payload });
        return {};
      },
    },
    resolveCascadeConfig: async () => {
      throw new Error('Transient lookup failure');
    },
  });
  const fallbackRes = await throwingAdapter.compactSession('sess-direct');
  assert.equal(fallbackRes.accepted, true);
  assert.equal('cascadeConfig' in sentRpcPayloads[2].payload, false);

  await compactAdapter.dispose();
  await throwingAdapter.dispose();
});

test('TC-COMPACT-CFG-03: cold getCascadeConfig fails closed when tail steps fail without stream checkpoint evidence and falls back to verified stream compactionInfo', async () => {
  const mixedMeta = [
    {
      stepIndices: [10],
      chatModel: {
        model: 'MODEL_CONVERSATION_MAIN',
        modelDisplayName: 'Gemini 4 Neon (High)',
        chatStartMetadata: { contextWindowMetadata: { estimatedTokensUsed: 95_000, maxContextTokens: 512_000 } },
      },
    },
    {
      stepIndices: [11],
      chatModel: {
        model: 'MODEL_CHECKPOINT_SUMMARIZER_FLASH',
        modelDisplayName: 'Gemini Flash Summarizer',
        chatStartMetadata: { contextWindowMetadata: { estimatedTokensUsed: 14_000, maxContextTokens: 512_000 } },
      },
    },
  ];
  const summaryOnlyMeta = [mixedMeta[1]];

  // 1. Both tailSteps and stream fail -> fail-closed (null) AND zero cache pollution in knownRawModelIds
  let tailShouldThrow = true;
  let streamMode = 'throw-4mb';
  const resilientAdapter = createAntigravityTelemetryAdapter({
    callUnaryRpc: async (method) => {
      if (method === 'GetAllCascadeTrajectories') {
        return {
          trajectorySummaries: {
            'sess-degraded': { stepCount: 12, status: 'CASCADE_RUN_STATUS_IDLE' },
            'sess-degraded-only': { stepCount: 12, status: 'CASCADE_RUN_STATUS_IDLE' },
            'sess-stream-ok': { stepCount: 12, status: 'CASCADE_RUN_STATUS_IDLE' },
            'sess-stream-only': { stepCount: 12, status: 'CASCADE_RUN_STATUS_IDLE' },
            'sess-stream-wrong': { stepCount: 12, status: 'CASCADE_RUN_STATUS_IDLE' },
            'sess-tel-degraded': { stepCount: 12, status: 'CASCADE_RUN_STATUS_IDLE' },
          },
        };
      }
      throw new Error('oversize');
    },
    readFirstStreamFrame: async (_method, payload) => {
      if (streamMode === 'throw-4mb') {
        throw Object.assign(new Error('exceeds 4MB cap'), {
          details: { reason: 'ERR_STREAM_FRAME_TOO_LARGE' },
        });
      }
      if (streamMode === 'mismatch') {
        return { update: { conversationId: 'other-session', status: 'CASCADE_RUN_STATUS_IDLE' } };
      }
      return {
        update: {
          conversationId: payload?.conversationId,
          status: 'CASCADE_RUN_STATUS_IDLE',
          compactionInfo: { compactedAtStepIndices: [11] },
        },
      };
    },
    getTailTrajectorySteps: async () => {
      if (tailShouldThrow) throw new Error('transient tail RPC error');
      return {
        stepOffset: 10,
        steps: [
          { type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE', status: 'CORTEX_STEP_STATUS_DONE' },
          {
            type: 'CORTEX_STEP_TYPE_CHECKPOINT',
            status: 'CORTEX_STEP_STATUS_DONE',
            checkpoint: { includedStepIndexEnd: 11, sessionSummary: 'summary' },
          },
        ],
      };
    },
    getTailGeneratorMetadata: async (cid) =>
      cid === 'sess-degraded-only' || cid === 'sess-stream-only' ? summaryOnlyMeta : mixedMeta,
    getQuotaSummaryRaw: async () => ({ data: null, stale: false, fetchedAt: 0 }),
  });

  assert.equal(
    await resilientAdapter.getCascadeConfig('sess-degraded'),
    null,
    'Cold getCascadeConfig must fail closed when both tail steps and stream checkpoint lookups fail',
  );
  assert.equal(
    await resilientAdapter.getCascadeConfig('sess-degraded-only'),
    null,
    'Checkpoint-only cold getCascadeConfig must return null when checkpoint evidence is unavailable',
  );

  // Even getSessionTelemetry under degraded stream + failed tail must not poison knownRawModelIds
  await resilientAdapter.getSessionTelemetry('sess-tel-degraded');
  assert.equal(
    await resilientAdapter.getCascadeConfig('sess-tel-degraded'),
    null,
    'Degraded getSessionTelemetry without checkpoint evidence must not cache summarizer modelId',
  );

  // 2. Cross-session stream frame mismatch must be rejected
  streamMode = 'mismatch';
  assert.equal(
    await resilientAdapter.getCascadeConfig('sess-stream-wrong'),
    null,
    'Mismatched conversationId on stream fallback must fail closed',
  );

  // 3. When tail steps fail but stream frame succeeds with matching session compactionInfo,
  //    summarizer step 11 is skipped and conversation main model is resolved
  streamMode = 'ok';
  assert.deepEqual(
    await resilientAdapter.getCascadeConfig('sess-stream-ok'),
    { plannerConfig: { planModel: 'MODEL_CONVERSATION_MAIN' } },
    'Stream compactionInfo fallback must filter checkpoint summarizer when tail lookup throws',
  );
  assert.equal(
    await resilientAdapter.getCascadeConfig('sess-stream-only'),
    null,
    'Stream compactionInfo fallback must return null when only summarizer metadata exists',
  );

  // 4. Once tail lookup recovers, previously failed session resolves clean main model (proves zero cache poisoning)
  tailShouldThrow = false;
  assert.deepEqual(
    await resilientAdapter.getCascadeConfig('sess-degraded'),
    { plannerConfig: { planModel: 'MODEL_CONVERSATION_MAIN' } },
    'Recovered session must resolve main conversation model rather than a cached summarizer ID',
  );
  assert.deepEqual(
    await resilientAdapter.getCascadeConfig('sess-tel-degraded'),
    { plannerConfig: { planModel: 'MODEL_CONVERSATION_MAIN' } },
    'Recovered telemetry session must resolve main conversation model without prior poisoning',
  );

  // 5. Boundary fail-closed cases: malformed tail response (non-array steps), missing stepCount,
  //    unavailable stream transport, and getTailGeneratorMetadata throw
  const malformedAdapter = createAntigravityTelemetryAdapter({
    callUnaryRpc: async (method) => {
      if (method === 'GetAllCascadeTrajectories') {
        return {
          trajectorySummaries: {
            'sess-bad-tail': { stepCount: 12, status: 'CASCADE_RUN_STATUS_IDLE' },
            'sess-no-steps': { status: 'CASCADE_RUN_STATUS_IDLE' },
            'sess-meta-err': { stepCount: 12, status: 'CASCADE_RUN_STATUS_IDLE' },
          },
        };
      }
      throw new Error('oversize');
    },
    getTailTrajectorySteps: async (cid) =>
      cid === 'sess-meta-err'
        ? { stepOffset: 10, steps: [{ type: 'CORTEX_STEP_TYPE_TOOL_CALL' }] }
        : { malformed: true },
    getTailGeneratorMetadata: async (cid) => {
      if (cid === 'sess-meta-err') throw new Error('metadata RPC failed');
      return mixedMeta;
    },
    getQuotaSummaryRaw: async () => ({ data: null, stale: false, fetchedAt: 0 }),
  });
  assert.equal(await malformedAdapter.getCascadeConfig('sess-bad-tail'), null);
  assert.equal(await malformedAdapter.getCascadeConfig('sess-no-steps'), null);
  assert.equal(await malformedAdapter.getCascadeConfig('sess-meta-err'), null);
});

test('TC-COMPACT-CFG-04: checkpoint summarization display modelName never leaks into telemetry badge or per-model custom limit lookup', async () => {
  const mainTurn = {
    stepIndices: [10],
    chatModel: {
      model: 'MODEL_CONVERSATION_MAIN',
      modelDisplayName: 'Gemini 4 Neon (High)',
      chatStartMetadata: { contextWindowMetadata: { estimatedTokensUsed: 180_000, maxContextTokens: 512_000 } },
    },
  };
  const summarizerTurn = {
    stepIndices: [11],
    chatModel: {
      model: 'MODEL_CHECKPOINT_SUMMARIZER_FLASH',
      modelDisplayName: 'Gemini Flash Summarizer',
      chatStartMetadata: { contextWindowMetadata: { estimatedTokensUsed: 15_000, maxContextTokens: 512_000 } },
    },
  };
  const summarizerModelOnly = {
    stepIndices: [11],
    chatModel: {
      model: 'MODEL_CHECKPOINT_SUMMARIZER_FLASH',
      modelDisplayName: 'Gemini Flash Summarizer',
    },
  };

  // 1. Direct extractLatestUsageMetadata excludes checkpoint display name even in checkpoint-only windows
  const cpOnlyWithTokens = extractLatestUsageMetadata([summarizerTurn], { skipCheckpointSteps: [11] });
  assert.equal(cpOnlyWithTokens?.modelName, null);
  assert.equal(cpOnlyWithTokens?.modelId, null);
  assert.equal(cpOnlyWithTokens?.contextWindowEstimatedTokens, 15_000);
  assert.equal(
    extractLatestUsageMetadata([summarizerModelOnly], { skipCheckpointSteps: [11] }),
    null,
  );

  // 2. Cold & warm adapter + statusbarService integration
  let warmPhase = 'main';
  const telemetryAdapter = createAntigravityTelemetryAdapter({
    callUnaryRpc: async (method) => {
      if (method === 'GetAllCascadeTrajectories') {
        return {
          trajectorySummaries: {
            'sess-cold-cp': { stepCount: 12, status: 'CASCADE_RUN_STATUS_IDLE' },
            'sess-warm-cp': { stepCount: 12, status: 'CASCADE_RUN_STATUS_IDLE' },
          },
        };
      }
      throw new Error('oversize');
    },
    readFirstStreamFrame: async (_method, payload) => ({
      update: {
        conversationId: payload?.conversationId,
        status: 'CASCADE_RUN_STATUS_IDLE',
        compactionInfo:
          payload?.conversationId === 'sess-warm-cp' && warmPhase === 'main'
            ? {}
            : { compactedAtStepIndices: [11] },
      },
    }),
    getTailTrajectorySteps: async () => ({ stepOffset: 0, steps: [] }),
    getTailGeneratorMetadata: async (cid) => {
      if (cid === 'sess-cold-cp') return [summarizerTurn];
      return warmPhase === 'main' ? [mainTurn] : [summarizerTurn];
    },
    getQuotaSummaryRaw: async () => ({ data: null, stale: false, fetchedAt: 0 }),
  });

  const coldTel = await telemetryAdapter.getSessionTelemetry('sess-cold-cp');
  assert.equal(coldTel.modelName, null, 'Cold checkpoint-only session must not expose summarizer modelName');
  assert.equal(await telemetryAdapter.getCascadeConfig('sess-cold-cp'), null);

  const settings = {
    locale: 'ko',
    defaultCustomLimit: 200_000,
    autoCompact: false,
    autoCompactWhileRunning: 'resume',
    compactPrompt: '',
    customButtons: [],
    disabledRuntimeAddonIds: [],
    sessions: new Map(),
    modelLimits: new Map([
      ['gemini flash summarizer', { limit: 128_000, updatedAt: 1 }],
      ['gemini 4 neon (high)', { limit: 256_000, updatedAt: 1 }],
    ]),
  };
  const service = createStatusbarService({
    telemetryPort: telemetryAdapter,
    settingsPort: { read: async () => settings, update: async () => settings },
    compactionPort: {
      compactSession: async () => ({ accepted: true, method: 'test' }),
      sendCommand: async () => ({ accepted: true, method: 'test' }),
    },
    clock: () => 1_700_000_000_000,
  });

  // Cold checkpoint-only session (no selectedModelName) must NOT match summarizer model limit (128k)
  const coldSnap = await service.getSessionSnapshot('sess-cold-cp');
  assert.equal(coldSnap.modelName, null);
  assert.equal(coldSnap.effectiveLimit, 200_000);
  assert.equal(coldSnap.limitSource, 'default');

  // Warm session preserves previous verified conversation model name & limit across checkpoint-only tail
  const warmBefore = await service.getSessionSnapshot('sess-warm-cp');
  assert.equal(warmBefore.modelName, 'Gemini 4 Neon (High)');
  assert.equal(warmBefore.effectiveLimit, 256_000);
  assert.equal(warmBefore.limitSource, 'model');

  warmPhase = 'checkpoint-only';
  const warmAfter = await service.getSessionSnapshot('sess-warm-cp');
  assert.equal(
    warmAfter.modelName,
    'Gemini 4 Neon (High)',
    'Warm session must preserve prior conversation model rather than leaking summarizer display name',
  );
  assert.equal(warmAfter.effectiveLimit, 256_000);
  assert.equal(warmAfter.limitSource, 'model');
});

test('TC-CTX-CAL-01 (v3.11.9): StreamAgentStateUpdates sends empty page bounds + PROD_UI verbosity, reads mainTrajectoryUpdate totalLength, and retries legacy payload only on schema rejection', async () => {
  const seenStreamPayloads = [];
  const seenMetaTotals = [];

  const adapter = createAntigravityTelemetryAdapter({
    callUnaryRpc: async (method) => {
      if (method === 'GetAllCascadeTrajectories') {
        return {
          trajectorySummaries: {
            'sess-large': { summary: 'Large', stepCount: 616, status: 'CASCADE_RUN_STATUS_IDLE' },
            'sess-legacy': { summary: 'Legacy', stepCount: 40, status: 'CASCADE_RUN_STATUS_IDLE' },
            'sess-legacy-fail': { summary: 'Fail', stepCount: 40, status: 'CASCADE_RUN_STATUS_IDLE' },
          },
        };
      }
      return {};
    },
    readFirstStreamFrame: async (_method, payload) => {
      seenStreamPayloads.push(payload);
      if (payload?.conversationId === 'sess-legacy' && payload.initialStepsPageBounds) {
        throw Object.assign(
          new Error('LS stream StreamAgentStateUpdates invalid status/content-type (400, application/json).'),
          { details: { upstreamStatus: 400 } },
        );
      }
      if (payload?.conversationId === 'sess-legacy-fail') {
        if (payload.initialStepsPageBounds) {
          throw Object.assign(new Error('unknown field "initialStepsPageBounds"'), {
            details: { grpcCode: 'INVALID_ARGUMENT' },
          });
        }
        throw Object.assign(
          new Error('LS stream StreamAgentStateUpdates frame length 5000000 exceeds 4MB cap.'),
          { details: { reason: 'ERR_STREAM_FRAME_TOO_LARGE' } },
        );
      }
      return {
        update: {
          conversationId: payload.conversationId,
          compactionInfo: { compactedAtStepIndices: [376] },
          mainTrajectoryUpdate: {
            status: 'CASCADE_RUN_STATUS_RUNNING',
            metadata: { parentConversationId: 'parent-main' },
            generatorMetadatasUpdate: { totalLength: 420 },
          },
          contextWindowUsage: {
            estimatedTokensUsed: 29_700,
            maxContextTokens: 512_000,
            lastStepIndex: 379,
            tokenGroups: [
              { source: 'TOKEN_SOURCE_SYSTEM', type: 'TOKEN_TYPE_SYSTEM_PROMPT', numTokens: 21_269 },
              { source: 'TOKEN_SOURCE_UNSPECIFIED', type: 'TOKEN_TYPE_CHAT_MESSAGES', numTokens: 8_431 },
            ],
          },
        },
      };
    },
    getTailGeneratorMetadata: async (_sid, totalMetaLen) => {
      seenMetaTotals.push(totalMetaLen);
      return [
        {
          stepIndices: [379],
          chatModel: {
            modelDisplayName: 'Gemini 4 Neon (XHigh)',
            usage: {
              apiProvider: 'API_PROVIDER_GOOGLE_GEMINI',
              inputTokens: '2849',
              cacheReadTokens: '26544',
              responseOutputTokens: '307',
            },
            chatStartMetadata: {
              startStepIndex: 376,
              contextWindowMetadata: {
                estimatedTokensUsed: 37_387,
                maxContextTokens: 512_000,
                tokenBreakdown: {
                  groups: [
                    { source: 'TOKEN_SOURCE_SYSTEM', numTokens: '27054' },
                    { type: 'TOKEN_TYPE_CHAT_MESSAGES', numTokens: '10333' },
                  ],
                },
              },
            },
          },
        },
      ];
    },
    getTailTrajectorySteps: async () => ({ stepOffset: 0, steps: [] }),
    getQuotaSummaryRaw: async () => ({ data: null, stale: false, fetchedAt: 0 }),
  });

  // 1. Primary path: bounded empty page slices + PROD_UI verbosity
  const large = await adapter.getSessionTelemetry('sess-large');
  assert.deepEqual(seenStreamPayloads[0], buildStreamAgentStatePayload('sess-large'));
  assert.deepEqual(seenStreamPayloads[0].initialStepsPageBounds, { startIndex: 0, endIndexExclusive: 0 });
  assert.deepEqual(seenStreamPayloads[0].initialGeneratorMetadatasPageBounds, { startIndex: 0, endIndexExclusive: 0 });
  assert.deepEqual(seenStreamPayloads[0].initialExecutorMetadatasPageBounds, { startIndex: 0, endIndexExclusive: 0 });
  assert.equal(seenStreamPayloads[0].trajectoryVerbosity, 'CLIENT_TRAJECTORY_VERBOSITY_PROD_UI');
  assert.equal(seenMetaTotals[0], 420, 'Must read mainTrajectoryUpdate.generatorMetadatasUpdate.totalLength');
  assert.equal(large.status, 'CASCADE_RUN_STATUS_RUNNING', 'Must read mainTrajectoryUpdate.status fallback');
  assert.equal(large.isSubagent, true, 'Must inspect mainTrajectoryUpdate.metadata for subagent parent');
  assert.equal(large.lastCompactedStep, 376);
  assert.equal(large.usedTokens, 29_700);
  // Scaled cwu.tokenGroups (21,269 + 8,431 = 29,700) MUST take precedence over raw pre-call 37,387 groups
  assert.deepEqual(large.tokenBreakdown, [
    { key: 'TOKEN_SOURCE_SYSTEM', label: 'System', tokens: 21_269 },
    { key: 'TOKEN_TYPE_CHAT_MESSAGES', label: 'Chat Messages', tokens: 8_431 },
  ]);

  // 2. Legacy schema rejection (HTTP 400) falls back once to { conversationId }
  const legacy = await adapter.getSessionTelemetry('sess-legacy');
  assert.equal(legacy.usedTokens, 29_700);
  assert.deepEqual(seenStreamPayloads[1], buildStreamAgentStatePayload('sess-legacy'));
  assert.deepEqual(seenStreamPayloads[2], { conversationId: 'sess-legacy' });

  // 3. Schema rejection followed by >4MB fallback failure falls back to calibrated generatorMetadata
  const legacyFail = await adapter.getSessionTelemetry('sess-legacy-fail');
  assert.equal(legacyFail.usedTokens, 29_700);
  assert.deepEqual(legacyFail.tokenBreakdown, [
    { key: 'TOKEN_SOURCE_SYSTEM', label: 'System', tokens: 21_269 },
    { key: 'TOKEN_TYPE_CHAT_MESSAGES', label: 'Chat Messages', tokens: 8_431 },
  ]);
});

test('TC-CTX-CAL-02 (v3.11.9): calibrated fallback matches LS reportedPromptTokens + scaleTokenGroups across Gemini, Anthropic, OpenAI, and in-flight streaming boundaries', () => {
  // 1. Gemini fallback when StreamAgentStateUpdates fails: 2,849 + 26,544 = 29,393 prompt + 307 response = 29,700
  const geminiCal = mapSessionTelemetry({
    requestedSessionId: 'sess-cal-gem',
    streamFrame: { update: { conversationId: 'sess-cal-gem', status: 'CASCADE_RUN_STATUS_IDLE' } },
    generatorMetadata: [
      {
        stepIndices: [379],
        chatModel: {
          modelDisplayName: 'Gemini 4 Neon (XHigh)',
          usage: {
            apiProvider: 'API_PROVIDER_GOOGLE_GEMINI',
            inputTokens: '2849',
            cacheReadTokens: '26544',
            responseOutputTokens: '307',
          },
          chatStartMetadata: {
            startStepIndex: 376,
            contextWindowMetadata: {
              estimatedTokensUsed: 37_387,
              maxContextTokens: 512_000,
              tokenBreakdown: {
                groups: [
                  { source: 'TOKEN_SOURCE_SYSTEM', numTokens: '27054' },
                  { source: 'TOKEN_SOURCE_UNSPECIFIED', type: 'TOKEN_TYPE_CHAT_MESSAGES', numTokens: '10333' },
                ],
              },
            },
          },
        },
      },
    ],
  });
  assert.equal(geminiCal.usedTokens, 29_700);
  assert.equal(geminiCal.usedTokensSource, 'estimated');
  assert.equal(
    geminiCal.tokenBreakdown.reduce((a, g) => a + g.tokens, 0),
    29_700,
    'Scaled breakdown sum must equal calibrated usedTokens exactly',
  );
  assert.deepEqual(geminiCal.tokenBreakdown, [
    { key: 'TOKEN_SOURCE_SYSTEM', label: 'System', tokens: 21_269 },
    { key: 'TOKEN_TYPE_CHAT_MESSAGES', label: 'Chat Messages', tokens: 8_431 },
  ]);

  // 2. Anthropic: cacheWriteTokens included in prompt; visible response derived from outputTokens - thinkingOutputTokens
  const anthCal = mapSessionTelemetry({
    requestedSessionId: 'sess-cal-anth',
    streamFrame: { update: { conversationId: 'sess-cal-anth', status: 'CASCADE_RUN_STATUS_IDLE' } },
    generatorMetadata: [
      {
        stepIndices: [20],
        chatModel: {
          modelDisplayName: 'Claude Sonnet',
          usage: {
            apiProvider: 'API_PROVIDER_ANTHROPIC',
            inputTokens: '1000',
            cacheReadTokens: '15000',
            cacheWriteTokens: '4000',
            outputTokens: '1500',
            thinkingOutputTokens: '1100',
          },
          chatStartMetadata: {
            contextWindowMetadata: {
              estimatedTokensUsed: 25_000,
              maxContextTokens: 200_000,
              tokenBreakdown: {
                groups: [{ source: 'TOKEN_SOURCE_SYSTEM', numTokens: '25000' }],
              },
            },
          },
        },
      },
    ],
  });
  // Prompt = 1000 + 15000 + 4000 = 20,000; visible response = 1500 - 1100 = 400 -> 20,400
  assert.equal(anthCal.usedTokens, 20_400);
  assert.deepEqual(anthCal.tokenBreakdown, [
    { key: 'TOKEN_SOURCE_SYSTEM', label: 'System', tokens: 20_000 },
    { key: 'TOKEN_TYPE_CHAT_MESSAGES', label: 'Chat Messages', tokens: 400 },
  ]);

  // 3. OpenAI: inputTokens already includes cacheReadTokens (never double-counted)
  assert.equal(
    computeReportedPromptTokens({
      apiProvider: 'API_PROVIDER_OPENAI',
      inputTokens: 120_000,
      cacheReadTokens: 80_000,
    }),
    120_000,
  );
  assert.equal(computeReportedPromptTokens(null), null);
  assert.equal(computeReportedPromptTokens({ inputTokens: '0', cacheReadTokens: '0' }), null);

  // 4. In-flight streaming turn (step 50 has empty usage: {}, older step 45 had usage) MUST NOT use stale step 45 usage
  const inFlight = mapSessionTelemetry({
    requestedSessionId: 'sess-inflight',
    streamFrame: { update: { conversationId: 'sess-inflight', status: 'CASCADE_RUN_STATUS_RUNNING' } },
    generatorMetadata: [
      {
        stepIndices: [45],
        chatModel: {
          usage: { apiProvider: 'API_PROVIDER_GOOGLE_GEMINI', inputTokens: '5000', cacheReadTokens: '20000' },
        },
      },
      {
        stepIndices: [50],
        chatModel: {
          usage: {},
          chatStartMetadata: {
            contextWindowMetadata: {
              estimatedTokensUsed: 42_000,
              maxContextTokens: 512_000,
            },
          },
        },
      },
    ],
  });
  assert.equal(inFlight.usedTokens, 42_000);
  assert.equal(inFlight.usedTokensSource, 'estimated');

  // 5. Usage without stepIndex when cwm is present must not blindly override cwm
  const noStepIdx = mapSessionTelemetry({
    requestedSessionId: 'sess-nostep',
    streamFrame: { update: { conversationId: 'sess-nostep', status: 'CASCADE_RUN_STATUS_IDLE' } },
    generatorMetadata: [
      {
        chatModel: {
          usage: { apiProvider: 'API_PROVIDER_GOOGLE_GEMINI', inputTokens: '5000', cacheReadTokens: '15000' },
          chatStartMetadata: {
            contextWindowMetadata: { estimatedTokensUsed: 30_000, maxContextTokens: 512_000 },
          },
        },
      },
    ],
  });
  assert.equal(noStepIdx.usedTokens, 30_000);

  // 6. afterCompactBool === true without streamEstimatedUsed still scales breakdown when calibrated fallback applies
  const compactBoolFallback = mapSessionTelemetry({
    requestedSessionId: 'sess-cpbool-fb',
    streamFrame: {
      update: {
        conversationId: 'sess-cpbool-fb',
        compactionInfo: { compactedAtStepIndices: [10] },
        contextWindowUsage: { estimatedAfterCompaction: true, lastStepIndex: 10 },
      },
    },
    generatorMetadata: [
      {
        stepIndices: [10],
        chatModel: {
          usage: { apiProvider: 'API_PROVIDER_GOOGLE_GEMINI', inputTokens: '1000', cacheReadTokens: '9000' },
          chatStartMetadata: {
            contextWindowMetadata: {
              estimatedTokensUsed: 20_000,
              tokenBreakdown: {
                groups: [
                  { source: 'TOKEN_SOURCE_SYSTEM', numTokens: '15000' },
                  { type: 'TOKEN_TYPE_CHAT_MESSAGES', numTokens: '5000' },
                ],
              },
            },
          },
        },
      },
    ],
  });
  assert.equal(compactBoolFallback.usedTokens, 10_000);
  assert.equal(compactBoolFallback.usedTokensSource, 'after_compaction');
  assert.deepEqual(compactBoolFallback.tokenBreakdown, [
    { key: 'TOKEN_SOURCE_SYSTEM', label: 'System', tokens: 7_500 },
    { key: 'TOKEN_TYPE_CHAT_MESSAGES', label: 'Chat Messages', tokens: 2_500 },
  ]);

  // 7. scaleTokenBreakdownGroups boundary checks: invalid inputs, zero-token entries, largest-remainder exact sum
  assert.equal(scaleTokenBreakdownGroups([], 100), null);
  assert.equal(scaleTokenBreakdownGroups([{ type: 'A', numTokens: 10 }], 0), null);
  assert.equal(scaleTokenBreakdownGroups([{ type: 'A', numTokens: 0 }], 100), null);
  const rounded = scaleTokenBreakdownGroups(
    [
      { source: 'TOKEN_SOURCE_SYSTEM', numTokens: 1 },
      { type: 'TOKEN_TYPE_CHAT_MESSAGES', numTokens: 1 },
      { type: 'TOKEN_TYPE_FILES', numTokens: 1 },
      { type: 'TOKEN_TYPE_OTHER', numTokens: 0 },
    ],
    10,
  );
  assert.equal(
    rounded.reduce((a, g) => a + g.numTokens, 0),
    10,
    'Largest-remainder rounding must conserve exact target total',
  );
});

test('TC-COMPACT-CFG-05: real createLsTransport >4MB full & partial narrow tail step overflow fails closed without checkpoint model poisoning', async () => {
  const OVERSIZE_BODY = Buffer.alloc(4 * 1024 * 1024 + 128, 'x');
  let streamMode = '502';
  let stepsMode = 'all-4mb';

  const metaBySession = {
    'sess-all-4mb': [
      {
        stepIndices: [10],
        chatModel: {
          model: 'MODEL_CONVERSATION_MAIN',
          modelDisplayName: 'Gemini 4 Neon (High)',
          chatStartMetadata: { contextWindowMetadata: { estimatedTokensUsed: 90_000, maxContextTokens: 512_000 } },
        },
      },
      {
        stepIndices: [11],
        chatModel: {
          model: 'MODEL_CHECKPOINT_SUMMARIZER_FLASH',
          modelDisplayName: 'Gemini Flash Summarizer',
          chatStartMetadata: { contextWindowMetadata: { estimatedTokensUsed: 12_000, maxContextTokens: 512_000 } },
        },
      },
    ],
    'sess-partial-4mb': [
      {
        stepIndices: [9],
        chatModel: {
          model: 'MODEL_CONVERSATION_MAIN',
          modelDisplayName: 'Gemini 4 Neon (High)',
          chatStartMetadata: { contextWindowMetadata: { estimatedTokensUsed: 88_000, maxContextTokens: 512_000 } },
        },
      },
      {
        stepIndices: [10],
        chatModel: {
          model: 'MODEL_CHECKPOINT_SUMMARIZER_FLASH',
          modelDisplayName: 'Gemini Flash Summarizer',
          chatStartMetadata: { contextWindowMetadata: { estimatedTokensUsed: 11_000, maxContextTokens: 512_000 } },
        },
      },
    ],
    'sess-partial-new-turn': [
      {
        stepIndices: [10],
        chatModel: {
          model: 'MODEL_CHECKPOINT_SUMMARIZER_FLASH',
          modelDisplayName: 'Gemini Flash Summarizer',
          chatStartMetadata: { contextWindowMetadata: { estimatedTokensUsed: 11_000, maxContextTokens: 512_000 } },
        },
      },
      {
        stepIndices: [11],
        chatModel: {
          model: 'MODEL_CONVERSATION_MAIN',
          modelDisplayName: 'Gemini 4 Neon (High)',
          chatStartMetadata: { contextWindowMetadata: { estimatedTokensUsed: 24_000, maxContextTokens: 512_000 } },
        },
      },
    ],
  };

  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const url = req.url || '';
      if (url.endsWith('/StreamAgentStateUpdates')) {
        if (streamMode === '502') {
          res.writeHead(502, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ error: 'bad gateway' }));
          return;
        }
        if (streamMode === '4mb') {
          res.writeHead(200, { 'content-type': 'application/connect+json' });
          res.end(encodeConnectFrame({ update: { blob: 'z'.repeat(4 * 1024 * 1024 + 256) } }));
          return;
        }
        const rawReq = Buffer.concat(chunks);
        const bodyJson = JSON.parse(rawReq.subarray(5).toString('utf8'));
        res.writeHead(200, { 'content-type': 'application/connect+json' });
        res.end(
          encodeConnectFrame({
            update: {
              conversationId: bodyJson.conversationId,
              status: 'CASCADE_RUN_STATUS_IDLE',
              compactionInfo: { compactedAtStepIndices: [10] },
            },
          }),
        );
        return;
      }

      const body = chunks.length > 0 ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {};
      if (url.endsWith('/GetAllCascadeTrajectories')) {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(
          JSON.stringify({
            trajectorySummaries: {
              'sess-all-4mb': { stepCount: 12, generatorMetadataLength: 2, status: 'CASCADE_RUN_STATUS_IDLE' },
              'sess-tel-4mb': { stepCount: 12, generatorMetadataLength: 2, status: 'CASCADE_RUN_STATUS_IDLE' },
              'sess-partial-4mb': { stepCount: 12, generatorMetadataLength: 2, status: 'CASCADE_RUN_STATUS_IDLE' },
              'sess-partial-rescue': { stepCount: 12, generatorMetadataLength: 2, status: 'CASCADE_RUN_STATUS_IDLE' },
              'sess-partial-new-turn': { stepCount: 12, generatorMetadataLength: 2, status: 'CASCADE_RUN_STATUS_IDLE' },
              'sess-warm-4mb': { stepCount: 12, generatorMetadataLength: 2, status: 'CASCADE_RUN_STATUS_RUNNING' },
            },
          }),
        );
        return;
      }

      if (url.endsWith('/GetCascadeTrajectorySteps')) {
        if (stepsMode === 'all-4mb') {
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(OVERSIZE_BODY);
          return;
        }
        if (stepsMode === 'partial-4mb') {
          if (body.stepOffset < 11) {
            res.writeHead(200, { 'content-type': 'application/json' });
            res.end(OVERSIZE_BODY);
            return;
          }
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(
            JSON.stringify({
              steps: [{ type: 'CORTEX_STEP_TYPE_TOOL_CALL', status: 'CORTEX_STEP_STATUS_DONE' }],
            }),
          );
          return;
        }
        // healthy mode: returns steps 0..11 with checkpoints at 10 (for partial sessions) or 11 (for all-4mb sessions)
        const cpIdx = body.cascadeId?.startsWith('sess-partial') ? 10 : 11;
        const allSteps = Array.from({ length: 12 }, (_, idx) =>
          idx === cpIdx
            ? {
                type: 'CORTEX_STEP_TYPE_CHECKPOINT',
                status: 'CORTEX_STEP_STATUS_DONE',
                checkpoint: { includedStepIndexEnd: cpIdx, sessionSummary: 'summary' },
              }
            : { type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE', status: 'CORTEX_STEP_STATUS_DONE' },
        );
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ steps: allSteps.slice(body.stepOffset ?? 0) }));
        return;
      }

      if (url.endsWith('/GetCascadeTrajectoryGeneratorMetadata')) {
        const list =
          metaBySession[body.cascadeId] ??
          (body.cascadeId?.startsWith('sess-partial')
            ? metaBySession['sess-partial-4mb']
            : metaBySession['sess-all-4mb']);
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ generatorMetadata: list }));
        return;
      }

      res.writeHead(404);
      res.end();
    });
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const realTransport = createLsTransport({
    lsAddress: `http://127.0.0.1:${port}`,
    csrfToken: 'loopback-csrf-token-test',
    timeoutMs: 3_000,
  });

  try {
    const adapter = createAntigravityTelemetryAdapter(realTransport);

    // 0. Warm session first verifies main conversation model while healthy, then survives >4MB outage
    stepsMode = 'healthy';
    const warmHealthy = await adapter.getSessionTelemetry('sess-warm-4mb');
    assert.equal(warmHealthy.modelName, 'Gemini 4 Neon (High)');

    // 1. Full >4MB tail step overflow ({ stepOffset: 0, steps: [] }) + stream 502 -> fail-closed & zero cache poisoning
    stepsMode = 'all-4mb';
    streamMode = '502';
    assert.equal(
      await adapter.getCascadeConfig('sess-all-4mb'),
      null,
      'getCascadeConfig must fail closed when all GetCascadeTrajectorySteps offsets exceed 4MB',
    );
    const telAll4Mb = await adapter.getSessionTelemetry('sess-tel-4mb');
    assert.equal(
      telAll4Mb.modelName,
      null,
      'getSessionTelemetry must not expose summarizer modelName when tail steps return empty on >4MB',
    );
    assert.equal(
      await adapter.getCascadeConfig('sess-tel-4mb'),
      null,
      'getSessionTelemetry under >4MB empty tail must not poison knownRawModelIds',
    );
    const warmDuringOutage = await adapter.getSessionTelemetry('sess-warm-4mb');
    assert.equal(
      warmDuringOutage.modelName,
      'Gemini 4 Neon (High)',
      'Warm session must preserve prior verified modelName instead of adopting summarizer modelName',
    );

    // 2. Partial narrow >4MB tail step overflow (stepOffset=11 only, summarizer at unobserved step 10) + stream >4MB
    stepsMode = 'partial-4mb';
    streamMode = '4mb';
    assert.equal(
      await adapter.getCascadeConfig('sess-partial-4mb'),
      null,
      'getCascadeConfig must fail closed when candidate metadata step (10) is below narrow tail.stepOffset (11)',
    );
    const telPartial4Mb = await adapter.getSessionTelemetry('sess-partial-4mb');
    assert.equal(
      telPartial4Mb.modelName,
      null,
      'getSessionTelemetry must not expose summarizer modelName from unobserved step < tail.stepOffset',
    );
    assert.equal(
      await adapter.getCascadeConfig('sess-partial-4mb'),
      null,
      'Partial >4MB getSessionTelemetry must not cache unobserved summarizer modelId',
    );

    // 3. Partial narrow >4MB where a newer conversation turn AT step 11 IS covered by [11, 12) succeeds cleanly
    assert.deepEqual(
      await adapter.getCascadeConfig('sess-partial-new-turn'),
      { plannerConfig: { planModel: 'MODEL_CONVERSATION_MAIN' } },
      'Candidate metadata inside observed narrow tail slice [11, 12) must resolve cleanly',
    );

    // 4. Partial narrow >4MB rescued by StreamAgentStateUpdates compactionInfo
    streamMode = 'ok-cp10';
    assert.deepEqual(
      await adapter.getCascadeConfig('sess-partial-rescue'),
      { plannerConfig: { planModel: 'MODEL_CONVERSATION_MAIN' } },
      'When narrow tail cannot cover candidate steps, verified StreamAgentStateUpdates compactionInfo rescues main model',
    );

    // 5. Recovery proof: once >4MB clears, previously failed sessions resolve MODEL_CONVERSATION_MAIN (zero prior poisoning)
    stepsMode = 'healthy';
    streamMode = '502';
    assert.deepEqual(await adapter.getCascadeConfig('sess-all-4mb'), {
      plannerConfig: { planModel: 'MODEL_CONVERSATION_MAIN' },
    });
    assert.deepEqual(await adapter.getCascadeConfig('sess-tel-4mb'), {
      plannerConfig: { planModel: 'MODEL_CONVERSATION_MAIN' },
    });
    assert.deepEqual(await adapter.getCascadeConfig('sess-partial-4mb'), {
      plannerConfig: { planModel: 'MODEL_CONVERSATION_MAIN' },
    });

    // 6. Direct verifiedStepBounds boundary checks: straddling stepIndices, >= endStepExclusive, and missing stepIndices
    const boundaryMeta = [
      {
        stepIndices: [10, 11],
        chatModel: { model: 'MODEL_STRADDLE', modelDisplayName: 'Straddle Model' },
      },
      {
        stepIndices: [12],
        chatModel: { model: 'MODEL_BEYOND_END', modelDisplayName: 'Beyond End Model' },
      },
      {
        chatModel: {
          model: 'MODEL_NO_PRODUCED_STEP',
          modelDisplayName: 'No Step Model',
          chatStartMetadata: { startStepIndex: 11 },
        },
      },
    ];
    assert.equal(
      extractLatestUsageMetadata(boundaryMeta, {
        verifiedStepBounds: { startStep: 11, endStepExclusive: 12 },
      }),
      null,
      'Items straddling startStep, exceeding endStepExclusive, or lacking produced stepIndices must fail closed',
    );
  } finally {
    realTransport.dispose();
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(resolve));
  }
});

test('TC-TELEM-ISOLATION-01 (v3.11.11): mismatched stream frame never contaminates knownCheckpoints, idleTelemetryCache, or subsequent >4MB fallback', async () => {
  let now = 100_000;
  let streamPhase = 'mismatch'; // 'mismatch' | 'healthy' | 'oversized' | 'missing-id'
  let streamCalls = 0;
  let tailCalls = 0;
  const seenMetaLengths = [];

  const mockTransport = {
    async callUnaryRpc(method) {
      if (method === 'GetAllCascadeTrajectories') {
        return {
          trajectorySummaries: {
            'sess-A': {
              summary: 'Main Session A',
              status: 'CASCADE_RUN_STATUS_IDLE',
              stepCount: 15,
              generatorMetadataLength: 15,
              lastModifiedTime: '2026-12-06T00:00:00Z',
            },
          },
        };
      }
      throw new Error(`Unexpected RPC: ${method}`);
    },
    async readFirstStreamFrame(method) {
      if (method !== 'StreamAgentStateUpdates') {
        throw new Error(`Unexpected stream: ${method}`);
      }
      streamCalls += 1;
      if (streamPhase === 'mismatch') {
        return {
          update: {
            conversationId: 'sess-B',
            status: 'CASCADE_RUN_STATUS_IDLE',
            compactionInfo: { compactedAtStepIndices: [100] },
            trajectorySlice: { totalGeneratorMetadataLength: 999 },
            contextWindowUsage: {
              estimatedTokensUsed: 9_000,
              maxContextTokens: 200_000,
              lastStepIndex: 100,
            },
          },
        };
      }
      if (streamPhase === 'missing-id') {
        return {
          update: {
            status: 'CASCADE_RUN_STATUS_IDLE',
            compactionInfo: { compactedAtStepIndices: [105] },
            contextWindowUsage: {
              estimatedTokensUsed: 8_000,
              maxContextTokens: 200_000,
              lastStepIndex: 105,
            },
          },
        };
      }
      if (streamPhase === 'healthy') {
        return {
          update: {
            conversationId: 'sess-A',
            status: 'CASCADE_RUN_STATUS_IDLE',
            contextWindowUsage: {
              estimatedTokensUsed: 25_000,
              maxContextTokens: 200_000,
              lastStepIndex: 14,
            },
          },
        };
      }
      const err = Object.assign(new Error('Stream frame exceeds 4MB cap'), {
        details: { reason: 'ERR_STREAM_FRAME_TOO_LARGE' },
      });
      err.code = 'RESPONSE_CAP_EXCEEDED';
      throw err;
    },
    async getTailGeneratorMetadata(_sid, totalLen) {
      seenMetaLengths.push(totalLen);
      return [
        {
          stepIndices: [14],
          chatModel: {
            model: 'MODEL_PLACEHOLDER_MAIN',
            modelDisplayName: 'Gemini 4 Neon',
            usage: {
              apiProvider: 'API_PROVIDER_GOOGLE_GEMINI',
              inputTokens: '5000',
              cacheReadTokens: '20000',
            },
            chatStartMetadata: {
              startStepIndex: 14,
              contextWindowMetadata: {
                estimatedTokensUsed: 25_000,
                maxContextTokens: 200_000,
                tokenBreakdown: {
                  groups: [
                    { source: 'TOKEN_SOURCE_SYSTEM', numTokens: '10000' },
                    { type: 'TOKEN_TYPE_CHAT_MESSAGES', numTokens: '15000' },
                  ],
                },
              },
            },
          },
        },
      ];
    },
    async getTailTrajectorySteps() {
      tailCalls += 1;
      return {
        steps: Array.from({ length: 15 }, (_, idx) => ({
          type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE',
          stepIndex: idx,
        })),
        stepOffset: 0,
      };
    },
  };

  const adapter = createAntigravityTelemetryAdapter(mockTransport, {
    clock: () => now,
    trajectoriesCacheTtlMs: 0,
    idleTelemetryCacheTtlMs: 5_000,
  });

  const service = createStatusbarService({
    telemetryPort: adapter,
    compactionPort: { compactSession: async () => ({ accepted: true }), sendCommand: async () => ({ accepted: true }) },
    settingsPort: {
      read: async () => ({
        locale: 'en',
        autoCompact: false,
        autoCompactWhileRunning: 'resume',
        compactPrompt: '',
        defaultCustomLimit: null,
        modelLimits: new Map(),
        sessions: new Map(),
        customButtons: [],
        disabledRuntimeAddonIds: [],
      }),
      update: async (fn) => fn({}),
    },
    clock: () => now,
  });

  // 1. One-shot mismatched stream frame is rejected with 409 SESSION_MISMATCH by service
  await assert.rejects(
    () => service.getSessionSnapshot('sess-A'),
    (err) => err?.code === 'SESSION_MISMATCH' && err?.httpStatus === 409,
    'Mismatched stream frame must fail closed with 409 SESSION_MISMATCH',
  );
  assert.equal(streamCalls, 1);
  assert.deepEqual(
    seenMetaLengths,
    [15],
    'Mismatched frame totalGeneratorMetadataLength (999) must not leak into tail metadata request',
  );

  // 2. 1s later (inside 5s idleTelemetryCacheTtlMs): must NOT hit poisoned cache; recovers immediately
  now += 1_000;
  streamPhase = 'healthy';
  const r2 = await service.getSessionSnapshot('sess-A');
  assert.equal(streamCalls, 2, 'Mismatched frame must never populate idleTelemetryCache');
  assert.equal(r2.sessionId, 'sess-A');
  assert.equal(r2.usedTokens, 25_000);
  assert.equal(r2.lastCompactedStep, null, 'Mismatched frame must never pollute lastCompactedStep');
  assert.equal(r2.cacheHitPercent, 80);

  // 3. 10s later (cache expired): >4MB stream fallback must NOT see poisoned lastCompactedStep=100
  now += 10_000;
  streamPhase = 'oversized';
  const r3 = await adapter.getSessionTelemetry('sess-A');
  assert.equal(tailCalls, 1, '>4MB fallback must invoke getTailTrajectorySteps()');
  assert.equal(r3.sessionId, 'sess-A');
  assert.equal(r3.modelName, 'Gemini 4 Neon', 'Fallback modelName must remain uncontaminated after verifiedStepBounds');
  assert.equal(r3.lastCompactedStep, null, 'knownCheckpoints must remain uncontaminated on >4MB fallback');
  assert.equal(r3.usedTokens, 25_000, 'Fallback usedTokens must not collapse to post-compaction estimate');
  assert.notEqual(r3.usedTokensSource, 'after_compaction');
  assert.equal(r3.cacheHitPercent, 80, 'Fallback cacheHitPercent must remain intact');

  // 4. Missing conversationId frame with forceFresh (after 30s oversized skip window) must also leave caches & checkpoints untouched
  now += 35_000;
  streamPhase = 'missing-id';
  const r4 = await adapter.getSessionTelemetry('sess-A', { includeTailSteps: true });
  assert.ok(tailCalls >= 2, `includeTailSteps: true must invoke getTailTrajectorySteps() (got ${tailCalls})`);
  assert.equal(r4.sessionId, '');

  now += 1_000;
  streamPhase = 'oversized';
  const r5 = await adapter.getSessionTelemetry('sess-A');
  assert.equal(r5.sessionId, 'sess-A');
  assert.equal(r5.lastCompactedStep, null);
  assert.equal(r5.usedTokens, 25_000);
  assert.equal(r5.cacheHitPercent, 80);
});

test('TC-TELEM-BREAKDOWN-01 (v3.11.11): scaleTokenBreakdownGroups targets chat buckets, mapSessionTelemetry scales partial streams, and computeReportedPromptTokens handles OpenAI inputTokens=0', () => {
  // 1. Leading Files/Thoughts groups must NOT absorb visible response tokens when Chat Messages exists
  const withLeadingFiles = scaleTokenBreakdownGroups(
    [
      { source: 'TOKEN_SOURCE_SYSTEM', numTokens: 20_000 },
      { type: 'TOKEN_TYPE_FILES', numTokens: 5_000 },
      { type: 'TOKEN_TYPE_CHAT_MESSAGES', numTokens: 10_000 },
    ],
    35_000,
    500,
  );
  assert.equal(withLeadingFiles.find((g) => g.type === 'TOKEN_TYPE_FILES')?.numTokens, 5_000);
  assert.equal(withLeadingFiles.find((g) => g.type === 'TOKEN_TYPE_CHAT_MESSAGES')?.numTokens, 10_500);

  // 1b. Prefers ASSISTANT/CHAT over USER when both exist, and falls back to USER when ASSISTANT/CHAT absent
  const withAssistant = scaleTokenBreakdownGroups(
    [
      { groupType: 'TOKEN_GROUP_SYSTEM_PROMPT', numTokens: 10_000 },
      { groupType: 'TOKEN_GROUP_THOUGHTS', numTokens: 3_000 },
      { groupType: 'TOKEN_GROUP_USER_MESSAGES', numTokens: 4_000 },
      { groupType: 'TOKEN_GROUP_ASSISTANT_MESSAGES', numTokens: 3_000 },
    ],
    20_000,
    400,
  );
  assert.equal(withAssistant.find((g) => g.groupType === 'TOKEN_GROUP_THOUGHTS')?.numTokens, 3_000);
  assert.equal(withAssistant.find((g) => g.groupType === 'TOKEN_GROUP_USER_MESSAGES')?.numTokens, 4_000);
  assert.equal(withAssistant.find((g) => g.groupType === 'TOKEN_GROUP_ASSISTANT_MESSAGES')?.numTokens, 3_400);

  const withUserOnly = scaleTokenBreakdownGroups(
    [
      { groupType: 'TOKEN_GROUP_SYSTEM_PROMPT', numTokens: 10_000 },
      { groupType: 'TOKEN_GROUP_FILES', numTokens: 5_000 },
      { groupType: 'TOKEN_GROUP_USER_MESSAGES', numTokens: 5_000 },
    ],
    20_000,
    300,
  );
  assert.equal(withUserOnly.find((g) => g.groupType === 'TOKEN_GROUP_FILES')?.numTokens, 5_000);
  assert.equal(withUserOnly.find((g) => g.groupType === 'TOKEN_GROUP_USER_MESSAGES')?.numTokens, 5_300);

  // 1c. When only System/Files/Thoughts/untyped groups exist (no chat/message bucket), append TOKEN_TYPE_CHAT_MESSAGES
  const noChatBucket = scaleTokenBreakdownGroups(
    [
      { source: 'TOKEN_SOURCE_SYSTEM', numTokens: 12_000 },
      { type: 'TOKEN_TYPE_FILES', numTokens: 4_000 },
      { type: 'TOKEN_TYPE_THOUGHTS', numTokens: 3_000 },
      { numTokens: 1_000 },
    ],
    20_000,
    600,
  );
  assert.equal(noChatBucket.find((g) => g.type === 'TOKEN_TYPE_FILES')?.numTokens, 4_000);
  assert.equal(noChatBucket.find((g) => g.type === 'TOKEN_TYPE_THOUGHTS')?.numTokens, 3_000);
  assert.equal(noChatBucket.find((g) => g.type === 'TOKEN_TYPE_CHAT_MESSAGES')?.numTokens, 600);

  // 2. Partial stream frame with estimatedTokensUsed but omitted/empty tokenGroups scales metaGroups to match usedTokens
  const partialStream = mapSessionTelemetry({
    requestedSessionId: 'sess-partial',
    streamFrame: {
      update: {
        conversationId: 'sess-partial',
        contextWindowUsage: {
          estimatedTokensUsed: 29_700,
          tokenGroups: [],
          maxContextTokens: 512_000,
          lastStepIndex: 10,
        },
      },
    },
    generatorMetadata: [
      {
        stepIndices: [10],
        chatModel: {
          usage: {
            apiProvider: 'API_PROVIDER_GOOGLE_GEMINI',
            inputTokens: '5000',
            cacheReadTokens: '24200',
            responseOutputTokens: '500',
          },
          chatStartMetadata: {
            startStepIndex: 10,
            contextWindowMetadata: {
              estimatedTokensUsed: 37_387,
              maxContextTokens: 512_000,
              tokenBreakdown: {
                groups: [
                  { source: 'TOKEN_SOURCE_SYSTEM', numTokens: '20000' },
                  { type: 'TOKEN_TYPE_FILES', numTokens: '5000' },
                  { type: 'TOKEN_TYPE_CHAT_MESSAGES', numTokens: '12387' },
                ],
              },
            },
          },
        },
      },
    ],
  });
  assert.equal(partialStream.usedTokens, 29_700);
  const partialSum = partialStream.tokenBreakdown.reduce((acc, g) => acc + g.tokens, 0);
  assert.equal(
    partialSum,
    29_700,
    'Partial stream missing cwu.tokenGroups must scale metaGroups so tokenBreakdown sum matches usedTokens',
  );

  // 2b. Zero stream estimatedTokensUsed with empty tokenGroups must yield empty tokenBreakdown (not unscaled metaGroups)
  const zeroStream = mapSessionTelemetry({
    requestedSessionId: 'sess-zero',
    streamFrame: {
      update: {
        conversationId: 'sess-zero',
        contextWindowUsage: {
          estimatedTokensUsed: 0,
          maxContextTokens: 512_000,
          lastStepIndex: 1,
        },
      },
    },
    generatorMetadata: [
      {
        stepIndices: [1],
        chatModel: {
          chatStartMetadata: {
            startStepIndex: 1,
            contextWindowMetadata: {
              tokenBreakdown: {
                groups: [{ source: 'TOKEN_SOURCE_SYSTEM', numTokens: '15000' }],
              },
            },
          },
        },
      },
    ],
  });
  assert.equal(zeroStream.usedTokens, 0);
  assert.deepEqual(zeroStream.tokenBreakdown, []);

  // 3. OpenAI computeReportedPromptTokens boundary: inputTokens=0 with cacheReadTokens>0 matches inputTokens=null
  assert.equal(
    computeReportedPromptTokens({
      apiProvider: 'API_PROVIDER_OPENAI',
      inputTokens: null,
      cacheReadTokens: 8_000,
    }),
    8_000,
  );
  assert.equal(
    computeReportedPromptTokens({
      apiProvider: 'API_PROVIDER_OPENAI',
      inputTokens: 0,
      cacheReadTokens: 8_000,
    }),
    8_000,
  );
  assert.equal(
    computeReportedPromptTokens({
      apiProvider: 'API_PROVIDER_OPENAI',
      inputTokens: 2_000,
      cacheReadTokens: 8_000,
    }),
    8_000,
  );
  assert.equal(
    computeReportedPromptTokens({
      apiProvider: 'API_PROVIDER_OPENAI',
      inputTokens: 10_000,
      cacheReadTokens: 8_000,
    }),
    10_000,
  );
  assert.equal(
    computeReportedPromptTokens({
      apiProvider: 'API_PROVIDER_OPENAI',
      inputTokens: 10_000,
      cacheReadTokens: null,
    }),
    10_000,
  );
  assert.equal(
    computeReportedPromptTokens({
      apiProvider: 'API_PROVIDER_OPENAI',
      inputTokens: 0,
      cacheReadTokens: 0,
    }),
    null,
  );

  // 4. Numeric estimatedAfterCompaction fallback (streamEstimatedUsed=null) scales metaGroups so sum(tokenBreakdown) === usedTokens
  const numericAfterCompact = mapSessionTelemetry({
    requestedSessionId: 'sess-num-after',
    streamFrame: {
      update: {
        conversationId: 'sess-num-after',
        compactionInfo: { compactedAtStepIndices: [10] },
        contextWindowUsage: {
          estimatedAfterCompaction: 12_000,
          maxContextTokens: 200_000,
          lastStepIndex: 10,
        },
      },
    },
    generatorMetadata: [
      {
        stepIndices: [9],
        chatModel: {
          chatStartMetadata: {
            startStepIndex: 9,
            contextWindowMetadata: {
              estimatedTokensUsed: 150_000,
              tokenBreakdown: {
                groups: [
                  { source: 'TOKEN_SOURCE_SYSTEM', numTokens: '50000' },
                  { type: 'TOKEN_TYPE_CHAT_MESSAGES', numTokens: '100000' },
                ],
              },
            },
          },
        },
      },
    ],
  });
  assert.equal(numericAfterCompact.usedTokens, 12_000);
  assert.equal(numericAfterCompact.usedTokensSource, 'after_compaction');
  const numericAfterSum = numericAfterCompact.tokenBreakdown.reduce((acc, g) => acc + g.tokens, 0);
  assert.equal(numericAfterSum, 12_000, 'Numeric estimatedAfterCompaction must scale metaGroups to sum === usedTokens');
  assert.equal(numericAfterCompact.tokenBreakdown.find((g) => g.key === 'TOKEN_SOURCE_SYSTEM')?.tokens, 4_000);
  assert.equal(numericAfterCompact.tokenBreakdown.find((g) => g.key === 'TOKEN_TYPE_CHAT_MESSAGES')?.tokens, 8_000);

  // 5. Standalone contextWindowMetadata estimate fallback (streamEstimatedUsed=null, no calibrated usage) scales metaGroups cleanly
  const standaloneCwm = mapSessionTelemetry({
    requestedSessionId: 'sess-cwm-only',
    streamFrame: {
      update: {
        conversationId: 'sess-cwm-only',
        contextWindowUsage: { lastStepIndex: 12 },
      },
    },
    generatorMetadata: [
      {
        stepIndices: [12],
        chatModel: {
          usage: {},
          chatStartMetadata: {
            startStepIndex: 12,
            contextWindowMetadata: {
              estimatedTokensUsed: 45_000,
              maxContextTokens: 200_000,
              tokenBreakdown: {
                groups: [
                  { source: 'TOKEN_SOURCE_SYSTEM', numTokens: '50000' },
                  { type: 'TOKEN_TYPE_CHAT_MESSAGES', numTokens: '100000' },
                ],
              },
            },
          },
        },
      },
    ],
  });
  assert.equal(standaloneCwm.usedTokens, 45_000);
  assert.equal(standaloneCwm.usedTokensSource, 'estimated');
  assert.equal(
    standaloneCwm.tokenBreakdown.reduce((acc, g) => acc + g.tokens, 0),
    45_000,
    'Standalone CWM fallback must scale metaGroups so sum(tokenBreakdown) === usedTokens',
  );
  assert.equal(standaloneCwm.tokenBreakdown.find((g) => g.key === 'TOKEN_SOURCE_SYSTEM')?.tokens, 15_000);
  assert.equal(standaloneCwm.tokenBreakdown.find((g) => g.key === 'TOKEN_TYPE_CHAT_MESSAGES')?.tokens, 30_000);

  // 3. Post-compaction estimate downward clamp (checkpointNewerThanMeta === true && estimatedUsed < postCompactTotal)
  //    must proportionally scale postCompactBreakdownOverride so sum(tokenBreakdown) === usedTokens (and [] when 0).
  const makePostCompactClamped = (estimatedUsed) =>
    mapSessionTelemetry({
      requestedSessionId: 'sess-post-compact-clamp',
      streamFrame: {
        update: {
          conversationId: 'sess-post-compact-clamp',
          status: 'CASCADE_RUN_STATUS_IDLE',
          contextWindowUsage: {
            lastStepIndex: 20,
            maxContextTokens: 200_000,
          },
        },
      },
      generatorMetadata: [
        {
          stepIndices: [10],
          chatModel: {
            usage: {},
            chatStartMetadata: {
              startStepIndex: 10,
              contextWindowMetadata: {
                estimatedTokensUsed: estimatedUsed,
                maxContextTokens: 200_000,
                tokenBreakdown: {
                  groups: [
                    { source: 'TOKEN_SOURCE_SYSTEM', numTokens: '20000' },
                    { type: 'TOKEN_TYPE_CHAT_MESSAGES', numTokens: '60000' },
                  ],
                },
              },
            },
          },
        },
      ],
      tailSteps: [
        {
          stepIndex: 20,
          type: 'CORTEX_STEP_TYPE_CHECKPOINT',
          status: 'CORTEX_STEP_STATUS_DONE',
          checkpoint: {
            includedStepIndexEnd: 20,
            sessionSummary: 'x'.repeat(15_000), // summaryTokens = ceil(15000 / 3) = 5000 -> postCompactTotal = 25000
          },
        },
      ],
      tailStepsOffset: 20,
    });

  // 3a. Clamped downward: 25,000 -> 12,000 (4:1 ratio -> 9,600 + 2,400 = 12,000)
  const clampedDown = makePostCompactClamped(12_000);
  assert.equal(clampedDown.usedTokens, 12_000);
  assert.equal(clampedDown.usedTokensSource, 'after_compaction');
  assert.equal(
    clampedDown.tokenBreakdown.reduce((acc, g) => acc + g.tokens, 0),
    12_000,
    'Downward-clamped buildPostCompactEstimate must keep sum(tokenBreakdown) === usedTokens',
  );
  assert.equal(clampedDown.tokenBreakdown.find((g) => g.key === 'TOKEN_SOURCE_SYSTEM')?.tokens, 9_600);
  assert.equal(clampedDown.tokenBreakdown.find((g) => g.key === 'TOKEN_TYPE_CHAT_MESSAGES')?.tokens, 2_400);

  // 3b. Clamped to 0 -> empty breakdown []
  const clampedZero = makePostCompactClamped(0);
  assert.equal(clampedZero.usedTokens, 0);
  assert.deepEqual(clampedZero.tokenBreakdown, []);

  // 3c. Clamped to 1 -> largest-remainder preserves exact sum === 1
  const clampedOne = makePostCompactClamped(1);
  assert.equal(clampedOne.usedTokens, 1);
  assert.equal(clampedOne.tokenBreakdown.reduce((acc, g) => acc + g.tokens, 0), 1);

  // 3d. Higher estimatedUsed (40,000 > 25,000) -> keeps unscaled postCompactTotal (20,000 + 5,000 = 25,000)
  const unclamped = makePostCompactClamped(40_000);
  assert.equal(unclamped.usedTokens, 25_000);
  assert.equal(unclamped.tokenBreakdown.reduce((acc, g) => acc + g.tokens, 0), 25_000);
  assert.equal(unclamped.tokenBreakdown.find((g) => g.key === 'TOKEN_SOURCE_SYSTEM')?.tokens, 20_000);
  assert.equal(unclamped.tokenBreakdown.find((g) => g.key === 'TOKEN_TYPE_CHAT_MESSAGES')?.tokens, 5_000);
});

test('TC-ADAPTER-CHECKPOINT-TRIGGER-01: extractTailCheckpoint and telemetryAdapter distinguish host-native checkpoints from /compact checkpoints and track manual user input', veridgerCase('ANTIGRAVITY_STATUSBAR-TC-INT-0002', async () => {
  // 1. Host-native checkpoint preceded by tool + SYSTEM_MESSAGE -> trigger='host'
  const hostOnly = extractTailCheckpoint(
    [
      { stepIndex: 26471, type: 'CORTEX_STEP_TYPE_GENERIC', status: 'CORTEX_STEP_STATUS_DONE' },
      { stepIndex: 26472, type: 'CORTEX_STEP_TYPE_SYSTEM_MESSAGE', status: 'CORTEX_STEP_STATUS_DONE' },
      {
        stepIndex: 26473,
        type: 'CORTEX_STEP_TYPE_CHECKPOINT',
        status: 'CORTEX_STEP_STATUS_DONE',
        checkpoint: { includedStepIndexEnd: 26473, sessionSummary: 'host summary' },
      },
      { stepIndex: 26474, type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE', status: 'CORTEX_STEP_STATUS_DONE' },
    ],
    26471,
  );
  assert.equal(hostOnly.lastCompletedStep, 26473);
  assert.equal(hostOnly.lastCompletedTrigger, 'host');
  assert.equal(hostOnly.lastCompactCommandStep, null);
  assert.equal(hostOnly.lastCompactCommandCompletedStep, null);
  assert.equal(hostOnly.lastNonCompactUserInputStep, null);

  // 2. Queued /compact slashCommand + intervening SYSTEM_MESSAGE + CHECKPOINT + later manual USER_INPUT
  const commandAndManual = extractTailCheckpoint(
    [
      { stepIndex: 26481, type: 'CORTEX_STEP_TYPE_VIEW_FILE', status: 'CORTEX_STEP_STATUS_DONE' },
      {
        stepIndex: 26482,
        type: 'CORTEX_STEP_TYPE_USER_INPUT',
        status: 'CORTEX_STEP_STATUS_DONE',
        userInput: {
          items: [
            {
              item: {
                slashCommand: {
                  info: { name: 'compact', type: 'SLASH_COMMAND_TYPE_SYSTEM' },
                },
              },
            },
          ],
        },
      },
      {
        stepIndex: 26483,
        type: 'CORTEX_STEP_TYPE_SYSTEM_MESSAGE',
        status: 'CORTEX_STEP_STATUS_DONE',
        systemMessage: { message: '[plan review due] ...' },
      },
      {
        stepIndex: 26484,
        type: 'CORTEX_STEP_TYPE_CHECKPOINT',
        status: 'CORTEX_STEP_STATUS_DONE',
        checkpoint: { includedStepIndexEnd: 26484, sessionSummary: 'compact summary' },
      },
      {
        stepIndex: 26485,
        type: 'CORTEX_STEP_TYPE_USER_INPUT',
        status: 'CORTEX_STEP_STATUS_DONE',
        userInput: { items: [{ text: '중단된 지점부터 이어서 진행해.' }] },
      },
    ],
    26481,
  );
  assert.equal(commandAndManual.lastCompletedStep, 26484);
  assert.equal(commandAndManual.lastCompletedTrigger, 'command');
  assert.equal(commandAndManual.lastCompactCommandStep, 26482);
  assert.equal(commandAndManual.lastCompactCommandCompletedStep, 26484);
  assert.equal(commandAndManual.lastNonCompactUserInputStep, 26485);

  // 3. Text `/compact` fallback & narrowed 1-step tail boundary (stepOffset > 0 -> 'unknown'; stepOffset === 0 -> 'host')
  const textCompact = extractTailCheckpoint(
    [
      {
        stepIndex: 50,
        type: 'CORTEX_STEP_TYPE_USER_INPUT',
        status: 'CORTEX_STEP_STATUS_DONE',
        userInput: { items: [{ text: '/compact' }] },
      },
      {
        stepIndex: 51,
        type: 'CORTEX_STEP_TYPE_CHECKPOINT',
        status: 'CORTEX_STEP_STATUS_DONE',
        checkpoint: { includedStepIndexEnd: 51, sessionSummary: 'text compact' },
      },
    ],
    50,
  );
  assert.equal(textCompact.lastCompletedTrigger, 'command');
  assert.equal(textCompact.lastCompactCommandCompletedStep, 51);

  const narrowedTail = extractTailCheckpoint(
    [
      {
        stepIndex: 99,
        type: 'CORTEX_STEP_TYPE_CHECKPOINT',
        status: 'CORTEX_STEP_STATUS_DONE',
        checkpoint: { includedStepIndexEnd: 99, sessionSummary: 'narrowed' },
      },
    ],
    99,
  );
  assert.equal(narrowedTail.lastCompletedTrigger, 'unknown');

  const atOrigin = extractTailCheckpoint(
    [
      {
        stepIndex: 0,
        type: 'CORTEX_STEP_TYPE_CHECKPOINT',
        status: 'CORTEX_STEP_STATUS_DONE',
        checkpoint: { includedStepIndexEnd: 0, sessionSummary: 'origin' },
      },
    ],
    0,
  );
  assert.equal(atOrigin.lastCompletedTrigger, 'host');

  // 4. End-to-end adapter preserves knownCheckpoints trigger ('host' -> 'command') across polls
  let phase = 'host';
  const adapter = createAntigravityTelemetryAdapter({
    callUnaryRpc: async () => ({
      trajectorySummaries: {
        'sess-trigger-e2e': {
          summary: 'E2E',
          status: phase === 'host' ? 'CASCADE_RUN_STATUS_RUNNING' : 'CASCADE_RUN_STATUS_IDLE',
          stepCount: phase === 'host' ? 26475 : 26485,
        },
      },
    }),
    readFirstStreamFrame: async () => {
      throw Object.assign(new Error('LS stream exceeded 4MB cap'), {
        details: { reason: 'ERR_STREAM_FRAME_TOO_LARGE' },
      });
    },
    getTailGeneratorMetadata: async () => [],
    getTailTrajectorySteps: async () =>
      phase === 'host'
        ? {
            stepOffset: 26471,
            steps: [
              { stepIndex: 26471, type: 'CORTEX_STEP_TYPE_GENERIC', status: 'CORTEX_STEP_STATUS_DONE' },
              {
                stepIndex: 26473,
                type: 'CORTEX_STEP_TYPE_CHECKPOINT',
                status: 'CORTEX_STEP_STATUS_DONE',
                checkpoint: { includedStepIndexEnd: 26473, sessionSummary: 'host summary' },
              },
            ],
          }
        : {
            stepOffset: 26481,
            steps: [
              {
                stepIndex: 26482,
                type: 'CORTEX_STEP_TYPE_USER_INPUT',
                status: 'CORTEX_STEP_STATUS_DONE',
                userInput: {
                  items: [{ item: { slashCommand: { info: { name: 'compact' } } } }],
                },
              },
              {
                stepIndex: 26484,
                type: 'CORTEX_STEP_TYPE_CHECKPOINT',
                status: 'CORTEX_STEP_STATUS_DONE',
                checkpoint: { includedStepIndexEnd: 26484, sessionSummary: 'cmd summary' },
              },
            ],
          },
    getQuotaSummaryRaw: async () => ({ data: null, stale: false, fetchedAt: Date.now() }),
  });

  const t1 = await adapter.getSessionTelemetry('sess-trigger-e2e', { includeTailSteps: true });
  assert.equal(t1.tailStepsInspected, true);
  assert.equal(t1.lastCompactedStep, 26473);
  assert.equal(t1.lastCompactedTrigger, 'host');
  assert.equal(t1.lastCompactCommandCompletedStep, null);

  phase = 'command';
  const t2 = await adapter.getSessionTelemetry('sess-trigger-e2e', { includeTailSteps: true });
  assert.equal(t2.tailStepsInspected, true);
  assert.equal(t2.lastCompactedStep, 26484);
  assert.equal(t2.lastCompactedTrigger, 'command');
  assert.equal(t2.lastCompactCommandCompletedStep, 26484);
}));

test('TC-ADAPTER-POST-COMPACT-RESTART-01: partial stream without estimatedTokensUsed after restart never leaks pre-compaction tokens', veridgerCase('ANTIGRAVITY_STATUSBAR-TC-INT-0003', async () => {
  // 1. Direct mapSessionTelemetry without tailSteps/knownCheckpoint: streamCompactedStep (9593) > tokenSourceMetaStep (9591)
  const partialNoTail = mapSessionTelemetry({
    requestedSessionId: 'sess-restart-notail',
    streamFrame: {
      update: {
        conversationId: 'sess-restart-notail',
        status: 'CASCADE_RUN_STATUS_IDLE',
        compactionInfo: { compactedAtStepIndices: [9593] },
        contextWindowUsage: { maxContextTokens: 1_000_000, lastStepIndex: 9593 },
      },
    },
    generatorMetadata: [
      {
        stepIndices: [9591],
        chatModel: {
          modelDisplayName: 'Gemini 4 Neon (High)',
          usage: {
            apiProvider: 'API_PROVIDER_GOOGLE_GEMINI',
            inputTokens: '2704',
            cacheReadTokens: '400987',
            responseOutputTokens: '2346',
          },
          chatStartMetadata: {
            contextWindowMetadata: {
              estimatedTokensUsed: 403_691,
              maxContextTokens: 1_000_000,
              tokenBreakdown: {
                groups: [
                  { source: 'TOKEN_SOURCE_SYSTEM', numTokens: '18000' },
                  { source: 'TOKEN_SOURCE_TOOLS', numTokens: '9000' },
                  { source: 'TOKEN_SOURCE_USER', numTokens: '376691' },
                ],
              },
            },
          },
        },
      },
      {
        stepIndices: [9593],
        chatModel: {
          modelDisplayName: 'Gemini 4 Neon (High)',
          usage: {
            apiProvider: 'API_PROVIDER_GOOGLE_GEMINI',
            inputTokens: '3409',
            cacheReadTokens: '403689',
            outputTokens: '6302',
          },
        },
      },
    ],
  });
  assert.equal(partialNoTail.usedTokensSource, 'after_compaction');
  assert.equal(partialNoTail.compactionJustCompleted, true);
  assert.equal(partialNoTail.usedTokens, 27_000, 'Must never leak pre-compaction 406K tokens when streamCompactedStep > tokenSourceMetaStep');
  assert.equal(partialNoTail.cacheHitPercent, null);

  // 2. Full adapter cold start (knownCheckpoints empty) with forceFresh=false triggers tailSteps fetch for summaryChars
  let tailFetchCount = 0;
  let mode = 'compacted_with_indices';
  const adapter = createAntigravityTelemetryAdapter({
    callUnaryRpc: async (method) => {
      assert.equal(method, 'GetAllCascadeTrajectories');
      return {
        trajectorySummaries: {
          'sess-restart-cold': {
            summary: 'Restarted compacted chat',
            stepCount: mode === 'new_turn' ? 9596 : 9594,
            status: 'CASCADE_RUN_STATUS_IDLE',
            lastModifiedTime: mode === 'new_turn' ? '2026-12-29T01:25:00Z' : '2026-12-28T14:45:47Z',
          },
        },
      };
    },
    readFirstStreamFrame: async () => {
      if (mode === 'new_turn') {
        return {
          update: {
            conversationId: 'sess-restart-cold',
            status: 'CASCADE_RUN_STATUS_IDLE',
            compactionInfo: { compactedAtStepIndices: [9593] },
            contextWindowUsage: { maxContextTokens: 1_000_000, lastStepIndex: 9595 },
          },
        };
      }
      if (mode === 'compacted_bool_only') {
        return {
          update: {
            conversationId: 'sess-restart-cold',
            status: 'CASCADE_RUN_STATUS_IDLE',
            contextWindowUsage: {
              estimatedAfterCompaction: true,
              maxContextTokens: 1_000_000,
              lastStepIndex: 9593,
            },
          },
        };
      }
      return {
        update: {
          conversationId: 'sess-restart-cold',
          status: 'CASCADE_RUN_STATUS_IDLE',
          compactionInfo: { compactedAtStepIndices: [9593] },
          contextWindowUsage: { maxContextTokens: 1_000_000, lastStepIndex: 9593 },
        },
      };
    },
    getTailGeneratorMetadata: async () => {
      const base = [
        {
          stepIndices: [9591],
          chatModel: {
            modelDisplayName: 'Gemini 4 Neon (High)',
            usage: {
              apiProvider: 'API_PROVIDER_GOOGLE_GEMINI',
              inputTokens: '2704',
              cacheReadTokens: '400987',
              responseOutputTokens: '2346',
            },
            chatStartMetadata: {
              contextWindowMetadata: {
                estimatedTokensUsed: 403_691,
                maxContextTokens: 1_000_000,
                tokenBreakdown: {
                  groups: [
                    { source: 'TOKEN_SOURCE_SYSTEM', numTokens: '18000' },
                    { source: 'TOKEN_SOURCE_TOOLS', numTokens: '9000' },
                    { source: 'TOKEN_SOURCE_USER', numTokens: '376691' },
                  ],
                },
              },
            },
          },
        },
        {
          stepIndices: [9593],
          chatModel: {
            modelDisplayName: 'Gemini 4 Neon (High)',
            usage: {
              apiProvider: 'API_PROVIDER_GOOGLE_GEMINI',
              inputTokens: '3409',
              cacheReadTokens: '403689',
            },
          },
        },
      ];
      if (mode === 'new_turn') {
        base.push({
          stepIndices: [9595],
          chatModel: {
            modelDisplayName: 'Gemini 4 Neon (High)',
            usage: {
              apiProvider: 'API_PROVIDER_GOOGLE_GEMINI',
              inputTokens: '15000',
              cacheReadTokens: '40000',
              responseOutputTokens: '500',
            },
            chatStartMetadata: {
              contextWindowMetadata: {
                estimatedTokensUsed: 55_000,
                maxContextTokens: 1_000_000,
                tokenBreakdown: {
                  groups: [
                    { source: 'TOKEN_SOURCE_SYSTEM', numTokens: '27000' },
                    { source: 'TOKEN_SOURCE_USER', numTokens: '28000' },
                  ],
                },
              },
            },
          },
        });
      }
      return base;
    },
    getTailTrajectorySteps: async () => {
      tailFetchCount += 1;
      return {
        stepOffset: 9592,
        steps: [
          {
            stepIndex: 9592,
            type: 'CORTEX_STEP_TYPE_USER_INPUT',
            status: 'CORTEX_STEP_STATUS_DONE',
            userInput: { items: [{ item: { slashCommand: { info: { name: 'compact' } } } }] },
          },
          {
            stepIndex: 9593,
            type: 'CORTEX_STEP_TYPE_CHECKPOINT',
            status: 'CORTEX_STEP_STATUS_DONE',
            checkpoint: { includedStepIndexEnd: 9593, sessionSummary: 'x'.repeat(27_000) },
          },
        ],
      };
    },
    getQuotaSummaryRaw: async () => ({ data: null, stale: false, fetchedAt: Date.now() }),
  });

  const cold1 = await adapter.getSessionTelemetry('sess-restart-cold');
  assert.equal(tailFetchCount, 1, 'Partial stream with compactionInfo must fetch tailSteps on cold start');
  assert.equal(cold1.usedTokensSource, 'after_compaction');
  assert.equal(cold1.compactionJustCompleted, true);
  assert.equal(cold1.usedTokens, 36_000, 'Should combine system+tools (27K) and summaryChars/3 (9K), never 406K');

  mode = 'compacted_bool_only';
  const cold2 = await adapter.getSessionTelemetry('sess-restart-cold');
  assert.equal(tailFetchCount, 2, 'Partial stream with estimatedAfterCompaction: true must also fetch tailSteps');
  assert.equal(cold2.compactionJustCompleted, true);
  assert.equal(cold2.usedTokens, 36_000);

  mode = 'new_turn';
  const afterNewTurn = await adapter.getSessionTelemetry('sess-restart-cold');
  assert.equal(afterNewTurn.compactionJustCompleted, false, 'New turn after checkpoint must clear compactionJustCompleted');
  assert.equal(afterNewTurn.usedTokens, 55_500);
}));
