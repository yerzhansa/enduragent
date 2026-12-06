import { describe, expect, it, onTestFinished, vi } from "vitest";
import {
  PlanCalendarRpcResultSchema,
  rideDebriefCardId,
  type PlanCalendarRpcParams,
} from "@enduragent/coach-contract";
import { ConversationCompactionScheduler } from "@enduragent/engine";
import type { CoachTextFacts } from "@enduragent/engine/coach-text-writer";
import {
  createPlanRepository,
  createPlanWorkoutMatchRepository,
  type PlanWorkoutRecord,
} from "@enduragent/kernel/planning";
import { createCoachTimelineRepository, runMigrations } from "@enduragent/kernel/store";
import { MIGRATIONS } from "@enduragent/kernel/store/migrations";
import { openSqliteStorage } from "@enduragent/kernel-node/sqlite";
import { createMemoryPlanCalendar } from "../../../apps/desktop/tests/helpers/plan-calendar-fake.js";
import { createFakeRideFiles } from "../../../apps/desktop/tests/helpers/ride-file-fake.js";
import { createCoachCards, type CoachCards } from "../src/coach-timeline/cards.js";
import { SqliteConversationStore } from "../src/coach-timeline/sqlite-conversation-store.js";
import { createPlanCalendarOperations } from "../src/plan-calendar-operations.js";
import { createProactiveCards } from "../src/proactive-cards/wiring.js";
import type { RideVerdictModel } from "../src/plan-calendar-review.js";
import { reviewRideExternal, seedReviewRide } from "./helpers/review-ride.js";
import { NO_PLAN_CHANGES } from "./helpers/no-plan-changes.js";

const MONDAY = 19980112;
const TODAY = 19980114;
const YESTERDAY = 19980113;
const PLAN_ID = `${"0".repeat(25)}P`;
const NOW_MS = Date.parse("1998-01-14T18:05:00Z");

function rideKey(index: number): string {
  return String(index).repeat(64);
}

function workoutId(index: number): string {
  return `${"0".repeat(24)}${String(10 + index)}`;
}

function planWorkout(index: number, dateKey: number): PlanWorkoutRecord {
  return {
    id: workoutId(index),
    planId: PLAN_ID,
    dateKey,
    sport: "Ride",
    name: `Endurance ${index}`,
    durationS: 3_600,
    structureJson: "{}",
    origin: "coach",
    deviceId: "test-device",
    hlcPhysicalMs: 1,
    hlcCounter: 0,
  };
}

interface Pending {
  readonly facts: CoachTextFacts;
  resolve(text: string): void;
  reject(error: Error): void;
}

async function harness(
  workouts: readonly PlanWorkoutRecord[] = [planWorkout(1, MONDAY)],
  options: { readonly refusePosts?: boolean } = {},
) {
  const store = openSqliteStorage(":memory:");
  await runMigrations(store, MIGRATIONS);
  onTestFinished(async () => {
    await store.close();
  });
  const pending: Pending[] = [];
  const model: RideVerdictModel = {
    available: () => true,
    writeCoachText: (facts) =>
      new Promise<string>((resolve, reject) => {
        pending.push({ facts, resolve, reject });
      }),
  };
  const conversation = await SqliteConversationStore.open({
    repository: createCoachTimelineRepository(store),
    compaction: new ConversationCompactionScheduler({
      localDay: () => "1998-01-14",
      onError: () => undefined,
    }),
    timezone: () => "UTC",
    now: () => NOW_MS,
  });
  const timelineCards = createCoachCards({
    conversation,
    store,
    timezone: () => "UTC",
    now: () => NOW_MS,
  });
  let refusing = options.refusePosts === true;
  const refusedPosts: string[] = [];
  const cards: CoachCards = {
    ...timelineCards,
    post: async (cardId, card) => {
      if (!refusing) return timelineCards.post(cardId, card);
      refusedPosts.push(cardId);
    },
  };
  let sequence = 500;
  const rideFiles = createFakeRideFiles();
  const operations = createPlanCalendarOperations({
    store,
    calendar: { mirror: createMemoryPlanCalendar().mirror, rideFile: rideFiles.port },
    identity: {
      deviceId: async () => "debrief-test-device",
      newUlid: () => String(++sequence).padStart(26, "0"),
      hlcStamp: () => ({ physicalMs: NOW_MS, counter: ++sequence }),
    },
    changes: NO_PLAN_CHANGES,
    todayDateKey: () => TODAY,
    now: () => NOW_MS,
    calendarConnected: () => true,
    dateKeyOfMs: () => TODAY,
    changed: async () => undefined,
    drainIdle: async () => undefined,
    coachText: model,
    cards,
  });
  await createPlanRepository(store).replace(
    {
      id: PLAN_ID,
      originId: null,
      name: "Synthetic base",
      primaryGoal: "Ride longer",
      startDateKey: MONDAY,
      targetDateKey: null,
      status: "active",
      kind: "full_plan",
      totalWeeks: 12,
      weekStartDay: 1,
      structureJson: "{}",
      createdAtMs: 1,
      updatedAtMs: 1,
      deviceId: "test-device",
      hlcPhysicalMs: 1,
      hlcCounter: 0,
    },
    [...workouts],
  );
  await store.run(
    `INSERT INTO planning_plan (plan_id,status,version,current_revision_number,activated_at_ms,updated_at_ms,device_id,hlc_physical_ms,hlc_counter)
     VALUES (?,'active',1,1,1,1,'test-device',1,0)`,
    [PLAN_ID],
  );
  const call = async (request: PlanCalendarRpcParams) =>
    PlanCalendarRpcResultSchema.parse(await operations["plan.calendar"](request));
  const verdictOf = async (activityId: string) => {
    const result = await call({ action: "read-review", activityId });
    return result.status === "review" ? result.review.verdict.state : result.status;
  };
  const cardEntries = async () =>
    (await store.all("SELECT id FROM coach_timeline_entry WHERE kind='card' ORDER BY seq")) as {
      id: string;
    }[];
  return {
    store,
    pending,
    cards,
    refusedPosts,
    acceptPosts: () => {
      refusing = false;
    },
    rideFiles,
    call,
    verdictOf,
    cardEntries,
    afterSync: () => operations.afterSync(),
    postKept: () => operations.postKept(),
    ride: (index: number, dateKey: number, dated = false) =>
      seedReviewRide(store, rideKey(index), dateKey, { watts: 181, heartRate: 142, dated }),
    match: (index: number, planWorkout: number, dateKey: number, decision: "suggested") =>
      createPlanWorkoutMatchRepository(store).observe({
        id: `${"0".repeat(24)}M${index}`,
        planId: PLAN_ID,
        planWorkoutId: workoutId(planWorkout),
        activityId: rideKey(index),
        providerActivityId: null,
        providerEventId: null,
        source: "heuristic",
        decision,
        activityDateKey: dateKey,
        activitySport: "cycling",
        activityDurationS: 3_540,
        observedAtMs: 1,
        decidedAtMs: null,
        deviceId: "test-device",
        hlcPhysicalMs: 1,
        hlcCounter: 0,
      }),
  };
}

type Harness = Awaited<ReturnType<typeof harness>>;

async function posted(h: Harness, index: number): Promise<boolean> {
  return h.cards.has(rideDebriefCardId(rideKey(index)));
}

async function startProactiveCards(h: Awaited<ReturnType<typeof harness>>): Promise<void> {
  const proactive = createProactiveCards({
    store: h.store,
    cards: h.cards,
    identity: {
      deviceId: async () => "debrief-test-device",
      newUlid: () => `${"0".repeat(25)}U`,
      hlcStamp: () => ({ physicalMs: NOW_MS, counter: 0 }),
    },
    coachText: {
      available: () => false,
      writeMorningCheck: async () => "unused",
      writeWeekReview: async () => "unused",
    },
    credentialRejected: () => false,
    todayDateKey: () => TODAY,
    dateKeyOfMs: () => TODAY,
    now: () => NOW_MS,
    timezone: () => "UTC",
    rideDebriefs: { afterSync: async () => undefined, postKept: () => h.postKept() },
    enabled: true,
    closing: () => false,
    scheduler: {
      nowEpochMs: () => NOW_MS,
      setTimeout: (() => ({ unref: () => undefined })) as unknown as typeof setTimeout,
      clearTimeout: () => undefined,
    },
  });
  onTestFinished(() => proactive.close());
  proactive.start();
  await proactive.settled();
}

describe("the ride debrief card", () => {
  it("posts one debrief for a ride that two syncs bring, with its stored facts and the kept verdict", async () => {
    const h = await harness();
    await h.ride(1, TODAY);

    await h.afterSync();
    await vi.waitFor(() => expect(h.pending).toHaveLength(1));
    expect(await h.verdictOf(rideKey(1))).toBe("writing");
    h.pending[0]?.resolve("Steady from start to finish.");
    await vi.waitFor(async () => expect(await posted(h, 1)).toBe(true));
    await h.afterSync();

    expect(h.pending).toHaveLength(1);
    expect(await h.cardEntries()).toEqual([{ id: rideDebriefCardId(rideKey(1)) }]);
    const row = await h.store.get(
      "SELECT display_json, model_json FROM coach_timeline_entry WHERE kind='card'",
    );
    expect(JSON.parse(String(row?.display_json)).card).toEqual({
      cardType: "ride-debrief",
      activityId: rideKey(1),
      title: { name: "Synthetic road ride", durationS: 3_540, distanceM: 24_100 },
      facts: { load: 52, intensity: null, averagePowerW: 181, averageHeartRateBpm: 142 },
      body: "Steady from start to finish.",
      actions: ["open-activity-review"],
    });
    expect(JSON.parse(String(row?.model_json))).toEqual([
      {
        role: "user",
        content:
          "[Card 14 Jan 18:05] The app showed the athlete a ride debrief for Synthetic road ride (59 min, 24 km): load 52, avg power 181 W, avg HR 142 bpm. Your verdict: Steady from start to finish.",
        ts: "1998-01-14T18:05:00.000Z",
      },
    ]);
    const trigger = await h.store.get("SELECT verdict_trigger FROM activity_review");
    expect(trigger).toEqual({ verdict_trigger: "synced" });
  });

  it("waits for a ride awaiting match confirmation and posts once the athlete confirms it", async () => {
    const h = await harness([planWorkout(1, MONDAY), planWorkout(2, TODAY)]);
    await h.ride(1, TODAY);
    await h.match(1, 2, TODAY, "suggested");

    await h.afterSync();
    expect(h.pending).toHaveLength(0);
    expect(await h.verdictOf(rideKey(1))).toBe("not-written");
    expect(await posted(h, 1)).toBe(false);

    await h.call({
      action: "decide-ride",
      planId: PLAN_ID,
      activityId: rideKey(1),
      expected: { kind: "suggested", planWorkoutId: workoutId(2) },
      decision: { kind: "confirm", planWorkoutId: workoutId(2) },
    });
    await vi.waitFor(() => expect(h.pending).toHaveLength(1));
    h.pending[0]?.resolve("Matched and steady.");
    await vi.waitFor(async () => expect(await posted(h, 1)).toBe(true));
    const row = await h.store.get(
      "SELECT display_json FROM coach_timeline_entry WHERE kind='card'",
    );
    expect(JSON.parse(String(row?.display_json)).card.title.name).toBe("Endurance 2");
  });

  it("posts nothing for a ride dated before yesterday, even after Activity review writes its verdict", async () => {
    const h = await harness();
    await h.ride(1, MONDAY);

    await h.afterSync();
    expect(h.pending).toHaveLength(0);
    await h.call({
      action: "write-verdict",
      activityId: rideKey(1),
      event: "opens",
      expected: { state: "not-written", replies: 0 },
    });
    await vi.waitFor(() => expect(h.pending).toHaveLength(1));
    h.pending[0]?.resolve("An older ride.");
    await vi.waitFor(async () => expect(await h.verdictOf(rideKey(1))).toBe("kept"));

    expect(await h.cardEntries()).toEqual([]);
  });

  it("posts the debrief for yesterday's ride whatever wrote its verdict", async () => {
    const h = await harness();
    await h.ride(1, YESTERDAY);
    await h.call({
      action: "write-verdict",
      activityId: rideKey(1),
      event: "opens",
      expected: { state: "not-written", replies: 0 },
    });
    await vi.waitFor(() => expect(h.pending).toHaveLength(1));
    h.pending[0]?.resolve("Yesterday went well.");
    await vi.waitFor(async () => expect(await posted(h, 1)).toBe(true));
  });

  it("writes at most three synced verdicts a local day and leaves the fourth ride to Activity review", async () => {
    const h = await harness();
    await h.ride(1, TODAY);
    await h.ride(2, TODAY);
    await h.ride(3, YESTERDAY);
    await h.ride(4, YESTERDAY);

    await h.afterSync();
    await vi.waitFor(() => expect(h.pending).toHaveLength(3));
    for (const entry of h.pending) entry.resolve("Steady.");
    await vi.waitFor(async () => expect(await h.cardEntries()).toHaveLength(3));
    await h.afterSync();

    expect(h.pending).toHaveLength(3);
    expect(await h.verdictOf(rideKey(4))).toBe("not-written");
    expect(await posted(h, 4)).toBe(false);
    const synced = await h.store.all(
      "SELECT activity_id, local_day FROM activity_review_synced ORDER BY activity_id",
    );
    expect(synced).toEqual([
      { activity_id: rideKey(1), local_day: "1998-01-14" },
      { activity_id: rideKey(2), local_day: "1998-01-14" },
      { activity_id: rideKey(3), local_day: "1998-01-14" },
    ]);
  });

  it("posts a kept debrief whose card was refused once a later sync runs, without writing the verdict again (G1)", async () => {
    const h = await harness(undefined, { refusePosts: true });
    await h.ride(1, TODAY);
    await h.afterSync();
    await vi.waitFor(() => expect(h.pending).toHaveLength(1));
    h.pending[0]?.resolve("Steady from start to finish.");
    await vi.waitFor(() => expect(h.refusedPosts).toEqual([rideDebriefCardId(rideKey(1))]));
    expect(await h.verdictOf(rideKey(1))).toBe("kept");

    h.acceptPosts();
    await h.afterSync();

    expect({ writes: h.pending.length, posted: await posted(h, 1) }).toEqual({
      writes: 1,
      posted: true,
    });
  });

  it("posts a kept debrief the move held back as soon as proactive cards start (G1)", async () => {
    const h = await harness(undefined, { refusePosts: true });
    await h.ride(1, TODAY);
    await h.afterSync();
    await vi.waitFor(() => expect(h.pending).toHaveLength(1));
    h.pending[0]?.resolve("Steady from start to finish.");
    await vi.waitFor(() => expect(h.refusedPosts).toEqual([rideDebriefCardId(rideKey(1))]));

    h.acceptPosts();
    await startProactiveCards(h);

    expect({ writes: h.pending.length, posted: await posted(h, 1) }).toEqual({
      writes: 1,
      posted: true,
    });
  });

  it("writes no verdict when proactive cards start, for a ride that has none yet (G1)", async () => {
    const h = await harness();
    await h.ride(1, TODAY);

    await startProactiveCards(h);

    expect({ writes: h.pending.length, posted: await posted(h, 1) }).toEqual({
      writes: 0,
      posted: false,
    });
  });

  it("posts no card when the verdict fails, and a later sync does not try again", async () => {
    const h = await harness();
    await h.ride(1, TODAY);

    await h.afterSync();
    await vi.waitFor(() => expect(h.pending).toHaveLength(1));
    h.pending[0]?.reject(new Error("provider down"));
    await vi.waitFor(async () => expect(await h.verdictOf(rideKey(1))).toBe("failed"));
    await h.afterSync();

    expect(h.pending).toHaveLength(1);
    expect(await h.cardEntries()).toEqual([]);
  });

  it("checks intervals.icu for a waiting ride's file after a sync, then writes its verdict", async () => {
    const h = await harness();
    await h.ride(1, TODAY, true);
    const external = reviewRideExternal(rideKey(1), TODAY);
    h.rideFiles.sendStreams(external, {
      time: Array.from({ length: 600 }, (_, second) => second),
      watts: Array.from({ length: 600 }, () => 180),
    });

    await h.afterSync();

    expect(h.rideFiles.streamRequests).toEqual([external]);
    await vi.waitFor(() => expect(h.pending).toHaveLength(1));
    expect(h.pending[0]?.facts.ride.recorded).toBe("file");
  });

  it("leaves a ride whose file has not reached intervals.icu for a later sync", async () => {
    const h = await harness();
    await h.ride(1, TODAY, true);

    await h.afterSync();

    expect(h.rideFiles.streamRequests).toEqual([reviewRideExternal(rideKey(1), TODAY)]);
    expect(h.pending).toHaveLength(0);
    expect(await h.verdictOf(rideKey(1))).toBe("not-written");
    expect(await h.cardEntries()).toEqual([]);
  });
});
