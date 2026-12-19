import { setTimeout as delay } from 'node:timers/promises';

// Never abort a busy chat by id. It can belong to a different run both
// before this handoff starts and after it finishes.
export async function runDelegated<T>(
  running: ReadonlyMap<string, AbortController>, target: string, parent: AbortSignal,
  busy: string, start: (child: AbortController) => Promise<T>,
): Promise<T> {
  for (const until = Date.now() + 600_000; running.has(target);) {
    if (Date.now() > until) throw new Error(busy);
    await delay(1000, undefined, { signal: parent });
  }
  // No await between the idle check and starting delivery in this chat.
  return runChild(parent, start);
}

export async function runChild<T>(parent: AbortSignal, start: (child: AbortController) => Promise<T>): Promise<T> {
  parent.throwIfAborted();
  const child = new AbortController();
  const stop = () => child.abort();
  parent.addEventListener('abort', stop, { once: true });
  try {
    return await start(child);
  } finally {
    parent.removeEventListener('abort', stop);
  }
}

// Both parallel DMs and team chats start at most three Bots at a time.
export async function runBatch(queue: string[], signal: AbortSignal, start: (id: string, index: number) => Promise<void>): Promise<void> {
  let next = 0;
  const worker = async () => {
    while (queue.length && !signal.aborted) await start(queue.shift()!, next++);
  };
  // Keep the parent's stop handler attached until every worker has finished.
  const results = await Promise.allSettled(Array.from({ length: Math.min(3, queue.length) }, worker));
  const failure = results.find((r) => r.status === 'rejected');
  if (failure) throw failure.reason;
}
