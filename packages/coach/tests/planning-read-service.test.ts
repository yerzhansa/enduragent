import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  addCivilDays,
  createPlanRepository,
  createPlanWorkoutNoteRepository,
} from "@enduragent/kernel/planning";
import { runMigrations, type MigratorStore, type SqlStore } from "@enduragent/kernel/store";
import { MIGRATIONS } from "@enduragent/kernel/store/migrations";
import { openSqliteStorage } from "@enduragent/kernel-node/sqlite";
import { createPlanningReadService } from "../src/planning-read-service.js";

const PLAN_ID = "01J60HFQ7T0000000000000000";
const WORKOUT_ID = "01J60HFQ7T0000000000000001";
const NOW = Date.parse("2026-08-26T12:00:00.000Z");

describe("Planning read service", () => {
  let store: SqlStore & MigratorStore;

  beforeEach(async () => {
    store = openSqliteStorage(":memory:");
    await runMigrations(store, MIGRATIONS);
  });

  afterEach(async () => store.close());

  it("returns an explicit no-Plan state", async () => {
    await expect(
      createPlanningReadService({ store, timezone: "UTC", now: () => NOW }).getPlanningReadModel(
        {},
      ),
    ).resolves.toEqual({ schemaVersion: 1, status: "no-plan", asOfDateKey: 20260826, plan: null });
  });

  it("projects the current week, Planning-owned phase, and today Workout", async () => {
    await createPlanRepository(store).replace(
      {
        id: PLAN_ID,
        originId: null,
        name: "Twelve-week base",
        primaryGoal: "Build consistency",
        startDateKey: 20260824,
        targetDateKey: null,
        status: "active",
        kind: "full_plan",
        totalWeeks: 12,
        weekStartDay: 1,
        structureJson: JSON.stringify({
          phases: [
            { name: "Base", durationWeeks: 4 },
            { name: "Build", durationWeeks: 8 },
          ],
        }),
        createdAtMs: NOW - 1_000,
        updatedAtMs: NOW,
        deviceId: "desktop",
        hlcPhysicalMs: NOW,
        hlcCounter: 0,
      },
      [
        {
          id: WORKOUT_ID,
          planId: PLAN_ID,
          dateKey: 20260826,
          sport: "cycling",
          name: "Tempo builder",
          durationS: 3_600,
          structureJson: JSON.stringify({
            targets: "3 × 8 min · 85–90% FTP",
            purpose: "Sustainable power",
            safetyGuardrail: "Stop if the warm-up feels wrong",
          }),
          origin: "coach",
          deviceId: "desktop",
          hlcPhysicalMs: NOW,
          hlcCounter: 1,
        },
      ],
    );

    const result = await createPlanningReadService({
      store,
      timezone: "UTC",
      now: () => NOW,
    }).getPlanningReadModel({});

    expect(result.status).toBe("ready");
    if (result.status !== "ready") throw new TypeError();
    expect(result.plan).toMatchObject({
      id: PLAN_ID,
      currentWeek: 1,
      totalWeeks: 12,
      phase: "Base",
      weekStartDateKey: 20260824,
      weekEndDateKey: 20260830,
      todayWorkout: {
        id: WORKOUT_ID,
        name: "Tempo builder",
        targets: "3 × 8 min · 85–90% FTP",
        purpose: "Sustainable power",
        safetyGuardrail: "Stop if the warm-up feels wrong",
      },
    });
    expect(result.plan.workouts).toHaveLength(1);
  });
});

describe("the athlete's notes for the coach in the planning read", () => {
  const MONDAY = 19980105;
  const SAVED_AT = Date.parse("1998-01-04T18:30:00.000Z");
  let store: SqlStore & MigratorStore;

  beforeEach(async () => {
    store = openSqliteStorage(":memory:");
    await runMigrations(store, MIGRATIONS);
    const days = Array.from({ length: 84 }, (_, index) => addCivilDays(MONDAY, index));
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
        createdAtMs: SAVED_AT,
        updatedAtMs: SAVED_AT,
        deviceId: "desktop",
        hlcPhysicalMs: SAVED_AT,
        hlcCounter: 0,
      },
      days.map((dateKey) => ({
        id: String(dateKey).padStart(26, "0"),
        planId: PLAN_ID,
        dateKey,
        sport: "cycling",
        name: `Endurance ${dateKey}`,
        durationS: 3_600,
        structureJson: "{}",
        origin: "coach" as const,
        deviceId: "desktop",
        hlcPhysicalMs: SAVED_AT,
        hlcCounter: 0,
      })),
    );
    const notes = createPlanWorkoutNoteRepository(store);
    const noted = [19980106, 19980108, ...days.filter((day) => day >= 19980112).slice(0, 22)];
    for (const dateKey of [...noted].reverse()) {
      await notes.save(String(dateKey).padStart(26, "0"), {
        text: `Note for ${dateKey}`,
        savedAtMs: SAVED_AT,
      });
    }
  });

  afterEach(async () => store.close());

  const read = async (today: string) => {
    const result = await createPlanningReadService({
      store,
      timezone: "UTC",
      now: () => Date.parse(`${today}T12:00:00.000Z`),
    }).getPlanningReadModel({});
    if (result.status !== "ready") throw new TypeError("Expected a Plan");
    return result.plan;
  };

  it("gives each workout of the current week its note, and lists the 20 nearest later notes once", async () => {
    const plan = await read("1998-01-07");
    expect(
      plan.workouts.map((workout) => [workout.dateKey, workout.athleteNote?.text ?? null]),
    ).toEqual([
      [19980105, null],
      [19980106, "Note for 19980106"],
      [19980107, null],
      [19980108, "Note for 19980108"],
      [19980109, null],
      [19980110, null],
      [19980111, null],
    ]);
    expect(plan.workouts[1]?.athleteNote).toEqual({
      text: "Note for 19980106",
      savedAt: "1998-01-04T18:30:00.000Z",
    });
    expect(plan.workouts[0]).not.toHaveProperty("athleteNote");
    expect(plan.upcomingNotes).toHaveLength(20);
    expect(plan.upcomingNotes?.[0]).toEqual({
      planWorkoutId: "19980112".padStart(26, "0"),
      dateKey: 19980112,
      name: "Endurance 19980112",
      text: "Note for 19980112",
      savedAt: "1998-01-04T18:30:00.000Z",
    });
    const dates = plan.upcomingNotes?.map((note) => note.dateKey) ?? [];
    expect(dates).toEqual([...dates].sort((left, right) => left - right));
    expect(dates.every((dateKey) => dateKey > 19980111)).toBe(true);
    expect(dates.at(-1)).toBe(addCivilDays(19980112, 19));
    expect(plan.upcomingNotesLeftOut).toBe(2);
  });

  it("lists notes from today when the Plan has not started yet", async () => {
    const plan = await read("1998-01-02");
    expect(plan.currentWeek).toBeNull();
    expect(plan.workouts).toEqual([]);
    expect(plan.upcomingNotes?.slice(0, 3).map((note) => note.dateKey)).toEqual([
      19980106, 19980108, 19980112,
    ]);
    expect(plan.upcomingNotesLeftOut).toBe(4);
  });

  it("lists no notes and leaves none out when no workout has one", async () => {
    await store.run("DELETE FROM plan_workout_note");
    const plan = await read("1998-01-07");
    expect(plan.workouts.some((workout) => "athleteNote" in workout)).toBe(false);
    expect(plan.upcomingNotes).toEqual([]);
    expect(plan.upcomingNotesLeftOut).toBe(0);
  });
});
