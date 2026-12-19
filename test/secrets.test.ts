import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { accessToken, type OauthRecord } from '../src/main/oauth';
import { SecretStorage } from '../src/main/secrets';

const encode = (text: string) => Buffer.from('test:' + Buffer.from(text).toString('base64'));
const blob = (data: object) => encode(JSON.stringify(data));

function pixelBlob(data: object) {
  const key = crypto.pbkdf2Sync('test-key', 'saltysalt', 1003, 16, 'sha1');
  const cipher = crypto.createCipheriv('aes-128-cbc', key, Buffer.alloc(16, ' '));
  return Buffer.concat([Buffer.from('v10'), cipher.update(JSON.stringify(data)), cipher.final()]);
}

async function fixture(t: TestContext, password = async (_name?: string): Promise<string | null> => null) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'octocrew-secrets-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'secrets.bin');
  const events = { reads: 0, commits: 0 };
  const safe = {
    isAsyncEncryptionAvailable: async () => true,
    encryptStringAsync: async (text: string) => encode(text),
    decryptStringAsync: async (data: Buffer) => {
      events.reads++;
      if (!data.toString().startsWith('test:')) throw new Error('wrong key');
      return { result: Buffer.from(data.toString().slice(5), 'base64').toString(), shouldReEncrypt: false };
    },
  };
  const store = new SecretStorage(file, safe, () => events.commits++, password);
  return { store, file, safe, events };
}

test('repeated reads and writes use the startup snapshot, with owner-only atomic replacement', async (t) => {
  const { store, file, events } = await fixture(t);
  await fs.writeFile(file, blob({ A: 'one' }), { mode: 0o644 });
  await store.load();
  await store.load();
  for (let i = 0; i < 100; i++) assert.equal(store.read().A, 'one');
  await store.update((s) => { s.A = 'two'; });
  assert.equal(store.read().A, 'two');
  assert.deepEqual(events, { reads: 1, commits: 1 });
  assert.deepEqual(await fs.readFile(file), blob({ A: 'two' }));
  assert.equal((await fs.stat(file)).mode & 0o777, 0o600);
});

test('queued OAuth, provider and webhook mutations all survive a quit during encryption', async (t) => {
  const { store, file, safe } = await fixture(t);
  await store.load();
  let release!: () => void;
  const waiting = new Promise<void>((resolve) => { release = resolve; });
  safe.encryptStringAsync = async (text) => { await waiting; return encode(text); };
  const first = store.update((s) => { s.__oauth = { one: { expiresAt: 3 } }; });
  const second = store.update((s) => { s.__provider_local = 'provider'; });
  const third = store.update((s) => { s.__webhooks = { hook: 'token' }; });
  const pending = store.pending;
  assert.ok(pending);
  assert.deepEqual(store.read(), {});
  release();
  await pending;
  const expected = { __oauth: { one: { expiresAt: 3 } }, __provider_local: 'provider', __webhooks: { hook: 'token' } };
  assert.deepEqual(await fs.readFile(file), blob(expected));
  assert.deepEqual(store.read(), expected);
  assert.equal(store.pending, null);
  await Promise.all([first, second, third]);
});

test('failed writes leave nested values intact, redact errors and do not poison the next write', async (t) => {
  const { store, file, safe, events } = await fixture(t);
  const old = { __webhooks: { hook: 'before' } };
  await fs.writeFile(file, blob(old));
  await store.load();
  safe.encryptStringAsync = async (text) => { throw new Error(text); };
  await assert.rejects(store.update((s) => { s.__webhooks!.hook = 'after'; }), (e: Error) => !/before|after/.test(e.message));
  assert.deepEqual(store.read(), old);
  assert.deepEqual(await fs.readFile(file), blob(old));
  assert.equal(events.commits, 0);
  safe.encryptStringAsync = async (text) => encode(text);
  await store.update((s) => { s.NEW = 'saved'; });
  assert.deepEqual(store.read(), { ...old, NEW: 'saved' });
  assert.equal(events.commits, 1);
});

test('an unavailable keychain does not fall back to plaintext', async (t) => {
  const { store, file, safe, events } = await fixture(t);
  await store.load();
  safe.isAsyncEncryptionAvailable = async () => false;
  await assert.rejects(store.update((s) => { s.KEY = 'test'; }));
  await assert.rejects(fs.readFile(file), { code: 'ENOENT' });
  assert.deepEqual(store.read(), {});
  assert.equal(events.commits, 0);
});

test('a temporarily locked keychain keeps the original in place and retries without restarting', async (t) => {
  const { store, file, safe } = await fixture(t);
  const original = blob({ OLD: 'value' });
  await fs.writeFile(file, original);
  const decrypt = safe.decryptStringAsync;
  safe.decryptStringAsync = async () => { throw Object.assign(new Error(), { isTemporarilyUnavailable: true }); };
  await store.load();
  assert.equal(store.legacyStatus, 'failed');
  assert.equal(store.needsLegacyImport, false);
  await assert.rejects(store.update((s) => { s.NEW = 'new'; }));
  assert.deepEqual(await fs.readFile(file), original);
  safe.decryptStringAsync = decrypt;
  assert.equal(await store.importLegacy(), true);
  assert.equal(store.legacyStatus, null);
  assert.deepEqual(store.read(), { OLD: 'value' });
});

test('invalid JSON and non-object data cannot be overwritten or mistaken for an empty store', async (t) => {
  for (const data of ['{', 'null', '[]', '"string"', '{"__oauth":{"bad":null}}', '{"__webhooks":{"hook":123}}']) {
    const { store, file } = await fixture(t);
    await fs.writeFile(file, encode(data));
    await store.load();
    assert.equal(await store.importLegacy(), false);
    await assert.rejects(store.update((s) => { s.NEW = 'new'; }));
    assert.deepEqual(await fs.readFile(file), encode(data));
  }
});

test('two unreadable files never overwrite each other', async (t) => {
  const { store, file } = await fixture(t);
  await fs.writeFile(file, 'v10locked');
  await fs.writeFile(file + '.legacy', 'v10other');
  await store.load();
  assert.equal(await store.importLegacy(), false);
  await assert.rejects(store.update((s) => { s.A = 'x'; }));
  assert.equal(await fs.readFile(file, 'utf8'), 'v10locked');
  assert.equal(await fs.readFile(file + '.legacy', 'utf8'), 'v10other');
});

test('denying PixelBot once keeps keys and OAuth tokens for a single retry and restart (#91)', async (t) => {
  const prompts: string[] = [];
  const { store, file, safe } = await fixture(t, async (name) => {
    prompts.push(name!);
    if (prompts.length === 1) throw new Error('Deny');
    return 'test-key';
  });
  const old = { DEMO: 'value', __provider_test: 'key', __oauth: { demo: { tokens: { access_token: 'test' } } } };
  const data = pixelBlob(old);
  await fs.writeFile(file, data);
  await store.load();
  assert.equal(await store.importLegacy(), false);
  assert.deepEqual(prompts, ['PixelBot']);
  assert.equal(store.legacyStatus, 'failed');
  assert.deepEqual(store.read(), {});
  assert.deepEqual(await fs.readFile(file + '.legacy'), data);
  const retry = store.importLegacy();
  assert.equal(store.importLegacy(), retry);
  assert.equal(await retry, true);
  assert.deepEqual(prompts, ['PixelBot', 'PixelBot']);
  assert.equal(store.legacyStatus, null);
  await assert.rejects(fs.stat(file + '.legacy'), { code: 'ENOENT' });
  const restarted = new SecretStorage(file, safe, () => {}, async () => assert.fail('unexpected prompt'));
  await restarted.load();
  assert.equal(restarted.legacyStatus, null);
  assert.deepEqual(restarted.read(), old);
});

test('legacy recovery does not block new writes and merges the latest keys per account', async (t) => {
  let allow!: (s: string) => void;
  const password = new Promise<string>((resolve) => { allow = resolve; });
  const { store, file } = await fixture(t, async () => password);
  const old = { A: 'old', B: 'carry', __oauth: { one: {}, two: {} }, __clients: { old: { client_id: 'old' } }, __webhooks: { first: 'token' } };
  const legacy = pixelBlob(old);
  await fs.writeFile(file, legacy);
  await store.load();
  assert.equal(store.needsLegacyImport, true);
  const importing = store.importLegacy();
  assert.equal(store.legacyStatus, 'importing');
  await store.update((s) => {
    s.A = 'new';
    s.__oauth = { one: { expiresAt: 10 } };
    s.__clients = { new: { client_id: 'new' } };
    s.__webhooks = { second: 'other' };
  });
  assert.deepEqual(await fs.readFile(file + '.legacy'), legacy);
  allow('test-key');
  assert.equal(await importing, true);
  assert.equal(store.legacyStatus, null);
  assert.deepEqual(store.read(), {
    A: 'new', B: 'carry', __oauth: { one: { expiresAt: 10 }, two: {} },
    __clients: { old: { client_id: 'old' }, new: { client_id: 'new' } },
    __webhooks: { first: 'token', second: 'other' },
  });
  await assert.rejects(fs.readFile(file + '.legacy'), { code: 'ENOENT' });
});

test('a failed CharacterBot migration keeps the recovery file until a successful retry', async (t) => {
  const { store, file, safe } = await fixture(t);
  await fs.writeFile(file + '.CharacterBot', blob({ OLD: 'key' }));
  await store.load();
  safe.isAsyncEncryptionAvailable = async () => false;
  assert.equal(await store.importLegacy(), false);
  assert.deepEqual(store.read(), {});
  assert.deepEqual(await fs.readFile(file + '.legacy'), blob({ OLD: 'key' }));
  safe.isAsyncEncryptionAvailable = async () => true;
  assert.equal(await store.importLegacy(), true);
  assert.equal(store.read().OLD, 'key');
  await assert.rejects(fs.readFile(file + '.legacy'), { code: 'ENOENT' });
});

test('legacy import respects deletions and sign-out across a failed retry and restart', async (t) => {
  const { store, file, safe } = await fixture(t);
  const current = { A: 'new', B: 'new', __provider_demo: 'new', __oauth: { one: { expiresAt: 2 } } };
  const old = { A: 'old', B: 'old', C: 'keep', __provider_demo: 'old', __oauth: { one: { expiresAt: 1 }, two: {} } };
  await fs.writeFile(file, blob(current));
  await fs.writeFile(file + '.legacy', blob(old));
  await store.load();
  const remove = () => store.update((s) => {
    delete s.A;
    delete s.B;
    delete s.__provider_demo;
    delete s.__oauth!.one;
  });
  safe.isAsyncEncryptionAvailable = async () => false;
  await assert.rejects(remove());
  assert.deepEqual(store.read(), current);
  safe.isAsyncEncryptionAvailable = async () => true;
  await remove();
  await store.update((s) => { s.B = 'added again'; });
  safe.isAsyncEncryptionAvailable = async () => false;
  assert.equal(await store.importLegacy(), false);
  const reopened = new SecretStorage(file, safe, () => {});
  safe.isAsyncEncryptionAvailable = async () => true;
  await reopened.load();
  assert.equal(await reopened.importLegacy(), true);
  assert.equal(reopened.read().A, undefined);
  assert.equal(reopened.read().__provider_demo, undefined);
  assert.equal(reopened.read().B, 'added again');
  assert.equal(reopened.read().C, 'keep');
  assert.deepEqual(reopened.read().__oauth, { two: {} });
  await reopened.update((s) => { s.D = 'new'; });
  assert.deepEqual(reopened.read(), { B: 'added again', C: 'keep', D: 'new', __oauth: { two: {} } });
});

test('OAuth refresh awaits both client and token writes and retains the refresh token', async (t) => {
  const { store } = await fixture(t);
  await store.load();
  const issuer = 'https://test.invalid/';
  const server = { id: 'server', name: 'test', url: issuer + 'mcp', oauth: {}, enabled: true, source: 'user' };
  t.mock.method(globalThis, 'fetch', async (url: string | URL) => new URL(url).pathname === '/token'
    ? Response.json({ access_token: 'new', token_type: 'Bearer' })
    : new Response(null, { status: 404 }));
  const rec: OauthRecord = { client: { client_id: 'app' }, expiresAt: 1, tokens: {
    access_token: 'old', refresh_token: 'keep', token_type: 'Bearer', issuer,
  } };
  const token = await accessToken(server, rec, store.oauthSaver(server.id, rec), null);
  assert.equal(token, 'new');
  const saved = store.read().__oauth?.server;
  assert.equal(saved?.client?.issuer, issuer);
  assert.equal(saved?.tokens?.access_token, 'new');
  assert.equal(saved?.tokens?.refresh_token, 'keep');
  rec.tokens!.access_token = 'unsaved';
  assert.equal(saved?.tokens?.access_token, 'new');
});

test('webhook rotation survives overlapping syncs and failed writes, and removes deleted hooks', async (t) => {
  const { store, safe, events } = await fixture(t);
  await store.load();
  await store.syncWebhooks(['one', 'two']);
  const before = store.read().__webhooks!;
  assert.ok(before.one && before.two);
  await Promise.all([store.syncWebhooks(['one', 'two'], 'one'), store.syncWebhooks(['one', 'two'])]);
  const after = store.read().__webhooks!;
  assert.notEqual(after.one, before.one);
  assert.equal(after.two, before.two);
  assert.equal(events.commits, 2);
  safe.isAsyncEncryptionAvailable = async () => false;
  await assert.rejects(store.syncWebhooks(['one', 'two'], 'one'));
  assert.deepEqual(store.read().__webhooks, after);
  safe.isAsyncEncryptionAvailable = async () => true;
  await store.syncWebhooks(['two']);
  assert.deepEqual(store.read().__webhooks, { two: before.two });
});

test('a late OAuth refresh cannot reconnect a server after sign-out', async (t) => {
  const { store, file } = await fixture(t);
  await fs.writeFile(file, blob({ __oauth: { server: { expiresAt: 1 } } }));
  await store.load();
  const refresh = store.oauthSaver('server', { expiresAt: 2 });
  await store.update((s) => { delete s.__oauth!.server; });
  await assert.rejects(refresh());
  assert.deepEqual(store.read().__oauth, {});
});

test('a failed disk replacement preserves the last good file and the next queued write retries', async (t) => {
  const { store, file, events } = await fixture(t);
  await fs.writeFile(file, blob({ A: 'old' }));
  await store.load();
  const rename = fs.rename;
  const files: Buffer[] = [];
  t.mock.method(fs, 'rename', async (from: string, to: string) => {
    files.push(await fs.readFile(to));
    if (files.length === 1) throw new Error('disk failure');
    await rename(from, to);
  });
  const first = store.update((s) => { s.A = 'lost'; });
  const second = store.update((s) => { s.B = 'new'; });
  await assert.rejects(first);
  await second;
  assert.deepEqual(files, [blob({ A: 'old' }), blob({ A: 'old' })]);
  assert.deepEqual(await fs.readFile(file), blob({ A: 'old', B: 'new' }));
  assert.deepEqual(await fs.readdir(path.dirname(file)), ['secrets.bin']);
  assert.equal(events.commits, 1);
});

test('webhook sync while awaiting legacy recovery only creates explicitly requested tokens', async (t) => {
  const { store, file } = await fixture(t);
  await fs.writeFile(file + '.legacy', blob({ __webhooks: { old: 'existing' } }));
  await store.load();
  await store.syncWebhooks(['old']);
  assert.equal(store.read().__webhooks?.old, undefined);
  await store.syncWebhooks(['old', 'fresh'], 'fresh');
  const fresh = store.read().__webhooks?.fresh;
  assert.ok(fresh);
  assert.equal(await store.importLegacy(), true);
  assert.deepEqual(store.read().__webhooks, { old: 'existing', fresh });
});
