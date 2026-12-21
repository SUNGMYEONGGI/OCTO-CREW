<div align="center">

<img src="build/icon.png" width="128" alt="OCTO CREW icon">

# OCTO CREW

**A team of AI coworkers that lives on your Mac and runs on the subscriptions you already pay for.** Give each Bot a name, a personality, a model, a memory and a folder of its own, then talk to them the way you talk to people: in DMs, in groups and in threads.

Claude Bots use your Claude login through the Claude Agent SDK. ChatGPT Bots and image generation use your ChatGPT login through the Codex SDK. OCTO CREW saves chat history on your Mac. The model provider receives your requests and the context the Bot needs, and connected apps receive the arguments you send them.

[**Website**](https://sungmyeonggi.github.io/OCTO-CREW/) · [**Download**](https://github.com/SUNGMYEONGGI/OCTO-CREW/releases/latest/download/OCTO-CREW-arm64.dmg) · [**Quick start**](#quick-start) · [**Features**](#features) · [**Architecture**](#architecture) · [**Security model**](#security-model) · [**Build and release**](#build-and-release)

[![Release](https://github.com/SUNGMYEONGGI/OCTO-CREW/actions/workflows/release.yml/badge.svg)](https://github.com/SUNGMYEONGGI/OCTO-CREW/actions/workflows/release.yml)
[![Latest release](https://img.shields.io/github/v/release/SUNGMYEONGGI/OCTO-CREW)](https://github.com/SUNGMYEONGGI/OCTO-CREW/releases/latest)
![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178c6.svg)
[![License: Apache 2.0](https://img.shields.io/badge/license-Apache%202.0-blue.svg)](./LICENSE)
![Platform: macOS arm64](https://img.shields.io/badge/platform-macOS%20arm64-lightgrey.svg)
![Alpha](https://img.shields.io/badge/status-alpha-orange.svg)

</div>

> **Alpha, and a personal project.** OCTO CREW is early. It has been exercised by hand, not evaluated on real workloads. Expect rough edges, and read [Security model](#security-model) and [Limitations](#limitations) before you point it at anything that matters.

> **Your subscriptions, your machine.** OCTO CREW signs in through the Claude Code and Codex logins on this computer. It never asks for your password, never ships an OAuth client of its own for those logins, and keeps every conversation, memory and file under `~/Library/Application Support`.

> **Korean and English UI.** The app follows your system language (`auto`) and switches live between Korean and English in Settings › General › Language. Default Bot prompts and templates remain in Korean. The Bots answer in whatever language you write to them.

## What it is

A desktop chat app in which every contact is an agent. A fresh install starts with one Bot, **Octo**, which is also the **main Bot** (★): the first one you talk to, and the one that hands work to the others. Add more from `⌘N`, from a template, or from a CSV file.

Each Bot is configuration, not code:

- a **name, label, color and avatar**: one of the OCTO CREW characters (Octo, Drop, Fold, Gem) in any color, a hand-drawn pixel body, or a profile icon generated with ChatGPT,
- a **system prompt** that sets its role and personality,
- a **model**: any Claude model your subscription offers, or a ChatGPT model through Codex,
- **skills** it can load on demand and **MCP servers** it may use,
- an editable **memory** of facts, with recent additions and edits first in the prompt,
- a **workspace**: its own folder, which is "its computer". Files it saves there show up in the library panel.

Bots work together. The main Bot gets a list of the team and their roles in its system prompt, and delegates with `message_bot`. Independent tasks go to several Bots at once. In a thread, anybody, human or Bot, can pull another Bot in with `@name`, and the Bots carry the conversation between themselves while you watch or step in.

OCTO CREW reviews Claude tool calls and the app tools available to Codex. Codex handles its own shell and file operations in a sandbox. See [Security model](#security-model).

## Built on two agent SDKs

| Engine | Used for | Authenticates with |
| --- | --- | --- |
| [Claude Agent SDK](https://docs.claude.com/en/docs/agent-sdk/overview) (`@anthropic-ai/claude-agent-sdk`) | Claude Bots, conversation summaries | The Claude Code login on this Mac (subscription), or an Anthropic API key, or any Anthropic-compatible endpoint |
| [Codex SDK](https://github.com/openai/codex) (`@openai/codex-sdk`) | ChatGPT Bots, image generation, profile icons | The Codex (ChatGPT) login, kept in an app-private `CODEX_HOME` |

Both engines see the same app tools (`ask_user`, `remember`, `message_bot`, ...). Claude Bots use an in-process MCP server. Codex Bots share one loopback HTTP listener on a random port. Each turn has its own bearer token, which expires when the turn ends. The Claude SDK opens the external MCP servers you grant to a Bot for each turn. OCTO CREW checks server status and tool lists separately and closes those connections after each check.

## Requirements

- macOS on Apple Silicon (arm64)
- To build from source, use Node.js 22.22.2 or newer on the 22.x line (CI), 24.15.0 or newer on 24.x, or 26+.
- A Claude subscription, signed in with [Claude Code](https://docs.claude.com/en/docs/claude-code) (`claude`, then log in). An Anthropic API key also works.
- Optional: a ChatGPT subscription for ChatGPT Bots and image generation (sign in from 설정 › 일반)
- Optional: Xcode Command Line Tools (`xcode-select --install`) for on-device speech recognition
- Optional: the GitHub CLI (`gh auth login`) for GitHub pull request triggers

## Quick start

### From a release

The quickest way installs the latest release into Applications and opens it:

```sh
curl -fsSL https://sungmyeonggi.github.io/OCTO-CREW/install.sh | sh
```

Files downloaded with `curl` carry no quarantine flag, so macOS doesn't show the "Apple could not verify OCTO CREW" warning. The script is [`site/install.sh`](site/install.sh).

The script checks the DMG's SHA-256, which only catches a damaged download because it comes from the same release. When the [GitHub CLI](https://cli.github.com) is installed and signed in, it also checks the build provenance that the release workflow signs with Sigstore, and refuses a DMG that wasn't built by it. Set `OCTOCREW_REQUIRE_PROVENANCE=1` to make that check required. To check a DMG you downloaded yourself:

```sh
gh attestation verify OCTO-CREW-arm64.dmg --repo SUNGMYEONGGI/OCTO-CREW \
  --signer-workflow SUNGMYEONGGI/OCTO-CREW/.github/workflows/release.yml
```

To install by hand instead:

1. Download [`OCTO-CREW-arm64.dmg`](https://github.com/SUNGMYEONGGI/OCTO-CREW/releases/latest/download/OCTO-CREW-arm64.dmg), the latest release (or pick one from [Releases](https://github.com/SUNGMYEONGGI/OCTO-CREW/releases)).
2. Drag **OCTO CREW** to Applications.
3. Builds without a Developer ID signature are ad-hoc signed, so Gatekeeper stops the first launch. Open System Settings › **Privacy & Security** and click **Open Anyway**, or run:

   ```sh
   xattr -dr com.apple.quarantine "/Applications/OCTO CREW.app"
   ```

### From source

```sh
git clone https://github.com/SUNGMYEONGGI/OCTO-CREW.git
cd OCTO-CREW
npm install
npm start      # builds into out/ and launches Electron
```

The app picks up your Claude Code login on first launch. If it does not, open 설정 (`⌘,`) › 일반 and sign in to Claude there.

## Try it

- Say hello to **Octo**, then ask it to create two Bots with different roles (or press `⌘N`).
- Ask the main Bot something that needs both of them. Watch the activity row ("A, B 작업 중…") and open the background tasks panel.
- Reply in a thread and write `@<Bot name>` to bring another Bot in; tell them to discuss and come back with one answer.
- Ask a Bot to `remember` something about you, then open its settings and edit the memory.
- Ask a Bot to check something every morning at 9, or whenever a file lands in `~/Downloads`. It creates a routine.
- Use the mic button for a voice memo, or start voice chat (wave button) and talk back and forth.
- Add a ChatGPT Bot and ask it to draw something.

## Main surfaces

| Surface | Purpose |
| --- | --- |
| Sidebar | Bots, groups and sections. Pinned first, unread dots, ★ on the main Bot. Right-click for pin, move to section, mark unread, rename, set as main Bot, hide, delete. |
| Chat | DMs and group chats with streaming replies, reactions, attachments, rich rendering, question cards and approval cards. |
| Threads | Side conversations under any message. `@name` pulls in any Bot; Bots reply to each other there. |
| Right panel | The Bot's profile, memory, reference documents, skills, MCP servers, and its workspace library (files it made, viewable in-app). |
| Tasks panel | Running and recent background runs, with who is working on what. |
| `+` menu | New Bot, new group, templates, import Bots from CSV, import memory from another assistant. |
| 앱 연결 (`⇧⌘M`) | A catalog of 51 MCP apps (Google Workspace, Notion, Linear, GitHub, Figma, ...), custom MCP servers, `mcp.json` import, plugins. |
| 설정 (`⌘,`) | **일반** (account, providers, models, link previews), **컴퓨터** (permissions and review rules), **사용량 및 청구** (subscription usage and monthly API limit), **업데이트**, **스킬** and **루틴**. |
| Skills (`⇧⌘W`), Routines, Activity log | Opened from the command palette (`⌘K`), Bot settings and the support menu. |

### Keyboard shortcuts

| Keys | Action |
| --- | --- |
| `⌘K` | Go to a chat, run a command, or search past messages |
| `⌘N` | New Bot |
| `⌘,` | Settings |
| `⇧⌘M` | Connect apps |
| `⇧⌘W` | Skills |
| `⇧⌘F` | Find a Bot |
| `⌘I` | Focus the composer |
| `⌘B` | Toggle the sidebar |
| `⌥↑` / `⌥↓` | Previous / next chat |
| `⌘[` / `⌘]` | Back / forward |

## Features

- **Subscription first**: Claude Bots use the Claude Code OAuth login; ChatGPT Bots use the Codex login. API keys are optional, for those who want them, and are stored encrypted.
- **A main Bot that orchestrates**: one Bot is ★ main. Its system prompt lists the team with each role and tells it to delegate through `message_bot`, collect results, and report. Independent tasks are sent in parallel. The main Bot cannot be deleted until another takes its place.
- **Bot-to-Bot delegation**: `message_bot` drops a message in the target Bot's DM and returns its answer. If the target is busy, the call waits up to 10 minutes. Stopping the sender cancels its queued requests and stops the work it started in DMs and team chats. Other conversations keep running. Files and messages already delivered stay in the chat.
- **Threads where Bots talk to each other**: mentions in a thread reach any Bot; without a mention the thread's participants answer. Replies hand off from Bot to Bot inside the thread.
- **Who is doing what.** The 크루 gallery includes Drop for research, Fold for writing and Gem for review. Track each recipient from request through work, approval, completion, cancellation or error. Questions and approvals identify the Bot. The tasks panel keeps the last 30 runs of this session.
- **Memory you can edit.** You can save up to 500 facts per Bot, add up to 2,000 characters per fact and import up to 200 at a time. Paste a list under 다른 AI에서 가져오기 and select the rows to save. You can select rows past the first 200. Changing the receiving Bot clears the selection and checks for duplicates again. Bots can use `remember` and `forget`. Each prompt includes up to 12,000 characters of memory, starting with the latest edits. Older entries that exceed the limits stay on disk. You can shorten or delete them.
- **Reference documents.** In a Bot’s DM, open 세부 정보 › 지식 문서 › 문서 추가. Choose a UTF-8 TXT or Markdown file, a text PDF, DOCX or XLSX. Each original may be up to 8 MiB. Each Bot can store up to 20 documents and 2 MiB of extracted text. Spreadsheets support up to 20 sheets and 2,000 rows per sheet. Scans need OCR first.
  - OCTO CREW saves extracted text locally. The model receives names and can request excerpts. Removing a document revokes lookup and starts a fresh model session on the next turn. Existing replies, summaries and provider history may still contain quoted text. Templates omit the documents.
- **Monthly API budget.** In 설정 › 사용량 및 청구, enter a USD limit or leave it blank for no limit. The app warns at 80% and pauses new API-key turns at 100%, including routines and handoffs. Raising the limit or entering zero resumes new turns. The total resets each local calendar month. Running requests can exceed the limit.
  - Only [Claude SDK estimates](https://code.claude.com/docs/en/agent-sdk/cost-tracking) reported for API access count, including summaries and rule checks. Prior activity without a dated estimate is excluded. An old API session without a cost baseline starts fresh once. Subscription and Codex turns show token usage only. When the limit is reached, Codex API-key chats and profile image requests also pause. They do not add to the USD estimate. Use your provider's billing controls for a hard cap.
- **Conversation history.** A fresh session includes the Bot’s own replies. Above 40,000 characters, Haiku summarizes older messages and the Bot reads at least the last 20 in full. OCTO CREW reuses that summary until more than 40 messages follow it. 대화 압축 starts a fresh session on the next turn.
- **Scheduled routines.** Use 일정 추가 in a chat or 설정 › 루틴 to pick a Bot and preview the next run. Edit a time or prompt without resetting the failure count. Up to 20 routines can be active. Ten consecutive failures disable a routine. 지금 실행 is available only when the chat is idle.
  - `schedule_routine` takes one schedule. Use `every_minutes` (minimum 15), `daily_time` or `weekdays` (both `HH:MM`), `weekly` (e.g. `{"days":[1,5],"time":"17:00"}`) or `monthly` (e.g. `{"day":31,"time":"09:00"}`).
  - For `cron`, use five numeric fields in the order minute, hour, day of month, month, weekday (0 Sunday through 6 Saturday). Use `*` for either day of month or weekday. Lists, ranges and steps work, with a minimum slot spacing of 15 minutes. For example, `0 9 * * 1-5` runs on weekday mornings.
  - Times follow the Mac's local clock. Missing dates and clock times are skipped. A repeated time runs only on its first occurrence.
- **Pause while away.** Enable 장기 부재 시 일시정지 in 설정 › 루틴 and choose how many hours to wait (default 24). This is off by default. On return, use 다시 시작 in the main Bot's DM or settings. Running work can finish, and 지금 실행 is still available. Pausing clears queued events. Resuming skips missed runs, preserves disabled routines and keeps webhook tokens.
- **Routines on events**:
  - **Webhook**: `POST http://127.0.0.1:47819/hook/<key>` with `Authorization: Bearer <token>` and any UTF-8 body (up to 64 KiB; larger payloads return `413`). Loopback only. The token lives encrypted in `secrets.bin`, never in the URL or the chat: copy a ready-made curl line with **호출 명령** in the chat's routine list, and **토큰 교체** makes a new one. Requests without it get `401`; web pages can't send it. The body reaches the Bot fenced off as outside data.
  - **Folder**: any change under a folder, recursively, debounced by 5 seconds. Runtime watcher errors appear in the routine status.
  - **GitHub**: a pull request opened or updated in `owner/name`, polled every 5 minutes through `gh`. The first poll is a baseline. Polling errors appear in the routine status and clear on recovery.

  Events that arrive while the chat is busy, or within 60 seconds of the last run, queue (up to 5) instead of being dropped.
- **Unsent messages.** Each chat keeps its text, attachments and selected skill while you switch chats. Each thread keeps its own reply. 작성 중 appears in the sidebar without revealing the draft. Reloading or closing the window clears these drafts. While a Bot is busy, Enter keeps your text and the stop button cancels the run.
- **Approval cards.** `ask_user` shows a choice card and the Bot waits. You can edit an external app draft before sending it. Changing Bot 설정 › 초안 affects future requests. Confirming 항상 허용 also grants this Bot access to the same tool across chats, even when the recipient or arguments change.
- **Mail drafts.** Ask a Bot to open a draft in macOS Mail. Review the address, subject, body and file list, then click **Mail에서 초안 열기**. macOS may ask for permission to control Mail. Mail may sync drafts to your account. If you see **결과 미확인**, check the compose windows and Drafts folder before retrying. A partial draft may already exist. Review the draft and press Send yourself. To change attachments, discard the request and ask for another draft.
- **Voice, on the device.** Voice memos and voice chat use macOS Speech through a small Swift helper compiled on first use. Choose a microphone in 설정 › 일반. Switching chats stops recording and discards any pending transcription. Each transcription uses its own temporary WAV file. Messages already sent remain in the chat.
- **Rich answers**: Markdown, Mermaid diagrams, KaTeX math, CSV as tables, generated images inline. The library previews HTML files (UTF-8 text up to 2 MiB) inside a script-free offline `srcdoc` sandbox (`sandbox=""`, strict offline CSP), PDFs (Chromium's viewer), and `.xlsx` workbooks, one tab per sheet (values only, read with macOS `unzip`).
- **Charts.** Ask a Bot to save a `.viz.json` file such as `{"title":"Visits","points":[{"label":"Mon","value":12},{"label":"Tue","value":18}]}`. Use up to 50 points and 32 KiB. Switch between bars, a line and a table in the chat or the library. The chart frame blocks scripts and network access.
- **Link previews.** Enable 설정 › 일반 › 링크 미리보기 to show buttons for the first three distinct eligible URLs per message. A click sends the URL, including its query, to the site. The site can see your IP. The app sends no cookies or login credentials and follows no redirects. Only HTTPS on port 443 with a public IPv4 DNS result is supported. The preview reads up to 96 KiB of HTML and a same-origin raster thumbnail up to 256 KiB. Turning the setting off cancels requests and clears the in-memory cache. Images embedded directly in Markdown still load independently of this setting.
- **Search past messages**: type two or more characters in `⌘K` to find messages in every chat and thread; picking one opens the chat and highlights it. Bots search the chats they are in with `search_conversations`.
- **Goals and task lists.** Use the `track_tasks` checklist above the composer to tick tasks or clear the list. When a Codex Bot uses `update_plan`, you also see its live count under Codex 계획. Only the checklist stays after the turn.
- **Skills.** Read the source and full text of any skill in 설정 › 스킬, even when disabled. Open 스킬 전문 보기 from the plugin prompt to review instructions before enabling them. A Bot can load enabled skills by name with `use_skill` or propose one with `propose_skill`. Save a proposal with the button on its card. Removing a skill from a Bot starts a fresh model session on its next turn. Prior chat messages stay in history.
- **Apps over MCP**: remote (URL, OAuth) and local (stdio) MCP servers, a catalog of 51, `mcp.json` import, and per-Bot grants. Google apps take a Google OAuth client you register once. To add an app for a Claude turn, type its full name as a separate mention, such as `@Gmail`, in your message or saved routine prompt. Mentions in replayed replies, attachments, email addresses and event payloads grant no access. If you need that app again, include the mention in a new message.
- **Notifications**: a system notification and a Dock badge for every approval or question waiting on you.
- **Share a Bot.** Open Bot 템플릿 내보내기 and check the full instructions and enabled skills for private text before copying the JSON or saving a file. Templates include the Bot's name, label, model and basic appearance. Accounts, app grants, memories, conversations, routines and custom images stay local.
  - In the template gallery, paste a code or import an `.octocrew.json` or legacy `.characterbot.json` file. Preview before creating the Bot or saving a local copy under 내 템플릿. Each template can contain up to 256 skills and 2 MiB of JSON. Imported skills belong to the new Bot. The main Bot sees the imported Bot’s name and short label in its team list. Its instructions stay out of that list. Bulk import from CSV still accepts up to 50 Bots.

## Bot tools

The tools every Bot gets from the app, on top of the file, shell and web tools of its engine:

| Tool | What it does |
| --- | --- |
| `ask_user` | Shows a question card with options; the Bot ends its turn and waits for the answer. |
| `remember` / `forget` | Adds or removes an entry in the Bot's memory. |
| `read_knowledge(name, query?)` | Returns up to 4,000 characters from this Bot's document, around the first match if a query is supplied. |
| `show_visualization(path)` | Reads a validated `.viz.json` file in this Bot's workspace and adds a chart to the chat. |
| `message_bot` / `message_bots` | Sends a DM to one or more Bots and returns each reply. Duplicate mentions of the same Bot count once. |
| `schedule_routine` | Creates a routine in this chat using `every_minutes`, `daily_time`, `weekdays`, `weekly`, `monthly`, `cron`, `webhook`, `watch_path` or `github_repo`. |
| `cancel_routine` | Switches a routine off. |
| `use_skill` | Loads the full text of a skill enabled for this Bot. |
| `propose_skill` | Proposes a new skill as a card; saved on your click. |
| `set_status` | Shows what the Bot is doing under its avatar, e.g. "학회 정보 검색 중". |
| `list_models` | Lists the models a new Bot can run on. |
| `create_bot` / `update_bot` | Creates a Bot with a name, role, instructions and model, or changes them. |
| `create_team` / `add_to_team` | Creates a team chat with the given Bots, or adds members. |
| `message_team` | Posts to a team chat and returns the members' replies. |
| `mail_draft(to, subject, body, attachments?)` | Opens a Mail draft for one recipient. Supply up to five regular files as relative paths in this Bot's workspace (20 MiB total). The app passes the copies prepared for review. Hidden paths, links and duplicate file names are rejected. |
| `request_meeting_approval` | Asks whether to accept an invitation. With account writes enabled and one Google Calendar connection, the same Bot can send the selected reply once in that chat within five minutes. A different event, calendar, comment or response still goes through normal review. |
| `search_conversations` | Finds messages in the chats this Bot is in (all words, newest first). |
| `track_tasks` | Shows this chat's goal and checklist above the composer; each call replaces the list. |

## Security model

- **Tool approval.** Claude tools, including subagent calls, go through a `PreToolUse` hook. The SDK refuses calls that the hook did not approve. Codex uses the same review for OCTO CREW tools. Its own shell and file operations use the Codex sandbox.
- **Rules, deny first**: your rules match on tool name (glob), Bot, and a regular expression over the arguments. `deny` is evaluated before `allow`, then `ask`. A broken pattern never widens access.
- **Natural-language review rules**: "ask me before anything that sends email" and the like, evaluated per call. Conflicts and failed reviews require confirmation. The app caches up to 500 results using hashed keys and clears them when you edit the rules.
- **Outside apps ask before writing**: a connected app's tool that is not a read (`list`, `get`, `search`, `read`, ...) asks first by default.
- **Account writes are blocked by default.** `blockAccountWrites` blocks Mail drafts and writes to account-linked apps, including Slack and Gmail. If you enable account writes in 설정 › 컴퓨터, `mail_draft` still requires a separate approval each time. Scheduled and event-driven runs cannot open drafts. Explicit deny rules still apply.
- **Nobody watching means no**: in a scheduled run, `ask` fails closed.
- **Codex Bots are fenced in**: an app-private `CODEX_HOME`, with apps, plugins, computer use and the browser switched off. Only the app's own tools are mounted.
- **Your Claude setup stays out**: Bots run with `settingSources: []`, so your `~/.claude` hooks, `CLAUDE.md` and plugins never reach them.
- **Secrets encrypted at rest**: OAuth tokens, API keys and MCP secrets live in `secrets.bin`, encrypted with Electron `safeStorage` (the macOS Keychain), and show only masked in the UI.
- **Loopback only**: the webhook server and the shared MCP listener bind to `127.0.0.1`.
- **Codex token counts.** The app counts changes in thread totals and includes cached input once. For threads saved without a baseline, it uses the first nonzero report as the starting point. That turn adds no tokens to the displayed total. Historical counts stay unchanged.
- **Activity log.** OCTO CREW keeps up to 1,000 tool calls and shows the latest 200 in Settings. 결과 미확인 means no final result arrived. Stopping a Bot can leave a request in flight. Check the destination before sending it again. Automatic model fallback is available only before the first tool call.

> **Scope of the block.** OCTO CREW checks claude.ai connectors and MCP servers with a URL, environment, headers or credentials in arguments. A write verb, an explicit `readOnlyHint: false` or a destructive hint counts as a write. Only a user-added HTTPS server on a recognized OAuth host can identify an ambiguous tool as read-only. The app ignores positive hints from plugins, JSON imports and claude.ai connectors. Korean names are supported. Server names must be unique after conversion to SDK keys. Avoid `__` and trailing underscores or spaces because `__` separates server and tool names.
>
> In Claude's shell the block catches common writes such as `git push`, AppleScript, GitHub CLI changes and HTTP uploads. Aliases, scripts and other clients can still send requests. Keep command approval on and keep credentials out of Bot workspaces.
>
> **Codex commands.** Network access requires both 항상 허용 and switching off 내 계정 앱에 쓰기 차단. Changing either setting to restrict the network cancels Codex turns that have this access. 먼저 묻기 permits workspace writes without networking. 허용 안 함 limits Codex to reads. Web search and the local app tools operate separately.
>
> **Outside triggers.** Webhooks, watched folders and pull requests can supply untrusted text. These runs and their helpers cannot use Claude's Bash. Codex runs them read-only without shell networking.

## Configuration

You can change these settings in the app.

| Path (under `~/Library/Application Support/OCTO CREW/`) | Contents |
| --- | --- |
| `state.json` | Settings, Bots, chats, memories, extracted reference text, skills, routines, rules, activity log and monthly API estimates. |
| `secrets.bin` | Tokens and keys, encrypted with `safeStorage`. |
| `codex/` | The app-private `CODEX_HOME` for ChatGPT Bots. |
| `icons/`, `codex-inbox/` | Generated images and their inputs. |
| `bin/stt` | The compiled speech recognition helper. |

OCTO CREW saves plain-text history and encrypted keys in separate, owner-only files. It writes changes to a temporary file before replacing the previous copy. If the app cannot read your history, it stops before opening a new profile. If a save fails, you can cancel quitting, free up space and try again. During an upgrade, look for `OCTO CREW.before-migration-*` next to the data folder if you need files from a folder that existed before the move.

Each Bot's working folder is `~/Library/Application Support/OCTO CREW Workspaces/<botId>/`, next to the data folder rather than inside it, so a step up from a Bot's folder reaches other Bots' folders, never `state.json` or `secrets.bin`. v0.4.6 moves older `workspaces/` folders there on first launch, with their Claude sessions.

Settings worth knowing:

| Setting | Where | Default |
| --- | --- | --- |
| Provider and model | 설정 › 일반 | Claude subscription, default model |
| 이 컴퓨터에서 실행 | 설정 › 컴퓨터 (first-run setup asks) | 먼저 묻기 (`ask`) |
| Automatic review | 설정 › 일반 | On |
| `blockAccountWrites` | 설정 › 컴퓨터 | `true` |
| Notifications, language, theme, accent, spellcheck, time zone, hardware acceleration | 설정 › 일반 | On, auto, system, Bot color, on, auto, on |

## Architecture

```
┌──────────────────────────── Electron main process ────────────────────────────┐
│                                                                                │
│  main.ts ── actions, Bot turns, delegation, notifications, broadcast           │
│     │                                                                          │
│     ├── state-sync.ts .... chat changes, status updates, save timing           │
│     ├── store.ts ......... state.json                                          │
│     ├── secrets.ts ....... secrets.bin via safeStorage                         │
│     ├── gateway.ts ....... allow / ask / deny, account-write block, audit      │
│     ├── routines.ts ...... schedules and limits                                │
│     ├── triggers.ts ...... webhook server :47819, folder watch, gh polling     │
│     ├── transcript.ts .... chat history to prompt                              │
│     │                                                                          │
│     ├── agent.ts ───── Claude Agent SDK ──── PreToolUse hook ──▶ gateway       │
│     │                       └── in-process MCP: tools.ts                       │
│     ├── imagegen.ts ─── Codex SDK ─────── loopback HTTP MCP: tools.ts          │
│     │                                                                          │
│     └── mcp.ts, oauth.ts, plugins.ts ... outside apps                          │
│                                                                                │
└──────────────────────────────────────▲─────────────────────────────────────────┘
                                       │ preload.ts: window.desktop
                                       │ init() · act(...) · onState · onPatch · onStream
┌──────────────────────────────────────┴───────── Renderer ──────────────────────┐
│  app.ts (sidebar, chat, threads, panels) · settings.ts · apps.ts               │
│  rich.ts (Markdown, Mermaid, KaTeX, CSV) · ui.ts (elements, icons, popovers)   │
└────────────────────────────────────────────────────────────────────────────────┘
```

The code is TypeScript in strict mode. `tsc` only type-checks; [esbuild](https://esbuild.github.io) bundles each process into `out/` (`scripts/build.mjs`).

| Path | Purpose |
| --- | --- |
| `src/main/main.ts` | App state and every renderer action (`Actions`), Bot turns, delegation, summaries, routines, notifications. |
| `src/main/agent.ts` | One Claude turn on the Agent SDK; Haiku summaries; plan usage and model list. |
| `src/main/imagegen.ts` | One Codex turn; image and profile icon generation; Codex login status and usage. |
| `src/main/tools.ts` | The app's tools as an in-process MCP server and over a shared loopback HTTP listener with a token per turn. |
| `src/main/gateway.ts`, `review.ts` | Rule matching, approval order, review cache and account-write checks. |
| `src/main/routines.ts` | Schedule validation, next run, limits. |
| `src/main/triggers.ts` | Webhook, folder and GitHub triggers. |
| `src/main/providers.ts` | Claude login, API key and custom endpoint providers. |
| `src/main/mcp.ts`, `oauth.ts`, `plugins.ts` | Outside MCP servers, their OAuth sign-in, plugins. |
| `src/main/transcript.ts` | Turns a chat (DM, group, thread) into the next prompt. |
| `src/main/store.ts`, `rename.ts` | Default state, file replacement and profile migrations. |
| `src/main/state-sync.ts`, `src/shared/state-patch.ts` | Detect chat edits, schedule saves and apply updates in the renderer. |
| `src/main/secrets.ts` | Load keys once, serialize asynchronous writes and recover older keys. |
| `src/main/memory.ts`, `src/renderer/memory.ts` | Memory limits, prompt selection, editing and imports. |
| `src/main/stt.swift` | On-device speech recognition. |
| `src/preload/preload.ts` | The bridge between renderer and main process. |
| `src/renderer/` | The UI: `app.ts`, `settings.ts`, `apps.ts`, `rich.ts`, `ui.ts`, `index.html`, `styles.css`. |
| `src/shared/types.ts` | Types both processes share: `Bot`, `Conv`, `Message`, `Settings`, `Broadcast`, `DesktopApi`. |
| `test/*.test.ts`, `test/electron.ts` | Independent Node tests and an Electron smoke test with a temporary profile. |
| `site/` | The landing page at [sungmyeonggi.github.io/OCTO-CREW](https://sungmyeonggi.github.io/OCTO-CREW/). |

The bridge is typed end to end: `act` takes an action name from `Actions` (`typeof actions` in `main.ts`), checks its arguments against that action's parameters and resolves to its return type, so a renamed action or a changed signature fails `npm run typecheck` in the renderer.

On startup and reload, the renderer gets a full snapshot via `onState`. After that, the main process sends changed fields and message rows via `onPatch` and answer text via `onStream`. Login and progress updates alone do not write chat history. The main process schedules a save after 400 ms of inactivity or every two seconds during continuous edits. It flushes pending changes before exit.

## Build and release

Builds use the `build` field in `package.json`. We pin [electron-builder 27.0.0-alpha.18](https://github.com/electron-userland/electron-builder/releases/tag/electron-builder%4027.0.0-alpha.18) because v26 still pulls in vulnerable build dependencies. Before changing this prerelease, verify the app signature, Electron fuses and unpacked SDK binaries in both the DMG and ZIP.

```sh
npm run typecheck  # tsc, no output files
npm test           # unit tests (tsx)
npm run build      # esbuild: out/main.cjs, out/preload.cjs, out/renderer/
npm run dist       # build, then dist/OCTO-CREW-arm64.dmg and OCTO-CREW-<version>-arm64-mac.zip
```

| Item | Value |
| --- | --- |
| App ID | `com.sungmyeonggi.octocrew` |
| Targets | `dmg`, `zip`, arm64 |
| Icon | `build/icon.icns`, made from `build/icon.svg` (Octo) |
| Packaged files | `out/**` (without source maps) and `package.json`; Node dependencies of the main process from `node_modules` |
| Unpacked from asar | the Claude Code binary, the Codex binary, `out/stt.swift`, so they can run |
| Signing | [Local and CI builds](build/package-mac.sh) require an app signature. With `CSC_LINK` they use the supplied certificate. Without it, the [ad hoc signer](build/adhoc-sign.mjs) skips identity discovery. |
| Entitlements | `build/entitlements.mac.plist`: JIT, unsigned executable memory, library validation off, microphone |

### Releasing

On a release or hotfix branch, run `npm version <major.minor.patch> --no-git-tag-version` with the planned version. Commit both `package.json` and `package-lock.json`. After `npm ci`, run `node_modules/.bin/tsx scripts/release.ts check` to check the version against the remote tags without publishing.

App changes merged into `main` trigger [Release](.github/workflows/release.yml) on `macos-15`. You can also start it from Actions. Site or Markdown changes alone skip the release. CI and Release each have a 20-minute job limit. A new commit to a PR cancels its previous CI run. An active release keeps running.

1. The workflow reads the exact package version. A mismatched lockfile, a failed tag lookup, an existing `v<version>` or a newer stable tag stops the run.
2. It type-checks, tests, builds the DMG and ZIP, and signs their build provenance.
3. It checks the version and artifacts again, creates the tag at the workflow commit, then publishes the release as latest. The download link stays at `releases/latest/download/OCTO-CREW-arm64.dmg`. The same file ships as `PixelBot-arm64.dmg` for older links.

If a run fails before creating the tag, fix the cause and retry while that version is still current. If the tag exists, inspect its commit, any draft and uploaded assets in GitHub Releases. Finish a matching draft only after checking the artifacts, or prepare a new patch version. Reruns never move or delete a tag.

The app checks GitHub Releases and opens the release page for manual installation. The compatibility file `latest-mac.yml` is unsigned unless an update signing key is supplied to the build. The app never uses that file to install updates.

### Website

`site/` is a static page bundled by `scripts/build-site.mjs` (it reuses the app's avatar renderer from `src/renderer/ui.ts`). `.github/workflows/pages.yml` deploys it to GitHub Pages at <https://sungmyeonggi.github.io/OCTO-CREW/> whenever it changes. The page reads the latest release's version, date and size from the GitHub API, so a new release shows up without a redeploy.

```sh
npm run site                      # _site/
cd _site && python3 -m http.server
```

For a signed and notarized build, add these repository secrets:

| Secret | Value |
| --- | --- |
| `CSC_LINK` | Developer ID Application certificate (`.p12`), base64 |
| `CSC_KEY_PASSWORD` | Its password |
| `APPLE_ID` | Apple ID used for notarization |
| `APPLE_APP_SPECIFIC_PASSWORD` | An app-specific password for it |
| `APPLE_TEAM_ID` | Your team ID |

### Remaking the icon

```sh
cd build && mkdir icon.iconset
for s in 16 32 128 256 512; do
  rsvg-convert -w $s -h $s icon.svg -o icon.iconset/icon_${s}x${s}.png
  rsvg-convert -w $((s*2)) -h $((s*2)) icon.svg -o icon.iconset/icon_${s}x${s}@2x.png
done
iconutil -c icns icon.iconset -o icon.icns && rm -r icon.iconset
rsvg-convert -w 1024 -h 1024 icon.svg -o icon.png
```

`icon.svg` is Octo, drawn by the app's avatar renderer (`avatarSvg` in `src/renderer/ui.ts`) on the macOS rounded square.

## Development

```sh
npm start                                                       # build and run from source
npm run build && npx electron . --remote-debugging-port=9333   # with DevTools over CDP
npm run typecheck
npm test
npm run build
npm run test:electron                                          # run after the app build
npm run site
```

Running from source stores data in `~/Library/Application Support/OCTO CREW Dev`; the installed app uses `OCTO CREW` (an older `PixelBot` or `CharacterBot` folder moves over on first launch), so a fresh install starts at the first-run setup (account sign-in, name, starter team, first task).

Optional cloud backup on Supabase: see [docs/supabase.md](docs/supabase.md).

The [CodeRabbit configuration](.coderabbit.yaml) adds exactly `develop` to the existing review targets. The default branch keeps its usual reviews.

Rebuild and restart after a change. `npm start` does both. On pull requests and pushes outside `main`, [CI](.github/workflows/ci.yml) runs `npm ci`, `npm audit --audit-level=high` and the five checks above. The Electron test opens the bundled renderer with a temporary profile, edits a Bot, checks routine controls, plan counts, task edits and tool results, then verifies streaming, reload, offline math and diagrams, and saved history.

## Limitations

- macOS on Apple Silicon only.
- One person. No sign-in, teams or admin pages.
- Bots run directly on your Mac in their own folder, not in a VM or container, and have no browser of their own.
- Mail drafts require a configured macOS Mail account. OCTO CREW has no built-in email inbox, mobile app or payment features.
- Voice recognition is set to Korean (`ko-KR`).

## Roadmap

- [ ] An isolated computer per Bot: a local VM or container first, then the cloud
- [ ] A browser per Bot, with taking the wheel at a login or 2FA wall
- [ ] Gateway rules that block orders and payments on outside APIs
- [ ] An evaluation set built from real tasks
- [ ] Intel Macs and other platforms

## Acknowledgements

- OCTO CREW is an independent project, not affiliated with or endorsed by Anthropic or OpenAI.
- The gateway and routine limits borrow from [CopilotKit OpenBot](https://github.com/CopilotKit/OpenBot).
- Logos in the app catalog belong to their services and are used only to identify them.

## Contributing

- Open an issue before starting substantial work.
- Keep changes focused, and update this README when setup, behavior or security changes.
- Keep secrets, tokens and conversation data out of the repository.
- Run `npm run typecheck` and `npm test` before opening a pull request.

## License

[Apache License 2.0](./LICENSE) © 2026 SUNGMYEONGGI

The Claude Agent SDK, the Codex SDK and other dependencies are distributed under their own licenses and terms.
