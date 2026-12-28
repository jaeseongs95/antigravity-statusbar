import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import http from 'node:http';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { createAddonRegistry } from '../../src/adapters/antigravity/addon/addon-bridge.mjs';
import { createSidecarApiClient } from '../../src/adapters/antigravity/addon/api-client.mjs';
import { createBarController } from '../../src/adapters/antigravity/addon/bar-controller.mjs';
import { createBarView } from '../../src/adapters/antigravity/addon/bar-view.mjs';
import { startAddonStatusbar } from '../../src/adapters/antigravity/addon/bootstrap.mjs';
import {
  compactJsSource,
  computeRendererBundleSha256,
  renderAddonRendererBundleFiles,
  renderAddonStaticBundle,
} from '../../src/adapters/antigravity/addon/bundle-builder.mjs';
import { createInlineI18n } from '../../src/adapters/antigravity/addon/i18n.mjs';
import { createSurfaceViews } from '../../src/adapters/antigravity/addon/surface-views.mjs';
import { createLsTransport, encodeConnectFrame } from '../../src/adapters/antigravity/ls-transport.mjs';
import {
  buildActiveSubagentParentSet,
  createAntigravityTelemetryAdapter,
  mapTrajectorySummaries,
} from '../../src/adapters/antigravity/telemetry-mapper.mjs';
import { createJsonSettingsStore } from '../../src/adapters/storage/json-settings-store.mjs';
import { veridgerKind } from '@jaeseongs95/veridger-test-adapter/veridger-sdk.js';

veridgerKind('UNIT');

function flush() {
  return new Promise((resolve) => setImmediate(resolve));
}

test('TC-PERF-01 (v3.5.0): O(N) subagent parent indexing, GetAllCascadeTrajectories coalescing/TTL, and IDLE telemetry cache', async () => {
  // 1. O(N) performance & correctness across 1,000 sessions
  const largeSummaries = {};
  for (let i = 0; i < 995; i += 1) {
    largeSummaries[`sub-${i}`] = {
      summary: '',
      status: i === 500 ? 'CASCADE_RUN_STATUS_RUNNING' : 'CASCADE_RUN_STATUS_IDLE',
      stepCount: 10,
      lastModifiedTime: '2026-11-30T11:00:00Z',
      trajectoryMetadata: {
        parentConversationId: i === 500 ? 'main-hot' : 'main-cold',
        rootConversationId: i === 500 ? 'main-hot' : 'main-cold',
      },
    };
  }
  largeSummaries['main-hot'] = {
    summary: 'Hot Lead',
    status: 'CASCADE_RUN_STATUS_IDLE',
    stepCount: 100,
    lastModifiedTime: '2026-11-30T11:00:01Z',
    trajectoryMetadata: { rootConversationId: 'main-hot' },
  };
  largeSummaries['main-cold'] = {
    summary: 'Cold Lead',
    status: 'CASCADE_RUN_STATUS_IDLE',
    stepCount: 50,
    lastModifiedTime: '2026-11-30T10:59:00Z',
    trajectoryMetadata: { rootConversationId: 'main-cold' },
  };

  assert.equal(buildActiveSubagentParentSet(null).size, 0);
  const t0 = performance.now();
  const mappedList = mapTrajectorySummaries({ trajectorySummaries: largeSummaries });
  const elapsedMs = performance.now() - t0;
  assert.equal(mappedList.length, 997);
  assert.equal(mappedList.find((s) => s.sessionId === 'main-hot')?.hasActiveSubagents, true);
  assert.equal(mappedList.find((s) => s.sessionId === 'main-cold')?.hasActiveSubagents, false);
  assert.ok(elapsedMs < 500, `O(N) mapTrajectorySummaries took unexpectedly long: ${elapsedMs.toFixed(1)}ms`);

  // 2. Coalescing + TTL + IDLE telemetry cache + invalidation
  let now = 100_000;
  let trajectoriesCalls = 0;
  let streamCalls = 0;
  let metaCalls = 0;
  let stepCount = 50;
  let status = 'CASCADE_RUN_STATUS_IDLE';
  let lastMod = '2026-11-30T11:00:00Z';

  const adapter = createAntigravityTelemetryAdapter(
    {
      callUnaryRpc: async (method) => {
        if (method === 'GetAllCascadeTrajectories') {
          trajectoriesCalls += 1;
          await new Promise((r) => setTimeout(r, 15));
          return {
            trajectorySummaries: {
              'sess-idle': {
                summary: 'Idle Session',
                status,
                stepCount,
                lastModifiedTime: lastMod,
                trajectoryMetadata: { rootConversationId: 'sess-idle' },
              },
            },
          };
        }
        return {};
      },
      readFirstStreamFrame: async (_method, payload) => {
        streamCalls += 1;
        return {
          update: {
            conversationId: payload.conversationId,
            status,
            contextWindowUsage: { estimatedTokensUsed: 120_000, maxContextTokens: 512_000 },
          },
        };
      },
      getTailGeneratorMetadata: async () => {
        metaCalls += 1;
        return [];
      },
      getTailTrajectorySteps: async () => ({ stepOffset: 0, steps: [] }),
      getQuotaSummaryRaw: async () => ({ data: {}, stale: false, fetchedAt: now }),
    },
    {
      clock: () => now,
      trajectoriesCacheTtlMs: 1_200,
      idleTelemetryCacheTtlMs: 5_000,
    },
  );

  // Concurrent listSessions + getSessionTelemetry coalesce into ONE GetAllCascadeTrajectories RPC
  const [list1, list2, tel1] = await Promise.all([
    adapter.listSessions(),
    adapter.listSessions(),
    adapter.getSessionTelemetry('sess-idle'),
  ]);
  assert.equal(list1.length, 1);
  assert.equal(list2.length, 1);
  assert.equal(tel1.usedTokens, 120_000);
  assert.equal(trajectoriesCalls, 1, 'Concurrent calls must coalesce into 1 GetAllCascadeTrajectories RPC');
  assert.equal(streamCalls, 1);
  assert.equal(metaCalls, 1);

  // Within trajectoriesCacheTtlMs & idleTelemetryCacheTtlMs -> ZERO LS RPCs!
  now += 500;
  const telCached = await adapter.getSessionTelemetry('sess-idle');
  assert.equal(telCached.usedTokens, 120_000);
  assert.equal(trajectoriesCalls, 1, 'Trajectories cache must hit within TTL');
  assert.equal(streamCalls, 1, 'IDLE telemetry cache must skip StreamAgentStateUpdates');
  assert.equal(metaCalls, 1, 'IDLE telemetry cache must skip getTailGeneratorMetadata');

  // After trajectoriesCacheTtlMs expires but session is still unchanged IDLE -> 1 trajectories refresh, 0 stream/meta!
  now += 1_500;
  const telStillIdle = await adapter.getSessionTelemetry('sess-idle');
  assert.equal(telStillIdle.usedTokens, 120_000);
  assert.equal(trajectoriesCalls, 2);
  assert.equal(streamCalls, 1, 'Unchanged IDLE session must still hit IDLE telemetry cache after trajectories refresh');
  assert.equal(metaCalls, 1);

  // When stepCount advances -> immediate IDLE cache miss
  now += 1_500;
  stepCount = 51;
  lastMod = '2026-11-30T11:00:05Z';
  await adapter.getSessionTelemetry('sess-idle');
  assert.equal(trajectoriesCalls, 3);
  assert.equal(streamCalls, 2, 'Changed stepCount/lastModifiedTime must invalidate IDLE telemetry cache');
  assert.equal(metaCalls, 2);

  // includeTailSteps: true ALWAYS bypasses BOTH trajectoriesCache and idleTelemetryCache
  await adapter.getSessionTelemetry('sess-idle', { includeTailSteps: true });
  assert.equal(trajectoriesCalls, 4, 'includeTailSteps: true must bypass trajectoriesCache');
  assert.equal(streamCalls, 3, 'includeTailSteps: true must bypass idleTelemetryCache');

  // RUNNING session is never served from IDLE cache
  now += 1_500;
  status = 'CASCADE_RUN_STATUS_RUNNING';
  await adapter.getSessionTelemetry('sess-idle');
  const streamAfterRun1 = streamCalls;
  now += 100;
  await adapter.getSessionTelemetry('sess-idle');
  assert.equal(streamCalls, streamAfterRun1 + 1, 'RUNNING session must never hit IDLE telemetry cache');
});

test('TC-PERF-02 (v3.5.0): ls-transport Keep-Alive socket reuse, dispose(), and O(N) multi-chunk Connect 5B framing', async () => {
  let tcpConnections = 0;
  const bigPayload = { update: { conversationId: 'sess-chunked', blob: 'x'.repeat(180_000) } };
  const fullFrame = encodeConnectFrame(bigPayload);

  const server = http.createServer((req, res) => {
    req.resume();
    if (req.url?.endsWith('/GetAllCascadeTrajectories')) {
      res.writeHead(200, { 'content-type': 'application/json', connection: 'keep-alive' });
      res.end(JSON.stringify({ trajectorySummaries: {} }));
      return;
    }
    if (req.url?.endsWith('/StreamAgentStateUpdates')) {
      res.writeHead(200, { 'content-type': 'application/connect+json' });
      // Deliberately split the 5-byte header (2 + 3 bytes) and send 4KB chunks to test O(N) reassembly
      res.write(fullFrame.subarray(0, 2));
      res.write(fullFrame.subarray(2, 5));
      for (let off = 5; off < fullFrame.length; off += 4096) {
        res.write(fullFrame.subarray(off, Math.min(fullFrame.length, off + 4096)));
      }
      res.end();
      return;
    }
    res.writeHead(404);
    res.end();
  });
  server.on('connection', () => {
    tcpConnections += 1;
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  const transport = createLsTransport({ lsAddress: `http://127.0.0.1:${addr.port}` });
  try {
    await transport.callUnaryRpc('GetAllCascadeTrajectories', {});
    await transport.callUnaryRpc('GetAllCascadeTrajectories', {});
    await transport.callUnaryRpc('GetAllCascadeTrajectories', {});
    assert.equal(tcpConnections, 1, 'Keep-Alive agent must reuse a single loopback TCP socket for consecutive unary RPCs');

    const parsed = await transport.readFirstStreamFrame('StreamAgentStateUpdates', {
      conversationId: 'sess-chunked',
    });
    assert.equal(parsed.update.conversationId, 'sess-chunked');
    assert.equal(parsed.update.blob.length, 180_000);
  } finally {
    transport.dispose();
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(resolve));
  }
});

test('TC-PERF-03 (v3.5.0): json-settings-store stat-based read cache isolates clones and invalidates on external writes', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'statusbar-store-cache-'));
  try {
    const store = createJsonSettingsStore({ dataDir: dir });
    const defRead = await store.read();
    assert.equal(defRead.defaultCustomLimit, null);

    await store.update({ defaultCustomLimit: 200_000, locale: 'en' });
    const first = await store.read();
    assert.equal(first.defaultCustomLimit, 200_000);
    assert.equal(first.locale, 'en');

    // Mutating returned object must NOT corrupt cached state
    first.customButtons.push({ id: 'mutated', label: 'bad', command: '/bad' });
    first.sessions.set('evil', { limit: 32_000, updatedAt: 1 });
    const second = await store.read();
    assert.equal(second.customButtons.length, 0);
    assert.equal(second.sessions.size, 0);

    // External writer replacing settings.json (same byte length via atomic rename) must invalidate cache
    const externalStore = createJsonSettingsStore({ dataDir: dir });
    await externalStore.update({ defaultCustomLimit: 256_000, locale: 'ko' });
    const afterExternal = await store.read();
    assert.equal(afterExternal.defaultCustomLimit, 256_000);
    assert.equal(afterExternal.locale, 'ko');

    // Removing settings.json falls back cleanly to defaults
    await fs.unlink(store.settingsPath);
    const afterDelete = await store.read();
    assert.equal(afterDelete.defaultCustomLimit, null);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('TC-PERF-04 (v3.5.0): addon-bridge O(1) getVersion(), bar-view snapshot/quota memoization, and bar-controller overlay patch memoization', () => {
  // 1. AddonRegistry O(1) getVersion()
  const addons = createAddonRegistry({ api: { post: async () => ({}) }, onChange() {} });
  assert.equal(addons.getVersion(), 0);
  assert.equal(addons.register({ id: 'bad id!', label: 'x', onClick() {} }), false);
  assert.equal(addons.getVersion(), 0, 'Invalid register must not bump version');
  const btnHandle = addons.register({ id: 'btn1', label: 'Btn1', onClick() {} });
  assert.ok(btnHandle && typeof btnHandle.ownerToken === 'symbol');
  assert.equal(addons.getVersion(), 1);
  const handle = addons.statusbarService.registerItem({ pluginId: 'p1', id: 'i1', label: 'L1' });
  assert.equal(addons.getVersion(), 2);
  assert.equal(addons.statusbarService.updateItem('p1', 'i1', { badge: '9' }), false);
  assert.equal(addons.getVersion(), 2);
  handle.update({ badge: '9' });
  assert.equal(addons.getVersion(), 3);
  handle.dispose();
  assert.equal(addons.getVersion(), 4);
  addons.applyPersistedSettings({ customButtons: [] });
  assert.equal(addons.getVersion(), 5);
  addons.clear();
  assert.equal(addons.getVersion(), 6);

  // 2. barView renderSnapshot & renderQuota memoization (zero redundant DOM writes on unchanged inputs)
  let textWrites = 0;
  class TrackedEl {
    constructor(tag) {
      this.tagName = tag.toUpperCase();
      this.nodeType = 1;
      this.childNodes = [];
      this.style = {};
      this.attrs = {};
      this._text = '';
      this.className = '';
      this.title = '';
      this.disabled = false;
      this.parentNode = null;
    }
    get textContent() {
      return this._text;
    }
    set textContent(v) {
      textWrites += 1;
      this._text = String(v ?? '');
    }
    setAttribute(k, v) {
      this.attrs[k] = String(v);
    }
    getAttribute(k) {
      return Object.hasOwn(this.attrs, k) ? this.attrs[k] : null;
    }
    removeAttribute(k) {
      delete this.attrs[k];
    }
    appendChild(ch) {
      ch.parentNode = this;
      this.childNodes.push(ch);
      return ch;
    }
    addEventListener() {}
    remove() {}
  }
  const doc = { createElement: (t) => new TrackedEl(t) };
  const i18n = createInlineI18n('ko');
  const view = createBarView({ doc, i18n });

  const snap = {
    usedTokens: 50_000,
    effectiveLimit: 200_000,
    usagePercent: 25,
    exceededSoftLimit: false,
    cacheHitPercent: 90,
    modelName: 'Gemini 4 Neon',
    compaction: { inProgress: false, trigger: null },
  };
  view.renderSnapshot({ snap, connected: true, compacting: false, hasSession: true });
  const writesAfterFirstSnap = textWrites;
  view.renderSnapshot({ snap, connected: true, compacting: false, hasSession: true });
  assert.equal(textWrites, writesAfterFirstSnap, 'Identical renderSnapshot must perform ZERO DOM text writes');

  // setReconnecting clears memo key so next identical snapshot repaints cleanly
  view.setReconnecting();
  const writesAfterReconnect = textWrites;
  view.renderSnapshot({ snap, connected: true, compacting: false, hasSession: true });
  assert.ok(textWrites > writesAfterReconnect, 'Snapshot after setReconnecting must repaint');

  const quota = {
    available: true,
    stale: false,
    groups: [
      {
        label: 'Gemini',
        buckets: [
          { window: '5h', remainingPercent: 80, resetTime: '2026-11-30T15:00:00Z' },
          { window: 'weekly', remainingPercent: 70, resetTime: '2026-12-07T00:00:00Z' },
        ],
      },
    ],
  };
  view.renderQuota(quota, 'Gemini 4 Neon');
  const writesAfterFirstQuota = textWrites;
  view.renderQuota(quota, 'Gemini 4 Neon');
  assert.equal(textWrites, writesAfterFirstQuota, 'Identical renderQuota must perform ZERO DOM text writes');

  i18n.setLocale('en');
  view.renderQuota(quota, 'Gemini 4 Neon');
  assert.ok(textWrites > writesAfterFirstQuota, 'Locale change must invalidate quota memo key');

  // 3. barController overlay patch memoization
  let popupUpdates = 0;
  let modalUpdates = 0;
  let settingsUpdates = 0;
  const hostPort = {
    surface: 'desktop',
    pluginId: 'antigravity-statusbar',
    openPopup() {
      return { bodyEl: doc.createElement('div'), setTitle() {}, close() {} };
    },
    openModal() {
      return { bodyEl: doc.createElement('div'), setTitle() {}, close() {} };
    },
    registerSettingsPage(spec) {
      const bodyEl = doc.createElement('div');
      return {
        open() {
          if (typeof spec.render === 'function') spec.render(bodyEl, { bodyEl, close() {} });
          return { bodyEl, close() {} };
        },
        dispose() {},
      };
    },
  };
  const realSurfaceViews = createSurfaceViews({ doc, i18n });
  const countingSurfaceViews = {
    mountQuickPopover(el, opts) {
      const v = realSurfaceViews.mountQuickPopover(el, opts);
      return {
        ...v,
        update(data) {
          popupUpdates += 1;
          return v.update(data);
        },
      };
    },
    mountSettingsCanvas(el, opts) {
      const v = realSurfaceViews.mountSettingsCanvas(el, opts);
      return {
        ...v,
        update(data) {
          if (opts?.mode === 'global-only') modalUpdates += 1;
          else settingsUpdates += 1;
          return v.update(data);
        },
      };
    },
  };
  const sharedState = {
    autoCompactEnabled: true,
    autoCompactWhileRunning: 'resume',
    defaultCustomLimit: 200_000,
    modelLimits: [],
    sessionLimits: new Map(),
    quotaState: quota,
    fallbackSessionId: 's1',
  };
  const ctrl = createBarController({
    api: { isConnected: () => true, isConfigured: () => true, abortAll() {}, post: async () => ({}) },
    i18n,
    addons,
    barView: view,
    surfaceViews: countingSurfaceViews,
    hostPort,
    sharedState,
  });
  try {
    ctrl.openContextPopup();
    assert.equal(popupUpdates, 1);
    ctrl.render();
    assert.equal(popupUpdates, 1, 'Unchanged context popup must skip redundant view.update()');

    ctrl.openGlobalLimits();
    assert.equal(modalUpdates, 1);
    ctrl.render();
    assert.equal(modalUpdates, 1, 'Unchanged global modal must skip redundant view.update()');

    ctrl.openSettings();
    assert.equal(settingsUpdates, 1);
    ctrl.render();
    assert.equal(settingsUpdates, 1, 'Unchanged settings page must skip redundant view.update()');
  } finally {
    ctrl.destroy();
  }
});

test('TC-PERF-05 (v3.5.0): bootstrap skips sync remount on text mutations, throttles /api/sessions with explicit DOM cascadeId, and pauses hidden polling', async () => {
  let observerCb = null;
  class MockMO {
    constructor(cb) {
      observerCb = cb;
    }
    observe() {}
    disconnect() {}
  }

  class MiniEl {
    constructor(tag, doc) {
      this.tagName = tag.toUpperCase();
      this.nodeType = 1;
      this.ownerDocument = doc;
      this.childNodes = [];
      this.parentNode = null;
      this.parentElement = null;
      this.attrs = {};
      this.style = {};
      this.offsetParent = {};
      this.isConnected = true;
      this.className = '';
      this.textContent = '';
    }
    setAttribute(k, v) {
      this.attrs[k] = String(v);
    }
    getAttribute(k) {
      return Object.hasOwn(this.attrs, k) ? this.attrs[k] : null;
    }
    removeAttribute(k) {
      delete this.attrs[k];
    }
    appendChild(ch) {
      ch.parentNode = this;
      ch.parentElement = this;
      this.childNodes.push(ch);
      return ch;
    }
    contains(node) {
      if (node === this) return true;
      return this.childNodes.some((c) => typeof c.contains === 'function' && c.contains(node));
    }
    querySelectorAll(sel) {
      const out = [];
      const walk = (n) => {
        for (const ch of n.childNodes) {
          if (sel === '[data-testid="agent-input-box"]' && ch.getAttribute('data-testid') === 'agent-input-box') {
            out.push(ch);
          }
          walk(ch);
        }
      };
      walk(this);
      return out;
    }
    querySelector(sel) {
      if (sel.includes('agent-input-box') || sel.includes('data-cascade-id')) {
        let found = null;
        const walk = (n) => {
          for (const ch of n.childNodes) {
            if (found) return;
            if (ch.getAttribute('data-testid') === 'agent-input-box' || ch.getAttribute('data-cascade-id')) {
              found = ch;
              return;
            }
            walk(ch);
          }
        };
        walk(this);
        return found;
      }
      return null;
    }
    addEventListener() {}
    removeEventListener() {}
    remove() {}
  }

  const doc = {
    hidden: false,
    listeners: new Map(),
    createElement(tag) {
      return new MiniEl(tag, doc);
    },
    addEventListener(type, fn) {
      this.listeners.set(type, fn);
    },
    removeEventListener(type) {
      this.listeners.delete(type);
    },
    contains(n) {
      return this.body.contains(n);
    },
    querySelectorAll(sel) {
      return this.body.querySelectorAll(sel);
    },
  };
  doc.body = new MiniEl('body', doc);
  const view = new MiniEl('div', doc);
  view.setAttribute('data-testid', 'conversation-view');
  view.setAttribute('data-cascade-id', 'sess-explicit-1');
  const box = new MiniEl('div', doc);
  box.setAttribute('data-testid', 'agent-input-box');
  view.appendChild(box);
  const slotEl = new MiniEl('div', doc);
  slotEl.setAttribute('data-addon-host-owner', 'antigravity-statusbar');
  view.appendChild(slotEl);
  doc.body.appendChild(view);

  let mountCalls = 0;
  const apiCalls = [];
  const api = createSidecarApiClient({
    baseUrl: 'http://127.0.0.1:43210',
    token: 'perf-bootstrap-test-token-32-chars',
    netFetchImpl: async (url) => {
      const pathname = new URL(url).pathname;
      apiCalls.push(pathname);
      if (pathname === '/api/sessions') {
        return { ok: true, status: 200, bodyText: JSON.stringify({ sessions: [{ sessionId: 'sess-explicit-1', isSubagent: false }] }) };
      }
      if (pathname === '/api/settings/get') {
        return { ok: true, status: 200, bodyText: JSON.stringify({ locale: 'ko', autoCompact: true }) };
      }
      if (pathname === '/api/quota') {
        return { ok: true, status: 200, bodyText: JSON.stringify({ available: false, groups: [] }) };
      }
      return {
        ok: true,
        status: 200,
        bodyText: JSON.stringify({
          sessionId: 'sess-explicit-1',
          usedTokens: 40_000,
          effectiveLimit: 200_000,
          usagePercent: 20,
          compaction: { inProgress: false },
        }),
      };
    },
  });

  const hostPort = {
    surface: 'desktop',
    pluginId: 'antigravity-statusbar',
    slotId: 'antigravity-statusbar.root',
    capabilities: { hasLocalLoopback: true },
    injectStyle() {},
    removeStyle() {},
    mountSlot() {
      mountCalls += 1;
      return slotEl;
    },
    unmountSlot() {},
    onDispose() {},
    openPopup: () => ({ update() {}, close() {} }),
    openModal: () => ({ update() {}, close() {} }),
    registerSettingsPage: () => ({ open() {}, update() {}, dispose() {} }),
  };

  const i18n = createInlineI18n('ko');
  const addons = createAddonRegistry({ api, onChange() {} });
  const rt = startAddonStatusbar({
    hostPort,
    api,
    i18n,
    addons,
    createBarViewFn: createBarView,
    createSurfaceViewsFn: createSurfaceViews,
    createBarControllerFn: createBarController,
    doc,
    win: { MutationObserver: MockMO, addEventListener() {}, removeEventListener() {} },
    cssText: '',
    pollConfig: {
      normalPollMs: 25,
      burstPollMs: 15,
      hiddenPollMs: 25,
      sessionsFallbackPollMs: 60_000,
      quotaPollMs: 60_000,
      domDebounceMs: 15,
    },
  });

  try {
    await flush();
    await new Promise((r) => setTimeout(r, 70));

    // 1. Explicit DOM data-cascade-id -> /api/sessions called ONLY ONCE on boot, NOT on repeated 25ms polls!
    const sessionsCount = apiCalls.filter((p) => p === '/api/sessions').length;
    const snapshotsCount = apiCalls.filter((p) => p === '/api/snapshot').length;
    assert.equal(sessionsCount, 1, 'Explicit DOM data-cascade-id must throttle /api/sessions to initial + slow fallback');
    assert.ok(snapshotsCount >= 2, `Expected repeated snapshot polls, got ${snapshotsCount}`);

    // 2. Non-structural text/chat mutation does NOT call mountSlot synchronously!
    const mountsBeforeTextMut = mountCalls;
    const chatMsg = new MiniEl('p', doc);
    chatMsg.textContent = 'streaming token chunk';
    observerCb([{ type: 'childList', target: view, addedNodes: [chatMsg], removedNodes: [] }]);
    assert.equal(mountCalls, mountsBeforeTextMut, 'Non-structural chat DOM mutation must NOT trigger sync mountSlot');

    // Structural box addition DOES remount immediately
    const newBox = new MiniEl('div', doc);
    newBox.setAttribute('data-testid', 'agent-input-box');
    observerCb([{ type: 'childList', target: view, addedNodes: [newBox], removedNodes: [] }]);
    assert.equal(mountCalls, mountsBeforeTextMut + 1, 'Structural agent-input-box mutation must remount immediately');

    // 3. When doc.hidden === true, scheduled snapshot polls pause cleanly
    doc.hidden = true;
    await new Promise((r) => setTimeout(r, 40));
    const snapsWhileHiddenStart = apiCalls.filter((p) => p === '/api/snapshot').length;
    await new Promise((r) => setTimeout(r, 80));
    const snapsWhileHiddenEnd = apiCalls.filter((p) => p === '/api/snapshot').length;
    assert.equal(snapsWhileHiddenEnd, snapsWhileHiddenStart, 'Hidden document must pause UI snapshot polls');
  } finally {
    rt.dispose();
  }
});

test('TC-PERF-06 (v3.5.0): compactJsSource preserves strings, backslashes, multiline templates, and regexes while shrinking static bundle', () => {
  const sample = [
    '// leading line comment',
    'const url = "http://127.0.0.1:43210/*keep*/";',
    "const slash = 'a\\\\'; // trailing escaped backslash",
    'const re1 = /foo\\/bar\\/[a/b]+/gi;',
    'const div = a / b / c;',
    'function f(x) {',
    '  /* block comment */',
    '  const tpl = `line1',
    '    indented // keep inside template',
    '    ${/* strip inside expr */ x + 1}`;',
    '  return /^ok\\//.test(tpl);',
    '}',
  ].join('\n');

  const compacted = compactJsSource(sample);
  assert.equal(compacted.includes('leading line comment'), false);
  assert.equal(compacted.includes('block comment'), false);
  assert.equal(compacted.includes('strip inside expr'), false);
  assert.ok(compacted.includes('"http://127.0.0.1:43210/*keep*/"'));
  assert.ok(compacted.includes("'a\\\\'"));
  assert.ok(compacted.includes('/foo\\/bar\\/[a/b]+/gi'));
  assert.ok(compacted.includes('a / b / c'));
  assert.ok(compacted.includes('    indented // keep inside template'), 'Multiline template indentation & // text must be preserved verbatim');
  assert.ok(compacted.includes('return /^ok\\//.test(tpl);'));

  const checkTmpDir = fsSync.mkdtempSync(path.join(os.tmpdir(), 'agy-perf-syntax-'));
  const req = createRequire(import.meta.url);
  let checkIdx = 0;
  const assertValidJsSyntax = (source, label) => {
    const tmpFile = path.join(checkTmpDir, `chk-${checkIdx++}.js`);
    fsSync.writeFileSync(tmpFile, source, 'utf8');
    assert.doesNotThrow(() => execFileSync(process.execPath, ['--check', tmpFile], { stdio: 'pipe' }), label);
  };
  try {
    // Compiles with zero syntax errors
    assertValidJsSyntax(compacted, 'Expected valid JS syntax for compacted sample');

    // Verify O(N) operator-spacing, trailing-space trimming, and literal-followed-by-division safety
    const opCompacted = compactJsSource('function ops(a, b) { return a + +b - -a + (a - b); }   \t\nconst q = "8" / 2;\nconst lead = +1;');
    assertValidJsSyntax(opCompacted, 'Expected valid JS syntax for operator-compacted sample');
    assert.equal(opCompacted.includes('++'), false, '+ + must never collapse into ++');
    assert.equal(opCompacted.includes('--'), false, '- - must never collapse into --');
    assert.equal(opCompacted.includes('   \t\n'), false, 'Trailing horizontal whitespace before newline must be stripped');
    const opCjs = path.join(checkTmpDir, 'op-eval.cjs');
    fsSync.writeFileSync(opCjs, `'use strict';\n${opCompacted}\nmodule.exports = ops(10, 3) + q + lead;\n`, 'utf8');
    try {
      assert.equal(req(opCjs), 35);
    } finally {
      delete req.cache[req.resolve(opCjs)];
    }
    assert.equal(compactJsSource(' +x '), '+x');
    assert.equal(compactJsSource('a + '), 'a+');

    // Modular v4 bundle builds deterministically in O(N) (<500ms) and stays well below Extenra v6.0.0 limits
    // (<= 256 files, <= 512 KiB per file, <= 8 MiB total; assert < 1 MiB regression headroom).
    const buildStartMs = performance.now();
    const bundleFiles = renderAddonRendererBundleFiles();
    const buildElapsedMs = performance.now() - buildStartMs;
    const bundleSha = computeRendererBundleSha256(bundleFiles);
    assert.match(bundleSha, /^[a-f0-9]{64}$/);
    assert.ok(bundleFiles.size >= 10 && bundleFiles.size <= 256, `Expected modular file count within Extenra v6 cap, got ${bundleFiles.size}`);
    let totalBytes = 0;
    for (const [relKey, content] of bundleFiles.entries()) {
      const fileBytes = Buffer.byteLength(content, 'utf8');
      totalBytes += fileBytes;
      assert.ok(fileBytes < 512 * 1024, `Expected ${relKey} < 512 KiB Extenra per-file limit, got ${fileBytes}`);
      if (relKey.endsWith('.js')) {
        assertValidJsSyntax(content, `Expected valid JS syntax in ${relKey}`);
      } else if (relKey.endsWith('.json')) {
        assert.doesNotThrow(() => JSON.parse(content), `Expected valid JSON in ${relKey}`);
      }
    }
    assert.ok(totalBytes < 1024 * 1024, `Expected modular v4 bundle total < 1 MiB (8 MiB Extenra cap), got ${totalBytes}`);
    assert.ok(buildElapsedMs < 500, `Expected O(N) modular bundle build < 500ms, got ${buildElapsedMs.toFixed(1)}ms`);

    // Legacy single-file helper still compiles cleanly and compacts relative to raw source
    const legacyBundle = renderAddonStaticBundle();
    assertValidJsSyntax(legacyBundle, 'Expected valid JS syntax in legacy static bundle');
    assert.ok(Buffer.byteLength(legacyBundle, 'utf8') < 1024 * 1024);
  } finally {
    fsSync.rmSync(checkTmpDir, { recursive: true, force: true });
  }
});
