# Crew controls implementation plan

Superpowers의 executing-plans로 하나의 기능 브랜치에서 순서대로 구현한다. [설계 근거](../specs/2026-12-19-crew-controls-design.md)를 따른다. TypeScript와 Electron 45.2.3에서 메인 프로세스가 입력과 실행 여부를 판단하고 화면에는 미리보기와 상태를 제공한다.

## Global Constraints

기준은 `9c1ac46`이다. 앱 버전 0.4.9, 기존 의존성, 쓰기 차단과 승인 정책을 유지한다. 임시 홈과 테스트 데이터만 쓴다. 각 작업은 실패 재현, 수정, 아래 공통 검사 통과 후 개별 커밋으로 남긴다.

`npm run typecheck && npm test && npm run build && npm run test:electron`의 종료 코드가 0이어야 한다.

## Review Focus

- 꺼진 스킬의 전문을 확인하거나 대화를 복원해도 스킬이 활성화되지 않는다.
- 템플릿의 동명 스킬이 기존 Bot에 영향을 주지 않는다. 미리보기에서 취소하면 상태가 그대로다.
- 동시에 네 Bot에게 맡겼을 때 다른 대화의 진행 상황이나 완료 표시가 섞이지 않는다.
- 월말과 일광절약시간 경계에서 잘못된 날짜로 이월하거나 중복 실행하지 않는다.
- 부재 중 들어온 이벤트가 복귀 후 실행되지 않는다. 웹훅 토큰과 개별 활성화 상태는 보존한다.

### Task 1: 스킬 전문과 출처

- [ ] `test/turns.test.ts`와 `test/electron.ts`에서 꺼진 스킬의 전문 끝부분, 읽기 전용 표시 및 재전송 차단을 확인한다.
- [ ] `src/main/main.ts`, `src/main/transcript.ts`와 렌더러의 `settings.ts`, `apps.ts`, `ui.ts`에서 설치·활성화 확인과 설정에 같은 일반 텍스트 뷰를 연결한다.
- [ ] 공통 검사를 통과하고 #96을 커밋한다.

### Task 2: 내 템플릿과 공유

- [ ] 기존 두 파일 형식, 잘못된 입력, 공유 필드 제한, 동명 스킬 충돌, 저장 후 삭제를 메인 테스트에서 재현한다.
- [ ] `src/main/templates.ts`와 `main.ts`에 정규화와 저장을 구현한다. `src/shared/types.ts`와 `src/renderer/app.ts`에서 파일과 붙여넣기에 같은 미리보기와 1번의 전문 뷰를 사용한다.
- [ ] Electron에서 저장과 취소, 미리보기, 생성을 검증한다. 공통 검사 후 #94를 커밋한다.

### Task 3: 담당 Bot과 처리 상태

- [ ] `test/turns.test.ts`에서 네 번째 수신자 대기, 동시 상태, 중단과 실패를 분리한다. Electron에서 질문, 승인, 편집 보존과 체크 표시를 검사한다.
- [ ] `src/main/main.ts`와 `src/shared/types.ts`에서 요청별 실행 상태를 전달한다. `src/renderer/app.ts`, `templates.ts`, `styles.css`와 사이트에서 담당자와 완료 표시, 세 역할의 기본 외형을 맞춘다.
- [ ] 밝은 화면과 어두운 화면에서 렌더링을 확인한다. 공통 검사와 사이트 빌드 후 #93을 커밋한다.

### Task 4: 시간 일정 편집

- [ ] `test/routines.test.ts`에서 평일, 요일 조합, 31일, 윤년, DST, 사용자 지정 15분 하한을 검증한다. 기존 이벤트 및 실패 기록 보존을 확인한다.
- [ ] `src/main/routines.ts`의 validateSchedule, nextRun, describe와 `src/main/tools.ts`의 schedule_routine을 함께 확장한다. 메인에서 변경한 시각을 기준으로 다음 실행을 계산한다.
- [ ] 대화와 설정의 편집기 및 템플릿 요약을 Electron에서 확인한다. 공통 검사 후 #70을 커밋한다.

### Task 5: 장기 부재 시 일시정지

- [ ] 모의 유휴 시각과 절전 이벤트로 정지 경계, 재시작, 한 번만 알림, 명시적 재개를 검사한다. 테스트용 HTTP와 감시 폴더에서 늦게 도착한 응답을 확인한다.
- [ ] `src/main/main.ts`의 tickRoutines, fireEvent, syncTriggers와 `triggers.ts`를 연결한다. 4번의 다음 일정 계산을 사용하고 설정과 메인 Bot 대화에 재개 동작을 제공한다.
- [ ] `TODO.md`와 `README.md`를 갱신한다. 공통 검사와 사이트 빌드 후 #71을 커밋한다.

## 병합 검증

Node 22와 26에서 새로 설치하고 전체 의존성 감사, 공통 검사, 사이트 빌드, 독립 리뷰를 마친다. PR과 병합 후 CI를 확인한다. 로컬 및 원격 develop을 대조하고 main이 바뀌지 않았는지 검사한다.
