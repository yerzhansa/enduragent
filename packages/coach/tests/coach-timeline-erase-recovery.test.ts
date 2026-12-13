import { rmSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  morningCheckCardId,
  syncProblemCardId,
  type MorningCheckCard,
} from "@enduragent/coach-contract";
import { createConversationStore } from "@enduragent/core";
import { createCoachTimelineRepository, runMigrations } from "@enduragent/kernel/store";
import { MIGRATIONS } from "@enduragent/kernel/store/migrations";
import { openSqliteStorage } from "@enduragent/kernel-node/sqlite";
import { listLegacyDesktopFiles } from "../src/coach-timeline/legacy-files.js";
import { openCoachTimeline } from "../src/coach-timeline/wiring.js";
import { createSyncProblems } from "../src/proactive-cards/sync-problem.js";
import { copyFixtureHome, fixtureRunsHere } from "./helpers/coach-timeline-homes.js";
import {
  DAY_MS,
  FIRST_DAY_MS,
  openContinuousCoach,
  seedTurns,
  StubProvider,
  syntheticTurns,
  tempRoot,
  type Clock,
  type ContinuousCoach,
  type ContinuousCoachInput,
} from "./helpers/continuous-coach.js";
import { IDLE_CHAT } from "./helpers/idle-chat.js";

const cleanups: (() => void | Promise<void>)[] = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

const REJECT_MIGRATION = `CREATE TRIGGER reject_migration BEFORE INSERT ON coach_timeline_entry
WHEN NEW.source = 'migrated'
BEGIN SELECT RAISE(ABORT, 'Synthetic migration failure'); END`;

const MORNING: MorningCheckCard = {
  cardType: "morning-check",
  localDay: "1998-03-02",
  workout: { planWorkoutId: `${"0".repeat(24)}11`, name: "Sweet spot 3 x 12", durationS: 5_400 },
  facts: { hrv: null, sleepS: 20_400, form: null, restingHeartRateBpm: null },
  body: null,
  actions: ["ride-as-planned", "make-it-easier"],
};
const MORNING_ID = morningCheckCardId(MORNING.localDay);

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function failingOnce(message: string): { readonly cleanup: () => Promise<void>; arm(): void } {
  let armed = false;
  return {
    async cleanup() {
      if (!armed) return;
      armed = false;
      throw new Error(message);
    },
    arm() {
      armed = true;
    },
  };
}

type Options = Pick<ContinuousCoachInput, "planningCleanup" | "debounceMs" | "eraseRetryMs">;

async function open(
  root: string,
  storePath: string,
  clock: Clock,
  provider: StubProvider,
  options: Options = {},
): Promise<ContinuousCoach> {
  const coach = await openContinuousCoach({ root, storePath, clock, provider, ...options });
  let closed: Promise<void> | undefined;
  const close = (): Promise<void> => (closed ??= coach.close());
  cleanups.push(close);
  return { ...coach, close };
}

async function openMoved(provider = new StubProvider(), options: Options = {}) {
  const root = tempRoot(cleanups);
  const storePath = join(root, "store.sqlite");
  const clock: Clock = { ms: FIRST_DAY_MS };
  return { root, storePath, clock, coach: await open(root, storePath, clock, provider, options) };
}

async function pageKinds(coach: ContinuousCoach): Promise<string[]> {
  const page = await coach.timeline.operations.getTimelinePage({
    anchor: { kind: "latest" },
    limit: 50,
  });
  if (page.status !== "page") throw new Error(`expected a page, got ${page.status}`);
  return page.items.map((item) => item.entry.kind);
}

async function settledWithin<T>(work: Promise<T>, ms: number): Promise<boolean> {
  return Promise.race([work.then(() => true), pause(ms).then(() => false)]);
}

function fixtureHome(): string {
  const fixture = copyFixtureHome("three-conversations");
  cleanups.push(() => rmSync(fixture.root, { recursive: true, force: true }));
  return fixture.home;
}

async function failingStorePath(): Promise<string> {
  const storePath = join(tempRoot(cleanups), "store.sqlite");
  const seeded = openSqliteStorage(storePath);
  await runMigrations(seeded, MIGRATIONS);
  await seeded.run(REJECT_MIGRATION);
  await seeded.close();
  return storePath;
}

async function openBareTimeline(
  root: string,
  storePath: string,
  now: () => number,
  options: Partial<
    Pick<Parameters<typeof openCoachTimeline>[0], "planningCleanup" | "eraseRetryMs">
  > = {},
) {
  const store = openSqliteStorage(storePath);
  await runMigrations(store, MIGRATIONS);
  const jsonl = createConversationStore(root, 0, { platform: process.platform });
  const onMigrated = vi.fn();
  const timeline = await openCoachTimeline({
    chat: IDLE_CHAT,
    root,
    platform: process.platform,
    store,
    timezone: () => "UTC",
    now,
    logger: { debug: () => undefined, warn: () => undefined },
    withChatStore: (work) => work(jsonl),
    planningCleanup: () => async () => undefined,
    attachmentCleanup: async () => undefined,
    onMigrated,
    ...options,
  });
  cleanups.push(async () => {
    await timeline.stop();
    await store.close();
  });
  return { store, timeline, onMigrated, repository: createCoachTimelineRepository(store) };
}

describe("a Delete history that throws after its erasure row (TL-1)", () => {
  it("holds a card receipt until the erase finishes, so a restart leaves no orphan receipt", async () => {
    const failing = failingOnce("planning cleanup failed");
    const provider = new StubProvider();
    const { root, storePath, clock, coach } = await openMoved(provider, {
      planningCleanup: failing.cleanup,
    });
    const cardId = syncProblemCardId(clock.ms);
    await coach.timeline.cards.post(cardId, {
      cardType: "sync-problem",
      cause: "not-syncing",
      lastGoodSyncAt: null,
    });

    failing.arm();
    await expect(
      coach.timeline.operations.deleteConversationHistory({ scope: "everything" }),
    ).rejects.toThrow("planning cleanup failed");

    const resolving = coach.timeline.cards.resolve(cardId, { answer: "synced-again" });
    const landedBeforeErase = await settledWithin(resolving, 100);
    await coach.close();
    await resolving;

    const restarted = await open(root, storePath, clock, provider);
    const kinds = await pageKinds(restarted);
    expect({ landedBeforeErase, kinds }).toEqual({ landedBeforeErase: false, kinds: [] });
  });

  it("keeps background compaction off the turns still waiting to be erased", async () => {
    const failing = failingOnce("planning cleanup failed");
    const provider = new StubProvider();
    const { clock, coach } = await openMoved(provider, {
      planningCleanup: failing.cleanup,
      debounceMs: 0,
    });
    await seedTurns(coach, clock, syntheticTurns(80, "early"), "early");

    failing.arm();
    await expect(
      coach.timeline.operations.deleteConversationHistory({ scope: "everything" }),
    ).rejects.toThrow("planning cleanup failed");
    coach.timeline.compaction.request();
    await pause(100);
    await coach.timeline.compaction.settled();

    expect(provider.calls("flush")).toEqual([]);
    expect(provider.calls("compact")).toEqual([]);
  });

  it("finishes the erase on Try again, then lets the held writers through", async () => {
    const failing = failingOnce("planning cleanup failed");
    const { clock, coach } = await openMoved(new StubProvider(), {
      planningCleanup: failing.cleanup,
    });
    await seedTurns(coach, clock, syntheticTurns(3, "early"), "early");
    failing.arm();
    await expect(
      coach.timeline.operations.deleteConversationHistory({ scope: "everything" }),
    ).rejects.toThrow("planning cleanup failed");

    const posting = coach.timeline.cards.post(MORNING_ID, MORNING);
    expect(await settledWithin(posting, 100)).toBe(false);

    await expect(coach.timeline.operations.retryConversationMigration({})).resolves.toEqual({
      schemaVersion: 1,
      status: "empty",
    });
    await posting;
    expect(await pageKinds(coach)).toEqual(["card"]);
  });

  it("lets a live turn run while the erase waits, then finishes the erase and keeps that turn", async () => {
    const failing = failingOnce("planning cleanup failed");
    const { clock, coach } = await openMoved(new StubProvider(), {
      planningCleanup: failing.cleanup,
      eraseRetryMs: 20,
    });
    await seedTurns(coach, clock, syntheticTurns(3, "early"), "early");
    failing.arm();
    await expect(
      coach.timeline.operations.deleteConversationHistory({ scope: "everything" }),
    ).rejects.toThrow("planning cleanup failed");

    await coach.engine.chat({ chatId: "desktop", message: "Quick check-in." });
    await vi.waitFor(async () => expect(await pageKinds(coach)).toEqual(["turn"]));
  });

  it("finishes the erase on its own a little later, then lets the held writers through", async () => {
    const failing = failingOnce("planning cleanup failed");
    const { clock, coach } = await openMoved(new StubProvider(), {
      planningCleanup: failing.cleanup,
      eraseRetryMs: 20,
    });
    await seedTurns(coach, clock, syntheticTurns(3, "early"), "early");
    failing.arm();
    await expect(
      coach.timeline.operations.deleteConversationHistory({ scope: "everything" }),
    ).rejects.toThrow("planning cleanup failed");

    await coach.timeline.cards.post(MORNING_ID, MORNING);
    expect(await pageKinds(coach)).toEqual(["card"]);
  });
});

describe("an older-than Delete history and a card split across the cut-off (TL-2)", () => {
  it("keeps a card whose receipt it keeps", async () => {
    const { clock, coach } = await openMoved();
    await coach.timeline.cards.post(MORNING_ID, MORNING);
    clock.ms += 100 * DAY_MS;
    await expect(
      coach.timeline.cards.answer({ answer: "ride-as-planned", localDay: MORNING.localDay }),
    ).resolves.toMatchObject({ status: "answered" });

    await expect(
      coach.timeline.operations.deleteConversationHistory({ scope: "older-than-90-days" }),
    ).resolves.toMatchObject({ status: "deleted" });

    expect(await pageKinds(coach)).toEqual(["card", "card-resolved"]);
  });
});

describe.runIf(fixtureRunsHere("three-conversations"))(
  "Delete history and a moved reset still waiting for its memory flush (TL-4)",
  () => {
    it("keeps the flush watermark before that reset when the erase leaves it in place", async () => {
      const root = fixtureHome();
      const now = Date.parse("1998-06-05T12:00:00.000Z");
      const { timeline, repository } = await openBareTimeline(
        root,
        join(tempRoot(cleanups), "store.sqlite"),
        () => now,
      );
      expect(await timeline.start()).toMatchObject({ status: "done" });
      const before = await repository.readContextState();
      if (before === undefined) throw new Error("the move wrote no context state");
      expect(before.flushedThroughSeq).toBeLessThan(before.originSeq - 1);

      await expect(
        timeline.operations.deleteConversationHistory({ scope: "older-than-1-year" }),
      ).resolves.toEqual({ schemaVersion: 1, status: "deleted", deletedEntries: 0 });

      expect((await repository.readContextState())?.flushedThroughSeq).toBe(
        before.flushedThroughSeq,
      );
    });
  },
);

describe.runIf(fixtureRunsHere("three-conversations"))(
  "Delete everything while the move has failed (G5)",
  () => {
    it("finishes the move with nothing left to move and starts the cards", async () => {
      const root = fixtureHome();
      const { timeline, onMigrated } = await openBareTimeline(
        root,
        await failingStorePath(),
        () => FIRST_DAY_MS,
      );
      const ops = timeline.operations;
      expect(await timeline.start()).toMatchObject({ status: "failed" });
      expect(onMigrated).not.toHaveBeenCalled();

      await expect(ops.deleteConversationHistory({ scope: "everything" })).resolves.toMatchObject({
        status: "deleted",
      });
      expect(listLegacyDesktopFiles(root, process.platform).all).toEqual([]);

      expect(await ops.getConversationMigration({})).toEqual({ schemaVersion: 1, status: "empty" });
      expect(onMigrated).toHaveBeenCalledTimes(1);
      await timeline.cards.post(MORNING_ID, MORNING);
      expect(await timeline.cards.has(MORNING_ID)).toBe(true);
      await expect(
        ops.deleteConversationHistory({ scope: "older-than-90-days" }),
      ).resolves.toMatchObject({ status: "deleted" });
    });
  },
);

describe.runIf(fixtureRunsHere("three-conversations"))(
  "a Delete history refused before it starts",
  () => {
    it("leaves background compaction running", async () => {
      const { timeline } = await openBareTimeline(
        fixtureHome(),
        await failingStorePath(),
        () => FIRST_DAY_MS,
      );
      expect(await timeline.start()).toMatchObject({ status: "failed" });
      const turnStarted = vi.spyOn(timeline.compaction, "turnStarted");

      await expect(
        timeline.operations.deleteConversationHistory({ scope: "older-than-90-days" }),
      ).resolves.toMatchObject({ status: "migration-incomplete" });
      expect(turnStarted).not.toHaveBeenCalled();
    });
  },
);

describe("stopping while an erase is unfinished", () => {
  it("answers held card reads as present and refuses held writes, so stop does not wait", async () => {
    const failing = failingOnce("planning cleanup failed");
    const { clock, coach } = await openMoved(new StubProvider(), {
      planningCleanup: failing.cleanup,
    });
    await coach.timeline.cards.post(syncProblemCardId(clock.ms), {
      cardType: "sync-problem",
      cause: "not-syncing",
      lastGoodSyncAt: null,
    });
    failing.arm();
    await expect(
      coach.timeline.operations.deleteConversationHistory({ scope: "everything" }),
    ).rejects.toThrow("planning cleanup failed");

    const has = coach.timeline.cards.has(MORNING_ID);
    const posting = coach.timeline.cards.post(MORNING_ID, MORNING);
    await coach.timeline.stop();

    expect(await has).toBe(true);
    await posting;
  });
});

describe("a start-up that cannot finish an unfinished erase", () => {
  it("rejects and leaves no erase retry running", async () => {
    const failing = failingOnce("planning cleanup failed");
    const { root, storePath, clock, coach } = await openMoved(new StubProvider(), {
      planningCleanup: failing.cleanup,
    });
    await coach.timeline.cards.post(MORNING_ID, MORNING);
    failing.arm();
    await expect(
      coach.timeline.operations.deleteConversationHistory({ scope: "everything" }),
    ).rejects.toThrow("planning cleanup failed");
    await coach.close();

    let cleanups = 0;
    const { timeline } = await openBareTimeline(root, storePath, () => clock.ms, {
      eraseRetryMs: 5,
      planningCleanup: () => async () => {
        cleanups++;
        throw new Error("planning cleanup failed");
      },
    });
    await expect(timeline.start()).rejects.toThrow("planning cleanup failed");
    await pause(60);
    expect(cleanups).toBe(1);
  });
});

describe("a sync failure during Delete everything (G2)", () => {
  it("posts its sync-problem card after the erase instead of reading the card being erased", async () => {
    let failMidErase: () => Promise<void> = async () => undefined;
    let failing: Promise<void> = Promise.resolve();
    const { clock, coach } = await openMoved(new StubProvider(), {
      planningCleanup: async () => {
        failing = failMidErase();
        await pause(20);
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
      credentialRejected: () => true,
    });
    clock.ms += 60_000;
    const midEraseFailure = clock.ms;
    failMidErase = () => problems.failed(midEraseFailure);

    await expect(
      coach.timeline.operations.deleteConversationHistory({ scope: "everything" }),
    ).resolves.toMatchObject({ status: "deleted" });
    await failing;

    expect(await pageKinds(coach)).toEqual(["card"]);
    expect(await coach.timeline.cards.has(syncProblemCardId(midEraseFailure))).toBe(true);
  });
});
