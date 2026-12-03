import { describe, expect, it } from "vitest";
import { addCivilDays } from "@enduragent/kernel/planning";
import { createLegacyPlanRepository } from "@enduragent/kernel-node/planning";
import { choose, harness } from "./helpers/calendar-drain-harness.js";

const KEPT_NAME = "Endurance ride (outdoor loop)";

type Harness = Awaited<ReturnType<typeof harness>>;

async function sentWorkout() {
  const test = await harness();
  await test.setFtp(250, "1998-09-01T08:00:00.000+00:00");
  const { planId } = await test.activate();
  await test.approve(planId);
  await test.drain.kick();
  const event = test.calendar.events.find((entry) => entry.dateKey > test.today());
  if (event?.description == null) throw new Error("Expected a later event with steps");
  const planWorkoutId = event.externalId?.split(":").at(-1) ?? "";
  return { test, planId, planWorkoutId, event, sentSteps: event.description };
}

function editedSteps(steps: string, range = "62-70%"): string {
  const edited = steps.replace(/^- 70m 56-75%$/mu, `- 70m ${range}`);
  if (edited === steps) throw new Error("Expected the Endurance ride's 70m main step at 56-75%");
  return edited;
}

async function cardOf(test: Harness, planWorkoutId: string) {
  const read = await test.calendarOperations["plan.calendar"]({
    action: "read",
    startDateKey: test.today(),
    endDateKey: addCivilDays(test.today(), 13),
  });
  if (read.status !== "calendar") throw new Error("Expected the Calendar");
  const workout = read.plan?.workouts.find((entry) => entry.id === planWorkoutId);
  if (workout === undefined) throw new Error("Expected the workout on the Calendar");
  return workout;
}

async function storedSteps(test: Harness, planId: string, planWorkoutId: string) {
  const workout = (await createLegacyPlanRepository(test.store).readWorkouts(planId)).find(
    (row) => row.id === planWorkoutId,
  );
  if (workout === undefined) throw new Error("Expected the Plan Workout");
  const structure: unknown = JSON.parse(workout.structureJson);
  return typeof structure === "object" && structure !== null && "content" in structure
    ? structure.content
    : undefined;
}

async function appliedChanges(test: Harness, planId: string) {
  return test.store.get(
    "SELECT count(*) AS n FROM plan_change WHERE plan_id=? AND status='applied'",
    [planId],
  );
}

function writesTo(test: Harness, eventId: number) {
  return test.calendar.updates.filter((update) => update.eventId === eventId);
}

async function freeDayAfter(test: Harness, planId: string, dateKey: number) {
  const workouts = await createLegacyPlanRepository(test.store).readWorkouts(planId);
  const busy = new Set([
    ...workouts.map((workout) => workout.dateKey),
    ...test.calendar.events.map((entry) => entry.dateKey),
  ]);
  let free = addCivilDays(dateKey, 1);
  while (busy.has(free)) free = addCivilDays(free, 1);
  return free;
}

describe("Keep your version of a workout whose steps changed in intervals.icu", () => {
  it("hides the Plan's steps on the card, and keeps them in the Plan", async () => {
    const { test, planId, planWorkoutId, event, sentSteps } = await sentWorkout();
    expect((await cardOf(test, planWorkoutId)).content).toBeDefined();
    const planSteps = await storedSteps(test, planId, planWorkoutId);
    expect(planSteps).toBeDefined();
    test.calendar.editByAthlete(event.id, {
      name: KEPT_NAME,
      description: editedSteps(sentSteps),
    });
    await test.drain.kick();
    expect(await choose(test, "keep-change", { planId, planWorkoutId })).toEqual({
      status: "change-resolved",
      outcome: "kept",
    });
    const card = await cardOf(test, planWorkoutId);
    expect(card).toMatchObject({
      name: KEPT_NAME,
      copy: { kind: "on-intervals", owner: "athlete-edit" },
    });
    expect(card.content).toBeUndefined();
    expect(await storedSteps(test, planId, planWorkoutId)).toEqual(planSteps);
    const writes = test.calendar.updates.length + test.calendar.creates.length;
    await test.drain.kick();
    expect(test.calendar.updates.length + test.calendar.creates.length).toBe(writes);
    expect(test.calendar.events.find((entry) => entry.id === event.id)?.description).toBe(
      editedSteps(sentSteps),
    );
  });

  it("keeps a steps-only edit without a Plan Change, and a second Keep changes nothing", async () => {
    const { test, planId, planWorkoutId, event, sentSteps } = await sentWorkout();
    const planSteps = await storedSteps(test, planId, planWorkoutId);
    test.calendar.editByAthlete(event.id, { description: editedSteps(sentSteps) });
    await test.drain.kick();
    const before = await appliedChanges(test, planId);
    expect(await choose(test, "keep-change", { planId, planWorkoutId })).toEqual({
      status: "change-resolved",
      outcome: "kept",
    });
    expect((await cardOf(test, planWorkoutId)).content).toBeUndefined();
    expect(await storedSteps(test, planId, planWorkoutId)).toEqual(planSteps);
    expect(await appliedChanges(test, planId)).toEqual(before);
    expect(await choose(test, "keep-change", { planId, planWorkoutId })).toEqual({
      status: "change-resolved",
      outcome: "no-card",
    });
    expect(await appliedChanges(test, planId)).toEqual(before);
  });

  it("puts the Plan's own steps back on intervals.icu and on the card after a later Put back", async () => {
    const { test, planId, planWorkoutId, event, sentSteps } = await sentWorkout();
    const planCard = (await cardOf(test, planWorkoutId)).content;
    test.calendar.editByAthlete(event.id, {
      name: KEPT_NAME,
      description: editedSteps(sentSteps),
    });
    await test.drain.kick();
    await choose(test, "keep-change", { planId, planWorkoutId });
    expect((await cardOf(test, planWorkoutId)).content).toBeUndefined();
    test.calendar.editByAthlete(event.id, { description: editedSteps(sentSteps, "65-72%") });
    await test.drain.kick();
    const detail = await test.calendarOperations["plan.calendar"]({
      action: "change-detail",
      planId,
      planWorkoutId,
    });
    const before = writesTo(test, event.id).length;
    expect(await choose(test, "put-back", { planId, planWorkoutId })).toEqual({
      status: "change-resolved",
      outcome: "put-back",
    });
    expect(writesTo(test, event.id).slice(before)).toEqual([
      expect.objectContaining({ eventId: event.id, name: KEPT_NAME, description: sentSteps }),
    ]);
    expect(test.calendar.events.find((entry) => entry.id === event.id)?.description).toBe(
      sentSteps,
    );
    const card = await cardOf(test, planWorkoutId);
    expect(card.name).toBe(KEPT_NAME);
    expect(card.content).toEqual(planCard);
    expect(detail).toMatchObject({
      status: "change-detail",
      plan: { name: KEPT_NAME, description: sentSteps },
      intervals: { description: editedSteps(sentSteps, "65-72%") },
    });
  });

  it("keeps hiding the Plan's steps when the athlete then only renames the kept workout", async () => {
    const { test, planId, planWorkoutId, event, sentSteps } = await sentWorkout();
    test.calendar.editByAthlete(event.id, { description: editedSteps(sentSteps) });
    await test.drain.kick();
    await choose(test, "keep-change", { planId, planWorkoutId });
    test.calendar.editByAthlete(event.id, { name: KEPT_NAME });
    await test.drain.kick();
    expect(await choose(test, "keep-change", { planId, planWorkoutId })).toEqual({
      status: "change-resolved",
      outcome: "kept",
    });
    const card = await cardOf(test, planWorkoutId);
    expect(card.name).toBe(KEPT_NAME);
    expect(card.content).toBeUndefined();
  });

  it("keeps the Plan's steps on the card when the athlete only renamed the workout", async () => {
    const { test, planId, planWorkoutId, event } = await sentWorkout();
    const steps = (await cardOf(test, planWorkoutId)).content;
    test.calendar.editByAthlete(event.id, { name: KEPT_NAME });
    await test.drain.kick();
    expect(await choose(test, "keep-change", { planId, planWorkoutId })).toEqual({
      status: "change-resolved",
      outcome: "kept",
    });
    const card = await cardOf(test, planWorkoutId);
    expect(card.name).toBe(KEPT_NAME);
    expect(card.content).toEqual(steps);
  });

  it("keeps the Plan's steps on a rename kept after the FTP left intervals.icu", async () => {
    const { test, planId, planWorkoutId, event } = await sentWorkout();
    const steps = (await cardOf(test, planWorkoutId)).content;
    test.calendar.editByAthlete(event.id, { name: KEPT_NAME });
    await test.drain.kick();
    await test.setFtp(null, "1998-09-02T08:00:00.000+00:00");
    expect(await choose(test, "keep-change", { planId, planWorkoutId })).toEqual({
      status: "change-resolved",
      outcome: "kept",
    });
    expect((await cardOf(test, planWorkoutId)).content).toEqual(steps);
  });

  it("keeps the Plan's steps on the card when the athlete only moved the workout", async () => {
    const { test, planId, planWorkoutId, event } = await sentWorkout();
    const steps = (await cardOf(test, planWorkoutId)).content;
    const free = await freeDayAfter(test, planId, event.dateKey);
    test.calendar.editByAthlete(event.id, { dateKey: free });
    await test.drain.kick();
    expect(await choose(test, "keep-change", { planId, planWorkoutId })).toEqual({
      status: "change-resolved",
      outcome: "kept",
    });
    const card = await cardOf(test, planWorkoutId);
    expect(card).toMatchObject({
      dateKey: free,
      copy: { kind: "on-intervals", owner: "athlete-edit" },
    });
    expect(card.content).toEqual(steps);
  });

  it("refuses a drag of a kept-steps workout and keeps its steps hidden", async () => {
    const { test, planId, planWorkoutId, event, sentSteps } = await sentWorkout();
    test.calendar.editByAthlete(event.id, { description: editedSteps(sentSteps) });
    await test.drain.kick();
    await choose(test, "keep-change", { planId, planWorkoutId });
    const free = await freeDayAfter(test, planId, event.dateKey);
    const before = writesTo(test, event.id).length;
    expect(
      await test.calendarOperations["plan.calendar"]({
        action: "move-workout",
        planId,
        planWorkoutId,
        toDateKey: free,
        swap: false,
      }),
    ).toEqual({ status: "refused", reason: "workout-not-movable" });
    await test.drain.kick();
    expect(writesTo(test, event.id)).toHaveLength(before);
    const card = await cardOf(test, planWorkoutId);
    expect(card).toMatchObject({ dateKey: event.dateKey, copy: { owner: "athlete-edit" } });
    expect(card.content).toBeUndefined();
  });

  it("hides the steps again when the athlete keeps new steps after a Put back", async () => {
    const { test, planId, planWorkoutId, event, sentSteps } = await sentWorkout();
    test.calendar.editByAthlete(event.id, { description: editedSteps(sentSteps) });
    await test.drain.kick();
    await choose(test, "keep-change", { planId, planWorkoutId });
    test.calendar.editByAthlete(event.id, { description: editedSteps(sentSteps, "65-72%") });
    await test.drain.kick();
    await choose(test, "put-back", { planId, planWorkoutId });
    expect((await cardOf(test, planWorkoutId)).content).toBeDefined();
    test.calendar.editByAthlete(event.id, { description: editedSteps(sentSteps, "60-68%") });
    await test.drain.kick();
    expect(await choose(test, "keep-change", { planId, planWorkoutId })).toEqual({
      status: "change-resolved",
      outcome: "kept",
    });
    expect((await cardOf(test, planWorkoutId)).content).toBeUndefined();
    expect(await storedSteps(test, planId, planWorkoutId)).toBeDefined();
  });
});
