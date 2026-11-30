# ADR-0003: Host-Brokered `host.statusbar` Delegation Without Shared `window` Globals

- **Status**: Accepted
- **Date**: 2026-11-30

## Context

In shared Isolated World renderer environments, exposing a writable or unauthenticated global bridge (`window.statusbarAddons`) allows any script in the same world—regardless of manifest permissions—to register buttons inside the statusbar, enumerate items, or interfere with other callers. Extenra `AddonManifest.v3` already provides a capability-gated status item registry (`ctx.ui.registerStatusItem`) backed by internal service delegation (`host.statusbar`).

## Considered Options

1. **Retain `window.statusbarAddons` with runtime guards** — Maintains backward compatibility for legacy scripts, but leaves an unauthenticated global surface in the shared renderer world.
2. **Remove `window.statusbarAddons` completely and delegate peer items solely via Extenra's internal `host.statusbar` broker (`allowedCallers: []`)** — Enforces manifest capability checks (`permissions.ui.statusItems: true`), per-plugin capacity caps, strict ownership handles, and read-only click geometry without exposing internal DOM elements or `sessionId`.

## Decision Outcome

Chosen option: **Option 2**, because eliminating the unauthenticated global removes an entire class of cross-plugin boundary risks while keeping full native integration for Extenra v3 peer plugins.

## Consequences

- **Positive**: Peer statusbar integration is strictly capability-gated, bounded, and isolated from internal Shadow DOM nodes and Sidecar credentials.
- **Negative / Trade-offs**: Legacy callers relying on `window.statusbarAddons` must migrate to Extenra's `ctx.ui.registerStatusItem(...)` API (documented in the Migration Guide).
