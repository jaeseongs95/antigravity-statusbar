/**
 * Add-on & well-known `host.statusbar` service item registry implementing `AddonRegistryPort` (SRP / OCP).
 *
 * - Provides the `host.statusbar` well-known service (`registerItem`, `updateItem`, `removeItem`)
 *   so other v3 plugins calling `ctx.ui.registerStatusItem(...)` render natively on this statusbar.
 * - Enforces strict identifier validation (forbidding `:` and prototype keys), bounded item/field caps,
 *   and per-registration unforgeable Symbol ownership handles/tokens on register, update, and remove (SEC-02).
 * - Never exposes an unauthenticated World 998 `window.statusbarAddons` global; peer plugins must
 *   use Extenra's capability-gated `ctx.ui.registerStatusItem(...)` broker.
 *
 * @typedef {object} AddonRegistryPort
 * @property {(descriptor: Record<string, unknown>) => Readonly<{ id: string, ownerToken: symbol, unregister: () => boolean, dispose: () => boolean }> | false} register
 * @property {(id: string, ownerToken?: symbol) => boolean} unregister
 * @property {(id: string) => boolean} removeRuntime
 * @property {() => Array<Record<string, unknown>>} list
 * @property {(id: string, enabled: boolean) => Promise<boolean>} setEnabled
 * @property {(settings: Record<string, unknown>) => void} applyPersistedSettings
 * @property {() => Array<Record<string, unknown>>} getSortedPersisted
 * @property {() => Array<Record<string, unknown>>} getSortedRuntime
 * @property {() => { left: Array<Record<string, unknown>>, right: Array<Record<string, unknown>> }} getSortedDelegatedItems
 * @property {(id: string) => boolean} isRuntimeDisabled
 * @property {Readonly<{ registerItem: (...args: unknown[]) => unknown, updateItem: (...args: unknown[]) => boolean, removeItem: (...args: unknown[]) => boolean }>} statusbarService
 * @property {() => void} clear
 * @property {() => number} getVersion
 */

import { RENDERER_ENUMS as E } from './enums.mjs';

/**
 * Creates the add-on and delegated `host.statusbar` item registry.
 *
 * @param {{ api: Record<string, unknown>, onChange?: () => void }} deps
 * @returns {AddonRegistryPort}
 */
export function createAddonRegistry({ api, onChange }) {
  const MAX_RUNTIME_BUTTONS = 24;
  const MAX_DELEGATED_ITEMS_PER_PLUGIN = 8;
  const MAX_DELEGATED_ITEMS_TOTAL = 32;
  const RUNTIME_ID_RE = /^[A-Za-z0-9_-]{1,48}$/;
  const DELEGATED_SEGMENT_RE = /^[A-Za-z0-9._-]{1,64}$/;
  const FORBIDDEN_IDS = new Set(['__proto__', 'constructor', 'prototype']);

  const runtimeButtons = new Map(); // id -> { ..., ownerToken }
  const delegatedItems = new Map(); // `${pluginId}:${id}` -> { ..., ownerToken }
  let customButtons = [];
  let disabledRuntimeAddonIds = new Set();
  let version = 0;

  function bumpVersion() {
    version += 1;
  }

  function notify() {
    bumpVersion();
    if (typeof onChange === 'function') {
      onChange();
    }
  }

  function isValidDelegatedSegment(raw) {
    if (typeof raw !== 'string') return false;
    const trimmed = raw.trim();
    return Boolean(trimmed && !FORBIDDEN_IDS.has(trimmed) && DELEGATED_SEGMENT_RE.test(trimmed));
  }

  function countDelegatedByPlugin(pluginId) {
    let count = 0;
    for (const item of delegatedItems.values()) {
      if (item.pluginId === pluginId) count += 1;
    }
    return count;
  }

  function register(def) {
    if (!def || typeof def !== 'object') return false;
    const id = typeof def.id === 'string' ? def.id.trim() : '';
    const label = typeof def.label === 'string' ? def.label.trim() : '';
    if (
      !id ||
      FORBIDDEN_IDS.has(id) ||
      !RUNTIME_ID_RE.test(id) ||
      !label ||
      typeof def.onClick !== 'function'
    ) {
      return false;
    }
    const existing = runtimeButtons.get(id);
    if (existing) {
      if (!def.ownerToken || def.ownerToken !== existing.ownerToken) {
        return false;
      }
    } else if (runtimeButtons.size >= MAX_RUNTIME_BUTTONS) {
      return false;
    }
    const ownerToken = existing ? existing.ownerToken : Symbol(`statusbar-runtime:${id}`);
    runtimeButtons.set(id, {
      id,
      label: label.slice(0, 24),
      title: typeof def.title === 'string' ? def.title.slice(0, 200) : '',
      description: typeof def.description === 'string' ? def.description.slice(0, 120) : '',
      order: typeof def.order === 'number' && Number.isFinite(def.order) ? def.order : 100,
      source:
        typeof def.source === 'string' && def.source.trim()
          ? def.source.trim().slice(0, 32)
          : E.AS.P,
      onClick: def.onClick,
      ownerToken,
    });
    notify();
    return Object.freeze({
      id,
      ownerToken,
      unregister() {
        return unregister(id, ownerToken);
      },
      dispose() {
        return unregister(id, ownerToken);
      },
    });
  }

  function unregister(id, ownerToken) {
    const key = String(id || '').trim();
    const existing = runtimeButtons.get(key);
    if (!existing) return false;
    if (!ownerToken || existing.ownerToken !== ownerToken) return false;
    runtimeButtons.delete(key);
    notify();
    return true;
  }

  function removeRuntime(id) {
    const key = String(id || '').trim();
    if (!runtimeButtons.delete(key)) return false;
    notify();
    return true;
  }

  function registerDelegatedItem(spec) {
    if (!spec || typeof spec !== 'object') {
      throw new Error('ERR_INVALID_STATUS_ITEM_SPEC');
    }
    const pluginId = typeof spec.pluginId === 'string' ? spec.pluginId.trim() : '';
    const id = typeof spec.id === 'string' ? spec.id.trim() : '';
    if (!isValidDelegatedSegment(pluginId) || !isValidDelegatedSegment(id)) {
      throw new Error('ERR_INVALID_STATUS_ITEM_ID');
    }
    const key = `${pluginId}:${id}`;
    const existing = delegatedItems.get(key);
    if (existing) {
      if (!spec.ownerToken || spec.ownerToken !== existing.ownerToken) {
        throw new Error('ERR_STATUS_ITEM_OWNERSHIP_DENIED');
      }
    } else if (
      delegatedItems.size >= MAX_DELEGATED_ITEMS_TOTAL ||
      countDelegatedByPlugin(pluginId) >= MAX_DELEGATED_ITEMS_PER_PLUGIN
    ) {
      throw new Error('ERR_STATUS_ITEM_LIMIT_EXCEEDED');
    }
    const ownerToken = existing ? existing.ownerToken : Symbol(`statusbar-item:${key}`);
    const priorityNum = Number(spec.priority);
    delegatedItems.set(key, {
      key,
      pluginId,
      id,
      label: String(spec.label || id).slice(0, 48),
      icon: typeof spec.icon === 'string' ? spec.icon.slice(0, 8) : '',
      tooltip: typeof spec.tooltip === 'string' ? spec.tooltip.slice(0, 200) : '',
      badge: spec.badge !== undefined && spec.badge !== null ? String(spec.badge).slice(0, 16) : '',
      align: spec.align === E.SL.L ? E.SL.L : E.SL.R,
      priority: Number.isFinite(priorityNum) ? priorityNum : 100,
      onClick: typeof spec.onClick === 'function' ? spec.onClick : null,
      ownerToken,
    });
    notify();
    return Object.freeze({
      ownerToken,
      update(patch) {
        return updateDelegatedItem(pluginId, id, patch, ownerToken);
      },
      dispose() {
        return removeDelegatedItem(pluginId, id, ownerToken);
      },
    });
  }

  function updateDelegatedItem(pluginId, id, patch, ownerToken) {
    const cleanPluginId = typeof pluginId === 'string' ? pluginId.trim() : '';
    const cleanId = typeof id === 'string' ? id.trim() : '';
    if (!isValidDelegatedSegment(cleanPluginId) || !isValidDelegatedSegment(cleanId)) {
      return false;
    }
    const key = `${cleanPluginId}:${cleanId}`;
    const existing = delegatedItems.get(key);
    if (!existing || !patch || typeof patch !== 'object') return false;
    if (!ownerToken || existing.ownerToken !== ownerToken) return false;
    if (patch.label !== undefined) existing.label = String(patch.label || existing.id).slice(0, 48);
    if (patch.icon !== undefined) existing.icon = typeof patch.icon === 'string' ? patch.icon.slice(0, 8) : '';
    if (patch.tooltip !== undefined) existing.tooltip = typeof patch.tooltip === 'string' ? patch.tooltip.slice(0, 200) : '';
    if (patch.badge !== undefined) {
      existing.badge = patch.badge === null ? '' : String(patch.badge).slice(0, 16);
    }
    if (patch.priority !== undefined) {
      const p = Number(patch.priority);
      if (Number.isFinite(p)) existing.priority = p;
    }
    notify();
    return true;
  }

  function removeDelegatedItem(pluginId, id, ownerToken) {
    const cleanPluginId = typeof pluginId === 'string' ? pluginId.trim() : '';
    const cleanId = typeof id === 'string' ? id.trim() : '';
    if (!isValidDelegatedSegment(cleanPluginId) || !isValidDelegatedSegment(cleanId)) {
      return false;
    }
    const key = `${cleanPluginId}:${cleanId}`;
    const existing = delegatedItems.get(key);
    if (!existing) return false;
    if (!ownerToken || existing.ownerToken !== ownerToken) return false;
    delegatedItems.delete(key);
    notify();
    return true;
  }

  function getSortedDelegatedItems() {
    const sorted = Array.from(delegatedItems.values()).sort((a, b) => {
      if (a.priority !== b.priority) return a.priority - b.priority;
      if (a.pluginId !== b.pluginId) return a.pluginId.localeCompare(b.pluginId);
      return a.id.localeCompare(b.id);
    });
    return {
      left: sorted.filter((it) => it.align === E.SL.L),
      right: sorted.filter((it) => it.align !== E.SL.L),
    };
  }

  function list() {
    return [
      ...customButtons.map((b) => ({
        id: b.id,
        label: b.label,
        source: b.source || E.AS.A,
        enabled: b.enabled !== false,
        runtime: false,
        delegated: false,
      })),
      ...Array.from(runtimeButtons.values()).map((r) => ({
        id: r.id,
        label: r.label,
        source: r.source || E.AS.P,
        enabled: !disabledRuntimeAddonIds.has(r.id),
        runtime: true,
        delegated: false,
      })),
      ...Array.from(delegatedItems.values()).map((d) => ({
        id: d.key,
        label: d.label,
        source: d.pluginId,
        enabled: true,
        runtime: true,
        delegated: true,
      })),
    ];
  }

  function applyPersistedSettings(settings) {
    if (!settings || typeof settings !== 'object') return;
    let changed = false;
    if (Array.isArray(settings.customButtons)) {
      customButtons = settings.customButtons;
      changed = true;
    }
    if (Array.isArray(settings.disabledRuntimeAddonIds)) {
      disabledRuntimeAddonIds = new Set(settings.disabledRuntimeAddonIds);
      changed = true;
    }
    if (changed) {
      bumpVersion();
    }
  }

  async function setEnabled(id, enabled) {
    const targetId = String(id || '').trim();
    if (!targetId) return false;
    const isRuntime = runtimeButtons.has(targetId);
    try {
      const updated = await api.post(E.AP.ADDONS_TOGGLE, {
        id: targetId,
        enabled: Boolean(enabled),
        runtime: isRuntime,
      });
      applyPersistedSettings(updated);
      notify();
      return true;
    } catch (toggleErr) {
      if (typeof console !== 'undefined' && typeof console.warn === 'function') {
        console.warn('[statusbar] addon toggle failed:', toggleErr?.message || toggleErr);
      }
      return false;
    }
  }

  function getSortedPersisted() {
    return customButtons.toSorted(
      (a, b) => (a.order ?? 100) - (b.order ?? 100) || a.id.localeCompare(b.id),
    );
  }

  function getSortedRuntime() {
    return Array.from(runtimeButtons.values()).sort(
      (a, b) => (a.order ?? 100) - (b.order ?? 100) || a.id.localeCompare(b.id),
    );
  }

  function isRuntimeDisabled(id) {
    return disabledRuntimeAddonIds.has(id);
  }

  function clear() {
    runtimeButtons.clear();
    delegatedItems.clear();
    customButtons = [];
    disabledRuntimeAddonIds.clear();
    bumpVersion();
  }

  function getVersion() {
    return version;
  }

  const statusbarService = Object.freeze({
    registerItem: registerDelegatedItem,
    updateItem: updateDelegatedItem,
    removeItem: removeDelegatedItem,
  });

  return Object.freeze({
    register,
    unregister,
    removeRuntime,
    list,
    setEnabled,
    applyPersistedSettings,
    getSortedPersisted,
    getSortedRuntime,
    getSortedDelegatedItems,
    isRuntimeDisabled,
    statusbarService,
    clear,
    getVersion,
  });
}
