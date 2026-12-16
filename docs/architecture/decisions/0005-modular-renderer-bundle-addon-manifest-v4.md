# ADR-0005: Modular Multi-File Renderer Bundle (`runtime/renderer/`) and `AddonManifest.v4`

- **Status**: Accepted (supersedes the single-file `runtime/statusbar-renderer.js` packaging layout of [ADR-0001](0001-immutable-static-renderer-and-settings-bridge.md) while preserving immutable credential-free packaging and `settingsBridge` separation)
- **Date**: 2026-12-15

## Context

Extenra `6.0.0` introduces `AddonManifest.v4` (`schemaVersion: 4`, `apiVersion: 3`) as a clean-break replacement for single-file `AddonManifest.v3` (`entry.rendererScript`) manifests. Under Extenra `6.0.0`:

- Legacy `schemaVersion: 1`/`2`/`3` manifests and `entry.rendererScript` are rejected fail-closed by the host and CLI.
- Renderer code is delivered as a multi-file CommonJS + frozen JSON module directory (`entry.rendererBundle = { rootDir, entryFile, format: "cjs" }`) whose contents are sealed by a domain-separated Merkle SHA-256 digest (`integrity.rendererBundleSha256`, domain `extenra-renderer-bundle-v1`).
- The host executes the module graph inside an isolated staged module loader (`runStagedModuleBundle`) on both Desktop (Electron World 998) and Remote Web surfaces, and verifies the bundle digest in `trust-policy.json` `schemaVersion: 2`.
- Single-file source string compaction with an artificial local byte ceiling no longer reflects host constraints (Extenra enforces per-file and total bundle caps at multi-megabyte scale) and hindered modular debugging, static AST verification, and SOLID module boundaries.

## Considered Options

1. **Keep a single-file wrapper `runtime/renderer/index.js` containing the concatenated IIFE** — Minimally satisfies `rendererBundle`, but discards modular CommonJS separation, blurs per-module ownership in stack traces and AST analysis, and prevents frozen JSON config/enum modules.
2. **Emit a deterministic 12-file modular CommonJS + frozen JSON bundle under `runtime/renderer/` and migrate exclusively to `addon-manifest.v4.json`** — Maps each existing SOLID renderer module (`index.js`, `ports.js`, `addon-host-adapter.js`, `i18n.js`, `api-client.js`, `addon-bridge.js`, `bar-view.js`, `surface-views.js`, `bar-controller.js`, `bootstrap.js`, `config.json`, `enums.json`) to its own deterministic file, automatically synchronizes `integrity.rendererBundleSha256` during `npm run build:renderer`, and validates bundle parity in `--check` and `scripts/pack-release.mjs`.

## Decision Outcome

Chosen option: **Option 2**, because it aligns 1:1 with Extenra `6.0.0`'s modular renderer architecture, preserves deterministic credential-free builds across OSes, simplifies per-module AST safety verification, and keeps `addon-manifest.v4.json` fail-closed against drift or tampering.

## Consequences

- **Positive**:
  - Each SOLID renderer layer is emitted as a discrete, readable CommonJS or JSON module under `runtime/renderer/` with deterministic LF output and exact Merkle SHA-256 verification.
  - `scripts/build-renderer.mjs` automatically updates `addon-manifest.v4.json` `integrity.rendererBundleSha256` on build and fails closed on file or digest drift during `--check`.
  - `scripts/install-plugin.mjs` cleans up obsolete `addon-manifest.v2.json`, `addon-manifest.v3.json`, and `runtime/statusbar-renderer.js` artifacts on upgrade.
  - Arbitrary single-file byte-cap assertions are replaced with Extenra v6.0.0-aligned modular file-count, per-file, and total bundle budget checks.
- **Negative / Trade-offs**:
  - Requires Extenra `>= 6.0.0` (`compatibility.minHostVersion: "6.0.0"`); Extenra `5.x` and earlier are no longer supported.
  - Upgrading from `5.x` requires registering `addon-manifest.v4.json` and completing a one-time `extenra trust approve antigravity-statusbar` approval for `trust-policy.json` `schemaVersion: 2`.
