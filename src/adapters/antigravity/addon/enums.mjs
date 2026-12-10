/**
 * Frozen closed-set enumerations for Extenra AddonManifest.v3 renderer, Sidecar, and host bridges.
 *
 * `ADDON_ENUMS` is injected once into the static renderer IIFE by `bundle-builder.mjs` so both
 * direct Node unit imports and the bundled renderer share identical immutable enum objects.
 */

import {
  ADDON_SLOT,
  ADDON_SOURCE,
  AUTO_COMPACT_WHILE_RUNNING_MODE,
  COMPACTION_STATUS,
  COMPACTION_TRIGGER,
  LIMIT_SOURCE,
  THRESHOLD_LEVEL,
} from '../../../core/model/enums.mjs';

/** @type {Readonly<{ BROKER: 'broker', TOKEN: 'token' }>} */
export const AUTH_MODE = Object.freeze({
  BROKER: 'broker',
  TOKEN: 'token',
});

/** @type {Readonly<{ ACTIVE: 'active', STANDBY: 'standby' }>} */
export const SETTINGS_BRIDGE_MODE = Object.freeze({
  ACTIVE: 'active',
  STANDBY: 'standby',
});

/** @type {Readonly<{ DESKTOP: 'desktop', REMOTE_WEB: 'remote-web' }>} */
export const HOST_SURFACE = Object.freeze({
  DESKTOP: 'desktop',
  REMOTE_WEB: 'remote-web',
});

/** @type {Readonly<{ CONTEXT: 'context', SETTINGS: 'settings' }>} */
export const POPUP_TAB = Object.freeze({
  CONTEXT: 'context',
  SETTINGS: 'settings',
});

/** @type {Readonly<{ DARK: 'dark', LIGHT: 'light' }>} */
export const THEME_MODE = Object.freeze({
  DARK: 'dark',
  LIGHT: 'light',
});

/** @type {Readonly<{ OK: 'ok', ERROR: 'error' }>} */
export const BRIDGE_STATUS = Object.freeze({
  OK: 'ok',
  ERROR: 'error',
});

/** @type {Readonly<{ DANGER: 'danger', WARNING: 'warning', WARN: 'warn', ERROR: 'error', SUCCESS: 'success' }>} */
export const UI_VARIANT = Object.freeze({
  DANGER: 'danger',
  WARNING: 'warning',
  WARN: 'warn',
  ERROR: 'error',
  SUCCESS: 'success',
});

/** @type {Readonly<{ POPUP: 'popup', SETTINGS: 'settings' }>} */
export const FEEDBACK_TARGET = Object.freeze({
  POPUP: 'popup',
  SETTINGS: 'settings',
});

/** @type {Readonly<Record<string, string>>} */
export const SIDECAR_ERROR_CODE = Object.freeze({
  FORBIDDEN_HOST: 'FORBIDDEN_HOST',
  FORBIDDEN_ORIGIN: 'FORBIDDEN_ORIGIN',
  FORBIDDEN_LEASE: 'FORBIDDEN_LEASE',
  UNAUTHORIZED: 'UNAUTHORIZED',
  METHOD_NOT_ALLOWED: 'METHOD_NOT_ALLOWED',
  PAYLOAD_TOO_LARGE: 'PAYLOAD_TOO_LARGE',
  BAD_REQUEST: 'BAD_REQUEST',
  INVALID_JSON: 'INVALID_JSON',
  NOT_FOUND: 'NOT_FOUND',
  STATIC_UI_DISABLED: 'STATIC_UI_DISABLED',
  STATIC_ERROR: 'STATIC_ERROR',
  INTERNAL_ERROR: 'INTERNAL_ERROR',
});

/** @type {Readonly<Record<string, string>>} */
export const REMOTE_ERROR_CODE = Object.freeze({
  BROKER_NET_FETCH_REQUIRED: 'ERR_BROKER_NET_FETCH_REQUIRED',
  NET_ABORTED: 'ERR_NET_ABORTED',
  NET_REQUEST_FAILED: 'ERR_NET_REQUEST_FAILED',
  NET_CONNECTION_REFUSED: 'ERR_NET_CONNECTION_REFUSED',
  NET_LOOPBACK_PORT_NOT_ALLOWED: 'ERR_NET_LOOPBACK_PORT_NOT_ALLOWED',
  REMOTE_HOST_NOT_CONNECTED: 'ERR_REMOTE_HOST_NOT_CONNECTED',
  REMOTE_HOST_DISPOSED: 'ERR_REMOTE_HOST_DISPOSED',
  SIDECAR_NOT_CONFIGURED: 'ERR_SIDECAR_NOT_CONFIGURED',
  SETTINGS_BRIDGE_UNAVAILABLE: 'ERR_SETTINGS_BRIDGE_UNAVAILABLE',
});

/** @type {Readonly<Record<string, Readonly<Record<string, string>>>>} */
export const ADDON_ENUMS = Object.freeze({
  LIMIT_SOURCE,
  COMPACTION_STATUS,
  COMPACTION_TRIGGER,
  AUTO_COMPACT_WHILE_RUNNING_MODE,
  THRESHOLD_LEVEL,
  ADDON_SLOT,
  ADDON_SOURCE,
  AUTH_MODE,
  SETTINGS_BRIDGE_MODE,
  HOST_SURFACE,
  POPUP_TAB,
  THEME_MODE,
  BRIDGE_STATUS,
  UI_VARIANT,
  FEEDBACK_TARGET,
  SIDECAR_ERROR_CODE,
  REMOTE_ERROR_CODE,
});

/** @type {Readonly<Record<string, Readonly<Record<string, string>>>>} */
export const RENDERER_ENUMS = Object.freeze({
  LS: LIMIT_SOURCE,
  CT: COMPACTION_TRIGGER,
  AC: AUTO_COMPACT_WHILE_RUNNING_MODE,
  AM: AUTH_MODE,
  SB: SETTINGS_BRIDGE_MODE,
  HS: HOST_SURFACE,
  PT: POPUP_TAB,
  TM: THEME_MODE,
  SL: Object.freeze({ L: ADDON_SLOT.LEFT, R: ADDON_SLOT.RIGHT }),
  AS: Object.freeze({ P: ADDON_SOURCE.PLUGIN, U: ADDON_SOURCE.USER, A: ADDON_SOURCE.AGENT }),
  SE: Object.freeze({ FL: SIDECAR_ERROR_CODE.FORBIDDEN_LEASE }),
  BS: Object.freeze({ OK: BRIDGE_STATUS.OK, ERR: BRIDGE_STATUS.ERROR }),
  UV: Object.freeze({ D: UI_VARIANT.DANGER, W: UI_VARIANT.WARNING, WN: UI_VARIANT.WARN, E: UI_VARIANT.ERROR, S: UI_VARIANT.SUCCESS }),
  FT: Object.freeze({ P: FEEDBACK_TARGET.POPUP, S: FEEDBACK_TARGET.SETTINGS }),
  RE: Object.freeze({
    BNF: REMOTE_ERROR_CODE.BROKER_NET_FETCH_REQUIRED,
    AB: REMOTE_ERROR_CODE.NET_ABORTED,
    RF: REMOTE_ERROR_CODE.NET_REQUEST_FAILED,
    CR: REMOTE_ERROR_CODE.NET_CONNECTION_REFUSED,
    LP: REMOTE_ERROR_CODE.NET_LOOPBACK_PORT_NOT_ALLOWED,
    NC: REMOTE_ERROR_CODE.REMOTE_HOST_NOT_CONNECTED,
    DP: REMOTE_ERROR_CODE.REMOTE_HOST_DISPOSED,
    SC: REMOTE_ERROR_CODE.SIDECAR_NOT_CONFIGURED,
    SB: REMOTE_ERROR_CODE.SETTINGS_BRIDGE_UNAVAILABLE,
  }),
});
