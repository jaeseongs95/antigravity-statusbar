# Configuration Reference

**English** | [한국어](configuration.ko.md) · [Documentation Index](../guide.md)

This document is the single source of truth for environment variables, `settings.json` schema, limit constraints, and `addon-manifest.v4.json` configuration in `antigravity-statusbar`.

## Environment variables

| Variable | Default | Constraints | Description |
| --- | --- | --- | --- |
| `ANTIGRAVITY_PLUGIN_DATA_DIR` | `~/.gemini/config/plugins/antigravity-statusbar/data` | Non-empty path without null bytes | Directory storing `settings.json` and its lock files. |
| `ANTIGRAVITY_ADDON_HOST_DATA_DIR` | `~/.gemini/antigravity` | Non-symlink directory | Host data directory where `settingsBridge` publishes `antigravity-statusbar-runtime.json` and Extenra `v6.1.0+` writes host-owned port leases (`port-leases/antigravity-statusbar.json`). |
| `ANTIGRAVITY_PLUGINS_DIR` | `~/.gemini/config/plugins` | Non-symlink directory | Base plugins root used by `scripts/install-plugin.mjs` when `--target` is omitted. |
| `ANTIGRAVITY_SIDECAR_UI_TOKEN` | Ephemeral 64-char random hex | Minimum `16` chars if set | Optional Sidecar API bearer token; unset generates a per-process 256-bit token. |
| `STATUSBAR_SIDECAR_PORT` | Host-allocated lease (fallback `18910`) | Integer `1024`–`65535` or `'0'` | Explicit loopback port override on `127.0.0.1`. When unset, the Sidecar binds the Extenra `v6.1.0+` host-allocated lease port for `antigravity-sidecar` (re-binding automatically if the host rotates the lease, and falling back to `18910` / `'0'` when no lease is present yet). |
| `STATUSBAR_LEASE_SYNC_INTERVAL_MS` | `1000` | Integer `>= 200` | Interval in milliseconds for checking host-owned port lease updates when `STATUSBAR_SIDECAR_PORT` is unset. |
| `STATUSBAR_SWEEP_INTERVAL_MS` | `5000` | Integer `>= 1000` | Interval in milliseconds for the background auto-compaction sweep loop across active sessions. |
| `ANTIGRAVITY_LS_ADDRESS` | Auto-discovered | Loopback only | Explicit Antigravity Language Server address. |
| `ANTIGRAVITY_CSRF_TOKEN` | Auto-discovered | Non-empty string | CSRF token for Language Server Connect RPC calls (alias: `ANTIGRAVITY_LS_CSRF_TOKEN`). |
| `ANTIGRAVITY_AGENTAPI_EXE` | Auto-discovered | Local non-UNC executable path | Optional explicit path to the `agentapi` binary used for fallback dispatch. |
| `STATUSBAR_ENABLE_STATIC_UI` | `0` (disabled) | `'1'` enables | Enables static web UI asset serving on the Sidecar (disabled by default in headless production mode). |
| `STATUSBAR_FRAME_ANCESTORS` | `'self' vscode-webview: vscode-file: file: http://127.0.0.1:* http://localhost:*` | CSP `frame-ancestors` directive | Override for the `frame-ancestors` Content Security Policy directive when static UI is enabled. |
| `STATUSBAR_DISABLE_ADDON_PUBLISH` | `0` (enabled) | `'1'` disables | Skips publishing runtime loopback metadata to `settingsBridge`. |

## `settings.json` schema

Stored atomically (`0o600`, `fsync: true`) at `<ANTIGRAVITY_PLUGIN_DATA_DIR>/settings.json`.

| Key | Type | Default | Constraints | Description |
| --- | --- | --- | --- | --- |
| `locale` | `'en' \| 'ko'` | `'en'` | Supported locales only | Persisted UI language preference (overridden on Desktop by Extenra host locale when available). |
| `autoCompact` | `boolean` | `true` | — | Enables automatic `/compact` when a session reaches its effective soft context limit. |
| `autoCompactWhileRunning` | `'resume' \| 'defer'` | `'resume'` | `'resume'` or `'defer'` | Controls auto-compaction during an active `RUNNING` turn. |
| `compactPrompt` | `string` | `""` | Always normalized to `""` | Legacy field retained for backward-compatible parsing; pure `/compact` never appends trailing text. |
| `defaultCustomLimit` | `number \| null` | `null` | Integer `32000`–`980000` or `null` | All-models global soft context limit in tokens. |
| `modelLimits` | `Array<[string, { limit: number, updatedAt: number }]>` | `[]` | Max `64` entries; key 1–128 chars; `limit` `32000`–`980000` | Per-model global soft context limits stored as `[modelKey, entry]` tuples on disk (projected to `{ model, limit }` in HTTP API responses). |
| `sessions` | `Array<[string, { limit: number, updatedAt: number }]>` | `[]` | Max `200` LRU entries; `limit` `32000`–`980000` | Per-session soft context overrides stored as `[sessionId, entry]` tuples on disk (projected to `{ sessionId, limit }` in HTTP API responses). |
| `customButtons` | `Array<AddonDescriptor>` | `[]` | Max `20` entries | Persisted custom command buttons managed via `scripts/statusbar-addon.mjs` or Settings. |
| `disabledRuntimeAddonIds` | `string[]` | `[]` | Valid add-on IDs | List of disabled runtime add-on identifiers. |

Internal serialization metadata keys persisted on disk for schema versioning and concurrent field-level merge ordering (not returned as user-editable settings fields): `version` (`number`, schema version), `localeUpdatedAt` (`number`), `defaultCustomLimitUpdatedAt` (`number`), and `customButtonsUpdatedAt` (`number`).

## Policy constants & preset limits

| Constant | Value | Description |
| --- | --- | --- |
| `MIN_CUSTOM_LIMIT` | `32,000` | Minimum allowed soft context limit (tokens). |
| `MAX_CUSTOM_LIMIT` | `980,000` | Maximum allowed soft context limit (tokens). |
| `PRESET_LIMITS` | `32K, 64K, 128K, 200K, 256K, 384K, 512K, 980K` | Quick-pick preset limits shown in Context Details and Global Limits UI. |
| `MAX_SESSION_OVERRIDES` | `200` | LRU cap on stored per-session limits. |
| `MAX_MODEL_LIMITS` | `64` | Maximum stored per-model global limits. |
| `MAX_CUSTOM_BUTTONS` | `20` | Maximum persisted custom buttons. |

## `addon-manifest.v4.json` declarations

| Field | Value | Purpose |
| --- | --- | --- |
| `schemaVersion` / `apiVersion` | `4` / `3` | Extenra `AddonManifest.v4` modular API-First contract. |
| `trustLevel` | `"trusted"` | Requires human Merkle SHA-256 trust pin approval of `runtime/renderer/` (`trust-policy.json` `schemaVersion: 2`). |
| `entry.rendererBundle` | `{ "rootDir": "runtime/renderer", "entryFile": "index.js", "format": "cjs" }` | Multi-file CommonJS + frozen JSON renderer module bundle. |
| `integrity.rendererBundleSha256` | 64-char hex Merkle digest | Domain-separated (`extenra-renderer-bundle-v1`) Merkle SHA-256 synchronized by `npm run build:renderer`. |
| `compatibility.surfaces` | `["desktop", "remote-web"]` | Runs on both Antigravity Desktop and Remote Web. |
| `compatibility.minHostVersion` | `"6.1.0"` | Minimum required Extenra version. |
| `permissions.services.provide` | `[{ "name": "host.statusbar", "allowedCallers": [] }]` | Provides `host.statusbar` strictly to Extenra's internal status item registry. |
| `permissions.net.localLoopback` | `["antigravity-sidecar"]` | Grants host-brokered `ctx.net.fetch` loopback access and host-owned `ctx.net.resolvePort` lease discovery. |
| `settingsBridge` | `{ "fileName": "antigravity-statusbar-runtime.json", "maxBytes": 16384, "rejectSecrets": true }` | Host-managed secret-free file bridge delivering active loopback URL and non-secret `instanceId` on Desktop. |
| `update` | `{ "github": "jaeseongs95/antigravity-statusbar", "checksumAsset": "SHA256SUMS.txt", "channel": "stable" }` | Extenra `v6.1.0+` GitHub release update metadata verified against `SHA256SUMS.txt`. |
| `uiSlots[0]` | `slot: "status-bar", exclusive: true, shadow: true` | Isolated Shadow DOM inline statusbar slot. |
