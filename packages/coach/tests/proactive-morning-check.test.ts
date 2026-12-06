import { describe, expect, it, onTestFinished, vi } from "vitest";
import { morningCheckCardId, type MorningCheckCard } from "@enduragent/coach-contract";
import { ConversationCompactionScheduler } from "@enduragent/engine";
import type { MorningCheckWriterFacts } from "@enduragent/engine/coach-text-writer";
import { createPlanRepository, type PlanWorkoutRecord } from "@enduragent/kernel/planning";
import { createCoachTimelineRepository, runMigrations } from "@enduragent/kernel/store";
import { MIGRATIONS } from "@enduragent/kernel/store/migrations";
import { openSqliteStorage } from "@enduragent/kernel-node/sqlite";
import { createCoachCards } from "../src/coach-timeline/cards.js";
import { SqliteConversationStore } from "../src/coach-timeline/sqlite-conversation-store.js";
import { dateKeyOfMsIn } from "../src/plan-calendar-operations.js";
import { localMinutesOf, morningCheckMoment } from "../src/proactive-cards/morning-check.js";
import { createProactiveCards } from "../src/proactive-cards/wiring.js";

const TIMEZONE = "Europe/Berlin";
const PLAN_ID = `${"0".repeat(25)}P`;
const MONDAY = 19980309;
const TODAY = 19980311;
const WORKOUT_ID = `${"0".repeat(24)}11`;

function at(localTime: string, day = "1998-03-11"): number {
  return Date.parse(`${day}T${localTime}:00+01:00`);
}

function planWorkout(dateKey: number, id = WORKOUT_ID, durationS = 5_400): PlanWorkoutRecord {
  return {
    id,
    planId: PLAN_ID,
    dateKey,
    sport: "Ride",
    name: "Sweet spot 3 x 12",
    durationS,
    structureJson: "{}",
    origin: "coach",
    deviceId: "test-device",
    hlcPhysicalMs: 1,
    hlcCounter: 0,
  };
}

interface Morning {
  readonly hrv?: number | null;
  readonly sleepS?: number | null;
  readonly restingHr?: number | null;
  readonly fitness?: number | null;
  readonly fatigue?: number | null;
}

type Writer = (facts: MorningCheckWriterFacts, signal: AbortSignal) => Promise<string>;

async function harness(
  options: {
    readonly startsAt?: number;
    readonly workouts?: readonly PlanWorkoutRecord[];
    readonly writer?: Writer;
    readonly available?: boolean;
    readonly writerDeadlineMs?: number;
    readonly enabled?: boolean;
  } = {},
) {
  const store = openSqliteStorage(":memory:");
  await runMigrations(store, MIGRATIONS);
  let now = options.startsAt ?? at("06:00");
  const timers: { run: () => void; dueAt: number }[] = [];
  const conversation = await SqliteConversationStore.open({
    repository: createCoachTimelineRepository(store),
    compaction: new ConversationCompactionScheduler({
      localDay: () => "1998-03-11",
      onError: () => undefined,
    }),
    timezone: () => TIMEZONE,
    now: () => now,
  });
  const cards = createCoachCards({ conversation, store, timezone: () => TIMEZONE, now: () => now });
  const writeMorningCheck = vi.fn<Writer>(
    options.writer ?? (async () => "Ride it, but hold the low end of each rep."),
  );
  const dateKeyOfMs = dateKeyOfMsIn(() => TIMEZONE);
  const proactive = createProactiveCards({
    store,
    cards,
    identity: {
      deviceId: async () => "morning-check-device",
      newUlid: () => `${"0".repeat(25)}U`,
      hlcStamp: () => ({ physicalMs: now, counter: 0 }),
    },
    coachText: {
      available: () => options.available ?? true,
      writeMorningCheck,
      writeWeekReview: async () => "unused",
    },
    credentialRejected: () => false,
    todayDateKey: () => dateKeyOfMs(now),
    dateKeyOfMs,
    now: () => now,
    timezone: () => TIMEZONE,
    ...(options.writerDeadlineMs === undefined
      ? {}
      : { writerDeadlineMs: options.writerDeadlineMs }),
    rideDebriefs: { afterSync: async () => undefined, postKept: async () => undefined },
    enabled: options.enabled ?? true,
    closing: () => false,
    scheduler: {
      nowEpochMs: () => now,
      setTimeout: ((run: () => void, delay: number) => {
        timers.push({ run, dueAt: now + delay });
        return { unref: () => undefined };
      }) as unknown as typeof setTimeout,
      clearTimeout: () => undefined,
    },
  });
  onTestFinished(async () => {
    await proactive.close();
    await store.close();
  });
  await createPlanRepository(store).replace(
    {
      id: PLAN_ID,
      originId: null,
      name: "Synthetic spring build",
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
    [...(options.workouts ?? [planWorkout(TODAY)])],
  );
  await store.run(
    `INSERT INTO planning_plan (plan_id,status,version,current_revision_number,activated_at_ms,updated_at_ms,device_id,hlc_physical_ms,hlc_counter)
     VALUES (?,'active',1,1,1,1,'test-device',1,0)`,
    [PLAN_ID],
  );
  const wellness = async (dateKey: number, morning: Morning) => {
    await store.run(
      `INSERT INTO wellness (id, date_key, provenance, source, resting_hr, hrv, sleep_s, fields_json)
       VALUES (?, ?, 'sync', 'intervals-icu', ?, ?, ?, ?)`,
      [
        `wellness-${dateKey}`,
        dateKey,
        morning.restingHr ?? null,
        morning.hrv ?? null,
        morning.sleepS ?? null,
        JSON.stringify({
          source: "intervals-icu",
          load: { fitness: morning.fitness ?? null, fatigue: morning.fatigue ?? null },
        }),
      ],
    );
  };
  const card = async (): Promise<MorningCheckCard | null> => {
    const row = await store.get("SELECT display_json FROM coach_timeline_entry WHERE id=?", [
      morningCheckCardId("1998-03-11"),
    ]);
    return row === undefined ? null : JSON.parse(String(row.display_json)).card;
  };
  return {
    store,
    proactive,
    writeMorningCheck,
    wellness,
    card,
    cardCount: async () =>
      (await store.get("SELECT count(*) AS cards FROM coach_timeline_entry WHERE kind='card'"))
        ?.cards,
    setLocal(localTime: string) {
      now = at(localTime);
    },
    async sync() {
      proactive.start();
      await proactive.afterSync(
        async () => undefined,
        () => true,
      )();
      await proactive.settled();
    },
    async launch() {
      proactive.start();
      await proactive.settled();
    },
    async tick() {
      const timer = timers.shift();
      if (timer === undefined) throw new Error("No scheduled timer");
      now = Math.max(now, timer.dueAt);
      timer.run();
      await vi.waitFor(() => expect(timers).toHaveLength(1));
      return localMinutesOf(now, TIMEZONE);
    },
  };
}

const ARRIVED: Morning = { hrv: 48, sleepS: 23_400, restingHr: 52, fitness: 61.4, fatigue: 70.2 };

describe("when the morning check posts", () => {
  it.each([
    [4 * 60 + 59, true, "too-early"],
    [5 * 60, true, "post"],
    [5 * 60, false, "wait"],
    [8 * 60 + 59, false, "wait"],
    [9 * 60, false, "post"],
    [11 * 60 + 59, false, "post"],
    [12 * 60, true, "too-late"],
  ] as const)("at minute %i with wellness %s it is %s", (minutes, arrived, moment) => {
    expect(morningCheckMoment(minutes, arrived)).toBe(moment);
  });

  it("posts after 05:00 once a sync brings today's wellness, and only once", async () => {
    const h = await harness({ startsAt: at("04:50") });
    await h.wellness(TODAY, ARRIVED);
    await h.sync();
    expect(await h.card()).toBeNull();

    h.setLocal("05:10");
    await h.sync();
    await h.sync();

    expect(await h.card()).toMatchObject({
      localDay: "1998-03-11",
      workout: { planWorkoutId: WORKOUT_ID, name: "Sweet spot 3 x 12", durationS: 5_400 },
      body: "Ride it, but hold the low end of each rep.",
      actions: ["ride-as-planned", "make-it-easier"],
    });
    expect(await h.cardCount()).toBe(1);
    expect(h.writeMorningCheck).toHaveBeenCalledTimes(1);
  });

  it("waits for wellness until 09:00, then the scheduler posts what it has", async () => {
    const h = await harness({ startsAt: at("07:00") });
    await h.launch();
    expect(await h.card()).toBeNull();

    h.setLocal("08:58");
    await h.sync();
    expect(await h.card()).toBeNull();
    expect(await h.tick()).toBe(8 * 60 + 58);
    expect(await h.tick()).toBe(8 * 60 + 59);
    expect(await h.card()).toBeNull();
    expect(await h.tick()).toBe(9 * 60);
    await vi.waitFor(async () => expect(await h.card()).not.toBeNull());

    expect((await h.card())?.facts).toEqual({
      hrv: null,
      sleepS: null,
      form: null,
      restingHeartRateBpm: null,
    });
  });

  it("never posts on a day with no planned workout", async () => {
    const h = await harness({
      startsAt: at("09:30"),
      workouts: [planWorkout(TODAY + 1)],
    });
    await h.wellness(TODAY, ARRIVED);
    await h.launch();
    await h.sync();

    expect(await h.cardCount()).toBe(0);
    expect(h.writeMorningCheck).not.toHaveBeenCalled();
  });

  it("posts nothing outside the desktop daemon", async () => {
    const h = await harness({ startsAt: at("10:30"), enabled: false });
    await h.wellness(TODAY, ARRIVED);
    await h.launch();
    await h.sync();

    expect(await h.cardCount()).toBe(0);
    expect(h.writeMorningCheck).not.toHaveBeenCalled();
  });

  it("posts nothing and asks the writer nothing for a sync before the cards start", async () => {
    const h = await harness({ startsAt: at("10:30") });
    await h.wellness(TODAY, ARRIVED);
    await h.proactive.afterSync(
      async () => undefined,
      () => true,
    )();
    await h.proactive.settled();

    expect(await h.cardCount()).toBe(0);
    expect(h.writeMorningCheck).not.toHaveBeenCalled();
    await h.launch();
    expect(await h.cardCount()).toBe(1);
  });

  it("posts at a launch before noon", async () => {
    const h = await harness({ startsAt: at("10:30") });
    await h.launch();

    expect(await h.card()).toMatchObject({ localDay: "1998-03-11" });
  });

  it("skips the day from noon, at launch or after a sync", async () => {
    const h = await harness({ startsAt: at("12:00") });
    await h.wellness(TODAY, ARRIVED);
    await h.launch();
    h.setLocal("15:00");
    await h.sync();

    expect(await h.cardCount()).toBe(0);
    expect(h.writeMorningCheck).not.toHaveBeenCalled();
  });
});

describe("what the morning check says", () => {
  it("posts the facts with no coach note when the writer fails", async () => {
    const h = await harness({
      startsAt: at("06:30"),
      writer: async () => {
        throw new Error("provider down");
      },
    });
    await h.wellness(TODAY, ARRIVED);
    await h.sync();

    expect(await h.card()).toMatchObject({
      facts: { hrv: { ms: 48 }, sleepS: 23_400, form: -9, restingHeartRateBpm: 52 },
      body: null,
    });
  });

  it("posts the facts with no coach note when the writer misses its deadline or no model is set", async () => {
    let aborted = false;
    const late = await harness({
      startsAt: at("06:30"),
      writerDeadlineMs: 5,
      writer: (_facts, signal) =>
        new Promise<string>(() => {
          signal.addEventListener("abort", () => {
            aborted = true;
          });
        }),
    });
    await late.wellness(TODAY, ARRIVED);
    await late.sync();
    expect(await late.card()).toMatchObject({ body: null });
    expect(aborted).toBe(true);

    const unset = await harness({ startsAt: at("06:30"), available: false });
    await unset.wellness(TODAY, ARRIVED);
    await unset.sync();
    expect(await unset.card()).toMatchObject({ body: null, facts: { restingHeartRateBpm: 52 } });
    expect(unset.writeMorningCheck).not.toHaveBeenCalled();
  });

  it("measures HRV against the 28-day median and leaves missing facts out", async () => {
    const h = await harness({ startsAt: at("06:30") });
    await h.wellness(19980210, { hrv: 120, sleepS: 30_000 });
    for (let day = 0; day < 28; day += 1) {
      const dateKey = Number(
        new Date(Date.UTC(1998, 1, 11 + day)).toISOString().slice(0, 10).replaceAll("-", ""),
      );
      await h.wellness(dateKey, {
        hrv: day % 2 === 0 ? 50 : 60,
        sleepS: 27_000,
        fitness: 60,
        fatigue: 55,
      });
    }
    await h.wellness(TODAY, { hrv: 44, sleepS: null, restingHr: null, fitness: 58, fatigue: 66 });
    await h.sync();

    expect((await h.card())?.facts).toEqual({
      hrv: { ms: 44, changePercent: -20 },
      sleepS: null,
      form: -8,
      restingHeartRateBpm: null,
    });
    expect(h.writeMorningCheck.mock.calls[0]?.[0]).toEqual({
      today: "1998-03-11",
      workout: { name: "Sweet spot 3 x 12", durationS: 5_400 },
      facts: {
        hrvMs: { today: 44, usual: 55 },
        sleepS: { today: null, usual: 27_000 },
        form: { today: -8, usual: 5 },
        restingHeartRateBpm: { today: null, usual: null },
      },
      recentLoad: [
        { date: "1998-03-08", load: null },
        { date: "1998-03-09", load: null },
        { date: "1998-03-10", load: null },
      ],
    });
  });
});
