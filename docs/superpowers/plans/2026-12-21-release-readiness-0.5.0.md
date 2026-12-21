# 0.5.0 릴리스 전 품질·안정화 개선 Implementation Plan

> **For agentic workers:** Use superpowers:executing-plans and follow each checkbox in order.

**Goal:** 0.5.0 정식 릴리스 전 트리거·렌더러 안정화, 영문 UI(#19), 실물 macOS 패키징 검증과 `develop` → `main` 배포를 완료한다.

**Architecture:** 메인 프로세스의 트리거·파일 조회 경계를 보강하고, 순수 공유 유틸(`src/shared/viewer.ts`)과 의존성 없는 `src/renderer/i18n/` 모듈을 추가해 렌더러·사이트·Node 테스트가 공존하게 한다.

**Tech Stack:** Electron 45.2.3, TypeScript 5.9.3, esbuild 0.25.11, electron-builder 27.0.0-alpha.18, Node 22/26

**Spec:** [2026-12-21-release-readiness-0.5.0-design.md](../specs/2026-12-21-release-readiness-0.5.0-design.md)

## Global Constraints

- `/Users/myeonggi/Desktop/project/reverse engineering anything/OCTO-CREW` 워크트리가 `develop`을 사용 중이므로 이 워크스페이스에서 `git checkout develop`을 실행하지 않는다.
- 새 의존성을 추가하지 않고, 실제 계정·키체인·Mail·마이크를 사용하지 않는다.
- `develop` → `main` PR 병합 시 `--delete-branch`를 쓰지 않는다.
- CI(`macos-15`, `en-US`) 호환을 위해 `test/composer.ts`와 `test/electron.ts` 초기 픽스처는 `language: 'ko'`로 고정한 뒤 영문 전환을 별도로 검증한다.

## Tasks

### Task 1: 트리거·웹훅 수명주기와 오류 처리
- [x] `test/triggers.test.ts`에 멀티바이트 UTF-8 분할, 64 KiB 초과 `413`, 런타임 감시 오류, GitHub 폴링 오류/복구, 중복 폴링 방지 테스트를 추가하고 실패를 확인한다.
- [x] `src/main/triggers.ts`와 `src/main/main.ts`(`registerTriggers`, `will-quit`)를 수정한다.
- [x] `npm run typecheck && npx tsx --test test/triggers.test.ts test/main.test.ts test/turns.test.ts` 통과 후 커밋한다. (`a6046d9`)

### Task 2: 차트 다크모드, 캐시 정리, HTML 미리보기 격리
- [x] `test/rich.test.ts`를 추가하고 실패를 확인한다.
- [x] `src/shared/viewer.ts`, `src/main/main.ts`(`readFile`), `src/renderer/rich.ts`, `src/renderer/app.ts`, `test/electron.ts`를 수정한다. (스크립트 차단 `sandbox=""` 오프라인 CSP 및 문서 시작부 `<!doctype>` 기준 삽입 보강 포함)
- [x] `npm run typecheck && npm test && npm run build && npm run test:electron` 통과 후 커밋한다. (`78a7144`, `1ae68af`)

### Task 3: 영문 UI(i18n) 지원 (#19)
- [x] `src/shared/types.ts`, `src/shared/schedule.ts`, `src/shared/memory.ts`, `src/main/store.ts`, `src/main/main.ts`에 `language` 설정과 로케일 인자를 추가한다.
- [x] `src/renderer/i18n/{ko,en,index}.ts`를 만들고 10개 렌더러 모듈을 전환한다.
- [x] `test/i18n.test.ts`, `test/turns.test.ts`, `test/composer.ts`, `test/electron.ts`를 갱신해 `typecheck`, `test`, `build`, `test:electron`, `site` 통과 후 커밋한다. (`dc2aa26`)

### Task 4 & 5: 버전 `0.5.0`, 문서 동기화, 실물 macOS 패키징 검증
- [x] `npm version 0.5.0 --no-git-tag-version` 및 `scripts/release.ts check` 확인. (`version=0.5.0`)
- [x] `npm audit --audit-level=low`, 전체 검사, `CSC_LINK='' APPLE_ID='' npm run dist`로 DMG/ZIP/서명/SHA-512/내장 바이너리를 검증한 뒤 임시 폴더와 `dist/` 정리.
- [x] `README.md`, `TODO.md`를 업데이트하고 커밋한다.

### Task 6 & 7: `develop` 병합과 `main` v0.5.0 릴리스
- [ ] `feature/release-readiness-0.5.0` → `develop` PR 생성, CI/리뷰 확인 및 병합(`--delete-branch` 제외 후 원격 브랜치 삭제), `develop` push CI 확인.
- [ ] `develop` → `main` PR 생성(완료 이슈 23건 `Closes #...`), CI 확인 및 `--delete-branch` 없이 병합.
- [ ] `Release`·`Pages` 워크플로우 성공, `v0.5.0` 릴리스 자산 8종, 로컬 정리 확인.
