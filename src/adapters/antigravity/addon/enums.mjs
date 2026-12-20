/**
 * Frozen closed-set enumerations for Extenra AddonManifest.v4 renderer, Sidecar, and host bridges.
 *
 * `RENDERER_ENUMS` is emitted as a frozen `enums.json` module inside `runtime/renderer/` so both
 * direct Node unit imports and the modular CommonJS renderer share identical immutable enum objects.
 */

import { ERROR_CODES } from '../../../core/i18n/error-codes.mjs';
import {
  ADDON_SLOT,
  ADDON_SOURCE,
  AUTO_COMPACT_WHILE_RUNNING_MODE,
  COMPACTION_STATUS,
  COMPACTION_TRIGGER,
  FALLBACK_TOKEN,
  LIMIT_SOURCE,
  LOCALE,
  QUOTA_WINDOW,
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

/** @type {Readonly<{ OK: 'ok', ERROR: 'error', MISSING: 'missing' }>} */
export const BRIDGE_STATUS = Object.freeze({
  OK: 'ok',
  ERROR: 'error',
  MISSING: 'missing',
});

/** @type {Readonly<{ PACKED_INITIAL: 'packed-initial' }>} */
export const BRIDGE_PERSISTENCE = Object.freeze({
  PACKED_INITIAL: 'packed-initial',
});

/** @type {Readonly<{ DANGER: 'danger', WARNING: 'warning', WARN: 'warn', ERROR: 'error', SUCCESS: 'success', INFO: 'info', ACCENT: 'accent' }>} */
export const UI_VARIANT = Object.freeze({
  DANGER: 'danger',
  WARNING: 'warning',
  WARN: 'warn',
  ERROR: 'error',
  SUCCESS: 'success',
  INFO: 'info',
  ACCENT: 'accent',
});

/** @type {Readonly<{ FULL: 'full', GLOBAL_ONLY: 'global-only', INLINE_SETTINGS: 'inline-settings' }>} */
export const SETTINGS_CANVAS_MODE = Object.freeze({
  FULL: 'full',
  GLOBAL_ONLY: 'global-only',
  INLINE_SETTINGS: 'inline-settings',
});

/** @type {Readonly<{ POPUP: 'popup', MODAL: 'modal', SETTINGS: 'settings' }>} */
export const FEEDBACK_TARGET = Object.freeze({
  POPUP: 'popup',
  MODAL: 'modal',
  SETTINGS: 'settings',
});

/** @type {Readonly<{ REMOTE_SESSION: 'remote-session' }>} */
export const SESSION_SENTINEL = Object.freeze({
  REMOTE_SESSION: 'remote-session',
});

/** @type {Readonly<Record<string, string>>} */
export const SIDECAR_API_PATH = Object.freeze({
  SESSIONS: '/api/sessions',
  SNAPSHOT: '/api/snapshot',
  QUOTA: '/api/quota',
  SETTINGS_GET: '/api/settings/get',
  SETTINGS_UPDATE: '/api/settings/update',
  COMPACT: '/api/compact',
  COMMAND: '/api/command',
  ADDONS_UPSERT: '/api/addons/upsert',
  ADDONS_TOGGLE: '/api/addons/toggle',
  ADDONS_REMOVE: '/api/addons/remove',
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
  NET_UNAVAILABLE: 'ERR_NET_UNAVAILABLE',
  INVALID_JSON_RESPONSE: 'ERR_INVALID_JSON_RESPONSE',
  REMOTE_HOST_NOT_CONNECTED: 'ERR_REMOTE_HOST_NOT_CONNECTED',
  REMOTE_HOST_DISPOSED: 'ERR_REMOTE_HOST_DISPOSED',
  SIDECAR_NOT_CONFIGURED: 'ERR_SIDECAR_NOT_CONFIGURED',
  SETTINGS_BRIDGE_UNAVAILABLE: 'ERR_SETTINGS_BRIDGE_UNAVAILABLE',
});

/** @type {Readonly<Record<string, string>>} */
export const COMMON_ERROR_CODE = Object.freeze({
  SYMLINK_FORBIDDEN: 'ERR_SYMLINK_FORBIDDEN',
  INVALID_HOST_DATA_DIR: 'ERR_INVALID_HOST_DATA_DIR',
  INVALID_LOOPBACK_BASE_URL: 'ERR_INVALID_LOOPBACK_BASE_URL',
  INVALID_SIDECAR_TOKEN: 'ERR_INVALID_SIDECAR_TOKEN',
  INVALID_INSTANCE_ID: 'ERR_INVALID_INSTANCE_ID',
  SIDECAR_SUPERSEDED: 'ERR_SIDECAR_SUPERSEDED',
});

/**
 * Canonical quota window synonym keywords shared by renderer grouping and display helpers.
 * @type {Readonly<Record<string, string>>}
 */
export const QUOTA_WINDOW_KEYWORD = Object.freeze({
  FIVE_HOUR_SHORT: '5h',
  FIVE_HOUR_HYPHEN: '5-hour',
  FIVE_HOUR_WORD: 'five hour',
  FIVE_HOUR_SPACE: '5 hour',
  WEEKLY: 'weekly',
  SEVEN_DAY: '7d',
  WEEK: 'week',
});

/** @type {Readonly<Record<string, string>>} */
export const UPDATE_ERROR_CODE = Object.freeze({
  DESKTOP_ONLY: 'ERR_UPDATE_DESKTOP_ONLY',
  RATE_LIMITED: 'ERR_UPDATE_REQUEST_RATE_LIMITED',
  USER_GESTURE_REQUIRED: 'ERR_UPDATE_USER_GESTURE_REQUIRED',
  CHECK_FAILED: 'ERR_UPDATE_CHECK_FAILED',
  APPLY_FAILED: 'ERR_PLUGIN_UPDATE_FAILED',
  TRUSTED_REQUIRES_HOST_APPROVAL: 'ERR_TRUSTED_PLUGIN_REQUIRES_HOST_APPROVAL',
  AUTO_UPDATE_DISABLED_BY_POLICY: 'ERR_AUTO_UPDATE_DISABLED_BY_POLICY',
  SELF_UPDATE_POLICY_DISABLED: 'ERR_SELF_UPDATE_POLICY_DISABLED',
  PERMISSION_EXPANSION_REQUIRES_USER: 'ERR_UPDATE_PERMISSION_EXPANSION_REQUIRES_USER',
});

/** @type {Readonly<Record<string, Readonly<Record<string, string>>>>} */
export const ADDON_ENUMS = Object.freeze({
  LIMIT_SOURCE,
  LOCALE,
  QUOTA_WINDOW,
  QUOTA_WINDOW_KEYWORD,
  FALLBACK_TOKEN,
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
  BRIDGE_PERSISTENCE,
  UI_VARIANT,
  SETTINGS_CANVAS_MODE,
  FEEDBACK_TARGET,
  SESSION_SENTINEL,
  SIDECAR_API_PATH,
  SIDECAR_ERROR_CODE,
  REMOTE_ERROR_CODE,
  COMMON_ERROR_CODE,
  UPDATE_ERROR_CODE,
});

/** @type {Readonly<Record<string, Readonly<Record<string, string>>>>} */
export const RENDERER_ENUMS = Object.freeze({
  LS: LIMIT_SOURCE,
  LOC: LOCALE,
  QW: Object.freeze({
    H5: QUOTA_WINDOW.FIVE_HOUR,
    W: QUOTA_WINDOW.WEEKLY,
    D7: QUOTA_WINDOW.SEVEN_DAY,
    O: QUOTA_WINDOW.OTHER,
  }),
  QK: QUOTA_WINDOW_KEYWORD,
  FB: FALLBACK_TOKEN,
  SS: Object.freeze({ RS: SESSION_SENTINEL.REMOTE_SESSION }),
  AP: SIDECAR_API_PATH,
  CT: COMPACTION_TRIGGER,
  AC: AUTO_COMPACT_WHILE_RUNNING_MODE,
  AM: AUTH_MODE,
  SB: SETTINGS_BRIDGE_MODE,
  HS: HOST_SURFACE,
  PT: POPUP_TAB,
  TM: THEME_MODE,
  SL: Object.freeze({ L: ADDON_SLOT.LEFT, R: ADDON_SLOT.RIGHT }),
  AS: Object.freeze({ P: ADDON_SOURCE.PLUGIN, U: ADDON_SOURCE.USER, A: ADDON_SOURCE.AGENT }),
  SE: Object.freeze({ FL: SIDECAR_ERROR_CODE.FORBIDDEN_LEASE, CIP: ERROR_CODES.COMPACTION_IN_PROGRESS }),
  BS: Object.freeze({ OK: BRIDGE_STATUS.OK, ERR: BRIDGE_STATUS.ERROR, M: BRIDGE_STATUS.MISSING, PI: BRIDGE_PERSISTENCE.PACKED_INITIAL }),
  UV: Object.freeze({ D: UI_VARIANT.DANGER, W: UI_VARIANT.WARNING, WN: UI_VARIANT.WARN, E: UI_VARIANT.ERROR, S: UI_VARIANT.SUCCESS, I: UI_VARIANT.INFO, A: UI_VARIANT.ACCENT }),
  CM: Object.freeze({ F: SETTINGS_CANVAS_MODE.FULL, G: SETTINGS_CANVAS_MODE.GLOBAL_ONLY, I: SETTINGS_CANVAS_MODE.INLINE_SETTINGS }),
  FT: Object.freeze({ P: FEEDBACK_TARGET.POPUP, M: FEEDBACK_TARGET.MODAL, S: FEEDBACK_TARGET.SETTINGS }),
  UE: Object.freeze({
    D: UPDATE_ERROR_CODE.DESKTOP_ONLY,
    R: UPDATE_ERROR_CODE.RATE_LIMITED,
    G: UPDATE_ERROR_CODE.USER_GESTURE_REQUIRED,
    C: UPDATE_ERROR_CODE.CHECK_FAILED,
    A: UPDATE_ERROR_CODE.APPLY_FAILED,
    H: UPDATE_ERROR_CODE.TRUSTED_REQUIRES_HOST_APPROVAL,
    P: UPDATE_ERROR_CODE.AUTO_UPDATE_DISABLED_BY_POLICY,
    S: UPDATE_ERROR_CODE.SELF_UPDATE_POLICY_DISABLED,
    E: UPDATE_ERROR_CODE.PERMISSION_EXPANSION_REQUIRES_USER,
  }),
  RE: Object.freeze({
    BNF: REMOTE_ERROR_CODE.BROKER_NET_FETCH_REQUIRED,
    AB: REMOTE_ERROR_CODE.NET_ABORTED,
    RF: REMOTE_ERROR_CODE.NET_REQUEST_FAILED,
    CR: REMOTE_ERROR_CODE.NET_CONNECTION_REFUSED,
    LP: REMOTE_ERROR_CODE.NET_LOOPBACK_PORT_NOT_ALLOWED,
    NU: REMOTE_ERROR_CODE.NET_UNAVAILABLE,
    IJ: REMOTE_ERROR_CODE.INVALID_JSON_RESPONSE,
    NC: REMOTE_ERROR_CODE.REMOTE_HOST_NOT_CONNECTED,
    DP: REMOTE_ERROR_CODE.REMOTE_HOST_DISPOSED,
    SC: REMOTE_ERROR_CODE.SIDECAR_NOT_CONFIGURED,
    SB: REMOTE_ERROR_CODE.SETTINGS_BRIDGE_UNAVAILABLE,
  }),
  CE: Object.freeze({
    SF: COMMON_ERROR_CODE.SYMLINK_FORBIDDEN,
    IH: COMMON_ERROR_CODE.INVALID_HOST_DATA_DIR,
    IL: COMMON_ERROR_CODE.INVALID_LOOPBACK_BASE_URL,
    IT: COMMON_ERROR_CODE.INVALID_SIDECAR_TOKEN,
    ID: COMMON_ERROR_CODE.INVALID_INSTANCE_ID,
    SS: COMMON_ERROR_CODE.SIDECAR_SUPERSEDED,
  }),
});
