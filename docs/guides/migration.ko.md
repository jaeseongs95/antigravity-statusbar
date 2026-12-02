# 마이그레이션 가이드

[English](migration.md) · [문서 목차](../guide.ko.md)

이 가이드는 제거된 `window.statusbarAddons` 전역에서 피어 플러그인을 이전하는 방법과 구버전 v2·v3 이전 설치를 최신 `AddonManifest.v3` 플러그인으로 업그레이드하는 절차를 안내합니다.

## 사전 요구사항

- [Extenra](https://github.com/jaeseongs95/extenra) `3.9.2` 이상
- `antigravity-statusbar` `3.8.0` 이상 (피어 `window.statusbarAddons` 전역은 `v3.5.2`에서 제거됨)

## 피어 플러그인을 `window.statusbarAddons`에서 이전하기

`v3.5.2`부터 `antigravity-statusbar`는 `window.statusbarAddons` 전역을 제공하지 않습니다. 피어 플러그인은 Extenra의 권한 검증 기반 상태 항목 API를 사용해야 합니다.

1. 피어 플러그인의 `addon-manifest.v3.json`에 `statusItems: true`를 선언합니다.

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

2. `npm ci --omit=dev`와 `npm run install-plugin`을 실행해 최신 플러그인을 설치합니다. 설치기는 `~/.gemini/config/plugins/antigravity-statusbar/data/settings.json`을 보존하고 업그레이드 시 구 `addon-manifest.v2.json`을 자동 정리합니다.
3. 새 `addon-manifest.v3.json`을 등록하고 신뢰 핀을 승인합니다.

   ```bash
   node bin/addon-host.js --register ~/.gemini/config/plugins/antigravity-statusbar/addon-manifest.v3.json
   node bin/addon-host.js trust approve antigravity-statusbar
   ```

4. 기존 `settings.json`에 레거시 `compactPrompt` 값이 남아 있어도 수동 편집은 필요하지 않습니다. 설정 저장소는 다른 한도와 버튼을 유지한 채 `compactPrompt`를 자동으로 `""`로 정규화합니다.

## 검증

1. `node bin/addon-host.js --status`를 실행해 `activeAddons`에 `antigravity-statusbar`가 `"trustLevel": "trusted"`로 표시되는지 확인합니다.
2. Antigravity 데스크톱을 재시작하고 피어 플러그인의 상태 항목이 별도 폴백 바 없이 상태바 내부에 렌더링되는지 확인합니다.
