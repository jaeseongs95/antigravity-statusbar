# Operations Guide

**English** | [한국어](operations.ko.md) · [Documentation Index](../guide.md)

This guide covers day-to-day operational tasks for `antigravity-statusbar`: managing custom command buttons, backing up or restoring settings, configuring auto-compaction modes, and resolving runtime issues.

## Prerequisites

- Installed `antigravity-statusbar` plugin under `~/.gemini/config/plugins/antigravity-statusbar`
- Node.js `>= 24.0.0`

## Manage custom statusbar buttons

Use `scripts/statusbar-addon.mjs` to add, toggle, remove, or list persisted command buttons without editing `settings.json` directly.

1. List attached buttons:

   ```bash
   node ~/.gemini/config/plugins/antigravity-statusbar/scripts/statusbar-addon.mjs list
   ```

2. Attach or update a button:

   ```bash
   node ~/.gemini/config/plugins/antigravity-statusbar/scripts/statusbar-addon.mjs add \
     --id plan \
     --label plan \
     --command "/plan" \
     --description "Start planning mode" \
     --order 100 \
     --source agent
   ```

3. Disable or re-enable a button:

   ```bash
   node ~/.gemini/config/plugins/antigravity-statusbar/scripts/statusbar-addon.mjs toggle --id plan --enabled false
   ```

4. Remove a button:

   ```bash
   node ~/.gemini/config/plugins/antigravity-statusbar/scripts/statusbar-addon.mjs remove --id plan
   ```

For the full list of CLI flags and constraints, see [CLI Reference](../reference/cli.md).

## Back up and restore settings

All user preferences, limits, and persisted custom buttons live in `~/.gemini/config/plugins/antigravity-statusbar/data/settings.json`.

### Backup

Copy `settings.json` to a safe backup path while no bulk CLI edits are running:

```bash
cp ~/.gemini/config/plugins/antigravity-statusbar/data/settings.json ./statusbar-settings.backup.json
```

### Restore

1. Close Antigravity Desktop so the Sidecar is not writing to the settings store.
2. Copy the backup file back into `~/.gemini/config/plugins/antigravity-statusbar/data/settings.json`.
3. Restart Antigravity Desktop.

If `settings.json` becomes malformed, the store automatically renames the corrupt file to `settings.json.corrupt.<timestamp>` under lock and recovers with defaults.

## Configure running-turn auto-compaction

1. Click the Settings (`⚙`) icon on the statusbar or open **Settings → Statusbar**.
2. Enable **Auto-Compact**.
3. Choose the running-turn policy under **While Agent Is Running**:
   - **Compact & auto-resume** (`resume`): Compacts when the threshold is crossed and dispatches one guarded continuation message once the session settles to `IDLE`.
   - **Wait until idle** (`defer`): Waits for the active turn to finish before compacting.

For details on subagent protection and circuit breakers, see [Core Concepts](../architecture/concepts.md).

## Verification

Confirm persisted settings and buttons are readable and valid:

```bash
node ~/.gemini/config/plugins/antigravity-statusbar/scripts/statusbar-addon.mjs list
```

Verify that the JSON output returns `"ok": true` and lists the expected `addons` entries.

## Troubleshooting

| Symptom / Error Code | Cause | Resolution |
| --- | --- | --- |
| Statusbar displays `Reconnecting...` or `Standby` | The headless Sidecar has stopped or `settingsBridge` has not published an active port. | Verify **Antigravity Statusbar** is enabled in Plugins Manager and restart Antigravity Desktop. |
| `STORAGE_LOCK_TIMEOUT` | Another process held the settings lock file beyond the retry window. | Wait for concurrent CLI commands to finish and retry; remove stale `.lock` directories only after confirming no Sidecar process is running. |
| `SESSION_MISMATCH` | Telemetry response did not match the requested conversation ID. | Switch focus back to the target conversation tab so the statusbar refreshes the active `data-cascade-id`. |
| Quota percentage appears stale | Quota response was served from the short-term cache before reset time elapsed. | Click the 5-hour or weekly quota indicator on the statusbar to trigger an immediate `{ forceRefresh: true }` refresh. |
| `ERR_NET_UNAVAILABLE` | The host context did not grant `ctx.net.fetch` (`localLoopback`). | Re-register `addon-manifest.v4.json` in Extenra and approve the plugin trust pin. |
| `ERR_UNSUPPORTED_NODE_VERSION` | The active Node.js runtime is older than `24.0.0`. | Upgrade Node.js to v24 LTS or newer and restart Antigravity Desktop or re-run the CLI command. |
