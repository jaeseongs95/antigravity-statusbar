/**
 * Vendor-neutral host bridge client for the UI layer.
 * Uses the runtime-injected bridge (`__STATUSBAR_HOST_BRIDGE__`) so `src/ui/`
 * has zero host-specific transport or auth coupling.
 *
 * @typedef {object} HostBridgeClient
 * @property {() => boolean} hasToken
 * @property {(signal?: AbortSignal) => Promise<Record<string, unknown>>} listSessions
 * @property {(sessionId: string, signal?: AbortSignal) => Promise<Record<string, unknown>>} getSessionSnapshot
 * @property {(signal?: AbortSignal) => Promise<Record<string, unknown>>} getQuotaSummary
 * @property {(signal?: AbortSignal) => Promise<Record<string, unknown>>} getSettings
 * @property {(patch: Record<string, unknown>, signal?: AbortSignal) => Promise<Record<string, unknown>>} updateSettings
 * @property {(sessionId: string, signal?: AbortSignal) => Promise<Record<string, unknown>>} requestCompaction
 */

export const UI_API_PATH = Object.freeze({
  SESSIONS: '/api/sessions',
  SNAPSHOT: '/api/snapshot',
  QUOTA: '/api/quota',
  SETTINGS_GET: '/api/settings/get',
  SETTINGS_UPDATE: '/api/settings/update',
  COMPACT: '/api/compact',
});

/**
 * Creates a vendor-neutral UI bridge client bound to `globalObj.__STATUSBAR_HOST_BRIDGE__`.
 *
 * @param {Record<string, unknown>} [globalObj=globalThis]
 * @returns {HostBridgeClient}
 */
export function createHostBridgeClient(globalObj = globalThis) {
  function getBridge() {
    const bridge = globalObj?.__STATUSBAR_HOST_BRIDGE__;
    if (!bridge || typeof bridge.request !== 'function') {
      throw new Error('Host bridge is unavailable.');
    }
    return bridge;
  }

  return {
    hasToken() {
      const bridge = globalObj?.__STATUSBAR_HOST_BRIDGE__;
      return Boolean(bridge && typeof bridge.hasToken === 'function' && bridge.hasToken());
    },

    listSessions(signal) {
      return getBridge().request(UI_API_PATH.SESSIONS, {}, signal);
    },

    getSessionSnapshot(sessionId, signal) {
      return getBridge().request(UI_API_PATH.SNAPSHOT, { sessionId }, signal);
    },

    getQuotaSummary(signal) {
      return getBridge().request(UI_API_PATH.QUOTA, {}, signal);
    },

    getSettings(signal) {
      return getBridge().request(UI_API_PATH.SETTINGS_GET, {}, signal);
    },

    updateSettings(patch, signal) {
      return getBridge().request(UI_API_PATH.SETTINGS_UPDATE, patch, signal);
    },

    requestCompaction(sessionId, signal) {
      return getBridge().request(UI_API_PATH.COMPACT, { sessionId }, signal);
    },
  };
}
