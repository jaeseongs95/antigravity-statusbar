/**
 * Frozen closed-set enumerations for vendor-neutral core domain policies and contracts.
 *
 * All closed-set string literals shared across core, storage, adapters, and CLI are centralized
 * here as immutable `Object.freeze` objects to prevent typo drift and scattered string branching.
 */

/** @type {Readonly<{ SESSION: 'session', MODEL: 'model', DEFAULT: 'default', HOST: 'host' }>} */
export const LIMIT_SOURCE = Object.freeze({
  SESSION: 'session',
  MODEL: 'model',
  DEFAULT: 'default',
  HOST: 'host',
});

/** @type {Readonly<{ IDLE: 'idle', PENDING: 'pending', ACCEPTED: 'accepted', RUNNING: 'running', COMPACTING: 'compacting', COMPLETED: 'completed', FAILED: 'failed' }>} */
export const COMPACTION_STATUS = Object.freeze({
  IDLE: 'idle',
  PENDING: 'pending',
  ACCEPTED: 'accepted',
  RUNNING: 'running',
  COMPACTING: 'compacting',
  COMPLETED: 'completed',
  FAILED: 'failed',
});

/** @type {Readonly<{ AUTO: 'auto', MANUAL: 'manual' }>} */
export const COMPACTION_TRIGGER = Object.freeze({
  AUTO: 'auto',
  MANUAL: 'manual',
});

/** @type {Readonly<{ RESUME: 'resume', DEFER: 'defer' }>} */
export const AUTO_COMPACT_WHILE_RUNNING_MODE = Object.freeze({
  RESUME: 'resume',
  DEFER: 'defer',
});

/** @type {Readonly<{ AFTER_COMPACTION: 'after_compaction', ESTIMATED: 'estimated', USAGE_FALLBACK: 'usage_fallback', UNAVAILABLE: 'unavailable' }>} */
export const USED_TOKENS_SOURCE = Object.freeze({
  AFTER_COMPACTION: 'after_compaction',
  ESTIMATED: 'estimated',
  USAGE_FALLBACK: 'usage_fallback',
  UNAVAILABLE: 'unavailable',
});

/** @type {Readonly<{ UNKNOWN: 'unknown', NORMAL: 'normal', WARNING: 'warning', CRITICAL: 'critical', EXCEEDED: 'exceeded' }>} */
export const THRESHOLD_LEVEL = Object.freeze({
  UNKNOWN: 'unknown',
  NORMAL: 'normal',
  WARNING: 'warning',
  CRITICAL: 'critical',
  EXCEEDED: 'exceeded',
});

/** @type {Readonly<{ LEFT: 'left', RIGHT: 'right' }>} */
export const ADDON_SLOT = Object.freeze({
  LEFT: 'left',
  RIGHT: 'right',
});

/** @type {Readonly<{ PLUGIN: 'plugin', USER: 'user', AGENT: 'agent' }>} */
export const ADDON_SOURCE = Object.freeze({
  PLUGIN: 'plugin',
  USER: 'user',
  AGENT: 'agent',
});

/** @type {Readonly<{ RPC: 'rpc', AGENTAPI: 'agentapi', HOST: 'host', UNKNOWN: 'unknown' }>} */
export const COMPACTION_METHOD = Object.freeze({
  RPC: 'rpc',
  AGENTAPI: 'agentapi',
  HOST: 'host',
  UNKNOWN: 'unknown',
});

/** @type {Readonly<{ LIST: 'list', ADD: 'add', UPSERT: 'upsert', TOGGLE: 'toggle', REMOVE: 'remove', DELETE: 'delete' }>} */
export const CLI_ACTION = Object.freeze({
  LIST: 'list',
  ADD: 'add',
  UPSERT: 'upsert',
  TOGGLE: 'toggle',
  REMOVE: 'remove',
  DELETE: 'delete',
});

/** @type {Readonly<{ ATOMIC_RENAME: 'atomic-rename', IN_PLACE_FALLBACK: 'in-place-fallback' }>} */
export const INSTALL_MODE = Object.freeze({
  ATOMIC_RENAME: 'atomic-rename',
  IN_PLACE_FALLBACK: 'in-place-fallback',
});

/** @type {Readonly<{ EN: 'en', KO: 'ko' }>} */
export const LOCALE = Object.freeze({
  EN: 'en',
  KO: 'ko',
});

/** @type {Readonly<{ FIVE_HOUR: '5h', WEEKLY: 'weekly', SEVEN_DAY: '7d', OTHER: 'other' }>} */
export const QUOTA_WINDOW = Object.freeze({
  FIVE_HOUR: '5h',
  WEEKLY: 'weekly',
  SEVEN_DAY: '7d',
  OTHER: 'other',
});

/** @type {Readonly<{ UNKNOWN: 'unknown' }>} */
export const FALLBACK_TOKEN = Object.freeze({
  UNKNOWN: 'unknown',
});

/**
 * Uppercase trajectory/step status keywords shared across domain policy and telemetry adapters.
 * @type {Readonly<Record<string, string>>}
 */
export const TRAJECTORY_STATUS_KEYWORD = Object.freeze({
  RUNNING: 'RUNNING',
  PENDING: 'PENDING',
  IN_PROGRESS: 'IN_PROGRESS',
  IDLE: 'IDLE',
  WAITING: 'WAITING',
  COMPLETED: 'COMPLETED',
  CANCEL: 'CANCEL',
  ABORT: 'ABORT',
  ERROR: 'ERROR',
  FAIL: 'FAIL',
  SUBAGENT: 'SUBAGENT',
});

/**
 * Uppercase checkpoint status keywords indicating completion.
 * @type {Readonly<{ DONE: 'DONE', COMPLETE: 'COMPLETE' }>}
 */
export const CHECKPOINT_STATUS_KEYWORD = Object.freeze({
  DONE: 'DONE',
  COMPLETE: 'COMPLETE',
});

/**
 * Origin of a completed compaction checkpoint observed in trajectory tail steps.
 * @type {Readonly<{ COMMAND: 'command', HOST: 'host', UNKNOWN: 'unknown' }>}
 */
export const CHECKPOINT_TRIGGER = Object.freeze({
  COMMAND: 'command',
  HOST: 'host',
  UNKNOWN: 'unknown',
});

/**
 * Canonical fallback token group keys synthesized during telemetry mapping.
 * @type {Readonly<{ SYSTEM: 'TOKEN_SOURCE_SYSTEM', CHAT_MESSAGES: 'TOKEN_TYPE_CHAT_MESSAGES', OTHER: 'other' }>}
 */
export const TOKEN_GROUP_KEY = Object.freeze({
  SYSTEM: 'TOKEN_SOURCE_SYSTEM',
  CHAT_MESSAGES: 'TOKEN_TYPE_CHAT_MESSAGES',
  OTHER: 'other',
});

/**
 * Shared filesystem safety and OS error codes across storage, adapters, and scripts.
 * @type {Readonly<Record<string, string>>}
 */
export const FS_ERROR_CODE = Object.freeze({
  UNSAFE_PATH: 'ERR_UNSAFE_PATH',
  PATH_TOO_DEEP: 'ERR_PATH_TOO_DEEP',
  SYMLINK_FORBIDDEN: 'ERR_SYMLINK_FORBIDDEN',
  NOT_A_DIRECTORY: 'ERR_NOT_A_DIRECTORY',
  ENOENT: 'ENOENT',
  ENOTDIR: 'ENOTDIR',
  EEXIST: 'EEXIST',
  ELOCKED: 'ELOCKED',
  ESRCH: 'ESRCH',
  EINVAL: 'EINVAL',
  EPERM: 'EPERM',
  EBUSY: 'EBUSY',
  EACCES: 'EACCES',
  EXDEV: 'EXDEV',
  ENOTEMPTY: 'ENOTEMPTY',
  ENOSYS: 'ENOSYS',
  EOPNOTSUPP: 'EOPNOTSUPP',
});

/**
 * Shared transport and RPC error codes/names across LS transport, telemetry, compaction, and bridges.
 * @type {Readonly<Record<string, string>>}
 */
export const TRANSPORT_ERROR_CODE = Object.freeze({
  ABORT_ERROR: 'AbortError',
  TIMEOUT_ERROR: 'TimeoutError',
  STREAM_FRAME_TOO_LARGE: 'ERR_STREAM_FRAME_TOO_LARGE',
  RESPONSE_CAP_EXCEEDED: 'RESPONSE_CAP_EXCEEDED',
  INVALID_JSON_RESPONSE: 'ERR_INVALID_JSON_RESPONSE',
  INVALID_ARGUMENT: 'INVALID_ARGUMENT',
  HTTP_ERROR: 'HTTP_ERROR',
  ETIMEDOUT: 'ETIMEDOUT',
  TIMEOUT: 'TIMEOUT',
  ERR_TIMEOUT: 'ERR_TIMEOUT',
  RPC_TIMEOUT: 'RPC_TIMEOUT',
  DEADLINE_EXCEEDED: 'DEADLINE_EXCEEDED',
  UND_ERR_HEADERS_TIMEOUT: 'UND_ERR_HEADERS_TIMEOUT',
  UND_ERR_BODY_TIMEOUT: 'UND_ERR_BODY_TIMEOUT',
  UND_ERR_CONNECT_TIMEOUT: 'UND_ERR_CONNECT_TIMEOUT',
});

/**
 * Canonical timeout error codes shared across telemetry schema guards and compaction fallback guards.
 * @type {readonly string[]}
 */
export const CORE_TIMEOUT_ERROR_CODES = Object.freeze([
  TRANSPORT_ERROR_CODE.ETIMEDOUT,
  TRANSPORT_ERROR_CODE.TIMEOUT,
  TRANSPORT_ERROR_CODE.ERR_TIMEOUT,
  TRANSPORT_ERROR_CODE.DEADLINE_EXCEEDED,
]);

/**
 * Full set of ambiguous timeout codes where an RPC may have already been accepted by the host.
 * @type {readonly string[]}
 */
export const AMBIGUOUS_TIMEOUT_ERROR_CODES = Object.freeze([
  ...CORE_TIMEOUT_ERROR_CODES,
  TRANSPORT_ERROR_CODE.RPC_TIMEOUT,
  TRANSPORT_ERROR_CODE.UND_ERR_HEADERS_TIMEOUT,
  TRANSPORT_ERROR_CODE.UND_ERR_BODY_TIMEOUT,
  TRANSPORT_ERROR_CODE.UND_ERR_CONNECT_TIMEOUT,
]);
