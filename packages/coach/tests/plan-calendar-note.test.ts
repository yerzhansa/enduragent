import { describe, expect, it, onTestFinished, vi } from "vitest";
import {
  PlanCalendarRpcResultSchema,
  type PlanCalendarRpcParams,
  type PlanCalendarWorkout,
} from "@enduragent/coach-contract";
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

const MONDAY = 19980105;
const TODAY = 19980107;
const PLAN_ID = `${"0".repeat(25)}P`;
const OTHER_PLAN_ID = `${"0".repeat(25)}Q`;
const SAVED_AT = 883_958_400_000;

const PAST = 1;
const TODAY_SUGGESTED = 2;
const TODAY_CONFIRMED = 3;
const LATER = 4;
const PAST_SUGGESTED = 5;
const TODAY_PLAIN = 6;

function workoutId(index: number): string {
  return `${"0".repeat(24)}${String(10 + index)}`;
}

function planWorkout(index: number, dateKey: number, planId = PLAN_ID): PlanWorkoutRecord {
  return {
    id: workoutId(index),
    planId,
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

async function seedPlan(
  store: Awaited<ReturnType<typeof openSqliteStorage>>,
  planId: string,
  workouts: readonly PlanWorkoutRecord[],
  status: "active" | "closed",
) {
  await createPlanRepository(store).replace(
    {
      id: planId,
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
    `INSERT INTO planning_plan (plan_id,status,version,current_revision_number,activated_at_ms,updated_at_ms,device_id,hlc_physical_ms,hlc_counter,closed_at_ms,close_reason,close_actor)
     VALUES (?,?,1,1,1,1,'test-device',1,0,?,?,?)`,
    status === "active"
      ? [planId, status, null, null, null]
      : [planId, status, 1, "stopped", "test-device"],
  );
}

async function setup() {
  const store = openSqliteStorage(":memory:");
  onTestFinished(async () => {
    await store.close();
  });
  await runMigrations(store, MIGRATIONS);
  await seedPlan(
    store,
    PLAN_ID,
    [
      planWorkout(PAST, TODAY - 1),
      planWorkout(TODAY_SUGGESTED, TODAY),
      planWorkout(TODAY_CONFIRMED, TODAY),
      planWorkout(LATER, TODAY + 3),
      planWorkout(PAST_SUGGESTED, TODAY - 2),
      planWorkout(TODAY_PLAIN, TODAY),
    ],
    "active",
  );
  await seedPlan(store, OTHER_PLAN_ID, [planWorkout(9, TODAY + 1, OTHER_PLAN_ID)], "closed");
  const matches = createPlanWorkoutMatchRepository(store);
  const match = (index: number, decision: "suggested" | "confirmed", dateKey: number) =>
    matches.observe({
      id: `${"0".repeat(24)}M${index}`,
      planId: PLAN_ID,
      planWorkoutId: workoutId(index),
      activityId: String(index).repeat(64),
      providerActivityId: null,
      providerEventId: null,
      source: "heuristic",
      decision,
      activityDateKey: dateKey,
      activitySport: "cycling",
      activityDurationS: 3_500,
      observedAtMs: 1,
      decidedAtMs: decision === "confirmed" ? 1 : null,
      deviceId: "test-device",
      hlcPhysicalMs: 1,
      hlcCounter: 0,
    });
  await match(TODAY_SUGGESTED, "suggested", TODAY);
  await match(TODAY_CONFIRMED, "confirmed", TODAY);
  await match(PAST_SUGGESTED, "suggested", TODAY - 2);
  let today = TODAY;
  const changed = vi.fn(async () => undefined);
  const writeCoachText = vi.fn(async (): Promise<string> => {
    throw new Error("Saving a note must never write coach text");
  });
  const changes = {
    "plan_change.apply": vi.fn(async (): Promise<never> => {
      throw new Error("Saving a note must never change the Plan");
    }),
    repropose: vi.fn(async (): Promise<never> => {
      throw new Error("Saving a note must never change the Plan");
    }),
  };
  const calendar = createMemoryPlanCalendar();
  let sequence = 0;
  const operations = createPlanCalendarOperations({
    store,
    calendar,
    identity: {
      deviceId: async () => "note-test-device",
      newUlid: () => String(++sequence).padStart(26, "0"),
      hlcStamp: () => ({ physicalMs: SAVED_AT, counter: ++sequence }),
    },
    changes,
    todayDateKey: () => today,
    now: () => SAVED_AT,
    calendarConnected: () => true,
    dateKeyOfMs: () => TODAY,
    changed,
    drainIdle: async () => undefined,
    coachText: { available: () => true, writeCoachText },
  });
  const call = async (request: PlanCalendarRpcParams) =>
    PlanCalendarRpcResultSchema.parse(await operations["plan.calendar"](request));
  const save = (index: number, note: string, planId = PLAN_ID) =>
    call({ action: "save-workout-note", planId, planWorkoutId: workoutId(index), note });
  const workouts = async (): Promise<ReadonlyMap<string, PlanCalendarWorkout>> => {
    const read = await call({ action: "read", startDateKey: MONDAY, endDateKey: TODAY + 6 });
    if (read.status !== "calendar" || read.plan === null) throw new TypeError("No Calendar read");
    return new Map(read.plan.workouts.map((workout) => [workout.id, workout]));
  };
  return {
    store,
    calendar,
    changed,
    writeCoachText,
    changes,
    save,
    workouts,
    match,
    setToday: (next: number) => {
      today = next;
    },
  };
}

type Setup = Awaited<ReturnType<typeof setup>>;

const TURNS: ReadonlyArray<readonly [string, (test: Setup) => unknown]> = [
  ["the day turns past", (test) => test.setToday(TODAY + 1)],
  ["a ride is confirmed as the workout", (test) => test.match(TODAY_PLAIN, "confirmed", TODAY)],
];

describe("saving the athlete's note for the coach", () => {
  it("saves, replaces, trims and deletes the note, and the Calendar read shows it", async () => {
    const test = await setup();
    expect(await test.save(LATER, "  Riding indoors, it's raining all weekend.  ")).toEqual({
      status: "workout-note",
      planWorkoutId: workoutId(LATER),
      note: { text: "Riding indoors, it's raining all weekend.", savedAtMs: SAVED_AT },
      noteEditable: true,
    });
    expect((await test.workouts()).get(workoutId(LATER))?.note).toEqual({
      text: "Riding indoors, it's raining all weekend.",
      savedAtMs: SAVED_AT,
    });
    await test.save(LATER, "Legs heavy after moving house.");
    expect((await test.workouts()).get(workoutId(LATER))?.note?.text).toBe(
      "Legs heavy after moving house.",
    );
    expect(await test.save(LATER, " \n\t ")).toEqual({
      status: "workout-note",
      planWorkoutId: workoutId(LATER),
      note: null,
      noteEditable: true,
    });
    expect((await test.workouts()).get(workoutId(LATER))?.note).toBeNull();
    expect(await test.store.all("SELECT * FROM plan_workout_note")).toEqual([]);
  });

  it("takes at most 500 characters", async () => {
    const test = await setup();
    const result = await test.save(LATER, "x".repeat(500));
    expect(result.status === "workout-note" ? result.note?.text.length : null).toBe(500);
    await expect(test.save(LATER, "x".repeat(501))).rejects.toThrow();
  });

  it.each(TURNS)(
    "keeps a note saved after %s, and the next read shows it read-only",
    async (_name, turn) => {
      const test = await setup();
      expect((await test.workouts()).get(workoutId(TODAY_PLAIN))?.noteEditable).toBe(true);
      await turn(test);
      expect(await test.save(TODAY_PLAIN, "Riding after work.")).toEqual({
        status: "workout-note",
        planWorkoutId: workoutId(TODAY_PLAIN),
        note: { text: "Riding after work.", savedAtMs: SAVED_AT },
        noteEditable: false,
      });
      expect((await test.workouts()).get(workoutId(TODAY_PLAIN))).toMatchObject({
        note: { text: "Riding after work.", savedAtMs: SAVED_AT },
        noteEditable: false,
      });
    },
  );

  it("refuses a note only for a workout that no longer exists", async () => {
    const test = await setup();
    expect((await test.save(PAST, "Felt fine.")).status).toBe("workout-note");
    expect((await test.save(TODAY_SUGGESTED, "Was that my ride?")).status).toBe("workout-note");
    expect((await test.save(TODAY_CONFIRMED, "Already ridden.")).status).toBe("workout-note");
    await test.store.run("DELETE FROM plan_workout WHERE id=?", [workoutId(LATER)]);
    expect(await test.save(LATER, "Removed meanwhile")).toEqual({
      status: "refused",
      reason: "workout-not-found",
    });
    expect(await test.save(9, "Not this Plan's workout")).toEqual({
      status: "refused",
      reason: "workout-not-found",
    });
    expect(await test.save(9, "Old Plan", OTHER_PLAN_ID)).toEqual({
      status: "refused",
      reason: "no-active-plan",
    });
    expect(
      (await test.store.all("SELECT plan_workout_id FROM plan_workout_note ORDER BY 1")).map(
        (row) => row.plan_workout_id,
      ),
    ).toEqual([workoutId(PAST), workoutId(TODAY_SUGGESTED), workoutId(TODAY_CONFIRMED)]);
  });

  it("marks each workout's note editable or read-only in the Calendar read", async () => {
    const test = await setup();
    const read = await test.workouts();
    expect(
      [PAST, PAST_SUGGESTED, TODAY_PLAIN, TODAY_SUGGESTED, TODAY_CONFIRMED, LATER].map((index) => [
        index,
        read.get(workoutId(index))?.noteEditable,
        read.get(workoutId(index))?.note,
      ]),
    ).toEqual([
      [PAST, false, null],
      [PAST_SUGGESTED, false, null],
      [TODAY_PLAIN, true, null],
      [TODAY_SUGGESTED, true, null],
      [TODAY_CONFIRMED, false, null],
      [LATER, true, null],
    ]);
  });

  it("starts no sync, no coach reply and no model call, and leaves the Plan's version alone", async () => {
    const test = await setup();
    const before = await test.store.all("SELECT plan_id,version,updated_at_ms FROM planning_plan");
    const workoutsBefore = await test.store.all("SELECT * FROM plan_workout ORDER BY id");
    await test.save(LATER, "Riding indoors.");
    await test.save(TODAY_SUGGESTED, "Was that my ride?");
    await test.save(LATER, "");
    expect(test.changed).not.toHaveBeenCalled();
    expect(test.writeCoachText).not.toHaveBeenCalled();
    expect(test.changes["plan_change.apply"]).not.toHaveBeenCalled();
    expect(test.changes.repropose).not.toHaveBeenCalled();
    expect(test.calendar.creates).toEqual([]);
    expect(test.calendar.updates).toEqual([]);
    expect(test.calendar.deletes).toEqual([]);
    expect(test.calendar.lists).toEqual([]);
    expect(await test.store.all("SELECT plan_id,version,updated_at_ms FROM planning_plan")).toEqual(
      before,
    );
    expect(await test.store.all("SELECT * FROM plan_workout ORDER BY id")).toEqual(workoutsBefore);
    expect(await test.store.all("SELECT * FROM plan_reconciliation_job")).toEqual([]);
  });
});
