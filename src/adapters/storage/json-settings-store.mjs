import fs from 'node:fs/promises';
import path from 'node:path';

import { acquireDirLock, writeFileAtomic } from './fs-atomic-lock.mjs';

import {
  assertNoSymlinkAncestorsAsync,
  resolveSafeLocalPath,
} from '../shared/fs-safety.mjs';
import { DEFAULT_LOCALE, DomainError, ERROR_CODES, normalizeLocale } from '../../core/i18n/error-codes.mjs';
import { AUTO_COMPACT_WHILE_RUNNING_MODE, FS_ERROR_CODE } from '../../core/model/enums.mjs';
import {
  MAX_CUSTOM_BUTTONS,
  MAX_MODEL_LIMITS,
  MAX_SESSION_OVERRIDES,
  normalizeAutoCompactWhileRunning,
  pruneModelLimits,
  pruneSessionOverrides,
  validateAddonDescriptor,
  validateAddonId,
  validateCompactPrompt,
  validateCustomButtons,
  validateCustomLimit,
  validateDisabledAddonIds,
  validateModelName,
  validateSessionId,
} from '../../core/model/context-policy.mjs';

const SETTINGS_FILENAME = 'settings.json';
const DEFAULT_STALE_LOCK_MS = 15_000;
const DEFAULT_LOCK_RETRIES = 25;

function createDefaultState() {
  return {
    version: 3,
    locale: DEFAULT_LOCALE,
    localeUpdatedAt: 0,
    defaultCustomLimit: null,
    defaultCustomLimitUpdatedAt: 0,
    autoCompact: true,
    autoCompactWhileRunning: AUTO_COMPACT_WHILE_RUNNING_MODE.RESUME,
    compactPrompt: '',
    customButtons: [],
    customButtonsUpdatedAt: 0,
    disabledRuntimeAddonIds: [],
    modelLimits: new Map(),
    sessions: new Map(),
  };
}

class SettingsSchemaError extends Error {
  constructor(message) {
    super(message);
    this.name = 'SettingsSchemaError';
  }
}

function parsePersistedState(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new SettingsSchemaError('Settings root must be a JSON object.');
  }

  const state = createDefaultState();

  if (typeof raw.locale === 'string') {
    try {
      state.locale = normalizeLocale(raw.locale);
    } catch (err) {
      if (!(err instanceof DomainError)) throw err;
      state.locale = DEFAULT_LOCALE;
    }
  }
  if (typeof raw.localeUpdatedAt === 'number' && Number.isFinite(raw.localeUpdatedAt)) {
    state.localeUpdatedAt = Math.floor(raw.localeUpdatedAt);
  }

  if (raw.defaultCustomLimit === null || typeof raw.defaultCustomLimit === 'number') {
    try {
      state.defaultCustomLimit = validateCustomLimit(raw.defaultCustomLimit);
    } catch (err) {
      if (!(err instanceof DomainError)) throw err;
      state.defaultCustomLimit = null;
    }
  }
  if (
    typeof raw.defaultCustomLimitUpdatedAt === 'number' &&
    Number.isFinite(raw.defaultCustomLimitUpdatedAt)
  ) {
    state.defaultCustomLimitUpdatedAt = Math.floor(raw.defaultCustomLimitUpdatedAt);
  }

  if (typeof raw.autoCompact === 'boolean') {
    state.autoCompact = raw.autoCompact;
  }

  if (typeof raw.autoCompactWhileRunning === 'string') {
    try {
      state.autoCompactWhileRunning = normalizeAutoCompactWhileRunning(raw.autoCompactWhileRunning);
    } catch (err) {
      if (!(err instanceof DomainError)) throw err;
      state.autoCompactWhileRunning = AUTO_COMPACT_WHILE_RUNNING_MODE.RESUME;
    }
  }

  // Always ignore legacy persisted compactPrompt so pure `/compact` is sent
  // without triggering an uncached post-compaction PLANNER_RESPONSE turn.
  state.compactPrompt = '';

  if (Array.isArray(raw.customButtons)) {
    try {
      state.customButtons = validateCustomButtons(raw.customButtons);
    } catch (err) {
      if (!(err instanceof DomainError)) throw err;
      state.customButtons = [];
    }
  }
  if (
    typeof raw.customButtonsUpdatedAt === 'number' &&
    Number.isFinite(raw.customButtonsUpdatedAt)
  ) {
    state.customButtonsUpdatedAt = Math.floor(raw.customButtonsUpdatedAt);
  }

  if (Array.isArray(raw.disabledRuntimeAddonIds)) {
    try {
      state.disabledRuntimeAddonIds = validateDisabledAddonIds(raw.disabledRuntimeAddonIds);
    } catch (err) {
      if (!(err instanceof DomainError)) throw err;
      state.disabledRuntimeAddonIds = [];
    }
  }

  if (Array.isArray(raw.modelLimits)) {
    state.modelLimits = pruneModelLimits(raw.modelLimits, MAX_MODEL_LIMITS);
  }

  if (Array.isArray(raw.sessions)) {
    state.sessions = pruneSessionOverrides(raw.sessions, MAX_SESSION_OVERRIDES);
  }

  return state;
}

function serializeState(state) {
  return JSON.stringify(
    {
      version: 3,
      locale: state.locale,
      localeUpdatedAt: state.localeUpdatedAt,
      defaultCustomLimit: state.defaultCustomLimit,
      defaultCustomLimitUpdatedAt: state.defaultCustomLimitUpdatedAt,
      autoCompact: state.autoCompact,
      autoCompactWhileRunning: state.autoCompactWhileRunning,
      compactPrompt: state.compactPrompt,
      customButtons: state.customButtons,
      customButtonsUpdatedAt: state.customButtonsUpdatedAt,
      disabledRuntimeAddonIds: state.disabledRuntimeAddonIds,
      modelLimits: Array.from(state.modelLimits.entries()),
      sessions: Array.from(state.sessions.entries()),
    },
    null,
    2,
  );
}

/**
 * Creates a file-backed SettingsPort implementation using zero-dependency Node.js built-ins
 * (`fs-atomic-lock.mjs` atomic mkdir locking + cross-platform atomic temp-file writes):
 * - Injected dataDir (no direct environment variable reads)
 * - In-process async mutex + cross-process atomic directory lock
 * - Monotonic timestamps for same-ms updates
 * - Corrupt settings backup (.corrupt.<ts>) inside lock
 * - 0o600 permissions
 *
 * @param {{
 *   dataDir: string,
 *   clock?: () => number,
 *   staleLockMs?: number,
 *   lockRetries?: number,
 *   fsOps?: typeof fs,
 * }} options
 * @returns {{
 *   settingsPath: string,
 *   lockPath: string,
 *   read: () => Promise<Record<string, unknown>>,
 *   update: (patch: Record<string, unknown>) => Promise<Record<string, unknown>>,
 * }}
 */
export function createJsonSettingsStore({
  dataDir,
  clock = () => Date.now(),
  staleLockMs = DEFAULT_STALE_LOCK_MS,
  lockRetries = DEFAULT_LOCK_RETRIES,
  fsOps = fs,
}) {
  let resolvedDir;
  try {
    resolvedDir = resolveSafeLocalPath(dataDir, 'dataDir must be a safe local directory path.');
  } catch (err) {
    throw new DomainError(ERROR_CODES.STORAGE_IO_ERROR, 500, err.message, undefined, { cause: err });
  }
  const settingsPath = path.join(resolvedDir, SETTINGS_FILENAME);
  const lockPath = `${resolvedDir}.lock`;

  let inProcessChain = Promise.resolve();
  let lastMonotonicTs = 0;
  let readCache = null; // { mtimeMs, ctimeMs, size, ino, state }

  function clonePublicSettings(state) {
    return {
      locale: state.locale,
      defaultCustomLimit: state.defaultCustomLimit,
      autoCompact: state.autoCompact,
      autoCompactWhileRunning: state.autoCompactWhileRunning,
      compactPrompt: state.compactPrompt,
      customButtons: state.customButtons.map((b) => ({ ...b })),
      disabledRuntimeAddonIds: [...state.disabledRuntimeAddonIds],
      modelLimits: new Map(state.modelLimits),
      sessions: new Map(state.sessions),
    };
  }

  function statMatchesCache(st, cached) {
    return Boolean(
      cached &&
        st &&
        st.mtimeMs === cached.mtimeMs &&
        st.ctimeMs === cached.ctimeMs &&
        st.size === cached.size &&
        st.ino === cached.ino,
    );
  }

  function nextTimestamp(minPrev = 0) {
    const now = Math.floor(clock());
    const next = Math.max(now, minPrev + 1, lastMonotonicTs + 1);
    lastMonotonicTs = next;
    return next;
  }

  async function ensureDir() {
    await assertNoSymlinkAncestorsAsync(resolvedDir, fsOps);
    await fsOps.mkdir(resolvedDir, { recursive: true, mode: 0o700 });
    await assertNoSymlinkAncestorsAsync(resolvedDir, fsOps);
  }

  async function assertSafeSettingsLeaf() {
    await assertNoSymlinkAncestorsAsync(resolvedDir, fsOps);
    let lst;
    try {
      lst = await fsOps.lstat(settingsPath);
    } catch (err) {
      if (err?.code === FS_ERROR_CODE.ENOENT) return null;
      throw err;
    }
    if (lst.isSymbolicLink() || !lst.isFile()) {
      throw new Error(FS_ERROR_CODE.SYMLINK_FORBIDDEN);
    }
    const [realDir, realLeaf] = await Promise.all([
      fsOps.realpath(resolvedDir),
      fsOps.realpath(settingsPath),
    ]);
    const rel = path.relative(realDir, realLeaf);
    if (!rel || rel.startsWith('..') || path.isAbsolute(rel) || rel.includes(path.sep)) {
      throw new Error(FS_ERROR_CODE.SYMLINK_FORBIDDEN);
    }
    return lst;
  }

  async function withLock(fn) {
    const run = async () => {
      await ensureDir();
      let release;
      try {
        // Zero-dependency atomic mkdir cross-process lock (with unref'd heartbeat & safe stale recovery)
        release = await acquireDirLock(resolvedDir, {
          staleMs: Math.max(5_000, staleLockMs),
          retries: lockRetries,
          factor: 1.4,
          minTimeoutMs: 15,
          maxTimeoutMs: 150,
          nowFn: clock,
          fsOps,
        });
      } catch (err) {
        if (err?.code === FS_ERROR_CODE.ELOCKED) {
          throw new DomainError(
            ERROR_CODES.STORAGE_LOCK_TIMEOUT,
            503,
            'Timed out waiting for cross-process settings lock.',
            undefined,
            { cause: err },
          );
        }
        throw new DomainError(
          ERROR_CODES.STORAGE_IO_ERROR,
          500,
          `Failed to acquire settings lock: ${err?.message || String(err)}`,
          undefined,
          { cause: err },
        );
      }

      try {
        return await fn();
      } finally {
        await release().catch((relErr) => {
          process.stderr.write(
            `[json-settings-store] lock release warning: ${relErr?.message || String(relErr)}\n`,
          );
        });
      }
    };

    const next = inProcessChain.then(run, run);
    inProcessChain = next.then(
      () => {},
      () => {},
    );
    return next;
  }

  async function handleCorruptSettings(cause, backupCorrupt) {
    if (backupCorrupt) {
      const corruptPath = `${settingsPath}.corrupt.${Math.floor(clock())}`;
      try {
        await fsOps.rename(settingsPath, corruptPath);
      } catch (backupErr) {
        if (backupErr?.code !== FS_ERROR_CODE.ENOENT) {
          process.stderr.write(
            `[json-settings-store] corrupt settings backup warning: ${backupErr?.message || String(backupErr)}\n`,
          );
          throw new DomainError(
            ERROR_CODES.STORAGE_IO_ERROR,
            500,
            `Failed to back up corrupt settings: ${backupErr?.message || String(backupErr)}`,
            undefined,
            { cause: backupErr },
          );
        }
      }
    } else {
      process.stderr.write(
        `[json-settings-store] corrupt settings read warning: ${cause?.message || String(cause)}\n`,
      );
    }
    return createDefaultState();
  }

  async function readStateUnlocked({ backupCorrupt = false, verifiedLeafStat } = {}) {
    const leafStat = verifiedLeafStat !== undefined ? verifiedLeafStat : await assertSafeSettingsLeaf();
    if (!leafStat) {
      return createDefaultState();
    }
    let rawText;
    try {
      rawText = await fsOps.readFile(settingsPath, 'utf8');
    } catch (err) {
      if (err?.code === FS_ERROR_CODE.ENOENT) {
        return createDefaultState();
      }
      throw new DomainError(
        ERROR_CODES.STORAGE_IO_ERROR,
        500,
        `Failed to read settings: ${err?.message || String(err)}`,
        undefined,
        { cause: err },
      );
    }

    let parsed;
    try {
      parsed = JSON.parse(rawText);
    } catch (parseErr) {
      if (!(parseErr instanceof SyntaxError)) {
        throw new DomainError(
          ERROR_CODES.STORAGE_IO_ERROR,
          500,
          `Failed to parse settings: ${parseErr?.message || String(parseErr)}`,
          undefined,
          { cause: parseErr },
        );
      }
      return handleCorruptSettings(parseErr, backupCorrupt);
    }

    try {
      return parsePersistedState(parsed);
    } catch (schemaErr) {
      if (schemaErr instanceof SettingsSchemaError) {
        return handleCorruptSettings(schemaErr, backupCorrupt);
      }
      throw new DomainError(
        ERROR_CODES.STORAGE_IO_ERROR,
        500,
        `Failed to validate settings state: ${schemaErr?.message || String(schemaErr)}`,
        undefined,
        { cause: schemaErr },
      );
    }
  }

  async function writeStateUnlocked(state) {
    await assertSafeSettingsLeaf();
    const payload = serializeState(state);
    try {
      await writeFileAtomic(settingsPath, payload, {
        encoding: 'utf8',
        mode: 0o600,
        fsync: true,
        fsOps,
      });
    } catch (err) {
      throw new DomainError(
        ERROR_CODES.STORAGE_IO_ERROR,
        500,
        `Failed to write settings: ${err?.message || String(err)}`,
        undefined,
        { cause: err },
      );
    }
  }

  return {
    settingsPath,
    lockPath,

    async read() {
      let st;
      try {
        st = await assertSafeSettingsLeaf();
      } catch (err) {
        if (err?.message === FS_ERROR_CODE.SYMLINK_FORBIDDEN) {
          throw err;
        }
        throw new DomainError(
          ERROR_CODES.STORAGE_IO_ERROR,
          500,
          `Failed to read settings: ${err?.message || String(err)}`,
          undefined,
          { cause: err },
        );
      }
      if (!st) {
        readCache = null;
        return clonePublicSettings(createDefaultState());
      }
      if (statMatchesCache(st, readCache)) {
        return clonePublicSettings(readCache.state);
      }
      const state = await readStateUnlocked({ backupCorrupt: false, verifiedLeafStat: st });
      readCache = {
        mtimeMs: st.mtimeMs,
        ctimeMs: st.ctimeMs,
        size: st.size,
        ino: st.ino,
        state,
      };
      return clonePublicSettings(state);
    },

    async update(patch) {
      return withLock(async () => {
        const current = await readStateUnlocked({ backupCorrupt: true });

        if (Object.hasOwn(patch, 'locale')) {
          const ts = nextTimestamp(current.localeUpdatedAt);
          current.locale = normalizeLocale(patch.locale);
          current.localeUpdatedAt = ts;
        }

        if (Object.hasOwn(patch, 'defaultCustomLimit')) {
          const ts = nextTimestamp(current.defaultCustomLimitUpdatedAt);
          current.defaultCustomLimit = validateCustomLimit(patch.defaultCustomLimit);
          current.defaultCustomLimitUpdatedAt = ts;
        }

        if (Object.hasOwn(patch, 'autoCompact')) {
          current.autoCompact = Boolean(patch.autoCompact);
        }

        if (Object.hasOwn(patch, 'autoCompactWhileRunning')) {
          current.autoCompactWhileRunning = normalizeAutoCompactWhileRunning(
            patch.autoCompactWhileRunning,
          );
        }

        if (Object.hasOwn(patch, 'compactPrompt')) {
          validateCompactPrompt(patch.compactPrompt);
          current.compactPrompt = '';
        }

        if (Object.hasOwn(patch, 'customButtons')) {
          const ts = nextTimestamp(current.customButtonsUpdatedAt);
          current.customButtons = validateCustomButtons(patch.customButtons);
          current.customButtonsUpdatedAt = ts;
        }

        // Atomic in-lock delta patches for StatusbarAddon.v1 mutations (no lost updates)
        if (Object.hasOwn(patch, 'addonUpsert') && patch.addonUpsert) {
          const descriptor = validateAddonDescriptor(patch.addonUpsert);
          const list = current.customButtons.map((b) => ({ ...b }));
          const idx = list.findIndex((b) => b.id === descriptor.id);
          if (idx >= 0) {
            list[idx] = descriptor;
          } else {
            if (list.length >= MAX_CUSTOM_BUTTONS) {
              throw new DomainError(
                ERROR_CODES.INVALID_SETTINGS_PATCH,
                400,
                `customButtons cannot exceed ${MAX_CUSTOM_BUTTONS} items.`,
              );
            }
            list.push(descriptor);
          }
          const ts = nextTimestamp(current.customButtonsUpdatedAt);
          current.customButtons = validateCustomButtons(list);
          current.customButtonsUpdatedAt = ts;
        }

        if (Object.hasOwn(patch, 'addonToggle') && patch.addonToggle) {
          const id = validateAddonId(patch.addonToggle.id);
          const enabled = Boolean(patch.addonToggle.enabled);
          const isRuntime = Boolean(patch.addonToggle.runtime);
          if (isRuntime) {
            const disabled = new Set(current.disabledRuntimeAddonIds);
            if (enabled) disabled.delete(id);
            else disabled.add(id);
            current.disabledRuntimeAddonIds = validateDisabledAddonIds(Array.from(disabled));
          } else {
            const nextList = current.customButtons.map((b) =>
              b.id === id ? { ...b, enabled } : { ...b },
            );
            const ts = nextTimestamp(current.customButtonsUpdatedAt);
            current.customButtons = validateCustomButtons(nextList);
            current.customButtonsUpdatedAt = ts;
          }
        }

        if (Object.hasOwn(patch, 'addonRemove') && patch.addonRemove) {
          const rawId =
            typeof patch.addonRemove === 'string' ? patch.addonRemove : patch.addonRemove.id;
          const id = validateAddonId(rawId);
          const nextList = current.customButtons.filter((b) => b.id !== id);
          const ts = nextTimestamp(current.customButtonsUpdatedAt);
          current.customButtons = validateCustomButtons(nextList);
          current.customButtonsUpdatedAt = ts;
        }

        if (Object.hasOwn(patch, 'disabledRuntimeAddonIds')) {
          current.disabledRuntimeAddonIds = validateDisabledAddonIds(patch.disabledRuntimeAddonIds);
        }

        const applyModelLimitEntry = (rawEntry) => {
          const model = validateModelName(rawEntry.model);
          const limit = validateCustomLimit(rawEntry.limit);
          const lower = model.toLowerCase();
          let prevUpdatedAt = 0;
          for (const [k, v] of Array.from(current.modelLimits.entries())) {
            if (k.toLowerCase() === lower) {
              prevUpdatedAt = Math.max(prevUpdatedAt, v?.updatedAt || 0);
              current.modelLimits.delete(k);
            }
          }
          if (limit !== null) {
            const ts = nextTimestamp(prevUpdatedAt);
            current.modelLimits.set(model, { limit, updatedAt: ts });
          }
        };

        let touchedModelLimits = false;
        if (Object.hasOwn(patch, 'modelLimits') && Array.isArray(patch.modelLimits)) {
          for (const entry of patch.modelLimits) {
            applyModelLimitEntry(entry);
          }
          touchedModelLimits = true;
        }

        if (Object.hasOwn(patch, 'modelLimit') && patch.modelLimit) {
          applyModelLimitEntry(patch.modelLimit);
          touchedModelLimits = true;
        }

        if (touchedModelLimits) {
          current.modelLimits = pruneModelLimits(current.modelLimits, MAX_MODEL_LIMITS);
        }

        if (Object.hasOwn(patch, 'sessionLimit') && patch.sessionLimit) {
          const sid = validateSessionId(patch.sessionLimit.sessionId);
          const limit = validateCustomLimit(patch.sessionLimit.limit);
          const prevEntry = current.sessions.get(sid);
          const ts = nextTimestamp(prevEntry ? prevEntry.updatedAt : 0);
          if (limit === null) {
            current.sessions.delete(sid);
          } else {
            current.sessions.set(sid, { limit, updatedAt: ts });
          }
          current.sessions = pruneSessionOverrides(current.sessions, MAX_SESSION_OVERRIDES);
        }

        await writeStateUnlocked(current);
        try {
          const st = await fsOps.lstat(settingsPath);
          if (st.isSymbolicLink() || !st.isFile()) {
            readCache = null;
          } else {
            readCache = {
              mtimeMs: st.mtimeMs,
              ctimeMs: st.ctimeMs,
              size: st.size,
              ino: st.ino,
              state: current,
            };
          }
        } catch (statErr) {
          readCache = null;
          if (statErr?.code !== FS_ERROR_CODE.ENOENT) {
            process.stderr.write(
              `[json-settings-store] cache refresh stat warning: ${statErr?.message || String(statErr)}\n`,
            );
          }
        }

        return clonePublicSettings(current);
      });
    },
  };
}
