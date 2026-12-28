# 설치 및 업그레이드 가이드

**한국어** | [English](installation.md) · [문서 목차](../guide.ko.md)

이 가이드는 Antigravity 데스크톱에 `antigravity-statusbar`를 설치하거나 업그레이드하고, Extenra를 통해 원격 웹과 연동하는 절차를 설명합니다.

## 사전 요구사항

- Node.js `24.0.0` 이상
- Antigravity 데스크톱에 설치된 [Extenra](https://github.com/jaeseongs95/extenra) `6.1.0` 이상
- Antigravity 플러그인 디렉터리(기본값 `~/.gemini/config/plugins`) 쓰기 권한

## 데스크톱 설치 또는 업그레이드

1. 저장소를 클론합니다(외부 런타임 `npm` 의존성이 없으므로 별도 패키지 설치가 필요하지 않습니다).

   ```bash
   git clone https://github.com/jaeseongs95/antigravity-statusbar.git
   cd antigravity-statusbar
   ```

   기존 클론을 업그레이드하는 경우 설치기를 실행하기 전에 대상 릴리즈 태그를 가져와 체크아웃합니다.

2. *(선택)* 파일을 쓰지 않고 설치 대상을 미리 확인합니다.

   ```bash
   node scripts/install-plugin.mjs --dry-run
   ```

3. `~/.gemini/config/plugins/antigravity-statusbar` 경로에 플러그인을 설치합니다.

   ```bash
   npm run install-plugin
   ```

   설치기는 기존 `data/settings.json`을 보존하고 자격증명이 없는 결정론적 모듈형 `runtime/renderer/` 번들을 생성합니다(구버전 `addon-manifest.v2.json`, `addon-manifest.v3.json`, `runtime/statusbar-renderer.js`도 자동 정리합니다). 사용자 지정 설치 경로 옵션은 [CLI 레퍼런스](../reference/cli.ko.md)를 참고하세요.

4. Extenra 설치 디렉터리에서 매니페스트를 등록하고 Merkle SHA-256 신뢰 핀을 승인합니다.

   ```bash
   node bin/addon-host.js --register ~/.gemini/config/plugins/antigravity-statusbar/addon-manifest.v4.json
   node bin/addon-host.js trust approve antigravity-statusbar
   ```

5. Antigravity 데스크톱을 재시작하고 **Plugins Manager**에서 **Antigravity Statusbar**가 활성화되어 있는지 확인합니다.

## 데스크톱 내장 업데이트 (Extenra `v6.1.0+`)

Extenra `v6.1.0+` 환경에 설치된 경우 **설정 → 상태바 → 업데이트** 카드나 `check-updates` 명령으로 체크섬 검증 GitHub 릴리즈(`antigravity-statusbar-v<version>.tar.gz` + `SHA256SUMS.txt`)를 확인할 수 있습니다. `antigravity-statusbar`는 `trusted` 애드온이므로 Extenra에서 호스트의 명시적 승인이 필요하며, **데스크톱 설정 → 애드온 관리**에서 업데이트를 승인·설치한 뒤 렌더러 번들 해시가 변경된 경우 `node bin/addon-host.js trust approve antigravity-statusbar` 실행 후 Antigravity 데스크톱을 다시 로드합니다.

## 원격 웹 페어링 (선택)

`antigravity-statusbar`는 원격 웹에서 별도의 URL·토큰 입력 화면을 두지 않고 Extenra의 중앙 관리형 Remote Host Bridge를 사용합니다.

1. 설정 스냅샷을 포함하지 않고 Extenra 원격 웹 번들을 다시 빌드합니다.

   ```bash
   node bin/addon-host.js --build-remote --out-dir ~/.gemini/antigravity/remote-dist
   ```

   데스크톱 `settingsBridge` 파일에는 실행별 로컬 루프백 런타임 메타데이터가 담기므로 `--include-settings-snapshots` 옵션은 사용하지 마세요.

2. Antigravity 데스크톱의 **Settings → Addon Manager**에서 **Remote Host Bridge**를 활성화합니다.
3. Antigravity 원격 웹의 **Addons → Host Bridge** 탭에서 1회 페어링을 완료합니다.

## 검증

1. 정적 렌더러 번들의 결정론적 빌드 상태를 확인합니다.

   ```bash
   node scripts/build-renderer.mjs --check
   ```

2. Extenra가 설치된 매니페스트를 검증하고 활성 애드온으로 인식하는지 확인합니다.

   ```bash
   node bin/addon-host.js --validate ~/.gemini/config/plugins/antigravity-statusbar/addon-manifest.v4.json
   node bin/addon-host.js --status
   ```

   두 명령 모두 종료 코드 `0`으로 완료되고 `"ok": true`와 `activeAddons`의 `"pluginId": "antigravity-statusbar"` 항목이 출력되어야 합니다.

## 문제 해결

| 증상 / 오류 | 원인 | 해결 방법 |
| --- | --- | --- |
| Sidecar 또는 CLI가 `ERR_UNSUPPORTED_NODE_VERSION`으로 종료됨 | Node.js 버전이 최소 요구사항(`>= 24.0.0`) 미만입니다. | Node.js `24.0.0` LTS 이상으로 업그레이드한 뒤 `npm run install-plugin`을 다시 실행합니다. |
| 업그레이드 후 플러그인이 로드되지 않음 | 정적 렌더러 SHA-256 해시가 변경되어 재승인이 필요합니다. | `node bin/addon-host.js trust approve antigravity-statusbar` 실행 후 Antigravity를 새로고침합니다. |
| `Refusing to install over symlink destination` | 대상 플러그인 또는 `data/` 경로가 심볼릭링크입니다. | 심볼릭링크를 실제 디렉터리로 교체한 뒤 다시 설치합니다. |
| 원격 웹에 `Host Bridge 미연결` 표시 | Remote Host Bridge가 꺼져 있거나 미페어링 상태입니다. | 데스크톱 설정에서 **Remote Host Bridge**를 켜고 원격 웹 **Addons → Host Bridge**에서 페어링합니다. |
