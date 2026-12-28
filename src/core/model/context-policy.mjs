import { DomainError, ERROR_CODES } from '../i18n/error-codes.mjs';
import {
  ADDON_SLOT,
  ADDON_SOURCE,
  AUTO_COMPACT_WHILE_RUNNING_MODE,
  LIMIT_SOURCE,
  LOCALE,
  THRESHOLD_LEVEL,
} from './enums.mjs';

export const MIN_CUSTOM_LIMIT = 32_000;
export const MAX_CUSTOM_LIMIT = 980_000;
export const MAX_SESSION_OVERRIDES = 200;
export const MAX_MODEL_LIMITS = 64;
export const MAX_MODEL_NAME_LEN = 128;
export const MAX_CUSTOM_BUTTONS = 20;
export const MAX_BUTTON_LABEL_LEN = 24;
export const MAX_BUTTON_COMMAND_LEN = 500;
export const MAX_COMPACT_PROMPT_LEN = 1000;
export const AUTO_COMPACT_WHILE_RUNNING_MODES = Object.freeze([
  AUTO_COMPACT_WHILE_RUNNING_MODE.RESUME,
  AUTO_COMPACT_WHILE_RUNNING_MODE.DEFER,
]);

const CUSTOM_BUTTON_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,47}$/;

export const PRESET_LIMITS = Object.freeze([
  32_000,
  64_000,
  128_000,
  200_000,
  256_000,
  384_000,
  512_000,
  980_000,
]);

const SESSION_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

/**
 * @param {unknown} sessionId
 * @returns {string}
 */
export function validateSessionId(sessionId) {
  if (typeof sessionId !== 'string') {
    throw new DomainError(ERROR_CODES.INVALID_SESSION_ID, 400, 'Session ID must be a string.');
  }
  const trimmed = sessionId.trim();
  if (!trimmed || FORBIDDEN_KEYS.has(trimmed) || !SESSION_ID_PATTERN.test(trimmed)) {
    throw new DomainError(ERROR_CODES.INVALID_SESSION_ID, 400, 'Session ID format is invalid.');
  }
  return trimmed;
}

/**
 * @param {unknown} limit
 * @returns {number | null}
 */
export function validateCustomLimit(limit) {
  if (limit === null) {
    return null;
  }
  if (typeof limit !== 'number' || !Number.isInteger(limit)) {
    throw new DomainError(
      ERROR_CODES.INVALID_CUSTOM_LIMIT,
      400,
      'Custom context limit must be an integer or null.',
    );
  }
  if (limit < MIN_CUSTOM_LIMIT || limit > MAX_CUSTOM_LIMIT) {
    throw new DomainError(
      ERROR_CODES.INVALID_CUSTOM_LIMIT,
      400,
      `Custom context limit must be between ${MIN_CUSTOM_LIMIT} and ${MAX_CUSTOM_LIMIT}.`,
      { min: MIN_CUSTOM_LIMIT, max: MAX_CUSTOM_LIMIT, value: limit },
    );
  }
  return limit;
}

/**
 * Validates optional custom instructions appended to `/compact`.
 * Empty string or null clears the custom prompt (uses default `/compact`).
 *
 * @param {unknown} rawPrompt
 * @returns {string}
 */
export function validateCompactPrompt(rawPrompt) {
  if (rawPrompt === null || rawPrompt === undefined) {
    return '';
  }
  if (typeof rawPrompt !== 'string') {
    throw new DomainError(
      ERROR_CODES.INVALID_SETTINGS_PATCH,
      400,
      'compactPrompt must be a string or null.',
    );
  }
  if (rawPrompt.includes('\0')) {
    throw new DomainError(
      ERROR_CODES.INVALID_SETTINGS_PATCH,
      400,
      'compactPrompt cannot contain null bytes.',
    );
  }
  const trimmed = rawPrompt.trim();
  if (trimmed.length > MAX_COMPACT_PROMPT_LEN) {
    throw new DomainError(
      ERROR_CODES.INVALID_SETTINGS_PATCH,
      400,
      `compactPrompt must be at most ${MAX_COMPACT_PROMPT_LEN} characters.`,
      { max: MAX_COMPACT_PROMPT_LEN, length: trimmed.length },
    );
  }
  return trimmed;
}

/**
 * Validates the policy for auto-compaction triggered while a session is RUNNING.
 * - 'resume' (default): compact immediately and dispatch a guarded single-shot auto-resume once compacted to IDLE.
 * - 'defer': wait until the RUNNING turn completes into IDLE, then compact cleanly.
 *
 * @param {unknown} rawMode
 * @returns {'resume' | 'defer'}
 */
export function normalizeAutoCompactWhileRunning(rawMode) {
  if (rawMode === null || rawMode === undefined || rawMode === '') {
    return AUTO_COMPACT_WHILE_RUNNING_MODE.RESUME;
  }
  if (typeof rawMode !== 'string') {
    throw new DomainError(
      ERROR_CODES.INVALID_SETTINGS_PATCH,
      400,
      'autoCompactWhileRunning must be "resume" or "defer".',
    );
  }
  const normalized = rawMode.trim().toLowerCase();
  if (
    normalized === AUTO_COMPACT_WHILE_RUNNING_MODE.RESUME ||
    normalized === AUTO_COMPACT_WHILE_RUNNING_MODE.DEFER
  ) {
    return normalized;
  }
  throw new DomainError(
    ERROR_CODES.INVALID_SETTINGS_PATCH,
    400,
    'autoCompactWhileRunning must be "resume" or "defer".',
  );
}

const AUTO_RESUME_PROMPT_EN =
  'Auto-compaction completed after reaching the context limit. If a task was interrupted mid-execution, check the current conversation and actual workspace state and continue from where you left off. If the task was already finished, briefly confirm completion.';
const AUTO_RESUME_PROMPT_KO =
  '컨텍스트 한도 도달로 자동 압축이 완료되었습니다. 압축 직전 진행 중이던 미완료 작업이 있다면 현재 대화 내용과 실제 작업 상태를 확인해 중단된 지점부터 이어서 계속 진행해 주세요. 이미 작업이 완료된 상태라면 짧게 완료 여부만 알려 주세요.';

/**
 * Builds the single-shot continuation prompt sent after an interrupted RUNNING session
 * finishes auto-compaction and lands in IDLE.
 *
 * @param {string} [locale]
 * @returns {string}
 */
export function buildAutoResumePrompt(locale = LOCALE.KO) {
  if (locale === LOCALE.EN) {
    return AUTO_RESUME_PROMPT_EN;
  }
  return AUTO_RESUME_PROMPT_KO;
}

/**
 * Checks whether a user-input message text matches a statusbar-generated auto-resume prompt
 * so telemetry and circuit breakers never mistake automated continuation for manual user input.
 *
 * @param {unknown} text
 * @returns {boolean}
 */
export function isAutoResumePromptText(text) {
  if (typeof text !== 'string') return false;
  const trimmed = text.trim();
  return trimmed === AUTO_RESUME_PROMPT_KO || trimmed === AUTO_RESUME_PROMPT_EN;
}

/**
 * Validates a single StatusbarAddon.v1 identifier.
 *
 * @param {unknown} rawId
 * @returns {string}
 */
export function validateAddonId(rawId) {
  const id = typeof rawId === 'string' ? rawId.trim() : '';
  if (!id || FORBIDDEN_KEYS.has(id) || !CUSTOM_BUTTON_ID_PATTERN.test(id)) {
    throw new DomainError(
      ERROR_CODES.INVALID_SETTINGS_PATCH,
      400,
      'Addon id must match [A-Za-z0-9][A-Za-z0-9_-]{0,47}.',
    );
  }
  return id;
}

/**
 * Validates a single StatusbarAddon.v1 descriptor.
 *
 * @param {unknown} raw
 * @returns {{ id: string, label: string, command: string, description: string, slot: 'left' | 'right', order: number, enabled: boolean, source: string }}
 */
export function validateAddonDescriptor(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new DomainError(
      ERROR_CODES.INVALID_SETTINGS_PATCH,
      400,
      'Each addon must be an object with id, label, and command.',
    );
  }
  const id = validateAddonId(Object.hasOwn(raw, 'id') ? raw.id : undefined);
  const rawLabel = Object.hasOwn(raw, 'label') ? raw.label : undefined;
  const rawCommand = Object.hasOwn(raw, 'command') ? raw.command : undefined;
  const rawDescription = Object.hasOwn(raw, 'description') ? raw.description : undefined;
  const rawSlot = Object.hasOwn(raw, 'slot') ? raw.slot : undefined;
  const rawOrder = Object.hasOwn(raw, 'order') ? raw.order : undefined;
  const rawEnabled = Object.hasOwn(raw, 'enabled') ? raw.enabled : undefined;
  const rawSourceField = Object.hasOwn(raw, 'source') ? raw.source : undefined;
  const label = typeof rawLabel === 'string' ? rawLabel.trim() : '';
  const command = typeof rawCommand === 'string' ? rawCommand.trim() : '';
  const description =
    typeof rawDescription === 'string' ? rawDescription.trim().slice(0, 120) : '';
  const slot = rawSlot === ADDON_SLOT.LEFT ? ADDON_SLOT.LEFT : ADDON_SLOT.RIGHT;
  const order =
    typeof rawOrder === 'number' && Number.isFinite(rawOrder)
      ? Math.max(-999, Math.min(999, Math.round(rawOrder)))
      : 100;
  const enabled = rawEnabled === undefined ? true : Boolean(rawEnabled);
  const rawSource = typeof rawSourceField === 'string' ? rawSourceField.trim().toLowerCase() : ADDON_SOURCE.AGENT;
  const source =
    rawSource === ADDON_SOURCE.PLUGIN ||
    rawSource === ADDON_SOURCE.USER ||
    rawSource === ADDON_SOURCE.AGENT
      ? rawSource
      : ADDON_SOURCE.AGENT;

  if (!label || label.length > MAX_BUTTON_LABEL_LEN) {
    throw new DomainError(
      ERROR_CODES.INVALID_SETTINGS_PATCH,
      400,
      `Addon label must be 1-${MAX_BUTTON_LABEL_LEN} characters.`,
    );
  }
  if (!command || command.length > MAX_BUTTON_COMMAND_LEN || command.includes('\0')) {
    throw new DomainError(
      ERROR_CODES.INVALID_SETTINGS_PATCH,
      400,
      `Addon command must be 1-${MAX_BUTTON_COMMAND_LEN} characters.`,
    );
  }
  return { id, label, command, description, slot, order, enabled, source };
}

/**
 * Validates and normalizes persisted StatusbarAddon.v1 items (`customButtons`).
 *
 * @param {unknown} rawButtons
 * @returns {Array<{ id: string, label: string, command: string, description: string, slot: 'left' | 'right', order: number, enabled: boolean, source: string }>}
 */
export function validateCustomButtons(rawButtons) {
  if (!Array.isArray(rawButtons)) {
    throw new DomainError(
      ERROR_CODES.INVALID_SETTINGS_PATCH,
      400,
      'customButtons must be an array.',
    );
  }
  if (rawButtons.length > MAX_CUSTOM_BUTTONS) {
    throw new DomainError(
      ERROR_CODES.INVALID_SETTINGS_PATCH,
      400,
      `customButtons cannot exceed ${MAX_CUSTOM_BUTTONS} items.`,
    );
  }

  const seen = new Set();
  const result = [];
  for (const raw of rawButtons) {
    const item = validateAddonDescriptor(raw);
    if (seen.has(item.id)) {
      throw new DomainError(
        ERROR_CODES.INVALID_SETTINGS_PATCH,
        400,
        `Duplicate addon id: ${item.id}`,
      );
    }
    seen.add(item.id);
    result.push(item);
  }
  return result;
}

/**
 * Validates disabled runtime addon ID list.
 *
 * @param {unknown} rawIds
 * @returns {string[]}
 */
export function validateDisabledAddonIds(rawIds) {
  if (!Array.isArray(rawIds)) {
    throw new DomainError(
      ERROR_CODES.INVALID_SETTINGS_PATCH,
      400,
      'disabledRuntimeAddonIds must be an array.',
    );
  }
  const seen = new Set();
  const out = [];
  for (const raw of rawIds.slice(0, 64)) {
    const id = validateAddonId(raw);
    if (!seen.has(id)) {
      seen.add(id);
      out.push(id);
    }
  }
  return out;
}

/**
 * Validates a model identifier used for per-model global context limits.
 *
 * @param {unknown} rawModelName
 * @returns {string}
 */
export function validateModelName(rawModelName) {
  if (typeof rawModelName !== 'string') {
    throw new DomainError(ERROR_CODES.INVALID_SETTINGS_PATCH, 400, 'Model name must be a string.');
  }
  if (rawModelName.includes('\0') || /[\r\n\t]/.test(rawModelName)) {
    throw new DomainError(
      ERROR_CODES.INVALID_SETTINGS_PATCH,
      400,
      'Model name cannot contain control characters.',
    );
  }
  const trimmed = rawModelName.trim();
  if (
    !trimmed ||
    trimmed.length > MAX_MODEL_NAME_LEN ||
    FORBIDDEN_KEYS.has(trimmed.toLowerCase())
  ) {
    throw new DomainError(
      ERROR_CODES.INVALID_SETTINGS_PATCH,
      400,
      `Model name must be 1-${MAX_MODEL_NAME_LEN} characters.`,
    );
  }
  return trimmed;
}

function normalizeModelLookupKey(name) {
  return name.trim().toLowerCase().replace(/[()]/g, ' ').replace(/\s+/g, ' ').trim();
}

/**
 * Looks up a per-model global custom limit (exact match first, case-insensitive fallback,
 * then parenthesis/whitespace-normalized fallback e.g. `Gemini 4 Neon High` <-> `Gemini 4 Neon (High)`).
 *
 * @param {Map<string, { limit: number, updatedAt: number }> | null | undefined} modelLimits
 * @param {string | null | undefined} modelName
 * @returns {number | null}
 */
export function resolveModelCustomLimit(modelLimits, modelName) {
  if (!(modelLimits instanceof Map) || typeof modelName !== 'string') {
    return null;
  }
  const trimmed = modelName.trim();
  if (!trimmed) return null;
  const exact = modelLimits.get(trimmed);
  if (exact && typeof exact.limit === 'number') {
    return exact.limit;
  }
  const needle = trimmed.toLowerCase();
  for (const [key, entry] of modelLimits.entries()) {
    if (key.toLowerCase() === needle && entry && typeof entry.limit === 'number') {
      return entry.limit;
    }
  }
  const normalizedNeedle = normalizeModelLookupKey(trimmed);
  if (!normalizedNeedle) return null;
  for (const [key, entry] of modelLimits.entries()) {
    if (
      normalizeModelLookupKey(key) === normalizedNeedle &&
      entry &&
      typeof entry.limit === 'number'
    ) {
      return entry.limit;
    }
  }
  return null;
}

/**
 * Resolves the effective soft context limit for a session.
 * Precedence (Option A): session > per-model global > all-models default > host default.
 * Never mutates host global settings; when hostMaxTokens is known (> 0),
 * clamps custom soft limit to hostMaxTokens to avoid misleading >100% ceilings
 * while preventing division by zero when hostMaxTokens is 0 or unavailable.
 *
 * @param {{
 *   hostMaxTokens: number | null | undefined,
 *   sessionCustomLimit: number | null | undefined,
 *   modelCustomLimit?: number | null | undefined,
 *   defaultCustomLimit: number | null | undefined,
 * }} input
 * @returns {{
 *   effectiveLimit: number,
 *   hostMaxTokens: number | null,
 *   customLimit: number | null,
 *   source: 'session' | 'model' | 'default' | 'host',
 *   isCustomActive: boolean,
 *   isClampedByHost: boolean,
 * }}
 */
export function resolveEffectiveLimit({
  hostMaxTokens,
  sessionCustomLimit,
  modelCustomLimit = null,
  defaultCustomLimit,
}) {
  const hostMax =
    typeof hostMaxTokens === 'number' && Number.isFinite(hostMaxTokens) && hostMaxTokens > 0
      ? Math.floor(hostMaxTokens)
      : 0;

  const isValidPositiveNumber = (v) => typeof v === 'number' && Number.isFinite(v) && v > 0;
  const customSource =
    isValidPositiveNumber(sessionCustomLimit)
      ? LIMIT_SOURCE.SESSION
      : isValidPositiveNumber(modelCustomLimit)
        ? LIMIT_SOURCE.MODEL
        : isValidPositiveNumber(defaultCustomLimit)
          ? LIMIT_SOURCE.DEFAULT
          : LIMIT_SOURCE.HOST;

  const customLimit =
    customSource === LIMIT_SOURCE.SESSION
      ? Math.floor(sessionCustomLimit)
      : customSource === LIMIT_SOURCE.MODEL
        ? Math.floor(modelCustomLimit)
        : customSource === LIMIT_SOURCE.DEFAULT
          ? Math.floor(defaultCustomLimit)
          : null;

  if (customLimit !== null) {
    const effectiveLimit = hostMax > 0 ? Math.min(hostMax, customLimit) : customLimit;
    return {
      effectiveLimit,
      hostMaxTokens: hostMax > 0 ? hostMax : null,
      customLimit,
      source: customSource,
      isCustomActive: true,
      isClampedByHost: hostMax > 0 && customLimit > hostMax,
    };
  }

  return {
    effectiveLimit: hostMax,
    hostMaxTokens: hostMax > 0 ? hostMax : null,
    customLimit: null,
    source: LIMIT_SOURCE.HOST,
    isCustomActive: false,
    isClampedByHost: false,
  };
}

/**
 * Evaluates context usage percentage and threshold level against `effectiveLimit`.
 *
 * @param {{ usedTokens: number | null | undefined, effectiveLimit: number }} input
 * @returns {{
 *   usagePercent: number | null,
 *   thresholdLevel: 'unknown' | 'normal' | 'warning' | 'critical' | 'exceeded',
 *   exceededSoftLimit: boolean,
 * }}
 */
export function evaluateContextThreshold({ usedTokens, effectiveLimit }) {
  if (
    typeof usedTokens !== 'number' ||
    !Number.isFinite(usedTokens) ||
    usedTokens < 0 ||
    typeof effectiveLimit !== 'number' ||
    !Number.isFinite(effectiveLimit) ||
    effectiveLimit <= 0
  ) {
    return {
      usagePercent: null,
      thresholdLevel: THRESHOLD_LEVEL.UNKNOWN,
      exceededSoftLimit: false,
    };
  }

  const rawPercent = (usedTokens / effectiveLimit) * 100;
  const usagePercent = Math.round(rawPercent * 10) / 10;
  const exceededSoftLimit = usedTokens >= effectiveLimit;

  let thresholdLevel = THRESHOLD_LEVEL.NORMAL;
  if (exceededSoftLimit) {
    thresholdLevel = THRESHOLD_LEVEL.EXCEEDED;
  } else if (rawPercent >= 90) {
    thresholdLevel = THRESHOLD_LEVEL.CRITICAL;
  } else if (rawPercent >= 80) {
    thresholdLevel = THRESHOLD_LEVEL.WARNING;
  }

  return {
    usagePercent,
    thresholdLevel,
    exceededSoftLimit,
  };
}

/**
 * Builds a bounded LRU Map of session overrides (max 200 entries).
 *
 * @param {Array<[string, { limit: number, updatedAt: number }]> | Map<string, { limit: number, updatedAt: number }>} entries
 * @param {number} [maxEntries=200]
 * @returns {Map<string, { limit: number, updatedAt: number }>}
 */
export function pruneSessionOverrides(entries, maxEntries = MAX_SESSION_OVERRIDES) {
  const byId = new Map();
  const iterable = entries instanceof Map ? entries.entries() : Array.isArray(entries) ? entries : [];

  for (const pair of iterable) {
    if (!Array.isArray(pair) || pair.length !== 2) continue;
    const [rawId, value] = pair;
    if (!value || typeof value !== 'object') continue;
    let sessionId;
    let limit;
    try {
      sessionId = validateSessionId(rawId);
      limit = validateCustomLimit(value.limit);
    } catch (err) {
      if (!(err instanceof DomainError)) throw err;
      continue;
    }
    if (limit === null) continue;
    const updatedAt =
      typeof value.updatedAt === 'number' && Number.isFinite(value.updatedAt)
        ? Math.floor(value.updatedAt)
        : 0;
    const prev = byId.get(sessionId);
    if (!prev || updatedAt >= prev[1].updatedAt) {
      byId.set(sessionId, [sessionId, { limit, updatedAt }]);
    }
  }

  const list = Array.from(byId.values());
  list.sort((a, b) => a[1].updatedAt - b[1].updatedAt);
  const sliced = list.length > maxEntries ? list.slice(list.length - maxEntries) : list;
  return new Map(sliced);
}

/**
 * Builds a bounded LRU Map of per-model global limits (max 64 entries, case-insensitive dedup).
 *
 * @param {Array<[string, { limit: number, updatedAt: number }]> | Map<string, { limit: number, updatedAt: number }>} entries
 * @param {number} [maxEntries=64]
 * @returns {Map<string, { limit: number, updatedAt: number }>}
 */
export function pruneModelLimits(entries, maxEntries = MAX_MODEL_LIMITS) {
  const byLower = new Map();
  const iterable = entries instanceof Map ? entries.entries() : Array.isArray(entries) ? entries : [];

  for (const pair of iterable) {
    if (!Array.isArray(pair) || pair.length !== 2) continue;
    const [rawModel, value] = pair;
    if (!value || typeof value !== 'object') continue;
    let model;
    let limit;
    try {
      model = validateModelName(rawModel);
      limit = validateCustomLimit(value.limit);
    } catch (err) {
      if (!(err instanceof DomainError)) throw err;
      continue;
    }
    if (limit === null) continue;
    const updatedAt =
      typeof value.updatedAt === 'number' && Number.isFinite(value.updatedAt)
        ? Math.floor(value.updatedAt)
        : 0;
    const lower = model.toLowerCase();
    const prev = byLower.get(lower);
    if (!prev || updatedAt >= prev[1].updatedAt) {
      byLower.set(lower, [model, { limit, updatedAt }]);
    }
  }

  const list = Array.from(byLower.values());
  list.sort((a, b) => a[1].updatedAt - b[1].updatedAt);
  const sliced = list.length > maxEntries ? list.slice(list.length - maxEntries) : list;
  return new Map(sliced);
}
