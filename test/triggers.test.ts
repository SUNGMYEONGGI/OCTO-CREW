import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import * as triggers from '../src/main/triggers';
import type { Routine } from '../src/shared/types';

function routine(schedule: Routine['schedule']): Routine {
  return { id: 'r', botId: 'bot', convId: 'chat', prompt: 'check', schedule, enabled: true, lastRun: 0, failures: 0, createdAt: 1 };
}

test('a webhook accepted before pause and completed after resume is discarded, fresh posts keep the token', async t => {
  const r = routine({ type: 'webhook', key: 'test' });
  const fired: string[] = [];
  const register = (on: boolean) => triggers.sync(on ? [r] : [], (_, event) => fired.push(event), { r: 'saved' }, 0);
  t.after(triggers.stop);
  register(true);
  assert.ok(await triggers.ready());
  const url = triggers.webhookUrl('test');
  const headers = { Authorization: 'Bearer saved' };
  const req = http.request(url, { method: 'POST', headers: { ...headers, Expect: '100-continue' } });
  t.after(() => req.destroy());
  const response = once(req, 'response');
  await once(req, 'continue');
  req.write('old');
  register(false);
  assert.equal((await fetch(url, { method: 'POST', headers })).status, 404);
  register(true);
  req.end();
  const [res] = await response;
  res.resume();
  assert.equal((res as http.IncomingMessage).statusCode, 409);
  assert.deepEqual(fired, []);
  assert.equal((await fetch(url, { method: 'POST', headers, body: 'fresh' })).status, 202);
  assert.equal(fired.length, 1);
  assert.match(fired[0], /fresh$/);
});

test('a queued folder callback cannot schedule work after the watcher is replaced', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-trigger-'));
  t.after(() => { triggers.stop(); fs.rmSync(dir, { recursive: true }); });
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const callbacks: ((type: string, file: string) => void)[] = [];
  t.mock.method(fs, 'watch', (folder: string, _opts: object, callback: typeof callbacks[number]) => {
    assert.equal(folder, dir);
    callbacks.push(callback);
    return { close() {} };
  });
  const r = routine({ type: 'file', path: dir });
  const fired: string[] = [];
  const register = (on: boolean) => triggers.sync(on ? [r] : [], (_, event) => fired.push(event));
  register(true);
  callbacks[0]('change', 'debounced');
  register(false);
  register(true);
  callbacks[0]('change', 'stale');
  callbacks[1]('change', 'fresh');
  t.mock.timers.tick(6000);
  assert.equal(fired.length, 1);
  assert.match(fired[0], /fresh$/);
});

test('a GitHub poll finishing across a pause cannot fire, and the first new poll is a baseline', async t => {
  t.after(triggers.stop);
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const pending: ((err: null, out: string) => void)[] = [];
  t.mock.method(childProcess, 'execFile', (_exe: string, _args: string[], _opts: object, cb: typeof pending[number]) => pending.push(cb));
  const r = routine({ type: 'github', repo: 'test/project' });
  const fired: string[] = [];
  const register = (on: boolean) => triggers.sync(on ? [r] : [], (_, event) => fired.push(event));
  const finish = async (title: string) => {
    pending.shift()!(null, JSON.stringify([{ number: 1, title, updatedAt: title }]));
    await new Promise(resolve => setImmediate(resolve));
  };
  register(true);
  await finish('initial');
  t.mock.timers.tick(300_000);
  register(true);
  register(false);
  register(true);
  await finish('old');
  await finish('baseline');
  assert.deepEqual(fired, []);
  t.mock.timers.tick(300_000);
  register(true);
  await finish('fresh');
  assert.equal(fired.length, 1);
  assert.match(fired[0], /fresh/);
});

test('webhook decodes split multibyte UTF-8 intact and rejects bodies over 64 KiB with 413', async t => {
  const r = routine({ type: 'webhook', key: 'utf8' });
  const fired: string[] = [];
  triggers.sync([r], (_, event) => fired.push(event), { r: 'secret' }, 0);
  t.after(triggers.stop);
  assert.ok(await triggers.ready());
  const url = triggers.webhookUrl('utf8');
  const payload = Buffer.from('안녕하세요 OCTO CREW');
  const split = 2; // inside the first 3-byte Hangul character
  const status1 = await new Promise<number>((resolve, reject) => {
    const req = http.request(url, { method: 'POST', headers: { Authorization: 'Bearer secret', 'Content-Type': 'text/plain; charset=utf-8' } }, res => {
      res.resume();
      res.on('end', () => resolve(res.statusCode || 0));
    });
    req.on('error', reject);
    req.write(payload.subarray(0, split));
    setTimeout(() => req.end(payload.subarray(split)), 15);
  });
  assert.equal(status1, 202);
  assert.equal(fired.length, 1);
  assert.ok(fired[0].endsWith('안녕하세요 OCTO CREW'), fired[0]);
  assert.ok(!fired[0].includes('\uFFFD'));

  const big = Buffer.alloc(64 * 1024 + 1, 'a');
  const res = await fetch(url, { method: 'POST', headers: { Authorization: 'Bearer secret' }, body: big });
  assert.equal(res.status, 413);
  assert.equal(fired.length, 1);
});

test('runtime folder watch error surfaces in status and notifies onChange', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-trigger-err-'));
  t.after(() => { triggers.stop(); fs.rmSync(dir, { recursive: true }); });
  let onError: ((err: Error) => void) | undefined;
  t.mock.method(fs, 'watch', () => ({
    on(event: string, cb: (err: Error) => void) { if (event === 'error') onError = cb; },
    close() {},
  }));
  const r = routine({ type: 'file', path: dir });
  let changed = 0;
  triggers.sync([r], () => {}, {}, 0, () => { changed++; });
  assert.equal(triggers.status(r), null);
  assert.ok(onError);
  onError(new Error('watch failed'));
  assert.equal(triggers.status(r), 'watch failed');
  assert.equal(changed, 1);
});

test('GitHub poll surfaces errors, avoids overlapping polls, and resets when recovered or repo changes', async t => {
  t.after(triggers.stop);
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const pending: ((err: Error | null, out: string, stderr?: string) => void)[] = [];
  t.mock.method(childProcess, 'execFile', (_exe: string, _args: string[], _opts: object, cb: typeof pending[number]) => pending.push(cb));
  const r = routine({ type: 'github', repo: 'owner/one' });
  const fired: string[] = [];
  let changed = 0;
  const syncNow = () => triggers.sync([r], (_, event) => fired.push(event), {}, 0, () => { changed++; });
  syncNow();
  assert.equal(pending.length, 1);
  t.mock.timers.tick(300_000);
  syncNow();
  assert.equal(pending.length, 1, 'should not launch overlapping gh poll');
  pending.shift()!(new Error('boom'), '', 'warning\ngh: auth required\n');
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(triggers.status(r), 'gh: auth required');
  assert.equal(changed, 1);
  syncNow();
  assert.equal(pending.length, 1);
  pending.shift()!(null, JSON.stringify([{ number: 1, title: 'base', updatedAt: 't1' }]));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(triggers.status(r), null);
  assert.equal(changed, 2);
  assert.deepEqual(fired, []);
  t.mock.timers.tick(300_000);
  syncNow();
  pending.shift()!(null, JSON.stringify([{ number: 1, title: 'upd', updatedAt: 't2' }]));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(fired.length, 1);
  assert.match(fired[0], /upd/);
  r.schedule = { type: 'github', repo: 'owner/two' };
  syncNow();
  assert.equal(pending.length, 1);
  pending.shift()!(null, JSON.stringify([{ number: 2, title: 'new repo', updatedAt: 't3' }]));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(fired.length, 1, 'repo change resets baseline');
});
