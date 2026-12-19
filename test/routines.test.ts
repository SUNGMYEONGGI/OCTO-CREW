import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { defaultState } from '../src/main/store';
import { buildServer, type ToolCtx } from '../src/main/tools';
import { describe, isDue, nextRun, validateSchedule, type ScheduleInput } from '../src/main/routines';
import type { Routine } from '../src/shared/types';

const at = (month: number, day: number, hour = 0, minute = 0, year = 2026) => new Date(year, month - 1, day, hour, minute).getTime();
const make = (input: ScheduleInput, createdAt: number): Routine => ({
  id: 'time', botId: 'bot', convId: 'room', enabled: true, prompt: 'check', failures: 0, lastRun: 0, createdAt, schedule: validateSchedule(input),
});

test('weekdays and selected local weekdays skip the current slot and keep a stable order', () => {
  const friday = at(1, 2, 9);
  const weekday = make({ weekdays: '09:00' }, friday);
  assert.equal(nextRun(weekday), at(1, 5, 9));
  assert.equal(describe(weekday.schedule), '평일 09:00');
  const week = make({ weekly: { days: [5, 0, 5], time: '16:30' } }, friday);
  assert.equal(nextRun(week), at(1, 2, 16, 30));
  assert.equal(describe(week.schedule), '매주 일·금 16:30');
  week.lastRun = nextRun(week);
  assert.equal(nextRun(week), at(1, 4, 16, 30));
  assert.equal(isDue(week, nextRun(week) - 1), false);
  assert.equal(isDue(week, nextRun(week)), true);
  week.enabled = false;
  assert.equal(isDue(week, nextRun(week)), false);
});

test('monthly dates do not roll into the wrong month and custom schedules handle leap years', () => {
  const month = make({ monthly: { day: 31, time: '08:30' } }, at(1, 31, 9));
  assert.equal(nextRun(month), at(3, 31, 8, 30));
  assert.equal(describe(month.schedule), '매월 31일 08:30');
  assert.equal(nextRun(make({ cron: '0 9 29 2 *' }, at(2, 29, 9, 0, 2096))), at(2, 29, 9, 0, 2104));
  assert.equal(nextRun(make({ cron: '*/15 9-11,14 * * 1-5' }, at(1, 2, 11, 45))), at(1, 2, 14));
  assert.equal(nextRun(make({ cron: '0,55 9 * * *' }, at(1, 2, 9))), at(1, 2, 9, 55));
});

test('reject ambiguous, impossible or too frequent schedules including gaps across midnight', () => {
  for (const bad of [
    {}, { weekly: { days: [], time: '10:00' } }, { weekly: { days: [7], time: '10:00' } },
    { weekdays: '24:00' }, { monthly: { day: 0, time: '10:00' } }, { monthly: { day: 32, time: '10:00' } },
    { every_minutes: 30, webhook: true }, { weekdays: '12:00', daily_time: '09:00' },
    { github_repo: 'org/repo', watch_path: '.' }, { every_minutes: Number.MAX_VALUE },
  ]) assert.throws(() => validateSchedule(bad), JSON.stringify(bad));
  for (const cron of ['', '* * * * *', '*/14 * * * *', '*/16 * * * *', '0,55 0,23 * * *', '0 9 * *',
    '0 24 * * *', '0 10 * 13 *', '0 9 31 4 *', '0 9 1 * 1', '*/0 9 * * *', '0 9 * * 5-1',
    '0 9 * * 1,,3', '1 9 * * 9', '0 9 * * MON', '0 9 * * *'.padEnd(4096)]) {
    assert.throws(() => validateSchedule({ cron }), cron);
  }
});

test('DST skips missing wall times and fires only once during the repeated hour', () => {
  const original = process.env.TZ;
  process.env.TZ = 'America/New_York';
  try {
    for (const input of [{ daily_time: '02:30' }, { cron: '30 2 * * *' }]) {
      assert.equal(nextRun(make(input, at(3, 8))), at(3, 9, 2, 30));
    }
    const spring = make({ cron: '0,55 1,3 * * *' }, at(3, 8));
    spring.lastRun = at(3, 8, 1, 55);
    assert.equal(nextRun(spring), at(3, 8, 3, 55));
    for (const input of [{ daily_time: '01:30' }, { cron: '30 1 * * *' }]) {
      const r = make(input, at(11, 1));
      r.lastRun = nextRun(r);
      assert.equal(r.lastRun, Date.parse('2026-11-01T01:30:00-04:00'));
      assert.equal(nextRun(r), at(11, 2, 1, 30));
    }
  } finally {
    if (original === undefined) delete process.env.TZ;
    else process.env.TZ = original;
  }
});

test('schedule_routine sends each schedule through the real MCP schema and reports the next run', async t => {
  const state = defaultState();
  const seen: ScheduleInput[] = [];
  const { instance } = buildServer(await import('@anthropic-ai/claude-agent-sdk'), {
    state,
    createRoutine: async ({ prompt, ...input }) => {
      const r = make(input, Date.now());
      seen.push(input);
      return { ...r, prompt };
    },
  } as ToolCtx);
  const client = new Client({ name: 'test', version: '1' });
  const [local, remote] = InMemoryTransport.createLinkedPair();
  await instance.connect(remote);
  await client.connect(local);
  t.after(() => client.close());
  const schedule = (args: ScheduleInput) => client.callTool({ name: 'schedule_routine', arguments: { prompt: 'report', ...args } });
  const inputs = [{ weekdays: '10:00' }, { weekly: { days: [5], time: '12:00' } }, { monthly: { day: 3, time: '15:30' } }, { cron: '0 12 * * *' }];
  for (const input of inputs) {
    const result = await schedule(input);
    assert.ok(!result.isError);
    assert.match(JSON.stringify(result.content), /다음 실행/);
  }
  assert.ok((await schedule({ cron: '* * * * *' })).isError);
  assert.deepEqual(seen, inputs);
  state.routinePause = { id: 'pause', notified: true };
  const paused = await schedule(inputs[0]);
  assert.match(JSON.stringify(paused.content), /다시 시작/);
  assert.doesNotMatch(JSON.stringify(paused.content), /다음 실행/);
});
