import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { StateSync } from '../src/main/state-sync';
import * as store from '../src/main/store';
import { applyPatch, type StatePatch } from '../src/shared/state-patch';
import type { AuditEntry, Broadcast, Message } from '../src/shared/types';
import { snapshot } from './snapshot';

const message = (id: string, content = id): Message => ({ id, content, role: 'user', ts: 0 });
const row = (id: string): AuditEntry => ({
  id, ts: 0, botId: 'bot', convId: 'conv', tool: 'Read', initiator: 'user',
  args: {}, effect: 'allow', outcome: 'ok', output: id,
});
const bytes = (value: unknown) => Buffer.byteLength(JSON.stringify(value));

function fixture(t: TestContext) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const state = store.defaultState();
  const first = state.convs[0];
  const second = store.newConv('dm', first.botIds);
  state.convs.push(second);
  const view = snapshot(state);
  const patches: StatePatch[] = [];
  let client: Broadcast;
  let writes = 0;
  let badge = 0;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-sync-'));
  const file = path.join(dir, 'state.json');
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const source = () => ({ ...view, ...state });
  const sync = new StateSync(state, source, (...[event, payload, waiting]) => {
    if (event === 'stream') {
      const m = client.convs.find((c) => c.id === payload.convId)?.messages.find((m) => m.id === payload.msgId);
      if (m) m.content += payload.text;
      return;
    }
    badge = waiting;
    if (event === 'state') client = structuredClone(payload as Broadcast);
    else {
      const patch = structuredClone(payload as StatePatch);
      patches.push(patch);
      client = applyPatch(client, patch);
    }
  }, () => { writes++; store.save(file, state); }, assert.ifError);
  return {
    state, first, second, view, patches, sync, file,
    tick: (ms = 30) => t.mock.timers.tick(ms),
    get badge() { return badge; }, get writes() { return writes; }, get client() { return client; },
    compare: () => assert.deepEqual(client, source()),
  };
}

test('status changes skip stored messages, audit and disk even with a large inactive chat', (t) => {
  const f = fixture(t);
  f.second.messages.push(message('big', 'x'.repeat(2 * 1024 * 1024)));
  f.state.audit = Array.from({ length: 1000 }, (_, i) => row(String(i)));
  f.sync.init();
  f.compare();
  const full = bytes(f.client);
  for (let i = 0; i < 20; i++) {
    f.view.runtime.started[f.first.id] = i;
    f.sync.refresh();
    f.tick(500);
  }
  f.sync.change(); // A cancelled or read-only action.
  f.tick(5000);
  f.sync.flush();
  f.compare();
  assert.equal(f.writes, 0);
  assert.equal(f.patches.length, 20);
  for (const patch of f.patches) assert.deepEqual(Object.keys(patch), ['runtime']);
  f.first.messages.push(message('tiny'));
  f.sync.change();
  f.tick();
  f.compare();
  const edit = bytes(f.patches.at(-1));
  assert.ok(edit < 1000);
  t.diagnostic(`Full snapshot ${full} B, last status ${bytes(f.patches.at(-2))} B, one message ${edit} B (JSON), 0 writes for 20 status updates`);
});

test('coalesced appends, in-place edits and cards across chats reconstruct a full snapshot', (t) => {
  const f = fixture(t);
  const old = message('react');
  const ask: Message = { ...message('q'), card: { type: 'question', question: 'q', options: ['yes'] } };
  f.first.messages.push(old, message('media', 'y'.repeat(1024 * 1024)));
  f.second.messages.push(ask);
  f.sync.init();
  assert.equal(f.badge, 1);
  old.reactions = ['🐙'];
  f.sync.edit(f.first, old);
  if (ask.card?.type === 'question') ask.card.answer = 'yes';
  f.sync.edit(f.second, ask);
  f.first.messages.push(message('new'));
  f.second.tasks = { goal: 'todo', items: [] };
  f.sync.change();
  f.tick();
  assert.equal(f.patches.length, 1);
  assert.ok(bytes(f.patches[0]) < 2000);
  assert.equal(f.badge, 0);
  f.compare();
  f.state.convs.reverse();
  f.first.messages.splice(0, 1);
  f.second.messages = [];
  f.sync.change();
  f.tick();
  f.compare();
  f.sync.edit(f.first, f.first.messages[0]);
  f.state.convs = [f.second, store.newConv('group', f.first.botIds, 'New')];
  f.sync.change();
  f.tick();
  f.compare();
  assert.ok(bytes(f.patches.at(-1)) < 1000);
});

test('audit patches follow rollover, reset and replacement', (t) => {
  const f = fixture(t);
  f.state.audit = Array.from({ length: 1000 }, (_, i) => row(String(i)));
  f.sync.init();
  f.state.audit.splice(0, 2);
  f.state.audit.push(row('1000'), row('1001'));
  f.sync.change();
  f.tick();
  f.compare();
  assert.ok(bytes(f.patches[0]) < 1000);
  for (const audit of [[row('fresh')], [], [row('next')]]) {
    f.state.audit = audit;
    f.sync.change();
    f.tick();
    f.compare();
  }
});

test('streamed content survives metadata patches and final corrections, reload and quit', (t) => {
  const f = fixture(t);
  const m = message('reply', 'a');
  f.first.messages.push(m);
  f.sync.init();
  f.sync.stream(f.first.id, m, 'b');
  f.first.hidden = true;
  f.sync.change();
  f.tick();
  f.compare();
  m.content = 'final';
  f.sync.edit(f.first, m);
  f.tick();
  f.compare();
  f.state.settings.userName = 'changed';
  f.sync.change();
  f.sync.init(); // Reload before the pending patch.
  f.compare();
  f.first.messages.push(message('on quit'));
  f.sync.change();
  f.sync.flush();
  f.tick(5000);
  assert.equal(f.writes, 1);
  assert.deepEqual(store.load(f.file), f.state);
  assert.equal(fs.statSync(f.file).mode & 0o777, 0o600);
});

test('a long stream saves partial text without resending the row or waiting for completion', (t) => {
  const f = fixture(t);
  const m = message('reply', '');
  f.first.messages.push(m);
  f.sync.init();
  for (let i = 0; i < 20; i++) {
    f.sync.stream(f.first.id, m, '한');
    f.tick(100);
  }
  assert.equal(f.writes, 1);
  assert.equal(store.load(f.file).convs[0].messages[0].content, '한'.repeat(20));
  assert.equal(f.patches.length, 0);
  f.sync.stream(f.first.id, m, '끝');
  f.sync.flush();
  assert.equal(f.writes, 2);
  assert.deepEqual(store.load(f.file), f.state);
  f.compare();
});

test('reloading during an async edit cannot mark the new state as already saved', (t) => {
  const f = fixture(t);
  f.sync.init();
  f.state.settings.userName = '수정';
  f.sync.init(); // An awaited action has mutated state but has not returned to IPC yet.
  f.sync.change();
  f.tick(1000);
  assert.equal(f.writes, 1);
  assert.deepEqual(store.load(f.file), f.state);
  f.compare();
});

test('a status-only action immediately followed by quit never writes the history', (t) => {
  const f = fixture(t);
  f.sync.init();
  f.view.claude = { checking: true };
  f.sync.change();
  f.sync.flush();
  f.tick(3000);
  assert.equal(f.writes, 0);
});

test('a failed save warns once and keeps the latest edit pending until quit can write it', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-save-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'state.json');
  const state = store.defaultState();
  store.save(file, state);
  let warnings = 0;
  const sync = new StateSync(state, () => snapshot(state), () => {}, () => store.save(file, state), () => warnings++);
  sync.init();
  fs.renameSync(dir, dir + '-offline');
  t.after(() => fs.rmSync(dir + '-offline', { recursive: true, force: true }));
  for (const text of ['첫 편집', '마지막 편집']) {
    state.settings.userName = text;
    sync.change();
    t.mock.timers.tick(30);
    t.mock.timers.tick(400);
  }
  assert.equal(warnings, 1);
  assert.equal(sync.flush(), false);
  fs.renameSync(dir + '-offline', dir);
  assert.equal(store.load(file).settings.userName, '나');
  assert.equal(sync.flush(), true);
  assert.deepEqual(store.load(file), state);
});

test('quit catches edits still awaiting an IPC action result', (t) => {
  const f = fixture(t);
  f.sync.init();
  f.first.name = '이름 수정';
  f.sync.flush();
  assert.equal(f.writes, 1);
  assert.deepEqual(store.load(f.file), f.state);
});

test('edits save together after a quiet period and continuous changes cannot postpone saving indefinitely', (t) => {
  const f = fixture(t);
  f.sync.init();
  for (let i = 0; i < 3; i++) {
    f.first.name = String(i);
    f.sync.change();
    f.tick(100);
  }
  assert.equal(f.writes, 0);
  f.tick(450);
  assert.equal(f.writes, 1);
  for (let i = 0; i < 30; i++) {
    f.first.name = 'v' + i;
    f.sync.change();
    f.tick(100);
  }
  assert.equal(f.writes, 2);
  f.sync.flush();
  assert.equal(f.writes, 3);
  assert.deepEqual(store.load(f.file), f.state);
  f.compare();
});

test('a late permission denial corrects only its retained audit row across rollover and clear', (t) => {
  const f = fixture(t);
  f.state.audit = Array.from({ length: 1000 }, (_, i) => row(String(i)));
  f.sync.init();
  const denied = f.state.audit[300];
  denied.effect = 'deny';
  denied.outcome = 'refused';
  f.sync.editAudit(denied);
  f.state.audit.shift();
  f.state.audit.push(row('new'));
  f.tick();
  f.compare();
  assert.ok(bytes(f.patches[0]) < 1000);
  f.sync.editAudit(denied);
  f.state.audit = [];
  f.tick();
  f.compare();
  assert.deepEqual(f.client.audit, []);
});
