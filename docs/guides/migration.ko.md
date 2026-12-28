# 마이그레이션 가이드

**한국어** | [English](migration.md) · [문서 목차](../guide.ko.md)

이 가이드는 `v6.1.0`(Extenra `v6.1.0` 인터페이스 계약, `AnalyzerPolicyV1` 및 `AddonManifest.v4` 모듈형 렌더러 번들)으로 업그레이드하는 절차, 제거된 `window.statusbarAddons` 전역에서 피어 플러그인을 이전하는 방법, 구버전 v2·v3 설치에서 업그레이드하는 절차를 안내합니다.

## 사전 요구사항

- Node.js `24.0.0` 이상
- [Extenra](https://github.com/jaeseongs95/extenra) `6.1.0` 이상
- `antigravity-statusbar` `6.1.0` 이상 (피어 `window.statusbarAddons` 전역은 `v3.5.2`에서 제거됨)

## `v6.0.x`에서 `v6.1.0`으로 업그레이드하기

`v6.1.0`은 **Extenra `6.1.0` 이상**에 맞춰 `AnalyzerPolicyV1` 교차 모듈 정적 분석 0진단 준수, closed Shadow DOM 오버레이 격리, 호스트 내부 DOM 마커 의존 제거, 그리고 네이티브 Node `require()` 호환을 위한 `runtime/renderer/package.json` 명시적 CommonJS 선언이 포함된 13개 파일 모듈형 `runtime/renderer/` 번들을 반영합니다.

1. 데스크톱 Extenra 호스트를 `v6.1.0` 이상으로 업그레이드합니다(`node bin/addon-host.js --upgrade`).
2. `npm run install-plugin`으로 `antigravity-statusbar` `v6.1.0`을 설치합니다(기존 `data/settings.json`은 그대로 보존됩니다).
3. 갱신된 Merkle SHA-256 신뢰 핀을 1회 승인합니다.

   ```bash
   node bin/addon-host.js trust approve antigravity-statusbar
   ```

4. Antigravity 데스크톱을 재시작하고 원격 웹 사용 시 원격 웹 번들을 다시 빌드합니다(`node bin/addon-host.js --build-remote --out-dir ~/.gemini/antigravity/remote-dist`).

## `v5.x`에서 `v6.0.0`으로 업그레이드하기

`v6.0.0`은 **Extenra `6.0.0` 이상**에 맞춰 모듈형 `AddonManifest.v4` 계약(`schemaVersion: 4`, `apiVersion: 3`, `entry.rendererBundle = { rootDir: "runtime/renderer", entryFile: "index.js", format: "cjs" }`, Merkle SHA-256 `integrity.rendererBundleSha256`)을 채택하며, 단일 파일 `runtime/statusbar-renderer.js` 패키징을 대체합니다.

1. 실행 환경의 Node.js 버전이 `24.0.0` 이상인지 확인합니다(`node -v`).
2. 데스크톱 Extenra 호스트를 `v6.0.0` 이상으로 업그레이드합니다(`node bin/addon-host.js --upgrade`). Extenra `v6.0.0`은 `AddonManifest.v4` 전용 런타임이며 `trust-policy.json`을 `schemaVersion: 2`로 전환합니다.
3. `npm run install-plugin`으로 `antigravity-statusbar` `v6.0.0`을 설치합니다. 설치기는 기존 `data/settings.json`을 보존하고 12개 파일의 모듈형 `runtime/renderer/` 번들을 생성하며 구 `addon-manifest.v2.json`, `addon-manifest.v3.json`, `runtime/statusbar-renderer.js`를 자동 정리합니다.
4. `addon-manifest.v4.json`을 등록하고 새 Merkle SHA-256 신뢰 핀을 1회 승인합니다.

   ```bash
   node bin/addon-host.js --register ~/.gemini/config/plugins/antigravity-statusbar/addon-manifest.v4.json
   node bin/addon-host.js trust approve antigravity-statusbar
   ```

5. Antigravity 데스크톱을 재시작하고 원격 웹 사용 시 원격 웹 번들을 다시 빌드합니다(`node bin/addon-host.js --build-remote --out-dir ~/.gemini/antigravity/remote-dist`). 기존 `data/settings.json` 설정과 커스텀 버튼은 별도 마이그레이션 없이 그대로 유지됩니다.

## `v3.x` / `v4.x`에서 업그레이드하기 (이전 `v5.0.0` 기준 참고)

`v5.0.0`은 Node.js **`24.0.0` 이상**을 요구하며, **Extenra `5.0.0` 이상**(`AddonManifest.v3` 단일 런타임, `settingsBridge.rejectSecrets: true` 기본 거부, 무토큰 호스트 리스 브로커 인증, `permissions.services.provide` 무조건 강제, `ctx.security.sanitizeError` 기반 구조화 오류 진단)과 `compatibility.minHostVersion`을 정렬했습니다.

1. 실행 환경의 Node.js 버전이 `24.0.0` 이상인지 확인합니다(`node -v`). `24` 미만 버전에서는 `ERR_UNSUPPORTED_NODE_VERSION` 오류와 함께 즉시 중단(fail-fast)됩니다.
2. 데스크톱 Extenra 호스트를 `v5.0.0` 이상으로 업그레이드하고(`node bin/addon-host.js --upgrade`) 연결된 원격 웹 유저스크립트·확장 번들을 다시 빌드합니다(Extenra `v5.0.0`에서 북마클릿과 레거시 v1/v2 매니페스트 지원이 제거됨).
3. `npm run install-plugin`(또는 **설정 → 애드온 관리** 업데이트)으로 `antigravity-statusbar` `v5.0.0`을 설치한 뒤 변경된 정적 렌더러 SHA-256 신뢰 핀을 1회 재승인합니다.

   ```bash
   node bin/addon-host.js trust approve antigravity-statusbar
   ```

4. Antigravity 데스크톱을 재시작하고 원격 웹 사용 시 원격 웹 번들을 다시 빌드합니다(`node bin/addon-host.js --build-remote --out-dir ~/.gemini/antigravity/remote-dist`). 기존 `data/settings.json` 설정과 커스텀 버튼은 별도 마이그레이션 없이 그대로 유지됩니다.

## 피어 플러그인을 `window.statusbarAddons`에서 이전하기

`v3.5.2`부터 `antigravity-statusbar`는 `window.statusbarAddons` 전역을 제공하지 않습니다. 피어 플러그인은 Extenra의 권한 검증 기반 상태 항목 API를 사용해야 합니다.

1. 피어 플러그인의 `addon-manifest.v4.json`에 `statusItems: true`를 선언합니다.

   ```json
   {
     "permissions": {
       "ui": {
         "statusItems": true
       }
     }
   }
   ```

2. `window.statusbarAddons.register(...)` 호출을 `ctx.ui.registerStatusItem(...)`로 교체합니다.

   ```js
   const item = ctx.ui.registerStatusItem({
     id: 'my-plugin-toggle',
     label: 'My Plugin',
     tooltip: '패널 열기/닫기',
     align: 'right',
     priority: 90,
     onClick: (ev) => {
       // 사용자 클릭 처리 (shiftKey, ctrlKey, metaKey, altKey, itemId, pluginId)
     },
   });

   // 라벨이나 배지 갱신:
   item.update({ badge: 'ON' });

   // 플러그인 종료 시 정리:
   item.dispose();
   ```

3. `window.statusbarAddons.unregister(...)` 및 `window.statusbarAddons.list(...)` 참조를 제거합니다. 플러그인이 언로드되면 Extenra가 등록된 상태 항목을 자동으로 정리합니다.

`host.statusbar` 위임 스키마와 수량 제한은 [API 레퍼런스](../reference/api.ko.md)를 참고하세요.

## 구버전 v2 또는 v3 이전 설치에서 업그레이드하기

1. Extenra에서 구버전 매니페스트 등록을 해제합니다.

   ```bash
   node bin/addon-host.js --unregister antigravity-statusbar
   ```

2. `npm run install-plugin`을 실행해 외부 런타임 의존성이 없는 최신 플러그인을 설치합니다. 설치기는 `~/.gemini/config/plugins/antigravity-statusbar/data/settings.json`을 보존하고 업그레이드 시 구 `addon-manifest.v2.json`, `addon-manifest.v3.json`, `runtime/statusbar-renderer.js`를 자동 정리합니다.
3. 새 `addon-manifest.v4.json`을 등록하고 신뢰 핀을 승인합니다.

   ```bash
   node bin/addon-host.js --register ~/.gemini/config/plugins/antigravity-statusbar/addon-manifest.v4.json
   node bin/addon-host.js trust approve antigravity-statusbar
   ```

4. 기존 `settings.json`에 레거시 `compactPrompt` 값이 남아 있어도 수동 편집은 필요하지 않습니다. 설정 저장소는 다른 한도와 버튼을 유지한 채 `compactPrompt`를 자동으로 `""`로 정규화합니다.

## 검증

1. `node bin/addon-host.js --status`를 실행해 `activeAddons`에 `antigravity-statusbar`가 `"trustLevel": "trusted"`로 표시되는지 확인합니다.
2. Antigravity 데스크톱을 재시작하고 피어 플러그인의 상태 항목이 별도 폴백 바 없이 상태바 내부에 렌더링되는지 확인합니다.
