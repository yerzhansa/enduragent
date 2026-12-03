import { PlanCalendarRpcResultSchema } from "@enduragent/coach-contract";
import { describe, expect, it } from "vitest";
import { addCivilDays, createPlanLifecycleRepository } from "@enduragent/kernel/planning";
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

async function read(test: Test, startDateKey = test.today(), days = 28) {
  const calendar = PlanCalendarRpcResultSchema.parse(
    await test.calendarOperations["plan.calendar"]({
      action: "read",
      startDateKey,
      endDateKey: addCivilDays(startDateKey, days - 1),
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

  it("shows no ended Plan after a Plan that finished on its own, though an earlier one was ended", async () => {
    const { test, planId } = await sentPlan();
    await end(test, planId);
    await test.drain.kick();
    await test.activate();
    await createPlanLifecycleRepository(test.store, {
      newId: () => test.identity.newUlid(),
    }).completeExpired({ todayDateKey: addCivilDays(test.today(), 400), nowMs: test.now() });
    expect((await test.creation["plan.list"]({})).active).toBeNull();

    expect((await read(test)).endedPlan).toBeNull();
  });

  it("shows no ended Plan while the Plan that replaced the old one is active", async () => {
    const { test } = await sentPlan();
    await test.activate();
    await test.drain.kick();

    const calendar = await read(test);
    expect(calendar.plan).not.toBeNull();
    expect(calendar.endedPlan).toBeNull();
  });

  it("keeps the first-run card for a Plan ended before the counts were kept, or with no cleanup", async () => {
    const { test, planId } = await sentPlan();
    await end(test, planId);
    await test.drain.kick();
    await test.store.run(
      "UPDATE plan_reconciliation_job SET removed_workouts=NULL,kept_workouts=NULL WHERE plan_id=?",
      [planId],
    );
    expect((await read(test)).endedPlan).toBeNull();

    await test.store.run("DELETE FROM plan_reconciliation_job WHERE plan_id=?", [planId]);
    expect((await read(test)).endedPlan).toBeNull();
  });

  it("lists only the kept workouts in the range read, and counts a kept one it cannot show", async () => {
    const { test, planId, later } = await sentPlan();
    const [first, second] = later;
    if (first === undefined || second === undefined) throw new Error("Expected later workouts");
    test.calendar.editByAthlete(first.id, { name: "My own ride" });
    test.calendar.editByAthlete(second.id, { name: "My own second ride" });
    await test.drain.kick();
    await end(test, planId);
    await test.drain.kick();

    const around = (dateKey: number) => read(test, dateKey, 1);
    expect((await around(first.dateKey)).endedPlan?.kept.map((kept) => kept.name)).toEqual([
      "My own ride",
    ]);
    expect((await around(addCivilDays(test.today(), 60))).endedPlan).toEqual({
      summary: { removed: later.length - 2, kept: 2 },
      kept: [],
    });

    await test.store.run(
      `UPDATE plan_icu_copy SET state_json=json_remove(state_json,'$.lastSeen')
       WHERE plan_id=? AND state_kind='kept-as-yours' AND date_key=?`,
      [planId, first.dateKey],
    );
    expect((await read(test)).endedPlan).toEqual({
      summary: { removed: later.length - 2, kept: 2 },
      kept: [expect.objectContaining({ dateKey: second.dateKey, name: "My own second ride" })],
    });
  });
});
