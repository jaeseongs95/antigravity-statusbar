import { RENDERER_ENUMS as E } from './enums.mjs';

/**
 * Adapter translating the Antigravity `AddonContextV3` capability handle (`addonHost`)
 * into the segregated `RendererHostPort` abstraction (DIP / LSP).
 *
 * AddonManifest.v4 / AddonContextV3 API-First Contract:
 * - Branches strictly on `ctx.env.surface`, `ctx.env.layoutMode`, and `ctx.env.capabilities`
 *   (NEVER inspects raw `hostProfileId`).
 * - Mounts the Tier-3 inline statusbar canvas via `ctx.ui.mountCanvas(slotId, opts)` and
 *   unmounts via `ctx.dom.unmountSlot(slotId)`.
 * - Delegates all popups, modals, settings pages, commands, toasts, storage, services,
 *   networking (`ctx.net.fetch`, `ctx.net.canFetch`), theme tokens, and AbortSignal lifecycle directly to `ctx`.
 * - Exposes `ctx.env.capabilities.hasStructuredDiagnostics` and `ctx.security.sanitizeError`
 *   provided by Extenra (`>= 6.0.0`) for Fail-Closed structured diagnostics.
 * - Never exposes `addonHost` on `window` or DOM and never creates raw `<style>` tags.
 *
 * @param {Record<string, unknown>} addonHost - Extenra `AddonContextV3` capability handle.
 * @param {string | { root?: string }} [slotSpec='antigravity-statusbar.root'] - Target statusbar slot identifier.
 * @returns {Record<string, unknown>} Frozen `RendererHostPort` facade.
 */
export function createAddonHostAdapter(addonHost, slotSpec = 'antigravity-statusbar.root') {
  if (!addonHost || typeof addonHost !== 'object') {
    throw new Error('ERR_MISSING_ADDON_HOST_CAPABILITY_HANDLE');
  }

  let rootSlotId = '';
  if (typeof slotSpec === 'string') {
    rootSlotId = slotSpec.trim();
  } else if (slotSpec && typeof slotSpec === 'object') {
    rootSlotId = typeof slotSpec.root === 'string' ? slotSpec.root.trim() : '';
  }

  if (!rootSlotId) {
    throw new Error('ERR_INVALID_SLOT_ID');
  }

  const isV3Context =
    addonHost.apiVersion === 3 &&
    Boolean(addonHost.ui && typeof addonHost.ui === 'object') &&
    Boolean(addonHost.lifecycle && typeof addonHost.lifecycle === 'object');

  if (!isV3Context) {
    throw new Error('ERR_UNSUPPORTED_ADDON_HOST_VERSION:expected_v3');
  }

  if (
    typeof addonHost.ui.mountCanvas !== 'function' ||
    typeof addonHost.ui.injectStyle !== 'function' ||
    typeof addonHost.ui.removeStyle !== 'function' ||
    typeof addonHost.lifecycle.onDispose !== 'function'
  ) {
    throw new Error('ERR_MISSING_ADDON_HOST_CAPABILITY_HANDLE');
  }

  const envObj = addonHost.env && typeof addonHost.env === 'object' ? addonHost.env : {};
  const surface = envObj.surface === E.HS.REMOTE_WEB ? E.HS.REMOTE_WEB : E.HS.DESKTOP;
  const hostVersion =
    typeof envObj.hostVersion === 'string' && envObj.hostVersion.trim()
      ? envObj.hostVersion.trim()
      : '';
  const capObj = {};
  for (const capKey of [
    'hasLocalLoopback',
    'hasRemoteHostBridge',
    'hasNetHttps',
    'hasConfigBridge',
    'hasSettingsBridge',
    'hasDocumentTransform',
    'hasStructuredDiagnostics',
  ]) {
    Object.defineProperty(capObj, capKey, {
      enumerable: true,
      get() {
        return Boolean(addonHost.env?.capabilities?.[capKey]);
      },
    });
  }
  const capabilities = Object.freeze(capObj);

  let lastMountTarget = undefined;

  const unmountRoot = () => {
    lastMountTarget = undefined;
    if (addonHost.dom && typeof addonHost.dom.unmountSlot === 'function') {
      return addonHost.dom.unmountSlot(rootSlotId);
    }
    return false;
  };

  const adapter = {
    pluginId:
      typeof addonHost.meta?.pluginId === 'string' && addonHost.meta.pluginId.trim()
        ? addonHost.meta.pluginId.trim()
        : 'antigravity-statusbar',
    pluginVersion:
      typeof addonHost.meta?.version === 'string' && addonHost.meta.version.trim()
        ? addonHost.meta.version.trim()
        : '',
    apiVersion: 3,
    schemaVersion: 4,
    surface,
    hostVersion,
    get layoutMode() {
      return addonHost.env?.layoutMode || E.HS.DESKTOP;
    },
    capabilities,
    slotId: rootSlotId,
    theme: addonHost.theme && typeof addonHost.theme === 'object' ? addonHost.theme : null,
    hostI18n: addonHost.i18n && typeof addonHost.i18n === 'object' ? addonHost.i18n : null,
    storage: addonHost.storage && typeof addonHost.storage === 'object' ? addonHost.storage : null,
    services: addonHost.services && typeof addonHost.services === 'object' ? addonHost.services : null,
    events: addonHost.events && typeof addonHost.events === 'object' ? addonHost.events : null,
    lifecycleSignal: addonHost.lifecycle.signal || null,
    mountSlot(parentEl) {
      const nextTarget = parentEl || null;
      if (lastMountTarget !== undefined && lastMountTarget !== nextTarget) {
        try {
          unmountRoot();
        } catch (err) {
          if (typeof console !== 'undefined' && typeof console.warn === 'function') {
            console.warn('[statusbar] hostAdapter.unmountRoot:', err?.code || err?.name || 'ERR');
          }
        }
      }
      const mounted = addonHost.ui.mountCanvas(
        rootSlotId,
        nextTarget
          ? { container: nextTarget }
          : surface === E.HS.REMOTE_WEB
            ? { fallbackToBody: true }
            : {},
      );
      lastMountTarget = mounted ? nextTarget : undefined;
      return mounted;
    },
    unmountSlot: unmountRoot,
    injectStyle(styleId, cssText, opts) {
      if (opts !== undefined) {
        return addonHost.ui.injectStyle(styleId, cssText, opts);
      }
      return addonHost.ui.injectStyle(styleId, cssText);
    },
    removeStyle(styleId) {
      return addonHost.ui.removeStyle(styleId);
    },
    onDispose(fn) {
      if (typeof fn === 'function') {
        addonHost.lifecycle.onDispose(fn);
      }
    },
  };

  const bindOpt = (src, entries) => {
    if (!src || typeof src !== 'object') return;
    for (let i = 0; i < entries.length; i += 1) {
      const entry = entries[i];
      const key = Array.isArray(entry) ? entry[0] : entry;
      const alias = Array.isArray(entry) ? entry[1] : entry;
      if (typeof src[key] === 'function') {
        adapter[alias] = (...args) => src[key](...args);
      }
    }
  };

  if ('isVisible' in addonHost.lifecycle) {
    adapter.isVisible = () => Boolean(addonHost.lifecycle.isVisible);
  }
  bindOpt(addonHost.lifecycle, [
    'addManagedListener',
    'onVisibilityChange',
    'whenDomReady',
    'setTimeout',
    'clearTimeout',
    'setInterval',
    'clearInterval',
    'createDisposableStore',
  ]);
  bindOpt(envObj, ['getRemoteBridgeState', 'onRemoteBridgeChange', 'openExternal']);
  bindOpt(addonHost.updates, [
    ['getStatus', 'getUpdateStatus'],
    ['check', 'checkForUpdate'],
    ['requestUpdate', 'requestPluginUpdate'],
    ['onStatusChange', 'onUpdateStatusChange'],
  ]);
  bindOpt(addonHost.dom, ['queryAnchor', 'listAnchors', 'observeMutations', 'isElementInsideIgnored']);
  bindOpt(addonHost.security, ['redactText', 'sanitizeError']);
  bindOpt(addonHost.clipboard, [['writeText', 'writeClipboardText']]);
  bindOpt(addonHost.files, ['exportText', 'importText']);
  bindOpt(addonHost.ui, [
    'showToast',
    'confirm',
    'openPopup',
    'openModal',
    'openPanel',
    'openHostBridgeDialog',
    'createStyleElementSafe',
    'registerCommand',
    'registerSettingsPage',
  ]);
  bindOpt(addonHost.net, [
    'canFetch',
    ['fetch', 'netFetch'],
    'resolvePort',
    'allocatePort',
    'releasePort',
    'listPorts',
  ]);

  // Forward Extenra v3.0.3+ settingsBridge namespace (trusted plugins declaring settingsBridge)
  const sb = addonHost.settingsBridge;
  if (sb && typeof sb === 'object') {
    const getFn = typeof sb.getSnapshot === 'function' ? sb.getSnapshot : sb.getSettings;
    const subFn = typeof sb.onDidChange === 'function' ? sb.onDidChange : sb.onSettingsChange;
    const saveFn = typeof sb.save === 'function' ? sb.save : sb.saveSettings;
    if (typeof getFn === 'function') adapter.getSettings = () => getFn.call(sb);
    if (typeof subFn === 'function') adapter.onSettingsChange = (cb) => subFn.call(sb, cb);
    if (typeof saveFn === 'function') adapter.saveSettings = (data) => saveFn.call(sb, data);
  }

  return Object.freeze(adapter);
}
