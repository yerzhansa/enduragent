const locks = new Map<string, Promise<unknown>>();

export async function withSessionLock<T>(chatId: string, fn: () => Promise<T>): Promise<T> {
  const next = (locks.get(chatId) ?? Promise.resolve()).then(() => fn());
  locks.set(chatId, Promise.allSettled([next]));
  return next;
}

export async function drainSessionLocks(): Promise<void> {
  let tails: Promise<unknown>[];
  do {
    tails = [...locks.values()];
    await Promise.all(tails);
  } while ([...locks.values()].some((tail, index) => tail !== tails[index]));
}
