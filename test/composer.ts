import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { ipcMain, type WebContents } from 'electron';
import { StateSync } from '../src/main/state-sync';
import { defaultState, newBot, newConv } from '../src/main/store';
import type { Attachment } from '../src/shared/types';
import { snapshot } from './snapshot';

// Use the real renderer and preload. Only the picker, accounts and SDK handoff are simulated.
export async function composerSmoke(page: WebContents, html: string) {
  const state = defaultState();
  state.settings.onboarded = true;
  state.settings.language = 'ko';
  const first = state.convs[0];
  first.messages.push(...['one', 'two'].map(id => ({ id, role: 'user' as const, content: id, ts: 1 })));
  const other = newBot('Other', 1);
  const second = newConv('dm', [other.id]);
  state.bots.push(other);
  state.convs.push(second);
  state.skills.push({ id: 'paper', name: 'Paper', description: '', body: 'draft', source: 'user' });
  state.bots[0].skillIds = ['paper'];
  const view = snapshot(state);
  const sync = new StateSync(state, () => view, (event, ...args) => page.send(event, ...args), () => {}, assert.ifError);
  const calls: unknown[][] = [];
  const stops: string[] = [];
  const decisions: unknown[][] = [];
  let release!: (ok: boolean | string) => void;
  let access: boolean | Promise<boolean> = true;
  let sentVoice!: () => void;
  let transcribing!: () => void;
  let transcript!: (text: string) => void;
  let choose!: (files: Attachment[]) => void;
  ipcMain.handle('init', () => sync.init());
  ipcMain.handle('act', (_, name, ...args) => {
    if (name === 'getUsage') return { available: false, chatgpt: null };
    if (name === 'pickAttachments') return new Promise<Attachment[]>(resolve => { choose = resolve; });
    if (name === 'updateBot') {
      assert.equal(args[0], first.botIds[0]);
      state.bots[0].drafts = args[1].drafts;
      return sync.change();
    }
    if (name === 'resolveApproval') {
      decisions.push(args);
      return true;
    }
    if (name === 'stop') return stops.push(args[0]);
    if (name === 'micAccess') return access;
    if (name === 'transcribe') {
      assert.match(args[0], /^data:audio\/wav;base64,/);
      transcribing();
      return new Promise<string>(resolve => { transcript = resolve; });
    }
    if (name === 'send') {
      calls.push(args);
      if (args[4]?.voice) sentVoice();
      return new Promise<boolean | string>(resolve => { release = resolve; });
    }
    assert.fail('Unexpected composer action ' + name);
  });
  const js = (code: string) => page.executeJavaScript(code);
  const until = async (expr: string) => {
    const deadline = Date.now() + 3000;
    while (!await js(expr)) {
      assert.ok(Date.now() < deadline, expr);
      await delay(20);
    }
  };
  const select = (id: string) => js(`window.app.select('${id}')`);
  const main = '#chat .composer textarea';
  const reply = '.thread-composer textarea';
  const click = (selector: string) => js(`document.querySelector('${selector}').click()`);
  const value = (selector = main) => js(`document.querySelector('${selector}').value`);
  const type = (text: string, selector = main) => js(`(() => {
    const el = document.querySelector('${selector}');
    el.value = ${JSON.stringify(text)};
    el.dispatchEvent(new Event('input'));
  })()`);
  const openThread = (i: number) => js(`document.querySelectorAll('#chat [title="스레드에서 답장"]')[${i}].click()`);
  const send = '#chat .composer .action';
  await page.loadFile(html);
  await until('!!window.app.getState()');
  await select(first.id);
  await type('/Pap');
  await js("document.querySelector('.suggest button').dispatchEvent(new MouseEvent('mousedown'))");
  await type('first only');
  await select(second.id);
  assert.equal(await value(), '', 'A new chat must not inherit the previous draft');
  assert.equal(await js("document.querySelector('#sidebar .conv:not(.active) .preview').innerText"), '작성 중');
  await type('second only');
  await select(first.id);
  assert.equal(await value(), 'first only');
  assert.match(await js("document.querySelector('.pending-attach').innerText"), /Paper/);
  await click('#chat [title="추가"]');
  await js("[...document.querySelectorAll('.popover button')].find(b => b.innerText.includes('파일 첨부')).click()");
  await select(second.id);
  choose([{ name: 'private.txt', text: 'private' }]);
  await select(first.id);
  await until("document.querySelector('.pending-attach').innerText.includes('private.txt')");
  await select(first.id);
  await click(send);
  await click(send);
  await type('written while waiting');
  await select(second.id);
  release(true);
  assert.equal(await value(), 'second only');
  assert.equal(await js("document.querySelector('.pending-attach').innerText"), '');
  await select(first.id);
  assert.equal(await value(), 'written while waiting');
  assert.equal(await js("document.querySelector('.pending-attach').innerText"), '');
  assert.deepEqual(calls.shift(), [first.id, 'first only', [{ name: 'private.txt', text: 'private' }], 'paper']);
  await openThread(0);
  await type('reply one', reply);
  await openThread(1);
  assert.equal(await value(reply), '');
  await type('reply two', reply);
  await click('[title="스레드 닫기"]');
  await openThread(0);
  assert.equal(await value(reply), 'reply one');
  await click('.thread-composer .action');
  await type('next reply', reply);
  release(true);
  await openThread(1);
  assert.equal(await value(reply), 'reply two');
  await openThread(0);
  assert.equal(await value(reply), 'next reply');
  assert.deepEqual(calls.shift(), [first.id, 'reply one', [], null, { threadOf: 'one' }]);
  await click('[title="스레드 닫기"]');
  view.runtime.pending = [{ id: 'approval', botId: first.botIds[0], convId: first.id, tool: 'mcp__Mail__send', args: { body: 'external draft' } }];
  sync.refresh();
  await until("!!document.querySelector('.draft textarea')");
  await click(send);
  release(false);
  assert.equal(await value(), 'written while waiting');
  assert.equal(await js("document.querySelector('.draft textarea').value"), 'external draft');
  assert.deepEqual(calls.shift(), [first.id, 'written while waiting', [], null]);
  assert.equal(await js("!!document.querySelector('[title=\"초안 메뉴\"]')"), false);
  await type('edited draft', '.draft textarea');
  await js("document.querySelector('[title=\"세부 정보 열기\"]')?.click()");
  assert.ok(await js("document.querySelector('#panel').getBoundingClientRect().right <= innerWidth + 1"), 'Bot settings must fit at the minimum window width');
  await click('.panel-top [title="더보기"]');
  await js("[...document.querySelectorAll('.popover button')].find(b => b.innerText.includes('Bot 설정')).click()");
  await click('.dialog-body label .toggle');
  await click('.dialog-foot .primary');
  await until('window.app.getState().bots[0].drafts === false');
  assert.deepEqual(decisions, []);
  await click('.draft .btn:not(.primary):not(.danger)');
  await until("document.querySelector('.dialog-body')?.innerText.includes('mcp__Mail__send')");
  await click('.dialog-foot .btn');
  assert.deepEqual(decisions, []);
  assert.equal(await value('.draft textarea'), 'edited draft');
  await js("(() => { const b = document.querySelector('.draft .btn.primary'); b.click(); b.click(); })()");
  await until("document.querySelector('.draft').inert");
  assert.deepEqual(decisions.splice(0), [['approval', 'allow', { body: 'edited draft' }]]);
  view.runtime.pending = [{ ...view.runtime.pending[0], id: 'permanent', args: { body: 'next draft' } }];
  sync.refresh();
  await until("document.querySelector('.draft textarea')?.value === 'next draft'");
  await click('.draft .btn:not(.primary):not(.danger)');
  await click('.dialog-foot .btn.red');
  await until("document.querySelector('.draft').inert");
  assert.deepEqual(decisions.splice(0), [['permanent', 'always', { body: 'next draft' }]]);
  const mail = { to: 'a@example.org', subject: '검토 요청', body: 'Mail draft', attachments: ['보고서.pdf'] };
  view.runtime.pending = [{ ...view.runtime.pending[0], id: 'mail', tool: 'mcp__octocrew__mail_draft', args: mail, once: true }];
  sync.refresh();
  await until("document.querySelector('.draft [data-key=\"to\"]')?.value === 'a@example.org'");
  const card = await js("document.querySelector('.draft').innerText");
  assert.match(card, /Mail에서 초안 열기/);
  assert.match(card, /보고서\.pdf/);
  assert.doesNotMatch(card, /항상 허용|보내기/);
  assert.equal(await js("!!document.querySelector('.draft [data-key=\"attachments\"]')"), false);
  await type('invalid', '.draft [data-key="to"]');
  await click('.draft .primary');
  assert.equal(await js("document.querySelector('.draft').inert"), false);
  assert.deepEqual(decisions, []);
  await type('new@example.org', '.draft [data-key="to"]');
  await click('.draft .primary');
  await until("document.querySelector('.draft').inert");
  assert.deepEqual(decisions.splice(0), [['mail', 'allow', { to: 'new@example.org', subject: mail.subject, body: mail.body }]]);
  view.runtime.pending = [{ ...view.runtime.pending[0], id: 'ended', tool: 'mcp__Mail__send', args: { body: 'external draft' } }];
  sync.refresh();
  await until("document.querySelector('.draft textarea')?.value === 'external draft'");
  await js("document.querySelector('.draft textarea').focus()");
  view.runtime.pending = [];
  view.runtime.running = [first.id];
  sync.refresh();
  await until("!!document.querySelector('#chat .composer .stop') && !document.querySelector('.draft')");
  await js("document.querySelector('#chat .composer textarea').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }))");
  assert.equal(await value(), 'written while waiting');
  assert.deepEqual(stops, [], 'Enter must not stop a running Bot');
  await click(send);
  await value();
  assert.deepEqual(stops, [first.id]);
  view.runtime.running = [];
  sync.refresh();
  await until("!!document.querySelector('#chat .composer .send')");
  const repeat = async () => {
    await type('/Pap');
    await js("document.querySelector('.suggest button').dispatchEvent(new MouseEvent('mousedown'))");
    await type('same');
  };
  await repeat();
  await click(send);
  await type('');
  await repeat();
  release(true);
  await select(second.id);
  await select(first.id);
  assert.deepEqual(calls.shift(), [first.id, 'same', [], 'paper']);
  assert.equal(await value(), 'same', 'A retyped draft is still new when its text matches the previous send');
  assert.match(await js("document.querySelector('.pending-attach').innerText"), /Paper/);
  await type('/Pap');
  await js("document.querySelector('.suggest button').dispatchEvent(new MouseEvent('mousedown'))");
  await select(second.id);
  state.bots[0].skillIds = [];
  sync.change();
  await until("window.app.getState().bots[0].skillIds.length === 0");
  await select(first.id);
  assert.equal(await js("document.querySelector('.pending-attach').innerText"), '', 'Do not restore revoked skills');
  await type('discarded');
  await select(second.id);
  state.convs.splice(0, 1);
  sync.change();
  await until("window.app.getState().convs.length === 1");
  assert.equal(await value(), 'second only');
  await js("document.dispatchEvent(new KeyboardEvent('keydown', { key: '[', metaKey: true }))");
  assert.equal(await value(), 'second only', 'Back cannot make a deleted chat the recipient');
  state.convs.push(first);
  sync.change();
  await until("window.app.getState().convs.length === 2");
  await select(first.id);
  assert.equal(await value(), '', 'Deleted drafts must not return');
  // Neither a device nor a provider is used. The last audio chunk arrives on stop.
  await js(`(() => {
    const f = window.audioTest = { requested: 0, closed: 0, started: 0, delta: 0 };
    const now = Date.now;
    Date.now = () => now() + f.delta;
    Object.defineProperty(navigator, 'mediaDevices', { value: { getUserMedia() {
      f.requested++;
      const stream = { getTracks() { return [{ stop() { f.closed++; } }]; } };
      if (f.delay) return new Promise(resolve => { f.grant = () => resolve(stream); });
      return Promise.resolve(stream);
    } } });
    window.MediaRecorder = class {
      start() {
        if (f.offline) throw new Error('device removed');
        f.started++;
        f.recorder = this;
        this.state = 'recording';
      }
      stop() {
        this.state = 'inactive';
        queueMicrotask(() => {
          this.ondataavailable?.({ data: new Blob(['tail']) });
          this.onstop?.();
        });
      }
    };
    window.AudioContext = class {
      createAnalyser() { return { getFloatTimeDomainData() {} }; }
      createMediaStreamSource() { return { connect() {} }; }
      async decodeAudioData(buf) {
        f.last = new TextDecoder().decode(buf);
        if (f.unreadable) throw new Error('invalid audio');
        return new AudioBuffer({length: 160, sampleRate: 16000});
      }
      close() { f.contextClosed = true; }
    };
  })()`);
  const memo = '#chat .composer .mic';
  const voice = '#chat [title="음성 채팅"]';
  const back = async () => { await select(second.id); await select(first.id); };
  let permission!: (ok: boolean) => void;
  access = new Promise<boolean>(resolve => { permission = resolve; });
  await click(voice);
  await back();
  permission(true);
  access = true;
  assert.equal(await js('audioTest.requested'), 0);
  await js('audioTest.delay = true');
  await click(memo);
  await until('!!audioTest.grant');
  await back();
  await js('audioTest.grant()');
  assert.deepEqual(await js('[audioTest.started, audioTest.closed]'), [0, 1], 'Release a stale stream even after returning');
  await js('audioTest.delay = false');
  await click(memo);
  await until("!!document.querySelector('.rec-dot')");
  await select(second.id);
  assert.equal(await js("!!document.querySelector('.voice-chip')"), false, 'The memo cannot follow the user into another DM');
  assert.equal(await js('audioTest.closed'), 2);
  await select(first.id);
  await click(voice);
  await until("!!document.querySelector('.voice-chat.on')");
  await back();
  assert.equal(await js("!!document.querySelector('.voice-chat.on')"), false);
  assert.equal(await js('audioTest.closed'), 3);
  for (const cancel of [true, false]) {
    await click(memo);
    await until("!!document.querySelector('.rec-dot')");
    await js('audioTest.delta += 1000');
    const ready = new Promise<void>(resolve => { transcribing = resolve; });
    await click(send);
    await ready;
    assert.equal(await js('audioTest.last'), 'tail');
    if (cancel) await back();
    const submitted = new Promise<void>(resolve => { sentVoice = resolve; });
    transcript('spoken');
    if (cancel) {
      await until("!document.querySelector('.voice-chip')");
    } else {
      await submitted;
      assert.equal(calls.length, 1);
      const args = calls.shift()!;
      assert.deepEqual(args.slice(0, 4), [first.id, 'spoken', [], null]);
      assert.equal((args[4] as { voice: { dataUrl: string } }).voice.dataUrl, 'data:audio/webm;base64,dGFpbA==');
      release(true);
      await until("!document.querySelector('.voice-chip')");
    }
  }
  assert.equal(await js('audioTest.closed'), 5);
  await js('audioTest.unreadable = true; audioTest.contextClosed = false');
  await click(memo);
  await until("!!document.querySelector('.rec-dot')");
  await js('audioTest.delta += 1000');
  await click(send);
  await until("!document.querySelector('.voice-chip')");
  assert.equal(await js('audioTest.contextClosed'), true, 'Close the decoder when a recording is unreadable');
  for (const button of [memo, voice]) {
    await click(button);
    await until("!!document.querySelector('.voice-chip, .voice-chat.on')");
    await js('audioTest.recorder.stop()');
    assert.equal(await js("!!document.querySelector('.voice-chip, .voice-chat.on')"), false, 'Recover when a device stops recording');
  }
  assert.equal(await js('audioTest.closed'), 8);
  await js(`(() => {
    audioTest.unreadable = false;
    audioTest.delta = 0;
    Object.defineProperty(window, 'speechSynthesis', { value: {
      getVoices: () => [], cancel() {}, speak(u) { audioTest.spoken = u.text; },
    } });
    AudioContext.prototype.createAnalyser = () => {
      let frames = 0;
      return { getFloatTimeDomainData(buf) {
        frames++;
        buf.fill(frames <= 10 ? 0.5 : 0);
        if (frames === 12) audioTest.delta += 2000;
      } };
    };
    // The hidden test window does not always receive animation frames.
    window.requestAnimationFrame = fn => setTimeout(() => fn(performance.now()), 1);
  })()`);
  // A fast voice turn and the next typed turn can arrive in the same state patch.
  const utterance = new Promise<void>(resolve => { transcribing = resolve; });
  await click(voice);
  await utterance;
  const dispatched = new Promise<void>(resolve => { sentVoice = resolve; });
  transcript('spoken');
  await dispatched;
  assert.ok((calls.shift()![4] as { voiceChat: boolean }).voiceChat);
  release('utterance');
  first.messages.push(
    { id: 'utterance', role: 'user', content: 'spoken', voiceChat: true, ts: 1 },
    { id: 'response', role: 'assistant', content: 'only this', ts: 2 },
    { id: 'typed', role: 'user', content: 'next', ts: 3 },
    { id: 'other-reply', role: 'assistant', content: 'private', ts: 4 },
  );
  sync.change();
  await until("audioTest.spoken === 'only this'");
  await back();
  const captured = new Promise<void>(resolve => { transcribing = resolve; });
  await click(voice);
  await captured;
  await js('audioTest.offline = true');
  transcript('');
  await until("!document.querySelector('.voice-chat.on')");
  await js(`(() => {
    audioTest.offline = false;
    audioTest.contextClosed = false;
    AudioContext.prototype.createMediaStreamSource = () => { throw new Error('no track'); };
  })()`);
  await click(voice);
  await until('audioTest.closed === 11');
  assert.equal(await js('audioTest.contextClosed'), true, 'Release a voice chat context if the stream disappears during setup');
  await js(`(() => {
    window.FileReader = class { readAsDataURL() { queueMicrotask(() => this.onerror?.(new Error('read failed'))); } };
  })()`);
  await click(memo);
  await until("!!document.querySelector('.rec-dot')");
  await js('audioTest.delta += 1000');
  await click(send);
  await until("!document.querySelector('.voice-chip')");
  assert.deepEqual(calls, []);
  ipcMain.removeHandler('act');
  ipcMain.removeHandler('init');
}
