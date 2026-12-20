import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { previewMemories } from '../src/shared/memory';
import { memoryActions, memoryPrompt } from '../src/main/memory';
import { defaultState, load } from '../src/main/store';
import { buildServer, type ToolCtx } from '../src/main/tools';

test('remember rejects blank, duplicate, oversized and excess facts without evicting existing ones', async (t) => {
  const state = defaultState();
  const bot = state.bots[0];
  const { instance } = buildServer(await import('@anthropic-ai/claude-agent-sdk'), { state, bot } as ToolCtx);
  const client = new Client({ name: 'test', version: '1' });
  const [local, remote] = InMemoryTransport.createLinkedPair();
  await instance.connect(remote);
  await client.connect(local);
  t.after(() => client.close());
  const remember = (text: string) => client.callTool({ name: 'remember', arguments: { text } });
  const text = '한🐙'.repeat(1000);
  assert.equal((await remember('  ')).isError, true);
  assert.equal((await remember(text + '끝')).isError, true);
  assert.ok(!(await remember(' ' + text + ' ')).isError);
  assert.equal((await remember(text)).isError, true);
  assert.deepEqual(bot.memories.map((m) => m.text), [text]);
  for (let i = 1; i < 500; i++) bot.memories.push({ id: String(i), text: String(i), ts: i });
  const before = structuredClone(bot.memories);
  assert.equal((await remember('초과')).isError, true);
  assert.deepEqual(bot.memories, before);
  assert.ok(!(await client.callTool({ name: 'forget', arguments: { id: before[0].id } })).isError);
  assert.deepEqual(bot.memories, before.slice(1));
  assert.ok(!(await remember('다시 추가')).isError);
  assert.equal(bot.memories.length, 500);
});

test('manual edits share the tool limits and never replace a fact on invalid or stale input', () => {
  const bot = defaultState().bots[0];
  const actions = memoryActions(() => bot);
  const id = actions.addMemory(bot.id, '  첫째  ');
  const second = actions.addMemory(bot.id, '둘째');
  assert.notEqual(id, second);
  assert.throws(() => actions.addMemory(bot.id, '첫째'), /이미/);
  assert.throws(() => actions.addMemory(bot.id, '한'.repeat(2001)), /2,000/);
  assert.throws(() => actions.addMemory(bot.id, null as unknown as string), /입력/);
  assert.throws(() => actions.updateMemory(bot.id, id, ' 둘째 '), /이미/);
  assert.throws(() => actions.updateMemory(bot.id, id, '🐙'.repeat(2001)), /2,000/);
  assert.throws(() => actions.updateMemory(bot.id, id, '  '), /입력/);
  assert.throws(() => actions.updateMemory(bot.id, 'missing', '누락'), /찾을/);
  assert.deepEqual(bot.memories.map((m) => m.text), ['첫째', '둘째']);
  const edited = '🐙'.repeat(2000);
  assert.ok(actions.updateMemory(bot.id, id, edited));
  assert.equal(bot.memories[0].text, edited);
});

test('bulk import counts only accepted facts among the first 200 and observes remaining capacity', () => {
  const bot = defaultState().bots[0];
  const actions = memoryActions(() => bot);
  actions.addMemory(bot.id, '이미 있음');
  const inputs = ['이미 있음 ', '가', ' 가 ', '', '넘'.repeat(2001), 42 as unknown as string];
  const batch = Array.from({ length: 200 }, (_, i) => String(i));
  assert.equal(actions.addMemories(bot.id, [...inputs, ...batch]), 195);
  assert.deepEqual(bot.memories.map((m) => m.text), ['이미 있음', '가', ...batch.slice(0, 194)]);
  assert.throws(() => actions.addMemories(bot.id, 'bad' as unknown as string[]), /목록/);
  for (let i = bot.memories.length; i < 499; i++) bot.memories.push({ id: String(i), text: String(i), ts: i });
  assert.equal(actions.addMemories(bot.id, ['가', '나', '다']), 1);
  assert.equal(bot.memories.at(-1)?.text, '나');
  assert.throws(() => actions.addMemory(bot.id, '더'), /500/);
  assert.equal(actions.addMemories(bot.id, ['더']), 0);
  assert.equal(bot.memories.length, 500);
});

test('over-limit legacy saves remain intact, editable downwards and individually removable', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'octo-memory-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'state.json');
  const before = Array.from({ length: 501 }, (_, i) => ({ id: String(i), text: String(i), ts: i }));
  before[0].text = '🐙'.repeat(3000);
  writeFileSync(file, JSON.stringify({ bots: [{ ...defaultState().bots[0], memories: before }] }));
  const bot = load(file).bots[0];
  const actions = memoryActions(() => bot);
  assert.ok([...memoryPrompt(bot.memories)].length <= 12000);
  assert.ok(memoryPrompt([bot.memories[0]]).endsWith('🐙'.repeat(1999) + '…'));
  assert.throws(() => actions.addMemory(bot.id, '신규'), /500/);
  assert.throws(() => actions.updateMemory(bot.id, '0', '한'.repeat(3001)), /2,000/);
  assert.deepEqual(bot.memories, before);
  actions.updateMemory(bot.id, '0', '한'.repeat(2500));
  assert.equal(bot.memories[0].text, '한'.repeat(2500));
  actions.updateMemory(bot.id, '0', '한'.repeat(2000));
  actions.deleteMemory(bot.id, '1');
  assert.equal(bot.memories[0].text, '한'.repeat(2000));
  assert.deepEqual(bot.memories.slice(1), before.slice(2));
});

test('old remember ids can collide, so forgetting or editing one must leave the other intact', () => {
  const bot = defaultState().bots[0];
  bot.memories = [{ id: 'same', text: '남김', ts: 1 }, { id: 'same', text: '수정', ts: 1 }];
  const actions = memoryActions(() => bot);
  assert.throws(() => actions.deleteMemory(bot.id, 'same'), /같은/);
  actions.updateMemory(bot.id, 'same', '바꿈', '수정');
  assert.deepEqual(bot.memories.map((m) => m.text), ['남김', '바꿈']);
  assert.throws(() => actions.deleteMemory(bot.id, 'same', '수정'), /찾을/);
  actions.deleteMemory(bot.id, 'same', '바꿈');
  assert.deepEqual(bot.memories, [{ id: 'same', text: '남김', ts: 1 }]);
});

test('the 12,000-code-point budget includes the separator, heading, ids and bullets', () => {
  const memories = Array.from({ length: 6 }, (_, i) => ({ id: String(i), text: '🐙'.repeat(i ? 2000 : 1945), ts: i }));
  const prompt = memoryPrompt(memories);
  assert.equal([...prompt].length, 12000);
  assert.ok(prompt.startsWith('\n\n기억하고 있는 사실:\n- [5] '));
  assert.ok(prompt.endsWith('[0] ' + '🐙'.repeat(1945)));
  memories[0].text += '끝';
  const limited = memoryPrompt(memories);
  assert.ok([...limited].length <= 12000);
  assert.ok(!limited.includes('[0]'));
  assert.ok(limited.includes('[1]'));
  assert.equal(memoryPrompt([]), '');
});

test('recent edits and later arrivals take precedence without truncating stored legacy text', () => {
  const bot = defaultState().bots[0];
  bot.memories = [
    { id: 'a', text: '수정 전', ts: 1 },
    { id: 'b', text: '한' + '🐙'.repeat(20000), ts: 4 },
    { id: 'c', text: '세 번째', ts: 2 },
    { id: 'd', text: '네 번째', ts: 2 },
  ];
  memoryActions(() => bot).updateMemory(bot.id, 'a', '수정 후');
  const before = structuredClone(bot.memories);
  const prompt = memoryPrompt(bot.memories);
  assert.ok(prompt.startsWith('\n\n기억하고 있는 사실:\n- [a] 수정 후\n- [b] 한'));
  assert.ok(prompt.endsWith('🐙…\n- [d] 네 번째\n- [c] 세 번째'));
  assert.ok([...prompt].length <= 12000);
  assert.deepEqual(bot.memories, before);
});

test('preview handles numbered lists and code points and counts available slots for the selected Bot', () => {
  const bot = defaultState().bots[0];
  bot.memories.push({ id: 'a', text: ' 첫 항목 ', ts: 1 });
  const emoji = '🐙'.repeat(2000);
  const text = ['- 첫 항목', '', '2. 둘째  ', '3) 둘째', '• ' + emoji, '* ' + emoji + '가', ' - '].join('\r\n');
  const { entries, limit } = previewMemories(text, bot);
  assert.deepEqual(entries.map(e => e.text), ['첫 항목', '둘째', '둘째', emoji, emoji + '가']);
  assert.deepEqual(entries.map(e => !!e.reason), [true, false, true, false, true]);
  assert.equal(limit, 200);
  const next = defaultState().bots[0];
  for (let i = 0; i < 499; i++) next.memories.push({ id: String(i), text: String(i), ts: 0 });
  assert.equal(previewMemories(text, next).limit, 1);
  assert.equal(previewMemories(text, next).entries[0].reason, '');
  memoryActions(() => next).addMemories(next.id, ['둘째']);
  assert.equal(previewMemories(text, next).limit, 0);
  assert.equal(previewMemories(text, bot).entries[1].reason, '');
});
