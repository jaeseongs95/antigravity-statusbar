# CLI Reference

**English** | [한국어](cli.ko.md) · [Documentation Index](../guide.md)

This reference documents the exact commands, flags, defaults, and exit codes for all CLI scripts shipped in `antigravity-statusbar`. All CLI scripts and the local Sidecar require **Node.js `>= 24.0.0`** and exit with `ERR_UNSUPPORTED_NODE_VERSION` on unsupported runtimes.

## `scripts/install-plugin.mjs`

Installs `antigravity-statusbar` into the Antigravity plugins directory while preserving `data/`, emitting the deterministic modular `runtime/renderer/` bundle, and removing legacy `addon-manifest.v2.json`, `addon-manifest.v3.json`, and `runtime/statusbar-renderer.js` files.

```bash
node scripts/install-plugin.mjs [--target <dir>] [--dry-run]
```

| Flag | Type | Default | Description |
| --- | --- | --- | --- |
| `--target <dir>` | path | `$ANTIGRAVITY_PLUGINS_DIR/antigravity-statusbar` or `~/.gemini/config/plugins/antigravity-statusbar` | Destination directory; rejects values starting with `-` or containing null bytes. |
| `--dry-run` | boolean | `false` | Prints the planned destination and entry list without modifying disk files. |

### Exit codes

| Code | Meaning |
| :---: | --- |
| `0` | Installation or dry-run completed; JSON summary written to `stdout`. |
| `1` | Symlink target detected, invalid `--target`, or filesystem failure; error written to `stderr`. |

## `scripts/build-renderer.mjs`

Generates or verifies the deterministic, credential-free `AddonManifest.v4` modular renderer bundle (`runtime/renderer/`) and synchronizes `addon-manifest.v4.json` `integrity.rendererBundleSha256`.

```bash
node scripts/build-renderer.mjs [--out <dir> | --out-dir <dir>] [--manifest <file>] [--no-sync-manifest] [--check]
```

| Flag | Type | Default | Description |
| --- | --- | --- | --- |
| `--out <dir>` / `--out-dir <dir>` | path | `runtime/renderer` | Output directory path; rejects values starting with `-`, null bytes, unsafe Windows/UNC paths, or symlink/junction ancestors. |
| `--manifest <file>` | path | `addon-manifest.v4.json` | Manifest file to sync or verify `integrity.rendererBundleSha256` against. |
| `--no-sync-manifest` | boolean | `false` | Writes the deterministic renderer bundle without modifying `addon-manifest.v4.json`. |
| `--check` | boolean | `false` | Verifies deterministic output, on-disk file parity, and `addon-manifest.v4.json` Merkle SHA-256 without writing to disk. |

### Exit codes

| Code | Meaning |
| :---: | --- |
| `0` | Bundle built or verified; JSON metadata (`ok`, `check`, `outDir`, `fileCount`, `bytes`, `sha256`, `rendererBundleSha256`, `files`) written to `stdout`. |
| `1` | Invalid flag, non-deterministic output (`ERR_NON_DETERMINISTIC_RENDERER_BUNDLE`), missing bundle directory (`ERR_RENDERER_BUNDLE_MISSING`), out-of-sync disk/manifest drift (`ERR_RENDERER_BUNDLE_OUT_OF_SYNC` / `ERR_MANIFEST_INTEGRITY_DRIFT`), or write failure. |

## `scripts/pack-release.mjs`

Packages the cross-OS deterministic release archive (`antigravity-statusbar-v<version>.tar.gz`) and its SHA-256 checksum manifest (`SHA256SUMS.txt`) for Extenra `v6.1.0+` integrity-verified updates.

```bash
node scripts/pack-release.mjs [--out-dir <dir>] [--check]
```

| Flag | Type | Default | Description |
| --- | --- | --- | --- |
| `--out-dir <dir>` | path | `dist/release` | Output directory; rejects leading `-`, null bytes, UNC/device/drive-relative paths, and symlink or junction ancestors. |
| `--check` | boolean | `false` | Builds and double-checks archive reproducibility in memory and prints metadata without writing files to disk. |

### Exit codes

| Code | Meaning |
| :---: | --- |
| `0` | Archive and checksum manifest created or verified; JSON metadata (`ok`, `check`, `version`, `fileCount`, `archiveName`, `archivePath`, `archiveBytes`, `archiveSha256`, `checksumName`, `checksumPath`, `checksumContent`) written to `stdout`. |
| `1` | Invalid CLI flag, unsafe or symlinked path, manifest version mismatch, invalid archive entry or checksum asset name, or non-deterministic archive failure. |

## `scripts/statusbar-addon.mjs`

Manages persisted custom buttons and runtime button disabled state in `data/settings.json` through the lock-protected settings store.

```bash
node scripts/statusbar-addon.mjs <action> [flags]
```

### Actions

| Action | Aliases | Required Flags | Optional Flags | Behavior |
| --- | --- | --- | --- | --- |
| `list` | *(default if omitted)* | — | `--data-dir` | Lists persisted custom buttons (`addons`) and `disabledRuntimeAddonIds`. |
| `add` | `upsert` | `--id`, `--label`, `--command` | `--description`, `--slot`, `--order`, `--enabled`, `--source`, `--data-dir` | Creates or updates a persisted custom command button. |
| `toggle` | — | `--id`, `--enabled` | `--runtime`, `--data-dir` | Enables or disables a persisted button (or a runtime button when `--runtime` is set). |
| `remove` | `delete` | `--id` | `--data-dir` | Removes a persisted custom button by ID. |

### Flags

| Flag | Type | Default | Constraints |
| --- | --- | --- | --- |
| `--data-dir <dir>` | path | `$ANTIGRAVITY_PLUGIN_DATA_DIR` or `~/.gemini/config/plugins/antigravity-statusbar/data` | Non-empty path without null bytes. |
| `--id <id>` | string | — | Matches `/^[A-Za-z0-9][A-Za-z0-9_-]{0,47}$/`; leading `-`/`_` and prototype keys rejected. |
| `--label <text>` | string | — | 1–24 characters displayed on the button. |
| `--command <cmd>` | string | — | 1–500 characters sent when the button is clicked. |
| `--description <text>` | string | `""` | Up to 120 characters for tooltip and Settings detail. |
| `--slot <side>` | enum | `right` | `left` or `right`. |
| `--order <num>` | number | `100` | Finite number in `-999..999` (ascending display order). |
| `--enabled <bool>` | enum | `true` (`add`) / required (`toggle`) | `true`, `false`, `1`, or `0`. |
| `--source <src>` | enum | `agent` | `agent`, `plugin`, or `user`. |
| `--runtime` | boolean | `false` | Targets `disabledRuntimeAddonIds` in `toggle`. |

### Exit codes

| Code | Meaning |
| :---: | --- |
| `0` | Action succeeded; JSON payload with `"ok": true` written to `stdout`. |
| `1` | Unknown action or flag, validation error, or storage lock failure; error written to `stderr`. |

## npm scripts (`package.json`)

| Script | Command | Purpose |
| --- | --- | --- |
| `npm start` | `node sidecars/statusbar/main.mjs` | Starts the headless local Sidecar directly. |
| `npm run build:renderer` | `node scripts/build-renderer.mjs` | Rebuilds the modular `runtime/renderer/` bundle and syncs `addon-manifest.v4.json` Merkle SHA-256. |
| `npm run pack:release` | `node scripts/pack-release.mjs` | Builds the deterministic release `.tar.gz` archive and `SHA256SUMS.txt`. |
| `npm run install-plugin` | `node scripts/install-plugin.mjs` | Installs the plugin into the default plugins directory. |
| `npm test` | `node --test ...` | Runs static, unit, integration, security, and browser E2E suites. |
