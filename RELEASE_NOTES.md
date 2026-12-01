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
- Extenra `3.5.0` 이상에서는 테마 변경 시 토큰 CSS를 수동 재결합·재주입하지 않고 호스트의 자동 Shadow DOM 토큰 동기화를 사용합니다.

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
  - Replaces `addon-manifest.v2.json` with least-privilege `addon-manifest.v3.json` (`schemaVersion: 3`, `apiVersion: 3`, `compatibility.minHostVersion: "3.1.1"`, `permissions.net`, `settingsBridge`, and the `host.statusbar` service declaration).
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
  - `addon-manifest.v2.json`을 최소 권한 `addon-manifest.v3.json`(`schemaVersion: 3`, `apiVersion: 3`, `compatibility.minHostVersion: "3.1.1"`, `permissions.net`, `settingsBridge`, `host.statusbar` 서비스 선언)으로 교체했습니다.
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
`antigravity-statusbar` `v3.1.0` introduces the official **`AddonManifest.v2` Shadow DOM Inline Statusbar** directly beneath the Antigravity chat input box (with `AUX_PANE` retained as a lightweight fallback), 4-tier context limits (`session > model > default > host`), 5h & weekly account quota display, editable `/compact` prompt, `StatusbarAddon.v1` custom command buttons, and comprehensive reliability hardening verified on 2-OS CI.

### 2. Key Enhancements & Fixes
- **Mid-Work Auto-Compaction Continuity**: Added `autoCompactWhileRunning` (`'resume'` default / `'defer'`) so running sessions can either auto-resume safely after compaction or defer compaction until idle.
- **Input & Persistence Reliability**: Switched numeric limit inputs to text with numeric validation, hardened installer symlink and atomic rollback handling, and moved add-on updates into atomic lock-guarded patches.
- **State Machine & Transport Stability**: Preserved per-session compaction locks across multi-session polling, narrowed retry conditions to avoid timeout amplification, guarded against transient null telemetry ticks, and excluded subagent cascades from background sweeps by default.
- **UI, Focus & Teardown Improvements**: Added synchronous shutdown cleanup, fixed quota bucket labeling and rounding, improved disconnect visibility and Shadow DOM outside-click handling, preserved modal focus across polls, and added real-browser E2E coverage on CI.

---

## [한국어] `v3.1.0` 릴리즈 노트

### 1. 개요
`antigravity-statusbar` `v3.1.0`은 Antigravity 채팅 입력창 바로 아래에 렌더링되는 공식 **`AddonManifest.v2` Shadow DOM 인라인 상태바**(우측 `AUX_PANE` 폴백 유지), 4단계 컨텍스트 한도(`현재 세션 > 모델별 전역 > 일괄 전역 > 호스트 기본값`), 5시간·주간 계정 한도 표시, 편집 가능한 `/compact` 요약 문구, `StatusbarAddon.v1` 커스텀 버튼 및 전반적인 안정성 보강을 제공합니다.

### 2. 주요 개선 및 수정
- **작업 중 자동 압축 연속성 개선**: `autoCompactWhileRunning` (`'resume'` 기본값 / `'defer'`) 정책을 도입해 실행 중 자동 압축 후 안전 재개 또는 턴 완료 후 지연 압축을 지원합니다.
- **입력 및 영속 저장 안정화**: 한도 입력칸의 숫자 검증을 보강하고, 설치기 심볼릭링크·원자적 롤백 처리 및 애드온 변경의 파일 락 기반 원자적 패치를 적용했습니다.
- **상태 머신 및 전송 계층 안정화**: 다중 세션 폴링 중 압축 락 보존, 타임아웃 재시도 증폭 방지, 일시적 빈 텔레메트리 응답 가드 및 백그라운드 스윕의 서브에이전트 기본 제외를 적용했습니다.
- **UI·포커스·종료 정리 개선**: 동기 종료 정리, 할당량 버킷 표기·반올림 보정, 연결 끊김 표시, Shadow DOM 외부 클릭·모달 포커스 보존 및 2-OS 실브라우저 E2E CI 검증을 추가했습니다.

---

# Release Notes — `v3.0.0` (2026-11-19)

> **Document Policy / 문서 작성 기준**
> - This single release note contains both the **English** and **Korean (한국어)** editions inline (never separated by external links).
> - Maintain a formal, objective technical tone throughout both editions.

---

## [English] `v3.0.0` Release Notes

### 1. Summary
`antigravity-statusbar` `v3.0.0` is a clean-slate rebuild implemented as an official **Antigravity Native Plugin + Auxiliary Pane Sidecar** using a vendor-neutral architecture. It delivers real-time context window usage, prompt cache hit ratio, 5h/7d account quota, per-session and default soft context limits (`32K`–`980K`), one-click `/compact`, detailed token breakdown, and `EN`/`KO` locale toggling without modifying any host binaries.

### 2. Breaking Changes & Migration Guide
- **Removed legacy host-patching and script-injection mechanisms** in favor of the official native plugin architecture.
- Remote Control Web support has been decoupled into a separate project.
- **Migration**: Remove any legacy pre-v3 scripts, then install the official native plugin via `npm ci --omit=dev && npm run install-plugin` and enable **Antigravity Statusbar** in Plugins Manager.

### 3. Key Improvements
- Deterministic listener, timer, and child-process lifecycle cleanup on plugin disposal.
- Incremental text-only DOM rendering with strict Content Security Policy and authenticated local Sidecar endpoints.
- Per-session and default soft context limits without mutating global host engine flags.
- Bounded per-session state caches and cross-process atomic settings persistence.
- Strict session isolation across concurrent snapshot, compaction, and settings updates.

---

## [한국어] `v3.0.0` 릴리즈 노트

### 1. 개요
`antigravity-statusbar` `v3.0.0`은 호스트 바이너리를 수정하지 않는 공식 **Antigravity 네이티브 플러그인 + 보조패널 Sidecar** 구조로 재구축한 버전입니다. 실시간 컨텍스트 사용량, 프롬프트 캐시 적중률, 5시간·주간 계정 할당량, 세션별·기본 소프트 컨텍스트 한도(`32K`–`980K`), 원클릭 `/compact`, 토큰 상세 내역, `EN`/`KO` 언어 전환을 제공합니다.

### 2. 호환성 및 마이그레이션 안내
- **구버전 호스트 패치 및 스크립트 주입 방식을 전면 제거**하고 공식 네이티브 플러그인 아키텍처로 전환했습니다.
- 원격 웹 지원은 별도 프로젝트로 분리했습니다.
- **마이그레이션**: 구버전 v2 이하 스크립트를 정리한 뒤 `npm ci --omit=dev && npm run install-plugin`으로 공식 네이티브 플러그인을 설치하고 Plugins Manager에서 **Antigravity Statusbar**를 활성화하세요.

### 3. 주요 개선 사항
- 플러그인 종료 시 리스너·타이머·자식 프로세스의 일관된 정리.
- 텍스트 전용 증분 DOM 렌더링, 엄격한 CSP 및 인증 기반 로컬 Sidecar API 적용.
- 전역 호스트 플래그 변경 없이 동작하는 세션별·기본 소프트 컨텍스트 한도.
- 세션별 상태 캐시 상한 및 크로스 프로세스 원자적 설정 저장.
- 스냅샷·압축·설정 갱신 전반의 엄격한 세션 격리.
