import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  PlanWorkoutMatchValidationError,
  createPlanRepository,
  createPlanWorkoutMatchRepository,
  type PlanRecord,
  type PlanWorkoutMatchRecord,
  type PlanWorkoutRecord,
} from "@enduragent/kernel/planning";
import {
  createTrainingCoverageRepository,
  runMigrations,
  type MigratorStore,
  type SqlStore,
} from "@enduragent/kernel/store";
import { MIGRATIONS } from "@enduragent/kernel/store/migrations";
import { openSqliteStorage } from "../src/sqlite/index.js";

const PLAN_ID = `${"0".repeat(25)}1`;
const WORKOUT_ID = `${"0".repeat(25)}2`;
const MATCH_ID = `${"0".repeat(25)}3`;
const ACTIVITY_ID = "a".repeat(64);

const plan: PlanRecord = {
  id: PLAN_ID,
  originId: null,
  name: "Gran Fondo Plan",
  primaryGoal: "Finish",
  startDateKey: 20260824,
  targetDateKey: null,
  status: "active",
  kind: "short_race_preparation",
  totalWeeks: 4,
  weekStartDay: 1,
  structureJson: "{}",
  createdAtMs: 1,
  updatedAtMs: 1,
  deviceId: "device-1",
  hlcPhysicalMs: 1,
  hlcCounter: 0,
};

const workout: PlanWorkoutRecord = {
  id: WORKOUT_ID,
  planId: PLAN_ID,
  dateKey: 20260825,
  sport: "cycling",
  name: "Endurance",
  durationS: 5_400,
  structureJson: "{}",
  origin: "coach",
  deviceId: "device-1",
  hlcPhysicalMs: 1,
  hlcCounter: 0,
};

function suggestion(overrides: Partial<PlanWorkoutMatchRecord> = {}): PlanWorkoutMatchRecord {
  return {
    id: MATCH_ID,
    planId: PLAN_ID,
    planWorkoutId: WORKOUT_ID,
    activityId: ACTIVITY_ID,
    providerActivityId: "i123",
    providerEventId: null,
    source: "heuristic",
    decision: "suggested",
    activityDateKey: 20260825,
    activitySport: "cycling",
    activityDurationS: 5_100,
    observedAtMs: 10,
    decidedAtMs: null,
    deviceId: "device-1",
    hlcPhysicalMs: 10,
    hlcCounter: 0,
    ...overrides,
  };
}

describe("Plan WorkoutMatch repository", () => {
  let store: SqlStore & MigratorStore;

  beforeEach(async () => {
    store = openSqliteStorage(":memory:");
    await runMigrations(store, MIGRATIONS);
    await createPlanRepository(store).replace(plan, [workout]);
  });

  afterEach(async () => {
    await store.close();
  });

  it("persists athlete confirmation and never overwrites it with another heuristic observation", async () => {
    const repository = createPlanWorkoutMatchRepository(store);
    await expect(repository.observe(suggestion())).resolves.toEqual(suggestion());
    const confirmed = await repository.decide({
      id: MATCH_ID,
      decision: "confirmed",
      decidedAtMs: 11,
      deviceId: "device-1",
      hlcPhysicalMs: 11,
      hlcCounter: 0,
    });
    expect(confirmed).toMatchObject({ decision: "confirmed", decidedAtMs: 11 });
    await expect(
      repository.observe(suggestion({ observedAtMs: 12, hlcPhysicalMs: 12 })),
    ).resolves.toMatchObject({ decision: "confirmed", decidedAtMs: 11 });
    await expect(
      repository.decide({
        id: MATCH_ID,
        decision: "unpaired",
        decidedAtMs: 13,
        deviceId: "device-1",
        hlcPhysicalMs: 13,
        hlcCounter: 0,
      }),
    ).rejects.toEqual(new PlanWorkoutMatchValidationError("invalid-transition"));
  });

  it("lets the athlete take back a confirmation, and confirm a refused pairing later", async () => {
    const repository = createPlanWorkoutMatchRepository(store);
    await repository.observe(suggestion());
    const stamp = (at: number) => ({
      id: MATCH_ID,
      decidedAtMs: at,
      deviceId: "device-1",
      hlcPhysicalMs: at,
      hlcCounter: 0,
    });
    await repository.decide({ ...stamp(11), decision: "confirmed" });
    await expect(repository.decide({ ...stamp(12), decision: "rejected" })).resolves.toMatchObject({
      decision: "rejected",
      decidedAtMs: 12,
    });
    await expect(
      repository.observe(suggestion({ observedAtMs: 13, hlcPhysicalMs: 13 })),
    ).resolves.toMatchObject({ decision: "rejected", decidedAtMs: 12 });
    await expect(repository.decide({ ...stamp(14), decision: "confirmed" })).resolves.toMatchObject(
      { decision: "confirmed", decidedAtMs: 14 },
    );
  });

  it("never adds a second confirmed match, or a suggestion, for a workout or ride already confirmed", async () => {
    const second = { ...workout, id: `${"0".repeat(25)}5`, dateKey: 20260826 };
    await createPlanRepository(store).replace(plan, [workout, second]);
    const repository = createPlanWorkoutMatchRepository(store);
    const otherRide = "b".repeat(64);
    const confirmedAt = { decidedAtMs: 10 };
    await repository.observe(
      suggestion({ decision: "confirmed", decidedAtMs: confirmedAt.decidedAtMs }),
    );
    await expect(
      repository.observe(suggestion({ id: `${"0".repeat(25)}6`, activityId: otherRide })),
    ).resolves.toBeNull();
    await expect(
      repository.observe(suggestion({ id: `${"0".repeat(25)}7`, planWorkoutId: second.id })),
    ).resolves.toBeNull();
    await expect(
      repository.observe(
        suggestion({
          id: `${"0".repeat(25)}8`,
          planWorkoutId: second.id,
          source: "platform",
          providerEventId: 77,
          decision: "confirmed",
          decidedAtMs: 10,
        }),
      ),
    ).resolves.toBeNull();
    await expect(
      repository.observe(
        suggestion({ id: `${"0".repeat(25)}9`, planWorkoutId: second.id, activityId: otherRide }),
      ),
    ).resolves.toMatchObject({ decision: "suggested" });
    expect((await repository.readForPlan(PLAN_ID)).map((row) => row.id)).toEqual([
      MATCH_ID,
      `${"0".repeat(25)}9`,
    ]);
  });

  describe("across Plans", () => {
    const NEXT_PLAN_ID = `${"0".repeat(24)}1N`;
    const NEXT_WORKOUT_ID = `${"0".repeat(24)}2N`;
    const RIDE_DAY = 19980106;
    const twoPlans = async () => {
      const first = { ...plan, startDateKey: 19980105 };
      const firstWorkout = { ...workout, dateKey: RIDE_DAY };
      await createPlanRepository(store).replace(first, [firstWorkout]);
      await createPlanRepository(store).replace({ ...first, id: NEXT_PLAN_ID }, [
        { ...firstWorkout, id: NEXT_WORKOUT_ID, planId: NEXT_PLAN_ID },
      ]);
    };
    const inFirst = (overrides: Partial<PlanWorkoutMatchRecord> = {}) =>
      suggestion({ activityDateKey: RIDE_DAY, ...overrides });
    const inNext = (id: string, overrides: Partial<PlanWorkoutMatchRecord> = {}) =>
      inFirst({ id, planId: NEXT_PLAN_ID, planWorkoutId: NEXT_WORKOUT_ID, ...overrides });
    const stored = (row: PlanWorkoutMatchRecord) =>
      store.run(
        `INSERT INTO plan_workout_match (id,plan_id,plan_workout_id,activity_id,provider_activity_id,
provider_event_id,source,decision,activity_date_key,activity_sport,activity_duration_s,observed_at_ms,
decided_at_ms,device_id,hlc_physical_ms,hlc_counter)
VALUES (?,?,?,?,NULL,NULL,'heuristic',?,?,'cycling',5100,10,?,'device-1',10,0)`,
        [
          row.id,
          row.planId,
          row.planWorkoutId,
          row.activityId,
          row.decision,
          row.activityDateKey,
          row.decidedAtMs,
        ],
      );

    it("keeps a ride confirmed in one Plan out of every other Plan", async () => {
      await twoPlans();
      const repository = createPlanWorkoutMatchRepository(store);
      const asked = await repository.observe(inNext(`${"0".repeat(24)}3N`));
      expect(asked).toMatchObject({ decision: "suggested" });
      await repository.observe(inFirst({ decision: "confirmed", decidedAtMs: 10 }));
      expect(await repository.readForPlan(NEXT_PLAN_ID)).toEqual([]);
      await expect(repository.observe(inNext(`${"0".repeat(24)}4N`))).resolves.toBeNull();
      await expect(
        repository.observe(
          inNext(`${"0".repeat(24)}5N`, {
            source: "platform",
            providerEventId: 77,
            decision: "confirmed",
            decidedAtMs: 10,
          }),
        ),
      ).resolves.toBeNull();
      expect(await repository.readForPlan(NEXT_PLAN_ID)).toEqual([]);
      expect((await repository.readForPlan(PLAN_ID)).map((row) => row.decision)).toEqual([
        "confirmed",
      ]);
    });

    it("refuses to confirm, in another Plan, a suggestion for a ride one Plan confirmed", async () => {
      await twoPlans();
      const repository = createPlanWorkoutMatchRepository(store);
      const asked = inNext(`${"0".repeat(24)}3N`);
      await repository.observe(asked);
      await stored(inFirst({ decision: "confirmed", decidedAtMs: 10 }));
      await expect(
        repository.decide({
          id: asked.id,
          decision: "confirmed",
          decidedAtMs: 20,
          deviceId: "device-1",
          hlcPhysicalMs: 20,
          hlcCounter: 0,
        }),
      ).rejects.toMatchObject({ code: "already-confirmed" });
    });

    it("drops another Plan's older suggestion for a ride one Plan confirmed once it is seen again", async () => {
      await twoPlans();
      const repository = createPlanWorkoutMatchRepository(store);
      const asked = inNext(`${"0".repeat(24)}3N`);
      await stored(asked);
      await stored(inFirst({ decision: "confirmed", decidedAtMs: 10 }));
      await expect(
        repository.observe(inNext(`${"0".repeat(24)}4N`, { activityDurationS: 5_200 })),
      ).resolves.toBeNull();
      await expect(repository.observe(inNext(`${"0".repeat(24)}5N`))).resolves.toBeNull();
      expect(await repository.readForPlan(NEXT_PLAN_ID)).toEqual([]);
      expect((await repository.readForPlan(PLAN_ID)).map((row) => row.decision)).toEqual([
        "confirmed",
      ]);
    });

    it("drops only a Plan's own older suggestions for rides another Plan confirmed", async () => {
      await twoPlans();
      const repository = createPlanWorkoutMatchRepository(store);
      const otherRide = "b".repeat(64);
      await stored(inFirst({ decision: "confirmed", decidedAtMs: 10 }));
      await stored(inNext(`${"0".repeat(24)}3N`));
      await stored(inNext(`${"0".repeat(24)}4N`, { activityId: otherRide }));
      const rows = async (planId: string) =>
        (await repository.readForPlan(planId)).map((row) => [row.activityId, row.decision]);
      await repository.dropHeldSuggestions(PLAN_ID);
      expect(await rows(PLAN_ID)).toEqual([[ACTIVITY_ID, "confirmed"]]);
      expect(await rows(NEXT_PLAN_ID)).toHaveLength(2);
      await repository.dropHeldSuggestions(NEXT_PLAN_ID);
      await repository.dropHeldSuggestions(NEXT_PLAN_ID);
      expect(await rows(NEXT_PLAN_ID)).toEqual([[otherRide, "suggested"]]);
      expect(await rows(PLAN_ID)).toEqual([[ACTIVITY_ID, "confirmed"]]);
    });
  });

  it("refuses to confirm a ride for a workout another ride has, or a second workout for a ride", async () => {
    const second = { ...workout, id: `${"0".repeat(25)}5`, dateKey: 20260826 };
    await createPlanRepository(store).replace(plan, [workout, second]);
    const repository = createPlanWorkoutMatchRepository(store);
    const otherRide = "b".repeat(64);
    const otherRideMatch = `${"0".repeat(25)}6`;
    const secondWorkoutMatch = `${"0".repeat(25)}7`;
    await repository.observe(suggestion());
    await repository.observe(suggestion({ id: otherRideMatch, activityId: otherRide }));
    await repository.observe(suggestion({ id: secondWorkoutMatch, planWorkoutId: second.id }));
    const decide = (id: string, decision: "confirmed" | "rejected", at: number) =>
      repository.decide({
        id,
        decision,
        decidedAtMs: at,
        deviceId: "device-1",
        hlcPhysicalMs: at,
        hlcCounter: 0,
      });
    await decide(otherRideMatch, "rejected", 11);
    await decide(secondWorkoutMatch, "rejected", 11);
    await decide(MATCH_ID, "confirmed", 11);
    await expect(decide(otherRideMatch, "confirmed", 12)).rejects.toEqual(
      new PlanWorkoutMatchValidationError("already-confirmed"),
    );
    await expect(decide(secondWorkoutMatch, "confirmed", 12)).rejects.toEqual(
      new PlanWorkoutMatchValidationError("already-confirmed"),
    );
    expect((await repository.readForPlan(PLAN_ID)).map((row) => [row.id, row.decision])).toEqual([
      [MATCH_ID, "confirmed"],
      [otherRideMatch, "rejected"],
      [secondWorkoutMatch, "rejected"],
    ]);
    await decide(MATCH_ID, "rejected", 13);
    await expect(decide(otherRideMatch, "confirmed", 14)).resolves.toMatchObject({
      decision: "confirmed",
    });
  });

  it("clears the workout's and the ride's other suggestions once a match is confirmed", async () => {
    const second = { ...workout, id: `${"0".repeat(25)}5`, dateKey: 20260826 };
    await createPlanRepository(store).replace(plan, [workout, second]);
    const repository = createPlanWorkoutMatchRepository(store);
    const otherRide = "b".repeat(64);
    const thirdRide = "c".repeat(64);
    await repository.observe(suggestion());
    await repository.observe(suggestion({ id: `${"0".repeat(25)}6`, activityId: otherRide }));
    await repository.observe(suggestion({ id: `${"0".repeat(25)}7`, planWorkoutId: second.id }));
    await repository.observe(
      suggestion({ id: `${"0".repeat(25)}8`, planWorkoutId: second.id, activityId: thirdRide }),
    );
    await repository.decide({
      id: MATCH_ID,
      decision: "confirmed",
      decidedAtMs: 11,
      deviceId: "device-1",
      hlcPhysicalMs: 11,
      hlcCounter: 0,
    });
    expect(
      (await repository.readForPlan(PLAN_ID)).map((row) => [row.id.slice(-1), row.decision]),
    ).toEqual([
      ["3", "confirmed"],
      ["8", "suggested"],
    ]);
    await repository.observe(
      suggestion({
        id: `${"0".repeat(25)}9`,
        planWorkoutId: second.id,
        activityId: otherRide,
        source: "platform",
        providerEventId: 77,
        decision: "confirmed",
        decidedAtMs: 12,
        observedAtMs: 12,
        hlcPhysicalMs: 12,
      }),
    );
    expect(
      (await repository.readForWorkout(second.id)).map((row) => [row.activityId, row.decision]),
    ).toEqual([[otherRide, "confirmed"]]);
  });

  it("lets the system withdraw only what it derived, never the athlete's own answers", async () => {
    const second = { ...workout, id: `${"0".repeat(25)}5`, dateKey: 20260826 };
    const third = { ...workout, id: `${"0".repeat(25)}A`, dateKey: 20260827 };
    await createPlanRepository(store).replace(plan, [workout, second, third]);
    const repository = createPlanWorkoutMatchRepository(store);
    const id = (last: string) => `${"0".repeat(25)}${last}`;
    await repository.observe(suggestion());
    await repository.observe(
      suggestion({
        id: id("6"),
        planWorkoutId: second.id,
        activityId: "b".repeat(64),
        source: "platform",
        providerEventId: 77,
        decision: "confirmed",
        decidedAtMs: 10,
      }),
    );
    await repository.observe(
      suggestion({
        id: id("7"),
        activityId: "c".repeat(64),
        source: "platform",
        providerEventId: 78,
        decision: "unpaired",
        decidedAtMs: 10,
      }),
    );
    await repository.observe(suggestion({ id: id("8"), activityId: "d".repeat(64) }));
    await repository.observe(
      suggestion({
        id: id("9"),
        planWorkoutId: third.id,
        activityId: "e".repeat(64),
        decision: "confirmed",
        decidedAtMs: 10,
      }),
    );
    await repository.decide({
      id: id("8"),
      decision: "rejected",
      decidedAtMs: 11,
      deviceId: "device-1",
      hlcPhysicalMs: 11,
      hlcCounter: 0,
    });
    for (const row of [MATCH_ID, id("6"), id("7"), id("8"), id("9")]) {
      await repository.withdraw(row);
    }
    expect(
      (await repository.readForPlan(PLAN_ID)).map((row) => [row.id.slice(-1), row.decision]),
    ).toEqual([
      ["7", "unpaired"],
      ["8", "rejected"],
      ["9", "confirmed"],
    ]);
  });

  it("leaves an unchanged suggestion as it was, and refreshes one whose ride changed", async () => {
    const repository = createPlanWorkoutMatchRepository(store);
    await repository.observe(suggestion());
    await expect(
      repository.observe(
        suggestion({ id: `${"0".repeat(25)}6`, observedAtMs: 20, hlcPhysicalMs: 20 }),
      ),
    ).resolves.toEqual(suggestion());
    await expect(
      repository.observe(
        suggestion({
          id: `${"0".repeat(25)}6`,
          observedAtMs: 21,
          hlcPhysicalMs: 21,
          activityDurationS: 4_800,
        }),
      ),
    ).resolves.toMatchObject({ id: MATCH_ID, observedAtMs: 21, activityDurationS: 4_800 });
  });

  it("stores an unpaired intervals.icu row even when the workout has another confirmed match", async () => {
    const repository = createPlanWorkoutMatchRepository(store);
    await repository.observe(suggestion({ decision: "confirmed", decidedAtMs: 10 }));
    await expect(
      repository.observe(
        suggestion({
          id: `${"0".repeat(25)}6`,
          activityId: "b".repeat(64),
          source: "platform",
          providerEventId: 77,
          decision: "unpaired",
          decidedAtMs: 10,
        }),
      ),
    ).resolves.toMatchObject({ decision: "unpaired", source: "platform" });
  });

  it("clears only an unpaired intervals.icu row for the athlete's own match", async () => {
    const repository = createPlanWorkoutMatchRepository(store);
    const id = (last: string) => `${"0".repeat(25)}${last}`;
    const platform = {
      source: "platform" as const,
      providerEventId: 77,
      decidedAtMs: 10,
    };
    await repository.observe(suggestion({ ...platform, id: id("6"), decision: "unpaired" }));
    await repository.observe(
      suggestion({ ...platform, id: id("7"), activityId: "b".repeat(64), decision: "confirmed" }),
    );
    await repository.clearUnpaired(id("7"));
    await repository.clearUnpaired(id("6"));
    expect(
      (await repository.readForPlan(PLAN_ID)).map((row) => [row.id.slice(-1), row.decision]),
    ).toEqual([["7", "confirmed"]]);
  });

  it("reads canonical activities and reports stale Intervals sync honestly", async () => {
    const repository = createPlanWorkoutMatchRepository(store);
    await store.run(
      "INSERT INTO workout(workout_key,start_utc,is_multisport,dedup_cluster_id) VALUES(?,?,?,?)",
      ["b".repeat(64), 1, 0, "cluster-1"],
    );
    await store.run(
      `INSERT INTO session(
session_key,workout_key,session_seq,sport,start_utc,local_date_key,elapsed_s,is_transition
) VALUES(?,?,?,?,?,?,?,?)`,
      [ACTIVITY_ID, "b".repeat(64), 0, "cycling", 1, 20260825, 5_100, 0],
    );
    await expect(repository.listActivities(20260824, 20260830)).resolves.toEqual([
      {
        activityId: ACTIVITY_ID,
        providerActivityId: null,
        dateKey: 20260825,
        sport: "cycling",
        durationS: 5_100,
        pairedEventId: null,
      },
    ]);
    await store.run(
      "INSERT INTO sync_failure(source,severity,detail,logical_ordinal) VALUES(?,?,?,?)",
      ["intervals-icu", "warn", "source temporarily unavailable", 1],
    );
    await expect(repository.readSyncStatus()).resolves.toEqual({
      lastSuccessfulSyncAtMs: null,
      awaitingSync: true,
    });
  });

  it("reads the last successful sync from the capture's commit, not from the newest ride", async () => {
    const repository = createPlanWorkoutMatchRepository(store);
    const rideStartS = Date.parse("1998-08-27T08:00:00Z") / 1_000;
    const syncedAtS = Date.parse("1998-08-31T06:00:00Z") / 1_000;
    await store.run(
      `INSERT INTO source_artifact (artifact_key,source,lane,external_id,artifact_kind,archive_address,archive_rel_path,archive_epoch_s)
      VALUES ('ride-artifact','intervals-icu','activities','i1998','snapshot',?,'1998/08/ride.json.gz',?)`,
      ["d".repeat(64), rideStartS],
    );
    await expect(repository.readSyncStatus()).resolves.toEqual({
      lastSuccessfulSyncAtMs: null,
      awaitingSync: false,
    });

    const coverage = createTrainingCoverageRepository();
    const commit = (input: {
      readonly authorityKind: "reference-capture" | "activity-backfill";
      readonly authorityId: string;
      readonly committedEpochSeconds: number;
    }) =>
      store.transaction(() =>
        coverage.appendCommitInTransaction(store, {
          ...input,
          source: "intervals-icu",
          lane: "activities",
          calendarTimeZone: "UTC",
          coveredOldest: "1998-06-01",
          coveredNewest: "1998-08-30",
          gaps: { datedLocalDates: [], undatedCount: 0 },
        }),
      );
    await commit({
      authorityKind: "reference-capture",
      authorityId: "capture-1998-08-30",
      committedEpochSeconds: syncedAtS - 86_400,
    });
    await commit({
      authorityKind: "reference-capture",
      authorityId: "capture-1998-08-31",
      committedEpochSeconds: syncedAtS,
    });
    await commit({
      authorityKind: "activity-backfill",
      authorityId: "backfill-1998-08-31",
      committedEpochSeconds: syncedAtS + 600,
    });
    await expect(repository.readSyncStatus()).resolves.toEqual({
      lastSuccessfulSyncAtMs: syncedAtS * 1_000,
      awaitingSync: false,
    });
  });
});
