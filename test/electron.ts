import assert from 'node:assert/strict';
import { once } from 'node:events';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { app, BrowserWindow, ipcMain, nativeTheme } from 'electron';
import { memoryActions } from '../src/main/memory';
import { StateSync } from '../src/main/state-sync';
import * as store from '../src/main/store';
import type { Message } from '../src/shared/types';
import { snapshot } from './snapshot';
import { composerSmoke } from './composer';
import { describe, nextRun } from '../src/shared/schedule';

async function smoke() {
  const out = path.resolve(__dirname, '../out');
  assert.equal(app.getPath('userData'), process.env.HOME, 'Expected an isolated Electron profile');
  const example = { octocrewTemplate: 1 as const, name: 'Paper', label: '리뷰', systemPrompt: '가'.repeat(1600) + 'end', model: '',
    skills: [{ name: 'summary', body: 'x'.repeat(240) + '<단계>', description: '초록' }] };
  let made = 0;
  let role = '';
  const file = path.join(app.getPath('userData'), 'smoke-state.json');
  const initial = store.defaultState();
  initial.settings.onboarded = true;
  initial.settings.language = 'ko';
  initial.bots[0].name = 'Demo';
  initial.plugins.push({ id: 'kit', name: 'Demo kit', description: '', path: '', version: '', enabled: false });
  initial.skills.push({ id: 'preview', name: 'Review', description: '요약', body: 'abc '.repeat(120) + '\n<img src=x>끝', source: 'kit', disabled: true });
  store.save(file, initial);

  const win = new BrowserWindow({
    show: false, width: 960, height: 600,
    webPreferences: { preload: path.join(out, 'preload.cjs'), contextIsolation: true, sandbox: true },
  });
  const page = win.webContents;
  const errors: string[] = [];
  page.on('console-message', (e) => { if (e.level === 'error') errors.push(e.message); });
  page.session.webRequest.onBeforeRequest(({ url }, done) => {
    const cancel = !/^(file|data|blob):/.test(url);
    if (cancel) errors.push(`Blocked external request: ${url}`);
    done({ cancel });
  });

  await composerSmoke(page, path.join(out, 'renderer/index.html'));
  win.setSize(1440, 960);

  // The production main process probes local provider accounts on launch.
  const state = store.load(file);
  const view = snapshot(state);
  let snapshots = 0;
  const sync = new StateSync(state, () => view, (...[event, payload]) => {
    if (event === 'state') snapshots++;
    page.send(event, payload);
  }, () => store.save(file, state), assert.ifError);
  ipcMain.handle('init', () => {
    sync.init();
    return true;
  });
  let scheduleSaved = false;
  const previewCalls: string[] = [];
  let finishPreview: (value: { title: string } | null) => void = () => assert.fail('Expected a delayed preview');
  ipcMain.handle('act', (_event, name, id, patch, status, routineId) => {
    if (name === 'linkPreview') {
      previewCalls.push(id);
      if (id.endsWith('/slow')) return new Promise<{ title: string } | null>(resolve => { finishPreview = resolve; });
      return { title: '<b>발표 자료</b>', description: '실험 설계', site: 'Demo',
        image: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=' };
    }
    if (name === 'updateSettings') {
      if ('language' in id) assert.ok(['auto', 'ko', 'en'].includes(id.language));
      else if ('linkPreviews' in id) assert.equal(typeof id.linkPreviews, 'boolean');
      else if ('monthlyLimitUsd' in id) assert.ok(id.monthlyLimitUsd === 10 || id.monthlyLimitUsd === 20);
      else assert.deepEqual(id, 'routineIdleHours' in id ? { routineIdleHours: 2 } : { pauseRoutinesWhenIdle: true });
      Object.assign(state.settings, id);
      return sync.change();
    }
    if (name === 'resumeRoutines') {
      assert.equal(id, state.routinePause?.id);
      state.routinePause = view.routinePause = null;
      sync.change();
      return true;
    }
    if (name === 'saveTimeRoutine') {
      const r = state.routines[0];
      assert.deepEqual([id, patch, status, routineId], [r.convId, r.botId, { prompt: '점검', weekly: { days: [1, 5], time: '17:00' } }, 'check']);
      r.schedule = { type: 'weekly', ...status.weekly };
      r.scheduleChangedAt = Date.now();
      view.routineInfo.check = { when: describe(r.schedule), nextRun: nextRun(r), url: null, error: null };
      scheduleSaved = true;
      sync.change();
      return r.id;
    }
    if (name === 'createAssistant') {
      const i = ['Octo', 'Drop', 'Fold', 'Gem'].indexOf(id);
      assert.ok(i > 0);
      assert.equal(patch.shape, i);
      assert.equal(patch.color, store.COLORS[i]);
      assert.deepEqual(status, []);
      role = id;
      return state.convs[0].id;
    }
    if (name === 'previewTemplate') { assert.deepEqual(JSON.parse(id), example); return example; }
    if (name === 'saveTemplate') {
      assert.deepEqual(id, example);
      state.templates.push({ ...example, id: 'saved' });
      sync.change();
      return 'saved';
    }
    if (name === 'createTemplateBot') {
      assert.equal(id.systemPrompt, example.systemPrompt);
      assert.deepEqual(id.skills, example.skills);
      made++;
      return state.convs[0].id;
    }
    if (name === 'addMemories') {
      assert.equal(id, state.bots[0].id);
      assert.deepEqual(patch, ['항목 201']);
      const saved = memoryActions(() => state.bots[0]).addMemories(id, patch);
      sync.change();
      return saved;
    }
    if (name === 'addKnowledge' || name === 'removeKnowledge') {
      assert.equal(id, state.bots[0].id);
      if (name === 'addKnowledge') state.bots[0].knowledge = [{ id: 'doc', name: '논문.md', bytes: 1536 }];
      else { assert.equal(patch, 'doc'); state.bots[0].knowledge = []; }
      return sync.change();
    }
    if (name === 'listFiles') return [
      { path: 'weekly.viz.json', mtime: 1, size: 500 },
      { path: 'report.html', mtime: 2, size: 140 },
    ];
    if (name === 'readFile') {
      if (patch === 'report.html') return {
        kind: 'html', name: patch,
        text: '<!doctype html><html><head><title>R</title><style>p{color:blue}</style></head><body><p id="out">offline report</p></body></html>',
      };
      assert.equal(patch, 'weekly.viz.json');
      return { kind: 'chart', chart, name: patch };
    }
    if (name === 'hostInfo') return null;
    if (name === 'getUsage') return { available: false, chatgpt: null };
    if (name === 'setTaskStatus') {
      assert.deepEqual([id, patch, status], [state.convs[0].id, 0, 'done']);
      state.convs[0].tasks!.items[0].status = status;
      return sync.change();
    }
    assert.equal(name, 'updateBot');
    assert.equal(id, initial.bots[0].id);
    assert.deepEqual(patch, { name: 'Orbit' });
    state.bots[0].name = patch.name;
    sync.change();
  });

  async function expectView(name: string, reply = '') {
    const deadline = Date.now() + 5_000;
    let actual;
    do {
      actual = await page.executeJavaScript(`(() => {
        const row = document.querySelector('#sidebar .conv.active .name');
        const input = document.querySelector('#panel .name-input');
        const bubble = document.querySelector('#chat [data-msg="reply"]');
        return [row?.checkVisibility() && row.innerText, input?.checkVisibility() && input.value, bubble?.textContent.trim() || ''];
      })()`);
      assert.deepEqual(errors, []);
      if (actual[0] === name && actual[1] === name && actual[2] === reply) return;
      await delay(25);
    } while (Date.now() < deadline);
    assert.deepEqual(actual, [name, name, reply]);
  }

  async function expectPage(expression: string, message: string) {
    const deadline = Date.now() + 5_000;
    while (!await page.executeJavaScript(expression)) {
      assert.deepEqual(errors, []);
      assert.ok(Date.now() < deadline, message);
      await delay(25);
    }
  }

  await win.loadFile(path.join(out, 'renderer/index.html'));
  await expectView('Demo');
  async function clickButton(selector: string, label: string) {
    const clicked = await page.executeJavaScript(`(() => {
      const button = [...document.querySelectorAll(${JSON.stringify(selector)})].find(b => b.innerText.trim() === ${JSON.stringify(label)});
      button?.click();
      return !!button;
    })()`);
    assert.ok(clicked, `Expected button ${label} in ${selector}`);
  }
  await clickButton('.section-title button', '문서 추가');
  await expectPage("document.querySelector('.knowledge-list')?.innerText.includes('논문.md') && document.querySelector('.knowledge-list').innerText.includes('1.5 KB')", 'Expected knowledge metadata');
  await clickButton('.knowledge-list button', '×');
  await expectPage("!document.querySelector('.knowledge-list')", 'Expected knowledge removal');
  const receiver = store.newBot('Receiver', 1);
  receiver.memories.push({ id: 'saved', text: '저장됨', ts: 0 });
  state.bots.push(receiver);
  sync.change();
  await expectPage("window.app.getState().bots.length === 2", 'Expected memory recipient');
  const paste = async (text: string) => page.executeJavaScript(`(() => {
    const el = document.querySelector('.dialog textarea');
    el.value = ${JSON.stringify(text)};
    el.dispatchEvent(new Event('input'));
  })()`);
  const memoryBoxes = '.memory-preview input[type=checkbox]';
  await clickButton('#panel .list button', '다른 AI에서 가져오기');
  await paste('- 저장됨\n• 취소할 내용\n- 취소할 내용');
  assert.equal(await page.executeJavaScript(`document.querySelectorAll('${memoryBoxes}').length`), 3);
  await page.executeJavaScript(`document.querySelector('${memoryBoxes}').click()`);
  await page.executeJavaScript("document.querySelector('.dialog select').selectedIndex = 1; document.querySelector('.dialog select').dispatchEvent(new Event('change'))");
  assert.ok(await page.executeJavaScript(`document.querySelector('${memoryBoxes}').disabled && !document.querySelector('${memoryBoxes}:checked')`));
  await clickButton('.dialog-foot button', '취소');
  assert.equal(state.bots[0].memories.length, 0);
  assert.equal(receiver.memories.length, 1);
  await clickButton('#panel .list button', '다른 AI에서 가져오기');
  await paste('1. 박사과정 준비 중\n2. 요약은 한국어로\n- 요약은 한국어로\n• 매주 수요일 연구회의');
  await clickButton('.memory-import button', '전체 선택');
  await page.executeJavaScript(`document.querySelector('${memoryBoxes}').click()`);
  assert.equal(await page.executeJavaScript(`document.querySelectorAll('${memoryBoxes}:checked').length`), 2);
  await paste(Array.from({length: 202}, (_, i) => '- 항목 ' + i).join('\n'));
  await clickButton('.memory-import button', '앞 200개 선택');
  assert.equal(await page.executeJavaScript(`document.querySelectorAll('${memoryBoxes}:checked').length`), 200);
  await clickButton('.memory-import button', '선택 해제');
  await page.executeJavaScript(`(() => {
    const rows = [...document.querySelectorAll('${memoryBoxes}')];
    rows[0].click(); rows[0].click(); rows[201].click();
  })()`);
  await clickButton('.dialog-foot button', '1개 가져오기');
  await expectPage("!document.querySelector('.memory-import') && document.querySelector('.memory-text')?.value === '항목 201'", 'Expected only the chosen memory');
  assert.deepEqual(state.bots[0].memories.map(m => m.text), ['항목 201']);
  assert.equal(state.bots.pop(), receiver);
  sync.change();
  await page.executeJavaScript("document.querySelector('.user-chip').click()");
  await clickButton('.popover button', '설정');
  await clickButton('.settings nav button', '사용량 및 청구');
  assert.ok(await page.executeJavaScript("!!document.querySelector('[name=monthlyLimitUsd]')"), 'Expected an opt-in monthly API limit');
  await page.executeJavaScript("document.querySelector('[name=monthlyLimitUsd]').value = '10'");
  await clickButton('.settings .api-budget button', '저장');
  await expectPage("window.app.getState().settings.monthlyLimitUsd === 10", 'Expected saved limit');
  await page.executeJavaScript("document.querySelector('.settings .close').click()");
  const now = new Date();
  const month = now.getFullYear() + '-' + String(now.getMonth() + 1).padStart(2, '0');
  state.apiSpend[month] = 8;
  sync.change();
  await expectPage("document.querySelector('.budget-notice')?.innerText.includes('80%')", 'Expected 80% warning');
  state.apiSpend[month] = 10;
  state.settings.chatgpt = true;
  for (const plan of ['API', 'plus']) {
    view.chatgpt = { loggedIn: true, plan };
    sync.change();
    await expectPage(`window.app.getState().chatgpt?.plan === '${plan}' && document.querySelector('.budget-notice')?.innerText.includes('중지')`, 'Expected stop at 100%');
    await page.executeJavaScript("document.querySelector('#panel [title=\"아바타 바꾸기\"]').click()");
    await clickButton('.dialog .seg button', 'AI 프로필');
    const paused = await page.executeJavaScript("[document.querySelector('.studio button.btn')?.disabled, document.querySelector('.studio').innerText.includes('월 API 한도')]");
    assert.deepEqual(paused, [plan === 'API', plan === 'API']);
    await clickButton('.dialog-foot button', '취소');
  }
  state.settings.chatgpt = false;
  view.chatgpt = null;
  sync.change();
  await clickButton('.budget-notice button', '한도 변경');
  await expectPage("document.querySelector('[name=monthlyLimitUsd]')?.value === '10'", 'Limit card should open usage');
  await page.executeJavaScript("document.querySelector('[name=monthlyLimitUsd]').value = '20'");
  await clickButton('.settings .api-budget button', '저장');
  await expectPage("window.app.getState().settings.monthlyLimitUsd === 20 && !document.querySelector('.budget-notice').innerText", 'Expected immediate resume on a raise');
  await clickButton('.settings nav button', '스킬');
  await clickButton('.settings .srow button', '전문 보기');
  assert.equal(await page.executeJavaScript("document.querySelector('.skill-body').textContent"), initial.skills[0].body);
  assert.ok(await page.executeJavaScript(`(() => {
    const el = document.querySelector('.skill-detail');
    return el.innerText.includes('Demo kit') && el.innerText.includes('꺼짐') && !el.querySelector('img,textarea,input');
  })()`));
  await page.executeJavaScript("document.querySelector('.dialog-head button').click()");
  assert.equal(state.skills[0].disabled, true);
  async function gallery() {
    await page.executeJavaScript(`document.querySelector('#sidebar [title="새로 만들기"]').click()`);
    await clickButton('.popover button', '템플릿 갤러리');
  }
  async function pasteExample() {
    await gallery();
    await clickButton('.dialog-foot button', '코드 붙여넣기');
    await page.executeJavaScript(`document.querySelector('.dialog textarea').value=${JSON.stringify(JSON.stringify(example))}`);
    await clickButton('.dialog-foot button', '미리보기');
    await expectPage(`document.querySelector('.template-preview .skill-detail .skill-body')?.textContent.endsWith('<단계>')`, 'Expected untruncated template');
  }
  await gallery();
  await clickButton('.gallery-cats button', '팀 운영');
  assert.ok(await page.executeJavaScript("document.querySelector('.gallery-detail').innerText.includes('매주 금 16:00')"));
  await clickButton('.dialog-foot button', '닫기');
  await pasteExample();
  await clickButton('.template-preview button', '스킬 1개 보기');
  assert.equal(await page.executeJavaScript("document.querySelector('.template-preview .dialog-body').scrollTop > 0"), true);
  await clickButton('.dialog-foot button', '취소');
  assert.deepEqual(state.templates, []);
  await pasteExample();
  assert.equal(await page.executeJavaScript("document.querySelector('.template-prompt').textContent"), example.systemPrompt);
  assert.equal(made, 0);
  await clickButton('.dialog-foot button', '내 템플릿에 저장');
  await expectPage("window.app.getState().templates.length === 1", 'Expected gallery save');
  assert.equal(made, 0);
  await gallery();
  await clickButton('.gallery-cats button', '내 템플릿');
  await clickButton('.gallery-detail button', '이 템플릿으로 만들기');
  await expectPage('!document.querySelector("#overlay.open")', 'Expected new Bot to be selected');
  assert.equal(made, 1);
  for (const name of ['Drop', 'Fold', 'Gem']) {
    await gallery();
    await clickButton('.gallery-cats button', '크루');
    await page.executeJavaScript(`[...document.querySelectorAll('.gallery-list button')].find(el => el.querySelector('b').innerText === '${name}').click()`);
    await clickButton('.gallery-detail button', '이 템플릿으로 만들기');
    await expectPage('!document.querySelector("#overlay.open")', 'Expected crew Bot creation');
    assert.equal(role, name);
  }
  await page.executeJavaScript(`(() => {
    const input = document.querySelector('#panel .name-input');
    input.focus();
    input.value = '  Orbit  ';
    input.dispatchEvent(new Event('change', { bubbles: true }));
    input.blur();
  })()`);
  await expectView('Orbit');
  const chat = state.convs[0];
  state.routines.push({
    id: 'check', convId: chat.id, botId: chat.botIds[0], prompt: '점검', schedule: { type: 'interval', minutes: 15 },
    enabled: true, failures: 0, createdAt: 1, lastRun: Date.now() - 60_000,
  });
  view.routineInfo.check = { when: '15분마다', nextRun: Date.now() + 900000, url: null, error: null };
  sync.change();
  const botId = chat.botIds[0];
  await expectPage("document.querySelector('#panel').innerText.includes('점검')", 'Expected routine');
  await clickButton('#panel button', '일정 추가');
  async function choose(kind: string) {
    await page.executeJavaScript(`(() => {
      const select = document.querySelector('.routine-editor [name=repeat]');
      select.value = '${kind}'; select.dispatchEvent(new Event('change'));
    })()`);
  }
  await choose('cron');
  await page.executeJavaScript(`(() => {
    const cron = document.querySelector('[name=cron]');
    cron.value = '* * * * *'; cron.dispatchEvent(new Event('input', { bubbles:true }));
  })()`);
  assert.ok(await page.executeJavaScript("document.querySelector('.routine-editor .preview').innerText.includes('15분') && document.querySelector('.routine-editor .primary').disabled"));
  await clickButton('.dialog-foot button', '취소');
  await clickButton('#panel button', '편집');
  assert.equal(await page.executeJavaScript("document.querySelector('[name=minutes]').value"), '15');
  await choose('cron');
  const soon = new Date(Date.now() + 5 * 60_000);
  const expression = `${soon.getMinutes()} ${soon.getHours()} * * *`;
  await page.executeJavaScript(`(() => {
    const field = document.querySelector('[name=cron]');
    field.value = '${expression}'; field.dispatchEvent(new Event('input', { bubbles:true }));
  })()`);
  const actualNext = nextRun({ ...state.routines[0], schedule: { type: 'cron', expression }, scheduleChangedAt: Date.now() });
  const expectedDay = new Date(actualNext).toLocaleDateString('ko-KR', { year: 'numeric', month: 'short', day: 'numeric' });
  assert.ok((await page.executeJavaScript("document.querySelector('.routine-editor .preview').innerText")).includes(expectedDay),
    'Preview should honor the same minimum spacing as the saved cron');
  await choose('weekly');
  await page.executeJavaScript(`(() => {
    document.querySelectorAll('[name=day]').forEach(el => el.checked = ['1','5'].includes(el.value));
    const time = document.querySelector('[name=time]');
    time.value = '17:00'; time.dispatchEvent(new Event('input', { bubbles:true }));
  })()`);
  assert.ok(await page.executeJavaScript("document.querySelector('.routine-editor .preview').innerText.includes('다음 실행')"));
  await clickButton('.dialog-foot button', '저장');
  await expectPage(`document.querySelector('#panel').innerText.includes('매주 월·금 17:00') && document.querySelector('#panel').innerText.includes('다음 실행')`, 'Expected saved weekly run');
  assert.equal(scheduleSaved, true);
  await page.executeJavaScript("document.querySelector('.user-chip').click()");
  await clickButton('.popover button', '설정');
  await clickButton('.settings nav button', '루틴');
  assert.ok(await page.executeJavaScript("document.querySelector('.settings').innerText.includes('다음 실행')"));
  await clickButton('.settings .srow button', '편집');
  assert.deepEqual(await page.executeJavaScript("[...document.querySelectorAll('[name=day]:checked')].map(el=>el.value)"), ['1', '5']);
  await choose('monthly');
  await clickButton('.dialog-foot button', '취소');
  assert.ok(await page.executeJavaScript("document.querySelector('.routine-idle .toggle')?.checked === false"));
  await page.executeJavaScript("document.querySelector('.routine-idle .toggle').click()");
  await expectPage("document.querySelector('[name=routineIdleHours]')?.value === '24'", 'Expected opt-in with 24-hour default');
  await page.executeJavaScript(`(() => {
    const input = document.querySelector('[name=routineIdleHours]');
    input.value = '2'; input.dispatchEvent(new Event('change'));
  })()`);
  await expectPage("window.app.getState().settings.routineIdleHours === 2", 'Expected idle time change');
  view.routinePause = state.routinePause = { id: 'pause', notified: true };
  chat.messages.push({ id: 'pause', role: 'assistant', botId, ts: Date.now(), routineNotice: true,
    content: '오랫동안 자리를 비워 루틴을 일시정지했어요. 다시 시작하면 다음 일정과 새 이벤트부터 실행해요.' });
  sync.change();
  await expectPage("document.querySelector('.routine-idle').innerText.includes('다시 시작')", 'Expected global resume');
  await page.executeJavaScript("document.querySelector('.settings .close').click()");
  await expectPage("document.querySelector('#panel').innerText.includes('일시정지') && !document.querySelector('#panel').innerText.includes('다음 실행')", 'Expected paused time label');
  await clickButton('#chat [data-msg=pause] button', '다시 시작');
  await expectPage("!document.querySelector('#chat [data-msg=pause] button') && document.querySelector('#panel').innerText.includes('다음 실행')", 'Expected a single-use resume button');
  assert.equal(state.routinePause, null);
  const routineDisabled = `[...document.querySelectorAll('#panel button')].find(b => b.innerText === '지금 실행')?.disabled`;
  view.runtime.running = [chat.id];
  const progress = { done: 0, total: 3 };
  view.runtime.active[chat.id] = { botId, queue: [], statuses: {}, plans: { [botId]: progress } };
  sync.refresh();
  await expectPage(routineDisabled, 'Expected disabled routine button');
  await expectPage(`document.querySelector('#chat .codex-progress')?.innerText.includes('0/3')`, 'Expected a plan without a checklist');
  chat.tasks = { goal: '내 작업', items: [{ text: '목록 확인', status: 'todo' }] };
  sync.change();
  await expectPage(`!!document.querySelector('#chat .goal-toggle')`, 'Expected editable checklist');
  await page.executeJavaScript(`document.querySelector('#chat .goal-toggle').click(); document.querySelector('#chat .task input').click()`);
  await expectPage(`!!document.querySelector('#chat .task.done')`, 'Expected checklist change');
  Object.assign(progress, { done: 1, total: 2 });
  sync.refresh();
  await expectPage(`document.querySelector('#chat .codex-progress').innerText.includes('1/2') && document.querySelector('#chat .task input').checked`,
    'Expected plan update to preserve checked tasks');
  const crew = ['Drop', 'Fold', 'Gem'].map((name, i) => store.newBot(name, i + 1));
  state.bots.push(...crew);
  const [drop, fold, gem] = crew.map(b => b.id);
  const active = view.runtime.active[chat.id];
  active.handoffs = [
    { botId: drop, convId: 'work', state: 'running' },
    { botId: fold, convId: 'work', state: 'waiting' },
    { botId: gem, convId: 'work', state: 'done' },
  ];
  view.runtime.active.work = { botId: drop, delegates: [fold], queue: [], statuses: {
    [drop]: { phase: 'working', subject: '자료', verb: '검색 중' }, [fold]: { phase: 'thinking', subject: '다른 요청', verb: '작성 중' },
  } };
  chat.messages.push({ id: 'ask', ts: 1, role: 'tool', content: '', botId: fold, card: { type: 'question', question: '다음 단계는?', options: ['진행'] } });
  view.runtime.pending = [
    { id: 'draft', botId: gem, convId: chat.id, tool: 'mcp__Mail__send', args: { body: '초안입니다' } },
    { id: 'check', botId, convId: chat.id, tool: 'Read', args: { path: 'example.md' } },
    { id: 'other', botId: drop, convId: 'elsewhere', tool: 'Read', args: {} },
  ];
  sync.change();
  await expectPage(`(() => {
    const lines = [...document.querySelectorAll('#chat .handoff')];
    const headers = [...document.querySelectorAll('#chat .card .requester')];
    return lines.length === 3 && lines[0].innerText.includes('Drop · 자료 검색 중') &&
      lines[1].innerText.includes('Fold · 요청 대기') && !lines[1].innerText.includes('다른 요청') &&
      lines[2].querySelector('.av-done') && document.querySelector('.task.done .av-done') &&
      headers.length === 3 && headers.every(h => h.querySelector('.avatar')) &&
      ['Fold · 질문', 'Gem · 전송 승인', 'Orbit · 작업 승인'].every(s => headers.some(h => h.innerText.includes(s)));
  })()`, 'Expected per-Bot work, checkmarks and request type');
  active.handoffs[1].state = 'running';
  view.runtime.active.work.statuses = { [drop]: { phase: 'working' }, [fold]: { phase: 'thinking' } };
  sync.refresh();
  await expectPage(`document.querySelector('#chat .crew-progress')?.innerText.includes('Drop · 도구 실행 중') &&
    document.querySelector('#chat .crew-progress')?.innerText.includes('Fold · 작업 중')`, 'Expected independent fallback states for teammates');
  active.handoffs[1].state = 'waiting';
  await page.executeJavaScript("document.querySelector('.draft textarea').value = '사용자 편집'");
  state.settings.theme = 'dark';
  view.runtime.pending.push({ id: 'work', botId: drop, convId: 'work', tool: 'Read', args: {} });
  sync.change();
  await expectPage(`document.querySelector('.handoff')?.innerText.includes('Drop · 승인 대기')`, 'Expected approval for matching Bot and chat');
  assert.equal(await page.executeJavaScript("document.querySelector('.draft textarea').value"), '사용자 편집');
  await page.executeJavaScript("document.querySelector('.tasks-btn').click()");
  await expectPage(`document.querySelector('.tasks')?.innerText.includes('Fold · 요청 대기')`, 'Expected handoff in background tasks');
  assert.ok(await page.executeJavaScript(`(() => {
    const body = document.querySelector('.dialog-body');
    const stop = body.querySelector('.danger').getBoundingClientRect();
    return stop.right < body.getBoundingClientRect().right && body.scrollWidth <= body.clientWidth;
  })()`), 'All task buttons should fit without horizontal scrolling');
  await clickButton('.dialog-foot button', '닫기');
  state.settings.theme = 'system';
  chat.messages.pop();
  view.runtime.pending = [];
  delete view.runtime.active.work;
  sync.change();
  delete view.runtime.active[chat.id];
  view.runtime.running = [];
  sync.refresh();
  await expectPage(`${routineDisabled} === false && !document.querySelector('#chat .codex-progress').textContent`, 'Expected idle controls');
  assert.equal(chat.tasks.items[0].status, 'done');
  const reply: Message = { id: 'reply', role: 'assistant', botId: state.bots[0].id, content: '작업', ts: Date.now() };
  chat.messages.push(reply);
  sync.change();
  await expectView('Orbit', '작업');
  sync.stream(chat.id, reply, ' 중');
  await expectView('Orbit', '작업 중');
  view.claude = { checking: true };
  sync.refresh();
  reply.content = '**완료**';
  sync.edit(chat, reply);
  await expectView('Orbit', '완료');
  assert.equal(snapshots, 1, 'edits must reach the renderer by patch');
  const loaded = once(page, 'did-finish-load');
  win.reload();
  await loaded;
  await expectView('Orbit', '완료');
  assert.equal(snapshots, 2);
  // Exercise the lazy diagram bundle and math renderer under the app's CSP, offline.
  reply.content = '$x^2$\n\n```mermaid\nflowchart LR\n A[Start] --> B[Finish]\n```';
  sync.edit(chat, reply);
  await expectPage(`(() => {
    const bubble = document.querySelector('#chat [data-msg="reply"]');
    return !!bubble?.querySelector('.katex math') && bubble.querySelector('.diagram svg')?.textContent.includes('Finish');
  })()`, 'Expected a typeset equation and a Mermaid SVG');
  const unsafeLabel = '<img src=x onerror=alert(1)>';
  const chart = { title: '주별 처리량', points: [
    { label: '1주', value: 16 }, { label: '2주', value: -4 }, { label: '3주', value: 0 }, { label: unsafeLabel, value: 21 },
  ] };
  const plot: Message = { id: 'chart', botId, role: 'tool', name: 'mcp__octocrew__show_visualization', content: '', outcome: 'ok', ts: Date.now(), card: { type: 'chart', chart } };
  chat.messages.push(plot);
  sync.change();
  await expectPage("!!document.querySelector('#chat .chart-view iframe')", 'Expected an inline chart');
  assert.ok(await page.executeJavaScript(`(() => {
    const frame = document.querySelector('#chat .chart-view iframe');
    return frame.getAttribute('sandbox') === '' && frame.srcdoc.includes("default-src 'none'") &&
      frame.title.includes('주별 처리량') && !frame.srcdoc.includes('<img');
  })()`));
  // A sandbox without allow-scripts rejects even an injected test script. Inspect the generated markup in an inert template.
  const frameHas = async (selector: string, root = '#chat') => {
    const text = await page.executeJavaScript(`(() => {
      const inert = document.createElement('template');
      inert.innerHTML = document.querySelector('${root} .chart-view iframe').srcdoc;
      if (inert.content.querySelector('script, img, a, form')) return null;
      return inert.content.querySelector(${JSON.stringify(selector)})?.textContent;
    })()`);
    assert.equal(typeof text, 'string', 'Missing chart frame content ' + selector);
    return text;
  };
  await frameHas('.bar');
  state.settings.theme = 'dark';
  sync.change();
  await expectPage("document.querySelector('#chat .chart-view iframe')?.srcdoc.includes('color-scheme:dark')", 'Expected dark chart theme');
  state.settings.theme = 'system';
  nativeTheme.themeSource = 'dark';
  sync.change();
  await expectPage("document.querySelector('#chat .chart-view iframe')?.srcdoc.includes('color-scheme:dark')", 'Expected system dark chart theme');
  nativeTheme.themeSource = 'light';
  await expectPage("document.querySelector('#chat .chart-view iframe')?.srcdoc.includes('color-scheme:light')", 'Expected system light chart theme');
  nativeTheme.themeSource = 'system';
  for (let i = 0; i < 80 && !page.mainFrame.frames.some(f => f.url === 'about:srcdoc'); i++) await delay(25);
  const frame = page.mainFrame.frames.find(f => f.url === 'about:srcdoc');
  assert.ok(frame);
  await assert.rejects(frame.executeJavaScript('1'), /Script not run/);
  assert.match(errors.shift() || '', /Blocked script execution in 'about:srcdoc'.*sandboxed/);
  await clickButton('#chat .chart-view button', '선');
  await frameHas('polyline');
  await clickButton('#chat .chart-view button', '표');
  assert.equal(await frameHas('table tbody tr:nth-child(4) th'), unsafeLabel);
  await clickButton('#chat .chart-view button', '확대');
  await expectPage("document.querySelector('.viewer .chart-view iframe')?.srcdoc.includes('<table')", 'Expected expanded table');
  await clickButton('.viewer .chart-view button', '막대');
  await frameHas('.bar', '.viewer');
  await page.executeJavaScript("document.querySelector('.viewer-head .circle-btn').click()");
  plot.outcome = 'refused';
  plot.effect = 'deny';
  delete plot.card;
  sync.edit(chat, plot);
  await expectPage("!document.querySelector('.chart-view')", 'Expected chart removal after denial');
  await clickButton('#panel .tab', '라이브러리');
  await expectPage("!!document.querySelector('#panel button.file')", 'Expected chart file in the library');
  await clickButton('#panel button.file', 'weekly.viz.json');
  await expectPage("!!document.querySelector('.viewer .chart-view iframe')", 'Expected chart viewer from the library');
  await frameHas('.bar', '.viewer');
  await page.executeJavaScript("document.querySelector('.viewer-head .circle-btn').click()");
  await clickButton('#panel button.file', 'report.html');
  await expectPage(`(() => {
    const f = document.querySelector('.viewer iframe.viewer-frame');
    return f && !f.hasAttribute('src') && f.getAttribute('sandbox') === '' &&
      f.srcdoc.includes("default-src 'none'") && f.srcdoc.includes("connect-src 'none'") && f.srcdoc.includes('offline report');
  })()`, 'Expected script-free sandboxed srcdoc HTML preview');
  for (let i = 0; i < 80 && !page.mainFrame.frames.some(f => f.url === 'about:srcdoc'); i++) await delay(25);
  const htmlFrame = page.mainFrame.frames.find(f => f.url === 'about:srcdoc');
  assert.ok(htmlFrame, 'Expected HTML srcdoc frame');
  await assert.rejects(htmlFrame.executeJavaScript('1'), /Script not run/);
  assert.match(errors.shift() || '', /Blocked script execution in 'about:srcdoc'.*sandboxed/);
  await page.executeJavaScript("document.querySelector('.viewer-head .circle-btn').click()");
  const selectPreviews = async (enabled: boolean) => {
    await page.executeJavaScript("document.querySelector('.user-chip').click()");
    await clickButton('.popover button', '설정');
    assert.ok(await page.executeJavaScript("!!document.querySelector('.settings [name=linkPreviews]')"), 'Expected preview preference');
    await page.executeJavaScript("document.querySelector('.settings [name=linkPreviews]').click()");
    await expectPage(`window.app.getState().settings.linkPreviews === ${enabled}`, 'Expected changed preview preference');
    await page.executeJavaScript("document.querySelector('.settings .close').click()");
  };
  chat.messages.push(
    { id: 'link', role: 'assistant', botId, ts: Date.now(), content: '[연구 결과](https://example.org/paper) [또 보기](https://example.org/paper) [내부](https://localhost/)' },
    { id: 'my-link', role: 'user', ts: Date.now(), content: 'https://example.org/slow.' },
  );
  sync.change();
  await expectPage("!!document.querySelector('[data-mid=link] a')", 'Expected citation');
  assert.equal(await page.executeJavaScript("document.querySelectorAll('.link-preview').length"), 0);
  await selectPreviews(true);
  await expectPage("document.querySelectorAll('button.link-preview').length === 2", 'Expected distinct HTTPS previews');
  assert.deepEqual(previewCalls, []);
  await page.executeJavaScript("document.querySelector('[data-mid=link] button.link-preview').click()");
  await expectPage(`(() => {
    const c = document.querySelector('[data-mid=link] .link-preview');
    return c?.innerText.includes('<b>발표 자료</b>') && !c.querySelector('b') &&
      c.innerText.includes('실험 설계') && c.innerText.includes('example.org') && c.querySelector('img')?.src.startsWith('data:image/png');
  })()`, 'Expected plain text metadata and a local thumbnail');
  await page.executeJavaScript("document.querySelector('[data-mid=my-link] button.link-preview').click()");
  await expectPage("document.querySelector('[data-mid=my-link] button.link-preview')?.disabled", 'Expected loading state');
  const mine = chat.messages.at(-1)!;
  mine.reactions = ['👍'];
  sync.edit(chat, mine);
  await expectPage("!!document.querySelector('[data-mid=my-link] .reaction')", 'Expected a refresh during a lookup');
  finishPreview(null);
  await expectPage("document.querySelector('[data-mid=my-link] button.link-preview:not(:disabled)')?.innerText.includes('다시 시도')", 'Expected retry on the new bubble');
  await page.executeJavaScript("document.querySelector('[data-mid=my-link] button.link-preview').click()");
  await expectPage("document.querySelector('[data-mid=my-link] button.link-preview')?.disabled", 'Expected retry lookup');
  await selectPreviews(false);
  assert.deepEqual(previewCalls, ['https://example.org/paper', 'https://example.org/slow', 'https://example.org/slow']);
  finishPreview({ title: 'STALE RESULT' });
  await selectPreviews(true);
  await expectPage("document.querySelectorAll('button.link-preview:not(:disabled)').length === 2", 'Expected reset on disabling previews');
  assert.equal(await page.executeJavaScript("document.body.innerText.includes('STALE RESULT')"), false);
  assert.equal(previewCalls.length, 3);
  await selectPreviews(false);
  const draft: Message = { id: 'draft', role: 'tool', botId: chat.botIds[0], name: 'mcp__Mail__send', sent: true, ts: Date.now(), content: '', outcome: 'unknown' };
  chat.messages.push(draft, { ...draft, id: 'sent', outcome: 'ok' });
  state.audit.push({ id: 'audit', ts: draft.ts, botId: chat.botIds[0], convId: chat.id, tool: 'Read',
    initiator: 'user', args: {}, effect: 'allow', outcome: 'interrupted', output: '' });
  sync.change();
  await expectPage(`(() => {
    const lines = [...document.querySelectorAll('#chat .sent-line')];
    return lines.length === 2 && lines[0].innerText === 'Mail · 결과 미확인' && lines[1].innerText.includes('보냄');
  })()`, 'Expected distinct statuses for unconfirmed and successful empty replies');
  const mail: Message = { id: 'uncertain', role: 'tool', name: 'mcp__octocrew__mail_draft', ts: Date.now(), content: '', outcome: 'unknown' };
  chat.messages.push(mail, { ...mail, id: 'cancel', outcome: 'interrupted' }, { ...mail, id: 'no', effect: 'deny', outcome: 'refused' });
  sync.change();
  await expectPage(`(() => {
    const lines = [...document.querySelectorAll('#chat .sent-line')].slice(2).map(el => el.innerText);
    return lines.length === 3 && lines.slice(0, 2).every(s => s.includes('결과 미확인') && s.includes('임시 보관함')) &&
      lines[2].includes('거부됨') && !lines[2].includes('미확인');
  })()`, 'Mail handoffs need a check-before-retry warning separate from a refusal');
  await page.executeJavaScript(`[...document.querySelectorAll('#panel .tab')].find(b => b.innerText === '컴퓨터').click()`);
  await expectPage(`document.querySelector('#panel .badge.interrupted')?.innerText.includes('중단')`, 'Expected interrupted audit entry');
  await page.executeJavaScript("document.querySelector('.user-chip').click()");
  await clickButton('.popover button', '설정');
  await page.executeJavaScript("(() => { const el = document.querySelector('.settings [name=language]'); el.value = 'en'; el.dispatchEvent(new Event('change')); })()");
  await expectPage(`document.documentElement.lang === 'en' && [...document.querySelectorAll('.settings nav button')].map(b => b.innerText.trim()).join(',') === 'General,Computer,Usage & Billing,Updates,Skills,Routines'`, 'Expected live English settings UI');
  await page.executeJavaScript("document.querySelector('.settings .close').click()");
  await expectPage(`[...document.querySelectorAll('#panel .tab')].map(b => b.innerText.trim()).join(',') === 'Details,Library,Computer' && document.querySelector('#chat .composer textarea').placeholder === 'Reply or start another topic' && !!document.querySelector('#chat [title="Add"]') && !!document.querySelector('#chat [title="Voice chat"]')`, 'Expected English panel and composer');
  await page.executeJavaScript("document.querySelector('.user-chip').click()");
  await clickButton('.popover button', 'Settings');
  await page.executeJavaScript("(() => { const el = document.querySelector('.settings [name=language]'); el.value = 'ko'; el.dispatchEvent(new Event('change')); })()");
  await expectPage(`document.documentElement.lang === 'ko' && [...document.querySelectorAll('.settings nav button')].some(b => b.innerText.trim() === '일반') && !!document.querySelector('#chat [title="추가"]') && !!document.querySelector('#chat [title="음성 채팅"]')`, 'Expected switch back to Korean UI');
  await page.executeJavaScript("document.querySelector('.settings .close').click()");
  assert.deepEqual(errors, []);
  assert.ok(sync.flush());
  assert.deepEqual(store.load(file), state);
  console.log('Electron passed: render, rename, routine, plan, checklist, tool outcomes, chat patch, stream, correction, reload, math, diagram and disk round trip');
}

app.whenReady().then(smoke).then(() => app.exit(0), (err) => {
  console.error(err);
  app.exit(1);
});
