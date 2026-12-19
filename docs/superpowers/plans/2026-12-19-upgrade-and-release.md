# 설치본 이전과 배포 검사 계획

실행은 기존 `feature/desktop-state-sync` 워크트리에서 Superpowers의 executing-plans 절차로 진행한다. 변경 범위는 [#91](https://github.com/SUNGMYEONGGI/OCTO-CREW/issues/91), [#129](https://github.com/SUNGMYEONGGI/OCTO-CREW/issues/129), [#112](https://github.com/SUNGMYEONGGI/OCTO-CREW/issues/112)다.

## Global Constraints

- 현재 Mac의 임시 폴더와 합성 데이터만 쓴다. 설치된 앱, 실제 키체인, 계정과 대화는 변경하지 않는다.
- Electron 45.2.3, Node.js 22, GitHub Actions와 기존 테스트 도구를 사용한다. 버전은 0.4.9로 유지하고 태그와 릴리스를 발행하지 않는다.

## Review Focus

1. 키체인 거절 직후 두 번째 항목을 요청하지 않고 재시도로 이전 키와 연결을 복원한다.
2. Claude 세션 폴더가 이미 있을 때 두 폴더의 기록을 보존한다.
3. 같은 PR의 이전 CI만 중단한다. 별도 PR과 진행 중인 배포는 유지한다.
4. 원격 태그 조회 실패는 신규 버전으로 간주하지 않는다.
5. 빌드 중 같은 태그가 생기면 그 태그에 파일을 게시하지 않는다.

### Task 1: #91 설치본과 프로필 이전

- [x] 임시 Applications에서 0.3.1과 0.4.0 배포 파일의 체크섬과 설치 결과를 확인한다. 현재 빌드로 직접 이전하는 경우도 확인한다.
- [x] `test/main.test.ts`와 `test/secrets.test.ts`에서 세션 충돌, 키체인 거절, 재시도, 재시작 후 연결을 검사한다. 재현한 오류는 `src/main/rename.ts` 등 해당 코드에서 수정한다.
- [x] `npm test`와 격리된 Electron 검사에서 임시 프로필 복원을 확인하고 커밋한다.

### Task 2: #129 작업 시간 제한과 중복 취소

- [x] CI와 릴리스의 작업 시간, PR과 push의 그룹 및 취소 조건을 검사한다. 기존 설정에서 누락된 조건을 확인한다.
- [x] `.github/workflows/ci.yml`과 `release.yml`의 두 작업을 20분으로 제한한다. PR 취소 범위를 해당 ref로 한정한다.
- [x] YAML 검사와 actionlint를 통과한 뒤 커밋한다.

### Task 3: #112 릴리스 버전과 태그

- [ ] `test/release.test.ts`에서 임시 Git 원격과 가짜 게시 명령으로 새 버전, 중복, 원격 오류, 잘못된 버전, 게시 직전 충돌을 확인한다.
- [ ] `release.yml`과 `scripts/`에서 패키지 버전을 그대로 사용하고 기존 태그에 게시하지 않는다. `README.md`에 버전 변경과 재실행 절차를 명시한다.
- [ ] `npm test`와 actionlint를 실행하고 커밋한다. 전체 빌드 및 독립 리뷰 결과를 [TODO.md](../../../TODO.md)에 기록한다.
