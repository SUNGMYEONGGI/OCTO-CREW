## 0.5.0 릴리스 전 품질·안정화 개선과 영문 UI

`develop`(`7e130eb`)에 누적된 73개 커밋을 `v0.5.0`으로 정식 배포하기 전에, 코드 점검에서 확인한 안정화 포인트와 단독 구현 가능한 영문 UI([#19](https://github.com/SUNGMYEONGGI/OCTO-CREW/issues/19))를 마무리한다.

### 개선 범위 5건

1. **트리거·웹훅 수명주기와 오류 처리 (`src/main/triggers.ts`, `src/main/main.ts`)**
   - 웹훅 요청 본문을 `Buffer` 청크로 받아 멀티바이트 UTF-8 문자가 청크 경계에서 깨지지 않게 한다.
   - 요청 본문이 `64 KiB`(`MAX_BODY`)를 초과하면 HTTP `413`으로 거부하고 루틴을 실행하지 않는다. 헤더(10초)·요청(30초) 타임아웃을 설정한다.
   - `fs.watch` 런타임 `'error'` 이벤트와 GitHub PR 폴링 실패(`gh`) 오류를 루틴 상태에 한 줄로 표시하고, 폴링 중 중복 실행을 막는다. 저장소(`repo`)가 바뀐 루틴은 새 폴링 상태로 교체한다.
   - 종료가 취소될 수 있는 `before-quit` 대신 `will-quit`에서 `triggers.stop()`을 호출해 웹훅 서버와 감시자를 정리한다. 일시정지(`sync([], ...)`) 시에는 기존 포트를 유지하기 위해 서버를 닫지 않는다.

2. **렌더러 차트 다크모드, 캐시 제한 및 HTML 미리보기 격리 (`src/shared/viewer.ts`, `src/renderer/rich.ts`, `src/renderer/app.ts`, `src/main/main.ts`)**
   - `chartDocument`가 `dark()`를 사용해 시스템 다크모드(`theme: 'system'`)를 반영하고, 테마·OS 설정 변경 시 열린 차트 `srcdoc`를 즉시 갱신한다.
   - Mermaid 다이어그램 캐시를 64건으로 제한하고, 단조 증가 ID로 충돌을 막는다. 사라진 음성 메모 메시지의 `<audio>`를 정지하고 DOM 캐시(`voiceEls`)에서 제거한다.
   - 라이브러리 `.html`/`.htm` 파일은 2 MiB 이하 UTF-8 텍스트만 읽어 `file://` URL 대신 스크립트가 차단된 오프라인 CSP(`default-src 'none'; connect-src 'none'`) `srcdoc` `sandbox=""` iframe으로 표시한다. 부모 렌더러 CSP(`script-src 'self'`)를 그대로 유지하기 위해 인라인 스크립트는 허용하지 않으며, CSP 메타 태그는 문서 시작부의 `<!doctype>` 직후(없으면 맨 앞)에만 삽입해 주석이나 늦은 `<head>` 태그로 인한 우회를 막는다. SVG 뷰어는 DOMPurify SVG 프로파일로 정화한다.

3. **영문 UI(i18n) 지원 ([#19](https://github.com/SUNGMYEONGGI/OCTO-CREW/issues/19))**
   - `Settings.language`(`'auto' | 'ko' | 'en'`, 기본 `'auto'`)를 추가하고 설정 › 일반 › 외관에서 언어를 전환할 수 있게 한다.
   - `src/renderer/i18n/{ko,en,index}.ts`로 렌더러 UI 문자열을 통합해 컴파일 타임에 키 일치를 보장한다. `site/main.ts`와 Node 테스트가 깨지지 않도록 Electron API를 참조하지 않는다.
   - `describe(schedule, locale)`와 `previewMemories(pasted, bot, locale)`는 기본 `'ko'`를 유지하며 `'en'`을 지원한다.

4. **의존성 감사와 `electron-builder` 27 alpha 실물 패키징 검증**
   - 열린 Dependabot PR(`#80`, `#82`, `#119`, `#120`, `#121`)은 이번 릴리스에서 병합하지 않고 보류한다(`#121`은 이미 `mermaid@12.4.1`로 대체됨).
   - `npm audit --audit-level=low` 0건을 확인하고, `CSC_LINK='' APPLE_ID='' npm run dist`로 로컬 arm64 DMG/ZIP을 빌드해 임시 서명(`codesign --verify --deep --strict`), `Info.plist`, `latest-mac.yml` SHA-512 및 크기, 내장 Claude·Codex 실행 파일의 `--version`을 검증한다.

5. **v0.5.0 릴리스 준비와 `main` 배포**
   - `package.json`과 `package-lock.json`을 `0.5.0`으로 올리고 `scripts/release.ts check`를 통과시킨다.
   - `README.md`와 `TODO.md`를 최신 기능과 검증 결과에 맞춘다.
   - `develop` 병합과 CI 통과를 확인한 뒤 `develop` → `main` PR을 열어 완료된 이슈 23건을 연결하고 `develop` 브랜치는 유지한 채 병합한다. `Release`와 `Pages` 워크플로우 및 `v0.5.0` 릴리스 자산을 확인한다.
