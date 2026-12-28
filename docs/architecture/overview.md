# Architecture and Trust Boundaries

**English** | [한국어](overview.ko.md) · [Documentation Index](../guide.md)

## Context

`antigravity-statusbar` delivers real-time session telemetry, soft context limits, and one-click compaction inside Antigravity Desktop and Remote Web without patching host binaries or mutating global host engine flags. It follows a Ports and Adapters (Hexagonal) architecture paired with Extenra's `AddonManifest.v4` modular API-First runtime.

## Component Overview

```mermaid
flowchart TB
  subgraph Renderer["Extenra Isolated Renderer (Shadow DOM)"]
    Bar["Tier-3 Inline Statusbar Canvas"]
    Overlays["Tier-1/2 Settings, Popover & Modal"]
    Broker["host.statusbar Private Broker"]
  end

  subgraph Host["Extenra Host (Desktop / Remote Web Bridge)"]
    Net["ctx.net.fetch (localLoopback)"]
    SB["ctx.settingsBridge"]
    Upd["ctx.updates (Desktop Updates)"]
    SIR["Internal Status Item Registry"]
  end

  subgraph Sidecar["Headless Local Sidecar (127.0.0.1)"]
    HTTP["Authenticated POST /api/* Server"]
    Core["Vendor-Neutral Core Service & Policy"]
    LS["Language Server Connect RPC Adapter"]
    Store["Atomic Lock-Guarded Settings Store"]
  end

  Bar --> Net
  Overlays --> Net
  Overlays --> Upd
  Bar --> SB
  SIR --> Broker
  Net --> HTTP
  HTTP --> Core
  Core --> LS
  Core --> Store
  HTTP --> SB
```

### Layer separation

- **Vendor-neutral core (`src/core/`)**: Pure JavaScript domain models, 4-tier context policy, auto-compaction state machine, domain error codes, and port contracts. It performs no filesystem I/O, reads no environment variables, and holds no vendor-specific identifiers.
- **Storage adapter (`src/adapters/storage/`)**: Persists `settings.json` with zero-dependency Node.js built-in cross-process atomic directory locking and atomic temp-file writes (`fs-atomic-lock.mjs`, `0o600`, `fsync: true`), file-stat read caching with clone isolation, and automatic recovery from malformed files.
- **Antigravity and Extenra adapters (`src/adapters/antigravity/`)**: Implements Language Server Connect RPC transport (HTTP Keep-Alive pooling and linear-time stream framing), telemetry mapping (linear-time subagent parent indexing and short-TTL idle caching), compaction dispatch, the headless local HTTP Sidecar, and the modular `AddonManifest.v4` renderer (`runtime/renderer/`).

### 3-Tier API-First UI

- **Tier 1 (Host-managed pages & actions)**: Registers a unified Settings page (delegating language switching to Extenra's header `[ 한국어 | EN ]` toggle, exposing `ctx.updates` status, check, and apply controls on Desktop, offering a one-click `ctx.ui.openHostBridgeDialog()` action on Remote Web, destructive custom-button removal confirmation via `ctx.ui.confirm()`, and JSON settings backup/restore via `ctx.files.exportText()` / `importText()`), global commands (`open-settings`, `open-global-limits`, `refresh-quota`, `compact-now`, `check-updates`, `copy-summary`, plus `open-host-bridge` on Remote Web), and host toast notifications with quick actions (`ctx.ui.showToast({ action })`) sanitized via `ctx.security.redactText()`.
- **Tier 2 (Host-hosted overlays & modals)**: Renders the Context Details / Settings popover (including one-click status summary copy via `ctx.clipboard.writeText()`) and Global Context Limits modal inside Extenra-hosted overlay surfaces with ID-based in-place DOM updates so focused inputs never reset during live telemetry polls.
- **Tier 3 (Inline canvas)**: Mounts an exclusive Shadow DOM statusbar beneath the chat input box styled strictly through Extenra's `--ag-*` semantic theme tokens, coordinating early-boot attachment via `ctx.lifecycle.whenDomReady()`, watching DOM lifecycle changes through host-managed `ctx.dom.observeMutations()` (with IME composition deferral and editable/host-owned filtering), and excluding host-ignored regions via `ctx.dom.isElementInsideIgnored()`.

## Trust Boundaries

- **Host-to-renderer boundary**: The modular `runtime/renderer/` bundle (CommonJS modules + frozen JSON descriptors) is built deterministically without embedded credentials and verified via domain-separated Merkle SHA-256 (`integrity.rendererBundleSha256`) and `trust-policy.json` `schemaVersion: 2` trust pinning before loading. Secret-free loopback discovery metadata (`baseUrl` and non-secret `instanceId`) lives exclusively in `ctx.settingsBridge` (`rejectSecrets: true`, atomic `0o600` file on Desktop; Host Bridge on Remote Web) and reverts to `standby` on Sidecar shutdown.
- **Renderer-to-peer boundary**: The statusbar runs inside an exclusive Shadow DOM slot, exposes no shared `window` API globals, requires genuine user interaction on all interactive controls, and accepts peer status items exclusively through Extenra's host-internal `host.statusbar` broker (`allowedCallers: []`, `visibility: 'host-only'`) with bounded capacities and read-only click geometry.
- **Renderer-to-Sidecar boundary**: Loopback port allocation is owned strictly by the Extenra host (`>= 6.1.0`). The renderer discovers the authoritative loopback origin via `ctx.net.resolvePort('antigravity-sidecar')` across Desktop and Remote Web, routes all Sidecar requests through `ctx.net.fetch` in tokenless broker mode (failing closed with `ERR_BROKER_NET_FETCH_REQUIRED` / `ERR_NET_UNAVAILABLE` when unavailable), and self-heals port collisions on Desktop via bounded `ctx.net.allocatePort('antigravity-sidecar', { forceRotate: true })` recovery. The Sidecar binds to the host-allocated lease port on `127.0.0.1` (re-binding cleanly when the host rotates leases), enforces exact bound-port `Host` and `Origin` checks, rejects non-`POST` `/api/*` requests, enforces fail-closed host-injected lease verification (`403 FORBIDDEN_LEASE`) for brokered requests (and 256-bit constant-time token auth for standalone local calls), and caps JSON payloads at `16 KB`.
- **Filesystem confinement boundary**: Runtime publication, settings storage, plugin installation, and release packaging (`scripts/pack-release.mjs`) reject symbolic links, NTFS junctions across ancestor directories, path traversal, UNC/device/drive-relative paths, reserved host filenames, and null bytes before reading or writing.

## Design Trade-offs

- **Deterministic modular bundle + secret-free `settingsBridge` and host-brokered leases over dynamic script rewriting**: Separating immutable modular renderer code (`runtime/renderer/`) from runtime loopback discovery metadata (`rejectSecrets: true`) and delegating loopback authentication to Extenra's host-owned port lease broker enables strict Merkle SHA-256 trust pinning across restarts with zero bearer tokens in the renderer or bridge file, at the cost of a one-time human trust approval after upgrades and requiring Extenra `>= 6.1.0`. See [ADR-0001](decisions/0001-immutable-static-renderer-and-settings-bridge.md), [ADR-0004](decisions/0004-tokenless-broker-lease-and-secret-free-bridge.md), [ADR-0005](decisions/0005-modular-renderer-bundle-addon-manifest-v4.md), and [ADR-0006](decisions/0006-extenra-v610-interface-contracts-and-analyzer-policy.md).
- **Pure silent `/compact` over customizable summary prompts**: Enforcing pure `/compact` eliminates extra uncached assistant reply turns at the cost of retiring custom trailing compaction text. See [ADR-0002](decisions/0002-pure-silent-compact-without-trailing-prompt.md).
- **Host-internal `host.statusbar` broker over shared window globals**: Requiring peer plugins to use Extenra's `ctx.ui.registerStatusItem` enforces capability-gated isolation across shared renderer worlds while dropping support for legacy unauthenticated globals. See [ADR-0003](decisions/0003-host-brokered-status-items-without-world-globals.md).
