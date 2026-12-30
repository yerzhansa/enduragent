import { describe, expect, it, onTestFinished, vi } from "vitest";
import { canonicalJson } from "@enduragent/kernel/archive";
import {
  PlanCalendarRpcResultSchema,
  type PlanCalendarRpcParams,
} from "@enduragent/coach-contract";
import { refreshPlanWorkoutMatches } from "@enduragent/engine";
import { encodeIcuCopy } from "@enduragent/engine/calendar";
import {
  addCivilDays,
  createPlanCalendarMirrorRepository,
  createPlanRepository,
  createPlanWorkoutMatchRepository,
  type PlanWorkoutMatchRepository,
  type PlanWorkoutRecord,
} from "@enduragent/kernel/planning";
import { createLegacyPlanRepository } from "@enduragent/kernel-node/planning";
import { runMigrations } from "@enduragent/kernel/store";
import { MIGRATIONS } from "@enduragent/kernel/store/migrations";
import { openSqliteStorage } from "@enduragent/kernel-node/sqlite";
import { createMemoryPlanCalendar } from "../../../apps/desktop/tests/helpers/plan-calendar-fake.js";
import { recordSuccessfulIntervalsSync } from "../../../apps/desktop/tests/helpers/intervals-sync.js";
import { createPlanCalendarOperations } from "../src/plan-calendar-operations.js";
import { RIDE_FILE_SUMMARY } from "./helpers/intervals-activity-record.js";
import { NO_PLAN_CHANGES } from "./helpers/no-plan-changes.js";

const MONDAY = 19980105;
const TODAY = 19980114;
const PLAN_ID = `${"0".repeat(25)}P`;

function workoutId(index: number): string {
  return `${"0".repeat(24)}${String(10 + index)}`;
}

function planWorkout(
  index: number,
  dateKey: number,
  durationS: number | null = 3_600,
  structureJson = "{}",
): PlanWorkoutRecord {
  return {
    id: workoutId(index),
    planId: PLAN_ID,
    dateKey,
    sport: "Ride",
    name: `Endurance ${index}`,
    durationS,
    structureJson,
    origin: "coach",
    deviceId: "test-device",
    hlcPhysicalMs: 1,
    hlcCounter: 0,
  };
}

interface Facts {
  readonly name: string;
  readonly load: number;
  readonly watts?: number;
  readonly heartRate?: number;
  readonly rpe?: number;
  readonly pairedEventId?: number;
  readonly icu?: Readonly<Record<string, unknown>>;
}

async function harness(
  options: {
    readonly plan: boolean;
    readonly extra?: readonly PlanWorkoutRecord[];
    readonly totalWeeks?: number;
  } = {
    plan: true,
  },
) {
  const store = openSqliteStorage(":memory:");
  await runMigrations(store, MIGRATIONS);
  onTestFinished(async () => {
    await store.close();
  });
  await recordSuccessfulIntervalsSync(store, Date.parse("1998-01-14T06:00:00Z"));
  let sequence = 500;
  const changed = vi.fn(async (): Promise<void> => undefined);
  const logger = { warn: vi.fn() };
  let beforeSessionRead: (() => Promise<void>) | null = null;
  const watched = new Proxy(store, {
    get(target, property) {
      if (property === "get") {
        return async (sql: string, params?: Parameters<typeof target.get>[1]) => {
          const hook = beforeSessionRead;
          if (hook !== null && sql.includes("FROM session WHERE session_key=? AND sport=")) {
            beforeSessionRead = null;
            await hook();
          }
          return target.get(sql, params);
        };
      }
      const value: unknown = Reflect.get(target, property, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
  const identity = {
    deviceId: async () => "rides-test-device",
    newUlid: () => String(++sequence).padStart(26, "0"),
    hlcStamp: () => ({ physicalMs: 904_694_400_000, counter: ++sequence }),
  };
  let today = TODAY;
  const operations = createPlanCalendarOperations({
    store: watched,
    calendar: createMemoryPlanCalendar(),
    identity,
    changes: NO_PLAN_CHANGES,
    todayDateKey: () => today,
    now: () => 904_694_400_000,
    calendarConnected: () => true,
    dateKeyOfMs: () => TODAY,
    changed,
    drainIdle: async () => undefined,
    logger,
  });
  const workouts = [
    planWorkout(1, MONDAY),
    planWorkout(2, MONDAY + 2),
    planWorkout(3, MONDAY + 4),
    planWorkout(4, MONDAY + 7),
    planWorkout(5, MONDAY + 8),
    ...(options.extra ?? []),
  ];
  if (options.plan) {
    await createPlanRepository(store).replace(
      {
        id: PLAN_ID,
        originId: null,
        name: "Synthetic base",
        primaryGoal: "Ride longer",
        startDateKey: MONDAY,
        targetDateKey: null,
        status: "active",
        kind: (options.totalWeeks ?? 12) >= 12 ? "full_plan" : "short_race_preparation",
        totalWeeks: options.totalWeeks ?? 12,
        weekStartDay: 1,
        structureJson: "{}",
        createdAtMs: 1,
        updatedAtMs: 1,
        deviceId: "test-device",
        hlcPhysicalMs: 1,
        hlcCounter: 0,
      },
      workouts,
    );
    await store.run(
      `INSERT INTO planning_plan (plan_id,status,version,current_revision_number,activated_at_ms,updated_at_ms,device_id,hlc_physical_ms,hlc_counter)
       VALUES (?,'active',1,1,1,1,'test-device',1,0)`,
      [PLAN_ID],
    );
  }
  const ride = async (
    key: string,
    dateKey: number,
    seconds: number,
    facts: Facts | null,
    subSport: string | null = null,
    session: { readonly sport?: string; readonly startUtc?: string } = {},
  ) => {
    const day = String(dateKey);
    const start =
      Date.parse(
        session.startUtc ?? `${day.slice(0, 4)}-${day.slice(4, 6)}-${day.slice(6, 8)}T06:40:00Z`,
      ) / 1000;
    await store.run(
      "INSERT INTO workout (workout_key, start_utc, tz_offset_s, name, dedup_cluster_id) VALUES (?, ?, 3600, NULL, ?)",
      [key, start, key],
    );
    await store.run(
      `INSERT INTO session (session_key, workout_key, session_seq, sport, sub_sport, start_utc, tz_offset_s,
        local_date_key, moving_s, distance_m, is_transition, summary_json)
       VALUES (?, ?, 0, ?, ?, ?, 3600, ?, ?, 24100, 0, ?)`,
      [key, key, session.sport ?? "cycling", subSport, start, dateKey, seconds, RIDE_FILE_SUMMARY],
    );
    if (facts === null) return;
    const artifact = `${key.slice(0, 63)}f`;
    const external = `i${key.slice(0, 6)}${dateKey}`;
    await store.run(
      "INSERT INTO source_artifact(artifact_key,source,lane,external_id,artifact_kind,archive_address,archive_rel_path,archive_epoch_s) VALUES(?,?,?,?,?,?,?,?)",
      [
        artifact,
        "intervals-icu",
        "activities",
        external,
        "snapshot",
        "d".repeat(64),
        `1998/${artifact}.json.gz`,
        start,
      ],
    );
    await store.run(
      "INSERT INTO source_record(id,workout_key,session_key,source,external_id,raw_sha256,quality_rank,payload_json,artifact_key) VALUES(?,?,?,?,?,?,?,?,?)",
      [
        `${key.slice(0, 63)}e`,
        key,
        key,
        "intervals-icu",
        external,
        "c".repeat(64),
        1,
        canonicalJson({
          activity: {
            id: external,
            name: facts.name,
            icu_training_load: facts.load,
            ...(facts.watts === undefined ? {} : { icu_average_watts: facts.watts }),
            ...(facts.heartRate === undefined ? {} : { average_heartrate: facts.heartRate }),
            ...(facts.rpe === undefined ? {} : { icu_rpe: facts.rpe }),
            ...(facts.pairedEventId === undefined ? {} : { paired_event_id: facts.pairedEventId }),
            ...facts.icu,
            start_date_local: `${day.slice(0, 4)}-${day.slice(4, 6)}-${day.slice(6, 8)}T07:40:00`,
            type: "Ride",
          },
          concerns: {},
          dedup: {},
          schema_version: 1,
        }),
        artifact,
      ],
    );
  };
  const matches = createPlanWorkoutMatchRepository(store);
  let matchSequence = 0;
  const match = async (
    planWorkout: number,
    activityId: string,
    dateKey: number,
    seconds: number,
    decision: "confirmed" | "suggested",
    source: "heuristic" | "platform" = "heuristic",
  ) =>
    matches.observe({
      id: `${"0".repeat(24)}M${++matchSequence}`,
      planId: PLAN_ID,
      planWorkoutId: workoutId(planWorkout),
      activityId,
      providerActivityId: source === "platform" ? "i12345" : null,
      providerEventId: source === "platform" ? 777 : null,
      source,
      decision,
      activityDateKey: dateKey,
      activitySport: "cycling",
      activityDurationS: seconds,
      observedAtMs: 1,
      decidedAtMs: decision === "confirmed" ? 1 : null,
      deviceId: "test-device",
      hlcPhysicalMs: 1,
      hlcCounter: 0,
    });
  const call = async (request: PlanCalendarRpcParams) =>
    PlanCalendarRpcResultSchema.parse(await operations["plan.calendar"](request));
  const rides = async () => {
    const read = await call({ action: "rides", startDateKey: 19971229, endDateKey: today });
    if (read.status !== "rides") throw new Error("Expected rides");
    return read;
  };
  const calendarOutcome = async (planWorkout: number) => {
    const read = await call({ action: "read", startDateKey: MONDAY, endDateKey: TODAY + 7 });
    if (read.status !== "calendar" || read.plan === null) throw new Error("Expected a Plan");
    return read.plan.workouts.find((workout) => workout.id === workoutId(planWorkout))?.outcome
      .kind;
  };
  const decide = (activityId: string, expected: Expected, decision: Decision) =>
    call({ action: "decide-ride", planId: PLAN_ID, activityId, expected, decision });
  const onIntervals = (planWorkout: number, dateKey: number, eventId: number, planId = PLAN_ID) =>
    createPlanCalendarMirrorRepository(store).writeCopy({
      planId,
      planWorkoutId: workoutId(planWorkout),
      dateKey,
      stateKind: "on-icu",
      stateJson: encodeIcuCopy({
        kind: "on-icu",
        baseline: {
          eventId,
          dateKey,
          planFingerprint: "synthetic",
          readBack: { fingerprint: "synthetic", updated: "1998-01-01T00:00:00Z" },
          owner: "plan",
        },
      }),
      lastWrite: { kind: "ok" },
      updatedAtMs: 1,
    });
  const removed = (planWorkout: number, dateKey: number) =>
    createPlanCalendarMirrorRepository(store).writeCopy({
      planId: PLAN_ID,
      planWorkoutId: workoutId(planWorkout),
      dateKey,
      stateKind: "removed-by-you",
      stateJson: encodeIcuCopy({ kind: "removed-by-you" }),
      lastWrite: { kind: "none" },
      updatedAtMs: 1,
    });
  let revisions = 0;
  const setPaired = async (key: string, pairedEventId: number | null) => {
    const row = await store.get("SELECT id, payload_json FROM source_record WHERE session_key=?", [
      key,
    ]);
    if (typeof row?.id !== "string" || typeof row.payload_json !== "string") {
      throw new Error("Expected an intervals.icu record");
    }
    const payload: { activity: Record<string, unknown> } = JSON.parse(row.payload_json);
    const { paired_event_id: _dropped, ...activity } = payload.activity;
    const revision = `synthetic-revision-${++revisions}`;
    await store.run(
      "INSERT INTO source_record_revision(revision_id,source_record_id,artifact_key,raw_sha256,quality_rank,payload_json) VALUES(?,?,?,?,?,?)",
      [
        revision,
        row.id,
        `${key.slice(0, 63)}f`,
        "c".repeat(64),
        1,
        canonicalJson({
          ...payload,
          activity:
            pairedEventId === null ? activity : { ...activity, paired_event_id: pairedEventId },
        }),
      ],
    );
    await store.run(
      "INSERT INTO source_record_current(source_record_id,revision_id) VALUES(?,?) ON CONFLICT(source_record_id) DO UPDATE SET revision_id=excluded.revision_id",
      [row.id, revision],
    );
  };
  const interleave = (hook: () => Promise<void>) => {
    beforeSessionRead = hook;
  };
  const closePlan = async (reason: "completed" | "stopped") => {
    await store.run(
      `UPDATE planning_plan SET status='closed',close_reason=?,close_actor=?,closed_at_ms=2,updated_at_ms=2,
       version=version+1 WHERE plan_id=?`,
      [reason, reason === "completed" ? "system:plan-completion" : "athlete", PLAN_ID],
    );
    await store.run("UPDATE plan SET status='ended' WHERE id=?", [PLAN_ID]);
  };
  const activatePlan = async (
    planId: string,
    startDateKey: number,
    weekStartDay: number,
    planned: readonly PlanWorkoutRecord[],
  ) => {
    await createPlanRepository(store).replace(
      {
        id: planId,
        originId: null,
        name: "Synthetic next block",
        primaryGoal: "Ride longer",
        startDateKey,
        targetDateKey: null,
        status: "active",
        kind: "short_race_preparation",
        totalWeeks: 4,
        weekStartDay,
        structureJson: "{}",
        createdAtMs: 3,
        updatedAtMs: 3,
        deviceId: "test-device",
        hlcPhysicalMs: 3,
        hlcCounter: 0,
      },
      planned.map((workout) => ({ ...workout, planId })),
    );
    await store.run(
      `INSERT INTO planning_plan (plan_id,status,version,current_revision_number,activated_at_ms,updated_at_ms,device_id,hlc_physical_ms,hlc_counter)
       VALUES (?,'active',1,1,3,3,'test-device',3,0)`,
      [planId],
    );
  };
  return {
    setToday: (dateKey: number) => {
      today = dateKey;
    },
    closePlan,
    activatePlan,
    store,
    identity,
    changed,
    logger,
    ride,
    match,
    matches,
    rides,
    calendarOutcome,
    decide,
    call,
    interleave,
    onIntervals,
    removed,
    setPaired,
  };
}

type DecideParams = Extract<PlanCalendarRpcParams, { action: "decide-ride" }>;
type Expected = DecideParams["expected"];
type Decision = DecideParams["decision"];

const NONE: Expected = { kind: "none" };
const suggested = (index: number): Expected => ({
  kind: "suggested",
  planWorkoutId: workoutId(index),
});
const confirmed = (index: number): Expected => ({
  kind: "confirmed",
  planWorkoutId: workoutId(index),
});

const A = "a".repeat(64);
const B = "b".repeat(64);
const C = "c".repeat(64);
const D = "d".repeat(64);
const E = "e".repeat(64);
const F = "f".repeat(64);

describe("the Activity review read", () => {
  it("lists rides newest first with their facts, outcome and Training Weeks", async () => {
    const test = await harness();
    await test.ride(A, MONDAY, 3_700, { name: "Synthetic endurance", load: 52 }, "road");
    await test.ride(B, MONDAY + 2, 2_400, {
      name: "Threshold 4x8",
      load: 70,
      watts: 214.4,
      heartRate: 151.6,
      rpe: 7,
    });
    await test.ride(
      C,
      MONDAY + 7,
      3_120,
      { name: "Road ride", load: 38, watts: 181 },
      "indoor_cycling",
    );
    await test.ride(D, MONDAY + 5, 3_300, null);
    await test.match(1, A, MONDAY, 3_700, "confirmed");
    await test.match(2, B, MONDAY + 2, 2_400, "confirmed");
    await test.match(4, C, MONDAY + 7, 3_120, "suggested");
    const read = await test.rides();
    expect(read.todayDateKey).toBe(TODAY);
    const plan = {
      planId: PLAN_ID,
      name: "Synthetic base",
      status: "active",
      lastDateKey: addCivilDays(MONDAY, 83),
    };
    expect(read.rides.map((ride) => [ride.activityId, ride.match.kind, ride.plan])).toEqual([
      [C, "suggested", { ...plan, trainingWeek: 2 }],
      [D, "none", { ...plan, trainingWeek: 1 }],
      [B, "confirmed", { ...plan, trainingWeek: 1 }],
      [A, "confirmed", { ...plan, trainingWeek: 1 }],
    ]);
    const [suggested, extra, differently, asPlanned] = read.rides;
    expect(suggested).toMatchObject({
      dateKey: MONDAY + 7,
      startEpochSeconds: Date.parse("1998-01-12T06:40:00Z") / 1000,
      timezoneOffsetSeconds: 3600,
      name: "Road ride",
      kind: "indoor",
      fromIntervals: true,
      durationS: 3_120,
      distanceM: 24_100,
      load: 38,
      averagePowerW: 181,
      averageHeartRateBpm: null,
      perceivedExertion: null,
      match: {
        kind: "suggested",
        planWorkoutId: workoutId(4),
        name: "Endurance 4",
        dateKey: MONDAY + 7,
        durationS: 3_600,
      },
    });
    expect(suggested?.otherWorkouts.map((workout) => workout.planWorkoutId)).toEqual([
      workoutId(3),
      workoutId(5),
    ]);
    expect(extra).toMatchObject({ name: null, kind: "other", fromIntervals: false, load: null });
    expect(differently).toMatchObject({
      averagePowerW: 214,
      averageHeartRateBpm: 152,
      perceivedExertion: 7,
      match: { kind: "confirmed", outcome: "done-differently", by: "you", name: "Endurance 2" },
    });
    expect(asPlanned).toMatchObject({
      kind: "road",
      match: { kind: "confirmed", outcome: "done-as-planned", by: "you" },
    });
  });

  it("gives each ride its weighted average power and its intervals.icu activity", async () => {
    const test = await harness({ plan: false });
    await test.ride(A, MONDAY, 3_600, {
      name: "Threshold 4×8",
      load: 96,
      watts: 214,
      icu: { icu_weighted_avg_watts: 229.4 },
    });
    await test.ride(B, MONDAY + 1, 3_600, {
      name: "Spin",
      load: 20,
      icu: { icu_weighted_avg_watts: "229" },
    });
    await test.ride(C, MONDAY + 2, 3_600, null);

    const read = await test.rides();

    expect(
      read.rides.map((ride) => [ride.activityId, ride.weightedPowerW, ride.intervalsActivityId]),
    ).toEqual([
      [C, null, null],
      [B, null, `i${B.slice(0, 6)}${MONDAY + 1}`],
      [A, 229, `i${A.slice(0, 6)}${MONDAY}`],
    ]);
  });

  it("gives each ride intervals.icu's power zone seconds in zone order, without the sweet spot bin", async () => {
    const test = await harness({ plan: false });
    const zones = new Map<string, unknown>([
      [
        A,
        [
          { id: "Z1", secs: 600 },
          { id: "Z2", secs: 2_100 },
          { id: "Z3", secs: 400.4 },
          { id: "Z4", secs: 120 },
          { id: "Z5", secs: 50 },
          { id: "Z6", secs: 20 },
          { id: "Z7", secs: 10 },
          { id: "SS", secs: 300 },
        ],
      ],
      [
        B,
        [{ id: "z3", secs: 60 }, "Z2", { id: "Z1", secs: 30 }, { id: "Z2" }, { id: "Z9", secs: 5 }],
      ],
      [C, [120, 2_800, 1_500]],
      [D, "Z1"],
      [E, null],
    ]);
    for (const [index, [key, times]] of [...zones].entries()) {
      await test.ride(key, MONDAY + index, 3_300, {
        name: "Café ride",
        load: 41,
        watts: 176,
        icu: { icu_zone_times: times },
      });
    }
    await test.ride("f".repeat(64), MONDAY + 5, 3_300, { name: "Spin", load: 20 });

    const read = await test.rides();

    expect(read.rides.map((ride) => [ride.activityId, ride.powerZoneSeconds])).toEqual([
      ["f".repeat(64), null],
      [E, null],
      [D, null],
      [C, null],
      [B, [30, 0, 60, 0, 0, 0, 0, 0, 5]],
      [A, [600, 2_100, 400, 120, 50, 20, 10]],
    ]);
  });

  it("gives rides no match and no Training Weeks without a Plan", async () => {
    const test = await harness({ plan: false });
    await test.ride(A, TODAY, 3_300, { name: "Café ride", load: 41 });
    const read = await test.rides();
    expect(read.rides).toMatchObject([
      { activityId: A, name: "Café ride", plan: null, match: { kind: "none" }, otherWorkouts: [] },
    ]);
  });
  it("asks about a ride in an earlier Training Week the first time the Calendar is read", async () => {
    const test = await harness();
    await test.ride(A, MONDAY + 4, 3_500, { name: "Friday ride", load: 40 });
    expect(await test.calendarOutcome(3)).toBe("is-this-it");
    expect((await test.rides()).rides[0]?.match).toMatchObject({
      kind: "suggested",
      planWorkoutId: workoutId(3),
    });
    expect(await test.calendarOutcome(3)).toBe("is-this-it");
  });

  it("asks about a Supporting Event in an earlier Training Week when the Calendar is read first", async () => {
    const saturday = MONDAY + 5;
    const criterium = JSON.stringify({
      kind: "event",
      name: "Synthetic criterium",
      minutes: 60,
      supportingEventId: "01HZZZZZZZZZZZZZZZZZZZZZZZ",
    });
    const test = await harness({ plan: true, extra: [planWorkout(6, saturday, 3_600, criterium)] });
    await test.ride(A, saturday, 17_520, { name: "Criterium day", load: 300 });
    expect(await test.calendarOutcome(6)).toBe("is-this-it");
    expect((await test.rides()).rides[0]?.match).toMatchObject({
      kind: "suggested",
      planWorkoutId: workoutId(6),
    });
  });

  it("asks on the Calendar only about rides Activity review lists, in its last 120 days", async () => {
    const test = await harness({ plan: true, totalWeeks: 30 });
    await test.ride(A, MONDAY, 3_500, { name: "Week 1 ride", load: 40 });
    test.setToday(addCivilDays(MONDAY, 150));
    expect(await test.calendarOutcome(1)).toBe("missed");
    expect((await test.rides()).rides).toEqual([]);
    expect(await test.matches.readForPlan(PLAN_ID)).toEqual([]);
    test.setToday(addCivilDays(MONDAY, 120));
    expect(await test.calendarOutcome(1)).toBe("missed");
    expect((await test.rides()).rides).toEqual([]);
    test.setToday(addCivilDays(MONDAY, 119));
    expect(await test.calendarOutcome(1)).toBe("is-this-it");
  });

  it("still reads the Calendar when its suggestion refresh fails, and logs the failure", async () => {
    const test = await harness();
    await test.ride(A, MONDAY + 4, 3_500, { name: "Friday ride", load: 40 });
    const deviceId = test.identity.deviceId;
    test.identity.deviceId = async () => {
      throw new Error("synthetic device-id failure");
    };
    await expect(test.calendarOutcome(3)).resolves.toBe("missed");
    expect(test.logger.warn).toHaveBeenCalledWith("plan_calendar_suggestions_not_refreshed");
    expect(await test.matches.readForPlan(PLAN_ID)).toEqual([]);
    test.identity.deviceId = deviceId;
    expect(await test.calendarOutcome(3)).toBe("is-this-it");
  });

  it("keeps the newest 120 days of a longer range", async () => {
    const test = await harness();
    await test.ride(A, MONDAY, 3_600, { name: "Newest", load: 40 });
    await test.ride(B, 19970901, 3_600, { name: "Too old", load: 40 });
    const read = await test.call({ action: "rides", startDateKey: 19970801, endDateKey: TODAY });
    expect(read.status === "rides" ? read.rides.map((ride) => ride.activityId) : read).toEqual([A]);
  });

  it("leaves out sessions that are not rides, and suggests nothing for them", async () => {
    const test = await harness();
    await test.ride(A, MONDAY + 4, 3_500, { name: "Run", load: 40 }, null, { sport: "running" });
    expect((await test.rides()).rides).toEqual([]);
    expect(await test.matches.readForPlan(PLAN_ID)).toEqual([]);
  });

  it("puts a ride on its local day when it starts the evening before in UTC", async () => {
    const test = await harness();
    await test.ride(A, TODAY, 3_500, { name: "Early ride", load: 40 }, null, {
      startUtc: "1998-01-13T23:30:00Z",
    });
    expect((await test.rides()).rides).toMatchObject([
      {
        activityId: A,
        dateKey: TODAY,
        startEpochSeconds: Date.parse("1998-01-13T23:30:00Z") / 1000,
        timezoneOffsetSeconds: 3600,
      },
    ]);
  });

  it("offers only nearby, free, non-race Plan Workouts the athlete kept", async () => {
    const test = await harness({
      plan: true,
      extra: [
        planWorkout(6, MONDAY + 1, 7_200, '{"race":true}'),
        planWorkout(7, MONDAY + 3),
        planWorkout(8, MONDAY + 20),
      ],
    });
    await createPlanCalendarMirrorRepository(test.store).writeCopy({
      planId: PLAN_ID,
      planWorkoutId: workoutId(7),
      dateKey: MONDAY + 3,
      stateKind: "removed-by-you",
      stateJson: encodeIcuCopy({ kind: "removed-by-you" }),
      lastWrite: { kind: "none" },
      updatedAtMs: 1,
    });
    await test.ride(A, MONDAY, 3_600, { name: "Endurance", load: 40 });
    await test.ride(B, MONDAY + 2, 3_600, { name: "Threshold", load: 60 });
    await test.match(2, B, MONDAY + 2, 3_600, "confirmed");
    await test.match(1, A, MONDAY, 3_600, "confirmed");
    const ride = (await test.rides()).rides.find((entry) => entry.activityId === A);
    expect(ride?.otherWorkouts.map((workout) => workout.planWorkoutId)).toEqual([]);
    for (const target of [6, 7, 8, 2]) {
      expect(
        await test.decide(A, confirmed(1), { kind: "rematch", planWorkoutId: workoutId(target) }),
      ).toEqual({ status: "refused", reason: "match-changed" });
    }
    expect(await test.calendarOutcome(1)).toBe("done-as-planned");
  });
});

describe("deciding a ride", () => {
  it("confirms the suggestion, and the Calendar shows the workout done instead of asking", async () => {
    const test = await harness();
    await test.ride(C, MONDAY + 7, 3_480, { name: "Road ride", load: 38 });
    await test.match(4, C, MONDAY + 7, 3_480, "suggested");
    expect(await test.calendarOutcome(4)).toBe("is-this-it");
    const result = await test.decide(C, suggested(4), {
      kind: "confirm",
      planWorkoutId: workoutId(4),
    });
    expect(result).toMatchObject({
      status: "ride",
      ride: {
        activityId: C,
        match: { kind: "confirmed", planWorkoutId: workoutId(4), outcome: "done-as-planned" },
      },
    });
    expect(test.changed).toHaveBeenCalledOnce();
    expect(await test.calendarOutcome(4)).toBe("done-as-planned");
  });

  it("turns down the suggestion: the ride counts as Extra and the Calendar stops asking", async () => {
    const test = await harness();
    await test.ride(C, MONDAY + 7, 3_120, { name: "Road ride", load: 38 });
    await test.match(4, C, MONDAY + 7, 3_120, "suggested");
    expect(await test.decide(C, suggested(4), { kind: "extra" })).toMatchObject({
      status: "ride",
      ride: { match: { kind: "none" } },
    });
    expect(await test.calendarOutcome(4)).toBe("missed");
  });

  it("moves a confirmed match to another day's workout, freeing the first one", async () => {
    const test = await harness();
    await test.ride(B, MONDAY + 2, 3_600, { name: "Threshold", load: 70 });
    await test.match(2, B, MONDAY + 2, 3_600, "confirmed");
    const result = await test.decide(B, confirmed(2), {
      kind: "rematch",
      planWorkoutId: workoutId(3),
    });
    expect(result).toMatchObject({
      status: "ride",
      ride: {
        match: { kind: "confirmed", planWorkoutId: workoutId(3), by: "you" },
        otherWorkouts: [{ planWorkoutId: workoutId(1) }, { planWorkoutId: workoutId(2) }],
      },
    });
    expect(await test.calendarOutcome(2)).toBe("missed");
    expect(await test.calendarOutcome(3)).toBe("moved");
    expect(await test.matches.readForWorkout(workoutId(3))).toMatchObject([
      { activityId: B, decision: "confirmed", source: "heuristic", activityDurationS: 3_600 },
    ]);
  });

  it("matches a ride again to a workout it was once turned down for", async () => {
    const test = await harness();
    await test.ride(C, MONDAY + 7, 3_480, { name: "Road ride", load: 38 });
    await test.match(4, C, MONDAY + 7, 3_480, "suggested");
    await test.decide(C, suggested(4), { kind: "extra" });
    expect(
      await test.decide(C, NONE, { kind: "rematch", planWorkoutId: workoutId(4) }),
    ).toMatchObject({
      status: "ride",
      ride: { match: { kind: "confirmed", planWorkoutId: workoutId(4) } },
    });
    expect(await test.calendarOutcome(4)).toBe("done-as-planned");
  });

  it("keeps one ride per workout: confirming turns down the workout's other suggestions", async () => {
    const test = await harness();
    await test.ride(C, MONDAY + 7, 3_120, { name: "Road ride", load: 38 });
    await test.ride(E, MONDAY + 7, 1_800, { name: "Spin", load: 12 });
    await test.match(4, C, MONDAY + 7, 3_120, "suggested");
    await test.match(4, E, MONDAY + 7, 1_800, "suggested");
    await test.decide(C, suggested(4), { kind: "confirm", planWorkoutId: workoutId(4) });
    const read = await test.rides();
    expect(read.rides.find((ride) => ride.activityId === E)?.match).toEqual({ kind: "none" });
    expect(read.rides.find((ride) => ride.activityId === E)?.otherWorkouts).not.toContainEqual(
      expect.objectContaining({ planWorkoutId: workoutId(4) }),
    );
  });

  it("refuses a decision that no longer fits, and changes nothing", async () => {
    const test = await harness();
    await test.ride(A, MONDAY, 3_700, { name: "Endurance", load: 52 });
    await test.ride(C, MONDAY + 2, 3_120, { name: "Road ride", load: 38 });
    await test.match(1, A, MONDAY, 3_700, "confirmed");
    expect(
      await test.decide(C, suggested(2), { kind: "confirm", planWorkoutId: workoutId(2) }),
    ).toEqual({
      status: "refused",
      reason: "match-changed",
    });
    expect(await test.decide(C, NONE, { kind: "rematch", planWorkoutId: workoutId(1) })).toEqual({
      status: "refused",
      reason: "match-changed",
    });
    expect(
      await test.call({
        action: "decide-ride",
        planId: `${"0".repeat(25)}Q`,
        activityId: C,
        expected: NONE,
        decision: { kind: "extra" },
      }),
    ).toEqual({ status: "refused", reason: "no-active-plan" });
    expect(test.changed).not.toHaveBeenCalled();
    expect(await test.calendarOutcome(1)).toBe("done-as-planned");
  });
  it("refuses a stale answer when the match changed meanwhile, and keeps the newer match", async () => {
    const test = await harness({ plan: true, extra: [planWorkout(6, MONDAY)] });
    await test.ride(A, MONDAY, 3_600, { name: "Endurance", load: 40 });
    await test.match(6, A, MONDAY, 3_600, "suggested");
    await test.match(1, A, MONDAY, 3_600, "confirmed", "platform");
    expect(
      await test.decide(A, suggested(6), { kind: "confirm", planWorkoutId: workoutId(6) }),
    ).toEqual({ status: "refused", reason: "match-changed" });
    expect(await test.decide(A, suggested(6), { kind: "extra" })).toEqual({
      status: "refused",
      reason: "match-changed",
    });
    expect(
      (await test.matches.readForWorkout(workoutId(1))).map((row) => [row.source, row.decision]),
    ).toEqual([["platform", "confirmed"]]);
    expect(test.changed).not.toHaveBeenCalled();
  });

  it("refuses a stale No after the Plan page confirmed the match meanwhile", async () => {
    const test = await harness();
    await test.ride(C, MONDAY + 7, 3_480, { name: "Road ride", load: 38 });
    const row = await test.match(4, C, MONDAY + 7, 3_480, "suggested");
    if (row === null) throw new Error("Expected a suggestion");
    await test.matches.decide({
      id: row.id,
      decision: "confirmed",
      decidedAtMs: 2,
      deviceId: "plan-page",
      hlcPhysicalMs: 2,
      hlcCounter: 0,
    });
    expect(await test.decide(C, suggested(4), { kind: "extra" })).toEqual({
      status: "refused",
      reason: "match-changed",
    });
    expect(await test.calendarOutcome(4)).toBe("done-as-planned");
  });

  it("stops asking about a ride once another ride is confirmed for its workout", async () => {
    const test = await harness();
    await test.ride(C, MONDAY + 7, 3_480, { name: "Road ride", load: 38 });
    await test.ride(E, MONDAY + 7, 1_800, { name: "Spin", load: 12 });
    const row = await test.match(4, C, MONDAY + 7, 3_480, "suggested");
    await test.match(4, E, MONDAY + 7, 1_800, "suggested");
    if (row === null) throw new Error("Expected a suggestion");
    await test.matches.decide({
      id: row.id,
      decision: "confirmed",
      decidedAtMs: 2,
      deviceId: "plan-page",
      hlcPhysicalMs: 2,
      hlcCounter: 0,
    });
    const spin = (await test.rides()).rides.find((ride) => ride.activityId === E);
    expect(spin?.match).toEqual({ kind: "none" });
    expect(spin?.otherWorkouts.map((workout) => workout.planWorkoutId)).not.toContain(workoutId(4));
    expect(
      await test.decide(E, suggested(4), { kind: "confirm", planWorkoutId: workoutId(4) }),
    ).toEqual({ status: "refused", reason: "match-changed" });
    expect(await test.calendarOutcome(4)).toBe("done-as-planned");
  });

  it("unpairs a match made in intervals.icu for No, and for another day's workout", async () => {
    const test = await harness();
    await test.ride(A, MONDAY, 3_600, { name: "Endurance", load: 40 });
    await test.ride(B, MONDAY + 2, 3_600, { name: "Threshold", load: 60 });
    await test.match(1, A, MONDAY, 3_600, "confirmed", "platform");
    await test.match(2, B, MONDAY + 2, 3_600, "confirmed", "platform");
    expect(await test.decide(A, confirmed(1), { kind: "extra" })).toMatchObject({
      status: "ride",
      ride: { match: { kind: "none" } },
    });
    expect(
      await test.decide(B, confirmed(2), { kind: "rematch", planWorkoutId: workoutId(3) }),
    ).toMatchObject({
      status: "ride",
      ride: { match: { kind: "confirmed", planWorkoutId: workoutId(3), by: "you" } },
    });
    expect(
      (await test.matches.readForPlan(PLAN_ID)).map((row) => [
        row.planWorkoutId,
        row.source,
        row.decision,
      ]),
    ).toEqual([
      [workoutId(1), "platform", "unpaired"],
      [workoutId(2), "platform", "unpaired"],
      [workoutId(3), "heuristic", "confirmed"],
    ]);
    expect((await test.rides()).rides.map((ride) => ride.match.kind)).toEqual([
      "confirmed",
      "none",
    ]);
    expect(await test.calendarOutcome(1)).toBe("missed");
    expect(await test.calendarOutcome(2)).toBe("missed");
  });

  it("does not bring a turned-down suggestion back when the list is read again", async () => {
    const test = await harness();
    await test.ride(C, MONDAY + 7, 3_480, { name: "Road ride", load: 38 });
    expect((await test.rides()).rides[0]?.match).toMatchObject({ kind: "suggested" });
    await test.decide(C, suggested(4), { kind: "extra" });
    expect((await test.rides()).rides[0]?.match).toEqual({ kind: "none" });
    expect((await test.rides()).rides[0]?.match).toEqual({ kind: "none" });
    expect(await test.calendarOutcome(4)).toBe("missed");
  });

  it("keeps a workout to one ride when the planning read runs on a list read before the answer", async () => {
    const test = await harness();
    await test.ride(B, MONDAY + 2, 3_600, { name: "Threshold", load: 60 });
    await test.ride(F, MONDAY + 4, 3_500, { name: "Other ride", load: 50 });
    await test.match(2, B, MONDAY + 2, 3_600, "suggested");
    const before = await test.matches.readForPlan(PLAN_ID);
    await test.decide(B, suggested(2), { kind: "rematch", planWorkoutId: workoutId(3) });
    const stale: PlanWorkoutMatchRepository = {
      ...test.matches,
      readForPlan: async () => before,
    };
    await refreshPlanWorkoutMatches({
      planId: PLAN_ID,
      workouts: await createLegacyPlanRepository(test.store).readWorkouts(PLAN_ID),
      startDateKey: MONDAY,
      endDateKey: MONDAY + 6,
      repository: stale,
      identity: {
        newId: () => test.identity.newUlid(),
        deviceId: () => test.identity.deviceId(),
        stamp: () => test.identity.hlcStamp(),
      },
    });
    expect(
      (await test.matches.readForWorkout(workoutId(3))).map((row) => [
        row.activityId,
        row.decision,
      ]),
    ).toEqual([[B, "confirmed"]]);
    const read = await test.rides();
    expect(read.rides.find((ride) => ride.activityId === F)?.match).toEqual({ kind: "none" });
  });
  it("rolls the whole answer back and refuses when the workout is taken while it is saved", async () => {
    const test = await harness();
    await test.ride(B, MONDAY + 2, 3_600, { name: "Threshold", load: 60 });
    await test.ride(F, MONDAY + 4, 3_500, { name: "Other ride", load: 50 });
    await test.match(2, B, MONDAY + 2, 3_600, "confirmed");
    test.interleave(async () => {
      await test.match(3, F, MONDAY + 4, 3_500, "confirmed");
    });
    expect(
      await test.decide(B, confirmed(2), { kind: "rematch", planWorkoutId: workoutId(3) }),
    ).toEqual({ status: "refused", reason: "match-changed" });
    expect(
      (await test.matches.readForPlan(PLAN_ID)).map((row) => [
        row.planWorkoutId,
        row.activityId,
        row.decision,
      ]),
    ).toEqual([[workoutId(2), B, "confirmed"]]);
    expect(test.changed).not.toHaveBeenCalled();
  });
  it("reads a zero-length ride, on a day with a Plan Workout of no length or paired in intervals.icu", async () => {
    const test = await harness({
      plan: true,
      extra: [planWorkout(9, MONDAY + 1, null)],
    });
    await test.onIntervals(1, MONDAY, 777);
    await test.ride(A, MONDAY + 1, 0, { name: "Manual entry", load: 0 });
    await test.ride(B, MONDAY, 0, { name: "Paired entry", load: 0, pairedEventId: 777 });
    const read = await test.rides();
    expect(read.rides.map((ride) => [ride.activityId, ride.match])).toEqual([
      [
        A,
        {
          kind: "suggested",
          planWorkoutId: workoutId(9),
          name: "Endurance 9",
          dateKey: MONDAY + 1,
          durationS: null,
        },
      ],
      [
        B,
        expect.objectContaining({
          kind: "confirmed",
          planWorkoutId: workoutId(1),
          by: "intervals",
        }),
      ],
    ]);
    expect((await test.matches.readForPlan(PLAN_ID)).map((row) => row.activityDurationS)).toEqual([
      null,
      null,
    ]);
  });

  it("drops a ride's suggestion when intervals.icu pairs another ride with that workout", async () => {
    const test = await harness();
    await test.onIntervals(4, MONDAY + 7, 777);
    await test.ride(E, MONDAY + 7, 3_400, { name: "Same-day spin", load: 30 });
    await test.ride(B, MONDAY + 6, 3_600, { name: "Day-early ride", load: 50, pairedEventId: 777 });
    await test.match(4, E, MONDAY + 7, 3_400, "suggested");
    const read = await test.rides();
    expect(read.rides.find((ride) => ride.activityId === E)?.match).toEqual({ kind: "none" });
    expect(read.rides.find((ride) => ride.activityId === B)?.match).toMatchObject({
      kind: "confirmed",
      planWorkoutId: workoutId(4),
      by: "intervals",
    });
    expect(
      (await test.matches.readForWorkout(workoutId(4))).map((row) => [
        row.activityId,
        row.decision,
      ]),
    ).toEqual([[B, "confirmed"]]);
    expect(await test.calendarOutcome(4)).toBe("moved");
  });

  it("moves a pairing intervals.icu moved to another ride, and frees the old ride", async () => {
    const test = await harness();
    await test.onIntervals(1, MONDAY, 777);
    await test.ride(B, MONDAY, 3_600, { name: "First ride", load: 50 });
    await test.ride(A, MONDAY, 3_500, { name: "Second ride", load: 45, pairedEventId: 777 });
    await test.match(1, B, MONDAY, 3_600, "confirmed", "platform");
    const read = await test.rides();
    expect(read.rides.find((ride) => ride.activityId === A)?.match).toMatchObject({
      kind: "confirmed",
      planWorkoutId: workoutId(1),
      by: "intervals",
    });
    expect(read.rides.find((ride) => ride.activityId === B)?.match).toEqual({ kind: "none" });
    expect(
      (await test.matches.readForWorkout(workoutId(1)))
        .map((row) => [row.activityId, row.source, row.decision])
        .sort(),
    ).toEqual([[A, "platform", "confirmed"]]);
  });

  it("keeps a No on a hand-made match when intervals.icu pairs the ride elsewhere", async () => {
    const test = await harness({ plan: true, extra: [planWorkout(6, MONDAY)] });
    await test.onIntervals(1, MONDAY, 777);
    await test.ride(A, MONDAY, 3_600, { name: "Ride", load: 50, pairedEventId: 777 });
    await test.match(6, A, MONDAY, 3_600, "confirmed");
    expect((await test.rides()).rides[0]?.match).toMatchObject({
      kind: "confirmed",
      planWorkoutId: workoutId(6),
      by: "you",
    });
    expect(await test.decide(A, confirmed(6), { kind: "extra" })).toMatchObject({
      status: "ride",
      ride: { match: { kind: "none" } },
    });
    expect((await test.rides()).rides[0]?.match).toEqual({ kind: "none" });
    expect(
      (await test.matches.readForWorkout(workoutId(1))).map((row) => [row.source, row.decision]),
    ).toEqual([["platform", "unpaired"]]);
    expect(await test.calendarOutcome(1)).toBe("missed");
  });

  it("drops only the open suggestion whose ride is on another day, and leaves every other row as it was", async () => {
    const test = await harness({ plan: true, extra: [planWorkout(6, MONDAY + 1)] });
    const table = () => test.store.all("SELECT * FROM plan_workout_match ORDER BY id");
    const answer = async (
      match: Awaited<ReturnType<typeof test.match>>,
      decision: "rejected" | "unpaired",
    ) => {
      if (match === null) throw new Error("Expected a stored match");
      await test.matches.decide({
        id: match.id,
        decision,
        decidedAtMs: 2,
        deviceId: "test-device",
        hlcPhysicalMs: 2,
        hlcCounter: 0,
      });
    };
    await test.ride(F, MONDAY + 8, 3_600, { name: "On its day", load: 50 });
    expect((await test.rides()).rides[0]?.match).toMatchObject(suggested(5));
    await test.ride(A, MONDAY + 3, 3_600, { name: "Moved, only suggested", load: 50 });
    await test.match(1, A, MONDAY, 3_600, "suggested");
    await test.ride(B, MONDAY + 3, 3_600, { name: "Moved, confirmed by the athlete", load: 50 });
    await test.match(2, B, MONDAY + 2, 3_600, "confirmed");
    await test.ride(C, MONDAY + 5, 3_600, { name: "Moved, paired", load: 50, pairedEventId: 777 });
    await test.match(3, C, MONDAY + 4, 3_600, "confirmed", "platform");
    await test.ride(D, MONDAY + 6, 3_600, { name: "Moved, turned down", load: 50 });
    await answer(await test.match(4, D, MONDAY + 7, 3_600, "suggested"), "rejected");
    await test.ride(E, MONDAY + 3, 3_600, { name: "Moved, unpaired by the athlete", load: 50 });
    await answer(await test.match(6, E, MONDAY + 1, 3_600, "confirmed", "platform"), "unpaired");
    const before = await table();
    expect(before.map((row) => [row.activity_id, row.source, row.decision])).toEqual([
      [A, "heuristic", "suggested"],
      [B, "heuristic", "confirmed"],
      [C, "platform", "confirmed"],
      [D, "heuristic", "rejected"],
      [E, "platform", "unpaired"],
      [F, "heuristic", "suggested"],
    ]);

    await test.call({ action: "rides", startDateKey: MONDAY + 7, endDateKey: TODAY });
    expect(await table(), "a read of other days").toEqual(before);

    await test.rides();
    expect(await table(), "a read of the days of the rides").toEqual(
      before.filter((row) => row.activity_id !== A),
    );
  });

  it("never suggests or confirms a workout the athlete removed", async () => {
    const test = await harness();
    await test.removed(1, MONDAY);
    await test.ride(A, MONDAY, 3_600, { name: "Ride on a removed day", load: 50 });
    expect((await test.rides()).rides[0]?.match).toEqual({ kind: "none" });
    await test.match(1, A, MONDAY, 3_600, "suggested");
    expect((await test.rides()).rides[0]?.match).toEqual({ kind: "none" });
    expect(
      await test.decide(A, suggested(1), { kind: "confirm", planWorkoutId: workoutId(1) }),
    ).toEqual({ status: "refused", reason: "match-changed" });
    expect(await test.calendarOutcome(1)).toBe("removed-by-you");
  });
  it("brings an intervals.icu pairing back when a later revision carries it again", async () => {
    const test = await harness();
    await test.onIntervals(1, MONDAY, 777);
    await test.ride(A, MONDAY, 3_600, { name: "Paired ride", load: 50, pairedEventId: 777 });
    expect((await test.rides()).rides[0]?.match).toMatchObject({
      kind: "confirmed",
      by: "intervals",
    });
    await test.setPaired(A, null);
    expect((await test.rides()).rides[0]?.match).toMatchObject({
      kind: "suggested",
      planWorkoutId: workoutId(1),
    });
    expect(await test.calendarOutcome(1)).toBe("is-this-it");
    await test.setPaired(A, 777);
    expect((await test.rides()).rides[0]?.match).toMatchObject({
      kind: "confirmed",
      planWorkoutId: workoutId(1),
      by: "intervals",
    });
    expect(
      (await test.matches.readForWorkout(workoutId(1))).map((row) => [row.source, row.decision]),
    ).toEqual([["platform", "confirmed"]]);
    expect(await test.calendarOutcome(1)).toBe("done-as-planned");
  });

  it("asks about a ride again once the intervals.icu pairing that took its workout is gone", async () => {
    const test = await harness();
    await test.onIntervals(4, MONDAY + 7, 777);
    await test.ride(E, MONDAY + 7, 3_400, { name: "Same-day spin", load: 30 });
    await test.ride(B, MONDAY + 6, 3_600, { name: "Day-early ride", load: 50, pairedEventId: 777 });
    await test.match(4, E, MONDAY + 7, 3_400, "suggested");
    expect((await test.rides()).rides.find((ride) => ride.activityId === E)?.match).toEqual({
      kind: "none",
    });
    await test.setPaired(B, null);
    const read = await test.rides();
    expect(read.rides.find((ride) => ride.activityId === E)?.match).toMatchObject({
      kind: "suggested",
      planWorkoutId: workoutId(4),
    });
    expect(read.rides.find((ride) => ride.activityId === B)?.match).toEqual({ kind: "none" });
    expect(await test.calendarOutcome(4)).toBe("is-this-it");
  });

  it("keeps the athlete's No on an intervals.icu pairing across reads", async () => {
    const test = await harness();
    await test.onIntervals(1, MONDAY, 777);
    await test.ride(A, MONDAY, 3_600, { name: "Paired ride", load: 50, pairedEventId: 777 });
    expect((await test.rides()).rides[0]?.match).toMatchObject({
      kind: "confirmed",
      by: "intervals",
    });
    await test.decide(A, confirmed(1), { kind: "extra" });
    expect((await test.rides()).rides[0]?.match).toEqual({ kind: "none" });
    await test.setPaired(A, 777);
    expect((await test.rides()).rides[0]?.match).toEqual({ kind: "none" });
    expect(
      (await test.matches.readForWorkout(workoutId(1))).map((row) => [row.source, row.decision]),
    ).toEqual([["platform", "unpaired"]]);
    expect(await test.calendarOutcome(1)).toBe("missed");
  });
  it("keeps the athlete's own match to a workout they once unpaired in intervals.icu", async () => {
    const test = await harness();
    await test.onIntervals(1, MONDAY, 777);
    await test.ride(A, MONDAY, 3_600, { name: "Paired ride", load: 50, pairedEventId: 777 });
    expect((await test.rides()).rides[0]?.match).toMatchObject({
      kind: "confirmed",
      by: "intervals",
    });
    await test.decide(A, confirmed(1), { kind: "extra" });
    expect(
      await test.decide(A, NONE, { kind: "rematch", planWorkoutId: workoutId(1) }),
    ).toMatchObject({
      status: "ride",
      ride: { match: { kind: "confirmed", planWorkoutId: workoutId(1), by: "you" } },
    });
    await test.setPaired(A, null);
    expect((await test.rides()).rides[0]?.match).toMatchObject({
      kind: "confirmed",
      planWorkoutId: workoutId(1),
      by: "you",
    });
    await test.setPaired(A, 777);
    expect((await test.rides()).rides[0]?.match).toMatchObject({ kind: "confirmed", by: "you" });
    expect(
      (await test.matches.readForWorkout(workoutId(1))).map((row) => [
        row.source,
        row.decision,
        row.providerEventId,
      ]),
    ).toEqual([["heuristic", "confirmed", null]]);
    expect(await test.calendarOutcome(1)).toBe("done-as-planned");
  });
});

describe("a closed Plan's rides", () => {
  const LAST = 19980118;
  const NEXT_ID = `${"0".repeat(25)}Q`;
  const finished = async () => {
    const test = await harness({ plan: true, totalWeeks: 2, extra: [planWorkout(6, LAST)] });
    await test.ride(A, LAST, 3_500, { name: "Last day ride", load: 50 });
    await test.ride(B, MONDAY + 7, 3_600, { name: "Threshold", load: 60 });
    await test.match(4, B, MONDAY + 7, 3_600, "confirmed");
    await test.closePlan("completed");
    return test;
  };
  const shown = (read: Awaited<ReturnType<Awaited<ReturnType<typeof harness>>["rides"]>>) =>
    read.rides.map((ride) => [
      ride.activityId,
      ride.plan === null
        ? null
        : {
            planId: ride.plan.planId,
            status: ride.plan.status,
            trainingWeek: ride.plan.trainingWeek,
          },
      ride.match.kind === "none" ? null : ride.match.planWorkoutId,
    ]);

  it("keeps the Plan, the match and the Training Week the morning after the last day, and still confirms", async () => {
    const test = await finished();
    test.setToday(addCivilDays(LAST, 1));
    const read = await test.rides();
    expect(shown(read)).toEqual([
      [A, { planId: PLAN_ID, status: "closed", trainingWeek: 2 }, workoutId(6)],
      [B, { planId: PLAN_ID, status: "closed", trainingWeek: 2 }, workoutId(4)],
    ]);
    expect(read.rides[0]?.match.kind).toBe("suggested");
    expect(read.rides[1]?.otherWorkouts.map((workout) => workout.planWorkoutId)).toEqual([
      workoutId(3),
      workoutId(5),
    ]);
    expect(
      await test.decide(A, suggested(6), { kind: "confirm", planWorkoutId: workoutId(6) }),
    ).toMatchObject({
      status: "ride",
      ride: {
        activityId: A,
        plan: { planId: PLAN_ID, status: "closed" },
        match: { kind: "confirmed", planWorkoutId: workoutId(6), by: "you" },
      },
    });
    expect(
      await test.call({ action: "ride-plan-detail", activityId: A, open: false }),
    ).toMatchObject({
      status: "ride-plan-detail",
      detail: { kind: "no-steps" },
    });
    expect(await test.decide(B, confirmed(4), { kind: "extra" })).toMatchObject({
      status: "ride",
      ride: { activityId: B, match: { kind: "none" } },
    });
  });

  it("names each ride's Plan and the day it ended", async () => {
    const test = await harness({ plan: true, extra: [planWorkout(6, TODAY)] });
    await test.ride(A, TODAY - 1, 3_600, { name: "Before the stop", load: 50 });
    await test.closePlan("stopped");
    await test.activatePlan(NEXT_ID, TODAY + 1, 4, [planWorkout(8, TODAY + 2)]);
    test.setToday(TODAY + 2);
    await test.ride(B, TODAY + 2, 3_600, { name: "New Plan", load: 50 });
    expect((await test.rides()).rides.map((ride) => ride.plan)).toEqual([
      {
        planId: NEXT_ID,
        name: "Synthetic next block",
        status: "active",
        lastDateKey: addCivilDays(TODAY + 1, 27),
        trainingWeek: 1,
      },
      {
        planId: PLAN_ID,
        name: "Synthetic base",
        status: "closed",
        lastDateKey: TODAY,
        trainingWeek: 2,
      },
    ]);
  });

  it("keeps Confirm, Not this one and Change through the 14th day after the last day", async () => {
    const test = await finished();
    test.setToday(addCivilDays(LAST, 14));
    expect(shown(await test.rides())).toEqual([
      [A, { planId: PLAN_ID, status: "closed", trainingWeek: 2 }, workoutId(6)],
      [B, { planId: PLAN_ID, status: "closed", trainingWeek: 2 }, workoutId(4)],
    ]);
    expect(await test.decide(A, suggested(6), { kind: "extra" })).toMatchObject({
      status: "ride",
      ride: { match: { kind: "none" } },
    });
  });

  it("shows the rides read-only from the 15th day: no suggestion, no other day, and every answer refused", async () => {
    const test = await finished();
    test.setToday(addCivilDays(LAST, 1));
    await test.rides();
    test.setToday(addCivilDays(LAST, 15));
    await test.ride(C, MONDAY + 4, 3_600, { name: "Late upload", load: 45 });
    const read = await test.rides();
    expect(shown(read)).toEqual([
      [A, { planId: PLAN_ID, status: "closed-read-only", trainingWeek: 2 }, null],
      [B, { planId: PLAN_ID, status: "closed-read-only", trainingWeek: 2 }, workoutId(4)],
      [C, { planId: PLAN_ID, status: "closed-read-only", trainingWeek: 1 }, null],
    ]);
    expect(read.rides.every((ride) => ride.otherWorkouts.length === 0)).toBe(true);
    const before = await test.matches.readForPlan(PLAN_ID);
    expect(before.map((record) => record.activityId).sort()).toEqual([A, B]);
    const refusal = { status: "refused", reason: "no-active-plan" };
    expect(await test.decide(A, NONE, { kind: "confirm", planWorkoutId: workoutId(6) })).toEqual(
      refusal,
    );
    expect(await test.decide(B, confirmed(4), { kind: "extra" })).toEqual(refusal);
    expect(await test.decide(C, NONE, { kind: "rematch", planWorkoutId: workoutId(3) })).toEqual(
      refusal,
    );
    expect(await test.matches.readForPlan(PLAN_ID)).toEqual(before);
    expect(test.changed).not.toHaveBeenCalled();
  });

  it("ends a stopped Plan's span on the day it was stopped", async () => {
    const test = await harness({ plan: true, extra: [planWorkout(6, TODAY + 1)] });
    await test.ride(A, TODAY + 1, 3_600, { name: "After the stop", load: 50 });
    await test.ride(B, MONDAY + 8, 3_500, { name: "Before the stop", load: 50 });
    await test.closePlan("stopped");
    test.setToday(TODAY + 2);
    expect(shown(await test.rides())).toEqual([
      [A, null, null],
      [B, { planId: PLAN_ID, status: "closed", trainingWeek: 2 }, workoutId(5)],
    ]);
    expect((await test.matches.readForPlan(PLAN_ID)).map((record) => record.activityId)).toEqual([
      B,
    ]);
  });

  it("offers a stopped Plan's workouts only up to the stop day, and keeps a ride done early for a later one", async () => {
    const test = await harness({
      plan: true,
      extra: [planWorkout(6, TODAY + 1), planWorkout(7, TODAY + 2)],
    });
    await test.ride(A, TODAY, 3_600, { name: "Stop day ride", load: 50 });
    await test.ride(B, TODAY - 1, 3_600, { name: "Done early", load: 50 });
    await test.match(7, B, TODAY - 1, 3_600, "confirmed");
    await test.closePlan("stopped");
    test.setToday(TODAY + 1);
    const read = await test.rides();
    const offered = (activityId: string) =>
      read.rides
        .find((ride) => ride.activityId === activityId)
        ?.otherWorkouts.map((workout) => workout.planWorkoutId);
    expect(offered(A)).toEqual([workoutId(4), workoutId(5)]);
    expect(offered(B)).toEqual([workoutId(4), workoutId(5)]);
    expect(read.rides.find((ride) => ride.activityId === B)?.match).toMatchObject({
      kind: "confirmed",
      planWorkoutId: workoutId(7),
    });
    expect(await test.decide(A, NONE, { kind: "rematch", planWorkoutId: workoutId(6) })).toEqual({
      status: "refused",
      reason: "match-changed",
    });
    expect(
      (await test.matches.readForPlan(PLAN_ID)).map((record) => [
        record.activityId,
        record.planWorkoutId,
        record.decision,
      ]),
    ).toEqual([[B, workoutId(7), "confirmed"]]);
  });

  it("keeps a ride confirmed in the stopped Plan with that Plan on the day a new Plan starts", async () => {
    const test = await harness({ plan: true, extra: [planWorkout(6, TODAY)] });
    await test.ride(A, TODAY, 3_600, { name: "Morning ride", load: 50 });
    await test.match(6, A, TODAY, 3_600, "confirmed");
    await test.closePlan("stopped");
    await test.activatePlan(NEXT_ID, TODAY, 3, [planWorkout(8, TODAY), planWorkout(9, TODAY + 2)]);
    const read = await test.rides();
    expect(shown(read)).toEqual([
      [A, { planId: PLAN_ID, status: "closed", trainingWeek: 2 }, workoutId(6)],
    ]);
    expect(read.rides[0]?.match).toMatchObject({ kind: "confirmed", by: "you" });
    expect(await test.matches.readForPlan(NEXT_ID)).toEqual([]);
    expect(await test.decide(A, confirmed(6), { kind: "extra" })).toMatchObject({
      status: "ride",
      ride: { activityId: A, plan: { planId: NEXT_ID, status: "active" } },
    });
  });

  it("lets go of a stopped Plan's intervals.icu pairing once intervals.icu unpairs the ride or pairs it with the new Plan", async () => {
    const paired = async () => {
      const test = await harness({ plan: true, extra: [planWorkout(6, TODAY)] });
      await test.onIntervals(6, TODAY, 777);
      await test.ride(A, TODAY, 3_600, { name: "Paired ride", load: 50, pairedEventId: 777 });
      await test.rides();
      await test.closePlan("stopped");
      await test.activatePlan(NEXT_ID, TODAY, 3, [planWorkout(8, TODAY)]);
      await test.onIntervals(8, TODAY, 888, NEXT_ID);
      return test;
    };
    const shownRide = async (test: Awaited<ReturnType<typeof harness>>) => {
      const ride = (await test.rides()).rides[0];
      return [ride?.plan?.planId, ride?.match];
    };
    const unpaired = await paired();
    expect(await shownRide(unpaired)).toEqual([
      PLAN_ID,
      expect.objectContaining({ kind: "confirmed", planWorkoutId: workoutId(6), by: "intervals" }),
    ]);
    await unpaired.setPaired(A, null);
    expect(await unpaired.calendarOutcome(8)).toBe("is-this-it");
    expect(await shownRide(unpaired)).toEqual([
      NEXT_ID,
      expect.objectContaining({ kind: "suggested", planWorkoutId: workoutId(8) }),
    ]);
    expect(await unpaired.matches.readForPlan(PLAN_ID)).toEqual([]);
    const repaired = await paired();
    await repaired.setPaired(A, 888);
    expect(await shownRide(repaired)).toEqual([
      NEXT_ID,
      expect.objectContaining({ kind: "confirmed", planWorkoutId: workoutId(8), by: "intervals" }),
    ]);
    expect(await repaired.matches.readForPlan(PLAN_ID)).toEqual([]);
  });

  it("drops the new Plan's older ask about a ride the stopped Plan confirmed, so the Calendar and Activity review ask about the same ride", async () => {
    const test = await harness({ plan: true, extra: [planWorkout(6, TODAY)] });
    await test.ride(A, TODAY, 3_000, { name: "Confirmed in the old Plan", load: 50 });
    await test.ride(B, TODAY, 3_600, { name: "Second ride", load: 50 }, null, {
      startUtc: "1998-01-14T15:00:00Z",
    });
    await test.match(6, A, TODAY, 3_000, "confirmed");
    await test.closePlan("stopped");
    await test.activatePlan(NEXT_ID, TODAY, 3, [planWorkout(8, TODAY)]);
    await test.store.run(
      `INSERT INTO plan_workout_match (id,plan_id,plan_workout_id,activity_id,provider_activity_id,
provider_event_id,source,decision,activity_date_key,activity_sport,activity_duration_s,observed_at_ms,
decided_at_ms,device_id,hlc_physical_ms,hlc_counter)
VALUES (?,?,?,?,NULL,NULL,'heuristic','suggested',?,'cycling',3000,1,NULL,'device-1',1,0)`,
      [`${"0".repeat(24)}99`, NEXT_ID, workoutId(8), A, TODAY],
    );
    const read = await test.call({ action: "read", startDateKey: MONDAY, endDateKey: TODAY + 7 });
    if (read.status !== "calendar" || read.plan === null) throw new Error("Expected a Plan");
    expect(
      read.plan.workouts.find((workout) => workout.id === workoutId(8))?.outcome,
    ).toMatchObject({ kind: "is-this-it", activityId: B });
    expect(
      (await test.rides()).rides.map((ride) => [
        ride.activityId,
        ride.plan?.planId,
        ride.match.kind,
      ]),
    ).toEqual([
      [B, NEXT_ID, "suggested"],
      [A, PLAN_ID, "confirmed"],
    ]);
    const rows = async (planId: string) =>
      (await test.matches.readForPlan(planId)).map((row) => [row.activityId, row.decision]);
    expect(await rows(NEXT_ID)).toEqual([[B, "suggested"]]);
    expect(await rows(PLAN_ID)).toEqual([[A, "confirmed"]]);
  });

  it("lets the new Plan ask about a ride the stopped Plan was told No about", async () => {
    const test = await harness({ plan: true, extra: [planWorkout(6, TODAY)] });
    await test.ride(A, TODAY, 3_600, { name: "Morning ride", load: 50 });
    await test.rides();
    expect(await test.decide(A, suggested(6), { kind: "extra" })).toMatchObject({
      status: "ride",
    });
    await test.closePlan("stopped");
    await test.activatePlan(NEXT_ID, TODAY, 3, [planWorkout(8, TODAY), planWorkout(9, TODAY + 2)]);
    expect(shown(await test.rides())).toEqual([
      [A, { planId: NEXT_ID, status: "active", trainingWeek: 1 }, workoutId(8)],
    ]);
  });

  it("gives the active Plan its own days, and the closed Plan only the days before them", async () => {
    const test = await harness({ plan: true, totalWeeks: 2, extra: [planWorkout(6, LAST)] });
    await test.closePlan("completed");
    await test.activatePlan(NEXT_ID, LAST, 0, [planWorkout(7, LAST), planWorkout(8, LAST + 2)]);
    test.setToday(LAST + 3);
    await test.ride(A, LAST, 3_600, { name: "Shared day", load: 50 });
    await test.ride(B, MONDAY + 8, 3_500, { name: "Old Plan", load: 50 });
    await test.ride(C, LAST + 2, 3_600, { name: "New Plan", load: 50 });
    const read = await test.rides();
    expect(shown(read)).toEqual([
      [C, { planId: NEXT_ID, status: "active", trainingWeek: 1 }, workoutId(8)],
      [A, { planId: NEXT_ID, status: "active", trainingWeek: 1 }, workoutId(7)],
      [B, { planId: PLAN_ID, status: "closed", trainingWeek: 2 }, workoutId(5)],
    ]);
    expect((await test.matches.readForPlan(PLAN_ID)).map((record) => record.activityId)).toEqual([
      B,
    ]);
    expect(
      await test.call({
        action: "decide-ride",
        planId: PLAN_ID,
        activityId: A,
        expected: NONE,
        decision: { kind: "confirm", planWorkoutId: workoutId(6) },
      }),
    ).toEqual({ status: "refused", reason: "no-active-plan" });
  });
});

describe("the next Plan Workout", () => {
  const NEXT_ID = `${"0".repeat(25)}Q`;
  const ahead = [
    planWorkout(6, TODAY),
    planWorkout(7, TODAY + 2),
    planWorkout(8, TODAY + 4),
    planWorkout(9, TODAY + 7),
  ];
  const view = (index: number, dateKey: number) => ({
    planWorkoutId: workoutId(index),
    name: `Endurance ${index}`,
    dateKey,
    durationS: 3_600,
  });

  it("names the first Plan Workout from today on, never one from an earlier day", async () => {
    const test = await harness({ plan: true, extra: ahead });
    expect((await test.rides()).nextWorkout).toEqual(view(6, TODAY));
    test.setToday(TODAY + 1);
    expect((await test.rides()).nextWorkout).toEqual(view(7, TODAY + 2));
  });

  it("skips a workout with a ride waiting for Is this it? or confirmed", async () => {
    const test = await harness({ plan: true, extra: ahead });
    await test.ride(A, TODAY, 3_600, { name: "Morning ride", load: 50 });
    const waiting = await test.rides();
    expect(waiting.rides.find((ride) => ride.activityId === A)?.match).toMatchObject({
      kind: "suggested",
      planWorkoutId: workoutId(6),
    });
    expect(waiting.nextWorkout).toEqual(view(7, TODAY + 2));
    expect(
      await test.decide(A, suggested(6), { kind: "confirm", planWorkoutId: workoutId(6) }),
    ).toMatchObject({ status: "ride" });
    expect((await test.rides()).nextWorkout).toEqual(view(7, TODAY + 2));
    await test.ride(B, TODAY, 2_000, { name: "Ridden early", load: 30 });
    await test.match(7, B, TODAY, 2_000, "confirmed");
    expect((await test.rides()).nextWorkout).toEqual(view(8, TODAY + 4));
  });

  it("skips a workout the athlete removed, or kept as their own in intervals.icu", async () => {
    const test = await harness({ plan: true, extra: ahead });
    await test.removed(6, TODAY);
    await createPlanCalendarMirrorRepository(test.store).writeCopy({
      planId: PLAN_ID,
      planWorkoutId: workoutId(7),
      dateKey: TODAY + 2,
      stateKind: "kept-as-yours",
      stateJson: encodeIcuCopy({ kind: "kept-as-yours", eventId: 4_242 }),
      lastWrite: { kind: "none" },
      updatedAtMs: 1,
    });
    expect((await test.rides()).nextWorkout).toEqual(view(8, TODAY + 4));
  });

  it("has none without a Plan, or once no Plan Workout is left", async () => {
    expect((await (await harness({ plan: false })).rides()).nextWorkout).toBeNull();
    expect((await (await harness()).rides()).nextWorkout).toBeNull();
  });

  it("has none once the Plan is closed, and names the new Plan's first workout before it starts", async () => {
    const test = await harness({ plan: true, extra: ahead });
    await test.ride(A, TODAY, 3_100, { name: "Last Plan ride", load: 50 });
    await test.closePlan("completed");
    const closed = await test.rides();
    expect(closed.rides[0]?.plan).toMatchObject({ planId: PLAN_ID, status: "closed" });
    expect(closed.nextWorkout).toBeNull();
    await test.activatePlan(NEXT_ID, TODAY + 5, 1, [
      planWorkout(20, TODAY + 9),
      planWorkout(21, TODAY + 6),
    ]);
    expect((await test.rides()).nextWorkout).toEqual(view(21, TODAY + 6));
  });
});
