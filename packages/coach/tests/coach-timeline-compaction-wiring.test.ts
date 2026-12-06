import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  FIRST_DAY_MS,
  openContinuousCoach,
  seedTurns,
  StubProvider,
  syntheticTurns,
  tempRoot,
  type Clock,
  type ContinuousCoachInput,
} from "./helpers/continuous-coach.js";

const cleanups: (() => void | Promise<void>)[] = [];

afterEach(async () => {
  vi.restoreAllMocks();
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

function deferred(): { readonly promise: Promise<void>; readonly fire: () => void } {
  let fire!: () => void;
  const promise = new Promise<void>((resolve) => {
    fire = resolve;
  });
  return { promise, fire };
}

async function open(
  provider: StubProvider,
  options: Pick<ContinuousCoachInput, "logger" | "planningCleanup"> = {},
) {
  const root = tempRoot(cleanups);
  const clock: Clock = { ms: FIRST_DAY_MS };
  const coach = await openContinuousCoach({
    root,
    storePath: join(root, "store.sqlite"),
    clock,
    provider,
    ...options,
  });
  cleanups.push(() => coach.close());
  return { clock, coach };
}

describe("desktop timeline compaction wiring", () => {
  it("sends a failed job's error to the redacting logger, never to the console", async () => {
    const consoleWarn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const warn = vi.fn();
    const { coach } = await open(new StubProvider(), {
      logger: { debug: () => undefined, warn },
    });
    const failure = new SyntaxError('Unexpected token in JSON at "I hurt my knee"');
    coach.timeline.compaction.attach(async () => {
      throw failure;
    });

    coach.timeline.compaction.request();
    await vi.waitFor(() => expect(warn).toHaveBeenCalled());

    expect(warn).toHaveBeenCalledWith("conversation_compaction_failed", failure);
    expect(consoleWarn.mock.calls.flat()).not.toContain(failure);
  });

  it("Delete history waits for a running job and starts none until the erase commits", async () => {
    const provider = new StubProvider();
    const flushing = deferred();
    const releaseFlush = deferred();
    const cleanupStarted = deferred();
    const order: string[] = [];
    provider.answers.flush = async () => {
      flushing.fire();
      await releaseFlush.promise;
      order.push("flush finished");
      return "Nothing new to save.";
    };
    let compactionRequested: () => void = () => undefined;
    const { clock, coach } = await open(provider, {
      planningCleanup: async () => {
        order.push("cleanup started");
        cleanupStarted.fire();
        compactionRequested();
        await new Promise((resolve) => setTimeout(resolve, 20));
      },
    });
    compactionRequested = () => coach.timeline.compaction.request();
    await seedTurns(coach, clock, syntheticTurns(80, "early"), "early");
    coach.timeline.compaction.request();
    await flushing.promise;

    const deleting = coach.timeline.operations.deleteConversationHistory({ scope: "everything" });
    await Promise.race([cleanupStarted.promise, new Promise((resolve) => setTimeout(resolve, 50))]);
    releaseFlush.fire();
    await expect(deleting).resolves.toMatchObject({ status: "deleted" });

    expect(order).toEqual(["flush finished", "cleanup started"]);
    expect(provider.calls("flush")).toHaveLength(1);
    expect(provider.calls("compact")).toHaveLength(0);
  });

  it("Try again finishes an interrupted erase only after a running job stops", async () => {
    const provider = new StubProvider();
    const flushing = deferred();
    const releaseFlush = deferred();
    const cleanupStarted = deferred();
    const order: string[] = [];
    provider.answers.flush = async () => {
      flushing.fire();
      await releaseFlush.promise;
      order.push("flush finished");
      return "Nothing new to save.";
    };
    let interrupting = false;
    let compactionRequested: () => void = () => undefined;
    const { clock, coach } = await open(provider, {
      planningCleanup: async () => {
        if (interrupting) {
          interrupting = false;
          throw new Error("erase interrupted");
        }
        order.push("cleanup started");
        cleanupStarted.fire();
        compactionRequested();
        await new Promise((resolve) => setTimeout(resolve, 20));
      },
    });
    await seedTurns(coach, clock, syntheticTurns(80, "early"), "early");
    interrupting = true;
    await expect(
      coach.timeline.operations.deleteConversationHistory({ scope: "everything" }),
    ).rejects.toThrow("erase interrupted");
    compactionRequested = () => coach.timeline.compaction.request();
    coach.timeline.compaction.request();
    await flushing.promise;

    const retrying = coach.timeline.operations.retryConversationMigration({});
    await Promise.race([cleanupStarted.promise, new Promise((resolve) => setTimeout(resolve, 50))]);
    releaseFlush.fire();
    await expect(retrying).resolves.toEqual({ schemaVersion: 1, status: "empty" });

    expect(order).toEqual(["flush finished", "cleanup started"]);
    expect(provider.calls("flush")).toHaveLength(1);
    expect(provider.calls("compact")).toHaveLength(0);
    expect(
      await coach.timeline.operations.getTimelinePage({ anchor: { kind: "latest" }, limit: 50 }),
    ).toMatchObject({ status: "page", items: [] });
  });
});
