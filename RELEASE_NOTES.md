# Release Notes — `v3.5.2` (2026-11-30)

> **Document Policy / 문서 작성 기준**
> - This single release note contains both the **English** and **Korean (한국어)** editions inline (never separated by external links).
> - Maintain a formal, objective technical tone throughout both editions.

---

## [English] `v3.5.2` Release Notes

### 1. Summary
`antigravity-statusbar` `v3.5.2` resolves all 4 security findings (`W6-01`–`W6-04`) and the Rule 7 cross-OS test gap identified in the Wave 6 independent security re-audit of `ANTIGRAVITY_STATUSBAR-I-0045`.

### 2. Wave 6 Security Hardening (`ANTIGRAVITY_STATUSBAR-I-0045`)
- **[MEDIUM / W6-01 & W6-02] Complete Removal of Unauthenticated `window.statusbarAddons` Global & `sessionId` Leakage Prevention** (`bootstrap.mjs`, `addon-bridge.mjs`, `bar-controller.mjs`, `ports.mjs`):
  - Removed the legacy World 998 `window.statusbarAddons` global and `publicApi` surface completely, eliminating proxy-wrapper `ownerToken` hijacking (`configurable: true` deletion), unauthorized Shadow DOM button spoofing, 24-slot exhaustion DoS, and button enumeration by `restricted` peer plugins. Peer plugins now integrate exclusively through Extenra's capability-gated `ctx.ui.registerStatusItem(...)` (`host.statusbar`, `allowedCallers: []`).
  - Added bounded length caps on runtime `title` (`200` chars) and `source` (`32` chars) in `createAddonRegistry()`.
  - Removed `sessionId` from `bar-controller.mjs` `onRuntimeClick` payloads (passing frozen `{ id }` only).
- **[LOW / W6-03] Strict `ownerToken` Enforcement on `updateDelegatedItem`** (`addon-bridge.mjs`, `bootstrap.mjs`):
  - Removed the `ownerToken !== undefined` escape hatch in `updateDelegatedItem()`; calling `statusbarService.updateItem()` without a matching `Symbol` `ownerToken` now unconditionally returns `false`.
  - Wrapped the host-internal `host.statusbar` provider (`allowedCallers: []`) in a private broker closure inside `bootstrap.mjs` so Extenra's host-internal `status-item-registry` (`v3.3.9`–`v3.3.12`) continues updating host-registered items cleanly without leaking `ownerToken`.
- **[LOW / W6-04] Fail-Closed Network Transport (`fetchImpl: null`)** (`bundle-builder.mjs`):
  - Explicitly passed `fetchImpl: null` in both `renderAddonRendererBundle()` and `setupStatusbarV3()` so Sidecar calls never fall back to global `window.fetch` (or expose `x-statusbar-token`) when `ctx.net.fetch` is unavailable.
- **[Rule 7] Unconditional Cross-OS Broken Symlink Test** (`runtime-publisher.mjs`, `test/security/audit-hardening.test.mjs`):
  - Added optional `fsApi` injection and root symlink checks to `resolveConfinedSettingsBridgeTarget()` / `resolveConfinedRendererTarget()`, and upgraded `TC-SEC-05` to execute deterministic dangling-symlink assertions plus real OS dangling symlink / unprivileged Windows NTFS junction checks on every platform with zero silent skips.

---

## [한국어] `v3.5.2` 릴리즈 노트

### 1. 요약
`antigravity-statusbar` `v3.5.2`는 `ANTIGRAVITY_STATUSBAR-I-0045` Wave 6 독립 보안재감사에서 확인된 4건의 보안 결함(`W6-01`~`W6-04`)과 Rule 7 크로스-OS 테스트 갭을 전량 해소한 보안 하드닝 패치 릴리즈입니다.

### 2. Wave 6 보안 하드닝 내역 (`ANTIGRAVITY_STATUSBAR-I-0045`)
- **[MEDIUM / W6-01 · W6-02] 비인증 World 998 전역 `window.statusbarAddons` 완전 제거 및 `sessionId` 유출 차단** (`bootstrap.mjs`, `addon-bridge.mjs`, `bar-controller.mjs`, `ports.mjs`):
  - 레거시 World 998 전역 `window.statusbarAddons` 및 `publicApi` 노출을 완전히 제거해 `configurable: true` 삭제 후 프록시 래퍼를 통한 `ownerToken` 탈취, `restricted` 플러그인의 Shadow DOM 버튼 스푸핑·24슬롯 DoS·항목 열거 경로를 원천 차단했습니다. 피어 플러그인은 Extenra의 권한 게이트(`ctx.ui.registerStatusItem` → `host.statusbar`, `allowedCallers: []`)로만 연동됩니다.
  - `createAddonRegistry()` 내부 런타임 `title`(`200`자)·`source`(`32`자) 길이 상한을 추가했습니다.
  - `bar-controller.mjs`의 `onRuntimeClick` 콜백에서 활성 `sessionId` 전달을 제거하고 동결된 `{ id }`만 전달합니다.
- **[LOW / W6-03] `updateDelegatedItem` `ownerToken` 검증 강제** (`addon-bridge.mjs`, `bootstrap.mjs`):
  - `updateDelegatedItem()`의 `ownerToken !== undefined` 조건부 우회를 제거해 일치하는 `Symbol` `ownerToken`이 없으면 무조건 `false`를 반환하도록 수정했습니다.
  - `bootstrap.mjs` 내부의 비공개 호스트 브로커 클로저(`allowedCallers: []`)가 Extenra 내부 `status-item-registry`(`v3.3.9`~`v3.3.12`)의 항목 업데이트를 소유 핸들로 중계하면서 `ownerToken`을 외부에 노출하지 않도록 분리했습니다.
- **[LOW / W6-04] `ctx.net.fetch` 부재 시 Fail-Closed (`fetchImpl: null`)** (`bundle-builder.mjs`):
  - `renderAddonRendererBundle()` 및 `setupStatusbarV3()`에 `fetchImpl: null`을 명시해 `ctx.net.fetch`가 없을 때 전역 `window.fetch`로 폴백하거나 `x-statusbar-token`이 노출되는 경로를 차단했습니다.
- **[Rule 7] 크로스-OS 깨진 심볼릭링크 무조건 검증** (`runtime-publisher.mjs`, `test/security/audit-hardening.test.mjs`):
  - `resolveConfinedSettingsBridgeTarget()`·`resolveConfinedRendererTarget()`에 선택적 `fsApi` 주입과 루트 심볼릭링크 차단을 추가하고, `TC-SEC-05`가 비권한 Windows에서도 조용히 스킵되지 않도록 결정론적 깨진 심볼릭링크 단언 및 실 OS 심볼릭링크/NTFS 디렉터리 정션 검증을 무조건 실행하도록 개선했습니다.

---

# Release Notes — `v3.5.1` (2026-11-30)

> **Document Policy / 문서 작성 기준**
> - This single release note contains both the **English** and **Korean (한국어)** editions inline (never separated by external links).
> - Maintain a formal, objective technical tone throughout both editions.

---

## [English] `v3.5.1` Release Notes

### 1. Summary
`antigravity-statusbar` `v3.5.1` resolves all 6 findings from the independent security audit (`ANTIGRAVITY_STATUSBAR-I-0045`: HIGH 1 / MEDIUM 2 / LOW 3), hardening Shadow DOM isolation & trusted-click enforcement, `window.statusbarAddons` / `host.statusbar` least-privilege ownership, `agentapi` CLI option-injection defense (CWE-88), prototype-safe summary lookups, broken-symlink confinement, and GitHub Actions supply-chain pinning.

### 2. Security Fixes (`ANTIGRAVITY_STATUSBAR-I-0045`)
- **[HIGH / SEC-01] Shadow DOM Escape & Untrusted Click Prevention** (`bar-view.mjs`, `bar-controller.mjs`, `bootstrap.mjs`):
  - Removed raw Shadow DOM node (`anchorEl`) from delegated `host.statusbar` `onClick` payloads; peer plugins now receive a frozen plain-data `anchorRect` snapshot only.
  - Enforced `if (ev && ev.isTrusted === false) return;` on all Sidecar/UI click handlers (`compactBtn`, `ctxBtn`, `settingsBtn`, persisted custom command buttons, runtime buttons, delegated buttons, quota refresh triggers, and standby reload button).
- **[MEDIUM / SEC-02] `window.statusbarAddons` & `host.statusbar` Least-Privilege Hardening** (`addon-bridge.mjs`, `bootstrap.mjs`, `addon-manifest.v3.json`):
  - Removed `setEnabled` from `window.statusbarAddons` (`publicApi`), keeping Sidecar `/api/addons/toggle` strictly inside the sealed internal controller.
  - Narrowed `host.statusbar` `allowedCallers` from `["*"]` to `[]` (host-internal Extenra registry only; direct peer `ctx.services.call('host.statusbar', ...)` denied with `ERR_SERVICE_CALLER_FORBIDDEN`).
  - Added strict identifier validation (forbidding `:` and prototype keys), bounded item caps (`24` runtime, `8/plugin` & `32` total delegated), and unforgeable Symbol `ownerToken` handles for overwrite/update/delete authorization.
- **[MEDIUM / SEC-03] `agentapi send-message` CLI Option-Injection Defense (CWE-88)** (`context-policy.mjs`, `compaction-adapter.mjs`):
  - Tightened `SESSION_ID_PATTERN` to `/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/` (blocking leading `-`).
  - Forced leading-`-` `commandText` strictly through structured `SendUserCascadeMessage` RPC and rejected leading-`-` arguments fail-closed inside `runFallbackSpawn()`.
- **[LOW / SEC-04] Own-Property Trajectory Lookup** (`telemetry-mapper.mjs`): Added `Object.hasOwn(summaries, sessionId)` and object type validation before reading `trajectorySummaries[sessionId]`.
- **[LOW / SEC-05] Broken Symlink Confinement** (`runtime-publisher.mjs`): Replaced `fs.existsSync()` pre-checks with direct `fs.lstatSync()` (`ENOENT`-aware) so dangling symlinks are rejected with `ERR_SYMLINK_FORBIDDEN`.
- **[LOW / SEC-06] CI Workflow Supply-Chain Hardening** (`.github/workflows/ci.yml`): Added top-level `permissions: contents: read` and pinned `actions/checkout`, `actions/setup-node`, and `jaeseongs95/extenra` to exact 40-char commit SHAs.
- **Security Regression Tests**: Added `test/security/audit-hardening.test.mjs` (`TC-SEC-01`–`06`) and upgraded real Headless Chromium E2E (`test/ui/addon-browser-e2e.test.mjs`) to verify both untrusted `.click()` rejection and CDP `Input.dispatchMouseEvent` trusted clicks.

---

## [한국어] `v3.5.1` 릴리즈 노트

### 1. 요약
`antigravity-statusbar` `v3.5.1`은 독립 보안감사(`ANTIGRAVITY_STATUSBAR-I-0045`: HIGH 1 / MEDIUM 2 / LOW 3)에서 도출된 6개 항목 전건을 해결한 보안 하드닝 패치 릴리즈입니다.

### 2. 주요 보안 수정 내역 (`ANTIGRAVITY_STATUSBAR-I-0045`)
- **[HIGH / SEC-01] Shadow DOM 탈출 및 비신뢰 클릭 대리호출 차단** (`bar-view.mjs`, `bar-controller.mjs`, `bootstrap.mjs`):
  - `host.statusbar` 위임 항목 `onClick`에서 배타적 Shadow DOM 생 노드(`anchorEl`) 노출을 제거하고 동결된 좌표 스냅샷(`anchorRect`)만 전달하도록 변경했습니다.
  - `compactBtn`, `ctxBtn`, `settingsBtn`, 영속 커스텀 명령 버튼, 런타임 버튼, 할당량 갱신, 스탠바이 재로드 등 모든 Sidecar/UI 클릭 핸들러에 `if (ev && ev.isTrusted === false) return;`을 강제했습니다.
- **[MEDIUM / SEC-02] `window.statusbarAddons` 및 `host.statusbar` 최소 권한·소유권 강제** (`addon-bridge.mjs`, `bootstrap.mjs`, `addon-manifest.v3.json`):
  - `window.statusbarAddons`(`publicApi`)에서 `setEnabled`를 제거해 World 998 스크립트의 `POST /api/addons/toggle` 대리 호출을 차단했습니다.
  - `host.statusbar`의 `allowedCallers`를 `["*"]`에서 `[]`로 축소해 Extenra 내부 레지스트리 전용으로 제한하고 피어 플러그인의 직접 서비스 호출을 차단했습니다.
  - `pluginId`/`id` 엄격 정규식(`:` 및 프로토타입 키 금지), 항목 상한(런타임 `24`, 위임 플러그인당 `8`·전체 `32`), 위조 불가 Symbol `ownerToken` 기반 수정·삭제 소유권 검증을 적용했습니다.
- **[MEDIUM / SEC-03] `agentapi send-message` CLI 옵션 인젝션 차단(CWE-88)** (`context-policy.mjs`, `compaction-adapter.mjs`):
  - `SESSION_ID_PATTERN`을 `/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/`로 강화해 선행 `-`를 원천 차단했습니다.
  - 선행 `-`로 시작하는 `commandText`는 `agentapi` CLI를 우회해 구조화 RPC(`SendUserCascadeMessage`)로만 전송하며, `runFallbackSpawn()` 내부에서도 선행 `-` 인자를 fail-closed 거부합니다.
- **[LOW / SEC-04] 자체 속성 조회 검증** (`telemetry-mapper.mjs`): `trajectorySummaries[sessionId]` 조회 시 `Object.hasOwn` 및 객체 타입 검증을 추가했습니다.
- **[LOW / SEC-05] 깨진 심볼릭링크 차단** (`runtime-publisher.mjs`): `fs.existsSync()` 대신 직접 `fs.lstatSync()`(`ENOENT` 처리)를 사용해 깨진 심볼릭링크도 `ERR_SYMLINK_FORBIDDEN`으로 거부합니다.
- **[LOW / SEC-06] CI 공급망 하드닝** (`.github/workflows/ci.yml`): 최상위 `permissions: contents: read`를 선언하고 `actions/checkout`, `actions/setup-node`, `jaeseongs95/extenra`를 40자리 커밋 SHA로 고정했습니다.
- **보안 회귀 테스트**: `test/security/audit-hardening.test.mjs`(`TC-SEC-01`~`06`)를 추가하고, 실브라우저 Chromium E2E(`test/ui/addon-browser-e2e.test.mjs`)에서 비신뢰 `.click()` 차단 및 CDP `Input.dispatchMouseEvent` 신뢰 클릭을 검증하도록 보강했습니다.

---

# Release Notes — `v3.5.0` (2026-11-30)

> **Document Policy / 문서 작성 기준**
> - This single release note contains both the **English** and **Korean (한국어)** editions inline (never separated by external links).
> - Maintain a formal, objective technical tone throughout both editions.

---

## [English] `v3.5.0` Release Notes

### 1. Summary
`antigravity-statusbar` `v3.5.0` is a comprehensive full-stack performance optimization release covering Backend RPC & Transport (P0), Storage (P0), Frontend DOM/Observer/Polling/Memoization (P1), and deterministic static renderer bundle compaction (P2).

### 2. Key Changes
- **P0 — Backend RPC, Transport & Storage Optimization**:
  - `src/adapters/antigravity/telemetry-mapper.mjs` & `sidecar-entry.mjs`: Replaced $O(N^2)$ per-session active-subagent scanning with a single-pass $O(N)$ `buildActiveSubagentParentSet()` (`1,000` sessions mapped in **`1.21 ms`**); added in-flight promise coalescing + `1,200ms` TTL cache for `GetAllCascadeTrajectories` and a `5,000ms` bounded 64-LRU IDLE telemetry cache keyed by `(status, stepCount, lastModifiedTime, hasActiveSubagents)` (immediately bypassed on `RUNNING`, `notFullyIdle`, metadata changes, or `includeTailSteps: true`).
  - `src/adapters/antigravity/ls-transport.mjs`: Replaced $O(N^2)$ per-chunk `Buffer.concat` in `readFirstStreamFrame()` with $O(N)$ chunk-array accumulation; enabled HTTP `keepAlive: true` socket pooling for unary LS RPCs with clean `lsTransport.dispose()` teardown in `startSidecar()`.
  - `src/adapters/storage/json-settings-store.mjs`: Added `fs.stat` (`mtimeMs`/`ctimeMs`/`size`/`ino`) read caching with full clone isolation and automatic invalidation on external atomic replacements (`0.034 ms` cached read).
- **P1 — Frontend DOM, MutationObserver, Polling & Memoization**:
  - `src/adapters/antigravity/addon/bootstrap.mjs`: Throttled redundant `/api/sessions` polls to `15s` fallback cadence whenever DOM `data-cascade-id` is already present (eliminating `58–270 KB/s` redundant HTTP transfers on Desktop); avoided synchronous `mountToActiveBox()` layout reflows and permanent 400ms burst locks on non-structural chat text mutations; paused scheduled UI snapshot polls while `document.hidden === true` (resuming immediately on `visibilitychange`).
  - `src/adapters/antigravity/addon/addon-bridge.mjs`, `bar-view.mjs`, `bar-controller.mjs`: Added O(1) integer `addons.getVersion()` revisioning (removing per-render `JSON.stringify` allocations), snapshot & quota render-key memoization in `bar-view.mjs` (zero DOM writes on unchanged polls), and open-overlay patch memoization in `bar-controller.mjs`.
- **P2 — Deterministic Static Renderer Bundle Compaction**:
  - `src/adapters/antigravity/addon/bundle-builder.mjs`: Added lexer-aware deterministic `compactJsSource()` (preserving strings, trailing backslashes, indented multiline template literals, and regex literals verbatim) + CSS compaction, shrinking `runtime/statusbar-renderer.js` from `149,841 B` to **`130,032 B`** (**`-19,809 B` / `-13.2%`**).
- **Regression & Performance Tests**:
  - Added `test/unit/performance-optimizations.test.mjs` (`TC-PERF-01`–`06`).

### 3. Verification
- `REQUIRE_ADDONS_SDK=1 npm test`: **136 / 136 PASS** (`0` fail, `0` skip) across all 20 test files.
- Local SonarQube scan (`https://sonar.jaeseong.dev/dashboard?id=antigravity-statusbar`): **QUALITY GATE PASSED** (`0` files ignored, `0.0%` duplication, `0` open issues, **A/A/A/A**).
- `node scripts/build-renderer.mjs --check`: **PASS** (`130,032` bytes, SHA-256 `e2912c677172c530a517816d718a5aef185e8894890ab39ae0bb858ab034f8c9`).
- `extenra --validate addon-manifest.v3.json`: **PASS** (`ok: true`, `version: "3.5.0"`, `minHostVersion: "3.3.2"`).

---

## [한국어] `v3.5.0` 릴리즈 노트

### 1. 요약
`antigravity-statusbar` `v3.5.0`은 백엔드 LS RPC·트랜스포트·스토리지(P0), 프론트엔드 DOM·`MutationObserver`·폴링·메모이제이션(P1), 정적 렌더러 번들 경량화(P2) 전 구간을 전면 최적화한 릴리즈입니다.

### 2. 주요 변경 사항
- **P0 — 백엔드 RPC·트랜스포트·스토리지 최적화**:
  - `src/adapters/antigravity/telemetry-mapper.mjs`, `sidecar-entry.mjs`: 세션당 $O(N^2)$ 서브에이전트 탐색을 단일 패스 $O(N)$ `buildActiveSubagentParentSet()`으로 교체(1,000세션 평균 **`1.21 ms`**)하고, `GetAllCascadeTrajectories` in-flight 병합 및 `1,200ms` TTL 캐시와 `(status, stepCount, lastModifiedTime, hasActiveSubagents)` 키 기반 64-LRU `5,000ms` IDLE 텔레메트리 캐시를 적용했습니다(`RUNNING`·`notFullyIdle`·변경·`includeTailSteps: true` 시 즉시 우회).
  - `src/adapters/antigravity/ls-transport.mjs`: `readFirstStreamFrame()`의 청크당 $O(N^2)$ `Buffer.concat`을 $O(N)$ 청크 배열 누적으로 개선하고, Unary LS RPC에 HTTP `keepAlive: true` 소켓 풀링 및 종료 시 `lsTransport.dispose()` 정리를 도입했습니다.
  - `src/adapters/storage/json-settings-store.mjs`: `fs.stat`(`mtimeMs`/`ctimeMs`/`size`/`ino`) 기반 설정 읽기 캐시와 복제 격리(외부 프로세스 원자적 교체 즉시 무효화)를 추가했습니다(캐시 히트 평균 **`0.034 ms`**).
- **P1 — 프론트엔드 DOM·`MutationObserver`·폴링·메모이제이션**:
  - `src/adapters/antigravity/addon/bootstrap.mjs`: DOM에 명시적 `data-cascade-id`가 있을 때 `/api/sessions` 호출을 초기 1회 + `15s` 폴백 주기로 절감(데스크톱 초당 58~270 KB 중복 전송 제거)하고, 비구조적 채팅 텍스트 변경 시 동기 `mountToActiveBox()` 리플로우 및 400ms 버스트 고정을 방지했으며, `document.hidden === true` 시 UI 스냅샷 폴링을 일시 중지(가시 복귀 시 즉시 재개)하도록 개선했습니다.
  - `src/adapters/antigravity/addon/addon-bridge.mjs`, `bar-view.mjs`, `bar-controller.mjs`: 애드온 레지스트리 O(1) 정수 리비전(`getVersion()`), `bar-view.mjs` 스냅샷·할당량 렌더 키 메모이제이션(무변화 폴링 시 DOM 쓰기 0회), 열린 오버레이(Popup/Modal/Settings) 패치 메모이제이션을 적용했습니다.
- **P2 — 결정론적 정적 렌더러 번들 경량화**:
  - `src/adapters/antigravity/addon/bundle-builder.mjs`: 문자열·이스케이프 백슬래시·멀티라인 템플릿 리터럴·정규식을 손상 없이 보존하는 어휘 분석 기반 `compactJsSource()` 및 CSS 컴팩션을 적용해 `runtime/statusbar-renderer.js` 크기를 `149,841 B`에서 **`130,032 B`**(**`-19,809 B` / `-13.2%`**)로 절감했습니다.
- **성능·회귀 테스트 추가**:
  - `test/unit/performance-optimizations.test.mjs` (`TC-PERF-01`~`06`) 신규 추가.

### 3. 검증 결과
- `REQUIRE_ADDONS_SDK=1 npm test`: **136 / 136 PASS** (`0` fail, `0` skip, 20개 전체 테스트 파일).
- 로컬 SonarQube 스캔 (`https://sonar.jaeseong.dev/dashboard?id=antigravity-statusbar`): **QUALITY GATE PASSED** (제외 파일 **0건**, 중복 **0.0%**, 오픈 이슈 **0건**, **A/A/A/A**).
- `node scripts/build-renderer.mjs --check`: **PASS** (`130,032` bytes, SHA-256 `e2912c677172c530a517816d718a5aef185e8894890ab39ae0bb858ab034f8c9`).
- `extenra --validate addon-manifest.v3.json`: **PASS** (`ok: true`, `version: "3.5.0"`, `minHostVersion: "3.3.2"`).

---

# Release Notes — `v3.4.7` (2026-11-30)

> **Document Policy / 문서 작성 기준**
> - This single release note contains both the **English** and **Korean (한국어)** editions inline (never separated by external links).
> - Maintain a formal, objective technical tone throughout both editions.

---

## [English] `v3.4.7` Release Notes

### 1. Summary
`antigravity-statusbar` `v3.4.7` fixes a critical bug where auto-compaction stopped or permanently froze running subagents: detecting real Antigravity Language Server nested subagent metadata (`trajectoryMetadata.parentConversationId`, `metadata.parentConversationId`, `trajectorySlice.metadata`, `rootConversationId !== sessionId`, `trajectoryType`), excluding subagents from auto-compaction in both `sweepActiveSessions()` and direct `getSessionSnapshot()`, deferring parent session auto-compaction while child/descendant subagents are actively running (`hasActiveSubagents`), and synchronizing freshly probed tail checkpoint baselines into `pendingAutoResume` while skipping duplicate auto-compactions immediately after host native checkpoints.

### 2. Key Changes
- **Real Antigravity LS Subagent & Active Descendant Detection (`src/adapters/antigravity/telemetry-mapper.mjs`)**:
  - Updated `isSubagentSummary()` and added `extractParentSessionId()` to inspect nested `trajectoryMetadata`, `metadata`, `trajectorySlice.metadata`, and `annotations` for `parentConversationId` / `parentCascadeId` / `parentTrajectoryId`, differing `rootConversationId`, `isSubagent`, and `SUBAGENT` `trajectoryType`.
  - Added `hasActiveSubagentsForSession()` using the already-fetched `GetAllCascadeTrajectories` map (zero extra RPCs) to detect running or `notFullyIdle` child/descendant subagents without false positives from a parent session's own background daemons.
- **Subagent Protection, Parent Deferral & Auto-Resume Baseline Sync (`src/core/app/statusbar-service.mjs`)**:
  - Excluded `telemetry.isSubagent === true` from automatic compaction in both `getSessionSnapshot()` and `requestCompaction({ trigger: 'auto' })` (explicit manual `[ compact ]` clicks remain available).
  - Deferred auto-compaction cleanly (`autoCompactDeferred: true`, queued in `deferredAutoCompactSessions`) whenever `telemetry.hasActiveSubagents === true` regardless of `autoCompactWhileRunning` mode, automatically compacting once child subagents complete.
  - Added late-discovery skip guards inside `requestCompaction({ trigger: 'auto' })` (`isSubagent`, `hasActiveSubagents`, `compactionJustCompleted`) and synchronized freshly probed `baselineCompactedStep` / `baselineStepCount` / `baselineUsedTokens` into `pendingAutoResume` before calling `compactSession()`, preventing pre-existing native checkpoints from prematurely deleting `pendingAutoResume`.
- **Regression Tests**:
  - Added `TC-ADAPTER-SUBAGENT-NESTED-AND-ACTIVE` (`test/integration/antigravity-adapter.test.mjs`) and `TC-TDD-AC-08` (`test/unit/autocompact-tdd.test.mjs`).

### 3. Verification
- `REQUIRE_ADDONS_SDK=1 npm test`: **130 / 130 PASS** (`0` fail, `0` skip) across all 19 test files.
- Local SonarQube scan (`https://sonar.jaeseong.dev/dashboard?id=antigravity-statusbar`): **QUALITY GATE PASSED** (`0` files ignored, `0.0%` duplication, `0` open issues, **A/A/A/A**).
- `node scripts/build-renderer.mjs --check`: **PASS** (`149,841` bytes, SHA-256 `8175fe9a0af779b98f64aa67517f41682cf68e069feec2acc9a8571108c74ba1`).
- `extenra --validate addon-manifest.v3.json`: **PASS** (`ok: true`, `version: "3.4.7"`, `minHostVersion: "3.3.2"`).

---

## [한국어] `v3.4.7` 릴리즈 노트

### 1. 요약
`antigravity-statusbar` `v3.4.7`은 서브에이전트가 실행 중인 상태에서 상태바 자동 압축(`/compact`)이 개입해 서브에이전트가 중단·영구 정지하는 치명적 결함을 수정한 릴리즈입니다. 실제 Antigravity Language Server의 중첩 메타데이터(`trajectoryMetadata.parentConversationId`, `metadata.parentConversationId`, `trajectorySlice.metadata`, `rootConversationId !== sessionId`, `trajectoryType`)로 서브에이전트를 정확히 식별하고, `sweepActiveSessions()`뿐 아니라 직접 조회(`getSessionSnapshot()`)에서도 서브에이전트 자동 압축을 차단하며, 실행 중인 자식 서브에이전트가 있는 부모 세션의 자동 압축을 안전하게 지연하고, `pendingAutoResume` 기준 스텝 동기화 및 호스트 네이티브 컴팩션 직후 중복 자동 압축 방지를 적용했습니다.

### 2. 주요 변경 사항
- **실제 Antigravity LS 중첩 메타데이터 기반 서브에이전트·활성 자식 탐지 (`src/adapters/antigravity/telemetry-mapper.mjs`)**:
  - `isSubagentSummary()` 및 `extractParentSessionId()`가 `trajectoryMetadata`·`metadata`·`trajectorySlice.metadata`·`annotations` 내부의 `parentConversationId`/`parentCascadeId`/`parentTrajectoryId`, 자기 ID와 다른 `rootConversationId`, `isSubagent`, `SUBAGENT` `trajectoryType`을 모두 식별하도록 수정했습니다.
  - 이미 조회한 `GetAllCascadeTrajectories` 응답을 재활용하는 `hasActiveSubagentsForSession()`(추가 RPC 0건)을 도입해 실행 중(`RUNNING`)이거나 백그라운드 대기(`notFullyIdle`) 중인 자식·후손 서브에이전트를 탐지하되, 부모 자신의 백그라운드 데몬으로 인한 오탐은 배제했습니다.
- **서브에이전트 자동 압축 차단, 부모 지연 및 자동 재개 기준선 동기화 (`src/core/app/statusbar-service.mjs`)**:
  - `getSessionSnapshot()`과 `requestCompaction({ trigger: 'auto' })` 모두에서 `telemetry.isSubagent === true` 세션의 자동 압축을 차단했습니다(사용자의 명시적 수동 `[ compact ]` 클릭은 유지).
  - `telemetry.hasActiveSubagents === true`인 부모 세션은 `autoCompactWhileRunning` 설정과 무관하게 자동 압축을 지연(`autoCompactDeferred: true`)한 뒤 서브에이전트 종료 직후 자동 압축되도록 보호했습니다.
  - `requestCompaction({ trigger: 'auto' })`의 `includeTailSteps: true` 조회 결과로 `isSubagent`·`hasActiveSubagents`·`compactionJustCompleted` 감지 시 중복 `/compact`를 안전 스킵하고, 새로 확인된 `baselineCompactedStep`·`baselineStepCount`·`baselineUsedTokens`를 `pendingAutoResume`에 동기화해 기존 네이티브 체크포인트로 인한 조기 `pendingAutoResume` 삭제 레이스를 제거했습니다.
- **회귀 테스트 추가**:
  - `TC-ADAPTER-SUBAGENT-NESTED-AND-ACTIVE` (`test/integration/antigravity-adapter.test.mjs`) 및 `TC-TDD-AC-08` (`test/unit/autocompact-tdd.test.mjs`) 추가.

### 3. 검증 결과
- `REQUIRE_ADDONS_SDK=1 npm test`: **130 / 130 PASS** (`0` fail, `0` skip, 19개 전체 테스트 파일).
- 로컬 SonarQube 스캔 (`https://sonar.jaeseong.dev/dashboard?id=antigravity-statusbar`): **QUALITY GATE PASSED** (제외 파일 **0건**, 중복 **0.0%**, 오픈 이슈 **0건**, **A/A/A/A**).
- `node scripts/build-renderer.mjs --check`: **PASS** (`149,841` bytes, SHA-256 `8175fe9a0af779b98f64aa67517f41682cf68e069feec2acc9a8571108c74ba1`).
- `extenra --validate addon-manifest.v3.json`: **PASS** (`ok: true`, `version: "3.4.7"`, `minHostVersion: "3.3.2"`).

---

# Release Notes — `v3.4.6` (2026-11-30)

> **Document Policy / 문서 작성 기준**
> - This single release note contains both the **English** and **Korean (한국어)** editions inline (never separated by external links).
> - Maintain a formal, objective technical tone throughout both editions.

---

## [English] `v3.4.6` Release Notes

### 1. Summary
`antigravity-statusbar` `v3.4.6` resolves all remaining Wave 4 independent-audit documentation and naming drift findings (`ANTIGRAVITY_STATUSBAR-I-0035`, `ANTIGRAVITY_STATUSBAR-I-0036`, `ANTIGRAVITY_STATUSBAR-I-0042`, `ANTIGRAVITY_STATUSBAR-T-0007`): updating `docs/ARCHITECTURE_V3.md` to reflect pure silent `/compact` (removing the stale `editable /compact prompt` reference), aligning `README.md` / `README.ko.md` section headings and bodies from `v3.4.2` to `v3.4.6` with zero residual `antigravity-addons` references, and renaming all `@antigravity-addons/sdk` parity test titles and loaders in `test/integration/addon-v3-parity.test.mjs` to `@extenra/sdk` so `docs/TEST_CASES.md` matches the test suite 1:1.

### 2. Key Changes
- **Architecture & Test Docs Alignment (`I-0035`, `I-0042`, `T-0007`)**:
  - `docs/ARCHITECTURE_V3.md`: Updated heading to `v3.4.6`, replaced the obsolete `editable /compact prompt` description in Tier-2 Settings with `pure silent /compact notice with zero trailing prompt text`, and clarified `pure silent /compact` in the data-flow diagram.
  - `docs/TEST_CASES.md`: Updated version references to `v3.4.6` and documented `I-0042` exact `slashCommand: compact` verification in `test/integration/antigravity-adapter.test.mjs`, maintaining 1:1 exact alignment with `@extenra/sdk` test names in `test/integration/addon-v3-parity.test.mjs`.
- **README & Legacy `@antigravity-addons/sdk` Cleanup (`I-0036`, `T-0007`)**:
  - `README.md` & `README.ko.md`: Updated headings and architecture summaries (`L1`, `L7`, `L9`) to `v3.4.6` (including pure silent `/compact` and Extenra `v3.3.9` CI parity verification) and removed the legacy `antigravity-addons` parenthetical from Installation (`L34`).
  - `test/integration/addon-v3-parity.test.mjs`: Replaced all `@antigravity-addons/sdk` test titles, failure/skip messages, and legacy fallback candidates (`L19–20`, `L83–89`, `L406–412`, `L491–497`) with `@extenra/sdk` (**0 residual `antigravity-addons` references** outside historical `RELEASE_NOTES.md`).
- **Rule 7 `I-0042` Regression Verification**:
  - Confirmed both `I-0042` Rule 7 regression test fixes (`test/integration/antigravity-adapter.test.mjs` exact `deepEqual` on `slashCommand: compact` + zero `'text'` property for `sendCommand('/compact ...')`, and `test/unit/core.test.mjs` calling `requestCompaction` before `updateSettings` clears legacy `compactPrompt`) remain passing with `0` skips.

### 3. Verification
- `REQUIRE_ADDONS_SDK=1 npm test`: **128 / 128 PASS** (`0` fail, `0` skip) across all 19 test files (`all files` Line **97.92%**, Branch **87.50%**).
- Local SonarQube scan (`https://sonar.jaeseong.dev/dashboard?id=antigravity-statusbar`): **QUALITY GATE PASSED** — `0 files ignored`, **95.6% Coverage** (Line **97.9%**, Branch **87.5%**), **0.0% Duplication**, **0 Open Issues**, **A/A/A/A**.
- `node scripts/build-renderer.mjs --check`: **PASS** (`149,841` bytes, SHA-256 `8175fe9a0af779b98f64aa67517f41682cf68e069feec2acc9a8571108c74ba1`).
- `extenra --validate addon-manifest.v3.json`: **PASS** (`ok: true`, `version: "3.4.6"`, `minHostVersion: "3.3.2"`).

---

## [한국어] `v3.4.6` 릴리즈 노트

### 1. 요약
`antigravity-statusbar` `v3.4.6`은 Wave 4 독립 감사에서 지적된 잔여 문서·README·테스트명 드리프트(`ANTIGRAVITY_STATUSBAR-I-0035`, `ANTIGRAVITY_STATUSBAR-I-0036`, `ANTIGRAVITY_STATUSBAR-I-0042`, `ANTIGRAVITY_STATUSBAR-T-0007`)를 전량 해소한 정합화 릴리즈입니다. `docs/ARCHITECTURE_V3.md`에서 삭제된 `editable /compact prompt` 표기를 순수 무응답 `/compact` 안내로 정정하고, `README.md`·`README.ko.md` 본문 절 제목과 설명을 `v3.4.6` 기준으로 통일했으며, `test/integration/addon-v3-parity.test.mjs`에 잔존하던 `@antigravity-addons/sdk` 표기를 `@extenra/sdk`로 일괄 치환해 `docs/TEST_CASES.md`와 1:1로 일치시켰습니다.

### 2. 주요 변경 사항
- **아키텍처·테스트 문서 정합화 (`I-0035`, `I-0042`, `T-0007`)**:
  - `docs/ARCHITECTURE_V3.md`: 제목을 `v3.4.6`으로 갱신하고 Tier-2 설정 설명의 구 `editable /compact prompt` 문구를 순수 무응답 `/compact` 안내(`pure silent /compact notice with zero trailing prompt text`)로 수정했으며, 데이터 흐름도의 컴팩션 설명을 정정했습니다.
  - `docs/TEST_CASES.md`: 버전 표기를 `v3.4.6`으로 갱신하고 `test/integration/antigravity-adapter.test.mjs`의 `I-0042` 순수 `slashCommand: compact` 정밀 검증을 반영하여 `addon-v3-parity.test.mjs`의 `@extenra/sdk` 테스트명과 1:1 정합화했습니다.
- **README 및 구 `@antigravity-addons/sdk` 잔존 표기 제거 (`I-0036`, `T-0007`)**:
  - `README.md`·`README.ko.md`: 상단·아키텍처 절 제목과 본문(`L1`, `L7`, `L9`)의 `v3.4.2` 정체 표기를 `v3.4.6`(무응답 `/compact` 및 Extenra `v3.3.9` 2-OS CI 검증 포함)으로 통일하고, 설치 안내(`L34`)의 구 `antigravity-addons` 병기를 제거했습니다.
  - `test/integration/addon-v3-parity.test.mjs`: `TC-V3-PARITY-01`~`03` 테스트명·오류/스킵 메시지·레거시 로드 후보(`L19–20`, `L83–89`, `L406–412`, `L491–497`)의 `@antigravity-addons/sdk` 표기를 `@extenra/sdk`로 전환했습니다(이력 문서 `RELEASE_NOTES.md` 제외 저장소 전체 `antigravity-addons` 잔존 **0건**).
- **`I-0042` Rule 7 회귀 검증 유지**:
  - `v3.4.5`에서 보강한 `test/integration/antigravity-adapter.test.mjs`(`sendCommand('/compact ...')`의 `slashCommand: compact` `deepEqual` 및 `text` 속성 부재 검증) 및 `test/unit/core.test.mjs`(레거시 `compactPrompt` 유지 상태에서 `requestCompaction` 선행 호출 검증)가 0 스킵으로 통과함을 재확인했습니다.

### 3. 검증 결과
- `REQUIRE_ADDONS_SDK=1 npm test`: **128 / 128 PASS** (`0` fail, `0` skip, `all files` Line **97.92%**, Branch **87.50%**).
- 로컬 SonarQube 스캔 (`https://sonar.jaeseong.dev/dashboard?id=antigravity-statusbar`): **QUALITY GATE PASSED** — 제외 파일 **0건**, 커버리지 **95.6%** (Line **97.9%**, Branch **87.5%**), 코드 중복 **0.0%**, 오픈 이슈 **0건**, **A/A/A/A**.
- `node scripts/build-renderer.mjs --check`: **PASS** (`149,841` bytes, SHA-256 `8175fe9a0af779b98f64aa67517f41682cf68e069feec2acc9a8571108c74ba1`).
- `extenra --validate addon-manifest.v3.json`: **PASS** (`ok: true`, `version: "3.4.6"`, `minHostVersion: "3.3.2"`).

---

# Release Notes — `v3.4.5` (2026-11-30)

> **Document Policy / 문서 작성 기준**
> - This single release note contains both the **English** and **Korean (한국어)** editions inline (never separated by external links).
> - Maintain a formal, objective technical tone throughout both editions.

---

## [English] `v3.4.5` Release Notes

### 1. Summary
`antigravity-statusbar` `v3.4.5` resolves all 7 blocking and 4 non-blocking Rule 7 test-quality audit findings (`ANTIGRAVITY_STATUSBAR-I-0043`): enabling real `@extenra/sdk` parity tests (`REQUIRE_ADDONS_SDK=1`) unconditionally on 2-OS GitHub Actions CI, adding full HTTP auth/Origin/validation/persistence tests for `POST /api/addons/{upsert,toggle,remove}`, hardening null-byte (`%00`) and `ALLOWED_ORIGIN_RE` downgrade/spoofing security tests, strengthening every unit/coverage/regression/E2E assertion to be mutation-killing with zero `globalThis` mutations or platform skips, and eliminating E2E harness masking of `showLocaleSwitch`.

### 2. Key Changes
- **CI `@extenra/sdk` Parity Execution (`I-0043` #3)**:
  - `.github/workflows/ci.yml`: Checks out sibling `jaeseongs95/extenra@v3.3.9` alongside `antigravity-statusbar` and runs `npm run test:integration` with `REQUIRE_ADDONS_SDK: '1'` across both `ubuntu-latest` and `windows-latest` (**0 skipped tests on CI**).
  - `test/integration/addon-v3-parity.test.mjs`: Removed the conditional `if (typeof host.setLocale === 'function')` bypass; now asserts `typeof host.setLocale === 'function'` and verifies `host.setLocale('en' -> 'ko')` unconditionally.
- **Sidecar State-Mutating Addon API & Security Hardening Tests (`I-0043` #5, #7)**:
  - `test/security/sidecar-security.test.mjs`: Added full HTTP integration & security test coverage for `POST /api/addons/upsert`, `POST /api/addons/toggle` (persisted + runtime), and `POST /api/addons/remove` (405/403/401/400 rejection + atomic persistence verified via `/api/settings/get`), HTTP null-byte (`%00`) blocking tests (`/index.html%00.js`, `/%00` → `400`), and `ALLOWED_ORIGIN_RE` HTTP downgrade (`http://app.antigravity.google.com`) + domain-spoofing + invalid-port rejection tests on both `OPTIONS` and `POST`.
- **Real-Browser E2E & Regression Oracle Hardening (`I-0043` #4, #6)**:
  - `test/ui/addon-browser-e2e.test.mjs`: Replaced `showLocaleSwitch: spec.showLocaleSwitch !== false` with strict `spec.showLocaleSwitch === true`, asserted localized `dt5h` and `dtWeekly` quota tooltips, and verified non-writable `window.statusbarAddons` in Headless Chromium.
  - `test/integration/antigravity-adapter.test.mjs` & `test/unit/core.test.mjs`: Asserted exact `deepEqual` of `slashCommand: compact` items (and zero `'text'` property) for `sendCommand('/compact ...')`, and verified `requestCompaction` drops legacy persisted `compactPrompt` *before* `updateSettings` clears it.
- **Mutation-Killing Coverage & Clean Dependency Injection (`I-0043` #1, #2, Non-Blocking #1–#4)**:
  - `test/unit/coverage-addon-and-ui.test.mjs` & `test/unit/coverage-core-and-adapters.test.mjs`: Added concrete assertions for all `bar-view` badge/quota branches, `bar-controller` popups/modals/error rollbacks, `bootstrap` MutationObserver/Tier-1 commands/bridge transitions, `src/ui/app.js` invalid-input/locale/compaction branches, `compaction-adapter` RPC payloads & child kill escalation signals, `ls-transport` and `telemetry-mapper` 64-entry LRU evictions, `startSidecar` `stop()` idempotency, and `statusbar-service` addon mutations & auto-resume `lastError` recording.
  - `src/adapters/antigravity/addon/api-client.mjs`, `bootstrap.mjs`, `scripts/install-plugin.mjs`, `scripts/statusbar-addon.mjs`: Added clean DI hooks (`fetchImpl: null`, `win.MutationObserver`, `platform`, `env`) to eliminate `globalThis` mutations and platform-conditional skips, plus verified `ANTIGRAVITY_PLUGIN_DATA_DIR` null-byte rejection, attribute-order-independent HTML input check, `TC-BVA-05` `defer` mode check, and `TC-UNIT-05` 4 action payloads.

### 3. Verification
- `REQUIRE_ADDONS_SDK=1 npm test`: **128 / 128 PASS** (`0` fail, `0` skip) across all 19 test files (`all files` Line **97.92%**, Branch **87.50%**).
- Local SonarQube scan (`https://sonar.jaeseong.dev/dashboard?id=antigravity-statusbar`): **QUALITY GATE PASSED** — `0 files ignored`, **95.6% Coverage** (Line **97.9%**, Branch **87.5%**), **0.0% Duplication**, **0 Open Issues**, **A/A/A/A**.
- `node scripts/build-renderer.mjs --check`: **PASS** (`149,841` bytes, SHA-256 `8175fe9a0af779b98f64aa67517f41682cf68e069feec2acc9a8571108c74ba1`).
- `extenra --validate addon-manifest.v3.json`: **PASS** (`ok: true`, `version: "3.4.5"`, `minHostVersion: "3.3.2"`).

---

## [한국어] `v3.4.5` 릴리즈 노트

### 1. 요약
`antigravity-statusbar` `v3.4.5`는 Rule 7 테스트 코드 목적 적합성 독립 감사에서 도출된 blocking 7건 및 non-blocking 4건 전건(`ANTIGRAVITY_STATUSBAR-I-0043`)을 시정한 품질·검증 강화 릴리즈입니다. 2-OS GitHub Actions CI에서 `@extenra/sdk` 실패리티 테스트(`REQUIRE_ADDONS_SDK=1`)가 스킵 없이 100% 실행되도록 구성하고, 상태 변경 HTTP API 3종(`POST /api/addons/{upsert,toggle,remove}`)·널바이트(`%00`) 차단·`Origin` 다운그레이드/스푸핑 보안 테스트·커버리지/회귀/브라우저 E2E 단언을 전면 보강했습니다.

### 2. 주요 변경 사항
- **2-OS CI `@extenra/sdk` 실패리티 테스트 활성화 (`I-0043` #3)**:
  - `.github/workflows/ci.yml`: `jaeseongs95/extenra@v3.3.9`를 형제 경로로 체크아웃하고 `REQUIRE_ADDONS_SDK: '1'`로 `npm run test:integration`을 실행해 `ubuntu-latest`·`windows-latest` 모두에서 패리티 테스트 3건이 **0 스킵**으로 통과하도록 강제했습니다.
  - `test/integration/addon-v3-parity.test.mjs`: `if (typeof host.setLocale === 'function')` 조건부 우회를 제거하고 `host.setLocale('en' → 'ko')` 동기화를 무조건 단언합니다.
- **상태 변경 애드온 HTTP API 및 보안 테스트 확충 (`I-0043` #5, #7)**:
  - `test/security/sidecar-security.test.mjs`: `POST /api/addons/upsert`, `/toggle`(영속·런타임), `/remove` 3종의 인증·Origin·메서드·입력 검증(405/403/401/400) 및 원자적 영속화를 검증하고, `%00` 널바이트 HTTP 차단(`400`)과 `ALLOWED_ORIGIN_RE` HTTP 다운그레이드(`http://app.antigravity.google.com`)·도메인 스푸핑·비정상 포트 거부(`403`)를 전수 검증했습니다.
- **실브라우저 E2E 및 `I-0042` 회귀 오라클 강화 (`I-0043` #4, #6)**:
  - `test/ui/addon-browser-e2e.test.mjs`: 하네스 `showLocaleSwitch` 판정을 `spec.showLocaleSwitch === true`로 엄격화하고, `dt5h`/`dtWeekly` 툴팁 문자열과 `window.statusbarAddons` 비가변(`writable: false`) 속성을 실제 Headless Chromium에서 검증했습니다.
  - `test/integration/antigravity-adapter.test.mjs`, `test/unit/core.test.mjs`: `sendCommand('/compact ...')`가 순수 `slashCommand: compact` 단일 항목(`text` 속성 부재)만 전송함을 `deepEqual`로 검증하고, `updateSettings` 호출 전 레거시 `compactPrompt`가 저장된 상태에서도 `requestCompaction`이 프롬프트를 전달하지 않음을 검증했습니다.
- **커버리지 테스트 단언 강화 및 깔끔한 DI 정리 (`I-0043` #1, #2, Non-Blocking #1–#4)**:
  - `test/unit/coverage-addon-and-ui.test.mjs`, `test/unit/coverage-core-and-adapters.test.mjs`: 배지·오류 롤백·MutationObserver·Tier-1 명령·브리지 전환·`src/ui/app.js` 입력/로케일/컴팩션 분기·RPC/자식 시그널 스파이·64개 LRU 축출(`ls-transport` 및 `telemetry-mapper`)·`startSidecar.stop()` 멱등성·애드온 5종 변경 및 자동 재개 `lastError` 기록까지 전 분기에 변이 검출 단언을 추가했습니다.
  - `api-client.mjs`, `bootstrap.mjs`, `install-plugin.mjs`, `statusbar-addon.mjs`에 깔끔한 DI 인자를 도입해 `globalThis` 직접 변이와 `win32` 조건부 스킵을 전면 제거하고, `ANTIGRAVITY_PLUGIN_DATA_DIR` 널바이트 거부·속성 순서 무관 HTML 검사·`TC-BVA-05` `defer` 모드·`TC-UNIT-05` 4개 액션 페이로드를 모두 검증했습니다.

### 3. 검증 결과
- `REQUIRE_ADDONS_SDK=1 npm test`: **128 / 128 PASS** (`0` fail, `0` skip, `all files` Line **97.92%**, Branch **87.50%**).
- 로컬 SonarQube 스캔 (`https://sonar.jaeseong.dev/dashboard?id=antigravity-statusbar`): **QUALITY GATE PASSED** — 제외 파일 **0건**, 커버리지 **95.6%** (Line **97.9%**, Branch **87.5%**), 코드 중복 **0.0%**, 오픈 이슈 **0건**, **A/A/A/A**.
- `node scripts/build-renderer.mjs --check`: **PASS** (`149,841` bytes, SHA-256 `8175fe9a0af779b98f64aa67517f41682cf68e069feec2acc9a8571108c74ba1`).
- `extenra --validate addon-manifest.v3.json`: **PASS** (`ok: true`, `version: "3.4.5"`, `minHostVersion: "3.3.2"`).

---

# Release Notes — `v3.4.4` (2026-11-30)

> **Document Policy / 문서 작성 기준**
> - This single release note contains both the **English** and **Korean (한국어)** editions inline (never separated by external links).
> - Maintain a formal, objective technical tone throughout both editions.

---

## [English] `v3.4.4` Release Notes

### 1. Summary
`antigravity-statusbar` `v3.4.4` fixes a critical post-compaction token-waste defect (`I-0042`) by enforcing pure silent `/compact` execution with zero trailing text (preventing Antigravity from firing an uncached `PLANNER_RESPONSE` chat reply turn right after `CHECKPOINT`), and removes every exclusion/inclusion filter from `sonar-project.properties` (`I-0041`) while expanding unit test coverage across `scripts/**` (`Quality Gate: PASSED`, **95.6% Coverage** with **0 files ignored**, **0.0% Duplicated Lines**, **0 Open Issues**, **A/A/A/A**).

### 2. Key Changes
- **Pure Silent `/compact` Enforcement (`I-0042`, Critical)**:
  - **Root cause verified empirically across 416 compactions**: Pure `/compact` (`items: [{ item: { slashCommand: compact } }]`) stopped cleanly after `CHECKPOINT` in **113/113 (100%)** runs with **0** follow-up `PLANNER_RESPONSE` turns, whereas appending trailing `{ text }` (`/compact <prompt>`) triggered an immediate uncached `PLANNER_RESPONSE` turn in **285/303 (94.1%)** runs (`cache_read_tokens = 0`, `input_tokens ≈ 18K–28K`, `output_tokens` up to `4,932`) that emitted redundant summaries into chat.
  - `src/adapters/antigravity/compaction-adapter.mjs`: `compactSession()` and `sendCommand('/compact ...')` now strictly send only the structured `slashCommand: compact` item (and strictly `'/compact'` in `agentapi` fallback) with zero trailing text.
  - `src/core/app/statusbar-service.mjs`, `src/adapters/antigravity/sidecar-entry.mjs`, `src/adapters/storage/json-settings-store.mjs`: Never forward trailing prompt text to `/compact`, and safely normalize any legacy persisted `compactPrompt` field in existing `settings.json` files to `''` for backward compatibility.
  - `src/adapters/antigravity/addon/` (`ui-schemas.mjs`, `bar-controller.mjs`, `bar-view.mjs`, `bootstrap.mjs`, `i18n.mjs`): Removed the `set-compact-prompt` editor from Settings, replaced it with a clear silent-compaction note (`set-compact-silent-note`), and pinned the compact button tooltip to `'/compact'`.
- **Zero-Exclusion SonarQube Configuration & `scripts/**` Coverage (`I-0041`)**:
  - `sonar-project.properties`: Removed `sonar.exclusions`, `sonar.coverage.exclusions`, and `sonar.test.inclusions` completely (zero ignore/exclusion/inclusion directives across the entire repository).
  - `test/unit/coverage-scripts.test.mjs` (`COV-SCRIPTS-01`–`03`): Added cross-platform unit & CLI tests covering `scripts/build-renderer.mjs` (`97.50%` line), `scripts/install-plugin.mjs` (`97.85%` line), and `scripts/statusbar-addon.mjs` (`98.17%` line).

### 3. Verification
- `REQUIRE_ADDONS_SDK=1 npm test`: **127 / 127 PASS** (`0` fail, `0` skip) across `test/static`, `test/unit`, `test/integration`, `test/security`, and `test/ui`.
- Local SonarQube scan (`https://sonar.jaeseong.dev/dashboard?id=antigravity-statusbar`): **QUALITY GATE PASSED** — `0 files ignored`, **95.6% Coverage** (Line **97.8%**, Branch **87.7%**, `scripts/**` fully included), **0.0% Duplication**, **0 Open Issues**, **A/A/A/A**.
- `node scripts/build-renderer.mjs --check`: **PASS** (deterministic static renderer bundle, `149,571` bytes, SHA-256 `42b25e98798c9da2016b11ce0495fa022f8256e39a333cf341d66be397fe0491`).
- `extenra --validate addon-manifest.v3.json`: **PASS** (`ok: true`, `version: "3.4.4"`, `minHostVersion: "3.3.2"`).

---

## [한국어] `v3.4.4` 릴리즈 노트

### 1. 요약
`antigravity-statusbar` `v3.4.4`는 컴팩션(`/compact`) 시 후속 텍스트 첨부로 인해 에이전트가 채팅창에 요약 완료 문구를 출력하며 미캐시 입력·출력 토큰을 추가 소모하던 치명 결함(`I-0042`)을 순수 `/compact` 전용 전송으로 근본 해결하고, `sonar-project.properties`의 모든 제외/필터 지시어를 전면 제거(`I-0041`)하면서 `scripts/**` 포함 전체 커버리지를 **95.6%**까지 끌어올린 패치 릴리즈입니다(**Quality Gate PASSED**, **제외 파일 0건**, **코드 중복 0.0%**, **오픈 이슈 0건**, **A/A/A/A**).

### 2. 주요 변경 사항
- **순수 무응답 `/compact` 전송 강제 (`I-0042`, 치명)**:
  - **로컬 트랜스크립트 416건 실측 검증**: 후속 텍스트 없는 순수 `/compact`는 **113/113건(100%)** 모두 `CHECKPOINT` 직후 추가 `PLANNER_RESPONSE` 턴 **0건**으로 종료된 반면, 후속 텍스트를 첨부한 `/compact <문구>`는 **285/303건(94.1%)**에서 `CHECKPOINT` 직후 미캐시 `PLANNER_RESPONSE` 턴(`cache_read_tokens = 0`, `input_tokens ≈ 18K~28K`, `output_tokens` 최대 `4,932`)이 즉시 실행되어 채팅창에 중복 요약문을 출력하며 토큰을 소모했습니다.
  - `src/adapters/antigravity/compaction-adapter.mjs`: `compactSession()` 및 `sendCommand('/compact ...')`가 항상 순수 `slashCommand: compact` 단일 항목(폴백 `agentapi`도 순수 `'/compact'`)만 전송하도록 강제했습니다.
  - `src/core/app/statusbar-service.mjs`, `src/adapters/antigravity/sidecar-entry.mjs`, `src/adapters/storage/json-settings-store.mjs`: `/compact` 호출 시 후속 텍스트를 절대 전달하지 않으며, 기존 `settings.json`에 남아 있는 레거시 `compactPrompt` 값은 하위 호환을 유지하면서 안전하게 빈 문자열(`''`)로 정규화합니다.
  - `src/adapters/antigravity/addon/` (`ui-schemas.mjs`, `bar-controller.mjs`, `bar-view.mjs`, `bootstrap.mjs`, `i18n.mjs`): 설정 화면에서 컴팩션 요약 문구 입력 UI(`set-compact-prompt`)를 제거하고 순수 `/compact` 안내 문구(`set-compact-silent-note`)로 교체했으며, 버튼 툴팁을 `'/compact'`로 고정했습니다.
- **SonarQube 제외/필터 지시어 전면 제거 및 `scripts/**` 테스트 커버리지 확충 (`I-0041`)**:
  - `sonar-project.properties`: `sonar.exclusions`, `sonar.coverage.exclusions`, `sonar.test.inclusions` 3건을 모두 삭제하여 저장소 전체 ignore/제외 지시어 **0건**을 달성했습니다.
  - `test/unit/coverage-scripts.test.mjs` (`COV-SCRIPTS-01`–`03`): `scripts/build-renderer.mjs` (`97.50%`), `scripts/install-plugin.mjs` (`97.85%`), `scripts/statusbar-addon.mjs` (`98.17%`)를 검증하는 크로스플랫폼 단위·CLI 테스트를 추가했습니다.

### 3. 검증 결과
- `REQUIRE_ADDONS_SDK=1 npm test`: **127 / 127 PASS** (`0` fail, `0` skip) — `test/static`, `test/unit`, `test/integration`, `test/security`, `test/ui` 전 스위트 통과.
- 로컬 SonarQube 스캔 (`https://sonar.jaeseong.dev/dashboard?id=antigravity-statusbar`): **QUALITY GATE PASSED** — 제외 파일 **0건**, 전체 커버리지 **95.6%** (`scripts/**` 포함, Line **97.8%**, Branch **87.7%**), 코드 중복 **0.0%**, 오픈 이슈 **0건**, **A/A/A/A**.
- `node scripts/build-renderer.mjs --check`: **PASS** (결정론적 정적 렌더러 번들 `149,571` bytes, SHA-256 `42b25e98798c9da2016b11ce0495fa022f8256e39a333cf341d66be397fe0491`).
- `extenra --validate addon-manifest.v3.json`: **PASS** (`ok: true`, `version: "3.4.4"`, `minHostVersion: "3.3.2"`).

---

# Release Notes — `v3.4.3` (2026-11-30)

> **Document Policy / 문서 작성 기준**
> - This single release note contains both the **English** and **Korean (한국어)** editions inline (never separated by external links).
> - Maintain a formal, objective technical tone throughout both editions.

---

## [English] `v3.4.3` Release Notes

### 1. Summary
`antigravity-statusbar` `v3.4.3` is a code-quality, reliability, deduplication, and test-coverage hardening release verified against SonarQube (`Quality Gate: PASSED`, **0 Bugs / Reliability A**, **0 Vulnerabilities / Security A**, **0 Security Hotspots / A**, **0 Code Smells / Maintainability A**, **0.0% Duplicated Lines**, and **95.5% Coverage**).

### 2. Key Changes
- **Static Analysis & Reliability Hardening (`bar-view.mjs`, `api-client.mjs`, `bar-controller.mjs`, `bootstrap.mjs`, `src/ui/app.js`, `telemetry.mjs`, `src/ui/index.html`)**:
  - Hoisted the `null` guard outside the child-removal loop in `bar-view.mjs` (`S2189` Blocker fix).
  - Replaced the trailing-slash backtracking regex in `api-client.mjs` with linear `endsWith('/')` / `slice(0, -1)` (`S8786` fix).
  - Explicitly annotated intentional fire-and-forget async UI invocations with `void` across `bar-controller.mjs`, `bootstrap.mjs`, and `src/ui/app.js` (`S9383`), normalized `NaN` to `Number.NaN` (`S7773`), and added `aria-label="Custom context limit"` to `#limit-custom-input` (`Web:InputWithoutLabelCheck`).
- **Zero-Duplication Refactoring (`addon/i18n.mjs`, `src/ui/i18n.mjs`, `ls-transport.mjs`, `ui-schemas.mjs`)**:
  - Consolidated parallel `en`/`ko` translation tables into a single pipe-delimited dictionary per module (eliminating drift and reducing CPD duplication from `2.6%` to `0.0%`).
  - Extracted shared `buildRpcRequestOptions` in `ls-transport.mjs` and `buildLimitInputControls` in `ui-schemas.mjs`.
- **Test Coverage Expansion & Local SonarQube Config (`test/unit/coverage-core-and-adapters.test.mjs`, `test/unit/coverage-addon-and-ui.test.mjs`, `test/unit/addon-ui-modules.test.mjs`, `sonar-project.properties`, `package.json`, `.gitignore`)**:
  - Added comprehensive unit suites covering core policy validation, storage lock/corruption recovery, compaction adapter fallback & disposal, LS transport stream/oversize tail search/quota backoff, sidecar static/JSON edge cases, service settings/sweep isolation, telemetry mapping LRU eviction, addon host/API/bridge/publisher/controller/bootstrap/standby lifecycles, and web UI controller branches.
  - Added local `sonar-project.properties`, `"sonar": "sonar-scanner-npm"` script in `package.json`, and `.scannerwork/` in `.gitignore` (local-only SonarQube execution; no CI auto-scan).

### 3. Verification
- `node scripts/build-renderer.mjs --check`: **PASS** (`152,967` bytes, SHA-256 `6256093eba02d7a4bfcceaa8b786b58867e4efb6924794993940556570629cc7`).
- `extenra --validate addon-manifest.v3.json`: **PASS** (`ok: true`, `version: "3.4.3"`, `minHostVersion: "3.3.2"`).
- Local full suite (`REQUIRE_ADDONS_SDK=1 npm test`): **124/124 PASS, 0 FAIL, 0 SKIP**.
- Local SonarQube scan (`https://sonar.jaeseong.dev/dashboard?id=antigravity-statusbar`): **Quality Gate PASSED**, **Coverage 95.5%** (Line `97.8%`, Branch `87.3%`), **Duplicated Lines 0.0%**, **0 Open Issues** (Reliability **A**, Security **A**, Maintainability **A**).
- 2-OS GitHub Actions CI (`ubuntu-latest` + `windows-latest`, Node 20): **100% PASS**.

---

## [한국어] `v3.4.3` 릴리즈 노트

### 1. 개요
`antigravity-statusbar` `v3.4.3`은 SonarQube 정적 분석 및 품질 게이트 기준에 맞춰 코드 신뢰성·중복 제거·테스트 커버리지를 전면 고도화한 패치 릴리즈입니다(**Quality Gate PASSED**, **Bugs 0 / Reliability A**, **Vulnerabilities 0 / Security A**, **Hotspots 0 / A**, **Code Smells 0 / Maintainability A**, **코드 중복 0.0%**, **전체 커버리지 95.5%**).

### 2. 주요 변경 사항
- **정적 분석 및 신뢰성 개선 (`bar-view.mjs`, `api-client.mjs`, `bar-controller.mjs`, `bootstrap.mjs`, `src/ui/app.js`, `telemetry.mjs`, `src/ui/index.html`)**:
  - `bar-view.mjs`의 `clearChildren` null 가드를 `while` 루프 외부로 이동해 `S2189`(Blocker)를 해소했습니다.
  - `api-client.mjs`의 후행 `/` 제거 정규식을 선형 `endsWith('/')`/`slice(0, -1)`로 교체해 백트래킹 위험(`S8786`)을 제거했습니다.
  - `bar-controller.mjs`·`bootstrap.mjs`·`src/ui/app.js`의 의도적 비동기 UI 호출 29건에 `void`를 명시(`S9383`)하고 `NaN` 5건을 `Number.NaN`으로 통일(`S7773`)했으며, `src/ui/index.html`의 `#limit-custom-input`에 `aria-label`을 추가했습니다.
- **코드 중복 `0.0%` 리팩터링 (`addon/i18n.mjs`, `src/ui/i18n.mjs`, `ls-transport.mjs`, `ui-schemas.mjs`)**:
  - 병렬 `en`/`ko` 번역 사전을 단일 테이블로 통합하고, `ls-transport.mjs`의 `buildRpcRequestOptions` 및 `ui-schemas.mjs`의 `buildLimitInputControls` 헬퍼를 추출해 중복률을 `2.6%` → `0.0%`로 낮췄습니다.
- **테스트 커버리지 `95.5%` 확장 및 로컬 SonarQube 구성 (`test/unit/coverage-core-and-adapters.test.mjs`, `test/unit/coverage-addon-and-ui.test.mjs`, `test/unit/addon-ui-modules.test.mjs`, `sonar-project.properties`, `package.json`, `.gitignore`)**:
  - 코어 정책·스토리지 락/복구·컴팩션 어댑터·LS 트랜스포트 스트림/오버사이즈 탐색/429 백오프·사이드카 경계·서비스 스윕·텔레메트리 매퍼 LRU·애드온 런타임/컨트롤러/스탠바이·웹 UI 전 경로 단위 테스트를 보강했습니다.
  - 로컬 SonarQube 수동 스캔용 `sonar-project.properties`, `package.json` `"sonar"` 스크립트, `.gitignore` `.scannerwork/`를 추가했습니다(CI 자동 연동 미적용).

### 3. 검증 근거
- `node scripts/build-renderer.mjs --check`: **PASS** (`152,967` bytes, SHA-256 `6256093eba02d7a4bfcceaa8b786b58867e4efb6924794993940556570629cc7`).
- `extenra --validate addon-manifest.v3.json`: **PASS** (`ok: true`, `version: "3.4.3"`, `minHostVersion: "3.3.2"`).
- 로컬 전체 테스트(`REQUIRE_ADDONS_SDK=1 npm test`): **124/124 PASS, 0 FAIL, 0 SKIP**.
- 로컬 SonarQube 스캔(`https://sonar.jaeseong.dev/dashboard?id=antigravity-statusbar`): **Quality Gate PASSED**, **커버리지 95.5%** (라인 `97.8%`, 브랜치 `87.3%`), **코드 중복 0.0%**, **오픈 이슈 0건** (Reliability **A**, Security **A**, Maintainability **A**).
- 2-OS GitHub Actions CI (`ubuntu-latest` + `windows-latest`, Node 20): **100% PASS**.

---

# Release Notes — `v3.4.2` (2026-11-30)

> **Document Policy / 문서 작성 기준**
> - This single release note contains both the **English** and **Korean (한국어)** editions inline (never separated by external links).
> - Maintain a formal, objective technical tone throughout both editions.

---

## [English] `v3.4.2` Release Notes

### 1. Summary
`antigravity-statusbar` `v3.4.2` is a security, architecture, documentation, and test-hygiene patch release resolving all six audit findings (`I-0035`–`I-0040`, `T-0007`–`T-0009`). It enforces strict exact-port loopback `Host` header validation in the Sidecar, disables static web UI serving by default in headless mode, exposes the `autoCompactWhileRunning` (`Compact & auto-resume` / `Wait until idle`) Tier-2 `segmented` selector in Settings, removes obsolete `addon-manifest.v2.json` on Windows in-place upgrades, fixes Windows non-ASCII path test failures, expands CI GitFlow branch triggers, and aligns `docs/`, `addon-manifest.v3.json` `$schema`, and `SKILL.md` with Extenra `v3.3.2+`.

### 2. Key Changes
- **Strict Loopback `Host` Exact-Port Validation & Headless Static Disable (`src/adapters/antigravity/sidecar-entry.mjs`)**:
  - Restores strict canonical `boundPort` matching in `isAllowedLoopbackHostHeader(hostHeader, boundPort)` (accepting only `127.0.0.1:<port>`, `localhost:<port>`, `[::1]:<port>` matching Extenra's `net-fetch-broker.js`, rejecting mismatched ports, omitted ports, leading zeros, and non-loopback domains with `403 FORBIDDEN_HOST`).
  - Adds `enableStaticUi` option to `createSidecarServer` and defaults headless `startSidecar()` to `enableStaticUi: false` (`404 STATIC_UI_DISABLED` on `GET /` and `/bridge.js`).
- **Settings `autoCompactWhileRunning` Tier-2 `segmented` Control & Legacy Cleanup (`src/adapters/antigravity/addon/ui-schemas.mjs`, `bar-controller.mjs`, `bootstrap.mjs`, `i18n.mjs`, `runtime-publisher.mjs`, `bundle-builder.mjs`)**:
  - Exposes `set-autocompact-mode` (`resume` / `defer`, `visibleWhen: { field: 'autoCompact', eq: true }`) in Settings with optimistic persistence (protected against stale snapshot overwrites) and API failure rollback.
  - Removes unused `langLabel` i18n keys, updates remaining `antigravity-addons` comments to Extenra/`@extenra/sdk`, and marks legacy test-only helpers `@deprecated`.
- **Installer Legacy Cleanup, Windows Non-ASCII Path Fix & GitFlow CI (`.github/workflows/ci.yml`, `scripts/install-plugin.mjs`, `test/unit/p0-hardening-tdd.test.mjs`)**:
  - Removes stale `addon-manifest.v2.json` during Windows `in-place-fallback` upgrades.
  - Replaces manual `new URL(import.meta.url).pathname` slicing with `fileURLToPath(import.meta.url)` in `test/unit/p0-hardening-tdd.test.mjs`.
  - Adds `'fix/**'`, `'release/**'`, and `'hotfix/**'` to `.github/workflows/ci.yml` `on.push.branches`.
- **Documentation, Manifest `$schema` & Skill Sync (`addon-manifest.v3.json`, `docs/ARCHITECTURE_V3.md`, `docs/TEST_CASES.md`, `skills/statusbar-addon/SKILL.md`, `README.md`, `README.ko.md`)**:
  - Updates `addon-manifest.v3.json` `$schema` to `https://github.com/jaeseongs95/extenra/schemas/addon-manifest.v3.schema.json`.
  - Rewrites `docs/ARCHITECTURE_V3.md` and `docs/TEST_CASES.md` to match the `v3.4.2` implementation and exact test names, and documents `host.statusbar` (`ctx.ui.registerStatusItem`) in `skills/statusbar-addon/SKILL.md`.

### 3. Verification
- `node scripts/build-renderer.mjs --check`: **PASS** (deterministic LF credential-free bundle).
- `extenra --validate addon-manifest.v3.json`: **PASS** (`ok: true`, `version: "3.4.2"`, `minHostVersion: "3.3.2"`).
- Local full suite (`REQUIRE_ADDONS_SDK=1 npm test`, Windows non-ASCII path + `@extenra/sdk v3.3.3` + real Headless Chromium Shadow DOM E2E): **112/112 PASS, 0 FAIL, 0 SKIP**.
- 2-OS GitHub Actions CI (`ubuntu-latest` + `windows-latest`, Node 20): **100% PASS**.

---

## [한국어] `v3.4.2` 릴리즈 노트

### 1. 개요
`antigravity-statusbar` `v3.4.2`는 전체 소스코드 전면분석 및 독립 감사에서 도출된 6개 이슈(`I-0035`~`I-0040`, `T-0007`~`T-0009`)를 일괄 해결한 패치 릴리즈입니다. Sidecar의 정확한 `boundPort` 루프백 `Host` 헤더 검증과 헤드리스 정적 서빙 비활성화를 적용하고, 설정 화면에 `autoCompactWhileRunning`(`즉시 압축 후 자동 재개` / `턴 완료 후 압축`) Tier-2 `segmented` 스위치를 노출했으며, Windows 인플레이스 업그레이드 시 구 `addon-manifest.v2.json` 자동 정리, Windows 한글 경로 테스트 수정, CI GitFlow 브랜치 트리거 보강, 아키텍처·테스트·스킬·`$schema` 문서 정합화를 완료했습니다.

### 2. 주요 변경 사항
- **Sidecar 정확한 `boundPort` 루프백 `Host` 검증 및 헤드리스 정적 서빙 비활성화 (`src/adapters/antigravity/sidecar-entry.mjs`)**:
  - `isAllowedLoopbackHostHeader(hostHeader, boundPort)`가 Extenra `net-fetch-broker.js`와 일치하는 정규 루프백+바인딩 포트(`127.0.0.1:<port>`, `localhost:<port>`, `[::1]:<port>`)만 허용하고 타 포트·포트 생략·선행 0·외부 도메인을 `403 FORBIDDEN_HOST`로 차단합니다.
  - `createSidecarServer`에 `enableStaticUi` 옵션을 도입해 프로덕션 헤드리스 `startSidecar()`에서 정적 웹 UI와 `/bridge.js`를 기본 비활성화(`404 STATIC_UI_DISABLED`)합니다.
- **설정 `autoCompactWhileRunning` Tier-2 `segmented` UI 노출 및 레거시 정리 (`src/adapters/antigravity/addon/ui-schemas.mjs`, `bar-controller.mjs`, `bootstrap.mjs`, `i18n.mjs`, `runtime-publisher.mjs`, `bundle-builder.mjs`)**:
  - 설정 화면 컴팩션 섹션에 `set-autocompact-mode`(`resume` / `defer`, `visibleWhen: { field: 'autoCompact', eq: true }`)를 추가하고 구 스냅샷 덮어쓰기 방지 및 API 실패 롤백을 구현했습니다.
  - 미사용 `langLabel` 키를 제거하고 잔여 `antigravity-addons` 주석을 Extenra/`@extenra/sdk`로 갱신했으며 레거시 테스트 전용 헬퍼에 `@deprecated`를 명시했습니다.
- **설치기 구 매니페스트 정리, Windows 한글 경로 테스트 수정 및 CI GitFlow 확장 (`.github/workflows/ci.yml`, `scripts/install-plugin.mjs`, `test/unit/p0-hardening-tdd.test.mjs`)**:
  - Windows `in-place-fallback` 업그레이드 시 잔류 `addon-manifest.v2.json`을 자동 제거합니다.
  - `test/unit/p0-hardening-tdd.test.mjs`의 수동 `URL.pathname` 치환을 `fileURLToPath(import.meta.url)`로 교체했습니다.
  - `.github/workflows/ci.yml` `on.push.branches`에 `'fix/**'`, `'release/**'`, `'hotfix/**'`를 추가했습니다.
- **문서·매니페스트 `$schema`·스킬 전면 정합화 (`addon-manifest.v3.json`, `docs/ARCHITECTURE_V3.md`, `docs/TEST_CASES.md`, `skills/statusbar-addon/SKILL.md`, `README.md`, `README.ko.md`)**:
  - `addon-manifest.v3.json` `$schema`를 `https://github.com/jaeseongs95/extenra/schemas/addon-manifest.v3.schema.json`으로 갱신했습니다.
  - `docs/ARCHITECTURE_V3.md`와 `docs/TEST_CASES.md`를 `v3.4.2` 실제 구현 및 실제 테스트 명칭과 100% 일치하도록 개정하고, `skills/statusbar-addon/SKILL.md`에 `host.statusbar`(`ctx.ui.registerStatusItem`) 가이드를 추가했습니다.

### 3. 검증 근거
- `node scripts/build-renderer.mjs --check`: **PASS** (결정론적 LF 무자격증명 번들).
- `extenra --validate addon-manifest.v3.json`: **PASS** (`ok: true`, `version: "3.4.2"`, `minHostVersion: "3.3.2"`).
- 로컬 전체 테스트(`REQUIRE_ADDONS_SDK=1 npm test`, Windows 한글 경로 + `@extenra/sdk v3.3.3` + 실제 Headless Chromium Shadow DOM E2E): **112/112 PASS, 0 FAIL, 0 SKIP**.
- 2-OS GitHub Actions CI (`ubuntu-latest` + `windows-latest`, Node 20): **100% PASS**.

---

# Release Notes — `v3.4.1` (2026-11-27)

> **Document Policy / 문서 작성 기준**
> - This single release note contains both the **English** and **Korean (한국어)** editions inline (never separated by external links).
> - Maintain a formal, objective technical tone throughout both editions.

---

## [English] `v3.4.1` Release Notes

### 1. Summary
`antigravity-statusbar` `v3.4.1` aligns with **Extenra `v3.3.2+`** (verified against **`v3.3.3`**) by delegating Settings language switching to Extenra's host-owned top-right header `[ 한국어 | EN ]` toggle, removing the duplicate bottom language section, adding dynamic `getTitle()` / `OverlayHandle.setTitle()` localization, and fixing a boot-time race where stale Sidecar `settings.locale` overwrote the host's authoritative `ctx.i18n.getLocale()`.

### 2. Key Changes
- **Removed Duplicate Bottom Language Section (`src/adapters/antigravity/addon/ui-schemas.mjs`, `bar-controller.mjs`)**:
  - Removed the redundant `set-lang-sec` / `set-lang-select` card from the bottom of the Settings body now that Extenra `v3.3.2+` renders the unified `[ 한국어 | EN ]` switcher directly in the Settings header (`.ag-inline-header` / `.ag-ui-header`).
- **Extenra `v3.3.2+` Dynamic Header Title & Locale Switch Integration (`src/adapters/antigravity/addon/bar-controller.mjs`)**:
  - Passes `showLocaleSwitch: true` and dynamic `getTitle: () => i18n.t().settingsTitle` to `ctx.ui.registerSettingsPage`, so the Settings header title and Desktop sidebar tab automatically update between `상태바` and `Statusbar` on locale switch.
  - Calls `OverlayHandle.setTitle()` when updating open Context Popup and Global Context Limits modals on locale changes.
- **Host-Authoritative Boot Locale Precedence Fix (`src/adapters/antigravity/addon/bootstrap.mjs`)**:
  - Fixed a bug where initial `/api/settings/get` polling could overwrite Extenra Host's `ctx.i18n.getLocale()` (e.g., header showing `EN` while the body reverted to stale Sidecar `ko`). When `ctx.i18n.getLocale()` is available, the host locale is now strictly authoritative and lazily syncs mismatched Sidecar `locale` back via `/api/settings/update`.
- **Manifest Minimum Host Requirement (`addon-manifest.v3.json`)**:
  - Raised `compatibility.minHostVersion` from `"3.3.0"` to `"3.3.2"`.

### 3. Verification
- `node scripts/build-renderer.mjs`: **PASS** (`153,812 bytes`, `sha256: b79fd348840271ebb77407bce3c517fcea1770c73aed2f641acfef6994328559`).
- `extenra --validate addon-manifest.v3.json`: **PASS** (`ok: true`, `version: "3.4.1"`, `minHostVersion: "3.3.2"`).
- `@extenra/sdk v3.3.3` parity tests (`REQUIRE_ADDONS_SDK=1`): **PASS 3/3** (host header `[data-addon-host-control="locale-switch"]`, `getTitle()` dynamic title `상태바` ↔ `Statusbar`, zero duplicate body language section, and `host.setLocale()` broadcast).
- 2-OS GitHub Actions CI (`ubuntu-latest` + `windows-latest`, Node 20): static, unit, integration, security, real Headless Chromium Shadow DOM E2E, and installer dry-run **100% PASS**.

---

## [한국어] `v3.4.1` 릴리즈 노트

### 1. 개요
`antigravity-statusbar` `v3.4.1`은 **Extenra `v3.3.2+`**(**`v3.3.3`** 기준 검증 완료) 최신 스펙에 맞춰 설정 페이지 본문 하단의 중복 언어 선택 섹션을 제거하고, 호스트 공용 상단 헤더 `[ 한국어 | EN ]` 토글·동적 제목(`getTitle()` / `OverlayHandle.setTitle()`)을 연동했으며, 초기 부팅 시 구 Sidecar `locale`이 호스트 전역 언어를 덮어쓰던 결함을 수정한 패치 릴리즈입니다 (`compatibility.minHostVersion: "3.3.2"`).

### 2. 주요 변경 사항
- **본문 하단 중복 언어 선택 섹션 제거 (`src/adapters/antigravity/addon/ui-schemas.mjs`, `bar-controller.mjs`)**:
  - Extenra `v3.3.2+`가 설정 헤더(`.ag-inline-header` / `.ag-ui-header`) 우측에 공용 `[ 한국어 | EN ]` 토글을 직접 제공함에 따라 본문 하단의 중복 `set-lang-sec` / `set-lang-select` 카드를 제거했습니다.
- **Extenra `v3.3.2+` 동적 헤더 제목 및 오버레이 제목 동기화 (`src/adapters/antigravity/addon/bar-controller.mjs`)**:
  - `ctx.ui.registerSettingsPage`에 `showLocaleSwitch: true`와 `getTitle: () => i18n.t().settingsTitle`을 전달해 언어 전환 시 설정 헤더 제목과 데스크톱 설정 사이드바 탭 라벨이 `상태바` ↔ `Statusbar`로 즉시 갱신됩니다.
  - 열려 있는 컨텍스트 팝업 및 전역 한도 모달에도 `OverlayHandle.setTitle()`을 연동했습니다.
- **부팅 시 호스트 전역 언어 우선권 결함 수정 (`src/adapters/antigravity/addon/bootstrap.mjs`)**:
  - 초기 `/api/settings/get` 폴링 응답의 오래된 Sidecar `locale`이 Extenra 호스트 `ctx.i18n.getLocale()`을 덮어써 헤더(`EN`)와 본문(`한국어`) 언어가 어긋나던 결함을 수정했습니다. 호스트 i18n이 활성화된 경우 호스트 로케일을 단일 진실 원천으로 유지하고 불일치 시 Sidecar에 역동기화합니다.
- **최소 호스트 버전 상향 (`addon-manifest.v3.json`)**:
  - `compatibility.minHostVersion`을 `"3.3.0"`에서 `"3.3.2"`로 상향했습니다.

### 3. 검증 근거
- `node scripts/build-renderer.mjs`: **PASS** (`153,812 bytes`, `sha256: b79fd348840271ebb77407bce3c517fcea1770c73aed2f641acfef6994328559`).
- `extenra --validate addon-manifest.v3.json`: **PASS** (`ok: true`, `version: "3.4.1"`, `minHostVersion: "3.3.2"`).
- `@extenra/sdk v3.3.3` 패리티 테스트(`REQUIRE_ADDONS_SDK=1`): **PASS 3/3** (호스트 헤더 `[data-addon-host-control="locale-switch"]` 클릭 전환, 동적 `getTitle()` `상태바` ↔ `Statusbar`, 본문 중복 언어 섹션 부재, `host.setLocale()` 전파 검증).
- 2-OS GitHub Actions CI (`ubuntu-latest` + `windows-latest`, Node 20): static, unit, integration, security, 실제 Headless Chromium Shadow DOM E2E 및 설치 드라이런 전 항목 **100% PASS**.

---

# Release Notes — `v3.4.0` (2026-11-26)

> **Document Policy / 문서 작성 기준**
> - This single release note contains both the **English** and **Korean (한국어)** editions inline (never separated by external links).
> - Maintain a formal, objective technical tone throughout both editions.

---

## [English] `v3.4.0` Release Notes

### 1. Summary
`antigravity-statusbar` `v3.4.0` adopts **Extenra `v3.3.0`**'s framework-standard **Tier-2 `segmented` pill switch** (`[ 한국어 | EN ]`) and **centralized host global i18n (`ctx.i18n.onDidChange`)** synchronization across Desktop and Remote Web, raising `compatibility.minHostVersion` to `"3.3.0"`.

### 2. Key Changes
- **Tier-2 `segmented` Language Switch (`src/adapters/antigravity/addon/ui-schemas.mjs`)**:
  - Replaces the Settings language `<select>` dropdown (`set-lang-select`) with Extenra `v3.3.0`'s framework-native `type: "segmented"` control (`[{ value: "ko", label: "한국어" }, { value: "en", label: "EN" }]`), matching the Addon Manager `.ah-lang-switch` pill design with `role="group"` and `aria-pressed` accessibility.
- **Centralized Host Global i18n Synchronization (`src/adapters/antigravity/addon/bootstrap.mjs`)**:
  - Subscribes to `ctx.i18n.onDidChange(cb)` (for both active and standby statusbar runtimes, cleanly unsubscribed on `dispose()`).
  - Switching `[ 한국어 | EN ]` in Desktop **Addon Manager** or the Remote Web drawer header immediately updates the statusbar UI, syncs the Sidecar persisted locale when connected, and prevents stale 15-second settings polls from reverting the host-selected locale.
- **Manifest Minimum Host Requirement (`addon-manifest.v3.json`)**:
  - Updates `compatibility.minHostVersion` from `"3.1.1"` to `"3.3.0"` to guarantee support for the 17th Tier-2 primitive (`segmented`).

### 3. Verification
- `node scripts/build-renderer.mjs`: **PASS** (`153,312 bytes`, `sha256: 1f90fb2bf83c721c4c85137e175bc35ea6e55e309411c654336199e5081b9c00`).
- `extenra --validate addon-manifest.v3.json`: **PASS** (`ok: true`, `version: "3.4.0"`, `minHostVersion: "3.3.0"`).
- `@extenra/sdk v3.3.0` parity tests (`REQUIRE_ADDONS_SDK=1`): **PASS 3/3** (including `.ag-segmented` rendering, click switching, and `host.setLocale('en' -> 'ko')` live broadcast).
- 2-OS GitHub Actions CI (`ubuntu-latest` + `windows-latest`, Node 20): static, unit, integration, security, real Headless Chromium Shadow DOM E2E, and installer dry-run **100% PASS**.

---

## [한국어] `v3.4.0` 릴리즈 노트

### 1. 개요
`antigravity-statusbar` `v3.4.0`은 **Extenra `v3.3.0`**에서 프레임워크 표준으로 제공된 **Tier-2 `segmented` 필 스위치(`[ 한국어 | EN ]`)**와 **호스트 중앙 전역 언어(`ctx.i18n.onDidChange`) 실시간 동기화**를 적용한 마이너 릴리즈입니다 (`compatibility.minHostVersion: "3.3.0"`).

### 2. 주요 변경 사항
- **Tier-2 `segmented` 언어 스위치 전환 (`src/adapters/antigravity/addon/ui-schemas.mjs`)**:
  - 상태바 설정의 언어 선택(`set-lang-select`)을 기존 드롭다운(`select`)에서 Extenra `v3.3.0` 공용 `type: "segmented"` 컨트롤(`[{ value: "ko", label: "한국어" }, { value: "en", label: "EN" }]`)로 교체해 애드온 관리의 `.ah-lang-switch`와 동일한 필 스위치 디자인·접근성(`role="group"`, `aria-pressed`)으로 통일했습니다.
- **호스트 중앙 전역 언어(`ctx.i18n.onDidChange`) 실시간 동기화 (`src/adapters/antigravity/addon/bootstrap.mjs`)**:
  - 활성 상태바 및 대기 스텁 모두에서 `ctx.i18n.onDidChange(cb)`를 구독하고 `dispose()` 시 자동 해제합니다.
  - 데스크톱 **애드온 관리** 또는 원격 웹 드로어 헤더의 `[ 한국어 | EN ]` 스위치를 전환하면 상태바 UI가 즉시 반영되고 연결된 Sidecar 설정에도 동기화되며, 15초 주기 설정 폴링이 호스트 언어를 되돌리지 않도록 보호했습니다.
- **최소 호스트 버전 상향 (`addon-manifest.v3.json`)**:
  - Tier-2 `segmented` 프리미티브 보장을 위해 `compatibility.minHostVersion`을 `"3.1.1"`에서 `"3.3.0"`으로 상향했습니다.

### 3. 검증 근거
- `node scripts/build-renderer.mjs`: **PASS** (`153,312 bytes`, `sha256: 1f90fb2bf83c721c4c85137e175bc35ea6e55e309411c654336199e5081b9c00`).
- `extenra --validate addon-manifest.v3.json`: **PASS** (`ok: true`, `version: "3.4.0"`, `minHostVersion: "3.3.0"`).
- `@extenra/sdk v3.3.0` 패리티 테스트(`REQUIRE_ADDONS_SDK=1`): **PASS 3/3** (`.ag-segmented` 렌더링, 세그먼트 클릭 전환, `host.setLocale('en' -> 'ko')` 실시간 전파 검증 포함).
- 2-OS GitHub Actions CI (`ubuntu-latest` + `windows-latest`, Node 20): static, unit, integration, security, 실제 Headless Chromium Shadow DOM E2E 및 설치 드라이런 전 항목 **100% PASS**.

---

# Release Notes — `v3.3.1` (2026-11-26)

> **Document Policy / 문서 작성 기준**
> - This single release note contains both the **English** and **Korean (한국어)** editions inline (never separated by external links).
> - Maintain a formal, objective technical tone throughout both editions.

---

## [English] `v3.3.1` Release Notes

### 1. Summary
`antigravity-statusbar` `v3.3.1` is a UI/UX polish patch release aligned with **Extenra** (formerly `antigravity-addons`) **`v3.2.1`**. It eliminates duplicate inline/toast notifications and redundant compaction controls, refines 2-row inline statusbar wrapping, cleans up Settings form fields, replaces modal-on-modal stacking with in-place Global Context Limits navigation, and unifies action button row alignment.

### 2. Key Changes
- **Inline Statusbar Deduplication, Wrapping & Compaction State (`bar-controller.mjs`, `bar-view.mjs`, `styles.mjs`)**:
  - `showNote()` omits the duplicate inline `.agy-inline-status-note` text whenever `hostPort.showToast()` succeeds, preserving inline note output solely as a fallback when host toasts are unavailable.
  - Hides the redundant disabled `'…'` `compact` button while a compaction progress badge (`Compacting…` / `Auto-compacting…` / `Resuming…`) is already visible.
  - Right-aligns `.agy-inline-right` (`margin-left: auto; justify-content: flex-end;`) with compact flex gaps and hides `:empty` note/addon containers to prevent dead gaps and awkward left-aligned 2nd-row wraps.
- **Settings Form Cleanup (`ui-schemas.mjs`)**:
  - Removes the duplicate `label` on `set-lang-select` (already titled by `set-lang-sec`).
  - Expands `set-compact-prompt` `textarea` from `rows: 3` to `rows: 4` so multi-line default prompts remain readable without clipping.
- **Zero Modal-on-Modal Navigation (`bar-controller.mjs`, `ui-schemas.mjs`, `i18n.mjs`)**:
  - Clicking **Global Context Limits…** from Settings switches in-place inside the same Settings view with a top **`← Back to Settings`** button across Desktop modal, Desktop inline Settings tab, and Remote Web Drawer (standalone Context Popup / Command Palette entry still opens a single modal cleanly).
- **Consistent Action Button Row Sizing (`ui-schemas.mjs`)**:
  - Wraps `gm-model-save-btn` (plus `gm-clear-session-btn`, `gm-use-current-model-btn`, and `set-open-global-btn`) in `.ag-row` containers so single buttons match the content-sized left-aligned button style of `[Apply][Reset]` instead of stretching 100% width.
- **Extenra SDK Parity Lookup (`test/integration/addon-v3-parity.test.mjs`)**:
  - Adds `@extenra/sdk` and `../extenra/packages/sdk/src/index.js` ahead of legacy `@antigravity-addons/sdk` candidates.

### 3. Verification
- `node scripts/build-renderer.mjs`: **PASS** (`151,824 bytes`, `sha256: d9db2704d67362826d140d8f0baa9c56ae9833fb9583ac17d97f9c3b6f70f831`).
- `extenra --validate addon-manifest.v3.json`: **PASS** (`ok: true`, `version: "3.3.1"`).
- `@extenra/sdk v3.2.1` parity tests (`REQUIRE_ADDONS_SDK=1`): **PASS 3/3**.
- 2-OS GitHub Actions CI (`ubuntu-latest` + `windows-latest`, Node 20): static, unit, integration, security, real Headless Chromium Shadow DOM E2E, and installer dry-run **100% PASS**.

---

## [한국어] `v3.3.1` 릴리즈 노트

### 1. 개요
`antigravity-statusbar` `v3.3.1`은 **Extenra**(구 `antigravity-addons`) **`v3.2.1`** 호스트 UI 업그레이드에 맞춘 상태바 UI/UX 개선 패치 릴리즈입니다. 인라인 상태바 중복 알림·줄바꿈 정렬·컴팩션 버튼 중복을 정리하고, 설정 모달 중복 라벨과 요약 문구 입력 높이를 개선했으며, 설정 → 전역 컨텍스트 한도 전환 시 중첩 모달을 없애고 버튼 크기·정렬을 통일했습니다.

### 2. 주요 변경 사항
- **인라인 상태바 중복 알림·줄바꿈·컴팩션 상태 정리 (`bar-controller.mjs`, `bar-view.mjs`, `styles.mjs`)**:
  - `showNote()`에서 `hostPort.showToast()`가 성공적으로 토스트를 띄우면 인라인 `.agy-inline-status-note` 중복 표시를 생략합니다(토스트 미지원 환경에서만 인라인 폴백 유지).
  - `컴팩션 중…` / `자동 컴팩션 중…` / `자동 재개 중…` 배지가 이미 표시될 때는 비활성 `'…'` `compact` 버튼을 숨겨 중복 표시를 제거했습니다.
  - `.agy-inline-right`에 `margin-left: auto; justify-content: flex-end;`와 컴팩트 간격을 적용하고 빈 컨테이너(`:empty`)를 숨겨 2줄 줄바꿈 시 우측 정렬과 불필요한 줄바꿈 방지를 개선했습니다.
- **설정 스키마 정리 (`ui-schemas.mjs`)**:
  - `set-lang-sec` 제목과 중복되던 `set-lang-select`의 `label`을 제거했습니다.
  - `set-compact-prompt` `textarea`를 `rows: 3`에서 `rows: 4`로 확대해 기본 한국어 요약 문구가 잘리지 않도록 보강했습니다.
- **중첩 모달(Modal-on-Modal) 제거 (`bar-controller.mjs`, `ui-schemas.mjs`, `i18n.mjs`)**:
  - 설정 화면에서 **전역 컨텍스트 한도 설정…** 클릭 시 두 번째 모달을 겹쳐 띄우지 않고 동일 설정 뷰 내부에서 인플레이스 전환하며 상단에 **`← 설정으로 돌아가기`** 버튼을 제공합니다(데스크톱 설정 모달·데스크톱 설정 인라인 탭·원격 웹 드로어 공통 적용).
- **전역 컨텍스트 한도 버튼 정렬 통일 (`ui-schemas.mjs`)**:
  - `gm-model-save-btn`(및 `gm-clear-session-btn`, `gm-use-current-model-btn`, `set-open-global-btn`)을 `row` 컨테이너로 감싸 위 카드의 `[적용][초기화]`와 버튼 크기·정렬을 통일했습니다.
- **Extenra SDK 패리티 탐색 지원 (`test/integration/addon-v3-parity.test.mjs`)**:
  - `@extenra/sdk` 및 `../extenra/packages/sdk/src/index.js` 경로를 우선 탐색하도록 보강했습니다.

### 3. 검증 근거
- `node scripts/build-renderer.mjs`: **PASS** (`151,824 bytes`, `sha256: d9db2704d67362826d140d8f0baa9c56ae9833fb9583ac17d97f9c3b6f70f831`).
- `extenra --validate addon-manifest.v3.json`: **PASS** (`ok: true`, `version: "3.3.1"`).
- `@extenra/sdk v3.2.1` 패리티 테스트(`REQUIRE_ADDONS_SDK=1`): **PASS 3/3**.
- 2-OS GitHub Actions CI (`ubuntu-latest` + `windows-latest`, Node 20): static, unit, integration, security, 실제 Headless Chromium Shadow DOM E2E 및 설치 드라이런 전 항목 **100% PASS**.

---

# Release Notes — `v3.3.0` (2026-11-26)

> **Document Policy / 문서 작성 기준**
> - This single release note contains both the **English** and **Korean (한국어)** editions inline (never separated by external links).
> - Maintain a formal, objective technical tone throughout both editions.

---

## [English] `v3.3.0` Release Notes

### 1. Summary
`antigravity-statusbar` `v3.3.0` completes the migration to **`AddonManifest.v3` + `AddonContextV3` API-First architecture** aligned with [`antigravity-addons`](https://github.com/jaeseongs95/antigravity-addons) **`v3.1.1+`**, provides the well-known **`host.statusbar`** delegation service for peer plugins, replaces plugin-owned remote Sidecar URL/token inputs and browser credential storage with the **Native Host `v3.1.1` centralized Remote Host Bridge**, and delivers localized 5h quota `HH:mm` reset times, expired-quota auto-refresh, and subagent model pill + focus pinning.

### 2. Key Changes
- **`AddonManifest.v3` + `AddonContextV3` API-First Migration (`addon-manifest.v3.json`, `ui-schemas.mjs`, `bar-controller.mjs`, `addon-host-adapter.mjs`, `bootstrap.mjs`, `styles.mjs`)**:
  - Replaces `addon-manifest.v2.json` with least-privilege `addon-manifest.v3.json` (`schemaVersion: 3`, `apiVersion: 3`, `compatibility.minHostVersion: "3.1.1"`, `permissions.net: { localLoopback: ["antigravity-sidecar"] }`, `settingsBridge`, and `permissions.services.provide: [{ name: "host.statusbar", allowedCallers: ["*"] }]`).
  - Removes manual popover/modal DOM views (`popover-view.mjs`, `global-limit-modal-view.mjs`), manual overlay coordinate math, and raw `hostProfileId` inspection.
  - Migrates Context Popup (`ctx.ui.openPopup`), Global Context Limits Modal (`ctx.ui.openModal`), and Desktop/Remote Web Unified Settings (`ctx.ui.registerSettingsPage` — inline Shadow DOM in Desktop Settings) to Tier-1/2 declarative schemas with ID-based in-place patching and `<=640px` mobile bottom-sheet layout.
  - Registers Tier-1 commands (`open-settings`, `open-global-limits`, `refresh-quota`, `compact-now`) and provides `host.statusbar` (`registerItem`/`updateItem`/`removeItem`) so peer plugins' `ctx.ui.registerStatusItem(...)` render inside the statusbar.
- **Native Host `v3.1.1` Centralized Remote Host Bridge (`addon-host-adapter.mjs`, `api-client.mjs`, `bootstrap.mjs`, `bar-controller.mjs`, `ui-schemas.mjs`, `i18n.mjs`)**:
  - Removes the plugin-owned "Remote Sidecar Connection" URL/`X-Statusbar-Token` input UI, `ctx.storage` credential persistence, `userApprovedHttps`, and direct remote HTTPS code paths.
  - Unifies Desktop and Remote Web on `ctx.net.fetch` (`localLoopback`) + `ctx.settingsBridge`, uses dynamic getters for `ctx.env.capabilities.hasRemoteHostBridge` / `hasLocalLoopback`, and subscribes to `ctx.events.on('host:remote-bridge-changed', ...)` for live connect/disconnect transitions.
  - Displays a read-only Host Bridge status badge and concise guidance (*"Open Addons → Host Bridge in the bottom-right drawer to connect your desktop host"*) on Remote Web when disconnected or receiving `ERR_REMOTE_HOST_NOT_CONNECTED`.
- **Quota Reset Time & Subagent UX Enhancements (`bar-view.mjs`, `bootstrap.mjs`, `ls-transport.mjs`, `telemetry-mapper.mjs`, `sidecar-entry.mjs`)**:
  - Shows localized `HH:mm` 5h quota reset time inline and full local timestamps in tooltips; bypasses the 15s quota cache automatically when a bucket `resetTime` has elapsed or on focus/visibility/click `forceRefresh`.
  - Adds a subagent model pill (`isSubagent`) and pins active subagent/main views accurately on click and focus transitions.

### 3. Verification
- `node d:\gemini\개발자\work\antigravity-addons\bin\addon-host.js --validate addon-manifest.v3.json`: **PASS** (`ok: true`, `minHostVersion: "3.1.1"`, `skippedCapabilities: []`).
- `@antigravity-addons/sdk v3.1.1` parity tests (`test/integration/addon-v3-parity.test.mjs`): **PASS 3/3** (Desktop, Remote Web `remoteBridgeConnected: false`, Remote Web `remoteBridgeConnected: true`).
- 2-OS GitHub Actions CI (`ubuntu-latest` + `windows-latest`, Node 20): static, unit, integration, security, real Headless Chromium Shadow DOM E2E, and installer dry-run **100% PASS**.

---

## [한국어] `v3.3.0` 릴리즈 노트

### 1. 개요
`antigravity-statusbar` `v3.3.0`은 [`antigravity-addons`](https://github.com/jaeseongs95/antigravity-addons) **`v3.1.1+`** 에 맞춰 **`AddonManifest.v3` + `AddonContextV3` API-First 구조**로 전면 전환하고, 다른 플러그인의 상태바 항목을 수용하는 **`host.statusbar` 서비스**를 제공하며, 플러그인 독자 원격 Sidecar URL/토큰 입력 UI와 저장소를 제거하고 **Native Host `v3.1.1` 중앙 관리형 통합 원격 브리지**로 단순화한 마이너 릴리즈입니다. 함께 5시간 한도 로컬 `HH:mm` 초기화 시각 표시, 만료 한도 자동 갱신, 서브에이전트 모델 배지 및 포커스 고정 기능을 포함합니다.

### 2. 주요 변경 사항
- **`AddonManifest.v3` + `AddonContextV3` API-First 전환 (`addon-manifest.v3.json`, `ui-schemas.mjs`, `bar-controller.mjs`, `addon-host-adapter.mjs`, `bootstrap.mjs`, `styles.mjs`)**:
  - `addon-manifest.v2.json`을 최소 권한 `addon-manifest.v3.json`(`schemaVersion: 3`, `apiVersion: 3`, `compatibility.minHostVersion: "3.1.1"`, `permissions.net: { localLoopback: ["antigravity-sidecar"] }`, `settingsBridge`, `permissions.services.provide: [{ name: "host.statusbar", allowedCallers: ["*"] }]`)으로 교체했습니다.
  - 수동 팝오버/모달 DOM 뷰(`popover-view.mjs`, `global-limit-modal-view.mjs`), 수동 좌표 배치 코드, 원시 `hostProfileId` 분기를 제거했습니다.
  - 컨텍스트 상세 팝업(`ctx.ui.openPopup`), 전역 한도 모달(`ctx.ui.openModal`), 데스크톱·원격 웹 통합 설정 페이지(`ctx.ui.registerSettingsPage` — Desktop Settings 인라인 본문 렌더링 지원)를 Tier-1/2 선언형 스키마와 ID 인플레이스 패치, 모바일(`<=640px`) 바텀시트 자동 전환으로 구현했습니다.
  - Tier-1 명령(`open-settings`, `open-global-limits`, `refresh-quota`, `compact-now`)을 등록하고 `host.statusbar`(`registerItem`/`updateItem`/`removeItem`) 서비스를 제공해 타 플러그인의 `ctx.ui.registerStatusItem(...)` 호출을 상태바에 통합 렌더링합니다.
- **Native Host `v3.1.1` 중앙 관리형 통합 원격 브리지 전환 (`addon-host-adapter.mjs`, `api-client.mjs`, `bootstrap.mjs`, `bar-controller.mjs`, `ui-schemas.mjs`, `i18n.mjs`)**:
  - 상태바 설정 화면의 플러그인 독자 "원격 Sidecar 연결"(URL + `X-Statusbar-Token`) 입력 UI, `ctx.storage` 자격 증명 저장소, `userApprovedHttps` 및 독자 원격 HTTPS 직결 경로를 모두 제거했습니다.
  - 데스크톱과 원격 웹 모두 동일한 `ctx.net.fetch`(`localLoopback`) + `ctx.settingsBridge` 단일 경로로 통합하고, `ctx.env.capabilities.hasRemoteHostBridge`/`hasLocalLoopback` 동적 getter와 `ctx.events.on('host:remote-bridge-changed', ...)` 구독으로 연결·해제 즉시 상태를 갱신합니다.
  - 원격 웹 미연결 또는 `ERR_REMOTE_HOST_NOT_CONNECTED` 상태에서는 입력 폼 대신 읽기 전용 배지와 *"원격 웹 우측 하단 Addons → Host Bridge 탭에서 데스크톱 호스트를 연결하세요."* 안내만 표시합니다.
- **할당량 초기화 시각 및 서브에이전트 UX 개선 (`bar-view.mjs`, `bootstrap.mjs`, `ls-transport.mjs`, `telemetry-mapper.mjs`, `sidecar-entry.mjs`)**:
  - 5시간 한도 옆에 로컬 `HH:mm` 초기화 시각을 표시하고 툴팁에 로컬 전체 일시를 제공하며, 초기화 시각 경과·창 포커스 복귀·클릭 시 15초 캐시를 우회해 즉시 강제 갱신합니다.
  - 서브에이전트 대화 뷰에 모델 배지를 표시하고 클릭·포커스 전환 시 대상 세션을 안정적으로 고정합니다.

### 3. 검증 근거
- `addon-host --validate addon-manifest.v3.json`: **PASS** (`ok: true`, `minHostVersion: "3.1.1"`, `skippedCapabilities: []`).
- `@antigravity-addons/sdk v3.1.1` 패리티 테스트(`test/integration/addon-v3-parity.test.mjs`): **PASS 3/3** (Desktop, Remote Web `remoteBridgeConnected: false`, Remote Web `remoteBridgeConnected: true`).
- 2-OS GitHub Actions CI (`ubuntu-latest` + `windows-latest`, Node 20): static, unit, integration, security, 실제 Headless Chromium Shadow DOM E2E 및 설치 드라이런 전 항목 **100% PASS**.

---

# Release Notes — `v3.2.0` (2026-11-25)

> **Document Policy / 문서 작성 기준**
> - This single release note contains both the **English** and **Korean (한국어)** editions inline (never separated by external links).
> - Maintain a formal, objective technical tone throughout both editions.

---

## [English] `v3.2.0` Release Notes

### 1. Summary
`antigravity-statusbar` `v3.2.0` upgrades the plugin to **`trustLevel: "trusted"`** and adds full **Remote Web (`antigravity-remote-web`) support** aligned with [`antigravity-addons`](https://github.com/jaeseongs95/antigravity-addons) `v2.5.3+`. Instead of rewriting `runtime/statusbar-renderer.js` on every Sidecar launch, the installer now generates a 100% static, immutable, credential-free renderer bundle (preventing `ERR_RENDERER_SHA256_MISMATCH`), Desktop Sidecar credentials flow exclusively through host `settingsBridge`, and Remote Web users configure their loopback HTTP or HTTPS Sidecar connection locally in the browser via `addonHost.saveSettings(...)`.

### 2. Key Changes
- **`AddonManifest.v2` Trusted + Remote Web Support (`addon-manifest.v2.json`, `package.json`, `plugin.json`)**:
  - Promotes `trustLevel` from `"restricted"` to `"trusted"` and declares `settingsBridge: { fileName: "antigravity-statusbar-runtime.json", maxBytes: 16384 }`.
  - Updates `compatibility.hostProfiles` to `["antigravity-desktop", "antigravity-remote-web"]`, removes `excludeHostProfiles`, and adds `anchor: "status-bar"` to `antigravity-statusbar.root`.
- **Immutable Static Renderer & `settingsBridge` Runtime Delivery (`scripts/install-plugin.mjs`, `src/adapters/antigravity/addon/bundle-builder.mjs`, `src/adapters/antigravity/addon/runtime-publisher.mjs`, `src/adapters/antigravity/sidecar-entry.mjs`)**:
  - `scripts/install-plugin.mjs` writes a deterministic, credential-free `renderAddonRendererBundle()` to `runtime/statusbar-renderer.js` on both `atomic-rename` and `in-place-fallback` installs.
  - Introduces `createSettingsBridgePublisher` (`RendererPublisherPort` LSP) and `resolveConfinedSettingsBridgeTarget` (enforcing `HOST_DATA_DIR` confinement, rejecting reserved host files and symlinks, atomic `0o600` publish, and `teardown()`/`teardownSync()` standby scrubbing).
  - `startSidecar` publishes exclusively to `ANTIGRAVITY_ADDON_HOST_DATA_DIR/antigravity-statusbar-runtime.json` (`~/.gemini/antigravity/antigravity-statusbar-runtime.json` by default) so `runtime/statusbar-renderer.js` SHA-256 remains 100% unchanged across Sidecar restarts and shutdowns.
  - Adds `resolvePreferredSidecarPort(env)` supporting optional fixed loopback port (`STATUSBAR_SIDECAR_PORT` / `ANTIGRAVITY_SIDECAR_WEB_PORT` / `ANTIGRAVITY_SIDECAR_PORT`, `[1024, 65535]`) with automatic `EADDRINUSE` fallback to ephemeral port `0`.
- **Remote Web (`antigravity-remote-web`) Runtime, Anchor Fallback & Connection UI (`src/adapters/antigravity/addon/ports.mjs`, `addon-host-adapter.mjs`, `api-client.mjs`, `bootstrap.mjs`, `bar-controller.mjs`, `bar-view.mjs`, `popover-view.mjs`, `i18n.mjs`, `styles.mjs`)**:
  - Extends `RendererHostPort` and `createAddonHostAdapter` to forward `getSettings`, `onSettingsChange`, and `saveSettings`, and supports `mountSlot(null)` (`{}` on v2 hosts) for host `anchor: "status-bar"` / `#remote-addon-host-slot-dock` fallback when `[data-testid="agent-input-box"]` is absent (styled via owner-CSS `.agy-remote-dock`).
  - Extends `createSidecarApiClient` with unconfigured startup mode (`isConfigured()`, `configure()`, `clearConnection()`), `allowRemoteHttps: true` validation (loopback HTTP always; `https://` without embedded credentials/query/hash on Remote Web), and 401/403 disconnect handling.
  - Replaces the v3.1.4 Remote Web fail-closed block in `bootstrap.mjs` with dual-profile support: Desktop consumes live `settingsBridge` updates (standby → active → port/token rotation → standby), while Remote Web ignores `persistence === "packed-initial"` snapshots, boots with zero fetches when unconfigured, and persists user-entered URL + token strictly in browser `localStorage` via `addonHost.saveSettings(...)`.
  - Adds a localized (EN/KO) **Remote Sidecar Connection** card inside the Settings tab on Remote Web (hidden on Desktop) with URL input, password token input, Connect/Disconnect buttons, and status/error feedback.
- **Subagent & Side-Question Session Pinning Fix (`src/adapters/antigravity/addon/bootstrap.mjs`, `src/adapters/antigravity/addon/bar-controller.mjs`)**:
  - Fixes a defect where viewing a subagent (`[data-testid="subagent-tab-conversation"]`) or side-question (`[data-testid="side-question-tab-conversation"]`) tab caused the statusbar metrics to jump erratically ("stock-chart fluctuation") across parallel agents every second: `bootstrap.mjs` previously matched only `[data-testid="conversation-view"]`, falling back to `agent-input-box` (no `data-cascade-id`), which caused `bar-controller.mjs` to fall back to `sharedState.fallbackSessionId` as it was continuously overwritten by the globally most-recently-updated trajectory in `/api/sessions`.
  - Resolves the nearest `data-cascade-id` ancestor/conversation container across `conversation-view`, `subagent-tab-conversation`, and `side-question-tab-conversation` (supporting nested subagents where the innermost ID wins, single-pane sibling layouts, and multi-pane `pointerdown`/`focusin` switching).
  - Hardens `bar-controller.mjs` to fail closed inside unattributed subagent/side-question views (clearing stale snapshots instead of falling back to another session), rejects mismatched `snap.sessionId` responses, and updates `fallbackSessionId` selection (used in Remote Web dock / unattributed views) to prefer the latest non-subagent session without interrupting explicitly pinned views.
- **Security & Deployment Notes**:
  - **NEVER** pass `--include-settings-snapshots` to `addon-host --build-remote`; doing so would inline Desktop runtime tokens into `antigravity-remote.user.js`/`bookmarklet.txt`.
  - Recommended deployment order: `npm run install-plugin` → `node bin/addon-host.js --register <manifest>` → `node bin/addon-host.js trust approve antigravity-statusbar` → `node bin/addon-host.js --build-remote --out-dir <remote-dist>`.
  - Note: Direct `fetch` from `https://antigravity.google.com` to loopback/HTTPS Sidecar endpoints depends on live site `connect-src` CSP and browser PNA policy and should be verified on the live site after deployment.

### 3. Verification
- Verified on 2-OS GitHub Actions CI (`ubuntu-latest` + `windows-latest`, Node 20) across `test:static`, `test:unit` (including `TC-UNIT-06b` subagent/side-question pinning & fail-closed isolation), `test:integration` (including `TC-ADDON-10a` Desktop `settingsBridge` live rotation, `TC-ADDON-10b` Remote Web E2E + `packed-initial` rejection + `status-bar` dock fallback, `TC-ADDON-11` configurable port + `EADDRINUSE` fallback, `TC-ADDON-12` bundled subagent session pinning, and byte-for-byte SHA-256 immutability of installed `runtime/statusbar-renderer.js`), `test:security`, `test:ui` (real Headless Chromium/Edge Shadow DOM E2E), and `install-plugin.mjs --dry-run`.

---

## [한국어] `v3.2.0` 릴리즈 노트

### 1. 개요
`antigravity-statusbar` `v3.2.0`은 [`antigravity-addons`](https://github.com/jaeseongs95/antigravity-addons) `v2.5.3+` 규격에 맞춰 플러그인을 **`trustLevel: "trusted"`(신뢰 승인)**로 승격하고 **원격 웹(`antigravity-remote-web`) 정식 지원**을 추가한 마이너 릴리즈입니다. Sidecar가 기동할 때마다 `runtime/statusbar-renderer.js`를 덮어쓰던 기존 방식을 폐지하고 설치 시 100% 정적·불변·무자격증명 렌더러 번들을 고정 생성하여 `ERR_RENDERER_SHA256_MISMATCH`를 원천 차단했습니다. 데스크톱은 호스트 `settingsBridge`로 실시간 연결 정보를 전달받으며, 원격 웹은 설정 탭의 연결 UI에서 브라우저 로컬 저장소(`addonHost.saveSettings`)로 루프백 HTTP 또는 HTTPS Sidecar에 연결합니다.

### 2. 주요 변경 사항
- **`AddonManifest.v2` 신뢰 승인 및 원격 웹 선언 (`addon-manifest.v2.json`, `package.json`, `plugin.json`)**:
  - `trustLevel`을 `"restricted"`에서 `"trusted"`로 승격하고 `settingsBridge: { fileName: "antigravity-statusbar-runtime.json", maxBytes: 16384 }`를 선언했습니다.
  - `compatibility.hostProfiles`를 `["antigravity-desktop", "antigravity-remote-web"]`로 확장하고 `excludeHostProfiles`를 제거했으며, `antigravity-statusbar.root` 슬롯에 `anchor: "status-bar"`를 추가했습니다.
- **불변 정적 렌더러 및 `settingsBridge` 런타임 전달 (`scripts/install-plugin.mjs`, `src/adapters/antigravity/addon/bundle-builder.mjs`, `src/adapters/antigravity/addon/runtime-publisher.mjs`, `src/adapters/antigravity/sidecar-entry.mjs`)**:
  - `scripts/install-plugin.mjs`가 `atomic-rename`과 `in-place-fallback` 모든 경로에서 결정론적·무자격증명 `renderAddonRendererBundle()`를 `runtime/statusbar-renderer.js`에 기록합니다.
  - `createSettingsBridgePublisher`(`RendererPublisherPort` LSP)와 `resolveConfinedSettingsBridgeTarget`을 도입해 `HOST_DATA_DIR` 경로 격리, 호스트 예약 파일·심볼릭 링크 차단, `0o600` 원자적 쓰기, `teardown()`/`teardownSync()` 시 `mode: "standby"` 회수를 보장합니다.
  - `startSidecar`는 `ANTIGRAVITY_ADDON_HOST_DATA_DIR/antigravity-statusbar-runtime.json`(기본 `~/.gemini/antigravity/antigravity-statusbar-runtime.json`)에만 기록하므로 Sidecar 기동·종료 전반에 걸쳐 `runtime/statusbar-renderer.js`의 SHA-256 해시가 단 1바이트도 변하지 않습니다.
  - 선택적 고정 루프백 포트(`STATUSBAR_SIDECAR_PORT` / `ANTIGRAVITY_SIDECAR_WEB_PORT` / `ANTIGRAVITY_SIDECAR_PORT`, `[1024, 65535]`)를 해석하는 `resolvePreferredSidecarPort(env)`와 포트 충돌(`EADDRINUSE`) 시 임시 포트(`0`) 자동 폴백을 추가했습니다.
- **원격 웹(`antigravity-remote-web`) 런타임·앵커 폴백·연결 UI (`src/adapters/antigravity/addon/ports.mjs`, `addon-host-adapter.mjs`, `api-client.mjs`, `bootstrap.mjs`, `bar-controller.mjs`, `bar-view.mjs`, `popover-view.mjs`, `i18n.mjs`, `styles.mjs`)**:
  - `RendererHostPort`와 `createAddonHostAdapter`가 `getSettings`/`onSettingsChange`/`saveSettings`를 전달하고, 원격 웹 DOM에 `[data-testid="agent-input-box"]`가 없을 때 `mountSlot(null)`(v2 `{}`)로 호스트 `anchor: "status-bar"` / `#remote-addon-host-slot-dock`에 폴백 마운트(`.agy-remote-dock` 스타일)합니다.
  - `createSidecarApiClient`에 미설정 기동 모드(`isConfigured()`, `configure()`, `clearConnection()`), `allowRemoteHttps: true` 검증(루프백 HTTP 상시 허용, 원격 웹에서 자격증명·쿼리·해시 없는 `https://` 허용), 401/403 연결 해제 처리를 추가했습니다.
  - `bootstrap.mjs`의 v3.1.4 원격 웹 일괄 차단 가드를 이중 프로필 지원으로 대체했습니다. 데스크톱은 `settingsBridge` 실시간 상태(standby → active → 포트/토큰 로테이션 → standby)를 소비하고, 원격 웹은 `persistence === "packed-initial"` 스냅샷을 심층 방어로 무시하며 미설정 시 네트워크 요청 0건으로 기동합니다.
  - 원격 웹 설정 탭에 한/영 로컬라이징된 **원격 Sidecar 연결** 카드(URL 입력, 비밀번호 토큰 입력, 연결/연결 해제 버튼, 상태·오류 피드백)를 추가했습니다(데스크톱에서는 숨김).
- **서브에이전트·사이드 질문 세션 고정 결함 수정 (`src/adapters/antigravity/addon/bootstrap.mjs`, `src/adapters/antigravity/addon/bar-controller.mjs`)**:
  - 서브에이전트 탭(`[data-testid="subagent-tab-conversation"]`)이나 사이드 질문 탭(`[data-testid="side-question-tab-conversation"]`)에서 상태바 컨텍스트 수치가 병렬 에이전트 활동에 따라 매 초 다른 대화 수치로 오르내리던(주식그래프 현상) 결함을 근본 수정했습니다. 기존 `bootstrap.mjs`가 `[data-testid="conversation-view"]`만 탐색해 `data-cascade-id`가 없는 `agent-input-box`로 폴백했고, `bar-controller.mjs`가 `/api/sessions`의 전역 최신 세션(`fallbackSessionId`)을 그대로 따라가며 발생하던 문제입니다.
  - `conversation-view`, `subagent-tab-conversation`, `side-question-tab-conversation` 전반에서 가장 가까운 `data-cascade-id` 조상/컨테이너를 해석하도록 개선했습니다(중첩 서브에이전트 내부 우선, 단일 패널 형제 레이아웃 지원, 멀티 패널 `pointerdown`/`focusin` 전환 포함).
  - `data-cascade-id`가 아직 없는 서브에이전트·사이드 질문 뷰에서는 전역 폴백 세션으로 빠지지 않고 Fail-Closed(이전 스냅샷 초기화) 처리하며, 응답 `snap.sessionId` 불일치를 차단하고, 폴백 모드(원격 웹 독 등)에서는 비서브에이전트(`!isSubagent`) 세션을 우선 선택하도록 보강했습니다.
- **보안 및 배포 유의 사항**:
  - `addon-host --build-remote` 실행 시 `--include-settings-snapshots` 플래그를 **절대** 함께 사용하지 마십시오(데스크톱 런타임 토큰이 원격 웹 산출물에 평문 삽입될 수 있습니다).
  - 권장 배포 순서: `npm run install-plugin` → `node bin/addon-host.js --register <manifest>` → `node bin/addon-host.js trust approve antigravity-statusbar` → `node bin/addon-host.js --build-remote --out-dir <remote-dist>`.
  - 참고: `https://antigravity.google.com` 실사이트에서의 루프백/HTTPS `fetch` 허용 여부는 사이트 `connect-src` CSP와 브라우저 PNA 정책에 따라 달라지므로 배포 후 실브라우저 검증이 필요합니다.

### 3. 검증 근거
- 2-OS GitHub Actions CI (`ubuntu-latest` + `windows-latest`, Node 20): `test:static`, `test:unit`(`TC-UNIT-06b` 서브에이전트·사이드 질문 세션 고정 및 Fail-Closed 격리 포함), `test:integration`(`TC-ADDON-10a` 데스크톱 `settingsBridge` 실시간 전환, `TC-ADDON-10b` 원격 웹 E2E·`packed-initial` 차단·`status-bar` 독 폴백, `TC-ADDON-11` 고정 포트·`EADDRINUSE` 폴백, `TC-ADDON-12` 번들 렌더러 서브에이전트 고정, 설치된 `runtime/statusbar-renderer.js` SHA-256 불변성 포함), `test:security`, `test:ui`(실제 Headless Chromium/Edge Shadow DOM E2E), `install-plugin.mjs --dry-run` 전 항목 검증 완료.

---

# Release Notes — `v3.1.5` (2026-11-24)

> **Document Policy / 문서 작성 기준**
> - This single release note contains both the **English** and **Korean (한국어)** editions inline (never separated by external links).
> - Maintain a formal, objective technical tone throughout both editions.

---

## [English] `v3.1.5` Release Notes

### 1. Summary
`antigravity-statusbar` `v3.1.5` eliminates leftover `.antigravity-statusbar.staging.*` and `plugin_data/.antigravity-statusbar.staging.*` directory pollution caused by creating installer staging directories inside the host-watched `~/.gemini/config/plugins/` directory on Windows, adds cross-filesystem `EXDEV` handling and retryable cleanup, and updates host project documentation references to [`antigravity-addons`](https://github.com/jaeseongs95/antigravity-addons) (formerly `antigravity-native-addon-host`).

### 2. Defect Fixes & Changes
- **Installer Staging & Backup Isolation Outside `plugins/` (`scripts/install-plugin.mjs`)**:
  - Previously, `installPlugin` created `.antigravity-statusbar.staging.<pid>.<ts>` and `.antigravity-statusbar.old.<pid>.<ts>` directly inside `parentDir` (`~/.gemini/config/plugins/`). While the Antigravity host was running on Windows, its plugin watcher discovered the temporary staging folder, created `plugin_data/.antigravity-statusbar.staging.*`, and opened handles under `staging/sidecars/`, causing the subsequent `fs.rm` cleanup in `in-place-fallback` mode to fail silently and leave stranded staging folders behind.
  - Introduces `resolveInstallWorkParent()` to place a single temporary `workRoot` (`staging/` and `backup/`) outside `parentDir`: prefers `os.tmpdir()` when on the same filesystem for atomic `fs.rename`, falls back to a writable same-filesystem `path.dirname(parentDir)` (e.g., `~/.gemini/config`) on cross-filesystem `/tmp` (such as Linux `tmpfs`), and handles `EXDEV` alongside `EPERM`/`EBUSY`/`EACCES` via safe `in-place-fallback`.
  - Cleans up `workRoot` deterministically in `finally` with `{ recursive: true, force: true, maxRetries: 5, retryDelay: 100 }` while preserving `backupDir` intact if a catastrophic swap + restore double-failure occurs.
- **Regression Tests (`test/unit/p0-hardening-tdd.test.mjs`, `test/integration/antigravity-adapter.test.mjs`)**:
  - Adds `TC-P0-06b` covering `resolveInstallWorkParent` (same-fs `tmpDir`, cross-fs writable/unwritable grandparent), simulated `EBUSY` and `EXDEV` fallbacks verifying zero staging/backup directories ever appear inside `plugins/`, complete `workRoot` cleanup, `data/settings.json` preservation, and backup preservation on catastrophic restore failure.
  - Extends `test/integration/antigravity-adapter.test.mjs` to assert zero leftover staging/backup entries in `parentDir` after install.
- **Host Project Rename Alignment (`README.md`, `README.ko.md`, `docs/ARCHITECTURE_V3.md`, `docs/TEST_CASES.md`, `src/adapters/antigravity/addon/bundle-builder.mjs`, `test/integration/addon-runtime.test.mjs`)**:
  - Updates documentation and comment references from `antigravity-native-addon-host` to [`antigravity-addons`](https://github.com/jaeseongs95/antigravity-addons) (compatible with `v2.3.0`–`v2.5.1+`) while preserving backward-compatible `addon-host` CLI commands and `AddonManifest.v2` schema URI.

### 3. Verification
- Verified on 2-OS GitHub Actions CI (`ubuntu-latest` + `windows-latest`, Node 20) across `test:static`, `test:unit` (including `TC-P0-06b`), `test:integration`, `test:security`, `test:ui`, and `install-plugin.mjs --dry-run`.

---

## [한국어] `v3.1.5` 릴리즈 노트

### 1. 개요
`antigravity-statusbar` `v3.1.5`는 Windows에서 `npm run install-plugin` 실행 시 호스트가 감시하는 `~/.gemini/config/plugins/` 내부에 임시 스테이징 폴더를 생성해 `.antigravity-statusbar.staging.*` 잔여 폴더와 `plugin_data/.antigravity-statusbar.staging.*` 폴더가 누적되던 결함을 근본 수정하고, 크로스 파일시스템(`EXDEV`) 폴백과 재시도 정리를 보강했으며, 호스트 프로젝트 명칭 변경([`antigravity-addons`](https://github.com/jaeseongs95/antigravity-addons), 구 `antigravity-native-addon-host`)에 맞춰 문서를 갱신한 패치 릴리즈입니다.

### 2. 주요 결함 수정 및 변경 사항
- **설치 스테이징·백업 디렉터리 `plugins/` 외부 격리 (`scripts/install-plugin.mjs`)**:
  - 기존 구현은 `parentDir`(`~/.gemini/config/plugins/`) 바로 아래에 `.antigravity-statusbar.staging.<pid>.<ts>` 및 `.antigravity-statusbar.old.<pid>.<ts>`를 생성했습니다. Windows에서 Antigravity 호스트가 실행 중인 상태로 설치하면 호스트의 플러그인 감시기가 임시 스테이징 폴더를 플러그인으로 인식해 `plugin_data/.antigravity-statusbar.staging.*`를 생성하고 `staging/sidecars/` 핸들을 점유함으로써 `in-place-fallback` 종료 시 `fs.rm` 정리가 무음 실패하며 잔여 폴더가 남는 결함이 발생했습니다.
  - `resolveInstallWorkParent()`를 도입해 단일 임시 작업 루트(`workRoot` 하위 `staging/`·`backup/`)를 항상 `parentDir`(`plugins/`) 외부에 생성하도록 변경했습니다. 동일 파일시스템이면 `os.tmpdir()`를 우선 사용해 원자적 `fs.rename`을 유지하고, Linux `tmpfs` 등 `/tmp`가 다른 파일시스템인 경우 쓰기 가능한 동일 파일시스템 상위 디렉터리(`~/.gemini/config` 등)를 선택하며, 불가 시 `EXDEV`도 `EPERM`/`EBUSY`/`EACCES`와 함께 안전한 `in-place-fallback`으로 처리합니다.
  - `finally` 블록에서 `{ recursive: true, force: true, maxRetries: 5, retryDelay: 100 }`으로 임시 작업 루트를 일관 정리하며, 교체·복구가 모두 실패한 치명적 오류 시에는 사용자 `data/` 보존을 위해 `backupDir`을 삭제하지 않고 유지합니다.
- **회귀 테스트 추가 (`test/unit/p0-hardening-tdd.test.mjs`, `test/integration/antigravity-adapter.test.mjs`)**:
  - `TC-P0-06b`를 신설해 `resolveInstallWorkParent`(동일 파일시스템 `tmpDir`, 크로스 파일시스템 상위 폴더 쓰기 가능/불가) 및 시뮬레이션 `EBUSY`/`EXDEV` 폴백 중·후 `plugins/` 내부에 스테이징·백업 폴더가 단 한 번도 생성되지 않음, `workRoot` 완전 정리, `data/settings.json` 보존, 복구 실패 시 `backupDir` 보존을 검증합니다.
  - `test/integration/antigravity-adapter.test.mjs` 설치 통합 테스트에 설치 후 `parentDir` 잔여 항목 0건 검증을 추가했습니다.
- **호스트 프로젝트 개명 반영 (`README.md`, `README.ko.md`, `docs/ARCHITECTURE_V3.md`, `docs/TEST_CASES.md`, `src/adapters/antigravity/addon/bundle-builder.mjs`, `test/integration/addon-runtime.test.mjs`)**:
  - 문서 및 주석의 호스트 프로젝트 참조를 [`antigravity-addons`](https://github.com/jaeseongs95/antigravity-addons)(구 `antigravity-native-addon-host`, `v2.3.0`~`v2.5.1+` 호환)로 갱신했습니다. 하위 호환되는 `addon-host` CLI 명령과 `AddonManifest.v2` 스키마 URI는 그대로 유지합니다.

### 3. 검증 근거
- 2-OS GitHub Actions CI (`ubuntu-latest` + `windows-latest`, Node 20): `test:static`, `test:unit`(`TC-P0-06b` 포함), `test:integration`, `test:security`, `test:ui`, `install-plugin.mjs --dry-run` 전 항목 검증 완료.

---

# Release Notes — `v3.1.4` (2026-11-24)

> **Document Policy / 문서 작성 기준**
> - This single release note contains both the **English** and **Korean (한국어)** editions inline (never separated by external links).
> - Maintain a formal, objective technical tone throughout both editions.

---

## [English] `v3.1.4` Release Notes

### 1. Summary
`antigravity-statusbar` `v3.1.4` aligns the plugin with `antigravity-native-addon-host` **`v2.3.0`** by declaring explicit Desktop-only host profile isolation (preventing Remote Web auto-inclusion from baking ephemeral Sidecar loopback tokens into Remote Web UserScript/bookmarklet artifacts), adding a fail-closed `addonHost.hostProfileId` runtime guard, refining the auto-resume continuation prompt so it does not assume external summary-context artifacts, and updating test coverage to mirror `v2.2.0`/`v2.3.0` host kernel contracts.

### 2. Changes
- **Auto-Resume Prompt Tool-Neutrality Fix (`src/core/model/context-policy.mjs`, `test/unit/p0-hardening-tdd.test.mjs`)**:
  - Removes the assumption of an external summary-context artifact (`"요약 컨텍스트"` / `"the compaction summary"`) from `buildAutoResumePrompt` (`ko` and `en`), instructing the agent instead to check the current conversation and actual workspace state before continuing from where it left off (or briefly confirming completion if already finished).
  - Adds unit regression `TC-P0-00f` verifying both `ko` and `en` prompts.
- **Desktop-Only `AddonManifest.v2` Isolation (`addon-manifest.v2.json`)**:
  - Adds `"hostProfiles": ["antigravity-desktop"]` and `"excludeHostProfiles": ["antigravity-remote-web"]` and raises `"minHostVersion"` from `"2.0.0"` to `"2.3.0"` (the first host release whose strict `addon-manifest.v2.schema.json` accepts `hostProfiles` / `excludeHostProfiles`).
  - Prevents `antigravity-native-addon-host --build-remote` (whose `antigravity-remote-web` profile inherits `compatibleHostProfiles: ["antigravity-desktop"]`) from auto-packing `runtime/statusbar-renderer.js` with live per-process loopback URL + 256-bit Sidecar bearer tokens or permanently embedding the standby stub.
  - Intentionally retains `trustLevel: "restricted"` without enabling `settingsBridge` or `configBridge`: the headless Sidecar regenerates `runtime/statusbar-renderer.js` with a fresh ephemeral token on every launch (making static `trusted` SHA-256 pinning incompatible) and already manages `data/settings.json` atomically via `proper-lockfile` + `write-file-atomic`.
- **Defense-in-Depth Runtime Guard (`src/adapters/antigravity/addon/addon-host-adapter.mjs`, `src/adapters/antigravity/addon/bootstrap.mjs`, `src/adapters/antigravity/addon/bundle-builder.mjs`)**:
  - Forwards `addonHost.hostProfileId` (trimmed string or `null`) through `createAddonHostAdapter`.
  - Fails closed at the entry of both `startAddonStatusbar` and `startStandbyStatusbar` whenever `hostPort.hostProfileId === 'antigravity-remote-web'`, returning frozen no-op handles with zero slot mounts, zero style injections, zero `window.statusbarAddons` exposure, zero timers/observers/listeners, and zero loopback `fetch` calls.
- **Host `v2.2.0`/`v2.3.0` Test Parity & Documentation (`test/static/boundary.test.mjs`, `test/unit/addon-manifest.test.mjs`, `test/integration/addon-runtime.test.mjs`, `test/integration/antigravity-adapter.test.mjs`, `README.md`, `README.ko.md`, `docs/ARCHITECTURE_V3.md`, `docs/TEST_CASES.md`)**:
  - Updates `TC-ADDON-01` and `TC-ADDON-03` for `v2.3.0` schema fields (`hostProfiles`, `excludeHostProfiles`, `settingsBridge`/`configBridge` awareness) and `hostProfileId` forwarding.
  - Updates `TC-ADDON-09` to mirror `v2.2.0+` centered `<dialog>` defaults and the `I10` dispose invariant (running `onDispose` callbacks before marking the handle disposed so `unmountSlot`/`removeStyle` succeed without `ERR_PLUGIN_HANDLE_DISPOSED`).
  - Adds `TC-ADDON-10` verifying fail-closed Remote Web behavior for both active and standby bundles plus static bundle hygiene.
  - Documents the `addon-host --register` manifest refresh step in `README.md` and `README.ko.md`.

### 3. Verification
- Verified on 2-OS GitHub Actions CI (`ubuntu-latest` + `windows-latest`, Node 20) across `test:static`, `test:unit`, `test:integration` (including `TC-ADDON-09` & `TC-ADDON-10`), `test:security`, `test:ui`, and `install-plugin.mjs --dry-run`.

---

## [한국어] `v3.1.4` 릴리즈 노트

### 1. 개요
`antigravity-statusbar` `v3.1.4`는 `antigravity-native-addon-host` **`v2.3.0`** 릴리즈에 맞춰 데스크톱 전용 호스트 프로필 격리(Remote Web 자동 포함으로 인한 Sidecar 임시 토큰 유출·고장 차단)를 매니페스트와 런타임 양쪽에 적용하고, 자동 재개 프롬프트에서 외부 요약 컨텍스트 전제를 제거했으며, `v2.2.0`/`v2.3.0` 호스트 커널 계약에 맞춰 테스트와 문서를 정합화한 호환성 패치 릴리즈입니다.

### 2. 주요 변경 사항
- **자동 재개 프롬프트 외부 요약 컨텍스트 전제 제거 (`src/core/model/context-policy.mjs`, `test/unit/p0-hardening-tdd.test.mjs`)**:
  - `buildAutoResumePrompt`(`ko`/`en`)에서 외부 도구·요약 산출물 존재를 전제하는 `"요약 컨텍스트를 참고해"` / `"using the compaction summary"` 표현을 제거하고, 어떤 환경에서도 유효하도록 **현재 대화 내용과 실제 작업 상태를 확인해** 중단된 지점부터 이어가도록 수정했습니다(완료 상태 시 짧은 완료 확인 조건 유지).
  - 한·영 프롬프트 회귀 테스트 `TC-P0-00f`를 추가했습니다.
- **데스크톱 전용 `AddonManifest.v2` 격리 (`addon-manifest.v2.json`)**:
  - `compatibility`에 `"hostProfiles": ["antigravity-desktop"]`과 `"excludeHostProfiles": ["antigravity-remote-web"]`을 명시하고, 해당 필드를 허용하는 최소 호스트 버전인 `"minHostVersion": "2.3.0"`으로 상향했습니다.
  - `antigravity-native-addon-host v2.3.0`의 `antigravity-remote-web` 프로필이 `compatibleHostProfiles: ["antigravity-desktop"]`을 상속함에 따라 `addon-host --build-remote` 실행 시 `runtime/statusbar-renderer.js`가 자동 포함되는 문제를 차단했습니다(데스크톱 실행 중 빌드 시 프로세스별 임시 256-bit Sidecar 토큰·루프백 포트가 Remote Web 산출물에 고정되거나, 종료 상태 빌드 시 대기 스텁이 영구 박제되는 현상 방지).
  - `trustLevel: "restricted"`를 의도적으로 유지하고 `settingsBridge`/`configBridge`를 활성화하지 않습니다. 상태바 Sidecar는 매 기동마다 새 임시 토큰으로 `runtime/statusbar-renderer.js`를 재생성하므로 정적 SHA-256 핀이 필요한 `trusted` 승격과 맞지 않으며, 설정 저장은 이미 Sidecar가 `proper-lockfile` + `write-file-atomic`으로 원자적 처리하고 있습니다.
- **심층 방어 Fail-Closed 런타임 가드 (`src/adapters/antigravity/addon/addon-host-adapter.mjs`, `src/adapters/antigravity/addon/bootstrap.mjs`, `src/adapters/antigravity/addon/bundle-builder.mjs`)**:
  - `createAddonHostAdapter`가 호스트의 `addonHost.hostProfileId`를 정규화하여 `RendererHostPort`로 전달하도록 확장했습니다.
  - `startAddonStatusbar`와 `startStandbyStatusbar` 모두 `hostPort.hostProfileId === 'antigravity-remote-web'`이면 즉시 Fail-Closed no-op 핸들을 반환하여 슬롯 마운트, 스타일 주입, `window.statusbarAddons` 노출, 타이머/옵저버/리스너 등록, 루프백 `fetch`를 일절 수행하지 않습니다.
- **호스트 `v2.2.0`/`v2.3.0` 계약 테스트 및 문서 정합화 (`test/static/boundary.test.mjs`, `test/unit/addon-manifest.test.mjs`, `test/integration/addon-runtime.test.mjs`, `test/integration/antigravity-adapter.test.mjs`, `README.md`, `README.ko.md`, `docs/ARCHITECTURE_V3.md`, `docs/TEST_CASES.md`)**:
  - `TC-ADDON-01`, `TC-ADDON-03`에 `v2.3.0` 스키마 필드(`hostProfiles`, `excludeHostProfiles`, `settingsBridge`/`configBridge` 스키마 인지 및 미사용 확인)와 `hostProfileId` 전달 검증을 추가했습니다.
  - `TC-ADDON-09`를 `v2.2.0+` 중앙 정렬 `<dialog>` 기본 스타일과 `I10` dispose 순서(`onDispose` 콜백이 핸들 disposed 전환 전에 실행되어 `unmountSlot`/`removeStyle`이 정상 완료됨) 기준으로 갱신했습니다.
  - 활성 번들과 스탠바이 스텁 양쪽의 Remote Web Fail-Closed 가드 및 정적 번들 위생 검사를 수행하는 `TC-ADDON-10`을 신설했습니다.
  - `README.md`와 `README.ko.md`에 `addon-host --register`를 통한 `addons.d` 매니페스트 갱신 절차를 문서화했습니다.

### 3. 검증 근거
- 2-OS GitHub Actions CI (`ubuntu-latest` + `windows-latest`, Node 20): `test:static`, `test:unit`, `test:integration`(`TC-ADDON-09`·`TC-ADDON-10` 포함), `test:security`, `test:ui`, `install-plugin.mjs --dry-run` 전 항목 검증 완료.

---

# Release Notes — `v3.1.3` (2026-11-24)

> **Document Policy / 문서 작성 기준**
> - This single release note contains both the **English** and **Korean (한국어)** editions inline (never separated by external links).
> - Maintain a formal, objective technical tone throughout both editions.

---

## [English] `v3.1.3` Release Notes

### 1. Summary
`antigravity-statusbar` `v3.1.3` eliminates five concrete root causes of duplicate `/compact` execution triggered when lowering the global context limit (`defaultCustomLimit`) on sessions that immediately exceed 100% of the new limit.

### 2. Defect Fixes & Changes
- **Fix #1 — Remove `reducedMeaningfully` Cooldown Bypass (`src/core/app/statusbar-service.mjs`)**: Previously, when post-compaction tokens dropped by `>= 15%` (`>= 10K`) yet still remained `>= effectiveLimit` (common when lowering the global limit on large sessions), `if (droppedBelowLimit || reducedMeaningfully)` cleared `waitingForDrop` and zeroed `cooldownUntil = 0`, immediately firing a 2nd `/compact`. The bypass is removed so `waitingForDrop` and cooldown clear only when `droppedBelowLimit === true`; otherwise the 90-second cooldown and token-growth guard stay active from the refreshed post-compaction token baseline.
- **Fix #2 — Ambiguous Timeout Idempotency Guard (`src/adapters/antigravity/compaction-adapter.mjs`, `src/core/app/statusbar-service.mjs`)**: Raises `/compact` `SendUserCascadeMessage` RPC timeout to `20_000ms` and stops blind fallback (`agentapi` in `compactSession`, RPC in `sendCommand`) on ambiguous timeouts (`httpStatus === 504`, `AbortError`, timeout message), returning `{ accepted: false, ambiguous: true }`. In `statusbar-service`, ambiguous `504` timeouts preserve `waitingForDrop`, 90-second cooldown, and `pendingAutoResume` instead of triggering an immediate retry on `IDLE`.
- **Fix #3 — Preserve In-Flight Cooldowns in `updateSettings` (`src/core/app/statusbar-service.mjs`)**: Compares incoming patches against prior settings before clearing `autoCompactState` (ignoring no-op same-value saves) and never clears entries for sessions currently in `compactingSessions`.
- **Fix #4 — Arm Cooldown & Tail Probe on Manual `/compact` (`src/core/app/statusbar-service.mjs`)**: Arms `autoCompactState` (90-second cooldown + `waitingForDrop`) when a manual `/compact` is accepted and keeps `includeTailSteps: true` active while awaiting post-compaction settlement within cooldown.
- **Fix #5 — Per-Session Concurrent Snapshot Epoch Guard (`src/core/app/statusbar-service.mjs`)**: Adds a bounded LRU per-session `snapshotSeq` / `latestCompletedSnapshotSeq` guard so out-of-order slower `getSessionSnapshot` polls cannot overwrite state or fire duplicate `/compact` even when `stepCount` and `lastCompactedStep` are `null`.
- **Tests (`test/unit/p0-hardening-tdd.test.mjs`, `test/unit/autocompact-tdd.test.mjs`)**: Adds TDD regressions `TC-P0-13a`–`TC-P0-13e` covering all five root causes and updates legacy oracle `TC-TDD-AC-03` to enforce cooldown + growth guard while still verifying stale pre-compaction baseline refresh.

### 3. Verification
- Verified TDD RED (61 pass / 5 fail on `TC-P0-13a`–`TC-P0-13e`) → TDD GREEN on 2-OS GitHub Actions CI (`ubuntu-latest` + `windows-latest`, Node 20): `test:static` (7/7), `test:unit` (66/66), `test:integration` (16/16), `test:security` (3/3), `test:ui` (5/5), and `install-plugin.mjs --dry-run` (97/97 PASS per OS).

---

## [한국어] `v3.1.3` 릴리즈 노트

### 1. 개요
`antigravity-statusbar` `v3.1.3`은 **전역 컨텍스트 한도(`defaultCustomLimit`)를 낮춘 직후 100%를 초과한 세션에서 `/compact`가 2회 연속 호출되는 결함**의 5가지 근본 원인을 수정한 패치 릴리즈입니다.

### 2. 주요 결함 수정 및 변경 사항
- **수정 1 — `reducedMeaningfully` 쿨다운 우회 제거 (`src/core/app/statusbar-service.mjs`)**: 낮춘 전역 한도에서 압축 후 토큰이 15%(`>= 10K`) 이상 줄었더라도 여전히 새 한도 이상일 때 `droppedBelowLimit || reducedMeaningfully` 분기가 `waitingForDrop = false`, `cooldownUntil = 0`으로 초기화해 즉시 2번째 `/compact`를 호출하던 결함을 제거했습니다. 실제 한도 미만(`droppedBelowLimit`)으로 내려간 경우에만 쿨다운을 해제하고, 여전히 한도 이상이면 압축 후 토큰을 새 기준으로 90초 쿨다운과 증가량 가드를 유지합니다.
- **수정 2 — 모호한 타임아웃(504) 중복 폴백·상태 초기화 차단 (`src/adapters/antigravity/compaction-adapter.mjs`, `src/core/app/statusbar-service.mjs`)**: `/compact` RPC 타임아웃을 `20_000ms`로 상향하고, `504`/`AbortError`/타임아웃 등 호스트 접수 여부가 불명확한 오류에서는 `agentapi`·RPC 폴백을 실행하지 않고 `{ accepted: false, ambiguous: true }`를 반환합니다. `statusbar-service`는 모호한 `504` 타임아웃 시 `waitingForDrop`, 90초 쿨다운, `pendingAutoResume`을 보존해 `IDLE` 전환 직후 중복 재호출을 방지합니다.
- **수정 3 — `updateSettings` 진행 중 세션 보호 및 동일 값 저장 무시 (`src/core/app/statusbar-service.mjs`)**: 이전 설정과 실제로 값이 변경된 경우(또는 `autoCompact`가 `false → true`로 켜진 경우)에만 `autoCompactState`를 초기화하며, 현재 압축 진행 중(`compactingSessions`)인 세션의 쿨다운은 삭제하지 않습니다.
- **수정 4 — 수동 `/compact` 쿨다운 무장 및 Tail 조회 유지 (`src/core/app/statusbar-service.mjs`)**: 수동 `/compact` 수락 시에도 `autoCompactState`(90초 쿨다운 + `waitingForDrop`)를 무장해 15초 초과 압축 도중 자동 압축이 겹치지 않게 하고, 쿨다운 대기 중 `includeTailSteps: true` 조회를 유지합니다.
- **수정 5 — 동시 `getSessionSnapshot` 역순 응답 순번 가드 (`src/core/app/statusbar-service.mjs`)**: 세션별 단조 순번(`snapshotSeq` / `latestCompletedSnapshotSeq`, LRU 상한) 가드를 도입해 `stepCount`/`lastCompactedStep`이 `null`인 환경에서도 오래된 지연 폴링 응답이 상태를 덮어쓰거나 중복 `/compact`를 발화하지 않도록 차단했습니다.
- **테스트 (`test/unit/p0-hardening-tdd.test.mjs`, `test/unit/autocompact-tdd.test.mjs`)**: 5개 근본 원인 회귀 테스트 `TC-P0-13a`–`TC-P0-13e`를 추가하고, 구 오라클 `TC-TDD-AC-03`을 쿨다운+증가량 가드 준수 및 갱신된 기준선 검증으로 정합화했습니다.

### 3. 검증 근거
- 2-OS GitHub Actions CI (`ubuntu-latest` + `windows-latest`, Node 20) TDD RED (`TC-P0-13a`–`TC-P0-13e` 5건 실패 재현) → TDD GREEN: `test:static`(7/7), `test:unit`(66/66), `test:integration`(16/16), `test:security`(3/3), `test:ui`(5/5), `install-plugin.mjs --dry-run` (OS당 97/97 전 항목 통과).

---

# Release Notes — `v3.1.2` (2026-11-23)

> **Document Policy / 문서 작성 기준**
> - This single release note contains both the **English** and **Korean (한국어)** editions inline (never separated by external links).
> - Maintain a formal, objective technical tone throughout both editions.

---

## [English] `v3.1.2` Release Notes

### 1. Summary
`antigravity-statusbar` `v3.1.2` resolves a compound defect reproduced on oversized (`>4MB`) live Antigravity Desktop sessions where auto-compaction fired twice in rapid succession after a burst of post-resume tool calls and the agent subsequently stalled without auto-resume when post-checkpoint `RUNNING` ("Working") lasted longer than 12 seconds with zero new steps.

### 2. Defect Fixes & Changes
- **Fix #1 — Widened Tail Probe & Monotonic Per-Session Checkpoint Memory (`src/adapters/antigravity/ls-transport.mjs`, `src/adapters/antigravity/telemetry-mapper.mjs`)**: Widens the initial `getTailTrajectorySteps` probe from `total - 12` to `total - 40` (`[total-40, total-16, total-4, total-1]`) and maintains a bounded 64-entry LRU monotonic `knownCheckpoints` map in `createAntigravityTelemetryAdapter` so `lastCompactedStep` and checkpoint summary size never regress when a `CHECKPOINT` leaves the tail window before the next LLM metadata arrives.
- **Fix #2 — Per-Source Metadata Step Tracking (`src/adapters/antigravity/telemetry-mapper.mjs`)**: Tracks `contextWindowEstimatedStepIndex` and `usageStepIndex` independently in `extractLatestUsageMetadata` and enforces `effectiveCheckpointStep >= tokenSourceMetaStep` so partial post-compaction items (`usage: {}`) and checkpoint-step summarization items never leak stale pre-compaction token counts across a completed `CHECKPOINT`.
- **Fix #3 — Post-Compaction Settlement Cooldown & Out-of-Order Poll Guard (`src/core/app/statusbar-service.mjs`)**: Preserves/refreshes the 90-second settlement cooldown while readings remain synthetic (`usedTokensSource === 'after_compaction'`, covering compactions longer than 90s) and clears it once a real post-compaction below-limit reading arrives. Adds a bounded LRU monotonic `observedProgress` guard so out-of-order stale polls with regressed `stepCount` or `lastCompactedStep` never re-trigger `/compact`.
- **Fix #4 — Preserve `pendingAutoResume` During Zero-Step `Working` Windows (`src/core/app/statusbar-service.mjs`)**: Requires actual step progress (`runningStepDelta >= 2`) before cancelling `pendingAutoResume` as host self-resume whenever `stepCount` telemetry is available, retaining the 12-second elapsed-time fallback strictly for hosts where `stepCount` is `null`.
- **Test Hardening (`test/unit/p0-hardening-tdd.test.mjs`, `test/ui/ui-app.test.mjs`)**: Adds TDD regressions `TC-P0-12a`–`TC-P0-12d` covering all four root causes and eliminates a CDP E2E timing race by awaiting server receipt of `POST /api/compact` before asserting `compactCalls`.

### 3. Verification
- Verified TDD RED → GREEN on 2-OS GitHub Actions CI (`ubuntu-latest` + `windows-latest`, Node 20) across `test:static`, `test:unit` (61/61 per OS including `TC-P0-12a`–`TC-P0-12d`), `test:integration`, `test:security`, `test:ui` (5/5 real Headless Chromium Shadow DOM E2E), and `install-plugin.mjs --dry-run`.

---

## [한국어] `v3.1.2` 릴리즈 노트

### 1. 개요
`antigravity-statusbar` `v3.1.2`는 `>4MB` 초대형 실세션에서 재현된 **자동 압축 직후 병렬 툴 호출 구간에서 `/compact`가 2회 연속 호출되는 결함**과, **체크포인트 완료 후 새 스텝 진행 없이 `Working`(`RUNNING`) 상태가 12초 이상 지속될 때 자동 재개가 취소되어 에이전트가 정지하는 결함**을 근본 수정한 패치 릴리즈입니다.

### 2. 주요 결함 수정 및 변경 사항
- **수정 1 — Tail 조회 범위 확장 및 세션별 체크포인트 단조 기억 (`src/adapters/antigravity/ls-transport.mjs`, `src/adapters/antigravity/telemetry-mapper.mjs`)**: `getTailTrajectorySteps`의 초기 조회 오프셋을 `total - 12`에서 `total - 40`(`[total-40, total-16, total-4, total-1]`)으로 확장하고, `createAntigravityTelemetryAdapter`에 최대 64개 LRU 단조 캐시(`knownCheckpoints`)를 도입해 다음 LLM 메타데이터 도착 전 `CHECKPOINT`가 tail window를 벗어나더라도 `lastCompactedStep`과 요약 크기가 역행하지 않도록 수정했습니다.
- **수정 2 — 메타데이터 토큰 출처 스텝 분리 추적 (`src/adapters/antigravity/telemetry-mapper.mjs`)**: `extractLatestUsageMetadata`에서 `contextWindowEstimatedStepIndex`와 `usageStepIndex`를 분리 기록하고 `effectiveCheckpointStep >= tokenSourceMetaStep` 조건을 적용해, 스트리밍 중인 부분 메타데이터(`usage: {}`)나 체크포인트 요약 호출 자체가 압축 이전 구 토큰을 끌어오지 못하도록 차단했습니다.
- **수정 3 — 합성 `'after_compaction'` 안정화 쿨다운 유지 및 역순 폴링 가드 (`src/core/app/statusbar-service.mjs`)**: `usedTokensSource === 'after_compaction'`인 합성 측정 구간에서는 90초 안정화 쿨다운을 유지·갱신(90초 초과 장기 압축 대응)하고 실제 압축 이후 `<limit` 응답이 도착할 때만 해제합니다. 또한 단조 진행 가드(`observedProgress`)를 추가해 `stepCount`나 `lastCompactedStep`이 역행한 역순 폴링 응답이 `/compact`를 재발화하지 못하게 막았습니다.
- **수정 4 — 무진행 `Working` 구간의 `pendingAutoResume` 보존 (`src/core/app/statusbar-service.mjs`)**: `stepCount` 텔레메트리가 존재할 때는 실제 스텝이 `>= 2` 증가한 경우에만 호스트 자체 재개로 간주해 `pendingAutoResume`을 취소하도록 변경했으며, 12초 경과 기반 폴백은 `stepCount`가 `null`일 때만 적용합니다.
- **테스트 보강 (`test/unit/p0-hardening-tdd.test.mjs`, `test/ui/ui-app.test.mjs`)**: 4개 근본 원인에 대한 회귀 테스트(`TC-P0-12a`–`TC-P0-12d`)를 추가하고, UI CDP E2E에서 `POST /api/compact` 서버 수신을 대기하도록 보강해 Linux CI 레이스를 제거했습니다.

### 3. 검증 근거
- 2-OS GitHub Actions CI (`ubuntu-latest` + `windows-latest`, Node 20) TDD RED → GREEN 검증: `test:static`, `test:unit`(OS당 61/61, `TC-P0-12a`–`TC-P0-12d` 포함), `test:integration`, `test:security`, `test:ui`(실브라우저 Headless Chromium Shadow DOM E2E 5/5), `install-plugin.mjs --dry-run` 전 항목 100% 통과.

---

# Release Notes — `v3.1.1` (2026-11-23)

> **Document Policy / 문서 작성 기준**
> - This single release note contains both the **English** and **Korean (한국어)** editions inline (never separated by external links).
> - Maintain a formal, objective technical tone throughout both editions.

---

## [English] `v3.1.1` Release Notes

### 1. Summary
`antigravity-statusbar` `v3.1.1` fixes the recurring mid-work auto-compaction auto-resume drop reproduced on live Antigravity Desktop sessions and removes the redundant right-hand `AUX_PANE` `"Statusbar"` side panel while keeping the `AddonManifest.v2` Shadow DOM inline statusbar running securely in headless sidecar mode.

### 2. Defect Fixes & Changes
- **Fix #1 — Transient `RUNNING` Race & Single-Shot Completion Latch (`src/core/app/statusbar-service.mjs`)**: Latches `compactionDoneAt` and `compactionDoneStepCount` as soon as `CHECKPOINT DONE` is observed, tolerating the brief post-checkpoint `RUNNING` window instead of immediately cancelling `pendingAutoResume`. Cancels only when the host genuinely resumes on its own (`stepCount` advances by `>= 2` or stays `RUNNING` for `>= 12s`) or after confirmed manual user intervention.
- **Fix #2 — Checkpoint Step Index & Empty Status Fallback (`src/adapters/antigravity/telemetry-mapper.mjs`)**: Computes positional checkpoint indices via `explicitStep ?? Math.max(baseOffset + i, includedStepIndexEnd)` so `lastCompactedStep` is never underestimated by `includedStepIndexEnd`, and trims empty `update.status` strings so status cleanly falls back to `trajectorySummary.status`.
- **Fix #3 — Continuation Transport & Visible Error Surfacing (`src/adapters/antigravity/compaction-adapter.mjs`, `src/core/app/statusbar-service.mjs`)**: Dispatches non-`/compact` continuation prompts via official `agentapi send-message` (`shell: false`) first when configured with automatic fallback to `SendUserCascadeMessage` RPC, inspects both `{ accepted: false }` responses and rejected promises, and surfaces `AUTO_RESUME_FAILED` visibly in snapshots until the session resumes running.
- **Fix #4 — Remove Redundant `AUX_PANE` Side Panel & Support Headless Ephemeral Auth (`sidecars/statusbar/sidecar.json`, `src/adapters/antigravity/sidecar-entry.mjs`)**: Sets `has_web_ui: false` and removes `ui_config` (`AUX_PANE` tab). When running headless without `ANTIGRAVITY_SIDECAR_UI_TOKEN`, `startSidecar()` mints a 256-bit (64-char hex) per-process cryptographic token for the inline renderer bundle while preserving strict Fail-Closed rejection for any explicitly supplied short token (`< 16` chars).

### 3. Verification
- Verified TDD RED → GREEN on 2-OS GitHub Actions CI (`ubuntu-latest` + `windows-latest`, Node 20): **88/88 tests passing per OS (176/176 total)** across `test:static`, `test:unit`, `test:integration`, `test:security`, `test:ui` (real Headless Chromium Shadow DOM E2E), and `install-plugin.mjs --dry-run`.

---

## [한국어] `v3.1.1` 릴리즈 노트

### 1. 개요
`antigravity-statusbar` `v3.1.1`은 실제 Antigravity Desktop 세션에서 재현된 **작업 중 자동 압축 후 자동 재개 누락 결함**을 근본 수정하고, 인라인 상태바 도입 이후 불필요해진 **우측 `AUX_PANE` `"Statusbar"` 패널을 제거**하면서 헤드리스 Sidecar 모드에서도 `AddonManifest.v2` Shadow DOM 인라인 상태바가 안전하게 동작하도록 개선한 패치 릴리즈입니다.

### 2. 주요 결함 수정 및 변경 사항
- **수정 1 — 체크포인트 완료 직후 일시적 `RUNNING` 레이스 및 단일-샷 완료 래치 (`src/core/app/statusbar-service.mjs`)**: `CHECKPOINT DONE` 관측 시 `compactionDoneAt`과 `compactionDoneStepCount`를 `pendingAutoResume`에 래치해, 직후 호스트가 짧게 `RUNNING`을 유지하다 `IDLE`로 전환되는 구간에서 자동 재개 예약이 오취소되는 결함을 수정했습니다. 호스트가 실제로 자체 재개한 경우(`RUNNING` 중 `stepCount` 2 이상 증가 또는 12초 이상 경과)나 사용자 수동 입력이 확인된 경우에만 취소합니다.
- **수정 2 — 체크포인트 스텝 인덱스 보정 및 빈 상태 문자열 폴백 (`src/adapters/antigravity/telemetry-mapper.mjs`)**: `extractTailCheckpoint`에서 `explicitStep ?? Math.max(baseOffset + i, includedStepIndexEnd)`로 위치를 보정해 `lastCompactedStep` 과소평가를 방지하고, `mapSessionTelemetry`에서 빈 `update.status` 문자열이 `trajectorySummary.status` 폴백을 가리지 않도록 수정했습니다.
- **수정 3 — 이어하기 전송 경로 보강 및 실패 가시화 (`src/adapters/antigravity/compaction-adapter.mjs`, `src/core/app/statusbar-service.mjs`)**: `/compact` 외 이어하기 프롬프트는 설정된 공식 `agentapi send-message`(`shell: false`)를 우선 사용하고 미접수/미설정 시 `SendUserCascadeMessage` RPC로 폴백합니다. `{ accepted: false }`와 Promise reject를 모두 검사해 재시도 루프 없이 `AUTO_RESUME_FAILED`를 스냅샷에 가시적으로 기록합니다.
- **수정 4 — 우측 `AUX_PANE` 패널 제거 및 헤드리스 256-bit 임시 토큰 인증 (`sidecars/statusbar/sidecar.json`, `src/adapters/antigravity/sidecar-entry.mjs`)**: `has_web_ui: false` 설정 및 `ui_config` 제거로 우측 `Statusbar` 탭을 제거했습니다. 헤드리스 기동 시 호스트가 `ANTIGRAVITY_SIDECAR_UI_TOKEN`을 주입하지 않으면 프로세스별 256-bit(64자 hex) 임시 암호 토큰을 생성해 인라인 번들에 발급하며, 명시적으로 16자 미만 토큰이 주어지면 기존과 동일하게 Fail-Closed로 거부합니다.

### 3. 검증 근거
- 2-OS GitHub Actions CI (`ubuntu-latest` + `windows-latest`, Node 20) TDD RED → GREEN 검증: `test:static`, `test:unit`, `test:integration`, `test:security`, `test:ui`(실브라우저 Headless Chromium Shadow DOM E2E), `install-plugin.mjs --dry-run` 전 항목 **OS당 88/88 통과(총 176/176, 0 실패, 0 스킵)**.

---

# Release Notes — `v3.1.0` (2026-11-23)

> **Document Policy / 문서 작성 기준**
> - This single release note contains both the **English** and **Korean (한국어)** editions inline (never separated by external links).
> - Maintain a formal, objective technical tone throughout both editions.

---

## [English] `v3.1.0` Release Notes

### 1. Summary
`antigravity-statusbar` `v3.1.0` introduces the official **`AddonManifest.v2` Shadow DOM Inline Statusbar** directly beneath the Antigravity chat input box (with `AUX_PANE` retained as a lightweight fallback), 4-tier context limits (`session > model > default > host`), 5h & weekly account quota display, editable `/compact` prompt, `StatusbarAddon.v1` custom command buttons, and full **P0 hardening (`ISS-00`–`ISS-14`)** verified by strict TDD + real Headless Chromium Shadow DOM E2E on 2-OS CI.

### 2. Key Enhancements & P0 Defect Fixes
- **`ISS-00` (Mid-Work Auto-Compaction Task Interruption Fix)**: Added `autoCompactWhileRunning` (`'resume'` default / `'defer'`). When a `RUNNING` session reaches its custom limit and auto-compacts into `IDLE`, a single-shot guarded continuation prompt is dispatched via `SendUserCascadeMessage` RPC (never for manual `/compact`, `IDLE` sessions, cancelled/errored runs, or after manual user input; capped by a 3-run circuit breaker).
- **`ISS-01`, `ISS-06`, `ISS-07` (Data-Loss & Silent Reset Prevention)**: Replaced `type="number"` inputs with `type="text" inputmode="numeric"` + `badInput` guard; hardened `scripts/install-plugin.mjs` (`lstat` symlink fail-fast, atomic fallback preserving live renderer, fail-fast rollback); moved `StatusbarAddon.v1` mutations into atomic in-lock delta patches (`addonUpsert`/`addonToggle`/`addonRemove`) with strict CLI flag validation.
- **`ISS-03`, `ISS-04`, `ISS-05`, `ISS-14` (State Machine & Transport Hardening)**: Preserved per-session 300s host compaction locks across cross-session polling and `<4MB` tail step checks; restricted `ls-transport.mjs` retries strictly to `RESPONSE_CAP_EXCEEDED` (eliminating 12× timeout amplification); guarded against transient `usedTokens: null` cooldown wipes and low-limit (`32K`) compaction loops; excluded identifiable subagent cascades from background auto-compact sweeps by default.
- **`ISS-08`, `ISS-09`, `ISS-10`, `ISS-13` (UI, Connectivity, Focus & Credential Teardown)**: Added synchronous `teardownSync()` on `SIGBREAK`/`stdin`/`uncaughtException`/`exit`; fixed `AUX_PANE` model-limit leak into session input; fixed `24h` quota labeling, `99.7%` → `99%` non-exceeded rounding, stale-snapshot disconnect visibility, Shadow DOM `composedPath()` outside clicks, modal `modelListEl` focus preservation across polls, `Escape` focus return, non-writable `window.statusbarAddons`, and command tooltips.
- **`ISS-02`, `ISS-11` (Real-Browser Shadow DOM E2E & Documentation Sync)**: Added `test/ui/addon-browser-e2e.test.mjs` running in real Headless Chromium/Edge on both `ubuntu-latest` and `windows-latest` CI.

---

## [한국어] `v3.1.0` 릴리즈 노트

### 1. 개요
`antigravity-statusbar` `v3.1.0`은 Antigravity 채팅 입력창 바로 아래에 렌더링되는 공식 **`AddonManifest.v2` Shadow DOM 인라인 상태바**(우측 `AUX_PANE` 폴백 유지), 4단계 컨텍스트 한도(`현재 세션 > 모델별 전역 > 일괄 전역 > 호스트 기본값`), 5시간·주간 계정 한도 표시, 편집 가능한 `/compact` 요약 문구, `StatusbarAddon.v1` 커스텀 버튼, 그리고 **P0 결함 일괄 수정(`ISS-00`~`ISS-14`)**을 엄격한 TDD 및 2-OS 실브라우저 Shadow DOM E2E CI 검증과 함께 제공합니다.

### 2. 주요 개선 및 P0 결함 수정
- **`ISS-00` (에이전트 작업 중 자동 압축 시 작업 영구 중단 버그 수정)**: `autoCompactWhileRunning` (`'resume'` 기본값 / `'defer'`) 정책을 도입했습니다. `RUNNING` 중 자동 압축 완료 후 `IDLE`로 종료되면 1회성 가드된 이어하기 프롬프트를 `SendUserCascadeMessage` RPC로 전송해 작업 중단을 방지합니다(수동 `/compact`, 기존 `IDLE` 세션, 취소·오류, 사용자 수동 입력 개입, 연속 3회 서킷 브레이커 초과 시 미전송).
- **`ISS-01`, `ISS-06`, `ISS-07` (데이터 손실 및 무음 초기화 차단)**: 모든 한도 입력칸을 `type="text" inputmode="numeric"`으로 전환해 `badInput` 무음 초기화 차단; `scripts/install-plugin.mjs` 심볼릭 링크 fail-fast 및 안전한 롤백·원자적 폴백 보강; 애드온 CRUD를 파일 락 내부 원자적 델타 패치(`addonUpsert`/`addonToggle`/`addonRemove`)로 전환하고 CLI 플래그 검증 강화.
- **`ISS-03`, `ISS-04`, `ISS-05`, `ISS-14` (상태 머신 및 전송 계층 안정화)**: 다중 세션 폴링 중 300초 호스트 압축 락 조기 만료 차단 및 `<4MB` 세션 tail step 관측 보강; `ls-transport.mjs` 4MB 초과(`RESPONSE_CAP_EXCEEDED`) 외 타임아웃/502 증폭 차단; 일시적 `usedTokens: null` 쿨다운 증발 및 저한도(`32K`) 무한 압축 루프 차단; 백그라운드 스윕에서 서브에이전트 기본 제외.
- **`ISS-08`, `ISS-09`, `ISS-10`, `ISS-13` (UI·연결 상태·포커스·종료 토큰 회수)**: `SIGBREAK`/`stdin`/`uncaughtException`/`exit` 경로에 동기 `teardownSync()` 토큰 회수 추가; `AUX_PANE` 모델 한도→세션 입력칸 오표시 수정; `24h` 버킷 오분류 제거, `99.7%` → `99%` 반올림 보정, 연결 끊김 배지 노출, Shadow DOM `composedPath()` 판정, 모달 `modelListEl` 폴링 중 포커스 보존, `Escape` 포커스 복원, `window.statusbarAddons` 불변 정의, 커스텀 버튼 툴팁 명령 표시.
- **`ISS-02`, `ISS-11` (실브라우저 Shadow DOM E2E CI 및 문서 동기화)**: `ubuntu-latest`·`windows-latest` 양 OS에서 실제 Headless Chromium/Edge로 인라인 Shadow DOM 번들을 검증하는 `test/ui/addon-browser-e2e.test.mjs`를 CI에 편입했습니다.

---

# Release Notes — `v3.0.0` (2026-11-19)

> **Document Policy / 문서 작성 기준**
> - This single release note contains both the **English** and **Korean (한국어)** editions inline (never separated by external links).
> - Maintain a formal, objective technical tone throughout both editions.

---

## [English] `v3.0.0` Release Notes

### 1. Summary
`antigravity-statusbar` `v3.0.0` is a clean-slate rebuild implemented as an official **Antigravity Native Plugin + Auxiliary Pane Sidecar (`SIDECAR_UI_ENTRYPOINT_AUX_PANE`)** using a strict vendor-neutral Ports & Adapters architecture (`src/core/`, `src/ui/`, `src/adapters/storage/`, `src/adapters/antigravity/`). It delivers all 7 core features—real-time context window usage, prompt cache hit ratio, 5h/7d account quota, per-session and default soft context limits (`32K`–`980K`), one-click `/compact`, detailed 8-group token breakdown, and `EN`/`KO` locale toggling—without modifying any host binaries.

### 2. Breaking Changes & Migration Guide
- **Complete removal of `app.asar` patching, renderer injection, UserScript/Bookmarklet bundling, React Fiber/Protobuf mutation, `SetMendelFlagOverrides`, and `hooks.json`.**
- Remote Control Web support has been decoupled into a separate project (`antigravity-remote-plugin`).
- **Migration**: Remove any legacy `statusbar_autoinject.js` or `app_storage.json` (`agy-statusbar-code`) entries, then install the official native plugin via `npm ci --omit=dev && npm run install-plugin` and enable **Antigravity Statusbar** in Plugins Manager.

### 3. Defect Fixes & Enhancements
- **`ANTIGRAVITY_STATUSBAR-D-0006` (`P2`)**: Bound all DOM, document, and window listeners in `src/ui/app.js` to a single `AbortController` signal released deterministically in `dispose()`.
- **`ANTIGRAVITY_STATUSBAR-D-0012` (`P2`)**: Eliminated all `innerHTML` usage and React Fiber DFS polling; implemented incremental `textContent` updates and unchanged `<option>` preservation in `src/ui/app.js`.
- **`ANTIGRAVITY_STATUSBAR-D-0013` (`P1`)**: Removed global host engine flag mutation (`SetMendelFlagOverrides`) and replaced it with Option A per-session/default soft context limits (`src/core/model/context-policy.mjs`).
- **`ANTIGRAVITY_STATUSBAR-D-0020` (`P3`)**: Added deterministic shutdown cleanup for sidecar HTTP server, child processes (`SIGTERM` → `SIGKILL` escalation in `src/adapters/antigravity/compaction-adapter.mjs`), and UI timers/controllers.
- **`ANTIGRAVITY_STATUSBAR-D-0025` (`P2`)**: Enforced `textContent`-only DOM rendering, strict CSP (`default-src 'none'; script-src 'self'; style-src 'self'`), Fail-Closed `POST`-only Sidecar API auth, and `path.relative` + `realpathSync` static asset jail (`src/adapters/antigravity/sidecar-entry.mjs`).
- **`ANTIGRAVITY_STATUSBAR-D-0026` (`P2`)**: Bounded per-session settings and compaction maps to a 200-entry LRU cap (`pruneSessionOverrides`) and adopted trusted `proper-lockfile` + `write-file-atomic` for cross-process persistence (`src/adapters/storage/json-settings-store.mjs`).
- **`ANTIGRAVITY_STATUSBAR-D-0033` (`P1`)**: Enforced Fail-Closed `conversationId` matching (`409 SESSION_MISMATCH`), per-channel UI epochs + `AbortController`, transient feedback clearing on session switch, and `targetSessionId` guards on async compaction/settings mutations.
- **Obsolete v1/v2 Defects (`NOT_DEFECT`)**: `D-0001`, `D-0004`, `D-0010`, `D-0011`, `D-0015`, `D-0032`, `D-0034` closed as `NOT_DEFECT` following removal of `app.asar` patching, UserScript bundling, and Remote Web bookmarklet code.

### 4. Verification & CI Evidence
- **Test Suite**: `npm test` (`31/31` passed on Windows TEST & 2-OS CI; `30/30` passed on Linux TEST with 1 headless-browser skip)
- **Commit SHA**: Tracked on `feature/v3-native-plugin` and recorded in PostgreSQL ledger `ANTIGRAVITY_STATUSBAR-T-0006`
- **CI Workflow**: `https://github.com/jaeseongs95/antigravity-statusbar/actions` (2-OS `ubuntu-latest` + `windows-latest`, Node 20)

---

## [한국어] `v3.0.0` 릴리즈 노트

### 1. 개요
`antigravity-statusbar` `v3.0.0`은 호스트 바이너리를 전혀 수정하지 않는 공식 **Antigravity 네이티브 플러그인 + 우측 보조패널 Sidecar (`SIDECAR_UI_ENTRYPOINT_AUX_PANE`)** 구조로 백지 재구축한 버전입니다. 엄격한 벤더 중립 Ports & Adapters 아키텍처(`src/core/`, `src/ui/`, `src/adapters/storage/`, `src/adapters/antigravity/`) 위에서 7대 핵심 기능(실시간 컨텍스트 사용량, 프롬프트 캐시 적중률, 5시간·7일 계정 할당량, 세션별·기본 소프트 컨텍스트 한도 `32K`–`980K`, 원클릭 `/compact`, 8개 그룹 토큰 상세 내역, `EN`/`KO` 언어 전환)을 제공합니다.

### 2. 호환성 및 마이그레이션 안내
- **`app.asar` 패치, Electron 렌더러 주입, UserScript/북마클릿 번들링, React Fiber/Protobuf 변조, `SetMendelFlagOverrides`, `hooks.json`을 전면 제거했습니다.**
- 원격 제어 웹 지원은 별도 프로젝트(`antigravity-remote-plugin`)로 분리했습니다.
- **마이그레이션**: 구버전 `statusbar_autoinject.js` 및 `app_storage.json`(`agy-statusbar-code`) 잔여 항목을 제거한 뒤 `npm ci --omit=dev && npm run install-plugin`으로 공식 네이티브 플러그인을 설치하고 Plugins Manager에서 **Antigravity Statusbar**를 활성화합니다.

### 3. 주요 결함 수정 및 개선 사항
- **`ANTIGRAVITY_STATUSBAR-D-0006` (`P2`)**: `src/ui/app.js`의 모든 DOM·문서·윈도우 리스너에 단일 `AbortController` 시그널을 바인딩해 `dispose()` 시 일괄 해제하도록 수정했습니다.
- **`ANTIGRAVITY_STATUSBAR-D-0012` (`P2`)**: `innerHTML` 사용과 React Fiber DFS 폴링을 전면 제거하고, `textContent` 증분 갱신 및 미변경 `<option>` 노드 보존을 구현했습니다.
- **`ANTIGRAVITY_STATUSBAR-D-0013` (`P1`)**: 전역 호스트 엔진 플래그 변조(`SetMendelFlagOverrides`)를 제거하고 A안 세션별·기본 소프트 컨텍스트 한도(`src/core/model/context-policy.mjs`)로 대체했습니다.
- **`ANTIGRAVITY_STATUSBAR-D-0020` (`P3`)**: Sidecar HTTP 서버, 자식 프로세스(`src/adapters/antigravity/compaction-adapter.mjs` `SIGTERM` → `SIGKILL` 단계 종료), UI 타이머·컨트롤러의 종료 시 완전 정리를 구현했습니다.
- **`ANTIGRAVITY_STATUSBAR-D-0025` (`P2`)**: `textContent` 전용 렌더링, 엄격 CSP(`default-src 'none'; script-src 'self'; style-src 'self'`), Fail-Closed `POST` 전용 Sidecar API 인증, `path.relative` + `realpathSync` 정적 경로 격리(`src/adapters/antigravity/sidecar-entry.mjs`)를 적용했습니다.
- **`ANTIGRAVITY_STATUSBAR-D-0026` (`P2`)**: 세션별 한도·압축 상태 맵에 200-LRU 상한(`pruneSessionOverrides`)을 강제하고, 크로스 프로세스 영속 저장에 신뢰 라이브러리 `proper-lockfile` + `write-file-atomic`(`src/adapters/storage/json-settings-store.mjs`)을 적용했습니다.
- **`ANTIGRAVITY_STATUSBAR-D-0033` (`P1`)**: `conversationId` 누락·불일치 시 Fail-Closed(`409 SESSION_MISMATCH`), 채널별 UI epoch + `AbortController`, 세션 전환 시 일시 피드백 초기화, 비동기 압축·한도 저장 `targetSessionId` 대조 가드를 적용했습니다.
- **폐기 구버전 결함 (`NOT_DEFECT`)**: `app.asar` 패치·UserScript·원격 북마클릿 전면 제거에 따라 `D-0001`, `D-0004`, `D-0010`, `D-0011`, `D-0015`, `D-0032`, `D-0034`를 `NOT_DEFECT`로 정리했습니다.

### 4. 검증 및 CI 근거
- **테스트 결과**: `npm test` (Windows TEST 및 2-OS CI `31/31` 통과, Linux TEST `30/30` 통과·브라우저 미설치 1건 skip)
- **커밋 SHA**: `feature/v3-native-plugin` 최신 커밋 SHA (PostgreSQL 장부 `ANTIGRAVITY_STATUSBAR-T-0006`에 원시 증빙과 함께 기록)
- **CI 실행 이력**: `https://github.com/jaeseongs95/antigravity-statusbar/actions` (2-OS `ubuntu-latest` + `windows-latest`, Node 20)
