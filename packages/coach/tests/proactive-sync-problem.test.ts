import { afterEach, describe, expect, it } from "vitest";
import { rmSync } from "node:fs";
import { syncProblemCardId } from "@enduragent/coach-contract";
import { ConversationCompactionScheduler } from "@enduragent/engine";
import { createCoachTimelineRepository } from "@enduragent/kernel/store";
import { cardResolvedEntryId } from "../src/coach-timeline/card-records.js";
import { createCoachCards } from "../src/coach-timeline/cards.js";
import { SqliteConversationStore } from "../src/coach-timeline/sqlite-conversation-store.js";
import { dateKeyOfMsIn } from "../src/plan-calendar-operations.js";
import { createProactiveCards } from "../src/proactive-cards/wiring.js";
import { MONDAY, at, proactiveHarness } from "./helpers/proactive-harness.js";
import {
  SYNC_NOW,
  fakeIntervals,
  openSyncingCoach,
  rideWithFile,
  syncHome,
  type SyncClock,
} from "./helpers/intervals-sync.js";

const TUESDAY = MONDAY + 1;
const THURSDAY = MONDAY + 3;

describe("the sync-problem card", () => {
  it("posts only once the last good sync is over 24 hours old", async () => {
    const h = await proactiveHarness({ startsAt: at(MONDAY, "06:00"), plan: false });
    await h.recordSync(at(MONDAY, "06:00"));
    await h.failedSync(at(TUESDAY, "06:00"));
    expect(await h.entries(), "24 hours is not over 24 hours").toEqual([]);

    await h.failedSync(at(TUESDAY, "06:01"), "throws");
    expect(await h.entries()).toEqual([
      {
        id: syncProblemCardId(at(TUESDAY, "06:01")),
        kind: "card",
        card: {
          cardType: "sync-problem",
          cause: "not-syncing",
          lastGoodSyncAt: "1998-03-09T06:00:00.000Z",
        },
      },
    ]);
    expect(await h.modelLine(syncProblemCardId(at(TUESDAY, "06:01")))).toBe(
      "[Card 10 Mar 06:01] The app told the athlete that intervals.icu has stopped syncing, so new rides and wellness are not arriving. The last good sync was 9 Mar 06:00.",
    );
  });

  it("posts at once when intervals.icu rejects the sign-in", async () => {
    const h = await proactiveHarness({ startsAt: at(MONDAY, "06:00"), plan: false });
    await h.recordSync(at(MONDAY, "06:00"));
    h.rejectSignIn(true);
    await h.failedSync(at(MONDAY, "07:00"));
    expect((await h.entries()).map((entry) => entry.card)).toEqual([
      {
        cardType: "sync-problem",
        cause: "sign-in-rejected",
        lastGoodSyncAt: "1998-03-09T06:00:00.000Z",
      },
    ]);
  });

  it("stays quiet before the first good sync unless the sign-in is rejected", async () => {
    const h = await proactiveHarness({ startsAt: at(MONDAY, "06:00"), plan: false });
    await h.failedSync(at(MONDAY, "06:00"));
    expect(await h.entries()).toEqual([]);
    h.rejectSignIn(true);
    await h.failedSync(at(MONDAY, "06:05"));
    expect((await h.entries()).map((entry) => entry.card)).toEqual([
      { cardType: "sync-problem", cause: "sign-in-rejected", lastGoodSyncAt: null },
    ]);
  });

  it("posts no second card for a second failure, and the next good sync appends the receipt", async () => {
    const h = await proactiveHarness({ startsAt: at(MONDAY, "06:00"), plan: false });
    await h.recordSync(at(MONDAY, "06:00"));
    await h.failedSync(at(TUESDAY, "07:00"));
    h.rejectSignIn(true);
    await h.failedSync(at(TUESDAY, "08:00"), "throws");
    const first = syncProblemCardId(at(TUESDAY, "07:00"));
    expect((await h.entries()).map((entry) => entry.id)).toEqual([first]);

    h.rejectSignIn(false);
    await h.goodSync(at(TUESDAY, "09:00"));
    await h.goodSync(at(TUESDAY, "10:00"));
    expect(await h.entries()).toEqual([
      expect.objectContaining({ id: first }),
      { id: cardResolvedEntryId(first), kind: "card-resolved", card: { answer: "synced-again" } },
    ]);
    expect(await h.modelLine(cardResolvedEntryId(first))).toBe(
      "[Card answered 10 Mar 09:00] Sync problem: intervals.icu is syncing again.",
    );

    await h.failedSync(at(THURSDAY, "10:00"));
    expect((await h.entries()).map((entry) => entry.id)).toEqual([
      first,
      cardResolvedEntryId(first),
      syncProblemCardId(at(THURSDAY, "10:00")),
    ]);
  });

  it("ignores a sync that was cancelled", async () => {
    const h = await proactiveHarness({ startsAt: at(MONDAY, "06:00"), plan: false });
    await h.recordSync(at(MONDAY, "06:00"));
    h.rejectSignIn(true);
    await h.proactive
      .afterSync(
        async () => Promise.reject(new DOMException("The window was cancelled.", "AbortError")),
        () => true,
      )()
      .catch(() => undefined);
    expect(await h.entries()).toEqual([]);
  });
});

describe("a sync on the real store runtime", () => {
  const roots: string[] = [];
  afterEach(() => {
    for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
  });

  it("posts the card when the window fails and the receipt when it works again", async () => {
    const clock: SyncClock = { now: SYNC_NOW };
    const intervals = fakeIntervals([rideWithFile("i81", "1998-07-13")]);
    const posted: { cards?: ReturnType<typeof createCoachCards> } = {};
    const coach = await openSyncingCoach(
      syncHome(roots, "sync-problem-"),
      intervals,
      clock,
      {},
      async (runtime, store) => {
        const cards = createCoachCards({
          conversation: await SqliteConversationStore.open({
            repository: createCoachTimelineRepository(store),
            compaction: new ConversationCompactionScheduler({
              localDay: () => "1998-03-09",
              onError: () => undefined,
            }),
            timezone: () => "UTC",
            now: () => clock.now,
          }),
          store,
          timezone: () => "UTC",
          now: () => clock.now,
        });
        posted.cards = cards;
        const proactive = createProactiveCards({
          store,
          cards,
          identity: {
            deviceId: async () => "sync-problem-device",
            newUlid: () => `${"0".repeat(25)}U`,
            hlcStamp: () => ({ physicalMs: clock.now, counter: 0 }),
          },
          coachText: {
            available: () => false,
            writeMorningCheck: async () => "unused",
            writeWeekReview: async () => "unused",
          },
          todayDateKey: () => dateKeyOfMsIn(() => "UTC")(clock.now),
          dateKeyOfMs: dateKeyOfMsIn(() => "UTC"),
          now: () => clock.now,
          timezone: () => "UTC",
          credentialRejected: () => false,
          rideDebriefsAfterSync: async () => undefined,
          enabled: true,
          closing: () => false,
        });
        runtime.runWindowAfter = proactive.afterSync(
          runtime.runWindowAfter.bind(runtime),
          (window) => window.legacySucceeded,
        );
      },
    );
    const open = () => posted.cards?.openCard("card:sync-problem:");
    expect((await coach.sync()).resolved).toBe(true);
    expect(await open()).toBeNull();

    clock.now += 25 * 60 * 60_000;
    intervals.activities = "fails";
    const failed = await coach.sync();
    expect(failed.resolved && failed.referenceSucceeded).toBe(false);
    const cardId = syncProblemCardId(clock.now);
    expect(await open()).toBe(cardId);

    intervals.activities = "listed";
    expect(await coach.sync()).toMatchObject({ resolved: true, referenceSucceeded: true });
    expect(await open()).toBeNull();
    expect(await posted.cards?.has(cardResolvedEntryId(cardId))).toBe(true);
    await coach.store.close();
  });
});
