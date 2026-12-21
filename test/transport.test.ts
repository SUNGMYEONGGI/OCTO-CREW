import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { deniedByApp, openHttpTurn, type AppTools, type ToolCtx } from '../src/main/tools';

test('Codex shares a listener but only runs approved calls for an active bearer token', async (t) => {
  const calls: string[] = [];
  const open = async (name: string, reason: string | null) => {
    const ctx = { setStatus: () => calls.push(name) } as unknown as ToolCtx;
    const turn = await openHttpTurn({ ...ctx, review: async () => reason });
    t.after(turn.close);
    return turn;
  };
  const first = await open('first', 'blocked');
  const second = await open('second', null);
  assert.equal(first.url, second.url);
  assert.notEqual(first.token, second.token);
  assert.equal(new URL(first.url).hostname, '127.0.0.1');
  const invoke = async ({ url, token }: AppTools) => {
    const client = new Client({ name: 'offline', version: '1' });
    try {
      await client.connect(new StreamableHTTPClientTransport(new URL(url), { requestInit: { headers: { Connection: 'close', Authorization: 'Bearer ' + token } } }));
      return await client.callTool({ name: 'set_status', arguments: { subject: 'test', verb: 'test' } });
    } finally {
      await client.close();
    }
  };
  const refusal = await invoke(first);
  assert.equal(refusal.isError, true);
  assert.equal(refusal._meta?.['octocrew/approval'], 'deny');
  const item = { type: 'mcp_tool_call', server: 'octocrew', tool: 'set_status', id: '1', arguments: {}, status: 'failed' } as const;
  assert.ok(deniedByApp({ ...item, result: { content: [], structured_content: null, _meta: refusal._meta } }));
  const message = (refusal.content as { text: string }[])[0].text;
  assert.ok(deniedByApp({ ...item, error: { message } }));
  assert.ok(!deniedByApp({ ...item, error: { message: 'connection lost' } }));
  assert.ok(!deniedByApp({ ...item, server: 'another', error: { message } }));
  assert.deepEqual(calls, []);
  first.close();
  for (const authorization of ['Bearer ' + first.token, second.token, 'Bearer unknown']) {
    const response = await fetch(first.url, { method: 'POST', headers: { authorization, connection: 'close' } });
    assert.equal(response.status, 401);
  }
  await invoke(second);
  assert.deepEqual(calls, ['second']);
});

test('Codex can only read the active Bot’s granted documents', async t => {
  const { defaultState } = await import('../src/main/store');
  const state = defaultState();
  const bot = state.bots[0];
  bot.knowledge = [{ id: 'one', name: 'file.md', bytes: 5, text: 'hello' }];
  const ctx = { state, bot, knowledgeIds: ['one'] } as ToolCtx;
  const turn = await openHttpTurn({ ...ctx, review: async () => null });
  t.after(turn.close);
  const client = new Client({ name: 'knowledge', version: '1' });
  t.after(() => client.close());
  await client.connect(new StreamableHTTPClientTransport(new URL(turn.url), { requestInit: { headers: { Connection: 'close', Authorization: 'Bearer ' + turn.token } } }));
  const read = () => client.callTool({ name: 'read_knowledge', arguments: { name: 'file.md' } });
  assert.match(JSON.stringify((await read()).content), /hello/);
  bot.knowledge[0].id = 'new';
  assert.equal((await read()).isError, true);
  state.bots = [];
  bot.knowledge[0].id = 'one';
  assert.equal((await read()).isError, true);
});
