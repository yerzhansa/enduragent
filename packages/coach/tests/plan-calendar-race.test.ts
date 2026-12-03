import { describe, expect, it, onTestFinished } from "vitest";
import { canonicalJson } from "@enduragent/kernel/archive";
import {
  PlanCalendarRpcResultSchema,
  type PlanCalendarRpcParams,
} from "@enduragent/coach-contract";
import { encodeStream } from "@enduragent/kernel/ingest";
import {
  createPlanRepository,
  createPlanWorkoutMatchRepository,
  type PlanWorkoutRecord,
} from "@enduragent/kernel/planning";
import { runMigrations } from "@enduragent/kernel/store";
import { MIGRATIONS } from "@enduragent/kernel/store/migrations";
import { openSqliteStorage } from "@enduragent/kernel-node/sqlite";
import { createMemoryPlanCalendar } from "../../../apps/desktop/tests/helpers/plan-calendar-fake.js";
import { createPlanCalendarOperations } from "../src/plan-calendar-operations.js";
import { RIDE_FILE_SUMMARY, seedIntervalsActivity } from "./helpers/intervals-activity-record.js";
import { NO_PLAN_CHANGES } from "./helpers/no-plan-changes.js";

const MONDAY = 19980105;
const IMPORTANT_DAY = 19980110;
const TRAINING_DAY = 19980111;
const EVENT_DAY = 19980117;
const LAST_DAY = 19980118;
const PLAN_ID = `${"0".repeat(25)}P`;
const ENDURANCE = `${"0".repeat(24)}11`;
const GOAL = `${"0".repeat(24)}12`;
const IMPORTANT = `${"0".repeat(24)}13`;
const TRAINING = `${"0".repeat(24)}14`;
const RACE_RIDE = "a".repeat(64);
const SHORT_RIDE = "b".repeat(64);
const HOUR = 3_600;

type Goal =
  | { readonly kind: "event"; readonly name: string; readonly date: string }
  | { readonly kind: "fitness"; readonly weeks: 4 };

const EVENT_GOAL: Goal = { kind: "event", name: "Local cycling event", date: "1998-01-17" };

function planWorkout(
  id: string,
  dateKey: number,
  durationS: number,
  structure: Record<string, unknown>,
): PlanWorkoutRecord {
  return {
    id,
    planId: PLAN_ID,
    dateKey,
    sport: "Ride",
    name: typeof structure.name === "string" ? structure.name : "Endurance",
    durationS,
    structureJson: canonicalJson(structure),
    origin: "coach",
    deviceId: "test-device",
    hlcPhysicalMs: 1,
    hlcCounter: 0,
  };
}

async function harness(options: { readonly goal?: Goal; readonly today?: number } = {}) {
  const store = openSqliteStorage(":memory:");
  await runMigrations(store, MIGRATIONS);
  onTestFinished(async () => {
    await store.close();
  });
  let sequence = 500;
  const today = options.today ?? LAST_DAY;
  const operations = createPlanCalendarOperations({
    store,
    calendar: createMemoryPlanCalendar(),
    identity: {
      deviceId: async () => "race-test-device",
      newUlid: () => String(++sequence).padStart(26, "0"),
      hlcStamp: () => ({ physicalMs: 884_995_200_000, counter: ++sequence }),
    },
    changes: NO_PLAN_CHANGES,
    todayDateKey: () => today,
    now: () => 884_995_200_000,
    calendarConnected: () => true,
    dateKeyOfMs: () => today,
    changed: async () => undefined,
    drainIdle: async () => undefined,
    logger: { warn: () => undefined },
  });
  await createPlanRepository(store).replace(
    {
      id: PLAN_ID,
      originId: null,
      name: "Local cycling event",
      primaryGoal: "Ride the event",
      startDateKey: MONDAY,
      targetDateKey: LAST_DAY,
      status: "active",
      kind: "short_race_preparation",
      totalWeeks: 2,
      weekStartDay: 1,
      structureJson: "{}",
      createdAtMs: 1,
      updatedAtMs: 1,
      deviceId: "test-device",
      hlcPhysicalMs: 1,
      hlcCounter: 0,
    },
    [
      planWorkout(ENDURANCE, MONDAY + 1, HOUR, { kind: "endurance", name: "Endurance" }),
      planWorkout(IMPORTANT, IMPORTANT_DAY, 2_700, {
        kind: "event",
        name: "Spring classic",
        supportingEventId: "spring-classic",
      }),
      planWorkout(TRAINING, TRAINING_DAY, 2_700, {
        kind: "event",
        name: "Club crit",
        supportingEventId: "club-crit",
      }),
      planWorkout(GOAL, EVENT_DAY, HOUR, {
        id: "w2-main-goal",
        kind: "event",
        name: "Local cycling event",
      }),
    ],
  );
  await store.run(
    `INSERT INTO planning_plan (plan_id,status,version,current_revision_number,activated_at_ms,updated_at_ms,device_id,hlc_physical_ms,hlc_counter)
     VALUES (?,'active',1,1,1,1,'test-device',1,0)`,
    [PLAN_ID],
  );
  await store.run(
    `INSERT INTO plan_revision (id,plan_id,revision_number,parent_revision_number,source_kind,source_id,snapshot_json,fingerprint,created_at_ms,device_id,hlc_physical_ms,hlc_counter)
     VALUES (?,?,1,NULL,'activation',?,?,?,1,'test-device',1,0)`,
    [
      `${"0".repeat(25)}R`,
      PLAN_ID,
      `${"0".repeat(25)}C`,
      canonicalJson({
        goal: options.goal ?? EVENT_GOAL,
        supportingEvents: [
          {
            id: "spring-classic",
            name: "Spring classic",
            date: "1998-01-10",
            role: "Important",
            source: { kind: "manual" },
          },
          {
            id: "club-crit",
            name: "Club crit",
            date: "1998-01-11",
            role: "Training",
            source: { kind: "manual" },
          },
        ],
      }),
      "f".repeat(64),
    ],
  );
  const ride = async (
    key: string,
    dateKey: number,
    seconds: number,
    stream?: { readonly ftp: number | null; readonly watts: (offsetS: number) => number },
  ) => {
    const day = String(dateKey);
    const start =
      Date.parse(`${day.slice(0, 4)}-${day.slice(4, 6)}-${day.slice(6, 8)}T07:00:00Z`) / 1000;
    await store.run(
      "INSERT INTO workout (workout_key, start_utc, tz_offset_s, name, dedup_cluster_id) VALUES (?, ?, 3600, NULL, ?)",
      [key, start, key],
    );
    await store.run(
      `INSERT INTO session (session_key, workout_key, session_seq, sport, sub_sport, start_utc, tz_offset_s,
        local_date_key, moving_s, distance_m, is_transition, summary_json)
       VALUES (?, ?, 0, 'cycling', 'road', ?, 3600, ?, ?, 142000, 0, ?)`,
      [key, key, start, dateKey, seconds, RIDE_FILE_SUMMARY],
    );
    if (stream === undefined) return;
    if (stream.ftp !== null) {
      await seedIntervalsActivity(store, {
        sessionKey: key,
        externalId: `i${key.slice(0, 6)}${dateKey}`,
        startS: start,
        activity: { icu_ftp: stream.ftp },
      });
    }
    const offsets = Array.from({ length: seconds }, (_, offset) => offset);
    const channels: [string, "time" | "value", number[]][] = [
      ["time", "time", offsets.map((offset) => start + offset)],
      ["power", "value", offsets.map((offset) => stream.watts(offset))],
    ];
    for (const [index, [channel, kind, values]] of channels.entries()) {
      const encoded = encodeStream(kind, values);
      await store.run(
        "INSERT INTO stream (stream_key, session_key, channel, encoding, sample_rate, n, data) VALUES (?, ?, ?, ?, NULL, ?, ?)",
        [`${key.slice(0, 63)}${index}`, key, channel, encoded.encoding, encoded.n, encoded.data],
      );
    }
  };
  let matchSequence = 0;
  const confirm = (planWorkoutId: string, activityId: string, dateKey: number, seconds: number) =>
    createPlanWorkoutMatchRepository(store).observe({
      id: `${"0".repeat(24)}M${++matchSequence}`,
      planId: PLAN_ID,
      planWorkoutId,
      activityId,
      providerActivityId: null,
      providerEventId: null,
      source: "heuristic",
      decision: "confirmed",
      activityDateKey: dateKey,
      activitySport: "cycling",
      activityDurationS: seconds,
      observedAtMs: 1,
      decidedAtMs: 1,
      deviceId: "test-device",
      hlcPhysicalMs: 1,
      hlcCounter: 0,
    });
  const call = async (request: PlanCalendarRpcParams) =>
    PlanCalendarRpcResultSchema.parse(await operations["plan.calendar"](request));
  const calendar = async () => {
    const read = await call({ action: "read", startDateKey: MONDAY, endDateKey: LAST_DAY });
    if (read.status !== "calendar" || read.plan === null) throw new Error("Expected a Plan");
    return read.plan;
  };
  const rides = async () => {
    const read = await call({ action: "rides", startDateKey: MONDAY, endDateKey: today });
    if (read.status !== "rides") throw new Error("Expected rides");
    return read.rides;
  };
  const next = async () => {
    const read = await call({ action: "rides", startDateKey: MONDAY, endDateKey: today });
    if (read.status !== "rides") throw new Error("Expected rides");
    return read.nextWorkout;
  };
  const detail = async (activityId: string) => {
    const read = await call({ action: "ride-plan-detail", activityId, open: true });
    if (read.status !== "ride-plan-detail") throw new Error("Expected a ride plan detail");
    return read.detail;
  };
  return { ride, confirm, calendar, rides, next, detail };
}

describe("the race read", () => {
  it("names each event's role from the Plan's Draft: the goal, Important and Training", async () => {
    const test = await harness();
    const workouts = (await test.calendar()).workouts;
    expect(Object.fromEntries(workouts.map((workout) => [workout.id, workout.race]))).toEqual({
      [ENDURANCE]: undefined,
      [IMPORTANT]: "important",
      [TRAINING]: "training",
      [GOAL]: "goal",
    });
  });

  it("puts the race at the Event's date from the Draft goal, not at the Plan's last day", async () => {
    const event = await harness();
    expect((await event.calendar()).targetDateKey).toBe(EVENT_DAY);
    const fitness = await harness({ goal: { kind: "fitness", weeks: 4 } });
    expect((await fitness.calendar()).targetDateKey).toBeNull();
  });

  it("calls the ride confirmed to an event Race in the rides read and on the Calendar, and keeps another ride that day Extra", async () => {
    const test = await harness();
    await test.ride(RACE_RIDE, EVENT_DAY, 4 * HOUR + 52 * 60);
    await test.ride(SHORT_RIDE, EVENT_DAY, 30 * 60);
    await test.confirm(GOAL, RACE_RIDE, EVENT_DAY, 4 * HOUR + 52 * 60);
    await test.ride("c".repeat(64), TRAINING_DAY, 50 * 60);
    await test.confirm(TRAINING, "c".repeat(64), TRAINING_DAY, 50 * 60);
    const rides = await test.rides();
    const byId = new Map(rides.map((ride) => [ride.activityId, ride.match]));
    expect(byId.get(RACE_RIDE)).toMatchObject({
      kind: "confirmed",
      planWorkoutId: GOAL,
      outcome: "race",
    });
    expect(byId.get("c".repeat(64))).toMatchObject({ kind: "confirmed", outcome: "race" });
    expect(byId.get(SHORT_RIDE)).toEqual({ kind: "none" });
    expect(rides.find((ride) => ride.activityId === SHORT_RIDE)?.plan?.trainingWeek).toBe(2);
    const plan = await test.calendar();
    expect(plan.workouts.find((workout) => workout.id === GOAL)?.outcome).toEqual({
      kind: "race",
      activityId: RACE_RIDE,
      actualDurationS: 4 * HOUR + 52 * 60,
    });
    expect(plan.weeks.map((week) => week.doneS)).toEqual([50 * 60, 4 * HOUR + 52 * 60]);
  });

  it("reads Moved to the ride's day on the Calendar for a race ridden the day before, and Race in the rides read", async () => {
    const test = await harness();
    const dayBefore = EVENT_DAY - 1;
    await test.ride(RACE_RIDE, dayBefore, 4 * HOUR + 52 * 60);
    await test.confirm(GOAL, RACE_RIDE, dayBefore, 4 * HOUR + 52 * 60);
    const goal = (await test.calendar()).workouts.find((workout) => workout.id === GOAL);
    expect(goal?.outcome).toEqual({ kind: "moved", activityId: RACE_RIDE, toDateKey: dayBefore });
    expect(goal?.race).toBe("goal");
    const race = (await test.rides()).find((ride) => ride.activityId === RACE_RIDE);
    expect(race?.match).toMatchObject({
      kind: "confirmed",
      planWorkoutId: GOAL,
      dateKey: EVENT_DAY,
      outcome: "race",
    });
    expect(await test.detail(RACE_RIDE)).toMatchObject({ kind: "race", role: "goal" });
  });

  it("keeps the event-day suggestion: the longest ride is asked about, never confirmed by itself", async () => {
    const test = await harness();
    await test.ride(SHORT_RIDE, EVENT_DAY, 30 * 60);
    await test.ride(RACE_RIDE, EVENT_DAY, 4 * HOUR + 52 * 60);
    const goal = (await test.calendar()).workouts.find((workout) => workout.id === GOAL);
    expect(goal?.outcome).toMatchObject({ kind: "is-this-it", activityId: RACE_RIDE });
    expect(goal?.race).toBe("goal");
    const race = (await test.rides()).find((ride) => ride.activityId === RACE_RIDE);
    expect(race?.match).toMatchObject({ kind: "suggested", planWorkoutId: GOAL });
    expect(await test.detail(RACE_RIDE)).toEqual({ kind: "not-confirmed" });
  });

  it("names the race's role on the ride's match and on the other workouts, and on no Plan Workout", async () => {
    const test = await harness();
    await test.ride(RACE_RIDE, EVENT_DAY, 4 * HOUR + 52 * 60);
    await test.ride(SHORT_RIDE, IMPORTANT_DAY, 70 * 60);
    await test.confirm(IMPORTANT, SHORT_RIDE, IMPORTANT_DAY, 70 * 60);
    const rides = await test.rides();
    const race = rides.find((ride) => ride.activityId === RACE_RIDE);
    expect(race?.match).toEqual({
      kind: "suggested",
      planWorkoutId: GOAL,
      name: "Local cycling event",
      dateKey: EVENT_DAY,
      durationS: HOUR,
      race: "goal",
    });
    const important = rides.find((ride) => ride.activityId === SHORT_RIDE);
    expect(important?.match).toMatchObject({ kind: "confirmed", race: "important" });
    expect(
      Object.fromEntries(
        (important?.otherWorkouts ?? []).map((workout) => [workout.planWorkoutId, workout.race]),
      ),
    ).toEqual({ [TRAINING]: "training" });
    const endurance = await harness();
    await endurance.ride(SHORT_RIDE, MONDAY + 1, HOUR);
    await endurance.confirm(ENDURANCE, SHORT_RIDE, MONDAY + 1, HOUR);
    const plain = (await endurance.rides()).find((ride) => ride.activityId === SHORT_RIDE);
    expect(plain?.match).toMatchObject({ kind: "confirmed", planWorkoutId: ENDURANCE });
    expect(plain?.match).not.toHaveProperty("race");
  });

  it("names the next Plan Workout's race role in race week, and none on a plain workout", async () => {
    const raceWeek = await harness({ today: EVENT_DAY - 1 });
    expect(await raceWeek.next()).toEqual({
      planWorkoutId: GOAL,
      name: "Local cycling event",
      dateKey: EVENT_DAY,
      durationS: HOUR,
      race: "goal",
    });
    const supporting = await harness({ today: IMPORTANT_DAY });
    expect(await supporting.next()).toMatchObject({ planWorkoutId: IMPORTANT, race: "important" });
    const plain = await (await harness({ today: MONDAY })).next();
    expect(plain).toMatchObject({ planWorkoutId: ENDURANCE });
    expect(plain).not.toHaveProperty("race");
  });

  it("leaves each race's 60-minute placeholder out of its week's planned total", async () => {
    const test = await harness();
    await test.ride(RACE_RIDE, EVENT_DAY, 4 * HOUR + 52 * 60);
    await test.confirm(GOAL, RACE_RIDE, EVENT_DAY, 4 * HOUR + 52 * 60);
    const weeks = (await test.calendar()).weeks;
    expect(weeks.map((week) => week.plannedS)).toEqual([HOUR, 0]);
    expect(weeks.map((week) => week.doneS)).toEqual([0, 4 * HOUR + 52 * 60]);
  });

  it("gives a confirmed race its role and its power each hour, as % of the ride's FTP", async () => {
    const test = await harness();
    const watts = [219, 216, 210, 196, 184];
    await test.ride(RACE_RIDE, EVENT_DAY, 4 * HOUR + 52 * 60, {
      ftp: 288,
      watts: (offsetS) => watts[Math.floor(offsetS / HOUR)] ?? 0,
    });
    await test.confirm(GOAL, RACE_RIDE, EVENT_DAY, 4 * HOUR + 52 * 60);
    expect(await test.detail(RACE_RIDE)).toEqual({
      kind: "race",
      planWorkoutId: GOAL,
      role: "goal",
      whole: {
        plannedS: HOUR,
        plannedLoad: null,
        doneS: 4 * HOUR + 52 * 60,
        doneLoad: null,
        doneAveragePowerW: null,
        length: { kind: "long", seconds: 3 * HOUR + 52 * 60 },
      },
      power: {
        bar: "hour",
        unit: "percent-of-ftp",
        bars: [
          { startS: 0, endS: HOUR, value: 76 },
          { startS: HOUR, endS: 2 * HOUR, value: 75 },
          { startS: 2 * HOUR, endS: 3 * HOUR, value: 73 },
          { startS: 3 * HOUR, endS: 4 * HOUR, value: 68 },
          { startS: 4 * HOUR, endS: 4 * HOUR + 52 * 60, value: 64 },
        ],
      },
    });
  });

  it("gives a Supporting Event's race its role, in watts when the ride has no FTP, and no bars with no power", async () => {
    const test = await harness();
    await test.ride(RACE_RIDE, IMPORTANT_DAY, 70 * 60, { ftp: null, watts: () => 240 });
    await test.confirm(IMPORTANT, RACE_RIDE, IMPORTANT_DAY, 70 * 60);
    await test.ride(SHORT_RIDE, TRAINING_DAY, 50 * 60);
    await test.confirm(TRAINING, SHORT_RIDE, TRAINING_DAY, 50 * 60);
    expect(await test.detail(RACE_RIDE)).toMatchObject({
      kind: "race",
      role: "important",
      power: {
        bar: "twenty-minutes",
        unit: "watts",
        bars: [
          { startS: 0, endS: 1_200, value: 240 },
          { startS: 1_200, endS: 2_400, value: 240 },
          { startS: 2_400, endS: 4_200, value: 240 },
        ],
      },
    });
    expect(await test.detail(SHORT_RIDE)).toMatchObject({
      kind: "race",
      role: "training",
      power: null,
    });
  });
});
