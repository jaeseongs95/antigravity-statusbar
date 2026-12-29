import assert from 'node:assert/strict';
import test from 'node:test';

import { mapSessionTelemetry } from '../../src/adapters/antigravity/telemetry-mapper.mjs';
import { createStatusbarService } from '../../src/core/app/statusbar-service.mjs';
import { veridgerCase, veridgerKind } from '@jaeseongs95/veridger-test-adapter/veridger-sdk.js';

veridgerKind('UNIT');

function flush() {
  return new Promise((resolve) => setImmediate(resolve));
}

function createHarness({
  initialSettings = {},
  initialTelemetryBySession = {},
  sessionsList = [],
  compactImpl = async () => ({ accepted: true, method: 'rpc' }),
  startNow = 10_000_000,
} = {}) {
  let now = startNow;
  const telemetryBySession = new Map(Object.entries(initialTelemetryBySession));
  const compactCalls = [];
  const listCalls = [];
  const telemetryCalls = [];

  const settingsState = {
    locale: 'ko',
    autoCompact: true,
    compactPrompt: '',
    defaultCustomLimit: null,
    modelLimits: new Map(),
    sessions: new Map(),
    customButtons: [],
    disabledRuntimeAddonIds: [],
    ...initialSettings,
  };

  const service = createStatusbarService({
    clock: () => now,
    telemetryPort: {
      listSessions: async () => {
        listCalls.push(now);
        return typeof sessionsList === 'function' ? sessionsList() : sessionsList;
      },
      getSessionTelemetry: async (sid) => {
        telemetryCalls.push(sid);
        return telemetryBySession.get(sid) ?? null;
      },
      getQuotaSummary: async () => ({ available: false, groups: [], stale: false, fetchedAt: now }),
    },
    compactionPort: {
      compactSession: async (sid, opts) => {
        compactCalls.push({ sid, opts, at: now });
        return compactImpl(sid, opts);
      },
    },
    settingsPort: {
      read: async () => ({
        ...settingsState,
        modelLimits: new Map(settingsState.modelLimits),
        sessions: new Map(settingsState.sessions),
      }),
      update: async (patch) => {
        if ('defaultCustomLimit' in patch) settingsState.defaultCustomLimit = patch.defaultCustomLimit;
        if ('autoCompact' in patch) settingsState.autoCompact = patch.autoCompact;
        if (patch.modelLimit) {
          if (patch.modelLimit.limit === null) settingsState.modelLimits.delete(patch.modelLimit.model);
          else settingsState.modelLimits.set(patch.modelLimit.model, { limit: patch.modelLimit.limit, updatedAt: now });
        }
        if (patch.sessionLimit) {
          if (patch.sessionLimit.limit === null) settingsState.sessions.delete(patch.sessionLimit.sessionId);
          else settingsState.sessions.set(patch.sessionLimit.sessionId, { limit: patch.sessionLimit.limit, updatedAt: now });
        }
        return {
          ...settingsState,
          modelLimits: new Map(settingsState.modelLimits),
          sessions: new Map(settingsState.sessions),
        };
      },
    },
  });

  return {
    service,
    settingsState,
    telemetryBySession,
    compactCalls,
    listCalls,
    telemetryCalls,
    advance(ms) {
      now += ms;
    },
  };
}

test('TC-TDD-AC-01: auto-compact triggers immediately while RUNNING across all custom limit scopes and sizes (64K/128K/256K/384K) without looping', async () => {
  const cases = [
    {
      label: 'default 256K',
      settings: { defaultCustomLimit: 256_000 },
      limit: 256_000,
      source: 'default',
    },
    {
      label: 'model 128K',
      settings: { modelLimits: new Map([['Gemini 4 Neon (High)', { limit: 128_000, updatedAt: 1 }]]) },
      limit: 128_000,
      source: 'model',
    },
    {
      label: 'session 64K',
      settings: { sessions: new Map([['sess-run', { limit: 64_000, updatedAt: 1 }]]) },
      limit: 64_000,
      source: 'session',
    },
    {
      label: 'default 384K',
      settings: { defaultCustomLimit: 384_000 },
      limit: 384_000,
      source: 'default',
    },
  ];

  for (const tc of cases) {
    const h = createHarness({
      initialSettings: tc.settings,
      initialTelemetryBySession: {
        'sess-run': {
          sessionId: 'sess-run',
          status: 'CASCADE_RUN_STATUS_RUNNING',
          modelName: 'Gemini 4 Neon (High)',
          stepCount: 50,
          usedTokens: tc.limit,
          maxContextTokens: 512_000,
          lastCompactedStep: 10,
          compactionJustCompleted: false,
          hostCompactionInProgress: false,
          tokenBreakdown: [],
        },
      },
    });

    // 1. Immediately triggers while RUNNING at exact 100% boundary
    const snap1 = await h.service.getSessionSnapshot('sess-run');
    assert.equal(snap1.limitSource, tc.source, tc.label);
    assert.equal(snap1.exceededSoftLimit, true, tc.label);
    assert.equal(snap1.autoCompactTriggered, true, `${tc.label}: must trigger immediately while RUNNING`);
    await flush();
    assert.equal(h.compactCalls.length, 1, `${tc.label}: compactSession must be invoked once`);

    // 2. Subsequent poll while still RUNNING must NOT double-fire
    const snap2 = await h.service.getSessionSnapshot('sess-run');
    assert.equal(snap2.autoCompactTriggered, false, `${tc.label}: must not loop while waiting for drop`);
    await flush();
    assert.equal(h.compactCalls.length, 1, `${tc.label}: call count must remain 1`);
  }
});

test('TC-TDD-AC-02: auto-compact never fires while hostCompactionInProgress or compactionJustCompleted is true', async () => {
  const h = createHarness({
    initialSettings: { defaultCustomLimit: 256_000 },
    initialTelemetryBySession: {
      'sess-guard': {
        sessionId: 'sess-guard',
        status: 'CASCADE_RUN_STATUS_RUNNING',
        modelName: 'Gemini 4 Neon (High)',
        stepCount: 100,
        usedTokens: 300_000,
        maxContextTokens: 512_000,
        lastCompactedStep: 50,
        compactionJustCompleted: false,
        hostCompactionInProgress: true,
        tokenBreakdown: [],
      },
    },
  });

  const snapRunningCp = await h.service.getSessionSnapshot('sess-guard');
  assert.equal(snapRunningCp.compaction.inProgress, true);
  assert.equal(snapRunningCp.autoCompactTriggered, false);
  await flush();
  assert.equal(h.compactCalls.length, 0);

  // Also must not fire on the exact snapshot where compactionJustCompleted === true
  h.telemetryBySession.set('sess-guard', {
    ...h.telemetryBySession.get('sess-guard'),
    hostCompactionInProgress: false,
    lastCompactedStep: 100,
    compactionJustCompleted: true,
  });
  const snapJustDone = await h.service.getSessionSnapshot('sess-guard');
  assert.equal(snapJustDone.autoCompactTriggered, false);
  await flush();
  assert.equal(h.compactCalls.length, 0);
});

test('TC-TDD-AC-03: advancing lastCompactedStep updates stale pre-compaction baseline without immediate double-compact when post-compaction stays above limit', async () => {
  const h = createHarness({
    initialSettings: { defaultCustomLimit: 256_000 },
    initialTelemetryBySession: {
      'sess-rearm': {
        sessionId: 'sess-rearm',
        status: 'CASCADE_RUN_STATUS_RUNNING',
        modelName: 'Gemini 4 Neon (High)',
        stepCount: 100,
        usedTokens: 324_000,
        maxContextTokens: 512_000,
        lastCompactedStep: 50,
        compactionJustCompleted: false,
        hostCompactionInProgress: false,
        tokenBreakdown: [],
      },
    },
  });

  // First auto-compact fires at 324K (step 100, lastCompactedStep 50)
  const snap1 = await h.service.getSessionSnapshot('sess-rearm');
  assert.equal(snap1.autoCompactTriggered, true);
  await flush();
  assert.equal(h.compactCalls.length, 1);

  // Compaction completes at step 105, dropping to 260K (still >= 256K limit)
  h.advance(10_000);
  h.telemetryBySession.set('sess-rearm', {
    ...h.telemetryBySession.get('sess-rearm'),
    stepCount: 105,
    usedTokens: 260_000,
    lastCompactedStep: 105,
    compactionJustCompleted: true,
  });
  const snapCompacted = await h.service.getSessionSnapshot('sess-rearm');
  assert.equal(snapCompacted.compaction.inProgress, false);
  assert.equal(snapCompacted.autoCompactTriggered, false);

  // 5s later at 262K (+2K only, within 90s cooldown): MUST NOT immediately double-compact!
  h.advance(5_000);
  h.telemetryBySession.set('sess-rearm', {
    ...h.telemetryBySession.get('sess-rearm'),
    stepCount: 112,
    usedTokens: 262_000,
    lastCompactedStep: 105,
    compactionJustCompleted: false,
  });
  const snapImmediate = await h.service.getSessionSnapshot('sess-rearm');
  assert.equal(
    snapImmediate.autoCompactTriggered,
    false,
    'Post-compaction tokens still >= limit must honor cooldown + growth guard instead of double-compacting',
  );
  await flush();
  assert.equal(h.compactCalls.length, 1);

  // After 90s cooldown expires and real new work adds +20K from refreshed 260K baseline (282K < old 324K!):
  // MUST re-trigger cleanly, proving the stale 324K baseline was updated to 260K.
  h.advance(95_000);
  h.telemetryBySession.set('sess-rearm', {
    ...h.telemetryBySession.get('sess-rearm'),
    stepCount: 120,
    usedTokens: 282_000,
    lastCompactedStep: 105,
    compactionJustCompleted: false,
  });
  const snapNextCross = await h.service.getSessionSnapshot('sess-rearm');
  assert.equal(
    snapNextCross.autoCompactTriggered,
    true,
    'Advancing lastCompactedStep must refresh baseline from 324K to 260K so +20K growth after cooldown triggers',
  );
  await flush();
  assert.equal(h.compactCalls.length, 2);
});

test('TC-TDD-AC-04: auto-compact failure while RUNNING backs off briefly while RUNNING and retries immediately upon IDLE transition', async () => {
  let shouldFail = true;
  const h = createHarness({
    initialSettings: { defaultCustomLimit: 256_000 },
    initialTelemetryBySession: {
      'sess-retry': {
        sessionId: 'sess-retry',
        status: 'CASCADE_RUN_STATUS_RUNNING',
        modelName: 'Gemini 4 Neon (High)',
        stepCount: 80,
        usedTokens: 270_000,
        maxContextTokens: 512_000,
        lastCompactedStep: null,
        compactionJustCompleted: false,
        hostCompactionInProgress: false,
        tokenBreakdown: [],
      },
    },
    compactImpl: async () => {
      if (shouldFail) return { accepted: false, method: 'rpc', reason: 'Host busy while running' };
      return { accepted: true, method: 'rpc' };
    },
  });

  // 1. Triggers while RUNNING -> fails
  const snap1 = await h.service.getSessionSnapshot('sess-retry');
  assert.equal(snap1.autoCompactTriggered, true);
  await flush();
  assert.equal(h.compactCalls.length, 1);

  // 2. 2s later while STILL RUNNING -> backoff prevents retry storm
  h.advance(2_000);
  const snap2 = await h.service.getSessionSnapshot('sess-retry');
  assert.equal(snap2.autoCompactTriggered, false);
  assert.ok(snap2.compaction.lastError);

  // 3. 1s later session becomes IDLE -> retries IMMEDIATELY without waiting 90s!
  shouldFail = false;
  h.advance(1_000);
  h.telemetryBySession.set('sess-retry', {
    ...h.telemetryBySession.get('sess-retry'),
    status: 'CASCADE_RUN_STATUS_IDLE',
  });
  const snapIdle = await h.service.getSessionSnapshot('sess-retry');
  assert.equal(snapIdle.autoCompactTriggered, true, 'Must retry immediately on RUNNING -> IDLE after RUNNING failure');
  await flush();
  assert.equal(h.compactCalls.length, 2);
});

test('TC-TDD-AC-05: compaction mutex stays active beyond 15s while hostCompactionInProgress is true and clears immediately when checkpoint finishes', async () => {
  const h = createHarness({
    initialSettings: { autoCompact: false },
    initialTelemetryBySession: {
      'sess-long-cp': {
        sessionId: 'sess-long-cp',
        status: 'CASCADE_RUN_STATUS_RUNNING',
        stepCount: 500,
        usedTokens: 320_000,
        maxContextTokens: 512_000,
        lastCompactedStep: 100,
        compactionJustCompleted: false,
        hostCompactionInProgress: false,
        tokenBreakdown: [],
      },
    },
  });

  const req = await h.service.requestCompaction('sess-long-cp');
  assert.equal(req.accepted, true);

  // 25s later (> default 15s cooldown), host CHECKPOINT is still running -> MUST stay inProgress!
  h.advance(25_000);
  h.telemetryBySession.set('sess-long-cp', {
    ...h.telemetryBySession.get('sess-long-cp'),
    hostCompactionInProgress: true,
  });
  const snapMid = await h.service.getSessionSnapshot('sess-long-cp');
  assert.equal(snapMid.compaction.inProgress, true, 'Must stay inProgress while host CHECKPOINT is still running past 15s');

  // 47s later, CHECKPOINT completes -> clears immediately!
  h.advance(22_000);
  h.telemetryBySession.set('sess-long-cp', {
    ...h.telemetryBySession.get('sess-long-cp'),
    usedTokens: 32_000,
    lastCompactedStep: 501,
    compactionJustCompleted: true,
    hostCompactionInProgress: false,
  });
  const snapDone = await h.service.getSessionSnapshot('sess-long-cp');
  assert.equal(snapDone.compaction.inProgress, false);
  assert.equal(snapDone.compaction.status, 'completed');
});

test('TC-TDD-AC-06: sweepActiveSessions protects background RUNNING sessions under global/model limits and skips idle/unconfigured sessions', async () => {
  const startNow = 20_000_000;
  const h = createHarness({
    startNow,
    initialSettings: { defaultCustomLimit: 256_000, autoCompact: true },
    sessionsList: [
      { sessionId: 'sess-bg-over', status: 'CASCADE_RUN_STATUS_RUNNING', lastModifiedMs: startNow - 1_000 },
      { sessionId: 'sess-bg-ok', status: 'CASCADE_RUN_STATUS_RUNNING', lastModifiedMs: startNow - 2_000 },
      { sessionId: 'sess-old-idle', status: 'CASCADE_RUN_STATUS_IDLE', lastModifiedMs: startNow - 600_000 },
    ],
    initialTelemetryBySession: {
      'sess-bg-over': {
        sessionId: 'sess-bg-over',
        status: 'CASCADE_RUN_STATUS_RUNNING',
        modelName: 'Gemini 4 Neon (High)',
        stepCount: 40,
        usedTokens: 270_000,
        maxContextTokens: 512_000,
        lastCompactedStep: null,
        compactionJustCompleted: false,
        hostCompactionInProgress: false,
        tokenBreakdown: [],
      },
      'sess-bg-ok': {
        sessionId: 'sess-bg-ok',
        status: 'CASCADE_RUN_STATUS_RUNNING',
        modelName: 'Gemini 4 Neon (High)',
        stepCount: 20,
        usedTokens: 100_000,
        maxContextTokens: 512_000,
        lastCompactedStep: null,
        compactionJustCompleted: false,
        hostCompactionInProgress: false,
        tokenBreakdown: [],
      },
      'sess-old-idle': {
        sessionId: 'sess-old-idle',
        status: 'CASCADE_RUN_STATUS_IDLE',
        modelName: 'Gemini 4 Neon (High)',
        stepCount: 10,
        usedTokens: 300_000,
        maxContextTokens: 512_000,
        lastCompactedStep: null,
        compactionJustCompleted: false,
        hostCompactionInProgress: false,
        tokenBreakdown: [],
      },
    },
  });

  assert.equal(typeof h.service.sweepActiveSessions, 'function', 'Service must expose sweepActiveSessions()');
  const res = await h.service.sweepActiveSessions();
  await flush();

  assert.equal(res.checked, 2, 'Must check only active RUNNING / recently modified sessions');
  assert.equal(res.triggered, 1, 'Must trigger auto-compact on sess-bg-over');
  assert.deepEqual(h.compactCalls.map((c) => c.sid), ['sess-bg-over']);
  assert.equal(h.telemetryCalls.includes('sess-old-idle'), false, 'Must not waste RPCs on old idle sessions');

  // When autoCompact is OFF or no custom limits exist -> zero RPCs!
  h.settingsState.autoCompact = false;
  const listBefore = h.listCalls.length;
  const resOff = await h.service.sweepActiveSessions();
  assert.equal(resOff.checked, 0);
  assert.equal(h.listCalls.length, listBefore, 'Must skip listSessions RPC when autoCompact is disabled');

  h.settingsState.autoCompact = true;
  h.settingsState.defaultCustomLimit = null;
  const resNoLimit = await h.service.sweepActiveSessions();
  assert.equal(resNoLimit.checked, 0);
  assert.equal(h.listCalls.length, listBefore, 'Must skip listSessions RPC when no custom limits are configured');
});

test('TC-TDD-AC-07: mapSessionTelemetry falls back to chatModel.usage total tokens when both cwu and cwm estimatedTokensUsed are absent', () => {
  // Gemini/Anthropic: uncached inputTokens + cacheReadTokens
  const geminiFallback = mapSessionTelemetry({
    requestedSessionId: 'sess-usage-fallback',
    streamFrame: { update: { conversationId: 'sess-usage-fallback', status: 'CASCADE_RUN_STATUS_RUNNING' } },
    generatorMetadata: [
      {
        stepIndices: [42],
        chatModel: {
          modelDisplayName: 'Gemini 4 Neon (High)',
          usage: {
            apiProvider: 'API_PROVIDER_GOOGLE_GEMINI',
            inputTokens: '12000',
            cacheReadTokens: '248000',
          },
          chatStartMetadata: { contextWindowMetadata: { maxContextTokens: 512_000 } },
        },
      },
    ],
  });
  assert.equal(geminiFallback.usedTokens, 260_000);
  assert.equal(geminiFallback.usedTokensSource, 'usage_fallback');

  // OpenAI: inputTokens already includes cacheReadTokens
  const openaiFallback = mapSessionTelemetry({
    requestedSessionId: 'sess-openai-fallback',
    streamFrame: { update: { conversationId: 'sess-openai-fallback', status: 'CASCADE_RUN_STATUS_RUNNING' } },
    generatorMetadata: [
      {
        stepIndices: [10],
        chatModel: {
          modelDisplayName: 'GPT-OSS 120B',
          usage: {
            apiProvider: 'API_PROVIDER_OPENAI',
            inputTokens: '180000',
            cacheReadTokens: '120000',
          },
          chatStartMetadata: { contextWindowMetadata: { maxContextTokens: 256_000 } },
        },
      },
    ],
  });
  assert.equal(openaiFallback.usedTokens, 180_000);
  assert.equal(openaiFallback.usedTokensSource, 'usage_fallback');
});

test('TC-TDD-AC-08 (v3.4.7): subagent direct snapshot skips auto-compact, parent defers while subagent active, and auto-resume syncs tail baseline before /compact', async () => {
  // 1. Direct getSessionSnapshot on a viewed running subagent NEVER triggers auto-compact,
  //    while explicit manual requestCompaction still works.
  const hSub = createHarness({
    startNow: 30_000_000,
    initialSettings: { defaultCustomLimit: 200_000, autoCompact: true, autoCompactWhileRunning: 'resume' },
    initialTelemetryBySession: {
      'sess-sub-viewed': {
        sessionId: 'sess-sub-viewed',
        status: 'CASCADE_RUN_STATUS_RUNNING',
        isSubagent: true,
        hasActiveSubagents: false,
        modelName: 'Gemini 4 Neon (High)',
        stepCount: 90,
        usedTokens: 280_000,
        maxContextTokens: 512_000,
        lastCompactedStep: null,
        compactionJustCompleted: false,
        hostCompactionInProgress: false,
        tokenBreakdown: [],
      },
    },
  });

  const subSnap = await hSub.service.getSessionSnapshot('sess-sub-viewed');
  await flush();
  assert.equal(subSnap.isSubagent, true);
  assert.equal(subSnap.exceededSoftLimit, true);
  assert.equal(subSnap.autoCompactTriggered, false, 'Viewed subagent must NEVER auto-compact');
  assert.equal(subSnap.autoCompactDeferred, false);
  assert.equal(subSnap.autoResumePending, false);
  assert.equal(hSub.compactCalls.length, 0);

  // Explicit manual click still compacts if the user requests it
  const manualRes = await hSub.service.requestCompaction('sess-sub-viewed');
  assert.equal(manualRes.accepted, true);
  assert.equal(hSub.compactCalls.length, 1);

  // 2. Parent session with active child subagents defers auto-compact even when IDLE + resume mode,
  //    then auto-compacts cleanly on sweep once child subagents finish.
  let parentHasSubagents = true;
  const hParent = createHarness({
    startNow: 40_000_000,
    initialSettings: { defaultCustomLimit: 200_000, autoCompact: true, autoCompactWhileRunning: 'resume' },
    sessionsList: () => [
      {
        sessionId: 'sess-parent',
        status: 'CASCADE_RUN_STATUS_IDLE',
        isSubagent: false,
        hasActiveSubagents: parentHasSubagents,
        lastModifiedMs: 39_999_000,
      },
    ],
    initialTelemetryBySession: {
      'sess-parent': {
        sessionId: 'sess-parent',
        status: 'CASCADE_RUN_STATUS_IDLE',
        isSubagent: false,
        hasActiveSubagents: true,
        modelName: 'Gemini 4 Neon (High)',
        stepCount: 300,
        usedTokens: 260_000,
        maxContextTokens: 512_000,
        lastCompactedStep: null,
        compactionJustCompleted: false,
        hostCompactionInProgress: false,
        tokenBreakdown: [],
      },
    },
  });

  const deferredSnap = await hParent.service.getSessionSnapshot('sess-parent');
  await flush();
  assert.equal(deferredSnap.hasActiveSubagents, true);
  assert.equal(deferredSnap.autoCompactDeferred, true, 'Parent with active subagent must defer auto-compact');
  assert.equal(deferredSnap.autoCompactTriggered, false);
  assert.equal(hParent.compactCalls.length, 0);

  // Child subagent finishes -> next sweep compacts parent cleanly!
  parentHasSubagents = false;
  hParent.telemetryBySession.set('sess-parent', {
    ...hParent.telemetryBySession.get('sess-parent'),
    hasActiveSubagents: false,
  });
  const sweepRes = await hParent.service.sweepActiveSessions();
  await flush();
  assert.equal(sweepRes.triggered, 1);
  assert.deepEqual(hParent.compactCalls.map((c) => c.sid), ['sess-parent']);

  // 3. Late-discovery skips inside requestCompaction(trigger: 'auto') when includeTailSteps reveals
  //    isSubagent, hasActiveSubagents, or compactionJustCompleted (no duplicate /compact, no spurious error).
  for (const scenario of [
    { sid: 'sess-late-sub', tailPatch: { isSubagent: true }, expectDeferred: false },
    { sid: 'sess-late-active', tailPatch: { hasActiveSubagents: true }, expectDeferred: true },
    { sid: 'sess-late-cp', tailPatch: { compactionJustCompleted: true, lastCompactedStep: 85 }, expectDeferred: false },
  ]) {
    let now = 50_000_000;
    const compactCalls = [];
    let tailDiscovered = false;
    const svc = createStatusbarService({
      clock: () => now,
      telemetryPort: {
        listSessions: async () => [],
        getSessionTelemetry: async (sid, opts) => ({
          sessionId: sid,
          status: 'CASCADE_RUN_STATUS_RUNNING',
          isSubagent: false,
          hasActiveSubagents: false,
          modelName: 'Gemini 4 Neon (High)',
          stepCount: 86,
          usedTokens: 280_000,
          maxContextTokens: 512_000,
          lastCompactedStep: null,
          compactionJustCompleted: false,
          hostCompactionInProgress: false,
          tokenBreakdown: [],
          ...(opts?.includeTailSteps && !tailDiscovered ? ((tailDiscovered = true), scenario.tailPatch) : {}),
        }),
        getQuotaSummary: async () => ({ available: false, groups: [], stale: false, fetchedAt: now }),
      },
      compactionPort: {
        compactSession: async (sid) => {
          compactCalls.push(sid);
          return { accepted: true, method: 'rpc' };
        },
        sendCommand: async () => ({ accepted: true, method: 'agentapi' }),
      },
      settingsPort: {
        read: async () => ({
          locale: 'ko',
          autoCompact: true,
          autoCompactWhileRunning: 'resume',
          compactPrompt: '',
          defaultCustomLimit: 200_000,
          modelLimits: new Map(),
          sessions: new Map(),
          customButtons: [],
          disabledRuntimeAddonIds: [],
        }),
        update: async () => ({}),
      },
    });

    await svc.getSessionSnapshot(scenario.sid);
    await flush();
    assert.equal(compactCalls.length, 0, `${scenario.sid}: must skip /compact on late-discovered tail guard`);
    const afterSnap = await svc.getSessionSnapshot(scenario.sid);
    assert.equal(afterSnap.compaction.lastError, null, `${scenario.sid}: skip must not record an error`);
    if (scenario.expectDeferred) {
      // Deferred skip cleared cooldown so next poll (now with hasActiveSubagents=false) triggers compaction
      assert.equal(afterSnap.autoCompactTriggered, true);
      await flush();
      assert.equal(compactCalls.length, 1);
    } else {
      assert.equal(afterSnap.autoResumePending, false, `${scenario.sid}: must clear pendingAutoResume on skip`);
      assert.equal(afterSnap.autoCompactTriggered, false, `${scenario.sid}: cooldown must prevent immediate retry`);
      assert.equal(compactCalls.length, 0);
    }
  }

  // 4. a261fb6c race regression: non-tail getSessionSnapshot sees lastCompactedStep=null,
  //    requestCompaction(includeTailSteps: true) discovers prior native checkpoint step=85 & syncs
  //    into pendingAutoResume BEFORE /compact, so step 85 + runningStepDelta>=2 (steps 86..90)
  //    does NOT prematurely delete pendingAutoResume before queued /compact completes at step 92!
  let raceNow = 60_000_000;
  const raceCompactCalls = [];
  const raceResumeCmds = [];
  let raceTelemetry = {
    sessionId: 'sess-race-a261',
    status: 'CASCADE_RUN_STATUS_RUNNING',
    isSubagent: false,
    hasActiveSubagents: false,
    modelName: 'Gemini 4 Neon (High)',
    stepCount: 86,
    usedTokens: 280_000,
    maxContextTokens: 512_000,
    lastCompactedStep: null,
    compactionJustCompleted: false,
    hostCompactionInProgress: false,
    tokenBreakdown: [],
  };

  const raceSvc = createStatusbarService({
    clock: () => raceNow,
    telemetryPort: {
      listSessions: async () => [],
      getSessionTelemetry: async (_sid, opts) => ({
        ...raceTelemetry,
        lastCompactedStep: opts?.includeTailSteps
          ? (raceTelemetry.tailCompactedStep ?? 85)
          : raceTelemetry.lastCompactedStep,
      }),
      getQuotaSummary: async () => ({ available: false, groups: [], stale: false, fetchedAt: raceNow }),
    },
    compactionPort: {
      compactSession: async (sid) => {
        raceCompactCalls.push(sid);
        return { accepted: true, method: 'rpc' };
      },
      sendCommand: async (sid, cmd) => {
        raceResumeCmds.push({ sid, cmd });
        return { accepted: true, method: 'agentapi' };
      },
    },
    settingsPort: {
      read: async () => ({
        locale: 'ko',
        autoCompact: true,
        autoCompactWhileRunning: 'resume',
        compactPrompt: '',
        defaultCustomLimit: 200_000,
        modelLimits: new Map(),
        sessions: new Map(),
        customButtons: [],
        disabledRuntimeAddonIds: [],
      }),
      update: async () => ({}),
    },
  });

  // Trigger auto-compact while non-tail poll reports lastCompactedStep=null
  const triggerSnap = await raceSvc.getSessionSnapshot('sess-race-a261');
  await flush();
  assert.equal(triggerSnap.autoCompactTriggered, true);
  assert.equal(raceCompactCalls.length, 1);

  // While queued /compact has NOT yet run, session advances 4 steps (86 -> 90) with old checkpoint 85 in tail!
  raceNow += 5_000;
  raceTelemetry = { ...raceTelemetry, stepCount: 90, tailCompactedStep: 85, status: 'CASCADE_RUN_STATUS_RUNNING' };
  const midSnap = await raceSvc.getSessionSnapshot('sess-race-a261');
  assert.equal(
    midSnap.autoResumePending,
    true,
    'Old native checkpoint step 85 + stepCount 90 must NOT delete pendingAutoResume before queued /compact runs',
  );
  assert.equal(raceResumeCmds.length, 0);

  // Now queued /compact actually executes (step 92 CHECKPOINT DONE) and session drops to IDLE -> auto-resume fires!
  raceNow += 10_000;
  raceTelemetry = {
    ...raceTelemetry,
    stepCount: 93,
    tailCompactedStep: 92,
    usedTokens: 45_000,
    compactionJustCompleted: true,
    status: 'CASCADE_RUN_STATUS_IDLE',
  };
  const doneSnap = await raceSvc.getSessionSnapshot('sess-race-a261');
  await flush();
  assert.equal(doneSnap.autoResumeTriggered, true, 'Auto-resume must fire once new checkpoint step 92 settles to IDLE');
  assert.equal(raceResumeCmds.length, 1);
  assert.equal(raceResumeCmds[0].sid, 'sess-race-a261');
});

test('TC-TDD-AC-10: asynchronous host ERROR_MESSAGE right after accepted compaction immediately clears compacting lock, cancels auto-resume, and surfaces error', async () => {
  const h = createHarness({
    initialSettings: { autoCompact: false },
    initialTelemetryBySession: {
      'sess-err-clear': {
        sessionId: 'sess-err-clear',
        status: 'CASCADE_RUN_STATUS_IDLE',
        modelName: 'Gemini 4 Neon (High)',
        stepCount: 20996,
        usedTokens: 392_700,
        maxContextTokens: 512_000,
        lastCompactedStep: 20500,
        compactionJustCompleted: false,
        hostCompactionInProgress: false,
        lastErrorStep: null,
        lastErrorMessage: null,
        tokenBreakdown: [],
      },
    },
  });

  // 1. User triggers manual /compact -> RPC returns 200 OK asynchronously
  const req = await h.service.requestCompaction('sess-err-clear');
  assert.equal(req.accepted, true);

  // Immediately after acceptance (no error step yet), compaction is inProgress
  const snapAccepted = await h.service.getSessionSnapshot('sess-err-clear');
  assert.equal(snapAccepted.compaction.inProgress, true);
  assert.equal(snapAccepted.compaction.status, 'accepted');

  // 2. 1s later (< 15s cooldown), host emits ERROR_MESSAGE at step 20997 while IDLE ->
  //    compacting lock MUST clear immediately (no stuck "Compacting..." badge) and surface error!
  h.advance(1_000);
  h.telemetryBySession.set('sess-err-clear', {
    ...h.telemetryBySession.get('sess-err-clear'),
    stepCount: 20998,
    status: 'CASCADE_RUN_STATUS_IDLE',
    lastErrorStep: 20997,
    lastErrorMessage: 'failed to construct executor: plan model not specified',
  });
  const snapFailed = await h.service.getSessionSnapshot('sess-err-clear');
  assert.equal(snapFailed.compaction.inProgress, false, 'Host ERROR_MESSAGE must clear compacting badge immediately');
  assert.equal(snapFailed.compaction.status, 'failed');
  assert.equal(snapFailed.compaction.trigger, 'manual');
  assert.equal(snapFailed.compaction.lastError?.trigger, 'manual');
  assert.match(snapFailed.compaction.lastError?.message || '', /plan model not specified/);

  // 3. Subsequent manual retry is allowed immediately (mutex was released)
  const retryReq = await h.service.requestCompaction('sess-err-clear');
  assert.equal(retryReq.accepted, true);
  assert.equal(h.compactCalls.length, 2);

  // 4. An already-existing baselineErrorStep (20997) must NOT falsely fail the retry!
  const snapRetryInFlight = await h.service.getSessionSnapshot('sess-err-clear');
  assert.equal(snapRetryInFlight.compaction.inProgress, true);
  assert.equal(snapRetryInFlight.compaction.status, 'accepted');
});

test('TC-TDD-AC-11: host-native checkpoint and intervening RUNNING steps before queued /compact must preserve pendingAutoResume and resume once /compact settles to IDLE', async () => {
  let now = 70_000_000;
  const compactCalls = [];
  const resumeCmds = [];
  let telemetry = {
    sessionId: 'sess-host-cp-race',
    status: 'CASCADE_RUN_STATUS_RUNNING',
    isSubagent: false,
    hasActiveSubagents: false,
    modelName: 'Gemini 4 Neon (High)',
    stepCount: 26473,
    usedTokens: 525_000,
    usedTokensSource: 'estimated',
    maxContextTokens: 1_000_000,
    lastCompactedStep: 25861,
    lastCompactedTrigger: 'host',
    lastCompactCommandCompletedStep: null,
    lastNonCompactUserInputStep: 25932,
    tailStepsInspected: true,
    compactionJustCompleted: false,
    hostCompactionInProgress: false,
    tokenBreakdown: [],
  };

  const svc = createStatusbarService({
    clock: () => now,
    telemetryPort: {
      listSessions: async () => [],
      getSessionTelemetry: async () => ({ ...telemetry }),
      getQuotaSummary: async () => ({ available: false, groups: [], stale: false, fetchedAt: now }),
    },
    compactionPort: {
      compactSession: async (sid) => {
        compactCalls.push(sid);
        return { accepted: true, method: 'rpc' };
      },
      sendCommand: async (sid, cmd) => {
        resumeCmds.push({ sid, cmd });
        return { accepted: true, method: 'agentapi' };
      },
    },
    settingsPort: {
      read: async () => ({
        locale: 'ko',
        autoCompact: true,
        autoCompactWhileRunning: 'resume',
        compactPrompt: '',
        defaultCustomLimit: 512_000,
        modelLimits: new Map(),
        sessions: new Map(),
        customButtons: [],
        disabledRuntimeAddonIds: [],
      }),
      update: async () => ({}),
    },
  });

  // 1. Trigger auto-compact while RUNNING -> arms compacting lock + pendingAutoResume
  const s1 = await svc.getSessionSnapshot('sess-host-cp-race');
  await flush();
  assert.equal(s1.autoCompactTriggered, true);
  assert.equal(s1.autoResumePending, true);
  assert.equal(compactCalls.length, 1);

  // 2. Host-native checkpoint (26473) finishes first while our /compact is still queued in LS
  now += 38_000;
  telemetry = {
    ...telemetry,
    status: 'CASCADE_RUN_STATUS_RUNNING',
    stepCount: 26474,
    usedTokens: 48_000,
    usedTokensSource: 'after_compaction',
    lastCompactedStep: 26473,
    lastCompactedTrigger: 'host',
    lastCompactCommandCompletedStep: null,
    compactionJustCompleted: true,
    hostCompactionInProgress: false,
  };
  const sHostDone = await svc.getSessionSnapshot('sess-host-cp-race');
  assert.equal(sHostDone.autoResumePending, true, 'Host-native checkpoint must not discard pendingAutoResume');
  assert.equal(sHostDone.autoResumeTriggered, false);

  // 3. Agent resumes its own turn after host checkpoint (+8 tool steps while RUNNING)
  now += 8_000;
  telemetry = {
    ...telemetry,
    status: 'CASCADE_RUN_STATUS_RUNNING',
    stepCount: 26482,
    usedTokens: 72_000,
    usedTokensSource: 'estimated',
    lastCompactedStep: 26473,
    lastCompactedTrigger: 'host',
    lastCompactCommandCompletedStep: null,
    compactionJustCompleted: false,
  };
  const sIntervening = await svc.getSessionSnapshot('sess-host-cp-race');
  assert.equal(
    sIntervening.autoResumePending,
    true,
    'Intervening RUNNING steps after a host-native checkpoint must NOT prematurely cancel pendingAutoResume before queued /compact runs',
  );
  assert.equal(resumeCmds.length, 0);

  // 4. Queued /compact dequeues late (even crossing past 300s from triggeredAt while actively compacting)
  now += 260_000; // total elapsed = 306s > 300s, while hostCompactionInProgress === true
  telemetry = {
    ...telemetry,
    status: 'CASCADE_RUN_STATUS_RUNNING',
    stepCount: 26484,
    hostCompactionInProgress: true,
  };
  const sCompacting = await svc.getSessionSnapshot('sess-host-cp-race');
  assert.equal(
    sCompacting.autoResumePending,
    true,
    'Active hostCompactionInProgress must keep pendingAutoResume alive past 300s window (bounded by hard cap)',
  );

  // 5. Queued /compact checkpoint (26484) completes, followed by 3 internal system steps (no user input) -> IDLE
  now += 30_000;
  telemetry = {
    ...telemetry,
    status: 'CASCADE_RUN_STATUS_IDLE',
    stepCount: 26487,
    usedTokens: 35_000,
    usedTokensSource: 'estimated',
    lastCompactedStep: 26484,
    lastCompactedTrigger: 'command',
    lastCompactCommandCompletedStep: 26484,
    lastNonCompactUserInputStep: 25932,
    compactionJustCompleted: false,
    hostCompactionInProgress: false,
  };
  const sResumed = await svc.getSessionSnapshot('sess-host-cp-race');
  await flush();
  assert.equal(
    sResumed.autoResumeTriggered,
    true,
    'Auto-resume must fire once the actual /compact checkpoint completes and lands in IDLE',
  );
  assert.equal(sResumed.autoResumePending, false);
  assert.equal(resumeCmds.length, 1);
  assert.equal(resumeCmds[0].sid, 'sess-host-cp-race');
});

test('TC-TDD-AC-12: auto-resume respects direct manual user input, hard timeout cap, empty locale fallback, late host-compaction skip, and unknown-trigger narrowed tail', async () => {
  // 1. Direct manual user input after /compact cancels auto-resume immediately even with stepCount === cp + 2
  let now = 80_000_000;
  const cmds1 = [];
  let tel1 = {
    sessionId: 'sess-manual-cancel',
    status: 'CASCADE_RUN_STATUS_RUNNING',
    isSubagent: false,
    hasActiveSubagents: false,
    modelName: 'Gemini 4 Neon (High)',
    stepCount: 100,
    usedTokens: 280_000,
    maxContextTokens: 512_000,
    lastCompactedStep: 50,
    lastCompactedTrigger: 'host',
    lastCompactCommandCompletedStep: null,
    lastNonCompactUserInputStep: 80,
    tailStepsInspected: true,
    compactionJustCompleted: false,
    hostCompactionInProgress: false,
    tokenBreakdown: [],
  };
  const svc1 = createStatusbarService({
    clock: () => now,
    telemetryPort: {
      listSessions: async () => [],
      getSessionTelemetry: async () => ({ ...tel1 }),
      getQuotaSummary: async () => ({ available: false, groups: [], stale: false, fetchedAt: now }),
    },
    compactionPort: {
      compactSession: async () => ({ accepted: true, method: 'rpc' }),
      sendCommand: async (sid, cmd) => {
        cmds1.push({ sid, cmd });
        return { accepted: true, method: 'agentapi' };
      },
    },
    settingsPort: {
      read: async () => ({
        locale: '', // Empty locale must safely fall back to LOCALE.KO without ReferenceError
        autoCompact: true,
        autoCompactWhileRunning: 'resume',
        compactPrompt: '',
        defaultCustomLimit: 200_000,
        modelLimits: new Map(),
        sessions: new Map(),
        customButtons: [],
        disabledRuntimeAddonIds: [],
      }),
      update: async () => ({}),
    },
  });

  const trig1 = await svc1.getSessionSnapshot('sess-manual-cancel');
  await flush();
  assert.equal(trig1.autoCompactTriggered, true);
  assert.equal(trig1.autoResumePending, true);

  now += 5_000;
  tel1 = {
    ...tel1,
    status: 'CASCADE_RUN_STATUS_IDLE',
    stepCount: 103,
    usedTokens: 40_000,
    lastCompactedStep: 101,
    lastCompactedTrigger: 'command',
    lastCompactCommandCompletedStep: 101,
    lastNonCompactUserInputStep: 102, // User manually typed right after checkpoint 101
    compactionJustCompleted: false,
  };
  const afterManual = await svc1.getSessionSnapshot('sess-manual-cancel');
  await flush();
  assert.equal(afterManual.autoResumeTriggered, false, 'Direct post-checkpoint manual USER_INPUT must cancel auto-resume');
  assert.equal(afterManual.autoResumePending, false);
  assert.equal(cmds1.length, 0);

  // 2. Hard outer timeout (> 600s) expires pendingAutoResume even if hostCompactionInProgress stays wedged
  now += 100_000;
  tel1 = {
    ...tel1,
    status: 'CASCADE_RUN_STATUS_RUNNING',
    stepCount: 120,
    usedTokens: 280_000,
    lastCompactedStep: 101,
    lastCompactCommandCompletedStep: 101,
    lastNonCompactUserInputStep: 102,
    hostCompactionInProgress: false,
  };
  const trig2 = await svc1.getSessionSnapshot('sess-manual-cancel');
  await flush();
  assert.equal(trig2.autoCompactTriggered, true);
  assert.equal(trig2.autoResumePending, true);

  now += 601_000;
  tel1 = { ...tel1, hostCompactionInProgress: true };
  const afterHardCap = await svc1.getSessionSnapshot('sess-manual-cancel');
  assert.equal(afterHardCap.autoResumePending, false, 'Hard 600s cap must bound wedged hostCompactionInProgress');

  // 3. Narrowed 1-step tail (lastCompactedTrigger: 'unknown') still fails open to auto-resume on IDLE
  now += 100_000;
  tel1 = {
    ...tel1,
    sessionId: 'sess-unknown-tail',
    status: 'CASCADE_RUN_STATUS_RUNNING',
    stepCount: 140,
    usedTokens: 280_000,
    lastCompactedStep: 101,
    lastCompactedTrigger: 'command',
    lastCompactCommandCompletedStep: 101,
    lastNonCompactUserInputStep: 102,
    hostCompactionInProgress: false,
  };
  const trig3 = await svc1.getSessionSnapshot('sess-unknown-tail');
  await flush();
  assert.equal(trig3.autoCompactTriggered, true);
  assert.equal(trig3.autoResumePending, true);

  now += 5_000;
  tel1 = {
    ...tel1,
    status: 'CASCADE_RUN_STATUS_IDLE',
    stepCount: 142,
    usedTokens: 32_000,
    lastCompactedStep: 141,
    lastCompactedTrigger: 'unknown',
    lastCompactCommandCompletedStep: null,
    lastNonCompactUserInputStep: null,
    compactionJustCompleted: true,
    hostCompactionInProgress: false,
  };
  const afterUnknown = await svc1.getSessionSnapshot('sess-unknown-tail');
  await flush();
  assert.equal(afterUnknown.autoResumeTriggered, true, 'Unknown trigger on narrowed tail must fail open and resume on IDLE');
  assert.equal(cmds1.length, 1);
  assert.match(cmds1[0].cmd, /자동 압축/, 'Empty settings.locale must default resume prompt to Korean');

  // 4. Late-discovered hostCompactionInProgress during AUTO requestCompaction skips cleanly without error
  let compactCalled = 0;
  let pollCalls = 0;
  const svcSkip = createStatusbarService({
    clock: () => now,
    telemetryPort: {
      listSessions: async () => [],
      getSessionTelemetry: async (_sid, opts) => {
        pollCalls += 1;
        return {
          sessionId: 'sess-late-host-cp',
          status: 'CASCADE_RUN_STATUS_RUNNING',
          isSubagent: false,
          hasActiveSubagents: false,
          modelName: 'Gemini 4 Neon (High)',
          stepCount: 200,
          usedTokens: 280_000,
          maxContextTokens: 512_000,
          lastCompactedStep: 100,
          compactionJustCompleted: false,
          hostCompactionInProgress: Boolean(opts?.includeTailSteps && pollCalls >= 2),
          tokenBreakdown: [],
        };
      },
      getQuotaSummary: async () => ({ available: false, groups: [], stale: false, fetchedAt: now }),
    },
    compactionPort: {
      compactSession: async () => {
        compactCalled += 1;
        return { accepted: true, method: 'rpc' };
      },
      sendCommand: async () => ({ accepted: true, method: 'agentapi' }),
    },
    settingsPort: {
      read: async () => ({
        locale: 'ko',
        autoCompact: true,
        autoCompactWhileRunning: 'resume',
        compactPrompt: '',
        defaultCustomLimit: 200_000,
        modelLimits: new Map(),
        sessions: new Map(),
        customButtons: [],
        disabledRuntimeAddonIds: [],
      }),
      update: async () => ({}),
    },
  });

  await svcSkip.getSessionSnapshot('sess-late-host-cp');
  await flush();
  assert.equal(compactCalled, 0, 'Late-discovered hostCompactionInProgress must skip AUTO /compact');
  const afterSkip = await svcSkip.getSessionSnapshot('sess-late-host-cp');
  assert.equal(afterSkip.compaction.lastError, null, 'Skipping AUTO /compact on active host compaction must not record an error');
  assert.equal(afterSkip.autoResumePending, false, 'Skipping AUTO /compact must clear pendingAutoResume');
});

test('TC-AUTOCOMPACT-SNAPSHOT-JUST-COMPLETED-01: getSessionSnapshot exposes compactionJustCompleted boolean accurately', veridgerCase('ANTIGRAVITY_STATUSBAR-TC-UNIT-0006', async () => {
  const h = createHarness({
    initialSettings: {
      autoCompact: true,
      defaultCustomLimit: 200_000,
    },
    initialTelemetryBySession: {
      'sess-jc': {
        sessionId: 'sess-jc',
        status: 'CASCADE_RUN_STATUS_IDLE',
        isSubagent: false,
        hasActiveSubagents: false,
        modelName: 'Gemini 4 Neon (High)',
        stepCount: 9594,
        usedTokens: 36_000,
        usedTokensSource: 'after_compaction',
        maxContextTokens: 1_000_000,
        lastCompactedStep: 9593,
        compactionJustCompleted: true,
        hostCompactionInProgress: false,
        tokenBreakdown: [],
      },
    },
  });

  const snapCompacted = await h.service.getSessionSnapshot('sess-jc');
  assert.equal(snapCompacted.compactionJustCompleted, true, 'Snapshot must expose compactionJustCompleted=true right after checkpoint');
  assert.equal(snapCompacted.autoCompactTriggered, false);
  assert.equal(h.compactCalls.length, 0);

  // Manual requestCompaction remains callable when explicitly confirmed by the user
  const manualRes = await h.service.requestCompaction('sess-jc');
  assert.equal(manualRes.accepted, true);
  assert.equal(h.compactCalls.length, 1);

  // Once a new turn occurs (compactionJustCompleted false or omitted), snapshot exposes false
  h.telemetryBySession.set('sess-jc', {
    ...h.telemetryBySession.get('sess-jc'),
    usedTokens: 55_000,
    usedTokensSource: 'estimated',
    stepCount: 9596,
    compactionJustCompleted: false,
  });
  const snapActive = await h.service.getSessionSnapshot('sess-jc');
  assert.equal(snapActive.compactionJustCompleted, false);

  h.telemetryBySession.set('sess-jc', {
    ...h.telemetryBySession.get('sess-jc'),
    compactionJustCompleted: undefined,
  });
  const snapUndefined = await h.service.getSessionSnapshot('sess-jc');
  assert.equal(snapUndefined.compactionJustCompleted, false);
}));
