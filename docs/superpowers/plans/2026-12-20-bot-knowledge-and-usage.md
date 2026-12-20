# Bot knowledge and usage implementation plan

Superpowers의 executing-plans를 사용해 [설계](../specs/2026-12-20-bot-knowledge-and-usage-design.md)를 구현한다. 비용, 문서와 네트워크 접근은 메인 프로세스에서 검증한다. Electron 45.2.3, TypeScript 5.9.3, Claude Agent SDK 0.3.295와 Codex SDK 0.163.0을 유지한다.

## Global Constraints

기준은 `18beeec`다. 기존 계정 쓰기 차단, 앱 버전과 의존성을 유지한다. 임시 홈과 테스트 데이터만 사용한다. 각 작업은 실패를 확인한 뒤 구현하고 공통 검사를 통과한 파일만 커밋한다.

공통 검사 `npm run typecheck && npm test && npm run build && npm run test:electron && npm run site`의 종료 코드는 0이어야 한다.

## Review Focus

- SDK가 재개 시 누적 비용, 시작 오류 시 0을 반환해도 월별 금액은 정확해야 한다. 차단된 루틴의 실패 횟수가 늘지 않아야 한다.
- 지식 문서를 삭제하고 같은 이름으로 다시 추가하면 이전 세션이 새 본문에 접근할 수 없어야 한다.
- 기억을 받을 Bot을 바꾸면 중복과 남은 공간을 다시 확인해야 한다. 선택을 해제한 항목은 저장하지 않는다.
- 차트 레이블에 HTML이 섞여도 글자로 표시한다. 실패한 도구 요청에는 성공 카드가 생기지 않는다.
- 미리보기를 껐거나 로컬 주소이면 요청을 보내지 않는다. 설정을 끈 뒤 도착한 응답을 표시하지 않는다.

### Task 1: API 월 사용 한도

- [x] `test/turns.test.ts`와 `test/electron.ts`에서 누계 8 → 0 → 10 USD, 월 경계, 80%와 100% 안내, 구독과 위임·루틴을 재현한다. 설정에 한도가 없는 현재 상태를 확인한다.
- [x] `src/shared/budget.ts`에 월별 사용량과 한도 판정을 두고 `types.ts`, `src/main/store.ts`, `main.ts`, `agent.ts`에서 SDK 비용 차액과 보조 호출을 반영한다. `src/renderer/settings.ts`와 `app.ts`에 한도 입력과 사용량으로 가는 카드를 연결한다.
- [x] 공통 검사 후 #76을 커밋한다.

### Task 2: Bot별 지식 문서

- [x] `test/knowledge.test.ts`, `test/turns.test.ts`, `test/electron.ts`에서 형식, 크기, 중복, 파일 삭제, 다른 Bot 및 재개한 세션의 접근을 검사한다. 문서 도구와 UI가 없음을 확인한다.
- [x] `src/main/knowledge.ts`에 파서와 검색을 구현하고 `xlsx.ts`의 기존 리더를 활용한다. `main.ts`, `tools.ts`, `src/shared/types.ts`에 메타데이터와 `read_knowledge(name, query?)`를 연결한다. `src/renderer/memory.ts`, `app.ts`에서 추가·제거한다.
- [x] 공통 검사 후 #68을 커밋한다.

### Task 3: 기억을 골라서 가져오기

- [ ] `test/memory.test.ts`와 `test/electron.ts`에서 중복과 초과, 200줄 이후의 항목 선택, 받을 Bot 전환, 취소와 저장을 확인한다. 기존 일괄 저장의 한계를 재현한다.
- [ ] `src/renderer/memory.ts`와 `src/renderer/styles.css`에 선택 목록과 저장 수를 표시한다. `src/main/memory.ts`의 저장 검증을 유지하고 `src/shared/types.ts`의 한도와 맞춘다.
- [ ] 공통 검사 후 #69를 커밋한다.

### Task 4: 격리된 차트와 채팅 카드

- [ ] `test/turns.test.ts`와 `test/electron.ts`에서 정상·잘못된 차트, 경로, 도구 거절, HTML 레이블, 표 전환 및 확대를 검증한다. 기존 JSON 파일이 텍스트로만 보임을 확인한다.
- [ ] `src/main/tools.ts`, `main.ts`, `src/shared/types.ts`에 읽기 전용 `show_visualization(path)`와 파일 검사를 연결한다. `src/renderer/rich.ts`, `app.ts`, `styles.css`에서 인라인과 확대 화면에 같은 차트를 사용한다.
- [ ] 공통 검사 후 #75를 커밋한다.

### Task 5: 선택한 링크 미리보기

- [ ] `test/links.test.ts`, `test/turns.test.ts`, `test/electron.ts`에서 공개 HTTPS, 내부 주소, 리디렉션, 응답 크기와 시간, 캐시, 설정 전환 시 늦은 응답을 모의 검증한다. 미리보기 설정과 요청 경로가 없음을 확인한다.
- [ ] `src/main/links.ts`와 `main.ts`에 네트워크 검사와 제한된 캐시를 추가한다. `src/shared/types.ts`, `src/main/store.ts`, `src/renderer/settings.ts`, `app.ts`, `styles.css`에 기본 꺼짐과 미리보기를 연결한다.
- [ ] `README.md`와 `TODO.md`에 사용 방법과 한계를 기록하고 공통 검사 후 #73을 커밋한다.

## 병합 전후 확인

Node 22와 26에서 새 설치, 전체 의존성 감사와 공통 검사가 통과해야 한다. 독립 리뷰에서 중요한 문제를 수정한다. PR과 병합 이후 macOS CI를 확인하고 로컬과 원격 develop 커밋을 대조한다.
