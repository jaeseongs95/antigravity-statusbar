# Antigravity Statusbar 시작하기

**한국어** | [English](getting-started.md) · [문서 목차](../guide.ko.md)

이 튜토리얼에서는 `antigravity-statusbar`를 설치하고 Extenra에 등록·승인한 뒤, Antigravity 데스크톱 채팅 입력창 아래에 실시간 컨텍스트 사용량과 할당량이 표시되는지 확인합니다.

## 사전 요구사항

- Windows, macOS 또는 Linux
- Node.js `24.0.0` 이상
- [Extenra](https://github.com/jaeseongs95/extenra) `6.1.0` 이상이 설치된 Antigravity 데스크톱

## 1단계: 플러그인 설치

저장소를 클론하고 외부 런타임 의존성 없이 동작하는 플러그인 설치 스크립트를 실행합니다.

```bash
git clone https://github.com/jaeseongs95/antigravity-statusbar.git
cd antigravity-statusbar
npm run install-plugin
```

정상 출력 예시:

```json
{
  "installed": true,
  "dryRun": false,
  "mode": "atomic-rename",
  "destDir": "~/.gemini/config/plugins/antigravity-statusbar"
}
```

Windows에서 Antigravity가 실행 중인 동안 설치하면 `mode`가 `"in-place-fallback"`으로 출력되며 기존 사용자 설정(`data/`)이 보존됩니다.

## 2단계: Extenra 등록 및 신뢰 승인

Extenra 설치 디렉터리에서 설치된 매니페스트를 등록하고 SHA-256 해시를 승인합니다.

```bash
node bin/addon-host.js --register ~/.gemini/config/plugins/antigravity-statusbar/addon-manifest.v4.json
node bin/addon-host.js trust approve antigravity-statusbar
```

## 3단계: 플러그인 활성화 및 화면 확인

1. Antigravity 데스크톱을 재시작합니다.
2. **Plugins Manager**에서 **Antigravity Statusbar**를 활성화합니다.
3. 대화를 열고 채팅 입력창 바로 아래의 상태바를 확인합니다.

다음 요소가 표시되면 정상입니다.

- 현재 토큰 수, 유효 한도, 사용률 (예: `48.2K / 200K (24%)`)
- 프롬프트 캐시 적중률
- 로컬 `HH:mm` 초기화 시각이 포함된 5시간 할당량 및 주간 할당량
- `[ compact ]` 버튼 및 설정(`⚙`) 아이콘

## 4단계: Extenra 호스트 상태 검증

읽기 전용 상태 확인 명령을 실행합니다.

```bash
node bin/addon-host.js --status
```

출력 JSON의 `activeAddons`에 `"pluginId": "antigravity-statusbar"`가 있고 `approvedTrustPins`에 일치하는 `rendererBundleSha256` 항목이 존재하는지 확인합니다.

## 다음 단계

- [핵심 개념](../architecture/concepts.ko.md)에서 4단계 컨텍스트 한도와 서브에이전트 보호 자동 압축 원리를 확인하세요.
- [운영 가이드](../guides/operations.ko.md)에서 커스텀 버튼 추가 및 설정 백업·복구 절차를 확인하세요.
- [설정 레퍼런스](../reference/configuration.ko.md)에서 전체 환경변수와 `settings.json` 스키마를 확인하세요.
