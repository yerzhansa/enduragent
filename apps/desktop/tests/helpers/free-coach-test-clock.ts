import type { RuntimeRetryClock } from "../../src/main/free-coach/runtime-retry.js";

export interface TestClock extends RuntimeRetryClock {
  readonly sleeps: number[];
  sleep: RuntimeRetryClock["sleep"];
}

export function testClock(): TestClock {
  let now = 0;
  const sleeps: number[] = [];
  return {
    sleeps,
    now: () => now,
    sleep: async (ms, signal) => {
      sleeps.push(ms);
      now += ms;
      await Promise.resolve();
      signal?.throwIfAborted();
    },
  };
}
