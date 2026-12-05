import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ConversationCompactionScheduler,
  MAINTENANCE_MODEL_CALLS_PER_DAY,
  type CompactionOutcome,
  type CompactionRunContext,
} from "../src/agent/compaction-scheduler.js";

let day = "1998-03-02";
let scheduler: ConversationCompactionScheduler;
const runs: { at: number; context: CompactionRunContext }[] = [];

function attach(outcome: (context: CompactionRunContext) => Promise<CompactionOutcome>): void {
  scheduler.attach(async (context) => {
    runs.push({ at: Date.now(), context });
    return outcome(context);
  });
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"], now: 0 });
  day = "1998-03-02";
  runs.length = 0;
  scheduler = new ConversationCompactionScheduler({ localDay: () => day, onError: vi.fn() });
});

afterEach(() => {
  scheduler.stop();
  vi.useRealTimers();
});

describe("conversation compaction scheduler", () => {
  it("waits 30 s after a turn ends before compacting", async () => {
    attach(async () => ({ status: "idle" }));
    scheduler.turnStarted();
    scheduler.turnEnded();
    await vi.advanceTimersByTimeAsync(29_999);
    expect(runs).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(runs.map((run) => run.at)).toEqual([30_000]);
  });

  it("restarts the wait when another turn starts", async () => {
    attach(async () => ({ status: "idle" }));
    scheduler.turnStarted();
    scheduler.turnEnded();
    await vi.advanceTimersByTimeAsync(20_000);
    scheduler.turnStarted();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(runs).toHaveLength(0);
    scheduler.turnEnded();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(runs.map((run) => run.at)).toEqual([110_000]);
  });

  it("aborts a running job when a turn starts and runs it again after the turn", async () => {
    attach(async ({ signal }) => {
      if (runs.length > 2) return { status: "idle" };
      if (runs.length === 2) return { status: "committed", firstSeq: 1, kind: "summary" };
      await new Promise((resolve) => signal.addEventListener("abort", resolve, { once: true }));
      return { status: "aborted" };
    });
    scheduler.request();
    await vi.advanceTimersByTimeAsync(0);
    expect(runs).toHaveLength(1);

    scheduler.turnStarted();
    expect(runs[0]?.context.signal.aborted).toBe(true);
    await vi.advanceTimersByTimeAsync(120_000);
    expect(runs).toHaveLength(1);
    scheduler.turnEnded();
    await vi.advanceTimersByTimeAsync(30_000);
    await vi.advanceTimersByTimeAsync(1);
    expect(runs.map((run) => run.at)).toEqual([0, 150_000, 150_001]);
    expect(runs[1]?.context.signal.aborted).toBe(false);
  });

  it("retries a failed summary after 1 min, then 10 min, then after the next turn", async () => {
    attach(async () => ({ status: "failed", firstSeq: 7 }));
    scheduler.request();
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(60_000);
    await vi.advanceTimersByTimeAsync(600_000);
    await vi.advanceTimersByTimeAsync(86_400_000);
    expect(runs.map((run) => run.at)).toEqual([0, 60_000, 660_000]);
    expect(runs.map((run) => run.context.failuresFor(7))).toEqual([3, 3, 3]);

    scheduler.turnStarted();
    scheduler.turnEnded();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(runs).toHaveLength(4);
    expect(runs[3]?.context.failuresFor(7)).toBe(4);
  });

  it("runs again right after a commit until the job has nothing to do", async () => {
    let commits = 0;
    attach(async () => {
      if (commits === 3) return { status: "idle" };
      commits += 1;
      return { status: "committed", firstSeq: commits, kind: "summary" };
    });
    scheduler.request();
    for (let tick = 0; tick < 6; tick += 1) await vi.advanceTimersByTimeAsync(1);
    expect(runs).toHaveLength(4);
    await vi.advanceTimersByTimeAsync(3_600_000);
    expect(runs).toHaveLength(4);
  });

  it("runs once at daemon start, even if the coach attaches later", async () => {
    scheduler.request();
    await vi.advanceTimersByTimeAsync(1_000);
    attach(async () => ({ status: "idle" }));
    await vi.advanceTimersByTimeAsync(0);
    expect(runs).toHaveLength(1);
  });

  it("allows 12 maintenance model calls per local day, counted per provider call", async () => {
    attach(async () => ({ status: "idle" }));
    scheduler.request();
    await vi.advanceTimersByTimeAsync(0);
    const context = runs[0]!.context;
    expect(context.modelCallsLeft()).toBe(MAINTENANCE_MODEL_CALLS_PER_DAY);
    context.chargeModelCalls(5);
    context.chargeModelCalls(1);
    expect(context.modelCallsLeft()).toBe(6);
    context.chargeModelCalls(9);
    expect(context.modelCallsLeft()).toBe(0);
    day = "1998-03-03";
    expect(context.modelCallsLeft()).toBe(MAINTENANCE_MODEL_CALLS_PER_DAY);
  });

  it("counts the calls already spent on a day once, when the day starts", async () => {
    scheduler.stop();
    const spent = new Map([["1998-03-02", 11]]);
    const asked: string[] = [];
    scheduler = new ConversationCompactionScheduler({
      localDay: () => day,
      modelCallsOn: (localDay) => {
        asked.push(localDay);
        return spent.get(localDay) ?? 0;
      },
      onError: vi.fn(),
    });
    attach(async () => ({ status: "idle" }));
    scheduler.request();
    await vi.advanceTimersByTimeAsync(0);
    const context = runs[0]!.context;
    expect(context.modelCallsLeft()).toBe(1);
    context.chargeModelCalls(1);
    expect(context.modelCallsLeft()).toBe(0);
    day = "1998-03-03";
    expect(context.modelCallsLeft()).toBe(MAINTENANCE_MODEL_CALLS_PER_DAY);
    expect(asked).toEqual(["1998-03-02", "1998-03-03"]);
  });

  it("never runs a job while a turn is in progress, and stops for good", async () => {
    attach(async () => ({ status: "idle" }));
    scheduler.turnStarted();
    scheduler.request();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(runs).toHaveLength(0);
    scheduler.stop();
    scheduler.turnEnded();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(runs).toHaveLength(0);
  });
});
