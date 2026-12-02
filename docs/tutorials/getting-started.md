# Getting Started with Antigravity Statusbar

[한국어](getting-started.ko.md) · [Documentation Index](../guide.md)

In this tutorial, you install `antigravity-statusbar`, register and approve it in Extenra, and verify that live context usage and quota appear beneath the Antigravity Desktop chat input box.

## Prerequisites

- Windows, macOS, or Linux
- Node.js `>= 20.0.0`
- Antigravity Desktop with [Extenra](https://github.com/jaeseongs95/extenra) `>= 3.9.3` installed

## Step 1: Install the plugin

Clone the repository, install runtime dependencies, and run the plugin installer:

```bash
git clone https://github.com/jaeseongs95/antigravity-statusbar.git
cd antigravity-statusbar
npm ci --omit=dev
npm run install-plugin
```

Expected output:

```json
{
  "installed": true,
  "dryRun": false,
  "mode": "atomic-rename",
  "destDir": "~/.gemini/config/plugins/antigravity-statusbar"
}
```

On Windows while Antigravity is running, `mode` prints `"in-place-fallback"` and preserves existing user settings.

## Step 2: Register and approve in Extenra

From your Extenra directory, register the installed manifest and pin its SHA-256 hash:

```bash
node bin/addon-host.js --register ~/.gemini/config/plugins/antigravity-statusbar/addon-manifest.v3.json
node bin/addon-host.js trust approve antigravity-statusbar
```

## Step 3: Enable and verify the statusbar

1. Restart Antigravity Desktop.
2. Open **Plugins Manager** and enable **Antigravity Statusbar**.
3. Open any conversation and inspect the bar directly beneath the chat input box.

You should see:

- Current token count, effective limit, and percentage (for example, `48.2K / 200K (24%)`)
- Prompt cache hit percentage
- Localized 5-hour quota with `HH:mm` reset time and weekly quota
- The `[ compact ]` button and the Settings (`⚙`) icon

## Step 4: Verify Extenra host status

Run the read-only Extenra status check:

```bash
node bin/addon-host.js --status
```

Confirm that `activeAddons` includes `"pluginId": "antigravity-statusbar"` and `approvedTrustPins` contains a matching `rendererSha256` entry.

## Next steps

- Read [Core Concepts](../architecture/concepts.md) to learn how 4-tier context limits and subagent-safe auto-compaction work.
- Follow [Operations Guide](../guides/operations.md) to attach custom command buttons or back up settings.
- Browse [Configuration Reference](../reference/configuration.md) for all environment variables and `settings.json` keys.
