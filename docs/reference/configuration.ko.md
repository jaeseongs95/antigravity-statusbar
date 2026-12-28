# 설정 레퍼런스

**한국어** | [English](configuration.md) · [문서 목차](../guide.ko.md)

이 문서는 `antigravity-statusbar`의 환경변수, `settings.json` 스키마, 한도 제약 및 `addon-manifest.v4.json` 선언의 단일 정본(Single Source of Truth)입니다.

## 환경변수

| 변수명 | 기본값 | 제약 조건 | 설명 |
| --- | --- | --- | --- |
| `ANTIGRAVITY_PLUGIN_DATA_DIR` | `~/.gemini/config/plugins/antigravity-statusbar/data` | 널 바이트가 없는 경로 | `settings.json`과 잠금 파일이 저장되는 디렉터리. |
| `ANTIGRAVITY_ADDON_HOST_DATA_DIR` | `~/.gemini/antigravity` | 심볼릭링크가 아닌 디렉터리 | `settingsBridge`가 `antigravity-statusbar-runtime.json`을 기록하고 Extenra `v6.1.0+`가 호스트 소유 포트 리스(`port-leases/antigravity-statusbar.json`)를 기록하는 호스트 데이터 디렉터리. |
| `ANTIGRAVITY_PLUGINS_DIR` | `~/.gemini/config/plugins` | 심볼릭링크가 아닌 디렉터리 | `--target` 생략 시 `scripts/install-plugin.mjs`가 사용하는 기본 플러그인 루트. |
| `ANTIGRAVITY_SIDECAR_UI_TOKEN` | 64자 랜덤 16진수 (프로세스별 생성) | 지정 시 최소 `16`자 | Sidecar API 인증 토큰; 미지정 시 256비트 임시 토큰을 자동 생성합니다. |
| `STATUSBAR_SIDECAR_PORT` | 호스트 할당 리스 (폴백 `18910`) | 정수 `1024`–`65535` 또는 `'0'` | `127.0.0.1` 명시 포트 재정의. 미지정 시 Sidecar는 Extenra `v6.1.0+`가 `antigravity-sidecar`에 할당한 호스트 포트 리스에 바인딩하며(호스트 회전 시 자동 재바인딩, 리스 부재 시 `18910` / `'0'` 폴백). |
| `STATUSBAR_LEASE_SYNC_INTERVAL_MS` | `1000` | 정수 `>= 200` | `STATUSBAR_SIDECAR_PORT` 미지정 시 호스트 포트 리스 변경을 감시하는 주기(ms). |
| `STATUSBAR_SWEEP_INTERVAL_MS` | `5000` | 정수 `>= 1000` | 활성 세션 전반에 대해 백그라운드 자동 압축 점검을 수행하는 주기(ms). |
| `ANTIGRAVITY_LS_ADDRESS` | 자동 탐색 | 루프백 주소 전용 | Antigravity Language Server 명시 주소. |
| `ANTIGRAVITY_CSRF_TOKEN` | 자동 탐색 | 비어 있지 않은 문자열 | Language Server Connect RPC 호출용 CSRF 토큰(별칭: `ANTIGRAVITY_LS_CSRF_TOKEN`). |
| `ANTIGRAVITY_AGENTAPI_EXE` | 자동 탐색 | UNC가 아닌 로컬 실행 파일 경로 | 폴백 전송에 사용할 `agentapi` 바이너리 명시 경로. |
| `STATUSBAR_ENABLE_STATIC_UI` | `0` (비활성) | `'1'` 지정 시 활성 | Sidecar 정적 웹 UI 서빙 활성화 여부(프로덕션 헤드리스 모드에서는 기본 비활성). |
| `STATUSBAR_FRAME_ANCESTORS` | `'self' vscode-webview: vscode-file: file: http://127.0.0.1:* http://localhost:*` | CSP `frame-ancestors` 지시어 | 정적 UI 활성화 시 `frame-ancestors` CSP 정책 재정의. |
| `STATUSBAR_DISABLE_ADDON_PUBLISH` | `0` (활성) | `'1'` 지정 시 비활성 | `settingsBridge` 런타임 메타데이터 게시를 비활성화합니다. |

## `settings.json` 스키마

`<ANTIGRAVITY_PLUGIN_DATA_DIR>/settings.json`에 원자적(`0o600`, `fsync: true`)으로 저장됩니다.

| 키 | 자료형 | 기본값 | 제약 조건 | 설명 |
| --- | --- | --- | --- | --- |
| `locale` | `'en' \| 'ko'` | `'en'` | 지원 로케일만 허용 | 저장된 UI 언어 설정(데스크톱에서는 Extenra 호스트 언어가 우선 적용). |
| `autoCompact` | `boolean` | `true` | — | 세션이 유효 소프트 컨텍스트 한도에 도달할 때 자동 `/compact` 활성화 여부. |
| `autoCompactWhileRunning` | `'resume' \| 'defer'` | `'resume'` | `'resume'` 또는 `'defer'` | `RUNNING` 턴 진행 중 자동 압축 동작 방식. |
| `compactPrompt` | `string` | `""` | 항상 `""`로 정규화 | 하위 호환을 위해 유지되는 레거시 필드; 순수 `/compact`에는 후속 문구를 붙이지 않습니다. |
| `defaultCustomLimit` | `number \| null` | `null` | 정수 `32000`–`980000` 또는 `null` | 모든 모델에 공통 적용되는 일괄 전역 소프트 한도(토큰). |
| `modelLimits` | `Array<[string, { limit: number, updatedAt: number }]>` | `[]` | 최대 `64`개; 키 1–128자; `limit` `32000`–`980000` | 모델별 전역 소프트 컨텍스트 한도. 디스크에는 `[modelKey, entry]` 튜플 배열로 저장되며 HTTP API 응답에서는 `{ model, limit }` 형태로 정규화됩니다. |
| `sessions` | `Array<[string, { limit: number, updatedAt: number }]>` | `[]` | 최대 `200`개 LRU; `limit` `32000`–`980000` | 세션별 소프트 컨텍스트 한도 재정의. 디스크에는 `[sessionId, entry]` 튜플 배열로 저장되며 HTTP API 응답에서는 `{ sessionId, limit }` 형태로 정규화됩니다. |
| `customButtons` | `Array<AddonDescriptor>` | `[]` | 최대 `20`개 | `scripts/statusbar-addon.mjs` 또는 설정에서 관리되는 영속 커스텀 버튼. |
| `disabledRuntimeAddonIds` | `string[]` | `[]` | 유효한 애드온 ID | 비활성화된 런타임 애드온 ID 목록. |

디스크 파일에는 스키마 버전 관리와 동시 필드 단위 병합 순서 보장을 위해 내부 직렬화 메타 키(`version`, `localeUpdatedAt`, `defaultCustomLimitUpdatedAt`, `customButtonsUpdatedAt`, 모두 `number`)가 함께 저장됩니다(사용자 편집용 설정 필드가 아님).

## 정책 상수 및 프리셋 한도

| 상수 | 값 | 설명 |
| --- | --- | --- |
| `MIN_CUSTOM_LIMIT` | `32,000` | 허용되는 최소 소프트 컨텍스트 한도(토큰). |
| `MAX_CUSTOM_LIMIT` | `980,000` | 허용되는 최대 소프트 컨텍스트 한도(토큰). |
| `PRESET_LIMITS` | `32K, 64K, 128K, 200K, 256K, 384K, 512K, 980K` | 컨텍스트 상세·전역 한도 UI에 제공되는 빠른 선택 프리셋. |
| `MAX_SESSION_OVERRIDES` | `200` | 저장 가능한 세션별 한도 LRU 상한. |
| `MAX_MODEL_LIMITS` | `64` | 저장 가능한 모델별 전역 한도 상한. |
| `MAX_CUSTOM_BUTTONS` | `20` | 저장 가능한 영속 커스텀 버튼 상한. |

## `addon-manifest.v4.json` 주요 선언

| 필드 | 값 | 역할 |
| --- | --- | --- |
| `schemaVersion` / `apiVersion` | `4` / `3` | Extenra `AddonManifest.v4` 모듈형 API-First 규격. |
| `trustLevel` | `"trusted"` | `runtime/renderer/`에 대한 사용자 Merkle SHA-256 신뢰 승인 필요(`trust-policy.json` `schemaVersion: 2`). |
| `entry.rendererBundle` | `{ "rootDir": "runtime/renderer", "entryFile": "index.js", "format": "cjs" }` | 멀티파일 CommonJS + 불변 JSON 렌더러 모듈 번들. |
| `integrity.rendererBundleSha256` | 64자 16진수 Merkle 해시 | `npm run build:renderer`가 자동 동기화하는 도메인 분리(`extenra-renderer-bundle-v1`) Merkle SHA-256. |
| `compatibility.surfaces` | `["desktop", "remote-web"]` | Antigravity 데스크톱과 원격 웹 모두 지원. |
| `compatibility.minHostVersion` | `"6.1.0"` | 최소 요구 Extenra 버전. |
| `permissions.services.provide` | `[{ "name": "host.statusbar", "allowedCallers": [] }]` | Extenra 내부 상태 항목 레지스트리 전용으로 `host.statusbar` 서비스 제공. |
| `permissions.net.localLoopback` | `["antigravity-sidecar"]` | 호스트 중계 `ctx.net.fetch` 루프백 통신 권한 및 호스트 소유 `ctx.net.resolvePort` 리스 조회 권한 부여. |
| `settingsBridge` | `{ "fileName": "antigravity-statusbar-runtime.json", "maxBytes": 16384, "rejectSecrets": true }` | 데스크톱 활성 루프백 URL과 비비밀 `instanceId`를 전달하는 호스트 관리 무비밀 파일 브리지. |
| `update` | `{ "github": "jaeseongs95/antigravity-statusbar", "checksumAsset": "SHA256SUMS.txt", "channel": "stable" }` | `SHA256SUMS.txt` 무결성 검증을 사용하는 Extenra `v6.1.0+` GitHub 릴리즈 업데이트 메타데이터. |
| `uiSlots[0]` | `slot: "status-bar", exclusive: true, shadow: true` | 격리된 Shadow DOM 인라인 상태바 슬롯. |
