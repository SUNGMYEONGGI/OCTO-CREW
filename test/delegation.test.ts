import assert from 'node:assert/strict';
import { getEventListeners } from 'node:events';
import { test } from 'node:test';
import { setImmediate } from 'node:timers/promises';
import { runBatch, runDelegated } from '../src/main/delegation';

test('stopping a queued handoff prevents delivery without interrupting the busy chat', async () => {
  const parent = new AbortController(), other = new AbortController();
  const running = new Map([['chat', other]]);
  let delivered = 0;
  const send = () => runDelegated(running, 'chat', parent.signal, 'busy', async () => { delivered++; });
  const waiting = send();
  parent.abort();
  running.delete('chat');
  await assert.rejects(waiting, { name: 'AbortError' });
  await assert.rejects(send(), { name: 'AbortError' });
  assert.equal(delivered, 0);
  assert.equal(other.signal.aborted, false);
});

test('stopping a parent cancels only its own active children, never a later run in the same chat', async () => {
  const parent = new AbortController(), other = new AbortController();
  const running = new Map<string, AbortController>();
  const send = (id: string) => runDelegated(running, id, parent.signal, 'busy', async child => {
    running.set(id, child);
    await new Promise(resolve => child.signal.addEventListener('abort', resolve, { once: true }));
  });
  const first = send('a'), sibling = send('b');
  running.get('a')!.abort();
  await first;
  assert.equal(parent.signal.aborted, false);
  assert.equal(running.get('b')!.signal.aborted, false);
  running.set('a', other);
  parent.abort();
  assert.equal(running.get('b')!.signal.aborted, true);
  await sibling;
  assert.equal(other.signal.aborted, false);
});

test('finished and failed handoffs detach their cancellation listeners', async () => {
  const parent = new AbortController();
  const send = (fail: boolean) => runDelegated(new Map(), 'chat', parent.signal, 'busy', async child => {
    if (fail) throw new Error('copy failed');
    return child;
  });
  const finished = await send(false);
  await assert.rejects(send(true), /copy failed/);
  assert.equal(getEventListeners(parent.signal, 'abort').length, 0);
  parent.abort();
  assert.equal(finished.signal.aborted, false);
});

test('a failed team member keeps the remaining workers stoppable and the fourth in the queue', async () => {
  const parent = new AbortController();
  const queue = ['a', 'b', 'c', 'd'];
  const stopped: string[] = [];
  const batch = runDelegated(new Map(), 'team', parent.signal, 'busy', ({ signal }) =>
    runBatch(queue, signal, async (id) => {
      if (id === 'b') throw new Error('workspace missing');
      await new Promise((resolve) => signal.addEventListener('abort', resolve, { once: true }));
      stopped.push(id);
    }));
  const failed = assert.rejects(batch, /workspace missing/);
  await setImmediate();
  parent.abort();
  await failed;
  assert.deepEqual(stopped, ['a', 'c']);
  assert.deepEqual(queue, ['d']);
});
