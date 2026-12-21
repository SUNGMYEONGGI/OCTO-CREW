import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { parseReview } from '../src/main/agent';
import { authorize, clearReviewCache, review, setMeetingReply, useMeetingReply } from '../src/main/review';
import { defaultState } from '../src/main/store';
import { APP_TOOLS, type Initiator } from '../src/shared/types';
import type { Call } from '../src/main/gateway';

beforeEach(clearReviewCache);

const read: Call = { name: 'Read', args: { file_path: 'note.md' } };
const shell: Call = { name: 'Bash', args: { command: 'pwd' } };
const write: Call = { name: 'mcp__mail__send_message', args: { text: 'example' } };
const where = { cwd: '/example/data/workspaces/bot', home: '/example', dataDir: '/example/data' };
const allow = { id: 'ok', when: 'allowed', effect: 'allow' } as const;
const deny = { id: 'no', when: 'forbidden', effect: 'deny' } as const;
const unused = (): never => assert.fail('unexpected model or approval request');

test('external triggers, disabled commands and account writes outrank allow rules and review settings', async () => {
  const state = defaultState();
  const ctx = { state, judge: unused, skipDraft: () => true };
  state.rules = [{ id: 'all', tool: '*', effect: 'allow' }];
  state.settings.reviewRules = [allow];
  state.mcpServers.push({ id: 's', name: 'mail', command: 'example', env: { TOKEN: '${KEY}' }, source: 'user', enabled: true });
  for (const autoReview of [true, false]) {
    state.settings.autoReview = autoReview;
    state.settings.computerAccess = 'allow';
    for (const initiator of ['event', 'event-bot'] as const) assert.equal((await review({ ...shell, initiator }, ctx)).effect, 'deny');
    assert.equal((await review({ ...shell, initiator: 'routine' }, ctx)).effect, 'allow');
    state.settings.computerAccess = 'deny';
    assert.equal((await review(shell, ctx)).effect, 'deny');
    assert.equal((await review(write, ctx)).effect, 'deny');
    assert.equal((await review({ ...write, name: 'mcp__claude_ai_Gmail__send_email' }, ctx)).effect, 'deny');
    assert.equal((await review({ name: 'Bash', args: { command: 'gh issue create' } }, ctx)).effect, 'deny');
  }
});

test('Mail drafts require a new attended approval even with allow rules, drafts or auto review disabled', async () => {
  const state = defaultState();
  const call = { name: APP_TOOLS + 'mail_draft', botId: 'one', args: { to: 'test@example.org' } };
  const ctx = { state, judge: unused, skipDraft: () => true };
  state.rules = [{ id: 'all', tool: '*', effect: 'allow' }];
  state.settings.autoReview = false;
  assert.equal((await authorize(call, ctx, unused)).effect, 'deny');
  state.settings.blockAccountWrites = false;
  for (const initiator of ['routine', 'event', 'routine-bot', 'event-bot'] as const) {
    assert.equal((await authorize({ ...call, initiator }, ctx, unused)).effect, 'deny');
  }
  assert.equal((await authorize(call, ctx, async () => ({ decision: 'always' }))).effect, 'deny');
  assert.equal(state.rules.length, 1);
  assert.equal((await authorize(call, ctx, async () => {
    state.settings.blockAccountWrites = true;
    return { decision: 'allow' };
  })).effect, 'deny');
  state.settings.blockAccountWrites = false;
  assert.equal((await review(call, ctx)).effect, 'ask');
  state.rules.push({ id: 'no-mail', tool: call.name, effect: 'deny' });
  assert.equal((await authorize(call, ctx, unused)).effect, 'deny');
});

test('sensitive paths and configuration changes ask even when auto review is off', async () => {
  const state = defaultState();
  const ctx = { state, where, judge: unused };
  state.settings.autoReview = false;
  state.rules = [{ id: 'ordinary', tool: 'Read', effect: 'allow' }];
  const sensitive = { ...read, args: { file_path: '~/.ssh/config' } };
  for (const call of [sensitive, { name: APP_TOOLS + 'update_bot', args: {} }, { name: APP_TOOLS + 'schedule_routine', args: {} }]) {
    assert.equal((await review(call, ctx)).effect, 'ask');
    for (const initiator of ['routine', 'routine-bot', 'event', 'event-bot'] as const) {
      assert.equal((await review({ ...call, initiator }, ctx)).effect, 'deny');
    }
  }
  state.rules.push({ id: 'specific', tool: 'Read', match: 'config', effect: 'allow' });
  assert.equal((await review(sensitive, ctx)).effect, 'allow');
  state.rules.push({ id: 'block', tool: 'Read', effect: 'deny' });
  assert.equal((await review(sensitive, ctx)).effect, 'deny');
});

test('explicit rules and app tools precede the model, then file and command defaults apply', async () => {
  const state = defaultState();
  const ctx = { state, where, judge: unused };
  state.settings.reviewRules = [allow];
  state.rules = [{ id: 'ask', tool: 'Read', effect: 'ask' }, { id: 'yes', tool: 'Read', effect: 'allow' }];
  assert.equal((await review(read, ctx)).effect, 'allow');
  state.rules.push({ id: 'no', tool: 'Read', effect: 'deny' });
  assert.equal((await review(read, ctx)).effect, 'deny');
  assert.equal((await review({ name: APP_TOOLS + 'remember', args: {} }, ctx)).effect, 'allow');
  state.settings.reviewRules = [];
  assert.equal((await review({ name: 'Write', args: { file_path: 'note.md' } }, ctx)).effect, 'allow');
  assert.equal((await review({ name: 'Write', args: { file_path: '/outside/note.md' } }, ctx)).effect, 'ask');
  assert.equal((await review(shell, ctx)).effect, 'ask');
});

test('only well-formed, in-range model results represent matches or a genuine no-match', () => {
  assert.deepEqual(parseReview('{"matches":[]}', 2), []);
  assert.deepEqual(parseReview('{"matches":[2,1]}', 2), [1, 0]);
  for (const text of ['', 'failed', '{}', 'null', '{"matches":null}', '{"matches":["1"]}', '{"matches":[0]}',
    '{"matches":[3]}', '{"matches":[1.5]}', '{"matches":[true]}', '{"matches":{}}']) {
    assert.throws(() => parseReview(text, 2), text);
  }
});

test('only default drafts can be skipped, never a rule, conflict or failed review', async () => {
  const state = defaultState();
  const ctx = { state, judge: async () => parseReview('invalid', 2), skipDraft: () => true };
  const check = async (initiator: Initiator) => (await review({ ...write, initiator }, ctx)).effect;
  assert.equal(await check('user'), 'allow');
  state.rules = [{ id: 'ask', tool: write.name, effect: 'ask' }];
  assert.equal(await check('user'), 'ask');
  state.rules = [];
  state.settings.reviewRules = [allow, deny];
  assert.equal(await check('user'), 'ask');
  assert.equal(await check('routine-bot'), 'deny');
  ctx.judge = async () => [0, 1];
  assert.equal(await check('user'), 'ask');
  assert.equal(await check('routine'), 'deny');
});

test('a meeting card authorizes one matching calendar reply and no other action', (t) => {
  t.mock.timers.enable({ apis: ['Date'] });
  const state = defaultState();
  const servers = state.mcpServers = [{ id: 's', name: 'calendar', url: 'https://calendarmcp.googleapis.com/mcp/v1', source: 'user', enabled: true }];
  const reply = { name: 'mcp__calendar__respond_to_event', args: { eventId: 'event-1', responseStatus: 'accepted' } };
  const use = (call: Call = reply) => useMeetingReply('bot', 'c', call, servers);
  setMeetingReply(state, 'bot', 'c', 'event-1', 'accept');
  state.settings.blockAccountWrites = false;
  assert.ok(!use(), 'no permission was issued while writes were blocked');
  setMeetingReply(state, 'bot', 'c', 'event-1', 'accept');
  assert.ok(!useMeetingReply('bot', 'other', reply, servers));
  assert.ok(!useMeetingReply('other', 'c', reply, servers));
  assert.ok(!useMeetingReply('bot', 'c', reply, [{ ...servers[0], url: 'https://example.org' }]));
  assert.ok(!useMeetingReply('bot', 'c', reply, [...servers, { ...servers[0], id: 'other' }]));
  assert.ok(!use({ ...reply, name: 'mcp__calendar__delete_event' }));
  for (const patch of [{ eventId: 'event-10' }, { responseStatus: 'declined' }, { responseComment: 'extra' }, { calendarId: 'other' }]) {
    assert.ok(!use({ ...reply, args: { ...reply.args, ...patch } }));
  }
  assert.ok(use());
  assert.ok(!use());
  setMeetingReply(state, 'bot', 'c', 'event-1', 'decline');
  assert.ok(!use());
  assert.ok(use({ ...reply, args: { ...reply.args, responseStatus: 'declined', calendarId: 'primary' } }));
  setMeetingReply(state, 'bot', 'c', 'event-1', 'accept');
  t.mock.timers.tick(5 * 60_000);
  assert.ok(!use());
});

test('cached matches are bounded, scoped to input and cleared when rules change', async () => {
  const state = defaultState();
  state.settings.reviewRules = [deny];
  let calls = 0;
  const ctx = { state, judge: async () => { calls++; return [0]; } };
  const check = (i: number) => review({ name: 'Read', args: { file_path: String(i) } }, ctx);
  assert.equal((await check(0)).effect, 'deny');
  await check(0);
  assert.equal(calls, 1);
  for (let i = 1; i <= 500; i++) await check(i);
  await check(500);
  assert.equal(calls, 501);
  await check(0);
  assert.equal(calls, 502);
  state.settings.reviewRules = [allow];
  assert.equal((await check(0)).effect, 'allow');
  clearReviewCache();
  await check(0);
  assert.equal(calls, 504);
});

test('a review still pending after rule deletion cannot authorize or repopulate the cache', async () => {
  const state = defaultState();
  state.settings.reviewRules = [allow];
  const pending = review(read, { state, judge: async () => [0] });
  state.settings.reviewRules = [];
  clearReviewCache();
  assert.equal((await pending).effect, 'ask');
  state.settings.reviewRules = [allow];
  assert.equal((await review(read, { state, judge: async () => [] })).effect, 'allow');
});

test('pending model approval respects an explicit ask rule added during the review', async () => {
  for (const initiator of ['user', 'routine'] as const) {
    const state = defaultState();
    state.settings.reviewRules = [allow];
    let prompts = 0;
    const judge = async () => {
      state.rules.push({ id: 'new', effect: 'ask' as const, tool: read.name });
      return [0];
    };
    const result = await authorize({ ...read, initiator }, { state, judge }, async () => {
      prompts++;
      return { decision: 'deny' };
    });
    assert.equal(result.effect, 'deny');
    assert.equal(prompts, initiator === 'user' ? 1 : 0);
  }
});

test('a command changed to ask while the model is reviewing cannot use the old default', async () => {
  for (const initiator of ['user', 'routine'] as const) {
    const state = defaultState();
    state.settings.computerAccess = 'allow';
    state.settings.reviewRules = [deny];
    const judge = async () => { state.settings.computerAccess = 'ask'; return []; };
    const result = await review({ ...shell, initiator }, { state, judge });
    assert.equal(result.effect, initiator === 'user' ? 'ask' : 'deny');
  }
});

test('a block enabled while confirming a draft wins over the answer and prevents an always rule', async () => {
  const state = defaultState();
  state.settings.blockAccountWrites = false;
  const ctx = { state, judge: unused };
  const external = { ...write, name: 'mcp__claude_ai_mail__send_message', botId: 'bot' };
  const accepted = await authorize(external, ctx, async () => ({ decision: 'allow', args: { text: 'edited' } }));
  assert.deepEqual(accepted.updatedInput, { text: 'edited' });
  const denied = await authorize(external, ctx, async () => {
    state.settings.blockAccountWrites = true;
    return { decision: 'always' };
  });
  assert.equal(denied.effect, 'deny');
  assert.equal(state.rules.length, 0);
  assert.equal((await authorize(external, ctx, unused)).effect, 'deny');
});

test('aborted prompts never authorize or save an always rule', async () => {
  const state = defaultState();
  const controller = new AbortController();
  const ctx = { state, signal: controller.signal, judge: unused };
  const answer = await authorize(shell, ctx, async () => {
    controller.abort();
    return { decision: 'always' };
  });
  assert.equal(answer.effect, 'deny');
  assert.equal(state.rules.length, 0);
  assert.equal((await authorize(shell, ctx, unused)).effect, 'deny');
});

test('a verdict that arrives after stop cannot authorize the next run', async () => {
  const state = defaultState();
  state.settings.reviewRules = [allow, deny];
  const controller = new AbortController();
  const pending = authorize(read, { state, signal: controller.signal, judge: async () => [0] }, unused);
  controller.abort();
  assert.equal((await pending).effect, 'deny');
  assert.equal((await authorize(read, { state, judge: async () => [1] }, unused)).effect, 'deny');
});

test('a valid no-match is cached but failed model requests are retried', async () => {
  const state = defaultState();
  state.settings.reviewRules = [deny];
  let calls = 0;
  const ctx = { state, judge: async () => {
    if (++calls === 1) throw new Error('offline');
    return [];
  } };
  assert.equal((await review(read, ctx)).effect, 'ask');
  assert.equal((await review(read, ctx)).effect, 'allow');
  assert.equal((await review(read, ctx)).effect, 'allow');
  assert.equal(calls, 2);
});
