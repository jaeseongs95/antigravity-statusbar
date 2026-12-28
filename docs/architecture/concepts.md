# Core Concepts

**English** | [한국어](concepts.ko.md) · [Documentation Index](../guide.md)

This document explains the core domain models and behavioral invariants behind `antigravity-statusbar`.

## 4-tier soft context limits

`antigravity-statusbar` computes an effective soft context limit per session without altering Antigravity's global host engine flags. Limits resolve in strict priority order:

1. **Per-session override** (`sessions`)
2. **Per-model global limit** (`modelLimits`)
3. **All-models global default** (`defaultCustomLimit`)
4. **Host model default** (reported by Antigravity Language Server)

Every user-configured limit is constrained to `32,000`–`980,000` tokens and clamped downward if the host reports a smaller hard context window (`effectiveLimit = min(hostMax, customLimit)`).

### Honest percentage rounding

When token usage is strictly below the effective limit (for example, `99.7%`), the statusbar displays `99%` rather than rounding up to `100%`. Reaching `100%` always indicates that `usedTokens >= effectiveLimit`.

## Pure silent `/compact`

Antigravity treats `/compact` with no trailing text differently from `/compact <instructions>`:

- **Pure `/compact`** creates a checkpoint cleanly without scheduling an extra assistant reply turn.
- **Trailing text** causes Antigravity to execute an immediate uncached reply turn after checkpointing, emitting redundant summary prose and consuming input/output tokens.

For this reason, both manual `[ compact ]` clicks and automatic compaction dispatch strictly pure `/compact`.

## Subagent protection and parent deferral

Subagent conversations run independently under a parent session and must not be interrupted by background compaction:

- **Subagent exclusion**: Sessions identified as subagents via Language Server trajectory metadata are excluded from automatic compaction in both active-tab polling and background sweeps. Manual `[ compact ]` remains available if you explicitly click it while inspecting a subagent tab.
- **Parent deferral**: When a parent session has one or more active child or descendant subagents, automatic compaction is deferred regardless of the `autoCompactWhileRunning` setting. Once all child subagents complete, the deferred compaction proceeds automatically.
- **Model pill & focus pinning**: Subagent tabs display their active model badge and remain pinned on click or focus without drifting back to the parent conversation.

## Guarded auto-compaction and auto-resume

When `autoCompact` is enabled and a session reaches `100%` of its effective limit, the state machine applies multiple safety guards:

- **Running-turn modes (`autoCompactWhileRunning`)**:
  - `resume` (default): Dispatches `/compact` immediately and arms a single-shot continuation prompt once the session settles cleanly into `IDLE` after checkpointing.
  - `defer`: Defers `/compact` until the active `RUNNING` turn finishes into `IDLE`, then compacts without dispatching a continuation message.
- **Anti-loop and race guards**:
  - **Per-session mutex**: Prevents duplicate `/compact` dispatches while a compaction is already in flight.
  - **Settlement cooldown & token growth guard**: Prevents immediate back-to-back auto-compactions after a checkpoint until the cooldown expires or token usage grows meaningfully.
  - **3-run circuit breaker**: Halts automatic continuation prompts after three consecutive auto-resume cycles without user intervention.
  - **Checkpoint baseline sync**: Synchronizes tail checkpoint metadata before dispatching `/compact` so pre-existing host checkpoints cannot prematurely cancel a pending auto-resume.
  - **Ambiguous timeout preservation**: Preserves cooldown and pending resume state when a compaction RPC returns an ambiguous timeout instead of firing a duplicate fallback.
