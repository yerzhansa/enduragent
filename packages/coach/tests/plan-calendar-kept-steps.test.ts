import { describe, expect, it } from "vitest";
import { addCivilDays } from "@enduragent/kernel/planning";
import { choose, harness } from "./helpers/calendar-drain-harness.js";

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

function editedSteps(steps: string): string {
  const edited = steps.replace(/^- (\d+m) \d+-\d+%$/mu, "- $1 62-70%");
  if (edited === steps) throw new Error("Expected a main step with a % range");
  return edited;
}

async function cardOf(test: Awaited<ReturnType<typeof harness>>, planWorkoutId: string) {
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

async function appliedChanges(test: Awaited<ReturnType<typeof harness>>, planId: string) {
  return test.store.get(
    "SELECT count(*) AS n FROM plan_change WHERE plan_id=? AND status='applied'",
    [planId],
  );
}

describe("Keep your version of a workout whose steps changed in intervals.icu", () => {
  it("takes the athlete's name and steps into the Plan, so the card no longer lists the Plan's steps", async () => {
    const { test, planId, planWorkoutId, event, sentSteps } = await sentWorkout();
    expect((await cardOf(test, planWorkoutId)).content).toBeDefined();
    test.calendar.editByAthlete(event.id, {
      name: "Endurance ride (outdoor loop)",
      description: editedSteps(sentSteps),
    });
    await test.drain.kick();
    expect(await choose(test, "keep-change", { planId, planWorkoutId })).toEqual({
      status: "change-resolved",
      outcome: "kept",
    });
    const card = await cardOf(test, planWorkoutId);
    expect(card).toMatchObject({
      name: "Endurance ride (outdoor loop)",
      copy: { kind: "on-intervals", owner: "athlete-edit" },
    });
    expect(card.content).toBeUndefined();
    const writes = test.calendar.updates.length + test.calendar.creates.length;
    await test.drain.kick();
    expect(test.calendar.updates.length + test.calendar.creates.length).toBe(writes);
    expect(test.calendar.events.find((entry) => entry.id === event.id)?.description).toBe(
      editedSteps(sentSteps),
    );
  });

  it("takes a steps-only edit into the Plan with one Plan Change, and a second Keep changes nothing", async () => {
    const { test, planId, planWorkoutId, event, sentSteps } = await sentWorkout();
    test.calendar.editByAthlete(event.id, { description: editedSteps(sentSteps) });
    await test.drain.kick();
    const before = await appliedChanges(test, planId);
    expect(await choose(test, "keep-change", { planId, planWorkoutId })).toEqual({
      status: "change-resolved",
      outcome: "kept",
    });
    expect((await cardOf(test, planWorkoutId)).content).toBeUndefined();
    const after = await appliedChanges(test, planId);
    expect(Number(after?.n)).toBe(Number(before?.n) + 1);
    expect(await choose(test, "keep-change", { planId, planWorkoutId })).toEqual({
      status: "change-resolved",
      outcome: "no-card",
    });
    expect(await appliedChanges(test, planId)).toEqual(after);
  });

  it("keeps the Plan's steps when the athlete only renamed the workout", async () => {
    const { test, planId, planWorkoutId, event } = await sentWorkout();
    const steps = (await cardOf(test, planWorkoutId)).content;
    test.calendar.editByAthlete(event.id, { name: "Endurance ride (outdoor loop)" });
    await test.drain.kick();
    expect(await choose(test, "keep-change", { planId, planWorkoutId })).toEqual({
      status: "change-resolved",
      outcome: "kept",
    });
    const card = await cardOf(test, planWorkoutId);
    expect(card.name).toBe("Endurance ride (outdoor loop)");
    expect(card.content).toEqual(steps);
  });

  it("keeps the Plan's steps on a rename kept after the FTP left intervals.icu", async () => {
    const { test, planId, planWorkoutId, event } = await sentWorkout();
    const steps = (await cardOf(test, planWorkoutId)).content;
    test.calendar.editByAthlete(event.id, { name: "Endurance ride (outdoor loop)" });
    await test.drain.kick();
    await test.setFtp(null, "1998-09-02T08:00:00.000+00:00");
    expect(await choose(test, "keep-change", { planId, planWorkoutId })).toEqual({
      status: "change-resolved",
      outcome: "kept",
    });
    expect((await cardOf(test, planWorkoutId)).content).toEqual(steps);
  });
});
