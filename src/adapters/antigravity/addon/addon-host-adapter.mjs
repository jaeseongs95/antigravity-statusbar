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
    throw new Error(E.CE.MCH);
  }
  const ownHas = Object.hasOwn;
  const hasOwn = (obj, key) => obj !== null && (typeof obj === 'object' || typeof obj === 'function') && ownHas(obj, key);
  const trimSafe = (raw) => {
    if (typeof raw !== 'string') return '';
    let s = 0;
    let e = raw.length;
    while (s < e) {
      const ch = raw[s];
      if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r' || ch === '\f' || ch === '\v' || ch === '\u00a0' || ch === '\ufeff') s += 1;
      else break;
    }
    while (e > s) {
      const ch = raw[e - 1];
      if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r' || ch === '\f' || ch === '\v' || ch === '\u00a0' || ch === '\ufeff') e -= 1;
      else break;
    }
    if (s === 0 && e === raw.length) return raw;
    let out = '';
    for (let i = s; i < e; i += 1) out += raw[i];
    return out;
  };

  let rootSlotId = '';
  if (typeof slotSpec === 'string') {
    rootSlotId = trimSafe(slotSpec);
  } else if (slotSpec && typeof slotSpec === 'object') {
    const rawRoot = (hasOwn(slotSpec, 'root') ? slotSpec.root : undefined);
    rootSlotId = typeof rawRoot === 'string' ? trimSafe(rawRoot) : '';
  }

  if (!rootSlotId) {
    throw new Error('ERR_INVALID_SLOT_ID');
  }

  const ui = (hasOwn(addonHost, 'ui') && addonHost.ui && typeof addonHost.ui === 'object' ? addonHost.ui : null);
  const lc = (hasOwn(addonHost, 'lifecycle') && addonHost.lifecycle && typeof addonHost.lifecycle === 'object' ? addonHost.lifecycle : null);
  const isV3Context = (hasOwn(addonHost, 'apiVersion') ? addonHost.apiVersion : undefined) === 3 && Boolean(ui) && Boolean(lc);

  if (!isV3Context) {
    throw new Error('ERR_UNSUPPORTED_ADDON_HOST_VERSION:expected_v3');
  }

  if (
    !(hasOwn(ui, 'mountCanvas') && typeof ui.mountCanvas === 'function' ? ui.mountCanvas : null) ||
    !(hasOwn(ui, 'injectStyle') && typeof ui.injectStyle === 'function' ? ui.injectStyle : null) ||
    !(hasOwn(ui, 'removeStyle') && typeof ui.removeStyle === 'function' ? ui.removeStyle : null) ||
    !(hasOwn(lc, 'onDispose') && typeof lc.onDispose === 'function' ? lc.onDispose : null)
  ) {
    throw new Error(E.CE.MCH);
  }

  const envObj = (hasOwn(addonHost, 'env') && addonHost.env && typeof addonHost.env === 'object' ? addonHost.env : null) || Object.create(null);
  const surface = (hasOwn(envObj, 'surface') ? envObj.surface : undefined) === E.HS.REMOTE_WEB ? E.HS.REMOTE_WEB : E.HS.DESKTOP;
  const rawHostVersion = (hasOwn(envObj, 'hostVersion') ? envObj.hostVersion : undefined);
  const hostVersion = typeof rawHostVersion === 'string' ? trimSafe(rawHostVersion) : '';
  const capObj = Object.create(null);
  const readCaps = () => {
    const curEnv = hasOwn(addonHost, 'env') && addonHost.env && typeof addonHost.env === 'object' ? addonHost.env : null;
    return curEnv && hasOwn(curEnv, 'capabilities') && curEnv.capabilities && typeof curEnv.capabilities === 'object'
      ? curEnv.capabilities
      : null;
  };
  Object.defineProperty(capObj, 'hasLocalLoopback', {
    enumerable: true,
    get() {
      const c = readCaps();
      return Boolean(c && hasOwn(c, 'hasLocalLoopback') && c.hasLocalLoopback);
    },
  });
  Object.defineProperty(capObj, 'hasRemoteHostBridge', {
    enumerable: true,
    get() {
      const c = readCaps();
      return Boolean(c && hasOwn(c, 'hasRemoteHostBridge') && c.hasRemoteHostBridge);
    },
  });
  Object.defineProperty(capObj, 'hasNetHttps', {
    enumerable: true,
    get() {
      const c = readCaps();
      return Boolean(c && hasOwn(c, 'hasNetHttps') && c.hasNetHttps);
    },
  });
  Object.defineProperty(capObj, 'hasConfigBridge', {
    enumerable: true,
    get() {
      const c = readCaps();
      return Boolean(c && hasOwn(c, 'hasConfigBridge') && c.hasConfigBridge);
    },
  });
  Object.defineProperty(capObj, 'hasSettingsBridge', {
    enumerable: true,
    get() {
      const c = readCaps();
      return Boolean(c && hasOwn(c, 'hasSettingsBridge') && c.hasSettingsBridge);
    },
  });
  Object.defineProperty(capObj, 'hasDocumentTransform', {
    enumerable: true,
    get() {
      const c = readCaps();
      return Boolean(c && hasOwn(c, 'hasDocumentTransform') && c.hasDocumentTransform);
    },
  });
  Object.defineProperty(capObj, 'hasStructuredDiagnostics', {
    enumerable: true,
    get() {
      const c = readCaps();
      return Boolean(c && hasOwn(c, 'hasStructuredDiagnostics') && c.hasStructuredDiagnostics);
    },
  });
  const capabilities = Object.freeze(capObj);

  let lastMountTarget = undefined;

  const unmountRoot = () => {
    lastMountTarget = undefined;
    const domNs = (hasOwn(addonHost, 'dom') && addonHost.dom && typeof addonHost.dom === 'object' ? addonHost.dom : null);
    const unmountFn = (hasOwn(domNs, 'unmountSlot') && typeof domNs.unmountSlot === 'function' ? domNs.unmountSlot : null);
    if (unmountFn) {
      return domNs.unmountSlot(rootSlotId);
    }
    return false;
  };

  const metaObj = (hasOwn(addonHost, 'meta') && addonHost.meta && typeof addonHost.meta === 'object' ? addonHost.meta : null);
  const rawPluginId = (hasOwn(metaObj, 'pluginId') ? metaObj.pluginId : undefined);
  const rawPluginVersion = (hasOwn(metaObj, 'version') ? metaObj.version : undefined);

  const adapter = {
    pluginId:
      typeof rawPluginId === 'string' && trimSafe(rawPluginId)
        ? trimSafe(rawPluginId)
        : 'antigravity-statusbar',
    pluginVersion:
      typeof rawPluginVersion === 'string' && trimSafe(rawPluginVersion)
        ? trimSafe(rawPluginVersion)
        : '',
    apiVersion: 3,
    schemaVersion: 4,
    surface,
    hostVersion,
    get layoutMode() {
      const curEnv = (hasOwn(addonHost, 'env') && addonHost.env && typeof addonHost.env === 'object' ? addonHost.env : null);
      return (hasOwn(curEnv, 'layoutMode') ? curEnv.layoutMode : undefined) || E.HS.DESKTOP;
    },
    capabilities,
    slotId: rootSlotId,
    theme: (hasOwn(addonHost, 'theme') && addonHost.theme && typeof addonHost.theme === 'object' ? addonHost.theme : null),
    hostI18n: (hasOwn(addonHost, 'i18n') && addonHost.i18n && typeof addonHost.i18n === 'object' ? addonHost.i18n : null),
    storage: (hasOwn(addonHost, 'storage') && addonHost.storage && typeof addonHost.storage === 'object' ? addonHost.storage : null),
    services: (hasOwn(addonHost, 'services') && addonHost.services && typeof addonHost.services === 'object' ? addonHost.services : null),
    events: (hasOwn(addonHost, 'events') && addonHost.events && typeof addonHost.events === 'object' ? addonHost.events : null),
    lifecycleSignal: (hasOwn(lc, 'signal') ? lc.signal : undefined) || null,
    mountSlot(parentEl) {
      const nextTarget = parentEl || null;
      if (lastMountTarget !== undefined && lastMountTarget !== nextTarget) {
        try {
          unmountRoot();
        } catch (err) {
          if (typeof console !== 'undefined' && typeof console.warn === 'function') {
            console.warn('[statusbar] hostAdapter.unmountRoot:', (hasOwn(err, 'code') ? err.code : undefined) || (hasOwn(err, 'name') ? err.name : undefined) || 'ERR');
          }
        }
      }
      const mounted = ui.mountCanvas(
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
        return ui.injectStyle(styleId, cssText, opts);
      }
      return ui.injectStyle(styleId, cssText);
    },
    removeStyle(styleId) {
      return ui.removeStyle(styleId);
    },
    onDispose(fn) {
      if (typeof fn === 'function') {
        lc.onDispose(fn);
      }
    },
  };

  if (ownHas(lc, 'isVisible')) {
    adapter.isVisible = () => Boolean((hasOwn(lc, 'isVisible') ? lc.isVisible : undefined));
  }
  if ((hasOwn(lc, 'addManagedListener') && typeof lc.addManagedListener === 'function' ? lc.addManagedListener : null)) {
    adapter.addManagedListener = (target, type, listener, opts) => lc.addManagedListener(target, type, listener, opts);
  }
  if ((hasOwn(lc, 'onVisibilityChange') && typeof lc.onVisibilityChange === 'function' ? lc.onVisibilityChange : null)) {
    adapter.onVisibilityChange = (cb) => lc.onVisibilityChange(cb);
  }
  if ((hasOwn(lc, 'whenDomReady') && typeof lc.whenDomReady === 'function' ? lc.whenDomReady : null)) {
    adapter.whenDomReady = () => lc.whenDomReady();
  }
  if ((hasOwn(lc, 'setTimeout') && typeof lc.setTimeout === 'function' ? lc.setTimeout : null)) {
    adapter.setTimeout = (fn, delayMs) => lc.setTimeout(fn, delayMs);
  }
  if ((hasOwn(lc, 'clearTimeout') && typeof lc.clearTimeout === 'function' ? lc.clearTimeout : null)) {
    adapter.clearTimeout = (id) => lc.clearTimeout(id);
  }
  if ((hasOwn(lc, 'setInterval') && typeof lc.setInterval === 'function' ? lc.setInterval : null)) {
    adapter.setInterval = (fn, intervalMs) => lc.setInterval(fn, intervalMs);
  }
  if ((hasOwn(lc, 'clearInterval') && typeof lc.clearInterval === 'function' ? lc.clearInterval : null)) {
    adapter.clearInterval = (id) => lc.clearInterval(id);
  }
  if ((hasOwn(lc, 'createDisposableStore') && typeof lc.createDisposableStore === 'function' ? lc.createDisposableStore : null)) {
    adapter.createDisposableStore = () => lc.createDisposableStore();
  }

  if ((hasOwn(envObj, 'getRemoteBridgeState') && typeof envObj.getRemoteBridgeState === 'function' ? envObj.getRemoteBridgeState : null)) {
    adapter.getRemoteBridgeState = () => envObj.getRemoteBridgeState();
  }
  if ((hasOwn(envObj, 'onRemoteBridgeChange') && typeof envObj.onRemoteBridgeChange === 'function' ? envObj.onRemoteBridgeChange : null)) {
    adapter.onRemoteBridgeChange = (cb) => envObj.onRemoteBridgeChange(cb);
  }
  if ((hasOwn(envObj, 'openExternal') && typeof envObj.openExternal === 'function' ? envObj.openExternal : null)) {
    adapter.openExternal = (url) => envObj.openExternal(url);
  }

  const updates = (hasOwn(addonHost, 'updates') && addonHost.updates && typeof addonHost.updates === 'object' ? addonHost.updates : null);
  if (updates) {
    if ((hasOwn(updates, 'getStatus') && typeof updates.getStatus === 'function' ? updates.getStatus : null)) adapter.getUpdateStatus = () => updates.getStatus();
    if ((hasOwn(updates, 'check') && typeof updates.check === 'function' ? updates.check : null)) adapter.checkForUpdate = () => updates.check();
    if ((hasOwn(updates, 'requestUpdate') && typeof updates.requestUpdate === 'function' ? updates.requestUpdate : null)) adapter.requestPluginUpdate = () => updates.requestUpdate();
    if ((hasOwn(updates, 'onStatusChange') && typeof updates.onStatusChange === 'function' ? updates.onStatusChange : null)) adapter.onUpdateStatusChange = (cb) => updates.onStatusChange(cb);
  }

  const dom = (hasOwn(addonHost, 'dom') && addonHost.dom && typeof addonHost.dom === 'object' ? addonHost.dom : null);
  if (dom) {
    if ((hasOwn(dom, 'queryAnchor') && typeof dom.queryAnchor === 'function' ? dom.queryAnchor : null)) adapter.queryAnchor = (key) => dom.queryAnchor(key);
    if ((hasOwn(dom, 'listAnchors') && typeof dom.listAnchors === 'function' ? dom.listAnchors : null)) adapter.listAnchors = () => dom.listAnchors();
    if ((hasOwn(dom, 'observeMutations') && typeof dom.observeMutations === 'function' ? dom.observeMutations : null)) {
      adapter.observeMutations = (target, cb, opts) => dom.observeMutations(target, cb, opts);
    }
    if ((hasOwn(dom, 'isElementInsideIgnored') && typeof dom.isElementInsideIgnored === 'function' ? dom.isElementInsideIgnored : null)) {
      adapter.isElementInsideIgnored = (node, opts) => dom.isElementInsideIgnored(node, opts);
    }
  }

  const sec = (hasOwn(addonHost, 'security') && addonHost.security && typeof addonHost.security === 'object' ? addonHost.security : null);
  if (sec) {
    if ((hasOwn(sec, 'redactText') && typeof sec.redactText === 'function' ? sec.redactText : null)) adapter.redactText = (text) => sec.redactText(text);
    if ((hasOwn(sec, 'sanitizeError') && typeof sec.sanitizeError === 'function' ? sec.sanitizeError : null)) adapter.sanitizeError = (err, opts) => sec.sanitizeError(err, opts);
  }

  const clip = (hasOwn(addonHost, 'clipboard') && addonHost.clipboard && typeof addonHost.clipboard === 'object' ? addonHost.clipboard : null);
  if (clip && (hasOwn(clip, 'writeText') && typeof clip.writeText === 'function' ? clip.writeText : null)) {
    adapter.writeClipboardText = (text) => clip.writeText(text);
  }

  const files = (hasOwn(addonHost, 'files') && addonHost.files && typeof addonHost.files === 'object' ? addonHost.files : null);
  if (files) {
    if ((hasOwn(files, 'exportText') && typeof files.exportText === 'function' ? files.exportText : null)) adapter.exportText = (opts) => files.exportText(opts);
    if ((hasOwn(files, 'importText') && typeof files.importText === 'function' ? files.importText : null)) adapter.importText = (opts) => files.importText(opts);
  }

  if ((hasOwn(ui, 'showToast') && typeof ui.showToast === 'function' ? ui.showToast : null)) adapter.showToast = (opts) => ui.showToast(opts);
  if ((hasOwn(ui, 'confirm') && typeof ui.confirm === 'function' ? ui.confirm : null)) adapter.confirm = (opts) => ui.confirm(opts);
  if ((hasOwn(ui, 'openPopup') && typeof ui.openPopup === 'function' ? ui.openPopup : null)) adapter.openPopup = (opts) => ui.openPopup(opts);
  if ((hasOwn(ui, 'openModal') && typeof ui.openModal === 'function' ? ui.openModal : null)) adapter.openModal = (opts) => ui.openModal(opts);
  if ((hasOwn(ui, 'openPanel') && typeof ui.openPanel === 'function' ? ui.openPanel : null)) adapter.openPanel = (opts) => ui.openPanel(opts);
  if ((hasOwn(ui, 'openHostBridgeDialog') && typeof ui.openHostBridgeDialog === 'function' ? ui.openHostBridgeDialog : null)) adapter.openHostBridgeDialog = () => ui.openHostBridgeDialog();
  if ((hasOwn(ui, 'createStyleElementSafe') && typeof ui.createStyleElementSafe === 'function' ? ui.createStyleElementSafe : null)) {
    adapter.createStyleElementSafe = (cssText) => ui.createStyleElementSafe(cssText);
  }
  if ((hasOwn(ui, 'registerCommand') && typeof ui.registerCommand === 'function' ? ui.registerCommand : null)) {
    adapter.registerCommand = (commandId, spec) => ui.registerCommand(commandId, spec);
  }
  if ((hasOwn(ui, 'registerSettingsPage') && typeof ui.registerSettingsPage === 'function' ? ui.registerSettingsPage : null)) {
    adapter.registerSettingsPage = (spec) => ui.registerSettingsPage(spec);
  }

  const net = (hasOwn(addonHost, 'net') && addonHost.net && typeof addonHost.net === 'object' ? addonHost.net : null);
  if (net) {
    if ((hasOwn(net, 'canFetch') && typeof net.canFetch === 'function' ? net.canFetch : null)) adapter.canFetch = (url, opts) => net.canFetch(url, opts);
    if ((hasOwn(net, 'fetch') && typeof net.fetch === 'function' ? net.fetch : null)) adapter.netFetch = (url, init) => net.fetch(url, init);
    if ((hasOwn(net, 'resolvePort') && typeof net.resolvePort === 'function' ? net.resolvePort : null)) adapter.resolvePort = (target) => net.resolvePort(target);
    if ((hasOwn(net, 'allocatePort') && typeof net.allocatePort === 'function' ? net.allocatePort : null)) adapter.allocatePort = (target, opts) => net.allocatePort(target, opts);
    if ((hasOwn(net, 'releasePort') && typeof net.releasePort === 'function' ? net.releasePort : null)) adapter.releasePort = (target) => net.releasePort(target);
    if ((hasOwn(net, 'listPorts') && typeof net.listPorts === 'function' ? net.listPorts : null)) adapter.listPorts = () => net.listPorts();
  }

  // Forward Extenra v3.0.3+ settingsBridge namespace (trusted plugins declaring settingsBridge)
  const sb = (hasOwn(addonHost, 'settingsBridge') && addonHost.settingsBridge && typeof addonHost.settingsBridge === 'object' ? addonHost.settingsBridge : null);
  if (sb) {
    const getFn = (hasOwn(sb, 'getSnapshot') && typeof sb.getSnapshot === 'function' ? sb.getSnapshot : null) || (hasOwn(sb, 'getSettings') && typeof sb.getSettings === 'function' ? sb.getSettings : null);
    const subFn = (hasOwn(sb, 'onDidChange') && typeof sb.onDidChange === 'function' ? sb.onDidChange : null) || (hasOwn(sb, 'onSettingsChange') && typeof sb.onSettingsChange === 'function' ? sb.onSettingsChange : null);
    const saveFn = (hasOwn(sb, 'save') && typeof sb.save === 'function' ? sb.save : null) || (hasOwn(sb, 'saveSettings') && typeof sb.saveSettings === 'function' ? sb.saveSettings : null);
    if (getFn) adapter.getSettings = () => getFn.call(sb);
    if (subFn) adapter.onSettingsChange = (cb) => subFn.call(sb, cb);
    if (saveFn) adapter.saveSettings = (data) => saveFn.call(sb, data);
  }

  return Object.freeze(adapter);
}
