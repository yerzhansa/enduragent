import { describe, expect, it } from "vitest";
import { drainSessionLocks, withSessionLock } from "../src/agent/session-lock.js";

function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve!: () => void;
  const promise = new Promise<void>((settle) => {
    resolve = settle;
  });
  return { promise, resolve };
}

function settle(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

describe("drainSessionLocks", () => {
  it("waits for a flush that an in-flight turn chains after the drain started", async () => {
    const turnGate = deferred();
    const flushGate = deferred();
    const order: string[] = [];
    const turn = withSessionLock("drain-chained", async () => {
      await turnGate.promise;
      void withSessionLock("drain-chained", async () => {
        await flushGate.promise;
        order.push("flush-done");
      });
      order.push("turn-done");
    });

    const drained = drainSessionLocks().then(() => order.push("drained"));
    turnGate.resolve();
    await turn;
    await settle();
    expect(order).toEqual(["turn-done"]);

    flushGate.resolve();
    await drained;
    expect(order).toEqual(["turn-done", "flush-done", "drained"]);
  });

  it("waits for a chat that starts its first turn while the drain is waiting", async () => {
    const firstGate = deferred();
    const lateGate = deferred();
    const order: string[] = [];
    const first = withSessionLock("drain-first", async () => {
      await firstGate.promise;
      void withSessionLock("drain-late", async () => {
        await lateGate.promise;
        order.push("late-done");
      });
      order.push("first-done");
    });

    const drained = drainSessionLocks().then(() => order.push("drained"));
    firstGate.resolve();
    await first;
    await settle();
    expect(order).toEqual(["first-done"]);

    lateGate.resolve();
    await drained;
    expect(order).toEqual(["first-done", "late-done", "drained"]);
  });
});
