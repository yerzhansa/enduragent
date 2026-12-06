export interface EngineStart<T> {
  readonly result: Promise<T>;
}

export type EngineStartQueue = <T>(
  chatId: string,
  begin: () => EngineStart<T> | Promise<EngineStart<T>>,
) => Promise<T>;

export function createEngineStartQueue(): EngineStartQueue {
  const tails = new Map<string, Promise<void>>();
  return <T>(chatId: string, begin: () => EngineStart<T> | Promise<EngineStart<T>>): Promise<T> => {
    const predecessor = tails.get(chatId);
    let started: Promise<EngineStart<T>>;
    if (predecessor === undefined) {
      try {
        started = Promise.resolve(begin());
      } catch (error) {
        started = Promise.reject(error);
      }
    } else {
      started = predecessor.then(begin);
    }
    const tail = Promise.allSettled([started]).then(() => undefined);
    tails.set(chatId, tail);
    void tail.then(() => {
      if (tails.get(chatId) === tail) tails.delete(chatId);
    });
    return started.then(({ result }) => result);
  };
}
