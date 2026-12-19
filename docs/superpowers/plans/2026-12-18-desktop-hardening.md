# OCTO CREW Desktop Hardening Implementation Plan

> **For agentic workers:** Use superpowers:executing-plans for integration. Track independent changes by issue.

**Goal:** 승인 누락과 저장 지연을 줄이고 기존 대화, 기억, 키를 보존한다.

**Architecture:** 메인 프로세스에서 승인과 암호화 저장을 분리한다. 렌더러는 처음 받은 상태에 변경분을 적용한다.

**Tech Stack:** Electron 45.2.3, TypeScript, Node.js 22, tsx, node:test, 기존 MCP SDK

**Spec:** [데스크톱 안정성 개선 설계](../specs/2026-12-18-desktop-hardening-design.md)

2026-12-19에 기존 커밋을 이어받은 `feature/desktop-state-sync`에서 로컬 검증을 진행했다. 현재 결과와 후속 과제는 [TODO.md](../../../TODO.md)에 기록한다.

## Global Constraints

- 기존 `state.json`과 `secrets.bin`을 읽을 수 있어야 한다. 저장 파일은 소유자만 읽고 쓸 수 있게 한다.
- `feature/desktop-hardening`은 `develop` 기준이다. 버전과 배포 워크플로는 유지한다.
- 테스트에는 합성 데이터와 임시 폴더를 쓴다. 새 패키지를 추가하지 않는다.
- 각 작업은 실패 사례를 먼저 확인하고 해당 회귀 테스트와 타입 검사를 통과한 뒤 이슈별로 커밋한다.

## Review Focus

1. 심사 중 규칙이 바뀌거나 모델 응답이 잘못되면 이전 허용 판정을 재사용하지 않는다.
2. 도구 이름이 충돌하거나 제공자가 바뀌면 다른 서버의 힌트로 쓰기를 허용하지 않는다.
3. 키를 동시에 갱신할 때 한쪽이 실패해도 기존 키와 다른 변경을 보존한다.
4. 두 대화가 동시에 바뀌고 한쪽이 지워져도 새 화면과 저장 파일의 내용이 일치한다.
5. 이전 버전에서 한도를 넘긴 기억을 불러와도 원문과 편집 기능을 보존한다.

---

### Task 1: #151 테스트 격리와 실제 창 검증

- [x] `test/main.test.ts`의 독립 검사를 `node:test`로 옮기고 `package.json`에서 `tsx --test test/*.test.ts`로 실행한다. 임시 실패를 넣어 뒤의 검사도 실행되는지 확인한 후 원복한다.
- [x] `test/`에서 실제 preload와 렌더러 번들을 임시 프로필로 실행한다. 첫 화면, 편집, 재로딩을 확인한다. `.github/workflows/ci.yml`에서 빌드 후 실행한다.
- [x] `npm test`, `npm run build`, `npm run test:electron`의 종료 코드가 모두 0이면 테스트 변경을 커밋한다.

### Task 2: #148 승인 순서와 #113 캐시

- [x] `test/review.test.ts`에서 계정 쓰기, 외부 실행, 민감한 경로, Bot 설정, 규칙 충돌, 판정 오류를 조합한다. 일반 실행의 실패는 `ask`, 무인 실행은 `deny`여야 한다.
- [x] `src/main/review.ts`에 `review`와 심사 캐시를 두고 `src/main/main.ts`에서 두 엔진에 연결한다. `src/main/agent.ts`에서 모델이 반환한 규칙 번호와 결과 형식을 검사한다.
- [x] 규칙 변경과 501번째 서로 다른 호출 뒤에는 첫 판정을 다시 요청하는지 확인한다. `node_modules/.bin/tsx --test test/review.test.ts`가 통과하면 커밋한다.

### Task 3: #109 계정 쓰기와 셸

- [x] `test/main.test.ts`와 `test/review.test.ts`에서 Git 조회와 원격 쓰기, 신뢰하지 않는 MCP 힌트, Codex 권한 조합을 검사한다.
- [x] `src/main/mcp.ts`의 기존 도구 조회에서 힌트를 얻는다. `src/main/gateway.ts`와 승인 경로에서 서버 출처와 명령을 확인하고 Codex 네트워크 허용 조건을 제한한다.
- [x] `src/renderer/settings.ts`와 `README.md`에 제한을 설명한다. `npm test`가 통과하면 커밋한다.

### Task 4: #118 키 저장

- [x] `test/secrets.test.ts`에서 첫 로드 후 복호화 횟수, 동시 변경, 저장 실패, 이전 키 복구와 재시도를 확인한다.
- [x] `src/main/secrets.ts`에 비동기 키 저장을 분리한다. `src/main/main.ts`와 `src/main/oauth.ts`에서 OAuth, 제공자, 웹훅 변경의 저장 완료를 기다린다.
- [x] `node_modules/.bin/tsx --test test/secrets.test.ts`에서 저장 실패 뒤에도 이전 키를 읽을 수 있으면 커밋한다.

### Task 5: #150 Bot 기억

- [x] `test/memory.test.ts`에서 500건, 2,000자, 12,000자 경계와 중복, 이전 저장본, 한글 및 이모지를 검사한다.
- [x] `src/main/tools.ts`와 `src/main/main.ts`에서 같은 추가 및 편집 규칙을 사용하고 `src/renderer/app.ts`에서 실제 저장 개수를 알린다. 관련 액션과 보기를 분리한다.
- [x] `node_modules/.bin/tsx --test test/memory.test.ts`에서 원본 보존과 한도 검사가 통과하면 커밋한다.

### Task 6: #149 상태 갱신과 저장

- [x] `test/state.test.ts`에서 긴 대화가 있는 상태로 실행 표시, 동시 편집, 저장 대기 중 종료, 재접속을 시험한다. 전송량과 저장 횟수를 측정한다.
- [x] `src/main/main.ts`에서 표시용 갱신과 저장 요청을 분리한다. `src/shared/`에 변경분 타입과 적용 함수를 두고 preload와 렌더러에 연결한다. 초기화 시 전체 상태를 다시 보낸다.
- [x] `node_modules/.bin/tsx --test test/state.test.ts`에서 재구성한 결과가 전체 상태와 같고 표시 전용 저장이 0건이면 커밋한다.

### Task 7: 통합 검증

- [x] `README.md`에서 서버 수명, 셸 제한, 저장 방식, 기억 한도, 테스트 절차를 코드와 비교한다.
- [x] `npm run typecheck`, `npm test`, `npm run build`, `npm run test:electron`, `npm run site`, `git diff --check`를 실행해 실패 원인을 확인하고 수정한다.
- [x] 독립 리뷰와 재검증 결과를 [TODO.md](../../../TODO.md)에 기록했다. 실제 계정 호출과 배포는 제외했다.

원격 게시 단계에서는 별도 승인 후 각 이슈를 연결해 `develop` 대상 PR을 만든다.
