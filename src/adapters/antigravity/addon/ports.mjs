/**
 * Segregated SOLID port contracts (ISP / DIP) for AddonManifest.v4 statusbar modules.
 *
 * Each assertion function is self-contained (zero outer closures) so it can be imported
 * directly in Node unit tests and emitted into the modular CommonJS renderer bundle.
 */

/**
 * Validates that a host adapter fulfills the required `RendererHostPort` contract.
 *
 * @template {Record<string, unknown>} T
 * @param {T} port
 * @returns {T}
 */
export function assertRendererHostPort(port) {
  if (!port || typeof port !== 'object') {
    throw new Error('ERR_INVALID_RENDERER_HOST_PORT');
  }
  const required = ['mountSlot', 'unmountSlot', 'injectStyle', 'removeStyle', 'onDispose'];
  for (let i = 0; i < required.length; i += 1) {
    if (typeof port[required[i]] !== 'function') {
      throw new Error(`ERR_INVALID_RENDERER_HOST_PORT:missing_${required[i]}`);
    }
  }
  const optionalMethods = [
    'showToast',
    'confirm',
    'openPopup',
    'openModal',
    'openPanel',
    'openHostBridgeDialog',
    'createStyleElementSafe',
    'registerCommand',
    'registerSettingsPage',
    'writeClipboardText',
    'exportText',
    'importText',
    'addManagedListener',
    'isVisible',
    'onVisibilityChange',
    'whenDomReady',
    'setTimeout',
    'clearTimeout',
    'setInterval',
    'clearInterval',
    'createDisposableStore',
    'getRemoteBridgeState',
    'onRemoteBridgeChange',
    'openExternal',
    'queryAnchor',
    'listAnchors',
    'observeMutations',
    'isElementInsideIgnored',
    'redactText',
    'sanitizeError',
    'canFetch',
    'netFetch',
    'resolvePort',
    'allocatePort',
    'releasePort',
    'listPorts',
    'getSettings',
    'onSettingsChange',
    'saveSettings',
    'getUpdateStatus',
    'checkForUpdate',
    'requestPluginUpdate',
    'onUpdateStatusChange',
  ];
  for (let i = 0; i < optionalMethods.length; i += 1) {
    const key = optionalMethods[i];
    if (port[key] !== undefined && port[key] !== null && typeof port[key] !== 'function') {
      throw new Error(`ERR_INVALID_RENDERER_HOST_PORT:invalid_${key}`);
    }
  }
  if (
    port.capabilities !== undefined &&
    port.capabilities !== null &&
    typeof port.capabilities === 'object' &&
    port.capabilities.hasStructuredDiagnostics !== undefined &&
    typeof port.capabilities.hasStructuredDiagnostics !== 'boolean'
  ) {
    throw new Error('ERR_INVALID_RENDERER_HOST_PORT:invalid_hasStructuredDiagnostics');
  }
  return port;
}

/**
 * Validates that a host adapter provides overlay popup and modal factory methods.
 *
 * @template {Record<string, unknown>} T
 * @param {T} port
 * @returns {T}
 */
export function assertOverlayHostPort(port) {
  if (!port || typeof port !== 'object') {
    throw new Error('ERR_INVALID_OVERLAY_HOST_PORT');
  }
  const required = ['openPopup', 'openModal'];
  for (let i = 0; i < required.length; i += 1) {
    if (typeof port[required[i]] !== 'function') {
      throw new Error(`ERR_INVALID_OVERLAY_HOST_PORT:missing_${required[i]}`);
    }
  }
  return port;
}

/**
 * Validates that a Sidecar API client fulfills the `StatusbarApiPort` contract.
 *
 * @template {Record<string, unknown>} T
 * @param {T} port
 * @returns {T}
 */
export function assertStatusbarApiPort(port) {
  if (!port || typeof port !== 'object') {
    throw new Error('ERR_INVALID_STATUSBAR_API_PORT');
  }
  const required = ['post', 'isConnected', 'abortAll'];
  for (let i = 0; i < required.length; i += 1) {
    if (typeof port[required[i]] !== 'function') {
      throw new Error(`ERR_INVALID_STATUSBAR_API_PORT:missing_${required[i]}`);
    }
  }
  const optionalApiMethods = ['isConfigured', 'getBaseUrl', 'configure', 'clearConnection'];
  for (let i = 0; i < optionalApiMethods.length; i += 1) {
    const key = optionalApiMethods[i];
    if (port[key] !== undefined && port[key] !== null && typeof port[key] !== 'function') {
      throw new Error(`ERR_INVALID_STATUSBAR_API_PORT:invalid_${key}`);
    }
  }
  return port;
}

/**
 * Validates that a registry object fulfills the `AddonRegistryPort` contract.
 *
 * @template {Record<string, unknown>} T
 * @param {T} port
 * @returns {T}
 */
export function assertAddonRegistryPort(port) {
  if (!port || typeof port !== 'object') {
    throw new Error('ERR_INVALID_ADDON_REGISTRY_PORT');
  }
  const required = [
    'register',
    'unregister',
    'list',
    'setEnabled',
    'getSortedPersisted',
    'getSortedRuntime',
    'isRuntimeDisabled',
    'applyPersistedSettings',
    'removeRuntime',
    'getSortedDelegatedItems',
    'statusbarService',
    'clear',
  ];
  for (let i = 0; i < required.length; i += 1) {
    const key = required[i];
    if (key === 'statusbarService') {
      if (!port[key] || typeof port[key] !== 'object') {
        throw new Error(`ERR_INVALID_ADDON_REGISTRY_PORT:missing_${key}`);
      }
    } else if (typeof port[key] !== 'function') {
      throw new Error(`ERR_INVALID_ADDON_REGISTRY_PORT:missing_${key}`);
    }
  }
  return port;
}

/**
 * Validates that a runtime publisher fulfills the `RendererPublisherPort` contract.
 *
 * @template {Record<string, unknown>} T
 * @param {T} port
 * @returns {T}
 */
export function assertRendererPublisherPort(port) {
  if (!port || typeof port !== 'object') {
    throw new Error('ERR_INVALID_RENDERER_PUBLISHER_PORT');
  }
  const required = ['publish', 'teardown'];
  for (let i = 0; i < required.length; i += 1) {
    if (typeof port[required[i]] !== 'function') {
      throw new Error(`ERR_INVALID_RENDERER_PUBLISHER_PORT:missing_${required[i]}`);
    }
  }
  return port;
}
