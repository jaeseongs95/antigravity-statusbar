# Migration Guide

**English** | [한국어](migration.ko.md) · [Documentation Index](../guide.md)

This guide explains how to upgrade to `v6.1.0` (Extenra `v6.1.0` interface contracts, `AnalyzerPolicyV1`, and `AddonManifest.v4` modular renderer bundle), migrate peer plugins off the removed `window.statusbarAddons` global, and upgrade legacy pre-v3 or v2/v3 installations.

## Prerequisites

- Node.js `>= 24.0.0`
- [Extenra](https://github.com/jaeseongs95/extenra) `>= 6.1.0`
- `antigravity-statusbar` `>= 6.1.0` (peer `window.statusbarAddons` was removed in `v3.5.2`)

## Upgrade from `v6.0.x` to `v6.1.0`

`v6.1.0` aligns with **Extenra `>= 6.1.0`** (`AnalyzerPolicyV1` cross-module verification with zero diagnostics, closed Shadow DOM overlay isolation, host-owned DOM-marker decoupling, and a deterministic 13-file `runtime/renderer/` bundle adding `runtime/renderer/package.json` explicit CommonJS declaration for native Node `require()` compatibility):

1. Upgrade your desktop Extenra host to `v6.1.0` or later (`node bin/addon-host.js --upgrade`).
2. Install `antigravity-statusbar` `v6.1.0` with `npm run install-plugin` (preserves `data/settings.json`).
3. Approve the updated Merkle SHA-256 trust pin once:

   ```bash
   node bin/addon-host.js trust approve antigravity-statusbar
   ```

4. Restart Antigravity Desktop and, if using Remote Web, rebuild the Remote Web bundle (`node bin/addon-host.js --build-remote --out-dir ~/.gemini/antigravity/remote-dist`).

## Upgrade from `v5.x` to `v6.0.0`

`v6.0.0` aligns with **Extenra `>= 6.0.0`**, adopting the modular `AddonManifest.v4` contract (`schemaVersion: 4`, `apiVersion: 3`, `entry.rendererBundle = { rootDir: "runtime/renderer", entryFile: "index.js", format: "cjs" }`, and Merkle SHA-256 `integrity.rendererBundleSha256`) and replacing single-file `runtime/statusbar-renderer.js` packaging:

1. Verify your Node.js runtime is `24.0.0` or newer (`node -v`).
2. Upgrade your desktop Extenra host to `v6.0.0` or later (`node bin/addon-host.js --upgrade`). Extenra `v6.0.0` enforces `AddonManifest.v4` exclusively and upgrades `trust-policy.json` to `schemaVersion: 2`.
3. Install `antigravity-statusbar` `v6.0.0` with `npm run install-plugin`. The installer preserves `data/settings.json`, emits the 12-file modular `runtime/renderer/` bundle, and automatically cleans up legacy `addon-manifest.v2.json`, `addon-manifest.v3.json`, and `runtime/statusbar-renderer.js`.
4. Register `addon-manifest.v4.json` and approve the new Merkle SHA-256 trust pin once:

   ```bash
   node bin/addon-host.js --register ~/.gemini/config/plugins/antigravity-statusbar/addon-manifest.v4.json
   node bin/addon-host.js trust approve antigravity-statusbar
   ```

5. Restart Antigravity Desktop and, if using Remote Web, rebuild the Remote Web bundle (`node bin/addon-host.js --build-remote --out-dir ~/.gemini/antigravity/remote-dist`). Existing `data/settings.json` settings and custom buttons require no migration.

## Upgrade from `v3.x` / `v4.x` (historical `v5.0.0` baseline)

`v5.0.0` requires Node.js **`>= 24.0.0`** and aligns `compatibility.minHostVersion` with **Extenra `>= 5.0.0`** (`AddonManifest.v3`-only runtime, default-deny `settingsBridge.rejectSecrets: true`, tokenless host-brokered lease authentication, unconditional `permissions.services.provide` enforcement, and direct structured diagnostics via `ctx.security.sanitizeError`):

1. Verify your Node.js runtime is `24.0.0` or newer (`node -v`). Earlier versions fail fast with `ERR_UNSUPPORTED_NODE_VERSION`.
2. Upgrade your desktop Extenra host to `v5.0.0` or later (`node bin/addon-host.js --upgrade`) and rebuild Remote Web userscript/extension bundles (Extenra `v5.0.0` retired bookmarklets and legacy v1/v2 manifests).
3. Install `antigravity-statusbar` `v5.0.0` using `npm run install-plugin` (or update through **Settings → Addon Manager**) and approve the updated renderer SHA-256 trust pin once:

   ```bash
   node bin/addon-host.js trust approve antigravity-statusbar
   ```

4. Restart Antigravity Desktop and, if using Remote Web, rebuild the Remote Web bundle (`node bin/addon-host.js --build-remote --out-dir ~/.gemini/antigravity/remote-dist`). Existing `data/settings.json` settings and custom buttons require no migration.

## Migrate peer plugins from `window.statusbarAddons`

As of `v3.5.2`, `antigravity-statusbar` no longer defines `window.statusbarAddons`. Peer plugins must use Extenra's capability-gated status item API.

1. Declare `statusItems: true` in your peer plugin's `addon-manifest.v4.json`:

   ```json
   {
     "permissions": {
       "ui": {
         "statusItems": true
       }
     }
   }
   ```

2. Replace `window.statusbarAddons.register(...)` calls with `ctx.ui.registerStatusItem(...)`:

   ```js
   const item = ctx.ui.registerStatusItem({
     id: 'my-plugin-toggle',
     label: 'My Plugin',
     tooltip: 'Toggle panel',
     align: 'right',
     priority: 90,
     onClick: (ev) => {
       // Handle user click (shiftKey, ctrlKey, metaKey, altKey, itemId, pluginId)
     },
   });

   // Update label or badge in place:
   item.update({ badge: 'ON' });

   // Clean up on plugin disposal:
   item.dispose();
   ```

3. Remove any references to `window.statusbarAddons.unregister(...)` or `window.statusbarAddons.list(...)`. Extenra automatically disposes registered status items when your plugin unloads.

For the complete `host.statusbar` delegation schema and limits, see [API Reference](../reference/api.md).

## Migrate from legacy v2 or pre-v3 installations

1. Remove any pre-v3 injected scripts or legacy `addon-manifest.v2.json` registrations from Extenra:

   ```bash
   node bin/addon-host.js --unregister antigravity-statusbar
   ```

2. Install the current zero-dependency plugin using `npm run install-plugin`. The installer preserves `~/.gemini/config/plugins/antigravity-statusbar/data/settings.json` and deletes obsolete `addon-manifest.v2.json`, `addon-manifest.v3.json`, and `runtime/statusbar-renderer.js` files during upgrade.
3. Register `addon-manifest.v4.json` and approve the trust pin:

   ```bash
   node bin/addon-host.js --register ~/.gemini/config/plugins/antigravity-statusbar/addon-manifest.v4.json
   node bin/addon-host.js trust approve antigravity-statusbar
   ```

4. If your previous `settings.json` stored a custom `compactPrompt`, no manual cleanup is required. The settings store automatically normalizes legacy `compactPrompt` values to `""` while preserving all other limits and buttons.

## Verification

1. Run `node bin/addon-host.js --status` and confirm `antigravity-statusbar` is listed under `activeAddons` with `"trustLevel": "trusted"`.
2. Restart Antigravity Desktop and verify that peer plugin status items render inside the statusbar without spawning a separate fallback bar.
