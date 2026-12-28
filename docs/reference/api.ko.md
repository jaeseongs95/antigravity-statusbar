# API 레퍼런스

**한국어** | [English](api.md) · [문서 목차](../guide.ko.md)

이 레퍼런스는 로컬 Sidecar HTTP API 계약, Extenra `host.statusbar` 위임 인터페이스 및 모든 도메인·HTTP 오류 코드를 정의합니다.

## 로컬 Sidecar HTTP API

Sidecar는 오직 `127.0.0.1:<boundPort>`에만 바인딩됩니다.

### 공통 요청 규칙

- **메서드**: `/api/*`는 `POST` 전용입니다(허용 출처에 한해 `OPTIONS` 프리플라이트 허용; 그 외 메서드는 `405 METHOD_NOT_ALLOWED` 반환).
- **헤더**:
  - `Host`: 정확히 바인딩된 루프백 호스트(`127.0.0.1:<port>`, `localhost:<port>` 또는 `[::1]:<port>`).
  - `Content-Type`: `application/json`.
  - **인증 (호출 경로별 상호 배타적 적용)**:
    - **Extenra `v6.1.0+` 호스트 브로커 경유 요청 (1차 주 인증, 무토큰)**: `X-Addon-Host-Broker: 1` 및 호스트가 주입한 리스 헤더 4종(`X-Addon-Host-Plugin`, `X-Addon-Host-Port-Target`, `X-Addon-Host-Lease-Id`, `X-Addon-Host-Lease-Token`). 토큰 검증 이전에 Fail-Closed로 우선 평가되며, 리스 누락·회수·불일치 시 `X-Statusbar-Token` 없이 즉시 `403 FORBIDDEN_LEASE`를 반환합니다.
    - **단독 실행 / 비-브로커 로컬 API 요청**: 활성 256비트 Sidecar 토큰을 담은 `X-Statusbar-Token` 헤더(상수 시간 SHA-256 비교 검증; 누락 또는 불일치 시 `401 UNAUTHORIZED`).
- **요청 본문 상한**: JSON 페이로드 최대 `16 KB` (초과 시 `413` 반환).

### 엔드포인트

| 엔드포인트 | 요청 본문 | 응답 (`200 OK`) |
| --- | --- | --- |
| `POST /api/sessions` | `{}` | `{ sessions: Array<{ sessionId, title?, status?, isSubagent?, hasActiveSubagents? }> }` |
| `POST /api/snapshot` | `{ sessionId: string, selectedModelName?: string }` | 실시간 컨텍스트 사용량, 유효 한도(`selectedModelName` 전달 시 모델별 전역 한도 우선 매칭), 캐시 적중률, 모델명, `selectedModelName`, 토큰 상세 및 압축 상태. |
| `POST /api/quota` | `{ forceRefresh?: boolean }` | 로컬 시각 기반 5시간·주간 계정 할당량 요약(`available`, `stale`, `groups`). |
| `POST /api/settings/get` | `{}` | 정규화된 `settings.json` 객체. |
| `POST /api/settings/update` | 부분 설정 패치 (`locale`, `autoCompact`, `autoCompactWhileRunning`, `defaultCustomLimit`, `modelLimit`, `sessionLimit`) | 갱신된 정규화 설정 객체. |
| `POST /api/compact` | `{ sessionId: string }` | `{ accepted: boolean, sessionId: string, method?: string, reason?: string }` |
| `POST /api/command` | `{ sessionId: string, command: string }` | `sessionId`로 커스텀 명령 또는 순수 `/compact` 전송. |
| `POST /api/addons/upsert` | `AddonDescriptor` | 추가·수정된 커스텀 버튼이 반영된 설정 객체. |
| `POST /api/addons/toggle` | `{ id: string, enabled: boolean, runtime?: boolean }` | 활성화 상태가 반영된 설정 객체. |
| `POST /api/addons/remove` | `{ id: string }` | 커스텀 버튼이 제거된 설정 객체. |

## `host.statusbar` 위임 계약

피어 플러그인은 `host.statusbar`를 직접 호출할 수 없습니다(`allowedCallers: []`). 대신 Extenra가 `ctx.ui.registerStatusItem(spec)` 호출을 호스트 내부에서 `antigravity-statusbar`로 위임합니다.

### 상태 항목 필드 및 제약

| 필드 | 자료형 | 제약 조건 | 기본값 |
| --- | --- | --- | --- |
| `pluginId` | `string` | Extenra 호스트가 바인딩; `/^[A-Za-z0-9._-]{1,64}$/` 일치 | 필수 |
| `id` | `string` | `/^[A-Za-z0-9._-]{1,64}$/` 일치(`:` 및 프로토타입 키 금지) | 필수 |
| `label` | `string` | 최대 `48`자로 절삭 | `id` |
| `icon` | `string` | 최대 `8`자로 절삭 | `""` |
| `tooltip` | `string` | 최대 `200`자로 절삭 | `""` |
| `badge` | `string \| number \| null` | 최대 `16`자로 절삭(`null` 시 제거) | `""` |
| `align` | `'left' \| 'right'` | 상태바 배치 방향 | `'right'` |
| `priority` | `number` | 유한 숫자 (오름차순 정렬) | `100` |
| `onClick` | `(ev) => void` | 실제 사용자 클릭에만 호출되며 동결된 보조키 플래그와 `anchorRect` 좌표만 전달(내부 DOM 노드 미노출) | `null` |

### 수량 상한

- 피어 플러그인당 위임 항목 최대 **`8`**개 (`ERR_STATUS_ITEM_LIMIT_EXCEEDED`)
- 전체 피어 플러그인 합산 위임 항목 최대 **`32`**개 (`ERR_STATUS_ITEM_LIMIT_EXCEEDED`)

## 오류 코드

### 도메인 및 Sidecar HTTP 오류 코드

| 코드 | HTTP 상태 | 재시도 가능 | 의미 |
| --- | :---: | :---: | --- |
| `INVALID_SESSION_ID` | `400` | 아니오 | 세션 ID가 허용 형식(`/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/`)과 일치하지 않음. |
| `INVALID_CUSTOM_LIMIT` | `400` | 아니오 | 한도가 `null` 또는 `32000..980000` 범위 정수가 아님. |
| `INVALID_LOCALE` | `400` | 아니오 | 지원하지 않는 로케일(`'en'`, `'ko'` 외). |
| `INVALID_SETTINGS_PATCH` | `400` | 아니오 | 설정 패치 필드가 유효성 검증에 실패함. |
| `BAD_REQUEST` | `400` | 아니오 | 잘못된 JSON 본문 또는 비정상 요청 URL. |
| `UNAUTHORIZED` | `401` | 아니오 | `X-Statusbar-Token` 헤더 누락 또는 불일치. |
| `FORBIDDEN_HOST` | `403` | 아니오 | `Host` 헤더가 바인딩된 루프백 주소·포트와 일치하지 않음. |
| `FORBIDDEN_ORIGIN` | `403` | 아니오 | `Origin` 헤더가 허용된 루프백/Antigravity 출처 범위를 벗어남. |
| `FORBIDDEN_LEASE` | `403` | 아니오 | 호스트 포트 리스 자격 증명 헤더(`X-Addon-Host-Plugin`, `X-Addon-Host-Port-Target`, `X-Addon-Host-Lease-Id`, `X-Addon-Host-Lease-Token`) 누락 또는 불일치. |
| `NOT_FOUND` | `404` | 아니오 | 알 수 없는 `/api/*` 엔드포인트. |
| `STATIC_UI_DISABLED` | `404` | 아니오 | 헤드리스 모드에서 정적 웹 UI 서빙이 비활성화됨. |
| `SESSION_NOT_FOUND` | `404` | 아니오 | Language Server 텔레메트리에 요청한 세션이 존재하지 않음. |
| `METHOD_NOT_ALLOWED` | `405` | 아니오 | `/api/*`에 `POST` 외 메서드를 전송함. |
| `SESSION_MISMATCH` | `409` | 예 | Language Server 응답의 `conversationId`가 요청한 `sessionId`와 다름. |
| `COMPACTION_IN_PROGRESS` | `409` | 예 | 해당 세션의 압축 요청이 이미 진행 중임. |
| `STORAGE_LOCK_TIMEOUT` | `503` | 예 | 제한 시간 내에 설정 파일 잠금을 획득하지 못함. |
| `TELEMETRY_UNAVAILABLE` | `503` | 예 | Antigravity Language Server 텔레메트리에 일시적으로 연결할 수 없음. |
| `QUOTA_UNAVAILABLE` | `503` | 예 | 계정 할당량 텔레메트리를 일시적으로 조회할 수 없음. |
| `COMPACTION_FAILED` | `502` / `500` | 예 | RPC 및 폴백 압축 전송이 모두 실패함. |
| `STORAGE_IO_ERROR` | `500` | 예 | 설정 읽기/쓰기 중 예기치 않은 디스크 I/O 오류 발생. |

### 렌더러 및 위임 오류 코드

| 코드 | 의미 |
| --- | --- |
| `ERR_NET_UNAVAILABLE` | 호스트 컨텍스트에 `ctx.net.fetch`가 없어 Sidecar 요청이 안전하게 차단됨. |
| `ERR_BROKER_NET_FETCH_REQUIRED` | 무토큰 `'broker'` 모드로 Sidecar API 클라이언트를 구성했으나 호스트 `ctx.net.fetch` 구현이 제공되지 않음. |
| `ERR_SETTINGS_PLAINTEXT_SECRET_FORBIDDEN` | Extenra `settingsBridge`가 평문 시크릿 키 또는 자격증명 값이 포함된 설정 파일을 기본 거부(`rejectSecrets: true`)로 차단함. |
| `ERR_SETTINGS_BRIDGE_UNAVAILABLE` | `settingsBridge`가 오류 상태를 반환하거나 탐색 메타데이터 조회 중 예외가 발생함(`ctx.security.sanitizeError` 경유 정제 표출, 원문 비노출). |
| `ERR_REMOTE_HOST_NOT_CONNECTED` | 원격 웹 Remote Host Bridge가 오프라인이거나 미페어링 상태임. |
| `ERR_REMOTE_HOST_DISPOSED` | 원격 웹 Remote Host Bridge 또는 렌더러 호스트 핸들이 이미 정리(dispose)됨. |
| `ERR_INVALID_STATUS_ITEM_ID` | 위임 항목의 `pluginId` 또는 `id`가 식별자 검증에 실패함. |
| `ERR_STATUS_ITEM_OWNERSHIP_DENIED` | 소유권 토큰 없이 기존 위임 항목을 덮어쓰려 함. |
| `ERR_STATUS_ITEM_LIMIT_EXCEEDED` | 플러그인당(`8`) 또는 전체(`32`) 위임 항목 상한을 초과함. |
| `ERR_SYMLINK_FORBIDDEN` | 대상 디렉터리 또는 파일 경로가 심볼릭링크 또는 정션을 경유함. |
