# 문서 목차

**한국어** | [English](guide.md) · [README](../README.ko.md)

목적에 맞는 문서를 선택해 확인하세요. 각 문서는 Diátaxis 4분면 원칙에 따라 하나의 역할에 집중합니다.

## 튜토리얼 (따라 하며 배우기)

- [시작하기](tutorials/getting-started.ko.md) — `antigravity-statusbar`를 설치하고 Extenra 신뢰 핀을 승인한 뒤 실시간 컨텍스트·할당량 표시를 확인합니다.

## 실전 가이드 (특정 과업 해결)

- [설치 가이드](guides/installation.ko.md) — 데스크톱 설치, 업그레이드, SHA-256 신뢰 승인 및 원격 웹 페어링 절차.
- [운영 가이드](guides/operations.ko.md) — 커스텀 버튼 관리, 설정 백업·복구 및 문제 해결 방법.
- [마이그레이션 가이드](guides/migration.ko.md) — 구버전 v2 또는 `window.statusbarAddons`에서 이전하는 절차.

## 레퍼런스 (정확한 기술 명세)

- [CLI 레퍼런스](reference/cli.ko.md) — 설치기, 렌더러 빌더, 애드온 CLI 명령어, 플래그 및 종료 코드 명세.
- [설정 레퍼런스](reference/configuration.ko.md) — 환경변수, `settings.json` 스키마, 한도 범위 및 매니페스트 설정.
- [API 레퍼런스](reference/api.ko.md) — 로컬 Sidecar HTTP 엔드포인트, `host.statusbar` 계약 및 도메인 오류 코드.

## 개념 및 아키텍처 (설계 배경 이해)

- [핵심 개념](architecture/concepts.ko.md) — 4단계 소프트 컨텍스트 한도, 무응답 `/compact`, 서브에이전트 보호 및 가드된 자동 재개 원리.
- [아키텍처 및 신뢰 경계](architecture/overview.ko.md) — 헥사고날 모듈 경계, 3-Tier UI 구조, 데이터 흐름 및 보안 경계.
- [아키텍처 결정 기록(ADR)](architecture/decisions/README.md) — 주요 설계 결정의 불변 이력.
- [보안 정책](../SECURITY.ko.md) — 보안 지원 버전 및 비공개 취약점 제보 절차.
