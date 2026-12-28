# Installation and Upgrade Guide

**English** | [한국어](installation.ko.md) · [Documentation Index](../guide.md)

This guide shows how to install or upgrade `antigravity-statusbar` on Antigravity Desktop and pair it with Remote Web through Extenra.

## Prerequisites

- Node.js `>= 24.0.0`
- [Extenra](https://github.com/jaeseongs95/extenra) `>= 6.1.0` installed on Antigravity Desktop
- Write access to your Antigravity plugins directory (default `~/.gemini/config/plugins`)

## Desktop installation or upgrade

1. Clone the repository (no external runtime `npm` dependencies are required):

   ```bash
   git clone https://github.com/jaeseongs95/antigravity-statusbar.git
   cd antigravity-statusbar
   ```

   If upgrading an existing clone, fetch and check out the target release tag before running the installer.

2. *(Optional)* Preview the installation plan without modifying disk files:

   ```bash
   node scripts/install-plugin.mjs --dry-run
   ```

3. Install the plugin into `~/.gemini/config/plugins/antigravity-statusbar`:

   ```bash
   npm run install-plugin
   ```

   The installer preserves existing `data/settings.json` and emits a deterministic, credential-free modular bundle under `runtime/renderer/` (cleaning up any legacy `addon-manifest.v2.json`, `addon-manifest.v3.json`, or `runtime/statusbar-renderer.js`). For custom destination paths, see [CLI Reference](../reference/cli.md).

4. Register the manifest and approve the Merkle SHA-256 trust pin from your Extenra directory:

   ```bash
   node bin/addon-host.js --register ~/.gemini/config/plugins/antigravity-statusbar/addon-manifest.v4.json
   node bin/addon-host.js trust approve antigravity-statusbar
   ```

5. Restart Antigravity Desktop and ensure **Antigravity Statusbar** is enabled in **Plugins Manager**.

## Built-in updates on Desktop (Extenra `v6.1.0+`)

Once installed on Extenra `v6.1.0+`, you can check for official checksum-verified GitHub Releases (`antigravity-statusbar-v<version>.tar.gz` + `SHA256SUMS.txt`) from **Settings → Statusbar → Updates** or via the `check-updates` command. Because `antigravity-statusbar` is a `trusted` addon, Extenra requires explicit host approval to apply updates: approve and install updates from **Desktop Settings → Addon Manager**, then run `node bin/addon-host.js trust approve antigravity-statusbar` when the renderer bundle hash changes and reload Antigravity Desktop.

## Remote Web pairing (optional)

`antigravity-statusbar` uses Extenra's centralized Remote Host Bridge on Remote Web without plugin-owned URL or token forms.

1. Rebuild the Extenra Remote Web bundle without settings snapshots:

   ```bash
   node bin/addon-host.js --build-remote --out-dir ~/.gemini/antigravity/remote-dist
   ```

   Do not pass `--include-settings-snapshots`, because the Desktop `settingsBridge` file contains per-launch local loopback runtime metadata.

2. In Antigravity Desktop, open **Settings → Addon Manager** and enable **Remote Host Bridge**.
3. Open Antigravity Remote Web, navigate to **Addons → Host Bridge**, and complete the one-time pairing flow.

## Verification

1. Confirm the deterministic renderer bundle matches the repository build:

   ```bash
   node scripts/build-renderer.mjs --check
   ```

2. Confirm Extenra validates and activates the installed plugin:

   ```bash
   node bin/addon-host.js --validate ~/.gemini/config/plugins/antigravity-statusbar/addon-manifest.v4.json
   node bin/addon-host.js --status
   ```

   Both commands must exit with code `0` and report `"ok": true` and `"pluginId": "antigravity-statusbar"` in `activeAddons`.

## Troubleshooting

| Symptom / Error | Cause | Resolution |
| --- | --- | --- |
| Sidecar or CLI exits with `ERR_UNSUPPORTED_NODE_VERSION` | Node.js version is below the minimum requirement (`>= 24.0.0`). | Upgrade Node.js to `24.0.0` LTS or later and re-run `npm run install-plugin`. |
| Plugin does not load after an upgrade | The static renderer SHA-256 hash changed and awaits trust approval. | Run `node bin/addon-host.js trust approve antigravity-statusbar` and reload Antigravity. |
| `Refusing to install over symlink destination` | Target plugin or `data/` directory is a symbolic link. | Replace the symbolic link with a real directory before installing. |
| Remote Web shows `Host Bridge Disconnected` | Remote Host Bridge is offline or unpaired. | Enable **Remote Host Bridge** in Desktop Settings and pair under **Addons → Host Bridge**. |
