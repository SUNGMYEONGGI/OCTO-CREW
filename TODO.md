# OCTO CREW 데스크톱 개선 목록

2026-12-19 작업 시작 시 이 폴더의 `SUNGMYEONGGI/OCTO-CREW` 브랜치는 [GitHub main의 990afc3](https://github.com/SUNGMYEONGGI/OCTO-CREW/commit/990afc3bb8ebda9bc2dce85a9ac5ee829c7361f6)과 일치했다. `develop`의 `10a8715`도 파일 내용이 같았다. [기존 계획](docs/superpowers/plans/2026-12-18-desktop-hardening.md)을 이어받아 로컬 `feature/desktop-state-sync`에서 작업했다. 앱 버전은 `0.4.9`로 유지했다.

## 1차 개선

- [x] 기존 개선 커밋 6개와 상태 동기화 초안 9개 파일을 복원하고 기준 테스트 98개 통과 확인
- [x] **앱 연결(#109)** 한글 MCP 서버명과 도구 구분자 충돌 수정. 새 이름은 저장 전에 검사하고 기존 충돌은 해당 연결에만 표시. 서버나 계정 변경 후 이전 작업에서 새 연결의 읽기 권한을 사용하지 않도록 수정
- [x] **작업 승인(#148, #113)** 판정 캐시는 500건으로 제한. 심사 중 규칙과 권한이 바뀌면 다시 확인하고 무인 작업은 거절. 회의 카드의 승인 범위를 같은 대화의 해당 일정과 응답 1회로 제한. 거절한 Codex 작업의 활동 기록 수정
- [x] **키 복구(#118)** 비동기 저장을 순서대로 처리. 이전 키를 복구하는 동안 삭제한 키와 로그아웃한 계정은 재시작 후에도 복구 대상에서 제외
- [x] **Bot 기억(#150)** Bot당 500건, 새 항목 2,000자, 프롬프트 12,000자 한도와 기존 기록 보존 확인
- [x] **대화 전송과 저장(#149)** 변경한 대화만 전송하고 연속 편집 중에도 저장. 두 대화 동시 편집, 삭제, 감사 기록 교체, 새로고침과 종료 후 복원 확인
- [x] **파일 보호(#91, #149)** 첫 저장이 중단되면 완전한 임시 파일을 복원. 손상된 기록은 보존하고 저장 실패 시 종료 취소와 재시도를 지원. 구버전 작업 폴더에서 충돌한 파일은 보존하고 이동한 감시 폴더의 경로는 갱신
- [x] **데스크톱 테스트(#151)** 실패한 검사 뒤에도 다음 검사 실행 확인. 임시 프로필에서 번들로 만든 Electron 화면을 열어 이름 수정, 답변 스트리밍, 새로고침과 저장 파일 복원 확인
- [x] **의존성** 전체 `npm audit` 결과에서 심각 1건과 높음 2건 해소. Node.js 22.24.0에서 재설치와 빌드 도구의 헤더 압축 해제 확인
- [x] **통합 검증** 독립 리뷰에서 확인한 8건을 수정하고 회귀 검사와 macOS 패키지 검증 완료

## 1차 로컬 검증

- 코드 기준 커밋은 `2b31cfd`다. Node.js 22.24.0과 npm 10.9.9에서 `npm ci` 후 [CI 검사](.github/workflows/ci.yml)를 순서대로 실행했다. 타입 검사, 테스트 121개(실패·건너뜀 0개), 앱 빌드, Electron 화면 검사, 사이트 빌드, `git diff --check`가 통과했다.
- 추가로 임시 프로필에서 실제 메인 프로세스 코드와 렌더러를 연결했다. 계정과 모델 응답은 테스트 데이터로 대체했다. 로그인 취소, 잘못된 연결 가져오기, 답변 정정, 이모지 반응, 종료 취소, 재실행, 구버전 파일 이전을 확인했다. 로컬 MCP 호출 거절 2건이 화면과 저장 파일에 모두 `refused`로 남았다.
- macOS arm64 앱의 임시 서명과 ASAR 내용, DMG 체크섬, ZIP 무결성을 확인했다. 설치, 공증, GitHub 원격 CI와 배포는 수행하지 않았다.
- 당시 `npm audit --audit-level=high`는 통과했고 전체 감사에는 중간 12건과 낮음 2건이 남았다. 아래 의존성 수정에서 다시 확인했다.

## 측정 결과

`node_modules/.bin/tsx --test test/state.test.ts`에서 2 MiB 메시지가 있는 비활성 대화와 감사 기록 1,000건을 사용했다. JSON으로 직렬화한 크기이며 실제 네트워크 사용량이나 응답 시간은 측정하지 않았다.

| 동작 | 전송한 JSON | 대화 파일 저장 |
| --- | ---: | ---: |
| 처음 연결 | 2,238,363 B | 0회 |
| 상태 표시 20회 변경 | 마지막 변경 100 B | 합계 0회 |
| 다른 대화에 짧은 메시지 추가 | 115 B | 저장 예약 |

## 후속 개선 3건

[실행 계획](docs/superpowers/plans/2026-12-19-upgrade-and-release.md)에 따라 2026-12-19에 구현과 로컬 검증을 마쳤다. GitHub 이슈는 닫지 않았다.

- [x] [#91 설치본 이전](https://github.com/SUNGMYEONGGI/OCTO-CREW/issues/91) 새 앱의 복사를 마친 뒤 교체한다. 종료 취소나 복사 실패 시 기존 앱을 유지하고 교체 실패 시 원래 앱을 되돌린다. Claude 프로젝트 폴더가 겹쳐도 기록을 덮어쓰지 않는다. 이전 프로필이 사라졌다면 현재 대화에서 참조하는 Claude 세션 중 파일이 누락된 것만 복구한다.
- [x] [#129 CI 대기 시간](https://github.com/SUNGMYEONGGI/OCTO-CREW/issues/129) CI와 릴리스 각 작업에 20분 제한을 적용했다. 같은 PR의 이전 CI를 취소한다. 다른 PR과 실행 중인 push, 릴리스는 중단하지 않는다. npm의 기본 네트워크 재시도는 유지했다.
- [x] [#112 릴리스 버전](https://github.com/SUNGMYEONGGI/OCTO-CREW/issues/112) 패키지에 적힌 버전으로 빌드한다. 잠금 파일이나 배포 파일의 버전이 다르거나 태그 조회에 실패하면 중단한다. 같은 버전이나 상위 정식 버전의 태그가 있어도 중단한다. 태그 생성 후 게시가 실패하면 [재실행 절차](README.md#releasing)에 따라 커밋과 초안을 확인한다.

### 설치본 이전 검증

사용자 요청에 따라 현재 Mac의 임시 Applications와 임시 홈 폴더를 사용했다. PixelBot 0.3.1과 OCTO CREW 0.4.0의 공개 DMG, 수정한 0.4.9 로컬 DMG의 체크섬과 앱 서명을 확인했다. 설치 스크립트에서 다운로드와 설치 경로를 임시 파일로 바꾸고 종료와 실행 요청을 모의했다. 0.3.1에서 0.4.0으로 교체한 뒤 OCTO CREW만 남았다.

설치본의 ASAR를 각 버전의 Electron에서 실행했다. 테스트 키체인과 합성 OAuth 데이터를 사용했다. Chromium의 테스트 키가 동일한 경우와 앱마다 다른 키를 쓰는 경우를 분리했다.

| 이전 경로 | 결과 |
| --- | --- |
| 0.3.1 → 수정 빌드, 동일 테스트 키 | Electron 38에서 저장한 값을 Electron 45가 직접 읽음 |
| 0.3.1 → 수정 빌드, 허용 | PixelBot 키 조회 1회로 키와 OAuth 연결 복원 |
| 0.3.1 → 수정 빌드, 거절 후 재시도 | 거절 즉시 중단. 설정의 컴퓨터 탭에서 다시 시도하면 복원 |
| 0.3.1 → 0.4.0 → 수정 빌드, 허용 | 중간 버전에서 이전한 연결과 대화 유지 |
| 0.3.1 → 0.4.0 → 수정 빌드, 거절과 프로젝트 충돌 | 0.4.0은 거절 뒤 CharacterBot도 조회했다. 재시도로 키가 복원됐고 0.4.0이 건너뛴 세션은 수정 빌드에서 복원됐다. |

다섯 경우 모두 재실행 시 추가 키 조회가 없었다. Claude Agent SDK 0.3.295로 이전한 작업 폴더에서 기존 사용자 메시지와 답변을 순서대로 읽었다. 실제 macOS 키체인 권한 창, 실계정 로그인, Claude 서버 응답은 검증 범위에서 제외했다. 기존 단위 테스트가 임의 UUID로 만든 항목을 조회하던 부분도 임시 폴더의 모의 `security` 명령으로 교체했다.

### 빌드와 릴리스 검증

- 코드 기준 `3e28181`. Node.js 22.24.0에서 새로 설치한 뒤 타입 검사, 테스트 128개, 앱 빌드, Electron 검사와 사이트 빌드를 통과했다. Node.js 26.15.0에서도 타입 검사, 테스트 128개와 Electron 검사를 통과했다. 두 환경 모두 실패와 건너뜀은 0개다.
- `actionlint`와 ShellCheck를 통과했다. GitHub의 `@actions/expressions`로 PR 2건, 브랜치 push 2건, 릴리스 push와 수동 실행의 그룹과 취소 조건을 확인했다.
- 실제 원격에 `v0.4.9` 태그가 있어 게시 전 검사가 중단됐다. 다음 배포 전에는 `package.json`과 `package-lock.json`의 버전을 함께 올려야 한다. 임시 Git 원격과 모의 GitHub CLI로 구버전 DMG 별칭과 체크섬을 포함한 배포 파일 8개와 재실행 차단을 확인했다. 이 단계에서는 로컬에서만 검사했다. 원격 태그 생성, 공증, 배포는 수행하지 않았다.

## 의존성 수정

- [x] `220b740`에서 확인한 중간 12건과 낮음 2건은 상위 패키지를 포함한 집계다. 보안 공지 5개가 14개 패키지에 영향을 줬다. `09aec60`을 새로 설치한 뒤 개발 의존성을 포함한 `npm audit` 결과는 0건이었다. 잠금 파일의 패키지는 519개에서 448개로 줄었고 런타임 의존성의 버전은 그대로다.

| 영향 경로 | 변경 | 관련 보안 공지 |
| --- | --- | --- |
| 대화의 Mermaid 다이어그램 | Mermaid 11.17.2 → 12.4.1, 내부 KaTeX 0.16.47 → 0.18.10. 일반 수식은 기존 KaTeX 0.19.1 유지 | [KaTeX](https://github.com/advisories/GHSA-238p-pmpm-9mq7) |
| Electron 앱 패키징 | glob 7.2.3 → 14.0.9, minimatch 9.0.9·10.2.6 → 11.0.19, semver 7.7.4 → 7.8.6 | [glob](https://github.com/advisories/GHSA-c6wh-w8c3-cv3g), [minimatch 1](https://github.com/advisories/GHSA-g3hv-75wg-m249), [minimatch 2](https://github.com/advisories/GHSA-c859-jr93-m5j4), [semver](https://github.com/advisories/GHSA-rfgr-cjwv-66j6) |

`electron-builder` 26은 Windows 패키지의 간접 의존성까지 설치하고 이전 콜백 API에 의존한다. [27.0.0-alpha.18](https://github.com/electron-userland/electron-builder/releases/tag/electron-builder%4027.0.0-alpha.18)로 고정하고 [설정 이전 지침](https://www.electron.build/docs/migration/v26-to-v27/)에 따라 파일 선택, ASAR, 서명 설정을 옮겼다. 설치 중 캐시에서 선택된 minimatch 11.0.9의 [별도 경고](https://github.com/advisories/GHSA-3924-r96c-gp9w)도 해소했다.

- [x] Node.js 22.24.0과 26.15.0에서 각각 `npm ci`, 전체 감사, 타입 검사, 테스트 134개, 앱 빌드, Electron 화면 검사와 사이트 빌드를 통과했다. Electron에서 오프라인 수식과 다이어그램 렌더링을 확인했다. npm 12가 esbuild와 fsevents 설치 스크립트를 차단했으며 허용 목록은 바꾸지 않았다.
- [x] 로컬 arm64 빌드, ZIP에서 푼 앱과 읽기 전용으로 마운트한 DMG에서 임시 서명, Electron 보안 설정, ASAR 및 내장 Claude·Codex 실행 파일의 버전 출력을 확인했다. 두 파일의 크기와 SHA-512가 `latest-mac.yml`과 일치했다.
- [x] 임시 서명 시 인증서를 자동 검색하지 않도록 했다. 첫 빌드에서 도구가 서명용 인증서 목록을 조회했다. 모의 환경에서 이름에 하이픈이 있는 인증서를 잘못 선택하는 경우를 재현했다. 최종 빌드는 키체인 호출을 차단하고 임시 서명만 허용해 검사했다. 인증서 빌드에서 유효한 인증서가 없으면 실패한다.
- [x] 패키징 도구가 사전 배포판(`electron-builder@27.0.0-alpha.18`)이다. `0.5.0` 정식 릴리스 준비에서 로컬 arm64 DMG·ZIP, 임시 서명, Electron 보안 설정, ASAR·내장 바이너리 버전을 다시 검증했다. 실제 Developer ID 서명과 공증은 [#123](https://github.com/SUNGMYEONGGI/OCTO-CREW/issues/123)에서 계속 진행한다.

## 에이전트와 하네스 비교

### 완료한 위임 작업 중지

[OpenAI Agents SDK 0.24.0](https://github.com/openai/openai-agents-js/blob/3f3d0a6880e666a9232229eb7d3efd54d513e417/packages/agents-core/src/agent.ts#L1002-L1040)와 [OpenCode 2.6.4](https://github.com/anomalyco/opencode/pull/71864)의 취소 처리를 참고했다. 수정 전에는 부모 대화에서 ‘중지’를 눌러도 대기 중인 DM과 팀 대화에 파일과 메시지가 전달됐다. Bot 4명에게 위임했을 때 실행 중인 3명이 계속 일했고, 남은 1명도 뒤늦게 시작했다.

- [x] `message_bot`, `message_bots`, `message_team`에서 대기 중인 전송을 취소하고 해당 요청으로 시작한 작업에만 중지 신호를 보낸다. 이미 전달한 파일과 메시지는 유지한다.
- [x] 위임 시점에 수신자를 확정한다. 대기 중 이름을 넘겨받은 다른 Bot에게 보내지 않는다. 팀 구성이 바뀌면 전달을 중단한다.
- [x] 요약과 자동 검토를 중지하고 늦게 도착한 판정은 저장하지 않는다. 다른 대화가 기다리는 OAuth 갱신은 계속한다. Codex의 네트워크 권한을 회수하면 해당 실행의 위임도 중지한다.

임시 프로필에서 메인 프로세스와 모의 Claude·Codex를 연결해 확인했다. 중지 후 대기 중이던 대화에 새로 전달된 메시지와 파일은 각각 0건이었다. 실행 중인 3명 모두 중지 신호를 받았고 4번째 Bot은 시작하지 않았다. 개별 DM만 중지하면 부모와 다른 DM은 작업을 계속했다. 팀원 한 명에게 오류가 발생한 뒤에도 다른 팀원을 중지할 수 있었다.

### 에이전트 실행 개선 5건

[실행 계획](docs/superpowers/plans/2026-12-19-agent-run-followups.md)과 [메인 프로세스 회귀 테스트](test/turns.test.ts)에 검증 조건을 기록했다.

| 완료 항목 | 변경 사항 | 참고 구현 |
| --- | --- | --- |
| 1. 루틴 중복 실행 | 응답 중인 대화에서는 ‘지금 실행’을 막는다. 연속 클릭해도 메시지, 마지막 실행 시각, 대기 이벤트와 실패 횟수는 그대로다. 실패 9회인 루틴도 비활성화되지 않는다. | [Hermes Agent 1.0.7](https://github.com/NousResearch/hermes-agent/blob/v1.0.7/cron/scheduler.py#L4139-L4153) |
| 2. 새 세션 복원 | 같은 Bot의 답변을 전체 대화와 요약 뒤 기록에 포함한다. 기존 세션에는 새 내용만 보낸다. 사용자가 이번 요청이나 저장한 루틴 지시문에서 앱 이름 전체를 별도로 언급했을 때만 추가 앱을 연결한다. 이메일 주소와 자동으로 붙인 스킬 이름은 제외한다. | [Pi 1.10.0](https://github.com/earendil-works/pi/blob/v1.10.0/packages/coding-agent/docs/compaction.md#L43-L81) |
| 3. 도구 결과 | 출력이 빈 성공, 오류, 거부, 응답 중단을 구분한다. 하위 에이전트의 호출도 한 번만 기록한다. 최종 결과를 받지 못하면 ‘결과 미확인’을 표시한다. 예비 모델로 자동 재시도하는 시점은 첫 도구 호출 전으로 제한했다. | [OpenAI Agents SDK의 취소 기록](https://github.com/openai/openai-agents-js/releases/tag/%40openai%2Fagents-core%400.24.0) |
| 4. Codex 사용량 | 스레드별 입력과 출력의 증가분을 집계한다. 입력에 포함된 캐시를 다시 더하지 않는다. 기준값이 없는 구버전 스레드는 처음 받은 0이 아닌 누적값을 기준으로 삼는다. 기존 통계는 유지하며 첫 재개분은 분리할 수 없다. | [Codex 입력 계산](https://github.com/openai/codex/blob/rust-v0.163.0/codex-rs/protocol/src/protocol.rs#L2548-L2554), [누적량 출력](https://github.com/openai/codex/blob/rust-v0.163.0/codex-rs/exec/src/event_processor_with_jsonl_output.rs#L118-L130) |
| 5. Codex 진행률 | Bot별로 최신 계획의 완료 수와 전체 수만 표시한다. 실행이 끝나면 해당 Bot의 수치를 지운다. 사용자가 편집한 `track_tasks`는 유지한다. | [Codex SDK](https://github.com/openai/codex/blob/rust-v0.163.0/sdk/typescript/src/items.ts#L104-L117), [Deep Agents](https://docs.langchain.com/oss/python/deepagents/frontend/todo-list) 및 [계획 도구 설정](https://github.com/openai/codex/blob/rust-v0.163.0/codex-rs/core/src/config/mod.rs#L2766-L2772) |

임시 프로필에서 모의 Claude와 로컬 응답 서버로 검증했다. 실제 계정, 키체인, 설치된 앱은 사용하지 않았다.

- Codex SDK와 CLI 0.163.0에서 새 스레드 → 이어 쓰기 → 새 스레드 순으로 입력·캐시·출력을 측정했다. CLI 보고값은 각각 `42/12/5`, `84/24/10`, `42/12/5`였다. 앱의 입력 합계는 수정 전 216에서 126으로 바뀌었고 출력 합계는 15였다.
- 기본 설정에서는 CLI가 `update_plan`을 거부했다. Bot 실행에만 `tools.update_plan.enabled`를 켰다. 계획 이벤트는 시작 `0/2`, 갱신 `1/2`, 종료 `1/2`였고, Electron에서 사용자가 체크한 목록은 `1/1`을 유지했다.
- 외부 도구 호출 직후 응답이 끊긴 경우와 전송에 성공한 뒤 한도 오류가 발생한 경우 모두 호출은 한 번이었다. 중단한 외부 작업의 처리 여부는 해당 서비스에서 확인해야 한다.
- Claude SDK 0.3.295의 백그라운드 작업은 같은 실행의 최종 알림을 기다린다. 최종 권한 거부가 늦게 오면 감사 기록에서 해당 행만 고친다. 앱을 정상 종료하면 실행 중인 도구의 중단 기록을 저장한다. 프로세스 강제 종료는 검증 대상에서 제외했다.

### Bot 관리와 루틴 개선 5건

[PR #153](https://github.com/SUNGMYEONGGI/OCTO-CREW/pull/153) 병합 이후의 [실행 계획](docs/superpowers/plans/2026-12-19-crew-controls.md)을 기준으로 작업했다. 앱 버전과 의존성은 유지했다.

- [x] **스킬 검토 [#96](https://github.com/SUNGMYEONGGI/OCTO-CREW/issues/96)** 설정과 플러그인 확인창에서 꺼진 스킬의 출처와 전문을 읽을 수 있다. 꺼진 스킬은 이전 대화를 다시 보낼 때도 제외한다. 권한을 회수하면 다음 요청은 새 모델 세션에서 시작한다. 예전 요약에 스킬 지침이 들어갈 수 있으면 원문으로 다시 요약한다.
- [x] **템플릿 공유 [#94](https://github.com/SUNGMYEONGGI/OCTO-CREW/issues/94)** 파일과 복사한 JSON을 같은 기준으로 검사한다. 지시문과 스킬을 끝까지 확인하고 내 템플릿에 저장할 수 있다. 같은 이름의 스킬이 다른 Bot에 영향을 주지 않는다. 메인 Bot이 보는 팀 목록에는 가져온 Bot의 이름과 짧은 소개만 표시한다. 공유할 내용에 직접 적은 민감한 정보는 사용자가 확인해야 한다.
- [x] **위임 상태 [#93](https://github.com/SUNGMYEONGGI/OCTO-CREW/issues/93)** Bot마다 요청 대기, 실제 진행, 승인 대기와 결과를 구분한다. 질문과 승인에 요청자를 표시하고 작업별로 완료 표시를 붙였다. 갤러리에 조사, 작성, 검토 역할을 추가했다. 소개 페이지에서도 작업 중인 Bot의 이름과 상태를 표시한다.
- [x] **시간 루틴 [#70](https://github.com/SUNGMYEONGGI/OCTO-CREW/issues/70)** 대화와 설정에서 평일, 주간, 월간, 사용자 지정 일정을 편집하고 다음 실행 시각을 확인할 수 있다. 31일이 없는 달과 일광절약시간으로 사라진 시각은 건너뛴다. 같은 시각이 반복되면 첫 번째에만 실행한다.
- [x] **장기 부재 [#71](https://github.com/SUNGMYEONGGI/OCTO-CREW/issues/71)** 설정에서 켜면 기본 24시간 뒤 자동 실행을 멈춘다. 기존 실행은 계속하고 대기 이벤트는 비운다. 복귀 안내는 한 번만 보낸다. 메인 Bot 대화나 설정에서 다시 시작하면 다음 일정과 새 이벤트부터 처리한다.

[일정 테스트](test/routines.test.ts)는 윤년, 시각 전환, 최소 간격과 실제 로컬 MCP 호출을 확인한다. [메인 프로세스](test/turns.test.ts)와 [이벤트 테스트](test/triggers.test.ts)는 모의 잠금, 절전, 재시작, 늦게 도착한 응답을 확인한다. [Electron 테스트](test/electron.ts)는 임시 프로필에서 입력, 저장, 취소와 재개를 검증한다.

추가로 임시 폴더에서 파일 감시를 켜고 정지 전후에 파일 세 개를 만들었다. 재개한 뒤 만든 파일 하나만 전달됐다. 설치된 앱, 실제 계정, 키체인과 Mac의 실제 잠금·절전은 사용하지 않았다.

Node 22.24.0과 26.15.0에서 각각 새로 설치해 의존성 감사 0건, 테스트 187개 통과, 타입 검사와 앱·사이트 빌드를 확인했다. 별도 임시 홈에서 계정 조회를 끄고 전원 상태를 모의 처리한 뒤 메인 프로세스, preload, 화면을 실제 IPC로 연결했다. 템플릿 생성, 일정 편집, 일시정지, 새로고침, 재개 후의 저장 파일을 확인했다.

### API 사용량과 Bot별 자료 관리, 미리보기 5건

[PR #154](https://github.com/SUNGMYEONGGI/OCTO-CREW/pull/154) 이후 [실행 계획](docs/superpowers/plans/2026-12-20-bot-knowledge-and-usage.md)에 따라 비용 한도, 참고 문서와 기억, 대화에서 확인할 자료를 순서대로 개선했다.

- [x] **월 API 한도 [#76](https://github.com/SUNGMYEONGGI/OCTO-CREW/issues/76)** 설정에서 USD 한도를 정한다. 80%에 도달하면 알리고 100%부터 새 API 작업과 루틴을 멈춘다. 이미 시작한 작업은 계속한다. Claude SDK가 보고한 API 추정액만 합산하며 세션을 재개하면 차액만 더한다. 구독과 Codex는 토큰만 집계한다. 한도에 도달하면 Codex API 키로 실행하는 대화와 프로필 생성도 막는다.
- [x] **지식 문서 [#68](https://github.com/SUNGMYEONGGI/OCTO-CREW/issues/68)** DM 세부 정보에서 TXT, Markdown, PDF, DOCX, XLSX 문서를 추가하고 제거할 수 있다. Bot은 문서 이름을 보고 필요한 부분을 최대 4,000자까지 읽는다. 삭제 후 같은 이름으로 추가한 파일은 이전 세션에서 열 수 없다. 기존 답변에 인용된 내용은 남는다. 시트 연결 정보나 참조 문자열이 누락된 XLSX 파일은 저장하지 않는다.
- [x] **기억 가져오기 [#69](https://github.com/SUNGMYEONGGI/OCTO-CREW/issues/69)** 붙여 넣은 목록에서 원하는 항목을 최대 200개까지 고른다. 받을 Bot을 바꾸면 선택을 해제하고 중복과 남은 공간을 다시 확인한다.
- [x] **차트 [#75](https://github.com/SUNGMYEONGGI/OCTO-CREW/issues/75)** 작업 폴더의 `.viz.json`을 채팅과 라이브러리에서 막대, 선, 표로 표시한다. 확대 창에도 같은 표시 방식을 적용한다. 차트 안에서는 스크립트와 네트워크 요청을 차단한다.
- [x] **링크 미리보기 [#73](https://github.com/SUNGMYEONGGI/OCTO-CREW/issues/73)** 기본값은 꺼짐이다. 설정을 켜고 미리보기를 눌러야 해당 주소를 요청한다. 공개 IPv4로 연결되는 HTTPS 주소만 허용한다. 설정을 끄면 진행 중인 요청을 취소하고 캐시를 비운다. Markdown 본문에 직접 삽입된 이미지는 기존처럼 별도로 불러온다.

[문서 추출](test/knowledge.test.ts)은 임시 파일로, [링크 요청](test/links.test.ts)은 모의 DNS와 HTTPS 응답으로 확인했다. [메인 프로세스](test/turns.test.ts)와 [Electron 화면](test/electron.ts)에서 월 경계, 한도 변경, 문서 권한 회수, 기억 선택, 차트 격리와 늦게 도착한 응답을 검사했다. 실제 계정과 키체인, 설치된 앱은 사용하지 않았다.

독립 리뷰에서 확인한 다섯 문제에 회귀 테스트를 추가했다. 한도에 도달한 뒤 프로필 생성, 중지 직후 비용 반영, 세션 종료 전 문서 권한 기록, 불완전한 XLSX 거부, 80%와 100% 경계 표시를 포함해 테스트 212개가 통과했다. 0.01달러부터 1,000달러까지 1센트 간격으로 두 경계와 그 직전 값을 검사한 40만 건도 모두 일치했다. 별도 임시 홈에서 앱의 메인 프로세스와 preload, 화면을 IPC로 연결해 다섯 기능과 다시 열었을 때의 저장 상태를 확인했다.

### 대화별 초안과 전송 승인 개선 5건

[PR #155](https://github.com/SUNGMYEONGGI/OCTO-CREW/pull/155) 이후 대화를 바꾸거나 승인 설정을 수정할 때 메시지가 잘못 전달될 수 있는 세 경로를 먼저 고쳤다. 이어서 같은 승인 원칙을 Mail에 적용하고 `develop` 대상 PR의 검토 설정을 바꿨다. [실행 계획](docs/superpowers/plans/2026-12-20-workflow-updates.md)

- [x] **대화별 초안** 대화마다 본문·첨부·스킬을 따로 보관하고 스레드별로 답장을 복원한다. 전송 응답을 기다리며 쓴 다음 문장은 남겨 둔다. Bot이 답하는 동안 Enter를 눌러도 실행이 중지되지 않는다. 창을 닫거나 새로고침하면 초안은 사라진다.
- [x] **음성 메모와 음성 채팅** 대화를 옮기면 녹음을 멈춘다. 원래 대화로 돌아와도 이전 마이크 권한 요청과 음성 변환 결과는 폐기한다. 변환마다 임시 WAV 파일을 만들고 처리가 끝나면 지운다.
- [x] **외부 앱 전송 승인** Bot 설정에서 초안을 꺼도 현재 요청은 대기한다. 항상 허용을 누르면 어느 Bot이 어떤 도구를 이후에도 쓸 수 있는지 확인한다. 거부하거나 취소한 요청은 다시 실행하지 않는다.
- [x] **Mail 초안 [#74](https://github.com/SUNGMYEONGGI/OCTO-CREW/issues/74)** 받는 사람 한 명과 제목·본문을 편집하고 첨부 목록을 확인한다. Bot 작업 폴더의 일반 파일을 최대 5개, 합계 20 MiB까지 허용한다. 계정 쓰기 차단과 무인 실행 중에는 열 수 없다. 매번 승인해야 하며 발송은 사용자가 Mail에서 직접 한다.
- [x] **PR 검토 [#114](https://github.com/SUNGMYEONGGI/OCTO-CREW/issues/114)** 기존 CodeRabbit 검토 대상에 `^develop$`를 추가했다. [공식 설정](https://docs.coderabbit.ai/reference/configuration)과 스키마를 확인하고 브랜치 이름 10개 중 `develop`만 일치하는지 검사했다.

[Electron 화면](test/composer.ts)과 [메인 프로세스](test/turns.test.ts)에서 전송한 문장을 다시 입력해도 초안이 남고, 뒤로 가기에서 삭제한 대화를 건너뛰는지 확인했다. 음성 채팅은 해당 질문의 답변만 읽는다. Bot을 삭제하거나 작업이 끝나면 남은 승인을 취소하고, 팀에서는 다른 Bot의 답변을 받아 온다.

[PR #156](https://github.com/SUNGMYEONGGI/OCTO-CREW/pull/156) 검토에서 나온 Mail 관련 세 건도 반영했다. 첨부 파일을 열 때 경로 전체에서 심볼릭 링크를 차단한다. 파일마다 다른 임시 폴더를 써서 대소문자만 다른 이름도 유지한다. Mail이 초안을 만드는 도중 응답이 끊기면 ‘결과 미확인’으로 표시하고 재시도 전에 임시 보관함을 확인하도록 안내한다.

임시 프로필에서 합성 음원으로 녹음을 시험했다. [Mail 인계](test/mail.test.ts)는 모의 객체로 검사하고, macOS에서 작성 창을 여는 부분을 대체해 스크립트 입력과 한글 파일 경로를 확인했다. 실제 마이크, Mail 계정, 키체인과 설치된 앱은 사용하지 않았다.

### 0.5.0 릴리스 준비와 품질 개선 5건

[PR #156](https://github.com/SUNGMYEONGGI/OCTO-CREW/pull/156) 병합(`7e130eb`) 이후 `v0.5.0` 정식 배포 전에 [설계](docs/superpowers/specs/2026-12-21-release-readiness-0.5.0-design.md)·[실행 계획](docs/superpowers/plans/2026-12-21-release-readiness-0.5.0.md)에 따라 다음 5건을 완료했다.

- [x] **트리거·웹훅 수명주기와 오류 처리** 웹훅 본문을 `Buffer` 청크로 받아 UTF-8 멀티바이트 깨짐을 막고, 64 KiB 초과 요청은 `413`으로 거부하며 헤더(10초)·요청(30초) 타임아웃을 적용했다. 폴더 감시 런타임 오류와 GitHub PR 폴링 오류를 루틴 상태에 한 줄로 표시하고 중복 폴링 방지와 저장소 변경 시 상태 초기화를 추가했다. 종료 취소 시 감시가 끊기지 않도록 `will-quit`에서 정리한다.
- [x] **차트 다크모드, 캐시 정리, HTML 미리보기 격리** 차트가 시스템 다크모드를 따르고 테마·OS 설정 변경 시 즉시 갱신되도록 수정했다. Mermaid 다이어그램 캐시를 64건으로 제한하고, 사라진 음성 메모의 `<audio>` 정지·DOM 캐시 정리를 추가했다. 라이브러리 `.html`/`.htm`(2 MiB 이하 UTF-8 텍스트)은 `file://` URL 대신 스크립트가 차단된 오프라인 CSP(`sandbox=""`, `srcdoc`)로 표시하고, CSP 메타 태그를 문서 시작부의 `<!doctype>` 직후(없으면 맨 앞)에만 삽입해 주석이나 늦은 `<head>` 태그로 인한 우회를 차단했다. SVG 뷰어도 DOMPurify SVG 프로파일로 정화한다.
- [x] **영문 UI(i18n) [#19](https://github.com/SUNGMYEONGGI/OCTO-CREW/issues/19)** `Settings.language`(`auto`·`ko`·`en`, 기본 `auto`)를 추가해 시스템 언어 자동 감지와 설정 › 일반 › 외관에서의 실시간 언어 전환을 지원한다. `src/renderer/i18n/{ko,en,index}.ts`를 Electron 의존성 없이 구성해 렌더러·사이트·Node 테스트에서 공존하고, 키·플레이스홀더 일치를 단위 테스트로 검증한다.
- [x] **의존성 감사와 실물 macOS 패키징 검증** 새 의존성을 추가하지 않고 `npm audit --audit-level=low` 취약점 0건을 확인했다. `electron-builder@27.0.0-alpha.18`·`electron@45.2.3`로 로컬 arm64 DMG(364,080,068 B)와 ZIP(353,028,916 B)을 빌드해 `latest-mac.yml`(`version: 0.5.0`)의 크기·SHA-512 일치, `codesign --verify --deep --strict`, `Info.plist` 버전·권한 문구, `app.asar`(45 MiB)·`out/stt.swift`, 내장 바이너리(`2.1.295 (Claude Code)`, `codex-cli 0.163.0`)를 확인했다. 실제 키체인 인증서·공증·계정은 사용하지 않았다.
- [x] **v0.5.0 버전 상향과 문서 동기화** `package.json`과 `package-lock.json`을 `0.5.0`으로 올리고 `scripts/release.ts check` 통과(`version=0.5.0`)를 확인했다. `README.md`와 `TODO.md`를 영문 UI, 웹훅 제한, 오프라인 HTML 샌드박스, 검증 결과에 맞췄다.

열려 있는 Dependabot PR 5건(`#80`, `#82`, `#119`, `#120`, `#121`)은 이번 릴리스 범위에서 보류했다(`#121`은 이미 `mermaid@12.4.1`로 대체됨). Node.js `v26.15.0`·npm `12.2.3`에서 타입 검사, 단위 테스트 238/238(실패·건너뜀 0건), 앱 빌드, Electron 검사, 사이트 빌드, `git diff --check`가 모두 통과했다.
