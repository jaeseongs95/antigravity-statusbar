# ADR-0004: Tokenless Host-Brokered Port Leases and Secret-Free `settingsBridge`

- **Status**: Accepted (partially supersedes credential storage in [ADR-0001](0001-immutable-static-renderer-and-settings-bridge.md))
- **Date**: 2026-12-09

## Context

[ADR-0001](0001-immutable-static-renderer-and-settings-bridge.md) separated the immutable renderer bundle (`runtime/statusbar-renderer.js`) from ephemeral runtime metadata by publishing per-launch credentials into `HOST_DATA_DIR/antigravity-statusbar-runtime.json`. While this preserved SHA-256 trust pinning, storing bearer tokens inside a settings bridge file still required careful file-level secret handling and prevented enabling `settingsBridge.rejectSecrets: true`. Extenra `v5.0.0+` introduced host-owned loopback port leases (`ctx.net.resolvePort` / `ctx.net.allocatePort`) and host-brokered `ctx.net.fetch`, enabling authenticated loopback communication without exposing shared secrets to the renderer or bridge file.

## Considered Options

1. **Keep per-launch bearer tokens in `settingsBridge`** — Works on older hosts, but prevents enabling `rejectSecrets: true` and keeps bearer secrets in a renderer-readable bridge file.
2. **Adopt tokenless host-brokered port leases with secret-free `settingsBridge`** — Enable `settingsBridge.rejectSecrets: true` (publishing only `mode`, loopback `baseUrl`, `instanceId`, and `updatedAt`), route all renderer Sidecar traffic through `ctx.net.fetch` in `broker` mode, and verify host-owned lease headers (`403 FORBIDDEN_LEASE`) in the Sidecar while keeping 256-bit constant-time token authentication for standalone local callers.

## Decision Outcome

Chosen option: **Option 2**, because it removes bearer tokens from both `runtime/statusbar-renderer.js` and `antigravity-statusbar-runtime.json`, enforces fail-closed host-brokered authentication on Desktop and Remote Web, and allows automatic host-driven port rotation recovery without secret redistribution.

## Consequences

- **Positive**: Zero credentials exist in the static bundle or `settingsBridge` file (`rejectSecrets: true`); Desktop and Remote Web share the same tokenless `broker` transport path; port collisions recover cleanly via host-managed lease rotation.
- **Negative / Trade-offs**: Requires Extenra `>= 5.0.0` (`compatibility.minHostVersion: "5.0.0"`); standalone headless/CLI callers outside Extenra must still supply `ANTIGRAVITY_SIDECAR_UI_TOKEN` via `x-statusbar-token`.
