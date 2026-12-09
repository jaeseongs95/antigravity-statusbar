import { SETTINGS_BRIDGE_MODE } from './enums.mjs';
/**
 * Confined atomic publishers implementing `RendererPublisherPort` (SRP / DIP / LSP).
 *
 * v5.0.0 (`trustLevel: "trusted"`, `settingsBridge.rejectSecrets: true` default-deny):
 * - `createSettingsBridgePublisher` publishes secret-free Desktop Sidecar runtime discovery metadata
 *   (`{ schemaVersion, mode, baseUrl, instanceId, updatedAt }`) strictly inside host-owned
 *   `HOST_DATA_DIR/<fileName>` (default `antigravity-statusbar-runtime.json`) so the signed
 *   `runtime/statusbar-renderer.js` stays 100% static and immutable (SHA-256 pinned) with ZERO plaintext tokens.
 * - Rejects reserved host filenames, path traversal, separators, null bytes, and symlinks.
 * - Uses zero-dependency atomic writes (`0o600`) and resets back to `mode: "standby"` on
 *   `teardown()` / `teardownSync()` using non-secret `instanceId` ownership checks.
 *
 * Legacy `createAddonRuntimePublisher` is retained for unit/backward compatibility.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

import {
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

export const DEFAULT_RENDERER_ENTRY = 'runtime/statusbar-renderer.js';
export const DEFAULT_SETTINGS_BRIDGE_FILE = 'antigravity-statusbar-runtime.json';

const SETTINGS_FILE_RE = /^[a-z0-9][a-z0-9._-]{1,63}\.json$/;
const LOOPBACK_URL_RE = /^http:\/\/(?:127\.0\.0\.1|localhost|\[::1\]):([1-9]\d{0,4})$/;
const INSTANCE_ID_RE = /^sb-[1-9]\d{0,9}-[a-f0-9]{8}$/;
const RESERVED_SETTINGS_FILES = new Set([
  'trust-policy.json',
  'config.json',
  'index.json',
  'build-manifest.json',
  'package.json',
  'remote-preferences.json',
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
    if (err && err.code === 'ENOENT') {
      return null;
    }
    throw err;
  }
}

async function lstatAsyncOrNull(targetPath, fspApi = fs.promises) {
  try {
    return await fspApi.lstat(targetPath);
  } catch (err) {
    if (err && err.code === 'ENOENT') {
      return null;
    }
    throw err;
  }
}

async function resolveConfinedSettingsBridgeTargetAsync(
  hostDataDir,
  fileName = DEFAULT_SETTINGS_BRIDGE_FILE,
  fspApi = fs.promises,
) {
  if (isUnsafeWindowsOrUncPath(hostDataDir)) {
    throw new Error('ERR_INVALID_HOST_DATA_DIR');
  }
  if (
    typeof fileName !== 'string' ||
    !SETTINGS_FILE_RE.test(fileName) ||
    fileName.includes('..') ||
    fileName.includes('/') ||
    fileName.includes('\\') ||
    fileName.includes('\0')
  ) {
    throw new Error('ERR_INVALID_SETTINGS_BRIDGE_FILE');
  }
  const lower = fileName.toLowerCase();
  if (
    RESERVED_SETTINGS_FILES.has(lower) ||
    lower.endsWith('.orig.json') ||
    WINDOWS_DOS_DEVICE_RE.test(lower)
  ) {
    throw new Error('ERR_RESERVED_SETTINGS_BRIDGE_FILE');
  }

  const resolvedBase = path.resolve(hostDataDir);
  if (isUnsafeWindowsOrUncPath(resolvedBase)) {
    throw new Error('ERR_INVALID_HOST_DATA_DIR');
  }
  await assertNoSymlinkAncestorsAsync(resolvedBase, fspApi);
  const baseLstat = await lstatAsyncOrNull(resolvedBase, fspApi);
  if (baseLstat) {
    if (baseLstat.isSymbolicLink()) {
      throw new Error('ERR_SYMLINK_FORBIDDEN');
    }
    if (!baseLstat.isDirectory()) {
      throw new Error('ERR_INVALID_HOST_DATA_DIR');
    }
    const realBase = await fspApi.realpath(resolvedBase);
    if (isUnsafeWindowsOrUncPath(realBase)) {
      throw new Error('ERR_INVALID_HOST_DATA_DIR');
    }
    const targetPath = path.resolve(realBase, fileName);
    if (path.dirname(targetPath) !== realBase) {
      throw new Error('ERR_SETTINGS_BRIDGE_ESCAPES_HOST_DATA_DIR');
    }
    const targetLstat = await lstatAsyncOrNull(targetPath, fspApi);
    if (targetLstat) {
      if (targetLstat.isSymbolicLink()) {
        throw new Error('ERR_SYMLINK_FORBIDDEN');
      }
      if (!targetLstat.isFile()) {
        throw new Error('ERR_INVALID_SETTINGS_BRIDGE_FILE');
      }
      const realTarget = await fspApi.realpath(targetPath);
      if (isUnsafeWindowsOrUncPath(realTarget) || path.dirname(realTarget) !== realBase) {
        throw new Error('ERR_SETTINGS_BRIDGE_ESCAPES_HOST_DATA_DIR');
      }
    }
    return targetPath;
  }

  const targetPath = path.resolve(resolvedBase, fileName);
  if (path.dirname(targetPath) !== resolvedBase) {
    throw new Error('ERR_SETTINGS_BRIDGE_ESCAPES_HOST_DATA_DIR');
  }
  return targetPath;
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
  if (isUnsafeWindowsOrUncPath(hostDataDir)) {
    throw new Error('ERR_INVALID_HOST_DATA_DIR');
  }
  if (
    typeof fileName !== 'string' ||
    !SETTINGS_FILE_RE.test(fileName) ||
    fileName.includes('..') ||
    fileName.includes('/') ||
    fileName.includes('\\') ||
    fileName.includes('\0')
  ) {
    throw new Error('ERR_INVALID_SETTINGS_BRIDGE_FILE');
  }
  const lower = fileName.toLowerCase();
  if (
    RESERVED_SETTINGS_FILES.has(lower) ||
    lower.endsWith('.orig.json') ||
    WINDOWS_DOS_DEVICE_RE.test(lower)
  ) {
    throw new Error('ERR_RESERVED_SETTINGS_BRIDGE_FILE');
  }

  const resolvedBase = path.resolve(hostDataDir);
  if (isUnsafeWindowsOrUncPath(resolvedBase)) {
    throw new Error('ERR_INVALID_HOST_DATA_DIR');
  }
  assertNoSymlinkAncestors(resolvedBase, fsApi);
  const baseLstat = lstatSyncOrNull(resolvedBase, fsApi);
  if (baseLstat) {
    if (baseLstat.isSymbolicLink()) {
      throw new Error('ERR_SYMLINK_FORBIDDEN');
    }
    if (!baseLstat.isDirectory()) {
      throw new Error('ERR_INVALID_HOST_DATA_DIR');
    }
    const realBase = fsApi.realpathSync(resolvedBase);
    if (isUnsafeWindowsOrUncPath(realBase)) {
      throw new Error('ERR_INVALID_HOST_DATA_DIR');
    }
    const targetPath = path.resolve(realBase, fileName);
    if (path.dirname(targetPath) !== realBase) {
      throw new Error('ERR_SETTINGS_BRIDGE_ESCAPES_HOST_DATA_DIR');
    }
    const targetLstat = lstatSyncOrNull(targetPath, fsApi);
    if (targetLstat) {
      if (targetLstat.isSymbolicLink()) {
        throw new Error('ERR_SYMLINK_FORBIDDEN');
      }
      if (!targetLstat.isFile()) {
        throw new Error('ERR_INVALID_SETTINGS_BRIDGE_FILE');
      }
      const realTarget = fsApi.realpathSync(targetPath);
      if (isUnsafeWindowsOrUncPath(realTarget) || path.dirname(realTarget) !== realBase) {
        throw new Error('ERR_SETTINGS_BRIDGE_ESCAPES_HOST_DATA_DIR');
      }
    }
    return targetPath;
  }

  const targetPath = path.resolve(resolvedBase, fileName);
  if (path.dirname(targetPath) !== resolvedBase) {
    throw new Error('ERR_SETTINGS_BRIDGE_ESCAPES_HOST_DATA_DIR');
  }
  return targetPath;
}

/**
 * Creates a confined `settingsBridge` runtime publisher (`RendererPublisherPort` LSP).
 * Keeps `runtime/statusbar-renderer.js` 100% immutable while delivering secret-free Desktop
 * loopback discovery metadata atomically to `HOST_DATA_DIR/antigravity-statusbar-runtime.json`.
 *
 * @param {{
 *   hostDataDir: string,
 *   fileName?: string,
 * }} opts
 * @returns {Readonly<{
 *   publish: (conn: { baseUrl: string, instanceId: string }) => Promise<string>,
 *   teardown: () => Promise<string>,
 *   teardownSync: () => string,
 * }>}
 */
export function createSettingsBridgePublisher({
  hostDataDir,
  fileName = DEFAULT_SETTINGS_BRIDGE_FILE,
}) {
  // Fail-closed validation at construction time
  resolveConfinedSettingsBridgeTarget(hostDataDir, fileName);
  let lastPublishedInstanceId = null;

  function buildActivePayload({ baseUrl, instanceId }) {
    const m = typeof baseUrl === 'string' ? LOOPBACK_URL_RE.exec(baseUrl.trim()) : null;
    const port = m ? Number(m[1]) : 0;
    if (!m || !Number.isInteger(port) || port < 1 || port > 65535) {
      throw new Error('ERR_INVALID_LOOPBACK_BASE_URL');
    }
    if (typeof instanceId !== 'string' || !INSTANCE_ID_RE.test(instanceId)) {
      throw new Error('ERR_INVALID_INSTANCE_ID');
    }
    return `${JSON.stringify(
      {
        schemaVersion: 1,
        mode: SETTINGS_BRIDGE_MODE.ACTIVE,
        baseUrl: baseUrl.trim(),
        instanceId,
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

  function isOwnedByAnotherLiveInstance(verifiedTarget) {
    try {
      const st = fs.lstatSync(verifiedTarget);
      if (!st.isFile() || st.isSymbolicLink() || st.size > 64 * 1024) return false;
      const parsed = JSON.parse(fs.readFileSync(verifiedTarget, 'utf8'));
      return Boolean(
        parsed &&
          typeof parsed === 'object' &&
          parsed.mode === SETTINGS_BRIDGE_MODE.ACTIVE &&
          typeof parsed.instanceId === 'string' &&
          INSTANCE_ID_RE.test(parsed.instanceId) &&
          parsed.instanceId !== lastPublishedInstanceId,
      );
    } catch {
      return false;
    }
  }

  async function isOwnedByAnotherLiveInstanceAsync(verifiedTarget) {
    try {
      const st = await fs.promises.lstat(verifiedTarget);
      if (!st.isFile() || st.isSymbolicLink() || st.size > 64 * 1024) return false;
      const parsed = JSON.parse(await fs.promises.readFile(verifiedTarget, 'utf8'));
      return Boolean(
        parsed &&
          typeof parsed === 'object' &&
          parsed.mode === SETTINGS_BRIDGE_MODE.ACTIVE &&
          typeof parsed.instanceId === 'string' &&
          INSTANCE_ID_RE.test(parsed.instanceId) &&
          parsed.instanceId !== lastPublishedInstanceId,
      );
    } catch {
      return false;
    }
  }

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

  async function publish({ baseUrl, instanceId }) {
    const payloadText = buildActivePayload({ baseUrl, instanceId });
    return enqueue(async () => {
      if (tornDown) {
        return resolveConfinedSettingsBridgeTargetAsync(hostDataDir, fileName);
      }
      const written = await writeAtomically(payloadText);
      lastPublishedInstanceId = instanceId;
      return written;
    });
  }

  async function teardown() {
    tornDown = true;
    return enqueue(async () => {
      const verifiedTarget = await resolveConfinedSettingsBridgeTargetAsync(hostDataDir, fileName);
      if (await isOwnedByAnotherLiveInstanceAsync(verifiedTarget)) {
        return verifiedTarget;
      }
      const written = await writeAtomically(buildStandbyPayload());
      lastPublishedInstanceId = null;
      return written;
    });
  }

  function teardownSync() {
    tornDown = true;
    const preVerified = resolveConfinedSettingsBridgeTarget(hostDataDir, fileName);
    if (isOwnedByAnotherLiveInstance(preVerified)) {
      return preVerified;
    }
    fs.mkdirSync(path.resolve(hostDataDir), { recursive: true, mode: 0o700 });
    const verifiedTarget = resolveConfinedSettingsBridgeTarget(hostDataDir, fileName);
    if (isOwnedByAnotherLiveInstance(verifiedTarget)) {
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
    throw new Error('ERR_INVALID_PLUGIN_ROOT_DIR');
  }
  if (
    isUnsafeWindowsOrUncPath(relativeEntryPath) ||
    path.isAbsolute(relativeEntryPath) ||
    /^[A-Za-z]:/.test(relativeEntryPath)
  ) {
    throw new Error('ERR_RENDERER_ENTRY_ESCAPES_PLUGIN_ROOT');
  }

  const normalizedRel = path.normalize(relativeEntryPath);
  if (normalizedRel.startsWith('..') || normalizedRel.includes(`..${path.sep}`)) {
    throw new Error('ERR_RENDERER_ENTRY_ESCAPES_PLUGIN_ROOT');
  }

  const rootResolved = path.resolve(pluginRootDir);
  if (isUnsafeWindowsOrUncPath(rootResolved)) {
    throw new Error('ERR_INVALID_PLUGIN_ROOT_DIR');
  }
  assertNoSymlinkAncestors(rootResolved, fsApi);
  const rootLstat = lstatSyncOrNull(rootResolved, fsApi);
  if (!rootLstat) {
    throw new Error('ERR_PLUGIN_ROOT_NOT_FOUND');
  }
  if (rootLstat.isSymbolicLink()) {
    throw new Error('ERR_SYMLINK_FORBIDDEN');
  }
  if (!rootLstat.isDirectory()) {
    throw new Error('ERR_PLUGIN_ROOT_NOT_FOUND');
  }
  const realRoot = fsApi.realpathSync(rootResolved);
  if (isUnsafeWindowsOrUncPath(realRoot)) {
    throw new Error('ERR_INVALID_PLUGIN_ROOT_DIR');
  }
  const candidateTarget = path.resolve(realRoot, normalizedRel);
  const relCheck = path.relative(realRoot, candidateTarget);
  if (!relCheck || relCheck.startsWith('..') || path.isAbsolute(relCheck)) {
    throw new Error('ERR_RENDERER_ENTRY_ESCAPES_PLUGIN_ROOT');
  }

  // Verify no intermediate directory or existing target file (including broken symlinks) is a symlink
  const segments = relCheck.split(path.sep);
  let cursor = realRoot;
  for (let i = 0; i < segments.length; i += 1) {
    cursor = path.join(cursor, segments[i]);
    const lstat = lstatSyncOrNull(cursor, fsApi);
    if (lstat) {
      if (lstat.isSymbolicLink()) {
        throw new Error('ERR_SYMLINK_FORBIDDEN');
      }
      if (i < segments.length - 1 && !lstat.isDirectory()) {
        const err = new Error('ERR_NOT_A_DIRECTORY');
        err.code = 'ENOTDIR';
        throw err;
      }
      const realCursor = fsApi.realpathSync(cursor);
      if (isUnsafeWindowsOrUncPath(realCursor)) {
        throw new Error('ERR_RENDERER_ENTRY_ESCAPES_PLUGIN_ROOT');
      }
      const cursorRel = path.relative(realRoot, realCursor);
      if (!cursorRel || cursorRel.startsWith('..') || path.isAbsolute(cursorRel)) {
        throw new Error('ERR_RENDERER_ENTRY_ESCAPES_PLUGIN_ROOT');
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
      throw new Error('ERR_INVALID_SIDECAR_TOKEN');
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
