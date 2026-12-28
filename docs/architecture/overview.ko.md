# 아키텍처 및 신뢰 경계

**한국어** | [English](overview.md) · [문서 목차](../guide.ko.md)

## 배경

`antigravity-statusbar`는 호스트 바이너리를 패치하거나 전역 호스트 엔진 플래그를 수정하지 않고 Antigravity 데스크톱과 원격 웹에서 실시간 세션 텔레메트리, 소프트 컨텍스트 한도, 원클릭 컴팩션을 제공합니다. 헥사고날(Ports & Adapters) 아키텍처와 Extenra의 `AddonManifest.v4` 모듈형 API-First 런타임을 결합해 설계했습니다.

## 구성요소 개요

```mermaid
flowchart TB
  subgraph Renderer["Extenra 격리 렌더러 (Shadow DOM)"]
    Bar["Tier-3 인라인 상태바 캔버스"]
    Overlays["Tier-1/2 설정 · 팝오버 · 모달"]
    Broker["host.statusbar 비공개 브로커"]
  end

  subgraph Host["Extenra 호스트 (데스크톱 · 원격 웹 브리지)"]
    Net["ctx.net.fetch (localLoopback)"]
    SB["ctx.settingsBridge"]
    Upd["ctx.updates (데스크톱 업데이트)"]
    SIR["내부 상태 항목 레지스트리"]
  end

  subgraph Sidecar["헤드리스 로컬 Sidecar (127.0.0.1)"]
    HTTP["인증 기반 POST /api/* 서버"]
    Core["벤더 중립 코어 서비스 · 정책"]
    LS["Language Server Connect RPC 어댑터"]
    Store["원자적 잠금 보호 설정 저장소"]
  end

  Bar --> Net
  Overlays --> Net
  Overlays --> Upd
  Bar --> SB
  SIR --> Broker
  Net --> HTTP
  HTTP --> Core
  Core --> LS
  Core --> Store
  HTTP --> SB
```

### 계층 분리

- **벤더 중립 코어 (`src/core/`)**: 순수 자바스크립트 도메인 모델, 4단계 컨텍스트 정책, 자동 압축 상태 머신, 도메인 오류 코드, 포트 계약을 포함합니다. 파일시스템 I/O, 환경변수 직접 접근, 벤더 고유 식별자를 일절 포함하지 않습니다.
- **저장소 어댑터 (`src/adapters/storage/`)**: 외부 의존성 없는 Node.js 내장 크로스 프로세스 원자적 디렉터리 잠금과 임시 파일 원자적 쓰기(`fs-atomic-lock.mjs`, `0o600`, `fsync: true`), 복제 격리 기반 파일 상태(`stat`) 읽기 캐시 및 손상 파일 자동 복구로 `settings.json`을 관리합니다.
- **Antigravity · Extenra 어댑터 (`src/adapters/antigravity/`)**: Language Server Connect RPC 전송(HTTP Keep-Alive 풀링 및 선형 시간 스트림 프레이밍), 텔레메트리 매핑(선형 시간 서브에이전트 부모 인덱싱 및 단기 IDLE 캐시), 컴팩션 전송, 헤드리스 로컬 HTTP Sidecar 및 모듈형 `AddonManifest.v4` 렌더러(`runtime/renderer/`)를 구현합니다.

### 3-Tier API-First UI

- **Tier 1 (호스트 관리 페이지·명령)**: Extenra 헤더 `[ 한국어 | EN ]` 토글과 연동되는 통합 설정 페이지(데스크톱 `ctx.updates` 상태·확인·적용 카드, 원격 웹 `ctx.ui.openHostBridgeDialog()` 원클릭 연결 버튼, `ctx.ui.confirm()` 기반 커스텀 버튼 삭제 확인, `ctx.files.exportText()`/`importText()` 기반 설정 JSON 백업·복원 포함), 전역 명령(`open-settings`, `open-global-limits`, `refresh-quota`, `compact-now`, `check-updates`, `copy-summary`, 원격 웹 전용 `open-host-bridge`), `ctx.security.redactText()`로 마스킹된 바로가기 액션 포함 토스트 알림(`ctx.ui.showToast({ action })`)을 등록합니다.
- **Tier 2 (호스트 관리 오버레이·모달)**: 컨텍스트 상세·설정 팝오버(`ctx.clipboard.writeText()` 기반 상태 요약 원클릭 복사 포함)와 전역 컨텍스트 한도 모달을 Extenra 호스트 오버레이 서피스에서 ID 기반 인플레이스 DOM 갱신으로 렌더링하여 실시간 폴링 중에도 포커스된 입력칸이 초기화되지 않도록 유지합니다.
- **Tier 3 (인라인 캔버스)**: Extenra의 `--ag-*` 시맨틱 테마 토큰만 사용하는 배타적 Shadow DOM 상태바를 채팅 입력창 아래에 마운트하며, `ctx.lifecycle.whenDomReady()`로 초기 로딩 시점을 조율하고 호스트 관리 `ctx.dom.observeMutations()`(IME 조합 유예·편집/호스트 소유 변이 필터링)와 `ctx.dom.isElementInsideIgnored()`로 DOM 생명주기를 안전하게 추적합니다.

## 신뢰 경계

- **호스트–렌더러 경계**: 모듈형 `runtime/renderer/` 번들(CommonJS 모듈 + 불변 JSON 디스크립터)은 자격증명이 없는 결정론적 디렉터리로 빌드되어 로드 전 도메인 분리 Merkle SHA-256(`integrity.rendererBundleSha256`)과 `trust-policy.json` `schemaVersion: 2` 신뢰 핀으로 검증됩니다. 실행 시점 루프백 탐색 메타데이터(`baseUrl` 및 비비밀 `instanceId`)만 `rejectSecrets: true`가 적용된 `ctx.settingsBridge`(데스크톱 원자적 `0o600` 파일, 원격 웹 Host Bridge)로 전달되며 Sidecar 종료 시 `standby`로 회수됩니다.
- **렌더러–피어 플러그인 경계**: 상태바는 배타적 Shadow DOM 슬롯에서 동작하며 공유 `window` API 전역을 노출하지 않습니다. 모든 제어 버튼은 실제 사용자 입력만 허용하며, 피어 상태 항목은 Extenra 호스트 내부 `host.statusbar` 브로커(`allowedCallers: []`, `visibility: 'host-only'`)를 통해 수량 제한과 읽기 전용 좌표 정보만으로 연동됩니다.
- **렌더러–Sidecar 경계**: 루프백 포트 할당 권한은 Extenra 호스트(`>= 6.1.0`)가 단독 소유합니다. 렌더러는 데스크톱과 원격 웹 모두에서 `ctx.net.resolvePort('antigravity-sidecar')`로 호스트 할당 오리진을 조회하고 모든 Sidecar 요청을 무토큰 브로커 모드의 `ctx.net.fetch`로 전송하며(미제공 시 `ERR_BROKER_NET_FETCH_REQUIRED` / `ERR_NET_UNAVAILABLE`로 안전 차단), 데스크톱 포트 충돌 시 횟수·쿨다운이 제한된 `ctx.net.allocatePort('antigravity-sidecar', { forceRotate: true })`로 자동 복구합니다. Sidecar는 호스트가 할당한 리스 포트의 `127.0.0.1`에만 바인딩하며(호스트 리스 회전 시 무중단 재바인딩), 정확한 바인딩 포트 `Host`·`Origin` 검증, `/api/*` `POST` 전용, 브로커 요청에 대한 Fail-Closed 호스트 리스 인증(`403 FORBIDDEN_LEASE`, 단독 로컬 호출은 256비트 상수 시간 토큰 인증), `16 KB` 본문 상한을 강제합니다.
- **파일시스템 격리 경계**: 런타임 게시, 설정 저장소, 플러그인 설치 및 릴리즈 패키징(`scripts/pack-release.mjs`)은 읽기·쓰기 전에 심볼릭링크, 조상 디렉터리 NTFS 정션, 경로 이탈, UNC·장치·드라이브 상대 경로, 예약된 호스트 파일명 및 널 바이트를 차단합니다.

## 설계 트레이드오프

- **동적 스크립트 재작성 대신 불변 모듈형 번들 + 무비밀 `settingsBridge` 및 호스트 브로커 리스 채택**: 불변 모듈형 렌더러 코드(`runtime/renderer/`)와 실행 시점 루프백 탐색 메타데이터(`rejectSecrets: true`)를 분리하고 루프백 인증을 Extenra 호스트 소유 포트 리스 브로커에 위임함으로써, 렌더러나 브리지 파일에 베어러 토큰을 두지 않고도 재시작 전반의 Merkle SHA-256 신뢰 핀 무결성을 보장합니다. 대신 업그레이드 시 1회 신뢰 승인과 Extenra `>= 6.1.0` 환경이 필요합니다. 자세한 내용은 [ADR-0001](decisions/0001-immutable-static-renderer-and-settings-bridge.md), [ADR-0004](decisions/0004-tokenless-broker-lease-and-secret-free-bridge.md), [ADR-0005](decisions/0005-modular-renderer-bundle-addon-manifest-v4.md) 및 [ADR-0006](decisions/0006-extenra-v610-interface-contracts-and-analyzer-policy.md)를 참고하세요.
- **사용자 지정 요약 문구 대신 순수 무응답 `/compact` 강제**: 추가 미캐시 응답 턴과 토큰 소모를 원천 제거하는 대신 `/compact` 뒤 사용자 지정 텍스트 첨부를 지원하지 않습니다. 자세한 내용은 [ADR-0002](decisions/0002-pure-silent-compact-without-trailing-prompt.md)를 참고하세요.
- **공유 전역 객체 대신 호스트 내부 `host.statusbar` 브로커 채택**: 피어 플러그인이 Extenra `ctx.ui.registerStatusItem`을 사용하도록 강제해 공유 렌더러 영역의 권한 격리를 유지하는 대신 레거시 비인증 전역을 제거했습니다. 자세한 내용은 [ADR-0003](decisions/0003-host-brokered-status-items-without-world-globals.md)을 참고하세요.
