import { PlanCalendarRpcResultSchema } from "@enduragent/coach-contract";
import { describe, expect, it } from "vitest";
import { addCivilDays } from "@enduragent/kernel/planning";
import { harness } from "./helpers/calendar-drain-harness.js";

type Test = Awaited<ReturnType<typeof harness>>;

async function sentPlan() {
  const test = await harness();
  const { planId } = await test.activate();
  await test.approve(planId);
  await test.drain.kick();
  const later = test.calendar.events
    .filter((event) => event.externalId?.includes(planId) === true && event.dateKey > test.today())
    .sort((left, right) => left.dateKey - right.dateKey || left.id - right.id);
  expect(later.length).toBeGreaterThan(3);
  return { test, planId, later };
}

async function end(test: Test, planId: string) {
  const { active } = await test.creation["plan.list"]({});
  if (active?.planId !== planId) throw new Error("Expected the Plan to be active");
  expect(
    await test.creation["plan.close"]({
      commandId: `end-${planId}`,
      planId,
      expectedVersion: active.version,
    }),
  ).toMatchObject({ status: "closed" });
}

async function read(test: Test) {
  const calendar = PlanCalendarRpcResultSchema.parse(
    await test.calendarOperations["plan.calendar"]({
      action: "read",
      startDateKey: test.today(),
      endDateKey: addCivilDays(test.today(), 27),
    }),
  );
  if (calendar.status !== "calendar") throw new Error("Expected the Calendar");
  return calendar;
}

describe("the Calendar after End Plan", () => {
  it("counts the workouts End removed from intervals.icu and the athlete's change it kept, and shows that change", async () => {
    const { test, planId, later } = await sentPlan();
    const [changed] = later;
    if (changed === undefined) throw new Error("Expected a later workout");
    test.calendar.editByAthlete(changed.id, { name: "My own long ride", durationS: 5_400 });
    await test.drain.kick();
    await end(test, planId);
    await test.drain.kick();

    const calendar = await read(test);
    expect(calendar.plan).toBeNull();
    expect(calendar.endedPlan).toEqual({
      summary: { removed: later.length - 1, kept: 1 },
      kept: [
        {
          planWorkoutId: expect.any(String),
          dateKey: changed.dateKey,
          name: "My own long ride",
          durationS: 5_400,
        },
      ],
    });
    expect(test.calendar.events.filter((event) => event.dateKey > test.today())).toEqual([
      expect.objectContaining({ id: changed.id, name: "My own long ride" }),
    ]);
  });

  it("says none were kept when the athlete changed nothing", async () => {
    const { test, planId, later } = await sentPlan();
    await end(test, planId);
    await test.drain.kick();

    expect((await read(test)).endedPlan).toEqual({
      summary: { removed: later.length, kept: 0 },
      kept: [],
    });
  });

  it("counts one removed workout when the athlete already deleted the others", async () => {
    const { test, planId, later } = await sentPlan();
    for (const event of later.slice(1)) test.calendar.deleteByAthlete(event.id);
    await end(test, planId);
    await test.drain.kick();

    expect((await read(test)).endedPlan?.summary).toEqual({ removed: 1, kept: 0 });
  });

  it("counts none removed when the Plan never reached intervals.icu", async () => {
    const test = await harness();
    const { planId } = await test.activate();
    await end(test, planId);
    await test.drain.kick();

    expect((await read(test)).endedPlan).toEqual({ summary: { removed: 0, kept: 0 }, kept: [] });
  });

  it("gives no counts while the cleanup has not finished", async () => {
    const { test, planId } = await sentPlan();
    await end(test, planId);

    expect((await read(test)).endedPlan).toEqual({ summary: null, kept: [] });
  });

  it("adds the workouts an earlier failed try removed to the count", async () => {
    const { test, planId, later } = await sentPlan();
    const deleteEvent = test.calendar.deleteEvent.bind(test.calendar);
    const [refused] = later.slice(-1);
    if (refused === undefined) throw new Error("Expected a later workout");
    let refuse = true;
    test.calendar.deleteEvent = async (input: { eventId: number }) => {
      if (refuse && input.eventId === refused.id) throw new Error("provider unavailable");
      await deleteEvent(input);
    };
    await end(test, planId);
    await test.drain.kick();
    const failed = await test.reconciliation.readLatestJob(planId, "cleanup");
    expect(failed).toMatchObject({ status: "failed", removedWorkouts: later.length - 1 });
    expect((await read(test)).endedPlan).toEqual({ summary: null, kept: [] });

    refuse = false;
    await test.calendarOperations["plan.calendar"]({ action: "send-again" });
    await test.drain.kick();

    expect((await read(test)).endedPlan?.summary).toEqual({ removed: later.length, kept: 0 });
  });

  it("shows no ended Plan once a new Plan is active", async () => {
    const { test, planId } = await sentPlan();
    await end(test, planId);
    await test.drain.kick();
    await test.activate();

    expect((await read(test)).endedPlan).toBeNull();
  });
});
