# v6.1.0 (2026-12-28)

Minor release aligning `antigravity-statusbar` with **Extenra `v6.1.0`** (`AddonContextV3`, `TestHarnessV1`, `AnalyzerPolicyV1`, closed Shadow DOM overlay encapsulation, immediate trust revocation, and native CommonJS module loading), strengthening shared-world resilience, post-compaction auto-resume stability, WCAG 2.2 AA contrast/reflow, and cross-OS packaging determinism.

## Highlights
- **Extenra `v6.1.0` Interface Contracts (`AnalyzerPolicyV1` & `TestHarnessV1`)**: Refactored modular renderer modules (`runtime/renderer/`, 13 deterministic files including `package.json` CommonJS boundary) to pass `@extenra/sdk` `ag-addon check --policy 1` with zero diagnostics, removed direct host-internal DOM marker coupling, and migrated parity verification to `TestHarnessV1`.
- **Resilient Post-Compaction Auto-Resume & State Isolation**: Improved compaction completion tracking across host-native checkpoints and degraded tail polling, preserved consecutive auto-resume circuit-breaker counters across bounded windows, and enforced sequence-epoch guards before compaction state transitions.
- **Hardened Shared-World, Lifecycle & Installer Safety**: Enforced own-property lookups on bridge snapshots and add-on descriptors, Fail-Closed redaction fallback handling, complete in-place installer rollback on cross-device fallback failures, and `prepack` deterministic bundle verification.
- **WCAG 2.2 AA UI/UX & Standalone Concurrency Polish**: Improved focus/hover and expanded-button contrast across Dark/Light themes, fixed narrow-viewport breakdown reflow, guarded Standalone buttons against duplicate concurrent submissions, and added IME composition grace handling.

## Upgrading & Breaking Changes
- **Minimum Host Version Raised to Extenra `6.1.0`**: Upgrade Extenra Desktop to `v6.1.0` or newer and rebuild connected Remote Web userscript bundles before upgrading `antigravity-statusbar` (Node.js `>= 24.0.0` remains required).
- **Trust Pin Re-Approval**: Because the deterministic 13-file `runtime/renderer/` bundle digest changed, run `npm run install-plugin` and approve the updated Merkle SHA-256 pin once:
  ```bash
  node bin/addon-host.js --register ~/.gemini/config/plugins/antigravity-statusbar/addon-manifest.v4.json
  node bin/addon-host.js trust approve antigravity-statusbar
  ```

## What's Changed

### Security
- Enforced own-property checks when reading external bridge snapshots and add-on descriptors so inherited object properties cannot alter authentication mode or button state.
- Hardened UI redaction and warning logging boundaries to fail closed with safe fallback text without emitting raw message details or propagating unexpected object errors.
- Expanded CLI option-injection filtering to reject all Unicode dash/minus prefixes and broadened superseded-instance ownership checks for Sidecar lifecycle isolation.

### Added
- Added `runtime/renderer/package.json` (`{"type": "commonjs"}`) to the deterministic 13-file renderer bundle for native Node.js CommonJS loading under ESM package roots.
- Added `prepack` build-and-verify hook in `package.json` so `npm pack` always includes the verified 13-file `runtime/renderer/` bundle.
- Added ADR-0006 documenting Extenra `v6.1.0` interface contract and analyzer policy alignment.

### Changed
- Aligned `addon-manifest.v4.json`, `package.json`, `plugin.json`, CI workflows, and bilingual EN/KO documentation with Extenra `v6.1.0` (`minHostVersion: "6.1.0"`).
- Centralized remaining closed-set error codes, timeout codes, and anchor keys into immutable enums, switched release archive output to atomic writes, and removed OS-name branching from test suites.

### Fixed
- Fixed post-compaction auto-resume tracking when a host-native checkpoint or temporary tail-step omission occurs while a `/compact` turn is pending.
- Fixed auto-resume circuit-breaker state clearing prematurely within the active window and prevented stale out-of-order snapshot polls from mutating active compaction locks.
- Fixed input focus/hover and expanded toolbar button contrast, narrow-viewport breakdown wrapping, placeholder contrast, duplicate concurrent Standalone submissions, and incomplete rollback during in-place installer fallback.

## Compatibility & Verification
- **Supported Environments**: Windows / macOS / Linux, Node.js `>= 24.0.0`, Extenra `>= 6.1.0`
- **Manifest Contract**: `AddonManifest.v4` (`schemaVersion: 4`, `apiVersion: 3`, `minHostVersion: "6.1.0"`)
- **Modular Renderer Bundle Merkle SHA-256**: `b0ed812b94d96d0522bdb322c43db29832e4bd094a9b4d8327ea3e39989cdadf` (13 files)
- **Release Assets**: `antigravity-statusbar-v6.1.0.tar.gz`, `SHA256SUMS.txt`
- **Full Changelog**: https://github.com/jaeseongs95/antigravity-statusbar/compare/v6.0.1...v6.1.0

---

# v6.1.0 (2026-12-28)

`antigravity-statusbar`를 **Extenra `v6.1.0`** 공개 인터페이스 계약(`AddonContextV3`, `TestHarnessV1`, `AnalyzerPolicyV1`, 닫힌 Shadow DOM 오버레이 격리, 즉시 신뢰 철회, 네이티브 CommonJS 로딩)에 맞춰 전면 정렬한 마이너 릴리즈입니다. 공유 월드 방어, 압축 이후 자동 재개 안정성, WCAG 2.2 AA 명도 대비·리플로우 및 크로스 OS 패키징 결정론을 함께 강화했습니다.

## 핵심 변경사항
- **Extenra `v6.1.0` 인터페이스 계약 (`AnalyzerPolicyV1` · `TestHarnessV1`)**: 13개 결정론적 파일(`package.json` CommonJS 경계 포함)로 구성된 모듈형 렌더러(`runtime/renderer/`)가 `@extenra/sdk` `ag-addon check --policy 1`을 0진단으로 통과하도록 개편하고, 호스트 내부 DOM 마커 직접 의존을 제거했으며 패리티 검증을 `TestHarnessV1` 공개 계약으로 전환했습니다.
- **압축 이후 자동 재개 및 상태 격리 안정화**: 호스트 자체 체크포인트 및 일시적 tail 스텝 누락 상황에서도 대기 중인 `/compact` 자동 재개 상태를 보존하고, 연속 자동 재개 회로차단기가 지정 윈도 내에서 유지되도록 개선했으며, 상태 전이 전에 시퀀스 에포크 가드를 선행 적용했습니다.
- **공유 월드·생명주기·설치기 안전성 강화**: 브리지 스냅샷과 애드온 정의의 자체 속성(`Object.hasOwn`) 검증, Fail-Closed 마스킹 폴백, 인플레이스 설치 폴백 중도 실패 시 완전 롤백 및 `prepack` 번들 자동 빌드·검증을 적용했습니다.
- **WCAG 2.2 AA UI/UX 및 Standalone 동시성 개선**: 다크/라이트 테마의 입력 포커스·호버 및 확장 버튼 명도 대비와 320px 좁은 창 리플로우를 개선하고, Standalone 버튼 중복 제출 잠금 및 한글 IME 조합 종료 유예창을 보강했습니다.

## 업그레이드 안내 및 호환성 변경
- **최소 호스트 버전 상향 (Extenra `6.1.0` 이상)**: `antigravity-statusbar`를 업그레이드하기 전에 Extenra 데스크톱을 `v6.1.0` 이상으로 업그레이드하고 원격 웹 유저스크립트 번들을 다시 빌드하세요(Node.js `24.0.0` 이상 유지).
- **신뢰 핀 1회 재승인**: 결정론적 13파일 `runtime/renderer/` 번들 해시가 갱신되므로 `npm run install-plugin` 실행 후 갱신된 Merkle SHA-256 신뢰 핀을 1회 승인하세요.
  ```bash
  node bin/addon-host.js --register ~/.gemini/config/plugins/antigravity-statusbar/addon-manifest.v4.json
  node bin/addon-host.js trust approve antigravity-statusbar
  ```

## 변경 상세

### 보안 강화
- 외부 브리지 스냅샷과 애드온 속성 조회 시 자체 속성 검증을 강제해 상속된 객체 속성이 인증 모드나 버튼 상태를 변경하지 못하도록 차단했습니다.
- UI 마스킹 및 경고 로그 경계를 단일 안전 경로로 강화해 예외나 비문자열 반환 시 원문 노출이나 크래시 없이 안전 폴백 문구를 표시하도록 개선했습니다.
- CLI 옵션 인젝션 차단을 모든 유니코드 대시·마이너스 접두 문자로 확장하고, Sidecar 소유권 보안 오류 검증 범위를 보강했습니다.

### 신규 기능
- ESM 루트 패키지 환경에서 네이티브 Node.js CommonJS 로딩을 보장하기 위해 결정론적 13파일 렌더러 번들에 `runtime/renderer/package.json`(`{"type": "commonjs"}`)을 추가했습니다.
- `package.json`에 `prepack` 빌드·검증 훅을 추가해 클린 체크아웃에서 `npm pack` 실행 시에도 13파일 `runtime/renderer/` 번들이 항상 포함·검증되도록 했습니다.
- Extenra `v6.1.0` 인터페이스 계약 및 정적 분석 정책 정렬을 기록한 ADR-0006을 추가했습니다.

### 개선 및 변경
- `addon-manifest.v4.json`, `package.json`, `plugin.json`, CI 워크플로 및 한영 문서를 Extenra `v6.1.0`(`minHostVersion: "6.1.0"`) 기준으로 동기화했습니다.
- 잔여 폐쇄 집합 오류 코드·타임아웃 코드·앵커 키를 불변 열거형으로 중앙화하고, 릴리즈 아카이브 쓰기를 원자적 교체로 전환했으며, 테스트 스위트의 OS 이름 분기를 제거했습니다.

### 버그 수정
- `/compact` 대기 중 호스트 자체 체크포인트나 일시적 tail 조회 누락이 발생해도 자동 재개 상태가 유실되지 않도록 수정했습니다.
- 자동 재개 회로차단기 카운터가 윈도 내에서 조기 초기화되던 문제와 지연 도착한 구 스냅샷 폴링이 진행 중인 압축 락을 해제하던 문제를 수정했습니다.
- 입력 필드 포커스·호버 및 확장 상태 버튼 대비 저하, 320px 좁은 화면의 토큰 상세 가로 이탈, 플레이스홀더 대비 미달, Standalone 버튼 중복 POST 요청 및 인플레이스 설치 폴백 중도 실패 시 불완전 롤백 문제를 수정했습니다.

## 호환성 및 배포 정보
- **지원 환경**: Windows / macOS / Linux, Node.js `>= 24.0.0`, Extenra `>= 6.1.0`
- **매니페스트 규격**: `AddonManifest.v4` (`schemaVersion: 4`, `apiVersion: 3`, `minHostVersion: "6.1.0"`)
- **모듈형 렌더러 번들 Merkle SHA-256**: `b0ed812b94d96d0522bdb322c43db29832e4bd094a9b4d8327ea3e39989cdadf` (13파일)
- **릴리즈 자산**: `antigravity-statusbar-v6.1.0.tar.gz`, `SHA256SUMS.txt`
- **전체 변경 이력**: https://github.com/jaeseongs95/antigravity-statusbar/compare/v6.0.1...v6.1.0

---

# v6.0.1 (2026-12-20)

Patch release eliminating persistent `Statusbar: Reconnecting...` stalls after host restarts by ensuring superseded orphaned Sidecar instances yield host-leased loopback ports cleanly and hardening renderer port-mismatch recovery.

## Highlights
- **Superseded Sidecar Ownership Yield**: Detects when a newer live Sidecar instance takes ownership of the secret-free runtime discovery bridge (`antigravity-statusbar-runtime.json` via OS-neutral process liveness probing) and immediately releases any stale leased loopback port and exits cleanly without overwriting the active owner's runtime file.
- **Fail-Closed Lease Rotation Protection**: Prevents superseded orphaned Sidecar instances from absorbing newly issued host port leases on lease mismatch, returning `403 FORBIDDEN_LEASE` and yielding the occupied port so the active Sidecar can rebind seamlessly.
- **Resilient Renderer Port-Mismatch Recovery**: Prevents the renderer from locking in a mismatched host-allocated origin based solely on telemetry-independent settings responses or unavailable quota payloads, ensuring bounded `allocatePort({ forceRotate: true })` recovery triggers automatically when live telemetry fails.

## Upgrading & Compatibility
- **Drop-In `6.0.x` Upgrade**: Fully compatible with **Extenra `>= 6.0.0`** (`v6.0.1+` recommended) and **Node.js `>= 24.0.0`**. Existing `data/settings.json` preferences are preserved.
- **Trust Pin Re-Approval**: Because the signed modular `runtime/renderer/` bundle digest changed, run `npm run install-plugin` and approve the updated Merkle SHA-256 pin once:
  ```bash
  node bin/addon-host.js --register ~/.gemini/config/plugins/antigravity-statusbar/addon-manifest.v4.json
  node bin/addon-host.js trust approve antigravity-statusbar
  ```

## What's Changed

### Security
- Enforced superseded-instance rejection before refreshing host port leases so orphaned Sidecar processes cannot adopt fresh host-brokered lease credentials after a host restart.

### Fixed
- Fixed an issue where an orphaned Sidecar process left running after an earlier host restart could keep holding the preferred loopback port (`18910`), forcing the new Sidecar onto an ephemeral fallback port while leaving the statusbar stuck on `Reconnecting...`.
- Fixed renderer origin verification so mismatched host/bridge origins require live session or available quota confirmation rather than settings-only responses before marking an origin verified.

### Changed
- Added OS-neutral signal-0 process liveness checking and superseded-owner detection to the runtime bridge publisher, unified lease recovery probing in the renderer bootstrap, and added end-to-end regression tests covering zombie Sidecar yield and mismatched-origin rotation recovery.

## Compatibility & Verification
- **Supported Environments**: Windows / macOS / Linux, Node.js `>= 24.0.0`, Extenra `>= 6.0.0` (`v6.0.1+` recommended)
- **Manifest Contract**: `AddonManifest.v4` (`schemaVersion: 4`, `apiVersion: 3`)
- **Modular Renderer Bundle Merkle SHA-256**: `fc2ef511e0da18206a27c4fdd252adf2d06000ac5819d4b25a16fbe1790117c1` (12 files)
- **Release Assets**: `antigravity-statusbar-v6.0.1.tar.gz`, `SHA256SUMS.txt`
- **Full Changelog**: https://github.com/jaeseongs95/antigravity-statusbar/compare/v6.0.0...v6.0.1

---

# v6.1.0 (2026-12-28)

Minor release aligning `antigravity-statusbar` with **Extenra `v6.1.0`** (`AddonContextV3`, `TestHarnessV1`, `AnalyzerPolicyV1`, closed Shadow DOM overlay encapsulation, immediate trust revocation, and native CommonJS module loading), strengthening shared-world resilience, post-compaction auto-resume stability, WCAG 2.2 AA contrast/reflow, and cross-OS packaging determinism.

## Highlights
- **Extenra `v6.1.0` Interface Contracts (`AnalyzerPolicyV1` & `TestHarnessV1`)**: Refactored modular renderer modules (`runtime/renderer/`, 13 deterministic files including `package.json` CommonJS boundary) to pass `@extenra/sdk` `ag-addon check --policy 1` with zero diagnostics, removed direct host-internal DOM marker coupling, and migrated parity verification to `TestHarnessV1`.
- **Resilient Post-Compaction Auto-Resume & State Isolation**: Improved compaction completion tracking across host-native checkpoints and degraded tail polling, preserved consecutive auto-resume circuit-breaker counters across bounded windows, and enforced sequence-epoch guards before compaction state transitions.
- **Hardened Shared-World, Lifecycle & Installer Safety**: Enforced own-property lookups on bridge snapshots and add-on descriptors, Fail-Closed redaction fallback handling, complete in-place installer rollback on cross-device fallback failures, and `prepack` deterministic bundle verification.
- **WCAG 2.2 AA UI/UX & Standalone Concurrency Polish**: Improved focus/hover and expanded-button contrast across Dark/Light themes, fixed narrow-viewport breakdown reflow, guarded Standalone buttons against duplicate concurrent submissions, and added IME composition grace handling.

## Upgrading & Breaking Changes
- **Minimum Host Version Raised to Extenra `6.1.0`**: Upgrade Extenra Desktop to `v6.1.0` or newer and rebuild connected Remote Web userscript bundles before upgrading `antigravity-statusbar` (Node.js `>= 24.0.0` remains required).
- **Trust Pin Re-Approval**: Because the deterministic 13-file `runtime/renderer/` bundle digest changed, run `npm run install-plugin` and approve the updated Merkle SHA-256 pin once:
  ```bash
  node bin/addon-host.js --register ~/.gemini/config/plugins/antigravity-statusbar/addon-manifest.v4.json
  node bin/addon-host.js trust approve antigravity-statusbar
  ```

## What's Changed

### Security
- Enforced own-property checks when reading external bridge snapshots and add-on descriptors so inherited object properties cannot alter authentication mode or button state.
- Hardened UI redaction and warning logging boundaries to fail closed with safe fallback text without emitting raw message details or propagating unexpected object errors.
- Expanded CLI option-injection filtering to reject all Unicode dash/minus prefixes and broadened superseded-instance ownership checks for Sidecar lifecycle isolation.

### Added
- Added `runtime/renderer/package.json` (`{"type": "commonjs"}`) to the deterministic 13-file renderer bundle for native Node.js CommonJS loading under ESM package roots.
- Added `prepack` build-and-verify hook in `package.json` so `npm pack` always includes the verified 13-file `runtime/renderer/` bundle.
- Added ADR-0006 documenting Extenra `v6.1.0` interface contract and analyzer policy alignment.

### Changed
- Aligned `addon-manifest.v4.json`, `package.json`, `plugin.json`, CI workflows, and bilingual EN/KO documentation with Extenra `v6.1.0` (`minHostVersion: "6.1.0"`).
- Centralized remaining closed-set error codes, timeout codes, and anchor keys into immutable enums, switched release archive output to atomic writes, and removed OS-name branching from test suites.

### Fixed
- Fixed post-compaction auto-resume tracking when a host-native checkpoint or temporary tail-step omission occurs while a `/compact` turn is pending.
- Fixed auto-resume circuit-breaker state clearing prematurely within the active window and prevented stale out-of-order snapshot polls from mutating active compaction locks.
- Fixed input focus/hover and expanded toolbar button contrast, narrow-viewport breakdown wrapping, placeholder contrast, duplicate concurrent Standalone submissions, and incomplete rollback during in-place installer fallback.

## Compatibility & Verification
- **Supported Environments**: Windows / macOS / Linux, Node.js `>= 24.0.0`, Extenra `>= 6.1.0`
- **Manifest Contract**: `AddonManifest.v4` (`schemaVersion: 4`, `apiVersion: 3`, `minHostVersion: "6.1.0"`)
- **Modular Renderer Bundle Merkle SHA-256**: `b0ed812b94d96d0522bdb322c43db29832e4bd094a9b4d8327ea3e39989cdadf` (13 files)
- **Release Assets**: `antigravity-statusbar-v6.1.0.tar.gz`, `SHA256SUMS.txt`
- **Full Changelog**: https://github.com/jaeseongs95/antigravity-statusbar/compare/v6.0.1...v6.1.0

---

# v6.1.0 (2026-12-28)

`antigravity-statusbar`를 **Extenra `v6.1.0`** 공개 인터페이스 계약(`AddonContextV3`, `TestHarnessV1`, `AnalyzerPolicyV1`, 닫힌 Shadow DOM 오버레이 격리, 즉시 신뢰 철회, 네이티브 CommonJS 로딩)에 맞춰 전면 정렬한 마이너 릴리즈입니다. 공유 월드 방어, 압축 이후 자동 재개 안정성, WCAG 2.2 AA 명도 대비·리플로우 및 크로스 OS 패키징 결정론을 함께 강화했습니다.

## 핵심 변경사항
- **Extenra `v6.1.0` 인터페이스 계약 (`AnalyzerPolicyV1` · `TestHarnessV1`)**: 13개 결정론적 파일(`package.json` CommonJS 경계 포함)로 구성된 모듈형 렌더러(`runtime/renderer/`)가 `@extenra/sdk` `ag-addon check --policy 1`을 0진단으로 통과하도록 개편하고, 호스트 내부 DOM 마커 직접 의존을 제거했으며 패리티 검증을 `TestHarnessV1` 공개 계약으로 전환했습니다.
- **압축 이후 자동 재개 및 상태 격리 안정화**: 호스트 자체 체크포인트 및 일시적 tail 스텝 누락 상황에서도 대기 중인 `/compact` 자동 재개 상태를 보존하고, 연속 자동 재개 회로차단기가 지정 윈도 내에서 유지되도록 개선했으며, 상태 전이 전에 시퀀스 에포크 가드를 선행 적용했습니다.
- **공유 월드·생명주기·설치기 안전성 강화**: 브리지 스냅샷과 애드온 정의의 자체 속성(`Object.hasOwn`) 검증, Fail-Closed 마스킹 폴백, 인플레이스 설치 폴백 중도 실패 시 완전 롤백 및 `prepack` 번들 자동 빌드·검증을 적용했습니다.
- **WCAG 2.2 AA UI/UX 및 Standalone 동시성 개선**: 다크/라이트 테마의 입력 포커스·호버 및 확장 버튼 명도 대비와 320px 좁은 창 리플로우를 개선하고, Standalone 버튼 중복 제출 잠금 및 한글 IME 조합 종료 유예창을 보강했습니다.

## 업그레이드 안내 및 호환성 변경
- **최소 호스트 버전 상향 (Extenra `6.1.0` 이상)**: `antigravity-statusbar`를 업그레이드하기 전에 Extenra 데스크톱을 `v6.1.0` 이상으로 업그레이드하고 원격 웹 유저스크립트 번들을 다시 빌드하세요(Node.js `24.0.0` 이상 유지).
- **신뢰 핀 1회 재승인**: 결정론적 13파일 `runtime/renderer/` 번들 해시가 갱신되므로 `npm run install-plugin` 실행 후 갱신된 Merkle SHA-256 신뢰 핀을 1회 승인하세요.
  ```bash
  node bin/addon-host.js --register ~/.gemini/config/plugins/antigravity-statusbar/addon-manifest.v4.json
  node bin/addon-host.js trust approve antigravity-statusbar
  ```

## 변경 상세

### 보안 강화
- 외부 브리지 스냅샷과 애드온 속성 조회 시 자체 속성 검증을 강제해 상속된 객체 속성이 인증 모드나 버튼 상태를 변경하지 못하도록 차단했습니다.
- UI 마스킹 및 경고 로그 경계를 단일 안전 경로로 강화해 예외나 비문자열 반환 시 원문 노출이나 크래시 없이 안전 폴백 문구를 표시하도록 개선했습니다.
- CLI 옵션 인젝션 차단을 모든 유니코드 대시·마이너스 접두 문자로 확장하고, Sidecar 소유권 보안 오류 검증 범위를 보강했습니다.

### 신규 기능
- ESM 루트 패키지 환경에서 네이티브 Node.js CommonJS 로딩을 보장하기 위해 결정론적 13파일 렌더러 번들에 `runtime/renderer/package.json`(`{"type": "commonjs"}`)을 추가했습니다.
- `package.json`에 `prepack` 빌드·검증 훅을 추가해 클린 체크아웃에서 `npm pack` 실행 시에도 13파일 `runtime/renderer/` 번들이 항상 포함·검증되도록 했습니다.
- Extenra `v6.1.0` 인터페이스 계약 및 정적 분석 정책 정렬을 기록한 ADR-0006을 추가했습니다.

### 개선 및 변경
- `addon-manifest.v4.json`, `package.json`, `plugin.json`, CI 워크플로 및 한영 문서를 Extenra `v6.1.0`(`minHostVersion: "6.1.0"`) 기준으로 동기화했습니다.
- 잔여 폐쇄 집합 오류 코드·타임아웃 코드·앵커 키를 불변 열거형으로 중앙화하고, 릴리즈 아카이브 쓰기를 원자적 교체로 전환했으며, 테스트 스위트의 OS 이름 분기를 제거했습니다.

### 버그 수정
- `/compact` 대기 중 호스트 자체 체크포인트나 일시적 tail 조회 누락이 발생해도 자동 재개 상태가 유실되지 않도록 수정했습니다.
- 자동 재개 회로차단기 카운터가 윈도 내에서 조기 초기화되던 문제와 지연 도착한 구 스냅샷 폴링이 진행 중인 압축 락을 해제하던 문제를 수정했습니다.
- 입력 필드 포커스·호버 및 확장 상태 버튼 대비 저하, 320px 좁은 화면의 토큰 상세 가로 이탈, 플레이스홀더 대비 미달, Standalone 버튼 중복 POST 요청 및 인플레이스 설치 폴백 중도 실패 시 불완전 롤백 문제를 수정했습니다.

## 호환성 및 배포 정보
- **지원 환경**: Windows / macOS / Linux, Node.js `>= 24.0.0`, Extenra `>= 6.1.0`
- **매니페스트 규격**: `AddonManifest.v4` (`schemaVersion: 4`, `apiVersion: 3`, `minHostVersion: "6.1.0"`)
- **모듈형 렌더러 번들 Merkle SHA-256**: `b0ed812b94d96d0522bdb322c43db29832e4bd094a9b4d8327ea3e39989cdadf` (13파일)
- **릴리즈 자산**: `antigravity-statusbar-v6.1.0.tar.gz`, `SHA256SUMS.txt`
- **전체 변경 이력**: https://github.com/jaeseongs95/antigravity-statusbar/compare/v6.0.1...v6.1.0

---

# v6.0.1 (2026-12-20)

호스트 재시작 이후 이전 세션의 고아 Sidecar 프로세스가 포트를 점유해 상태바가 `상태바: 재연결 중...`에 고착되는 현상을 근본 해소하는 패치 릴리즈입니다. 대체된 구 Sidecar의 자동 포트 반납·자가 종료와 렌더러 포트 불일치 복구 판정을 강화했습니다.

## 핵심 변경사항
- **대체된(Superseded) Sidecar 소유권 양보 및 자가 종료**: OS 중립 프로세스 생존 확인을 통해 더 최신의 살아있는 Sidecar 인스턴스가 무비밀 런타임 브리지(`antigravity-statusbar-runtime.json`) 소유권을 인계받았음을 감지하면, 구 Sidecar가 새 인스턴스의 런타임 파일을 훼손하지 않고 점유 중인 호스트 리스 포트를 즉시 반납한 뒤 안전하게 종료합니다.
- **Fail-Closed 리스 교체 보호**: 이미 대체된 고아 Sidecar가 호스트 재시작 후 새로 발급된 포트 리스를 흡수하지 못하도록 차단하고 `403 FORBIDDEN_LEASE` 응답과 함께 포트를 양보해 활성 Sidecar가 무중단으로 재바인딩할 수 있게 합니다.
- **렌더러 포트 불일치 자동 복구 보강**: 호스트 리스 오리진과 런타임 브리지 오리진이 서로 다른 불일치 상태에서는 텔레메트리 비의존 설정 조회 성공이나 미가용 할당량 응답만으로 오리진을 검증 완료 처리하지 않도록 개선하여, 실제 세션/스냅샷 호출 실패 시 `allocatePort({ forceRotate: true })` 복구가 안정적으로 발동합니다.

## 업그레이드 안내 및 호환성
- **`6.0.x` 무중단 패치 업그레이드**: **Extenra `6.0.0` 이상**(`v6.0.1+` 권장) 및 **Node.js `24.0.0` 이상** 환경과 100% 호환되며 기존 `data/settings.json` 설정은 그대로 유지됩니다.
- **신뢰 핀 1회 재승인**: 서명된 모듈형 `runtime/renderer/` 번들 해시가 갱신되므로 `npm run install-plugin` 실행 후 갱신된 Merkle SHA-256 신뢰 핀을 1회 승인하세요.
  ```bash
  node bin/addon-host.js --register ~/.gemini/config/plugins/antigravity-statusbar/addon-manifest.v4.json
  node bin/addon-host.js trust approve antigravity-statusbar
  ```

## 변경 상세

### 보안 강화
- 호스트 포트 리스 재적재 전에 대체된 인스턴스 여부를 먼저 검증해, 호스트 재시작 후 잔류한 고아 Sidecar가 신규 호스트 브로커 리스 자격증명을 인계받지 못하도록 차단했습니다.

### 버그 수정
- 이전 호스트 세션에서 종료되지 않고 남은 고아 Sidecar가 기본 루프백 포트(`18910`)를 점유해 새 Sidecar가 임시 포트로 밀려나고 상태바가 `재연결 중...` 상태에 영구 고착되는 문제를 수정했습니다.
- 호스트 오리진과 브리지 오리진이 불일치할 때 설정 조회 응답만으로 검증 완료를 확정해 자동 포트 회전 복구가 차단되던 렌더러 판정 오류를 수정했습니다.

### 개선 및 변경
- 런타임 브리지 게시기에 OS 중립 시그널-0 프로세스 생존 확인과 대체 소유권 감지를 추가하고, 렌더러 부트스트랩의 리스 복구 프로브를 단일화했으며, 좀비 Sidecar 포트 양보 및 불일치 오리진 자동 회전 복구를 검증하는 회귀 테스트를 추가했습니다.

## 호환성 및 배포 정보
- **지원 환경**: Windows / macOS / Linux, Node.js `>= 24.0.0`, Extenra `>= 6.0.0` (`v6.0.1+` 권장)
- **매니페스트 규격**: `AddonManifest.v4` (`schemaVersion: 4`, `apiVersion: 3`)
- **모듈형 렌더러 번들 Merkle SHA-256**: `fc2ef511e0da18206a27c4fdd252adf2d06000ac5819d4b25a16fbe1790117c1` (12파일)
- **릴리즈 자산**: `antigravity-statusbar-v6.0.1.tar.gz`, `SHA256SUMS.txt`
- **전체 변경 이력**: https://github.com/jaeseongs95/antigravity-statusbar/compare/v6.0.0...v6.0.1

---

# v6.0.0 (2026-12-16)

Major release migrating `antigravity-statusbar` to **Extenra `v6.0.0+`** (`AddonManifest.v4`, verified against Extenra `v6.0.1`), replacing single-file static renderer packaging with a deterministic 12-file modular CommonJS + frozen JSON bundle sealed by Merkle SHA-256, tightening cross-module static safety and host policy alignment, and completing closed-set enumeration centralization across the codebase.

## Highlights
- **Modular `AddonManifest.v4` Renderer Bundle (`runtime/renderer/`)**: Replaces monolithic single-file `runtime/statusbar-renderer.js` packaging with 12 deterministic CommonJS and frozen JSON modules (`index.js`, `ports.js`, `addon-host-adapter.js`, `i18n.js`, `api-client.js`, `addon-bridge.js`, `bar-view.js`, `surface-views.js`, `bar-controller.js`, `bootstrap.js`, `config.json`, `enums.json`) sealed by Extenra's domain-separated Merkle SHA-256 (`extenra-renderer-bundle-v1`) in `integrity.rendererBundleSha256`.
- **Cross-Module AST Safety & Extenra `v6.0.1` Parity**: Hardens renderer timer callbacks, DOM element/attribute handling, and module graph boundaries so the full 12-file bundle passes `@extenra/sdk` `ag-addon check` and `createTestHost().mountPluginDir()` across both Desktop and Remote Web surfaces with zero violations.
- **Fail-Closed Builder, Packager & Installer**: `scripts/build-renderer.mjs` auto-synchronizes `addon-manifest.v4.json` Merkle digests and verifies on-disk/manifest parity (`--no-sync-manifest`, `--check`); `scripts/pack-release.mjs` validates `schemaVersion: 4`, `entry.rendererBundle`, and Merkle integrity fail-closed; `scripts/install-plugin.mjs` deploys the modular directory and cleans up legacy `v2`/`v3` artifacts.
- **Complete Enumeration Centralization & Documentation Alignment**: Centralizes remaining closed-set locale, quota window, feedback target, session sentinel, and Sidecar API path literals into frozen enums, removes artificial legacy single-file bundle byte limits in favor of Extenra `v6.0.0` modular budgets, and adds [ADR-0005](https://github.com/jaeseongs95/antigravity-statusbar/blob/v6.0.0/docs/architecture/decisions/0005-modular-renderer-bundle-addon-manifest-v4.md) alongside synchronized English and Korean documentation.

## Upgrading & Breaking Changes
- **Minimum Host Version Raised to Extenra `6.0.0` (Extenra `v6.0.1+` Recommended)**: Upgrade Extenra Desktop to `v6.0.1` or later (`node bin/addon-host.js --upgrade`) and rebuild connected Remote Web bundles before upgrading `antigravity-statusbar` (Node.js `>= 24.0.0` remains required). Extenra `5.x` and earlier are no longer supported.
- **New `addon-manifest.v4.json` & Trust Pin Re-Approval (`trust-policy.json` `schemaVersion: 2`)**: After running `npm run install-plugin` (which preserves `data/settings.json` and automatically removes obsolete `addon-manifest.v2.json`, `addon-manifest.v3.json`, and `runtime/statusbar-renderer.js`), register the v4 manifest and approve the Merkle SHA-256 trust pin once:
  ```bash
  node bin/addon-host.js --register ~/.gemini/config/plugins/antigravity-statusbar/addon-manifest.v4.json
  node bin/addon-host.js trust approve antigravity-statusbar
  ```
- **Supported Security Line Updated**: Security updates now cover the `6.0.x` line; versions `< 6.0.0` are unsupported (see [SECURITY.md](https://github.com/jaeseongs95/antigravity-statusbar/blob/v6.0.0/SECURITY.md)).

## What's Changed

### Security
- Adopted `AddonManifest.v4` (`schemaVersion: 4`, `apiVersion: 3`) with domain-separated Merkle SHA-256 verification (`integrity.rendererBundleSha256`) and strict fail-closed validation across renderer build, release archive packaging, and plugin installation.
- Expanded `settingsBridge` reserved host filename protections to match all 14 Extenra `v6.0.0+` reserved host files, and unified sync/async confinement helpers across the runtime publisher and Sidecar static asset resolver.
- Hardened renderer DOM element creation, attribute writes, timer scheduling, and option structures for strict cross-module static verification and shared-world isolation.

### Added
- Added `addon-manifest.v4.json`, deterministic modular CJS + JSON bundle generation (`renderAddonRendererBundleFiles`, `computeRendererBundleSha256`), and `ctx.net.canFetch` forwarding in the renderer host adapter and port assertions.
- Added `--no-sync-manifest` and on-disk/manifest Merkle drift verification to `scripts/build-renderer.mjs`.
- Added Desktop and Remote Web `createTestHost().mountPluginDir()` and `@extenra/sdk` `ag-addon check` parity coverage, plus [ADR-0005](https://github.com/jaeseongs95/antigravity-statusbar/blob/v6.0.0/docs/architecture/decisions/0005-modular-renderer-bundle-addon-manifest-v4.md).

### Changed
- Centralized remaining closed-set string literals (locales, quota windows, feedback targets, remote session sentinels, and Sidecar `/api/*` routes) into frozen enumeration objects across core, adapters, UI, and renderer modules.
- Replaced legacy single-file byte-cap assertions with Extenra `v6.0.0` modular bundle file-count, per-file, and total size budgets.
- Updated `package.json`, `package-lock.json`, `plugin.json`, `SECURITY.md` / `SECURITY.ko.md`, `README.md` / `README.ko.md`, `skills/statusbar-addon/SKILL.md`, all English/Korean docs, and GitHub Actions CI (`@extenra/sdk` pinned to Extenra `v6.0.1`).

### Removed
- Removed obsolete `addon-manifest.v3.json` and single-file `runtime/statusbar-renderer.js` production build output.

## Compatibility & Verification
- **Supported Environments**: Windows / macOS / Linux, Node.js `>= 24.0.0`, Extenra `>= 6.0.0` (`v6.0.1+` recommended)
- **Manifest Contract**: `AddonManifest.v4` (`schemaVersion: 4`, `apiVersion: 3`)
- **Modular Renderer Bundle Merkle SHA-256**: `14385c7553d00b84cf0cf0660a1f0a2629910127fc0bba1724d85930bd40ecfb` (12 files)
- **Release Assets**: `antigravity-statusbar-v6.0.0.tar.gz`, `SHA256SUMS.txt`
- **Full Changelog**: https://github.com/jaeseongs95/antigravity-statusbar/compare/v5.0.1...v6.0.0

---

# v6.0.0 (2026-12-16)

`antigravity-statusbar`를 **Extenra `v6.0.0+`**(`AddonManifest.v4`, Extenra `v6.0.1` 기준 검증)로 전면 전환하는 메이저 릴리즈입니다. 단일 파일 정적 렌더러 패키징을 Merkle SHA-256으로 봉인된 결정론적 12개 파일 모듈형 CommonJS + 불변 JSON 번들(`runtime/renderer/`)로 교체하고, 교차 모듈 정적 안전성·호스트 정책 정렬·폐쇄 집합 열거형 전수 중앙화를 완료했습니다.

## 핵심 변경사항
- **`AddonManifest.v4` 모듈형 렌더러 번들 (`runtime/renderer/`) 전환**: 단일 `runtime/statusbar-renderer.js`를 12개 결정론적 CommonJS·불변 JSON 모듈(`index.js`, `ports.js`, `addon-host-adapter.js`, `i18n.js`, `api-client.js`, `addon-bridge.js`, `bar-view.js`, `surface-views.js`, `bar-controller.js`, `bootstrap.js`, `config.json`, `enums.json`)로 분리하고 Extenra 도메인 분리 Merkle SHA-256(`extenra-renderer-bundle-v1`)을 `integrity.rendererBundleSha256`에 봉인합니다.
- **교차 모듈 AST 안전성 및 Extenra `v6.0.1` 호환성 검증**: 렌더러 타이머 콜백, DOM 요소·속성 처리 및 모듈 그래프 경계를 강화해 12개 모듈 전체가 `@extenra/sdk` `ag-addon check`와 데스크톱·원격 웹 양쪽 `createTestHost().mountPluginDir()`를 위반 0건으로 통과합니다.
- **Fail-Closed 빌더·패키저·설치기 고도화**: `scripts/build-renderer.mjs`가 `addon-manifest.v4.json`의 Merkle 해시를 자동 동기화하고 디스크·매니페스트 불일치를 차단(`--no-sync-manifest`, `--check`)하며, `scripts/pack-release.mjs`가 `schemaVersion: 4`·`entry.rendererBundle`·Merkle 무결성을 검증하고, `scripts/install-plugin.mjs`가 모듈형 번들 배포 및 구 `v2`/`v3` 잔여 파일 정리를 수행합니다.
- **열거형 전수 중앙화 및 문서 전면 동기화**: 잔여 로케일·할당량 구간·피드백 대상·원격 세션 식별자·Sidecar `/api/*` 경로 리터럴을 동결 열거형으로 중앙화하고, 인위적 단일 파일 크기 제한을 Extenra `v6.0.0` 모듈형 예산 기준으로 교체했으며, [ADR-0005](https://github.com/jaeseongs95/antigravity-statusbar/blob/v6.0.0/docs/architecture/decisions/0005-modular-renderer-bundle-addon-manifest-v4.md)와 한영 문서를 전면 동기화했습니다.

## 업그레이드 안내 및 호환성 변경
- **최소 호스트 버전 상향 (Extenra `6.0.0` 이상, `v6.0.1+` 권장)**: 업그레이드 전에 데스크톱 Extenra를 `v6.0.1` 이상으로 업그레이드하고(`node bin/addon-host.js --upgrade`) 연결된 원격 웹 번들을 다시 빌드하세요(Node.js `24.0.0` 이상 유지). Extenra `5.x` 이하 버전은 더 이상 지원되지 않습니다.
- **`addon-manifest.v4.json` 등록 및 신뢰 핀 1회 재승인 (`trust-policy.json` `schemaVersion: 2`)**: `npm run install-plugin` 실행(기존 `data/settings.json` 보존, 구 `addon-manifest.v2.json`·`addon-manifest.v3.json`·`runtime/statusbar-renderer.js` 자동 정리) 후 v4 매니페스트 등록 및 Merkle SHA-256 신뢰 승인을 1회 수행하세요.
  ```bash
  node bin/addon-host.js --register ~/.gemini/config/plugins/antigravity-statusbar/addon-manifest.v4.json
  node bin/addon-host.js trust approve antigravity-statusbar
  ```
- **보안 지원 버전 갱신**: 보안 업데이트는 `6.0.x` 라인을 대상으로 제공되며 `< 6.0.0` 버전은 지원이 종료되었습니다([SECURITY.ko.md](https://github.com/jaeseongs95/antigravity-statusbar/blob/v6.0.0/SECURITY.ko.md)).

## 변경 상세

### 보안 강화
- 도메인 분리 Merkle SHA-256 검증(`integrity.rendererBundleSha256`)이 적용된 `AddonManifest.v4`(`schemaVersion: 4`, `apiVersion: 3`)를 채택하고, 번들 빌드·릴리즈 아카이브 패키징·플러그인 설치 전 구간에 Fail-Closed 무결성 검증을 적용했습니다.
- `settingsBridge` 예약 호스트 파일명 보호 목록을 Extenra `v6.0.0+` 예약 파일 14종 전체로 확장하고, 런타임 게시기와 Sidecar 정적 자산 경로 검증의 동기·비동기 격리 헬퍼를 통합했습니다.
- 엄격한 교차 모듈 정적 검증과 공유 월드 격리를 충족하도록 렌더러 DOM 요소 생성, 속성 설정, 타이머 스케줄링 및 옵션 구조를 강화했습니다.

### 신규 기능
- `addon-manifest.v4.json`, 결정론적 모듈형 CommonJS + JSON 번들 생성기(`renderAddonRendererBundleFiles`, `computeRendererBundleSha256`), 렌더러 호스트 어댑터 및 포트 계약의 `ctx.net.canFetch` 전달을 추가했습니다.
- `scripts/build-renderer.mjs`에 `--no-sync-manifest` 플래그와 디스크·매니페스트 Merkle 드리프트 검증을 추가했습니다.
- 데스크톱·원격 웹 `createTestHost().mountPluginDir()` 및 `@extenra/sdk` `ag-addon check` 패리티 테스트와 [ADR-0005](https://github.com/jaeseongs95/antigravity-statusbar/blob/v6.0.0/docs/architecture/decisions/0005-modular-renderer-bundle-addon-manifest-v4.md)를 추가했습니다.

### 개선 및 변경
- 핵심·어댑터·UI·렌더러 전반의 잔여 폐쇄 집합 문자열(로케일, 할당량 구간, 피드백 대상, 원격 세션 센티넬, Sidecar `/api/*` 경로)을 `Object.freeze` 열거형으로 중앙화했습니다.
- 구 단일 파일 바이트 상한 단언을 Extenra `v6.0.0` 모듈형 번들 파일 수·파일당·전체 크기 예산 검증으로 교체했습니다.
- `package.json`, `package-lock.json`, `plugin.json`, `SECURITY.md` / `SECURITY.ko.md`, `README.md` / `README.ko.md`, `skills/statusbar-addon/SKILL.md`, 전체 한영 문서 및 GitHub Actions CI(`@extenra/sdk` Extenra `v6.0.1` 고정)를 동기화했습니다.

### 제거
- 구 `addon-manifest.v3.json` 및 단일 파일 프로덕션 산출물 `runtime/statusbar-renderer.js`를 제거했습니다.

## 호환성 및 배포 정보
- **지원 환경**: Windows / macOS / Linux, Node.js `>= 24.0.0`, Extenra `>= 6.0.0` (`v6.0.1+` 권장)
- **매니페스트 규격**: `AddonManifest.v4` (`schemaVersion: 4`, `apiVersion: 3`)
- **모듈형 렌더러 번들 Merkle SHA-256**: `14385c7553d00b84cf0cf0660a1f0a2629910127fc0bba1724d85930bd40ecfb` (12파일)
- **릴리즈 자산**: `antigravity-statusbar-v6.0.0.tar.gz`, `SHA256SUMS.txt`
- **전체 변경 이력**: https://github.com/jaeseongs95/antigravity-statusbar/compare/v5.0.1...v6.0.0

---

# v5.0.1 (2026-12-10)

Patch release hardening Desktop lease recovery, asynchronous Sidecar/Publisher I/O, atomic settings import, frozen domain/renderer enumerations, UI accessibility, and bilingual architecture/configuration documentation for **Extenra `v5.0.0+`**.

## What's Changed

### Fixed
- **Lease Recovery Resilience**: Guarded `recoverLease` single-flight state against synchronous exceptions in host port allocation so subsequent Desktop recovery attempts are never wedged.
- **Asynchronous Sidecar & Publisher I/O**: Switched Sidecar lease reloads, static asset resolution, and `settingsBridge` publisher path checks to `fs.promises`, added mismatch reload throttling, and aligned Windows `realpathSync.native` canonicalization with `fs.promises.realpath`.
- **Symmetric Token & Lease Validation**: Aligned control-character and whitespace-padding rejection consistently across Sidecar token checks and host port lease readers.
- **Statusbar Render Memoization & `/compact` Parsing**: Included `bridgeError` in non-null snapshot render memoization keys so `data-bridge-error` updates and clears reliably, and unified `/compact` boundary matching (`/^\/compact(?:\s|$)/`) across whitespace characters.
- **Atomic Bulk Settings Import**: Added atomic `modelLimits` array updates in storage and service layers so settings import completes in a single POST and single lock/fsync cycle.

### Changed
- **Frozen Enumerations & Shared Safety Boundary**: Centralized closed-set domain and renderer string enumerations into `Object.freeze` constants across core, storage, adapters, UI, and CLI, and moved filesystem path safety helpers into `src/adapters/shared/fs-safety.mjs` with static architecture boundary checks.
- **UI & Accessibility**: Removed unused serialized renderer config fields, linked inline Settings tab/tabpanel ARIA attributes, scoped auxiliary UI live regions, and added `prefers-reduced-motion` and `:focus-visible` styling.
- **Documentation**: Synchronized English/Korean configuration schemas (disk tuple arrays, internal metadata keys, `STATUSBAR_SWEEP_INTERVAL_MS`), aligned architecture overview docs with secret-free `settingsBridge` + ADR-0004 (with back-reference from ADR-0001), and aligned English/Korean installation trust approval commands.

## Compatibility & Verification
- **Supported Environments**: Windows / macOS / Linux, Node.js `>= 24.0.0`, Extenra `>= 5.0.0`
- **Release Assets**: `antigravity-statusbar-v5.0.1.tar.gz`, `SHA256SUMS.txt`
- **Full Changelog**: https://github.com/jaeseongs95/antigravity-statusbar/compare/v5.0.0...v5.0.1

---

# v5.0.1 (2026-12-10)

**Extenra `v5.0.0+`** 환경에서 데스크톱 리스 복구 안정성, Sidecar·Publisher 비동기 I/O, 설정 가져오기 원자성, 동결 열거형 중앙화, UI 접근성 및 한영 아키텍처·설정 문서를 보강한 패치 릴리즈입니다.

## 변경 상세

### 수정
- **리스 복구 안정성**: `recoverLease` 단일 비행 상태가 호스트 포트 할당 동기 예외로 영구 고착되지 않도록 보강했습니다.
- **Sidecar·Publisher 비동기 I/O 및 Windows 경로 정렬**: Sidecar 리스 재읽기, 정적 자산 경로 검증 및 `settingsBridge` 게시 경로 검사를 `fs.promises` 기반으로 전환하고, 불일치 재읽기 스로틀링과 Windows `realpathSync.native` 정규화 일치를 적용했습니다.
- **토큰·리스 대칭 검증**: Sidecar 토큰 검증과 포트 리스 리더 전반에서 공백 패딩 및 제어문자 거부를 대칭화했습니다.
- **상태바 메모이제이션 및 `/compact` 경계 파싱**: non-null 스냅샷 메모이제이션 키에 `bridgeError`를 포함해 `data-bridge-error` 속성 갱신·제거가 누락되지 않도록 수정하고, `/compact` 공백 경계 판별을 `/^\/compact(?:\s|$)/`로 통일했습니다.
- **원자적 설정 일괄 가져오기**: 저장소와 서비스 계층에 `modelLimits` 배열 일괄 원자적 갱신을 추가해 설정 복원이 단일 POST 및 단일 파일 락/fsync로 완료되도록 개선했습니다.

### 변경
- **동결 열거형 중앙화 및 공용 안전 경계 이전**: 핵심·저장소·어댑터·UI·CLI 전반의 폐쇄 집합 문자열을 `Object.freeze` 열거형으로 중앙화하고, 경로 안전 유틸리티를 `src/adapters/shared/fs-safety.mjs`로 이전해 정적 경계 테스트를 추가했습니다.
- **UI 및 접근성**: 미사용 렌더러 직렬화 필드를 제거하고 인라인 설정 탭 ARIA 연결, 보조 UI live region 범위 조정, `prefers-reduced-motion` 및 `:focus-visible` 스타일을 보강했습니다.
- **문서 동기화**: 한영 설정 레퍼런스(디스크 튜플 배열 스키마, 내부 메타 키, `STATUSBAR_SWEEP_INTERVAL_MS`), 무비밀 브리지 아키텍처 개요 및 ADR-0004(ADR-0001 역참조 포함), 설치 가이드 신뢰 승인 CLI 명령어를 최신 구현과 동기화했습니다.

## 호환성 및 검증
- **지원 환경**: Windows / macOS / Linux, Node.js `>= 24.0.0`, Extenra `>= 5.0.0`
- **릴리즈 자산**: `antigravity-statusbar-v5.0.1.tar.gz`, `SHA256SUMS.txt`
- **전체 변경 이력**: https://github.com/jaeseongs95/antigravity-statusbar/compare/v5.0.0...v5.0.1

---

# v5.0.0 (2026-12-08)

Major release aligning `antigravity-statusbar` with **Extenra `v5.0.0`**, adopting tokenless host-brokered loopback lease authentication with secret-free `settingsBridge` discovery metadata, adding bounded Desktop port-collision self-healing and structured diagnostics surfacing, and hardening installer, packager, storage, and concurrency boundaries.

## Highlights
- **Extenra `v5.0.0` Alignment (`AddonManifest.v3` Only)**: Aligns `compatibility.minHostVersion` to `5.0.0`, matches Extenra `v5.0.0`'s default-deny `settingsBridge.rejectSecrets: true` boundary, enforces unconditional `permissions.services.provide` (`host.statusbar`) compatibility, and verifies the static renderer bundle with `@extenra/sdk`'s unified bundled Acorn 8.19 AST analyzer in CI.
- **Tokenless Host-Brokered Authentication & Secret-Free `settingsBridge`**: Removes plaintext tokens from `antigravity-statusbar-runtime.json` in favor of non-secret instance ownership identifiers (`instanceId`), routes all Desktop and Remote Web host-brokered requests via tokenless `ctx.net.fetch`, and enforces fail-closed `403 FORBIDDEN_LEASE` lease validation on the local Sidecar.
- **Bounded Desktop Lease Recovery & Structured Error Diagnostics**: Automatically heals Desktop port collisions and lease mismatches via `ctx.net.resolvePort` probing followed by bounded, cooldown-gated `ctx.net.allocatePort({ forceRotate: true })` recovery, and surfaces sanitized bridge diagnostics via `ctx.security.sanitizeError` directly on the statusbar and host error toasts without echoing raw strings.
- **Storage, Installer & Release Packager Hardening**: Preserves exact binary bytes across `Uint8Array` and subarray inputs in atomic file writes, unifies output path validation across `--check` and write modes in the release packager, and validates source repository directories consistently across `--dry-run` and full installations.

## Upgrading & Breaking Changes
- **Minimum Host Version Raised to Extenra `5.0.0`**: Upgrade Extenra Desktop to `v5.0.0` or later (`node bin/addon-host.js --upgrade`) and rebuild connected Remote Web userscript/extension bundles before installing `antigravity-statusbar` `v5.0.0` (Node.js `>= 24.0.0` remains required).
- **Secret-Free `settingsBridge` (`rejectSecrets: true`)**: Desktop Sidecar runtime discovery metadata no longer writes plaintext tokens to `antigravity-statusbar-runtime.json`. Standalone non-broker local API callers continue to authenticate via `X-Statusbar-Token`.
- **Trusted Renderer Re-Approval**: Because `runtime/statusbar-renderer.js` has been updated, approve the new SHA-256 trust pin once in Extenra (`node bin/addon-host.js trust approve antigravity-statusbar`) and restart Antigravity Desktop. Existing `data/settings.json` limits and custom buttons are preserved automatically.

## What's Changed

### Security
- Promoted host-brokered loopback lease verification (`X-Addon-Host-Broker: 1` and host lease headers) to fail-closed primary authentication (`403 FORBIDDEN_LEASE`) with immediate invalidation when a lease is revoked, while keeping browser CORS `Access-Control-Allow-Headers` unchanged.
- Removed plaintext tokens from `settingsBridge` runtime discovery files, enabled `settingsBridge.rejectSecrets: true`, and replaced token-based multi-instance ownership checks with non-secret `instanceId` validation.
- Enforced fail-closed `ERR_BROKER_NET_FETCH_REQUIRED` when broker auth mode is requested without a host `ctx.net.fetch` implementation, and omitted `X-Statusbar-Token` on brokered calls.
- Aligned loopback port validation (rejecting leading-zero ports), build/publish token trimming and control-character rejection, intermediate non-directory path checks (`ERR_NOT_A_DIRECTORY`), release packager `--check`/write output target parity, and plugin installer source-directory validation across Windows and POSIX.

### Added
- Exposed `ctx.env.capabilities.hasStructuredDiagnostics` and `ctx.security.sanitizeError` through the renderer host adapter and port assertions, surfacing sanitized `settingsBridge` diagnostics via statusbar badges, localized templates, and host `error` toasts.
- Added Desktop `EADDRINUSE` / `403 FORBIDDEN_LEASE` self-healing with `resolvePort` probing, single-flight bounded `allocatePort({ forceRotate: true })` retries, rebind wait, cooldown enforcement, and full timer cleanup on `dispose()`.
- Added `@extenra/sdk` `ag-addon check` verification pinned to Extenra `v5.0.0` in GitHub Actions CI.

### Changed
- Raised plugin version and `compatibility.minHostVersion` to `5.0.0` across manifests, lockfiles, `SECURITY.md` / `SECURITY.ko.md` (`5.0.x` supported), and all English/Korean documentation including updated API authentication and error code references.

### Fixed
- Fixed atomic file write helpers to preserve exact binary bytes for standard `Uint8Array` and sliced `subarray` inputs alongside `Buffer` and `string` inputs.
- Fixed statusbar tooltip cleanup so error summary tooltips clear immediately when recovering to standby or live session snapshots.
- Fixed synchronous `settingsBridge` read exception handling so access failures clear stale connections and surface sanitized diagnostics instead of staying silently idle.

## Compatibility & Verification
- **Supported Environments**: Windows / macOS / Linux, Node.js `>= 24.0.0`, Extenra `>= 5.0.0`
- **Release Assets**: `antigravity-statusbar-v5.0.0.tar.gz`, `SHA256SUMS.txt`
- **Full Changelog**: https://github.com/jaeseongs95/antigravity-statusbar/compare/v4.0.2...v5.0.0

---

# v5.0.0 (2026-12-08)

**Extenra `v5.0.0`** 메이저 릴리즈에 맞춰 `antigravity-statusbar`를 전면 정렬하고, 무토큰 호스트 브로커 루프백 리스 주 인증과 무비밀 `settingsBridge` 탐색 메타데이터 전환, 데스크톱 포트 충돌 자동 복구 및 구조화 오류 진단 표출, 저장소·설치기·패키저·동시성 경계 강화를 완료한 메이저 릴리즈입니다.

## 핵심 변경사항
- **Extenra `v5.0.0` 전면 정렬 (`AddonManifest.v3` 단일 계약)**: `compatibility.minHostVersion`을 `5.0.0`으로 상향하고, Extenra `v5.0.0`의 `settingsBridge.rejectSecrets: true` 기본 거부 정책과 `permissions.services.provide`(`host.statusbar`) 무조건 선언 검증에 정렬했으며, CI에서 `@extenra/sdk` 자립 번들 Acorn 8.19 단일 AST 검증(`ag-addon check`)을 실행합니다.
- **무토큰 호스트 브로커 인증 및 무비밀 `settingsBridge`**: `antigravity-statusbar-runtime.json`에서 평문 토큰을 완전히 제거하고 비비밀 인스턴스 식별자(`instanceId`) 기반 소유권 모델로 전환했으며, 데스크톱·원격 웹 브로커 요청을 무토큰 `ctx.net.fetch`로 전송하고 로컬 Sidecar에서 엄격한 Fail-Closed(`403 FORBIDDEN_LEASE`) 리스 인증을 강제합니다.
- **데스크톱 리스 자동 복구 및 구조화 오류 진단 표출**: 데스크톱 포트 충돌·리스 불일치 시 `ctx.net.resolvePort` 우선 프로브 후 횟수·쿨다운이 제한된 단일 비행 `ctx.net.allocatePort({ forceRotate: true })` 복구와 `dispose()` 타이머 완전 정리를 수행하며, `settingsBridge` 오류를 `ctx.security.sanitizeError`로 정제해 원문 노출 없이 상태바와 호스트 오류 토스트에 표출합니다.
- **저장소·설치기·릴리즈 패키저 경계 강화**: 원자적 파일 쓰기가 `Uint8Array` 및 `subarray` 입력의 원본 바이트를 손실 없이 보존하도록 수정하고, 릴리즈 패키저의 `--check`/쓰기 출력 경로 검증 패리티와 플러그인 설치기의 소스 디렉터리 사전 검증을 크로스 OS로 통일했습니다.

## 업그레이드 안내 및 호환성 변경
- **최소 Extenra 버전 `5.0.0` 상향**: `antigravity-statusbar` `v5.0.0` 설치 전에 데스크톱 Extenra를 `v5.0.0` 이상으로 업그레이드하고(`node bin/addon-host.js --upgrade`), 연결된 원격 웹 유저스크립트·확장 번들을 다시 빌드하세요(Node.js `24.0.0` 이상 요구 유지).
- **무비밀 `settingsBridge` (`rejectSecrets: true`)**: 데스크톱 Sidecar 탐색 메타데이터 파일에 더 이상 평문 토큰을 기록하지 않습니다. 단독 실행 비-브로커 로컬 API 호출자는 기존과 동일하게 `X-Statusbar-Token`으로 인증합니다.
- **신뢰 렌더러 재승인**: 정적 렌더러 번들(`runtime/statusbar-renderer.js`)이 갱신되었으므로 Extenra에서 1회 신뢰 승인(`node bin/addon-host.js trust approve antigravity-statusbar`) 후 Antigravity 데스크톱을 재시작하세요. 기존 `data/settings.json` 한도 설정과 커스텀 버튼은 자동으로 보존됩니다.

## 변경 상세

### 보안 강화
- 호스트 브로커 루프백 리스 인증(`X-Addon-Host-Broker: 1` 및 리스 헤더 4종)을 Fail-Closed 1차 주 인증(`403 FORBIDDEN_LEASE`)으로 승격하고 리스 회수 확인 시 기존 활성 리스를 즉시 무효화하며, 브라우저 CORS `Access-Control-Allow-Headers` 허용 범위는 그대로 유지했습니다.
- `settingsBridge` 런타임 탐색 파일에서 평문 토큰을 제거하고 `settingsBridge.rejectSecrets: true`를 명시했으며, 다중 인스턴스 종료 소유권 검사를 비비밀 `instanceId` 검증으로 전환했습니다.
- 브로커 인증 모드에서 호스트 `ctx.net.fetch`가 없을 때 `ERR_BROKER_NET_FETCH_REQUIRED`로 Fail-Closed 차단하고, 브로커 경유 요청에서는 `X-Statusbar-Token` 헤더를 생략합니다.
- 선행 0 포트 차단, 빌드·발행 시점 공백 전용 및 제어문자 토큰 거부, 중간 비-디렉터리 경로 거부(`ERR_NOT_A_DIRECTORY`), 릴리즈 패키저 `--check`/쓰기 출력 대상 패리티, 플러그인 설치기 소스 디렉터리 사전 검증을 Windows와 POSIX 모두에서 일관되게 정렬했습니다.

### 신규 기능
- 렌더러 호스트 어댑터와 포트 검증기에 `ctx.env.capabilities.hasStructuredDiagnostics` 및 `ctx.security.sanitizeError`를 연동해 정제된 `settingsBridge` 진단을 상태바 문구·속성 및 호스트 `error` 토스트로 표출합니다.
- 데스크톱 `EADDRINUSE` / `403 FORBIDDEN_LEASE` 상황에서 `resolvePort` 프로브, 단일 비행 횟수·쿨다운 제한 `allocatePort({ forceRotate: true })` 재바인딩 복구 및 `dispose()` 타이머 완전 정리를 추가했습니다.
- GitHub Actions CI에 Extenra `v5.0.0` 고정 커밋 체크아웃과 `@extenra/sdk` `ag-addon check` 정적 검증 단계를 추가했습니다.

### 개선 및 변경
- 매니페스트, 락파일, 보안 지원 정책(`SECURITY.md` / `SECURITY.ko.md` → `5.0.x` 지원) 및 API 인증·오류 코드 레퍼런스를 포함한 전체 영·한 문서를 `v5.0.0` / Extenra `5.0.0+` 기준으로 동기화했습니다.

### 버그 수정
- 원자적 파일 쓰기 함수가 `Buffer`·`string`뿐 아니라 표준 `Uint8Array` 및 슬라이스된 `subarray` 입력도 원본 바이트 그대로 기록하도록 수정했습니다.
- `settingsBridge` 오류 해소 후 대기 상태나 정상 스냅샷으로 복구될 때 상태바 버튼 툴팁에 이전 오류 요약이 남지 않도록 즉시 초기화했습니다.
- `settingsBridge` 동기 조회 예외가 발생할 때 무음 대기 상태로 머무르지 않고 기존 연결을 정리한 뒤 정제된 오류 진단을 표출하도록 수정했습니다.

## 호환성 및 배포 정보
- **지원 환경**: Windows / macOS / Linux, Node.js `>= 24.0.0`, Extenra `>= 5.0.0`
- **배포 자산**: `antigravity-statusbar-v5.0.0.tar.gz`, `SHA256SUMS.txt`
- **전체 변경 이력**: https://github.com/jaeseongs95/antigravity-statusbar/compare/v4.0.2...v5.0.0

---

# v4.0.2 (2026-12-07)

Patch release hardening plugin installer destination validation and filesystem target parity across `--dry-run` and full installations, completing SemVer 2.0.0 pre-release validation, supporting symlink/junction-invoked CLI scripts, enforcing build-time loopback port bounds, and locking full JSDoc contract parity across all production modules.

## Highlights
- **Hardened Destination Validation & Data Protection**: Rejects non-directory installation targets and parent paths consistently across `--dry-run`, atomic-rename, and in-place fallback paths, as well as release packaging and renderer build output targets, ensuring existing user files are never overwritten or deleted.
- **Full SemVer 2.0.0 Pre-Release Compliance**: Enforces SemVer 2.0.0 numeric pre-release identifier validation across both runtime Node.js version checks and release archive packaging.
- **Symlink & Junction-Aware CLI Entrypoints**: Canonicalizes CLI entrypoint paths so repository build, packaging, installer, and add-on scripts run reliably with consistent diagnostics even when invoked through symlinks or Windows NTFS junctions.
- **Build-Time Loopback Port Bounds & Full JSDoc Contract Enforcement**: Rejects out-of-range loopback ports (`< 1` or `> 65535`) during renderer bundle generation and verifies 1:1 parameter, optional-argument, and return-shape JSDoc parity across all production modules automatically.

## Upgrading
- **Recommended Upgrade**: Users on `v4.0.0` or `v4.0.1` are encouraged to upgrade to `v4.0.2` via Extenra's built-in updater (**Desktop Settings → Addon Manager**) or `npm run install-plugin`.
- **Trusted Renderer Integrity**: The static renderer bundle (`runtime/statusbar-renderer.js`) is unchanged from `v4.0.1`; users upgrading from `v4.0.0` should approve the updated SHA-256 trust prompt once in Extenra (`node bin/addon-host.js trust approve antigravity-statusbar`) and restart Antigravity Desktop. Existing `data/settings.json` preferences and custom buttons are preserved automatically.

## What's Changed

### Security
- Hardened plugin installation target and ancestor checks so existing non-directory destinations and parent paths are rejected identically in `--dry-run`, atomic-rename, and in-place fallback modes without touching user files.
- Aligned renderer build and release archive output path checks so non-file targets and non-directory output roots are rejected consistently in both `--check` and write modes.

### Changed
- Enforced full SemVer 2.0.0 numeric pre-release validation across the Node.js `>= 24.0.0` runtime guard and release archive version checks.
- Canonicalized CLI entrypoint matching across build, packaging, installer, and add-on scripts so invocations through symlinks or Windows NTFS junctions execute normally and emit uniform error diagnostics on unsupported runtimes.
- Enforced strict `1..65535` integer port bounds when building loopback renderer bundles with explicit connection parameters.
- Completed JSDoc `@param`, optional parameter, and `@returns` contracts across all production modules and expanded automated contract tests to enforce 1:1 signature and return-shape parity across the entire codebase.

## Compatibility & Verification
- **Supported Environments**: Windows / macOS / Linux, Node.js `>= 24.0.0`, Extenra `>= 4.0.0`
- **Release Assets**: `antigravity-statusbar-v4.0.2.tar.gz`, `SHA256SUMS.txt`
- **Full Changelog**: https://github.com/jaeseongs95/antigravity-statusbar/compare/v4.0.1...v4.0.2

---

# v4.0.2 (2026-12-07)

플러그인 설치기의 대상 경로 검증과 `--dry-run`/실설치 간 파일시스템 대상 패리티를 강화하고, SemVer 2.0.0 프리릴리즈 검증 완성, 심볼릭 링크·NTFS 정션 경유 CLI 실행 지원, 빌드 시점 루프백 포트 범위 검증 및 전 프로덕션 모듈의 1:1 JSDoc 계약 자동 검증을 반영한 패치 릴리즈입니다.

## 핵심 변경사항
- **설치 대상 경로 검증 및 데이터 보호 강화**: 비-디렉터리 설치 대상 및 상위 경로를 `--dry-run`, 원자적 교체, 제자리 폴백 경로 전반에서 일관되게 사전 거부하고, 렌더러 빌드 및 릴리즈 패키저 출력 경로 검증도 `--check`와 쓰기 모드에서 동일하게 정렬해 기존 사용자 파일의 의도치 않은 덮어쓰기나 손실을 방지합니다.
- **SemVer 2.0.0 프리릴리즈 규격 완전 준수**: Node.js `>= 24.0.0` 런타임 버전 가드와 릴리즈 아카이브 버전 검증 모두에 SemVer 2.0.0 숫자형 프리릴리즈 식별자 검증을 일관 적용했습니다.
- **심볼릭 링크·NTFS 정션 경유 CLI 진입점 정규화**: 빌드·패키징·설치·애드온 CLI 스크립트의 진입점 경로 비교를 정규화해 심볼릭 링크나 Windows NTFS 정션 별칭으로 실행할 때도 정상 동작하며, 미지원 런타임에서 균일한 오류 진단을 출력합니다.
- **빌드 시점 루프백 포트 범위 검증 및 전 모듈 JSDoc 계약 자동 검증**: 명시적 루프백 연결로 렌더러 번들을 생성할 때 `1..65535` 범위 밖 포트를 빌드 시점에 즉시 거부하고, 전체 프로덕션 모듈의 매개변수·선택 인자·반환 계약 JSDoc 1:1 일치를 자동 테스트로 보장합니다.

## 업그레이드 안내
- **업그레이드 권장**: `v4.0.0` 또는 `v4.0.1` 사용자는 Extenra 내장 업데이터(**데스크톱 설정 → 애드온 관리**) 또는 `npm run install-plugin`으로 `v4.0.2`로 업그레이드하는 것을 권장합니다.
- **신뢰 렌더러 무결성**: 정적 렌더러 번들(`runtime/statusbar-renderer.js`)은 `v4.0.1`과 동일하며, `v4.0.0`에서 업그레이드하는 경우 Extenra에서 1회 신뢰 승인(`node bin/addon-host.js trust approve antigravity-statusbar`) 후 Antigravity 데스크톱을 재시작하세요. 기존 `data/settings.json` 설정과 커스텀 버튼은 자동으로 보존됩니다.

## 변경 상세

### 보안 강화
- 플러그인 설치기의 대상 경로 및 상위 경로 검증을 강화해 기존 비-디렉터리 대상이 `--dry-run`, 원자적 교체, 제자리 폴백 모든 경로에서 동일하게 거부되고 기존 파일이 보존되도록 개선했습니다.
- 렌더러 빌드와 릴리즈 패키저의 출력 경로 검증을 정렬해 비-파일 출력 대상 및 비-디렉터리 출력 루트를 `--check`와 실제 쓰기 모드 모두에서 일관되게 거부합니다.

### 개선 및 변경
- Node.js `>= 24.0.0` 런타임 가드와 릴리즈 버전 검증에 SemVer 2.0.0 숫자형 프리릴리즈 식별자 규칙을 완전 적용했습니다.
- 4종 CLI 스크립트의 진입점 판정에 실경로 정규화를 적용해 심볼릭 링크 및 Windows NTFS 정션 경유 실행에서도 정상 동작하고 균일한 오류 형식을 유지하도록 개선했습니다.
- 명시적 루프백 URL로 렌더러 번들을 생성할 때 `1..65535` 정수 포트 범위를 빌드 시점에 즉시 검증하도록 강화했습니다.
- 전체 프로덕션 모듈의 JSDoc `@param`, 선택 인자 표기, `@returns` 계약을 완비하고 전 모듈 시그니처·반환 구조 1:1 대조 자동 회귀 검증을 도입했습니다.

## 호환성 및 배포 정보
- **지원 환경**: Windows / macOS / Linux, Node.js `>= 24.0.0`, Extenra `>= 4.0.0`
- **배포 자산**: `antigravity-statusbar-v4.0.2.tar.gz`, `SHA256SUMS.txt`
- **전체 변경 이력**: https://github.com/jaeseongs95/antigravity-statusbar/compare/v4.0.1...v4.0.2

---

# v4.0.1 (2026-12-07)

Patch release hardening Node.js `>= 24.0.0` startup enforcement and ESM entry-point loading order, unifying installer `--dry-run` pre-validation for preserved plugin data directories, fixing post-compaction token breakdown scaling and template formatting edge cases, and aligning JSDoc type contracts with runtime behavior across all modules.

## Highlights
- **Strict SemVer Guard & Deferred Entry-Point Loading**: Enforces strict anchored SemVer `>= 24.0.0` validation (rejecting pre-releases of `24.0.0` and malformed version suffixes) and runs the runtime version check before dynamically importing implementation modules across the Sidecar and all CLI scripts, with uniform CLI error output.
- **Consistent Installer Dry-Run Verification**: Aligns `--dry-run` pre-validation with full installation behavior for existing plugin `data/` directories so link-aware checks, directory-type validation, and filesystem error propagation behave identically in both modes.
- **Post-Compaction Breakdown & Template Safety**: Scales clamped post-compaction token breakdowns proportionally to match reported `usedTokens`, and handles omitted or nullish template variables safely without runtime errors.
- **Runtime-Verified JSDoc Contracts**: Aligns all `@typedef`, `@param`, and `@returns` contracts with actual runtime module exports and adds runtime contract verification tests to prevent future drift.

## Upgrading
- **Recommended Upgrade**: Users on `v4.0.0` are encouraged to upgrade to `v4.0.1` via Extenra's built-in updater (**Desktop Settings → Addon Manager**) or `npm run install-plugin`.
- **Trusted Renderer Re-Approval**: Because `runtime/statusbar-renderer.js` includes template formatting hardening, approve the updated SHA-256 trust prompt once in Extenra (`node bin/addon-host.js trust approve antigravity-statusbar`) and restart Antigravity Desktop. Rebuild connected Remote Web bundles (`node bin/addon-host.js --build-remote --out-dir ~/.gemini/antigravity/remote-dist`) afterward. Existing `data/settings.json` settings and custom buttons are preserved automatically.

## What's Changed

### Security
- Extended plugin installer `--dry-run` pre-validation to verify existing destination `data/` directories with link-aware recursive checks, directory-type enforcement, and fail-closed error propagation matching full installations.

### Changed
- Deferred implementation module imports in the Sidecar and all four CLI entry points behind dynamic `import()` executed strictly after passing the Node.js `>= 24.0.0` version guard, and standardized CLI failure formatting across build, pack, install, and add-on scripts.
- Tightened Node.js runtime version validation to full anchored SemVer `>= 24.0.0` semantics, rejecting pre-releases preceding `24.0.0` and malformed version strings.
- Aligned JSDoc type annotations and function documentation across core, adapter, UI, and publisher modules with actual runtime signatures and return shapes, backed by automated runtime contract tests.

### Fixed
- Fixed post-compaction context estimation when clamped downward to an external estimate so token breakdown entries scale proportionally and maintain `sum(tokenBreakdown) === usedTokens` (or `[]` when `0`).
- Fixed inline template formatting to handle omitted, `null`, or non-object substitution maps gracefully instead of throwing a `TypeError`.

## Compatibility & Verification
- **Supported Environments**: Windows / macOS / Linux, Node.js `>= 24.0.0`, Extenra `>= 4.0.0`
- **Release Assets**: `antigravity-statusbar-v4.0.1.tar.gz`, `SHA256SUMS.txt`
- **Full Changelog**: https://github.com/jaeseongs95/antigravity-statusbar/compare/v4.0.0...v4.0.1

---

# v4.0.1 (2026-12-07)

Node.js `24.0.0` 이상 런타임 버전 가드와 ESM 진입점 로딩 순서를 강화하고, 설치기 `--dry-run`의 기존 `data/` 사전 검증을 실설치와 일치시키며, 컴팩션 직후 토큰 구성 비례 보정·템플릿 포매팅 안전성 및 전 모듈 JSDoc 타입 계약을 실제 런타임과 1:1 정렬한 패치 릴리즈입니다.

## 핵심 변경사항
- **엄격 SemVer 가드 및 진입점 동적 로딩**: 끝 앵커 기반 엄격 SemVer `>= 24.0.0` 검증(`24.0.0` 미만 프리릴리즈 및 비정상 접미사 거부)을 적용하고, Sidecar와 모든 CLI 진입점이 버전 가드를 통과한 뒤에만 하위 구현 모듈을 동적 `import()`하도록 전환했으며 CLI 오류 출력 형식을 통일했습니다.
- **설치기 `--dry-run` 사전 검증 일관화**: 기존 대상 플러그인 `data/` 디렉터리에 대한 링크 인식 재귀 검사·디렉터리 유형 확인·오류 전파를 `--dry-run`과 실설치 양쪽에서 동일하게 적용합니다.
- **컴팩션 직후 토큰 구성 보정 및 템플릿 안전성**: 컴팩션 추정치가 하향 조정될 때 토큰 구성 합계가 표시된 `usedTokens`와 항상 일치하도록 비례 보정하고, 템플릿 변수 인자가 생략되거나 비객체인 경우에도 런타임 예외 없이 안전하게 처리합니다.
- **런타임 검증 JSDoc 타입 계약**: 코어·어댑터·UI·퍼블리셔 모듈의 `@typedef`, `@param`, `@returns` 계약을 실제 런타임 반환 구조와 1:1 일치시키고 계약 드리프트를 감지하는 자동 회귀 테스트를 추가했습니다.

## 업그레이드 안내
- **업그레이드 권장**: `v4.0.0` 사용자는 Extenra 내장 업데이터(**데스크톱 설정 → 애드온 관리**) 또는 `npm run install-plugin`으로 `v4.0.1`로 업그레이드하는 것을 권장합니다.
- **신뢰 렌더러 재승인**: `runtime/statusbar-renderer.js`가 갱신되므로 업데이트 후 Extenra에서 1회 신뢰 승인(`node bin/addon-host.js trust approve antigravity-statusbar`)을 완료하고 Antigravity 데스크톱을 재시작하세요. 원격 웹을 함께 사용하는 경우 원격 번들(`node bin/addon-host.js --build-remote --out-dir ~/.gemini/antigravity/remote-dist`)을 다시 빌드합니다. 기존 `data/settings.json` 설정과 커스텀 버튼은 자동으로 보존됩니다.

## 변경 상세

### 보안 강화
- 플러그인 설치기의 `--dry-run` 사전 검증 범위를 기존 대상 `data/` 디렉터리까지 확대해 링크 인식 재귀 검사, 디렉터리 유형 검증 및 오류 전파가 실설치와 동일하게 동작하도록 강화했습니다.

### 개선 및 변경
- Sidecar 및 4종 CLI 진입점이 Node.js `>= 24.0.0` 버전 가드를 통과한 후에만 구현 모듈을 동적 `import()`하도록 로딩 순서를 정비하고, 빌드·패키징·설치·애드온 CLI의 실패 출력 형식을 통일했습니다.
- Node.js 런타임 버전 검증을 엄격 SemVer `>= 24.0.0` 기준으로 강화해 `24.0.0` 이전 프리릴리즈와 비정상 형식 문자열을 일관되게 거부합니다.
- 코어·어댑터·UI·퍼블리셔 전 모듈의 JSDoc 타입 계약 및 부착 위치를 실제 런타임 시그니처·반환 객체와 1:1 정렬하고 런타임 계약 대조 테스트를 보강했습니다.

### 버그 수정
- 컴팩션 직후 컨텍스트 추정치가 외부 추정값으로 하향 조정될 때 토큰 구성 항목이 비례 보정되도록 수정해 `sum(tokenBreakdown) === usedTokens`(0일 때 `[]`) 불변식을 보장했습니다.
- 인라인 템플릿 포매팅 호출 시 치환 변수 인자가 생략되거나 `null`·비객체여도 `TypeError`가 발생하지 않도록 수정했습니다.

## 호환성 및 배포 정보
- **지원 환경**: Windows / macOS / Linux, Node.js `>= 24.0.0`, Extenra `>= 4.0.0`
- **배포 자산**: `antigravity-statusbar-v4.0.1.tar.gz`, `SHA256SUMS.txt`
- **전체 변경 이력**: https://github.com/jaeseongs95/antigravity-statusbar/compare/v4.0.0...v4.0.1

---

# v4.0.0 (2026-12-07)

Major runtime baseline and Extenra `v4.0.0` alignment release raising the minimum supported runtime to **Node.js `>= 24.0.0`** and **Extenra `>= 4.0.0`**, adding fail-fast Node.js version guards across all CLI and Sidecar entry points, modernizing the codebase onto Node 24 native standard APIs, introducing structured JSDoc type contracts across all production modules, and tightening installer pre-validation and telemetry token breakdown parity.

## Highlights
- **Node.js `>= 24.0.0` & Extenra `>= 4.0.0` Runtime Baseline**: Aligns `engines.node`, `compatibility.minHostVersion`, 2-OS CI, and `@extenra/sdk` parity verification with Extenra `v4.0.0` and Electron 45's bundled Node 24 runtime, with fail-fast `ERR_UNSUPPORTED_NODE_VERSION` diagnostics on unsupported Node.js versions.
- **Node 24 Native Standard API Modernization**: Adopts one-shot `crypto.hash('sha256', ...)`, non-throwing `URL.parse(...)`, native `AbortSignal.any(...)` request cancellation composition, `Object.hasOwn(...)`, and non-mutating `Array.prototype.toSorted()` / `toReversed()` across core, adapter, renderer, and build scripts while preserving zero external dependencies.
- **Full JSDoc Type Contracts**: Adds structured `@typedef`, `@param`, `@returns`, and `@type` annotations across all 36 production modules in `src/`, `sidecars/`, and `scripts/` with zero bundle-size overhead or extra build dependencies.
- **Hardened Installer Dry-Run & Token Breakdown Parity**: Aligns plugin installer dry-run validation with full-install recursive link-aware tree verification and ensures proportional token breakdown scaling maintains `sum(tokenBreakdown) === usedTokens` across numeric post-compaction and standalone context-window fallbacks.

## Upgrading & Breaking Changes
- **Minimum Node.js Version Raised to `>= 24.0.0`**: Running the headless Sidecar or any repository CLI script on Node.js `< 24` now fails fast with `ERR_UNSUPPORTED_NODE_VERSION`. Verify `node -v` reports `v24.0.0` or newer before upgrading.
- **Minimum Extenra Host Version Raised to `>= 4.0.0`**: Upgrade your desktop Extenra host to `v4.0.0` or later (`node bin/addon-host.js --upgrade`) prior to installing `antigravity-statusbar` `v4.0.0`.
- **Trusted Renderer Re-Approval**: Because the deterministic static renderer bundle (`runtime/statusbar-renderer.js`) was modernized for `v4.0.0`, Extenra's `trustLevel: "trusted"` SHA-256 pinning will prompt for a one-time trust approval after updating via Extenra's built-in updater or `npm run install-plugin` and restarting Antigravity Desktop. Rebuild connected Remote Web bundles (`node bin/addon-host.js --build-remote --out-dir ~/.gemini/antigravity/remote-dist`) afterward. Existing `data/settings.json` preferences and custom buttons are preserved automatically.

## What's Changed

### Security
- Strengthened plugin installer `--dry-run` pre-validation to recursively inspect included source directory trees with link-aware checks and strict error propagation, matching full installation behavior identically.

### Added
- Added a vendor-neutral fail-fast Node.js `>= 24.0.0` version guard (`ERR_UNSUPPORTED_NODE_VERSION`) enforced across the Sidecar and all CLI entry points.
- Added structured JSDoc type contracts across all 36 production modules in `src/`, `sidecars/`, and `scripts/`.
- Added regression tests covering Node 24 minimum-version enforcement, native API equivalence, Extenra `v4.0.0` manifest/SDK policy alignment, and full JSDoc coverage.

### Changed
- Raised `engines.node` to `>=24.0.0`, `compatibility.minHostVersion` to `4.0.0`, and CI runtime and `@extenra/sdk` parity verification to Node.js `24` and Extenra `v4.0.0`.
- Modernized hashing, URL parsing, request cancellation composition, own-property lookups, and immutable sorting/reversal onto Node 24 standard APIs (`crypto.hash`, `URL.parse`, `AbortSignal.any`, `Object.hasOwn`, `toSorted`, `toReversed`).
- Synchronized English and Korean documentation (`README`, `docs/`, `skills/statusbar-addon/SKILL.md`) and `SECURITY.md` / `SECURITY.ko.md` for the `4.0.x` supported release line and Node.js `>= 24.0.0` / Extenra `>= 4.0.0` baseline.

### Fixed
- Fixed token breakdown proportional scaling when context usage falls back to numeric post-compaction or standalone context-window estimates without stream token groups so breakdown totals always match reported `usedTokens`.
- Fixed a telemetry isolation integration test mock so tail trajectory step fallback paths execute and verify step-bound isolation directly.

## Compatibility & Verification
- **Supported Environments**: Windows / macOS / Linux, Node.js `>= 24.0.0`, Extenra `>= 4.0.0`
- **Release Assets**: `antigravity-statusbar-v4.0.0.tar.gz`, `SHA256SUMS.txt`
- **Full Changelog**: https://github.com/jaeseongs95/antigravity-statusbar/compare/v3.11.12...v4.0.0

---

# v4.0.0 (2026-12-07)

최소 지원 런타임을 **Node.js `24.0.0` 이상** 및 **Extenra `4.0.0` 이상**으로 상향하여 Extenra `v4.0.0` 기준과 전면 정렬하고, 모든 CLI·Sidecar 진입점에 fail-fast Node 버전 가드와 Node 24 네이티브 표준 API 현대화·전 모듈 JSDoc 타입 계약을 도입하며, 설치기 사전 검증과 토큰 구성 합계 정합성을 강화한 메이저 릴리즈입니다.

## 핵심 변경사항
- **Node.js `>= 24.0.0` 및 Extenra `>= 4.0.0` 런타임 기준 상향**: `engines.node`, `compatibility.minHostVersion`, 2-OS CI, `@extenra/sdk` 패리티 검증을 Extenra `v4.0.0` 및 Electron 45 내장 Node 24 런타임에 맞춰 통일하고, 미지원 Node.js 버전에서 `ERR_UNSUPPORTED_NODE_VERSION`으로 즉시 중단합니다.
- **Node 24 네이티브 표준 API 현대화**: 외부 의존성 0개 구조를 유지하면서 코어·어댑터·렌더러·빌드 스크립트 전반에 단발성 `crypto.hash('sha256', ...)`, 비예외 `URL.parse(...)`, 표준 `AbortSignal.any(...)` 요청 취소 결합, `Object.hasOwn(...)`, 비파괴 `toSorted()` / `toReversed()`를 적용했습니다.
- **전 모듈 JSDoc 타입 계약 문서화**: 추가 빌드 의존성이나 정적 번들 크기 증가 없이 `src/`, `sidecars/`, `scripts/` 전체 36개 프로덕션 모듈에 구조화된 `@typedef`, `@param`, `@returns`, `@type` JSDoc 계약을 도입했습니다.
- **설치기 드라이런 검증 및 토큰 구성 정합성 보강**: 플러그인 설치기 `--dry-run`에서도 포함 디렉터리 트리를 재귀적으로 링크 인식 검증해 실제 설치와 동일하게 차단하며, 숫자형 압축 후 추정치 및 단독 컨텍스트 윈도우 폴백에서도 토큰 구성 합계가 항상 `usedTokens`와 일치하도록 수정했습니다.

## 업그레이드 안내 및 호환성 변경 (Breaking Changes)
- **최소 지원 Node.js 버전 `>= 24.0.0` 상향**: Node.js `24` 미만 환경에서 Sidecar 또는 CLI 스크립트를 실행하면 `ERR_UNSUPPORTED_NODE_VERSION` 오류와 함께 즉시 종료됩니다. 업그레이드 전 `node -v`가 `v24.0.0` 이상인지 확인하세요.
- **최소 지원 Extenra 호스트 버전 `>= 4.0.0` 상향**: `antigravity-statusbar` `v4.0.0` 설치 전 데스크톱 Extenra 호스트를 `v4.0.0` 이상으로 업그레이드하세요(`node bin/addon-host.js --upgrade`).
- **신뢰 렌더러 번들 재승인 안내**: `v4.0.0` 현대화로 정적 렌더러 번들(`runtime/statusbar-renderer.js`)이 갱신되었으므로, Extenra 내장 업데이터 또는 `npm run install-plugin` 업데이트 후 Antigravity 데스크톱을 재시작하면 Extenra의 `trustLevel: "trusted"` SHA-256 신뢰 핀 1회 승인이 요청됩니다. 원격 웹 사용 시 업그레이드 후 원격 웹 번들을 다시 빌드하세요(`node bin/addon-host.js --build-remote --out-dir ~/.gemini/antigravity/remote-dist`). 기존 `data/settings.json` 설정과 커스텀 버튼은 그대로 보존됩니다.

## 상세 변경 내역

### 보안 강화 (Security)
- 플러그인 설치기의 `--dry-run` 사전 검증을 강화해 포함 소스 디렉터리 트리 내부까지 재귀적 링크 인식 검사와 엄격한 오류 전파를 수행하도록 실제 설치 경로와 일관화했습니다.

### 신규 기능 (Added)
- Sidecar 및 모든 CLI 진입점에서 실행 시점에 Node.js `>= 24.0.0`을 강제하는 벤더 중립 fail-fast 버전 가드(`ERR_UNSUPPORTED_NODE_VERSION`)를 추가했습니다.
- `src/`, `sidecars/`, `scripts/` 전체 36개 프로덕션 모듈에 구조화된 JSDoc 타입 계약을 도입했습니다.
- Node 24 버전 가드, 네이티브 표준 API 동등성, Extenra `v4.0.0` 매니페스트·SDK 정책 정렬 및 전 모듈 JSDoc 커버리지를 검증하는 회귀 테스트를 추가했습니다.

### 개선 및 변경 (Changed)
- `engines.node`를 `>=24.0.0`, `compatibility.minHostVersion`을 `4.0.0`으로 상향하고 2-OS CI와 `@extenra/sdk` 패리티 검증을 Node.js `24` 및 Extenra `v4.0.0` 기준으로 전환했습니다.
- 해시 계산, URL 파싱, 요청 취소 시그널 결합, 고유 속성 검사, 불변 정렬·역순 처리를 Node 24 표준 API(`crypto.hash`, `URL.parse`, `AbortSignal.any`, `Object.hasOwn`, `toSorted`, `toReversed`)로 현대화했습니다.
- 영문·한글 문서(`README`, `docs/`, `skills/statusbar-addon/SKILL.md`)와 `SECURITY.md` / `SECURITY.ko.md`를 `4.0.x` 지원 라인 및 Node.js `>= 24.0.0` · Extenra `>= 4.0.0` 기준으로 동기화했습니다.

### 버그 수정 (Fixed)
- 스트림 토큰 그룹이 생략된 숫자형 압축 후 추정치 및 단독 컨텍스트 윈도우 폴백 경로에서도 메타데이터 토큰 구성을 비례 보정해 토큰 구성 합계가 항상 `usedTokens`와 일치하도록 수정했습니다.
- 텔레메트리 격리 통합 테스트의 꼬리 스텝 폴백 경로 모의를 교정해 실제 호출 횟수와 단계 경계 격리를 직접 검증하도록 보강했습니다.

## 호환성 및 검증
- **지원 환경**: Windows / macOS / Linux, Node.js `>= 24.0.0`, Extenra `>= 4.0.0`
- **릴리즈 산출물**: `antigravity-statusbar-v4.0.0.tar.gz`, `SHA256SUMS.txt`
- **전체 변경 비교**: https://github.com/jaeseongs95/antigravity-statusbar/compare/v3.11.12...v4.0.0

---

# v3.11.12 (2026-12-07)

`antigravity-statusbar` `v3.11.12` strengthens path confinement for static assets and plugin installation, adds full keyboard accessibility to interactive quota refresh controls in the inline statusbar, and expands `@extenra/sdk` boot-locale parity coverage.

## Highlights
- **Stricter Filesystem & Path Confinement**: Hardens static asset path validation against platform-specific special syntax and reserved device names before filesystem lookup, and verifies source entries with direct link-aware checks in both dry-run and full installation modes.
- **Keyboard-Accessible Quota Controls**: Converts the 5-hour and weekly quota refresh triggers in the inline statusbar into native focusable buttons with `:focus-visible` outlines, reduced-motion support, and trusted Enter/Space keyboard activation.
- **Expanded Cross-Platform Verification**: Adds `@extenra/sdk` parity verification for mismatched host/Sidecar boot locales and runs real Headless Chromium keyboard accessibility E2E checks on both Linux and Windows.

## Upgrading & Compatibility
- **Minimum Host Version**: Requires **Extenra `>= 3.9.5`** and **Node.js `>= 20.0.0`**.
- **Trusted Renderer Update**: Because this release updates the static renderer bundle for keyboard-accessible quota controls, Extenra's `trustLevel: "trusted"` SHA-256 verification will prompt for one-time trust approval after updating via Extenra's built-in updater or `npm run install-plugin` and restarting Antigravity. Users on `v3.11.x` are recommended to upgrade to `v3.11.12`.

## What's Changed

### Security
- Hardened static asset path validation to reject platform-specific special path syntax and reserved device names prior to filesystem resolution.
- Strengthened plugin installer entry discovery to use direct link-aware metadata inspection so links and unexpected filesystem errors fail closed in both `--dry-run` and full installations.

### Changed
- Converted the 5-hour and weekly quota force-refresh items in the inline statusbar into native `<button type="button">` controls with shared `:focus-visible` outlines, reduced-motion styling, and keyboard `Tab`/`Enter`/`Space` activation while preserving trusted-event enforcement.

### Fixed
- Added `@extenra/sdk` parity coverage verifying that host locale authority and Sidecar reverse-sync hold when booting with mismatched host and Sidecar locales.
- Improved the Headless Chromium E2E harness to buffer pre-mount injected styles and synchronize consecutive keyboard quota refresh assertions reliably across Linux and Windows.

## Compatibility & Verification
- **Supported Environments**: Windows / macOS / Linux, Node.js `>= 20.0.0`, Extenra `>= 3.9.5`
- **Release Assets**: `antigravity-statusbar-v3.11.12.tar.gz`, `SHA256SUMS.txt`
- **Full Changelog**: https://github.com/jaeseongs95/antigravity-statusbar/compare/v3.11.11...v3.11.12

---

# v3.11.12 (2026-12-07)

`antigravity-statusbar` `v3.11.12`는 정적 자산 및 플러그인 설치 경로 격리를 한층 강화하고, 인라인 상태바의 할당량 강제 갱신 컨트롤에 완전한 키보드 접근성을 제공하며, `@extenra/sdk` 부팅 로케일 패리티 검증을 보강한 패치 릴리즈입니다.

## 핵심 변경사항
- **파일시스템 및 경로 격리 강화**: 정적 자산 경로 검증에서 파일시스템 조회 전에 플랫폼 특수 경로 표기와 예약 장치명을 선차단하고, 플러그인 설치 시 `--dry-run`과 실제 설치 모두에서 링크 인식 직접 검사로 비정상 항목을 즉시 거부합니다.
- **할당량 컨트롤 키보드 접근성 개선**: 인라인 상태바의 5시간·주간 할당량 강제 갱신 항목을 네이티브 포커스 가능 버튼으로 전환해 `:focus-visible` 외곽선, 동작 줄이기 설정 대응, 신뢰된 `Enter`/`Space` 키보드 조작을 지원합니다.
- **크로스플랫폼 검증 확장**: 호스트·Sidecar 로케일 불일치 부팅 조건에 대한 `@extenra/sdk` 패리티 테스트와 Linux·Windows 양 OS 실브라우저 키보드 접근성 E2E 검증을 추가했습니다.

## 업그레이드 안내 및 호환성
- **최소 호스트 버전**: **Extenra `3.9.5` 이상** 및 **Node.js `20.0.0` 이상**이 필요합니다.
- **신뢰 렌더러 번들 업데이트 안내**: 키보드 접근성 개선으로 정적 렌더러 번들이 갱신되었으므로, Extenra 내장 업데이터 또는 `npm run install-plugin` 업데이트 후 Antigravity를 재시작하면 Extenra의 `trustLevel: "trusted"` SHA-256 검증에 따라 1회 신뢰 승인이 요청됩니다. `v3.11.x` 사용자에게 `v3.11.12` 업그레이드를 권장합니다.

## 상세 변경 내역

### 보안 강화 (Security)
- 정적 자산 경로 검증을 강화해 파일시스템 조회 단계 이전에 플랫폼 특수 경로 표기와 예약 장치명을 즉시 거부하도록 보강했습니다.
- 플러그인 설치기의 포함 항목 탐색을 링크 인식 직접 메타데이터 검사로 전환해 `--dry-run`과 실제 설치 모두에서 심볼릭 링크·정션 및 예기치 않은 파일시스템 오류가 안전하게 차단되도록 강화했습니다.

### 개선 및 변경 (Changed)
- 인라인 상태바의 5시간·주간 할당량 강제 갱신 항목을 네이티브 `<button type="button">` 컨트롤로 전환하고 `:focus-visible` 외곽선, 동작 줄이기 스타일 및 `Tab`/`Enter`/`Space` 키보드 조작을 적용했습니다(기존 신뢰 이벤트 검증 유지).

### 버그 수정 (Fixed)
- 호스트와 Sidecar의 초기 로케일이 불일치한 상태로 부팅할 때 호스트 로케일 우선권과 Sidecar 역동기화가 유지되는지 확인하는 `@extenra/sdk` 패리티 테스트를 추가했습니다.
- Headless Chromium E2E 하네스가 마운트 전 주입 스타일을 보존하고 연속 키보드 할당량 갱신 검증을 Linux·Windows 양 OS에서 안정적으로 동기화하도록 개선했습니다.

## 호환성 및 검증
- **지원 환경**: Windows / macOS / Linux, Node.js `>= 20.0.0`, Extenra `>= 3.9.5`
- **릴리즈 산출물**: `antigravity-statusbar-v3.11.12.tar.gz`, `SHA256SUMS.txt`
- **전체 변경 비교**: https://github.com/jaeseongs95/antigravity-statusbar/compare/v3.11.11...v3.11.12

---

# v3.11.11 (2026-12-06)

`antigravity-statusbar` `v3.11.11` strengthens cross-session telemetry isolation against mismatched host stream updates, aligns token breakdown totals and message-bucket attribution across partial streams and multi-bucket responses, and expands static bundle and cross-platform CI verification.

## Highlights
- **Stricter Cross-Session Telemetry Isolation**: Prevents mismatched conversation updates from entering per-session caches or checkpoint tracking, ensuring clean immediate recovery on subsequent refreshes.
- **Accurate Token Breakdown Parity & Bucket Attribution**: Proportionally scales breakdown totals to match reported context usage when partial host updates omit token group arrays, assigns visible assistant response tokens to conversation message buckets, and handles zero uncached input boundaries consistently on OpenAI-compatible usage payloads.
- **Stronger Static Bundle & Cross-Platform Verification**: Runs real credential-free static bundle and subagent model-pill E2E checks in Headless Chromium and enforces deterministic renderer bundle verification in CI on both Linux and Windows.

## Upgrading & Compatibility
- **Minimum Host Version**: Requires **Extenra `>= 3.9.5`** and **Node.js `>= 20.0.0`**.
- **Seamless Update**: Because the static renderer bundle is unchanged from `v3.11.10`, updating via Extenra's built-in updater or `npm run install-plugin` and restarting Antigravity applies all fixes immediately without trust re-approval. Users on `v3.11.x` are recommended to upgrade to `v3.11.11`.

## What's Changed

### Security
- Hardened cross-session isolation in the telemetry adapter so mismatched conversation updates are rejected without mutating per-session caches or checkpoint state.

### Fixed
- Aligned token breakdown totals with reported context usage when host state updates provide estimated usage without pre-computed token group arrays.
- Assigned visible assistant response tokens to conversation/message breakdown buckets rather than preceding non-system buckets such as files or thoughts.
- Fixed OpenAI-compatible prompt token calculation when uncached input tokens are reported as `0` alongside positive cached read tokens.
- Expanded runtime static boundary checks, upgraded Headless Chromium E2E to test the credential-free static bundle and subagent model pill directly, added explicit renderer bundle verification to CI, and eliminated background-timer test races.

## Compatibility & Verification
- **Supported Environments**: Windows / macOS / Linux, Node.js `>= 20.0.0`, Extenra `>= 3.9.5`
- **Release Assets**: `antigravity-statusbar-v3.11.11.tar.gz`, `SHA256SUMS.txt`
- **Full Changelog**: https://github.com/jaeseongs95/antigravity-statusbar/compare/v3.11.10...v3.11.11

---

# v3.11.11 (2026-12-06)

`antigravity-statusbar` `v3.11.11`은 세션이 불일치하는 호스트 상태 스트림 응답에 대한 세션 간 텔레메트리 격리를 강화하고, 부분 스트림·다중 버킷 응답에서의 토큰 구성 합계 및 대화 버킷 귀속 정확도와 크로스플랫폼 CI 검증을 보강한 패치 릴리즈입니다.

## 핵심 변경사항
- **세션 간 텔레메트리 격리 강화**: 요청 세션과 일치하지 않는 호스트 상태 응답이 세션별 캐시나 체크포인트 상태에 기록되지 않도록 차단해, 후속 갱신 시 즉시 정상 복구되도록 보장합니다.
- **토큰 구성 합계 일치 및 대화 버킷 귀속 개선**: 토큰 그룹 배열이 생략된 부분 스트림 응답에서도 토큰 구성 합계가 표시된 컨텍스트 사용량과 일치하도록 비례 보정하고, 어시스턴트 가시 응답 토큰이 파일·사고 버킷 대신 대화 메시지 버킷에 귀속되며 OpenAI 호환 페이로드의 `0` 미캐시 입력 경계도 일관 처리합니다.
- **정적 번들 실브라우저 E2E 및 양 OS CI 검증 강화**: Headless Chromium E2E에서 자격 증명 무포함 정적 번들과 서브에이전트 모델 배지 전환을 직접 검증하고, Linux·Windows CI에 결정론적 렌더러 번들 검증 단계를 추가했습니다.

## 업그레이드 안내 및 호환성
- **최소 호스트 버전**: **Extenra `3.9.5` 이상** 및 **Node.js `20.0.0` 이상**이 필요합니다.
- **업데이트 안내**: 정적 렌더러 번들은 `v3.11.10`과 동일하므로 별도의 신뢰 재승인 없이 Extenra 내장 업데이터 또는 `npm run install-plugin` 업데이트 후 Antigravity를 재시작하면 즉시 적용됩니다. `v3.11.x` 사용자에게 `v3.11.11` 업그레이드를 권장합니다.

## 상세 변경 내역

### 보안 강화 (Security)
- 텔레메트리 어댑터의 세션 간 격리 경계를 강화해 요청 세션과 일치하지 않는 상태 스트림 응답이 세션별 캐시나 체크포인트 상태를 오염시키지 않도록 차단했습니다.

### 버그 수정 (Fixed)
- 호스트 상태 스트림이 예상 토큰 사용량만 제공하고 토큰 그룹 배열을 생략한 부분 응답에서도 토큰 구성 합계가 총 사용량과 일치하도록 비례 보정했습니다.
- 다중 버킷 토큰 구성에서 어시스턴트 가시 응답 토큰이 선행 파일·사고 버킷이 아닌 대화/메시지 버킷에 귀속되도록 개선했습니다.
- OpenAI 호환 사용량 페이로드에서 미캐시 입력 토큰이 `0`이고 캐시 읽기 토큰이 양수일 때 프롬프트 토큰 계산이 누락되던 경계 불일치를 수정했습니다.
- 런타임 전역 정적 경계 검사 확장, 자격 증명 무포함 정적 번들 및 서브에이전트 모델 배지 실브라우저 E2E 보강, CI 결정론적 렌더러 번들 검증 추가, 백그라운드 타이머 테스트 경합 해소를 반영했습니다.

## 호환성 및 검증
- **지원 환경**: Windows / macOS / Linux, Node.js `>= 20.0.0`, Extenra `>= 3.9.5`
- **릴리즈 산출물**: `antigravity-statusbar-v3.11.11.tar.gz`, `SHA256SUMS.txt`
- **전체 변경 비교**: https://github.com/jaeseongs95/antigravity-statusbar/compare/v3.11.10...v3.11.11

---

# v3.11.10 (2026-12-06)

`antigravity-statusbar` `v3.11.10` hardens conversation model resolution when oversized trajectory step responses return empty or narrowed tail slices, completes end-to-end `clock` and `fsOps` port forwarding in the settings storage adapter, and aligns all user installation guides with the zero-dependency runtime architecture.

## Highlights
- **Verified Tail Step Bounds for Model Resolution**: Ensures fallback model identification in both telemetry snapshots and `/compact` session configuration accepts only metadata entries whose produced step indices fall within the observed tail step slice (or a session-verified state stream), preventing internal checkpoint summarizer models from replacing the active conversation model when responses exceed the 4 MiB cap.
- **Consistent Storage Port Forwarding & Zero-Dependency Docs**: Forwards injected `clock` and `fsOps` ports across directory locking, lock heartbeats, corrupt-file backups, and atomic writes in `json-settings-store`, and removes obsolete `npm ci --omit=dev` steps from English and Korean user installation guides.

## Upgrading & Compatibility
- **Minimum Host Version**: Requires **Extenra `>= 3.9.5`** and **Node.js `>= 20.0.0`**.
- **Seamless Update**: Because the static renderer bundle is unchanged from `v3.11.9`, updating via Extenra's built-in updater or `npm run install-plugin` and restarting Antigravity applies all fixes immediately without trust re-approval.

## What's Changed

### Fixed
- Fixed fallback model resolution in `telemetry-mapper` where empty or narrowed `GetCascadeTrajectorySteps` slices under `> 4 MiB` payloads could be treated as verified checkpoint coverage, preventing checkpoint summarizer model IDs or display names from being returned or cached without step-level evidence.
- Fixed `createJsonSettingsStore` to forward injected `clock` (`nowFn`) and `fsOps` ports consistently to `acquireDirLock`, lock heartbeats, corrupt-file backup naming, and `writeFileAtomic`.

### Documentation
- Updated `README.md`, `README.ko.md`, and bilingual installation, getting-started, and migration guides (`docs/`) to remove obsolete `npm ci --omit=dev` instructions and match the zero-dependency runtime setup.

## Compatibility & Verification
- **Supported Environments**: Windows / macOS / Linux, Node.js `>= 20.0.0`, Extenra `>= 3.9.5`
- **Release Assets**: `antigravity-statusbar-v3.11.10.tar.gz`, `SHA256SUMS.txt`
- **Full Changelog**: https://github.com/jaeseongs95/antigravity-statusbar/compare/v3.11.9...v3.11.10

---

# v3.11.10 (2026-12-06)

`antigravity-statusbar` `v3.11.10`은 대형 스텝 응답이 4 MiB 상한을 넘어 빈 배열이나 협소 꼬리 슬라이스로 반환될 때의 대화 모델 판별 경계를 보강하고, 설정 저장소 어댑터의 `clock`·`fsOps` 포트 전달 일관성 및 영·한 무의존성 설치 문서를 정비한 패치 릴리즈입니다.

## 핵심 변경사항
- **실측 꼬리 스텝 범위 기반 모델 판별 검증**: 스트림 폴백 상황에서 실제로 관측된 꼬리 스텝 구간(또는 세션 검증된 상태 스트림) 안에 포함된 메타데이터 항목만 대화 모델 후보로 신뢰하도록 강화해, 4 MiB 초과 응답 시 내부 체크포인트 요약 모델이 대화 모델이나 `/compact` 설정을 대체하지 않도록 차단합니다.
- **저장소 포트 일관 전달 및 무의존성 문서 동기화**: `json-settings-store`에 주입된 `clock`·`fsOps` 포트를 디렉터리 락, 하트비트, 손상 파일 백업, 원자적 파일 쓰기 전 구간에 일관되게 전달하고 영·한 사용자 설치 가이드의 불필요한 `npm ci --omit=dev` 단계를 제거했습니다.

## 업그레이드 안내 및 호환성
- **최소 호스트 버전**: **Extenra `3.9.5` 이상** 및 **Node.js `20.0.0` 이상**이 필요합니다.
- **업데이트 안내**: 정적 렌더러 번들은 `v3.11.9`와 동일하므로 별도의 신뢰 재승인 없이 Extenra 내장 업데이터 또는 `npm run install-plugin` 업데이트 후 Antigravity를 재시작하면 즉시 적용됩니다.

## 상세 변경 내역

### 수정 (Fixed)
- `GetCascadeTrajectorySteps` 응답이 4 MiB 상한을 초과해 빈 배열 또는 축소된 꼬리 오프셋 구간을 반환할 때 `telemetry-mapper`가 체크포인트 검증 범위를 벗어난 메타데이터의 요약 모델 ID·표시명을 채택하거나 캐시하지 않도록 fail-closed 경계를 보강했습니다.
- `createJsonSettingsStore`가 주입된 `clock`(`nowFn`)과 `fsOps` 포트를 `acquireDirLock`, 락 하트비트, 손상 설정 백업 파일명 및 `writeFileAtomic` 호출까지 일관되게 전달하도록 수정했습니다.

### 문서 (Documentation)
- `README.md`, `README.ko.md` 및 영·한 설치·시작하기·마이그레이션 가이드(`docs/`)에서 불필요해진 프로덕션 런타임 의존성 설치(`npm ci --omit=dev`) 절차를 제거해 외부 의존성 0개 구조와 일치시켰습니다.

## 호환성 및 검증
- **지원 환경**: Windows / macOS / Linux, Node.js `>= 20.0.0`, Extenra `>= 3.9.5`
- **릴리즈 산출물**: `antigravity-statusbar-v3.11.10.tar.gz`, `SHA256SUMS.txt`
- **전체 변경 비교**: https://github.com/jaeseongs95/antigravity-statusbar/compare/v3.11.9...v3.11.10

---

# v3.11.9 (2026-12-06)

`antigravity-statusbar` `v3.11.9` aligns context window usage and token breakdown totals with Antigravity Desktop's native Context Window panel across long multi-hundred-step conversations by requesting bounded lightweight state streams and calibrating degraded fallback counts against model-reported usage.

## Highlights
- **Bounded State Stream Paging**: Requests empty initial step and metadata page slices with production UI verbosity on `StreamAgentStateUpdates`, keeping the initial frame small on long conversations so host-calibrated context usage and compaction metadata stay intact without exceeding the 4 MiB frame cap.
- **Calibrated Context & Breakdown Parity**: Prioritizes host-scaled `contextWindowUsage.tokenGroups` over raw pre-call breakdown estimates, and calibrates degraded fallback counts and group shares against provider-reported prompt and visible response tokens when the stream is unavailable.

## Upgrading & Compatibility
- **Minimum Host Version**: Requires **Extenra `>= 3.9.5`** and **Node.js `>= 20.0.0`**.
- **Seamless Update**: Because the static renderer bundle is unchanged from `v3.11.8`, updating via Extenra's built-in updater or `npm run install-plugin` and restarting Antigravity applies the telemetry accuracy fix immediately without trust re-approval.

## What's Changed

### Fixed
- Fixed context token drift (e.g., over-reporting right after compaction or under-reporting on long sessions) caused by unbounded `StreamAgentStateUpdates` requests exceeding the 4 MiB frame cap and falling back to uncalibrated pre-call heuristic token estimates.
- Fixed token breakdown mismatches where unscaled pre-call metadata groups overrode host-scaled `contextWindowUsage.tokenGroups`, and skipped `*_UNSPECIFIED` enum sentinels when resolving group keys and labels.
- Added calibrated fallback token scaling (including provider prompt tokens, cache-write tokens, and visible assistant output while protecting in-flight streaming turns) and read `mainTrajectoryUpdate` metadata length and status fields.

## Compatibility & Verification
- **Supported Environments**: Windows / macOS / Linux, Node.js `>= 20.0.0`, Extenra `>= 3.9.5`
- **Release Assets**: `antigravity-statusbar-v3.11.9.tar.gz`, `SHA256SUMS.txt`
- **Full Changelog**: https://github.com/jaeseongs95/antigravity-statusbar/compare/v3.11.8...v3.11.9

---

# v3.11.9 (2026-12-06)

`antigravity-statusbar` `v3.11.9`는 긴 대화(수백 스텝 이상)에서도 경량 페이지 경계로 상태 스트림을 수신하고 폴백 시 실제 모델 응답 토큰으로 보정·스케일링하여, 상태바 컨텍스트 사용량과 토큰 구성을 Antigravity 기본 Context Window 팝업과 정확히 일치시킨 패치 릴리즈입니다.

## 핵심 변경사항
- **상태 스트림 경량 페이지 경계 요청**: `StreamAgentStateUpdates` 요청 시 스텝·메타데이터 초기 페이지 경계를 빈 슬라이스로 지정하고 프로덕션 UI 상세도를 적용해, 긴 세션에서도 4 MiB 프레임 상한을 넘지 않고 호스트의 공식 보정 컨텍스트 사용량과 압축 이력을 안정적으로 수신합니다.
- **보정 컨텍스트·토큰 구성 일치화**: 호스트가 스케일링한 `contextWindowUsage.tokenGroups`를 호출 전 미보정 추정치보다 우선 적용하고, 스트림을 사용할 수 없는 폴백 상황에서도 실제 프로바이더 보고 프롬프트·가시 응답 토큰 기준으로 사용량과 그룹 비율을 보정합니다.

## 업그레이드 안내 및 호환성
- **최소 호스트 버전**: **Extenra `3.9.5` 이상** 및 **Node.js `20.0.0` 이상**이 필요합니다.
- **업데이트 안내**: 정적 렌더러 번들은 `v3.11.8`과 동일하므로 별도의 신뢰 재승인 없이 Extenra 내장 업데이터 또는 `npm run install-plugin` 업데이트 후 Antigravity를 재시작하면 즉시 적용됩니다.

## 상세 변경 내역

### 수정 (Fixed)
- 스텝 수가 많은 세션에서 `StreamAgentStateUpdates` 첫 프레임이 4 MiB 상한을 초과해 호출 전 휴리스틱 추정치로 폴백되면서 Antigravity 기본 팝업과 컨텍스트 사용량(압축 직후 과대 표시 또는 대형 세션 과소 표시)이 어긋나던 문제를 수정했습니다.
- 호출 전 미보정 토큰 구성이 호스트 보정 `contextWindowUsage.tokenGroups`를 덮어쓰던 우선순위 결함을 수정하고, 그룹 키·레이블 해석 시 `*_UNSPECIFIED` 기본값을 건너뛰도록 개선했습니다.
- 스트림 불가 폴백 시에도 프로바이더별 프롬프트·캐시 쓰기·가시 응답 토큰으로 사용량과 토큰 구성을 비례 보정(진행 중인 스트리밍 턴 보호 포함)하고 `mainTrajectoryUpdate` 메타데이터 길이·상태를 읽도록 보강했습니다.

## 호환성 및 검증
- **지원 환경**: Windows / macOS / Linux, Node.js `>= 20.0.0`, Extenra `>= 3.9.5`
- **릴리즈 산출물**: `antigravity-statusbar-v3.11.9.tar.gz`, `SHA256SUMS.txt`
- **전체 변경 비교**: https://github.com/jaeseongs95/antigravity-statusbar/compare/v3.11.8...v3.11.9

---

# v3.11.8 (2026-12-06)

`antigravity-statusbar` `v3.11.8` eliminates all external runtime npm dependencies by replacing third-party lock and atomic-write packages with zero-dependency Node.js `>= 20` built-in primitives, fixing Sidecar startup failures (`Reconnecting…`) after Extenra GitHub Release automatic updates.

## Highlights
- **Zero External Runtime Dependencies**: Replaces all external runtime npm packages with native Node.js cross-process atomic directory locking and atomic file writes (with `0o600` permissions, `fsync`, Windows transient rename retries, and symlink refusal) so the Sidecar boots cleanly without `node_modules`.
- **Extenra Auto-Updater & Archive Boot Parity**: Ensures plugins installed or updated through Extenra's zero-dependency GitHub Release updater start immediately without getting stuck in **Reconnecting…**, backed by static zero-dependency boundary checks and extracted-archive boot tests.

## Upgrading & Compatibility
- **Minimum Host Version**: Requires **Extenra `>= 3.9.5`** and **Node.js `>= 20.0.0`**.
- **Seamless Update**: Because the static renderer bundle is unchanged from `v3.11.7`, updating via Extenra's built-in updater or `npm run install-plugin` and restarting Antigravity restores Sidecar connectivity immediately.

## What's Changed

### Fixed
- Fixed Sidecar startup crashes causing the statusbar to stay stuck on **Statusbar: Reconnecting…** after installing or updating from GitHub Release archives via Extenra's built-in updater (which omits `node_modules` by design).
- Removed obsolete `node_modules` prechecks from the local installer script (`scripts/install-plugin.mjs`) and enforced zero external runtime dependencies across all runtime modules via static boundary tests.

### Documentation
- Updated bilingual architecture, installation, and CLI reference guides (`docs/`) to reflect the zero-dependency storage and installer implementation.

## Compatibility & Verification
- **Supported Environments**: Windows / macOS / Linux, Node.js `>= 20.0.0`, Extenra `>= 3.9.5`
- **Release Assets**: `antigravity-statusbar-v3.11.8.tar.gz`, `SHA256SUMS.txt`
- **Full Changelog**: https://github.com/jaeseongs95/antigravity-statusbar/compare/v3.11.7...v3.11.8

---

# v3.11.8 (2026-12-06)

`antigravity-statusbar` `v3.11.8`은 모든 외부 런타임 npm 의존성을 제거하고 Node.js `20` 이상 내장 API 기반의 크로스 프로세스 원자적 디렉터리 잠금·원자적 파일 쓰기로 전환하여, Extenra GitHub Release 자동 업데이트 직후 Sidecar가 부팅되지 않고 **재연결 중…** 상태에 멈추던 문제를 해결한 긴급 패치 릴리즈입니다.

## 핵심 변경사항
- **외부 런타임 의존성 0개(Zero-Dependency) 전환**: 서드파티 파일 잠금·원자적 쓰기 패키지를 Node.js 내장 모듈 기반 구현(`0o600` 권한, `fsync`, Windows 일시 잠금 재시도, 심볼릭링크 차단)으로 대체해 `node_modules` 없이도 Sidecar가 정상 기동합니다.
- **Extenra 자동 업데이터 및 배포 아카이브 부팅 보장**: 보안 정책상 `node_modules`를 제외하는 Extenra 내장 GitHub Release 업데이터로 설치·업데이트한 직후에도 Sidecar가 즉시 연결되며, 정적 무의존 경계 검사와 아카이브 압축 해제 부팅 통합 테스트로 회귀를 차단합니다.

## 업그레이드 안내 및 호환성
- **최소 호스트 버전**: **Extenra `3.9.5` 이상** 및 **Node.js `20.0.0` 이상**이 필요합니다.
- **업데이트 안내**: 정적 렌더러 번들은 `v3.11.7`과 동일하며, Extenra 내장 업데이터 또는 `npm run install-plugin`으로 업데이트한 뒤 Antigravity를 재시작하면 즉시 Sidecar에 재연결됩니다.

## 상세 변경 내역

### 수정 (Fixed)
- `node_modules`를 제외하는 Extenra GitHub Release 자동 업데이트 후 외부 패키지 누락으로 Sidecar 부팅이 실패하고 상태바가 **상태바: 재연결 중…**에 고착되던 치명적 결함을 수정했습니다.
- 로컬 설치 스크립트(`scripts/install-plugin.mjs`)의 불필요한 `node_modules` 검사·복사를 제거하고, 모든 런타임 모듈의 외부 의존성 0개를 정적 경계 테스트로 강제했습니다.

### 문서 (Documentation)
- 영·한 아키텍처·설치 가이드·CLI 레퍼런스 문서(`docs/`)를 무의존 저장소·설치기 구조에 맞게 동기화했습니다.

## 호환성 및 검증
- **지원 환경**: Windows / macOS / Linux, Node.js `>= 20.0.0`, Extenra `>= 3.9.5`
- **릴리즈 산출물**: `antigravity-statusbar-v3.11.8.tar.gz`, `SHA256SUMS.txt`
- **전체 변경 비교**: https://github.com/jaeseongs95/antigravity-statusbar/compare/v3.11.7...v3.11.8

---

# v3.11.7 (2026-12-06)

`antigravity-statusbar` `v3.11.7` strengthens checkpoint model isolation across degraded `/compact` fallback paths and improves structural composer model selector detection so attachment and folder chips never override the active model badge, quota group, or per-model context limit.

## Highlights
- **Fail-Closed Plan-Model Fallback & Stream Compaction Sync**: Falls back to verified stream compaction metadata when tail trajectory step lookups fail, and skips fallback model caching whenever checkpoint state cannot be verified so internal summarization models never overwrite the conversation plan model.
- **Consistent Active-Model Display & Per-Model Limit Isolation**: Excludes internal checkpoint summarization calls from the displayed active-turn model name as well as per-model context limit resolution, preserving the last verified conversation model across checkpoint-only windows.
- **Structural Composer Model Detection**: Excludes attachment containers, nested remove triggers, dialog preview triggers, and extensionless folder chips while ranking toolbar controls after the composer input so only the real model selector is read.

## Upgrading & Compatibility
- **Minimum Host Version**: Requires **Extenra `>= 3.9.5`**.
- **Trust Re-Approval**: Because the static renderer bundle and plugin version metadata changed in `v3.11.7`, approve trust (`extenra trust approve antigravity-statusbar` or Desktop Settings → Addon Manager) and restart Antigravity after upgrading.

## What's Changed

### Fixed
- Fixed cold `/compact` plan-model fallback adopting or caching a checkpoint summarization model when tail trajectory step retrieval fails, by consulting verified stream compaction metadata and failing closed when checkpoint evidence is unavailable.
- Fixed checkpoint summarization display names leaking into the popup active-turn badge and per-model context limit lookup when the recent metadata window contains only a summarization call.
- Fixed composer model detection picking up extensionless folder chips, dialog-style preview triggers, or attachment container items ahead of the model selector across both dropdown and plain-button layouts.

### Documentation
- Aligned `v3.11.6` release note security wording with high-level hardening guidelines.

## Compatibility & Verification
- **Supported Environments**: Windows / macOS / Linux, Node.js `>= 20.0.0`, Extenra `>= 3.9.5`
- **Release Assets**: `antigravity-statusbar-v3.11.7.tar.gz`, `SHA256SUMS.txt`
- **Full Changelog**: https://github.com/jaeseongs95/antigravity-statusbar/compare/v3.11.6...v3.11.7

---

# v3.11.7 (2026-12-06)

`antigravity-statusbar` `v3.11.7`은 `/compact` 폴백 및 원격 텔레메트리 경로에서 체크포인트 요약 모델 격리를 강화하고, 컴포저 내 첨부·폴더 칩이 모델 배지·할당량 그룹·모델별 한도를 덮어쓰지 않도록 구조 기반 모델 선택기 인식을 개선한 패치 릴리즈입니다.

## 핵심 변경사항
- **Fail-Closed 플랜 모델 폴백 및 스트림 컴팩션 동기화**: 최근 스텝 조회가 실패할 때 세션이 일치하는 스트림 컴팩션 정보를 함께 참조하고, 체크포인트 여부를 검증할 수 없으면 폴백 모델 캐싱을 건너뛰어 요약 모델이 대화 플랜 모델을 덮어쓰지 않도록 보강했습니다.
- **표시 모델명 및 모델별 한도 조회 일관 격리**: 내부 체크포인트 요약 호출이 실행 모델 표시명과 모델별 컨텍스트 한도 조회 키에 사용되지 않도록 통일하고, 체크포인트 단독 창에서는 이전 대화 모델을 유지합니다.
- **구조 기반 컴포저 모델 선택기 인식 강화**: 첨부 칩 컨테이너, 내부 삭제 버튼이 포함된 칩, 대화상자 미리보기 트리거, 확장자 없는 폴더 칩을 구조적으로 배제하고 입력창 하단 툴바의 실제 모델 선택기만 정확히 읽습니다.

## 업그레이드 안내 및 호환성
- **최소 호스트 버전**: **Extenra `3.9.5` 이상**이 필요합니다.
- **신뢰 핀 재승인**: `v3.11.7`에서는 정적 렌더러 번들과 플러그인 버전 메타데이터가 변경되었으므로, 업그레이드 후 신뢰 승인(`extenra trust approve antigravity-statusbar` 또는 데스크톱 설정 → 애드온 관리)을 실행하고 Antigravity를 재시작하세요.

## 상세 변경 내역

### 수정 (Fixed)
- 최근 스텝 조회가 실패한 콜드 `/compact` 폴백 경로에서 체크포인트 근거 없이 요약 모델이 플랜 모델로 채택·캐시되던 문제를 수정해 스트림 컴팩션 정보 참조 및 fail-closed 처리를 적용했습니다.
- 최근 메타데이터 창에 체크포인트 요약 호출만 남아 있을 때 요약 모델 표시명이 팝업 실행 배지와 모델별 컨텍스트 한도 조회 키로 노출되던 문제를 수정했습니다.
- 드롭다운형·일반 버튼형 레이아웃 모두에서 확장자 없는 폴더 칩, 다이얼로그 트리거, 첨부 컨테이너 항목이 모델 선택기보다 먼저 인식되던 문제를 수정했습니다.

### 문서 (Documentation)
- `v3.11.6` 릴리즈 노트의 보안 강화 문구를 고수준 보장 중심으로 정비했습니다.

## 호환성 및 검증
- **지원 환경**: Windows / macOS / Linux, Node.js `>= 20.0.0`, Extenra `>= 3.9.5`
- **릴리즈 산출물**: `antigravity-statusbar-v3.11.7.tar.gz`, `SHA256SUMS.txt`
- **전체 변경 비교**: https://github.com/jaeseongs95/antigravity-statusbar/compare/v3.11.6...v3.11.7

---

# v3.11.6 (2026-12-03)

`antigravity-statusbar` `v3.11.6` hardens session execution-config sanitization and fixes edge-case state, model detection, error messaging, and API documentation parity issues around `/compact` and Orchestrator model synchronization.

## Highlights
- **Hardened Session Config Sanitization**: Strengthens bounded deep-copy isolation and key sanitization guarantees when preparing session execution configurations.
- **Accurate Composer Model Detection & Plan-Model Fallback**: Prioritizes real model dropdown controls over attachment file chips in the composer, and excludes internal checkpoint summarization steps from plan-model fallback caching.
- **Clean Auto/Manual Compaction Recovery & Messaging**: Restores the `compact` button immediately when auto-compaction fails or completes, distinguishes manual vs. automatic compaction error notices in Korean and English, and updates the bilingual API reference.

## Upgrading & Compatibility
- **Minimum Host Version**: Requires **Extenra `>= 3.9.5`**.
- **Trust Re-Approval**: Because the static renderer bundle and plugin version metadata changed in `v3.11.6`, approve trust (`extenra trust approve antigravity-statusbar` or Desktop Settings → Addon Manager) and restart Antigravity after upgrading.

## What's Changed

### Security
- Strengthened session execution configuration cloning with strict bounded isolation and sanitization guarantees.

### Fixed
- Fixed checkpoint summarization steps polluting the cached conversation model fallback used for subsequent `/compact` requests in oversized trajectories.
- Fixed the **Auto-compacting…** badge remaining stuck and keeping the `compact` button hidden right after an automatic compaction fails or finishes.
- Fixed composer model detection picking up attachment file chips placed ahead of the model selector dropdown, ensuring model badges, quota matching, and per-model context limits stay accurate.
- Fixed manual `/compact` asynchronous failure notifications displaying the automatic compaction error template instead of the manual compaction error message (Korean & English).

### Documentation
- Updated `docs/reference/api.md` and `docs/reference/api.ko.md` to document the `selectedModelName` contract on `POST /api/snapshot` as well as the `FORBIDDEN_LEASE` and `ERR_REMOTE_HOST_DISPOSED` error codes.

## Compatibility & Verification
- **Supported Environments**: Windows / macOS / Linux, Node.js `>= 20.0.0`, Extenra `>= 3.9.5`
- **Release Assets**: `antigravity-statusbar-v3.11.6.tar.gz`, `SHA256SUMS.txt`
- **Full Changelog**: https://github.com/jaeseongs95/antigravity-statusbar/compare/v3.11.5...v3.11.6

---

# v3.11.6 (2026-12-03)

`antigravity-statusbar` `v3.11.6`은 세션 실행 설정 정제 경계를 강화하고 `/compact` 상태 복원, Orchestrator 모델 선택기 인식, 수동·자동 오류 문구 구분 및 영·한 API 레퍼런스 문서를 정비한 패치 릴리즈입니다.

## 핵심 변경사항
- **세션 실행 설정 정제 강화**: 세션 실행 설정 준비 과정에서 엄격한 경계 기반 참조 격리와 키 정제 보장을 강화했습니다.
- **컴포저 모델 인식 및 플랜 모델 폴백 정확도 향상**: 컴포저의 첨부 파일 칩을 배제하고 실제 모델 선택 드롭다운을 우선 인식하며, 내부 체크포인트 요약 스텝이 대화 플랜 모델 폴백 캐시를 오염시키지 않도록 개선했습니다.
- **자동·수동 컴팩션 복원 및 오류 안내 정비**: 자동 컴팩션이 실패하거나 완료된 직후 배지를 즉시 해제하고 `compact` 버튼을 복원하며, 수동과 자동 컴팩션 오류 문구를 한·영 모두 정확히 구분해 표시하고 API 레퍼런스 문서를 최신 계약에 맞게 동기화했습니다.

## 업그레이드 안내 및 호환성
- **최소 호스트 버전**: **Extenra `3.9.5` 이상**이 필요합니다.
- **신뢰 핀 재승인**: `v3.11.6`에서는 정적 렌더러 번들과 플러그인 버전 메타데이터가 변경되었으므로, 업그레이드 후 신뢰 승인(`extenra trust approve antigravity-statusbar` 또는 데스크톱 설정 → 애드온 관리)을 실행하고 Antigravity를 재시작하세요.

## 상세 변경 내역

### 보안 강화 (Security)
- 세션 실행 설정 복제 과정에서 엄격한 경계 기반 참조 격리와 정제 보장을 강화했습니다.

### 수정 (Fixed)
- 초대형 대화의 `/compact` 폴백 경로에서 내부 체크포인트 요약 모델이 대화 플랜 모델 캐시를 덮어쓰던 문제를 수정했습니다.
- 자동 컴팩션이 실패하거나 완료된 직후에도 **자동 컴팩션 중…** 배지가 유지되고 `compact` 버튼이 숨겨지던 문제를 수정했습니다.
- 컴포저에 첨부된 파일 칩이 모델 드롭다운보다 앞에 있을 때 모델 배지·할당량 그룹·모델별 한도가 오인식되던 문제를 수정했습니다.
- 수동 `/compact` 실행 후 비동기 오류가 발생했을 때 자동 컴팩션 실패 문구가 표시되던 문제를 수정해 한·영 모두 수동/자동 오류 안내를 구분했습니다.

### 문서 (Documentation)
- `docs/reference/api.md` 및 `docs/reference/api.ko.md`에 `POST /api/snapshot`의 `selectedModelName` 요청·응답 계약과 `FORBIDDEN_LEASE`, `ERR_REMOTE_HOST_DISPOSED` 오류 코드를 반영했습니다.

## 호환성 및 검증
- **지원 환경**: Windows / macOS / Linux, Node.js `>= 20.0.0`, Extenra `>= 3.9.5`
- **릴리즈 산출물**: `antigravity-statusbar-v3.11.6.tar.gz`, `SHA256SUMS.txt`
- **전체 변경 비교**: https://github.com/jaeseongs95/antigravity-statusbar/compare/v3.11.5...v3.11.6

---

# v3.11.5 (2026-12-03)

`antigravity-statusbar` `v3.11.5` fixes `/compact` execution failures and stuck message queuing in Antigravity 2.x Orchestrator / CoreDirect sessions by preserving the active session's execution configuration and immediately clearing the compacting indicator when an asynchronous host error occurs.

## Highlights
- **Session Execution Config Preservation for `/compact` & Commands**: Resolves and attaches the active session's execution configuration (including the active plan model, with automatic cache, tail-step, and generator-metadata fallbacks for oversized trajectories) when sending `/compact` and fallback RPC commands so sessions no longer terminate with an unspecified plan model error or leave `/compact` stuck in the pending message queue (`Send all (1)`).
- **Immediate Error Recovery for the Compacting Indicator**: Detects asynchronous host error steps right after compaction is requested, immediately clears the **Compacting…** badge, restores the `compact` button, cancels pending auto-resume, and surfaces the error cleanly even when context usage is below the soft limit.

## Upgrading & Compatibility
- **Minimum Host Version**: Requires **Extenra `>= 3.9.5`**.
- **Trust Re-Approval**: Because the plugin version metadata changed in `v3.11.5`, approve trust (`extenra trust approve antigravity-statusbar` or Desktop Settings → Addon Manager) and restart Antigravity after upgrading.

## What's Changed

### Fixed
- Fixed `/compact` requests failing with an unspecified plan model error and getting stuck in the conversation message queue (`Send all (1)`) on Antigravity 2.x Orchestrator and CoreDirect sessions by attaching the session's active execution configuration.
- Fixed the **Compacting…** badge remaining locked and hiding the `compact` button after an asynchronous host execution error or a superseded checkpoint step in oversized trajectories.
- Fixed manual compaction error feedback being cleared on the same poll when current context usage is below the configured soft limit.

## Compatibility & Verification
- **Supported Environments**: Windows / macOS / Linux, Node.js `>= 20.0.0`, Extenra `>= 3.9.5`
- **Release Assets**: `antigravity-statusbar-v3.11.5.tar.gz`, `SHA256SUMS.txt`
- **Full Changelog**: https://github.com/jaeseongs95/antigravity-statusbar/compare/v3.11.4...v3.11.5

---

# v3.11.5 (2026-12-03)

`antigravity-statusbar` `v3.11.5`는 Antigravity 2.x Orchestrator / CoreDirect 세션에서 상태바 `/compact` 실행 시 모델 미지정 오류가 발생하고 명령이 메시지 대기열(`Send all (1)`)에 잔류하며 **컴팩션 중…** 배지가 고착되던 문제를 해결한 패치 릴리즈입니다.

## 핵심 변경사항
- **`/compact` 및 명령 전송 시 세션 실행 설정 보존**: `/compact` 및 폴백 RPC 명령 전송 시 활성 세션의 실행 설정(선택된 플랜 모델 포함)을 함께 전달하고, 초대형 대화를 위해 캐시·최근 스텝·메타데이터 폴백을 단계적으로 적용해 모델 미지정 오류 및 `Send all (1)` 대기열 잔류 현상을 해소했습니다.
- **비동기 호스트 오류 시 컴팩션 상태 즉시 복구**: 컴팩션 요청 직후 백그라운드 실행기에서 오류 스텝이 발생하면 **컴팩션 중…** 배지를 즉시 해제하고 `compact` 버튼을 복원하며, 대기 중인 자동 재개를 취소하고 소프트 한도 미만 구간에서도 오류 피드백이 정상 표시되도록 개선했습니다.

## 업그레이드 안내 및 호환성
- **최소 호스트 버전**: **Extenra `3.9.5` 이상**이 필요합니다.
- **신뢰 핀 재승인**: `v3.11.5` 업그레이드 후 신뢰 승인(`extenra trust approve antigravity-statusbar` 또는 데스크톱 설정 → 애드온 관리)을 실행하고 Antigravity를 재시작하세요.

## 상세 변경 내역

### 수정 (Fixed)
- Antigravity 2.x Orchestrator 및 CoreDirect 세션에서 상태바 `/compact` 실행 시 활성 세션 실행 설정이 누락되어 에이전트 실행 오류가 발생하고 `/compact`가 메시지 대기열(`Send all (1)`)에 머물던 결함을 수정했습니다.
- 비동기 호스트 실행 오류 또는 후속 완료·오류 스텝으로 대체된 체크포인트 이후에도 **컴팩션 중…** 배지가 유지되고 `compact` 버튼이 숨겨지던 문제를 수정했습니다.
- 현재 컨텍스트 사용량이 소프트 한도 미만일 때 수동 컴팩션 오류 피드백이 같은 폴링 주기에 지워지던 문제를 수정했습니다.

## 호환성 및 검증
- **지원 환경**: Windows / macOS / Linux, Node.js `>= 20.0.0`, Extenra `>= 3.9.5`
- **릴리즈 산출물**: `antigravity-statusbar-v3.11.5.tar.gz`, `SHA256SUMS.txt`
- **전체 변경 비교**: https://github.com/jaeseongs95/antigravity-statusbar/compare/v3.11.4...v3.11.5

---

# v3.11.4 (2026-12-03)

`antigravity-statusbar` `v3.11.4` fixes the model badge and per-model context limit mismatch in multi-model Orchestrator sessions by synchronizing the active composer selection with the executed turn telemetry.

## Highlights
- **Orchestrator & Selected Model Alignment**: In Orchestrator mode (for example, `Orchestrator Gemini 4 Neon High`), Antigravity dynamically routes individual turns across different underlying models. The Context popover now keeps the primary model badge aligned with the active composer model while transparently displaying a compact secondary **Active / 실행** badge whenever the latest executed turn ran on a different underlying model.
- **Consistent Per-Model Limits, Quota Matching & Copy Summary**: Passes the active composer selection to the sidecar snapshot API so per-model global limits, the **Current model** shortcut, quota group matching, and **Copy Summary** all stay consistent across Orchestrator model switches while preserving strict subagent view isolation.

## Upgrading & Compatibility
- **Minimum Host Version**: Requires **Extenra `>= 3.9.5`**.
- **Trust Re-Approval**: Because the static renderer bundle changed in `v3.11.4`, approve trust (`extenra trust approve antigravity-statusbar` or Desktop Settings → Addon Manager) and restart Antigravity after upgrading.

## What's Changed

### Fixed
- Fixed model badge mismatch in Orchestrator sessions where the Context popover showed only the last executed sub-model instead of the selected composer model.
- Aligned per-model global context limit resolution, **Current model** autofill, quota group matching, and **Copy Summary** with the active composer selection while keeping subagent tabs isolated.

### Changed
- Added a compact secondary active-turn model indicator (`Active: ...` / `실행: ...`) in the Context popover when the executed turn model differs from the selected composer model.
- Extended deterministic CSS compaction in the static renderer bundler to shorten private overlay custom property tokens while keeping the static bundle comfortably below `195 KB`.

## Compatibility & Verification
- **Supported Environments**: Windows / macOS / Linux, Node.js `>= 20.0.0`, Extenra `>= 3.9.5`
- **Release Assets**: `antigravity-statusbar-v3.11.4.tar.gz`, `SHA256SUMS.txt`
- **Full Changelog**: https://github.com/jaeseongs95/antigravity-statusbar/compare/v3.11.3...v3.11.4

---

# v3.11.4 (2026-12-03)

`antigravity-statusbar` `v3.11.4`는 다중 모델 Orchestrator 세션에서 컴포저 선택 모델과 상태바 팝업 모델 배지·모델별 한도가 불일치하던 문제를 해결한 패치 릴리즈입니다.

## 핵심 변경사항
- **Orchestrator 선택 모델 및 실행 턴 모델 동기화**: Orchestrator 모드(예: `Orchestrator Gemini 4 Neon High`)에서는 Antigravity가 대화 중 계획·실행 턴을 서로 다른 하위 모델로 동적 라우팅합니다. 이제 컨텍스트 팝업의 기본 모델 배지가 컴포저에 선택된 모델과 항상 일치하며, 최근 실행 턴이 다른 하위 모델에서 수행된 경우 보조 배지(`실행: ...`)로 투명하게 함께 표시합니다.
- **모델별 한도·할당량 그룹·요약 복사 일관성 확보**: 현재 컴포저 선택 모델을 사이드카 스냅샷 요청에 함께 전달해 모델별 전역 한도 적용, **현재 모델** 자동 입력, 할당량 그룹 매칭, **요약 복사**가 모두 일관되게 동작하며 서브에이전트 뷰 격리는 그대로 유지합니다.

## 업그레이드 안내 및 호환성
- **최소 호스트 버전**: **Extenra `3.9.5` 이상**이 필요합니다.
- **신뢰 핀 재승인**: `v3.11.4`에서 정적 렌더러 번들이 갱신되므로 업그레이드 후 신뢰 승인(`extenra trust approve antigravity-statusbar` 또는 데스크톱 설정 → 애드온 관리)을 실행하고 Antigravity를 재시작하세요.

## 상세 변경 내역

### 수정 (Fixed)
- Orchestrator 세션에서 컨텍스트 팝업이 컴포저 선택 모델 대신 마지막 실행 하위 모델만 단독 표시해 모델이 불일치하던 결함을 수정했습니다.
- 모델별 전역 컨텍스트 한도 적용, **현재 모델** 자동 채우기, 할당량 그룹 매칭, **요약 복사**가 컴포저 선택 모델과 일관되게 연동되도록 보강하고 서브에이전트 탭 격리를 유지했습니다.

### 변경 (Changed)
- 최근 실행 턴 모델이 컴포저 선택 모델과 다를 때 컨텍스트 팝업에 보조 실행 모델 배지(`실행: ...` / `Active: ...`)를 표시하도록 개선했습니다.
- 정적 렌더러 번들러의 결정론적 CSS 컴팩션이 내부 오버레이 전용 CSS 변수 토큰을 축약하도록 확장해 번들 크기를 `195 KB` 미만으로 유지했습니다.

## 호환성 및 검증
- **지원 환경**: Windows / macOS / Linux, Node.js `>= 20.0.0`, Extenra `>= 3.9.5`
- **릴리즈 산출물**: `antigravity-statusbar-v3.11.4.tar.gz`, `SHA256SUMS.txt`
- **전체 변경 비교**: https://github.com/jaeseongs95/antigravity-statusbar/compare/v3.11.3...v3.11.4

---

# v3.11.3 (2026-12-03)

`antigravity-statusbar` `v3.11.3` is a bug-fix, performance, and security hardening patch release addressing localized destructive-confirmation labels, real quota summary clipboard formatting, immediate post-import snapshot refresh, linear-time static bundle compaction with extra bundle headroom, single-pass settings storage verification, and extended local path validation.

## Highlights
- **Fixed Status Summary Copy, Delete Confirmation & Settings Import Refresh**: Fixed the custom-button removal dialog to display localized **Remove / 삭제** confirmation labels, updated status summary clipboard formatting to read live 5h/weekly quota buckets matching the active model group, and ensured importing settings JSON immediately refreshes live snapshots and overlay drafts.
- **100x+ Faster Deterministic Renderer Build & Extra Size Headroom**: Rewrote static renderer JS/CSS compaction to use linear-time array buffers (`< 50 ms` single build) and consolidated duplicate renderer helpers to bring the static bundle down to `~193 KB` (over `6 KB` headroom below the `200 KB` budget).
- **Storage & Path Validation Hardening**: Unified local settings storage cache updates to use no-follow checks, eliminated duplicate leaf checks on cache misses, and aligned local path validation against additional NT device namespace prefixes.

## Upgrading & Compatibility
- **Minimum Host Version**: Requires **Extenra `>= 3.9.5`**.
- **Trust Re-Approval**: Because the static renderer bundle changed in `v3.11.3`, approve trust (`extenra trust approve antigravity-statusbar` or Desktop Settings → Addon Manager) and restart Antigravity after upgrading.

## What's Changed

### Security
- Extended cross-platform local path validation to reject single-backslash NT namespace prefixes consistently with Extenra `v3.9.5`.
- Unified local settings cache refreshes after writes to use no-follow metadata verification and fail closed on non-regular entries.

### Fixed
- Fixed the custom-button delete confirmation dialog to display the localized **Remove / 삭제** label instead of falling back to generic `OK`.
- Fixed **Copy Summary** (`copy-summary`) to extract 5h and weekly remaining percentages from live quota bucket summaries matched to the active model group.
- Fixed **Import JSON** settings restoration to trigger immediate snapshot re-fetching and overlay draft synchronization so new context limits take effect right away.

### Changed
- Rewrote deterministic JS/CSS renderer compaction to linear-time `O(N)` array accumulation and consolidated renderer helpers, reducing static bundle size with comfortable headroom below `200 KB`.
- Eliminated duplicate leaf validation calls on local settings cache misses and synchronized remaining host version notes to Extenra `3.9.5`.

## Compatibility & Verification
- **Supported Environments**: Windows / macOS / Linux, Node.js `>= 20.0.0`, Extenra `>= 3.9.5`
- **Release Assets**: `antigravity-statusbar-v3.11.3.tar.gz`, `SHA256SUMS.txt`
- **Full Changelog**: https://github.com/jaeseongs95/antigravity-statusbar/compare/v3.11.2...v3.11.3

---

# v3.11.3 (2026-12-03)

`antigravity-statusbar` `v3.11.3`은 커스텀 버튼 삭제 확인 버튼 다국어 교정, 실제 할당량 스키마 기반 요약 복사, 설정 가져오기 직후 스냅샷·오버레이 즉시 갱신, 선형 시간(`O(N)`) 정적 번들 컴팩션 및 크기 여유 확보, 로컬 설정 저장소 단일 패스 검증과 로컬 경로 보안 강화를 담은 패치 릴리즈입니다.

## 핵심 변경사항
- **삭제 확인 버튼·요약 복사·설정 가져오기 즉시 반영 수정**: 커스텀 버튼 삭제 확인 다이얼로그가 한국어·영어 모두 정상적인 **삭제 / Remove** 버튼을 표시하도록 교정하고, 상태 요약 복사가 활성 모델 그룹의 실제 5시간·주간 할당량 잔여율을 포함하도록 수정했으며, 설정 JSON 가져오기 직후 스냅샷과 오버레이 드래프트가 즉시 갱신되도록 보완했습니다.
- **정적 번들 빌드 100배 이상 고속화 및 크기 여유 확보**: JS/CSS 컴팩터를 선형 시간(`O(N)`) 배열 버퍼로 전환해 단일 빌드 시간을 수십 ms 수준으로 단축하고, 중복 헬퍼 정리를 통해 정적 번들을 `193 KB`대로 줄여 `200 KB` 예산 대비 충분한 여유를 확보했습니다.
- **저장소·경로 검증 보강**: 로컬 설정 저장소 쓰기 후 캐시 갱신을 무추적 검증으로 통일하고 캐시 미스 시 중복 검증을 제거했으며, 추가 NT 네임스페이스 접두사에 대한 로컬 경로 검증을 Extenra `v3.9.5` 기준으로 정렬했습니다.

## 업그레이드 안내 및 호환성
- **최소 호스트 버전**: **Extenra `3.9.5` 이상**이 필요합니다.
- **신뢰 핀 재승인**: `v3.11.3`에서 정적 렌더러 번들이 갱신되므로 업그레이드 후 신뢰 승인(`extenra trust approve antigravity-statusbar` 또는 데스크톱 설정 → 애드온 관리)을 실행하고 Antigravity를 재시작하세요.

## 상세 변경 내역

### 보안 (Security)
- 크로스플랫폼 로컬 경로 검증이 단일 백슬래시 NT 네임스페이스 접두사를 Extenra `v3.9.5`와 일관되게 차단하도록 확장했습니다.
- 로컬 설정 저장소의 쓰기 후 캐시 갱신 경로를 무추적 메타데이터 검증으로 통일하고 비일반 파일 감지 시 캐시를 안전하게 무효화하도록 보강했습니다.

### 수정 (Fixed)
- 커스텀 버튼 삭제 확인 다이얼로그의 확인 버튼 라벨이 `OK`로 폴백되지 않고 로케일에 맞는 **삭제 / Remove**로 표시되도록 수정했습니다.
- **요약 복사(`copy-summary`)**가 활성 모델 그룹에 해당하는 실제 할당량 버킷에서 5시간·주간 잔여율을 정확히 추출해 복사하도록 수정했습니다.
- **설정 가져오기(Import JSON)** 완료 직후 스냅샷 재조회와 퀵 팝오버·모달 드래프트 동기화를 즉시 실행하도록 수정했습니다.

### 변경 (Changed)
- 결정론적 JS/CSS 렌더러 컴팩터를 `O(N)` 배열 누적 방식으로 재작성하고 중복 헬퍼를 정리해 빌드 속도를 대폭 개선하고 정적 번들에 충분한 크기 여유를 확보했습니다.
- 로컬 설정 캐시 미스 시 중복 리프 검증 호출을 제거하고 잔여 Extenra 버전 주석을 `3.9.5`로 동기화했습니다.

## 호환성 및 검증
- **지원 환경**: Windows / macOS / Linux, Node.js `>= 20.0.0`, Extenra `>= 3.9.5`
- **릴리즈 산출물**: `antigravity-statusbar-v3.11.3.tar.gz`, `SHA256SUMS.txt`
- **전체 변경 비교**: https://github.com/jaeseongs95/antigravity-statusbar/compare/v3.11.2...v3.11.3

---

# v3.11.2 (2026-12-03)

`antigravity-statusbar` `v3.11.2` aligns host compatibility, toast notification semantics, bounded DOM mutation observation, and reserved-device path validation with **Extenra `v3.9.5`** (`minHostVersion: "3.9.5"`).

## Highlights
- **Extenra `v3.9.5` Compatibility & Bounded Mutation Observation**: Raised `compatibility.minHostVersion` to `"3.9.5"`, pinned CI and `@extenra/sdk` parity verification to Extenra `v3.9.5`, and passed Extenra `v3.9.5`'s bounded `maxPendingRecords` and `maxWaitMs` options to `ctx.dom.observeMutations` so long IME composition or heavy streaming never starves updates.
- **Official Host Toast Error Semantics**: Updated all error toast emissions to use Extenra's official `'error'` variant instead of `'danger'`, ensuring error notifications render with error styling and `aria-live="assertive"` rather than being downgraded to `'info'`.
- **Reserved-Device Path Parity**: Aligned local reserved-device segment checks with Extenra `v3.9.5` for colon-delimited stream forms.

## Upgrading & Compatibility
- **Minimum Host Version**: Requires **Extenra `>= 3.9.5`** (upgraded from `3.9.3`). Upgrade Extenra Desktop (`node ./bin/addon-host.js --upgrade`), restart Antigravity, and rebuild Remote Web bundles (`node ./bin/addon-host.js --build-remote --out-dir ./dist/remote`).
- **Trust Re-Approval**: Because the static renderer bundle changed in `v3.11.2`, approve trust (`extenra trust approve antigravity-statusbar` or Desktop Settings → Addon Manager) and restart Antigravity after upgrading.

## What's Changed

### Security
- Aligned reserved-device path segment validation with Extenra `v3.9.5` to handle colon-delimited stream forms consistently.

### Changed
- Raised `compatibility.minHostVersion` to `"3.9.5"` across the manifest, CI pipeline, SDK parity suite, and bilingual documentation.
- Passed Extenra `v3.9.5` bounded observer options (`maxPendingRecords`, `maxWaitMs`) to `ctx.dom.observeMutations` across active and standby statusbar bootstraps.

### Fixed
- Fixed error toast notifications to pass Extenra's official `'error'` variant so host toasts display with error styling and `aria-live="assertive"` instead of falling back to `'info'`.

## Compatibility & Verification
- **Supported Environments**: Windows / macOS / Linux, Node.js `>= 20.0.0`, Extenra `>= 3.9.5`
- **Release Assets**: `antigravity-statusbar-v3.11.2.tar.gz`, `SHA256SUMS.txt`
- **Full Changelog**: https://github.com/jaeseongs95/antigravity-statusbar/compare/v3.11.1...v3.11.2

---

# v3.11.2 (2026-12-03)

`antigravity-statusbar` `v3.11.2`는 **Extenra `v3.9.5`**(`minHostVersion: "3.9.5"`)에 맞춰 호스트 호환성, 오류 토스트 규약, 바운드 DOM 변이 감시 옵션 및 예약 장치 경로 검증을 정렬한 패치 릴리즈입니다.

## 핵심 변경사항
- **Extenra `v3.9.5` 호환성 및 바운드 DOM 변이 감시**: `compatibility.minHostVersion`을 `"3.9.5"`로 상향하고 CI·`@extenra/sdk` 정합성 검증을 Extenra `v3.9.5` 기준으로 고정했으며, `ctx.dom.observeMutations`에 `v3.9.5`의 `maxPendingRecords`·`maxWaitMs` 옵션을 명시 전달해 장시간 IME 조합이나 대규모 스트리밍 중 버퍼 폭주·갱신 지연을 방지했습니다.
- **공식 호스트 오류 토스트 규약 정렬**: 오류 토스트 호출의 `variant`를 Extenra 공식 규약인 `'error'`로 교정해, 오류 알림이 `'info'`로 강등되지 않고 오류 스타일 및 `aria-live="assertive"`로 정상 표시되도록 수정했습니다.
- **예약 장치 경로 검증 정렬**: 콜론 포함 스트림 형태에 대한 예약 장치 세그먼트 검증 로직을 Extenra `v3.9.5`와 일치시켰습니다.

## 업그레이드 안내 및 호환성
- **최소 호스트 버전**: **Extenra `3.9.5` 이상**이 필요합니다(`3.9.3`에서 상향). 먼저 Extenra 데스크톱을 업그레이드(`node ./bin/addon-host.js --upgrade`)하고 Antigravity 재시작 및 원격 웹 번들 재빌드(`node ./bin/addon-host.js --build-remote --out-dir ./dist/remote`) 후 사용하세요.
- **신뢰 핀 재승인**: `v3.11.2`에서 정적 렌더러 번들이 갱신되므로 업그레이드 후 신뢰 승인(`extenra trust approve antigravity-statusbar` 또는 데스크톱 설정 → 애드온 관리)을 실행하고 Antigravity를 재시작하세요.

## 상세 변경 내역

### 보안 (Security)
- 콜론이 포함된 스트림 형태를 포함한 예약 장치 세그먼트 경로 검증을 Extenra `v3.9.5` 기준에 맞춰 정렬했습니다.

### 변경 (Changed)
- 매니페스트, CI 파이프라인, SDK 정합성 테스트 및 영·한 문서 전반의 `compatibility.minHostVersion`을 `"3.9.5"`로 상향했습니다.
- 활성 및 대기 상태바 부트스트랩의 `ctx.dom.observeMutations` 호출에 Extenra `v3.9.5` 바운드 옵션(`maxPendingRecords`, `maxWaitMs`)을 명시 전달하도록 변경했습니다.

### 수정 (Fixed)
- 오류 토스트 호출 시 Extenra 공식 `'error'` variant를 전달하도록 수정해 오류 알림이 `'info'`로 강등되지 않고 오류 스타일 및 `aria-live="assertive"`로 표시되도록 교정했습니다.

## 호환성 및 검증
- **지원 환경**: Windows / macOS / Linux, Node.js `>= 20.0.0`, Extenra `>= 3.9.5`
- **릴리즈 산출물**: `antigravity-statusbar-v3.11.2.tar.gz`, `SHA256SUMS.txt`
- **전체 변경 비교**: https://github.com/jaeseongs95/antigravity-statusbar/compare/v3.11.1...v3.11.2

---

# v3.11.1 (2026-12-02)

`antigravity-statusbar` `v3.11.1` is a reliability and security hardening patch release addressing Sidecar host-lease recovery after transient port conflicts, runtime bridge teardown serialization, Remote Web fail-closed disconnect cleanup, leaf settings confinement, release archive collision checks, cross-platform path validation, and documentation consistency.

## Highlights
- **Automatic Recovery from Transient Sidecar Port Conflicts**: Sidecar startup now records host-lease state before binding and retries host-allocated port rebinding automatically after an initial fallback, preventing isolation on an ephemeral port.
- **Race-Safe Runtime Bridge Teardown**: Serialized runtime bridge publish/teardown operations and tightened ownership verification so exiting or unpublished secondary instances never overwrite another live Sidecar's active connection state.
- **Unified Remote Web Fail-Closed Cleanup & Storage/Archive Hardening**: Unified Remote Web disconnect transitions to clear stale telemetry, quota state, and in-memory credentials immediately, while strengthening settings file confinement, cross-platform path validation, and archive entry collision checks.

## Upgrading & Compatibility
- **Minimum Host Version**: Requires **Extenra `>= 3.9.3`**.
- **Trust Re-Approval**: Because the static renderer bundle changed in `v3.11.1`, approve trust (`extenra trust approve antigravity-statusbar` or Desktop Settings → Addon Manager) and restart Antigravity after upgrading.

## What's Changed

### Security
- Enforced leaf-level symbolic link, junction, and canonical boundary verification when reading or writing local settings files.
- Strengthened release packaging to reject case-insensitive duplicate archive entries and file-versus-directory path collisions across the entire archive.
- Hardened cross-platform local path validation against leading-separator drive-prefix forms.

### Fixed
- Fixed Sidecar host-lease reconciliation after transient startup port conflicts so the Sidecar automatically rebinds to the host-allocated loopback port once available.
- Fixed runtime bridge ownership checks and serialized async publish/teardown operations to prevent secondary instances from overwriting active bridge state or leaving stale credentials on shutdown.
- Fixed Remote Web disconnect handling during host port discovery and live polling to clear stale context/quota snapshots, drop in-memory connection credentials, and halt background polling until reconnected.

### Documentation
- Corrected the documented default value of `STATUSBAR_FRAME_ANCESTORS` in the configuration reference to match the runtime default.
- Synchronized `STATUSBAR_SIDECAR_PORT` defaults and minimum Extenra version notes across `README` and reference guides, and aligned release note section ordering.

## Compatibility & Verification
- **Supported Environments**: Windows / macOS / Linux, Node.js `>= 20.0.0`, Extenra `>= 3.9.3`
- **Release Assets**: `antigravity-statusbar-v3.11.1.tar.gz`, `SHA256SUMS.txt`
- **Full Changelog**: https://github.com/jaeseongs95/antigravity-statusbar/compare/v3.11.0...v3.11.1

---

# v3.11.1 (2026-12-02)

`antigravity-statusbar` `v3.11.1`은 일시적 포트 충돌 이후 Sidecar 호스트 리스 자동 복구, 런타임 브리지 종료 직렬화, 원격 웹 단절 시 상태·자격증명 일괄 초기화, 설정 파일 격리 및 아카이브 충돌 차단, 크로스플랫폼 경로 검증 및 문서 정합성을 개선한 안정성·보안 패치 릴리즈입니다.

## 핵심 변경사항
- **초기 포트 충돌 이후 호스트 리스 자동 복구**: Sidecar 기동 시 일시적 포트 점유로 임시 포트에 폴백하더라도 이후 리스 동기화 주기에 호스트 할당 포트로 자동 재바인딩되도록 개선했습니다.
- **런타임 브리지 종료 경합 방지**: 비동기 게시·종료 작업을 직렬화하고 소유권 검증을 강화해, 미발행 또는 보조 인스턴스가 종료될 때 실행 중인 다른 Sidecar의 활성 브리지 상태를 덮어쓰지 않도록 보호했습니다.
- **원격 웹 단절 시 일괄 초기화 및 저장소·아카이브 보안 강화**: 원격 웹 단절 오류를 단일 안전 차단 경로로 통합해 오래된 스냅샷·쿼터·메모리 자격증명을 즉시 정리하고, 설정 파일 경계 검증·아카이브 경로 충돌 검사·크로스플랫폼 경로 검증을 강화했습니다.

## 업그레이드 안내 및 호환성
- **최소 호스트 버전**: **Extenra `3.9.3` 이상**이 필요합니다.
- **신뢰 핀 재승인**: `v3.11.1`에서 정적 렌더러 번들이 갱신되므로 업그레이드 후 신뢰 승인(`extenra trust approve antigravity-statusbar` 또는 데스크톱 설정 → 애드온 관리)을 실행하고 Antigravity를 재시작하세요.

## 상세 변경 내역

### 보안 (Security)
- 로컬 설정 파일 읽기·쓰기 시 리프 파일 수준의 심볼릭링크·정션 및 정규 경로 경계 검증을 적용했습니다.
- 릴리즈 아카이브 생성 시 전체 엔트리에 대한 대소문자 무시 중복 및 파일-디렉터리 접두사 충돌을 차단했습니다.
- 크로스플랫폼 로컬 경로 검증에서 선행 구분자가 포함된 드라이브 접두사 형태를 차단하도록 보강했습니다.

### 수정 (Fixed)
- Sidecar 기동 중 일시적 포트 충돌로 임시 포트에 폴백한 뒤 호스트 할당 포트가 해제되면 다음 동기화 주기에 자동 재바인딩되도록 수정했습니다.
- 런타임 브리지 소유권 확인과 비동기 게시·종료 직렬화를 적용해 보조 인스턴스 종료 시 활성 브리지 덮어쓰기와 종료 후 자격증명 잔존을 방지했습니다.
- 원격 웹 호스트 포트 조회 및 폴링 중 단절 응답 수신 시 이전 컨텍스트·쿼터 표시와 메모리 자격증명을 즉시 초기화하고 재연결 전까지 폴링을 중단하도록 수정했습니다.

### 문서 (Documentation)
- 설정 레퍼런스의 `STATUSBAR_FRAME_ANCESTORS` 기본값 표기를 실제 런타임 기본값과 일치시켰습니다.
- `README` 및 문서 전반의 `STATUSBAR_SIDECAR_PORT` 기본값과 최소 Extenra 버전 안내를 현행화하고 릴리즈 노트 섹션 순서를 정리했습니다.

## 호환성 및 검증
- **지원 환경**: Windows / macOS / Linux, Node.js `>= 20.0.0`, Extenra `>= 3.9.3`
- **릴리즈 산출물**: `antigravity-statusbar-v3.11.1.tar.gz`, `SHA256SUMS.txt`
- **전체 변경 비교**: https://github.com/jaeseongs95/antigravity-statusbar/compare/v3.11.0...v3.11.1

---

# v3.11.0 (2026-12-02)

`antigravity-statusbar` `v3.11.0` completes adoption of Extenra's official renderer UI, DOM, lifecycle, file, clipboard, and redaction APIs—adding one-click Remote Web Host Bridge connection (`ctx.ui.openHostBridgeDialog` + `open-host-bridge` command + disconnect toast action), host-managed DOM observation (`ctx.dom.observeMutations` + `ctx.dom.isElementInsideIgnored` + `ctx.lifecycle.whenDomReady`), destructive delete confirmation (`ctx.ui.confirm`), settings JSON backup/restore (`ctx.files.exportText`/`importText`), one-click status summary copy (`ctx.clipboard.writeText`), and automatic UI feedback redaction (`ctx.security.redactText`).

## Highlights
- **One-Click Remote Web Host Bridge Recovery (`ctx.ui.openHostBridgeDialog`, `open-host-bridge` command, toast actions)**: Added a direct Host Bridge action button in both the quick popover and unified settings page, registered the `open-host-bridge` command on Remote Web, and attached quick-action buttons to Remote Web disconnect and update-available toasts (`ctx.ui.showToast({ action })`).
- **Host-Managed DOM & Boot Lifecycle (`ctx.dom.observeMutations`, `ctx.dom.isElementInsideIgnored`, `ctx.lifecycle.whenDomReady`)**: Delegated DOM watching to Extenra's managed observer with `ignoreHostOwned`, `ignoreEditable`, and `deferDuringComposition` (protecting Korean/CJK IME input), excluded host-ignored regions consistently across composer/conversation discovery, and deferred early-boot attachment cleanly until DOM readiness.
- **Safer Settings Management & Diagnostics (`ctx.ui.confirm`, `ctx.files`, `ctx.clipboard`, `ctx.security.redactText`)**: Added destructive confirmation before removing custom buttons, credential-free JSON settings export/import, one-click status summary copy (popover button + `copy-summary` command), and automatic secret redaction across all UI feedback and toast messages.

## Upgrading & Compatibility
- **Minimum Host Version**: Requires **Extenra `>= 3.9.3`**. Upgrade Extenra Desktop (`node ./bin/addon-host.js --upgrade`), restart Antigravity, and rebuild Remote Web bundles (`node ./bin/addon-host.js --build-remote --out-dir ./dist/remote`).
- **Permissions & Trust Re-Approval**: `addon-manifest.v3.json` enables `permissions.ui.dialogs: true` for custom-button delete confirmation and refreshes the static renderer bundle. Approve trust (`extenra trust approve antigravity-statusbar` or Desktop Settings → Addon Manager) and restart Antigravity after upgrading.

## What's Changed

### Added
- Added a trusted-click **Connect Host Bridge / Host Bridge Settings** button (`ctx.ui.openHostBridgeDialog()`) and Remote Web `open-host-bridge` Tier-1 command.
- Added interactive toast quick actions (`ctx.ui.showToast({ action })`) for Remote Web Host Bridge disconnects and available updates.
- Added destructive confirmation dialogs (`ctx.ui.confirm`) before removing persisted custom buttons.
- Added credential-free JSON settings backup/restore (`ctx.files.exportText` / `ctx.files.importText`) in the unified settings page.
- Added one-click status summary copy (`ctx.clipboard.writeText`) via the quick popover Context tab and the `copy-summary` Tier-1 command.
- Added automatic UI message redaction (`ctx.security.redactText`) across all toasts, inline notes, and overlay feedback banners.

### Changed
- Migrated statusbar DOM observation to host-managed `ctx.dom.observeMutations` (`ignoreHostOwned`, `ignoreEditable`, `deferDuringComposition`) with `ctx.lifecycle.whenDomReady()` early-boot deferral and graceful fallback.
- Integrated `ctx.dom.isElementInsideIgnored` across composer discovery, conversation-view lookup, pointer events, and mutation filtering.
- Refactored renderer view/controller helpers and deterministic bundle compaction so the credential-free static bundle stays below the 200 KB budget.
- Updated `SECURITY.md` / `SECURITY.ko.md` supported release line to `3.11.x` and synchronized architecture docs.

## Compatibility & Verification
- **Supported Environments**: Windows / macOS / Linux, Node.js `>= 20.0.0`, Extenra `>= 3.9.3`
- **Release Assets**: `antigravity-statusbar-v3.11.0.tar.gz`, `SHA256SUMS.txt`
- **Full Changelog**: https://github.com/jaeseongs95/antigravity-statusbar/compare/v3.10.2...v3.11.0

---

# v3.11.0 (2026-12-02)

`antigravity-statusbar` `v3.11.0`은 Extenra의 공식 렌더러 UI·DOM·생명주기·파일·클립보드·보안 마스킹 API를 전면 채택한 마이너 릴리즈입니다. 원격 웹 Host Bridge 원클릭 연결(`ctx.ui.openHostBridgeDialog` + `open-host-bridge` 명령 + 토스트 액션), 호스트 관리 DOM 감시(`ctx.dom.observeMutations` + `ctx.dom.isElementInsideIgnored` + `ctx.lifecycle.whenDomReady`), 커스텀 버튼 삭제 확인(`ctx.ui.confirm`), 설정 JSON 내보내기·가져오기(`ctx.files`), 상태 요약 복사(`ctx.clipboard`), UI 피드백 자동 마스킹(`ctx.security.redactText`)을 모두 도입했습니다.

## 핵심 변경사항
- **원격 웹 Host Bridge 원클릭 연결 및 토스트 액션 (`ctx.ui.openHostBridgeDialog`, `open-host-bridge`, `showToast({ action })`)**: 원격 웹 퀵 팝오버·통합 설정의 바로가기 버튼과 커맨드 팔레트 명령(`open-host-bridge`)을 제공하고, 브리지 단절·업데이트 알림 토스트에 원클릭 액션 버튼을 연동했습니다.
- **호스트 관리 DOM·초기 로딩 생명주기 (`ctx.dom.observeMutations`, `ctx.dom.isElementInsideIgnored`, `ctx.lifecycle.whenDomReady`)**: 한국어·CJK IME 조합 보호 및 호스트·편집 영역 필터링이 내장된 호스트 관리 옵저버로 전환하고, 무시 영역 제외와 DOM 준비 완료 후 지연 부착을 일원화했습니다.
- **안전한 설정 관리·진단 편의 기능 (`ctx.ui.confirm`, `ctx.files`, `ctx.clipboard`, `ctx.security.redactText`)**: 커스텀 버튼 삭제 시 위험 확인 다이얼로그, 자격증명 없는 설정 JSON 백업·복원, 상태 요약 원클릭 복사(`copy-summary` 명령 포함), 모든 UI 피드백·토스트의 민감 정보 자동 마스킹을 적용했습니다.

## 업그레이드 안내 및 호환성
- **최소 호스트 버전**: **Extenra `3.9.3` 이상**이 필요합니다. Extenra 데스크톱 업그레이드(`node ./bin/addon-host.js --upgrade`), Antigravity 재시작 및 원격 웹 번들 재빌드(`node ./bin/addon-host.js --build-remote --out-dir ./dist/remote`) 후 사용하세요.
- **권한 및 신뢰 핀 재승인**: 커스텀 버튼 삭제 확인 다이얼로그 사용을 위해 `permissions.ui.dialogs: true`가 활성화되었고 정적 렌더러 번들이 갱신됩니다. 업그레이드 후 신뢰 승인(`extenra trust approve antigravity-statusbar` 또는 데스크톱 설정 → 애드온 관리)을 실행하고 Antigravity를 재시작하세요.

## 상세 변경 내역

### 추가 (Added)
- 원격 웹 통합 설정 화면·퀵 팝오버에 신뢰 클릭 기반 **Host Bridge 연결 열기 / Host Bridge 설정** 버튼(`ctx.ui.openHostBridgeDialog()`)과 원격 웹 전용 `open-host-bridge` 명령을 추가했습니다.
- 원격 웹 Host Bridge 단절 알림 및 업데이트 감지 토스트에 바로가기 액션 버튼(`ctx.ui.showToast({ action })`)을 추가했습니다.
- 저장된 커스텀 버튼 삭제 시 위험 확인 다이얼로그(`ctx.ui.confirm`)를 추가해 실수 삭제를 방지했습니다.
- 통합 설정 화면에 자격증명이 제외된 설정 JSON 내보내기·가져오기(`ctx.files.exportText` / `ctx.files.importText`) 기능을 추가했습니다.
- 퀵 팝오버 컨텍스트 탭과 `copy-summary` 전역 명령에서 상태 요약을 클립보드에 복사(`ctx.clipboard.writeText`)할 수 있도록 추가했습니다.
- 모든 토스트·인라인 알림·오버레이 피드백 출력에 `ctx.security.redactText()` 기반 민감 정보 자동 마스킹을 적용했습니다.

### 변경 (Changed)
- 상태바 DOM 감시를 호스트 관리 `ctx.dom.observeMutations`(`ignoreHostOwned`, `ignoreEditable`, `deferDuringComposition`)로 전환하고, 초기 로딩 시 `ctx.lifecycle.whenDomReady()`로 옵저버·마운트를 안전하게 지연 부착하도록 개선했습니다.
- 입력창·대화 뷰 탐색, 포인터 처리 및 변이 필터링에 `ctx.dom.isElementInsideIgnored`를 통합했습니다.
- 렌더러 뷰·컨트롤러 공통 헬퍼 정리와 결정론적 번들 압축 보강으로 신규 API 전면 채택 후에도 200 KB 크기 예산 이내를 유지했습니다.
- `SECURITY.md` / `SECURITY.ko.md` 보안 지원 버전을 `3.11.x`로 현행화하고 아키텍처 문서를 동기화했습니다.

## 호환성 및 검증
- **지원 환경**: Windows / macOS / Linux, Node.js `>= 20.0.0`, Extenra `>= 3.9.3`
- **릴리즈 산출물**: `antigravity-statusbar-v3.11.0.tar.gz`, `SHA256SUMS.txt`
- **전체 변경 비교**: https://github.com/jaeseongs95/antigravity-statusbar/compare/v3.10.2...v3.11.0

---

# v3.10.2 (2026-12-02)

`antigravity-statusbar` `v3.10.2` aligns host compatibility and conversation DOM streaming performance with **Extenra `v3.9.3`** (`minHostVersion: "3.9.3"`).

## Highlights
- **Extenra `v3.9.3` Compatibility**: Raised `compatibility.minHostVersion` to `"3.9.3"` and pinned CI and `@extenra/sdk` parity verification to Extenra `v3.9.3` so conversation history loading and message streaming run under Extenra's conversation-view observer isolation.
- **Leaf-Node Streaming Observer Optimization**: Skipped redundant synchronous `querySelector` scans on childless leaf nodes during conversation history loading and live token streaming while preserving instant structural detection for new composers and subagent views.

## Upgrading & Compatibility
- **Minimum Host Version**: Requires **Extenra `>= 3.9.3`** (upgraded from `3.9.2`). Upgrade Extenra Desktop (`node ./bin/addon-host.js --upgrade`), restart Antigravity, and rebuild Remote Web bundles (`node ./bin/addon-host.js --build-remote --out-dir ./dist/remote`) before installing or updating `antigravity-statusbar` `v3.10.2`.
- **Trust Re-Approval**: Because the static renderer bundle changed in `v3.10.2`, approve trust (`extenra trust approve antigravity-statusbar` or from Desktop Settings → Addon Manager) and restart Antigravity.

## What's Changed

### Changed
- Raised `compatibility.minHostVersion` to `"3.9.3"` across the manifest, CI pipeline, SDK parity suite, and bilingual documentation.
- Skipped synchronous descendant selector scans on childless leaf DOM elements in the statusbar mutation observer during message loading and streaming.

## Compatibility & Verification
- **Supported Environments**: Windows / macOS / Linux, Node.js `>= 20.0.0`, Extenra `>= 3.9.3`
- **Release Assets**: `antigravity-statusbar-v3.10.2.tar.gz`, `SHA256SUMS.txt`
- **Full Changelog**: https://github.com/jaeseongs95/antigravity-statusbar/compare/v3.10.1...v3.10.2

---

# v3.10.2 (2026-12-02)

`antigravity-statusbar` `v3.10.2`는 **Extenra `v3.9.3`**(`minHostVersion: "3.9.3"`)에 맞춰 호스트 호환성과 대화 DOM 스트리밍 성능을 정렬한 패치 릴리즈입니다.

## 핵심 변경사항
- **Extenra `v3.9.3` 호환성 정렬**: `compatibility.minHostVersion`을 `"3.9.3"`으로 상향하고 CI 및 `@extenra/sdk` 정합성 검증을 Extenra `v3.9.3` 기준으로 고정해 대화 이력 로딩과 스트리밍이 Extenra의 대화 뷰 격리 옵저버 환경에서 동작하도록 맞췄습니다.
- **말단 스트리밍 노드 옵저버 스캔 최적화**: 대화 이력 불러오기 및 실시간 응답 스트리밍 중 자식 요소가 없는 말단 DOM 노드에 대한 불필요한 동기 `querySelector` 스캔을 생략하면서도, 새 입력창 및 서브에이전트 뷰 구조 감지는 그대로 유지했습니다.

## 업그레이드 안내 및 호환성
- **최소 호스트 버전**: **Extenra `3.9.3` 이상**이 필요합니다(`3.9.2`에서 상향). 먼저 Extenra 데스크톱을 업그레이드(`node ./bin/addon-host.js --upgrade`)하고 Antigravity 재시작 및 원격 웹 번들 재빌드(`node ./bin/addon-host.js --build-remote --out-dir ./dist/remote`)를 완료한 뒤 `antigravity-statusbar` `v3.10.2`를 설치 또는 업데이트하세요.
- **신뢰 핀 재승인**: `v3.10.2`에서 정적 렌더러 번들이 갱신되므로 업그레이드 후 신뢰 승인(`extenra trust approve antigravity-statusbar` 또는 데스크톱 설정 → 애드온 관리)을 실행하고 Antigravity를 재시작하세요.

## 상세 변경 내역

### 변경 (Changed)
- 매니페스트, CI 파이프라인, SDK 정합성 테스트 및 영·한 문서 전반의 `compatibility.minHostVersion`을 `"3.9.3"`으로 상향했습니다.
- 상태바 `MutationObserver`에서 메시지 로딩·스트리밍 시 자식 노드가 없는 말단 요소의 동기 하위 선택자 스캔을 건너뛰도록 최적화했습니다.

## 호환성 및 검증
- **지원 환경**: Windows / macOS / Linux, Node.js `>= 20.0.0`, Extenra `>= 3.9.3`
- **릴리즈 산출물**: `antigravity-statusbar-v3.10.2.tar.gz`, `SHA256SUMS.txt`
- **전체 변경 비교**: https://github.com/jaeseongs95/antigravity-statusbar/compare/v3.10.1...v3.10.2

---

# v3.10.1 (2026-12-02)

`antigravity-statusbar` `v3.10.1` aligns host compatibility, Remote Web bridge lifecycle handling, and filesystem confinement with **Extenra `v3.9.2`** (`minHostVersion: "3.9.2"`).

## Highlights
- **Extenra `v3.9.2` Compatibility & Remote Web Port Resolution**: Raised `compatibility.minHostVersion` to `"3.9.2"` so both Desktop and Remote Web surfaces run against Extenra's complete host loopback port delegation layer and frozen Isolated-World port descriptors.
- **Disposed Remote Host Bridge Fail-Closed Handling**: Handled Remote Host Bridge disposal cleanly during bootstrap port resolution and active polling so disconnected Remote Web sessions transition immediately to offline guidance without falling back to stale loopback origins.
- **Aligned Path & Identifier Confinement**: Tightened platform path normalization, reserved device name filtering, directory traversal depth limits, private runtime directory permissions (`0700`), and port lease identifier validation to match Extenra `v3.9.2`.

## Upgrading & Compatibility
- **Minimum Host Version**: Requires **Extenra `>= 3.9.2`** (upgraded from `3.9.0`). Upgrade Extenra Desktop (`node ./bin/addon-host.js --upgrade`), restart Antigravity, and rebuild Remote Web bundles (`node ./bin/addon-host.js --build-remote --out-dir ./dist/remote`) before installing or updating `antigravity-statusbar` `v3.10.1`.
- **Trust Re-Approval**: Because the static renderer bundle changed in `v3.10.1`, approve trust (`extenra trust approve antigravity-statusbar` or from Desktop Settings → Addon Manager) and restart Antigravity.

## What's Changed

### Security
- Strengthened cross-platform local path validation, reserved device segment checks, ancestor hop limits, and private directory permissions (`0700`) for runtime bridge and port lease operations.
- Aligned port lease plugin and target identifier checks with Extenra `v3.9.2` policy constraints.

### Changed
- Raised `compatibility.minHostVersion` to `"3.9.2"` across the manifest, CI pipeline, SDK parity suite, and bilingual documentation.

### Fixed
- Handled Remote Host Bridge disposal responses during both initial host port discovery and live polling so Remote Web transitions cleanly to the offline bridge state without issuing fallback requests to stale loopback origins.

## Compatibility & Verification
- **Supported Environments**: Windows / macOS / Linux, Node.js `>= 20.0.0`, Extenra `>= 3.9.2`
- **Release Assets**: `antigravity-statusbar-v3.10.1.tar.gz`, `SHA256SUMS.txt`
- **Full Changelog**: https://github.com/jaeseongs95/antigravity-statusbar/compare/v3.10.0...v3.10.1

---

# v3.10.1 (2026-12-02)

`antigravity-statusbar` `v3.10.1`은 **Extenra `v3.9.2`**(`minHostVersion: "3.9.2"`)에 맞춰 호스트 호환성, 원격 웹(Remote Web) 브리지 종료 처리 및 파일시스템 경로 격리를 강화한 패치 릴리즈입니다.

## 핵심 변경사항
- **Extenra `v3.9.2` 호환성 및 원격 웹 포트 조회 정합화**: `compatibility.minHostVersion`을 `"3.9.2"`로 상향해 데스크톱과 원격 웹 모두 Extenra의 완성된 루프백 포트 위임 계층 및 동결(frozen) 포트 디스크립터 위에서 동작하도록 맞췄습니다.
- **원격 웹 호스트 브리지 종료 시 안전 차단(Fail-Closed)**: 부트스트랩 포트 조회 및 활성 폴링 중 원격 호스트 브리지 종료 응답을 수신하면 이전 루프백 오리진으로 폴백하지 않고 즉시 오프라인 브리지 안내 상태로 전환합니다.
- **경로·식별자 격리 정책 정렬**: 플랫폼 경로 정규화, 예약 장치명 검사, 상위 디렉터리 탐색 깊이 상한, 비공개 런타임 디렉터리 권한(`0700`) 및 포트 리스 식별자 검증을 Extenra `v3.9.2` 기준으로 강화했습니다.

## 업그레이드 안내 및 호환성
- **최소 호스트 버전**: **Extenra `3.9.2` 이상**이 필요합니다(`3.9.0`에서 상향). 먼저 Extenra 데스크톱을 업그레이드(`node ./bin/addon-host.js --upgrade`)하고 Antigravity 재시작 및 원격 웹 번들 재빌드(`node ./bin/addon-host.js --build-remote --out-dir ./dist/remote`)를 완료한 뒤 `antigravity-statusbar` `v3.10.1`을 설치 또는 업데이트하세요.
- **신뢰 핀 재승인**: `v3.10.1`에서 정적 렌더러 번들이 갱신되므로 업그레이드 후 신뢰 승인(`extenra trust approve antigravity-statusbar` 또는 데스크톱 설정 → 애드온 관리)을 실행하고 Antigravity를 재시작하세요.

## 상세 변경 내역

### 보안 (Security)
- 런타임 브리지 및 포트 리스 처리 전반의 크로스플랫폼 로컬 경로 검증, 예약 장치명 세그먼트 차단, 상위 경로 깊이 제한 및 비공개 디렉터리 권한(`0700`)을 강화했습니다.
- 포트 리스 플러그인·타깃 식별자 검증 기준을 Extenra `v3.9.2` 정책에 맞춰 정렬했습니다.

### 변경 (Changed)
- 매니페스트, CI 파이프라인, SDK 정합성 테스트 및 영·한 문서 전반의 `compatibility.minHostVersion`을 `"3.9.2"`로 상향했습니다.

### 수정 (Fixed)
- 초기 호스트 포트 조회 및 실시간 폴링 중 원격 호스트 브리지 종료 응답을 받았을 때 이전 루프백 오리진으로 폴백 요청을 보내지 않고 즉시 오프라인 브리지 상태로 전환되도록 수정했습니다.

## 호환성 및 검증
- **지원 환경**: Windows / macOS / Linux, Node.js `>= 20.0.0`, Extenra `>= 3.9.2`
- **릴리즈 산출물**: `antigravity-statusbar-v3.10.1.tar.gz`, `SHA256SUMS.txt`
- **전체 변경 비교**: https://github.com/jaeseongs95/antigravity-statusbar/compare/v3.10.0...v3.10.1

---

# v3.10.0 (2026-12-02)

`antigravity-statusbar` `v3.10.0` adopts **Extenra `v3.9.0`'s Host-Owned Loopback Port Allocation Layer** (`minHostVersion: "3.9.0"`), eliminating hardcoded loopback port collisions across restarts and parallel sessions while strengthening broker lease authentication and runtime lifecycle safety.

## Highlights
- **Host-Owned Dynamic Loopback Port Allocation (Extenra `v3.9.0`)**: Delegated loopback port ownership strictly to the Extenra host. Both Desktop and Remote Web renderers resolve the authoritative loopback origin via `ctx.net.resolvePort('antigravity-sidecar')` and self-heal automatically if the host rotates the port lease.
- **Zero-Downtime Sidecar Lease Binding & Hot-Rebind**: The headless Sidecar reads its host-assigned port lease on startup and watches for lease creation or rotation, atomically re-binding to the host-allocated loopback port and refreshing `settingsBridge` without manual restarts—even when the preferred default port is already occupied.
- **Defense-in-Depth Lease Verification & Race-Safe Shutdown**: Verified host-injected loopback lease credentials in constant time on brokered API requests and guarded runtime bridge teardown so an exiting previous Sidecar instance never overwrites a live Sidecar's active connection state.

## Upgrading & Compatibility
- **Minimum Host Version**: Requires **Extenra `>= 3.9.0`** (upgraded from `3.8.3`). Upgrade Extenra Desktop first (`node ./bin/addon-host.js --upgrade`), then install or update `antigravity-statusbar` `v3.10.0`.
- **Trust Re-Approval**: Because the static renderer bundle changed in `v3.10.0`, approve trust (`extenra trust approve antigravity-statusbar` or from Desktop Settings → Addon Manager) and restart Antigravity.

## What's Changed

### Security
- Enforced strict local path and symlink confinement when reading host-owned port lease files.
- Added constant-time verification of host-injected loopback lease credentials on brokered local API requests.

### Added
- Added Extenra `v3.9.0` port allocation API support (`ctx.net.resolvePort`, `allocatePort`, `releasePort`, `listPorts`) in the renderer host adapter and automatic host-origin resolution across Desktop and Remote Web.
- Added host-owned port lease discovery and automatic hot-rebind support in the local headless Sidecar, with configurable lease sync interval (`STATUSBAR_LEASE_SYNC_INTERVAL_MS`).

### Changed
- Raised `compatibility.minHostVersion` to `"3.9.0"` across the manifest, CI pipeline, SDK parity tests, and bilingual documentation.
- Tightened deterministic static renderer compaction while keeping the credential-free bundle well within the size budget.

### Fixed
- Fixed reconnection stalls when the preferred loopback port is already held by another process by binding and routing strictly through the host-allocated port lease.
- Prevented an exiting older Sidecar instance from resetting an active newer Sidecar's runtime bridge state back to `standby`.
- Fixed non-conversation screens (Home, Project List, and new-conversation composers on Desktop and Remote Web) from displaying an unrelated session's context, cache, or `/compact` button; session-scoped metrics now appear only inside an active conversation while global quota and toolbar controls remain visible.

## Compatibility & Verification
- **Supported Environments**: Windows / macOS / Linux, Node.js `>= 20.0.0`, Extenra `>= 3.9.0`
- **Release Assets**: `antigravity-statusbar-v3.10.0.tar.gz`, `SHA256SUMS.txt`
- **Full Changelog**: https://github.com/jaeseongs95/antigravity-statusbar/compare/v3.9.0...v3.10.0

---

# v3.10.0 (2026-12-02)

`antigravity-statusbar` `v3.10.0`은 **Extenra `v3.9.0`의 호스트 소유 동적 루프백 포트 할당 계층**(`minHostVersion: "3.9.0"`)을 전면 적용해 재시작·중복 프로세스 환경의 고정 포트 충돌을 근본적으로 해소하고, 브로커 리스 인증과 런타임 종료 안전성을 강화한 릴리즈입니다.

## 핵심 변경사항
- **호스트 소유 동적 루프백 포트 할당 적용 (Extenra `v3.9.0`)**: 루프백 포트 할당 권한을 Extenra 호스트에 완전히 위임했습니다. 데스크톱과 원격 웹 렌더러 모두 `ctx.net.resolvePort('antigravity-sidecar')`로 호스트 할당 오리진을 조회하며 호스트가 포트 리스를 회전해도 자동으로 복구합니다.
- **Sidecar 무중단 리스 바인딩 및 핫 리바인드**: 헤드리스 Sidecar가 기동 시 호스트 할당 포트 리스를 읽어 바인딩하고, 기동 순서 차이나 리스 회전 시 새 호스트 할당 포트로 원자적 재바인딩 후 `settingsBridge`를 자동 갱신하므로 기본 포트가 점유된 상태에서도 재연결 고착 없이 동작합니다.
- **심층 리스 검증 및 종료 경합 방지**: 호스트 브로커 경유 로컬 API 요청에 대해 호스트 주입 리스 자격증명을 상수 시간으로 검증하고, 종료되는 이전 Sidecar가 실행 중인 새 Sidecar의 런타임 브리지 상태를 `standby`로 덮어쓰지 않도록 보호했습니다.

## 업그레이드 안내 및 호환성
- **최소 호스트 버전**: **Extenra `3.9.0` 이상**이 필요합니다(`3.8.3`에서 상향). 먼저 Extenra 데스크톱을 업그레이드(`node ./bin/addon-host.js --upgrade`)한 뒤 `antigravity-statusbar` `v3.10.0`을 설치 또는 업데이트하세요.
- **신뢰 핀 재승인**: `v3.10.0`에서 정적 렌더러 번들이 갱신되므로 업그레이드 후 신뢰 승인(`extenra trust approve antigravity-statusbar` 또는 데스크톱 설정 → 애드온 관리)을 실행하고 Antigravity를 재시작하세요.

## 상세 변경 내역

### 보안 (Security)
- 호스트 소유 포트 리스 파일 조회 시 엄격한 로컬 경로 및 심볼릭링크 격리 검증을 적용했습니다.
- 호스트 브로커 경유 로컬 API 요청에서 호스트가 주입한 루프백 리스 자격증명의 상수 시간 검증을 추가했습니다.

### 추가 (Added)
- 렌더러 호스트 어댑터에 Extenra `v3.9.0` 포트 할당 API(`ctx.net.resolvePort`, `allocatePort`, `releasePort`, `listPorts`)를 연동하고 데스크톱·원격 웹 양쪽에서 호스트 할당 오리진을 자동 조회하도록 추가했습니다.
- 로컬 헤드리스 Sidecar에 호스트 소유 포트 리스 탐색 및 자동 핫 리바인드 기능과 리스 감시 주기 설정(`STATUSBAR_LEASE_SYNC_INTERVAL_MS`)을 추가했습니다.

### 변경 (Changed)
- 매니페스트, CI 파이프라인, SDK 정합성 테스트 및 영·한 문서 전반의 `compatibility.minHostVersion`을 `"3.9.0"`으로 상향했습니다.
- 자격증명이 없는 결정론적 정적 렌더러 번들 압축을 개선해 크기 예산 내 충분한 여유를 확보했습니다.

### 수정 (Fixed)
- 기본 루프백 포트가 다른 프로세스에 점유된 경우 발생하던 재연결 고착 현상을 호스트 할당 포트 리스 기반 바인딩·라우팅으로 해결했습니다.
- 종료되는 이전 Sidecar 인스턴스가 실행 중인 새 Sidecar의 런타임 브리지 상태를 `standby`로 초기화하지 않도록 수정했습니다.
- 대화가 열리지 않은 화면(데스크톱·원격 웹의 홈·프로젝트 목록·새 대화 입력창)에서 무관한 배경 세션의 컨텍스트·캐시·`compact` 버튼이 표시되던 문제를 수정했습니다. 이제 세션 지표는 활성 대화 내부에서만 표시되며, 전역 한도와 도구 버튼은 그대로 유지됩니다.

## 호환성 및 검증
- **지원 환경**: Windows / macOS / Linux, Node.js `>= 20.0.0`, Extenra `>= 3.9.0`
- **릴리즈 산출물**: `antigravity-statusbar-v3.10.0.tar.gz`, `SHA256SUMS.txt`
- **전체 변경 비교**: https://github.com/jaeseongs95/antigravity-statusbar/compare/v3.9.0...v3.10.0

---

# v3.9.0 (2026-12-02)

`antigravity-statusbar` `v3.9.0` upgrades host compatibility and runtime UX to align with **Extenra `v3.8.3`** (`minHostVersion: "3.8.3"`), adds host-approved update guidance for trusted addons, refines overlay safe-area and scrollbar styling, and strengthens cross-platform path validation during builds, installation, and release packaging.

## Highlights
- **Extenra `v3.8.3` Compatibility & Trusted Update UX**: Updated `compatibility.minHostVersion` to `"3.8.3"`, aligned CI and parity verification with Extenra `v3.8.3`, and replaced self-apply error banners with clear host-approval guidance (**Desktop Settings → Addon Manager**) plus localized handling for rate-limited and user-gesture update responses.
- **Remote Web & Mobile Overlay Alignment**: Updated disconnected Remote Host Bridge guidance to match Extenra's localized **Addon Manager / Host Bridge** drawer navigation, preserved mobile bottom safe-area inset padding (`env(safe-area-inset-bottom)`), propagated `--ag-overlay-max-height`, and extended thin dark/light scrollbar styling to modal and popover bodies.
- **Cross-Platform Path & Packaging Hardening**: Tightened local path validation, temporary staging directory checks, and case-insensitive archive entry uniqueness verification across build, installer, and release packager workflows.

## Upgrading & Compatibility
- **Minimum Host Version**: Requires **Extenra `>= 3.8.3`** (upgraded from `3.7.0`). Upgrade Extenra Desktop first (`node ./bin/addon-host.js --upgrade`), then install or update `antigravity-statusbar` `v3.9.0`.
- **Trust Re-Approval**: Because the static renderer bundle changed in `v3.9.0`, approve trust (`extenra trust approve antigravity-statusbar` or from Desktop Settings → Addon Manager) and restart Antigravity.

## What's Changed

### Security
- Strengthened cross-platform local path verification to reject unsafe stream/device path forms before filesystem reads or writes.
- Hardened installer staging directory resolution to validate temporary paths prior to filesystem inspection.
- Enforced case-insensitive duplicate archive entry detection during deterministic release packaging.

### Added
- Added host-approval update states and localized guidance in the Updates card for trusted addon updates under Extenra `>= 3.8.2`, along with clear localized messages for rate-limited and direct-click update constraints.

### Changed
- Raised `compatibility.minHostVersion` to `"3.8.3"` across the manifest, CI pipeline, parity test suite, and bilingual documentation.
- Updated Remote Host Bridge disconnected instructions to reference Extenra's localized **Addon Manager** and **Host Bridge** tabs.
- Preserved `env(safe-area-inset-bottom)` padding and `--ag-overlay-max-height` clamping on overlay shells while applying consistent thin dark/light scrollbars to overlay bodies.

## Compatibility & Verification
- **Supported Environments**: Windows / macOS / Linux, Node.js `>= 20.0.0`, Extenra `>= 3.8.3`
- **Release Assets**: `antigravity-statusbar-v3.9.0.tar.gz`, `SHA256SUMS.txt`
- **Full Changelog**: https://github.com/jaeseongs95/antigravity-statusbar/compare/v3.8.3...v3.9.0

---

# v3.9.0 (2026-12-02)

`antigravity-statusbar` `v3.9.0`은 **Extenra `v3.8.3`** 기준(`minHostVersion: "3.8.3"`)에 맞춰 호스트 호환성과 런타임 UX를 업그레이드하고, 신뢰 애드온의 호스트 승인 업데이트 안내와 모바일·오버레이 스타일을 개선하며, 빌드·설치·패키징 경로 검증을 한층 강화한 릴리즈입니다.

## 핵심 변경사항
- **Extenra `v3.8.3` 호환성 정렬 및 신뢰 애드온 업데이트 UX 개선**: `compatibility.minHostVersion`을 `"3.8.3"`으로 갱신하고 CI·정합성 검증을 Extenra `v3.8.3` 기준으로 맞췄으며, 신뢰 애드온 업데이트 시 오류 배너 대신 **데스크톱 설정 → 애드온 관리** 승인 안내와 요청 제한·직접 클릭 안내를 한국어·영어로 명확히 표시합니다.
- **원격 웹 및 모바일 오버레이 UX 정합화**: Extenra의 한글화된 **애드온 관리 / 호스트 브리지** UI에 맞춰 원격 브리지 미연결 안내 문구를 갱신하고, 모바일 하단 안전 영역 여백(`env(safe-area-inset-bottom)`), `--ag-overlay-max-height` 제한 및 모달·팝오버 본문 슬림 다크/라이트 스크롤바를 적용했습니다.
- **크로스플랫폼 경로·패키징 보안 강화**: 빌드·설치·릴리즈 패키징 과정에서 로컬 경로 검증, 임시 작업 디렉터리 사전 검증 및 대소문자 비구분 아카이브 항목 중복 검사를 강화했습니다.

## 업그레이드 안내 및 호환성
- **최소 호스트 버전 변경**: **Extenra `3.8.3` 이상**이 필요합니다(`3.7.0`에서 상향). 먼저 Extenra 데스크톱을 업그레이드(`node ./bin/addon-host.js --upgrade`)한 뒤 `antigravity-statusbar` `v3.9.0`을 설치 또는 업데이트하세요.
- **신뢰 재승인 필요**: `v3.9.0`에서 정적 렌더러 번들이 변경되었으므로 업그레이드 후 신뢰 승인(`extenra trust approve antigravity-statusbar` 또는 데스크톱 설정 → 애드온 관리)을 완료하고 Antigravity를 재시작해 주세요.

## 변경 상세

### 보안 강화
- 파일시스템 읽기·쓰기 전 비정상 스트림·장치 경로 형식을 차단하도록 크로스플랫폼 로컬 경로 검증을 강화했습니다.
- 플러그인 설치기의 임시 작업 디렉터리 해석 단계에서 파일시스템 조회 전에 경로 안전성을 검증하도록 보강했습니다.
- 결정론적 릴리즈 패키징 시 대소문자를 구분하지 않는 중복 아카이브 항목 검사를 적용했습니다.

### 신규 기능
- Extenra `3.8.2` 이상의 신뢰 애드온 호스트 승인 업데이트 정책에 맞춘 상태 배지·안내 문구와 요청 제한·직접 클릭 안내 메시지를 추가했습니다.

### 개선 및 변경
- 매니페스트, CI 파이프라인, 통합 검증 테스트 및 영·한 문서 전반의 최소 호스트 버전을 Extenra `3.8.3` 기준으로 통일했습니다.
- 원격 호스트 브리지 미연결 안내 문구를 Extenra의 **애드온 관리 / 호스트 브리지** 명칭에 맞게 갱신했습니다.
- 오버레이 셸의 `--ag-overlay-max-height` 및 본문 하단 안전 영역 여백(`env(safe-area-inset-bottom)`)을 유지하고, 다크·라이트 테마에 맞는 슬림 스크롤바를 모달·팝오버 본문까지 확대 적용했습니다.

## 호환성 및 배포 정보
- **지원 환경**: Windows / macOS / Linux, Node.js `>= 20.0.0`, Extenra `>= 3.8.3`
- **릴리즈 산출물**: `antigravity-statusbar-v3.9.0.tar.gz`, `SHA256SUMS.txt`
- **전체 변경 비교**: https://github.com/jaeseongs95/antigravity-statusbar/compare/v3.8.3...v3.9.0

---

# v3.8.3 (2026-12-01)

`antigravity-statusbar` `v3.8.3` is a UI polish, security hardening, and documentation patch release that improves the inline Desktop Settings pane across dark and light themes, hardens build/install/release path validation, and aligns configuration documentation.

## Highlights
- **Dark/Light Inline Settings Scrollbar**: Enforced theme-aware `color-scheme` and thin scrollbar styling on the inline Settings canvas so dark mode no longer shows a bright system light-mode scrollbar.
- **Symmetric Full-Width Layout & Scroll Padding**: Expanded the Settings canvas cleanly within the inline Settings pane and fixed flexbox bottom-padding collapse so the bottom Updates card retains comfortable breathing room when scrolled.
- **Localized Inline Settings Heading**: Added a dedicated localized page heading (`Statusbar` / `상태바`) when mounted inline inside Antigravity Settings while keeping standalone modals free of duplicate titles.
- **Build, Install & Packaging Path Hardening**: Enforced ancestor-chain symlink/junction confinement during static renderer builds and plugin installation, plus stricter release asset filename validation and collision checks.
- **Documentation Consistency**: Aligned configuration reference defaults and builder metadata with current runtime behavior and Extenra `>= 3.7.0`.

## Upgrading
- **Drop-in Patch Upgrade**: Compatible with `v3.8.x` and Extenra `>= 3.7.0`. No configuration migration is required.
- **Trust Re-Approval**: Because the renderer bundle changed in `v3.8.3`, run `extenra trust approve antigravity-statusbar` after upgrading and restart Antigravity.

## What's Changed

### Security
- Enforced full ancestor-chain and leaf symbolic link / directory junction validation when building the static renderer bundle and installing the plugin, preventing writes outside the intended destination.
- Rejected Windows trailing-dot asset filenames and archive/checksum filename collisions during release packaging.

### Fixed
- Fixed bright light-mode default scrollbar rendering in the dark inline Settings pane by setting theme-aware `color-scheme` and thin scrollbar styles for dark and light modes.
- Fixed asymmetric right-side whitespace in the inline Settings canvas and removed extra default paragraph margin on update metadata text.
- Fixed flexbox bottom-padding collapse in the inline Settings scroll container so the bottom card is no longer flush-clipped when scrolled to the end.
- Added a localized page heading in inline Settings mode so the active tab is clearly identified.

### Changed
- Updated the configuration reference (`autoCompact` default value) and renderer builder host-version notes to match current runtime defaults and Extenra `>= 3.7.0`.

## Compatibility & Full Changelog
- **Supported Environments**: Windows / macOS / Linux, Node.js `>= 20.0.0`, Extenra `>= 3.7.0`
- **Release Assets**: `antigravity-statusbar-v3.8.3.tar.gz`, `SHA256SUMS.txt`
- **Full Changelog**: https://github.com/jaeseongs95/antigravity-statusbar/compare/v3.8.2...v3.8.3

---

# v3.8.3 (2026-12-01)

`antigravity-statusbar` `v3.8.3`은 데스크톱 인라인 설정 화면의 다크·라이트 테마 UI를 개선하고, 빌드·설치·패키징 경로 보안을 강화하며, 설정 레퍼런스 문서를 최신 동작과 정렬한 패치 릴리즈입니다.

## 핵심 변경사항
- **다크·라이트 테마 대응 인라인 설정 스크롤바**: 인라인 설정 캔버스에 테마별 `color-scheme`과 슬림 스크롤바 스타일을 적용해 다크 모드에서 밝은 시스템 기본 스크롤바가 노출되던 문제를 해결했습니다.
- **대칭형 너비 배치 및 하단 스크롤 여백 보정**: 인라인 설정 패널 안에서 카드가 좌우 대칭으로 정렬되도록 너비를 조정하고, 플렉스 컨테이너 하단 여백이 무너지던 문제를 수정해 최하단 업데이트 카드가 잘리지 않고 여유 있게 표시되도록 개선했습니다.
- **인라인 설정 전용 페이지 제목 추가**: Antigravity 설정 내부 인라인 탭으로 열릴 때 현재 언어에 맞는 `상태바` / `Statusbar` 제목을 표시하며, 독립 모달에서는 제목이 중복되지 않도록 유지했습니다.
- **빌드·설치·패키징 경로 보안 강화**: 정적 렌더러 빌드 및 플러그인 설치 전반에 상위·말단 심볼릭 링크/정션 검증을 적용하고, 릴리즈 패키징의 파일명 검증과 아카이브/체크섬 충돌 차단을 보강했습니다.
- **문서 정합성 개선**: 설정 레퍼런스의 기본값 표기와 빌드 스크립트 호스트 요구 버전 안내를 현재 런타임 동작 및 Extenra `>= 3.7.0` 기준으로 정렬했습니다.

## 업그레이드 안내
- **호환 패치 업그레이드**: `v3.8.x` 및 Extenra `>= 3.7.0`과 호환되며 별도의 설정 마이그레이션이 필요하지 않습니다.
- **신뢰 재승인 필요**: `v3.8.3`에서 렌더러 번들이 변경되었으므로 업그레이드 후 `extenra trust approve antigravity-statusbar`를 실행하고 Antigravity를 재시작해 주세요.

## 상세 변경 내역

### 보안
- 정적 렌더러 번들 빌드 및 플러그인 설치 과정에서 상위 디렉터리 전체와 대상 경로의 심볼릭 링크·디렉터리 정션 검증을 강제해 의도된 대상 경로 외부로 쓰기가 발생하지 않도록 보강했습니다.
- 릴리즈 패키징 시 Windows 후행 점(`.`) 에셋 파일명과 아카이브·체크섬 파일명 충돌을 차단했습니다.

### 버그 수정
- 다크 모드 인라인 설정 화면에서 밝은 라이트 모드 기본 스크롤바가 렌더링되던 문제를 테마 연동 `color-scheme` 및 슬림 스크롤바 스타일로 수정했습니다.
- 인라인 설정 카드 우측에 생기던 불균형한 빈 여백과 업데이트 메타데이터 문단의 불필요한 기본 상하 여백을 제거했습니다.
- 인라인 설정 스크롤 컨테이너의 플렉스 하단 패딩 축소로 인해 최하단 카드가 바닥에 붙어 잘리던 문제를 수정했습니다.
- 인라인 설정 모드에서 현재 탭을 명확히 식별할 수 있도록 다국어 페이지 제목을 추가했습니다.

### 변경
- 설정 레퍼런스 문서(`autoCompact` 기본값)와 렌더러 빌드 스크립트의 호스트 버전 안내를 현재 런타임 기본값 및 Extenra `>= 3.7.0`에 맞게 갱신했습니다.

## 호환성 및 전체 변경 이력
- **지원 환경**: Windows / macOS / Linux, Node.js `>= 20.0.0`, Extenra `>= 3.7.0`
- **릴리즈 산출물**: `antigravity-statusbar-v3.8.3.tar.gz`, `SHA256SUMS.txt`
- **전체 변경 비교**: https://github.com/jaeseongs95/antigravity-statusbar/compare/v3.8.2...v3.8.3

---

# v3.8.2 (2026-12-01)

`antigravity-statusbar` `v3.8.2` is a security, reproducibility, and documentation maintenance patch release that hardens release packaging path validation, guarantees cross-OS deterministic `.tar.gz` archives, and aligns all user-facing documentation with Extenra `>= 3.7.0`.

## Highlights
- **Hardened Release Packaging**: Enforced full ancestor-chain symlink/junction checks, strict archive entry and checksum asset validation, and consistent safe-path verification for both CLI and programmatic packaging runs.
- **Cross-OS Reproducible Archives**: Pinned standard GZIP header timestamp and OS fields so Windows, macOS, and Linux produce byte-for-byte identical release `.tar.gz` archives and `SHA256SUMS.txt` digests.
- **Documentation & Policy Alignment**: Updated README, guides, references, security policy, and skill documentation to match Extenra `>= 3.7.0`, built-in updates, and current release packaging workflows.

## Upgrading
- **Drop-in Patch Upgrade**: Compatible with `v3.8.x` and Extenra `>= 3.7.0`. No configuration migration is required.
- **Trust Re-Approval**: Because packaged addon files changed in `v3.8.2`, run `extenra trust approve antigravity-statusbar` after upgrading and restart Antigravity.

## What's Changed

### Security
- Enforced ancestor-chain symbolic link and directory junction verification and strict destination containment throughout release archive packaging.
- Applied strict allowlist validation to release manifest entry and checksum asset filenames and verified manifest files before reading.

### Fixed
- Fixed platform-dependent GZIP header metadata during release packaging so release archives are reproducible across Windows, macOS, and Linux.

### Changed
- Aligned README, guides, CLI/configuration/architecture references, security policy, and skill documentation with Extenra `>= 3.7.0` requirements and `v3.8.x` capabilities.

## Compatibility & Full Changelog
- **Supported Environments**: Windows / macOS / Linux, Node.js `>= 20.0.0`, Extenra `>= 3.7.0`
- **Release Assets**: `antigravity-statusbar-v3.8.2.tar.gz`, `SHA256SUMS.txt`
- **Full Changelog**: https://github.com/jaeseongs95/antigravity-statusbar/compare/v3.8.1...v3.8.2

---

# v3.8.2 (2026-12-01)

`antigravity-statusbar` `v3.8.2`는 릴리즈 패키징 경로 검증을 강화하고 크로스 OS 결정론적 `.tar.gz` 아카이브 생성을 보장하며, 모든 사용자 문서를 Extenra `>= 3.7.0` 기준으로 정합화한 보안·재현성·문서 유지보수 패치 릴리즈입니다.

## 핵심 변경사항
- **릴리즈 패키징 보안 강화**: CLI 및 프로그래밍 호출 전반에 상위 디렉터리 전체 심볼릭 링크·정션 검증, 엄격한 아카이브 엔트리·체크섬 파일명 검증 및 안전 경로 검증을 일관되게 적용했습니다.
- **크로스 OS 재현 가능 아카이브**: GZIP 헤더의 표준 타임스탬프 및 OS 필드를 고정하여 Windows·macOS·Linux 환경에서 바이트 단위로 동일한 `.tar.gz` 아카이브와 `SHA256SUMS.txt` 해시를 생성합니다.
- **문서 및 보안 정책 정합화**: README, 가이드, 레퍼런스, 보안 정책 및 스킬 문서를 Extenra `>= 3.7.0` 최소 요구사항, 내장 업데이트 및 릴리즈 패키징 워크플로에 맞게 최신화했습니다.

## 업그레이드 안내
- **호환 패치 업그레이드**: `v3.8.x` 및 Extenra `>= 3.7.0`과 호환되며 별도의 설정 마이그레이션이 필요하지 않습니다.
- **신뢰 재승인 필요**: `v3.8.2`에서 패키징된 애드온 파일이 변경되었으므로 업그레이드 후 `extenra trust approve antigravity-statusbar`를 실행하고 Antigravity를 재시작해 주세요.

## 상세 변경 내역

### 보안
- 릴리즈 아카이브 패키징 전반에 상위 디렉터리 체인 심볼릭 링크·정션 검증과 엄격한 출력 경로 격리를 적용했습니다.
- 릴리즈 매니페스트의 엔트리 경로 및 체크섬 파일명에 엄격한 허용 목록 검증을 적용하고 매니페스트 읽기 전 파일 안전성을 검증하도록 보강했습니다.

### 버그 수정
- 릴리즈 패키징 시 운영체제에 따라 달라지던 GZIP 헤더 메타데이터를 고정해 Windows·macOS·Linux 간 동일한 체크섬을 생성하도록 수정했습니다.

### 변경사항
- README, 가이드, CLI·설정·아키텍처 레퍼런스, 보안 정책 및 스킬 문서를 Extenra `>= 3.7.0` 요구사항과 `v3.8.x` 기능에 맞게 일괄 갱신했습니다.

## 호환성 및 전체 변경 이력
- **지원 환경**: Windows / macOS / Linux, Node.js `>= 20.0.0`, Extenra `>= 3.7.0`
- **릴리즈 산출물**: `antigravity-statusbar-v3.8.2.tar.gz`, `SHA256SUMS.txt`
- **전체 변경 비교**: https://github.com/jaeseongs95/antigravity-statusbar/compare/v3.8.1...v3.8.2

---

# v3.8.1 (2026-12-01)

`antigravity-statusbar` `v3.8.1` is a security and maintenance patch release that strengthens filesystem path containment across runtime publishing, local settings storage, and CLI tooling, and standardizes historical release documentation.

## Highlights
- **Stronger Filesystem Confinement**: Enforced full ancestor-chain symlink and junction verification before creating or writing runtime and settings directories.
- **Consistent Cross-Platform Path Validation**: Applied strict path validation across local storage configuration and build/install/CLI tools to reject unsafe network, device, or malformed Windows path inputs.
- **Release Documentation Standardization**: Standardized historical release notes in bilingual English/Korean Keep a Changelog format and synchronized repository notes with published releases.

## Upgrading
- **Drop-in Patch Upgrade**: Compatible with `v3.8.0` and Extenra `>= 3.7.0`. No configuration migration is required.
- **Trust Re-Approval**: Because packaged addon files changed in `v3.8.1`, run `extenra trust approve antigravity-statusbar` after upgrading and restart Antigravity.

## What's Changed

### Security
- Hardened directory confinement checks to inspect the entire existing parent directory chain for symbolic links or directory junctions prior to directory creation or writes.
- Extended unsafe path input validation consistently across local settings storage and CLI path arguments/environment variables.

### Changed
- Standardized historical release documentation in bilingual English/Korean format and aligned repository notes with GitHub Releases.

## Compatibility & Full Changelog
- **Supported Environments**: Windows / macOS / Linux, Node.js `>= 20.0.0`, Extenra `>= 3.7.0`
- **Release Assets**: `antigravity-statusbar-v3.8.1.tar.gz`, `SHA256SUMS.txt`
- **Full Changelog**: https://github.com/jaeseongs95/antigravity-statusbar/compare/v3.8.0...v3.8.1

---

# v3.8.1 (2026-12-01)

`antigravity-statusbar` `v3.8.1`은 런타임 게시, 로컬 설정 저장소 및 CLI 도구 전반의 파일시스템 경로 격리를 강화하고 과거 릴리즈 문서를 표준화한 보안·유지보수 패치 릴리즈입니다.

## 핵심 변경사항
- **파일시스템 경로 격리 강화**: 런타임 및 설정 디렉터리를 생성·기록하기 전에 상위 디렉터리 전체 체인의 심볼릭 링크 및 정션 여부를 검증하도록 보강했습니다.
- **크로스플랫폼 경로 검증 일관화**: 로컬 설정 저장소와 빌드·설치·CLI 도구 전반에 엄격한 경로 입력 검증을 일관되게 적용해 안전하지 않은 네트워크·디바이스·비정상 Windows 경로 입력을 차단합니다.
- **릴리즈 문서 표준화**: 과거 릴리즈 노트를 영문/한글 Keep a Changelog 표준 형식으로 정비하고 저장소 문서와 공개 릴리즈 간 일치를 확보했습니다.

## 업그레이드 안내
- **호환 패치 업그레이드**: `v3.8.0` 및 Extenra `>= 3.7.0`과 호환되며 별도의 설정 마이그레이션이 필요하지 않습니다.
- **신뢰 재승인 필요**: `v3.8.1`에서 패키징된 애드온 파일이 변경되었으므로 업그레이드 후 `extenra trust approve antigravity-statusbar`를 실행하고 Antigravity를 재시작해 주세요.

## 상세 변경 내역

### 보안
- 디렉터리 생성 및 파일 기록 전 기존 상위 디렉터리 체인 전체에 대해 심볼릭 링크·정션 여부를 검사하도록 경로 격리 검증을 강화했습니다.
- 로컬 설정 저장소와 CLI 경로 인자·환경 변수 전반에 안전하지 않은 경로 입력 검증을 일관 적용했습니다.

### 변경됨
- 과거 릴리즈 문서를 영문/한글 이중언어 표준 형식으로 정비하고 저장소 릴리즈 노트와 GitHub Releases 내용을 동기화했습니다.

## 호환성 및 전체 변경 이력
- **지원 환경**: Windows / macOS / Linux, Node.js `>= 20.0.0`, Extenra `>= 3.7.0`
- **릴리즈 에셋**: `antigravity-statusbar-v3.8.1.tar.gz`, `SHA256SUMS.txt`
- **전체 변경 이력**: https://github.com/jaeseongs95/antigravity-statusbar/compare/v3.8.0...v3.8.1

---

# v3.8.0 (2026-12-01)

`antigravity-statusbar` `v3.8.0` integrates Extenra `v3.7.0` self-update support (`AddonManifest.v3.update` and `ctx.updates`) into the statusbar settings UI and introduces deterministic `.tar.gz` + `SHA256SUMS.txt` release archive packaging for strict trusted-source verification.

## Highlights
- **In-UI Self-Update Support (`ctx.updates`)**: Added an `Updates` card in both the quick popover `Settings` tab and the unified Settings canvas displaying the current version, live update status (`onStatusChange`), manual `Check for Updates`, one-click `Update`, release notes link (`openExternal`), and clear trust-approval / restart guidance on Desktop.
- **Remote Web & Legacy Host Safety**: Gracefully detects Remote Web (`supported: false` / `ERR_UPDATE_DESKTOP_ONLY`) to show desktop-only status without broken action buttons, and hides the card cleanly on hosts without `ctx.updates`.
- **Deterministic Release Archive & Checksums**: Added `scripts/pack-release.mjs` (`npm run pack:release`) generating reproducible `antigravity-statusbar-vX.Y.Z.tar.gz` bundles (embedding freshly built `runtime/statusbar-renderer.js`) and `SHA256SUMS.txt` compatible with Extenra's strict integrity verifier.
- **Manifest Update Metadata & Command Palette**: Declared `update` metadata (`github: "jaeseongs95/antigravity-statusbar"`, `checksumAsset: "SHA256SUMS.txt"`, `channel: "stable"`) in `addon-manifest.v3.json` and registered the localized `check-updates` Tier-1 command.

## Upgrading & Breaking Changes
- **Minimum Host Version (`3.7.0`)**: `addon-manifest.v3.json` now declares `update` metadata and sets `compatibility.minHostVersion` to `"3.7.0"`. Upgrade Extenra to `v3.7.0` or newer before installing `v3.8.0`.
- **One-time trust re-approval**: Because `addon-manifest.v3.json` and the static renderer bundle changed, run `extenra trust approve antigravity-statusbar` after upgrading to `v3.8.0` and restart Antigravity.

## What's Changed

### Added
- `update` metadata (`github`, `checksumAsset`, `channel`) in `addon-manifest.v3.json` for Extenra `v3.7.0+` trusted-source update resolution.
- `ctx.updates` (`getStatus`, `check`, `requestUpdate`, `onStatusChange`) and `ctx.env.openExternal` forwarding in the AddonContextV3 host adapter and segregated ports.
- `Updates` card in the quick popover `Settings` tab and unified Settings canvas with full state coverage (up to date, update available, checking/updating busy guards, trust-approval/restart required, desktop-only on Remote Web, and explicit error reporting).
- Localized `check-updates` Tier-1 command palette action.
- Zero-dependency deterministic `.tar.gz` + `SHA256SUMS.txt` packager (`scripts/pack-release.mjs`, `npm run pack:release`) verified in 2-OS CI alongside `@extenra/sdk` `v3.7.0` parity checks.

### Changed
- Raised `compatibility.minHostVersion` in `addon-manifest.v3.json` from `"3.3.2"` to `"3.7.0"`.
- Improved static renderer bundle JS whitespace compaction to keep the bundled renderer compact while preserving all string, template, and regex literals.

## Compatibility & Full Changelog
- **Supported Environments**: Windows / macOS / Linux, Node.js `>= 20.0.0`, Extenra `>= 3.7.0`
- **Release Assets**: `antigravity-statusbar-v3.8.0.tar.gz`, `SHA256SUMS.txt`
- **Full Changelog**: https://github.com/jaeseongs95/antigravity-statusbar/compare/v3.7.1...v3.8.0

---

# v3.8.0 (2026-12-01)

`antigravity-statusbar` `v3.8.0`은 Extenra `v3.7.0` 자동 업데이트 API(`AddonManifest.v3.update` 및 `ctx.updates`)를 상태바 설정 UI에 연동하고, Extenra의 엄격한 신뢰 자산 무결성 검증을 통과하는 결정론적 `.tar.gz` + `SHA256SUMS.txt` 릴리즈 패키징 파이프라인을 도입했습니다.

## 핵심 변경사항
- **설정 UI 내 업데이트 확인·적용 (`ctx.updates`)**: 퀵 팝오버 `설정` 탭과 통합 설정 캔버스에 `업데이트` 카드를 추가하여 현재 버전, 실시간 업데이트 상태(`onStatusChange`), `업데이트 확인`, 원클릭 `업데이트 적용`, `릴리즈 노트` 바로가기(`openExternal`), 데스크톱 신뢰 승인 및 재시작 안내를 제공합니다.
- **원격 웹 및 하위 호스트 안전 폴백**: 원격 웹(`supported: false` / `ERR_UPDATE_DESKTOP_ONLY`)에서는 `데스크톱 전용` 상태만 안내하고 실행 불가 버튼을 숨기며, `ctx.updates` 미지원 환경에서는 카드를 안전하게 숨깁니다.
- **결정론적 릴리즈 아카이브 및 체크섬 패키징**: 최신 `runtime/statusbar-renderer.js`를 포함한 재현 가능한 `antigravity-statusbar-vX.Y.Z.tar.gz`와 `SHA256SUMS.txt`를 생성하는 `scripts/pack-release.mjs`(`npm run pack:release`)를 추가했습니다.
- **매니페스트 업데이트 메타데이터 및 명령 팔레트**: `addon-manifest.v3.json`에 `update` 메타데이터(`github: "jaeseongs95/antigravity-statusbar"`, `checksumAsset: "SHA256SUMS.txt"`, `channel: "stable"`)를 선언하고 다국어 `check-updates` 명령을 등록했습니다.

## 업그레이드 안내 및 호환성 변경
- **최소 호스트 버전 상향 (`3.7.0`)**: `addon-manifest.v3.json`에 `update` 메타데이터가 추가되어 `compatibility.minHostVersion`이 `"3.7.0"`으로 상향되었습니다. `v3.8.0` 설치 전 Extenra를 `v3.7.0` 이상으로 업그레이드해 주세요.
- **1회 신뢰 재승인 필요**: `addon-manifest.v3.json`과 정적 렌더러 번들이 변경되었으므로 `v3.8.0` 업그레이드 후 `extenra trust approve antigravity-statusbar`를 1회 실행하고 Antigravity를 재시작해 주세요.

## 상세 변경 내역

### 추가됨
- Extenra `v3.7.0+` 신뢰 소스 기반 업데이트 확인을 위해 `addon-manifest.v3.json`에 `update` 메타데이터(`github`, `checksumAsset`, `channel`) 선언.
- AddonContextV3 호스트 어댑터 및 분리 포트에 `ctx.updates`(`getStatus`, `check`, `requestUpdate`, `onStatusChange`)와 `ctx.env.openExternal` 포워딩 추가.
- 퀵 팝오버 `설정` 탭과 통합 설정 캔버스에 `업데이트` 카드 추가(최신 버전, 업데이트 가능, 확인/적용 중 중복 실행 차단, 신뢰 승인·재시작 안내, 원격 웹 데스크톱 전용 가드, 실패 사유 명시).
- 명령 팔레트에 다국어 `check-updates`(`업데이트 확인`) Tier-1 명령 추가.
- 무의존성 결정론적 `.tar.gz` + `SHA256SUMS.txt` 패키저(`scripts/pack-release.mjs`, `npm run pack:release`) 추가 및 `@extenra/sdk` `v3.7.0` 2-OS CI 검증 연동.

### 변경됨
- `addon-manifest.v3.json`의 `compatibility.minHostVersion`을 `"3.3.2"`에서 `"3.7.0"`으로 상향했습니다.
- 정적 렌더러 번들의 안전한 공백 압축을 개선해 문자열·템플릿·정규식 리터럴을 그대로 보존하면서 번들 크기를 최적화했습니다.

## 호환성 및 전체 변경 이력
- **지원 환경**: Windows / macOS / Linux, Node.js `>= 20.0.0`, Extenra `>= 3.7.0`
- **릴리즈 자산**: `antigravity-statusbar-v3.8.0.tar.gz`, `SHA256SUMS.txt`
- **전체 변경 비교**: https://github.com/jaeseongs95/antigravity-statusbar/compare/v3.7.1...v3.8.0

---

# v3.7.1 (2026-12-01)

`antigravity-statusbar` `v3.7.1` fixes post-compaction model name mismatches on both main conversations and subagent views, hardens nested subagent DOM session isolation, and improves per-model context limit and quota matching across model label variants.

## Highlights
- **Accurate Model Name After `/compact`**: Prevents internal compaction summarization calls and non-conversation auxiliary LLM calls from overwriting the active conversation or subagent model name in the statusbar and context popover.
- **Hardened Nested Subagent DOM Isolation**: Stops conversation/subagent boundary traversal so nested subagent views (`*-tab-conversation`) never inherit a parent conversation's session ID and main views never steal a nested subagent's session ID.
- **Resilient Model Label & Quota Matching**: Matches composer-style and host-style model names (e.g., `Gemini 4 Neon High` and `Gemini 4 Neon (High)`) in per-model global context limits, and expands Gemini-family quota group matching to include `hydrogen` and `carbon` variants.
- **Visible Focus Guard**: Prevents hidden composer inputs from stealing slot mounting after tab switches.

## Upgrading & Breaking Changes
- **One-time trust re-approval**: Because `addon-manifest.v3.json` (version) and the static renderer bundle changed, run `extenra trust approve antigravity-statusbar` after installing `v3.7.1`.
- **Compatibility**: Requires Extenra `>= 3.3.2` (`v3.5.0` recommended) and Node.js `>= 20.0.0`.

## What's Changed

### Fixed
- Preferred context-bearing conversation turns over checkpoint summarization calls and auxiliary metadata entries when resolving `modelName`, preventing stale or mismatched models from appearing right after `/compact` in main and subagent views.
- Enforced bidirectional conversation-view boundary isolation in DOM session resolution so nested `*-tab-conversation` subagent views fail closed when unattributed and never cross-contaminate with parent conversation views.
- Generalized subagent view recognition to all `*-tab-conversation` test IDs to match Extenra's `conversation-view` anchor profile.
- Required visibility checks on focused composer boxes during active composer resolution so hidden tab inputs cannot hijack slot mounting.
- Added parenthesis/whitespace-normalized fallback matching for per-model global context limits and included `hydrogen`/`carbon` tokens in Gemini quota group matching.

## Compatibility & Full Changelog
- **Supported Environments**: Windows / macOS / Linux, Node.js `>= 20.0.0`, Extenra `>= 3.3.2` (`v3.5.0` recommended)
- **Full Changelog**: https://github.com/jaeseongs95/antigravity-statusbar/compare/v3.7.0...v3.7.1

---

# v3.7.1 (2026-12-01)

`antigravity-statusbar` `v3.7.1`은 메인 대화와 서브에이전트 뷰 모두에서 `/compact` 직후 모델명이 다르게 표시되던 문제를 수정하고, 중첩 서브에이전트 뷰의 DOM 세션 격리를 강화하며, 모델별 한도 및 쿼터 매칭 정확도를 개선했습니다.

## 핵심 변경사항
- **`/compact` 직후 모델명 불일치 수정**: 내부 컴팩션 요약 호출이나 컨텍스트 윈도우가 없는 보조 LLM 호출이 상태바·팝오버에 표시되는 메인 대화 및 서브에이전트 모델명을 덮어쓰지 않도록 수정했습니다.
- **중첩 서브에이전트 DOM 세션 격리 강화**: 대화·서브에이전트 뷰 경계(`conversation-view`, `*-tab-conversation`)에서 세션 ID 탐색이 양방향으로 격리되어, 중첩 서브에이전트 뷰가 부모 세션 ID를 상속하거나 메인 뷰가 하위 서브에이전트 세션 ID를 잘못 읽어오는 문제를 차단했습니다.
- **모델명 표기 변형 및 쿼터 매칭 개선**: 모델별 전역 한도 조회에서 괄호·공백 차이(예: `Gemini 4 Neon High` ↔ `Gemini 4 Neon (High)`)를 자동 매칭하고, Gemini 계열 쿼터 그룹 매칭에 `hydrogen`·`carbon` 변형을 포함했습니다.
- **숨겨진 탭 포커스 마운트 방지**: 탭 전환 직후 숨겨진 입력창에 포커스가 남아 있더라도 보이는 활성 입력창에 정상 마운트되도록 보강했습니다.

## 업그레이드 안내 및 호환성 변경
- **1회 신뢰 재승인 필요**: `addon-manifest.v3.json`(버전)과 정적 렌더러 번들이 변경되었으므로 `v3.7.1` 설치 후 Extenra에서 `extenra trust approve antigravity-statusbar`를 1회 실행해 주세요.
- **호환성**: Extenra `3.3.2` 이상(`v3.5.0` 권장), Node.js `20.0.0` 이상 필요.

## 상세 변경 내역

### 수정됨
- 텔레메트리 모델명 추출 시 체크포인트 요약 호출 및 컨텍스트 메타데이터가 없는 보조 호출보다 실제 대화 턴의 모델을 우선하도록 개선해 메인·서브에이전트 모두에서 `/compact` 직후 모델명이 어긋나지 않도록 수정했습니다.
- DOM 세션 ID 탐색 시 `conversation-view` 및 모든 `*-tab-conversation` 경계를 존중하도록 보강해, 중첩 서브에이전트 뷰와 부모 대화 뷰 간 세션 ID 교차 오염을 차단했습니다.
- 서브에이전트 탭 인식을 Extenra 호스트 프로파일과 동일하게 모든 `*-tab-conversation` 패턴으로 일반화했습니다.
- 활성 입력창 탐색 시 포커스된 요소가 실제로 화면에 표시 중인지 확인해 숨겨진 탭 입력창으로 슬롯이 이동하지 않도록 수정했습니다.
- 모델별 전역 컨텍스트 한도 조회에 괄호·공백 정규화 폴백을 추가하고, Gemini 쿼터 그룹 매칭에 `hydrogen`·`carbon` 계열을 추가했습니다.

## 호환성 및 전체 변경 이력
- **지원 환경**: Windows / macOS / Linux, Node.js `>= 20.0.0`, Extenra `>= 3.3.2` (`v3.5.0` 권장)
- **전체 변경 비교**: https://github.com/jaeseongs95/antigravity-statusbar/compare/v3.7.0...v3.7.1

---

# v3.7.0 (2026-12-01)

`antigravity-statusbar` `v3.7.0` adopts Extenra `v3.5.0` runtime APIs across Desktop and Remote Web, fixes initial Light Mode detection on startup, and reduces polling, timer, and style overhead with host-managed lifecycle primitives.

## Highlights
- **Light Mode Initial Boot Fix**: Fixed initial theme detection to use `ctx.theme.getMode()` so popovers, modals, and the unified settings canvas render in Light Mode immediately when Antigravity starts in Light Mode.
- **Extenra `v3.5.0` Host Lifecycle & Networking**: Adopted host-managed timers (`setTimeout`/`setInterval`), `createDisposableStore`, `onVisibilityChange` (filtering window `blur` events to prevent unnecessary quota refreshes), live `AbortSignal` forwarding on `ctx.net.fetch`, and `resp.json()` parsing.
- **Typed Remote Bridge, Semantic Anchors & Dynamic Labels**: Adopted `ctx.env.getRemoteBridgeState()` / `onRemoteBridgeChange()`, semantic DOM anchor fallbacks (`active-composer`, `conversation-view`), `ctx.i18n.getLanguage()`, dynamic `getLabel` command palette labels, `visibility: 'host-only'` for `host.statusbar`, and Extenra `v3.5.0` semantic CSS tokens.
- **Reduced DOM & Style Churn**: Skipped redundant `mountSlot()` calls when already mounted cleanly on the active composer and deferred canvas token injection to Extenra `v3.5.0`'s automatic Shadow DOM token sync.

## Upgrading & Breaking Changes
- **One-time trust re-approval**: Because `addon-manifest.v3.json` (version & semantic anchors) and the static renderer bundle changed, run `extenra trust approve antigravity-statusbar` after installing `v3.7.0`.
- **Compatibility**: Requires Extenra `>= 3.3.2` (fully verified on Extenra `v3.5.0` with graceful feature-detection fallbacks) and Node.js `>= 20.0.0`.

## What's Changed

### Added
- Support for Extenra `v3.5.0` `env.hostVersion`, `env.getRemoteBridgeState()`, `env.onRemoteBridgeChange()`, `dom.queryAnchor()`, `dom.listAnchors()`, `i18n.getLanguage()`, `lifecycle.isVisible`, `lifecycle.onVisibilityChange()`, managed timers, and `createDisposableStore()`.
- Semantic DOM anchors (`active-composer`, `conversation-view`) declared in `addon-manifest.v3.json` as resilient fallbacks alongside multi-pane composer detection.
- Dynamic `getLabel` callbacks for all four registered commands (`open-settings`, `open-global-limits`, `refresh-quota`, `compact-now`) and `anchorRect` forwarding alongside `anchorEl` for Shadow DOM popovers.

### Changed
- `host.statusbar` service registration now explicitly declares `visibility: 'host-only'` alongside `allowedCallers: []`.
- Inline statusbar and overlay surface styles now map subtle tint, hover, and alternate surface colors to Extenra `v3.5.0` `--ag-*-subtle`, `--ag-hover-bg`, and `--ag-surface-alt` tokens.
- Sidecar API client forwards `AbortSignal` to `ctx.net.fetch`, treats `aborted` / `ERR_NET_ABORTED` responses as clean cancellations without flipping connection state, and prefers `resp.json()`.
- On Extenra `>= 3.5.0`, relies on host-managed `mountCanvas` live token sync instead of manually prepending and re-injecting token CSS on theme changes.

### Fixed
- Fixed initial Light Mode detection in `bar-controller.mjs` (`ctx.theme.getMode()` instead of non-existent `theme.get()`).
- Prevented redundant `mountSlot()` calls when the active composer slot is already healthy.

## Compatibility & Full Changelog
- **Supported Environments**: Windows / macOS / Linux, Node.js `>= 20.0.0`, Extenra `>= 3.3.2` (`v3.5.0` recommended)
- **Full Changelog**: https://github.com/jaeseongs95/antigravity-statusbar/compare/v3.6.0...v3.7.0

---

# v3.7.0 (2026-12-01)

`antigravity-statusbar` `v3.7.0`은 Desktop과 Remote Web 전반에 Extenra `v3.5.0` 런타임 API를 전면 채택하고, 시작 시 라이트 모드 초기 감지 버그를 수정하며, 호스트 관리 수명주기 API로 타이머·폴링·스타일 오버헤드를 줄였습니다.

## 핵심 변경사항
- **라이트 모드 초기 부팅 버그 수정**: 초기 테마 조회를 `ctx.theme.getMode()`로 수정해 Antigravity를 라이트 모드로 시작할 때 팝오버·모달·통합 설정 화면이 즉시 라이트 테마로 렌더링됩니다.
- **Extenra `v3.5.0` 수명주기 및 네트워크 채택**: 호스트 관리 타이머(`setTimeout`/`setInterval`), `createDisposableStore`, `onVisibilityChange`(창 `blur` 이벤트를 필터링해 불필요한 쿼터 새로고침 방지), `ctx.net.fetch` 실시간 `AbortSignal` 전달 및 `resp.json()` 파싱을 적용했습니다.
- **타입드 리모트 브리지·시맨틱 앵커·동적 명령 라벨**: `ctx.env.getRemoteBridgeState()` / `onRemoteBridgeChange()`, 시맨틱 DOM 앵커 폴백(`active-composer`, `conversation-view`), `ctx.i18n.getLanguage()`, 명령 팔레트 동적 `getLabel`, `host.statusbar`의 `visibility: 'host-only'` 및 Extenra `v3.5.0` 시맨틱 CSS 토큰을 채택했습니다.
- **불필요한 DOM·스타일 재주입 제거**: 활성 입력창에 이미 정상 마운트된 경우 중복 `mountSlot()` 호출을 생략하고, Extenra `v3.5.0` 이상에서는 호스트의 `mountCanvas` 자동 토큰 동기화를 활용합니다.

## 업그레이드 안내 및 호환성 변경
- **1회 신뢰 재승인 필요**: `addon-manifest.v3.json`(버전 및 시맨틱 앵커 권한)과 정적 렌더러 번들이 변경되었으므로 `v3.7.0` 설치 후 Extenra에서 `extenra trust approve antigravity-statusbar`를 1회 실행해 주세요.
- **호환성**: Extenra `3.3.2` 이상(`v3.5.0` 검증 완료, 하위 버전 기능 감지 폴백 유지), Node.js `20.0.0` 이상 필요.

## 상세 변경 내역

### 추가됨
- Extenra `v3.5.0`의 `env.hostVersion`, `env.getRemoteBridgeState()`, `env.onRemoteBridgeChange()`, `dom.queryAnchor()`, `dom.listAnchors()`, `i18n.getLanguage()`, `lifecycle.isVisible`, `lifecycle.onVisibilityChange()`, 호스트 관리 타이머 및 `createDisposableStore()` 지원.
- `addon-manifest.v3.json`에 멀티 패널 감지 폴백용 시맨틱 DOM 앵커(`active-composer`, `conversation-view`) 선언.
- 등록된 4개 명령(`open-settings`, `open-global-limits`, `refresh-quota`, `compact-now`)의 언어 변경 대응 동적 `getLabel` 콜백 및 Shadow DOM 팝오버용 `anchorRect` 전달(`anchorEl` 유지).

### 변경됨
- `host.statusbar` 서비스 등록 시 `allowedCallers: []`와 함께 `visibility: 'host-only'`를 명시합니다.
- 인라인 상태바 및 오버레이 스타일시트의 보조 배경·호버·강조 색상을 Extenra `v3.5.0` `--ag-*-subtle`, `--ag-hover-bg`, `--ag-surface-alt` 토큰과 연동했습니다.
- Sidecar API 클라이언트가 `ctx.net.fetch`에 `AbortSignal`을 전달하고 `aborted` / `ERR_NET_ABORTED` 응답을 연결 끊김으로 오인하지 않도록 처리하며 `resp.json()`을 우선 사용합니다.
- Extenra `v3.5.0` 이상에서는 테마 변경 시 토큰 CSS를 수동 재결합·재주입하지 않고 호스트의 자동 Shadow DOM 토큰 동기화를 사용합니다.

### 수정됨
- `bar-controller.mjs`에서 존재하지 않던 `theme.get()` 호출로 인해 라이트 모드 시작 시 다크 테마로 고정되던 문제를 `ctx.theme.getMode()`로 수정했습니다.
- 활성 입력창 슬롯이 이미 정상 연결된 상태에서 발생하던 중복 `mountSlot()` 호출을 방지했습니다.

## 호환성 및 전체 변경 이력
- **지원 환경**: Windows / macOS / Linux, Node.js `>= 20.0.0`, Extenra `>= 3.3.2` (`v3.5.0` 권장)
- **전체 변경 비교**: https://github.com/jaeseongs95/antigravity-statusbar/compare/v3.6.0...v3.7.0

---

# v3.6.0 (2026-12-01)

`antigravity-statusbar` `v3.6.0` redesigns the statusbar popover and settings UI on Extenra `AddonContextV3` Tier-3 Shadow Canvas surfaces for a cohesive native-obsidian look, unified two-tab quick access, and zero-hop global limit management.

## Highlights
- **Unified 2-Tab Quick Popover (`Context` | `Settings`)**: Clicking either the context gauge or the gear button (`⚙`) now opens a compact anchored popover directly above the statusbar instead of an intrusive center modal, with keyboard-navigable tabs (`ArrowLeft`/`ArrowRight`/`Home`/`End`).
- **Redesigned Context & Limit Controls**: Added a clear hero usage meter with non-redundant limit source badges, compact proportional token breakdown bars, quick-pick preset chips (`Default`, `32K`–`980K` with over-max indicators), and a single-row numeric limit input with Korean IME-safe `Enter` submission.
- **Zero-Hop Unified Settings Canvas**: Opening full Settings (from the popover, Antigravity Settings, Addon Manager, or Command Palette) now displays All-Models Default, Per-Model Limits, Compaction, and Attached Add-ons directly on one cohesive dark/light-aware canvas with no extra subview click.
- **Cleaner Copy & Accessibility**: Replaced raw internal service badges with human-friendly `Auto-linked` status pills, added `tabular-nums` alignment and visible `:focus-visible` outlines on the inline bar, respected `prefers-reduced-motion`, and kept narrow-viewport headers readable.

## Upgrading & Breaking Changes
- **One-time trust re-approval**: Because the static renderer bundle and manifest version changed, run `extenra trust approve antigravity-statusbar` after installing `v3.6.0`.
- **Compatibility**: Requires Extenra `>= 3.3.2` (tested with Extenra `v3.4.0`) and Node.js `>= 20.0.0`.

## What's Changed

### Added
- Dedicated Tier-3 Shadow Canvas view (`surface-views.mjs`) and dark/light theme stylesheet (`surface-styles.mjs`) injected via Extenra's `createStyleElementSafe`.
- Direct 2-tab Quick Popover (`Context` / `Settings`) with quick-pick limit chips, scoped segmented control, and live focus-preserving DOM patching.
- Full Settings Canvas exposing global default and per-model limit editors inline with stable row identity across live telemetry updates.

### Changed
- Clicking the gear button (`⚙`) opens the anchored Quick Popover on the `Settings` tab; clicking `Manage Limits` opens the unified Full Settings Canvas.
- Inline statusbar strip now uses `tabular-nums`, crisp `:focus-visible` focus rings, and expanded-button visual state.
- Delegated statusbar add-ons display `Auto-linked` instead of internal service identifiers.

## Compatibility & Full Changelog
- **Supported Environments**: Windows / macOS / Linux, Node.js `>= 20.0.0`, Extenra `>= 3.3.2`
- **Full Changelog**: https://github.com/jaeseongs95/antigravity-statusbar/compare/v3.5.5...v3.6.0

---

# v3.6.0 (2026-12-01)

`antigravity-statusbar` `v3.6.0`은 상태바 팝오버와 설정 화면을 Extenra `AddonContextV3` Tier-3 Shadow Canvas 기반으로 전면 개편해 Antigravity와 자연스럽게 어울리는 다크·라이트 테마, 2탭 빠른 팝오버, 1단계 전역 한도 관리 경험을 제공합니다.

## 핵심 변경사항
- **통합 2탭 빠른 팝오버 (`컨텍스트` | `설정`)**: 좌측 컨텍스트 게이지나 우측 톱니바퀴(`⚙`)를 누르면 화면 중앙을 가리는 공용 모달 대신 상태바 바로 위에 콤팩트한 전용 팝오버가 열리며, 키보드(`←`/`→`/`Home`/`End`)로 탭을 즉시 전환할 수 있습니다.
- **컨텍스트 상세 및 한도 편집 개편**: 사용량 히어로 미터, 중복을 제거한 한도 출처 배지, 컴팩트한 토큰 구성 바, 원클릭 프리셋 칩(`기본값`, `32K`~`980K` 및 모델 최대 초과 표시), 한글 IME 안전한 `Enter` 제출을 지원하는 한 줄 입력·적용 바를 제공합니다.
- **불필요한 단계를 없앤 통합 설정 캔버스**: 팝오버의 `한도 관리`나 Antigravity 설정·애드온 관리에서 여는 전체 설정 화면에 일괄 전역 기본값, 모델별 전역 한도, 컴팩션 설정, 연결된 애드온을 한 화면에 바로 배치해 별도 서브뷰 이동 없이 즉시 편집할 수 있습니다.
- **문구·접근성·반응형 개선**: 연결된 애드온의 내부 기술 배지를 `자동 연동`으로 정리하고, 인라인 상태바에 `tabular-nums` 정렬과 명확한 `:focus-visible` 초점 링, `prefers-reduced-motion` 존중, 좁은 화면 헤더 잘림 방지를 적용했습니다.

## 업그레이드 안내 및 호환성 변경
- **1회 신뢰 재승인 필요**: 정적 렌더러 번들 해시와 매니페스트 버전이 변경되었으므로 `v3.6.0` 설치 후 Extenra에서 `extenra trust approve antigravity-statusbar`를 1회 실행해 주세요.
- **호환성**: Extenra `3.3.2` 이상(`v3.4.0` 검증 완료), Node.js `20.0.0` 이상 필요.

## 상세 변경 내역

### 추가됨
- Extenra의 `createStyleElementSafe`를 통해 안전하게 주입되는 Tier-3 Shadow Canvas 뷰(`surface-views.mjs`) 및 다크·라이트 테마 스타일시트(`surface-styles.mjs`).
- 원클릭 프리셋 칩, 범위 세그먼트 선택, 실시간 폴링 중에도 입력·초점을 유지하는 인플레이스 패치를 갖춘 2탭 빠른 팝오버.
- 일괄 기본값과 모델별 한도 편집기를 즉시 노출하며 목록 행 초점을 안정적으로 유지하는 통합 설정 캔버스.

### 변경됨
- 톱니바퀴(`⚙`) 클릭 시 상태바 위 빠른 팝오버의 `설정` 탭이 열리고, `한도 관리`에서 전체 설정 캔버스로 이동합니다.
- 인라인 상태바에 `tabular-nums` 수치 고정, 키보드 초점 표시, 열림 상태 강조를 적용했습니다.
- 위임된 연결 애드온 배지 문구를 내부 서비스명 대신 `자동 연동`으로 변경했습니다.

## 호환성 및 전체 변경 이력
- **지원 환경**: Windows / macOS / Linux, Node.js `>= 20.0.0`, Extenra `>= 3.3.2`
- **전체 변경 비교**: https://github.com/jaeseongs95/antigravity-statusbar/compare/v3.5.5...v3.6.0

---

# v3.5.5 (2026-12-01)

`antigravity-statusbar` `v3.5.5` is a security hardening release that tightens user-interaction verification across all statusbar controls and strengthens cross-platform filesystem path validation for local binaries and runtime directories. Users on versions prior to `v3.5.5` are advised to upgrade.

## Highlights
- Enforced strict fail-closed user-interaction checks across all statusbar control actions so synthetic or malformed click payloads are always ignored.
- Strengthened cross-platform and Windows path validation for local companion binaries and runtime state directories to reject network share, device namespace, and reserved path forms before and after path resolution.

## Upgrading & Breaking Changes
- **One-time trust re-approval**: Because the static renderer bundle changed, run `extenra trust approve antigravity-statusbar` after installing `v3.5.5`.
- **Compatibility**: Requires Extenra `>= 3.3.2` (tested with Extenra `v3.3.14`) and Node.js `>= 20.0.0`.

## What's Changed

### Security
- Enforced strict fail-closed trusted-interaction checks on all statusbar action buttons, quota refresh triggers, delegated status items, and standby controls.
- Hardened local executable and runtime directory path checks against cross-platform network share paths, device namespaces, drive-relative paths, and reserved device names before and after symlink resolution.

## Compatibility & Full Changelog
- **Supported Environments**: Windows / macOS / Linux, Node.js `>= 20.0.0`, Extenra `>= 3.3.2`
- **Full Changelog**: https://github.com/jaeseongs95/antigravity-statusbar/compare/v3.5.4...v3.5.5

---

# v3.5.5 (2026-12-01)

`antigravity-statusbar` `v3.5.5`는 상태바의 모든 제어 동작에 대한 사용자 상호작용 검증을 엄격화하고, 로컬 실행 파일 및 런타임 디렉터리의 크로스플랫폼 경로 검증을 강화한 보안 하드닝 릴리즈입니다. `v3.5.5` 미만 버전을 사용 중인 경우 업그레이드를 권장합니다.

## 핵심 변경사항
- 모든 상태바 제어 동작에 엄격한 fail-closed 사용자 상호작용 검증을 적용해 비정상적이거나 합성된 클릭 이벤트가 실행되지 않도록 강화했습니다.
- 로컬 보조 바이너리 및 런타임 상태 디렉터리 경로에 대해 정규화 전후로 네트워크 공유 경로·디바이스 네임스페이스·예약 경로를 차단하도록 크로스플랫폼 및 Windows 경로 검증을 강화했습니다.

## 업그레이드 안내 및 호환성 변경
- **1회 신뢰 재승인 필요**: 정적 렌더러 번들 해시가 변경되었으므로 `v3.5.5` 설치 후 Extenra에서 `extenra trust approve antigravity-statusbar`를 1회 실행해 주세요.
- **호환성**: Extenra `3.3.2` 이상(`v3.3.14` 검증 완료), Node.js `20.0.0` 이상 필요.

## 상세 변경 내역

### 보안 강화
- 상태바 제어 버튼, 한도 새로고침, 위임 상태 항목 및 대기 제어 전반에 엄격한 fail-closed 신뢰 상호작용 검증을 적용했습니다.
- 로컬 실행 파일과 런타임 디렉터리 경로 검증을 보강해 심볼릭링크 해소 전후로 네트워크 공유 경로, 디바이스 네임스페이스, 드라이브 상대 경로 및 예약 장치명을 일괄 차단합니다.

## 호환성 및 전체 변경 이력
- **지원 환경**: Windows / macOS / Linux, Node.js `>= 20.0.0`, Extenra `>= 3.3.2`
- **전체 변경 비교**: https://github.com/jaeseongs95/antigravity-statusbar/compare/v3.5.4...v3.5.5

---

# v3.5.4 (2026-12-01)

`antigravity-statusbar` `v3.5.4` fixes an issue where Antigravity's host-injected ephemeral `ANTIGRAVITY_SIDECAR_WEB_PORT` environment variable overrode the default Sidecar loopback port (`18910`) on Extenra `v3.3.14+`, leaving the statusbar stuck in the reconnecting state.

## Highlights
- Ignores host-injected ephemeral `ANTIGRAVITY_SIDECAR_WEB_PORT` and `ANTIGRAVITY_SIDECAR_PORT` values so the headless Sidecar consistently binds to Extenra's pre-authorized `18910` loopback port unless `STATUSBAR_SIDECAR_PORT` is explicitly configured.

## Upgrading & Breaking Changes
- **One-time trust re-approval**: After installing `v3.5.4`, run `extenra trust approve antigravity-statusbar` and restart Antigravity Desktop so the Sidecar binds to port `18910`.
- **Compatibility**: Requires Extenra `>= 3.3.2` (tested with Extenra `v3.3.14`) and Node.js `>= 20.0.0`.

## What's Changed

### Fixed
- Resolved the preferred Sidecar port strictly from `STATUSBAR_SIDECAR_PORT` (defaulting to `18910`) rather than adopting random ephemeral ports injected by the host via `ANTIGRAVITY_SIDECAR_WEB_PORT`.

## Compatibility & Full Changelog
- **Supported Environments**: Windows / macOS / Linux, Node.js `>= 20.0.0`, Extenra `>= 3.3.2`
- **Full Changelog**: https://github.com/jaeseongs95/antigravity-statusbar/compare/v3.5.3...v3.5.4

---

# v3.5.4 (2026-12-01)

`antigravity-statusbar` `v3.5.4`는 Antigravity 호스트가 Sidecar 프로세스에 주입하는 임의의 `ANTIGRAVITY_SIDECAR_WEB_PORT` 환경 변수가 기본 루프백 포트(`18910`)를 덮어써 Extenra `3.3.14+`에서 상태바가 `재연결 중...` 상태에 머무르던 문제를 수정한 패치 릴리즈입니다.

## 핵심 변경사항
- `STATUSBAR_SIDECAR_PORT`가 명시되지 않은 경우 호스트가 주입하는 임시 `ANTIGRAVITY_SIDECAR_WEB_PORT`·`ANTIGRAVITY_SIDECAR_PORT` 값을 무시하고 Extenra 사전 허용 포트인 `18910`에 일관되게 바인딩하도록 수정했습니다.

## 업그레이드 안내 및 호환성 변경
- **1회 신뢰 재승인 및 재시작 필요**: `v3.5.4` 설치 후 `extenra trust approve antigravity-statusbar`를 실행하고 Antigravity 데스크톱을 재시작해 Sidecar가 `18910` 포트로 기동되도록 해 주세요.
- **호환성**: Extenra `3.3.2` 이상(`v3.3.14` 검증 완료), Node.js `20.0.0` 이상 필요.

## 상세 변경 내역

### 버그 수정
- 선호 Sidecar 포트를 `STATUSBAR_SIDECAR_PORT`에서만 읽고(기본값 `18910`), 호스트가 자동 주입하는 임의의 `ANTIGRAVITY_SIDECAR_WEB_PORT`에 의해 포트가 변경되지 않도록 수정했습니다.

## 호환성 및 전체 변경 이력
- **지원 환경**: Windows / macOS / Linux, Node.js `>= 20.0.0`, Extenra `>= 3.3.2`
- **전체 변경 비교**: https://github.com/jaeseongs95/antigravity-statusbar/compare/v3.5.3...v3.5.4

---

# v3.5.3 (2026-12-01)

`antigravity-statusbar` `v3.5.3` fixes a connection issue on Extenra `v3.3.14+` where the local Sidecar bound to a random ephemeral port instead of the pre-authorized `antigravity-sidecar` loopback port (`18910`), causing the statusbar to remain in the reconnecting state.

## Highlights
- Defaults the local Sidecar loopback port to `18910` to match Extenra's pre-authorized `antigravity-sidecar` target while preserving automatic fallback to an ephemeral port on port conflict and explicit `STATUSBAR_SIDECAR_PORT=0` opt-in.
- Includes the refreshed bilingual README, Diátaxis documentation suite (`docs/`), and `SECURITY.md` policy.

## Upgrading & Breaking Changes
- **One-time trust re-approval**: After installing `v3.5.3`, run `extenra trust approve antigravity-statusbar` and restart Antigravity Desktop so the Sidecar restarts on port `18910`.
- **Compatibility**: Requires Extenra `>= 3.3.2` (tested with Extenra `v3.3.14`) and Node.js `>= 20.0.0`.

## What's Changed

### Fixed
- Defaulted the local Sidecar loopback port to `18910` when `STATUSBAR_SIDECAR_PORT` is unset so Extenra `v3.3.14+` permits local loopback API requests immediately without manual port approvals.

### Changed
- Rewrote `README.md` / `README.ko.md`, established a bilingual Diátaxis `docs/` suite with ADRs, and added bilingual `SECURITY.md` / `SECURITY.ko.md` policies.

## Compatibility & Full Changelog
- **Supported Environments**: Windows / macOS / Linux, Node.js `>= 20.0.0`, Extenra `>= 3.3.2`
- **Full Changelog**: https://github.com/jaeseongs95/antigravity-statusbar/compare/v3.5.2...v3.5.3

---

# v3.5.3 (2026-12-01)

`antigravity-statusbar` `v3.5.3`은 Extenra `3.3.14+` 환경에서 로컬 Sidecar가 사전 허용된 `antigravity-sidecar` 루프백 포트(`18910`) 대신 임의의 임시 포트에 바인딩되어 상태바가 `재연결 중...` 상태에 머무르던 문제를 수정한 패치 릴리즈입니다.

## 핵심 변경사항
- 로컬 Sidecar의 기본 루프백 포트를 Extenra의 사전 허용 `antigravity-sidecar` 대상과 일치하는 `18910`으로 설정했습니다(포트 충돌 시 자동 임시 포트 폴백 및 `STATUSBAR_SIDECAR_PORT=0` 명시 옵션 유지).
- 개편된 영문·한글 README, Diátaxis 기반 `docs/` 기술 문서 체계 및 `SECURITY.md` 보안 정책을 포함합니다.

## 업그레이드 안내 및 호환성 변경
- **1회 신뢰 재승인 및 재시작 필요**: `v3.5.3` 설치 후 `extenra trust approve antigravity-statusbar`를 실행하고 Antigravity 데스크톱을 재시작해 Sidecar가 `18910` 포트로 기동되도록 해 주세요.
- **호환성**: Extenra `3.3.2` 이상(`v3.3.14` 검증 완료), Node.js `20.0.0` 이상 필요.

## 상세 변경 내역

### 버그 수정
- `STATUSBAR_SIDECAR_PORT`가 미지정일 때 로컬 Sidecar 기본 포트를 `18910`으로 고정해 Extenra `3.3.14+`에서 별도 수동 포트 승인 없이 상태바가 즉시 연결되도록 수정했습니다.

### 개선 및 변경
- `README.md`·`README.ko.md` 개편, ADR이 포함된 이중언어 Diátaxis `docs/` 문서 체계 구축 및 `SECURITY.md`·`SECURITY.ko.md` 보안 정책을 추가했습니다.

## 호환성 및 전체 변경 이력
- **지원 환경**: Windows / macOS / Linux, Node.js `>= 20.0.0`, Extenra `>= 3.3.2`
- **전체 변경 비교**: https://github.com/jaeseongs95/antigravity-statusbar/compare/v3.5.2...v3.5.3

---

# v3.5.2 (2026-11-30)

`antigravity-statusbar` `v3.5.2` is a security hardening release that completes renderer isolation by removing the legacy global statusbar bridge, tightening status item ownership boundaries, and enforcing host-brokered local networking. Users on versions prior to `v3.5.2` are advised to upgrade.

## Highlights
- Removed the legacy unauthenticated `window.statusbarAddons` global so peer plugins integrate strictly through Extenra's capability-gated status item API (`ctx.ui.registerStatusItem`).
- Strengthened status item ownership checks and input length boundaries across delegated and runtime statusbar buttons.
- Enforced host-brokered network transport (`ctx.net.fetch`) without falling back to global browser fetch when the host bridge is unavailable.

## Upgrading & Breaking Changes
- **Removed legacy global (`window.statusbarAddons`)**: Peer plugins must declare `permissions.ui.statusItems: true` and use Extenra's `ctx.ui.registerStatusItem(...)` API instead of `window.statusbarAddons`. Agent CLI custom buttons (`scripts/statusbar-addon.mjs`) are unaffected.
- **One-time trust re-approval**: Because the static renderer bundle changed, approve the updated plugin hash in Extenra (`extenra trust approve antigravity-statusbar`) after installing `v3.5.2`.
- **Compatibility**: Requires Extenra `>= 3.3.2` and Node.js `>= 20.0.0`.

## What's Changed

### Security
- Hardened renderer isolation by removing the shared-world `window.statusbarAddons` global and restricting runtime button click callbacks to minimal non-sensitive metadata.
- Enforced strict ownership verification on all delegated status item updates and removals alongside bounded metadata lengths.
- Enforced fail-closed network transport so Sidecar requests strictly use the host-provided network broker and never fall back to global `fetch`.
- Strengthened filesystem confinement checks across platforms for symlink and junction targets.

### Removed
- Removed the legacy `window.statusbarAddons` global runtime bridge.

## Compatibility & Full Changelog
- **Supported Environments**: Windows / macOS / Linux, Node.js `>= 20.0.0`, Extenra `>= 3.3.2`
- **Full Changelog**: https://github.com/jaeseongs95/antigravity-statusbar/compare/v3.5.1...v3.5.2

---

# v3.5.2 (2026-11-30)

`antigravity-statusbar` `v3.5.2`는 레거시 전역 상태바 브리지를 제거하고 상태 항목 소유권 경계와 호스트 중계 네트워크 전송을 강화한 보안 하드닝 릴리즈입니다. `v3.5.2` 미만 버전을 사용 중인 경우 업그레이드를 권장합니다.

## 핵심 변경사항
- 레거시 비인증 전역 객체(`window.statusbarAddons`)를 제거해 다른 플러그인이 Extenra의 권한 검증 기반 상태 항목 API(`ctx.ui.registerStatusItem`)로만 연동되도록 격리했습니다.
- 위임 및 런타임 상태바 항목 전반의 소유권 검증과 메타데이터 길이 제한을 강화했습니다.
- 호스트 네트워크 브로커(`ctx.net.fetch`)를 사용할 수 없을 때 전역 브라우저 `fetch`로 폴백하지 않고 안전하게 차단(fail-closed)하도록 강화했습니다.

## 업그레이드 안내 및 호환성 변경
- **레거시 전역 객체 제거 (`window.statusbarAddons`)**: 피어 플러그인은 매니페스트에 `permissions.ui.statusItems: true`를 선언하고 Extenra의 `ctx.ui.registerStatusItem(...)` API를 사용해야 합니다. 에이전트 CLI 커스텀 버튼(`scripts/statusbar-addon.mjs`)은 기존과 동일하게 동작합니다.
- **1회 신뢰 재승인 필요**: 정적 렌더러 번들 해시가 변경되었으므로 `v3.5.2` 설치 후 Extenra에서 `extenra trust approve antigravity-statusbar`를 1회 실행해 주세요.
- **호환성**: Extenra `3.3.2` 이상, Node.js `20.0.0` 이상 필요.

## 상세 변경 내역

### 보안 강화
- 공유 실행 영역의 `window.statusbarAddons` 전역을 제거하고 런타임 버튼 클릭 콜백에 최소한의 비민감 식별 정보만 전달하도록 격리를 강화했습니다.
- 위임 상태 항목의 수정·삭제 작업에 엄격한 소유권 검증과 메타데이터 길이 상한을 적용했습니다.
- Sidecar 요청이 호스트 제공 네트워크 브로커만 사용하도록 고정하고 전역 `fetch` 폴백을 차단했습니다.
- 크로스 플랫폼 환경에서 심볼릭링크 및 디렉터리 정션 대상에 대한 파일시스템 격리 검증을 보강했습니다.

### 제거
- 레거시 `window.statusbarAddons` 전역 런타임 브리지를 제거했습니다.

## 호환성 및 전체 변경 이력
- **지원 환경**: Windows / macOS / Linux, Node.js `>= 20.0.0`, Extenra `>= 3.3.2`
- **전체 변경 비교**: https://github.com/jaeseongs95/antigravity-statusbar/compare/v3.5.1...v3.5.2

---

# v3.5.1 (2026-11-30)

`antigravity-statusbar` `v3.5.1` is a security hardening release that strengthens Shadow DOM isolation, user-interaction verification, statusbar service access controls, session/command argument validation, filesystem path checks, and CI supply-chain pinning. Users on versions prior to `v3.5.1` are advised to upgrade.

## Highlights
- Strengthened UI and Shadow DOM isolation so delegated statusbar items receive read-only layout geometry and control actions require genuine user interaction.
- Restricted the `host.statusbar` service boundary strictly to Extenra's internal host registry with bounded item capacities and identifier validation.
- Hardened session/command dispatch validation, filesystem confinement checks, and pinned CI workflow dependencies to immutable commit SHAs.

## Upgrading & Breaking Changes
- **One-time trust re-approval**: Approve the updated static renderer bundle hash (`extenra trust approve antigravity-statusbar`) after upgrading.
- **Compatibility**: Requires Extenra `>= 3.3.2` and Node.js `>= 20.0.0`.

## What's Changed

### Security
- Hardened delegated status item callbacks and interactive statusbar controls so peer plugins remain isolated from internal DOM elements and sensitive controls require genuine user interaction.
- Narrowed the `host.statusbar` service caller policy to host-internal delegation only, added strict identifier validation and item capacity limits, and restricted privileged settings toggling to the internal controller.
- Strengthened session identifier validation and structured RPC dispatch for compaction and custom commands.
- Tightened telemetry summary property lookups and filesystem symlink confinement checks.
- Hardened CI workflows with least-privilege permissions and commit-SHA pinning for external actions and dependencies.

## Compatibility & Full Changelog
- **Supported Environments**: Windows / macOS / Linux, Node.js `>= 20.0.0`, Extenra `>= 3.3.2`
- **Full Changelog**: https://github.com/jaeseongs95/antigravity-statusbar/compare/v3.5.0...v3.5.1

---

# v3.5.1 (2026-11-30)

`antigravity-statusbar` `v3.5.1`은 Shadow DOM 격리, 실제 사용자 입력 검증, 상태바 서비스 접근 통제, 세션·명령 인자 검증, 파일시스템 경로 검사 및 CI 공급망 고정을 강화한 보안 하드닝 릴리즈입니다. `v3.5.1` 미만 버전을 사용 중인 경우 업그레이드를 권장합니다.

## 핵심 변경사항
- 위임 상태바 항목에 읽기 전용 배치 좌표 정보만 전달하고 제어 버튼이 실제 사용자 클릭으로만 동작하도록 UI·Shadow DOM 격리를 강화했습니다.
- `host.statusbar` 서비스 경계를 Extenra 내부 호스트 레지스트리 전용으로 제한하고 식별자 검증과 항목 개수 상한을 적용했습니다.
- 세션·명령 전송 검증, 파일시스템 격리 검사 및 CI 외부 의존성 커밋 SHA 고정을 강화했습니다.

## 업그레이드 안내 및 호환성 변경
- **1회 신뢰 재승인 필요**: 업그레이드 후 변경된 정적 렌더러 번들 해시를 승인(`extenra trust approve antigravity-statusbar`)해 주세요.
- **호환성**: Extenra `3.3.2` 이상, Node.js `20.0.0` 이상 필요.

## 상세 변경 내역

### 보안 강화
- 피어 플러그인이 상태바 내부 DOM에 접근하지 못하도록 위임 클릭 콜백을 격리하고 모든 제어 동작이 실제 사용자 입력으로만 실행되도록 검증을 강화했습니다.
- `host.statusbar` 서비스 호출 허용 범위를 호스트 내부 위임 전용으로 축소하고, 엄격한 식별자 형식 검증·항목 상한 적용 및 설정 토글 권한 분리를 적용했습니다.
- 컴팩션 및 커스텀 명령 실행 경로의 세션 식별자 검증과 구조화 RPC 전송을 강화했습니다.
- 텔레메트리 요약 조회의 자체 속성 검증과 파일시스템 심볼릭링크 격리 검사를 보강했습니다.
- CI 워크플로에 최소 권한 원칙을 적용하고 외부 액션 및 의존성을 불변 커밋 SHA로 고정했습니다.

## 호환성 및 전체 변경 이력
- **지원 환경**: Windows / macOS / Linux, Node.js `>= 20.0.0`, Extenra `>= 3.3.2`
- **전체 변경 비교**: https://github.com/jaeseongs95/antigravity-statusbar/compare/v3.5.0...v3.5.1

---

# v3.5.0 (2026-11-30)

`antigravity-statusbar` `v3.5.0` delivers full-stack performance optimizations across backend telemetry, HTTP transport, settings storage, frontend rendering/polling, and static renderer bundle size.

## Highlights
- Reduced backend telemetry and settings overhead via linear-time active-subagent indexing, request coalescing, short-TTL idle caching, HTTP Keep-Alive pooling, and stat-based settings read caching.
- Eliminated redundant DOM writes and background polling overhead through view/overlay memoization, structural-only observer remounting, throttled session discovery, and hidden-tab pause/resume.
- Reduced the static renderer bundle size by 13.2% with deterministic lexer-aware compaction.

## What's Changed

### Changed
- Optimized active-subagent lookup to single-pass $O(N)$ indexing with coalesced trajectory fetching and short-TTL idle telemetry caching.
- Switched streaming frame assembly to linear-time buffer accumulation and enabled HTTP Keep-Alive connection reuse for Language Server RPCs.
- Added file-stat caching for settings reads with automatic invalidation on external updates.
- Throttled redundant session-list polling when the active session ID is available in the UI, avoided synchronous layout remounts on non-structural text updates, and paused UI snapshot polling while the window is hidden.
- Added integer revision tracking for add-on state and render-key memoization for statusbar metrics, quota badges, and open overlays.
- Compacted the static renderer bundle deterministically from 149.8 KB to 130.0 KB.

## Compatibility & Full Changelog
- **Supported Environments**: Windows / macOS / Linux, Node.js `>= 20.0.0`, Extenra `>= 3.3.2`
- **Full Changelog**: https://github.com/jaeseongs95/antigravity-statusbar/compare/v3.4.7...v3.5.0

---

# v3.5.0 (2026-11-30)

`antigravity-statusbar` `v3.5.0`은 백엔드 텔레메트리·HTTP 전송·설정 저장소부터 프론트엔드 렌더링·폴링·정적 렌더러 번들 크기까지 전 구간 성능을 최적화한 릴리즈입니다.

## 핵심 변경사항
- 단일 패스 $O(N)$ 서브에이전트 인덱싱, 요청 병합, 단기 IDLE 캐시, HTTP Keep-Alive 소켓 재사용, 파일 메타데이터 기반 설정 읽기 캐시로 백엔드 부하를 대폭 절감했습니다.
- 뷰·오버레이 메모이제이션, 구조 변경 시에만 리마운트, 중복 세션 조회 절감, 백그라운드 탭 폴링 일시 중지로 불필요한 DOM 쓰기와 네트워크 트래픽을 제거했습니다.
- 결정론적 어휘 기반 번들 경량화로 정적 렌더러 번들 크기를 13.2% 축소했습니다.

## 상세 변경 내역

### 개선 및 변경
- 활성 서브에이전트 탐색을 단일 패스 $O(N)$ 인덱싱으로 개선하고 궤적 조회 요청 병합 및 단기 IDLE 텔레메트리 캐시를 도입했습니다.
- 스트리밍 프레임 누적 처리를 선형 시간으로 개선하고 Language Server RPC에 HTTP Keep-Alive 연결 풀링을 적용했습니다.
- 외부 원자적 교체 시 즉시 무효화되는 파일 상태(`stat`) 기반 설정 읽기 캐시를 추가했습니다.
- UI에 활성 세션 식별자가 있을 때 중복 세션 목록 조회를 줄이고, 비구조적 텍스트 변경 시 동기 리마운트를 생략하며, 창이 숨겨진 동안 스냅샷 폴링을 일시 중지하도록 개선했습니다.
- 애드온 상태 정수 리비전 추적과 상태바 지표·할당량·열린 오버레이 패치 메모이제이션을 적용해 무변화 폴링 시 불필요한 DOM 갱신을 제거했습니다.
- 결정론적 정적 렌더러 번들 크기를 149.8 KB에서 130.0 KB로 경량화했습니다.

## 호환성 및 전체 변경 이력
- **지원 환경**: Windows / macOS / Linux, Node.js `>= 20.0.0`, Extenra `>= 3.3.2`
- **전체 변경 비교**: https://github.com/jaeseongs95/antigravity-statusbar/compare/v3.4.7...v3.5.0

---

# v3.4.7 (2026-11-30)

`antigravity-statusbar` `v3.4.7` fixes an issue where automatic context compaction could interrupt or stall running subagents.

## Highlights
- Accurately identifies subagent sessions from nested Antigravity Language Server metadata and excludes them from automatic compaction.
- Automatically defers parent-session auto-compaction while child or descendant subagents are still running, then compacts cleanly once they complete.
- Synchronizes compaction checkpoint baselines before dispatching auto-compaction so auto-resume remains reliable.

## What's Changed

### Fixed
- Fixed subagent detection across nested Language Server trajectory metadata so subagent sessions are never auto-compacted (manual `[ compact ]` clicks remain available).
- Deferred parent-session automatic compaction whenever child or descendant subagents are actively running, resuming compaction once subagents finish without false positives from unrelated background tasks.
- Synchronized tail checkpoint baselines prior to auto-compaction and skipped duplicate triggers immediately following host-native checkpoints.

## Compatibility & Full Changelog
- **Supported Environments**: Windows / macOS / Linux, Node.js `>= 20.0.0`, Extenra `>= 3.3.2`
- **Full Changelog**: https://github.com/jaeseongs95/antigravity-statusbar/compare/v3.4.6...v3.4.7

---

# v3.4.7 (2026-11-30)

`antigravity-statusbar` `v3.4.7`은 서브에이전트가 실행 중인 상태에서 자동 컨텍스트 압축이 개입해 서브에이전트가 중단되거나 멈추던 문제를 수정한 릴리즈입니다.

## 핵심 변경사항
- 중첩된 Antigravity Language Server 메타데이터에서 서브에이전트 세션을 정확히 판별해 자동 압축 대상에서 제외했습니다.
- 실행 중인 자식·후손 서브에이전트가 있는 부모 세션의 자동 압축을 안전하게 지연하고, 서브에이전트 완료 직후 압축이 진행되도록 보호했습니다.
- 자동 압축 실행 전 체크포인트 기준선을 동기화해 자동 재개가 안정적으로 동작하도록 개선했습니다.

## 상세 변경 내역

### 버그 수정
- 중첩 궤적 메타데이터 기반 서브에이전트 탐지를 보강해 서브에이전트 세션이 자동 압축되지 않도록 수정했습니다(사용자의 수동 `[ compact ]` 클릭은 유지).
- 활성 자식·후손 서브에이전트가 실행 중일 때 부모 세션의 자동 압축을 지연하고, 종료 후 자동으로 압축되도록 개선했습니다.
- 자동 압축 직전 체크포인트 기준선을 동기화하고 호스트 네이티브 체크포인트 직후 중복 자동 압축이 발생하지 않도록 수정했습니다.

## 호환성 및 전체 변경 이력
- **지원 환경**: Windows / macOS / Linux, Node.js `>= 20.0.0`, Extenra `>= 3.3.2`
- **전체 변경 비교**: https://github.com/jaeseongs95/antigravity-statusbar/compare/v3.4.6...v3.4.7

---

# v3.4.6 (2026-11-30)

`antigravity-statusbar` `v3.4.6` aligns architecture documentation, bilingual READMEs, and SDK integration naming with Extenra (`@extenra/sdk`) and pure silent `/compact`.

## What's Changed

### Changed
- Updated architecture and README documentation (`README.md`, `README.ko.md`, `docs/ARCHITECTURE_V3.md`, `docs/TEST_CASES.md`) to reflect pure silent `/compact` and Extenra `v3.3.2+` compatibility.
- Standardized remaining legacy SDK naming references to `@extenra/sdk`.

## Compatibility & Full Changelog
- **Supported Environments**: Windows / macOS / Linux, Node.js `>= 20.0.0`, Extenra `>= 3.3.2`
- **Full Changelog**: https://github.com/jaeseongs95/antigravity-statusbar/compare/v3.4.5...v3.4.6

---

# v3.4.6 (2026-11-30)

`antigravity-statusbar` `v3.4.6`은 아키텍처 문서, 영문·한글 README 및 SDK 연동 명칭을 Extenra(`@extenra/sdk`)와 무응답 `/compact` 기준으로 정합화한 릴리즈입니다.

## 상세 변경 내역

### 개선 및 변경
- `README.md`, `README.ko.md`, `docs/ARCHITECTURE_V3.md`, `docs/TEST_CASES.md`를 순수 무응답 `/compact`와 Extenra `3.3.2+` 기준으로 갱신했습니다.
- 잔존하던 구 SDK 명칭을 `@extenra/sdk`로 통일했습니다.

## 호환성 및 전체 변경 이력
- **지원 환경**: Windows / macOS / Linux, Node.js `>= 20.0.0`, Extenra `>= 3.3.2`
- **전체 변경 비교**: https://github.com/jaeseongs95/antigravity-statusbar/compare/v3.4.5...v3.4.6

---

# v3.4.5 (2026-11-30)

`antigravity-statusbar` `v3.4.5` expands cross-OS CI verification with `@extenra/sdk` parity tests and strengthens automated regression coverage across Sidecar APIs, Settings UI, and real-browser E2E flows.

## What's Changed

### Changed
- Enabled full `@extenra/sdk` host-parity tests across both Linux and Windows CI runners with zero skipped tests.
- Expanded automated test coverage for add-on management APIs, request validation boundaries, localized quota tooltips, and real-browser Shadow DOM behavior.

## Compatibility & Full Changelog
- **Supported Environments**: Windows / macOS / Linux, Node.js `>= 20.0.0`, Extenra `>= 3.3.2`
- **Full Changelog**: https://github.com/jaeseongs95/antigravity-statusbar/compare/v3.4.4...v3.4.5

---

# v3.4.5 (2026-11-30)

`antigravity-statusbar` `v3.4.5`는 양 OS CI에서 `@extenra/sdk` 패리티 테스트를 전면 활성화하고 Sidecar API·설정 UI·실브라우저 E2E 전반의 자동화 회귀 검증을 보강한 릴리즈입니다.

## 상세 변경 내역

### 개선 및 변경
- Linux와 Windows CI 환경 모두에서 `@extenra/sdk` 호스트 패리티 테스트가 스킵 없이 실행되도록 구성했습니다.
- 애드온 관리 API, 요청 검증 경계, 로컬 시각 할당량 툴팁 및 실브라우저 Shadow DOM 동작에 대한 자동화 테스트를 확충했습니다.

## 호환성 및 전체 변경 이력
- **지원 환경**: Windows / macOS / Linux, Node.js `>= 20.0.0`, Extenra `>= 3.3.2`
- **전체 변경 비교**: https://github.com/jaeseongs95/antigravity-statusbar/compare/v3.4.4...v3.4.5

---

# v3.4.4 (2026-11-30)

`antigravity-statusbar` `v3.4.4` enforces pure silent `/compact` execution so context compaction completes cleanly without triggering an extra uncached chat summary reply turn.

## Highlights
- Eliminated extra post-compaction chat reply turns and uncached token consumption by sending pure `/compact` without trailing prompt text.
- Removed the obsolete custom compaction prompt input from Settings while remaining backward-compatible with existing `settings.json` files.
- Expanded CLI script unit test coverage across installer, renderer builder, and add-on management commands.

## What's Changed

### Fixed
- Fixed an issue where appending prompt text to `/compact` caused Antigravity to execute an extra uncached assistant reply turn immediately after checkpointing; compaction now sends pure `/compact` only.

### Removed
- Removed the custom `/compact` trailing prompt editor from Settings and replaced it with a silent-compaction notice.

### Changed
- Added cross-platform unit tests covering CLI scripts (`build-renderer.mjs`, `install-plugin.mjs`, `statusbar-addon.mjs`).

## Compatibility & Full Changelog
- **Supported Environments**: Windows / macOS / Linux, Node.js `>= 20.0.0`, Extenra `>= 3.3.2`
- **Full Changelog**: https://github.com/jaeseongs95/antigravity-statusbar/compare/v3.4.3...v3.4.4

---

# v3.4.4 (2026-11-30)

`antigravity-statusbar` `v3.4.4`는 순수 무응답 `/compact` 전송을 강제해 컨텍스트 압축 직후 불필요한 요약 응답 턴과 미캐시 토큰 소모가 발생하던 문제를 해결한 릴리즈입니다.

## 핵심 변경사항
- `/compact` 호출 시 후속 텍스트를 첨부하지 않고 순수 `/compact`만 전송해 체크포인트 직후 추가 응답 턴과 토큰 낭비를 방지했습니다.
- 설정 화면에서 불필요해진 컴팩션 요약 문구 입력 UI를 제거하고 기존 `settings.json`과의 하위 호환성을 유지했습니다.
- 설치기·번들 빌더·애드온 CLI 스크립트 전반의 단위 테스트 커버리지를 확충했습니다.

## 상세 변경 내역

### 버그 수정
- `/compact`에 후속 문구가 붙어 압축 직후 미캐시 응답 턴이 추가 실행되던 문제를 순수 `/compact` 전용 전송으로 수정했습니다.

### 제거
- 설정 화면의 컴팩션 요약 문구 입력칸을 제거하고 순수 `/compact` 동작 안내로 대체했습니다.

### 개선 및 변경
- CLI 스크립트(`build-renderer.mjs`, `install-plugin.mjs`, `statusbar-addon.mjs`)에 대한 크로스플랫폼 단위 테스트를 추가했습니다.

## 호환성 및 전체 변경 이력
- **지원 환경**: Windows / macOS / Linux, Node.js `>= 20.0.0`, Extenra `>= 3.3.2`
- **전체 변경 비교**: https://github.com/jaeseongs95/antigravity-statusbar/compare/v3.4.3...v3.4.4

---

# v3.4.3 (2026-11-30)

`antigravity-statusbar` `v3.4.3` improves overall code reliability, accessibility, translation maintainability, and unit test coverage across core, adapter, and UI modules.

## What's Changed

### Changed
- Simplified DOM cleanup loops, URL normalization, and async UI event handling for improved reliability.
- Consolidated bilingual translation tables and shared RPC/UI helpers to eliminate duplicate definitions.
- Added an accessible label to the custom context limit input in the auxiliary web view.
- Expanded unit test coverage across policy, storage recovery, transport, telemetry, and UI controller paths.

## Compatibility & Full Changelog
- **Supported Environments**: Windows / macOS / Linux, Node.js `>= 20.0.0`, Extenra `>= 3.3.2`
- **Full Changelog**: https://github.com/jaeseongs95/antigravity-statusbar/compare/v3.4.2...v3.4.3

---

# v3.4.3 (2026-11-30)

`antigravity-statusbar` `v3.4.3`은 코어·어댑터·UI 전 모듈의 코드 신뢰성, 접근성, 번역 유지보수성 및 단위 테스트 커버리지를 고도화한 릴리즈입니다.

## 상세 변경 내역

### 개선 및 변경
- DOM 정리 루프, URL 정규화 및 비동기 UI 호출 처리를 정돈해 전반적인 코드 신뢰성을 높였습니다.
- 영문·한글 번역 사전과 공용 RPC·UI 헬퍼를 통합해 중복 정의를 제거했습니다.
- 보조 웹 뷰의 사용자 지정 컨텍스트 한도 입력칸에 접근성 레이블(`aria-label`)을 추가했습니다.
- 정책·저장소 복구·전송 계층·텔레메트리·UI 컨트롤러 전 경로의 단위 테스트를 대폭 확충했습니다.

## 호환성 및 전체 변경 이력
- **지원 환경**: Windows / macOS / Linux, Node.js `>= 20.0.0`, Extenra `>= 3.3.2`
- **전체 변경 비교**: https://github.com/jaeseongs95/antigravity-statusbar/compare/v3.4.2...v3.4.3

---

# v3.4.2 (2026-11-30)

`antigravity-statusbar` `v3.4.2` strengthens local Sidecar HTTP request validation, exposes the auto-compaction running-turn mode selector in Settings, and cleans up legacy v2 upgrade artifacts on Windows.

## Highlights
- Hardened local Sidecar request validation and disabled static web UI serving by default in headless mode.
- Added the `autoCompactWhileRunning` (`Compact & auto-resume` / `Wait until idle`) selector directly to Settings.
- Automatically cleans up obsolete v2 manifest files during Windows in-place upgrades and fixes non-ASCII Windows path handling in tests.

## What's Changed

### Security
- Enforced exact bound-port loopback host header matching for local Sidecar requests and disabled static web asset serving by default in headless mode.

### Added
- Exposed the running-turn auto-compaction mode toggle (`Compact & auto-resume` / `Wait until idle`) in Settings with rollback on save errors.

### Fixed
- Automatically removes obsolete legacy `addon-manifest.v2.json` files during Windows in-place upgrades.
- Fixed test path resolution on Windows directories containing non-ASCII characters.

### Changed
- Updated manifest `$schema`, architecture docs, and add-on skill guides for Extenra `v3.3.2+`.

## Compatibility & Full Changelog
- **Supported Environments**: Windows / macOS / Linux, Node.js `>= 20.0.0`, Extenra `>= 3.3.2`
- **Full Changelog**: https://github.com/jaeseongs95/antigravity-statusbar/compare/v3.4.1...v3.4.2

---

# v3.4.2 (2026-11-30)

`antigravity-statusbar` `v3.4.2`는 로컬 Sidecar HTTP 요청 검증을 강화하고, 설정 화면에 작업 중 자동 압축 모드 선택 UI를 추가하며, Windows 업그레이드 시 구 v2 매니페스트 정리를 자동화한 릴리즈입니다.

## 핵심 변경사항
- 로컬 Sidecar 요청의 바인딩 포트 일치 검증을 강화하고 헤드리스 모드에서 정적 웹 UI 서빙을 기본 비활성화했습니다.
- 설정 화면에 `autoCompactWhileRunning`(`즉시 압축 후 자동 재개` / `턴 완료 후 압축`) 선택 UI를 노출했습니다.
- Windows 인플레이스 업그레이드 시 구 v2 매니페스트 자동 정리 및 비ASCII 경로 테스트 호환성을 개선했습니다.

## 상세 변경 내역

### 보안 강화
- 로컬 Sidecar 요청의 루프백 호스트·바인딩 포트 일치 검증을 엄격화하고 헤드리스 기동 시 정적 웹 UI 서빙을 기본 비활성화했습니다.

### 신규 기능
- 설정 화면에 작업 중 자동 압축 동작 선택(`즉시 압축 후 자동 재개` / `턴 완료 후 압축`) 컨트롤을 추가했습니다.

### 버그 수정
- Windows 인플레이스 업그레이드 시 잔류하는 구 `addon-manifest.v2.json` 파일을 자동 제거하도록 수정했습니다.
- 한글 등 비ASCII 문자가 포함된 Windows 경로에서 테스트 경로 해석이 실패하던 문제를 수정했습니다.

### 개선 및 변경
- 매니페스트 `$schema`, 아키텍처 문서 및 애드온 스킬 가이드를 Extenra `3.3.2+` 기준으로 갱신했습니다.

## 호환성 및 전체 변경 이력
- **지원 환경**: Windows / macOS / Linux, Node.js `>= 20.0.0`, Extenra `>= 3.3.2`
- **전체 변경 비교**: https://github.com/jaeseongs95/antigravity-statusbar/compare/v3.4.1...v3.4.2

---

# v3.4.1 (2026-11-27)

`antigravity-statusbar` `v3.4.1` aligns with Extenra `v3.3.2+` by integrating with the host-owned Settings header locale switch, adding dynamic localized titles, and preserving host locale precedence on startup.

## What's Changed

### Changed
- Removed the duplicate bottom language section in Settings now that Extenra `v3.3.2+` provides the unified header `[ 한국어 | EN ]` switcher.
- Added dynamic localized titles across the Settings page, Context Details popup, and Global Context Limits modal.
- Raised minimum compatible host version to Extenra `>= 3.3.2`.

### Fixed
- Fixed a startup race where stale local settings could overwrite the host's active locale on boot.

## Compatibility & Full Changelog
- **Supported Environments**: Windows / macOS / Linux, Node.js `>= 20.0.0`, Extenra `>= 3.3.2`
- **Full Changelog**: https://github.com/jaeseongs95/antigravity-statusbar/compare/v3.4.0...v3.4.1

---

# v3.4.1 (2026-11-27)

`antigravity-statusbar` `v3.4.1`은 Extenra `3.3.2+`의 호스트 공용 설정 헤더 언어 전환기와 연동하고 동적 다국어 제목 및 기동 시 호스트 언어 우선순위를 보장하는 릴리즈입니다.

## 상세 변경 내역

### 개선 및 변경
- Extenra `3.3.2+` 설정 헤더 `[ 한국어 | EN ]` 토글 연동에 따라 중복된 하단 언어 설정 섹션을 제거했습니다.
- 설정 페이지, 컨텍스트 상세 팝업 및 전역 한도 모달의 동적 다국어 제목을 적용했습니다.
- 최소 호환 호스트 버전을 Extenra `3.3.2` 이상으로 상향했습니다.

### 버그 수정
- 기동 직후 로컬 설정이 호스트 활성 언어를 덮어쓰던 우선순위 경합 문제를 수정했습니다.

## 호환성 및 전체 변경 이력
- **지원 환경**: Windows / macOS / Linux, Node.js `>= 20.0.0`, Extenra `>= 3.3.2`
- **전체 변경 비교**: https://github.com/jaeseongs95/antigravity-statusbar/compare/v3.4.0...v3.4.1

---

# v3.4.0 (2026-11-26)

`antigravity-statusbar` `v3.4.0` adopts Extenra `v3.3.0` segmented pill language switching and centralized host global locale synchronization across Desktop and Remote Web.

## Highlights
- **Segmented Pill Language Switch**: Replaced the Settings language dropdown with Extenra `v3.3.0`'s framework-native `[ 한국어 | EN ]` segmented switch.
- **Centralized Host Global Locale Sync**: Subscribed both active and standby statusbar runtimes to host global locale updates so switching language in Addon Manager or the Remote Web drawer immediately updates the statusbar and persisted Sidecar settings.

## Upgrading & Breaking Changes
- **Minimum Host Version (`3.3.0`)**: Raised `compatibility.minHostVersion` from `"3.1.1"` to `"3.3.0"`.

## What's Changed

### Added
- Live host global locale synchronization across Desktop and Remote Web with clean listener disposal on teardown.

### Changed
- Migrated the Settings language selector to Extenra's segmented pill control with accessible toggle semantics.
- Raised minimum compatible host version to Extenra `>= 3.3.0`.

## Compatibility & Full Changelog
- **Supported Environments**: Windows / macOS / Linux, Node.js `>= 20.0.0`, Extenra `>= 3.3.0`
- **Full Changelog**: https://github.com/jaeseongs95/antigravity-statusbar/compare/v3.3.1...v3.4.0

---

# v3.4.0 (2026-11-26)

`antigravity-statusbar` `v3.4.0`은 Extenra `3.3.0`의 세그먼트 필 언어 스위치와 호스트 중앙 전역 언어 실시간 동기화를 Desktop과 Remote Web 전반에 적용한 마이너 릴리즈입니다.

## 핵심 변경사항
- **세그먼트 필 언어 스위치 전환**: 설정 화면의 언어 드롭다운을 Extenra `3.3.0` 표준 `[ 한국어 | EN ]` 세그먼트 필 스위치로 교체했습니다.
- **호스트 중앙 전역 언어 실시간 동기화**: 활성 상태바와 대기 스텁 모두 호스트 전역 언어 변경 이벤트를 구독해 애드온 관리나 원격 웹 드로어에서 언어를 전환하면 즉시 상태바 UI와 Sidecar 설정에 반영됩니다.

## 업그레이드 안내 및 호환성 변경
- **최소 호스트 버전 상향 (`3.3.0`)**: `compatibility.minHostVersion`을 `"3.1.1"`에서 `"3.3.0"`으로 상향했습니다.

## 상세 변경 내역

### 추가됨
- Desktop 및 Remote Web 전역 언어 변경 실시간 구독 및 종료 시 자동 정리.

### 변경됨
- 설정 언어 선택 컨트롤을 접근성 속성을 갖춘 세그먼트 필 스위치로 통일했습니다.
- 최소 호환 호스트 버전을 Extenra `3.3.0` 이상으로 상향했습니다.

## 호환성 및 전체 변경 이력
- **지원 환경**: Windows / macOS / Linux, Node.js `>= 20.0.0`, Extenra `>= 3.3.0`
- **전체 변경 비교**: https://github.com/jaeseongs95/antigravity-statusbar/compare/v3.3.1...v3.4.0

---

# v3.3.1 (2026-11-26)

`antigravity-statusbar` `v3.3.1` polishes inline statusbar and Settings UX for Extenra `v3.2.1`, removing duplicate notifications, eliminating modal-on-modal stacking, and unifying form layout and button alignment.

## Highlights
- **Cleaner Inline Statusbar**: Avoided duplicate inline notes when host toast notifications are shown, hid redundant compaction buttons while a progress badge is visible, and improved two-row wrapping alignment.
- **Zero Modal-on-Modal Navigation**: Switching from Settings to Global Context Limits now navigates in-place with a top `← Back to Settings` control.
- **Unified Form & Button Alignment**: Removed duplicate field labels, expanded multiline input readability, and standardized action button row sizing.

## What's Changed

### Changed
- Deduplicated inline status notes against host toast notifications while keeping inline notes as a fallback.
- Replaced nested Global Context Limits modals with in-place Settings navigation across Desktop and Remote Web.
- Improved two-row inline statusbar wrapping, empty-container collapsing, and action button row sizing.
- Prioritized `@extenra/sdk` lookup during integration parity checks.

## Compatibility & Full Changelog
- **Supported Environments**: Windows / macOS / Linux, Node.js `>= 20.0.0`, Extenra `>= 3.1.1` (`v3.2.1` recommended)
- **Full Changelog**: https://github.com/jaeseongs95/antigravity-statusbar/compare/v3.3.0...v3.3.1

---

# v3.3.1 (2026-11-26)

`antigravity-statusbar` `v3.3.1`은 Extenra `3.2.1` 환경에 맞춰 중복 알림을 정리하고, 중첩 모달을 인플레이스 전환으로 개선하며, 폼과 버튼 정렬을 통일한 UI/UX 개선 패치 릴리즈입니다.

## 핵심 변경사항
- **인라인 상태바 정리**: 호스트 토스트 알림과 중복되던 인라인 알림을 제거하고, 컴팩션 진행 배지 표시 중 중복 버튼을 숨겼으며, 2줄 줄바꿈 정렬을 개선했습니다.
- **중첩 모달 제거**: 설정 화면에서 전역 컨텍스트 한도 설정으로 이동할 때 중첩 모달 대신 동일 뷰 내부에서 인플레이스로 전환하며 상단 `← 설정으로 돌아가기` 버튼을 제공합니다.
- **폼·버튼 정렬 통일**: 중복 라벨을 제거하고 다중 행 입력 가독성과 버튼 행 크기를 통일했습니다.

## 상세 변경 내역

### 변경됨
- 호스트 토스트 알림 성공 시 중복 인라인 알림을 생략하고, 토스트 미지원 환경에서만 인라인 폴백을 유지했습니다.
- 설정에서 전역 컨텍스트 한도 진입 시 중첩 모달 대신 인플레이스 뷰 전환을 적용했습니다.
- 2줄 줄바꿈 우측 정렬, 빈 컨테이너 숨김, 전역 한도 버튼 행 정렬을 통일했습니다.
- 통합 패리티 검사에서 `@extenra/sdk` 탐색을 우선하도록 갱신했습니다.

## 호환성 및 전체 변경 이력
- **지원 환경**: Windows / macOS / Linux, Node.js `>= 20.0.0`, Extenra `>= 3.1.1` (`v3.2.1` 권장)
- **전체 변경 비교**: https://github.com/jaeseongs95/antigravity-statusbar/compare/v3.3.0...v3.3.1

---

# v3.3.0 (2026-11-26)

`antigravity-statusbar` `v3.3.0` migrates to the `AddonManifest.v3` and `AddonContextV3` API-First architecture, provides the `host.statusbar` delegation service, unifies Remote Web connectivity through the host Remote Bridge, and adds localized 5h quota reset times and subagent model pills.

## Highlights
- **`AddonManifest.v3` API-First Migration**: Replaced legacy v2 manifest and manual overlay math with least-privilege `addon-manifest.v3.json`, Tier-1/2 overlays, responsive mobile bottom sheets, and Tier-1 commands.
- **`host.statusbar` Service**: Exposed a host-managed status item delegation service so companion add-ons render directly inside the statusbar.
- **Centralized Remote Host Bridge**: Removed plugin-owned remote URL/token inputs and browser credential storage in favor of the host-managed Remote Bridge on Remote Web.
- **Quota Reset Time & Subagent Pill**: Added localized `HH:mm` 5h quota reset display, automatic refresh on expired buckets, and a subagent model badge.

## Upgrading & Breaking Changes
- **Manifest v3 Required**: Requires Extenra `>= 3.1.1` supporting `AddonManifest.v3`.
- **Remote Web Setup**: Connect your desktop host via **Addons → Host Bridge** instead of entering manual Sidecar URL/token values inside statusbar Settings.

## What's Changed

### Added
- Least-privilege `addon-manifest.v3.json` (`schemaVersion: 3`, `apiVersion: 3`, `compatibility.minHostVersion: "3.1.1"`).
- `host.statusbar` service for peer statusbar items and Tier-1 commands (`open-settings`, `open-global-limits`, `refresh-quota`, `compact-now`).
- Localized `HH:mm` 5h quota reset times, full local tooltip timestamps, expired-quota auto-refresh, and subagent model pill with accurate view pinning.

### Changed
- Unified Desktop and Remote Web Sidecar access through host-managed networking and settings bridge with live bridge connect/disconnect status guidance.

### Removed
- Plugin-owned manual remote Sidecar URL/token form fields, browser credential storage, and legacy manual overlay DOM positioning.

## Compatibility & Full Changelog
- **Supported Environments**: Windows / macOS / Linux, Node.js `>= 20.0.0`, Extenra `>= 3.1.1`
- **Full Changelog**: https://github.com/jaeseongs95/antigravity-statusbar/compare/v3.2.0...v3.3.0

---

# v3.3.0 (2026-11-26)

`antigravity-statusbar` `v3.3.0`은 `AddonManifest.v3` 및 `AddonContextV3` API-First 아키텍처로 전면 전환하고, `host.statusbar` 위임 서비스를 제공하며, 원격 웹 연결을 호스트 중앙 원격 브리지로 통합하고 5시간 한도 로컬 초기화 시각과 서브에이전트 모델 배지를 추가한 마이너 릴리즈입니다.

## 핵심 변경사항
- **`AddonManifest.v3` API-First 전환**: 최소 권한 `addon-manifest.v3.json`, Tier-1/2 오버레이, 모바일 바텀시트 자동 전환, 명령 팔레트 연동을 도입했습니다.
- **`host.statusbar` 위임 서비스**: 다른 애드온의 상태바 항목을 상태바 내부에 통합 렌더링합니다.
- **중앙 관리형 원격 호스트 브리지 통합**: 플러그인 자체 원격 URL/토큰 입력 UI와 브라우저 자격 증명 저장소를 제거하고 호스트 중앙 원격 브리지로 단일화했습니다.
- **할당량 초기화 시각 및 서브에이전트 모델 배지**: 5시간 한도 옆에 로컬 `HH:mm` 초기화 시각을 표시하고, 만료 시 자동 갱신 및 서브에이전트 모델 배지를 제공합니다.

## 업그레이드 안내 및 호환성 변경
- **AddonManifest.v3 지원 호스트 필요**: Extenra `3.1.1` 이상이 필요합니다.
- **원격 웹 연결 방식 변경**: 상태바 설정 내 수동 URL/토큰 입력 대신 우측 하단 **Addons → Host Bridge**에서 데스크톱 호스트를 연결하세요.

## 상세 변경 내역

### 추가됨
- 최소 권한 `addon-manifest.v3.json`(`schemaVersion: 3`, `apiVersion: 3`, `minHostVersion: "3.1.1"`).
- `host.statusbar` 위임 서비스 및 Tier-1 명령(`open-settings`, `open-global-limits`, `refresh-quota`, `compact-now`).
- 5시간 한도 로컬 `HH:mm` 초기화 시각, 전체 일시 툴팁, 만료 시 자동 강제 갱신 및 서브에이전트 모델 배지.

### 변경됨
- Desktop과 Remote Web 모두 호스트 관리 네트워크 및 설정 브리지 단일 경로로 통합하고, 연결/해제 상태를 읽기 전용 안내로 표시합니다.

### 제거됨
- 플러그인 독자 원격 Sidecar URL/토큰 입력 UI, 브라우저 자격 증명 저장소 및 수동 오버레이 DOM 배치 코드.

## 호환성 및 전체 변경 이력
- **지원 환경**: Windows / macOS / Linux, Node.js `>= 20.0.0`, Extenra `>= 3.1.1`
- **전체 변경 비교**: https://github.com/jaeseongs95/antigravity-statusbar/compare/v3.2.0...v3.3.0

---

# v3.2.0 (2026-11-25)

`antigravity-statusbar` `v3.2.0` upgrades the plugin to `trustLevel: "trusted"` with an immutable static renderer bundle, adds Remote Web support via settings bridge, and fixes subagent and side-question session pinning.

## Highlights
- **Immutable Static Renderer & Settings Bridge**: Installer emits a deterministic, credential-free `runtime/statusbar-renderer.js` while Desktop Sidecar credentials flow exclusively through host `settingsBridge`, preserving SHA-256 trust pinning across restarts.
- **Remote Web Support**: Added dual-profile Desktop and Remote Web support with status-bar dock fallback and configurable Sidecar loopback port handling.
- **Subagent & Side-Question Session Pinning**: Fixed erratic cross-session metric fluctuations when viewing subagent or side-question tabs.

## Upgrading & Breaking Changes
- **One-time Trust Approval**: Because the plugin uses `trustLevel: "trusted"`, register the manifest and approve trust in the host CLI after installation.
- **Remote Build Hygiene**: Never inline desktop runtime settings snapshots when building remote artifacts.

## What's Changed

### Security
- Kept `runtime/statusbar-renderer.js` immutable and credential-free, delivering runtime Sidecar metadata atomically (`0o600`) via `settingsBridge` with standby scrubbing on shutdown.

### Added
- Support for Desktop and Remote Web profiles with anchor dock fallback and optional fixed loopback Sidecar port with automatic fallback when busy.

### Fixed
- Resolved nearest session container across main conversation, subagent, and side-question views and failed closed on unattributed subagent views to prevent cross-session metric fluctuation.

## Compatibility & Full Changelog
- **Supported Environments**: Windows / macOS / Linux, Node.js `>= 20.0.0`
- **Full Changelog**: https://github.com/jaeseongs95/antigravity-statusbar/compare/v3.1.5...v3.2.0

---

# v3.2.0 (2026-11-25)

`antigravity-statusbar` `v3.2.0`은 불변 정적 렌더러 번들 기반의 `trustLevel: "trusted"` 승격, `settingsBridge` 연동, 원격 웹 지원 및 서브에이전트·사이드 질문 세션 고정 결함 수정을 포함한 마이너 릴리즈입니다.

## 핵심 변경사항
- **불변 정적 렌더러 및 `settingsBridge` 전환**: 설치 시 결정론적 무자격증명 `runtime/statusbar-renderer.js`를 고정 생성하고, 데스크톱 Sidecar 런타임 연결 정보는 호스트 `settingsBridge`로만 전달해 재시작 후에도 SHA-256 신뢰 핀이 유지됩니다.
- **원격 웹 정식 지원**: 데스크톱과 원격 웹 이중 프로필, 상태바 독 폴백 및 선택적 고정 루프백 포트(충돌 시 자동 폴백)를 추가했습니다.
- **서브에이전트·사이드 질문 세션 고정 수정**: 서브에이전트나 사이드 질문 탭에서 병렬 에이전트 수치로 흔들리던 현상을 수정했습니다.

## 업그레이드 안내 및 호환성 변경
- **1회 신뢰 승인 필요**: `trustLevel: "trusted"` 적용에 따라 설치 후 매니페스트 등록 및 호스트 신뢰 승인이 필요합니다.
- **원격 빌드 유의 사항**: 원격 산출물 생성 시 데스크톱 런타임 설정 스냅샷을 포함하지 마세요.

## 상세 변경 내역

### 보안 강화
- `runtime/statusbar-renderer.js`를 무자격증명 불변 번들로 분리하고, 런타임 연결 정보는 `settingsBridge`에 원자적(`0o600`) 발행 및 종료 시 대기 상태 회수를 적용했습니다.

### 추가됨
- 데스크톱·원격 웹 이중 프로필 지원, 앵커 독 폴백 및 선택적 고정 루프백 포트 설정을 추가했습니다.

### 수정됨
- 메인 대화, 서브에이전트, 사이드 질문 뷰 전반에서 가장 가까운 세션 컨테이너를 정확히 식별하고 미식별 서브에이전트 뷰는 Fail-Closed 처리해 교차 오염을 차단했습니다.

## 호환성 및 전체 변경 이력
- **지원 환경**: Windows / macOS / Linux, Node.js `>= 20.0.0`
- **전체 변경 비교**: https://github.com/jaeseongs95/antigravity-statusbar/compare/v3.1.5...v3.2.0

---

# v3.1.5 (2026-11-24)

`antigravity-statusbar` `v3.1.5` isolates installer staging and backup directories outside the watched `plugins/` folder, adds cross-filesystem `EXDEV` fallback cleanup, and aligns host project references.

## Highlights
- **Zero Leftover Staging Folders**: Moved installer temporary staging and backup workspaces outside the host-watched `plugins/` directory so running Antigravity on Windows never leaves behind stranded staging folders.
- **Cross-Filesystem Reliability**: Added `EXDEV` fallback handling and bounded retry cleanup while preserving user `data/` settings even on restore failure.

## What's Changed

### Fixed
- Isolated installer staging and backup paths outside `plugins/` using same-filesystem temp directories when available and safe in-place fallback across filesystems.
- Added bounded retry cleanup for temporary installation directories while safeguarding backup data on catastrophic restore failure.

### Changed
- Aligned documentation and host CLI references with the updated host project naming.

## Compatibility & Full Changelog
- **Supported Environments**: Windows / macOS / Linux, Node.js `>= 20.0.0`
- **Full Changelog**: https://github.com/jaeseongs95/antigravity-statusbar/compare/v3.1.4...v3.1.5

---

# v3.1.5 (2026-11-24)

`antigravity-statusbar` `v3.1.5`는 설치기 스테이징·백업 디렉터리를 호스트가 감시하는 `plugins/` 외부로 격리하고, 크로스 파일시스템(`EXDEV`) 폴백과 재시도 정리를 보강한 패치 릴리즈입니다.

## 핵심 변경사항
- **스테이징 잔여 폴더 제거**: 설치기 임시 작업 폴더를 `plugins/` 외부에 생성하도록 변경해 Windows에서 Antigravity 실행 중 설치 시 잔여 스테이징 폴더가 남던 문제를 해결했습니다.
- **크로스 파일시스템 안정성 강화**: `EXDEV` 폴백과 재시도 정리를 추가하고, 복구 실패 시에도 사용자 `data/` 백업을 보존합니다.

## 상세 변경 내역

### 수정됨
- 설치 스테이징 및 백업 디렉터리를 `plugins/` 외부로 격리하고, 동일 파일시스템 원자적 교체 및 크로스 파일시스템 안전 폴백을 구현했습니다.
- 임시 작업 루트 재시도 정리를 보강하고 치명적 복구 실패 시 사용자 설정 백업을 보호하도록 수정했습니다.

### 변경됨
- 문서 및 안내의 호스트 프로젝트 명칭 참조를 최신 기준에 맞춰 정비했습니다.

## 호환성 및 전체 변경 이력
- **지원 환경**: Windows / macOS / Linux, Node.js `>= 20.0.0`
- **전체 변경 비교**: https://github.com/jaeseongs95/antigravity-statusbar/compare/v3.1.4...v3.1.5

---

# v3.1.4 (2026-11-24)

`antigravity-statusbar` `v3.1.4` adds explicit Desktop-only host profile isolation, introduces a fail-closed runtime guard for unsupported remote profiles, and refines auto-resume continuation wording to remain tool-neutral.

## Highlights
- **Desktop Profile Isolation**: Declared explicit Desktop host profile targeting and Remote Web exclusion in the manifest alongside a defense-in-depth fail-closed runtime guard.
- **Tool-Neutral Auto-Resume Prompt**: Removed assumptions of external summary artifacts from localized Korean and English auto-resume prompts.

## What's Changed

### Security
- Prevented desktop Sidecar runtime bundles from being auto-included in remote web artifacts via explicit host profile isolation and fail-closed runtime guards.

### Changed
- Updated auto-resume prompts in both English and Korean to inspect the current conversation and workspace state directly.
- Documented the manifest registration refresh step in the README.

## Compatibility & Full Changelog
- **Supported Environments**: Windows / macOS / Linux, Node.js `>= 20.0.0`
- **Full Changelog**: https://github.com/jaeseongs95/antigravity-statusbar/compare/v3.1.3...v3.1.4

---

# v3.1.4 (2026-11-24)

`antigravity-statusbar` `v3.1.4`는 데스크톱 전용 호스트 프로필 격리와 심층 방어 Fail-Closed 런타임 가드를 적용하고, 자동 재개 프롬프트를 도구 중립적으로 개선한 호환성 패치 릴리즈입니다.

## 핵심 변경사항
- **데스크톱 호스트 프로필 격리**: 매니페스트 호스트 프로필 격리와 런타임 Fail-Closed 가드를 함께 적용해 원격 산출물에 데스크톱 런타임 번들이 자동 포함되지 않도록 차단했습니다.
- **도구 중립적 자동 재개 프롬프트**: 한·영 자동 재개 안내에서 외부 요약 산출물 전제를 제거했습니다.

## 상세 변경 내역

### 보안 강화
- 데스크톱 전용 호스트 프로필 격리 선언과 미지원 원격 프로필 진입 시 Fail-Closed 차단 가드를 적용했습니다.

### 변경됨
- 영문 및 한국어 자동 재개 프롬프트가 현재 대화와 실제 작업 상태를 직접 확인해 이어가도록 개선했습니다.
- README에 매니페스트 등록 갱신 절차를 문서화했습니다.

## 호환성 및 전체 변경 이력
- **지원 환경**: Windows / macOS / Linux, Node.js `>= 20.0.0`
- **전체 변경 비교**: https://github.com/jaeseongs95/antigravity-statusbar/compare/v3.1.3...v3.1.4

---

# v3.1.3 (2026-11-24)

`antigravity-statusbar` `v3.1.3` eliminates duplicate `/compact` executions triggered when lowering the global context limit on sessions already exceeding the new limit.

## Highlights
- **No Duplicate `/compact` on Limit Lowering**: Removed premature cooldown clearing when post-compaction usage remains above a lowered limit and guarded ambiguous timeouts against duplicate fallback retries.
- **In-Flight & Out-of-Order Protection**: Protected active compaction cooldowns during settings updates, armed cooldowns on manual `/compact`, and added per-session snapshot sequence ordering.

## What's Changed

### Fixed
- Kept settlement cooldown and token-growth guards active until token usage genuinely drops below the effective limit.
- Increased compaction RPC timeout and prevented blind duplicate fallback execution on ambiguous `504`/timeout responses.
- Preserved in-flight compaction state across no-op or unrelated settings updates and armed cooldown protection on manual `/compact`.
- Added monotonic per-session snapshot sequence tracking to ignore out-of-order concurrent poll responses.

## Compatibility & Full Changelog
- **Supported Environments**: Windows / macOS / Linux, Node.js `>= 20.0.0`
- **Full Changelog**: https://github.com/jaeseongs95/antigravity-statusbar/compare/v3.1.2...v3.1.3

---

# v3.1.3 (2026-11-24)

`antigravity-statusbar` `v3.1.3`은 전역 컨텍스트 한도를 낮춘 직후 새 한도를 초과한 세션에서 `/compact`가 중복 실행되던 원인을 제거한 패치 릴리즈입니다.

## 핵심 변경사항
- **한도 하향 시 `/compact` 중복 실행 차단**: 압축 후에도 새 한도 이상일 때 쿨다운이 조기 해제되던 문제를 제거하고, 모호한 타임아웃 시 중복 폴백 재시도를 차단했습니다.
- **진행 중 압축 보호 및 역순 응답 가드**: 설정 저장 중 진행 중인 압축 쿨다운을 보존하고, 수동 `/compact`에도 쿨다운을 적용했으며, 세션별 스냅샷 순번 가드를 도입했습니다.

## 상세 변경 내역

### 수정됨
- 압축 후 토큰이 실제 유효 한도 미만으로 내려가기 전까지 안정화 쿨다운과 증가량 가드를 유지하도록 수정했습니다.
- 컴팩션 RPC 타임아웃을 상향하고 `504`·타임아웃 등 모호한 오류 시 중복 폴백 호출 및 상태 초기화를 차단했습니다.
- 설정 갱신 시 변경이 없거나 현재 압축 진행 중인 세션의 쿨다운 상태를 보존하고, 수동 `/compact` 수락 시에도 쿨다운을 무장했습니다.
- 동시 폴링의 역순 응답이 상태를 덮어쓰지 않도록 세션별 단조 순번 가드를 추가했습니다.

## 호환성 및 전체 변경 이력
- **지원 환경**: Windows / macOS / Linux, Node.js `>= 20.0.0`
- **전체 변경 비교**: https://github.com/jaeseongs95/antigravity-statusbar/compare/v3.1.2...v3.1.3

---

# v3.1.2 (2026-11-23)

`antigravity-statusbar` `v3.1.2` fixes rapid double auto-compaction and missed auto-resume on oversized (`>4MB`) sessions with long post-checkpoint processing windows.

## Highlights
- **Oversized Session Checkpoint Stability**: Widened tail step probing and retained monotonic per-session checkpoint memory so completed checkpoints never regress out of the tail window.
- **Reliable Post-Compaction Settlement & Auto-Resume**: Separated token source step tracking, preserved settlement cooldown across long compactions, guarded against out-of-order polls, and kept pending auto-resume intact during zero-step working windows.

## What's Changed

### Fixed
- Widened oversized session tail probing and added bounded monotonic checkpoint memory per session.
- Tracked estimated context window and usage metadata step indices independently so partial post-compaction metadata never leaks pre-compaction token counts.
- Preserved settlement cooldown while synthetic post-compaction readings remain active and ignored out-of-order polls with regressed step progress.
- Required real step progress before treating post-checkpoint running state as host self-resume, preserving pending auto-resume until idle.

## Compatibility & Full Changelog
- **Supported Environments**: Windows / macOS / Linux, Node.js `>= 20.0.0`
- **Full Changelog**: https://github.com/jaeseongs95/antigravity-statusbar/compare/v3.1.1...v3.1.2

---

# v3.1.2 (2026-11-23)

`antigravity-statusbar` `v3.1.2`는 `>4MB` 초대형 세션에서 발생하던 연속 자동 압축과 체크포인트 이후 무진행 작업 구간에서의 자동 재개 누락을 수정한 패치 릴리즈입니다.

## 핵심 변경사항
- **초대형 세션 체크포인트 안정화**: Tail 스텝 조회 범위를 확장하고 세션별 단조 체크포인트 캐시를 도입해 체크포인트 기준선이 역행하지 않도록 개선했습니다.
- **압축 안정화 쿨다운 및 자동 재개 보존**: 토큰 출처 스텝 분리 추적, 장기 압축 중 쿨다운 유지, 역순 폴링 가드 및 무진행 작업 중 자동 재개 예약을 보존합니다.

## 상세 변경 내역

### 수정됨
- 초대형 세션의 tail 스텝 조회 범위를 넓히고 세션별 유한 LRU 단조 체크포인트 기억을 추가했습니다.
- 컨텍스트 추정치와 사용량 메타데이터의 출처 스텝을 분리 추적해 부분 메타데이터가 압축 이전 구 토큰을 노출하지 않도록 수정했습니다.
- 합성 압축 직후 측정 구간에서 안정화 쿨다운을 유지하고, 스텝이 역행한 지연 폴링 응답을 차단했습니다.
- 스텝 텔레메트리가 존재할 때 실제 스텝 진행이 확인된 경우에만 호스트 자체 재개로 간주해 무진행 작업 구간에서 자동 재개 예약이 취소되지 않도록 수정했습니다.

## 호환성 및 전체 변경 이력
- **지원 환경**: Windows / macOS / Linux, Node.js `>= 20.0.0`
- **전체 변경 비교**: https://github.com/jaeseongs95/antigravity-statusbar/compare/v3.1.1...v3.1.2

---

# v3.1.1 (2026-11-23)

`antigravity-statusbar` `v3.1.1` fixes dropped auto-resume after mid-work auto-compaction, removes the redundant right-hand `AUX_PANE` side panel, and adds headless ephemeral 256-bit Sidecar authentication.

## Highlights
- **Reliable Mid-Work Auto-Resume**: Latched checkpoint completion state so transient post-checkpoint running frames no longer cancel pending auto-resume.
- **Headless Inline-Only Mode**: Removed the redundant `AUX_PANE` side panel while generating a per-process 256-bit ephemeral Sidecar token automatically in headless mode.

## What's Changed

### Fixed
- Tolerated transient post-checkpoint running windows before cancelling pending auto-resume unless genuine host self-resume or user intervention occurs.
- Corrected positional checkpoint step index calculation and empty status fallback handling.
- Improved continuation prompt dispatch with automatic fallback and visible error surfacing on delivery failure.

### Changed
- Disabled the redundant `AUX_PANE` side panel (`has_web_ui: false`) and added per-process 256-bit ephemeral authentication when running headless while preserving fail-closed rejection for weak explicit tokens.

## Compatibility & Full Changelog
- **Supported Environments**: Windows / macOS / Linux, Node.js `>= 20.0.0`
- **Full Changelog**: https://github.com/jaeseongs95/antigravity-statusbar/compare/v3.1.0...v3.1.1

---

# v3.1.1 (2026-11-23)

`antigravity-statusbar` `v3.1.1`은 작업 중 자동 압축 직후 자동 재개가 누락되던 결함을 수정하고, 불필요해진 우측 `AUX_PANE` 패널을 제거하며 헤드리스 256-bit 임시 토큰 인증을 도입한 패치 릴리즈입니다.

## 핵심 변경사항
- **작업 중 자동 재개 신뢰성 개선**: 체크포인트 완료 상태를 래치해 직후 일시적 실행 구간에서 자동 재개 예약이 오취소되는 문제를 수정했습니다.
- **헤드리스 인라인 전용 모드**: 우측 `AUX_PANE` 패널을 제거하고 헤드리스 기동 시 프로세스별 256-bit 임시 토큰을 자동 발급합니다.

## 상세 변경 내역

### 수정됨
- 체크포인트 완료 직후 일시적 실행 구간에서는 자동 재개 예약을 유지하고 실제 호스트 자체 재개나 수동 입력 시에만 취소하도록 수정했습니다.
- 체크포인트 스텝 인덱스 보정 및 빈 상태 문자열 폴백 처리를 개선했습니다.
- 이어하기 프롬프트 전송 실패 시 자동 폴백과 가시적 오류 상태 표기를 추가했습니다.

### 변경됨
- 중복된 우측 `AUX_PANE` 패널을 비활성화(`has_web_ui: false`)하고 헤드리스 256-bit 임시 토큰 인증을 도입했습니다(명시적 짧은 토큰은 기존과 동일하게 Fail-Closed 차단).

## 호환성 및 전체 변경 이력
- **지원 환경**: Windows / macOS / Linux, Node.js `>= 20.0.0`
- **전체 변경 비교**: https://github.com/jaeseongs95/antigravity-statusbar/compare/v3.1.0...v3.1.1

---

# v3.1.0 (2026-11-22)

`antigravity-statusbar` `v3.1.0` introduces the official Shadow DOM inline statusbar beneath the Antigravity chat input box with 4-tier context limits, 5h and weekly account quota display, custom add-on buttons, and reliability hardening across Desktop platforms.

## What's Changed

### Added
- Inline Shadow DOM statusbar beneath the chat input box with 4-tier soft context limits (session, model, default, host) and 5h/weekly quota display.
- Running-turn auto-compaction modes (`resume` and `defer`) and custom command buttons via the add-on CLI.

### Fixed
- Improved numeric limit input handling, installer atomic rollback and symlink checks, multi-session compaction lock retention, disconnect indicators, and synchronous shutdown cleanup.

---

# v3.1.0 (2026-11-22)

`antigravity-statusbar` `v3.1.0`은 Antigravity 채팅 입력창 아래에 표시되는 Shadow DOM 인라인 상태바, 4단계 컨텍스트 한도, 5시간·주간 계정 할당량, 커스텀 애드온 버튼 및 전반적인 안정성 개선을 제공합니다.

## 상세 변경 내역

### 신규 기능
- 채팅 입력창 하단 Shadow DOM 인라인 상태바, 4단계 소프트 컨텍스트 한도(세션·모델·기본·호스트) 및 5시간·주간 할당량 표시를 추가했습니다.
- 작업 중 자동 압축 모드(`resume` / `defer`) 및 애드온 CLI 커스텀 명령 버튼을 추가했습니다.

### 버그 수정
- 숫자 한도 입력 검증, 설치기 원자적 롤백·심볼릭링크 검사, 다중 세션 압축 락 유지, 연결 끊김 표시 및 동기 종료 정리를 개선했습니다.

- **Full Changelog / 전체 변경 비교**: https://github.com/jaeseongs95/antigravity-statusbar/compare/v3.0.0...v3.1.0

---

# v3.0.0 (2026-11-19)

`antigravity-statusbar` `v3.0.0` is a clean-slate rebuild as an official Antigravity native plugin and local Sidecar without modifying host binaries.

## Upgrading & Breaking Changes
- Removed legacy pre-v3 host-patching and script-injection mechanisms. Remove any pre-v3 scripts before installing `v3.0.0`.

## What's Changed

### Security
- Adopted text-only DOM rendering, strict Content Security Policy, authenticated local Sidecar endpoints, and session-scoped isolation.

### Changed
- Rebuilt on a vendor-neutral native plugin architecture with per-session and default soft context limits, atomic settings persistence, and deterministic shutdown cleanup.

---

# v3.0.0 (2026-11-19)

`antigravity-statusbar` `v3.0.0`은 호스트 바이너리를 수정하지 않는 공식 Antigravity 네이티브 플러그인 및 로컬 Sidecar 구조로 전면 재구축한 릴리즈입니다.

## 업그레이드 안내 및 호환성 변경
- 구버전 호스트 패치 및 스크립트 주입 방식을 전면 제거했습니다. `v3.0.0` 설치 전 기존 구버전 스크립트를 정리해 주세요.

## 상세 변경 내역

### 보안 강화
- 텍스트 전용 DOM 렌더링, 엄격한 Content Security Policy, 인증 기반 로컬 Sidecar API 및 세션 단위 격리를 적용했습니다.

### 개선 및 변경
- 벤더 중립 네이티브 플러그인 아키텍처로 재구축하여 세션별·기본 소프트 컨텍스트 한도, 원자적 설정 저장 및 일관된 종료 정리를 제공합니다.

- **Full Changelog / 전체 변경 비교**: https://github.com/jaeseongs95/antigravity-statusbar/compare/v1.3.26...v3.0.0
