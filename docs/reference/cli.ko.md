# CLI 레퍼런스

**한국어** | [English](cli.md) · [문서 목차](../guide.ko.md)

이 레퍼런스는 `antigravity-statusbar`에 포함된 모든 CLI 스크립트의 명령어, 플래그, 기본값 및 종료 코드를 정의합니다. 모든 CLI 스크립트와 로컬 Sidecar는 **Node.js `24.0.0` 이상**을 요구하며 미지원 런타임에서는 `ERR_UNSUPPORTED_NODE_VERSION`으로 즉시 종료합니다.

## `scripts/install-plugin.mjs`

기존 `data/` 설정 디렉터리를 보존하고 결정론적 모듈형 `runtime/renderer/` 번들을 생성하며 구버전 `addon-manifest.v2.json`, `addon-manifest.v3.json`, `runtime/statusbar-renderer.js`를 정리하면서 Antigravity 플러그인 디렉터리에 설치합니다.

```bash
node scripts/install-plugin.mjs [--target <dir>] [--dry-run]
```

| 플래그 | 자료형 | 기본값 | 설명 |
| --- | --- | --- | --- |
| `--target <dir>` | path | `$ANTIGRAVITY_PLUGINS_DIR/antigravity-statusbar` 또는 `~/.gemini/config/plugins/antigravity-statusbar` | 설치 대상 디렉터리 (`-` 시작 경로 및 널 바이트 거부). |
| `--dry-run` | boolean | `false` | 디스크에 쓰지 않고 설치 대상 경로와 복사 항목 목록만 출력합니다. |

### 종료 코드

| 코드 | 의미 |
| :---: | --- |
| `0` | 설치 또는 드라이런 성공; `stdout`으로 JSON 결과 출력. |
| `1` | 심볼릭링크 대상 감지, 잘못된 `--target` 또는 파일시스템 오류; `stderr`로 오류 출력. |

## `scripts/build-renderer.mjs`

결정론적이고 자격증명이 없는 `AddonManifest.v4` 모듈형 렌더러 번들(`runtime/renderer/`)을 생성하거나 검증하고 `addon-manifest.v4.json`의 `integrity.rendererBundleSha256`을 동기화합니다.

```bash
node scripts/build-renderer.mjs [--out <dir> | --out-dir <dir>] [--manifest <file>] [--no-sync-manifest] [--check]
```

| 플래그 | 자료형 | 기본값 | 설명 |
| --- | --- | --- | --- |
| `--out <dir>` / `--out-dir <dir>` | path | `runtime/renderer` | 출력 디렉터리 경로 (`-` 시작 경로, 널 바이트, 비안전 Windows/UNC 경로 및 심볼릭링크·정션 조상 거부). |
| `--manifest <file>` | path | `addon-manifest.v4.json` | `integrity.rendererBundleSha256`을 동기화하거나 검증할 매니페스트 파일 경로. |
| `--no-sync-manifest` | boolean | `false` | `addon-manifest.v4.json`을 수정하지 않고 결정론적 렌더러 번들만 생성합니다. |
| `--check` | boolean | `false` | 파일을 쓰지 않고 결정론적 출력 여부, 디스크 파일 일치 및 `addon-manifest.v4.json` Merkle SHA-256을 검증합니다. |

### 종료 코드

| 코드 | 의미 |
| :---: | --- |
| `0` | 번들 생성 또는 검증 성공; `stdout`으로 JSON 메타데이터(`ok`, `check`, `outDir`, `fileCount`, `bytes`, `sha256`, `rendererBundleSha256`, `files`) 출력. |
| `1` | 잘못된 플래그, 비결정론적 출력(`ERR_NON_DETERMINISTIC_RENDERER_BUNDLE`), 번들 디렉터리 누락(`ERR_RENDERER_BUNDLE_MISSING`), 디스크/매니페스트 불일치(`ERR_RENDERER_BUNDLE_OUT_OF_SYNC` / `ERR_MANIFEST_INTEGRITY_DRIFT`) 또는 파일 쓰기 오류. |

## `scripts/pack-release.mjs`

Extenra `v6.1.0+` 무결성 검증 업데이트용 크로스 OS 결정론적 릴리즈 아카이브(`antigravity-statusbar-v<version>.tar.gz`)와 체크섬 파일(`SHA256SUMS.txt`)을 생성하거나 검증합니다.

```bash
node scripts/pack-release.mjs [--out-dir <dir>] [--check]
```

| 플래그 | 자료형 | 기본값 | 설명 |
| --- | --- | --- | --- |
| `--out-dir <dir>` | path | `dist/release` | 출력 디렉터리 (`-` 시작 경로, 널 바이트, UNC·장치·드라이브 상대 경로 및 심볼릭링크·정션 조상 거부). |
| `--check` | boolean | `false` | 디스크에 쓰지 않고 메모리에서 아카이브 결정성을 이중 검증한 뒤 메타데이터를 출력합니다. |

### 종료 코드

| 코드 | 의미 |
| :---: | --- |
| `0` | 아카이브 및 체크섬 파일 생성 또는 검증 성공; `stdout`으로 JSON 메타데이터(`ok`, `check`, `version`, `fileCount`, `archiveName`, `archivePath`, `archiveBytes`, `archiveSha256`, `checksumName`, `checksumPath`, `checksumContent`) 출력. |
| `1` | 잘못된 플래그, 비안전·심볼릭 경로, 매니페스트 버전 불일치, 유효하지 않은 아카이브 엔트리·체크섬 파일명 또는 비결정론적 출력 오류. |

## `scripts/statusbar-addon.mjs`

파일 잠금으로 보호되는 `data/settings.json`에서 영속 커스텀 버튼과 런타임 버튼 비활성화 목록을 관리합니다.

```bash
node scripts/statusbar-addon.mjs <action> [flags]
```

### 동작 (Actions)

| 동작 | 별칭 | 필수 플래그 | 선택 플래그 | 설명 |
| --- | --- | --- | --- | --- |
| `list` | *(생략 시 기본값)* | — | `--data-dir` | 영속 커스텀 버튼 목록(`addons`)과 `disabledRuntimeAddonIds`를 조회합니다. |
| `add` | `upsert` | `--id`, `--label`, `--command` | `--description`, `--slot`, `--order`, `--enabled`, `--source`, `--data-dir` | 영속 커스텀 명령 버튼을 추가하거나 갱신합니다. |
| `toggle` | — | `--id`, `--enabled` | `--runtime`, `--data-dir` | 영속 버튼(또는 `--runtime` 지정 시 런타임 버튼)의 활성화 상태를 전환합니다. |
| `remove` | `delete` | `--id` | `--data-dir` | 지정한 ID의 영속 커스텀 버튼을 삭제합니다. |

### 플래그

| 플래그 | 자료형 | 기본값 | 제약 조건 |
| --- | --- | --- | --- |
| `--data-dir <dir>` | path | `$ANTIGRAVITY_PLUGIN_DATA_DIR` 또는 `~/.gemini/config/plugins/antigravity-statusbar/data` | 널 바이트가 없는 비어 있지 않은 경로. |
| `--id <id>` | string | — | `/^[A-Za-z0-9][A-Za-z0-9_-]{0,47}$/` 일치; 선두 `-`/`_` 및 프로토타입 예약 키 거부. |
| `--label <text>` | string | — | 버튼에 표시되는 1–24자 문자열. |
| `--command <cmd>` | string | — | 버튼 클릭 시 전송되는 1–500자 명령. |
| `--description <text>` | string | `""` | 툴팁과 설정 상세에 표시되는 최대 120자 설명. |
| `--slot <side>` | enum | `right` | `left` 또는 `right`. |
| `--order <num>` | number | `100` | `-999..999` 범위의 유한 숫자 (오름차순 정렬). |
| `--enabled <bool>` | enum | `true` (`add`) / 필수 (`toggle`) | `true`, `false`, `1`, `0` 중 하나. |
| `--source <src>` | enum | `agent` | `agent`, `plugin`, `user` 중 하나. |
| `--runtime` | boolean | `false` | `toggle` 실행 시 `disabledRuntimeAddonIds`를 대상으로 지정합니다. |

### 종료 코드

| 코드 | 의미 |
| :---: | --- |
| `0` | 명령 성공; `stdout`으로 `"ok": true` JSON 출력. |
| `1` | 알 수 없는 동작·플래그, 유효성 검증 실패 또는 잠금 오류; `stderr`로 오류 출력. |

## npm 스크립트 (`package.json`)

| 스크립트 | 실행 명령 | 용도 |
| --- | --- | --- |
| `npm start` | `node sidecars/statusbar/main.mjs` | 헤드리스 로컬 Sidecar를 직접 실행합니다. |
| `npm run build:renderer` | `node scripts/build-renderer.mjs` | 모듈형 `runtime/renderer/` 번들을 다시 빌드하고 `addon-manifest.v4.json` Merkle SHA-256을 동기화합니다. |
| `npm run pack:release` | `node scripts/pack-release.mjs` | 결정론적 릴리즈 `.tar.gz` 아카이브와 `SHA256SUMS.txt`를 생성합니다. |
| `npm run install-plugin` | `node scripts/install-plugin.mjs` | 기본 플러그인 디렉터리에 플러그인을 설치합니다. |
| `npm test` | `node --test ...` | 정적·단위·통합·보안·실브라우저 E2E 테스트 전체를 실행합니다. |
