# ADR-0002: Enforce Pure Silent `/compact` Without Trailing Prompt Text

- **Status**: Accepted
- **Date**: 2026-11-30

## Context

Earlier releases allowed users to append custom summary instructions after `/compact` (`compactPrompt`). Empirical inspection of Antigravity compaction trajectories showed that appending trailing text caused Antigravity to execute an uncached assistant reply turn immediately after checkpointing, emitting redundant summary messages into chat and wasting input/output tokens, whereas pure `/compact` completed silently after the checkpoint.

## Considered Options

1. **Keep customizable `compactPrompt` as an opt-in setting** — Retains UI flexibility, but leaves users exposed to silent token waste and chat noise whenever enabled.
2. **Enforce pure `/compact` across all manual and automatic compaction paths** — Removes trailing text from compaction dispatch and normalizes legacy `compactPrompt` values in `settings.json` to `""`.

## Decision Outcome

Chosen option: **Option 2**, because eliminating uncached post-compaction reply turns is essential to the core purpose of context compaction and preserves predictable session state for guarded auto-resume.

## Consequences

- **Positive**: Compaction finishes cleanly at the checkpoint with zero extra chat reply turns and lower token consumption.
- **Negative / Trade-offs**: Custom trailing `/compact` instructions are no longer supported in Settings; existing `settings.json` files remain compatible via automatic normalization.
