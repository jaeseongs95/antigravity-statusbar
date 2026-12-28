# Antigravity Statusbar

**English** | [한국어](README.ko.md)

> Real-time context usage, prompt cache hit rate, localized 5-hour and weekly quota, subagent protection, 4-tier soft context limits, and silent one-click `/compact` for Antigravity Desktop and Remote Web.

[![CI](https://img.shields.io/github/actions/workflow/status/jaeseongs95/antigravity-statusbar/ci.yml?branch=main&style=flat-square)](https://github.com/jaeseongs95/antigravity-statusbar/actions)
[![Release](https://img.shields.io/github/v/release/jaeseongs95/antigravity-statusbar?style=flat-square)](https://github.com/jaeseongs95/antigravity-statusbar/releases)
[![License](https://img.shields.io/github/license/jaeseongs95/antigravity-statusbar?style=flat-square)](LICENSE)

```mermaid
flowchart LR
  UI["Inline Statusbar\n(Desktop & Remote Web)"] -->|"ctx.net.fetch +\nctx.settingsBridge"| Host["Extenra Host Broker"]
  Host -->|"Loopback POST /api/*\nHost Lease Auth"| Sidecar["Headless Local Sidecar"]
  Sidecar --> LS["Antigravity\nLanguage Server"]
  Sidecar --> Store["Atomic JSON\nSettings Store"]
```

## Features

- **Real-Time Context & Cache Metrics**: Displays live token usage, effective limit, percentage, and prompt cache hit ratio per session with strict cross-session isolation.
- **Localized 5-Hour & Weekly Quota**: Shows remaining 5-hour quota with local `HH:mm` reset time and weekly quota tooltips, refreshing automatically on reset expiry, focus, or click.
- **4-Tier Soft Context Limits (`32K`–`980K`)**: Resolves limits in priority order (`Session > Model > Global Default > Host Default`) without mutating global host engine flags.
- **Subagent-Safe Auto-Compaction & Silent `/compact`**: Excludes subagent sessions from auto-compaction, defers parent auto-compaction while child subagents run, supports `resume` and `defer` running-turn modes, and sends pure `/compact` without extra chat reply turns.
- **3-Tier Extenra `AddonManifest.v4` UI & Built-in Update Status**: Ships as a modular CommonJS + frozen JSON bundle (`runtime/renderer/`) with Merkle SHA-256 verification, native Settings (with host header `[ 한국어 | EN ]` language switch), Shadow DOM Context Details popover, Global Limits modal, Extenra `ctx.updates` update checks & host-approval guidance, and peer plugin status items via `host.statusbar`.

## Prerequisites

- **OS**: Windows, macOS, or Linux
- **Runtime**: Node.js `>= 24.0.0`
- **Host**: [Extenra](https://github.com/jaeseongs95/extenra) `>= 6.1.0` installed on Antigravity Desktop

## Installation

```bash
git clone https://github.com/jaeseongs95/antigravity-statusbar.git
cd antigravity-statusbar
npm run install-plugin
```

Expected output:

```json
{
  "installed": true,
  "dryRun": false,
  "destDir": "~/.gemini/config/plugins/antigravity-statusbar"
}
```

## Quickstart

1. Register the installed manifest and approve its SHA-256 trust pin from your Extenra directory:

   ```bash
   node bin/addon-host.js --register ~/.gemini/config/plugins/antigravity-statusbar/addon-manifest.v4.json
   node bin/addon-host.js trust approve antigravity-statusbar
   ```

2. Restart Antigravity Desktop and enable **Antigravity Statusbar** in Plugins Manager. The inline statusbar appears beneath the chat input box showing live context usage, cache hit rate, quota, and `[ compact ]`.

3. *(Optional)* Add a custom command button from the CLI:

   ```bash
   node ~/.gemini/config/plugins/antigravity-statusbar/scripts/statusbar-addon.mjs add \
     --id plan --label plan --command "/plan" --description "Start planning mode"
   ```

For Remote Web usage and full setup verification, see [Getting Started](docs/tutorials/getting-started.md) and [Installation Guide](docs/guides/installation.md).

## Configuration

| Option / Env Var | Required | Default | Description |
| --- | :---: | --- | --- |
| `ANTIGRAVITY_PLUGIN_DATA_DIR` | No | `~/.gemini/config/plugins/antigravity-statusbar/data` | Directory storing `settings.json` |
| `ANTIGRAVITY_ADDON_HOST_DATA_DIR` | No | `~/.gemini/antigravity` | Host data directory for `settingsBridge` runtime metadata |
| `STATUSBAR_SIDECAR_PORT` | No | Host-allocated lease (fallback `18910`) | Explicit loopback port override (`1024`–`65535`, or `0` for OS-assigned ephemeral); unset binds Extenra `v6.1.0+` host-allocated lease |

See [Configuration Reference](docs/reference/configuration.md) for all environment variables, `settings.json` fields, and limits.

## Security Model

- **Zero Host Binary Patching**: Runs strictly as an official Antigravity native plugin and local headless Sidecar without modifying host binaries or global engine flags.
- **Merkle SHA-256 Trust Pinning & Zero-Secret Bridge**: The installed modular `runtime/renderer/` bundle is deterministic, credential-free, and sealed by `integrity.rendererBundleSha256` (`extenra-renderer-bundle-v1`). Per-launch loopback discovery metadata (`baseUrl` and non-secret `instanceId`) is published atomically (`0o600`) to `settingsBridge` with `rejectSecrets: true` and reset to `standby` on exit.
- **Strict Host-Brokered Boundaries**: All Sidecar API calls bind exclusively to `127.0.0.1`, require `POST` with exact loopback `Host` validation, enforce fail-closed host-owned lease authentication (`403 FORBIDDEN_LEASE`) for Extenra brokered calls (and 256-bit token auth for standalone local calls), and route through Extenra's `ctx.net.fetch` broker. Peer plugins integrate exclusively via `ctx.ui.registerStatusItem(...)`.

See [Architecture & Trust Boundaries](docs/architecture/overview.md) for full details, and [SECURITY.md](SECURITY.md) for vulnerability reporting and supported versions.

## Documentation

| Document | Description |
| --- | --- |
| [Documentation Index](docs/guide.md) | Full map of tutorials, guides, reference, and architecture docs |
| [Getting Started](docs/tutorials/getting-started.md) | Step-by-step tutorial from installation to first verified render |
| [Installation Guide](docs/guides/installation.md) | Desktop installation, upgrades, trust pinning, and Remote Web pairing |
| [Operations Guide](docs/guides/operations.md) | Custom buttons, backup/restore, and troubleshooting |
| [Migration Guide](docs/guides/migration.md) | Upgrading from legacy v2 setups or `window.statusbarAddons` |
| [CLI Reference](docs/reference/cli.md) | Commands, flags, and exit behavior for installer, builder, and add-on CLI |
| [Configuration Reference](docs/reference/configuration.md) | Environment variables, `settings.json` schema, and limit boundaries |
| [API Reference](docs/reference/api.md) | Local Sidecar endpoints, `host.statusbar` contract, and error codes |
| [Architecture & Trust Boundaries](docs/architecture/overview.md) | Component boundaries, data flow, and security architecture |
| [Security Policy](SECURITY.md) | Supported versions and private vulnerability reporting |
| [Releases](https://github.com/jaeseongs95/antigravity-statusbar/releases) | Version history and upgrade notes |

## Development

Runtime, renderer bundle building, plugin installation, and release packaging have **zero external npm dependencies** (`"dependencies": {}`) and work directly on Node.js `>= 24.0.0` without running `npm ci`:

```bash
git clone https://github.com/jaeseongs95/antigravity-statusbar.git
cd antigravity-statusbar
npm run build:renderer
node scripts/install-plugin.mjs --dry-run
node scripts/pack-release.mjs --check
```

Running the automated test suite (`npm test`) uses `@jaeseongs95/veridger-test-adapter` from a private scoped npm registry configured via `~/.npmrc`:

```bash
npm ci --ignore-scripts
npm test
```

## License

Licensed under the MIT License. See [LICENSE](LICENSE).
