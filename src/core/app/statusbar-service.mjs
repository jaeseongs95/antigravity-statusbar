import { DomainError, ERROR_CODES, normalizeLocale } from '../i18n/error-codes.mjs';
import {
  AUTO_COMPACT_WHILE_RUNNING_MODE,
  CHECKPOINT_TRIGGER,
  COMPACTION_METHOD,
  COMPACTION_STATUS,
  COMPACTION_TRIGGER,
  FALLBACK_TOKEN,
  LOCALE,
  TRAJECTORY_STATUS_KEYWORD,
  TRANSPORT_ERROR_CODE,
  USED_TOKENS_SOURCE,
} from '../model/enums.mjs';
import {
  MAX_BUTTON_COMMAND_LEN,
  MAX_MODEL_LIMITS,
  MAX_SESSION_OVERRIDES,
  PRESET_LIMITS,
  buildAutoResumePrompt,
  evaluateContextThreshold,
  normalizeAutoCompactWhileRunning,
  resolveEffectiveLimit,
  resolveModelCustomLimit,
  validateAddonDescriptor,
  validateAddonId,
  validateCompactPrompt,
  validateCustomButtons,
  validateCustomLimit,
  validateDisabledAddonIds,
  validateModelName,
  validateSessionId,
} from '../model/context-policy.mjs';
import {
  assertCompactionPort,
  assertSettingsPort,
  assertTelemetryPort,
} from '../ports/contracts.mjs';

const DEFAULT_COMPACT_COOLDOWN_MS = 15_000;
const HOST_COMPACT_MAX_LOCK_MS = 300_000;
const AUTO_COMPACT_COOLDOWN_MS = 90_000;
const AUTO_COMPACT_RUNNING_RETRY_MS = 10_000;
const AUTO_COMPACT_RETRIGGER_TOKEN_DELTA = 20_000;
const AUTO_RESUME_WINDOW_MS = 300_000;
const AUTO_RESUME_HARD_MAX_WINDOW_MS = 600_000;
const AUTO_RESUME_RUNNING_GRACE_MS = 12_000;
const AUTO_RESUME_RUNNING_STEP_DELTA = 2;
const AUTO_RESUME_TAIL_WINDOW_STEPS = 40;
const AUTO_RESUME_ERROR_CODE = 'AUTO_RESUME_FAILED';
const AUTO_RESUME_CIRCUIT_WINDOW_MS = 600_000;
const MAX_CONSECUTIVE_AUTO_RESUMES = 3;
const MAX_BACKGROUND_SWEEP_SESSIONS = 5;
const BACKGROUND_RECENT_WINDOW_MS = 60_000;

function isRunningStatus(status) {
  return typeof status === 'string' && status.toUpperCase().includes(TRAJECTORY_STATUS_KEYWORD.RUNNING);
}

function isIdleStatus(status) {
  if (typeof status !== 'string') return false;
  const upper = status.toUpperCase();
  return (
    upper.includes(TRAJECTORY_STATUS_KEYWORD.IDLE) ||
    upper.includes(TRAJECTORY_STATUS_KEYWORD.WAITING) ||
    upper.includes(TRAJECTORY_STATUS_KEYWORD.COMPLETED)
  );
}

function isCancelledOrErrorStatus(status) {
  if (typeof status !== 'string') return false;
  const upper = status.toUpperCase();
  return (
    upper.includes(TRAJECTORY_STATUS_KEYWORD.CANCEL) ||
    upper.includes(TRAJECTORY_STATUS_KEYWORD.ABORT) ||
    upper.includes(TRAJECTORY_STATUS_KEYWORD.ERROR) ||
    upper.includes(TRAJECTORY_STATUS_KEYWORD.FAIL)
  );
}

/**
 * Core application service orchestrating session telemetry, quota, settings,
 * per-session soft limits, and compaction mutexes.
 *
 * Strictly vendor-neutral: communicates only through injected ports.
 *
 * @typedef {object} StatusbarService
 * @property {() => Promise<{ sessions: unknown[], fetchedAt: number }>} listSessions
 * @property {(rawSessionId: string, opts?: { selectedModelName?: string | null }) => Promise<Record<string, unknown>>} getSessionSnapshot
 * @property {(opts?: { forceRefresh?: boolean }) => Promise<{ available: boolean, groups: unknown[], stale: boolean, fetchedAt: number }>} getQuotaSummary
 * @property {() => Promise<Record<string, unknown>>} getSettings
 * @property {(patch: Record<string, unknown>) => Promise<Record<string, unknown>>} updateSettings
 * @property {(rawAddon: Record<string, unknown>) => Promise<Record<string, unknown>>} upsertAddon
 * @property {(rawId: string, enabled: boolean, isRuntime?: boolean) => Promise<Record<string, unknown>>} setAddonEnabled
 * @property {(rawId: string) => Promise<Record<string, unknown>>} removeAddon
 * @property {(rawSessionId: string, rawCommand: string) => Promise<Record<string, unknown>>} runCustomCommand
 * @property {(rawSessionId: string, options?: { trigger?: 'manual' | 'auto', resumeAttemptToken?: string | null }) => Promise<Record<string, unknown>>} requestCompaction
 * @property {(opts?: { maxSessions?: number, recentWindowMs?: number }) => Promise<{ checked: number, triggered: number, resumed: number }>} sweepActiveSessions
 */

/**
 * Creates the vendor-neutral core Statusbar application service.
 *
 * @param {{
 *   telemetryPort: { listSessions: Function, getSessionTelemetry: Function, getQuotaSummary: Function },
 *   compactionPort: { compactSession: Function, sendCommand?: Function },
 *   settingsPort: { read: Function, update: Function },
 *   clock?: () => number,
 *   compactCooldownMs?: number,
 * }} deps
 * @returns {StatusbarService}
 */
export function createStatusbarService({
  telemetryPort,
  compactionPort,
  settingsPort,
  clock = () => Date.now(),
  compactCooldownMs = DEFAULT_COMPACT_COOLDOWN_MS,
}) {
  assertTelemetryPort(telemetryPort);
  assertCompactionPort(compactionPort);
  assertSettingsPort(settingsPort);

  /** @type {Map<string, { attemptToken: string, startedAt: number, acceptedAt: number | null, lastHostCompactingAt: number | null, method: string | null, trigger: COMPACTION_TRIGGER.MANUAL | 'auto', baselineCompactedStep: number | null, baselineCompactCommandCompletedStep: number | null, baselineUsedTokens: number | null, baselineStepCount: number | null, baselineErrorStep: number | null, status: 'pending' | 'accepted' }>} */
  const compactingSessions = new Map();
  /** @type {Map<string, { cooldownUntil: number, waitingForDrop: boolean, lastTriggeredTokens: number | null, lastTriggeredStep: number | null, lastTriggeredCompactedStep: number | null, failedWhileRunning: boolean }>} */
  const autoCompactState = new Map();
  /** @type {Map<string, { attemptToken: string, triggeredAt: number, lastCompactionActivityAt: number | null, baselineCompactedStep: number | null, baselineCompactCommandCompletedStep: number | null, baselineUsedTokens: number | null, baselineStepCount: number | null, compactionDoneAt: number | null, compactionDoneStepCount: number | null, completedCompactedStep: number | null, locale: string, dispatched: boolean }>} */
  const pendingAutoResume = new Map();
  /** @type {Map<string, { count: number, windowStartedAt: number, dispatchedAtStep: number | null }>} */
  const autoResumeCircuit = new Map();
  /** @type {Set<string>} */
  const deferredAutoCompactSessions = new Set();
  /** @type {Map<string, { code: string, message: string, at: number }>} */
  const lastAutoCompactErrors = new Map();
  /** @type {Map<string, { maxCompactedStep: number | null, maxStepCount: number | null }>} */
  const observedProgress = new Map();
  /** @type {Map<string, number>} */
  const latestCompletedSnapshotSeq = new Map();
  let attemptSeq = 0;
  let snapshotSeq = 0;

  function setAutoCompactState(sessionId, entry) {
    autoCompactState.delete(sessionId);
    autoCompactState.set(sessionId, entry);
    while (autoCompactState.size > MAX_SESSION_OVERRIDES) {
      const oldest = autoCompactState.keys().next().value;
      if (oldest === undefined) break;
      autoCompactState.delete(oldest);
    }
  }

  function advanceSessionSnapshotEpoch(sessionId) {
    const nextSeq = ++snapshotSeq;
    latestCompletedSnapshotSeq.delete(sessionId);
    latestCompletedSnapshotSeq.set(sessionId, nextSeq);
    while (latestCompletedSnapshotSeq.size > MAX_SESSION_OVERRIDES) {
      const oldestSeqKey = latestCompletedSnapshotSeq.keys().next().value;
      if (oldestSeqKey === undefined) break;
      latestCompletedSnapshotSeq.delete(oldestSeqKey);
    }
    return nextSeq;
  }

  function recordAutoCompactError(sessionId, code, message, trigger = COMPACTION_TRIGGER.AUTO) {
    lastAutoCompactErrors.set(sessionId, {
      code: code || ERROR_CODES.COMPACTION_FAILED,
      message: message || 'Auto-compaction failed.',
      trigger: trigger === COMPACTION_TRIGGER.MANUAL ? COMPACTION_TRIGGER.MANUAL : COMPACTION_TRIGGER.AUTO,
      at: clock(),
    });
    while (lastAutoCompactErrors.size > MAX_SESSION_OVERRIDES) {
      const oldestErr = lastAutoCompactErrors.keys().next().value;
      if (oldestErr === undefined) break;
      lastAutoCompactErrors.delete(oldestErr);
    }
  }

  function evaluateAutoCompactSkip(currentTelemetry) {
    if (currentTelemetry.isSubagent === true) {
      return { accepted: false, skipped: true, deferred: false, reason: 'SUBAGENT_AUTO_COMPACT_DISABLED' };
    }
    if (currentTelemetry.hasActiveSubagents === true) {
      return { accepted: false, skipped: true, deferred: true, reason: 'ACTIVE_SUBAGENTS_DEFERRED' };
    }
    if (currentTelemetry.compactionJustCompleted === true) {
      return { accepted: false, skipped: true, deferred: false, reason: 'COMPACTION_JUST_COMPLETED' };
    }
    return null;
  }

  function isBaselineStepAdvanced(observedStep, baselineStep, baselineStepCount, allowJustCompleted) {
    if (typeof observedStep !== 'number' || observedStep < 0) return false;
    if (baselineStep !== null) {
      return observedStep > baselineStep;
    }
    if (typeof baselineStepCount === 'number') {
      return observedStep >= baselineStepCount;
    }
    return allowJustCompleted;
  }

  function resolveCommandCompletedStep(telemetry, baseline) {
    const cmdCompletedStep =
      typeof telemetry?.lastCompactCommandCompletedStep === 'number'
        ? telemetry.lastCompactCommandCompletedStep
        : null;
    if (cmdCompletedStep === null) return null;
    const allowJustCompleted =
      telemetry.compactionJustCompleted === true &&
      telemetry.lastCompactedTrigger !== CHECKPOINT_TRIGGER.HOST;
    const advancedPastCmd =
      baseline.baselineCompactCommandCompletedStep !== null
        ? cmdCompletedStep > baseline.baselineCompactCommandCompletedStep
        : isBaselineStepAdvanced(
            cmdCompletedStep,
            baseline.baselineCompactedStep,
            baseline.baselineStepCount,
            allowJustCompleted,
          );
    return advancedPastCmd ? cmdCompletedStep : null;
  }

  /**
   * Checks whether telemetry indicates completion of our `/compact` command checkpoint rather
   * than an unrelated host-native auto-checkpoint that finished while `/compact` was still queued.
   */
  function hasCommandCompactionAdvanced(telemetry, baseline) {
    if (!telemetry) return false;
    const currentCompactedStep =
      typeof telemetry.lastCompactedStep === 'number' ? telemetry.lastCompactedStep : null;

    if (resolveCommandCompletedStep(telemetry, baseline) !== null) {
      return true;
    }
    if (telemetry.lastCompactedTrigger === CHECKPOINT_TRIGGER.HOST) {
      return false;
    }

    return isBaselineStepAdvanced(
      currentCompactedStep,
      baseline.baselineCompactedStep,
      baseline.baselineStepCount,
      telemetry.compactionJustCompleted === true,
    );
  }

  function hasResumeExpired(resumeEntry, telemetry, now) {
    if (telemetry.hostCompactionInProgress === true) {
      resumeEntry.lastCompactionActivityAt = now;
    }
    const activityAnchor = Math.max(
      resumeEntry.triggeredAt,
      resumeEntry.lastCompactionActivityAt ?? resumeEntry.triggeredAt,
    );
    if (now - resumeEntry.triggeredAt > AUTO_RESUME_HARD_MAX_WINDOW_MS) {
      return true;
    }
    return (
      telemetry.hostCompactionInProgress !== true &&
      now - activityAnchor > AUTO_RESUME_WINDOW_MS
    );
  }

  function hasManualInterventionAfterCompaction(telemetry, effectiveCompletedStep) {
    if (effectiveCompletedStep === null) return false;
    if (
      typeof telemetry.lastNonCompactUserInputStep === 'number' &&
      telemetry.lastNonCompactUserInputStep > effectiveCompletedStep
    ) {
      return true;
    }
    if (typeof telemetry.stepCount !== 'number') return false;
    if (telemetry.tailStepsInspected === true) {
      return telemetry.stepCount >= effectiveCompletedStep + AUTO_RESUME_TAIL_WINDOW_STEPS;
    }
    return (
      telemetry.compactionJustCompleted !== true &&
      telemetry.usedTokensSource !== USED_TOKENS_SOURCE.AFTER_COMPACTION &&
      telemetry.stepCount >= effectiveCompletedStep + 3
    );
  }

  function hasHostSelfResumed(resumeEntry, telemetry, isRunning, now) {
    if (!isRunning) return false;
    const hasKnownStepProgress =
      typeof telemetry.stepCount === 'number' &&
      typeof resumeEntry.compactionDoneStepCount === 'number';
    if (hasKnownStepProgress) {
      return telemetry.stepCount - resumeEntry.compactionDoneStepCount >= AUTO_RESUME_RUNNING_STEP_DELTA;
    }
    const runningElapsedMs =
      resumeEntry.compactionDoneAt !== null ? now - resumeEntry.compactionDoneAt : 0;
    return runningElapsedMs >= AUTO_RESUME_RUNNING_GRACE_MS;
  }

  function dispatchSingleShotAutoResume(sessionId, resumeEntry, now, telemetry) {
    const circuit = autoResumeCircuit.get(sessionId);
    const inWindow = Boolean(circuit && now - circuit.windowStartedAt < AUTO_RESUME_CIRCUIT_WINDOW_MS);
    const circuitCount = inWindow ? circuit.count : 0;
    const circuitWindowStart = inWindow ? circuit.windowStartedAt : now;

    // Synchronously mark dispatched and remove BEFORE any await to prevent double-send
    resumeEntry.dispatched = true;
    pendingAutoResume.delete(sessionId);

    if (
      circuitCount >= MAX_CONSECUTIVE_AUTO_RESUMES ||
      typeof compactionPort.sendCommand !== 'function'
    ) {
      return false;
    }
    const dispatchedAtStep =
      typeof telemetry?.lastNonCompactUserInputStep === 'number'
        ? telemetry.lastNonCompactUserInputStep
        : typeof telemetry?.stepCount === 'number'
          ? telemetry.stepCount
          : null;
    autoResumeCircuit.set(sessionId, {
      count: circuitCount + 1,
      windowStartedAt: circuitWindowStart,
      dispatchedAtStep,
    });
    while (autoResumeCircuit.size > MAX_SESSION_OVERRIDES) {
      const oldestKey = autoResumeCircuit.keys().next().value;
      if (oldestKey === undefined) break;
      autoResumeCircuit.delete(oldestKey);
    }
    const resumePrompt = buildAutoResumePrompt(resumeEntry.locale);
    Promise.resolve(compactionPort.sendCommand(sessionId, resumePrompt))
      .then((res) => {
        if (!res || res.accepted !== true) {
          recordAutoCompactError(
            sessionId,
            AUTO_RESUME_ERROR_CODE,
            res?.reason || 'Auto-resume continuation message was not accepted.',
          );
        }
      })
      .catch((err) => {
        // Best-effort single-shot resume: surface failure in lastError without looping
        recordAutoCompactError(
          sessionId,
          err?.code || AUTO_RESUME_ERROR_CODE,
          err?.message || 'Auto-resume continuation failed.',
        );
      });
    return true;
  }

  function reconcilePendingAutoResume({
    sessionId,
    telemetry,
    compaction,
    isRunning,
    currentCompactedStep,
    now,
  }) {
    const resumeEntry = pendingAutoResume.get(sessionId);
    if (!resumeEntry) return false;
    if (
      hasResumeExpired(resumeEntry, telemetry, now) ||
      isCancelledOrErrorStatus(telemetry.status) ||
      resumeEntry.dispatched
    ) {
      pendingAutoResume.delete(sessionId);
      return false;
    }

    const advancedCmdStep = resolveCommandCompletedStep(telemetry, resumeEntry);
    const resumeStepAdvanced = hasCommandCompactionAdvanced(telemetry, resumeEntry);
    const resumeTokenDropped = hasSignificantTokenDropForCompaction(telemetry, resumeEntry);
    const compactionDoneNow =
      compaction.status === COMPACTION_STATUS.COMPLETED || resumeStepAdvanced || resumeTokenDropped;

    if (
      compactionDoneNow &&
      telemetry.hostCompactionInProgress !== true &&
      resumeEntry.compactionDoneAt === null
    ) {
      // Latch completion once observed because getCompactionState() reports 'completed' single-shot
      resumeEntry.compactionDoneAt = now;
      resumeEntry.compactionDoneStepCount =
        typeof telemetry.stepCount === 'number' ? telemetry.stepCount : null;
      resumeEntry.completedCompactedStep = advancedCmdStep ?? currentCompactedStep;
    }

    const compactionDoneForResume = resumeEntry.compactionDoneAt !== null || compactionDoneNow;
    if (!compactionDoneForResume || telemetry.hostCompactionInProgress === true) {
      return false;
    }

    const effectiveCompletedStep =
      resumeEntry.completedCompactedStep ?? advancedCmdStep ?? currentCompactedStep;
    if (
      hasManualInterventionAfterCompaction(telemetry, effectiveCompletedStep) ||
      hasHostSelfResumed(resumeEntry, telemetry, isRunning, now)
    ) {
      // Host genuinely resumed on its own or user manually sent a follow-up message
      pendingAutoResume.delete(sessionId);
      return false;
    }

    if (!isRunning && isIdleStatus(telemetry.status)) {
      return dispatchSingleShotAutoResume(sessionId, resumeEntry, now, telemetry);
    }
    return false;
  }

  function hasSignificantTokenDropForCompaction(telemetry, baseline) {
    if (!telemetry || telemetry.lastCompactedTrigger === CHECKPOINT_TRIGGER.HOST) {
      return false;
    }
    const currentCompactedStep =
      typeof telemetry.lastCompactedStep === 'number' ? telemetry.lastCompactedStep : null;
    return (
      currentCompactedStep === null &&
      baseline.baselineCompactedStep === null &&
      typeof baseline.baselineUsedTokens === 'number' &&
      baseline.baselineUsedTokens >= 20_000 &&
      typeof telemetry.usedTokens === 'number' &&
      telemetry.usedTokens < baseline.baselineUsedTokens * 0.75 &&
      baseline.baselineUsedTokens - telemetry.usedTokens >= 10_000
    );
  }

  function syncAutoResumeBaseline(sessionId, resumeAttemptToken, baseline) {
    if (!resumeAttemptToken) return;
    const resumeRec = pendingAutoResume.get(sessionId);
    if (!resumeRec || resumeRec.attemptToken !== resumeAttemptToken) return;
    if (
      baseline.baselineCompactedStep !== null &&
      (resumeRec.baselineCompactedStep === null ||
        baseline.baselineCompactedStep > resumeRec.baselineCompactedStep)
    ) {
      resumeRec.baselineCompactedStep = baseline.baselineCompactedStep;
    }
    if (
      baseline.baselineCompactCommandCompletedStep !== null &&
      (resumeRec.baselineCompactCommandCompletedStep === null ||
        baseline.baselineCompactCommandCompletedStep > resumeRec.baselineCompactCommandCompletedStep)
    ) {
      resumeRec.baselineCompactCommandCompletedStep = baseline.baselineCompactCommandCompletedStep;
    }
    if (
      baseline.baselineStepCount !== null &&
      (resumeRec.baselineStepCount === null ||
        baseline.baselineStepCount > resumeRec.baselineStepCount)
    ) {
      resumeRec.baselineStepCount = baseline.baselineStepCount;
    }
    if (baseline.baselineUsedTokens !== null) {
      resumeRec.baselineUsedTokens = baseline.baselineUsedTokens;
    }
  }

  function addDeferredAutoCompactSession(sessionId) {
    deferredAutoCompactSessions.delete(sessionId);
    deferredAutoCompactSessions.add(sessionId);
    while (deferredAutoCompactSessions.size > MAX_SESSION_OVERRIDES) {
      const oldestDeferred = deferredAutoCompactSessions.values().next().value;
      if (oldestDeferred === undefined) break;
      deferredAutoCompactSessions.delete(oldestDeferred);
    }
  }

  function reconcileAutoCompactSkip(sessionId, resumeAttemptToken, triggerRecord, res) {
    if (!res || res.skipped !== true) return;
    if (resumeAttemptToken && pendingAutoResume.get(sessionId)?.attemptToken === resumeAttemptToken) {
      pendingAutoResume.delete(sessionId);
    }
    const cur = autoCompactState.get(sessionId);
    if (cur === triggerRecord) {
      cur.waitingForDrop = false;
      if (res.deferred === true) {
        cur.cooldownUntil = 0;
      }
    }
    if (res.deferred === true) {
      addDeferredAutoCompactSession(sessionId);
    }
  }

  function formatModelLimits(modelLimitsMap) {
    if (!(modelLimitsMap instanceof Map)) return [];
    return Array.from(modelLimitsMap.entries()).map(([model, entry]) => ({
      model,
      limit: entry.limit,
      updatedAt: entry.updatedAt,
    }));
  }

  function pruneCompactingSessions(now, observedSessionId = null, observedHostRunning = false) {
    for (const [sid, entry] of compactingSessions.entries()) {
      if (sid === observedSessionId) {
        if (observedHostRunning) {
          entry.lastHostCompactingAt = now;
        } else if (
          entry.status === COMPACTION_STATUS.ACCEPTED &&
          now - (entry.acceptedAt ?? entry.startedAt) >= compactCooldownMs
        ) {
          entry.lastHostCompactingAt = null;
        }
      }
      const hasActiveHostLease =
        (sid === observedSessionId && observedHostRunning) ||
        (entry.lastHostCompactingAt !== null &&
          now - entry.lastHostCompactingAt < HOST_COMPACT_MAX_LOCK_MS);
      const ttl = hasActiveHostLease ? HOST_COMPACT_MAX_LOCK_MS : compactCooldownMs;
      const baseTs = entry.acceptedAt ?? entry.startedAt;
      if (entry.status === COMPACTION_STATUS.ACCEPTED && now - baseTs >= ttl) {
        compactingSessions.delete(sid);
      }
    }
    while (compactingSessions.size > MAX_SESSION_OVERRIDES) {
      const oldestKey = compactingSessions.keys().next().value;
      if (oldestKey === undefined) break;
      compactingSessions.delete(oldestKey);
    }
  }

  function peekCompactionState(sessionId, telemetry) {
    const hostRunning = telemetry?.hostCompactionInProgress === true;
    const entry = compactingSessions.get(sessionId);
    const lastError = lastAutoCompactErrors.get(sessionId) ?? null;
    if (!entry) {
      if (hostRunning) {
        return {
          inProgress: true,
          status: COMPACTION_STATUS.RUNNING,
          startedAt: null,
          method: COMPACTION_METHOD.HOST,
          trigger: COMPACTION_TRIGGER.MANUAL,
          lastError,
        };
      }
      return {
        inProgress: false,
        status: COMPACTION_STATUS.IDLE,
        startedAt: null,
        method: null,
        trigger: null,
        lastError,
      };
    }
    return {
      inProgress: true,
      status: hostRunning ? COMPACTION_STATUS.RUNNING : entry.status,
      startedAt: entry.startedAt,
      method: entry.method,
      trigger: entry.trigger,
      lastError,
    };
  }

  function getCompactionState(sessionId, telemetry, now) {
    const hostRunning = telemetry?.hostCompactionInProgress === true;
    const preEntry = compactingSessions.get(sessionId);

    // Detect post-acceptance compaction completion BEFORE TTL pruning so
    // long compactions (>15s) that just completed still report `status: COMPACTION_STATUS.COMPLETED`.
    if (preEntry && preEntry.status === COMPACTION_STATUS.ACCEPTED && telemetry && !hostRunning) {
      const stepAdvanced = hasCommandCompactionAdvanced(telemetry, preEntry);
      const tokenDroppedSignificantly = hasSignificantTokenDropForCompaction(telemetry, preEntry);

      if (stepAdvanced || tokenDroppedSignificantly) {
        compactingSessions.delete(sessionId);
        lastAutoCompactErrors.delete(sessionId);
        pruneCompactingSessions(now, sessionId, false);
        return {
          inProgress: false,
          status: COMPACTION_STATUS.COMPLETED,
          startedAt: preEntry.startedAt,
          method: preEntry.method,
          trigger: preEntry.trigger,
          lastError: null,
        };
      }

      const currentErrorStep =
        typeof telemetry.lastErrorStep === 'number' ? telemetry.lastErrorStep : null;
      const errorAdvanced =
        currentErrorStep !== null &&
        (preEntry.baselineErrorStep !== null
          ? currentErrorStep > preEntry.baselineErrorStep
          : typeof preEntry.baselineStepCount === 'number' &&
            currentErrorStep >= preEntry.baselineStepCount);
      if (errorAdvanced && !isRunningStatus(telemetry.status)) {
        compactingSessions.delete(sessionId);
        pendingAutoResume.delete(sessionId);
        const curAuto = autoCompactState.get(sessionId);
        if (curAuto) {
          curAuto.waitingForDrop = false;
        }
        const errMsg =
          typeof telemetry.lastErrorMessage === 'string' && telemetry.lastErrorMessage.trim()
            ? telemetry.lastErrorMessage.trim()
            : 'Compaction execution terminated with a host error.';
        recordAutoCompactError(
          sessionId,
          ERROR_CODES.COMPACTION_FAILED,
          errMsg,
          preEntry.trigger,
        );
        pruneCompactingSessions(now, sessionId, false);
        return {
          inProgress: false,
          status: COMPACTION_STATUS.FAILED,
          startedAt: preEntry.startedAt,
          method: preEntry.method,
          trigger: preEntry.trigger,
          lastError: lastAutoCompactErrors.get(sessionId) ?? null,
        };
      }
    }

    pruneCompactingSessions(now, sessionId, hostRunning);
    const entry = compactingSessions.get(sessionId);
    const lastError = lastAutoCompactErrors.get(sessionId) ?? null;
    if (!entry) {
      if (hostRunning) {
        return {
          inProgress: true,
          status: COMPACTION_STATUS.RUNNING,
          startedAt: null,
          method: COMPACTION_METHOD.HOST,
          trigger: COMPACTION_TRIGGER.MANUAL,
          lastError,
        };
      }
      return {
        inProgress: false,
        status: COMPACTION_STATUS.IDLE,
        startedAt: null,
        method: null,
        trigger: null,
        lastError,
      };
    }

    return {
      inProgress: true,
      status: hostRunning ? COMPACTION_STATUS.RUNNING : entry.status,
      startedAt: entry.startedAt,
      method: entry.method,
      trigger: entry.trigger,
      lastError,
    };
  }

  return {
    async listSessions() {
      const sessions = await telemetryPort.listSessions();
      return {
        sessions: Array.isArray(sessions) ? sessions : [],
        fetchedAt: clock(),
      };
    },

    async getSessionSnapshot(rawSessionId, opts = {}) {
      const sessionId = validateSessionId(rawSessionId);
      let selectedModelName = null;
      if (typeof opts?.selectedModelName === 'string' && opts.selectedModelName.trim()) {
        try {
          selectedModelName = validateModelName(opts.selectedModelName);
        } catch (modelErr) {
          if (!(modelErr instanceof DomainError)) throw modelErr;
          selectedModelName = null;
        }
      }
      const reqSeq = ++snapshotSeq;
      const prePollAuto = autoCompactState.get(sessionId);
      const needsTailCheck =
        compactingSessions.has(sessionId) ||
        pendingAutoResume.has(sessionId) ||
        Boolean(prePollAuto?.waitingForDrop && prePollAuto.cooldownUntil > clock());
      const [telemetry, settings] = await Promise.all([
        needsTailCheck
          ? telemetryPort.getSessionTelemetry(sessionId, { includeTailSteps: true })
          : telemetryPort.getSessionTelemetry(sessionId),
        settingsPort.read(),
      ]);

      if (!telemetry) {
        throw new DomainError(ERROR_CODES.SESSION_NOT_FOUND, 404, `Session not found: ${sessionId}`);
      }

      // Strict cross-session isolation guard
      if (telemetry.sessionId !== sessionId) {
        throw new DomainError(
          ERROR_CODES.SESSION_MISMATCH,
          409,
          'Telemetry response sessionId does not match requested session.',
          { requested: sessionId, received: telemetry.sessionId },
        );
      }

      const sessionOverrideEntry = settings.sessions.get(sessionId) ?? null;
      const modelCustomLimit =
        (selectedModelName ? resolveModelCustomLimit(settings.modelLimits, selectedModelName) : null) ??
        resolveModelCustomLimit(settings.modelLimits, telemetry.modelName);
      const limitInfo = resolveEffectiveLimit({
        hostMaxTokens: telemetry.maxContextTokens,
        sessionCustomLimit: sessionOverrideEntry ? sessionOverrideEntry.limit : null,
        modelCustomLimit,
        defaultCustomLimit: settings.defaultCustomLimit,
      });

      const threshold = evaluateContextThreshold({
        usedTokens: telemetry.usedTokens,
        effectiveLimit: limitInfo.effectiveLimit,
      });

      const now = clock();
      const autoCompactEnabled = settings.autoCompact !== false;
      const autoCompactWhileRunning =
        settings.autoCompactWhileRunning === AUTO_COMPACT_WHILE_RUNNING_MODE.DEFER ? AUTO_COMPACT_WHILE_RUNNING_MODE.DEFER : AUTO_COMPACT_WHILE_RUNNING_MODE.RESUME;
      let autoCompactTriggered = false;
      let autoCompactDeferred = false;
      let autoResumeTriggered = false;

      const isRunning = isRunningStatus(telemetry.status);
      const currentCompactedStep =
        typeof telemetry.lastCompactedStep === 'number' ? telemetry.lastCompactedStep : null;
      const incomingStepCount =
        typeof telemetry.stepCount === 'number' ? telemetry.stepCount : null;

      // Monotonic progress + per-session sequence epoch guard BEFORE any state mutation:
      // out-of-order stale polls (older request sequence, regressed stepCount, or
      // regressed/dropped lastCompactedStep) must never mutate compaction locks,
      // pending auto-resume state, or re-trigger auto-compaction.
      const prevCompletedSeq = latestCompletedSnapshotSeq.get(sessionId) ?? 0;
      const isStaleSnapshot = reqSeq < prevCompletedSeq;
      if (!isStaleSnapshot) {
        latestCompletedSnapshotSeq.delete(sessionId);
        latestCompletedSnapshotSeq.set(sessionId, reqSeq);
        while (latestCompletedSnapshotSeq.size > MAX_SESSION_OVERRIDES) {
          const oldestSeqKey = latestCompletedSnapshotSeq.keys().next().value;
          if (oldestSeqKey === undefined) break;
          latestCompletedSnapshotSeq.delete(oldestSeqKey);
        }
      }

      const prevObs = observedProgress.get(sessionId) ?? null;
      const compactedStepNumericRegressed =
        prevObs !== null &&
        prevObs.maxCompactedStep !== null &&
        currentCompactedStep !== null &&
        currentCompactedStep < prevObs.maxCompactedStep;
      const compactedStepRegressed =
        prevObs !== null &&
        prevObs.maxCompactedStep !== null &&
        (currentCompactedStep === null || currentCompactedStep < prevObs.maxCompactedStep);
      const stepCountRegressed =
        prevObs !== null &&
        prevObs.maxStepCount !== null &&
        incomingStepCount !== null &&
        incomingStepCount < prevObs.maxStepCount;
      const strictRegressed = isStaleSnapshot || stepCountRegressed || compactedStepNumericRegressed;
      const telemetryRegressed = isStaleSnapshot || compactedStepRegressed || stepCountRegressed;
      if (!telemetryRegressed && (currentCompactedStep !== null || incomingStepCount !== null)) {
        const nextMaxCompacted =
          prevObs?.maxCompactedStep !== null && prevObs?.maxCompactedStep !== undefined
            ? currentCompactedStep !== null
              ? Math.max(prevObs.maxCompactedStep, currentCompactedStep)
              : prevObs.maxCompactedStep
            : currentCompactedStep;
        const nextMaxStep =
          prevObs?.maxStepCount !== null && prevObs?.maxStepCount !== undefined
            ? incomingStepCount !== null
              ? Math.max(prevObs.maxStepCount, incomingStepCount)
              : prevObs.maxStepCount
            : incomingStepCount;
        observedProgress.delete(sessionId);
        observedProgress.set(sessionId, {
          maxCompactedStep: nextMaxCompacted,
          maxStepCount: nextMaxStep,
        });
        while (observedProgress.size > MAX_SESSION_OVERRIDES) {
          const oldestObs = observedProgress.keys().next().value;
          if (oldestObs === undefined) break;
          observedProgress.delete(oldestObs);
        }
      }

      const compaction = strictRegressed
        ? peekCompactionState(sessionId, telemetry)
        : getCompactionState(sessionId, telemetry, now);

      // Guarded single-shot Auto-Resume for RUNNING sessions interrupted by auto-compact
      if (!strictRegressed) {
        autoResumeTriggered = reconcilePendingAutoResume({
          sessionId,
          telemetry,
          compaction,
          isRunning,
          currentCompactedStep,
          now,
        });
      }

      const prevAuto = autoCompactState.get(sessionId) || {
        cooldownUntil: 0,
        waitingForDrop: false,
        lastTriggeredTokens: null,
        lastTriggeredStep: null,
        lastTriggeredCompactedStep: null,
        failedWhileRunning: false,
      };

      const isSyntheticAfterCompaction = telemetry.usedTokensSource === USED_TOKENS_SOURCE.AFTER_COMPACTION;
      const compactionAdvanced =
        currentCompactedStep !== null &&
        (prevAuto.lastTriggeredCompactedStep === null
          ? telemetry.compactionJustCompleted === true ||
            (typeof prevAuto.lastTriggeredStep === 'number' &&
              currentCompactedStep >= prevAuto.lastTriggeredStep)
          : currentCompactedStep > prevAuto.lastTriggeredCompactedStep);

      if (
        !strictRegressed &&
        compactionAdvanced &&
        (prevAuto.waitingForDrop ||
          prevAuto.cooldownUntil > 0 ||
          prevAuto.failedWhileRunning ||
          isSyntheticAfterCompaction)
      ) {
        const hasNumericTokens = typeof telemetry.usedTokens === 'number';
        const droppedBelowLimit = hasNumericTokens && !threshold.exceededSoftLimit;

        if (droppedBelowLimit) {
          prevAuto.waitingForDrop = false;
          // Preserve/refresh settlement cooldown while readings are synthetic ('after_compaction'),
          // even if compaction took longer than 90s; cleared once a real below-limit reading arrives.
          prevAuto.cooldownUntil = isSyntheticAfterCompaction
            ? Math.max(prevAuto.cooldownUntil, now + AUTO_COMPACT_COOLDOWN_MS)
            : 0;
          prevAuto.failedWhileRunning = false;
          prevAuto.lastTriggeredTokens = null;
          prevAuto.lastTriggeredStep = null;
          prevAuto.lastTriggeredCompactedStep = currentCompactedStep;
        } else {
          // Post-compaction context still exceeds effective limit (e.g. low custom
          // limit or lowered global limit): retain cooldown + token-growth guard from the updated
          // post-compaction baseline so it never fires an immediate 2nd /compact or infinite loop.
          prevAuto.waitingForDrop = true;
          prevAuto.cooldownUntil = now + AUTO_COMPACT_COOLDOWN_MS;
          prevAuto.failedWhileRunning = false;
          prevAuto.lastTriggeredTokens = hasNumericTokens
            ? telemetry.usedTokens
            : prevAuto.lastTriggeredTokens;
          prevAuto.lastTriggeredStep =
            typeof telemetry.stepCount === 'number'
              ? telemetry.stepCount
              : prevAuto.lastTriggeredStep;
          prevAuto.lastTriggeredCompactedStep = currentCompactedStep;
        }
        setAutoCompactState(sessionId, prevAuto);
      }

      if (!strictRegressed && typeof telemetry.usedTokens === 'number' && !threshold.exceededSoftLimit) {
        deferredAutoCompactSessions.delete(sessionId);
        const existingCircuit = autoResumeCircuit.get(sessionId);
        if (existingCircuit) {
          const circuitExpired = now - existingCircuit.windowStartedAt >= AUTO_RESUME_CIRCUIT_WINDOW_MS;
          const manualUserProgressed =
            typeof telemetry.lastNonCompactUserInputStep === 'number' &&
            existingCircuit.dispatchedAtStep !== null &&
            telemetry.lastNonCompactUserInputStep > existingCircuit.dispatchedAtStep;
          if (circuitExpired || manualUserProgressed) {
            autoResumeCircuit.delete(sessionId);
          }
        }
        const shouldClearCooldown = !isSyntheticAfterCompaction && prevAuto.cooldownUntil > 0;
        if (prevAuto.waitingForDrop || prevAuto.failedWhileRunning || shouldClearCooldown) {
          prevAuto.waitingForDrop = false;
          prevAuto.failedWhileRunning = false;
          if (!isSyntheticAfterCompaction) {
            prevAuto.cooldownUntil = 0;
          }
          setAutoCompactState(sessionId, prevAuto);
        }
        const existingErr = lastAutoCompactErrors.get(sessionId);
        if (
          compaction.status !== COMPACTION_STATUS.FAILED &&
          existingErr &&
          (existingErr.code !== AUTO_RESUME_ERROR_CODE || isRunning)
        ) {
          lastAutoCompactErrors.delete(sessionId);
          compaction.lastError = null;
        }
      } else if (!strictRegressed && threshold.exceededSoftLimit) {
        if (!isRunning && prevAuto.failedWhileRunning) {
          prevAuto.failedWhileRunning = false;
          prevAuto.cooldownUntil = 0;
          setAutoCompactState(sessionId, prevAuto);
        }

        const cooldownExpired = prevAuto.cooldownUntil <= now;
        const stepAdvancedSinceLast =
          typeof telemetry.stepCount === 'number' &&
          (prevAuto.lastTriggeredStep === null || telemetry.stepCount > prevAuto.lastTriggeredStep);
        const tokensGrewSinceLast =
          typeof telemetry.usedTokens === 'number' &&
          typeof prevAuto.lastTriggeredTokens === 'number' &&
          telemetry.usedTokens >= prevAuto.lastTriggeredTokens + AUTO_COMPACT_RETRIGGER_TOKEN_DELTA;
        const canTriggerAgain =
          !prevAuto.waitingForDrop || (stepAdvancedSinceLast && tokensGrewSinceLast);

        if (telemetry.isSubagent === true) {
          deferredAutoCompactSessions.delete(sessionId);
        } else if (
          autoCompactEnabled &&
          limitInfo.isCustomActive &&
          !compaction.inProgress &&
          telemetry.hostCompactionInProgress !== true &&
          telemetry.compactionJustCompleted !== true &&
          !telemetryRegressed &&
          cooldownExpired &&
          canTriggerAgain
        ) {
          if (
            telemetry.hasActiveSubagents === true ||
            (isRunning && autoCompactWhileRunning === AUTO_COMPACT_WHILE_RUNNING_MODE.DEFER)
          ) {
            // Defer auto-compaction cleanly while child subagents are actively running
            // or when autoCompactWhileRunning='defer' is enabled for a RUNNING turn.
            addDeferredAutoCompactSession(sessionId);
            autoCompactDeferred = true;
          } else {
            deferredAutoCompactSessions.delete(sessionId);
            const triggerRecord = {
              cooldownUntil: now + AUTO_COMPACT_COOLDOWN_MS,
              waitingForDrop: true,
              lastTriggeredTokens:
                typeof telemetry.usedTokens === 'number' ? telemetry.usedTokens : null,
              lastTriggeredStep:
                typeof telemetry.stepCount === 'number' ? telemetry.stepCount : null,
              lastTriggeredCompactedStep: currentCompactedStep,
              failedWhileRunning: false,
            };
            setAutoCompactState(sessionId, triggerRecord);

            let resumeAttemptToken = null;
            if (isRunning && autoCompactWhileRunning === AUTO_COMPACT_WHILE_RUNNING_MODE.RESUME) {
              resumeAttemptToken = `resume-${now}-${++attemptSeq}`;
              pendingAutoResume.set(sessionId, {
                attemptToken: resumeAttemptToken,
                triggeredAt: now,
                lastCompactionActivityAt: null,
                baselineCompactedStep: currentCompactedStep,
                baselineCompactCommandCompletedStep:
                  typeof telemetry.lastCompactCommandCompletedStep === 'number'
                    ? telemetry.lastCompactCommandCompletedStep
                    : null,
                baselineUsedTokens:
                  typeof telemetry.usedTokens === 'number' ? telemetry.usedTokens : null,
                baselineStepCount:
                  typeof telemetry.stepCount === 'number' ? telemetry.stepCount : null,
                compactionDoneAt: null,
                compactionDoneStepCount: null,
                completedCompactedStep: null,
                locale: settings.locale || LOCALE.KO,
                dispatched: false,
              });
              while (pendingAutoResume.size > MAX_SESSION_OVERRIDES) {
                const oldestKey = pendingAutoResume.keys().next().value;
                if (oldestKey === undefined) break;
                pendingAutoResume.delete(oldestKey);
              }
            }

            lastAutoCompactErrors.delete(sessionId);
            compaction.lastError = null;
            autoCompactTriggered = true;
            // Fire-and-forget guarded auto-compaction for this session
            this.requestCompaction(sessionId, { trigger: COMPACTION_TRIGGER.AUTO, resumeAttemptToken })
              .then((res) => {
                reconcileAutoCompactSkip(sessionId, resumeAttemptToken, triggerRecord, res);
              })
              .catch((err) => {
              const isAmbiguous =
                err?.httpStatus === 504 ||
                err?.details?.ambiguous === true ||
                err?.name === TRANSPORT_ERROR_CODE.ABORT_ERROR;
              if (!isAmbiguous) {
                if (
                  resumeAttemptToken &&
                  pendingAutoResume.get(sessionId)?.attemptToken === resumeAttemptToken
                ) {
                  pendingAutoResume.delete(sessionId);
                }
                // Release waitingForDrop so retry is possible; if rejected while RUNNING,
                // use short backoff and retry immediately once the session transitions to IDLE.
                const cur = autoCompactState.get(sessionId);
                if (cur === triggerRecord) {
                  cur.waitingForDrop = false;
                  if (isRunning) {
                    cur.failedWhileRunning = true;
                    cur.cooldownUntil = clock() + AUTO_COMPACT_RUNNING_RETRY_MS;
                  }
                }
              }
              recordAutoCompactError(
                sessionId,
                err?.code || ERROR_CODES.COMPACTION_FAILED,
                err?.message || 'Auto-compaction failed.',
              );
            });
          }
        }
      }

      return {
        sessionId,
        title: telemetry.title ?? '',
        status: telemetry.status ?? FALLBACK_TOKEN.UNKNOWN,
        isSubagent: Boolean(telemetry.isSubagent),
        hasActiveSubagents: Boolean(telemetry.hasActiveSubagents),
        modelName: telemetry.modelName ?? null,
        selectedModelName,
        stepCount: telemetry.stepCount ?? null,
        usedTokens: telemetry.usedTokens ?? null,
        usedTokensSource: telemetry.usedTokensSource ?? USED_TOKENS_SOURCE.UNAVAILABLE,
        maxContextTokens: limitInfo.hostMaxTokens,
        effectiveLimit: limitInfo.effectiveLimit,
        customLimit: limitInfo.customLimit,
        limitSource: limitInfo.source,
        isCustomLimitActive: limitInfo.isCustomActive,
        isClampedByHost: limitInfo.isClampedByHost,
        usagePercent: threshold.usagePercent,
        thresholdLevel: threshold.thresholdLevel,
        exceededSoftLimit: threshold.exceededSoftLimit,
        autoCompact: autoCompactEnabled,
        autoCompactWhileRunning,
        autoCompactTriggered,
        autoCompactDeferred,
        autoResumePending: pendingAutoResume.has(sessionId),
        autoResumeTriggered,
        compactPrompt: '',
        cacheHitPercent: telemetry.cacheHitPercent ?? null,
        cacheReadTokens: telemetry.cacheReadTokens ?? null,
        inputTokens: telemetry.inputTokens ?? null,
        lastCompactedStep: telemetry.lastCompactedStep ?? null,
        compactionJustCompleted: Boolean(telemetry.compactionJustCompleted),
        estimatedAfterCompaction: telemetry.estimatedAfterCompaction ?? null,
        tokenBreakdown: Array.isArray(telemetry.tokenBreakdown) ? telemetry.tokenBreakdown : [],
        compaction,
        locale: settings.locale,
        customButtons: Array.isArray(settings.customButtons) ? settings.customButtons : [],
        disabledRuntimeAddonIds: Array.isArray(settings.disabledRuntimeAddonIds)
          ? settings.disabledRuntimeAddonIds
          : [],
        presets: PRESET_LIMITS,
        fetchedAt: now,
      };
    },

    async getQuotaSummary(opts = {}) {
      const forceRefresh = Boolean(opts && opts.forceRefresh);
      const quota = await telemetryPort.getQuotaSummary(
        forceRefresh ? { forceRefresh: true } : undefined,
      );
      return {
        available: Boolean(quota && quota.available),
        groups: Array.isArray(quota?.groups) ? quota.groups : [],
        stale: Boolean(quota?.stale),
        fetchedAt: quota?.fetchedAt ?? clock(),
      };
    },

    async getSettings() {
      const settings = await settingsPort.read();
      return {
        locale: settings.locale,
        defaultCustomLimit: settings.defaultCustomLimit,
        autoCompact: settings.autoCompact !== false,
        autoCompactWhileRunning:
          settings.autoCompactWhileRunning === AUTO_COMPACT_WHILE_RUNNING_MODE.DEFER ? AUTO_COMPACT_WHILE_RUNNING_MODE.DEFER : AUTO_COMPACT_WHILE_RUNNING_MODE.RESUME,
        compactPrompt: '',
        customButtons: Array.isArray(settings.customButtons) ? settings.customButtons : [],
        disabledRuntimeAddonIds: Array.isArray(settings.disabledRuntimeAddonIds)
          ? settings.disabledRuntimeAddonIds
          : [],
        modelLimits: formatModelLimits(settings.modelLimits),
        sessions: Array.from(settings.sessions.entries()).map(([id, entry]) => ({
          sessionId: id,
          limit: entry.limit,
          updatedAt: entry.updatedAt,
        })),
        presets: PRESET_LIMITS,
      };
    },

    async updateSettings(patch) {
      if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
        throw new DomainError(
          ERROR_CODES.INVALID_SETTINGS_PATCH,
          400,
          'Settings update payload must be an object.',
        );
      }

      const normalizedPatch = {};
      let hasChange = false;

      if (Object.hasOwn(patch, 'locale')) {
        normalizedPatch.locale = normalizeLocale(patch.locale);
        hasChange = true;
      }

      if (Object.hasOwn(patch, 'defaultCustomLimit')) {
        normalizedPatch.defaultCustomLimit = validateCustomLimit(patch.defaultCustomLimit);
        hasChange = true;
      }

      if (Object.hasOwn(patch, 'autoCompact')) {
        normalizedPatch.autoCompact = Boolean(patch.autoCompact);
        hasChange = true;
      }

      if (Object.hasOwn(patch, 'autoCompactWhileRunning')) {
        normalizedPatch.autoCompactWhileRunning = normalizeAutoCompactWhileRunning(
          patch.autoCompactWhileRunning,
        );
        hasChange = true;
      }

      if (Object.hasOwn(patch, 'compactPrompt')) {
        validateCompactPrompt(patch.compactPrompt);
        normalizedPatch.compactPrompt = '';
        hasChange = true;
      }

      if (Object.hasOwn(patch, 'customButtons')) {
        normalizedPatch.customButtons = validateCustomButtons(patch.customButtons);
        hasChange = true;
      }

      if (Object.hasOwn(patch, 'addonUpsert')) {
        normalizedPatch.addonUpsert = validateAddonDescriptor(patch.addonUpsert);
        hasChange = true;
      }

      if (Object.hasOwn(patch, 'addonToggle')) {
        const tg = patch.addonToggle;
        if (!tg || typeof tg !== 'object' || Array.isArray(tg)) {
          throw new DomainError(
            ERROR_CODES.INVALID_SETTINGS_PATCH,
            400,
            'addonToggle must be an object with id and enabled.',
          );
        }
        normalizedPatch.addonToggle = {
          id: validateAddonId(tg.id),
          enabled: Boolean(tg.enabled),
          runtime: Boolean(tg.runtime),
        };
        hasChange = true;
      }

      if (Object.hasOwn(patch, 'addonRemove')) {
        const rawId =
          typeof patch.addonRemove === 'string' ? patch.addonRemove : patch.addonRemove?.id;
        normalizedPatch.addonRemove = { id: validateAddonId(rawId) };
        hasChange = true;
      }

      if (Object.hasOwn(patch, 'disabledRuntimeAddonIds')) {
        normalizedPatch.disabledRuntimeAddonIds = validateDisabledAddonIds(
          patch.disabledRuntimeAddonIds,
        );
        hasChange = true;
      }

      if (Object.hasOwn(patch, 'modelLimits')) {
        const rawList = patch.modelLimits;
        if (!Array.isArray(rawList) || rawList.length > MAX_MODEL_LIMITS) {
          throw new DomainError(
            ERROR_CODES.INVALID_SETTINGS_PATCH,
            400,
            `modelLimits must be an array of at most ${MAX_MODEL_LIMITS} entries.`,
          );
        }
        normalizedPatch.modelLimits = rawList.map((entry) => {
          if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
            throw new DomainError(
              ERROR_CODES.INVALID_SETTINGS_PATCH,
              400,
              'Each modelLimits entry must be an object with model and limit.',
            );
          }
          return {
            model: validateModelName(entry.model),
            limit: validateCustomLimit(entry.limit),
          };
        });
        hasChange = true;
      }

      if (Object.hasOwn(patch, 'modelLimit')) {
        const ml = patch.modelLimit;
        if (!ml || typeof ml !== 'object' || Array.isArray(ml)) {
          throw new DomainError(
            ERROR_CODES.INVALID_SETTINGS_PATCH,
            400,
            'modelLimit must be an object with model and limit.',
          );
        }
        normalizedPatch.modelLimit = {
          model: validateModelName(ml.model),
          limit: validateCustomLimit(ml.limit),
        };
        hasChange = true;
      }

      if (Object.hasOwn(patch, 'sessionLimit')) {
        const sl = patch.sessionLimit;
        if (!sl || typeof sl !== 'object' || Array.isArray(sl)) {
          throw new DomainError(
            ERROR_CODES.INVALID_SETTINGS_PATCH,
            400,
            'sessionLimit must be an object with sessionId and limit.',
          );
        }
        normalizedPatch.sessionLimit = {
          sessionId: validateSessionId(sl.sessionId),
          limit: validateCustomLimit(sl.limit),
        };
        hasChange = true;
      }

      if (!hasChange) {
        throw new DomainError(
          ERROR_CODES.INVALID_SETTINGS_PATCH,
          400,
          'No recognized settings fields provided.',
        );
      }

      const prevSettings = await settingsPort.read();
      const updated = await settingsPort.update(normalizedPatch);

      // Reset auto-compact cooldown/wait state only when limits actually changed
      // or autoCompact transitioned from disabled to enabled, while preserving sessions currently compacting.
      pruneCompactingSessions(clock());

      const defaultLimitChanged =
        Object.hasOwn(normalizedPatch, 'defaultCustomLimit') &&
        (prevSettings?.defaultCustomLimit ?? null) !== (normalizedPatch.defaultCustomLimit ?? null);

      let modelLimitChanged = false;
      if (Object.hasOwn(normalizedPatch, 'modelLimits')) {
        const nextModelSet = new Set();
        for (const entry of normalizedPatch.modelLimits) {
          nextModelSet.add(entry.model.toLowerCase());
          const prevModelLimit = resolveModelCustomLimit(prevSettings?.modelLimits, entry.model);
          if ((prevModelLimit ?? null) !== (entry.limit ?? null)) {
            modelLimitChanged = true;
            break;
          }
        }
        if (!modelLimitChanged && prevSettings?.modelLimits instanceof Map) {
          for (const prevModelKey of prevSettings.modelLimits.keys()) {
            if (!nextModelSet.has(prevModelKey.toLowerCase())) {
              modelLimitChanged = true;
              break;
            }
          }
        }
      }
      if (!modelLimitChanged && Object.hasOwn(normalizedPatch, 'modelLimit')) {
        const prevModelLimit = resolveModelCustomLimit(
          prevSettings?.modelLimits,
          normalizedPatch.modelLimit.model,
        );
        modelLimitChanged = (prevModelLimit ?? null) !== (normalizedPatch.modelLimit.limit ?? null);
      }

      const autoCompactReenabled =
        normalizedPatch.autoCompact === true && prevSettings?.autoCompact === false;

      let sessionLimitChanged = false;
      if (normalizedPatch.sessionLimit) {
        const prevSessionLimit =
          prevSettings?.sessions instanceof Map
            ? (prevSettings.sessions.get(normalizedPatch.sessionLimit.sessionId)?.limit ?? null)
            : null;
        sessionLimitChanged = prevSessionLimit !== (normalizedPatch.sessionLimit.limit ?? null);
      }

      if (defaultLimitChanged || modelLimitChanged || autoCompactReenabled) {
        for (const sid of Array.from(autoCompactState.keys())) {
          if (!compactingSessions.has(sid)) {
            autoCompactState.delete(sid);
          }
        }
        for (const sid of Array.from(lastAutoCompactErrors.keys())) {
          if (!compactingSessions.has(sid)) {
            lastAutoCompactErrors.delete(sid);
          }
        }
      } else if (sessionLimitChanged) {
        const targetSid = normalizedPatch.sessionLimit.sessionId;
        if (!compactingSessions.has(targetSid)) {
          autoCompactState.delete(targetSid);
          lastAutoCompactErrors.delete(targetSid);
        }
      }

      return {
        locale: updated.locale,
        defaultCustomLimit: updated.defaultCustomLimit,
        autoCompact: updated.autoCompact !== false,
        autoCompactWhileRunning:
          updated.autoCompactWhileRunning === AUTO_COMPACT_WHILE_RUNNING_MODE.DEFER ? AUTO_COMPACT_WHILE_RUNNING_MODE.DEFER : AUTO_COMPACT_WHILE_RUNNING_MODE.RESUME,
        compactPrompt: '',
        customButtons: Array.isArray(updated.customButtons) ? updated.customButtons : [],
        disabledRuntimeAddonIds: Array.isArray(updated.disabledRuntimeAddonIds)
          ? updated.disabledRuntimeAddonIds
          : [],
        modelLimits: formatModelLimits(updated.modelLimits),
        sessions: Array.from(updated.sessions.entries()).map(([id, entry]) => ({
          sessionId: id,
          limit: entry.limit,
          updatedAt: entry.updatedAt,
        })),
        presets: PRESET_LIMITS,
      };
    },

    async upsertAddon(rawAddon) {
      const addon = validateAddonDescriptor(rawAddon);
      return this.updateSettings({ addonUpsert: addon });
    },

    async setAddonEnabled(rawId, enabled, isRuntime = false) {
      const id = validateAddonId(rawId);
      return this.updateSettings({
        addonToggle: { id, enabled: Boolean(enabled), runtime: Boolean(isRuntime) },
      });
    },

    async removeAddon(rawId) {
      const id = validateAddonId(rawId);
      return this.updateSettings({ addonRemove: { id } });
    },

    async runCustomCommand(rawSessionId, rawCommand) {
      const sessionId = validateSessionId(rawSessionId);
      const command = typeof rawCommand === 'string' ? rawCommand.trim() : '';
      if (!command || command.length > MAX_BUTTON_COMMAND_LEN || command.includes('\0')) {
        throw new DomainError(
          ERROR_CODES.INVALID_SETTINGS_PATCH,
          400,
          `Command must be 1-${MAX_BUTTON_COMMAND_LEN} characters.`,
        );
      }
      if (/^\/compact(?:\s|$)/.test(command)) {
        return this.requestCompaction(sessionId);
      }
      if (typeof compactionPort.sendCommand !== 'function') {
        throw new DomainError(
          ERROR_CODES.COMPACTION_FAILED,
          501,
          'Custom command execution is not supported by the active adapter.',
        );
      }
      const result = await compactionPort.sendCommand(sessionId, command);
      if (!result || result.accepted !== true) {
        throw new DomainError(
          ERROR_CODES.COMPACTION_FAILED,
          502,
          result?.reason || 'Custom command was not accepted.',
        );
      }
      return {
        accepted: true,
        sessionId,
        command,
        method: result.method ?? COMPACTION_METHOD.UNKNOWN,
        acceptedAt: clock(),
      };
    },

    async requestCompaction(rawSessionId, options = {}) {
      const sessionId = validateSessionId(rawSessionId);
      const trigger = options?.trigger === COMPACTION_TRIGGER.AUTO ? COMPACTION_TRIGGER.AUTO : COMPACTION_TRIGGER.MANUAL;
      const now = clock();
      pruneCompactingSessions(now);

      const existing = compactingSessions.get(sessionId);
      if (existing) {
        throw new DomainError(
          ERROR_CODES.COMPACTION_IN_PROGRESS,
          409,
          'Compaction is already in progress for this session.',
          { sessionId, status: existing.status },
        );
      }

      // Synchronously register pending mutex with unique attemptToken BEFORE any await
      // to eliminate async TOCTOU race and cross-attempt deletion, and advance the session
      // snapshot epoch so any pre-existing in-flight poll cannot clear or corrupt this lock.
      advanceSessionSnapshotEpoch(sessionId);
      const attemptToken = `${now}-${++attemptSeq}`;
      compactingSessions.set(sessionId, {
        attemptToken,
        startedAt: now,
        acceptedAt: null,
        lastHostCompactingAt: null,
        method: null,
        trigger,
        baselineCompactedStep: null,
        baselineCompactCommandCompletedStep: null,
        baselineUsedTokens: null,
        baselineStepCount: null,
        baselineErrorStep: null,
        status: COMPACTION_STATUS.PENDING,
      });

      const releaseOwnMutex = () => {
        if (compactingSessions.get(sessionId)?.attemptToken === attemptToken) {
          compactingSessions.delete(sessionId);
        }
      };

      let baselineCompactedStep = null;
      let baselineCompactCommandCompletedStep = null;
      let baselineUsedTokens = null;
      let baselineStepCount = null;
      let baselineErrorStep = null;

      try {
        const currentTelemetry = await telemetryPort.getSessionTelemetry(sessionId, {
          includeTailSteps: true,
        });
        if (currentTelemetry && currentTelemetry.sessionId === sessionId) {
          if (currentTelemetry.hostCompactionInProgress === true) {
            releaseOwnMutex();
            if (trigger === COMPACTION_TRIGGER.AUTO) {
              return {
                accepted: false,
                skipped: true,
                deferred: false,
                reason: 'HOST_COMPACTION_IN_PROGRESS',
                sessionId,
              };
            }
            throw new DomainError(
              ERROR_CODES.COMPACTION_IN_PROGRESS,
              409,
              'Compaction is already running on the host for this session.',
              { sessionId, status: COMPACTION_STATUS.RUNNING },
            );
          }
          if (trigger === COMPACTION_TRIGGER.AUTO) {
            const skipResult = evaluateAutoCompactSkip(currentTelemetry);
            if (skipResult) {
              releaseOwnMutex();
              return { ...skipResult, sessionId };
            }
          }
          baselineCompactedStep =
            typeof currentTelemetry.lastCompactedStep === 'number'
              ? currentTelemetry.lastCompactedStep
              : null;
          baselineCompactCommandCompletedStep =
            typeof currentTelemetry.lastCompactCommandCompletedStep === 'number'
              ? currentTelemetry.lastCompactCommandCompletedStep
              : null;
          baselineUsedTokens =
            typeof currentTelemetry.usedTokens === 'number'
              ? currentTelemetry.usedTokens
              : null;
          baselineStepCount =
            typeof currentTelemetry.stepCount === 'number'
              ? currentTelemetry.stepCount
              : null;
          baselineErrorStep =
            typeof currentTelemetry.lastErrorStep === 'number'
              ? currentTelemetry.lastErrorStep
              : null;
          if (trigger === COMPACTION_TRIGGER.AUTO) {
            syncAutoResumeBaseline(sessionId, options?.resumeAttemptToken, {
              baselineCompactedStep,
              baselineCompactCommandCompletedStep,
              baselineStepCount,
              baselineUsedTokens,
            });
          }
        }
      } catch (err) {
        if (err instanceof DomainError && err.code === ERROR_CODES.COMPACTION_IN_PROGRESS) {
          throw err;
        }
        process.stderr.write(
          `[statusbar-service] baseline telemetry warning: ${err?.message || String(err)}\n`,
        );
      }

      try {
        // Always send pure `/compact` without trailing text so the host executes only
        // compaction without firing an extra uncached chat reply turn.
        const result = await compactionPort.compactSession(sessionId);
        if (!result || result.accepted !== true) {
          // Release ONLY this attempt's mutex immediately on failure
          releaseOwnMutex();
          const isAmbiguous = result?.ambiguous === true;
          throw new DomainError(
            ERROR_CODES.COMPACTION_FAILED,
            isAmbiguous ? 504 : 502,
            result?.reason || 'Compaction request was not accepted.',
            isAmbiguous ? { ambiguous: true } : undefined,
          );
        }

        const acceptedAt = clock();
        lastAutoCompactErrors.delete(sessionId);
        if (compactingSessions.get(sessionId)?.attemptToken === attemptToken) {
          compactingSessions.set(sessionId, {
            attemptToken,
            startedAt: now,
            acceptedAt,
            lastHostCompactingAt: null,
            method: result.method ?? COMPACTION_METHOD.UNKNOWN,
            trigger,
            baselineCompactedStep,
            baselineCompactCommandCompletedStep,
            baselineUsedTokens,
            baselineStepCount,
            baselineErrorStep,
            status: COMPACTION_STATUS.ACCEPTED,
          });
        }

        // Arm autoCompactState on manual compaction so auto-compact never fires a 2nd
        // /compact while a >15s manual compaction is still finishing, and tail probes stay active.
        if (trigger === COMPACTION_TRIGGER.MANUAL) {
          const prevAutoEntry = autoCompactState.get(sessionId);
          setAutoCompactState(sessionId, {
            cooldownUntil: Math.max(
              prevAutoEntry?.cooldownUntil || 0,
              acceptedAt + AUTO_COMPACT_COOLDOWN_MS,
            ),
            waitingForDrop: true,
            lastTriggeredTokens: baselineUsedTokens,
            lastTriggeredStep: baselineStepCount,
            lastTriggeredCompactedStep: baselineCompactedStep,
            failedWhileRunning: false,
          });
        }

        return {
          accepted: true,
          sessionId,
          method: result.method ?? COMPACTION_METHOD.UNKNOWN,
          trigger,
          acceptedAt,
        };
      } catch (err) {
        // Always release ONLY this attempt's mutex if compaction failed/threw
        releaseOwnMutex();
        if (err instanceof DomainError) {
          throw err;
        }
        throw new DomainError(
          ERROR_CODES.COMPACTION_FAILED,
          502,
          err?.message || 'Compaction request failed.',
          undefined,
          { cause: err },
        );
      }
    },

    async sweepActiveSessions({
      maxSessions = MAX_BACKGROUND_SWEEP_SESSIONS,
      recentWindowMs = BACKGROUND_RECENT_WINDOW_MS,
    } = {}) {
      const settings = await settingsPort.read();
      const autoCompactEnabled = settings.autoCompact !== false;
      const hasAnyCustomLimit =
        typeof settings.defaultCustomLimit === 'number' ||
        (settings.modelLimits instanceof Map && settings.modelLimits.size > 0) ||
        (settings.sessions instanceof Map && settings.sessions.size > 0);
      if (!autoCompactEnabled || !hasAnyCustomLimit) {
        pendingAutoResume.clear();
        deferredAutoCompactSessions.clear();
        return { checked: 0, triggered: 0, resumed: 0 };
      }

      const sessions = await telemetryPort.listSessions();
      const now = clock();
      const hasGlobalOrModelLimit =
        typeof settings.defaultCustomLimit === 'number' ||
        (settings.modelLimits instanceof Map && settings.modelLimits.size > 0);

      const sweepCap = Math.max(0, Math.floor(Number(maxSessions) || 0));
      const candidateIds = [];
      const seen = new Set();

      // Evict obviously expired auto-resume entries before prioritizing candidates so stale
      // entries never monopolize the sweep budget.
      for (const [sid, resumeEntry] of Array.from(pendingAutoResume.entries())) {
        if (
          resumeEntry.dispatched ||
          now - resumeEntry.triggeredAt > AUTO_RESUME_HARD_MAX_WINDOW_MS
        ) {
          pendingAutoResume.delete(sid);
        }
      }

      // Always prioritize sessions awaiting auto-resume or deferred IDLE compaction, bounded by maxSessions
      for (const sid of pendingAutoResume.keys()) {
        if (candidateIds.length >= sweepCap) break;
        if (!seen.has(sid)) {
          seen.add(sid);
          candidateIds.push(sid);
        }
      }
      for (const sid of deferredAutoCompactSessions) {
        if (candidateIds.length >= sweepCap) break;
        if (!seen.has(sid)) {
          seen.add(sid);
          candidateIds.push(sid);
        }
      }

      if (autoCompactEnabled && hasAnyCustomLimit) {
        for (const s of Array.isArray(sessions) ? sessions : []) {
          if (candidateIds.length >= sweepCap) break;
          if (!s || typeof s.sessionId !== 'string' || !s.sessionId) continue;
          if (seen.has(s.sessionId)) continue;
          // Exclude identifiable subagent cascades from background auto-compaction by default
          if (s.isSubagent === true) continue;
          if (!hasGlobalOrModelLimit && !settings.sessions.has(s.sessionId)) continue;
          const running = isRunningStatus(s.status);
          const recent =
            typeof s.lastModifiedMs === 'number' &&
            s.lastModifiedMs > 0 &&
            now - s.lastModifiedMs <= recentWindowMs;
          if (running || recent) {
            seen.add(s.sessionId);
            candidateIds.push(s.sessionId);
          }
        }
      }

      let checked = 0;
      let triggered = 0;
      let resumed = 0;
      for (const sid of candidateIds) {
        try {
          const snap = await this.getSessionSnapshot(sid);
          checked += 1;
          if (snap.autoCompactTriggered) triggered += 1;
          if (snap.autoResumeTriggered) resumed += 1;
          if (deferredAutoCompactSessions.has(sid)) {
            addDeferredAutoCompactSession(sid);
          }
        } catch (sweepErr) {
          if (sweepErr instanceof DomainError && sweepErr.code === ERROR_CODES.SESSION_NOT_FOUND) {
            deferredAutoCompactSessions.delete(sid);
            pendingAutoResume.delete(sid);
            compactingSessions.delete(sid);
          } else {
            if (deferredAutoCompactSessions.has(sid)) {
              addDeferredAutoCompactSession(sid);
            }
            const resumeRec = pendingAutoResume.get(sid);
            if (resumeRec) {
              pendingAutoResume.delete(sid);
              pendingAutoResume.set(sid, resumeRec);
            }
          }
          process.stderr.write(
            `[statusbar-service] sweep session warning (${sid}): ${sweepErr?.message || String(sweepErr)}\n`,
          );
        }
      }
      return { checked, triggered, resumed };
    },
  };
}
