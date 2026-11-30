import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { createAddonRegistry } from '../../src/adapters/antigravity/addon/addon-bridge.mjs';
import { createBarController } from '../../src/adapters/antigravity/addon/bar-controller.mjs';
import { createBarView } from '../../src/adapters/antigravity/addon/bar-view.mjs';
import { startStandbyStatusbar } from '../../src/adapters/antigravity/addon/bootstrap.mjs';
import { createInlineI18n } from '../../src/adapters/antigravity/addon/i18n.mjs';
import {
  resolveConfinedRendererTarget,
  resolveConfinedSettingsBridgeTarget,
} from '../../src/adapters/antigravity/addon/runtime-publisher.mjs';
import { createDeclarativeUiSchemas } from '../../src/adapters/antigravity/addon/ui-schemas.mjs';
import { createAntigravityCompactionAdapter } from '../../src/adapters/antigravity/compaction-adapter.mjs';
import { createAntigravityTelemetryAdapter } from '../../src/adapters/antigravity/telemetry-mapper.mjs';
import { validateSessionId } from '../../src/core/model/context-policy.mjs';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

function createTinyElement(tagName) {
  const listeners = new Map();
  const attrs = new Map();
  const el = {
    tagName: String(tagName || 'div').toUpperCase(),
    className: '',
    textContent: '',
    title: '',
    type: '',
    disabled: false,
    style: {},
    childNodes: [],
    parentNode: null,
    get firstChild() {
      return this.childNodes[0] || null;
    },
    appendChild(child) {
      child.parentNode = this;
      this.childNodes.push(child);
      return child;
    },
    removeChild(child) {
      const idx = this.childNodes.indexOf(child);
      if (idx >= 0) {
        this.childNodes.splice(idx, 1);
        child.parentNode = null;
      }
      return child;
    },
    setAttribute(k, v) {
      attrs.set(k, String(v));
    },
    getAttribute(k) {
      return attrs.has(k) ? attrs.get(k) : null;
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      const list = listeners.get(type);
      if (!list) return;
      const idx = list.indexOf(fn);
      if (idx >= 0) list.splice(idx, 1);
    },
    getBoundingClientRect() {
      return { top: 10, right: 110, bottom: 34, left: 10, width: 100, height: 24 };
    },
    click(ev) {
      const list = listeners.get('click') || [];
      for (const fn of list) fn(ev);
    },
  };
  return el;
}

function createTinyDoc() {
  return {
    createElement(tag) {
      return createTinyElement(tag);
    },
  };
}

test('TC-SEC-01 (I-0045): delegated onClick exposes frozen anchorRect only (no raw anchorEl) and all Sidecar/UI clicks block ev.isTrusted === false', async () => {
  const doc = createTinyDoc();
  const i18n = createInlineI18n('en');
  const barView = createBarView({ doc, i18n });

  let delegatedPayload = null;
  barView.renderDelegatedItems({
    rightItems: [
      {
        pluginId: 'peer-a',
        id: 'btn1',
        label: 'Peer',
        onClick(payload) {
          delegatedPayload = payload;
        },
      },
    ],
  });
  const peerBtn = barView.rightDelegatedContainer.childNodes[0];
  peerBtn.click({ isTrusted: false, shiftKey: true });
  assert.equal(delegatedPayload, null, 'Untrusted delegated click must be ignored');
  peerBtn.click({ isTrusted: true, shiftKey: true });
  assert.ok(delegatedPayload);
  assert.equal(delegatedPayload.shiftKey, true);
  assert.equal(delegatedPayload.anchorEl, undefined, 'Raw Shadow DOM anchorEl must never be exposed');
  assert.equal(Object.isFrozen(delegatedPayload), true);
  assert.equal(Object.isFrozen(delegatedPayload.anchorRect), true);
  assert.deepEqual(delegatedPayload.anchorRect, {
    top: 10,
    right: 110,
    bottom: 34,
    left: 10,
    width: 100,
    height: 24,
  });

  // Persisted & runtime custom buttons reject untrusted clicks
  let persistedHits = 0;
  let runtimeHits = 0;
  barView.renderAddonButtons({
    persistedButtons: [{ id: 'p1', label: 'P1', command: '/test', enabled: true }],
    runtimeButtons: [{ id: 'r1', label: 'R1', title: 'Run' }],
    onPersistedClick() {
      persistedHits += 1;
    },
    onRuntimeClick() {
      runtimeHits += 1;
    },
  });
  const [pBtn, rBtn] = barView.barEl.childNodes[1].childNodes[2].childNodes;
  pBtn.click({ isTrusted: false });
  rBtn.click({ isTrusted: false });
  assert.equal(persistedHits, 0);
  assert.equal(runtimeHits, 0);
  pBtn.click({ isTrusted: true });
  rBtn.click({ isTrusted: true });
  assert.equal(persistedHits, 1);
  assert.equal(runtimeHits, 1);

  // Bar controller buttons (compactBtn, ctxBtn, settingsBtn) reject untrusted clicks
  const apiCalls = [];
  let openedSettings = 0;
  let openedPopup = 0;
  const addons = createAddonRegistry({
    api: { async post() { return {}; } },
    onChange() {},
  });
  const controller = createBarController({
    hostPort: {
      surface: 'desktop',
      openPopup() {
        openedPopup += 1;
        return { update() {}, close() {} };
      },
      openModal() {
        return { update() {}, close() {} };
      },
      registerSettingsPage() {
        return {
          open() {
            openedSettings += 1;
            return { update() {}, close() {} };
          },
          update() {},
          close() {},
          dispose() {},
        };
      },
      showToast() {},
    },
    barView,
    uiSchemas: createDeclarativeUiSchemas({ i18n }),
    api: {
      isConnected: () => true,
      getBaseUrl: () => 'http://127.0.0.1:43210',
      async post(pathname, body) {
        apiCalls.push({ pathname, body });
        return { ok: true };
      },
    },
    i18n,
    addons,
    sharedState: {
      defaultCustomLimit: null,
      modelLimits: {},
      autoCompactEnabled: false,
      autoCompactWhileRunning: 'resume',
      quotaState: null,
      sessions: [],
      sessionLimits: new Map(),
      fallbackSessionId: 'sess-sec-1',
    },
  });
  controller.setTargetView({
    getAttribute(k) {
      return k === 'data-cascade-id' ? 'sess-sec-1' : null;
    },
  });
  await new Promise((r) => setTimeout(r, 20));
  apiCalls.length = 0;

  barView.compactBtn.click({ isTrusted: false });
  barView.ctxBtn.click({ isTrusted: false });
  barView.settingsBtn.click({ isTrusted: false });
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(apiCalls.length, 0, 'Untrusted compactBtn.click() must NOT trigger /api/compact');
  assert.equal(openedPopup, 0, 'Untrusted ctxBtn.click() must NOT open popup');
  assert.equal(openedSettings, 0, 'Untrusted settingsBtn.click() must NOT open settings');

  barView.ctxBtn.click({ isTrusted: true });
  barView.settingsBtn.click({ isTrusted: true });
  barView.compactBtn.click({ isTrusted: true });
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(openedPopup, 1);
  assert.equal(openedSettings, 1);
  assert.equal(apiCalls.filter((c) => c.pathname === '/api/compact').length, 1);
  controller.destroy();

  // Standby reload button rejects untrusted clicks
  let reloads = 0;
  const slotEl = createTinyElement('div');
  const standby = startStandbyStatusbar({
    hostPort: {
      surface: 'desktop',
      mountSlot() { return slotEl; },
      unmountSlot() {},
      injectStyle() {},
      removeStyle() {},
      onDispose() {},
    },
    i18n,
    doc: {
      ...doc,
      body: createTinyElement('body'),
      querySelectorAll: () => [{ parentNode: createTinyElement('div'), offsetParent: {} }],
    },
    win: { location: { reload() { reloads += 1; } } },
    cssText: '',
  });
  const standbyReloadBtn = slotEl.childNodes[0].childNodes[1].childNodes[0];
  standbyReloadBtn.click({ isTrusted: false });
  assert.equal(reloads, 0);
  standbyReloadBtn.click({ isTrusted: true });
  assert.equal(reloads, 1);
  standby.dispose();
});

test('TC-SEC-02 (I-0045): publicApi removes setEnabled, enforces regex/caps/ownership on runtime & delegated host.statusbar items', () => {
  const reg = createAddonRegistry({
    api: { async post() { return {}; } },
    onChange() {},
  });

  // 1. publicApi must NOT expose setEnabled
  assert.equal('setEnabled' in reg.publicApi, false);
  assert.equal(typeof reg.setEnabled, 'function', 'Internal controller retains sealed setEnabled');

  // 2. Runtime buttons: ownership token & cap (24)
  const h1 = reg.publicApi.register({ id: 'btn-1', label: 'B1', onClick() {} });
  assert.ok(h1 && typeof h1.ownerToken === 'symbol');
  assert.equal(reg.publicApi.register({ id: 'btn-1', label: 'Hijack', onClick() {} }), false);
  assert.equal(reg.publicApi.register({ id: 'a:b', label: 'Colon', onClick() {} }), false);
  assert.equal(reg.publicApi.register({ id: '__proto__', label: 'Proto', onClick() {} }), false);
  assert.equal(reg.publicApi.unregister('btn-1'), false);
  assert.equal(reg.publicApi.unregister('btn-1', Symbol('fake')), false);
  assert.ok(reg.publicApi.register({ id: 'btn-1', label: 'B1-v2', ownerToken: h1.ownerToken, onClick() {} }));
  assert.equal(reg.publicApi.unregister('btn-1', h1.ownerToken), true);

  const rtHandles = [];
  for (let i = 0; i < 24; i += 1) {
    const h = reg.publicApi.register({ id: `rt-${i}`, label: `R${i}`, onClick() {} });
    assert.ok(h, `Expected runtime registration ${i} to succeed`);
    rtHandles.push(h);
  }
  assert.equal(reg.publicApi.register({ id: 'rt-overflow', label: 'Overflow', onClick() {} }), false);
  for (const h of rtHandles) h.dispose();

  // 3. Delegated host.statusbar items: strict regex (forbids ':'), ownership, per-plugin cap (8), total cap (32)
  assert.throws(() => reg.statusbarService.registerItem({ pluginId: 'a:b', id: 'c', label: 'X' }), /ERR_INVALID_STATUS_ITEM_ID/);
  assert.throws(() => reg.statusbarService.registerItem({ pluginId: 'a', id: 'b:c', label: 'X' }), /ERR_INVALID_STATUS_ITEM_ID/);
  assert.throws(() => reg.statusbarService.registerItem({ pluginId: '__proto__', id: 'x', label: 'X' }), /ERR_INVALID_STATUS_ITEM_ID/);

  const d1 = reg.statusbarService.registerItem({ pluginId: 'peer-a', id: 'mode', label: 'Mode A' });
  assert.throws(
    () => reg.statusbarService.registerItem({ pluginId: 'peer-a', id: 'mode', label: 'Spoofed' }),
    /ERR_STATUS_ITEM_OWNERSHIP_DENIED/,
  );
  assert.equal(reg.statusbarService.removeItem('peer-a', 'mode'), false);
  assert.equal(reg.statusbarService.removeItem('peer-a', 'mode', Symbol('wrong')), false);
  assert.equal(reg.statusbarService.updateItem('peer-a', 'mode', { label: 'Bad' }, Symbol('wrong')), false);
  assert.equal(d1.update({ label: 'Mode A+' }), true);
  assert.equal(reg.getSortedDelegatedItems().right[0].label, 'Mode A+');

  // Per-plugin cap (8)
  const peerAHandles = [d1];
  for (let i = 1; i < 8; i += 1) {
    peerAHandles.push(reg.statusbarService.registerItem({ pluginId: 'peer-a', id: `i-${i}`, label: `I${i}` }));
  }
  assert.throws(
    () => reg.statusbarService.registerItem({ pluginId: 'peer-a', id: 'i-8', label: 'Cap' }),
    /ERR_STATUS_ITEM_LIMIT_EXCEEDED/,
  );

  // Total cap (32 across 4 plugins x 8)
  const extraHandles = [];
  for (const pid of ['peer-b', 'peer-c', 'peer-d']) {
    for (let i = 0; i < 8; i += 1) {
      extraHandles.push(reg.statusbarService.registerItem({ pluginId: pid, id: `i-${i}`, label: `${pid}-${i}` }));
    }
  }
  assert.throws(
    () => reg.statusbarService.registerItem({ pluginId: 'peer-e', id: 'i-0', label: 'TotalCap' }),
    /ERR_STATUS_ITEM_LIMIT_EXCEEDED/,
  );
  for (const h of [...peerAHandles, ...extraHandles]) h.dispose();
  assert.equal(reg.getSortedDelegatedItems().right.length, 0);
});

test('TC-SEC-03 (I-0045 / CWE-88): leading-dash sessionId rejected and leading-dash commandText forced to structured RPC (never spawned)', async () => {
  assert.throws(() => validateSessionId('-flag'), /Session ID format is invalid/);
  assert.throws(() => validateSessionId('--help'), /Session ID format is invalid/);
  assert.throws(() => validateSessionId('.leading-dot'), /Session ID format is invalid/);
  assert.equal(validateSessionId('sess-ok_1:2.3'), 'sess-ok_1:2.3');

  const rpcCalls = [];
  let spawnCalls = 0;
  const adapter = createAntigravityCompactionAdapter({
    lsTransport: {
      async callUnaryRpc(method, payload) {
        rpcCalls.push({ method, payload });
        if (payload.cascadeId === '--bad-sid') throw new Error('rpc down');
        return {};
      },
    },
    agentApiExePath: process.execPath,
    spawnFn() {
      spawnCalls += 1;
      throw new Error('spawnFn must NOT be called for leading-dash arguments');
    },
  });

  // Leading-dash commandText must bypass agentapi CLI and go straight to structured RPC
  const res1 = await adapter.sendCommand('sess-1', '--delete-all');
  assert.equal(res1.accepted, true);
  assert.equal(res1.method, 'rpc');
  assert.equal(spawnCalls, 0);
  assert.equal(rpcCalls[0].method, 'SendUserCascadeMessage');
  assert.deepEqual(rpcCalls[0].payload, { cascadeId: 'sess-1', items: [{ text: '--delete-all' }] });

  // Leading-dash sessionId must NEVER reach spawnFn even on compactSession RPC failure
  const res2 = await adapter.compactSession('--bad-sid');
  assert.equal(res2.accepted, false);
  assert.equal(spawnCalls, 0);
  assert.match(res2.reason, /Rejected unsafe leading-dash CLI argument/);

  await adapter.dispose();
});

test('TC-SEC-04 (I-0045): telemetry-mapper ignores inherited prototype properties on trajectorySummaries', async () => {
  const adapter = createAntigravityTelemetryAdapter(
    {
      async callUnaryRpc() {
        return { trajectorySummaries: {} };
      },
      async readFirstStreamFrame() {
        throw new Error('stream failed');
      },
      async getTailGeneratorMetadata() {
        return [];
      },
    },
    { trajectoriesCacheTtlMs: 1_000, idleTelemetryCacheTtlMs: 5_000 },
  );

  // 'toString' and 'constructor' exist on Object.prototype but must NOT be treated as trajectorySummary
  await assert.rejects(() => adapter.getSessionTelemetry('toString'), /stream failed/);
  await assert.rejects(() => adapter.getSessionTelemetry('constructor'), /stream failed/);
});

test('TC-SEC-05 (I-0045): runtime-publisher rejects broken/dangling symlinks with ERR_SYMLINK_FORBIDDEN', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'agy-sec05-'));
  try {
    const danglingSettingsLink = path.join(tmpDir, 'antigravity-statusbar-runtime.json');
    const missingTarget = path.join(tmpDir, 'does-not-exist.json');
    const runtimeDir = path.join(tmpDir, 'runtime');
    await fs.mkdir(runtimeDir, { recursive: true });
    const danglingRendererLink = path.join(runtimeDir, 'statusbar-renderer.js');

    let symlinkSupported = true;
    try {
      await fs.symlink(missingTarget, danglingSettingsLink);
      await fs.symlink(missingTarget, danglingRendererLink);
    } catch (err) {
      if (err && (err.code === 'EPERM' || err.code === 'EACCES')) {
        symlinkSupported = false;
      } else {
        throw err;
      }
    }

    if (symlinkSupported) {
      assert.throws(
        () => resolveConfinedSettingsBridgeTarget(tmpDir, 'antigravity-statusbar-runtime.json'),
        /ERR_SYMLINK_FORBIDDEN/,
      );
      assert.throws(
        () => resolveConfinedRendererTarget(tmpDir, 'runtime/statusbar-renderer.js'),
        /ERR_SYMLINK_FORBIDDEN/,
      );
    }
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test('TC-SEC-06 (I-0045): .github/workflows/ci.yml declares least-privilege permissions and pins external refs to 40-char commit SHAs', async () => {
  const yml = await fs.readFile(path.join(REPO_ROOT, '.github', 'workflows', 'ci.yml'), 'utf8');
  assert.match(yml, /^permissions:\r?\n\s+contents:\s+read/m);
  const usesMatches = [...yml.matchAll(/uses:\s+([^\s#]+)/g)].map((m) => m[1]);
  assert.ok(usesMatches.length >= 3, 'Expected at least 3 GitHub Actions uses directives');
  for (const ref of usesMatches) {
    assert.match(ref, /@[a-f0-9]{40}$/, `Action ${ref} must be pinned to a 40-char commit SHA`);
  }
  const extenraRefMatch = yml.match(/repository:\s+jaeseongs95\/extenra\r?\n\s+ref:\s+([^\s#]+)/);
  assert.ok(extenraRefMatch, 'Expected jaeseongs95/extenra checkout step');
  assert.match(extenraRefMatch[1], /^[a-f0-9]{40}$/, 'jaeseongs95/extenra ref must be pinned to a 40-char commit SHA');
});
