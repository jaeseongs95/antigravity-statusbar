import {
  computeCacheHitPercent,
  normalizeRemainingPercent,
  normalizeTokenGroups,
  toNonNegativeIntOrNull,
} from '../../core/model/telemetry.mjs';
import { isAutoResumePromptText } from '../../core/model/context-policy.mjs';
import {
  CHECKPOINT_STATUS_KEYWORD,
  CHECKPOINT_TRIGGER,
  CORE_TIMEOUT_ERROR_CODES,
  FALLBACK_TOKEN,
  TOKEN_GROUP_KEY,
  TRAJECTORY_STATUS_KEYWORD,
  TRANSPORT_ERROR_CODE,
  USED_TOKENS_SOURCE,
} from '../../core/model/enums.mjs';

function isUnsafeDisplayCodePoint(code) {
  return (
    code <= 0x1f ||
    code === 0x7f ||
    code === 0x200e ||
    code === 0x200f ||
    (code >= 0x202a && code <= 0x202e) ||
    (code >= 0x2066 && code <= 0x2069)
  );
}

function skipAnsiEscapeAt(value, index) {
  const next = index + 1;
  if (next >= value.length) return index;
  const nextCode = value.charCodeAt(next);
  if (nextCode === 0x5b) {
    let j = next + 1;
    while (j < value.length) {
      const c = value.charCodeAt(j);
      if ((c >= 0x30 && c <= 0x3f) || (c >= 0x20 && c <= 0x2f)) {
        j += 1;
      } else {
        break;
      }
    }
    if (j < value.length) {
      const term = value.charCodeAt(j);
      if (term >= 0x40 && term <= 0x7e) return j;
    }
    return index;
  }
  if (nextCode >= 0x40 && nextCode <= 0x5f) {
    return next;
  }
  return index;
}

function sanitizeDisplayText(value) {
  if (typeof value !== 'string') return '';
  let out = '';
  let i = 0;
  while (i < value.length) {
    const code = value.charCodeAt(i);
    if (code === 0x1b) {
      i = skipAnsiEscapeAt(value, i) + 1;
      continue;
    }
    if (!isUnsafeDisplayCodePoint(code)) {
      out += value[i];
    }
    i += 1;
  }
  return out;
}

function sanitizeNullableDisplayText(value) {
  if (typeof value !== 'string') return null;
  const cleaned = sanitizeDisplayText(value).trim();
  return cleaned || null;
}

function writeTelemetryWarning(scope, err) {
  const raw = err?.message || String(err);
  const safe = sanitizeDisplayText(raw).slice(0, 300);
  process.stderr.write(`[telemetry-mapper] ${scope}: ${safe}\n`);
}

const TOKEN_GROUP_LABELS = Object.freeze({
  TOKEN_GROUP_SYSTEM_PROMPT: 'System Prompt',
  TOKEN_GROUP_TOOLS: 'Tools',
  TOKEN_GROUP_USER_MESSAGES: 'User Messages',
  TOKEN_GROUP_ASSISTANT_MESSAGES: 'Assistant Messages',
  TOKEN_GROUP_TOOL_RESULTS: 'Tool Results',
  TOKEN_GROUP_THOUGHTS: 'Thoughts',
  TOKEN_GROUP_FILES: 'Files / Context',
  TOKEN_GROUP_OTHER: 'Other',
  TOKEN_SOURCE_SYSTEM: 'System',
  TOKEN_SOURCE_USER: 'User Messages',
  TOKEN_SOURCE_ASSISTANT: 'Assistant Messages',
  TOKEN_SOURCE_TOOLS: 'Tools',
  TOKEN_SOURCE_TOOL_RESULTS: 'Tool Results',
  TOKEN_SOURCE_FILES: 'Files / Context',
  TOKEN_SOURCE_THOUGHTS: 'Thoughts',
  TOKEN_TYPE_CHAT_MESSAGES: 'Chat Messages',
  TOKEN_TYPE_SYSTEM: 'System',
  TOKEN_TYPE_TOOLS: 'Tools',
  TOKEN_TYPE_FILES: 'Files / Context',
  TOKEN_TYPE_THOUGHTS: 'Thoughts',
});

function formatTokenGroupLabel(rawType) {
  if (typeof rawType !== 'string' || !rawType.trim()) return 'Other';
  const trimmed = rawType.trim();
  if (Object.hasOwn(TOKEN_GROUP_LABELS, trimmed)) return TOKEN_GROUP_LABELS[trimmed];
  // Preserve human-readable displayName containing spaces or mixed case verbatim
  if (!/^(?:TOKEN_GROUP_|TOKEN_SOURCE_|TOKEN_TYPE_)|^[A-Z0-9_]+$/.test(trimmed)) {
    return trimmed;
  }
  return trimmed
    .replace(/^(?:TOKEN_GROUP_|TOKEN_SOURCE_|TOKEN_TYPE_)/, '')
    .toLowerCase()
    .split('_')
    .map((w) => (w ? w[0].toUpperCase() + w.slice(1) : ''))
    .join(' ');
}

/**
 * Normalizes a string ISO timestamp or protobuf Timestamp `{ seconds, nanos }` into an ISO-8601 string.
 *
 * @param {unknown} raw
 * @returns {string | null}
 */
export function normalizeResetTime(raw) {
  if (typeof raw === 'string' && raw.trim()) {
    return raw.trim();
  }
  if (raw && typeof raw === 'object' && Object.hasOwn(raw, 'seconds')) {
    const rawSecs = raw.seconds;
    if (
      (typeof rawSecs !== 'number' && typeof rawSecs !== 'string') ||
      (typeof rawSecs === 'string' && rawSecs.trim() === '')
    ) {
      return null;
    }
    const secs = Number(rawSecs);
    let nanos = 0;
    if (Object.hasOwn(raw, 'nanos') && raw.nanos !== undefined && raw.nanos !== null) {
      const rawNanos = raw.nanos;
      if (
        (typeof rawNanos !== 'number' && typeof rawNanos !== 'string') ||
        (typeof rawNanos === 'string' && rawNanos.trim() === '')
      ) {
        return null;
      }
      nanos = Number(rawNanos);
      if (!Number.isFinite(nanos) || nanos < 0 || nanos >= 1e9) {
        return null;
      }
    }
    if (Number.isFinite(secs) && secs >= 0) {
      const ms = secs * 1000 + Math.floor(nanos / 1e6);
      const d = new Date(ms);
      if (!Number.isNaN(d.getTime())) {
        return d.toISOString();
      }
    }
  }
  return null;
}

/**
 * Unwraps a generatorMetadata item's chatModel payload, supporting both direct `item.chatModel`
 * and protobuf-es oneof `{ metadata: { case: 'chatModel', value } }`.
 *
 * @param {any} item
 */
function unwrapChatModel(item) {
  if (!item || typeof item !== 'object') return null;
  if (item.chatModel && typeof item.chatModel === 'object') {
    return item.chatModel;
  }
  if (
    item.metadata &&
    typeof item.metadata === 'object' &&
    item.metadata.case === 'chatModel' &&
    item.metadata.value &&
    typeof item.metadata.value === 'object'
  ) {
    return item.metadata.value;
  }
  return null;
}

/**
 * Determines whether a provider's inputTokens already includes cacheReadTokens.
 * Empirically verified on Antigravity 2.33.0:
 * - API_PROVIDER_GOOGLE_GEMINI / API_PROVIDER_ANTHROPIC: uncached inputTokens separated -> false
 * - API_PROVIDER_OPENAI: prompt/inputTokens includes cached tokens -> true
 *
 * @param {unknown} apiProvider
 * @returns {boolean}
 */
export function providerInputIncludesCache(apiProvider) {
  const provider = String(apiProvider || '').toUpperCase();
  if (provider.includes('OPENAI')) {
    return true;
  }
  return false;
}

const STREAM_AGENT_STATE_EMPTY_SLICE = Object.freeze({
  startIndex: 0,
  endIndexExclusive: 0,
});
const STREAM_AGENT_STATE_VERBOSITY = 'CLIENT_TRAJECTORY_VERBOSITY_PROD_UI';

/**
 * Builds the minimal empty-slice StreamAgentStateUpdates request payload for a conversation.
 *
 * @param {string} conversationId
 * @returns {{
 *   conversationId: string,
 *   initialStepsPageBounds: Readonly<{ startIndex: number, endIndexExclusive: number }>,
 *   initialGeneratorMetadatasPageBounds: Readonly<{ startIndex: number, endIndexExclusive: number }>,
 *   initialExecutorMetadatasPageBounds: Readonly<{ startIndex: number, endIndexExclusive: number }>,
 *   trajectoryVerbosity: string,
 * }}
 */
export function buildStreamAgentStatePayload(conversationId) {
  return {
    conversationId,
    initialStepsPageBounds: STREAM_AGENT_STATE_EMPTY_SLICE,
    initialGeneratorMetadatasPageBounds: STREAM_AGENT_STATE_EMPTY_SLICE,
    initialExecutorMetadatasPageBounds: STREAM_AGENT_STATE_EMPTY_SLICE,
    trajectoryVerbosity: STREAM_AGENT_STATE_VERBOSITY,
  };
}

function isStreamSchemaRejectionError(error) {
  if (!error || typeof error !== 'object') return false;
  if (
    error.details?.reason === TRANSPORT_ERROR_CODE.STREAM_FRAME_TOO_LARGE ||
    error.details?.reason === TRANSPORT_ERROR_CODE.RESPONSE_CAP_EXCEEDED
  ) {
    return false;
  }
  const code = typeof error.code === 'string' ? error.code.toUpperCase() : '';
  if (CORE_TIMEOUT_ERROR_CODES.includes(code)) {
    return false;
  }
  const status =
    typeof error.httpStatus === 'number'
      ? error.httpStatus
      : typeof error.status === 'number'
        ? error.status
        : 0;
  const upstreamStatus =
    typeof error.details?.upstreamStatus === 'number' ? error.details.upstreamStatus : 0;
  const grpcCode =
    typeof error.details?.grpcCode === 'string' ? error.details.grpcCode.toUpperCase() : '';

  if (
    upstreamStatus === 400 ||
    grpcCode === TRANSPORT_ERROR_CODE.INVALID_ARGUMENT ||
    code === TRANSPORT_ERROR_CODE.INVALID_ARGUMENT
  ) {
    return true;
  }
  return status === 400;
}

function collectMetadataSources(info) {
  if (!info || typeof info !== 'object') return [];
  const candidates = [
    info,
    info.trajectoryMetadata,
    info.metadata,
    info.trajectorySlice?.metadata,
    info.mainTrajectoryUpdate?.metadata,
    info.annotations,
  ];
  return candidates.filter((src) => src && typeof src === 'object');
}

function readTrimmedString(obj, key) {
  if (!obj || typeof obj !== 'object' || !Object.hasOwn(obj, key)) return null;
  return typeof obj[key] === 'string' && obj[key].trim() ? obj[key].trim() : null;
}

/**
 * Extracts the parent conversation ID for a subagent trajectory across both
 * legacy flat fields and real Antigravity LS nested `trajectoryMetadata`/`metadata`.
 *
 * @param {any} info
 * @param {string | null} [sessionId=null]
 * @returns {string | null}
 */
export function extractParentSessionId(info, sessionId = null) {
  const sources = collectMetadataSources(info);
  for (const src of sources) {
    for (const key of ['parentConversationId', 'parentCascadeId', 'parentTrajectoryId']) {
      const val = readTrimmedString(src, key);
      if (val) return val;
    }
  }
  const selfId = typeof sessionId === 'string' ? sessionId.trim() : '';
  if (selfId) {
    for (const src of sources) {
      const rootId = readTrimmedString(src, 'rootConversationId');
      if (rootId && rootId !== selfId) {
        return rootId;
      }
    }
  }
  return null;
}

function extractRootSessionId(info) {
  for (const src of collectMetadataSources(info)) {
    const rootId = readTrimmedString(src, 'rootConversationId');
    if (rootId) return rootId;
  }
  return null;
}

function isSubagentSummary(info, sessionId = null) {
  const sources = collectMetadataSources(info);
  if (sources.length === 0) return false;
  for (const src of sources) {
    if (src.isSubagent === true) return true;
    const trajType = readTrimmedString(src, 'trajectoryType');
    if (trajType && trajType.toUpperCase().includes(TRAJECTORY_STATUS_KEYWORD.SUBAGENT)) {
      return true;
    }
  }
  return extractParentSessionId(info, sessionId) !== null;
}

function isChildTrajectoryActive(info) {
  if (!info || typeof info !== 'object') return false;
  if (info.notFullyIdle === true) return true;
  return (
    typeof info.status === 'string' &&
    info.status.toUpperCase().includes(TRAJECTORY_STATUS_KEYWORD.RUNNING)
  );
}

/**
 * Builds an O(N) lookup set of parent/root conversation IDs that currently have at least one
 * active child/descendant subagent trajectory.
 *
 * @param {Record<string, any> | null | undefined} summariesObj
 * @returns {Set<string>}
 */
export function buildActiveSubagentParentSet(summariesObj) {
  const activeParents = new Set();
  if (!summariesObj || typeof summariesObj !== 'object') {
    return activeParents;
  }
  for (const [childId, info] of Object.entries(summariesObj)) {
    if (!childId || FORBIDDEN_CONFIG_KEYS.has(childId) || !isChildTrajectoryActive(info)) continue;
    const parentId = extractParentSessionId(info, childId);
    if (parentId && parentId !== childId) {
      activeParents.add(parentId);
    }
    const rootId = extractRootSessionId(info);
    if (rootId && rootId !== childId) {
      activeParents.add(rootId);
    }
  }
  return activeParents;
}

/**
 * Returns true when any child/descendant subagent trajectory belonging to `sessionId`
 * is actively running or waiting on in-flight background work (`notFullyIdle`).
 *
 * @param {Record<string, any> | null | undefined} summariesObj
 * @param {string} sessionId
 * @returns {boolean}
 */
export function hasActiveSubagentsForSession(summariesObj, sessionId) {
  if (!summariesObj || typeof summariesObj !== 'object' || typeof sessionId !== 'string' || !sessionId) {
    return false;
  }
  return buildActiveSubagentParentSet(summariesObj).has(sessionId);
}

/**
 * Maps GetAllCascadeTrajectories response to sorted SessionSummary[] in O(N log N).
 *
 * @param {unknown} resp
 * @returns {Array<{
 *   sessionId: string,
 *   title: string,
 *   stepCount: number | null,
 *   status: string,
 *   isSubagent: boolean,
 *   hasActiveSubagents: boolean,
 *   lastModifiedTime: string,
 *   lastModifiedMs: number,
 * }>}
 */
export function mapTrajectorySummaries(resp) {
  const summariesObj =
    resp && typeof resp === 'object' && resp.trajectorySummaries && typeof resp.trajectorySummaries === 'object'
      ? resp.trajectorySummaries
      : {};
  const activeParents = buildActiveSubagentParentSet(summariesObj);

  const items = [];
  for (const [sessionId, info] of Object.entries(summariesObj)) {
    if (!sessionId || FORBIDDEN_CONFIG_KEYS.has(sessionId) || !info || typeof info !== 'object') continue;
    const lastModifiedTime = normalizeResetTime(info.lastModifiedTime) || '';
    const lastModifiedMs = lastModifiedTime ? Date.parse(lastModifiedTime) : 0;
    const isSubagent = isSubagentSummary(info, sessionId);
    items.push({
      sessionId,
      title: typeof info.summary === 'string' ? sanitizeDisplayText(info.summary) : '',
      stepCount: toNonNegativeIntOrNull(info.stepCount),
      status: typeof info.status === 'string' ? info.status : FALLBACK_TOKEN.UNKNOWN,
      isSubagent,
      hasActiveSubagents: activeParents.has(sessionId),
      lastModifiedTime,
      lastModifiedMs: Number.isFinite(lastModifiedMs) ? lastModifiedMs : 0,
    });
  }

  items.sort((a, b) => b.lastModifiedMs - a.lastModifiedMs);
  return items;
}

/**
 * Collects all compacted/checkpoint step indices reported by StreamAgentStateUpdates.
 *
 * @param {any} update
 * @returns {Set<number>}
 */
function extractCompactedStepSet(update) {
  const steps = new Set();
  const compactionInfo = update?.compactionInfo && typeof update.compactionInfo === 'object'
    ? update.compactionInfo
    : {};

  const indices = Array.isArray(compactionInfo.compactedAtStepIndices)
    ? compactionInfo.compactedAtStepIndices
    : Array.isArray(update?.compactedAtStepIndices)
      ? update.compactedAtStepIndices
      : null;

  if (indices) {
    for (const raw of indices) {
      const val = toNonNegativeIntOrNull(raw);
      if (val !== null) steps.add(val);
    }
  }

  for (const raw of [compactionInfo.lastCompactedStepIndex, compactionInfo.compactedStepIndex]) {
    const val = toNonNegativeIntOrNull(raw);
    if (val !== null) steps.add(val);
  }
  return steps;
}

/**
 * Extracts the latest compacted step index from real Antigravity LS fields:
 * `compactedAtStepIndices` array (primary), or `lastCompactedStepIndex`/`compactedStepIndex` (fallback).
 *
 * @param {any} update
 * @returns {number | null}
 */
export function extractLastCompactedStep(update) {
  const steps = extractCompactedStepSet(update);
  let maxStep = -1;
  for (const val of steps) {
    if (val > maxStep) {
      maxStep = val;
    }
  }
  return maxStep >= 0 ? maxStep : null;
}

function normalizeSkipStepSet(skipCheckpointSteps) {
  if (skipCheckpointSteps instanceof Set) return skipCheckpointSteps;
  if (Array.isArray(skipCheckpointSteps)) {
    const out = new Set();
    for (const raw of skipCheckpointSteps) {
      const val = toNonNegativeIntOrNull(raw);
      if (val !== null) out.add(val);
    }
    return out;
  }
  return null;
}

function extractProducedStepIndices(item) {
  if (Array.isArray(item?.stepIndices) && item.stepIndices.length > 0) {
    const valid = [];
    for (const raw of item.stepIndices) {
      const n = toNonNegativeIntOrNull(raw);
      if (n !== null) valid.push(n);
    }
    if (valid.length > 0) return valid;
  }
  const single = toNonNegativeIntOrNull(item?.stepIndex ?? item?.startStepIndex);
  return single === null ? [] : [single];
}

function isCheckpointSummaryMetadata(item, stepIdx, skipSet) {
  if (!skipSet || skipSet.size === 0) return false;
  const produced = extractProducedStepIndices(item);
  if (produced.length > 0) {
    return produced.every((n) => skipSet.has(n));
  }
  return stepIdx !== null && skipSet.has(stepIdx);
}

function isItemWithinVerifiedSteps(item, verifiedStepBounds) {
  if (!verifiedStepBounds) return true;
  const { startStep, endStepExclusive } = verifiedStepBounds;
  if (endStepExclusive <= startStep) return false;
  const produced = extractProducedStepIndices(item);
  return produced.length > 0 && produced.every((s) => s >= startStep && s < endStepExclusive);
}

function selectPreferredCandidate(currentConv, currentAny, candidate, hasContextWindow) {
  if (!candidate) return [currentConv, currentAny];
  const nextConv = hasContextWindow && currentConv === null ? candidate : currentConv;
  const nextAny = currentAny ?? candidate;
  return [nextConv, nextAny];
}

function toVerifiedStepBounds(tail) {
  if (!tail || !Array.isArray(tail.steps) || tail.steps.length === 0) {
    return { startStep: 0, endStepExclusive: 0 };
  }
  const startStep = toNonNegativeIntOrNull(tail.stepOffset) ?? 0;
  return {
    startStep,
    endStepExclusive: startStep + tail.steps.length,
  };
}

function extractModelUsageSnapshot(chatModel) {
  const u = chatModel?.usage;
  if (!u || typeof u !== 'object') return null;
  const inputTokens = toNonNegativeIntOrNull(u.inputTokens);
  const cacheReadTokens = toNonNegativeIntOrNull(u.cacheReadTokens);
  const cacheWriteTokens = toNonNegativeIntOrNull(u.cacheWriteTokens);
  if (inputTokens === null && cacheReadTokens === null && cacheWriteTokens === null) {
    return null;
  }
  return {
    apiProvider: u.apiProvider ?? chatModel.apiProvider ?? null,
    inputTokens,
    cacheReadTokens,
    cacheWriteTokens,
    outputTokens: toNonNegativeIntOrNull(u.outputTokens),
    thinkingOutputTokens: toNonNegativeIntOrNull(u.thinkingOutputTokens),
    responseOutputTokens: toNonNegativeIntOrNull(u.responseOutputTokens),
  };
}

/**
 * Computes actual provider-reported prompt tokens for a completed LLM call.
 * - OpenAI (`providerInputIncludesCache === true`): `inputTokens` already includes cached tokens.
 * - Gemini / Anthropic (`providerInputIncludesCache === false`): uncached `inputTokens` + `cacheReadTokens` + `cacheWriteTokens`.
 *
 * @param {any} usage
 * @returns {number | null}
 */
export function computeReportedPromptTokens(usage) {
  if (!usage || typeof usage !== 'object') return null;
  const input = toNonNegativeIntOrNull(usage.inputTokens);
  const cacheRead = toNonNegativeIntOrNull(usage.cacheReadTokens);
  const cacheWrite = toNonNegativeIntOrNull(usage.cacheWriteTokens);
  if (input === null && cacheRead === null && cacheWrite === null) {
    return null;
  }
  const total = providerInputIncludesCache(usage.apiProvider)
    ? Math.max(input ?? 0, cacheRead ?? 0)
    : (input ?? 0) + (cacheRead ?? 0) + (cacheWrite ?? 0);
  return total > 0 ? total : null;
}

function computeVisibleResponseTokens(usage) {
  if (!usage || typeof usage !== 'object') return 0;
  const explicit = toNonNegativeIntOrNull(usage.responseOutputTokens);
  if (explicit !== null) return explicit;
  const output = toNonNegativeIntOrNull(usage.outputTokens);
  const thinking = toNonNegativeIntOrNull(usage.thinkingOutputTokens);
  if (output !== null && thinking !== null) {
    return Math.max(0, output - thinking);
  }
  return 0;
}

function pickTokenGroupField(group, keys) {
  if (!group || typeof group !== 'object') return null;
  for (const key of keys) {
    const val = group[key];
    if (typeof val !== 'string') continue;
    const trimmed = val.trim();
    if (!trimmed || trimmed.toUpperCase().endsWith('_UNSPECIFIED')) continue;
    return trimmed;
  }
  return null;
}

/**
 * Proportionally scales pre-call token breakdown groups to match provider-reported prompt tokens
 * (exact largest-remainder integer rounding) and attributes visible assistant output to chat messages.
 *
 * @param {unknown[]} rawGroups
 * @param {number} targetPromptTokens
 * @param {number} [visibleResponseTokens=0]
 * @returns {Array<Record<string, unknown>> | null}
 */
export function scaleTokenBreakdownGroups(rawGroups, targetPromptTokens, visibleResponseTokens = 0) {
  if (!Array.isArray(rawGroups) || rawGroups.length === 0) return null;
  const target = toNonNegativeIntOrNull(targetPromptTokens);
  if (target === null || target <= 0) return null;
  const extraResponse = toNonNegativeIntOrNull(visibleResponseTokens) ?? 0;

  const entries = rawGroups.map((g) => ({
    group: g,
    raw: toNonNegativeIntOrNull(g?.numTokens ?? g?.estimatedTokens ?? g?.tokens ?? g?.tokenCount) ?? 0,
  }));
  const rawSum = entries.reduce((acc, e) => acc + e.raw, 0);
  if (rawSum <= 0) return null;

  let floorSum = 0;
  const scaled = entries.map((e, idx) => {
    if (e.raw <= 0) return { idx, group: e.group, tokens: 0, frac: -1 };
    const exact = (e.raw / rawSum) * target;
    const floored = Math.floor(exact);
    floorSum += floored;
    return { idx, group: e.group, tokens: floored, frac: exact - floored };
  });

  let remainder = target - floorSum;
  if (remainder > 0) {
    const byFrac = scaled
      .filter((s) => s.frac >= 0)
      .sort((a, b) => b.frac - a.frac || a.idx - b.idx);
    for (let i = 0; i < remainder && i < byFrac.length; i += 1) {
      byFrac[i].tokens += 1;
    }
  }

  const out = scaled
    .filter((s) => s.tokens > 0)
    .map((s) => ({
      displayName: s.group?.displayName,
      source: s.group?.source,
      groupType: s.group?.groupType,
      type: s.group?.type,
      name: s.group?.name,
      category: s.group?.category,
      numTokens: s.tokens,
    }));

  if (extraResponse > 0) {
    const chatGroup = findChatMessageGroup(out);
    if (chatGroup) {
      chatGroup.numTokens += extraResponse;
    } else {
      out.push({ type: TOKEN_GROUP_KEY.CHAT_MESSAGES, numTokens: extraResponse });
    }
  }
  return out;
}

/**
 * Finds the most recent generatorMetadata item with chatModel info (usage, model, or tokenBreakdown).
 * Supports oneof `{ metadata: { case: 'chatModel', value } }`, `startStepIndex`, `modelDisplayName`,
 * and `chatStartMetadata.contextWindowMetadata.tokenBreakdown.groups`.
 *
 * Prefers actual conversation turns (non-checkpoint entries carrying `contextWindowMetadata`) for
 * `modelName` so internal `/compact` summarization calls or auxiliary utility calls running on a
 * different host model never hijack the displayed session/subagent model name.
 *
 * @param {unknown[]} metadataList
 * @param {{
 *   skipCheckpointSteps?: Set<number> | number[] | null,
 *   verifiedStepBounds?: { startStep: number, endStepExclusive: number } | null,
 * }} [opts={}]
 * @returns {{
 *   modelName: string | null,
 *   modelId: string | null,
 *   apiProvider: string | null,
 *   inputTokens: number | null,
 *   cacheReadTokens: number | null,
 *   cacheWriteTokens: number | null,
 *   outputTokens: number | null,
 *   thinkingOutputTokens: number | null,
 *   responseOutputTokens: number | null,
 *   stepIndex: number | null,
 *   tokenBreakdownGroups: unknown[] | null,
 *   contextWindowEstimatedTokens: number | null,
 *   contextWindowEstimatedStepIndex: number | null,
 *   contextWindowMaxTokens: number | null,
 *   usageStepIndex: number | null,
 * } | null}
 */
export function extractLatestUsageMetadata(metadataList, opts = {}) {
  if (!Array.isArray(metadataList) || metadataList.length === 0) {
    return null;
  }

  const skipSet = normalizeSkipStepSet(opts?.skipCheckpointSteps);
  const verifiedStepBounds = opts?.verifiedStepBounds ?? null;

  let bestUsage = null;
  let bestUsageStepIndex = null;
  let fallbackUsage = null;
  let fallbackUsageStepIndex = null;
  let bestConversationModel = null;
  let bestNonCheckpointModel = null;
  let bestConversationModelId = null;
  let bestNonCheckpointModelId = null;
  let bestBreakdown = null;
  let fallbackBreakdown = null;
  let bestStepIndex = null;
  let bestContextWindowEstimated = null;
  let bestContextWindowEstimatedStepIndex = null;
  let fallbackContextWindowEstimated = null;
  let fallbackContextWindowEstimatedStepIndex = null;
  let bestContextWindowMax = null;
  let fallbackContextWindowMax = null;

  for (let i = metadataList.length - 1; i >= 0; i -= 1) {
    const item = metadataList[i];
    const chatModel = unwrapChatModel(item);
    if (!chatModel) continue;

    // Real Antigravity LS: `stepIndices[last]` is the actual step produced by this chatModel call,
    // whereas `chatStartMetadata.startStepIndex` is the context window's start (last checkpoint) index.
    const lastStepFromArray =
      Array.isArray(item?.stepIndices) && item.stepIndices.length > 0
        ? item.stepIndices[item.stepIndices.length - 1]
        : null;
    const stepIdx = toNonNegativeIntOrNull(
      lastStepFromArray ??
        item?.stepIndex ??
        item?.startStepIndex ??
        chatModel?.chatStartMetadata?.startStepIndex,
    );
    if (bestStepIndex === null && stepIdx !== null) {
      bestStepIndex = stepIdx;
    }

    const isCheckpointCall = isCheckpointSummaryMetadata(item, stepIdx, skipSet);
    const cwm = chatModel?.chatStartMetadata?.contextWindowMetadata;
    const hasCwmObj = Boolean(cwm && typeof cwm === 'object');
    const cwmEst = hasCwmObj ? toNonNegativeIntOrNull(cwm.estimatedTokensUsed) : null;
    const cwmMax = hasCwmObj ? toNonNegativeIntOrNull(cwm.maxContextTokens) : null;
    const cwmGroups = hasCwmObj && Array.isArray(cwm?.tokenBreakdown?.groups) && cwm.tokenBreakdown.groups.length > 0
      ? cwm.tokenBreakdown.groups
      : null;
    const hasContextWindow = cwmEst !== null || cwmMax !== null || cwmGroups !== null;

    const candidateModelId = sanitizeNullableDisplayText(chatModel.model);
    const candidateModel =
      sanitizeNullableDisplayText(chatModel.modelDisplayName) ||
      candidateModelId ||
      sanitizeNullableDisplayText(chatModel.modelName) ||
      null;
    const canTrustModel = !isCheckpointCall && isItemWithinVerifiedSteps(item, verifiedStepBounds);
    if (canTrustModel) {
      [bestConversationModel, bestNonCheckpointModel] = selectPreferredCandidate(
        bestConversationModel,
        bestNonCheckpointModel,
        candidateModel,
        hasContextWindow,
      );
      [bestConversationModelId, bestNonCheckpointModelId] = selectPreferredCandidate(
        bestConversationModelId,
        bestNonCheckpointModelId,
        candidateModelId,
        hasContextWindow,
      );
    }

    // Keep checkpoint-step summarization metadata strictly as a fallback when no non-checkpoint
    // conversation turn exists in the tail window, so it never overrides conversation model/tokens.
    const parsedUsage = extractModelUsageSnapshot(chatModel);
    if (isCheckpointCall) {
      if (fallbackContextWindowEstimated === null && cwmEst !== null) {
        fallbackContextWindowEstimated = cwmEst;
        fallbackContextWindowEstimatedStepIndex = stepIdx;
      }
      if (fallbackContextWindowMax === null && cwmMax !== null) {
        fallbackContextWindowMax = cwmMax;
      }
      if (fallbackBreakdown === null && cwmGroups !== null) {
        fallbackBreakdown = cwmGroups;
      }
      if (fallbackUsage === null && parsedUsage !== null) {
        fallbackUsage = parsedUsage;
        fallbackUsageStepIndex = stepIdx;
      }
      continue;
    }

    if (hasCwmObj) {
      if (bestContextWindowEstimated === null && cwmEst !== null) {
        bestContextWindowEstimated = cwmEst;
        bestContextWindowEstimatedStepIndex = stepIdx;
      }
      if (bestContextWindowMax === null && cwmMax !== null) {
        bestContextWindowMax = cwmMax;
      }
    }

    if (bestBreakdown === null && cwmGroups !== null) {
      bestBreakdown = cwmGroups;
    }

    // Skip empty usage: {} objects so scan continues to an earlier item with actual token counts
    if (bestUsage === null && parsedUsage !== null) {
      bestUsage = parsedUsage;
      bestUsageStepIndex = stepIdx;
    }

    if (
      bestUsage &&
      bestConversationModel &&
      bestBreakdown &&
      bestContextWindowEstimated !== null &&
      bestContextWindowMax !== null
    ) {
      break;
    }
  }

  const bestModel = bestConversationModel ?? bestNonCheckpointModel;
  const bestModelId = bestConversationModelId ?? bestNonCheckpointModelId;
  const resolvedUsage = bestUsage ?? fallbackUsage;
  const resolvedUsageStepIndex = bestUsage ? bestUsageStepIndex : fallbackUsageStepIndex;
  const resolvedBreakdown = bestBreakdown ?? fallbackBreakdown;
  const resolvedCwmEst =
    bestContextWindowEstimated !== null ? bestContextWindowEstimated : fallbackContextWindowEstimated;
  const resolvedCwmEstStep =
    bestContextWindowEstimated !== null
      ? bestContextWindowEstimatedStepIndex
      : fallbackContextWindowEstimatedStepIndex;
  const resolvedCwmMax =
    bestContextWindowMax !== null ? bestContextWindowMax : fallbackContextWindowMax;

  if (
    !resolvedUsage &&
    !bestModel &&
    !resolvedBreakdown &&
    resolvedCwmEst === null &&
    resolvedCwmMax === null
  ) {
    return null;
  }

  return {
    modelName: bestModel,
    modelId: bestModelId,
    apiProvider: resolvedUsage?.apiProvider ?? null,
    inputTokens: resolvedUsage?.inputTokens ?? null,
    cacheReadTokens: resolvedUsage?.cacheReadTokens ?? null,
    cacheWriteTokens: resolvedUsage?.cacheWriteTokens ?? null,
    outputTokens: resolvedUsage?.outputTokens ?? null,
    thinkingOutputTokens: resolvedUsage?.thinkingOutputTokens ?? null,
    responseOutputTokens: resolvedUsage?.responseOutputTokens ?? null,
    stepIndex: bestStepIndex,
    tokenBreakdownGroups: resolvedBreakdown,
    contextWindowEstimatedTokens: resolvedCwmEst,
    contextWindowEstimatedStepIndex: resolvedCwmEstStep,
    contextWindowMaxTokens: resolvedCwmMax,
    usageStepIndex: resolvedUsageStepIndex,
  };
}

const MAX_CASCADE_CONFIG_BYTES = 64 * 1024;
const MAX_CASCADE_CONFIG_DEPTH = 16;
const FORBIDDEN_CONFIG_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function cloneSafeConfigValue(value, depth = 0) {
  if (depth > MAX_CASCADE_CONFIG_DEPTH) return undefined;
  if (value === null || value === undefined) return value;
  const t = typeof value;
  if (t === 'string' || t === 'number' || t === 'boolean') return value;
  if (Array.isArray(value)) {
    const arr = [];
    for (const item of value) {
      const cloned = cloneSafeConfigValue(item, depth + 1);
      if (cloned !== undefined) arr.push(cloned);
    }
    return arr;
  }
  if (t !== 'object') return undefined;
  const out = {};
  for (const [k, v] of Object.entries(value)) {
    if (FORBIDDEN_CONFIG_KEYS.has(k) || v === undefined) continue;
    const cloned = cloneSafeConfigValue(v, depth + 1);
    if (cloned !== undefined) out[k] = cloned;
  }
  return out;
}

function hasValidCascadePlanModel(cfg) {
  if (!cfg || typeof cfg !== 'object' || !Object.hasOwn(cfg, 'plannerConfig')) return false;
  const planner = cfg.plannerConfig;
  if (!planner || typeof planner !== 'object') return false;
  if (Object.hasOwn(planner, 'planModel') && typeof planner.planModel === 'string' && planner.planModel.trim()) {
    return true;
  }
  if (Object.hasOwn(planner, 'requestedModel')) {
    if (typeof planner.requestedModel === 'string' && planner.requestedModel.trim()) return true;
    if (
      planner.requestedModel &&
      typeof planner.requestedModel === 'object' &&
      Object.hasOwn(planner.requestedModel, 'model') &&
      typeof planner.requestedModel.model === 'string' &&
      planner.requestedModel.model.trim()
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Validates and deep-clones a session cascadeConfig payload so SendUserCascadeMessage
 * preserves the active session's planModel/executorConfig without mutating cached state
 * or exceeding size/depth bounds.
 *
 * @param {unknown} rawConfig
 * @returns {Record<string, unknown> | null}
 */
export function sanitizeCascadeConfig(rawConfig) {
  if (!rawConfig || typeof rawConfig !== 'object' || Array.isArray(rawConfig)) {
    return null;
  }
  const cloned = cloneSafeConfigValue(rawConfig, 0);
  if (!cloned || !hasValidCascadePlanModel(cloned)) {
    return null;
  }
  try {
    if (Buffer.byteLength(JSON.stringify(cloned), 'utf8') > MAX_CASCADE_CONFIG_BYTES) {
      return null;
    }
  } catch (sizeErr) {
    writeTelemetryWarning('cascadeConfig serialization warning', sizeErr);
    return null;
  }
  return cloned;
}

/**
 * Extracts the most recent valid cascadeConfig (`userConfig` or `lastUserConfig`)
 * from a trajectory steps slice by scanning backwards over USER_INPUT steps.
 *
 * @param {unknown[]} steps
 * @returns {Record<string, unknown> | null}
 */
export function extractLatestCascadeConfig(steps) {
  if (!Array.isArray(steps) || steps.length === 0) return null;
  for (let i = steps.length - 1; i >= 0; i -= 1) {
    const ui = steps[i]?.userInput;
    if (!ui || typeof ui !== 'object') continue;
    const candidate = sanitizeCascadeConfig(ui.userConfig) ?? sanitizeCascadeConfig(ui.lastUserConfig);
    if (candidate) return candidate;
  }
  return null;
}

function extractStepErrorSummary(step) {
  const errObj = step?.errorMessage?.error ?? step?.errorMessage;
  if (!errObj || typeof errObj !== 'object') return null;
  const raw =
    readTrimmedString(errObj, 'shortError') ||
    readTrimmedString(errObj, 'userErrorMessage') ||
    readTrimmedString(errObj, 'modelErrorMessage');
  if (!raw) return null;
  const cleaned = sanitizeDisplayText(raw).trim();
  return cleaned ? cleaned.slice(0, 200) : null;
}

function isCompactUserInputStep(step) {
  if (!step || typeof step !== 'object') return false;
  const ui = step.userInput && typeof step.userInput === 'object' ? step.userInput : null;
  if (!ui) return false;
  const items = Array.isArray(ui.items) ? ui.items : [];
  for (const entry of items) {
    if (!entry || typeof entry !== 'object') continue;
    const sc =
      entry.item?.slashCommand ??
      (entry.item?.case === 'slashCommand' ? entry.item.value : null) ??
      entry.slashCommand ??
      null;
    const scName =
      typeof sc?.info?.name === 'string'
        ? sc.info.name.trim().toLowerCase()
        : typeof sc?.name === 'string'
          ? sc.name.trim().toLowerCase()
          : '';
    if (scName === 'compact') return true;
    const txt = typeof entry.text === 'string' ? entry.text.trim() : '';
    if (txt && /^\/compact(?:\s|$)/i.test(txt)) return true;
  }
  const resp = typeof ui.userResponse === 'string' ? ui.userResponse.trim() : '';
  return Boolean(resp && /^\/compact(?:\s|$)/i.test(resp));
}

function isAutoResumeUserInputStep(step) {
  const ui = step?.userInput && typeof step.userInput === 'object' ? step.userInput : null;
  if (!ui) return false;
  if (typeof ui.userResponse === 'string' && isAutoResumePromptText(ui.userResponse)) {
    return true;
  }
  const items = Array.isArray(ui.items) ? ui.items : [];
  if (items.length === 0) return false;
  let sawText = false;
  for (const entry of items) {
    if (!entry || typeof entry !== 'object') return false;
    if (typeof entry.text === 'string' && entry.text.trim()) {
      sawText = true;
      if (!isAutoResumePromptText(entry.text)) return false;
    } else {
      return false;
    }
  }
  return sawText;
}

function isNonCompactUserInputStep(step) {
  if (!step || typeof step !== 'object') return false;
  const ui = step.userInput && typeof step.userInput === 'object' ? step.userInput : null;
  if (!ui) return false;
  if (isCompactUserInputStep(step) || isAutoResumeUserInputStep(step)) return false;
  const items = Array.isArray(ui.items) ? ui.items : [];
  return items.length > 0 || (typeof ui.userResponse === 'string' && ui.userResponse.trim().length > 0);
}

function isCheckpointStep(step) {
  if (!step || typeof step !== 'object') return false;
  const stepType = String(step.type || '').toUpperCase();
  return (
    stepType === 'CORTEX_STEP_TYPE_CHECKPOINT' ||
    stepType.includes('CHECKPOINT') ||
    Boolean(step.checkpoint && typeof step.checkpoint === 'object')
  );
}

function isInterveningBookkeepingStep(step) {
  if (!step || typeof step !== 'object') return false;
  if (isCheckpointStep(step)) return false;
  const stepType = String(step.type || '').toUpperCase();
  return (
    stepType === 'CORTEX_STEP_TYPE_SYSTEM_MESSAGE' ||
    stepType === 'CORTEX_STEP_TYPE_EPHEMERAL_MESSAGE' ||
    Boolean(step.systemMessage && typeof step.systemMessage === 'object')
  );
}

function classifyCheckpointTrigger(tailSteps, checkpointIndex, baseOffset) {
  for (let j = checkpointIndex - 1; j >= 0; j -= 1) {
    const prev = tailSteps[j];
    if (!prev || typeof prev !== 'object') continue;
    if (isInterveningBookkeepingStep(prev)) continue;
    const prevType = String(prev.type || '').toUpperCase();
    const isUserInput =
      prevType === 'CORTEX_STEP_TYPE_USER_INPUT' ||
      Boolean(prev.userInput && typeof prev.userInput === 'object');
    if (isUserInput) {
      if (isCompactUserInputStep(prev)) return CHECKPOINT_TRIGGER.COMMAND;
      if (isNonCompactUserInputStep(prev) || isAutoResumeUserInputStep(prev)) {
        return CHECKPOINT_TRIGGER.HOST;
      }
      return CHECKPOINT_TRIGGER.UNKNOWN;
    }
    return CHECKPOINT_TRIGGER.HOST;
  }
  return baseOffset === 0 ? CHECKPOINT_TRIGGER.HOST : CHECKPOINT_TRIGGER.UNKNOWN;
}

function resolveCheckpointStepIndex(step, explicitStep, positionalStep) {
  const includedEnd = toNonNegativeIntOrNull(step.checkpoint?.includedStepIndexEnd);
  if (explicitStep !== null) return explicitStep;
  if (positionalStep !== null && includedEnd !== null) {
    return Math.max(positionalStep, includedEnd);
  }
  return positionalStep ?? includedEnd;
}

function isRunningCheckpointStatus(status) {
  return (
    status.includes(TRAJECTORY_STATUS_KEYWORD.RUNNING) ||
    status.includes(TRAJECTORY_STATUS_KEYWORD.PENDING) ||
    status.includes(TRAJECTORY_STATUS_KEYWORD.IN_PROGRESS)
  );
}

function isCompletedCheckpointStatus(status) {
  return (
    !status ||
    status.includes(CHECKPOINT_STATUS_KEYWORD.DONE) ||
    status.includes(CHECKPOINT_STATUS_KEYWORD.COMPLETE)
  );
}

function inspectTailCheckpointStep(state, tailSteps, i, baseOffset) {
  const step = tailSteps[i];
  if (!step || typeof step !== 'object') return;
  const stepType = String(step.type || '').toUpperCase();
  const explicitStep = toNonNegativeIntOrNull(
    step.stepIndex ?? step.metadata?.sourceTrajectoryStepInfo?.stepIndex,
  );
  const positionalStep = toNonNegativeIntOrNull(baseOffset + i);
  const stepIdx = explicitStep ?? positionalStep;

  if (state.lastCompactCommandStep === null && isCompactUserInputStep(step)) {
    state.lastCompactCommandStep = stepIdx;
  } else if (state.lastNonCompactUserInputStep === null && isNonCompactUserInputStep(step)) {
    state.lastNonCompactUserInputStep = stepIdx;
  }

  const isErrorStep =
    stepType === 'CORTEX_STEP_TYPE_ERROR_MESSAGE' ||
    Boolean(step.errorMessage && typeof step.errorMessage === 'object');
  if (isErrorStep) {
    if (state.lastErrorStep === null) {
      state.lastErrorStep = stepIdx;
      state.lastErrorMessage = extractStepErrorSummary(step);
    }
    return;
  }

  if (!isCheckpointStep(step)) return;

  const resolvedStep = resolveCheckpointStepIndex(step, explicitStep, positionalStep);
  if (resolvedStep !== null) {
    state.checkpointStepSet.add(resolvedStep);
  }

  const status = String(step.status || '').toUpperCase();
  if (isRunningCheckpointStatus(status)) {
    // Only treat a checkpoint as active when neither a newer completed checkpoint
    // nor a newer host execution error has already superseded it in the tail window.
    if (state.lastCompletedStep === null && state.lastErrorStep === null) {
      state.inProgress = true;
    }
    return;
  }

  if (
    isCompletedCheckpointStatus(status) &&
    resolvedStep !== null &&
    (state.lastCompletedStep === null || state.lastCompactCommandCompletedStep === null)
  ) {
    const trigger = classifyCheckpointTrigger(tailSteps, i, baseOffset);
    if (state.lastCompletedStep === null) {
      state.lastCompletedStep = resolvedStep;
      state.lastCompletedTrigger = trigger;
      state.summaryChars =
        typeof step.checkpoint?.sessionSummary === 'string'
          ? step.checkpoint.sessionSummary.length
          : 0;
    }
    if (
      state.lastCompactCommandCompletedStep === null &&
      trigger === CHECKPOINT_TRIGGER.COMMAND
    ) {
      state.lastCompactCommandCompletedStep = resolvedStep;
    }
  }
}

/**
 * Extracts completed or in-progress compaction checkpoint info and recent host errors from
 * a bounded tail of GetCascadeTrajectorySteps (CORTEX_STEP_TYPE_CHECKPOINT / ERROR_MESSAGE),
 * distinguishing explicit `/compact` command checkpoints from host-native auto-checkpoints.
 *
 * @param {unknown[]} tailSteps
 * @param {number} [stepOffset=0]
 * @returns {{
 *   lastCompletedStep: number | null,
 *   lastCompletedTrigger: 'command' | 'host' | 'unknown' | null,
 *   lastCompactCommandStep: number | null,
 *   lastCompactCommandCompletedStep: number | null,
 *   lastNonCompactUserInputStep: number | null,
 *   summaryChars: number,
 *   inProgress: boolean,
 *   checkpointSteps: number[],
 *   lastErrorStep: number | null,
 *   lastErrorMessage: string | null,
 * }}
 */
export function extractTailCheckpoint(tailSteps, stepOffset = 0) {
  if (!Array.isArray(tailSteps) || tailSteps.length === 0) {
    return {
      lastCompletedStep: null,
      lastCompletedTrigger: null,
      lastCompactCommandStep: null,
      lastCompactCommandCompletedStep: null,
      lastNonCompactUserInputStep: null,
      summaryChars: 0,
      inProgress: false,
      checkpointSteps: [],
      lastErrorStep: null,
      lastErrorMessage: null,
    };
  }
  const baseOffset =
    typeof stepOffset === 'number' && Number.isFinite(stepOffset) && stepOffset >= 0
      ? Math.floor(stepOffset)
      : 0;

  const state = {
    lastCompletedStep: null,
    lastCompletedTrigger: null,
    lastCompactCommandStep: null,
    lastCompactCommandCompletedStep: null,
    lastNonCompactUserInputStep: null,
    summaryChars: 0,
    inProgress: false,
    lastErrorStep: null,
    lastErrorMessage: null,
    checkpointStepSet: new Set(),
  };

  for (let i = tailSteps.length - 1; i >= 0; i -= 1) {
    inspectTailCheckpointStep(state, tailSteps, i, baseOffset);
  }

  return {
    lastCompletedStep: state.lastCompletedStep,
    lastCompletedTrigger: state.lastCompletedTrigger,
    lastCompactCommandStep: state.lastCompactCommandStep,
    lastCompactCommandCompletedStep: state.lastCompactCommandCompletedStep,
    lastNonCompactUserInputStep: state.lastNonCompactUserInputStep,
    summaryChars: state.summaryChars,
    inProgress: state.inProgress,
    checkpointSteps: Array.from(state.checkpointStepSet),
    lastErrorStep: state.lastErrorStep,
    lastErrorMessage: state.lastErrorMessage,
  };
}

function buildCheckpointStepSet(update, tailCheckpoint, knownCheckpoint, extraUpdate = null) {
  const checkpointStepSet = extractCompactedStepSet(update);
  if (extraUpdate) {
    for (const cpStep of extractCompactedStepSet(extraUpdate)) {
      checkpointStepSet.add(cpStep);
    }
  }
  if (Array.isArray(tailCheckpoint?.checkpointSteps)) {
    for (const cpStep of tailCheckpoint.checkpointSteps) {
      checkpointStepSet.add(cpStep);
    }
  }
  const knownCpStep = toNonNegativeIntOrNull(knownCheckpoint?.lastCompletedStep);
  if (knownCpStep !== null) {
    checkpointStepSet.add(knownCpStep);
  }
  return checkpointStepSet;
}

function isSystemOrToolGroupKey(rawKey) {
  const key = String(rawKey || '').toUpperCase();
  return key.includes('SYSTEM') || key.includes('TOOL');
}

function isPrimaryChatOrAssistantGroupKey(rawKey) {
  const key = String(rawKey || '').toUpperCase();
  if (!key || isSystemOrToolGroupKey(key)) return false;
  return key.includes('CHAT') || key.includes('ASSISTANT') || key.includes('CONVERSATION');
}

function isSecondaryChatMessageGroupKey(rawKey) {
  const key = String(rawKey || '').toUpperCase();
  if (!key || isSystemOrToolGroupKey(key)) return false;
  return key.includes('MESSAGE') || key.includes('USER');
}

function findChatMessageGroup(groups) {
  const keyOf = (g) =>
    pickTokenGroupField(g, ['source', 'groupType', 'type', 'name', 'category', 'displayName']) ?? '';
  return (
    groups.find((g) => isPrimaryChatOrAssistantGroupKey(keyOf(g))) ??
    groups.find((g) => isSecondaryChatMessageGroupKey(keyOf(g))) ??
    null
  );
}

function resolveScaledMetaGroups({
  streamGroups,
  metaGroups,
  usedCalibratedFallback,
  usedTokens,
  compactionJustCompleted,
  latestUsage,
  reportedPromptTokens,
  visibleResponseTokens,
}) {
  if (streamGroups || !metaGroups) return null;
  if (usedCalibratedFallback && reportedPromptTokens !== null) {
    return scaleTokenBreakdownGroups(metaGroups, reportedPromptTokens, visibleResponseTokens);
  }
  if (usedTokens === null) return null;
  if (usedTokens === 0) return [];
  const useVisibleSplit =
    !compactionJustCompleted &&
    visibleResponseTokens > 0 &&
    usedTokens > visibleResponseTokens &&
    isUsageAlignedWithCwm(latestUsage, reportedPromptTokens);
  const targetPrompt = useVisibleSplit ? usedTokens - visibleResponseTokens : usedTokens;
  const extraResp = useVisibleSplit ? visibleResponseTokens : 0;
  return scaleTokenBreakdownGroups(metaGroups, targetPrompt, extraResp);
}

function buildPostCompactEstimate(latestUsage, effectiveSummaryChars, estimatedUsed) {
  let systemTokens = 0;
  const prevGroups = Array.isArray(latestUsage?.tokenBreakdownGroups)
    ? latestUsage.tokenBreakdownGroups
    : [];
  for (const g of prevGroups) {
    const key = pickTokenGroupField(g, ['source', 'groupType', 'type', 'name', 'category']) ?? '';
    const toks = toNonNegativeIntOrNull(g?.numTokens ?? g?.estimatedTokens ?? g?.tokens ?? g?.tokenCount);
    if (toks !== null && toks > 0 && isSystemOrToolGroupKey(key)) {
      systemTokens += toks;
    }
  }
  const summaryTokens = effectiveSummaryChars > 0 ? Math.ceil(effectiveSummaryChars / 3) : 0;
  const postCompactTotal = systemTokens + summaryTokens;
  let usedTokens = null;
  if (postCompactTotal > 0) {
    usedTokens = estimatedUsed !== null ? Math.min(postCompactTotal, estimatedUsed) : postCompactTotal;
  }
  const rawBreakdown = [];
  if (systemTokens > 0) {
    rawBreakdown.push({ source: TOKEN_GROUP_KEY.SYSTEM, numTokens: systemTokens });
  }
  if (summaryTokens > 0) {
    rawBreakdown.push({ source: TOKEN_GROUP_KEY.CHAT_MESSAGES, numTokens: summaryTokens });
  }
  let breakdown = rawBreakdown;
  if (usedTokens !== null && usedTokens < postCompactTotal) {
    breakdown =
      usedTokens <= 0 ? [] : (scaleTokenBreakdownGroups(rawBreakdown, usedTokens, 0) ?? []);
  }
  return {
    usedTokens,
    usedTokensSource: USED_TOKENS_SOURCE.AFTER_COMPACTION,
    compactionJustCompleted: true,
    postCompactBreakdownOverride: breakdown,
    usedCalibratedFallback: false,
  };
}

function resolveContextTokenState({
  streamEstimatedUsed,
  afterCompactBool,
  afterCompactTokens,
  compactionIsCurrent,
  checkpointNewerThanMeta,
  latestUsage,
  calibratedFallbackTokens,
  effectiveSummaryChars,
  estimatedUsed,
}) {
  if (checkpointNewerThanMeta) {
    return buildPostCompactEstimate(latestUsage, effectiveSummaryChars, estimatedUsed);
  }
  if (afterCompactBool === true && estimatedUsed !== null) {
    return {
      usedTokens: estimatedUsed,
      usedTokensSource: compactionIsCurrent ? USED_TOKENS_SOURCE.AFTER_COMPACTION : USED_TOKENS_SOURCE.ESTIMATED,
      compactionJustCompleted: compactionIsCurrent,
      postCompactBreakdownOverride: null,
      usedCalibratedFallback: streamEstimatedUsed === null && calibratedFallbackTokens !== null,
    };
  }
  if (compactionIsCurrent && afterCompactTokens !== null && afterCompactTokens > 0) {
    return {
      usedTokens: afterCompactTokens,
      usedTokensSource: USED_TOKENS_SOURCE.AFTER_COMPACTION,
      compactionJustCompleted: true,
      postCompactBreakdownOverride: null,
      usedCalibratedFallback: false,
    };
  }
  if (streamEstimatedUsed !== null) {
    return {
      usedTokens: streamEstimatedUsed,
      usedTokensSource: USED_TOKENS_SOURCE.ESTIMATED,
      compactionJustCompleted: false,
      postCompactBreakdownOverride: null,
      usedCalibratedFallback: false,
    };
  }
  const hasCwmEstimate =
    latestUsage?.contextWindowEstimatedTokens !== null &&
    latestUsage?.contextWindowEstimatedTokens !== undefined;
  if (calibratedFallbackTokens !== null) {
    return {
      usedTokens: calibratedFallbackTokens,
      usedTokensSource: hasCwmEstimate ? USED_TOKENS_SOURCE.ESTIMATED : USED_TOKENS_SOURCE.USAGE_FALLBACK,
      compactionJustCompleted: false,
      postCompactBreakdownOverride: null,
      usedCalibratedFallback: true,
    };
  }
  if (hasCwmEstimate) {
    return {
      usedTokens: latestUsage.contextWindowEstimatedTokens,
      usedTokensSource: USED_TOKENS_SOURCE.ESTIMATED,
      compactionJustCompleted: false,
      postCompactBreakdownOverride: null,
      usedCalibratedFallback: false,
    };
  }
  return {
    usedTokens: null,
    usedTokensSource: USED_TOKENS_SOURCE.UNAVAILABLE,
    compactionJustCompleted: false,
    postCompactBreakdownOverride: null,
    usedCalibratedFallback: false,
  };
}

function isUsageAlignedWithCwm(latestUsage, reportedPromptTokens) {
  if (reportedPromptTokens === null) return false;
  if (
    latestUsage?.contextWindowEstimatedTokens === null ||
    latestUsage?.contextWindowEstimatedTokens === undefined
  ) {
    return true;
  }
  if (latestUsage.usageStepIndex === null) return false;
  return (
    latestUsage.contextWindowEstimatedStepIndex === null ||
    latestUsage.usageStepIndex >= latestUsage.contextWindowEstimatedStepIndex
  );
}

/**
 * Maps StreamAgentStateUpdates 1st frame + tail metadata + trajectory summary
 * into a vendor-neutral ContextTelemetry DTO.
 *
 * Enforces:
 * - Fail-Closed: NEVER falls back to requestedSessionId when update.conversationId is missing.
 * - Repeated-compact guard: requires lastCompactedStep >= latestActivityStep in BOTH boolean and numeric branches.
 * - Real LS schema: compactedAtStepIndices[], oneof chatModel, startStepIndex, modelDisplayName,
 *   tokenBreakdown.groups[].source & numTokens.
 * - Oversized >4MB stream post-compaction sync: detects CORTEX_STEP_TYPE_CHECKPOINT in tailSteps so
 *   usedTokens, lastCompactedStep, and compaction state update immediately after /compact completes.
 *
 * @param {{
 *   requestedSessionId: string,
 *   streamFrame: any,
 *   trajectorySummary?: any,
 *   generatorMetadata?: unknown[],
 *   tailSteps?: unknown[],
 *   tailStepsOffset?: number,
 *   knownCheckpoint?: { lastCompletedStep: number, summaryChars: number, lastCompletedTrigger?: 'command' | 'host' | 'unknown' | null, lastCompactCommandCompletedStep?: number | null } | null,
 *   hasActiveSubagents?: boolean,
 *   verifiedStepBounds?: { startStep: number, endStepExclusive: number } | null,
 * }} input
 * @returns {{
 *   sessionId: string,
 *   title: string,
 *   status: string,
 *   isSubagent: boolean,
 *   hasActiveSubagents: boolean,
 *   modelName: string | null,
 *   stepCount: number | null,
 *   usedTokens: number | null,
 *   usedTokensSource: string,
 *   maxContextTokens: number | null,
 *   cacheHitPercent: number | null,
 *   cacheReadTokens: number | null,
 *   inputTokens: number | null,
 *   lastCompactedStep: number | null,
 *   lastCompactedTrigger: 'command' | 'host' | 'unknown' | null,
 *   lastCompactCommandCompletedStep: number | null,
 *   lastNonCompactUserInputStep: number | null,
 *   tailStepsInspected: boolean,
 *   estimatedAfterCompaction: boolean | number | null,
 *   compactionJustCompleted: boolean,
 *   hostCompactionInProgress: boolean,
 *   lastErrorStep: number | null,
 *   lastErrorMessage: string | null,
 *   tokenBreakdown: Array<{ key: string, label: string, tokens: number }>,
 * }}
 */
export function mapSessionTelemetry({
  requestedSessionId: _requestedSessionId,
  streamFrame,
  trajectorySummary = null,
  generatorMetadata = [],
  tailSteps = [],
  tailStepsOffset = 0,
  knownCheckpoint = null,
  hasActiveSubagents = false,
  verifiedStepBounds = null,
}) {
  const update = streamFrame?.update ?? streamFrame ?? {};

  // Fail-Closed: Missing conversationId must NOT fall back to requestedSessionId.
  const reportedId = readTrimmedString(update, 'conversationId') || '';

  const cwu = update.contextWindowUsage && typeof update.contextWindowUsage === 'object'
    ? update.contextWindowUsage
    : {};

  const tailCheckpoint = extractTailCheckpoint(tailSteps, tailStepsOffset);
  const knownCpStep = toNonNegativeIntOrNull(knownCheckpoint?.lastCompletedStep);
  const knownCpSummaryChars = toNonNegativeIntOrNull(knownCheckpoint?.summaryChars) ?? 0;
  const checkpointStepSet = buildCheckpointStepSet(update, tailCheckpoint, knownCheckpoint);

  const latestUsage = extractLatestUsageMetadata(generatorMetadata, {
    skipCheckpointSteps: checkpointStepSet,
    verifiedStepBounds,
  });
  const lastMetaStepIndex = latestUsage ? latestUsage.stepIndex : null;
  const effectiveCheckpointStep =
    tailCheckpoint.lastCompletedStep !== null && knownCpStep !== null
      ? Math.max(tailCheckpoint.lastCompletedStep, knownCpStep)
      : tailCheckpoint.lastCompletedStep ?? knownCpStep;
  const effectiveSummaryChars =
    effectiveCheckpointStep !== null &&
    effectiveCheckpointStep === tailCheckpoint.lastCompletedStep &&
    tailCheckpoint.summaryChars > 0
      ? tailCheckpoint.summaryChars
      : effectiveCheckpointStep !== null && effectiveCheckpointStep === knownCpStep
        ? knownCpSummaryChars
        : tailCheckpoint.summaryChars;

  const streamEstimatedUsed = toNonNegativeIntOrNull(cwu.estimatedTokensUsed);
  const reportedPromptTokens = computeReportedPromptTokens(latestUsage);
  const visibleResponseTokens = computeVisibleResponseTokens(latestUsage);
  const calibratedFallbackTokens = isUsageAlignedWithCwm(latestUsage, reportedPromptTokens)
    ? reportedPromptTokens + visibleResponseTokens
    : null;
  // Fallback to calibrated model usage (matching LS computeContextWindowUsage) or pre-call cwm estimate
  const estimatedUsed =
    streamEstimatedUsed ??
    calibratedFallbackTokens ??
    latestUsage?.contextWindowEstimatedTokens ??
    null;
  const rawAfterCompact = cwu.estimatedAfterCompaction;
  const afterCompactBool = typeof rawAfterCompact === 'boolean' ? rawAfterCompact : null;
  const afterCompactTokens =
    afterCompactBool === null ? toNonNegativeIntOrNull(rawAfterCompact) : null;

  const maxContextTokens =
    toNonNegativeIntOrNull(cwu.maxContextTokens) ??
    latestUsage?.contextWindowMaxTokens ??
    null;
  const lastStepIndex = toNonNegativeIntOrNull(cwu.lastStepIndex);
  const streamCompactedStep = extractLastCompactedStep(update);
  const lastCompactedStep =
    streamCompactedStep !== null && effectiveCheckpointStep !== null
      ? Math.max(streamCompactedStep, effectiveCheckpointStep)
      : streamCompactedStep ?? effectiveCheckpointStep;

  const latestActivityStep = Math.max(
    lastMetaStepIndex ?? -1,
    lastStepIndex ?? -1,
  );

  // Require lastCompactedStep >= latestActivityStep in BOTH boolean and numeric branches
  const compactionIsCurrent =
    lastCompactedStep !== null &&
    lastCompactedStep >= 0 &&
    lastCompactedStep >= latestActivityStep;

  // Oversized >4MB stream fallback: compare the checkpoint step against the specific metadata step
  // that actually supplied the token count (not a newer streaming/partial item with empty usage: {}),
  // and treat metadata at or before the checkpoint step (including the summarization call itself)
  // as pre-compaction so stale tokens never leak back in.
  const tokenSourceMetaStep =
    calibratedFallbackTokens !== null && latestUsage?.usageStepIndex != null
      ? latestUsage.usageStepIndex
      : latestUsage?.contextWindowEstimatedTokens != null
        ? latestUsage.contextWindowEstimatedStepIndex
        : reportedPromptTokens !== null
          ? latestUsage.usageStepIndex
          : lastMetaStepIndex;

  const hasNumericAfterCompact =
    compactionIsCurrent && afterCompactTokens !== null && afterCompactTokens > 0;
  const checkpointNewerThanMeta =
    streamEstimatedUsed === null &&
    !hasNumericAfterCompact &&
    ((effectiveCheckpointStep !== null &&
      (tokenSourceMetaStep === null || effectiveCheckpointStep >= tokenSourceMetaStep)) ||
      (streamCompactedStep !== null &&
        (tokenSourceMetaStep === null || streamCompactedStep > tokenSourceMetaStep)));

  const {
    usedTokens,
    usedTokensSource,
    compactionJustCompleted,
    postCompactBreakdownOverride,
    usedCalibratedFallback,
  } = resolveContextTokenState({
    streamEstimatedUsed,
    afterCompactBool,
    afterCompactTokens,
    compactionIsCurrent,
    checkpointNewerThanMeta,
    latestUsage,
    calibratedFallbackTokens,
    effectiveSummaryChars,
    estimatedUsed,
  });

  const cacheHitPercent =
    checkpointNewerThanMeta || !latestUsage
      ? null
      : computeCacheHitPercent({
          cacheReadTokens: latestUsage.cacheReadTokens,
          inputTokens: latestUsage.inputTokens,
          inputIncludesCache: providerInputIncludesCache(latestUsage.apiProvider),
        });

  const streamGroups =
    Array.isArray(cwu.tokenGroups) && cwu.tokenGroups.length > 0 ? cwu.tokenGroups : null;
  const metaGroups =
    Array.isArray(latestUsage?.tokenBreakdownGroups) && latestUsage.tokenBreakdownGroups.length > 0
      ? latestUsage.tokenBreakdownGroups
      : null;
  const scaledMetaGroups = resolveScaledMetaGroups({
    streamGroups,
    metaGroups,
    usedCalibratedFallback,
    usedTokens,
    compactionJustCompleted,
    latestUsage,
    reportedPromptTokens,
    visibleResponseTokens,
  });

  // Prefer calibrated stream `cwu.tokenGroups` (matches `cwu.estimatedTokensUsed`) over raw pre-call `metaGroups`
  const rawGroups =
    postCompactBreakdownOverride ??
    streamGroups ??
    scaledMetaGroups ??
    metaGroups ??
    [];

  const tokenBreakdown = normalizeTokenGroups(
    rawGroups.map((g) => ({
      key: pickTokenGroupField(g, ['source', 'groupType', 'type', 'name', 'category']) ?? TOKEN_GROUP_KEY.OTHER,
      label: formatTokenGroupLabel(
        pickTokenGroupField(g, ['displayName', 'source', 'groupType', 'type', 'name', 'category']),
      ),
      tokens: g?.numTokens ?? g?.estimatedTokens ?? g?.tokens ?? g?.tokenCount,
    })),
  );

  const status =
    readTrimmedString(update, 'status') ||
    readTrimmedString(update.mainTrajectoryUpdate ?? {}, 'status') ||
    readTrimmedString(trajectorySummary ?? {}, 'status') ||
    FALLBACK_TOKEN.UNKNOWN;

  const isSubagent = Boolean(
    isSubagentSummary(trajectorySummary, reportedId) || isSubagentSummary(update, reportedId),
  );
  const activeSubagents = Boolean(
    hasActiveSubagents ||
      trajectorySummary?.hasActiveSubagents === true ||
      update?.hasActiveSubagents === true,
  );
  const fallbackModelName =
    sanitizeNullableDisplayText(update.modelDisplayName) ||
    sanitizeNullableDisplayText(update.modelName) ||
    sanitizeNullableDisplayText(update.model) ||
    sanitizeNullableDisplayText(trajectorySummary?.modelDisplayName) ||
    sanitizeNullableDisplayText(trajectorySummary?.modelName) ||
    sanitizeNullableDisplayText(trajectorySummary?.model) ||
    null;

  const tailStepsInspected = Array.isArray(tailSteps) && tailSteps.length > 0;
  const knownCpTrigger = knownCheckpoint?.lastCompletedTrigger ?? null;
  const knownCmdCpStep = toNonNegativeIntOrNull(knownCheckpoint?.lastCompactCommandCompletedStep);
  let lastCompactedTrigger = null;
  if (lastCompactedStep !== null) {
    const tailMatches =
      tailCheckpoint.lastCompletedStep === lastCompactedStep &&
      tailCheckpoint.lastCompletedTrigger !== null;
    const knownMatches = knownCpStep === lastCompactedStep && knownCpTrigger !== null;
    if (tailMatches && tailCheckpoint.lastCompletedTrigger !== CHECKPOINT_TRIGGER.UNKNOWN) {
      lastCompactedTrigger = tailCheckpoint.lastCompletedTrigger;
    } else if (knownMatches && knownCpTrigger !== CHECKPOINT_TRIGGER.UNKNOWN) {
      lastCompactedTrigger = knownCpTrigger;
    } else if (tailMatches) {
      lastCompactedTrigger = tailCheckpoint.lastCompletedTrigger;
    } else if (knownMatches) {
      lastCompactedTrigger = knownCpTrigger;
    }
  }
  const lastCompactCommandCompletedStep =
    tailCheckpoint.lastCompactCommandCompletedStep !== null && knownCmdCpStep !== null
      ? Math.max(tailCheckpoint.lastCompactCommandCompletedStep, knownCmdCpStep)
      : tailCheckpoint.lastCompactCommandCompletedStep ?? knownCmdCpStep;

  return {
    sessionId: reportedId,
    title: typeof trajectorySummary?.summary === 'string' ? sanitizeDisplayText(trajectorySummary.summary) : '',
    status,
    isSubagent,
    hasActiveSubagents: activeSubagents,
    modelName: sanitizeNullableDisplayText(latestUsage?.modelName) ?? fallbackModelName,
    stepCount:
      toNonNegativeIntOrNull(trajectorySummary?.stepCount) ??
      (lastStepIndex !== null ? lastStepIndex + 1 : null),
    usedTokens,
    usedTokensSource,
    maxContextTokens,
    cacheHitPercent,
    cacheReadTokens: checkpointNewerThanMeta ? null : (latestUsage?.cacheReadTokens ?? null),
    inputTokens: checkpointNewerThanMeta ? null : (latestUsage?.inputTokens ?? null),
    lastCompactedStep,
    lastCompactedTrigger,
    lastCompactCommandCompletedStep,
    lastNonCompactUserInputStep: tailCheckpoint.lastNonCompactUserInputStep,
    tailStepsInspected,
    estimatedAfterCompaction: afterCompactBool !== null ? afterCompactBool : afterCompactTokens,
    compactionJustCompleted,
    hostCompactionInProgress: Boolean(tailCheckpoint.inProgress),
    lastErrorStep: tailCheckpoint.lastErrorStep,
    lastErrorMessage: tailCheckpoint.lastErrorMessage,
    tokenBreakdown,
  };
}

/**
 * Maps RetrieveUserQuotaSummary response to vendor-neutral QuotaSummary.
 * Supports `data.response.groups`, `displayName`, `remaining.case === 'remainingFraction'`,
 * and protobuf Timestamp `{ seconds, nanos }` resetTime.
 *
 * @param {{ data: any, stale: boolean, fetchedAt: number }} rawResult
 * @returns {{
 *   available: boolean,
 *   groups: Array<{
 *     label: string,
 *     buckets: Array<{
 *       window: string,
 *       remainingPercent: number | null,
 *       resetTime: string | null,
 *     }>,
 *   }>,
 *   stale: boolean,
 *   fetchedAt: number,
 * }}
 */
export function mapQuotaSummary(rawResult) {
  const container = rawResult?.data?.response ?? rawResult?.data ?? null;
  const groupsRaw = Array.isArray(container?.groups) ? container.groups : [];
  if (!container || groupsRaw.length === 0) {
    return {
      available: false,
      groups: [],
      stale: Boolean(rawResult?.stale),
      fetchedAt: rawResult?.fetchedAt ?? Date.now(),
    };
  }

  const groups = groupsRaw.map((group) => {
    const bucketsRaw = Array.isArray(group?.buckets) ? group.buckets : [];
    const buckets = bucketsRaw.map((b) => {
      const remainingFraction =
        b?.remaining && b.remaining.case === 'remainingFraction'
          ? b.remaining.value
          : b?.remainingFraction;
      return {
        window:
          typeof b?.window === 'string' && b.window.trim()
            ? b.window.trim()
            : typeof b?.windowLabel === 'string' && b.windowLabel.trim()
              ? b.windowLabel.trim()
              : FALLBACK_TOKEN.UNKNOWN,
        remainingPercent: normalizeRemainingPercent(remainingFraction),
        resetTime: normalizeResetTime(b?.resetTime),
      };
    });
    const label =
      (typeof group?.displayName === 'string' && group.displayName.trim()) ||
      (typeof group?.label === 'string' && group.label.trim()) ||
      (typeof group?.name === 'string' && group.name.trim()) ||
      'Quota';
    return {
      label,
      buckets,
    };
  });

  return {
    available: true,
    groups,
    stale: Boolean(rawResult.stale),
    fetchedAt: rawResult.fetchedAt,
  };
}

function pruneBoundedMap(map, maxSize) {
  while (map.size > maxSize) {
    const oldest = map.keys().next().value;
    if (oldest === undefined) break;
    map.delete(oldest);
  }
}

function buildIdleSignature(trajectorySummary, hasActiveSubagents) {
  if (!trajectorySummary || typeof trajectorySummary !== 'object') return null;
  if (isChildTrajectoryActive(trajectorySummary)) return null;
  const lastMod = normalizeResetTime(trajectorySummary.lastModifiedTime) || '';
  if (!lastMod) return null;
  const stepCount = toNonNegativeIntOrNull(trajectorySummary.stepCount);
  const status = typeof trajectorySummary.status === 'string' ? trajectorySummary.status.trim() : '';
  return `${status}|${stepCount ?? ''}|${lastMod}|${hasActiveSubagents ? '1' : '0'}`;
}

/**
 * Creates the Antigravity TelemetryPort implementation backed by lsTransport.
 *
 * @param {ReturnType<import('./ls-transport.mjs').createLsTransport>} lsTransport
 * @param {{
 *   clock?: () => number,
 *   trajectoriesCacheTtlMs?: number,
 *   idleTelemetryCacheTtlMs?: number,
 * }} [adapterOpts]
 * @returns {{
 *   listSessions: () => Promise<unknown[]>,
 *   getSessionTelemetry: (sessionId: string, opts?: { includeTailSteps?: boolean }) => Promise<Record<string, unknown>>,
 *   getCascadeConfig: (sessionId: string) => Promise<Record<string, unknown> | null>,
 *   getQuotaSummary: (opts?: { forceRefresh?: boolean }) => Promise<Record<string, unknown>>,
 * }}
 */
export function createAntigravityTelemetryAdapter(
  lsTransport,
  {
    clock = () => Date.now(),
    trajectoriesCacheTtlMs = 0,
    idleTelemetryCacheTtlMs = 0,
  } = {},
) {
  const OVERSIZED_STREAM_SKIP_MS = 30_000;
  const MAX_TRACKED_SESSIONS = 64;
  const oversizedStreamUntil = new Map();
  /** @type {Map<string, { lastCompletedStep: number, summaryChars: number }>} */
  const knownCheckpoints = new Map();
  /** @type {Map<string, Record<string, unknown>>} */
  const knownCascadeConfigs = new Map();
  /** @type {Map<string, string>} */
  const knownRawModelIds = new Map();
  /** @type {Map<string, string>} */
  const knownModelNames = new Map();
  /** @type {Map<string, { signature: string, cachedAt: number, telemetry: any }>} */
  const idleTelemetryCache = new Map();

  function rememberCascadeConfig(sessionId, config) {
    const safe = sanitizeCascadeConfig(config);
    if (!sessionId || !safe) return null;
    knownCascadeConfigs.delete(sessionId);
    knownCascadeConfigs.set(sessionId, safe);
    pruneBoundedMap(knownCascadeConfigs, MAX_TRACKED_SESSIONS);
    return safe;
  }

  function rememberRawModelId(sessionId, rawModelId) {
    if (!sessionId || typeof rawModelId !== 'string' || !rawModelId.trim()) return;
    knownRawModelIds.delete(sessionId);
    knownRawModelIds.set(sessionId, rawModelId.trim());
    pruneBoundedMap(knownRawModelIds, MAX_TRACKED_SESSIONS);
  }

  function rememberModelName(sessionId, modelName) {
    if (!sessionId || typeof modelName !== 'string' || !modelName.trim()) return;
    knownModelNames.delete(sessionId);
    knownModelNames.set(sessionId, modelName.trim());
    pruneBoundedMap(knownModelNames, MAX_TRACKED_SESSIONS);
  }

  function extractMatchingStreamUpdate(frame, sid) {
    const upd =
      frame && typeof frame === 'object' && Object.hasOwn(frame, 'update') ? frame.update : frame ?? null;
    if (!upd || typeof upd !== 'object') return null;
    const reportedId = readTrimmedString(upd, 'conversationId') || '';
    return reportedId === sid ? upd : null;
  }

  async function fetchStreamFrameSafe(sid, now) {
    if (typeof lsTransport.readFirstStreamFrame !== 'function') {
      return { ok: false, error: new Error('Stream transport unavailable') };
    }
    if ((oversizedStreamUntil.get(sid) || 0) > now) {
      return { ok: false, error: new Error('Skipped oversized stream') };
    }
    try {
      const frame = await lsTransport.readFirstStreamFrame(
        'StreamAgentStateUpdates',
        buildStreamAgentStatePayload(sid),
      );
      return { ok: true, frame };
    } catch (error) {
      if (isStreamSchemaRejectionError(error)) {
        try {
          const fallbackFrame = await lsTransport.readFirstStreamFrame('StreamAgentStateUpdates', {
            conversationId: sid,
          });
          return { ok: true, frame: fallbackFrame };
        } catch (fallbackErr) {
          error = fallbackErr;
        }
      }
      if (
        error?.details?.reason === TRANSPORT_ERROR_CODE.STREAM_FRAME_TOO_LARGE ||
        error?.details?.reason === TRANSPORT_ERROR_CODE.RESPONSE_CAP_EXCEEDED
      ) {
        oversizedStreamUntil.set(sid, now + OVERSIZED_STREAM_SKIP_MS);
        pruneBoundedMap(oversizedStreamUntil, MAX_TRACKED_SESSIONS);
      }
      return { ok: false, error };
    }
  }

  async function resolveCascadeConfigFromLastUserInput(sid, summary) {
    const lastUiIdx = toNonNegativeIntOrNull(summary?.lastUserInputStepIndex);
    if (lastUiIdx === null || typeof lsTransport.callUnaryRpc !== 'function') return null;
    try {
      const resp = await lsTransport.callUnaryRpc('GetCascadeTrajectorySteps', {
        cascadeId: sid,
        stepOffset: lastUiIdx,
      });
      const extracted = extractLatestCascadeConfig(resp?.steps);
      return extracted ? sanitizeCascadeConfig(rememberCascadeConfig(sid, extracted)) : null;
    } catch (cfgErr) {
      writeTelemetryWarning('last user input config warning', cfgErr);
      return null;
    }
  }

  async function fetchTailStepsSafe(sid, stepCount) {
    const count = toNonNegativeIntOrNull(stepCount);
    if (count === null || count <= 0 || typeof lsTransport.getTailTrajectorySteps !== 'function') {
      return { ok: false, stepOffset: 0, steps: [] };
    }
    try {
      const res = await lsTransport.getTailTrajectorySteps(sid, count);
      const steps = Array.isArray(res?.steps) ? res.steps : [];
      if (steps.length === 0) {
        return { ok: false, stepOffset: 0, steps: [] };
      }
      return {
        ok: true,
        stepOffset: toNonNegativeIntOrNull(res?.stepOffset) ?? 0,
        steps,
      };
    } catch (tailErr) {
      writeTelemetryWarning('tail steps warning', tailErr);
      return { ok: false, stepOffset: 0, steps: [] };
    }
  }

  async function resolveTailStepsForConfig(sid, summary) {
    const tail = await fetchTailStepsSafe(sid, summary?.stepCount);
    if (!tail.ok) {
      return { ok: false, tail: null, config: null };
    }
    const extracted = extractLatestCascadeConfig(tail.steps);
    return {
      ok: true,
      tail,
      config: extracted ? sanitizeCascadeConfig(rememberCascadeConfig(sid, extracted)) : null,
    };
  }

  function extractVerifiedTailModelId(metadataList, summary, tail, tailCp, knownCp) {
    const latest = extractLatestUsageMetadata(metadataList, {
      skipCheckpointSteps: buildCheckpointStepSet(summary, tailCp, knownCp),
      verifiedStepBounds: toVerifiedStepBounds(tail),
    });
    return latest?.modelId ?? null;
  }

  async function resolveFallbackRawModelId(sid, summary, tailResult) {
    const cachedId = knownRawModelIds.get(sid);
    if (cachedId) return cachedId;
    if (typeof lsTransport.getTailGeneratorMetadata !== 'function') return null;
    try {
      const totalMetaLen = toNonNegativeIntOrNull(summary?.generatorMetadataLength);
      const knownCp = knownCheckpoints.get(sid) ?? null;
      const tailCp = tailResult.tail
        ? extractTailCheckpoint(tailResult.tail.steps, tailResult.tail.stepOffset)
        : null;
      let loadedMeta = null;
      const getMeta = async () => {
        if (loadedMeta === null) {
          loadedMeta = await lsTransport.getTailGeneratorMetadata(sid, totalMetaLen);
        }
        return loadedMeta;
      };

      if (tailResult.ok && tailResult.tail) {
        const tailModelId = extractVerifiedTailModelId(
          await getMeta(),
          summary,
          tailResult.tail,
          tailCp,
          knownCp,
        );
        if (tailModelId) {
          rememberRawModelId(sid, tailModelId);
          return tailModelId;
        }
      }

      const streamOutcome = await fetchStreamFrameSafe(sid, clock());
      const streamUpdate = streamOutcome.ok
        ? extractMatchingStreamUpdate(streamOutcome.frame, sid)
        : null;
      if (streamUpdate === null) return null;

      const latest = extractLatestUsageMetadata(await getMeta(), {
        skipCheckpointSteps: buildCheckpointStepSet(streamUpdate, tailCp, knownCp, summary),
      });
      if (!latest?.modelId) return null;
      rememberRawModelId(sid, latest.modelId);
      return latest.modelId;
    } catch (fbErr) {
      writeTelemetryWarning('fallback model id warning', fbErr);
      return null;
    }
  }

  let trajectoriesCache = null; // { resp, activeParents, expiresAt }
  let trajectoriesInFlight = null;
  let trajectoriesReqSeq = 0;
  let latestCachedTrajectoriesSeq = 0;

  async function fetchTrajectories({ forceFresh = false } = {}) {
    const now = clock();
    if (
      !forceFresh &&
      trajectoriesCacheTtlMs > 0 &&
      trajectoriesCache &&
      now < trajectoriesCache.expiresAt
    ) {
      return trajectoriesCache;
    }
    if (!forceFresh && trajectoriesInFlight) {
      return trajectoriesInFlight;
    }
    const reqSeq = ++trajectoriesReqSeq;
    const reqPromise = lsTransport
      .callUnaryRpc('GetAllCascadeTrajectories', {})
      .then((resp) => {
        const summariesObj =
          resp && typeof resp === 'object' && resp.trajectorySummaries && typeof resp.trajectorySummaries === 'object'
            ? resp.trajectorySummaries
            : {};
        const entry = {
          resp,
          activeParents: buildActiveSubagentParentSet(summariesObj),
          expiresAt: clock() + trajectoriesCacheTtlMs,
        };
        if (trajectoriesCacheTtlMs > 0 && reqSeq >= latestCachedTrajectoriesSeq) {
          latestCachedTrajectoriesSeq = reqSeq;
          trajectoriesCache = entry;
        }
        return entry;
      })
      .finally(() => {
        if (trajectoriesInFlight === reqPromise) {
          trajectoriesInFlight = null;
        }
      });
    if (!forceFresh) {
      trajectoriesInFlight = reqPromise;
    }
    return reqPromise;
  }

  function getOwnTrajectorySummary(trajectoriesResp, sessionId) {
    const summaries = trajectoriesResp?.trajectorySummaries;
    if (!summaries || typeof summaries !== 'object' || !Object.hasOwn(summaries, sessionId)) {
      return null;
    }
    const summary = summaries[sessionId];
    return summary && typeof summary === 'object' ? summary : null;
  }

  function readCachedIdleTelemetry(sessionId, trajectoriesEntry, now) {
    const summary = getOwnTrajectorySummary(trajectoriesEntry?.resp, sessionId);
    const activeSubs = Boolean(trajectoriesEntry?.activeParents?.has(sessionId));
    const sig = buildIdleSignature(summary, activeSubs);
    const cached = sig ? idleTelemetryCache.get(sessionId) : null;
    if (cached && cached.signature === sig && now - cached.cachedAt < idleTelemetryCacheTtlMs) {
      idleTelemetryCache.delete(sessionId);
      idleTelemetryCache.set(sessionId, cached);
      return { ...cached.telemetry };
    }
    return null;
  }

  function recordKnownCheckpoint(sessionId, mapped, liveTailCheckpoint) {
    if (typeof mapped.lastCompactedStep !== 'number' || mapped.lastCompactedStep < 0) return;
    const prevCp = knownCheckpoints.get(sessionId);
    const nextStep = mapped.lastCompactedStep;
    let nextSummaryChars = 0;
    if (liveTailCheckpoint.lastCompletedStep === nextStep && liveTailCheckpoint.summaryChars > 0) {
      nextSummaryChars = liveTailCheckpoint.summaryChars;
    } else if (prevCp && prevCp.lastCompletedStep === nextStep) {
      nextSummaryChars = prevCp.summaryChars;
    }
    const liveTriggerForStep =
      liveTailCheckpoint.lastCompletedStep === nextStep
        ? (liveTailCheckpoint.lastCompletedTrigger ?? null)
        : null;
    const prevTriggerForStep =
      prevCp && prevCp.lastCompletedStep === nextStep
        ? (prevCp.lastCompletedTrigger ?? null)
        : null;
    const nextTrigger =
      liveTriggerForStep && liveTriggerForStep !== CHECKPOINT_TRIGGER.UNKNOWN
        ? liveTriggerForStep
        : prevTriggerForStep && prevTriggerForStep !== CHECKPOINT_TRIGGER.UNKNOWN
          ? prevTriggerForStep
          : (liveTriggerForStep ?? prevTriggerForStep ?? null);
    const prevCmdStep = toNonNegativeIntOrNull(prevCp?.lastCompactCommandCompletedStep);
    const liveCmdStep = toNonNegativeIntOrNull(liveTailCheckpoint.lastCompactCommandCompletedStep);
    const nextCmdStep =
      prevCmdStep !== null && liveCmdStep !== null
        ? Math.max(prevCmdStep, liveCmdStep)
        : liveCmdStep ?? prevCmdStep;
    const shouldReplace =
      !prevCp ||
      nextStep > prevCp.lastCompletedStep ||
      (nextStep === prevCp.lastCompletedStep &&
        (nextSummaryChars > prevCp.summaryChars ||
          nextTrigger !== prevCp.lastCompletedTrigger ||
          nextCmdStep !== prevCmdStep));
    if (!shouldReplace) return;
    knownCheckpoints.delete(sessionId);
    knownCheckpoints.set(sessionId, {
      lastCompletedStep: nextStep,
      summaryChars: nextSummaryChars,
      lastCompletedTrigger: nextTrigger,
      lastCompactCommandCompletedStep: nextCmdStep,
    });
    pruneBoundedMap(knownCheckpoints, MAX_TRACKED_SESSIONS);
  }

  function updateIdleTelemetryCache(sessionId, trajectorySummary, hasActiveSubagents, mapped) {
    if (idleTelemetryCacheTtlMs <= 0) return;
    const idleSig = buildIdleSignature(trajectorySummary, hasActiveSubagents);
    if (idleSig && !mapped.hostCompactionInProgress) {
      idleTelemetryCache.delete(sessionId);
      idleTelemetryCache.set(sessionId, {
        signature: idleSig,
        cachedAt: clock(),
        telemetry: { ...mapped },
      });
      pruneBoundedMap(idleTelemetryCache, MAX_TRACKED_SESSIONS);
      return;
    }
    idleTelemetryCache.delete(sessionId);
  }

  function rememberLiveMetadataModels(sessionId, liveMeta) {
    if (liveMeta?.modelId) {
      rememberRawModelId(sessionId, liveMeta.modelId);
    }
    if (liveMeta?.modelName) {
      rememberModelName(sessionId, liveMeta.modelName);
    }
  }

  function persistVerifiedSessionTelemetry(
    sessionId,
    mapped,
    liveTailCheckpoint,
    trajectorySummary,
    hasActiveSubagents,
  ) {
    if (mapped.sessionId === sessionId) {
      recordKnownCheckpoint(sessionId, mapped, liveTailCheckpoint);
      updateIdleTelemetryCache(sessionId, trajectorySummary, hasActiveSubagents, mapped);
      return;
    }
    idleTelemetryCache.delete(sessionId);
  }

  return {
    async listSessions() {
      const entry = await fetchTrajectories({ forceFresh: false });
      return mapTrajectorySummaries(entry.resp);
    },

    async getSessionTelemetry(sessionId, opts = {}) {
      const now = clock();
      const forceFresh = opts?.includeTailSteps === true;
      let trajectoriesEntry = null;

      const warnFetch = (scope) => (err) => {
        writeTelemetryWarning(scope, err);
        return null;
      };
      if (idleTelemetryCacheTtlMs > 0 && !forceFresh) {
        trajectoriesEntry = await fetchTrajectories({ forceFresh: false }).catch(warnFetch('idle trajectories'));
        const cachedTelemetry = readCachedIdleTelemetry(sessionId, trajectoriesEntry, now);
        if (cachedTelemetry) return cachedTelemetry;
      }

      const [streamOutcome, fetchedTrajectories] = await Promise.all([
        fetchStreamFrameSafe(sessionId, now),
        trajectoriesEntry
          ? Promise.resolve(trajectoriesEntry)
          : fetchTrajectories({ forceFresh }).catch(warnFetch('trajectories')),
      ]);

      const trajectoriesResp = fetchedTrajectories?.resp ?? null;
      const trajectorySummary = getOwnTrajectorySummary(trajectoriesResp, sessionId);

      let streamFrame;
      if (streamOutcome.ok) {
        streamFrame = streamOutcome.frame;
      } else if (trajectorySummary) {
        // Large trajectories can exceed StreamAgentStateUpdates frame cap (e.g., >4MB).
        // Fall back to verified trajectorySummary + bounded tail generatorMetadata while
        // preserving strict sessionId verification.
        streamFrame = {
          update: {
            conversationId: sessionId,
            status: trajectorySummary.status,
          },
        };
      } else {
        throw streamOutcome.error;
      }

      const matchingStreamUpdate = streamOutcome.ok
        ? extractMatchingStreamUpdate(streamFrame, sessionId)
        : null;
      const streamMatchesSession = matchingStreamUpdate !== null;
      const trustedStreamUpdate = streamOutcome.ok
        ? matchingStreamUpdate
        : (streamFrame?.update ?? null);

      // Read total generator metadata length from verified stream update or trajectorySummary only
      const totalMetaLen = toNonNegativeIntOrNull(
        trustedStreamUpdate?.trajectorySlice?.totalGeneratorMetadataLength ??
          trustedStreamUpdate?.mainTrajectoryUpdate?.generatorMetadatasUpdate?.totalLength ??
          trustedStreamUpdate?.contextWindowUsage?.generatorMetadataIndex ??
          trajectorySummary?.generatorMetadataLength,
      );

      const streamEstimatedUsedRaw = streamMatchesSession
        ? toNonNegativeIntOrNull(trustedStreamUpdate?.contextWindowUsage?.estimatedTokensUsed)
        : null;
      const rawStreamAfterCompact = streamMatchesSession
        ? trustedStreamUpdate?.contextWindowUsage?.estimatedAfterCompaction
        : null;
      const streamHasNumericAfterCompact =
        typeof rawStreamAfterCompact !== 'boolean' &&
        (toNonNegativeIntOrNull(rawStreamAfterCompact) ?? 0) > 0;
      const streamCompactedStepRaw = streamMatchesSession
        ? extractLastCompactedStep(trustedStreamUpdate)
        : null;
      const streamNeedsCheckpointTail =
        streamMatchesSession &&
        streamEstimatedUsedRaw === null &&
        !streamHasNumericAfterCompact &&
        (streamCompactedStepRaw !== null || rawStreamAfterCompact === true);
      const needTailSteps = !streamOutcome.ok || forceFresh || streamNeedsCheckpointTail;

      const [generatorMetadata, tailStepsResult] = await Promise.all([
        lsTransport.getTailGeneratorMetadata(sessionId, totalMetaLen).catch((metaErr) => {
          writeTelemetryWarning('tail metadata warning', metaErr);
          return [];
        }),
        needTailSteps
          ? fetchTailStepsSafe(sessionId, trajectorySummary?.stepCount)
          : Promise.resolve({ ok: false, stepOffset: 0, steps: [] }),
      ]);

      const liveTailCheckpoint = extractTailCheckpoint(
        tailStepsResult.steps,
        tailStepsResult.stepOffset,
      );
      const liveTailConfig = extractLatestCascadeConfig(tailStepsResult.steps);
      if (liveTailConfig) {
        rememberCascadeConfig(sessionId, liveTailConfig);
      }
      const knownCheckpoint = knownCheckpoints.get(sessionId) ?? null;
      const liveCheckpointSteps = buildCheckpointStepSet(
        trustedStreamUpdate ?? {},
        liveTailCheckpoint,
        knownCheckpoint,
      );
      const verifiedStepBounds = streamMatchesSession
        ? null
        : toVerifiedStepBounds(tailStepsResult);
      const liveMeta = extractLatestUsageMetadata(generatorMetadata, {
        skipCheckpointSteps: liveCheckpointSteps,
        verifiedStepBounds,
      });
      if (!streamOutcome.ok || streamMatchesSession) {
        rememberLiveMetadataModels(sessionId, liveMeta);
      }
      const hasActiveSubagents = Boolean(fetchedTrajectories?.activeParents?.has(sessionId));

      const mapped = mapSessionTelemetry({
        requestedSessionId: sessionId,
        streamFrame,
        trajectorySummary,
        generatorMetadata,
        tailSteps: tailStepsResult.steps,
        tailStepsOffset: tailStepsResult.stepOffset,
        knownCheckpoint,
        hasActiveSubagents,
        verifiedStepBounds,
      });
      if (
        !mapped.modelName &&
        (liveCheckpointSteps.size > 0 || !streamMatchesSession) &&
        knownModelNames.has(sessionId)
      ) {
        mapped.modelName = knownModelNames.get(sessionId);
      }

      persistVerifiedSessionTelemetry(
        sessionId,
        mapped,
        liveTailCheckpoint,
        trajectorySummary,
        hasActiveSubagents,
      );

      return mapped;
    },

    async getCascadeConfig(sessionId) {
      if (typeof sessionId !== 'string' || !sessionId.trim()) return null;
      const sid = sessionId.trim();
      const trajectoriesEntry = await fetchTrajectories({ forceFresh: false }).catch((trajErr) => {
        writeTelemetryWarning('cascade config trajectories warning', trajErr);
        return null;
      });
      const summary = getOwnTrajectorySummary(trajectoriesEntry?.resp, sid);

      const directCfg = await resolveCascadeConfigFromLastUserInput(sid, summary);
      if (directCfg) return directCfg;

      const cachedCfg = knownCascadeConfigs.get(sid);
      if (cachedCfg) {
        knownCascadeConfigs.delete(sid);
        knownCascadeConfigs.set(sid, cachedCfg);
        return sanitizeCascadeConfig(cachedCfg);
      }

      const tailResult = await resolveTailStepsForConfig(sid, summary);
      if (tailResult.config) return tailResult.config;

      const rawModelId = await resolveFallbackRawModelId(sid, summary, tailResult);
      return rawModelId ? { plannerConfig: { planModel: rawModelId } } : null;
    },

    async getQuotaSummary(opts = {}) {
      const raw = await lsTransport.getQuotaSummaryRaw(opts);
      return mapQuotaSummary(raw);
    },
  };
}
