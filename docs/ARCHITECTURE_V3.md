# Architecture v3.5.0 — Official Antigravity Native Plugin (`AddonManifest.v3` API-First Trusted Inline Statusbar + `host.statusbar` Provider + Headless Native Sidecar)

## 1. Design Principles

1. **Zero Host Mutation, `AddonManifest.v3` Least-Privilege Trust & Dual-Surface Support ([Extenra](https://github.com/jaeseongs95/extenra) `>= 3.3.2`)**:
   - No `app.asar` patching, no Electron renderer injection, no React Fiber/Redux/Protobuf mutation, no `SetMendelFlagOverrides`, and no `hooks.json`.
   - `addon-manifest.v3.json` (`$schema: https://github.com/jaeseongs95/extenra/schemas/addon-manifest.v3.schema.json`) declares `schemaVersion: 3`, `apiVersion: 3`, `trustLevel: "trusted"`, `compatibility.surfaces: ["desktop", "remote-web"]`, `compatibility.minHostVersion: "3.3.2"`, `permissions.net.localLoopback: ["antigravity-sidecar"]`, `permissions.services.provide: [{ name: "host.statusbar", allowedCallers: ["*"] }]`, `uiSlots[0]` (`status-bar`, `shadow: true`, `exclusive: true`), and `settingsBridge: { fileName: "antigravity-statusbar-runtime.json", maxBytes: 16384 }`.
   - **3-Tier API-First UI (`AddonContextV3`)**:
     - **Tier 1**: Unified Settings page (`ctx.ui.registerSettingsPage` with `showLocaleSwitch: true` and dynamic `getTitle()`), commands (`ctx.ui.registerCommand`: `open-settings`, `open-global-limits`, `refresh-quota`, `compact-now`), and notifications (`ctx.ui.showToast`).
     - **Tier 2**: Declarative schema overlays (`src/adapters/antigravity/addon/ui-schemas.mjs`) rendered by Extenra for Context Details popup (`ctx.ui.openPopup`), Global Context Limits modal (`ctx.ui.openModal`, plus in-place Settings subview with `← Back to Settings` to avoid modal-on-modal stacking), and Settings (`autoCompact`, `autoCompactWhileRunning` `segmented` mode selector, pure silent `/compact` notice with zero trailing prompt text, and attached add-ons). Uses ID-based in-place patching (`handle.update(nextTree, nextState)`) and `OverlayHandle.setTitle()`.
     - **Tier 3**: Compact Shadow DOM inline statusbar canvas (`ctx.ui.mountCanvas`, `bar-view.mjs`, `styles.mjs`) styled via host `--ag-*` semantic theme tokens (`ctx.theme.getTokenCss()` + `onDidChange`).
   - **Extenra `v3.3.2+` Centralized Host i18n**: Settings language switching is delegated exclusively to Extenra's top-right header `[ 한국어 | EN ]` toggle (zero duplicate bottom language card). On boot, `ctx.i18n.getLocale()` is strictly authoritative (`hasHostLocaleAuthority`), preventing stale Sidecar `settings.locale` polls from reverting the UI and lazily syncing mismatches back to Sidecar.
   - **Well-Known `host.statusbar` Delegation Service (`addon-bridge.mjs`)**: Provides `registerItem` / `updateItem` / `removeItem` so peer `AddonManifest.v3` plugins calling `ctx.ui.registerStatusItem(...)` render natively inside the statusbar on Desktop and Remote Web.
   - **Immutable Static Renderer & Centralized Remote Host Bridge**:
     - `scripts/build-renderer.mjs` and `scripts/install-plugin.mjs` generate a 100% deterministic, credential-free `runtime/statusbar-renderer.js` for SHA-256 trust pinning.
     - On Desktop, `createSettingsBridgePublisher` atomically publishes per-launch `{ schemaVersion, mode: "active", baseUrl, token, updatedAt }` (`0o600`) inside `HOST_DATA_DIR/antigravity-statusbar-runtime.json` and scrubs it to `mode: "standby"` on `teardown()` / `teardownSync()`.
     - On Remote Web, the plugin uses Extenra's Native Host `v3.1.1+` centralized Remote Host Bridge (`ctx.net.fetch` + `ctx.settingsBridge` + `host:remote-bridge-changed`), with zero plugin-owned remote URL/token inputs or browser credential storage.

2. **Strict Vendor Neutrality (Ports & Adapters)**:
   - `src/core/`: Pure ESM domain models, 4-tier context limit policy (`session > model > default > host`), guarded auto-compaction & auto-resume state machine (`resume`/`defer`, subagent auto-compact exclusion & active-subagent parent deferral, tail-synced auto-resume baseline, 90s cooldown, 20K growth guard, 3-run circuit breaker, completion latch, monotonic `observedProgress` & `snapshotSeq` guards), error codes, port contracts, and application service. Zero Node I/O, zero `process.env`, zero vendor strings.
   - `src/ui/`: Vendor-neutral browser UI modules retained for `AUX_PANE` contract testing (`has_web_ui: false` in `sidecars/statusbar/sidecar.json`; static asset serving disabled by default in headless `startSidecar()`). Zero `innerHTML`, zero inline scripts/styles, zero `../core` imports, zero vendor strings.
   - `src/adapters/storage/`: File-backed `json-settings-store.mjs` with injected `dataDir`, cross-process `proper-lockfile` lock, `stat` (`mtimeMs`/`ctimeMs`/`size`/`ino`) read cache with clone isolation, atomic in-lock delta patches (`sessionLimit`, `modelLimit`, `addonUpsert`, `addonToggle`, `addonRemove`), monotonic timestamps, `.corrupt.<ts>` recovery, and `write-file-atomic` (`0o600`, `fsync: true`).
   - `src/adapters/antigravity/`: Antigravity Language Server Connect RPC transport (`ls-transport.mjs` with Keep-Alive unary socket pooling & $O(N)$ chunked stream framing), telemetry & checkpoint mapping (`telemetry-mapper.mjs` with $O(N)$ subagent parent indexing, coalesced `GetAllCascadeTrajectories` TTL cache, and IDLE telemetry caching), compaction/command adapter (`compaction-adapter.mjs`), `AddonManifest.v3` inline renderer modules (`addon/*.mjs` with O(1) addon revisioning, view/overlay memoization, smart `MutationObserver`, visibility-aware polling, and lexer-safe deterministic bundle compaction), UI bridge (`/bridge.js`), and hardened headless Sidecar HTTP server (`sidecar-entry.mjs`).

## 2. Data Flow

```text
AddonManifest.v3 Static Immutable Renderer (runtime/statusbar-renderer.js, SHA-256 pinned, 0 credentials)
   ├── Desktop (surface: "desktop"):
   │     ctx.settingsBridge (HOST_DATA_DIR/antigravity-statusbar-runtime.json) + ctx.net.fetch (localLoopback)
   └── Remote Web (surface: "remote-web"):
         Native Host v3.1.1+ centralized Remote Host Bridge (ctx.settingsBridge + ctx.net.fetch + host:remote-bridge-changed)
   │  POST /api/* + X-Statusbar-Token + loopback/antigravity.google.com Origin
   ▼
Headless Sidecar HTTP Server (src/adapters/antigravity/sidecar-entry.mjs, has_web_ui: false, enableStaticUi: false)
   │  256-bit ephemeral token, Fail-Closed auth, Host/Origin/CSP/16KB cap, settingsBridge active→standby teardownSync()
   ▼
Statusbar Service (src/core/app/statusbar-service.mjs)
   ├── TelemetryPort  ──► ls-transport.mjs (Connect JSON & 5B stream, 4MiB cap, oversize tail fallback, quota cache/expiry)
   ├── CompactionPort ──► compaction-adapter.mjs (pure silent /compact: 20s RPC-first + spawn fallback; continuation: agentapi-first + RPC fallback)
   └── SettingsPort   ──► json-settings-store.mjs (proper-lockfile + write-file-atomic in-lock delta patches)
```

## 3. Hardening Guarantees (`F1`–`F10` & P0/v3.4 Hardening)

- **F1–F2**: Pure domain error codes (`src/core/i18n/error-codes.mjs`) separated from UI localization; zero `/preload.js` static exception; synchronous `attemptToken` compaction mutex.
- **F3**: Connect 5B stream checks `status === 200`, `application/connect+json`, and `len <= 4MiB` before buffering, with permanent `'error'` listeners before `destroy()`. Tail probes (`total - 40` steps, exponential + binary metadata search) trigger strictly on `RESPONSE_CAP_EXCEEDED`.
- **F4–F5**: Post-compaction `tokenSourceMetaStep` & monotonic 64-LRU `knownCheckpoints` prevent stale pre-compaction token leaks; `effectiveLimit = hostMax > 0 ? Math.min(hostMax, custom) : custom`; ambiguous `504`/`AbortError` timeouts preserve cooldown and `pendingAutoResume` without duplicate fallback.
- **F6**: Fallback subprocess uses `spawn` (`shell: false`, `windowsHide: true`, `stdio: ['ignore','pipe','pipe']`, `AbortSignal`), `64KB` bounded stream drain, and `SIGTERM` → `SIGKILL` `dispose()` cleanup.
- **F7 & F10**: `proper-lockfile` + `write-file-atomic` (`0o600`, `fsync: true`), injected `dataDir`, monotonic timestamps, and bounded LRU caps (`200` sessions, `64` models, `20` custom buttons).
- **F8–F9**: Exact `boundPort` loopback `Host` validation (`127.0.0.1:<port>`, `localhost:<port>`, `[::1]:<port>` — blocking DNS rebinding, wrong/omitted ports, and leading-zero ports), `405` + zero CORS on non-`POST` `/api/*`, SHA-256 `timingSafeEqual`, `16KB` body limit (`413` + `Connection: close`), `enableStaticUi: false` in headless production mode, and `path.relative` + `realpathSync` jail when static UI is enabled for testing.
