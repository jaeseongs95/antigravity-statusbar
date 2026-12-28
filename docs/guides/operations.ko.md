# 운영 가이드

**한국어** | [English](operations.md) · [문서 목차](../guide.ko.md)

이 가이드는 `antigravity-statusbar` 운영 중 자주 수행하는 커스텀 버튼 관리, 설정 백업·복구, 자동 압축 모드 설정 및 장애 대응 절차를 안내합니다.

## 사전 요구사항

- `~/.gemini/config/plugins/antigravity-statusbar`에 설치된 `antigravity-statusbar` 플러그인
- Node.js `24.0.0` 이상

## 커스텀 상태바 버튼 관리

`settings.json`을 수동 편집하지 않고 `scripts/statusbar-addon.mjs` CLI로 영속 커스텀 버튼을 추가·토글·삭제·조회합니다.

1. 등록된 버튼 목록 조회:

   ```bash
   node ~/.gemini/config/plugins/antigravity-statusbar/scripts/statusbar-addon.mjs list
   ```

2. 버튼 추가 또는 수정:

   ```bash
   node ~/.gemini/config/plugins/antigravity-statusbar/scripts/statusbar-addon.mjs add \
     --id plan \
     --label plan \
     --command "/plan" \
     --description "계획 모드 시작" \
     --order 100 \
     --source agent
   ```

3. 버튼 비활성화 또는 재활성화:

   ```bash
   node ~/.gemini/config/plugins/antigravity-statusbar/scripts/statusbar-addon.mjs toggle --id plan --enabled false
   ```

4. 버튼 제거:

   ```bash
   node ~/.gemini/config/plugins/antigravity-statusbar/scripts/statusbar-addon.mjs remove --id plan
   ```

전체 CLI 플래그와 제약 조건은 [CLI 레퍼런스](../reference/cli.ko.md)를 참고하세요.

## 설정 백업 및 복구

모든 사용자 설정, 컨텍스트 한도, 영속 커스텀 버튼은 `~/.gemini/config/plugins/antigravity-statusbar/data/settings.json`에 저장됩니다.

### 백업

CLI 일괄 작업이 실행 중이지 않을 때 `settings.json`을 안전한 위치로 복사합니다.

```bash
cp ~/.gemini/config/plugins/antigravity-statusbar/data/settings.json ./statusbar-settings.backup.json
```

### 복구

1. Sidecar가 설정 파일에 쓰지 않도록 Antigravity 데스크톱을 종료합니다.
2. 백업 파일을 `~/.gemini/config/plugins/antigravity-statusbar/data/settings.json`에 덮어씁니다.
3. Antigravity 데스크톱을 다시 실행합니다.

`settings.json`이 손상된 경우 저장소는 파일 잠금 안에서 손상 파일을 `settings.json.corrupt.<timestamp>`로 자동 백업하고 기본 설정으로 복구합니다.

## 작업 중 자동 압축 모드 설정

1. 상태바의 설정(`⚙`) 아이콘을 클릭하거나 **Settings → 상태바**를 엽니다.
2. **자동 압축**을 활성화합니다.
3. **작업 중 자동 압축 방식**에서 원하는 정책을 선택합니다.
   - **즉시 압축 후 자동 재개** (`resume`): 한도 도달 시 즉시 압축하고 세션이 `IDLE`로 안정화되면 가드된 이어하기 메시지를 1회 전송합니다.
   - **턴 완료 후 압축** (`defer`): 진행 중인 턴이 완료될 때까지 대기한 뒤 압축합니다.

서브에이전트 보호 및 서킷 브레이커 동작 원리는 [핵심 개념](../architecture/concepts.ko.md)을 참고하세요.

## 검증

저장된 설정과 버튼이 정상 조회되는지 확인합니다.

```bash
node ~/.gemini/config/plugins/antigravity-statusbar/scripts/statusbar-addon.mjs list
```

출력 JSON에서 `"ok": true`와 기대하는 `addons` 목록이 반환되는지 확인합니다.

## 문제 해결

| 증상 / 오류 코드 | 원인 | 해결 방법 |
| --- | --- | --- |
| 상태바에 `재연결 중...` 또는 `대기 중` 표시 | 헤드리스 Sidecar가 종료되었거나 `settingsBridge`에 활성 포트가 기록되지 않았습니다. | Plugins Manager에서 **Antigravity Statusbar** 활성화 여부를 확인하고 Antigravity 데스크톱을 재시작합니다. |
| `STORAGE_LOCK_TIMEOUT` | 다른 프로세스가 재시도 시간 이상 설정 잠금을 점유했습니다. | 동시 실행 중인 CLI 명령이 끝난 뒤 재시도하고, Sidecar 프로세스가 없을 때만 잔여 `.lock` 디렉터리를 정리합니다. |
| `SESSION_MISMATCH` | 텔레메트리 응답의 세션 ID가 요청한 세션 ID와 일치하지 않습니다. | 대상 대화 탭을 다시 클릭해 활성 `data-cascade-id`를 갱신합니다. |
| 할당량 수치가 즉시 갱신되지 않음 | 초기화 시각 전 단기 캐시에서 응답이 반환되었습니다. | 상태바의 5시간 또는 주간 할당량 영역을 클릭해 강제 갱신(`{ forceRefresh: true }`)을 실행합니다. |
| `ERR_NET_UNAVAILABLE` | 호스트 컨텍스트가 `ctx.net.fetch`(`localLoopback`) 권한을 부여하지 않았습니다. | Extenra에 `addon-manifest.v4.json`을 재등록하고 신뢰 핀을 승인합니다. |
| `ERR_UNSUPPORTED_NODE_VERSION` | 현재 Node.js 런타임 버전이 `24.0.0` 미만입니다. | Node.js를 v24 LTS 이상으로 업그레이드한 뒤 Antigravity 데스크톱을 재시작하거나 CLI 명령을 다시 실행합니다. |
