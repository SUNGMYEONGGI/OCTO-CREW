# 대화별 초안과 전송 승인 Implementation Plan

> **For agentic workers** Use superpowers:executing-plans and follow each checkbox in order.

**Goal** 메시지를 의도한 수신자에게만 보내고 Mail에서 사용자가 직접 발송할 수 있게 한다.

**Architecture** 렌더러가 대화별 초안과 녹음 상태를 관리한다. 메인 프로세스가 승인과 Mail 인계를 담당한다.

**Tech Stack** Electron 45.2.3, TypeScript 5.9.3, Zod 4.6.7, Node 22와 26

**Spec** [구현 범위와 선택 근거](../specs/2026-12-20-workflow-updates-design.md)

## Global Constraints

새 의존성, 릴리스, 실제 계정과 키체인 사용 없이 검증한다. 공통 검사는 임시 홈에서 `npm run typecheck && npm test && npm run build && npm run test:electron && npm run site`를 실행해 모두 종료 코드 0을 확인한다. 각 단계에서 해당 검사를 먼저 실패시킨 뒤 수정하고 전체 검사를 통과하면 관련 파일만 커밋한다.

## Review Focus

- 전송 응답 전에 작성한 다음 문장과 늦게 선택한 첨부가 다른 대화로 이동하거나 지워지지 않아야 한다.
- 권한 요청 중 다른 대화를 거쳐 돌아와도 이전 녹음과 음성 변환 결과를 폐기해야 한다.
- 사용자가 승인 대기 중 초안 설정을 바꾸거나 전송을 거부하면 현재 요청을 실행하지 않아야 한다.
- Mail 승인 대기 중 권한을 회수하거나 첨부 원본이 바뀌면 승인 범위를 벗어난 내용을 넘기지 않아야 한다.
- CodeRabbit 검토 범위를 넓힐 때 `develop-2` 같은 유사한 이름은 제외해야 한다.

### Task 1: 대화와 스레드별 작성 내용

- [x] `test/electron.ts`에서 DM 전환, 첨부와 스킬 복원, 답장 분리, 지연된 전송 응답과 실패를 검사한다. 기존 입력이 다른 대화에 표시되는 실패를 확인한다.
- [x] `src/renderer/app.ts`의 입력창과 선택 처리를 대화·스레드별로 분리한다. 전송 성공 시 제출한 내용만 지운다. 대화 삭제와 스킬 권한 회수를 반영한다.
- [x] 공통 검사를 통과하면 대화 초안 변경을 커밋한다.

### Task 2: 음성 요청과 녹음 종료

- [ ] `test/electron.ts`에서 모의 마이크와 전사 결과를 늦게 돌려주고 대화를 왕복한다. 녹음 종료와 전송 차단 실패를 확인한다.
- [ ] `src/renderer/app.ts`에서 1단계의 대화 변경 시점에 마이크 요청을 무효화하고 진행 중인 녹음을 닫는다. 녹음별 마지막 오디오 조각을 보존하고 종료한 음성 채팅의 응답을 무시한다.
- [ ] 공통 검사를 통과하면 음성 처리 변경을 커밋한다.

### Task 3: 설정 변경과 승인 분리

- [ ] `test/electron.ts`에서 외부 앱 승인 카드와 설정 변경을 확인한다. 설정 메뉴가 전송을 암묵적으로 승인하는 실패를 확인한다.
- [ ] `src/renderer/app.ts`에서 카드의 설정 변경과 자동 전송을 분리한다. Bot 설정은 이후 요청에만 적용한다. 영구 허용 시 권한 범위를 명시하고 승인 결과를 중복 처리하지 않는다.
- [ ] 공통 검사를 통과하면 승인 변경을 커밋한다.

### Task 4: Mail 초안 검토와 열기

- [ ] `test/mail.test.ts`, `test/turns.test.ts`, `test/electron.ts`에서 `mail_draft(to, subject, body, attachments?)`가 없음을 확인한다. 차단 설정, 무인 요청, 거부, 취소, 편집, 첨부 경로와 크기, 중단, 인계 실패를 검증한다.
- [ ] `src/main/mail.ts`에서 입력과 첨부를 검사하고 고정된 Mail 작성 동작으로 전달한다. `src/main/tools.ts`, `main.ts`, `review.ts` 및 `src/renderer/app.ts`에서 두 엔진과 한 번의 승인 화면을 연결한다. 기존 외부 앱 전송과 구분한다. 필요한 macOS 권한과 사용 안내를 반영한다.
- [ ] 공통 검사를 통과하면 #74를 커밋한다.

### Task 5: develop PR 코드 리뷰

- [ ] 기존 PR의 검토 생략 사유와 설정 부재를 확인한다. 기본 브랜치 외에는 정확한 `develop`만 일치해야 한다.
- [ ] `.coderabbit.yaml`의 `reviews.auto_review.base_branches`에 `^develop$`를 추가한다. 공식 스키마와 브랜치 예시로 확인한다. `README.md`와 `TODO.md`에 사용법과 검증 범위를 기록한다.
- [ ] 공통 검사를 통과하면 #114와 변경 기록을 커밋한다.

## 병합 전후 확인

각 Node 버전에서 새로 설치해 전체 의존성 감사와 공통 검사를 실행한다. 독립 리뷰를 받고 주요 문제를 수정한다. PR에서 CodeRabbit과 GitHub Actions를 확인하고 `develop`에 병합한 뒤 로컬·원격 커밋 및 병합 후 CI를 확인한다.
