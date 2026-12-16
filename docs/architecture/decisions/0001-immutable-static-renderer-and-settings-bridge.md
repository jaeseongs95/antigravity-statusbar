# ADR-0001: Immutable Static Renderer Bundle and `settingsBridge` Credential Separation

- **Status**: Accepted (partially superseded by [ADR-0004](0004-tokenless-broker-lease-and-secret-free-bridge.md) for secret-free `settingsBridge` metadata and tokenless broker lease authentication, and by [ADR-0005](0005-modular-renderer-bundle-addon-manifest-v4.md) for modular `runtime/renderer/` packaging and `AddonManifest.v4`)
- **Date**: 2026-11-26

## Context

Extenra `trustLevel: "trusted"` plugins require SHA-256 trust pinning of `runtime/statusbar-renderer.js`. Embedding an ephemeral Sidecar port and 256-bit token inside the renderer script on every launch would invalidate the pinned SHA-256 digest on each restart and risk leaking desktop loopback credentials if the script were packed for Remote Web.

## Considered Options

1. **Rewrite `runtime/statusbar-renderer.js` per launch with live credentials** — Simple bootstrap, but breaks SHA-256 trust pinning on every restart and couples static code with live secrets.
2. **Emit a deterministic credential-free static bundle and deliver live loopback metadata via `ctx.settingsBridge`** — Keeps `runtime/statusbar-renderer.js` byte-identical across restarts while publishing per-launch credentials atomically (`0o600`) to `HOST_DATA_DIR/antigravity-statusbar-runtime.json` and scrubbing to `mode: "standby"` on exit.

## Decision Outcome

Chosen option: **Option 2**, because it preserves strict SHA-256 trust pinning, enables unified Desktop and Remote Web packing, and isolates ephemeral Sidecar credentials behind host-managed file permissions.

## Consequences

- **Positive**: `runtime/statusbar-renderer.js` never drifts at runtime; Sidecar restarts rotate ports and tokens transparently without re-approving trust pins.
- **Negative / Trade-offs**: Users must run `trust approve` once after plugin code upgrades, and Desktop operators must avoid passing `--include-settings-snapshots` when building Remote Web bundles.
