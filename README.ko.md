# Antigravity Statusbar

[English](README.md) | **한국어**

> Antigravity 데스크톱과 원격 웹에서 실시간 컨텍스트 사용량, 프롬프트 캐시 적중률, 로컬 시각 기반 5시간·주간 한도, 서브에이전트 보호, 4단계 소프트 컨텍스트 한도, 무응답 원클릭 `/compact`를 제공하는 공식 네이티브 플러그인입니다.

[![CI](https://img.shields.io/github/actions/workflow/status/jaeseongs95/antigravity-statusbar/ci.yml?branch=main&style=flat-square)](https://github.com/jaeseongs95/antigravity-statusbar/actions)
[![Release](https://img.shields.io/github/v/release/jaeseongs95/antigravity-statusbar?style=flat-square)](https://github.com/jaeseongs95/antigravity-statusbar/releases)
[![License](https://img.shields.io/github/license/jaeseongs95/antigravity-statusbar?style=flat-square)](LICENSE)

```mermaid
flowchart LR
  UI["인라인 상태바\n(데스크톱 · 원격 웹)"] -->|"ctx.net.fetch +\nctx.settingsBridge"| Host["Extenra 호스트 브로커"]
  Host -->|"루프백 POST /api/*\n호스트 리스 인증"| Sidecar["헤드리스 로컬 Sidecar"]
  Sidecar --> LS["Antigravity\nLanguage Server"]
  Sidecar --> Store["원자적 JSON\n설정 저장소"]
```

## 주요 기능

- **실시간 컨텍스트 및 캐시 지표**: 세션별 토큰 사용량, 유효 한도, 사용률, 프롬프트 캐시 적중률을 세션 간 엄격 격리로 표시합니다.
- **로컬 시각 기반 5시간·주간 한도**: 5시간 잔여 한도와 로컬 `HH:mm` 초기화 시각, 주간 한도 툴팁을 표시하며 초기화 경과·포커스·클릭 시 자동 갱신합니다.
- **4단계 소프트 컨텍스트 한도 (`32K`–`980K`)**: 전역 호스트 엔진 플래그를 변경하지 않고 `현재 세션 > 모델별 전역 > 일괄 전역 > 호스트 기본값` 우선순위로 한도를 적용합니다.
- **서브에이전트 보호 자동 압축 및 무응답 `/compact`**: 서브에이전트 세션을 자동 압축에서 제외하고 자식 서브에이전트 실행 중에는 부모 세션 자동 압축을 지연하며, `resume`·`defer` 모드와 추가 응답 턴 없는 순수 `/compact`를 지원합니다.
- **3-Tier Extenra `AddonManifest.v4` UI 및 내장 업데이트 상태**: Merkle SHA-256 무결성이 검증되는 모듈형 CommonJS + 불변 JSON 번들(`runtime/renderer/`), 호스트 설정 헤더 `[ 한국어 | EN ]` 언어 전환과 연동되는 통합 설정 페이지, Shadow DOM 컨텍스트 상세 팝오버, 전역 한도 모달, Extenra `ctx.updates` 업데이트 확인·호스트 승인 안내 및 `host.statusbar` 피어 플러그인 상태 항목을 제공합니다.

## 사전 요구사항

- **운영체제**: Windows, macOS 또는 Linux
- **런타임**: Node.js `24.0.0` 이상
- **호스트**: Antigravity 데스크톱에 설치된 [Extenra](https://github.com/jaeseongs95/extenra) `6.1.0` 이상

## 설치

```bash
git clone https://github.com/jaeseongs95/antigravity-statusbar.git
cd antigravity-statusbar
npm run install-plugin
```

정상 설치 시 출력 예시:

```json
{
  "installed": true,
  "dryRun": false,
  "destDir": "~/.gemini/config/plugins/antigravity-statusbar"
}
```

## 빠른 시작

1. Extenra 설치 디렉터리에서 매니페스트를 등록하고 SHA-256 신뢰 핀을 승인합니다.

   ```bash
   node bin/addon-host.js --register ~/.gemini/config/plugins/antigravity-statusbar/addon-manifest.v4.json
   node bin/addon-host.js trust approve antigravity-statusbar
   ```

2. Antigravity 데스크톱을 재시작하고 Plugins Manager에서 **Antigravity Statusbar**를 활성화합니다. 채팅 입력창 아래에 실시간 컨텍스트 사용량, 캐시 적중률, 할당량 및 `[ compact ]` 버튼이 표시됩니다.

3. *(선택)* CLI로 커스텀 명령 버튼을 추가할 수 있습니다.

   ```bash
   node ~/.gemini/config/plugins/antigravity-statusbar/scripts/statusbar-addon.mjs add \
     --id plan --label plan --command "/plan" --description "계획 모드 시작"
   ```

원격 웹 연동과 상세 검증 절차는 [시작하기 튜토리얼](docs/tutorials/getting-started.ko.md)과 [설치 가이드](docs/guides/installation.ko.md)를 참고하세요.

## 주요 설정

| 옵션 / 환경변수 | 필수 | 기본값 | 설명 |
| --- | :---: | --- | --- |
| `ANTIGRAVITY_PLUGIN_DATA_DIR` | 아니오 | `~/.gemini/config/plugins/antigravity-statusbar/data` | `settings.json` 저장 경로 |
| `ANTIGRAVITY_ADDON_HOST_DATA_DIR` | 아니오 | `~/.gemini/antigravity` | `settingsBridge` 런타임 메타데이터용 호스트 데이터 경로 |
| `STATUSBAR_SIDECAR_PORT` | 아니오 | 호스트 할당 리스 (폴백 `18910`) | 루프백 포트 명시 재정의(`1024`–`65535`, `0` 지정 시 OS 임시 포트); 미지정 시 Extenra `v6.1.0+` 호스트 할당 리스 사용 |

모든 환경변수, `settings.json` 스키마 및 한도 범위는 [설정 레퍼런스](docs/reference/configuration.ko.md)에서 확인하세요.

## 보안 모델

- **호스트 바이너리 무변조**: 호스트 바이너리 패치나 전역 엔진 플래그 수정 없이 공식 Antigravity 네이티브 플러그인과 로컬 헤드리스 Sidecar로 동작합니다.
- **Merkle SHA-256 신뢰 핀 및 무비밀 브리지**: 설치되는 모듈형 `runtime/renderer/` 번들은 결정론적이고 자격증명이 포함되지 않으며 `integrity.rendererBundleSha256`(`extenra-renderer-bundle-v1`)으로 봉인됩니다. 실행 시점 루프백 탐색 메타데이터(`baseUrl` 및 비비밀 `instanceId`)만 `rejectSecrets: true`가 적용된 `settingsBridge`에 원자적(`0o600`)으로 기록되고 종료 시 `standby`로 초기화됩니다.
- **호스트 중계 기반 엄격 격리**: Sidecar API는 `127.0.0.1` 전용으로 바인딩되며 `POST` 전용·정확한 루프백 `Host` 검증·Extenra 브로커 경로의 호스트 리스 인증(`403 FORBIDDEN_LEASE`, 단독 로컬 호출은 256비트 토큰 검증) 및 Extenra `ctx.net.fetch` 브로커를 통해서만 통신합니다. 피어 플러그인은 `ctx.ui.registerStatusItem(...)`으로만 연동됩니다.

자세한 신뢰 경계는 [아키텍처 및 신뢰 경계](docs/architecture/overview.ko.md)를, 취약점 제보 및 지원 버전 정책은 [보안 정책](SECURITY.ko.md)을 참고하세요.

## 문서 안내

| 문서 | 설명 |
| --- | --- |
| [문서 목차](docs/guide.ko.md) | 튜토리얼·가이드·레퍼런스·아키텍처 전체 안내 |
| [시작하기](docs/tutorials/getting-started.ko.md) | 설치부터 첫 동작 확인까지 단계별 실습 |
| [설치 가이드](docs/guides/installation.ko.md) | 데스크톱 설치, 업그레이드, 신뢰 승인 및 원격 웹 페어링 |
| [운영 가이드](docs/guides/operations.ko.md) | 커스텀 버튼 관리, 설정 백업·복구 및 문제 해결 |
| [마이그레이션 가이드](docs/guides/migration.ko.md) | 구버전 v2 또는 `window.statusbarAddons`에서 이전하는 절차 |
| [CLI 레퍼런스](docs/reference/cli.ko.md) | 설치기, 번들 빌더, 애드온 CLI 명령어 및 옵션 명세 |
| [설정 레퍼런스](docs/reference/configuration.ko.md) | 환경변수, `settings.json` 스키마 및 한도 제약 |
| [API 레퍼런스](docs/reference/api.ko.md) | 로컬 Sidecar API, `host.statusbar` 계약 및 오류 코드 |
| [아키텍처 및 신뢰 경계](docs/architecture/overview.ko.md) | 구성요소 구조, 데이터 흐름 및 보안 경계 해설 |
| [보안 정책](SECURITY.ko.md) | 보안 지원 버전 및 비공개 취약점 제보 절차 |
| [릴리즈 노트](https://github.com/jaeseongs95/antigravity-statusbar/releases) | 버전별 변경 이력 및 업그레이드 안내 |

## 개발 및 테스트

런타임, 렌더러 번들 빌드, 플러그인 설치 및 릴리즈 패키징은 **외부 npm 의존성이 전혀 없으며**(`"dependencies": {}`), `npm ci` 없이 Node.js `24.0.0` 이상에서 바로 실행할 수 있습니다.

```bash
git clone https://github.com/jaeseongs95/antigravity-statusbar.git
cd antigravity-statusbar
npm run build:renderer
node scripts/install-plugin.mjs --dry-run
node scripts/pack-release.mjs --check
```

자동화 테스트 스위트(`npm test`) 실행 시에는 `~/.npmrc`에 설정된 사설 스코프 npm 레지스트리를 통해 `@jaeseongs95/veridger-test-adapter` 개발 의존성을 설치해야 합니다.

```bash
npm ci --ignore-scripts
npm test
```

## 라이선스

MIT 라이선스를 따릅니다. 자세한 내용은 [LICENSE](LICENSE)를 확인하세요.
