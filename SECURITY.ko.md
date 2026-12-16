# 보안 정책 (Security Policy)

[English](SECURITY.md) | **한국어**

**보안 취약점은 절대 공개 GitHub Issue, Pull Request 또는 Discussion에 등록하지 마십시오.**

## 지원 버전

아래 표에 표시된 버전에 대해서만 보안 업데이트를 제공합니다. 지원이 종료된 버전을 사용 중인 경우 최신 지원 버전으로 업그레이드하시기 바랍니다.

| 버전 | 보안 지원 여부 |
| --- | :---: |
| `6.0.x` | 지원 |
| `< 6.0.0` | 미지원 |

## 취약점 제보 방법

반드시 GitHub **비공개 취약점 제보(Private Vulnerability Reporting)**를 이용해 주십시오.

1. 저장소의 **Security** 탭 → **Advisories** → **Report a vulnerability** (`https://github.com/jaeseongs95/antigravity-statusbar/security/advisories/new`)로 이동합니다.
2. 신속한 확인과 재현을 위해 아래 정보를 함께 기재해 주세요.
   - 영향받는 버전 및 실행 환경 (운영체제, Node.js 버전, Extenra 호스트 버전, 데스크톱·원격 웹 구분)
   - 취약점 유형 및 예상 영향 범위
   - 최소 재현 절차 및(가능한 경우) 권장 완화 방안

## 책임 있는 공개(Coordinated Disclosure) 절차

1. **접수 확인**: 제보 접수 후 영업일 기준 5일 이내 확인 회신을 목표로 합니다.
2. **비공개 검증 및 패치**: 비공개 공간에서 재현·수정·회귀 검증을 완료하고 패치 릴리즈를 준비합니다.
3. **배포 및 안내**: 패치 버전이 공개된 이후 공격 청사진이나 내부 구현 경로를 노출하지 않는 고수준 릴리즈 노트로 업그레이드를 권장하며, 필요한 경우 GitHub Security Advisory(GHSA)를 게시합니다(제보자가 원할 경우 크레딧 표기).

## 범위 안내

- **적용 범위**: 본 저장소에서 배포하는 `AddonManifest.v4` 모듈형 렌더러 번들(`runtime/renderer/`) 및 격리 경계, 로컬 헤드리스 Sidecar HTTP API(`127.0.0.1`), 호스트 브로커 루프백 리스 인증, 무비밀 `settingsBridge` 탐색 메타데이터 처리, 원자적 설정 저장소, CLI 스크립트, 릴리즈 아카이브 패키저 및 플러그인 설치기.
- **적용 제외**: 지원 종료 버전(`< 6.0.0`), 사용자가 임의로 수정한 설치본, 또는 본 저장소 통제 범위 밖의 서드파티 호스트·외부 런타임 자체 결함. 방어 문서 개선에 도움이 되는 제보는 언제든 환영합니다.

신뢰 경계에 대한 아키텍처 설명은 [아키텍처 및 신뢰 경계](docs/architecture/overview.ko.md)를 참고하세요.
