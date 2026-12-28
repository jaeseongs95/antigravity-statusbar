import { spawn } from 'node:child_process';
import {
  AMBIGUOUS_TIMEOUT_ERROR_CODES,
  COMPACTION_METHOD,
  FS_ERROR_CODE,
  TRANSPORT_ERROR_CODE,
} from '../../core/model/enums.mjs';
import fs from 'node:fs';
import path from 'node:path';

import { isUnsafeWindowsOrUncPath } from '../shared/fs-safety.mjs';

const MAX_STDIO_BYTES = 64 * 1024; // 64KB bounded stream drain
const DEFAULT_FALLBACK_TIMEOUT_MS = 15_000;
const COMPACT_RPC_TIMEOUT_MS = 20_000;
const LEADING_UNICODE_DASH_RE = /^[\p{Pd}\u2212]/u;

/**
 * Returns true when an error represents an ambiguous timeout where the host may
 * have already accepted and queued the command, so blind fallback would duplicate it.
 *
 * @param {unknown} err
 * @returns {boolean}
 */
function isAmbiguousTimeoutError(err) {
  if (!err || typeof err !== 'object') return false;
  if (err.httpStatus === 504) return true;
  if (err.name === TRANSPORT_ERROR_CODE.ABORT_ERROR) return true;
  if (err.name === TRANSPORT_ERROR_CODE.TIMEOUT_ERROR) return true;
  const code = typeof err.code === 'string' ? err.code.toUpperCase() : '';
  return AMBIGUOUS_TIMEOUT_ERROR_CODES.includes(code);
}

/**
 * Validates ANTIGRAVITY_AGENTAPI_EXE path safely:
 * - Rejects empty paths, null bytes, Windows UNC paths (including mixed-slash `\/` and `/\`),
 *   device namespaces (`\\?\`, `\\.\`), drive-relative paths, and reserved DOS device names.
 * - Resolves path.resolve + fs.realpathSync, re-validates the resolved path against UNC/device
 *   escapes, and ensures target is an existing regular file.
 *
 * @param {unknown} rawPath
 * @param {Pick<typeof fs, 'realpathSync' | 'statSync'>} [fsApi]
 * @returns {string | null}
 */
export function resolveSafeAgentApiExe(rawPath, fsApi = fs) {
  if (isUnsafeWindowsOrUncPath(rawPath)) return null;
  const trimmed = rawPath.trim();

  if (!path.isAbsolute(trimmed)) {
    return null;
  }

  const resolved = path.resolve(trimmed);
  if (isUnsafeWindowsOrUncPath(resolved)) {
    return null;
  }

  try {
    const realpathFn =
      typeof fsApi.realpathSync?.native === 'function'
        ? fsApi.realpathSync.native
        : fsApi.realpathSync;
    const real = realpathFn(resolved);
    if (isUnsafeWindowsOrUncPath(real)) {
      return null;
    }
    const stat = fsApi.statSync(real);
    if (!stat.isFile()) return null;
    return real;
  } catch (exeErr) {
    if (exeErr?.code !== FS_ERROR_CODE.ENOENT) {
      process.stderr.write(
        `[compaction-adapter] agentapi path check warning: ${exeErr?.message || String(exeErr)}\n`,
      );
    }
    return null;
  }
}

/**
 * Drains a readable stream while retaining at most maxBytes in memory (F6).
 *
 * @param {import('node:stream').Readable | null} stream
 * @param {number} maxBytes
 * @returns {() => string}
 */
function attachBoundedDrain(stream, maxBytes = MAX_STDIO_BYTES) {
  const chunks = [];
  let kept = 0;
  let truncated = false;

  if (stream) {
    stream.on('data', (chunk) => {
      if (kept >= maxBytes) {
        truncated = true;
        return;
      }
      const remaining = maxBytes - kept;
      if (chunk.length <= remaining) {
        chunks.push(chunk);
        kept += chunk.length;
      } else {
        chunks.push(chunk.subarray(0, remaining));
        kept += remaining;
        truncated = true;
      }
    });
    stream.on('error', (streamErr) => {
      process.stderr.write(
        `[compaction-adapter] stdio drain error: ${streamErr?.message || String(streamErr)}\n`,
      );
    });
  }

  return () => {
    const text = Buffer.concat(chunks, kept).toString('utf8');
    return truncated ? `${text}\n[truncated]` : text;
  };
}

/**
 * Creates the Antigravity CompactionPort implementation:
 * 1. Primary: async SendUserCascadeMessage RPC with `/compact`
 * 2. Fallback (non-acceptance-only): spawn(realExePath, ..., { shell: false, windowsHide: true, stdio: ['ignore','pipe','pipe'], signal })
 *    with 64KB bounded stream drain & active child PID tracking/cleanup (F5, F6, D-0020).
 *
 * @param {{
 *   lsTransport: ReturnType<import('./ls-transport.mjs').createLsTransport>,
 *   agentApiExePath?: string | null,
 *   fallbackTimeoutMs?: number,
 *   spawnFn?: typeof spawn,
 *   resolveCascadeConfig?: ((sessionId: string) => Promise<Record<string, unknown> | null>) | null,
 * }} options
 * @returns {{
 *   compactSession: (sessionId: string) => Promise<Record<string, unknown>>,
 *   sendCommand: (sessionId: string, commandText: string) => Promise<Record<string, unknown>>,
 *   dispose: (opts?: { graceMs?: number }) => Promise<void>,
 *   disposeSync: () => void,
 *   readonly activeChildCount: number,
 * }}
 */
export function createAntigravityCompactionAdapter({
  lsTransport,
  agentApiExePath = null,
  fallbackTimeoutMs = DEFAULT_FALLBACK_TIMEOUT_MS,
  spawnFn = spawn,
  resolveCascadeConfig = null,
}) {
  /** @type {Set<import('node:child_process').ChildProcess>} */
  const activeChildren = new Set();

  async function loadCascadeConfig(sessionId) {
    if (typeof resolveCascadeConfig !== 'function') return null;
    try {
      const cfg = await resolveCascadeConfig(sessionId);
      return cfg && typeof cfg === 'object' && !Array.isArray(cfg) ? cfg : null;
    } catch (cfgErr) {
      process.stderr.write(
        `[compaction-adapter] cascade config lookup warning: ${cfgErr?.message || String(cfgErr)}\n`,
      );
      return null;
    }
  }

  function isSafeAgentApiSessionId(sessionId) {
    return typeof sessionId === 'string' && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(sessionId);
  }

  function isSafeAgentApiMessageArg(messageText) {
    return (
      typeof messageText === 'string' &&
      messageText.length > 0 &&
      !LEADING_UNICODE_DASH_RE.test(messageText)
    );
  }

  function runFallbackSpawn(realExe, sessionId, messageText = '/compact') {
    if (!isSafeAgentApiSessionId(sessionId) || !isSafeAgentApiMessageArg(messageText)) {
      return Promise.resolve({
        accepted: false,
        method: COMPACTION_METHOD.AGENTAPI,
        reason: 'Rejected unsafe leading-dash CLI argument for agentapi send-message.',
      });
    }
    return new Promise((resolve) => {
      const controller = new AbortController();
      const timer = setTimeout(() => {
        controller.abort();
      }, fallbackTimeoutMs);

      let child;
      try {
        // F6: shell: false, windowsHide: true, ignore stdin, pipe stdout/stderr, AbortSignal
        // Matches official sidecar_sdk invocation: `<ANTIGRAVITY_AGENTAPI_EXE> agentapi send-message <cid> <msg>`
        child = spawnFn(
          realExe,
          ['agentapi', 'send-message', sessionId, messageText],
          {
            shell: false,
            windowsHide: true,
            stdio: ['ignore', 'pipe', 'pipe'],
            signal: controller.signal,
          },
        );
      } catch (err) {
        clearTimeout(timer);
        resolve({ accepted: false, method: COMPACTION_METHOD.AGENTAPI, reason: err?.message || 'spawn failed' });
        return;
      }

      activeChildren.add(child);
      const getStderr = attachBoundedDrain(child.stderr, MAX_STDIO_BYTES);
      attachBoundedDrain(child.stdout, MAX_STDIO_BYTES);

      let settled = false;
      const finish = (result) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        activeChildren.delete(child);
        resolve(result);
      };

      child.on('error', (err) => {
        const timedOut = err?.name === TRANSPORT_ERROR_CODE.ABORT_ERROR;
        finish({
          accepted: false,
          method: COMPACTION_METHOD.AGENTAPI,
          ...(timedOut ? { ambiguous: true } : {}),
          reason: timedOut ? 'fallback timed out' : err?.message || 'child error',
        });
      });

      child.on('close', (code) => {
        if (code === 0) {
          finish({ accepted: true, method: COMPACTION_METHOD.AGENTAPI });
        } else {
          const detail = getStderr().trim();
          finish({
            accepted: false,
            method: COMPACTION_METHOD.AGENTAPI,
            reason: detail || `agentapi exited with code ${code}`,
          });
        }
      });
    });
  }

  return {
    async compactSession(sessionId) {
      // Always send pure `/compact` slashCommand with zero trailing text item:
      // Antigravity LS treats any trailing `{ text }` after `slashCommand: compact` as a
      // post-compaction user turn, firing an uncached PLANNER_RESPONSE that outputs to chat
      // and wastes input/output tokens right after CHECKPOINT.
      const items = [
        {
          item: {
            slashCommand: {
              info: {
                name: 'compact',
                type: 'SLASH_COMMAND_TYPE_SYSTEM',
                icon: 'collapse_all',
              },
            },
          },
        },
      ];

      // 1. Primary path: async SendUserCascadeMessage RPC with structured slashCommand ContextScopeItem (F1)
      // Attach the session's active cascadeConfig (plannerConfig.planModel / executorConfig) so
      // Antigravity 2.x CoreDirect/Orchestrator sessions never fail with "plan model not specified"
      // or leave /compact stuck in the message queue.
      const cascadeConfig = await loadCascadeConfig(sessionId);
      try {
        await lsTransport.callUnaryRpc(
          'SendUserCascadeMessage',
          {
            cascadeId: sessionId,
            items,
            ...(cascadeConfig ? { cascadeConfig } : {}),
          },
          { timeoutMs: COMPACT_RPC_TIMEOUT_MS },
        );
        return { accepted: true, method: COMPACTION_METHOD.RPC };
      } catch (rpcErr) {
        // v3.1.3: Never duplicate /compact via agentapi fallback on an ambiguous timeout;
        // LS may have already accepted and started the 1st compaction.
        if (isAmbiguousTimeoutError(rpcErr)) {
          return {
            accepted: false,
            method: COMPACTION_METHOD.RPC,
            ambiguous: true,
            reason: rpcErr?.message || 'SendUserCascadeMessage timed out.',
          };
        }

        // 2. Fallback path: non-acceptance-only spawn (always pure `/compact`)
        const realExe = resolveSafeAgentApiExe(agentApiExePath);
        if (!realExe) {
          return {
            accepted: false,
            method: COMPACTION_METHOD.RPC,
            reason: rpcErr?.message || 'SendUserCascadeMessage failed and no valid agentapi exe configured.',
          };
        }

        const fallbackResult = await runFallbackSpawn(realExe, sessionId, '/compact');
        if (fallbackResult.accepted) {
          return fallbackResult;
        }
        return {
          accepted: false,
          method: COMPACTION_METHOD.AGENTAPI,
          ...(fallbackResult.ambiguous ? { ambiguous: true } : {}),
          reason: `${rpcErr?.message || 'RPC failed'}; fallback: ${fallbackResult.reason}`,
        };
      }
    },

    async sendCommand(sessionId, commandText) {
      const trimmed = String(commandText || '').trim();
      if (/^\/compact(?:\s|$)/.test(trimmed)) {
        return this.compactSession(sessionId);
      }
      // Route leading-dash messages through structured SendUserCascadeMessage RPC.
      const realExe = resolveSafeAgentApiExe(agentApiExePath);
      const canUseAgentApi = Boolean(realExe && isSafeAgentApiSessionId(sessionId) && isSafeAgentApiMessageArg(trimmed));
      let agentApiError = null;
      if (canUseAgentApi) {
        const res = await runFallbackSpawn(realExe, sessionId, trimmed);
        if (res.accepted) {
          return res;
        }
        // v3.1.3: Never duplicate sendCommand via RPC fallback on an ambiguous agentapi timeout.
        if (res.ambiguous) {
          return {
            accepted: false,
            method: COMPACTION_METHOD.AGENTAPI,
            ambiguous: true,
            reason: res.reason || 'agentapi send-message timed out',
          };
        }
        agentApiError = res.reason || 'agentapi send-message failed';
      }
      const cascadeConfig = await loadCascadeConfig(sessionId);
      try {
        await lsTransport.callUnaryRpc('SendUserCascadeMessage', {
          cascadeId: sessionId,
          items: [{ text: trimmed }],
          ...(cascadeConfig ? { cascadeConfig } : {}),
        });
        return { accepted: true, method: COMPACTION_METHOD.RPC };
      } catch (rpcErr) {
        const rpcReason = rpcErr?.message || 'Failed to send command.';
        return {
          accepted: false,
          method: canUseAgentApi ? COMPACTION_METHOD.AGENTAPI : COMPACTION_METHOD.RPC,
          ...(isAmbiguousTimeoutError(rpcErr) ? { ambiguous: true } : {}),
          reason: agentApiError ? `${agentApiError}; fallback: ${rpcReason}` : rpcReason,
        };
      }
    },

    /**
     * Asynchronously terminates all active child processes on sidecar shutdown (F1, F6, D-0020):
     * Checks live status via `exitCode === null && signalCode === null` (not `child.killed`),
     * sends SIGTERM, clears timer on exit, and escalates to SIGKILL after `graceMs`.
     *
     * @param {{ graceMs?: number }} [opts]
     * @returns {Promise<void>}
     */
    async dispose({ graceMs = 1_500 } = {}) {
      const children = Array.from(activeChildren);
      activeChildren.clear();

      await Promise.all(
        children.map(
          (child) =>
            new Promise((resolve) => {
              const isAlive = () => child.exitCode === null && child.signalCode === null;
              if (!isAlive()) {
                resolve();
                return;
              }

              let settled = false;
              let killTimer = null;
              let finalTimer = null;

              const done = () => {
                if (settled) return;
                settled = true;
                if (killTimer) clearTimeout(killTimer);
                if (finalTimer) clearTimeout(finalTimer);
                child.removeListener('exit', done);
                child.removeListener('close', done);
                resolve();
              };

              child.once('exit', done);
              child.once('close', done);

              try {
                child.kill('SIGTERM');
              } catch (killErr) {
                if (killErr?.code !== 'ESRCH') {
                  process.stderr.write(
                    `[compaction-adapter] child SIGTERM warning: ${killErr?.message || String(killErr)}\n`,
                  );
                }
                done();
                return;
              }

              killTimer = setTimeout(() => {
                if (!isAlive()) {
                  done();
                  return;
                }
                try {
                  child.kill('SIGKILL');
                } catch (killErr) {
                  if (killErr?.code !== 'ESRCH') {
                    process.stderr.write(
                      `[compaction-adapter] child SIGKILL warning: ${killErr?.message || String(killErr)}\n`,
                    );
                  }
                  done();
                  return;
                }
                finalTimer = setTimeout(done, 500);
              }, graceMs);
            }),
        ),
      );
    },

    /**
     * Synchronous last-resort cleanup for process `exit` event.
     */
    disposeSync() {
      for (const child of activeChildren) {
        if (child.exitCode === null && child.signalCode === null) {
          try {
            child.kill('SIGKILL');
          } catch (killErr) {
            if (killErr?.code !== 'ESRCH') {
              process.stderr.write(
                `[compaction-adapter] disposeSync SIGKILL warning: ${killErr?.message || String(killErr)}\n`,
              );
            }
          }
        }
      }
      activeChildren.clear();
    },

    get activeChildCount() {
      return activeChildren.size;
    },
  };
}
