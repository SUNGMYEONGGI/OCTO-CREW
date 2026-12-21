import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { setImmediate } from 'node:timers/promises';
import { compileFunction } from 'node:vm';
import { transformSync } from 'esbuild';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import type { Actions } from '../src/main/main';
import type { StateSync } from '../src/main/state-sync';
import type { TurnOptions } from '../src/main/agent';
import type { CodexTurn } from '../src/main/imagegen';
import type { AppTools, ToolCtx } from '../src/main/tools';
import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk';
import type { Broadcast, Routine, State } from '../src/shared/types';

// Exercise the main process before app.whenReady, with no login shell, account or keychain.
const file = path.resolve(__dirname, '../src/main/main.ts');
const local = createRequire(file);
const source = fs.readFileSync(file, 'utf8') + '\nexport { actions, state, runtime, sync, tickRoutines, fireEvent, syncTriggers, secretStorage, snapshot }; export function startPower() { watchRoutineIdle() } export function fakeWindow() { win = { isDestroyed: () => true } }';
const load = compileFunction(transformSync(source, { loader: 'ts', format: 'cjs', target: 'node22' }).code,
  ['require', 'module', 'process', '__dirname'], { filename: file });

function setup(t: TestContext, sdk: {
  claude?: (turn: TurnOptions) => void | Promise<void>;
  codex?: (turn: CodexTurn) => Promise<string | null>;
  plan?: string;
  judgeRules?: typeof import('../src/main/agent').judgeRules;
  generate?: typeof import('../src/main/imagegen').generate;
  openMail?: typeof import('../src/main/mail').open;
  summarize?: typeof import('../src/main/agent').summarize;
  copy?: (text: string) => void;
  execFile?: (cmd: string, args: string[], opts: unknown, done: (err: Error | null, out: string, stderr: string) => void) => void;
  powerMonitor?: EventEmitter;
  register?: (routines: Routine[]) => void;
  dialog?: Partial<Pick<Electron.Dialog, 'showOpenDialog' | 'showMessageBox' | 'showSaveDialog'>>;
} = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-turn-'));
  const paths: Record<string, string> = { appData: dir };
  const events = new EventEmitter();
  const app = {
    getPath: (key: string) => paths[key],
    setPath: (key: string, value: string) => { paths[key] = value; fs.mkdirSync(value, { recursive: true }); },
    whenReady: () => new Promise(() => {}), on: events.on.bind(events),
  };
  const calls: TurnOptions[] = [];
  const mocks: Record<string, unknown> = {
    './mail': { ...local('./mail'), open: sdk.openMail ?? assert.fail },
    ...(sdk.register && { './triggers': { ...local('./triggers'), sync: sdk.register } }),
    electron: { app, nativeImage: { createFromPath: () => ({ resize: () => ({ toDataURL: () => 'fixture.png' }) }) }, powerMonitor: sdk.powerMonitor, clipboard: { writeText: sdk.copy ?? assert.fail }, ipcMain: { handle() {} }, dialog: { showErrorBox: assert.fail, ...sdk.dialog } },
    'node:child_process': { execFileSync: () => '', execFile: sdk.execFile ?? assert.fail },
    './rename': { LEGACY_NAMES: [], moveWorkspaces() {}, recoverSessions() {} },
    './tools': { ...local('./tools'), openHttpTurn: async (ctx: ToolCtx) => ({ ctx, close() {} }) },
    './imagegen': { ...local('./imagegen'), status: async () => ({ loggedIn: true, plan: sdk.plan }), models: () => [], runTurn: sdk.codex ?? assert.fail, generate: sdk.generate ?? assert.fail },
    './agent': {
      ...local('./agent'), judgeRules: sdk.judgeRules ?? assert.fail, summarize: sdk.summarize ?? assert.fail,
      runTurn: async (o: TurnOptions) => { calls.push(o); await sdk.claude?.(o); },
    },
  };
  const mod = {} as { exports: {
    startPower(): void; tickRoutines(): void; fireEvent(r: Routine, event: string): void;
    syncTriggers(): Promise<void>; secretStorage: import('../src/main/secrets').SecretStorage; snapshot(): Broadcast;
    fakeWindow(): void; actions: Actions; state: State; sync: StateSync; runtime: Pick<Broadcast['runtime'], 'active' | 'pending' | 'history'> } };
  load((id: string) => mocks[id] ?? local(id), mod, { env: { HOME: dir }, platform: process.platform }, path.dirname(file));
  if (sdk.dialog) mod.exports.fakeWindow();
  const { state, sync } = mod.exports;
  state.settings.notifications = false;
  t.after(() => { try { assert.ok(sync.flush()); } finally { fs.rmSync(dir, { recursive: true, force: true }); } });
  function quit(): State {
    events.emit('before-quit', { preventDefault: assert.fail });
    return JSON.parse(fs.readFileSync(path.join(paths.userData, 'state.json'), 'utf8'));
  }
  return { ...mod.exports, calls, bot: state.bots[0], chat: state.convs[0], quit };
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
    onMessage({ type: 'system', subtype: 'init', session_id: 'session' } as SDKMessage);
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
  bot.skillIds = ['s'];
  bot.serverIds = ['Base'];
  chat.sessions[bot.id] = { id: 'previous', cursor: 1 };
  chat.messages.push({ id: 'root', ts: 1, role: 'assistant', botId: bot.id, content: '@Mail' });
  actions.send(chat.id, 'read this', [{ name: 'note', text: '@Files' }], 's', { threadOf: 'root' });
  await setImmediate();
  assert.deepEqual(Object.keys(calls[0].mcpServers), ['Base']);
});

test('a team shares the original app selection, not an app named by its first responder', async (t) => {
  const { actions, state, bot, chat, calls } = setup(t, { claude: ({ onMessage }) => {
    onMessage({ type: 'assistant', message: { id: 'm', content: [{ type: 'text', text: 'see @Files' }] } } as SDKMessage);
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

function use({ onMessage }: TurnOptions, id: string, name: string, parent?: string) {
  const block = { type: 'tool_use', id, name, input: { text: 'draft' } };
  onMessage({ type: 'assistant', parent_tool_use_id: parent ?? null, message: { id: 'msg-' + id, content: [block] } } as SDKMessage);
}

function result({ onMessage }: TurnOptions, id: string, content: string, error = false, parent?: string) {
  const block = { type: 'tool_result', tool_use_id: id, content, is_error: error };
  onMessage({ type: 'user', parent_tool_use_id: parent ?? null, message: { role: 'user', content: [block] } } as SDKMessage);
}

test('a stopped tool and subagent are recorded once without turning empty successes into interruptions', async (t) => {
  const { actions, state, chat } = setup(t, { claude: turn => {
    use(turn, 'empty', 'Read');
    result(turn, 'empty', '');
    use(turn, 'empty', 'Read');
    result(turn, 'empty', 'duplicate');
    use(turn, 'task', 'Task');
    use(turn, 'failed', 'Read', 'task');
    result(turn, 'failed', 'missing', true, 'task');
    use(turn, 'child', 'Edit', 'task');
    use(turn, 'question', 'mcp__octocrew__ask_user');
    actions.stop(chat.id);
  } });
  actions.send(chat.id, 'start');
  await setImmediate();
  assert.deepEqual(state.audit.map(a => [a.callId, a.outcome, a.parent]), [
    ['empty', 'ok', undefined], ['failed', 'error', 'task'], ['task', 'interrupted', undefined],
    ['child', 'interrupted', 'task'], ['question', 'interrupted', undefined],
  ]);
  assert.equal(state.audit[0].output, '');
  assert.deepEqual(state.audit.at(-1)?.args, {});
  assert.equal(chat.messages.filter(m => m.role === 'tool').length, 3);
  assert.equal(chat.messages.some(m => m.card), false);
  assert.equal(chat.messages.at(-1)?.error, '중지됨');
});

test('an unconfirmed external action blocks automatic fallback after stream loss', async (t) => {
  const { actions, state, chat, bot, calls } = setup(t, { claude: turn => {
    use(turn, 'write', 'mcp__Mail__send');
    throw new Error('quota exceeded');
  } });
  bot.fallbackModel = 'backup';
  actions.send(chat.id, 'send');
  await setImmediate();
  assert.equal(calls.length, 1);
  assert.equal(state.audit[0]?.outcome, 'unknown');
  assert.equal(chat.messages.at(-1)?.modelDown, undefined);
});

test('turning off drafts never approves a pending request and a late click cannot override a denial', async t => {
  const outcomes: string[] = [];
  const { actions, state, chat, bot, runtime } = setup(t, { claude: async turn => {
    const name = 'mcp__Mail__send';
    use(turn, 'approval', name);
    outcomes.push((await turn.gate({ id: 'approval', name, args: { text: 'draft' } })).effect);
  } });
  state.settings.blockAccountWrites = false;
  actions.send(chat.id, 'first');
  await setImmediate();
  const { id } = runtime.pending[0];
  actions.updateBot(bot.id, { drafts: false });
  await setImmediate();
  assert.equal(runtime.pending[0]?.id, id);
  assert.deepEqual(outcomes, []);
  assert.equal(actions.resolveApproval(id, 'deny'), true);
  assert.equal(actions.resolveApproval(id, 'always'), false);
  await setImmediate();
  assert.deepEqual(outcomes, ['deny']);
  assert.deepEqual(state.rules, []);
  actions.send(chat.id, 'next');
  await setImmediate();
  assert.deepEqual(outcomes, ['deny', 'allow']);
});

test('disabling drafts during a rules check cannot silently approve the current write', async t => {
  let finish!: (matches: number[]) => void;
  let outcome: string | undefined;
  const { actions, state, chat, bot, runtime } = setup(t, {
    judgeRules: () => new Promise(resolve => { finish = resolve; }),
    claude: async turn => {
      outcome = (await turn.gate({ id: 'checking', name: 'mcp__Mail__send', args: { text: 'in review' } })).effect;
    },
  });
  state.settings.blockAccountWrites = false;
  state.settings.reviewRules = [{ id: 'slow', when: 'review the recipient', effect: 'ask' }];
  actions.send(chat.id, 'check first');
  await setImmediate();
  actions.updateBot(bot.id, { drafts: false });
  finish([]);
  await setImmediate();
  assert.equal(runtime.pending.length, 1);
  assert.equal(outcome, undefined);
  actions.resolveApproval(runtime.pending[0].id, 'deny');
  await setImmediate();
  assert.equal(outcome, 'deny');
});

test('a disconnected SDK cannot leave approvals or accept a late persistent grant', async t => {
  let finish!: () => void;
  const done = new Promise<void>(resolve => { finish = resolve; });
  const { actions, state, chat, runtime, calls } = setup(t, { claude: () => done });
  state.settings.blockAccountWrites = false;
  actions.send(chat.id, 'start');
  await setImmediate();
  const pending = calls[0].gate({ id: 'interrupted', name: 'mcp__Mail__send', args: { text: 'pending' } });
  await setImmediate();
  const { id } = runtime.pending[0];
  finish();
  await setImmediate();
  assert.equal(actions.resolveApproval(id, 'always'), false);
  assert.equal((await pending).effect, 'deny');
  assert.deepEqual(state.rules, []);
  assert.equal(runtime.pending.length, 0);
});

test('deleting a Bot retires its pending Mail draft without stopping the other Bot', async t => {
  const outcomes: string[] = [];
  const { actions, state, chat, runtime, bot } = setup(t, { claude: async turn => {
    const result = await turn.gate({ id: 'draft', name: 'mcp__octocrew__mail_draft', args: { to: 'a@example.org', subject: 'review', body: 'body' } });
    outcomes.push(result.effect);
  } });
  const dm = actions.createBot('Other');
  const other = state.bots.at(-1)!;
  const group = actions.createGroup('Pair', [other.id, bot.id]);
  state.settings.blockAccountWrites = false;
  actions.send(chat.id, 'keep');
  actions.send(dm, 'remove');
  actions.send(group, '@Other remove');
  await setImmediate();
  assert.equal(runtime.pending.length, 3);
  await actions.deleteBot(other.id);
  await setImmediate();
  assert.deepEqual(runtime.pending.map(p => p.botId), [bot.id]);
  assert.equal(runtime.active[dm], undefined);
  assert.equal(runtime.active[group], undefined);
  assert.ok(runtime.active[chat.id]);
  assert.deepEqual(outcomes, ['deny', 'deny']);
  actions.stop(chat.id);
  await setImmediate();
});

test('a refusal and a stop during approval have different outcomes even without tool results', async (t) => {
  const { actions, state, chat, runtime } = setup(t, { claude: async turn => {
    use(turn, 'id', 'Bash');
    await turn.gate({ id: 'id', name: 'Bash', args: { command: 'echo test' } });
  } });
  for (const decision of ['deny', 'stop'] as const) {
    actions.send(chat.id, 'start');
    await setImmediate();
    assert.equal(runtime.pending.length, 1);
    if (decision === 'deny') actions.resolveApproval(runtime.pending[0].id, 'deny');
    else actions.stop(chat.id);
    await setImmediate();
    assert.equal(runtime.pending.length, 0);
  }
  assert.deepEqual(state.audit.map(a => a.outcome), ['refused', 'interrupted']);
});

async function codexSetup(t: TestContext, codex: (turn: CodexTurn) => Promise<string | null>) {
  const ctx = setup(t, { codex });
  ctx.state.settings.chatgpt = true;
  ctx.bot.model = 'openai:test';
  await ctx.actions.refreshChatgpt();
  return ctx;
}

test('Codex preserves empty command results, ignores duplicates and reports unfinished items', async (t) => {
  const { actions, chat, state } = await codexSetup(t, async ({ on }) => {
    const item = { type: 'command_execution' as const, command: 'test', aggregated_output: '', status: 'completed' as const, id: 'ok' };
    on({ type: 'item.completed', item });
    on({ type: 'item.completed', item });
    on({ type: 'item.completed', item: { ...item, id: 'failed', exit_code: 1 } });
    on({ type: 'item.started', item: { ...item, id: 'pending', status: 'in_progress' } });
    on({ type: 'item.completed', item: { ...item, id: 'pending', status: 'in_progress' } });
    on({ type: 'item.started', item: { id: 'write', type: 'mcp_tool_call', server: 'octocrew', tool: 'create_bot', arguments: {}, status: 'in_progress' } });
    actions.stop(chat.id);
    return 'thread';
  });
  actions.send(chat.id, 'run');
  await setImmediate();
  assert.deepEqual(state.audit.map(a => [a.callId, a.outcome]), [
    ['ok', 'ok'], ['failed', 'error'], ['pending', 'interrupted'], ['write', 'interrupted'],
  ]);
});

test('a detached result is unconfirmed and a final permission denial stays refused', async (t) => {
  const { actions, chat, state } = setup(t, { claude: turn => {
    use(turn, 'denied', 'Write');
    turn.onMessage({ type: 'system', subtype: 'permission_denied', tool_use_id: 'denied', tool_name: 'Write' } as SDKMessage);
    result(turn, 'denied', 'no', true);
    use(turn, 'web', 'WebSearch');
    turn.onMessage({ type: 'user', parent_tool_use_id: null, tool_use_result: { detachedToolCall: true },
      message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'web', content: 'waiting' }] } } as SDKMessage);
  } });
  actions.send(chat.id, 'run');
  await setImmediate();
  assert.deepEqual(state.audit.map(a => a.outcome), ['refused', 'unknown']);
});

test('the Codex MCP refusal survives an abort and no late item becomes a success', async (t) => {
  const { actions, chat, state } = await codexSetup(t, async ({ on }) => {
    const item = { id: '1', type: 'mcp_tool_call' as const, server: 'octocrew', tool: 'message_bot', arguments: {} };
    on({ type: 'item.completed', item: { ...item, status: 'failed', error: { message: 'OCTO CREW에서 실행을 거부했어요.' } } });
    on({ type: 'item.started', item: { ...item, id: '2', status: 'in_progress' } });
    actions.stop(chat.id);
    on({ type: 'item.completed', item: { ...item, id: '2', status: 'completed' } });
    return 'thread';
  });
  actions.send(chat.id, 'run');
  await setImmediate();
  assert.deepEqual(state.audit.map(a => a.outcome), ['refused', 'interrupted']);
});

function complete({ on }: CodexTurn, id: string, input: number, output: number) {
  on({ type: 'thread.started', thread_id: id });
  on({ type: 'turn.completed', usage: {
    input_tokens: input, cached_input_tokens: Math.floor(input * 2 / 7), cache_write_input_tokens: 0,
    output_tokens: output, reasoning_output_tokens: 0,
  } });
  return id;
}

test('Codex counts only the increment from the same thread, including cache once, across models and reloads', async (t) => {
  const totals: [string, number, number][] = [['a', 42, 5], ['a', 84, 10], ['b', 42, 5]];
  const ids: (string | null)[] = [];
  const { actions, chat, state, bot } = await codexSetup(t, async turn => {
    ids.push(turn.threadId);
    return complete(turn, ...totals.shift()!);
  });
  for (const model of ['openai:test', 'openai:other', 'openai:test']) {
    bot.model = model;
    actions.send(chat.id, 'test');
    await setImmediate();
    chat.sessions = JSON.parse(JSON.stringify(chat.sessions));
  }
  assert.deepEqual(ids, [null, 'a', 'a']);
  assert.deepEqual(state.usage, { turns: 3, costUsd: 0, inputTokens: 126, outputTokens: 15, bots: {
    [bot.id]: {
      'openai:test': { turns: 2, costUsd: 0, inputTokens: 84, outputTokens: 10 },
      'openai:other': { turns: 1, costUsd: 0, inputTokens: 42, outputTokens: 5 },
    },
  } });
});

test('legacy Codex sessions establish a baseline, retain it through missing totals and handle counter resets', async (t) => {
  const totals: [number, number][] = [[100, 60], [0, 0], [114, 63], [120, 2], [130, 5]];
  const { actions, chat, state, bot } = await codexSetup(t, async turn => complete(turn, 'legacy', ...totals.shift()!));
  chat.sessions[bot.id] = { id: 'legacy', cursor: 0, engine: 'codex' };
  for (const expected of [[0, 0], [0, 0], [14, 3], [134, 5], [144, 8]]) {
    actions.send(chat.id, 'test');
    await setImmediate();
    assert.deepEqual([state.usage.inputTokens, state.usage.outputTokens], expected);
  }
  assert.equal(state.usage.turns, 5);
  bot.model = 'claude';
  actions.send(chat.id, 'switch');
  await setImmediate();
  assert.deepEqual(chat.sessions[bot.id], { engine: 'claude', id: null, cursor: chat.messages.length });
});

test('a new thread with no usage yet counts the next total once even with duplicate completion events', async (t) => {
  const { actions, state, chat } = await codexSetup(t, async turn => {
    if (!turn.threadId) return complete(turn, 'a', 0, 0);
    complete(turn, 'a', 42, 5);
    return complete(turn, 'a', 42, 5);
  });
  actions.send(chat.id, 'first');
  await setImmediate();
  actions.send(chat.id, 'second');
  await setImmediate();
  assert.deepEqual([state.usage.turns, state.usage.inputTokens, state.usage.outputTokens], [2, 42, 5]);
});

function plan(turn: CodexTurn, type: 'item.started' | 'item.updated' | 'item.completed', flags: boolean[]) {
  turn.on({ type, item: { type: 'todo_list', id: 'item_0', items: flags.map(completed => ({ text: 'private step', completed })) } });
}

test('Codex replaces live progress, never changes the user checklist or forces completion at item end', async (t) => {
  let current!: CodexTurn;
  let finish!: () => void;
  const { actions, chat, state, runtime, bot } = await codexSetup(t, async turn => {
    current = turn;
    await new Promise<void>(resolve => { finish = resolve; });
    return 'thread';
  });
  chat.tasks = { goal: 'my goal', items: [{ text: 'manual', status: 'todo' }] };
  actions.send(chat.id, 'run');
  await setImmediate();
  const active = runtime.active[chat.id];
  plan(current, 'item.started', [false, false, false]);
  assert.deepEqual(active.plans?.[bot.id], { done: 0, total: 3 });
  actions.setTaskStatus(chat.id, 0, 'done');
  plan(current, 'item.updated', [true, false]);
  plan(current, 'item.completed', [true, false]);
  assert.deepEqual(active.plans?.[bot.id], { done: 1, total: 2 });
  plan(current, 'item.updated', []);
  assert.equal(active.plans?.[bot.id], undefined);
  plan(current, 'item.started', [false]);
  actions.stop(chat.id);
  plan(current, 'item.completed', [true]);
  finish();
  await setImmediate();
  assert.equal(active.plans?.[bot.id], undefined);
  assert.equal(runtime.active[chat.id], undefined);
  assert.deepEqual(chat.tasks, { goal: 'my goal', items: [{ text: 'manual', status: 'done' }] });
  assert.deepEqual(state.audit, []);
  assert.doesNotMatch(JSON.stringify(state), /private step|"plans"/);
});

test('parallel Codex teammates keep independent counts when one finishes first', async (t) => {
  const finish: Record<string, () => void> = {};
  const { actions, chat, state, runtime, bot } = await codexSetup(t, async turn => {
    const { ctx } = turn.appTools as AppTools & { ctx: ToolCtx };
    const id = ctx.bot.id;
    if (id === bot.id) await ctx.messageTeam('Team', 'check');
    else {
      if (id === 'one') turn.on({ type: 'item.started', item: { type: 'command_execution', id: 'cmd', command: 'check', aggregated_output: '', status: 'in_progress' } });
      plan(turn, 'item.started', [id === 'one', false]);
      await new Promise<void>(resolve => { finish[id] = resolve; });
    }
    return 'thread-' + id;
  });
  state.bots.push(...['one', 'two'].map(id => ({ ...bot, name: id, id })));
  state.convs.push({ ...chat, kind: 'group', id: 'team', name: 'Team', botIds: state.bots.map(b => b.id), messages: [], sessions: {} });
  actions.send(chat.id, 'delegate');
  await setImmediate();
  assert.deepEqual(runtime.active.team.plans, { one: { done: 1, total: 2 }, two: { done: 0, total: 2 } });
  assert.equal(runtime.active.team.statuses?.one?.phase, 'working');
  assert.equal(runtime.active.team.statuses?.two?.phase, 'thinking');
  finish.one();
  await setImmediate();
  assert.equal(runtime.active.team.statuses?.two?.phase, 'thinking');
  assert.equal(runtime.active.team.statuses?.one, undefined);
  assert.deepEqual(runtime.active.team.plans, { two: { done: 0, total: 2 } });
  finish.two();
  await setImmediate();
  assert.deepEqual(runtime.active, {});
});

test('shutdown records interrupted tools before SDK cleanup and does not duplicate them later', async (t) => {
  let release!: () => void;
  const { actions, chat, state, quit, calls } = setup(t, { claude: async turn => {
    use(turn, 'send', 'mcp__Mail__send');
    await new Promise<void>(resolve => { release = resolve; });
  } });
  actions.send(chat.id, 'send');
  await setImmediate();
  const saved = quit();
  release();
  await setImmediate();
  assert.deepEqual(saved.audit.map(a => a.outcome), ['interrupted']);
  assert.equal(calls[0].signal.aborted, true);
  assert.deepEqual(state.audit, saved.audit);
});

test('a confirmed external write cannot repeat on a later model error', async (t) => {
  const { actions, chat, bot, state, calls } = setup(t, { claude: turn => {
    use(turn, 'send', 'mcp__Mail__send');
    result(turn, 'send', 'done');
    throw new Error('quota exceeded');
  } });
  bot.fallbackModel = 'backup';
  actions.send(chat.id, 'send');
  await setImmediate();
  assert.deepEqual(state.audit.map(a => a.outcome), ['ok']);
  assert.equal(calls.length, 1);
  assert.match(chat.messages.at(-1)?.error || '', /quota[\s\S]*작업 기록/);
});

test('a pre-tool model failure can still fall back', async (t) => {
  const { actions, chat, bot, calls } = setup(t, { claude: turn => {
    if (turn.model !== 'backup') throw new Error('quota exceeded');
  } });
  bot.fallbackModel = 'backup';
  actions.send(chat.id, 'go');
  await setImmediate();
  assert.deepEqual(calls.map(c => c.model), ['', 'backup']);
});

test('Claude background MCP calls need a final notification, not the temporary tool result', async (t) => {
  const { actions, chat, state } = setup(t, { claude: turn => {
    for (const id of ['completed', 'failed', 'stopped', 'missing']) {
      use(turn, id, 'mcp__Mail__send');
      const task = { type: 'system', task_id: 'task-' + id, tool_use_id: id, run_id: 'new' };
      turn.onMessage({ ...task, subtype: 'task_started', task_type: 'mcp_task', description: 'sending' } as SDKMessage);
      result(turn, id, 'waiting');
      turn.onMessage({ ...task, subtype: 'task_notification', status: 'completed', run_id: 'old', summary: 'stale' } as SDKMessage);
      if (id !== 'missing') turn.onMessage({ ...task, subtype: 'task_notification', status: id, summary: 'final' } as SDKMessage);
    }
  } });
  actions.send(chat.id, 'send');
  await setImmediate();
  assert.deepEqual(state.audit.map(a => [a.callId, a.outcome, a.output]), [
    ['completed', 'ok', 'final'], ['failed', 'error', 'Error: final'], ['stopped', 'interrupted', ''], ['missing', 'unknown', ''],
  ]);
});

test('final Claude permission denials correct earlier results once even without a denial event', async (t) => {
  const { actions, chat, state } = setup(t, { claude: turn => {
    use(turn, 'deny', 'Write');
    result(turn, 'deny', 'denied', true);
    use(turn, 'ok', 'Read');
    result(turn, 'ok', '');
    turn.onMessage({ type: 'result', subtype: 'success', session_id: 's', usage: {}, result: 'done',
      permission_denials: [{ tool_use_id: 'deny', tool_name: 'Write', tool_input: {} }] } as SDKMessage);
  } });
  actions.send(chat.id, 'go');
  await setImmediate();
  assert.deepEqual(state.audit.map(a => [a.callId, a.effect, a.outcome]), [['deny', 'deny', 'refused'], ['ok', 'allow', 'ok']]);
  assert.equal(chat.messages.find(m => m.toolCallId === 'deny')?.outcome, 'refused');
});

test('app mentions require a name boundary and a user request, including skill-only sends', async (t) => {
  const { actions, chat, state, calls } = setup(t);
  state.mcpServers.push({ id: 'mail', name: 'Gmail', command: 'mock', enabled: true, source: 'user' });
  state.skills.push({ id: 'skill', name: 'Summarize @Gmail', body: '@Gmail', source: 'user', disabled: false, description: '' });
  state.bots[0].skillIds = ['skill'];
  for (const text of ['person@gmail.com', '@GmailPro', 'email @gmail.com', '/Summarize @Gmail', 'read @Gmail, please']) {
    actions.send(chat.id, text, [], text.startsWith('/') ? 'skill' : null);
    await setImmediate();
  }
  assert.deepEqual(calls.map(c => Object.keys(c.mcpServers)), [[], [], [], [], ['Gmail']]);
});

test('revoking Codex network access clears progress and seals the audit before the SDK returns', async (t) => {
  let release!: () => void;
  const { actions, chat, state, runtime } = await codexSetup(t, async turn => {
    plan(turn, 'item.started', [true, false]);
    turn.on({ type: 'item.started', item: { type: 'command_execution', id: 'cmd', status: 'in_progress', command: 'test', aggregated_output: '' } });
    await new Promise<void>(resolve => { release = resolve; });
    plan(turn, 'item.completed', [true, true]);
    return 'thread';
  });
  state.settings.computerAccess = 'allow';
  state.settings.blockAccountWrites = false;
  actions.send(chat.id, 'run');
  await setImmediate();
  const active = runtime.active[chat.id];
  await actions.updateSettings({ blockAccountWrites: true });
  assert.deepEqual(active.plans, {});
  assert.deepEqual(state.audit.map(a => a.outcome), ['interrupted']);
  release();
  await setImmediate();
  assert.equal(state.audit.length, 1);
  assert.deepEqual(active.plans, {});
});

test('a disabled plugin can be read in full from both confirmation dialogs without running it', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-skills-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const body = 'read this '.repeat(50) + '\n<end>';
  fs.writeFileSync(path.join(dir, 'plugin.json'), '{"name":"Review kit"}');
  fs.mkdirSync(path.join(dir, 'skills'));
  fs.writeFileSync(path.join(dir, 'skills', 'review.md'), body);
  let choice = '스킬 전문 보기';
  const { actions, state } = setup(t, { dialog: {
    showOpenDialog: async () => ({ canceled: false, filePaths: [dir] }),
    showMessageBox: async (...args: unknown[]) => {
      const options = args.at(-1) as Electron.MessageBoxOptions;
      assert.equal(options.cancelId, 0);
      assert.equal(options.defaultId, 0);
      const response = options.buttons!.indexOf(choice);
      assert.ok(response >= 0, choice);
      return { response, checkboxChecked: false };
    },
  } });
  const preview = await actions.installPlugin();
  assert.equal(preview?.skills[0].body, body);
  const [plugin] = state.plugins;
  assert.equal(preview?.id, plugin.id);
  assert.throws(() => actions.saveSkill({ ...state.skills[0], body: 'changed' }), /읽기 전용/);
  assert.throws(() => actions.deleteSkill(state.skills[0].id), /읽기 전용/);
  assert.equal(plugin.enabled, false);
  assert.equal(state.skills[0].disabled, true);
  const before = structuredClone(state);
  assert.deepEqual(await actions.setPluginEnabled(plugin.id, true), preview);
  assert.deepEqual(state, before);
  choice = '취소';
  await actions.setPluginEnabled(plugin.id, true);
  assert.deepEqual(state, before);
  choice = '추가';
  await actions.setPluginEnabled(plugin.id, true);
  assert.equal(state.skills[0].disabled, false);
  await assert.rejects(actions.setPluginEnabled('user', false));
});

test('a disabled skill cannot be invoked or replayed from earlier messages', async (t) => {
  const { state, actions, chat, calls } = setup(t);
  const id = actions.saveSkill({ name: 'brief', description: '', body: 'PRIVATE INSTRUCTION' });
  actions.send(chat.id, 'first', [], id);
  await setImmediate();
  assert.match(calls[0].prompt, /PRIVATE INSTRUCTION/);
  state.skills[0].disabled = true;
  assert.throws(() => actions.send(chat.id, 'stale', [], id), /스킬/);
  actions.compactConv(chat.id);
  actions.send(chat.id, 'next');
  await setImmediate();
  assert.match(calls[1].prompt, /first/);
  assert.doesNotMatch(calls[1].prompt, /PRIVATE INSTRUCTION/);
});

test('template preview and sharing keep complete instructions but no grants, chat, disabled skills or account data', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-share-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'old.characterbot.json');
  let copied = '';
  const { actions, state, bot, quit, sync } = setup(t, { copy: s => { copied = s; }, dialog: {
    showOpenDialog: async () => ({ canceled: false, filePaths: [file] }),
    showSaveDialog: async () => ({ canceled: false, filePath: file }),
  } });
  bot.systemPrompt = '한글'.repeat(1600) + 'END';
  bot.memories.push({ id: 's', text: 'private', ts: 1 });
  bot.serverIds.push('private');
  bot.image = 'private';
  actions.saveSkill({ name: 'note', description: 'd', body: 'full'.repeat(200) + '<script>raw</script>' });
  actions.saveSkill({ name: 'off', description: 'private', body: 'private' });
  state.skills[1].disabled = true;
  const tpl = actions.botTemplate(bot.id);
  assert.equal(tpl.skills.length, 1);
  assert.equal(tpl.systemPrompt, bot.systemPrompt);
  assert.equal(tpl.skills[0].body, state.skills[0].body);
  assert.doesNotMatch(JSON.stringify(tpl), /private|memories|skillIds|serverIds|disabled|source|messages/);
  const before = structuredClone(state);
  await actions.shareTemplate(tpl, 'copy');
  assert.deepEqual(JSON.parse(copied), tpl);
  await actions.shareTemplate(tpl, 'file');
  assert.deepEqual(await actions.previewTemplate(), tpl);
  const { octocrewTemplate, ...rest } = tpl;
  fs.writeFileSync(file, JSON.stringify({ ...rest, characterbotTemplate: octocrewTemplate, serverIds: ['x'], memories: [{}] }));
  assert.deepEqual(await actions.previewTemplate(), tpl);
  assert.deepEqual(await actions.previewTemplate(copied), tpl);
  assert.deepEqual(state, before);
  const saved = actions.saveTemplate(tpl);
  bot.systemPrompt = 'edited';
  assert.equal(state.templates[0].systemPrompt, tpl.systemPrompt);
  assert.equal(state.templates[0].id, saved);
  assert.equal(actions.saveTemplate(tpl), saved);
  sync.change(); // Direct action tests bypass the IPC handler's save notification.
  assert.equal(quit().templates.length, 1);
  actions.deleteTemplate(saved);
  assert.deepEqual(state.templates, []);
  assert.equal(state.bots[0].systemPrompt, 'edited');
});

test('import only grants the reviewed skills to that Bot, even on a local name collision and group replay', async t => {
  const { actions, bot, state, calls } = setup(t);
  const localId = actions.saveSkill({ name: 'same', description: '', body: 'local' });
  state.mcpServers.push({ id: 'app', name: 'APP', source: 'user', enabled: true });
  const tpl = await actions.previewTemplate(JSON.stringify({
    octocrewTemplate: 1, name: 'New', color: '#f6ac80', shape: 2, serverIds: ['app'], drafts: false, model: '',
    systemPrompt: 'review', skills: [{ name: 'same', body: 'shared', source: 'user', id: localId }],
  }));
  assert.ok(tpl);
  const chatId = actions.createTemplateBot(tpl);
  const added = state.bots.at(-1)!;
  assert.equal(added.shape, 2);
  assert.equal(added.drafts, undefined);
  assert.deepEqual(added.serverIds, []);
  assert.equal(added.skillIds.length, 1);
  const [importId] = added.skillIds;
  assert.notEqual(importId, localId);
  assert.equal(state.skills.find(s => s.id === importId)?.body, 'shared');
  assert.equal(state.skills.find(s => s.id === importId)?.source, 'template');
  assert.equal(state.convs.find(c => c.id === chatId)?.messages.length, 0);
  assert.deepEqual(bot.skillIds, [localId]);
  actions.createBot('Other');
  assert.deepEqual(state.bots.at(-1)?.skillIds, [localId]);
  const group = actions.createGroup('pair', [bot.id, added.id]);
  actions.send(group, 'hello', [], importId);
  await setImmediate();
  assert.equal(calls.length, 2);
  assert.doesNotMatch(calls[0].prompt, /shared/);
  assert.match(calls[1].prompt, /shared/);
  await actions.deleteBot(added.id);
  assert.deepEqual(state.skills.map(s => s.id), [localId]);
});

test('reject malformed or excessive template input before changing state', async t => {
  const { actions, state, bot } = setup(t);
  const tpl = actions.botTemplate(bot.id);
  const before = structuredClone(state);
  for (const raw of ['{}', '{', 'null', 'x'.repeat(2 * 1024 * 1024 + 1)]) await assert.rejects(actions.previewTemplate(raw), /템플릿/);
  assert.throws(() => actions.createTemplateBot({ ...tpl, name: 'Reviewer\nSecond line' }), /템플릿/);
  for (const skills of [[{name: 'x'}, { name: '  '}], [{name: 'x'}, {name:'x'}], [{name: 'x', body: {}}]]) {
    await assert.rejects(actions.previewTemplate(JSON.stringify({ ...tpl, skills })), /템플릿/);
    assert.throws(() => actions.createTemplateBot({ ...tpl, skills } as typeof tpl), /템플릿/);
  }
  assert.deepEqual(state, before);
});

for (const team of [false, true]) test((team ? 'team' : 'parallel DMs') + ' track waiting, per-Bot work, failure and completion separately', async t => {
  const names = ['Drop', 'Fold', 'Gem', 'Scout'];
  const release = new Map<string, () => void>();
  const { actions, state, runtime, bot, chat } = await codexSetup(t, async turn => {
    const { ctx } = turn.appTools as AppTools & { ctx: ToolCtx };
    if (ctx.bot === bot) {
      if (team) await ctx.messageTeam('team', 'work', [...names, 'Drop']);
      else await ctx.messageBots([...names, '@drop'], 'work');
    } else {
      ctx.setStatus(ctx.bot.name + ' 자료', '검토 중');
      if (ctx.bot.name === 'Drop') ctx.setTasks('검토', [{ text: '읽기', status: 'done' }]);
      await new Promise<void>(resolve => release.set(ctx.bot.name, resolve));
      if (ctx.bot.name === 'Gem') throw new Error('test task error');
    }
    return 'thread-' + ctx.bot.id;
  });
  const dms = names.map(n => actions.createBot(n, { model: bot.model }));
  const ids = state.bots.slice(1).map(b => b.id);
  const group = actions.createGroup('team', [bot.id, ...ids]);
  actions.send(chat.id, 'delegate');
  await setImmediate();
  const rows = runtime.active[chat.id].handoffs!;
  assert.deepEqual(rows?.map(h => h.botId), ids);
  assert.deepEqual(rows.map(h => h.state), ['running', 'running', 'running', 'waiting']);
  const target = team ? group : dms[1];
  assert.equal(runtime.active[target].statuses?.[ids[1]]?.subject, 'Fold 자료');
  assert.equal(state.convs.find(c => c.id === rows[0].convId)?.tasks?.botId, ids[0]);
  release.get('Drop')!();
  await setImmediate();
  assert.deepEqual(rows.map(h => h.state), ['done', 'running', 'running', 'running']);
  assert.equal(runtime.active[target].statuses?.[ids[1]]?.subject, 'Fold 자료');
  assert.equal(runtime.active[target].statuses?.[ids[0]], undefined);
  release.get('Gem')!();
  await setImmediate();
  assert.equal(rows[2].state, 'error');
  release.get('Fold')!();
  release.get('Scout')!();
  await setImmediate();
  assert.deepEqual(runtime.active, {});
  assert.deepEqual(runtime.history[0].handoffs?.map(h => h.state), ['done', 'done', 'error', 'done']);
  assert.doesNotMatch(JSON.stringify(state), /"handoffs"|"statuses"/);
});

test('stopping a parent waiting on a busy chat does not take credit for the unrelated work', async t => {
  let finish!: () => void;
  const { actions, runtime, bot, chat } = await codexSetup(t, async turn => {
    const { ctx } = turn.appTools as AppTools & { ctx: ToolCtx };
    if (ctx.bot === bot) await ctx.messageBot('Busy', 'new job');
    else await new Promise<void>(resolve => { ctx.setStatus('original', 'working'); finish = resolve; });
    return 'thread';
  });
  const dm = actions.createBot('Busy', { model: bot.model });
  actions.send(dm, 'first');
  await setImmediate();
  actions.send(chat.id, 'second');
  await setImmediate();
  const row = runtime.active[chat.id].handoffs?.[0];
  const waiting = row?.state;
  actions.stop(chat.id);
  await setImmediate();
  assert.equal(waiting, 'waiting');
  assert.equal(runtime.history[0].handoffs?.[0].state, 'stopped');
  assert.equal(runtime.active[dm].statuses?.[row!.botId].subject, 'original');
  finish();
  await setImmediate();
  assert.equal(runtime.history[0].ok, true);
});

test('legacy numeric shapes still share the matching crew silhouette', t => {
  const { actions, bot } = setup(t);
  bot.shape = 13;
  assert.equal(actions.botTemplate(bot.id).shape, 1);
});

test('time editor validates membership and preserves history, disabled routines and event keys', async t => {
  const { actions, state, bot, chat, sync, quit } = setup(t);
  const input = { prompt: '  report  ', weekdays: '10:00' };
  const save = (args = input, id?: string) => actions.saveTimeRoutine(chat.id, bot.id, args, id);
  assert.throws(() => actions.saveTimeRoutine(chat.id, 'outside', input));
  assert.throws(() => save({ ...input, prompt: '   ' }));
  assert.throws(() => save({ ...input, weekdays: '25:00' }));
  const hook = { prompt: 'hook', webhook: true };
  assert.throws(() => actions.saveTimeRoutine(chat.id, bot.id, hook));
  assert.equal(state.routines.length, 0);
  const id = save();
  const r = state.routines[0];
  assert.equal(r.id, id);
  assert.equal(r.prompt, 'report');
  Object.assign(r, { enabled: false, createdAt: 1, lastRun: 2, failures: 5 });
  save({ ...input, prompt: 'rename' }, id);
  assert.equal(r.scheduleChangedAt, undefined);
  const before = structuredClone(r);
  assert.throws(() => save({ ...input, weekdays: 'oops' }, id));
  assert.deepEqual(r, before);
  save({ ...input, weekdays: '14:00' }, id);
  assert.ok(r.scheduleChangedAt! > r.lastRun);
  assert.deepEqual([r.enabled, r.createdAt, r.lastRun, r.failures], [false, 1, 2, 5]);
  const event: Routine = { ...r, id: 'hook', schedule: { type: 'webhook', key: 'keep' } };
  state.routines.push(event);
  assert.throws(() => save(input, event.id));
  assert.deepEqual(event.schedule, { type: 'webhook', key: 'keep' });
  sync.change();
  assert.deepEqual(quit().routines, state.routines);
});

test('invalid template schedules and the active-routine cap cannot leave a partial assistant', async t => {
  const { actions, state, bot, chat } = setup(t);
  const initial = [state.bots.length, state.convs.length];
  const input = { prompt: 'check', every_minutes: 30 };
  await assert.rejects(async () => actions.createAssistant('bad', {}, [input, { ...input, every_minutes: 1 }]));
  assert.equal(state.routines.length, 0);
  for (let i = 0; i < 19; i++) actions.saveTimeRoutine(chat.id, bot.id, input);
  await assert.rejects(async () => actions.createAssistant('excess', {}, [input, input]));
  assert.deepEqual([state.bots.length, state.convs.length], initial);
  assert.equal(state.routines.length, 19);
  actions.saveTimeRoutine(chat.id, bot.id, input);
  assert.throws(() => actions.saveTimeRoutine(chat.id, bot.id, input));
});

function idleSetup(t: TestContext, claude?: (turn: TurnOptions) => Promise<void>) {
  let idle = 0;
  const power = Object.assign(new EventEmitter(), {
    getSystemIdleTime: t.mock.fn(() => idle),
    getSystemIdleState: () => idle < 60 ? 'active' : 'idle',
  });
  const registrations: string[][] = [];
  const env = setup(t, { claude, powerMonitor: power, register: list => registrations.push(list.map(r => r.id)) });
  const { state, chat, bot, secretStorage } = env;
  const timer: Routine = { id: 'timer', convId: chat.id, botId: bot.id, prompt: 'check', schedule: { type: 'interval', minutes: 30 },
    enabled: true, createdAt: Date.now(), lastRun: 0, failures: 2 };
  const hook: Routine = { ...timer, id: 'hook', schedule: { type: 'webhook', key: 'test' } };
  const off = { ...timer, id: 'off', enabled: false };
  state.routines.push(timer, hook, off);
  const keys = t.mock.method(secretStorage, 'syncWebhooks', async () => {});
  return { ...env, timer, hook, off, keys, power, registrations, setIdle: (seconds: number) => { idle = seconds; } };
}

test('idle pause is opt-in, respects the exact threshold and requires a single explicit resume after restart', async t => {
  const { state, chat, actions, calls, tickRoutines, setIdle, power, timer, hook, off, sync, quit, snapshot, registrations, keys, fireEvent } = idleSetup(t);
  assert.equal(state.settings.routineIdleHours, 24);
  assert.equal(state.settings.pauseRoutinesWhenIdle, false);
  setIdle(48 * 3600);
  tickRoutines();
  await setImmediate();
  assert.equal(power.getSystemIdleTime.mock.callCount(), 0);
  assert.equal(state.routinePause, null);
  for (const routineIdleHours of [0, -1, 1.1, Infinity, NaN]) await assert.rejects(actions.updateSettings({ routineIdleHours }));
  assert.equal(state.settings.routineIdleHours, 24);
  setIdle(3599);
  await actions.updateSettings({ pauseRoutinesWhenIdle: true, routineIdleHours: 1 });
  tickRoutines();
  assert.equal(state.routinePause, null);
  off.schedule = { type: 'file', path: 'test' };
  const disabled = structuredClone(off);
  off.pending = ['event queued just before automatic disable'];
  timer.createdAt = 1;
  hook.pending = ['stale'];
  setIdle(3600);
  fireEvent(hook, 'arrived at the threshold');
  tickRoutines();
  await setImmediate();
  assert.deepEqual(registrations.at(-1), []);
  assert.equal(snapshot().routineInfo.timer.nextRun, null);
  assert.equal(calls.length, 0);
  assert.equal(timer.lastRun, 0);
  assert.ok(timer.enabled && hook.enabled);
  assert.equal(chat.messages.length, 0);
  assert.ok(!hook.pending?.length);
  assert.deepEqual(off, disabled);
  sync.change();
  const paused = quit();
  assert.ok(paused.routinePause);
  const next = idleSetup(t);
  Object.assign(next.state, paused);
  next.startPower();
  next.tickRoutines();
  next.tickRoutines();
  const main = next.state.convs[0];
  assert.equal(main.messages.length, 1);
  assert.equal(main.messages[0].botId, next.state.bots[0].id);
  assert.match(main.messages[0].content, /루틴/);
  assert.equal(main.messages[0].id, next.state.routinePause?.id);
  assert.ok(next.state.routinePause?.notified);
  assert.equal(next.calls.length, 0);
  next.fireEvent(next.state.routines[1], 'while waiting');
  await next.actions.updateSettings({ pauseRoutinesWhenIdle: false });
  next.tickRoutines();
  assert.ok(next.state.routinePause);
  const afterNotice = next.quit();
  const again = idleSetup(t);
  Object.assign(again.state, afterNotice);
  again.startPower();
  again.tickRoutines();
  assert.equal(again.state.convs[0].messages.length, 1);
  const id = main.messages[0].id;
  await again.actions.resumeRoutines('old');
  assert.ok(again.state.routinePause);
  await again.actions.resumeRoutines(id);
  again.tickRoutines();
  await setImmediate();
  assert.equal(again.state.routinePause, null);
  assert.equal(again.calls.length, 0);
  assert.ok(again.snapshot().routineInfo.timer.nextRun! > Date.now());
  assert.equal(again.state.routines[0].failures, 2);
  assert.deepEqual(again.state.routines[2], disabled);
  assert.ok([...keys.mock.calls, ...again.keys.mock.calls].every(c => JSON.stringify(c.arguments[0]) === '["hook"]'));
  assert.ok(again.registrations.at(-1)?.includes('hook'));
  again.fireEvent(again.state.routines[1], 'fresh');
  await setImmediate();
  assert.equal(again.calls.length, 1);
  assert.equal(again.state.convs[0].messages.at(-1)?.event, 'fresh');
});

test('a long sleep or lock prevents catch-up even when the idle counter resets on return', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  for (const [away, back] of [['suspend', 'resume'], ['lock-screen', 'unlock-screen']]) {
    const { actions, calls, state, setIdle, power, startPower, tickRoutines, chat } = idleSetup(t);
    const dm = actions.createBot('Main');
    actions.setMainBot(state.convs.at(-1)!.botIds[0]);
    await actions.updateSettings({ pauseRoutinesWhenIdle: true, routineIdleHours: 1 });
    startPower();
    setIdle(15 * 60);
    power.emit(away);
    t.mock.timers.tick(45 * 60_000);
    setIdle(0);
    power.emit(back);
    tickRoutines();
    await setImmediate();
    assert.equal(calls.length, 0);
    assert.ok(state.routinePause?.notified);
    assert.equal(chat.messages.length, 0);
    assert.equal(state.convs.find(c => c.id === dm)!.messages.length, 1);
  }
});

test('an in-flight trigger refresh cannot reactivate paused hooks and manual work stays available', async t => {
  const { actions, state, setIdle, keys, syncTriggers, tickRoutines, registrations, calls, timer } = idleSetup(t);
  await actions.updateSettings({ pauseRoutinesWhenIdle: true });
  let release!: () => void;
  keys.mock.mockImplementationOnce(() => new Promise<void>(resolve => { release = resolve; }));
  const pending = syncTriggers();
  setIdle(86400);
  tickRoutines();
  release();
  await pending;
  assert.deepEqual(registrations.at(-1), []);
  actions.runRoutineNow(timer.id);
  await setImmediate();
  assert.equal(calls.length, 1);
  assert.ok(state.routinePause);
});

test('an active quiet check finishes before the return notice, which stays out of model replay', async t => {
  let finish!: () => void;
  const { actions, state, setIdle, tickRoutines, chat, calls, timer } = idleSetup(t, async ({ onMessage }) => {
    await new Promise<void>(resolve => { finish = resolve; });
    onMessage({ type: 'assistant', message: { id: 'm', content: [{ type: 'text', text: '[조용히]' }] } } as SDKMessage);
  });
  await actions.updateSettings({ pauseRoutinesWhenIdle: true });
  actions.runRoutineNow(timer.id);
  await setImmediate();
  setIdle(86400);
  tickRoutines();
  setIdle(0);
  tickRoutines();
  assert.equal(state.routinePause?.notified, false);
  assert.equal(calls[0].signal.aborted, false);
  finish();
  await setImmediate();
  tickRoutines();
  assert.equal(calls.length, 1);
  assert.equal(chat.messages.length, 1);
  assert.equal(chat.messages[0].routineNotice, true);
  const { pendingPrompt } = await import('../src/main/transcript');
  assert.equal(pendingPrompt(chat, null, { bots: state.bots, userName: 'test' }).text, '');
});

test('the main Bot sees shared teammate names and short labels, never their private instructions', async t => {
  const { actions, calls, chat, state } = setup(t);
  const make = (name: string, label = '') => actions.createTemplateBot({
    octocrewTemplate: 1, name, label, skills: [], model: '', systemPrompt: 'PRIVATE TEMPLATE INSTRUCTIONS',
  });
  const dm = make('Researcher');
  make('Reviewer', 'Review papers\nPRIVATE LABEL LINE');
  actions.createBot('Local', { systemPrompt: 'Existing local role\nprivate' });
  actions.send(chat.id, 'team');
  await setImmediate();
  assert.match(calls[0].systemPrompt, /Researcher/);
  assert.match(calls[0].systemPrompt, /Reviewer: Review papers/);
  assert.match(calls[0].systemPrompt, /Local: Existing local role/);
  assert.doesNotMatch(calls[0].systemPrompt, /PRIVATE/);
  actions.send(dm, 'start');
  await setImmediate();
  assert.match(calls[1].systemPrompt, /PRIVATE TEMPLATE INSTRUCTIONS/);
  assert.equal(state.bots.length, 4);
});

test('removing a queued teammate keeps completed replies from the other Bots', async t => {
  let release!: () => void;
  const wait = new Promise<void>(resolve => { release = resolve; });
  const started: string[] = [];
  let result: string | undefined;
  const { actions, state, runtime, bot, chat } = await codexSetup(t, async turn => {
    const { ctx } = turn.appTools as AppTools & { ctx: ToolCtx };
    if (ctx.bot === bot) result = await ctx.messageTeam('reviewers', 'check');
    else {
      started.push(ctx.bot.name);
      await wait;
      turn.on({ type: 'item.completed', item: { id: 'reply', type: 'agent_message', text: ctx.bot.name } });
    }
    return 'thread-' + ctx.bot.id;
  });
  for (const name of ['Drop', 'Gem', 'Fold', 'Scout', 'Last']) actions.createBot(name, { model: bot.model });
  actions.createGroup('reviewers', state.bots.map(b => b.id));
  actions.send(chat.id, 'delegate');
  await setImmediate();
  const rows = runtime.active[chat.id].handoffs!;
  assert.equal(rows[3].state, 'waiting');
  await actions.deleteBot(rows[3].botId);
  release();
  await setImmediate();
  assert.deepEqual(started, ['Drop', 'Gem', 'Fold', 'Last']);
  assert.match(result ?? '', /\[Last\] Last/);
  assert.deepEqual(rows.map(r => r.state), ['done', 'done', 'done', 'error', 'done']);
  assert.deepEqual(runtime.active, {});
});

test('stopping the recipient team marks even the queued fourth handoff as stopped', async t => {
  const started: string[] = [];
  const { actions, state, runtime, bot, chat } = await codexSetup(t, async turn => {
    const { ctx } = turn.appTools as AppTools & { ctx: ToolCtx };
    if (ctx.bot === bot) await ctx.messageTeam('reviewers', 'check');
    else {
      started.push(ctx.bot.name);
      await new Promise<void>(done => turn.signal.addEventListener('abort', () => done(), { once: true }));
    }
    return 'thread-' + ctx.bot.id;
  });
  for (const name of ['Drop', 'Gem', 'Fold', 'Scout']) actions.createBot(name, { model: bot.model });
  const team = actions.createGroup('reviewers', state.bots.map(b => b.id));
  actions.send(chat.id, 'delegate');
  await setImmediate();
  const rows = runtime.active[chat.id].handoffs!;
  assert.deepEqual(rows.map(r => r.state), ['running', 'running', 'running', 'waiting']);
  actions.stop(team);
  await setImmediate();
  assert.deepEqual(started, ['Drop', 'Gem', 'Fold']);
  assert.deepEqual(rows.map(r => r.state), Array(4).fill('stopped'));
  assert.deepEqual(runtime.active, {});
});

test('a legacy shared summary containing a skill is rebuilt without the old body or summary', async t => {
  const inputs: (string | undefined)[] = [];
  const { actions, state, chat, calls, bot } = setup(t, { summarize: async ({ text, previous }) => {
    inputs.push(previous, text);
    return 'clean summary';
  } });
  const id = actions.saveSkill({ name: 'old', description: '', body: 'OLD SKILL BODY' });
  state.skills[0].disabled = true;
  chat.messages.push({ id: 'first', ts: 1, role: 'user', skillId: id, content: 'old request ' + 'a'.repeat(42000) });
  for (let i = 1; i < 42; i++) chat.messages.push({ id: String(i), ts: i, role: 'assistant', botId: bot.id, content: 'reply ' + i });
  chat.summary = { upto: 22, ts: 1, text: 'OLD SKILL BODY' };
  actions.send(chat.id, 'continue');
  await setImmediate();
  assert.match(calls[0].prompt, /clean summary/);
  assert.doesNotMatch(calls[0].prompt, /OLD SKILL BODY/);
  assert.equal(inputs[0], undefined);
  assert.match(inputs[1]!, /old request/);
  assert.doesNotMatch(inputs[1]!, /OLD SKILL BODY/);
  actions.compactConv(chat.id);
  actions.send(chat.id, 'continue 2');
  await setImmediate();
  assert.equal(inputs.length, 2);
});

test('revoking a skill avoids resuming a model session that could still hold its instructions', async t => {
  const { actions, chat, state, calls, bot } = setup(t, { claude: ({ onMessage }) => {
    onMessage({ type: 'system', subtype: 'init', session_id: 'session' } as SDKMessage);
  } });
  const id = actions.saveSkill({ name: 'brief', description: '', body: 'PRIVATE BRIEF' });
  actions.send(chat.id, 'first', [], id);
  await setImmediate();
  state.skills[0].disabled = true;
  actions.send(chat.id, 'new');
  await setImmediate();
  assert.equal(calls[1].sessionId, null);
  assert.doesNotMatch(calls[1].prompt, /PRIVATE BRIEF/);
  actions.send(chat.id, 'again');
  await setImmediate();
  assert.equal(calls[2].sessionId, 'session');
  chat.sessions[bot.id] = { id: 'legacy', cursor: 1 };
  actions.send(chat.id, 'from old profile');
  await setImmediate();
  assert.equal(calls[3].sessionId, null);
  chat.sessions[bot.id] = { id: 'legacy-tool', cursor: 1 };
  chat.messages = [{ id: 'tool', ts: 1, role: 'tool', botId: bot.id, name: 'mcp__octocrew__use_skill', content: 'PRIVATE BRIEF' }];
  actions.send(chat.id, 'after tool');
  await setImmediate();
  assert.equal(calls[4].sessionId, null);
  assert.doesNotMatch(calls[4].prompt, /PRIVATE BRIEF/);
});

test('removing a Bot skill grant resets its Codex thread once and preserves usage totals', async t => {
  const turns: CodexTurn[] = [];
  const { actions, chat, bot, state } = await codexSetup(t, async turn => {
    turns.push(turn);
    return complete(turn, turns.length === 1 ? 'original' : 'clean', turns.length === 3 ? 15 : 10, 2);
  });
  const id = actions.saveSkill({ name: 'report', description: '', body: 'PRIVATE REPORT' });
  actions.send(chat.id, 'first', [], id);
  await setImmediate();
  actions.updateBot(bot.id, { skillIds: [] });
  actions.send(chat.id, 'after removal');
  await setImmediate();
  actions.send(chat.id, 'continue');
  await setImmediate();
  assert.deepEqual(turns.map(t => t.threadId), [null, null, 'clean']);
  assert.match(turns[0].prompt, /PRIVATE REPORT/);
  assert.doesNotMatch(turns[1].prompt, /PRIVATE REPORT/);
  assert.equal(state.usage.inputTokens, 25);
});

function withApi({ state, secretStorage }: ReturnType<typeof setup>, kind: 'anthropic' | 'custom' = 'anthropic') {
  state.settings.providers.push({ id: 'api', kind, name: 'Test' });
  state.settings.provider = 'api';
  Object.assign(secretStorage.read(), { __provider_api: 'fixture' });
}

const costResult = (usd: number, session = 'paid') => ({
  type: 'result', subtype: 'success', session_id: session, total_cost_usd: usd,
  result: 'ok', usage: { input_tokens: 10, output_tokens: 2 }, permission_denials: [],
} as unknown as SDKMessage);

test('monthly API budget counts resumed cost once, keeps an error baseline, rolls over and persists', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: +new Date(2026, 11, 31, 23, 55) });
  const costs = [8, 0, 10, 10.05, 10.1];
  const ctx = setup(t, { claude: ({ onMessage }) => onMessage(costResult(costs.shift()!)) });
  const { actions, chat, state, calls, quit, bot } = ctx;
  withApi(ctx);
  assert.equal(state.settings.monthlyLimitUsd, 0);
  for (const invalid of [NaN, Infinity, -1, 0.001]) await assert.rejects(actions.updateSettings({ monthlyLimitUsd: invalid }), /한도/);
  await actions.updateSettings({ monthlyLimitUsd: 10 });
  for (const amount of [8, 8, 10]) {
    actions.send(chat.id, 'start');
    await setImmediate();
    assert.equal(state.apiSpend['2026-12'], amount);
  }
  assert.equal(state.usage.costUsd, 10);
  assert.equal(state.usage.bots![bot.id].default.costUsd, 10);
  const before = structuredClone(chat);
  assert.throws(() => actions.send(chat.id, 'blocked'), /한도/);
  assert.deepEqual(chat, before);
  assert.equal(calls.length, 3);
  await actions.updateSettings({ monthlyLimitUsd: 10.05 });
  actions.send(chat.id, 'resume');
  await setImmediate();
  assert.equal(state.apiSpend['2026-12'], 10.05);
  assert.doesNotMatch(calls[3].prompt, /blocked/);
  t.mock.timers.tick(10 * 60_000);
  actions.send(chat.id, 'new year');
  await setImmediate();
  assert.equal(calls.length, 5);
  assert.deepEqual(quit().apiSpend, { '2026-12': 10.05, '2027-01': 0.05 });
});

test('subscription turns remain usable at the cap and API estimates follow the provider used when the turn started', async t => {
  const ctx = setup(t, { claude: ({ onMessage }) => {
    ctx.state.settings.provider = 'claude';
    onMessage(costResult(ctx.calls.length));
  } });
  const { actions, state, chat, calls } = ctx;
  withApi(ctx, 'custom');
  await actions.updateSettings({ monthlyLimitUsd: 1 });
  actions.send(chat.id, 'api');
  await setImmediate();
  actions.send(chat.id, 'subscription');
  await setImmediate();
  assert.equal(calls.length, 2);
  assert.equal(state.usage.inputTokens, 20);
  assert.equal(state.usage.costUsd, 1);
  assert.deepEqual(Object.values(state.apiSpend), [1]);
  state.settings.provider = 'api';
  assert.throws(() => actions.send(chat.id, 'blocked'), /한도/);
  await actions.updateSettings({ monthlyLimitUsd: 0 });
  actions.send(chat.id, 'allowed');
  await setImmediate();
  assert.deepEqual(Object.values(state.apiSpend), [2]);
});

test('reaching the API limit during summarization stops a new SDK run and preserves paused routines', async t => {
  const ctx = setup(t, { summarize: async ({ onCost }) => { onCost?.(1); return 'summary'; } });
  const { actions, chat, state, bot, calls, tickRoutines, fireEvent } = ctx;
  withApi(ctx);
  await actions.updateSettings({ monthlyLimitUsd: 1 });
  chat.messages.push({ id: 'large', role: 'user', ts: 1, content: 'x'.repeat(41_000) });
  for (let i = 0; i < 21; i++) chat.messages.push({ id: String(i), ts: i, role: 'assistant', botId: bot.id, content: 'reply' });
  actions.send(chat.id, 'summary');
  await setImmediate();
  assert.equal(calls.length, 0);
  assert.equal(state.usage.turns, 0);
  assert.deepEqual(Object.values(state.apiSpend), [1]);
  const r: Routine = { id: 'paid', convId: chat.id, botId: bot.id, prompt: 'check', schedule: { type: 'interval', minutes: 15 }, enabled: true, failures: 9, createdAt: 1, lastRun: 1 };
  state.routines.push(r);
  const before = structuredClone({ chat, r });
  assert.throws(() => actions.runRoutineNow(r.id), /한도/);
  tickRoutines();
  fireEvent(r, 'ignored');
  await setImmediate();
  assert.deepEqual({ chat, r }, before);
  assert.equal(calls.length, 0);
});

test('a subscribed Codex Bot cannot hand work to a capped API Bot or bypass the cap with retry', async t => {
  const ctx = await codexSetup(t, async turn => {
    const { ctx: tools } = turn.appTools as AppTools & { ctx: ToolCtx };
    await assert.rejects(tools.messageBot('Analyst', 'blocked handoff'), /한도/);
    return 'subscription';
  });
  const { state, bot, chat, actions, calls } = ctx;
  withApi(ctx);
  const other = actions.createBot('Analyst');
  const target = state.convs.find(c => c.id === other)!;
  await actions.updateSettings({ monthlyLimitUsd: 1 });
  const date = new Date();
  state.apiSpend = { [date.getFullYear() + '-' + String(date.getMonth() + 1).padStart(2, '0')]: 1 };
  actions.send(chat.id, 'ask');
  await setImmediate();
  assert.equal(chat.sessions[bot.id].id, 'subscription');
  assert.equal(target.messages.length, 0);
  assert.equal(calls.length, 0);
  chat.messages.push({ id: 'failed', role: 'assistant', botId: bot.id, ts: 2, content: '', modelDown: true });
  assert.throws(() => actions.retryWithModel(chat.id, 'failed', ''), /한도/);
  assert.equal(bot.model, 'openai:test');
  assert.equal(chat.messages.at(-1)?.id, 'failed');
});

test('API totals reset on new sessions and use no estimate for missing subscription providers', async t => {
  const totals: [number, string][] = [[1, 'a'], [1, 'a'], [0.5, 'a'], [2, 'b'], [0, 'c'], [3, 'c'], [4, 'c']];
  const ctx = setup(t, { claude: ({ onMessage }) => {
    const [usd, id] = totals.shift()!;
    onMessage({ type: 'system', subtype: 'init', session_id: id } as SDKMessage);
    onMessage(costResult(usd, id));
  } });
  const { chat, calls, bot, actions, state } = ctx;
  withApi(ctx);
  chat.sessions[bot.id] = { id: 'legacy', cursor: 0 };
  for (const amount of [1, 1, 1.5, 3.5, 3.5, 6.5]) {
    actions.send(chat.id, 'test');
    await setImmediate();
    assert.equal(state.usage.costUsd, amount);
  }
  assert.equal(calls[0].sessionId, null);
  state.settings.providers = [];
  actions.send(chat.id, 'no provider means Claude subscription');
  await setImmediate();
  assert.equal(state.usage.costUsd, 6.5);
});

async function appClient(t: TestContext, turn: TurnOptions) {
  const { instance } = turn.appServer(await import('@anthropic-ai/claude-agent-sdk'));
  const client = new Client({ name: 'test', version: '1' });
  const [local, remote] = InMemoryTransport.createLinkedPair();
  await instance.connect(remote);
  await client.connect(local);
  t.after(() => client.close());
  return client;
}

test('Claude hands off one edited Mail draft only for the exact reviewed request and never marks it as sent', async t => {
  const opened: unknown[] = [];
  let finish!: () => void;
  const done = new Promise<void>(resolve => { finish = resolve; });
  const { actions, chat, bot, state, runtime, calls } = setup(t, {
    claude: () => done,
    openMail: async ({ edited }, check) => { check(); opened.push(edited); },
  });
  bot.drafts = false;
  state.settings.blockAccountWrites = false;
  state.settings.autoReview = false;
  actions.send(chat.id, 'prepare');
  await setImmediate();
  const turn = calls[0];
  const client = await appClient(t, turn);
  const name = 'mcp__octocrew__mail_draft';
  const args = { to: 'info@example.org', subject: 'Hello', body: 'draft' };
  const invoke = (input = args) => client.callTool({ name: 'mail_draft', arguments: input });
  assert.ok((await client.listTools()).tools.some(tool => tool.name === 'mail_draft'));
  assert.ok((await invoke()).isError);
  use(turn, 'mail', name);
  const pending = turn.gate({ id: 'mail', name, args });
  await setImmediate();
  assert.equal(runtime.pending[0]?.once, true);
  const edit = { ...args, to: 'reviewed@example.org', body: 'reviewed' };
  actions.resolveApproval(runtime.pending[0].id, 'allow', edit);
  const decision = await pending;
  assert.equal(decision.effect, 'allow');
  assert.equal(decision.updatedInput, undefined);
  assert.equal((await turn.gate({ id: 'duplicate', name, args })).effect, 'deny');
  assert.ok((await invoke({ ...args, body: 'different' })).isError);
  const response = await invoke();
  assert.ok(!response.isError);
  assert.match(JSON.stringify(response.content), /직접/);
  result(turn, 'mail', 'Mail draft');
  assert.ok((await invoke()).isError);
  assert.deepEqual(opened, [edit]);
  assert.ok(!chat.messages.some(m => m.sent));
  assert.ok(!JSON.stringify(state.audit).includes(edit.to));
  const late = turn.gate({ id: 'late', name, args });
  await setImmediate();
  assert.equal(runtime.pending.length, 1);
  finish();
  await setImmediate();
  assert.equal(runtime.pending.length, 0);
  assert.equal((await late).effect, 'deny');
});

test('Mail automation failure stays unconfirmed for both engines while an explicit refusal stays refused', async t => {
  const { open } = await import('../src/main/mail');
  const name = 'mcp__octocrew__mail_draft';
  const args = { to: 'a@example.org', subject: 'test', body: 'body' };
  let finish!: () => void;
  const done = new Promise<void>(resolve => { finish = resolve; });
  const { actions, chat, calls, state, runtime } = setup(t, {
    claude: () => done,
    openMail: (draft, check) => open(draft, check, async () => { throw new Error('timeout'); }),
  });
  state.settings.blockAccountWrites = false;
  actions.send(chat.id, 'prepare');
  await setImmediate();
  const turn = calls[0];
  const client = await appClient(t, turn);
  use(turn, 'handoff', name);
  const pending = turn.gate({ id: 'handoff', name, args });
  await setImmediate();
  actions.resolveApproval(runtime.pending[0].id, 'allow', args);
  assert.equal((await pending).effect, 'allow');
  const response = await client.callTool({ name: 'mail_draft', arguments: args });
  assert.ok(response.isError);
  const text = (response.content as { text: string }[])[0].text;
  result(turn, 'handoff', text, true);
  finish();
  await setImmediate();
  assert.equal(state.audit[0].outcome, 'unknown');
  assert.equal(chat.messages.find(m => m.toolCallId === 'handoff')?.outcome, 'unknown');
  assert.equal(runtime.history[0].ok, false);

  const codex = await codexSetup(t, async ({ on }) => {
    const item = { type: 'mcp_tool_call' as const, server: 'octocrew', tool: 'mail_draft', arguments: args };
    on({ type: 'item.completed', item: { ...item, id: 'uncertain', status: 'failed', error: { message: text } } });
    on({ type: 'item.completed', item: { ...item, id: 'deny', status: 'failed', error: { message: 'OCTO CREW에서 실행을 거부했어요.' } } });
    on({ type: 'item.completed', item: { ...item, id: 'before', status: 'failed', error: { message: 'invalid attachment' } } });
    return 'mail';
  });
  codex.actions.send(codex.chat.id, 'prepare');
  await setImmediate();
  assert.deepEqual(codex.state.audit.map(a => a.outcome), ['unknown', 'refused', 'error']);
});

test('Codex cannot reuse approval after revocation, a stop, forged attachments or an explicit refusal', async t => {
  let finish!: () => void;
  const done = new Promise<void>(resolve => { finish = resolve; });
  let ctx!: ToolCtx & { review: (name: string, input: Record<string, unknown>) => Promise<string | null> };
  const { actions, chat, runtime, state } = await codexSetup(t, async turn => {
    ctx = (turn.appTools as AppTools & { ctx: typeof ctx }).ctx;
    await done;
    return 'thread';
  });
  const args = { to: 'a@example.org', subject: 'Title', body: 'test' };
  state.settings.blockAccountWrites = false;
  actions.send(chat.id, 'mail');
  await setImmediate();
  for (const mode of ['deny', 'edited', 'file', 'block', 'rule', 'after', 'stop']) {
    const pending = ctx.review('mail_draft', args);
    await setImmediate();
    const { id } = runtime.pending[0];
    if (mode === 'block') {
      await actions.updateSettings({ blockAccountWrites: true });
      assert.equal(runtime.pending.length, 0);
    }
    if (mode === 'rule') state.rules.push({ id: 'deny-edited', effect: 'deny', tool: '*', match: 'new@example' });
    if (mode === 'stop') actions.stop(chat.id);
    else actions.resolveApproval(id, mode === 'deny' ? 'deny' : 'allow', {
      ...args, to: mode === 'edited' ? 'not an address' : 'new@example.org', ...(mode === 'file' && { attachments: ['other'] }),
    });
    const reason = await pending;
    if (mode === 'after') {
      assert.equal(reason, null);
      state.settings.blockAccountWrites = true;
      await assert.rejects(ctx.mailDraft(args), /차단|막혀/);
    } else assert.ok(reason, mode);
    assert.equal(runtime.pending.length, 0);
    state.settings.blockAccountWrites = false;
    state.rules = [];
  }
  finish();
  await setImmediate();
});

test('knowledge requires the picker, stays with its Bot and revokes old sessions even on same-name replacement', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-choice-'));
  const selected = path.join(dir, 'Notes.md');
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(selected, 'PRIVATE REFERENCE');
  let canceled = true;
  const { actions, state, chat, bot, calls, snapshot, quit } = setup(t, {
    dialog: { showOpenDialog: async () => ({ canceled, filePaths: [selected] }) },
    claude: turn => {
      turn.onMessage({ type: 'system', subtype: 'init', session_id: 'with-doc' } as SDKMessage);
      use(turn, 'read1', 'mcp__octocrew__read_knowledge');
      result(turn, 'read1', 'PRIVATE REFERENCE');
    },
  });
  await actions.addKnowledge(bot.id);
  assert.equal(bot.knowledge?.length ?? 0, 0);
  canceled = false;
  await actions.addKnowledge(bot.id);
  const doc = bot.knowledge![0];
  const { text, ...meta } = doc;
  assert.equal(text, 'PRIVATE REFERENCE');
  assert.deepEqual(snapshot().bots[0].knowledge, [meta]);
  assert.doesNotMatch(JSON.stringify(actions.botTemplate(bot.id)), /REFERENCE|Notes\.md|knowledge/);
  actions.updateBot(bot.id, { knowledge: [] });
  assert.equal(bot.knowledge![0], doc);
  const next = actions.createBot('Other', { knowledge: [doc] });
  assert.equal(state.bots[1].knowledge?.length ?? 0, 0);
  fs.unlinkSync(selected);
  actions.send(chat.id, 'look');
  actions.send(next, 'look');
  await setImmediate();
  assert.match(calls[0].systemPrompt, /Notes\.md/);
  assert.doesNotMatch(calls[0].systemPrompt, /PRIVATE REFERENCE/);
  assert.doesNotMatch(calls[1].systemPrompt, /Notes\.md|PRIVATE REFERENCE/);
  const own = await appClient(t, calls[0]);
  const other = await appClient(t, calls[1]);
  const lookup = (client: Client) => client.callTool({ name: 'read_knowledge', arguments: { name: 'Notes.md', query: 'reference' } });
  assert.match(JSON.stringify((await lookup(own)).content), /PRIVATE REFERENCE/);
  assert.equal((await lookup(other)).isError, true);
  assert.doesNotMatch(JSON.stringify(snapshot()), /PRIVATE REFERENCE/);
  actions.removeKnowledge(bot.id, doc.id);
  fs.writeFileSync(selected, 'NEW REFERENCE');
  await actions.addKnowledge(bot.id);
  assert.equal((await lookup(own)).isError, true);
  assert.throws(() => actions.removeKnowledge(bot.id, doc.id), /문서/);
  actions.send(chat.id, 'again');
  await setImmediate();
  assert.equal(calls[2].sessionId, null);
  assert.doesNotMatch(calls[2].prompt, /PRIVATE REFERENCE/);
  const saved = quit();
  assert.equal(saved.bots[0].knowledge?.[0].text, 'NEW REFERENCE');
  assert.ok(!JSON.stringify(saved).includes(dir));
});

const chartTool = 'mcp__octocrew__show_visualization';
const chartSpec = { title: 'Weekly totals', points: [{ label: '<img src=x>', value: -3 }, { label: 'B', value: 0 }] };

test('visualization reads only bounded chart files in the current Bot workspace, including for the library', async t => {
  const { actions, calls, chat, bot } = setup(t);
  actions.send(chat.id, 'plot');
  await setImmediate();
  const turn = calls[0];
  const client = await appClient(t, turn);
  const show = (file: string) => client.callTool({ name: 'show_visualization', arguments: { path: file } });
  const file = 'totals.viz.json';
  const full = path.join(turn.cwd, file);
  fs.writeFileSync(full, JSON.stringify(chartSpec));
  assert.deepEqual(await actions.readFile(bot.id, file), { kind: 'chart', name: file, chart: chartSpec });
  assert.match(turn.systemPrompt, /show_visualization/);
  assert.match(JSON.stringify((await show(file)).content), /Weekly totals/);
  await assert.rejects(actions.readFile('..', file));
  const outside = path.resolve(turn.cwd, '..', file);
  fs.writeFileSync(outside, JSON.stringify(chartSpec));
  fs.symlinkSync(outside, path.join(turn.cwd, 'link.viz.json'));
  for (const name of ['../' + file, 'link.viz.json', '.']) {
    assert.equal((await show(name)).isError, true);
    await assert.rejects(actions.readFile(bot.id, name));
  }
  fs.writeFileSync(path.join(turn.cwd, 'plain.json'), JSON.stringify(chartSpec));
  assert.equal((await show('plain.json')).isError, true);
  assert.equal((await actions.readFile(bot.id, 'plain.json')).kind, 'text');
  for (const body of ['{}', 'bad', JSON.stringify({ ...chartSpec, script: 'bad' }),
    JSON.stringify({ ...chartSpec, points: [] }), JSON.stringify({ ...chartSpec, points: Array(101).fill(chartSpec.points[0]) }),
    JSON.stringify(chartSpec).replace('-3', '1e999'), JSON.stringify(chartSpec) + ' '.repeat(65536)]) {
    fs.writeFileSync(full, body);
    await assert.rejects(actions.readFile(bot.id, file));
    assert.equal((await show(file)).isError, true);
  }
});

test('visualization cards only survive successful, well-formed tool results without a late denial', async t => {
  const { actions, chat } = setup(t, { claude: turn => {
    for (const id of ['ok', 'failed', 'malformed', 'denied']) {
      use(turn, id, chartTool);
      result(turn, id, id === 'malformed' ? '<svg>bad</svg>' : JSON.stringify(chartSpec), id === 'failed');
    }
    turn.onMessage({ type: 'system', subtype: 'permission_denied', tool_use_id: 'denied', tool_name: chartTool } as SDKMessage);
  } });
  actions.send(chat.id, 'plot');
  await setImmediate();
  assert.deepEqual(chat.messages.filter(m => m.card).map(m => [m.toolCallId, m.card]), [['ok', { type: 'chart', chart: chartSpec }]]);
});

test('Codex chart cards use the same validated result', async t => {
  const { actions, chat } = await codexSetup(t, async ({ on }) => {
    on({ type: 'item.completed', item: { type: 'mcp_tool_call', id: 'chart', server: 'octocrew', tool: 'show_visualization',
      status: 'completed', arguments: { path: 'file.viz.json' },
      result: { content: [{ type: 'text', text: JSON.stringify(chartSpec) }], structured_content: null } } });
    return 'chart-thread';
  });
  actions.send(chat.id, 'plot');
  await setImmediate();
  assert.deepEqual(chat.messages.at(-1)?.card, { type: 'chart', chart: chartSpec });
});

test('link previews are opt-in, bypass persistence and ignore a result after the setting is turned off', async t => {
  const { actions, state } = setup(t);
  assert.equal(state.settings.linkPreviews, false);
  const { LinkPreviews } = await import('../src/main/links');
  const get = t.mock.method(LinkPreviews.prototype, 'get', async () => ({ title: 'Fixture' }));
  const url = 'https://example.org/';
  assert.equal(await actions.linkPreview(url), null);
  assert.equal(get.mock.callCount(), 0);
  await actions.updateSettings({ linkPreviews: true });
  assert.deepEqual(await actions.linkPreview(url), { title: 'Fixture' });
  const late = actions.linkPreview(url);
  await actions.updateSettings({ linkPreviews: false });
  assert.equal(await late, null);
  assert.doesNotMatch(JSON.stringify(state), /Fixture|example.org/);
});

test('the monthly limit blocks API-key Codex chat and icon generation but not subscription icons', async t => {
  const generate = t.mock.fn(async () => 'fake-icon');
  const codex = t.mock.fn(async () => 'thread');
  for (const plan of ['API', 'plus']) {
    const { state, chat, bot, actions } = setup(t, { plan, generate, codex });
    state.settings.chatgpt = true;
    bot.model = 'openai:test';
    await actions.refreshChatgpt();
    await actions.updateSettings({ monthlyLimitUsd: 10 });
    const now = new Date();
    state.apiSpend[now.getFullYear() + '-' + String(now.getMonth() + 1).padStart(2, '0')] = 10;
    if (plan === 'API') {
      assert.throws(() => actions.send(chat.id, 'blocked'), /한도/);
      await assert.rejects(actions.generateIcon({ note: 'blocked' }), /한도/);
      assert.equal(generate.mock.callCount(), 0);
      assert.equal(codex.mock.callCount(), 0);
      await actions.updateSettings({ monthlyLimitUsd: 11 });
    }
    assert.equal(await actions.generateIcon({ note: 'allowed' }), 'fixture.png');
  }
  assert.equal(generate.mock.callCount(), 2);
});

test('quitting a resumed turn saves its document grants before Claude or Codex finishes', async t => {
  for (const engine of ['claude', 'codex'] as const) {
    let release!: () => void;
    const wait = () => new Promise<void>(resolve => { release = resolve; });
    const { state, chat, bot, actions, quit } = setup(t, {
      claude: wait, codex: async () => { await wait(); return 'resumed'; },
    });
    if (engine === 'codex') {
      state.settings.chatgpt = true;
      bot.model = 'openai:test';
      await actions.refreshChatgpt();
    }
    chat.sessions[bot.id] = { id: 'resumed', cursor: 0, knowledgeIds: [], engine };
    bot.knowledge = [{ id: 'old', name: 'Private.md', text: 'before removal', bytes: 14 }];
    actions.send(chat.id, 'look');
    await setImmediate();
    const saved = quit();
    release();
    await setImmediate();
    assert.deepEqual(saved.convs[0].sessions[bot.id].knowledgeIds, ['old'], engine);
  }
});

test('a final API estimate after Stop counts once without restoring messages or successful cards', async t => {
  const ctx = setup(t, { claude: turn => {
    if (ctx.calls.length === 1) {
      use(turn, 'late', 'mcp__octocrew__ask_user');
      ctx.actions.stop(ctx.chat.id);
      result(turn, 'late', 'ignored');
      turn.onMessage({ ...costResult(99), isReplay: true } as SDKMessage);
      turn.onMessage(costResult(10));
    } else turn.onMessage(costResult(11));
  } });
  withApi(ctx);
  const { actions, state, chat, bot } = ctx;
  chat.sessions[bot.id] = { id: 'paid', cursor: 0, claudeCostUsd: 8 };
  const now = new Date();
  const key = now.getFullYear() + '-' + String(now.getMonth() + 1).padStart(2, '0');
  state.apiSpend[key] = 8;
  await actions.updateSettings({ monthlyLimitUsd: 10 });
  actions.send(chat.id, 'start');
  await setImmediate();
  assert.equal(state.apiSpend[key], 10);
  assert.equal(state.audit[0].outcome, 'interrupted');
  assert.ok(!chat.messages.some(m => m.card || m.content.includes('ignored')));
  assert.throws(() => actions.send(chat.id, 'blocked'), /한도/);
  await actions.updateSettings({ monthlyLimitUsd: 15 });
  actions.send(chat.id, 'resume');
  await setImmediate();
  assert.equal(state.apiSpend[key], 11);
  assert.equal(state.usage.costUsd, 3);
});

test('a send arriving after a new run, lost skill or closed thread preserves the unsent draft', async t => {
  const { actions, state, chat, bot, calls } = setup(t);
  const id = actions.saveSkill({ name: 'review it', description: '', body: 'review' });
  actions.send(chat.id, 'running');
  assert.throws(() => actions.send(chat.id, 'too late'), /답하는 중/);
  await setImmediate();
  bot.skillIds = [];
  assert.ok(state.skills.some(s => s.id === id));
  assert.throws(() => actions.send(chat.id, 'no access', [], id), /스킬/);
  assert.throws(() => actions.send(chat.id, 'orphan', [], null, { threadOf: 'removed' }), /스레드/);
  assert.deepEqual(chat.messages.filter(m => m.role === 'user').map(m => m.content), ['running']);
  assert.equal(calls.length, 1);
});

test('overlapping voice transcriptions read only their own recording and remove it even on failure', async t => {
  const recordings: string[] = [];
  const { actions } = setup(t, { execFile: (cmd, args, _opts, done) => {
    if (cmd === 'swiftc') return done(null, '', '');
    assert.equal(path.basename(cmd), 'stt');
    recordings.push(args[0]);
    const text = fs.readFileSync(args[0], 'utf8');
    if (text === 'failed') return done(new Error('unsupported'), '', '');
    done(null, text, '');
  } });
  const transcribe = (s: string) => actions.transcribe('data:audio/wav;base64,' + Buffer.from(s).toString('base64'));
  assert.deepEqual(await Promise.all([transcribe('first'), transcribe('next')]), ['first', 'next']);
  await assert.rejects(transcribe('failed'), /unsupported/);
  assert.equal(new Set(recordings).size, 3);
  for (const wav of recordings) assert.equal(fs.existsSync(wav), false);
});

test('voice chat returns the saved message id even for an instant turn', async (t) => {
  const { actions, chat } = setup(t);
  const id = actions.send(chat.id, 'spoken', [], null, { voiceChat: true });
  await setImmediate();
  assert.equal(id, chat.messages.find(m => m.voiceChat)?.id);
});

test('updateSettings accepts auto/ko/en languages and ignores invalid values (#19)', async (t) => {
  const { actions, state } = setup(t);
  await actions.updateSettings({ language: 'en' });
  assert.equal(state.settings.language, 'en');
  await actions.updateSettings({ language: 'fr' as unknown as 'en' });
  assert.equal(state.settings.language, 'en');
  await actions.updateSettings({ language: 'ko' });
  assert.equal(state.settings.language, 'ko');
  await actions.updateSettings({ language: 'auto' });
  assert.equal(state.settings.language, 'auto');
});
