# API Reference

**English** | [한국어](api.ko.md) · [Documentation Index](../guide.md)

This reference defines the local Sidecar HTTP API contract, the Extenra `host.statusbar` delegation interface, and all domain and HTTP error codes.

## Local Sidecar HTTP API

The Sidecar listens exclusively on `127.0.0.1:<boundPort>`.

### Common request requirements

- **Method**: `POST` only for `/api/*` (`OPTIONS` preflight supported for allowed origins; all other methods return `405 METHOD_NOT_ALLOWED`).
- **Headers**:
  - `Host`: Exact bound loopback host (`127.0.0.1:<port>`, `localhost:<port>`, or `[::1]:<port>`).
  - `Content-Type`: `application/json`.
  - **Authentication (mutually exclusive by caller path)**:
    - **Extenra `v6.1.0+` host-brokered calls (primary, tokenless)**: `X-Addon-Host-Broker: 1` together with the host-injected lease headers (`X-Addon-Host-Plugin`, `X-Addon-Host-Port-Target`, `X-Addon-Host-Lease-Id`, `X-Addon-Host-Lease-Token`). Evaluated fail-closed before token validation; missing, revoked, or mismatched leases return `403 FORBIDDEN_LEASE` without sending `X-Statusbar-Token`.
    - **Standalone / non-broker local API calls**: `X-Statusbar-Token` carrying the active 256-bit Sidecar token (constant-time SHA-256 verification; missing or invalid returns `401 UNAUTHORIZED`).
- **Body limit**: Maximum `16 KB` JSON payload (`413` on overflow).

### Endpoints

| Endpoint | Request Body | Response (`200 OK`) |
| --- | --- | --- |
| `POST /api/sessions` | `{}` | `{ sessions: Array<{ sessionId, title?, status?, isSubagent?, hasActiveSubagents? }> }` |
| `POST /api/snapshot` | `{ sessionId: string, selectedModelName?: string }` | Live context usage, effective limit (prioritizing `selectedModelName` for per-model limits when provided), cache hit %, model name, `selectedModelName`, token breakdown, and compaction state. |
| `POST /api/quota` | `{ forceRefresh?: boolean }` | Localized 5-hour and weekly account quota summary (`available`, `stale`, `groups`). |
| `POST /api/settings/get` | `{}` | Current normalized `settings.json` object. |
| `POST /api/settings/update` | Partial settings patch (`locale`, `autoCompact`, `autoCompactWhileRunning`, `defaultCustomLimit`, `modelLimit`, `sessionLimit`) | Updated normalized settings object. |
| `POST /api/compact` | `{ sessionId: string }` | `{ accepted: boolean, sessionId: string, method?: string, reason?: string }` |
| `POST /api/command` | `{ sessionId: string, command: string }` | Dispatches a custom command or pure `/compact` for `sessionId`. |
| `POST /api/addons/upsert` | `AddonDescriptor` | Updated settings object with the added or updated custom button. |
| `POST /api/addons/toggle` | `{ id: string, enabled: boolean, runtime?: boolean }` | Updated settings object with updated enabled state. |
| `POST /api/addons/remove` | `{ id: string }` | Updated settings object with the custom button removed. |

## `host.statusbar` delegation contract

Peer plugins do not call `host.statusbar` directly (`allowedCallers: []`). Instead, Extenra delegates `ctx.ui.registerStatusItem(spec)` to `antigravity-statusbar` internally.

### Status item fields & caps

| Field | Type | Constraints | Default |
| --- | --- | --- | --- |
| `pluginId` | `string` | Bound by Extenra host; matches `/^[A-Za-z0-9._-]{1,64}$/` | Required |
| `id` | `string` | Matches `/^[A-Za-z0-9._-]{1,64}$/` (forbids `:` and prototype keys) | Required |
| `label` | `string` | Truncated to `48` chars | `id` |
| `icon` | `string` | Truncated to `8` chars | `""` |
| `tooltip` | `string` | Truncated to `200` chars | `""` |
| `badge` | `string \| number \| null` | Truncated to `16` chars (`null` clears) | `""` |
| `align` | `'left' \| 'right'` | Placement side on the statusbar | `'right'` |
| `priority` | `number` | Finite number (ascending sort) | `100` |
| `onClick` | `(ev) => void` | Invoked only on genuine user clicks; receives frozen modifier flags and `anchorRect` geometry (never raw DOM nodes) | `null` |

### Capacity limits

- Maximum **`8`** delegated items per peer plugin (`ERR_STATUS_ITEM_LIMIT_EXCEEDED`)
- Maximum **`32`** delegated items total across all peer plugins (`ERR_STATUS_ITEM_LIMIT_EXCEEDED`)

## Error codes

### Domain & Sidecar HTTP error codes

| Code | HTTP Status | Retryable | Meaning |
| --- | :---: | :---: | --- |
| `INVALID_SESSION_ID` | `400` | No | Session ID failed format validation (`/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/`). |
| `INVALID_CUSTOM_LIMIT` | `400` | No | Limit is not `null` or an integer within `32000..980000`. |
| `INVALID_LOCALE` | `400` | No | Locale is not `'en'` or `'ko'`. |
| `INVALID_SETTINGS_PATCH` | `400` | No | One or more settings patch fields failed validation. |
| `BAD_REQUEST` | `400` | No | Malformed JSON body or invalid request URL. |
| `UNAUTHORIZED` | `401` | No | Missing or invalid `X-Statusbar-Token` header. |
| `FORBIDDEN_HOST` | `403` | No | `Host` header does not match exact bound loopback address and port. |
| `FORBIDDEN_ORIGIN` | `403` | No | Request `Origin` header is outside allowed loopback/Antigravity origins. |
| `FORBIDDEN_LEASE` | `403` | No | Missing or invalid host port lease credentials (`X-Addon-Host-Plugin`, `X-Addon-Host-Port-Target`, `X-Addon-Host-Lease-Id`, `X-Addon-Host-Lease-Token`). |
| `NOT_FOUND` | `404` | No | Unknown `/api/*` endpoint. |
| `STATIC_UI_DISABLED` | `404` | No | Static web UI serving is disabled in headless mode. |
| `SESSION_NOT_FOUND` | `404` | No | Requested session does not exist in Language Server telemetry. |
| `METHOD_NOT_ALLOWED` | `405` | No | Non-`POST` method sent to `/api/*`. |
| `SESSION_MISMATCH` | `409` | Yes | Language Server response `conversationId` did not match requested `sessionId`. |
| `COMPACTION_IN_PROGRESS` | `409` | Yes | A compaction request is already in flight for this session. |
| `STORAGE_LOCK_TIMEOUT` | `503` | Yes | Settings store lock could not be acquired before timeout. |
| `TELEMETRY_UNAVAILABLE` | `503` | Yes | Antigravity Language Server telemetry is temporarily unreachable. |
| `QUOTA_UNAVAILABLE` | `503` | Yes | Account quota telemetry is temporarily unavailable. |
| `COMPACTION_FAILED` | `502` / `500` | Yes | Both RPC and fallback compaction dispatch failed. |
| `STORAGE_IO_ERROR` | `500` | Yes | Unexpected disk I/O error while reading or writing settings. |

### Renderer & delegation error codes

| Code | Meaning |
| --- | --- |
| `ERR_NET_UNAVAILABLE` | Host context did not provide `ctx.net.fetch`; Sidecar calls fail closed without fallback. |
| `ERR_BROKER_NET_FETCH_REQUIRED` | Sidecar API client was configured in tokenless `'broker'` mode without a host `ctx.net.fetch` implementation. |
| `ERR_SETTINGS_PLAINTEXT_SECRET_FORBIDDEN` | Extenra `settingsBridge` rejected a settings file containing plaintext secret-like keys or credential values (`rejectSecrets: true` default-deny). |
| `ERR_SETTINGS_BRIDGE_UNAVAILABLE` | `settingsBridge` reported an error or threw while reading discovery metadata; surfaced via `ctx.security.sanitizeError` without echoing raw details. |
| `ERR_REMOTE_HOST_NOT_CONNECTED` | Remote Web Host Bridge is offline or unpaired. |
| `ERR_REMOTE_HOST_DISPOSED` | Remote Web Host Bridge or renderer host handle has been disposed. |
| `ERR_INVALID_STATUS_ITEM_ID` | Delegated `pluginId` or `id` failed identifier validation. |
| `ERR_STATUS_ITEM_OWNERSHIP_DENIED` | Attempted to overwrite an existing delegated item without its ownership token. |
| `ERR_STATUS_ITEM_LIMIT_EXCEEDED` | Per-plugin (`8`) or global (`32`) delegated item cap reached. |
| `ERR_SYMLINK_FORBIDDEN` | Target directory or file path resolves through a symbolic link or junction. |
