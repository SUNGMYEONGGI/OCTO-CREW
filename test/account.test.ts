import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as gateway from '../src/main/gateway';
import * as mcp from '../src/main/mcp';
import { commandPermissions, revokeNetwork } from '../src/main/imagegen';
import { defaultState } from '../src/main/store';
import { authorize } from '../src/main/review';
import type { McpServer } from '../src/shared/types';

test('account protection covers Git remote writes with global options and wrappers', () => {
  for (const command of ['git push', '/usr/bin/git -C "my repo" push --tags', 'git -c color.ui=false push origin main',
    'git --git-dir=.git --work-tree=. push', 'git send-pack origin', 'git send-email patch', 'git lfs push origin main',
    'git-lfs push origin main', 'env LANG=C git push', 'sh -lc "git push"', 'git status && git push', 'git -Crepo push']) {
    assert.equal(gateway.accountWriteCommand(command), true, command);
  }
  for (const command of ['git status', 'git remote -v', 'git -C repo log', 'git log --grep push', 'git branch push', 'echo "git push"']) {
    assert.equal(gateway.accountWriteCommand(command), false, command);
  }
});

test('Codex shell networking requires both permissions and a trusted initiator', () => {
  const { settings } = defaultState();
  const controller = new AbortController();
  for (const computerAccess of ['allow', 'ask', 'deny'] as const) {
    for (const blockAccountWrites of [true, false]) {
      for (const initiator of ['event', 'event-bot', 'user', 'routine', 'bot', 'routine-bot'] as const) {
        const { sandbox, network } = commandPermissions({ ...settings, computerAccess, blockAccountWrites }, initiator, controller.signal);
        const outside = initiator.startsWith('event');
        assert.equal(network, !outside && computerAccess === 'allow' && !blockAccountWrites);
        assert.equal(sandbox, outside || computerAccess === 'deny' ? 'read-only' : 'workspace-write');
      }
    }
  }
});

test('revoking network access stops only connected turns, including their pending approvals', () => {
  const { settings } = defaultState();
  const controller = new AbortController();
  settings.computerAccess = 'allow';
  settings.blockAccountWrites = false;
  const allowed = () => commandPermissions(settings, 'user', controller.signal);
  const a = allowed(), b = allowed(), offline = commandPermissions(settings, 'event', controller.signal);
  revokeNetwork();
  assert.ok(a.signal.aborted && b.signal.aborted);
  assert.equal(offline.signal.aborted, false);
  const next = allowed();
  assert.equal(next.signal.aborted, false);
  controller.abort();
  assert.ok(next.signal.aborted);
});

test('read-only hints never override explicit writes or a claude.ai tool name', () => {
  assert.equal(gateway.accountWrite('mcp__mail__get_messages', ['mail'], false), true);
  assert.equal(gateway.accountWrite('mcp__mail__summarize_messages', ['mail'], true), false);
  assert.equal(gateway.accountWrite('mcp__mail__send_message', ['mail'], true), true);
  assert.equal(gateway.accountWrite('mcp__claude_ai_mail__unknown', [], true), true);
  assert.equal(gateway.accountWrite('mcp__mail__getOrCreate', ['mail']), true);
});

test('only a user-configured known HTTPS provider can label an ambiguous tool read-only', () => {
  const server: McpServer = { id: 's', enabled: true, name: 'mail', source: 'user', url: 'https://mcp.slack.com/mcp' };
  assert.equal(mcp.trustedHints(server), true);
  assert.equal(mcp.trustedHints({ ...server, source: 'plugin' }), false);
  assert.equal(mcp.trustedHints({ ...server, url: 'http://mcp.slack.com/mcp' }), false);
  assert.equal(mcp.trustedHints({ ...server, url: 'https://example.org/mcp' }), false);
  assert.equal(mcp.trustedHints({ ...server, name: 'claude_ai_slack' }), false);
});

test('a real probe keeps writes private to the gate and cannot lend an allow to a different server', async (t) => {
  const script = `
    const { McpServer } = require('@modelcontextprotocol/sdk/server/mcp.js');
    const { StdioServerTransport } = require('@modelcontextprotocol/sdk/server/stdio.js');
    const server = new McpServer({name:'fixture', version:'1'});
    for (const [name, annotations] of Object.entries({
      get_messages:{readOnlyHint:false}, list_users:{destructiveHint:true, readOnlyHint:true}, unknown:{readOnlyHint:true}, lookup:{}
    })) server.registerTool(name, {annotations}, async () => ({content:[]}));
    server.connect(new StdioServerTransport());
  `;
  const state = defaultState();
  const server: McpServer = { id: 'mail1', name: 'mail', source: 'user', command: process.execPath, args: ['-e', script], env: { TEST: 'demo' }, enabled: true };
  state.mcpServers = [server];
  const sync = () => mcp.sync(state.mcpServers, {}, {}, () => {});
  t.after(() => mcp.sync([], {}, {}, () => {}));
  await sync();
  const status = mcp.status()[server.id];
  assert.equal(status.status, 'connected', status.error);
  assert.deepEqual(Object.keys(status).sort(), ['error', 'status', 'tools']);
  assert.ok(status.tools.includes('get_messages'));
  const never = (): never => assert.fail('should not prompt');
  const gate = async (name: string) => (await authorize({ name: 'mcp__mail__' + name, args: {} }, { state, judge: never }, never)).effect;
  assert.equal(await gate('get_messages'), 'deny');
  assert.equal(await gate('list_users'), 'deny');
  assert.equal(await gate('unknown'), 'deny');
  assert.equal(await gate('lookup'), 'allow');
  const servers = structuredClone(state.mcpServers);
  const turnKeys = mcp.turnKeys(servers, {}, {});
  const previousTurn = async (tool: string) => (await authorize({ name: 'mcp__mail__' + tool, args: {} },
    { state, servers, turnKeys, judge: never }, never)).effect;
  assert.equal(await previousTurn('lookup'), 'allow');
  await mcp.sync(servers, {}, { [server.id]: 'new-account' }, () => {});
  assert.equal(await previousTurn('lookup'), 'deny');
  assert.equal(await gate('lookup'), 'allow');
  state.mcpServers.push({ ...server, id: 'mail2' });
  assert.equal(await gate('get_messages'), 'deny');
  state.mcpServers = [];
  await sync();
  assert.equal(mcp.status()[server.id], undefined);
  assert.equal(await previousTurn('get_messages'), 'deny');
  state.mcpServers = [{ ...server, args: ['-e', script.replace('readOnlyHint:false', 'readOnlyHint:true')] }];
  await sync();
  assert.equal(await gate('get_messages'), 'allow');
  assert.equal(await previousTurn('get_messages'), 'deny');
});

test('ambiguous server names cannot be mounted as app tools or shadow other servers', () => {
  const server: McpServer = { id: '1', name: 'octocrew__other', enabled: true, source: 'user', url: 'https://example.org' };
  for (const name of ['octocrew', 'octocrew__other', 'mail__secondary', '__proto__', 'mail_', 'mail ']) {
    assert.throws(() => mcp.toSdkConfig([{ ...server, name }], ['1'], {}), name);
  }
  assert.throws(() => mcp.toSdkConfig([{ ...server, name: 'my app' }, { ...server, id: '2', name: 'my_app' }], ['1', '2'], {}));
});

test('legacy name conflicts are visible on the affected servers and leave other tools usable', async (t) => {
  const servers = ['my app', 'my_app', 'bad_', '메일'].map((name, i) =>
    ({ id: String(i), name, source: 'user', enabled: true, url: 'https://example.org', oauth: {} }));
  t.after(() => mcp.sync([], {}, {}, () => {}));
  await mcp.sync(servers, {}, {}, () => {});
  const status = mcp.status();
  for (const id of ['0', '1', '2']) {
    assert.equal(status[id].status, 'invalid');
    assert.match(status[id].error || '', /MCP 서버 이름/);
  }
  assert.deepEqual(mcp.usableServers(servers), [servers[3]]);
  assert.throws(() => mcp.validateNames([{ name: 'my_app' }], [servers[0]]));
  assert.throws(() => mcp.validateNames([{ name: '메일' }, { name: '메일' }]));
  assert.throws(() => mcp.validateNames([{ name: 'bad_' }]));
  servers[0].enabled = false;
  await mcp.sync(servers, {}, {}, () => {});
  assert.equal(mcp.status()['1'].status, 'auth');
  assert.deepEqual(mcp.usableServers(servers), [servers[1], servers[3]]);
});

test('Korean server names remain distinct, including a Unicode suffix, and keep account protection', async () => {
  const state = defaultState();
  state.mcpServers = ['메일', '일정', 'team메일', 'team'].map((name, i) =>
    ({ id: String(i), name, source: 'user', enabled: true, url: 'https://example.org' }));
  const ids = state.mcpServers.map((s) => s.id);
  const keys = Object.keys(mcp.toSdkConfig(state.mcpServers, ids, {}));
  assert.equal(keys.length, 4);
  const never = (): never => assert.fail('should not prompt');
  for (const key of keys) {
    const call = { name: `mcp__${key}__send_message`, args: {} };
    assert.equal((await authorize(call, { state, judge: never }, never)).effect, 'deny');
  }
  // A literal SDK key and its original display name cannot share a tool namespace.
  state.mcpServers[3].name = keys[0];
  assert.throws(() => mcp.toSdkConfig(state.mcpServers, ids, {}));
});

test('a connected server stays subject to the block until its turn ends', async () => {
  const state = defaultState();
  const server: McpServer = { id: 'mail', name: 'mail', source: 'user', url: 'https://example.org', enabled: true };
  const unused = (): never => assert.fail('expected a hard denial');
  const ctx = { state, servers: [server], judge: unused, skipDraft: () => true };
  const result = await authorize({ name: 'mcp__mail__send_message', args: {} }, ctx, unused);
  assert.equal(result.effect, 'deny');
});
