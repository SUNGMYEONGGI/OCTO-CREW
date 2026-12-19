import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { setImmediate } from 'node:timers/promises';
import { compileFunction } from 'node:vm';
import { transformSync } from 'esbuild';
import type { Actions } from '../src/main/main';
import type { StateSync } from '../src/main/state-sync';
import type { TurnOptions } from '../src/main/agent';
import type { Broadcast, Routine, State } from '../src/shared/types';

// Exercise the main process before app.whenReady, with no login shell, account or keychain.
const file = path.resolve(__dirname, '../src/main/main.ts');
const local = createRequire(file);
const source = fs.readFileSync(file, 'utf8') + '\nexport { actions, state, runtime, sync }';
const load = compileFunction(transformSync(source, { loader: 'ts', format: 'cjs', target: 'node22' }).code,
  ['require', 'module', 'process', '__dirname'], { filename: file });

function setup(t: TestContext, sdk: {
  claude?: (turn: TurnOptions) => void | Promise<void>;
  summarize?: typeof import('../src/main/agent').summarize;
} = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-turn-'));
  const paths: Record<string, string> = { appData: dir };
  const app = {
    getPath: (key: string) => paths[key],
    setPath: (key: string, value: string) => { paths[key] = value; fs.mkdirSync(value, { recursive: true }); },
    whenReady: () => new Promise(() => {}), on() {},
  };
  const calls: TurnOptions[] = [];
  const mocks: Record<string, unknown> = {
    electron: { app, ipcMain: { handle() {} }, dialog: { showErrorBox: assert.fail } },
    'node:child_process': { execFileSync: () => '', execFile: assert.fail },
    './rename': { LEGACY_NAMES: [], moveWorkspaces() {}, recoverSessions() {} },
    './agent': {
      ...local('./agent'), summarize: sdk.summarize ?? assert.fail,
      runTurn: async (o: TurnOptions) => { calls.push(o); await sdk.claude?.(o); },
    },
  };
  const mod = {} as { exports: { actions: Actions; state: State; sync: StateSync; runtime: Pick<Broadcast['runtime'], 'active' | 'pending' | 'history'> } };
  load((id: string) => mocks[id] ?? local(id), mod, { env: { HOME: dir }, platform: process.platform }, path.dirname(file));
  const { state, sync } = mod.exports;
  state.settings.notifications = false;
  t.after(() => { try { assert.ok(sync.flush()); } finally { fs.rmSync(dir, { recursive: true, force: true }); } });
  return { ...mod.exports, calls, bot: state.bots[0], chat: state.convs[0] };
}

test('manual routine rejects a second start without adding messages or disabling the routine', async (t) => {
  const { actions, state, bot, chat, calls } = setup(t);
  const routine: Routine = {
    id: 'manual', convId: chat.id, botId: bot.id, prompt: 'check', schedule: { type: 'interval', minutes: 30 },
    enabled: true, createdAt: 1, lastRun: 2, failures: 9, pending: ['event'],
  };
  state.routines.push(routine);
  actions.runRoutineNow(routine.id);
  assert.ok(routine.lastRun > 2);
  const before = structuredClone({ chat, routine });
  assert.throws(() => actions.runRoutineNow(routine.id), /답하는 중/);
  assert.deepEqual({ chat, routine }, before);
  await setImmediate();
  assert.equal(calls.length, 1);
  assert.equal(chat.messages.length, 1);
  assert.equal(routine.enabled, true);
  assert.equal(routine.failures, 0);
  assert.deepEqual(routine.pending, ['event']);
  actions.runRoutineNow(routine.id);
  await setImmediate();
  assert.equal(calls.length, 2);
});

test('fresh sessions replay own answers in order while a resumed session only gets new input', async (t) => {
  const { actions, state, chat, bot, calls } = setup(t, { claude: ({ onMessage }) => {
    onMessage({ type: 'system', subtype: 'init', session_id: 'session' } as Parameters<typeof onMessage>[0]);
  } });
  state.mcpServers.push({ id: 'app', name: 'Mail', command: 'mock', source: 'user', enabled: true });
  chat.messages.push(
    { id: 'q', ts: 1, role: 'user', content: 'first' },
    { id: 'a', ts: 2, role: 'assistant', botId: bot.id, content: 'answer @Mail' },
    { id: 'hidden', ts: 3, role: 'tool', botId: bot.id, content: 'private' },
  );
  actions.send(chat.id, 'second');
  await setImmediate();
  assert.equal(calls[0].prompt, 'first\n\n[Octo]: answer @Mail\n\nsecond');
  assert.deepEqual(calls[0].mcpServers, {});
  chat.messages.push({ id: 'a2', ts: 4, role: 'assistant', botId: bot.id, content: 'next' });
  actions.send(chat.id, '@mail now');
  await setImmediate();
  assert.equal(calls[1].sessionId, 'session');
  assert.match(calls[1].prompt, /^@mail now\n/);
  assert.deepEqual(Object.keys(calls[1].mcpServers), ['Mail']);
  actions.compactConv(chat.id);
  actions.send(chat.id, 'third');
  await setImmediate();
  assert.equal(calls[2].sessionId, null);
  assert.match(calls[2].prompt, /\[Octo\]: next\n\n@mail now\n\nthird$/);
  assert.deepEqual(calls[2].mcpServers, {});
});

test('summary and recent answers restore context without selecting apps from history or files', async (t) => {
  let older = '';
  const { actions, state, chat, calls, bot } = setup(t, { summarize: async ({ text }) => {
    older = text;
    return 'summary @Mail';
  } });
  state.mcpServers.push({ id: 'app', name: 'Mail', command: 'mock', source: 'user', enabled: true });
  chat.messages.push({ id: 'old', ts: 1, role: 'user', content: 'x'.repeat(40_001) });
  for (let i = 0; i < 20; i++) chat.messages.push({ id: String(i), ts: i, role: 'assistant', botId: bot.id, content: 'reply ' + i });
  actions.send(chat.id, 'continue', [{ name: 'note', text: '@Mail' }, { name: 'image', dataUrl: 'data:image/png;base64,AA==' }]);
  await setImmediate();
  assert.ok(older.endsWith('[Octo]: reply 0'));
  assert.match(calls[0].prompt, /summary @Mail[\s\S]*\[Octo\]: reply 1\n[\s\S]*\[Octo\]: reply 19\n\ncontinue/);
  assert.doesNotMatch(calls[0].prompt, /reply 0/);
  assert.deepEqual(calls[0].images, [{ mediaType: 'image/png', data: 'AA==' }]);
  assert.deepEqual(calls[0].mcpServers, {});
});

test('quoted thread text, attachments and skills do not add MCP servers to a resumed turn', async (t) => {
  const { actions, state, bot, chat, calls } = setup(t);
  state.mcpServers.push(...['Mail', 'Files', 'Notes', 'Base'].map(name => ({ id: name, name, command: 'mock', enabled: true, source: 'user' })));
  state.skills.push({ id: 's', name: 'skill', description: '', disabled: false, source: 'user', body: '@Notes' });
  bot.serverIds = ['Base'];
  chat.sessions[bot.id] = { id: 'previous', cursor: 1 };
  chat.messages.push({ id: 'root', ts: 1, role: 'assistant', botId: bot.id, content: '@Mail' });
  actions.send(chat.id, 'read this', [{ name: 'note', text: '@Files' }], 's', { threadOf: 'root' });
  await setImmediate();
  assert.deepEqual(Object.keys(calls[0].mcpServers), ['Base']);
});

test('a team shares the original app selection, not an app named by its first responder', async (t) => {
  const { actions, state, bot, chat, calls } = setup(t, { claude: ({ onMessage }) => {
    onMessage({ type: 'assistant', message: { id: 'm', content: [{ type: 'text', text: 'see @Files' }] } } as Parameters<typeof onMessage>[0]);
  } });
  state.mcpServers.push(...['Mail', 'MailPro', 'Files'].map(name => ({ id: name, name, command: 'mock', enabled: true, source: 'user' })));
  state.bots.push({ ...bot, id: 'two', name: 'Second' });
  chat.kind = 'group';
  chat.botIds.push('two');
  actions.send(chat.id, '@MailPro check');
  await setImmediate();
  assert.deepEqual(calls.map(c => Object.keys(c.mcpServers)), [['MailPro'], ['MailPro']]);
  assert.match(calls[1].prompt, /\[Octo\]: see @Files/);
});
