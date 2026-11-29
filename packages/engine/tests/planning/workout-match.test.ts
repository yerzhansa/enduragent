import { describe, expect, it } from "vitest";
import type {
  PlanActivityObservation,
  PlanWorkoutMatchRecord,
  PlanWorkoutMatchRepository,
  PlanWorkoutRecord,
} from "@enduragent/kernel/planning";
import {
  projectWorkoutMatches,
  refreshPlanWorkoutMatches,
} from "../../src/planning/workout-match.js";

const PLAN_ID = `${"0".repeat(25)}1`;
const ENDURANCE_ID = `${"0".repeat(25)}2`;
const RACE_ID = `${"0".repeat(25)}3`;
const ACTIVITY_ID = "a".repeat(64);

function workout(
  overrides: Partial<PlanWorkoutRecord> & Pick<PlanWorkoutRecord, "id">,
): PlanWorkoutRecord {
  return {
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
    ...overrides,
  };
}

function memoryRepository(input: {
  activities: readonly PlanActivityObservation[];
  providerEventId?: number;
}): PlanWorkoutMatchRepository & { records: PlanWorkoutMatchRecord[] } {
  const records: PlanWorkoutMatchRecord[] = [];
  return {
    records,
    async observe(record) {
      const existing = records.find(
        (candidate) =>
          candidate.planWorkoutId === record.planWorkoutId &&
          candidate.activityId === record.activityId,
      );
      if (existing !== undefined) return existing;
      records.push(record);
      return record;
    },
    async readForPlan() {
      return records;
    },
    async readForWorkout(planWorkoutId) {
      return records.filter((record) => record.planWorkoutId === planWorkoutId);
    },
    async readPairings() {
      return records.filter(
        (record) => record.source === "platform" && record.decision === "confirmed",
      );
    },
    async decide() {
      throw new Error("unused");
    },
    async withdraw(id) {
      records.splice(
        records.findIndex((record) => record.id === id),
        1,
      );
    },
    dropHeldSuggestions: async () => undefined,
    async clearUnpaired() {
      throw new Error("unused");
    },
    async listActivities() {
      return input.activities;
    },
    async readProviderIdentities() {
      return input.providerEventId === undefined
        ? []
        : [{ planWorkoutId: ENDURANCE_ID, providerEventId: input.providerEventId }];
    },
    async readSyncStatus() {
      return { lastSuccessfulSyncAtMs: 1, awaitingSync: false };
    },
  };
}

const identity = {
  newId: () => `${"0".repeat(25)}4`,
  deviceId: async () => "device-1",
  stamp: () => ({ physicalMs: 10, counter: 0 }),
};

describe("WorkoutMatch", () => {
  it("trusts the provider pairing but never matches an explicitly marked race", async () => {
    const repository = memoryRepository({
      providerEventId: 42,
      activities: [
        {
          activityId: ACTIVITY_ID,
          providerActivityId: "i1",
          pairedEventId: 42,
          dateKey: 20260825,
          sport: "cycling",
          durationS: 5_400,
        },
      ],
    });
    await refreshPlanWorkoutMatches({
      planId: PLAN_ID,
      workouts: [
        workout({ id: ENDURANCE_ID }),
        workout({ id: RACE_ID, name: "Race", structureJson: '{"race":true}' }),
      ],
      startDateKey: 20260824,
      endDateKey: 20260830,
      repository,
      identity,
    });
    expect(repository.records).toEqual([
      expect.objectContaining({
        planWorkoutId: ENDURANCE_ID,
        source: "platform",
        decision: "confirmed",
        providerEventId: 42,
      }),
    ]);
  });

  it("requires confirmation for the fallback heuristic and projects honest five-state labels", async () => {
    const repository = memoryRepository({
      activities: [
        {
          activityId: ACTIVITY_ID,
          providerActivityId: "i1",
          pairedEventId: null,
          dateKey: 20260825,
          sport: "cycling",
          durationS: 5_100,
        },
      ],
    });
    const result = await refreshPlanWorkoutMatches({
      planId: PLAN_ID,
      workouts: [workout({ id: ENDURANCE_ID })],
      startDateKey: 20260824,
      endDateKey: 20260830,
      repository,
      identity,
    });
    expect(result.matches).toEqual([
      expect.objectContaining({ source: "heuristic", decision: "suggested" }),
    ]);
    expect(
      projectWorkoutMatches({
        workouts: [workout({ id: ENDURANCE_ID })],
        activities: result.activities,
        matches: result.matches,
        todayDateKey: 20260826,
        awaitingSync: false,
      }),
    ).toEqual([
      expect.objectContaining({
        workoutId: ENDURANCE_ID,
        activityId: ACTIVITY_ID,
        status: "decision-needed",
        requiresConfirmation: true,
      }),
    ]);
    expect(
      projectWorkoutMatches({
        workouts: [workout({ id: ENDURANCE_ID, dateKey: 20260824 })],
        activities: [],
        matches: [],
        todayDateKey: 20260826,
        awaitingSync: false,
      })[0],
    ).toMatchObject({ status: "missed" });
  });
  it("stores no length for a zero-length ride, and shows a confirmed ride before an older suggestion", async () => {
    const repository = memoryRepository({
      providerEventId: 42,
      activities: [
        {
          activityId: ACTIVITY_ID,
          providerActivityId: "i1",
          pairedEventId: 42,
          dateKey: 20260825,
          sport: "cycling",
          durationS: 0,
        },
      ],
    });
    await refreshPlanWorkoutMatches({
      planId: PLAN_ID,
      workouts: [workout({ id: ENDURANCE_ID })],
      startDateKey: 20260824,
      endDateKey: 20260830,
      repository,
      identity,
    });
    expect(repository.records).toEqual([
      expect.objectContaining({ decision: "confirmed", activityDurationS: null }),
    ]);
    const confirmed = repository.records[0];
    if (confirmed === undefined) throw new Error("Expected a confirmed match");
    const older: PlanWorkoutMatchRecord = {
      ...confirmed,
      id: `${"0".repeat(25)}9`,
      activityId: "b".repeat(64),
      source: "heuristic",
      providerEventId: null,
      decision: "suggested",
      decidedAtMs: null,
    };
    expect(
      projectWorkoutMatches({
        workouts: [workout({ id: ENDURANCE_ID })],
        activities: [],
        matches: [confirmed, older],
        todayDateKey: 20260826,
        awaitingSync: false,
      })[0],
    ).toMatchObject({ status: "as-planned", activityId: ACTIVITY_ID });
  });
});

describe("WorkoutMatch on an event day", () => {
  const RACE_DAY = 19980111;
  const LONG = "b".repeat(64);
  const SHORT = "c".repeat(64);
  const event = (overrides: Partial<PlanWorkoutRecord> = {}) =>
    workout({
      id: RACE_ID,
      dateKey: RACE_DAY,
      sport: "Ride",
      name: "Synthetic race",
      durationS: 3_600,
      structureJson: JSON.stringify({ kind: "event", name: "Synthetic race", minutes: 60 }),
      ...overrides,
    });
  const ride = (activityId: string, durationS: number | null, sport = "cycling") => ({
    activityId,
    providerActivityId: null,
    pairedEventId: null,
    dateKey: RACE_DAY,
    sport,
    durationS,
  });
  let nextId = 0;
  const refresh = async (
    repository: ReturnType<typeof memoryRepository>,
    workouts: readonly PlanWorkoutRecord[],
  ) =>
    refreshPlanWorkoutMatches({
      planId: PLAN_ID,
      workouts,
      startDateKey: 19980105,
      endDateKey: RACE_DAY,
      repository,
      identity: { ...identity, newId: () => `${"0".repeat(24)}N${++nextId}` },
    });
  const stored = (
    planWorkoutId: string,
    activityId: string,
    decision: PlanWorkoutMatchRecord["decision"],
  ): PlanWorkoutMatchRecord => ({
    id: `${"0".repeat(24)}S${planWorkoutId.slice(-1)}${activityId.slice(0, 1)}`,
    planId: PLAN_ID,
    planWorkoutId,
    activityId,
    providerActivityId: null,
    providerEventId: null,
    source: "heuristic",
    decision,
    activityDateKey: RACE_DAY,
    activitySport: "cycling",
    activityDurationS: null,
    observedAtMs: 1,
    decidedAtMs: decision === "suggested" ? null : 2,
    deviceId: "device-1",
    hlcPhysicalMs: 1,
    hlcCounter: 0,
  });
  const SECOND_EVENT_ID = `${"0".repeat(25)}5`;
  const secondEvent = () =>
    event({
      id: SECOND_EVENT_ID,
      name: "Synthetic criterium",
      durationS: 2_700,
      structureJson: JSON.stringify({ kind: "event", name: "Synthetic criterium", minutes: 45 }),
    });
  const suggestions = (repository: ReturnType<typeof memoryRepository>) =>
    repository.records
      .filter((record) => record.decision === "suggested")
      .map((record) => [record.planWorkoutId, record.activityId]);

  it("suggests a 60-minute event for a 5-hour ride that day", async () => {
    const repository = memoryRepository({ activities: [ride(LONG, 18_000)] });
    await refresh(repository, [event()]);
    expect(suggestions(repository)).toEqual([[RACE_ID, LONG]]);
    expect(repository.records[0]).toMatchObject({ source: "heuristic", activityDurationS: 18_000 });
  });

  it("suggests the event for the longest of two rides, even when the shorter one is nearer its length", async () => {
    const repository = memoryRepository({ activities: [ride(SHORT, 3_300), ride(LONG, 17_520)] });
    await refresh(repository, [event()]);
    expect(suggestions(repository)).toEqual([[RACE_ID, LONG]]);
  });

  it("suggests a Supporting Event on its day the same way", async () => {
    const repository = memoryRepository({ activities: [ride(SHORT, 2_700), ride(LONG, 11_100)] });
    await refresh(repository, [
      event({
        name: "Synthetic criterium",
        durationS: 2_700,
        structureJson: JSON.stringify({
          kind: "event",
          name: "Synthetic criterium",
          minutes: 45,
          supportingEventId: "01HZZZZZZZZZZZZZZZZZZZZZZZ",
        }),
      }),
    ]);
    expect(suggestions(repository)).toEqual([[RACE_ID, LONG]]);
  });

  it("gives the event the longest ride before an ordinary workout that day takes it", async () => {
    const repository = memoryRepository({ activities: [ride(SHORT, 3_500), ride(LONG, 3_700)] });
    await refresh(repository, [
      workout({ id: ENDURANCE_ID, dateKey: RACE_DAY, durationS: 3_700 }),
      event(),
    ]);
    expect(suggestions(repository).sort()).toEqual(
      [
        [RACE_ID, LONG],
        [ENDURANCE_ID, SHORT],
      ].sort(),
    );
  });

  it("asks about the next longest ride once the athlete said No to the longest", async () => {
    const repository = memoryRepository({ activities: [ride(SHORT, 3_300), ride(LONG, 17_520)] });
    repository.records.push({
      id: `${"0".repeat(25)}8`,
      planId: PLAN_ID,
      planWorkoutId: RACE_ID,
      activityId: LONG,
      providerActivityId: null,
      providerEventId: null,
      source: "heuristic",
      decision: "rejected",
      activityDateKey: RACE_DAY,
      activitySport: "cycling",
      activityDurationS: 17_520,
      observedAtMs: 1,
      decidedAtMs: 2,
      deviceId: "device-1",
      hlcPhysicalMs: 1,
      hlcCounter: 0,
    });
    await refresh(repository, [event()]);
    expect(suggestions(repository)).toEqual([[RACE_ID, SHORT]]);
  });

  it("moves the event's question to a longer ride that syncs later, so only the longest asks", async () => {
    const repository = memoryRepository({ activities: [ride(SHORT, 1_800), ride(LONG, 17_520)] });
    repository.records.push({
      id: `${"0".repeat(25)}7`,
      planId: PLAN_ID,
      planWorkoutId: RACE_ID,
      activityId: SHORT,
      providerActivityId: null,
      providerEventId: null,
      source: "heuristic",
      decision: "suggested",
      activityDateKey: RACE_DAY,
      activitySport: "cycling",
      activityDurationS: 1_800,
      observedAtMs: 1,
      decidedAtMs: null,
      deviceId: "device-1",
      hlcPhysicalMs: 1,
      hlcCounter: 0,
    });
    await refresh(repository, [event()]);
    expect(suggestions(repository)).toEqual([[RACE_ID, LONG]]);
  });

  it("keeps a ride the day's workout asks about out of the event's next pick after a No", async () => {
    const repository = memoryRepository({ activities: [ride(LONG, 17_520), ride(SHORT, 1_800)] });
    repository.records.push(
      stored(RACE_ID, LONG, "rejected"),
      stored(ENDURANCE_ID, SHORT, "suggested"),
    );
    await refresh(repository, [
      event(),
      workout({ id: ENDURANCE_ID, dateKey: RACE_DAY, durationS: 1_800 }),
    ]);
    expect(suggestions(repository)).toEqual([[ENDURANCE_ID, SHORT]]);
  });

  it("withdraws another workout's question about the day's longest ride when the event takes it", async () => {
    const repository = memoryRepository({ activities: [ride(LONG, 17_520)] });
    repository.records.push(stored(ENDURANCE_ID, LONG, "suggested"));
    await refresh(repository, [
      event(),
      workout({ id: ENDURANCE_ID, dateKey: RACE_DAY, durationS: 17_000 }),
    ]);
    expect(suggestions(repository)).toEqual([[RACE_ID, LONG]]);
  });

  it("gives a second event that day the longest ride still free", async () => {
    const repository = memoryRepository({ activities: [ride(LONG, 17_520), ride(SHORT, 900)] });
    await refresh(repository, [event(), secondEvent()]);
    expect(suggestions(repository)).toEqual([
      [RACE_ID, LONG],
      [SECOND_EVENT_ID, SHORT],
    ]);
  });

  it("skips, for a second event, a ride another workout already asks about", async () => {
    const repository = memoryRepository({ activities: [ride(LONG, 17_520), ride(SHORT, 900)] });
    repository.records.push(
      stored(RACE_ID, LONG, "rejected"),
      stored(SECOND_EVENT_ID, SHORT, "rejected"),
      stored(ENDURANCE_ID, SHORT, "suggested"),
    );
    await refresh(repository, [
      event(),
      secondEvent(),
      workout({ id: ENDURANCE_ID, dateKey: RACE_DAY, durationS: 900 }),
    ]);
    expect(suggestions(repository).sort()).toEqual(
      [
        [ENDURANCE_ID, SHORT],
        [SECOND_EVENT_ID, LONG],
      ].sort(),
    );
  });

  it("never withdraws a confirmed match: the event takes a free ride when the longest is confirmed elsewhere", async () => {
    const repository = memoryRepository({ activities: [ride(LONG, 17_520), ride(SHORT, 1_800)] });
    repository.records.push(stored(ENDURANCE_ID, LONG, "confirmed"));
    await refresh(repository, [
      event(),
      workout({ id: ENDURANCE_ID, dateKey: RACE_DAY, durationS: 17_000 }),
    ]);
    expect(
      repository.records.map((record) => [
        record.planWorkoutId,
        record.activityId,
        record.decision,
      ]),
    ).toEqual([
      [ENDURANCE_ID, LONG, "confirmed"],
      [RACE_ID, SHORT, "suggested"],
    ]);
  });

  it("suggests nothing for a run on the event day, and keeps the length rule on other days", async () => {
    const repository = memoryRepository({
      activities: [ride(LONG, 18_000, "running"), { ...ride(SHORT, 18_000), dateKey: 19980110 }],
    });
    await refresh(repository, [event(), workout({ id: ENDURANCE_ID, dateKey: 19980110 })]);
    expect(repository.records).toEqual([]);
  });
});
