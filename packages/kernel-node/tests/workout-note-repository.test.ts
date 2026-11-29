import { describe, expect, it, onTestFinished } from "vitest";
import {
  createPlanCleanupHoldRepository,
  createPlanLifecycleRepository,
  createPlanRepository,
  createPlanWorkoutNoteRepository,
  type PlanWorkoutRecord,
} from "@enduragent/kernel/planning";
import { runMigrations } from "@enduragent/kernel/store";
import { MIGRATIONS } from "@enduragent/kernel/store/migrations";
import { openSqliteStorage } from "../src/sqlite/index.js";

const id = (value: string) => value.padStart(26, "0");
const PLAN = id("P");
const OTHER_PLAN = id("Q");
const REPLACEMENT = id("R");
const MONDAY = 19980105;
const TODAY = 19980107;
const AT = 883_958_400_000;

async function opened() {
  const store = openSqliteStorage(":memory:");
  await runMigrations(store, MIGRATIONS);
  onTestFinished(async () => {
    await store.close();
  });
  return store;
}

type Store = Awaited<ReturnType<typeof opened>>;

function workout(planId: string, key: string, dateKey: number): PlanWorkoutRecord {
  return {
    id: id(key),
    planId,
    dateKey,
    sport: "Ride",
    name: `Endurance ${key}`,
    durationS: 3_600,
    structureJson: "{}",
    origin: "coach",
    deviceId: "test-device",
    hlcPhysicalMs: 1,
    hlcCounter: 0,
  };
}

async function plan(
  store: Store,
  planId: string,
  workouts: readonly PlanWorkoutRecord[],
  status: "active" | "closed" = "active",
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

const days = [MONDAY, TODAY, TODAY + 1, TODAY + 3, MONDAY + 13];

async function notedPlan(store: Store, planId: string, status: "active" | "closed" = "active") {
  const workouts = days.map((day, index) => workout(planId, `${planId.at(-1)}${index}`, day));
  await plan(store, planId, workouts, status);
  const notes = createPlanWorkoutNoteRepository(store);
  for (const [index, entry] of workouts.entries())
    await notes.save(entry.id, { text: `Note ${index}`, savedAtMs: AT + index });
  return workouts;
}

async function notedDays(store: Store, planId: string) {
  const notes = await createPlanWorkoutNoteRepository(store).readForPlan(planId);
  const workouts = await createPlanRepository(store).readWorkouts(planId);
  return workouts.filter((entry) => notes.has(entry.id)).map((entry) => entry.dateKey);
}

describe("the note for the coach on a Plan Workout", () => {
  it("saves, replaces and deletes one note per workout, read back per Plan", async () => {
    const store = await opened();
    await plan(store, PLAN, [workout(PLAN, "1", TODAY), workout(PLAN, "2", TODAY + 1)]);
    await plan(store, OTHER_PLAN, [workout(OTHER_PLAN, "9", TODAY)], "closed");
    const notes = createPlanWorkoutNoteRepository(store);
    await notes.save(id("1"), { text: "Legs heavy after moving house.", savedAtMs: AT });
    await notes.save(id("9"), { text: "Another Plan's note.", savedAtMs: AT });
    expect(await notes.readForPlan(PLAN)).toEqual(
      new Map([[id("1"), { text: "Legs heavy after moving house.", savedAtMs: AT }]]),
    );
    await notes.save(id("1"), { text: "Riding indoors.", savedAtMs: AT + 5 });
    await notes.save(id("2"), { text: "Free on Monday morning.", savedAtMs: AT + 6 });
    expect(await notes.readForPlan(PLAN)).toEqual(
      new Map([
        [id("1"), { text: "Riding indoors.", savedAtMs: AT + 5 }],
        [id("2"), { text: "Free on Monday morning.", savedAtMs: AT + 6 }],
      ]),
    );
    await notes.save(id("1"), null);
    expect([...(await notes.readForPlan(PLAN)).keys()]).toEqual([id("2")]);
    expect([...(await notes.readForPlan(OTHER_PLAN)).keys()]).toEqual([id("9")]);
  });

  it("stores at most 500 characters and never an empty note", async () => {
    const store = await opened();
    await plan(store, PLAN, [workout(PLAN, "1", TODAY)]);
    const notes = createPlanWorkoutNoteRepository(store);
    await notes.save(id("1"), { text: "x".repeat(500), savedAtMs: AT });
    await expect(notes.save(id("1"), { text: "x".repeat(501), savedAtMs: AT })).rejects.toThrow(
      /CHECK/u,
    );
    await expect(notes.save(id("1"), { text: "", savedAtMs: AT })).rejects.toThrow(/CHECK/u);
    expect((await notes.readForPlan(PLAN)).get(id("1"))?.text).toHaveLength(500);
  });

  it("goes with its workout when the workout row is deleted", async () => {
    const store = await opened();
    await plan(store, PLAN, [workout(PLAN, "1", TODAY), workout(PLAN, "2", TODAY + 1)]);
    const notes = createPlanWorkoutNoteRepository(store);
    await notes.save(id("1"), { text: "Riding indoors.", savedAtMs: AT });
    await notes.save(id("2"), { text: "Free on Monday morning.", savedAtMs: AT });
    await store.run("DELETE FROM plan_workout WHERE id=?", [id("1")]);
    expect([...(await notes.readForPlan(PLAN)).keys()]).toEqual([id("2")]);
    expect(await store.all("SELECT plan_workout_id FROM plan_workout_note")).toEqual([
      { plan_workout_id: id("2") },
    ]);
  });

  it("End Plan drops the notes on the workouts it takes off and keeps today's and earlier", async () => {
    const store = await opened();
    await notedPlan(store, PLAN);
    const result = await createPlanLifecycleRepository(store, { newId: () => id("J") }).close({
      command: {
        commandId: "end-1998",
        requestDigest: "a".repeat(64),
        nowMs: AT,
        deviceId: "test-device",
        hlcPhysicalMs: AT,
        hlcCounter: 0,
      },
      planId: PLAN,
      expectedVersion: 1,
      closedAtMs: AT,
      todayDateKey: TODAY,
      cleanupJobId: id("J"),
    });
    expect(result.status).toBe("closed");
    expect(await notedDays(store, PLAN)).toEqual([MONDAY, TODAY]);
  });

  it("a Replace drops the old Plan's notes after its closing day once its cleanup is released", async () => {
    const store = await opened();
    await notedPlan(store, PLAN, "closed");
    await plan(store, REPLACEMENT, [workout(REPLACEMENT, "R1", TODAY + 1)]);
    await createPlanWorkoutNoteRepository(store).save(id("R1"), {
      text: "First ride of the new Plan.",
      savedAtMs: AT,
    });
    const holds = createPlanCleanupHoldRepository(store);
    await holds.hold({ planId: PLAN, replacementPlanId: REPLACEMENT, nowMs: AT });
    expect(await notedDays(store, PLAN)).toEqual(days);
    await holds.release(REPLACEMENT, {
      closedOnDateKey: TODAY + 1,
      nowMs: AT + 1,
      newId: () => id("K"),
    });
    expect(await notedDays(store, PLAN)).toEqual([MONDAY, TODAY, TODAY + 1]);
    expect(await notedDays(store, REPLACEMENT)).toEqual([TODAY + 1]);
  });
});
