import { describe, expect, it, vi } from "vitest";
import { addCivilDays } from "@enduragent/kernel/planning";
import {
  CALENDAR_READ_WAIT_MS,
  createPlanCalendarOperations,
} from "../src/plan-calendar-operations.js";
import { harness } from "./helpers/calendar-drain-harness.js";

async function editedAfterSync() {
  const test = await harness();
  const { planId } = await test.activate();
  await test.approve(planId);
  await test.drain.kick();
  const event = test.calendar.events.find((entry) => entry.dateKey > test.today());
  if (event === undefined) throw new Error("Expected a later event");
  const planWorkoutId = event.externalId?.split(":").at(-1) ?? "";
  test.calendar.editByAthlete(event.id, { name: "Changed in intervals.icu by the athlete" });
  return { test, planId, planWorkoutId };
}

function range(today: number) {
  return { action: "read" as const, startDateKey: today, endDateKey: addCivilDays(today, 13) };
}

function afterSync(today: number) {
  return { ...range(today), afterSync: true as const };
}

describe("Calendar read while the calendar drain runs", () => {
  it("waits after Sync for the drain the sync started, so the open Calendar shows what intervals.icu changed", async () => {
    const { test, planWorkoutId } = await editedAfterSync();
    test.calendar.delayMs = 50;
    void test.drain.kick();
    const read = await test.calendarOperations["plan.calendar"](afterSync(test.today()));
    if (read.status !== "calendar") throw new Error("Expected the Calendar");
    expect(read.plan?.workouts.find((workout) => workout.id === planWorkoutId)?.copy).toMatchObject(
      {
        kind: "changed-in-intervals",
        change: "edited",
        name: "Changed in intervals.icu by the athlete",
      },
    );
  });

  it("opens the Calendar from what is stored without waiting for a running drain", async () => {
    const { test, planWorkoutId } = await editedAfterSync();
    test.calendar.delayMs = 50;
    const draining = test.drain.kick();
    const read = await test.calendarOperations["plan.calendar"](range(test.today()));
    if (read.status !== "calendar") throw new Error("Expected the Calendar");
    expect(read.plan?.workouts.find((workout) => workout.id === planWorkoutId)?.copy.kind).toBe(
      "on-intervals",
    );
    await draining;
  });

  it("never starts a drain itself", async () => {
    const { test, planWorkoutId } = await editedAfterSync();
    const lists = test.calendar.lists.length;
    const read = await test.calendarOperations["plan.calendar"](afterSync(test.today()));
    if (read.status !== "calendar") throw new Error("Expected the Calendar");
    expect(test.calendar.lists).toHaveLength(lists);
    expect(read.plan?.workouts.find((workout) => workout.id === planWorkoutId)?.copy.kind).toBe(
      "on-intervals",
    );
  });

  it("stops waiting for a drain that does not finish and reads what is stored", async () => {
    const { test, planWorkoutId } = await editedAfterSync();
    const operations = createPlanCalendarOperations({
      store: test.store,
      calendar: test.calendar,
      identity: test.identity,
      changes: test.changes,
      todayDateKey: test.today,
      now: test.now,
      calendarConnected: () => true,
      dateKeyOfMs: (ms) => Number(new Date(ms).toISOString().slice(0, 10).replaceAll("-", "")),
      changed: async () => {},
      drainIdle: () => new Promise<void>(() => {}),
    });
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const reading = operations["plan.calendar"](afterSync(test.today()));
      await vi.advanceTimersByTimeAsync(CALENDAR_READ_WAIT_MS);
      const read = await reading;
      if (read.status !== "calendar") throw new Error("Expected the Calendar");
      expect(read.plan?.workouts.find((workout) => workout.id === planWorkoutId)?.copy.kind).toBe(
        "on-intervals",
      );
    } finally {
      vi.useRealTimers();
    }
  });
});
