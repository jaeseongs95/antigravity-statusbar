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
 *   provided by Extenra (`>= 6.1.0`) for Fail-Closed structured diagnostics.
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

  const lc = addonHost.lifecycle;
  if ('isVisible' in lc) {
    adapter.isVisible = () => Boolean(lc.isVisible);
  }
  if (typeof lc.addManagedListener === 'function') {
    adapter.addManagedListener = (target, type, listener, opts) => lc.addManagedListener(target, type, listener, opts);
  }
  if (typeof lc.onVisibilityChange === 'function') {
    adapter.onVisibilityChange = (cb) => lc.onVisibilityChange(cb);
  }
  if (typeof lc.whenDomReady === 'function') {
    adapter.whenDomReady = () => lc.whenDomReady();
  }
  if (typeof lc.setTimeout === 'function') {
    adapter.setTimeout = (fn, delayMs) => lc.setTimeout(fn, delayMs);
  }
  if (typeof lc.clearTimeout === 'function') {
    adapter.clearTimeout = (id) => lc.clearTimeout(id);
  }
  if (typeof lc.setInterval === 'function') {
    adapter.setInterval = (fn, intervalMs) => lc.setInterval(fn, intervalMs);
  }
  if (typeof lc.clearInterval === 'function') {
    adapter.clearInterval = (id) => lc.clearInterval(id);
  }
  if (typeof lc.createDisposableStore === 'function') {
    adapter.createDisposableStore = () => lc.createDisposableStore();
  }

  if (typeof envObj.getRemoteBridgeState === 'function') {
    adapter.getRemoteBridgeState = () => envObj.getRemoteBridgeState();
  }
  if (typeof envObj.onRemoteBridgeChange === 'function') {
    adapter.onRemoteBridgeChange = (cb) => envObj.onRemoteBridgeChange(cb);
  }
  if (typeof envObj.openExternal === 'function') {
    adapter.openExternal = (url) => envObj.openExternal(url);
  }

  const updates = addonHost.updates && typeof addonHost.updates === 'object' ? addonHost.updates : null;
  if (updates) {
    if (typeof updates.getStatus === 'function') adapter.getUpdateStatus = () => updates.getStatus();
    if (typeof updates.check === 'function') adapter.checkForUpdate = () => updates.check();
    if (typeof updates.requestUpdate === 'function') adapter.requestPluginUpdate = () => updates.requestUpdate();
    if (typeof updates.onStatusChange === 'function') adapter.onUpdateStatusChange = (cb) => updates.onStatusChange(cb);
  }

  const dom = addonHost.dom && typeof addonHost.dom === 'object' ? addonHost.dom : null;
  if (dom) {
    if (typeof dom.queryAnchor === 'function') adapter.queryAnchor = (key) => dom.queryAnchor(key);
    if (typeof dom.listAnchors === 'function') adapter.listAnchors = () => dom.listAnchors();
    if (typeof dom.observeMutations === 'function') {
      adapter.observeMutations = (target, cb, opts) => dom.observeMutations(target, cb, opts);
    }
    if (typeof dom.isElementInsideIgnored === 'function') {
      adapter.isElementInsideIgnored = (node, opts) => dom.isElementInsideIgnored(node, opts);
    }
  }

  const sec = addonHost.security && typeof addonHost.security === 'object' ? addonHost.security : null;
  if (sec) {
    if (typeof sec.redactText === 'function') adapter.redactText = (text) => sec.redactText(text);
    if (typeof sec.sanitizeError === 'function') adapter.sanitizeError = (err, opts) => sec.sanitizeError(err, opts);
  }

  const clip = addonHost.clipboard && typeof addonHost.clipboard === 'object' ? addonHost.clipboard : null;
  if (clip && typeof clip.writeText === 'function') {
    adapter.writeClipboardText = (text) => clip.writeText(text);
  }

  const files = addonHost.files && typeof addonHost.files === 'object' ? addonHost.files : null;
  if (files) {
    if (typeof files.exportText === 'function') adapter.exportText = (opts) => files.exportText(opts);
    if (typeof files.importText === 'function') adapter.importText = (opts) => files.importText(opts);
  }

  const ui = addonHost.ui;
  if (typeof ui.showToast === 'function') adapter.showToast = (opts) => ui.showToast(opts);
  if (typeof ui.confirm === 'function') adapter.confirm = (opts) => ui.confirm(opts);
  if (typeof ui.openPopup === 'function') adapter.openPopup = (opts) => ui.openPopup(opts);
  if (typeof ui.openModal === 'function') adapter.openModal = (opts) => ui.openModal(opts);
  if (typeof ui.openPanel === 'function') adapter.openPanel = (opts) => ui.openPanel(opts);
  if (typeof ui.openHostBridgeDialog === 'function') adapter.openHostBridgeDialog = () => ui.openHostBridgeDialog();
  if (typeof ui.createStyleElementSafe === 'function') {
    adapter.createStyleElementSafe = (cssText) => ui.createStyleElementSafe(cssText);
  }
  if (typeof ui.registerCommand === 'function') {
    adapter.registerCommand = (commandId, spec) => ui.registerCommand(commandId, spec);
  }
  if (typeof ui.registerSettingsPage === 'function') {
    adapter.registerSettingsPage = (spec) => ui.registerSettingsPage(spec);
  }

  const net = addonHost.net && typeof addonHost.net === 'object' ? addonHost.net : null;
  if (net) {
    if (typeof net.canFetch === 'function') adapter.canFetch = (url, opts) => net.canFetch(url, opts);
    if (typeof net.fetch === 'function') adapter.netFetch = (url, init) => net.fetch(url, init);
    if (typeof net.resolvePort === 'function') adapter.resolvePort = (target) => net.resolvePort(target);
    if (typeof net.allocatePort === 'function') adapter.allocatePort = (target, opts) => net.allocatePort(target, opts);
    if (typeof net.releasePort === 'function') adapter.releasePort = (target) => net.releasePort(target);
    if (typeof net.listPorts === 'function') adapter.listPorts = () => net.listPorts();
  }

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
