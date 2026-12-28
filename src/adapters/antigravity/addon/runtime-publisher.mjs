import { FS_ERROR_CODE } from '../../../core/model/enums.mjs';
import { COMMON_ERROR_CODE, SETTINGS_BRIDGE_MODE } from './enums.mjs';
/**
 * Confined atomic publishers implementing `RendererPublisherPort` (SRP / DIP / LSP).
 *
 * v6.0.0 (`AddonManifest.v4`, `trustLevel: "trusted"`, `settingsBridge.rejectSecrets: true` default-deny):
 * - `createSettingsBridgePublisher` publishes secret-free Desktop Sidecar runtime discovery metadata
 *   (`{ schemaVersion, mode, baseUrl, instanceId, updatedAt }`) strictly inside host-owned
 *   `HOST_DATA_DIR/<fileName>` (default `antigravity-statusbar-runtime.json`) so the signed
 *   modular `runtime/renderer/` bundle stays 100% static and immutable (Merkle SHA-256 pinned) with ZERO plaintext tokens.
 * - Rejects all 14 Extenra v6.0.0 reserved host filenames, path traversal, separators, null bytes, and symlinks.
 * - Uses zero-dependency atomic writes (`0o600`) and resets back to `mode: "standby"` on
 *   `teardown()` / `teardownSync()` using non-secret `instanceId` ownership checks.
 *
 * Legacy `createAddonRuntimePublisher` is retained for unit/backward compatibility.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

import {
  acquireDirLock,
  writeFileAtomic,
  writeFileAtomicSync,
} from '../../storage/fs-atomic-lock.mjs';

import {
  assertNoSymlinkAncestors,
  assertNoSymlinkAncestorsAsync,
  isUnsafeWindowsOrUncPath,
  WINDOWS_DOS_DEVICE_RE,
} from '../../shared/fs-safety.mjs';
import { renderAddonRendererBundle, renderAddonStandbyStub } from './bundle-builder.mjs';

export const DEFAULT_RENDERER_BUNDLE_ROOT = 'runtime/renderer';
export const DEFAULT_RENDERER_BUNDLE_ENTRY = 'index.js';
export const DEFAULT_RENDERER_ENTRY = 'runtime/renderer/index.js';
export const DEFAULT_SETTINGS_BRIDGE_FILE = 'antigravity-statusbar-runtime.json';

const SETTINGS_FILE_RE = /^[a-z0-9][a-z0-9._-]{1,63}\.json$/;
const LOOPBACK_URL_RE = /^http:\/\/(?:127\.0\.0\.1|localhost|\[::1\]):([1-9]\d{0,4})$/;
const INSTANCE_ID_RE = /^sb-([1-9]\d{0,9})-[a-f0-9]{8}$/;
const RESERVED_SETTINGS_FILES = new Set([
  'trust-policy.json',
  'trusted-sources.json',
  'plugin-sources.json',
  'update-state.json',
  'remote-bridge.json',
  'remote-preferences.json',
  'host-preferences.json',
  'secrets-vault.json',
  'port-allocations.json',
  'host-cli.json',
  'config.json',
  'index.json',
  'build-manifest.json',
  'package.json',
]);

/**
 * Generates a non-secret sidecar instance identifier (`sb-<pid>-<randomHex8>`) for multi-instance
 * `settingsBridge` teardown ownership checks without writing plaintext credentials.
 *
 * @param {number} [pid=process.pid]
 * @returns {string}
 */
export function createSidecarInstanceId(pid = process.pid) {
  const safePid = Number.isInteger(pid) && pid > 0 ? pid : 1;
  return `sb-${safePid}-${crypto.randomBytes(4).toString('hex')}`;
}

/**
 * Extracts the positive OS process ID encoded inside a validated `sb-<pid>-<hex8>` instance ID.
 *
 * @param {unknown} instanceId
 * @returns {number | null}
 */
export function parseSidecarInstancePid(instanceId) {
  if (typeof instanceId !== 'string') return null;
  const match = INSTANCE_ID_RE.exec(instanceId);
  if (!match) return null;
  const pid = Number(match[1]);
  return Number.isSafeInteger(pid) && pid > 0 ? pid : null;
}

/**
 * Checks whether an OS process is currently alive using the OS-neutral Node.js signal-0 probe.
 *
 * @param {number} pid
 * @returns {boolean}
 */
export function isProcessAlive(pid) {
  if (!Number.isSafeInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return Boolean(err && err.code === FS_ERROR_CODE.EPERM);
  }
}

function getNativeRealpathSync(fsApi) {
  return typeof fsApi?.realpathSync?.native === 'function'
    ? fsApi.realpathSync.native
    : fsApi.realpathSync;
}

/**
 * Runs `fsApi.lstatSync` directly without `existsSync`, returning `null` only on `ENOENT`.
 *
 * @param {string} targetPath
 * @param {Pick<typeof fs, 'lstatSync'>} [fsApi=fs]
 * @returns {fs.Stats | null}
 */
function lstatSyncOrNull(targetPath, fsApi = fs) {
  try {
    return fsApi.lstatSync(targetPath);
  } catch (err) {
    if (err && err.code === COMMON_ERROR_CODE.ENOENT) {
      return null;
    }
    throw err;
  }
}

async function lstatAsyncOrNull(targetPath, fspApi = fs.promises) {
  try {
    return await fspApi.lstat(targetPath);
  } catch (err) {
    if (err && err.code === COMMON_ERROR_CODE.ENOENT) {
      return null;
    }
    throw err;
  }
}

function validateSettingsBridgeInputs(hostDataDir, fileName) {
  if (isUnsafeWindowsOrUncPath(hostDataDir)) {
    throw new Error(COMMON_ERROR_CODE.INVALID_HOST_DATA_DIR);
  }
  if (
    typeof fileName !== 'string' ||
    !SETTINGS_FILE_RE.test(fileName) ||
    fileName.includes('..') ||
    fileName.includes('/') ||
    fileName.includes('\\') ||
    fileName.includes('\0')
  ) {
    throw new Error(COMMON_ERROR_CODE.INVALID_SETTINGS_BRIDGE_FILE);
  }
  const lower = fileName.toLowerCase();
  if (
    RESERVED_SETTINGS_FILES.has(lower) ||
    lower.endsWith('.orig.json') ||
    WINDOWS_DOS_DEVICE_RE.test(lower)
  ) {
    throw new Error(COMMON_ERROR_CODE.RESERVED_SETTINGS_BRIDGE_FILE);
  }
  const resolvedBase = path.resolve(hostDataDir);
  if (isUnsafeWindowsOrUncPath(resolvedBase)) {
    throw new Error(COMMON_ERROR_CODE.INVALID_HOST_DATA_DIR);
  }
  return resolvedBase;
}

function assertSafeBridgeBaseStat(baseLstat) {
  if (baseLstat.isSymbolicLink()) {
    throw new Error(COMMON_ERROR_CODE.SYMLINK_FORBIDDEN);
  }
  if (!baseLstat.isDirectory()) {
    throw new Error(COMMON_ERROR_CODE.INVALID_HOST_DATA_DIR);
  }
}

function resolveConfinedChildFile(baseDir, fileName) {
  if (isUnsafeWindowsOrUncPath(baseDir)) {
    throw new Error(COMMON_ERROR_CODE.INVALID_HOST_DATA_DIR);
  }
  const targetPath = path.resolve(baseDir, fileName);
  if (path.dirname(targetPath) !== baseDir) {
    throw new Error(COMMON_ERROR_CODE.SETTINGS_BRIDGE_ESCAPES_HOST_DATA_DIR);
  }
  return targetPath;
}

function assertSafeBridgeTargetStat(targetLstat) {
  if (targetLstat.isSymbolicLink()) {
    throw new Error(COMMON_ERROR_CODE.SYMLINK_FORBIDDEN);
  }
  if (!targetLstat.isFile()) {
    throw new Error(COMMON_ERROR_CODE.INVALID_SETTINGS_BRIDGE_FILE);
  }
}

function assertSafeBridgeTargetRealpath(realTarget, realBase) {
  if (isUnsafeWindowsOrUncPath(realTarget) || path.dirname(realTarget) !== realBase) {
    throw new Error(COMMON_ERROR_CODE.SETTINGS_BRIDGE_ESCAPES_HOST_DATA_DIR);
  }
}

async function resolveConfinedSettingsBridgeTargetAsync(
  hostDataDir,
  fileName = DEFAULT_SETTINGS_BRIDGE_FILE,
  fspApi = fs.promises,
) {
  const resolvedBase = validateSettingsBridgeInputs(hostDataDir, fileName);
  await assertNoSymlinkAncestorsAsync(resolvedBase, fspApi);
  const baseLstat = await lstatAsyncOrNull(resolvedBase, fspApi);
  if (baseLstat) {
    assertSafeBridgeBaseStat(baseLstat);
    const realBase = await fspApi.realpath(resolvedBase);
    const targetPath = resolveConfinedChildFile(realBase, fileName);
    const targetLstat = await lstatAsyncOrNull(targetPath, fspApi);
    if (targetLstat) {
      assertSafeBridgeTargetStat(targetLstat);
      assertSafeBridgeTargetRealpath(await fspApi.realpath(targetPath), realBase);
    }
    return targetPath;
  }
  return resolveConfinedChildFile(resolvedBase, fileName);
}

/**
 * Resolves and verifies that `fileName` is a flat, non-reserved JSON file strictly inside
 * `hostDataDir` with zero symlink escapes.
 *
 * @param {string} hostDataDir
 * @param {string} [fileName=DEFAULT_SETTINGS_BRIDGE_FILE]
 * @param {typeof fs} [fsApi=fs]
 * @returns {string}
 */
export function resolveConfinedSettingsBridgeTarget(
  hostDataDir,
  fileName = DEFAULT_SETTINGS_BRIDGE_FILE,
  fsApi = fs,
) {
  const resolvedBase = validateSettingsBridgeInputs(hostDataDir, fileName);
  assertNoSymlinkAncestors(resolvedBase, fsApi);
  const baseLstat = lstatSyncOrNull(resolvedBase, fsApi);
  if (baseLstat) {
    assertSafeBridgeBaseStat(baseLstat);
    const realpathSyncFn = getNativeRealpathSync(fsApi);
    const realBase = realpathSyncFn(resolvedBase);
    const targetPath = resolveConfinedChildFile(realBase, fileName);
    const targetLstat = lstatSyncOrNull(targetPath, fsApi);
    if (targetLstat) {
      assertSafeBridgeTargetStat(targetLstat);
      assertSafeBridgeTargetRealpath(realpathSyncFn(targetPath), realBase);
    }
    return targetPath;
  }
  return resolveConfinedChildFile(resolvedBase, fileName);
}

/**
 * Creates a confined `settingsBridge` runtime publisher (`RendererPublisherPort` LSP).
 * Keeps `runtime/renderer/` 100% immutable while delivering secret-free Desktop
 * loopback discovery metadata atomically to `HOST_DATA_DIR/antigravity-statusbar-runtime.json`.
 *
 * @param {{
 *   hostDataDir: string,
 *   fileName?: string,
 *   isProcessAliveFn?: (pid: number) => boolean,
 * }} opts
 * @returns {Readonly<{
 *   publish: (conn: { baseUrl: string, instanceId: string }) => Promise<string>,
 *   teardown: () => Promise<string>,
 *   teardownSync: () => string,
 *   isSuperseded: () => Promise<boolean>,
 * }>}
 */
export function createSettingsBridgePublisher({
  hostDataDir,
  fileName = DEFAULT_SETTINGS_BRIDGE_FILE,
  isProcessAliveFn = isProcessAlive,
}) {
  // Fail-closed validation at construction time
  resolveConfinedSettingsBridgeTarget(hostDataDir, fileName);
  let lastPublishedInstanceId = null;
  const checkProcessAlive = typeof isProcessAliveFn === 'function' ? isProcessAliveFn : isProcessAlive;

  function buildActivePayload({ baseUrl, instanceId, generation = 1 }) {
    const m = typeof baseUrl === 'string' ? LOOPBACK_URL_RE.exec(baseUrl.trim()) : null;
    const port = m ? Number(m[1]) : 0;
    if (!m || !Number.isInteger(port) || port < 1 || port > 65535) {
      throw new Error(COMMON_ERROR_CODE.INVALID_LOOPBACK_BASE_URL);
    }
    if (typeof instanceId !== 'string' || !INSTANCE_ID_RE.test(instanceId)) {
      throw new Error(COMMON_ERROR_CODE.INVALID_INSTANCE_ID);
    }
    return `${JSON.stringify(
      {
        schemaVersion: 1,
        mode: SETTINGS_BRIDGE_MODE.ACTIVE,
        baseUrl: baseUrl.trim(),
        instanceId,
        generation,
        updatedAt: new Date().toISOString(),
      },
      null,
      2,
    )}\n`;
  }

  function buildStandbyPayload() {
    return `${JSON.stringify(
      {
        schemaVersion: 1,
        mode: SETTINGS_BRIDGE_MODE.STANDBY,
        baseUrl: null,
        instanceId: null,
        updatedAt: new Date().toISOString(),
      },
      null,
      2,
    )}\n`;
  }

  function parseActiveState(rawText) {
    try {
      const parsed = JSON.parse(rawText);
      if (
        parsed &&
        typeof parsed === 'object' &&
        parsed.mode === SETTINGS_BRIDGE_MODE.ACTIVE &&
        typeof parsed.instanceId === 'string' &&
        INSTANCE_ID_RE.test(parsed.instanceId)
      ) {
        const generation =
          Number.isSafeInteger(parsed.generation) && parsed.generation >= 0 ? parsed.generation : 0;
        return { instanceId: parsed.instanceId, generation };
      }
      return null;
    } catch (parseErr) {
      if (parseErr instanceof SyntaxError) {
        return null;
      }
      throw parseErr;
    }
  }

  function readActiveStateSync(verifiedTarget) {
    const st = lstatSyncOrNull(verifiedTarget);
    if (!st) return null;
    if (st.isSymbolicLink()) {
      throw new Error(COMMON_ERROR_CODE.SYMLINK_FORBIDDEN);
    }
    if (!st.isFile() || st.size > 64 * 1024) return null;
    try {
      return parseActiveState(fs.readFileSync(verifiedTarget, 'utf8'));
    } catch (readErr) {
      if (readErr?.code === COMMON_ERROR_CODE.ENOENT) return null;
      throw readErr;
    }
  }

  async function readActiveStateAsync(verifiedTarget) {
    const st = await lstatAsyncOrNull(verifiedTarget);
    if (!st) return null;
    if (st.isSymbolicLink()) {
      throw new Error(COMMON_ERROR_CODE.SYMLINK_FORBIDDEN);
    }
    if (!st.isFile() || st.size > 64 * 1024) return null;
    try {
      return parseActiveState(await fs.promises.readFile(verifiedTarget, 'utf8'));
    } catch (readErr) {
      if (readErr?.code === COMMON_ERROR_CODE.ENOENT) return null;
      throw readErr;
    }
  }

  function getTrackedInstanceId() {
    return lastPublishedInstanceId || attemptedInstanceId;
  }

  function isOtherLiveInstance(activeState, selfInstanceId) {
    if (!activeState || !selfInstanceId || activeState.instanceId === selfInstanceId) {
      return false;
    }
    const otherPid = parseSidecarInstancePid(activeState.instanceId);
    return otherPid !== null && Boolean(checkProcessAlive(otherPid));
  }

  function createSupersededError() {
    const err = new Error(COMMON_ERROR_CODE.SIDECAR_SUPERSEDED);
    err.code = COMMON_ERROR_CODE.SIDECAR_SUPERSEDED;
    return err;
  }

  async function withBridgeLock(targetPath, fn) {
    const release = await acquireDirLock(targetPath, {
      staleMs: 5_000,
      retries: 40,
      minTimeoutMs: 10,
      maxTimeoutMs: 100,
    });
    try {
      return await fn();
    } finally {
      await release().catch((relErr) => {
        process.stderr.write(
          `[runtime-publisher] lock release warning: ${relErr?.message || String(relErr)}\n`,
        );
      });
    }
  }

  async function isSuperseded() {
    const trackedId = getTrackedInstanceId();
    if (tornDown || !trackedId) return false;
    const verifiedTarget = await resolveConfinedSettingsBridgeTargetAsync(hostDataDir, fileName);
    const activeState = await readActiveStateAsync(verifiedTarget);
    return isOtherLiveInstance(activeState, trackedId);
  }

  let attemptedInstanceId = null;
  let ownedGeneration = 0;
  let opChain = Promise.resolve();
  let tornDown = false;

  function enqueue(task) {
    const next = opChain.then(task, task);
    opChain = next.then(
      () => {},
      () => {},
    );
    return next;
  }

  async function writeAtomically(payloadText) {
    await resolveConfinedSettingsBridgeTargetAsync(hostDataDir, fileName);
    await fs.promises.mkdir(path.resolve(hostDataDir), { recursive: true, mode: 0o700 });
    const verifiedTarget = await resolveConfinedSettingsBridgeTargetAsync(hostDataDir, fileName);
    await writeFileAtomic(verifiedTarget, payloadText, { encoding: 'utf8', mode: 0o600 });
    return verifiedTarget;
  }

  async function publish({ baseUrl, instanceId, onlyIfOwner = false }) {
    // Validate inputs strictly before mutating ownership state
    buildActivePayload({ baseUrl, instanceId, generation: 1 });
    const wasClaimed = attemptedInstanceId !== null;
    if (attemptedInstanceId === null) {
      attemptedInstanceId = instanceId;
    }
    return enqueue(async () => {
      if (tornDown) {
        return resolveConfinedSettingsBridgeTargetAsync(hostDataDir, fileName);
      }
      await resolveConfinedSettingsBridgeTargetAsync(hostDataDir, fileName);
      await fs.promises.mkdir(path.resolve(hostDataDir), { recursive: true, mode: 0o700 });
      const lockTarget = await resolveConfinedSettingsBridgeTargetAsync(hostDataDir, fileName);
      return withBridgeLock(lockTarget, async () => {
        if (tornDown) {
          return lockTarget;
        }
        const verifiedTarget = await resolveConfinedSettingsBridgeTargetAsync(hostDataDir, fileName);
        const diskState = await readActiveStateAsync(verifiedTarget);
        const mustNotTakeOver = onlyIfOwner || wasClaimed;
        if (mustNotTakeOver && isOtherLiveInstance(diskState, instanceId)) {
          throw createSupersededError();
        }
        const nextGeneration = Math.max(diskState ? diskState.generation : 0, ownedGeneration) + 1;
        const payloadText = buildActivePayload({ baseUrl, instanceId, generation: nextGeneration });
        await writeFileAtomic(verifiedTarget, payloadText, { encoding: 'utf8', mode: 0o600 });
        lastPublishedInstanceId = instanceId;
        ownedGeneration = nextGeneration;
        return verifiedTarget;
      });
    });
  }

  async function teardown() {
    tornDown = true;
    return enqueue(async () => {
      const verifiedTarget = await resolveConfinedSettingsBridgeTargetAsync(hostDataDir, fileName);
      if (lastPublishedInstanceId === null) {
        return verifiedTarget;
      }
      const baseDir = path.resolve(hostDataDir);
      const baseStat = await lstatAsyncOrNull(baseDir);
      if (!baseStat) {
        lastPublishedInstanceId = null;
        return verifiedTarget;
      }
      return withBridgeLock(verifiedTarget, async () => {
        const lockedTarget = await resolveConfinedSettingsBridgeTargetAsync(hostDataDir, fileName);
        const diskState = await readActiveStateAsync(lockedTarget);
        if (diskState && diskState.instanceId !== lastPublishedInstanceId) {
          return lockedTarget;
        }
        const written = await writeAtomically(buildStandbyPayload());
        lastPublishedInstanceId = null;
        return written;
      });
    });
  }

  function teardownSync() {
    tornDown = true;
    const preVerified = resolveConfinedSettingsBridgeTarget(hostDataDir, fileName);
    if (lastPublishedInstanceId === null) {
      return preVerified;
    }
    if (lstatSyncOrNull(`${preVerified}.lock`)) {
      return preVerified;
    }
    const baseDir = path.resolve(hostDataDir);
    if (!lstatSyncOrNull(baseDir)) {
      lastPublishedInstanceId = null;
      return preVerified;
    }
    const verifiedTarget = resolveConfinedSettingsBridgeTarget(hostDataDir, fileName);
    if (lstatSyncOrNull(`${verifiedTarget}.lock`)) {
      return verifiedTarget;
    }
    const diskState = readActiveStateSync(verifiedTarget);
    if (diskState && diskState.instanceId !== lastPublishedInstanceId) {
      return verifiedTarget;
    }
    writeFileAtomicSync(verifiedTarget, buildStandbyPayload(), { encoding: 'utf8', mode: 0o600 });
    lastPublishedInstanceId = null;
    return verifiedTarget;
  }

  return Object.freeze({
    publish,
    teardown,
    teardownSync,
    isSuperseded,
  });
}

/**
 * Resolves and verifies that `relativeEntryPath` stays strictly inside `pluginRootDir`
 * with zero symlink escapes.
 *
 * @param {string} pluginRootDir
 * @param {string} [relativeEntryPath=DEFAULT_RENDERER_ENTRY]
 * @param {typeof fs} [fsApi=fs]
 * @returns {string}
 */
export function resolveConfinedRendererTarget(
  pluginRootDir,
  relativeEntryPath = DEFAULT_RENDERER_ENTRY,
  fsApi = fs,
) {
  if (isUnsafeWindowsOrUncPath(pluginRootDir)) {
    throw new Error(COMMON_ERROR_CODE.INVALID_PLUGIN_ROOT_DIR);
  }
  if (
    isUnsafeWindowsOrUncPath(relativeEntryPath) ||
    path.isAbsolute(relativeEntryPath) ||
    /^[A-Za-z]:/.test(relativeEntryPath)
  ) {
    throw new Error(COMMON_ERROR_CODE.RENDERER_ENTRY_ESCAPES_PLUGIN_ROOT);
  }

  const normalizedRel = path.normalize(relativeEntryPath);
  if (normalizedRel.startsWith('..') || normalizedRel.includes(`..${path.sep}`)) {
    throw new Error(COMMON_ERROR_CODE.RENDERER_ENTRY_ESCAPES_PLUGIN_ROOT);
  }

  const rootResolved = path.resolve(pluginRootDir);
  if (isUnsafeWindowsOrUncPath(rootResolved)) {
    throw new Error(COMMON_ERROR_CODE.INVALID_PLUGIN_ROOT_DIR);
  }
  assertNoSymlinkAncestors(rootResolved, fsApi);
  const rootLstat = lstatSyncOrNull(rootResolved, fsApi);
  if (!rootLstat) {
    throw new Error(COMMON_ERROR_CODE.PLUGIN_ROOT_NOT_FOUND);
  }
  if (rootLstat.isSymbolicLink()) {
    throw new Error(COMMON_ERROR_CODE.SYMLINK_FORBIDDEN);
  }
  if (!rootLstat.isDirectory()) {
    throw new Error(COMMON_ERROR_CODE.PLUGIN_ROOT_NOT_FOUND);
  }
  const realpathSyncFn = getNativeRealpathSync(fsApi);
  const realRoot = realpathSyncFn(rootResolved);
  if (isUnsafeWindowsOrUncPath(realRoot)) {
    throw new Error(COMMON_ERROR_CODE.INVALID_PLUGIN_ROOT_DIR);
  }
  const candidateTarget = path.resolve(realRoot, normalizedRel);
  const relCheck = path.relative(realRoot, candidateTarget);
  if (!relCheck || relCheck.startsWith('..') || path.isAbsolute(relCheck)) {
    throw new Error(COMMON_ERROR_CODE.RENDERER_ENTRY_ESCAPES_PLUGIN_ROOT);
  }

  // Verify no intermediate directory or existing target file (including broken symlinks) is a symlink
  const segments = relCheck.split(path.sep);
  let cursor = realRoot;
  for (let i = 0; i < segments.length; i += 1) {
    cursor = path.join(cursor, segments[i]);
    const lstat = lstatSyncOrNull(cursor, fsApi);
    if (lstat) {
      if (lstat.isSymbolicLink()) {
        throw new Error(COMMON_ERROR_CODE.SYMLINK_FORBIDDEN);
      }
      if (i < segments.length - 1 && !lstat.isDirectory()) {
        const err = new Error(COMMON_ERROR_CODE.NOT_A_DIRECTORY);
        err.code = FS_ERROR_CODE.ENOTDIR;
        throw err;
      }
      const realCursor = realpathSyncFn(cursor);
      if (isUnsafeWindowsOrUncPath(realCursor)) {
        throw new Error(COMMON_ERROR_CODE.RENDERER_ENTRY_ESCAPES_PLUGIN_ROOT);
      }
      const cursorRel = path.relative(realRoot, realCursor);
      if (!cursorRel || cursorRel.startsWith('..') || path.isAbsolute(cursorRel)) {
        throw new Error(COMMON_ERROR_CODE.RENDERER_ENTRY_ESCAPES_PLUGIN_ROOT);
      }
    }
  }

  return candidateTarget;
}

/**
 * @deprecated Retained only for legacy confinement/teardown contract tests (`TC-ADDON-04`, `TC-P0-08`).
 * Production `startSidecar()` uses `createSettingsBridgePublisher` exclusively so `runtime/statusbar-renderer.js`
 * stays 100% static and SHA-256 immutable.
 *
 * Creates a confined `RendererPublisherPort` instance.
 *
 * @param {{
 *   pluginRootDir: string,
 *   relativeEntryPath?: string,
 *   buildBundle?: typeof renderAddonRendererBundle,
 *   buildStandby?: typeof renderAddonStandbyStub,
 * }} opts
 * @returns {Readonly<{
 *   publish: (conn: { baseUrl: string, token: string }) => Promise<string>,
 *   teardown: () => Promise<string>,
 *   teardownSync: () => string,
 * }>}
 */
export function createAddonRuntimePublisher({
  pluginRootDir,
  relativeEntryPath = DEFAULT_RENDERER_ENTRY,
  buildBundle = renderAddonRendererBundle,
  buildStandby = renderAddonStandbyStub,
}) {
  // Validate confinement eagerly at construction time (fail-closed)
  resolveConfinedRendererTarget(pluginRootDir, relativeEntryPath);

  async function writeAtomically(sourceText) {
    const targetPath = resolveConfinedRendererTarget(pluginRootDir, relativeEntryPath);
    fs.mkdirSync(path.dirname(targetPath), { recursive: true });
    // Re-check after mkdir to prevent symlink swap races
    const verifiedTarget = resolveConfinedRendererTarget(pluginRootDir, relativeEntryPath);
    await writeFileAtomic(verifiedTarget, sourceText, { encoding: 'utf8', mode: 0o600 });
    return verifiedTarget;
  }

  async function publish({ baseUrl, token }) {
    if (typeof token !== 'string' || token.trim().length < 16 || /[\x00-\x1f\x7f]/.test(token)) {
      throw new Error(COMMON_ERROR_CODE.INVALID_SIDECAR_TOKEN);
    }
    const bundleSource = buildBundle({ baseUrl, token: token.trim() });
    return writeAtomically(bundleSource);
  }

  async function teardown() {
    const standbySource = buildStandby();
    return writeAtomically(standbySource);
  }

  /**
   * Synchronous last-resort credential teardown for process `exit` / `uncaughtException`.
   */
  function teardownSync() {
    const standbySource = buildStandby();
    const targetPath = resolveConfinedRendererTarget(pluginRootDir, relativeEntryPath);
    fs.mkdirSync(path.dirname(targetPath), { recursive: true });
    const verifiedTarget = resolveConfinedRendererTarget(pluginRootDir, relativeEntryPath);
    writeFileAtomicSync(verifiedTarget, standbySource, { encoding: 'utf8', mode: 0o600 });
    return verifiedTarget;
  }

  return Object.freeze({
    publish,
    teardown,
    teardownSync,
  });
}
