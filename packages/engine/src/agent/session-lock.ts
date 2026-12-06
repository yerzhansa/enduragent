const tails = new Map<string, Promise<unknown>>();
const holders = new Map<string, number>();

function leave(chatId: string): void {
  const count = (holders.get(chatId) ?? 1) - 1;
  if (count === 0) holders.delete(chatId);
  else holders.set(chatId, count);
}

export async function withSessionLock<T>(chatId: string, fn: () => Promise<T>): Promise<T> {
  const previous = tails.get(chatId) ?? Promise.resolve();
  holders.set(chatId, (holders.get(chatId) ?? 0) + 1);
  const next = previous.then(fn).finally(() => leave(chatId));
  tails.set(chatId, Promise.allSettled([next]));
  return next;
}

export function isSessionLockHeld(chatId: string): boolean {
  return holders.has(chatId);
}

export async function drainSessionLocks(): Promise<void> {
  let drained: Promise<unknown>[];
  do {
    drained = [...tails.values()];
    await Promise.all(drained);
  } while ([...tails.values()].some((tail, index) => tail !== drained[index]));
}
