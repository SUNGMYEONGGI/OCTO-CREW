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

function setup(t: TestContext) {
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
    './agent': { ...local('./agent'), runTurn: async (o: TurnOptions) => { calls.push(o); }, summarize: assert.fail },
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
