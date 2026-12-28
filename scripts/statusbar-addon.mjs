#!/usr/bin/env node
/**
 * Standard CLI for managing StatusbarAddon.v1 add-ons.
 * Used by AI agents or external tools to attach, enable/disable, remove, or list
 * buttons on the statusbar via the atomic lock-protected settings store.
 *
 * Usage:
 *   node scripts/statusbar-addon.mjs list
 *   node scripts/statusbar-addon.mjs add --id plan --label plan --command "/plan" [--description "..."] [--order 100] [--source agent]
 *   node scripts/statusbar-addon.mjs toggle --id plan --enabled false [--runtime]
 *   node scripts/statusbar-addon.mjs remove --id plan
 */

import { realpathSync, statSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  assertSupportedNodeVersion,
  enforceEntrypointNodeVersion,
  isCliEntrypoint,
} from '../src/core/node-version-guard.mjs';

const isMain = isCliEntrypoint(fileURLToPath(import.meta.url), process.argv[1], {
  realpathSync: realpathSync.native || realpathSync,
  statSync,
  resolvePath: path.resolve,
});
enforceEntrypointNodeVersion({ label: 'statusbar-addon', isCli: isMain });

const [
  { resolveSafeLocalPath },
  { createJsonSettingsStore },
  { validateAddonDescriptor, validateAddonId },
] = await Promise.all([
  import('../src/adapters/shared/fs-safety.mjs'),
  import('../src/adapters/storage/json-settings-store.mjs'),
  import('../src/core/model/context-policy.mjs'),
]);

const BOOLEAN_FLAGS = new Set(['runtime']);
const VALUE_FLAGS = new Set([
  'data-dir',
  'id',
  'label',
  'command',
  'description',
  'slot',
  'order',
  'enabled',
  'source',
]);
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function parseCliArgs(argv, defaultAction) {
  const action = argv[0] || defaultAction;
  const flags = Object.create(null);
  for (let i = 1; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token.startsWith('--')) {
      throw new Error(`Unexpected positional argument: ${token}`);
    }
    const key = token.slice(2);
    if (!key || FORBIDDEN_KEYS.has(key)) {
      throw new Error(`Invalid flag: ${token}`);
    }
    if (BOOLEAN_FLAGS.has(key)) {
      flags[key] = true;
      continue;
    }
    if (!VALUE_FLAGS.has(key)) {
      throw new Error(`Unknown flag: --${key}`);
    }
    const next = argv[i + 1];
    const invalidFlagValue =
      next === undefined ||
      next.includes('\0') ||
      (key === 'order' ? next.startsWith('--') : next.startsWith('-'));
    if (invalidFlagValue) {
      throw new Error(`Flag --${key} requires a valid value.`);
    }
    flags[key] = next;
    i += 1;
  }
  return { action, flags };
}

function parseStrictEnabled(raw, defaultValue = null) {
  if (raw === undefined) {
    if (defaultValue !== null) return defaultValue;
    throw new Error('Flag --enabled requires one of: true, false, 1, 0.');
  }
  const normalized = String(raw).trim().toLowerCase();
  if (normalized === 'true' || normalized === '1') return true;
  if (normalized === 'false' || normalized === '0') return false;
  throw new Error(`Invalid --enabled value "${raw}". Expected true, false, 1, or 0.`);
}

function resolveDefaultDataDir(explicitDir, env = process.env) {
  if (explicitDir !== undefined) {
    if (typeof explicitDir !== 'string' || !explicitDir.trim()) {
      throw new Error('Flag --data-dir requires a non-empty directory path.');
    }
    return resolveSafeLocalPath(explicitDir, 'Flag --data-dir requires a valid safe local directory path.');
  }
  if (env && env.ANTIGRAVITY_PLUGIN_DATA_DIR) {
    const envDir = env.ANTIGRAVITY_PLUGIN_DATA_DIR;
    if (envDir.includes('\0')) {
      throw new Error('ANTIGRAVITY_PLUGIN_DATA_DIR cannot contain null bytes.');
    }
    return resolveSafeLocalPath(envDir, 'ANTIGRAVITY_PLUGIN_DATA_DIR must be a valid safe local directory path.');
  }
  return path.join(os.homedir(), '.gemini', 'config', 'plugins', 'antigravity-statusbar', 'data');
}

/**
 * Executes a `StatusbarAddon.v1` CLI action (`list`, `add`/`upsert`, `toggle`, or `remove`/`delete`)
 * against the atomic lock-protected settings store.
 *
 * @param {string[]} argv
 * @param {{ env?: Record<string, string | undefined>, nodeVersion?: string }} [options]
 * @returns {Promise<Record<string, unknown>>}
 */
export async function runAddonCli(argv, { env = process.env, nodeVersion } = {}) {
  assertSupportedNodeVersion(nodeVersion);
  const { ADDON_SLOT, ADDON_SOURCE, CLI_ACTION } = await import('../src/core/model/enums.mjs');
  const { action, flags } = parseCliArgs(argv, CLI_ACTION.LIST);
  const dataDir = resolveDefaultDataDir(flags['data-dir'], env);
  const store = createJsonSettingsStore({ dataDir });

  if (action === CLI_ACTION.LIST) {
    const current = await store.read();
    return {
      ok: true,
      action: CLI_ACTION.LIST,
      dataDir,
      addons: current.customButtons,
      disabledRuntimeAddonIds: current.disabledRuntimeAddonIds,
    };
  }

  if (action === CLI_ACTION.ADD || action === CLI_ACTION.UPSERT) {
    const slot = flags.slot === undefined ? ADDON_SLOT.RIGHT : flags.slot;
    if (slot !== ADDON_SLOT.LEFT && slot !== ADDON_SLOT.RIGHT) {
      throw new Error(`Invalid --slot value "${slot}". Expected ${ADDON_SLOT.LEFT} or ${ADDON_SLOT.RIGHT}.`);
    }
    let order = 100;
    if (flags.order !== undefined) {
      const parsedOrder = Number(flags.order);
      if (!Number.isFinite(parsedOrder)) {
        throw new Error(`Invalid --order value "${flags.order}". Expected a finite number.`);
      }
      order = parsedOrder;
    }
    const allowedSources = Object.values(ADDON_SOURCE);
    const source = flags.source === undefined ? ADDON_SOURCE.AGENT : String(flags.source);
    if (!allowedSources.includes(source)) {
      throw new Error(`Invalid --source value "${source}". Expected one of: ${allowedSources.join(', ')}.`);
    }
    const descriptor = validateAddonDescriptor({
      id: flags.id,
      label: flags.label,
      command: flags.command,
      description: typeof flags.description === 'string' ? flags.description : '',
      slot,
      order,
      enabled: parseStrictEnabled(flags.enabled, true),
      source,
    });
    const updated = await store.update({ addonUpsert: descriptor });
    return { ok: true, action: CLI_ACTION.UPSERT, addon: descriptor, addons: updated.customButtons };
  }

  if (action === CLI_ACTION.TOGGLE) {
    const id = validateAddonId(flags.id);
    const enabled = parseStrictEnabled(flags.enabled, null);
    const isRuntime = Boolean(flags.runtime);
    const updated = await store.update({
      addonToggle: { id, enabled, runtime: isRuntime },
    });
    if (isRuntime) {
      return {
        ok: true,
        action: CLI_ACTION.TOGGLE,
        id,
        enabled,
        runtime: true,
        disabledRuntimeAddonIds: updated.disabledRuntimeAddonIds,
      };
    }
    return { ok: true, action: CLI_ACTION.TOGGLE, id, enabled, runtime: false, addons: updated.customButtons };
  }

  if (action === CLI_ACTION.REMOVE || action === CLI_ACTION.DELETE) {
    const id = validateAddonId(flags.id);
    const updated = await store.update({ addonRemove: { id } });
    return { ok: true, action: CLI_ACTION.REMOVE, id, addons: updated.customButtons };
  }

  throw new Error(`Unknown action "${action}". Expected list, add, toggle, or remove.`);
}

if (isMain) {
  runAddonCli(process.argv.slice(2))
    .then((res) => {
      process.stdout.write(`${JSON.stringify(res, null, 2)}\n`);
    })
    .catch((err) => {
      process.stderr.write(`[statusbar-addon] failed: ${err?.message || String(err)}\n`);
      process.exit(1);
    });
}
