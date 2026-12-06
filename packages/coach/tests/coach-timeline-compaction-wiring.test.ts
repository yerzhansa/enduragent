import { rmSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  morningCheckCardId,
  syncProblemCardId,
  type MorningCheckCard,
} from "@enduragent/coach-contract";
import { runMigrations } from "@enduragent/kernel/store";
import { MIGRATIONS } from "@enduragent/kernel/store/migrations";
import { openSqliteStorage } from "@enduragent/kernel-node/sqlite";
import { createSyncProblems } from "../src/proactive-cards/sync-problem.js";
import { copyFixtureHome } from "./helpers/coach-timeline-homes.js";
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

const MORNING: MorningCheckCard = {
  cardType: "morning-check",
  localDay: "1998-03-02",
  workout: { planWorkoutId: `${"0".repeat(24)}11`, name: "Sweet spot 3 x 12", durationS: 5_400 },
  facts: { hrv: null, sleepS: 20_400, form: null, restingHeartRateBpm: null },
  body: null,
  actions: ["ride-as-planned", "make-it-easier"],
};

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

describe("desktop timeline card wiring", () => {
  it("writes no card while the conversation move has failed, and writes it once Try again moves it", async () => {
    const fixture = copyFixtureHome("three-conversations");
    cleanups.push(() => rmSync(fixture.root, { recursive: true, force: true }));
    const storePath = join(tempRoot(cleanups), "store.sqlite");
    const seeded = openSqliteStorage(storePath);
    await runMigrations(seeded, MIGRATIONS);
    await seeded.run(`CREATE TRIGGER reject_migration BEFORE INSERT ON coach_timeline_entry
WHEN NEW.source = 'migrated'
BEGIN SELECT RAISE(ABORT, 'Synthetic migration failure'); END`);
    await seeded.close();
    const coach = await openContinuousCoach({
      root: fixture.home,
      storePath,
      clock: { ms: FIRST_DAY_MS },
      provider: new StubProvider(),
    });
    cleanups.push(() => coach.close());
    const cardId = morningCheckCardId(MORNING.localDay);
    expect(await coach.timeline.operations.getConversationMigration({})).toMatchObject({
      status: "failed",
    });

    await coach.timeline.cards.post(cardId, MORNING);
    expect(await coach.timeline.cards.has(cardId)).toBe(false);

    await coach.store.run("DROP TRIGGER reject_migration");
    expect(await coach.timeline.operations.retryConversationMigration({})).toEqual({
      schemaVersion: 1,
      status: "done",
    });
    await coach.timeline.cards.post(cardId, MORNING);
    expect(await coach.timeline.cards.has(cardId)).toBe(true);
  });

  it("Delete history holds a card that arrives mid-erase until the erase commits", async () => {
    const cardId = morningCheckCardId(MORNING.localDay);
    let postCard: () => Promise<void> = async () => undefined;
    let hasCard: () => Promise<boolean> = async () => false;
    let posting: Promise<void> = Promise.resolve();
    let landedDuringErase: boolean | undefined;
    const { coach } = await open(new StubProvider(), {
      planningCleanup: async () => {
        posting = postCard();
        await new Promise((resolve) => setTimeout(resolve, 20));
        landedDuringErase = await hasCard();
      },
    });
    postCard = () => coach.timeline.cards.post(cardId, MORNING);
    hasCard = () => coach.timeline.cards.has(cardId);

    await expect(
      coach.timeline.operations.deleteConversationHistory({ scope: "everything" }),
    ).resolves.toMatchObject({ status: "deleted" });
    await posting;

    expect(landedDuringErase).toBe(false);
    expect(await coach.timeline.cards.has(cardId)).toBe(true);
  });

  it("Try again holds a card that arrives while it finishes an interrupted erase", async () => {
    const cardId = morningCheckCardId(MORNING.localDay);
    let interrupting = false;
    let postCard: () => Promise<void> = async () => undefined;
    let hasCard: () => Promise<boolean> = async () => false;
    let posting: Promise<void> = Promise.resolve();
    let landedDuringErase: boolean | undefined;
    const { clock, coach } = await open(new StubProvider(), {
      planningCleanup: async () => {
        if (interrupting) {
          interrupting = false;
          throw new Error("erase interrupted");
        }
        posting = postCard();
        await new Promise((resolve) => setTimeout(resolve, 20));
        landedDuringErase = await hasCard();
      },
    });
    postCard = () => coach.timeline.cards.post(cardId, MORNING);
    hasCard = () => coach.timeline.cards.has(cardId);
    await seedTurns(coach, clock, syntheticTurns(3, "early"), "early");
    interrupting = true;
    await expect(
      coach.timeline.operations.deleteConversationHistory({ scope: "everything" }),
    ).rejects.toThrow("erase interrupted");

    await expect(coach.timeline.operations.retryConversationMigration({})).resolves.toEqual({
      schemaVersion: 1,
      status: "empty",
    });
    await posting;

    expect(landedDuringErase).toBe(false);
    expect(await coach.timeline.cards.has(cardId)).toBe(true);
  });

  it("Delete history leaves no sync-problem receipt for a card it erased", async () => {
    let syncedAgain: () => Promise<void> = async () => undefined;
    let syncing: Promise<void> = Promise.resolve();
    const { clock, coach } = await open(new StubProvider(), {
      planningCleanup: async () => {
        syncing = syncedAgain();
        await new Promise((resolve) => setTimeout(resolve, 20));
      },
    });
    await coach.timeline.cards.post(syncProblemCardId(clock.ms), {
      cardType: "sync-problem",
      cause: "not-syncing",
      lastGoodSyncAt: null,
    });
    const problems = createSyncProblems({
      store: coach.store,
      cards: coach.timeline.cards,
      credentialRejected: () => false,
    });
    syncedAgain = () => problems.succeeded();

    await expect(
      coach.timeline.operations.deleteConversationHistory({ scope: "everything" }),
    ).resolves.toMatchObject({ status: "deleted" });
    await syncing;

    expect(
      await coach.timeline.operations.getTimelinePage({ anchor: { kind: "latest" }, limit: 50 }),
    ).toMatchObject({ status: "page", items: [] });
  });
});
