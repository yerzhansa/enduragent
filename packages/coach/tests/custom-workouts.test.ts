import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  buildUsageEventBody,
  CustomWorkoutsResultSchema,
  type CustomWorkoutsParams,
  type UsageEvent,
} from "@enduragent/coach-contract";
import { withUsageTurnRecorder } from "@enduragent/core";
import { createCustomWorkouts } from "../src/custom-workouts/operations.js";
import {
  desktopWorkoutCard,
  ride,
  type DesktopWorkoutCardHarness,
} from "./helpers/desktop-workout-card.js";
import { planOnCalendar, type PlanOnCalendar } from "./helpers/plan-on-calendar.js";

const DAY = "1998-03-05";
const WEEK = { action: "read", oldest: "1998-03-02", newest: "1998-03-15" } as const;
const IDENTITY = {
  installId: "a".repeat(64),
  surface: "desktop",
  appVersion: "1.0.0",
  os: "macos",
} as const;

describe("custom workouts in the coach process", () => {
  let chat: DesktopWorkoutCardHarness;
  let plan: PlanOnCalendar;
  let recorded: UsageEvent[];

  beforeEach(async () => {
    chat = await desktopWorkoutCard();
    plan = planOnCalendar(chat.h.store, chat.calendar);
    recorded = [];
  });
  afterEach(async () => {
    await plan.close();
    await chat.close();
  });

  const call = async (request: CustomWorkoutsParams) => {
    const operations = createCustomWorkouts({
      dataDir: chat.h.dataDir,
      calendar: chat.calendar.client,
    });
    const recorder = { record: (event: UsageEvent) => void recorded.push(event) };
    const result = await withUsageTurnRecorder(operations, recorder).custom_workouts(request);
    return CustomWorkoutsResultSchema.parse(result);
  };
  const read = async () => {
    const result = await call(WEEK);
    if (result.status !== "read") throw new Error(`Expected the custom workouts: ${result.status}`);
    return result.workouts;
  };
  const sendFromChat = async (name = "Steady 50") => {
    await chat.reply("turn-1", [ride({ date: DAY, name })]);
    await chat.press("send");
    const [workout] = await read();
    if (workout === undefined) throw new Error("The workout was not sent.");
    return workout;
  };
  const named = async () => (await read()).map(({ facts }) => `${facts.date} ${facts.name}`);

  describe("with or without a Plan", () => {
    it("reads a sent workout with no Plan, and not the Plan's own workouts", async () => {
      const sent = await sendFromChat();
      expect(sent).toMatchObject({
        sport: "cycling",
        facts: { date: DAY, name: "Steady 50", durationSeconds: 3_000 },
        changed: null,
        replaces: null,
      });

      await plan.activate();
      expect(plan.planEvents().length).toBeGreaterThan(0);
      expect(await named()).toEqual([`${DAY} Steady 50`]);
    });

    it("keeps custom workouts when the Plan is changed", async () => {
      await plan.activate();
      await sendFromChat();
      const planRide = await plan.rideOn(DAY);
      const planDays = () =>
        plan.planEvents().map(({ startDateLocal }) => startDateLocal?.slice(0, 10));
      expect(planDays()).toContain(DAY);

      await plan.move(planRide.id, "1998-03-07");
      expect(planDays()).not.toContain(DAY);
      expect(planDays()).toContain("1998-03-07");
      expect(await named()).toEqual([`${DAY} Steady 50`]);
    });

    it("keeps custom workouts when the Plan is ended", async () => {
      await plan.activate();
      await sendFromChat();
      expect(plan.planEvents("later").length).toBeGreaterThan(0);

      await plan.end();
      expect(plan.planEvents("later")).toEqual([]);
      expect(await named()).toEqual([`${DAY} Steady 50`]);
    });

    it("keeps custom workouts when the Plan is replaced", async () => {
      const first = await plan.activate();
      await sendFromChat();
      const ofFirst = () =>
        plan.planEvents("later").filter(({ externalId }) => externalId?.includes(first));
      expect(ofFirst().length).toBeGreaterThan(0);

      await plan.activate();
      expect(ofFirst()).toEqual([]);
      expect(plan.planEvents("later").length).toBeGreaterThan(0);
      expect(await named()).toEqual([`${DAY} Steady 50`]);
    });
  });

  describe("a custom workout changed in intervals.icu", () => {
    const changeInIntervals = (eventId: number, minutes: number) =>
      chat.calendar.edit(eventId, { movingTime: minutes * 60, description: `- ${minutes}m 120w` });
    const movingTime = (eventId: number) =>
      chat.calendar.events().find(({ id }) => id === eventId)?.movingTime;
    const shownChange = async () => {
      const [shown] = await read();
      if (shown?.changed == null) throw new Error("Expected a changed workout.");
      return { shown, seen: shown.changed.seen };
    };

    it("shows both versions, and keeps the one from intervals.icu", async () => {
      const { eventId } = await sendFromChat();
      changeInIntervals(eventId, 40);

      const { shown, seen } = await shownChange();
      expect(shown.facts.durationSeconds).toBe(2_400);
      expect(shown.changed?.yours.durationSeconds).toBe(3_000);

      const kept = { ...shown, changed: null };
      expect(await call({ action: "keep", eventId, seen })).toEqual({
        status: "kept",
        workout: kept,
      });
      expect(await read()).toEqual([kept]);
      expect(movingTime(eventId)).toBe(2_400);

      changeInIntervals(eventId, 30);
      expect((await read())[0]?.changed?.yours.durationSeconds).toBe(2_400);
    });

    it("restores the athlete's version on intervals.icu, and answers with it", async () => {
      const { eventId, facts } = await sendFromChat();
      changeInIntervals(eventId, 40);
      const { seen } = await shownChange();

      const restored = await call({ action: "restore", eventId, seen });
      expect(restored).toMatchObject({
        status: "restored",
        workout: { eventId, changed: null, facts: { name: facts.name, durationSeconds: 3_000 } },
      });
      const written = chat.calendar.events().find(({ id }) => id === eventId);
      expect(written).toMatchObject({ movingTime: 3_000, startDateLocal: `${DAY}T00:00:00` });
      const [after] = await read();
      expect(after).toMatchObject({
        changed: null,
        facts: { durationSeconds: facts.durationSeconds },
      });
    });

    it("keeps nothing when intervals.icu changed again after the sheet read it", async () => {
      const { eventId } = await sendFromChat();
      changeInIntervals(eventId, 40);
      const { seen } = await shownChange();
      changeInIntervals(eventId, 30);
      const [now] = await read();

      expect(await call({ action: "keep", eventId, seen })).toEqual({
        status: "changed",
        workout: now,
      });
      expect(now).toMatchObject({
        facts: { durationSeconds: 1_800 },
        changed: { yours: { durationSeconds: 3_000 } },
      });
      expect(await read()).toEqual([now]);
    });

    it("restores nothing when intervals.icu changed again after the sheet read it", async () => {
      const { eventId } = await sendFromChat();
      changeInIntervals(eventId, 40);
      const { seen } = await shownChange();
      changeInIntervals(eventId, 30);

      expect(await call({ action: "restore", eventId, seen })).toMatchObject({
        status: "changed",
        workout: { facts: { durationSeconds: 1_800 } },
      });
      expect(movingTime(eventId)).toBe(1_800);
      expect(chat.calendar.tried.filter(({ kind }) => kind === "update")).toEqual([]);
    });

    for (const [field, change] of [
      ["name", { name: "Steady 50 outdoors" }],
      ["date", { startDateLocal: "1998-03-06T00:00:00" }],
      ["description", { description: "- 40m 125w" }],
    ] as const) {
      it(`keeps and restores nothing after a ${field}-only change in intervals.icu`, async () => {
        const { eventId } = await sendFromChat();
        changeInIntervals(eventId, 40);
        const { seen } = await shownChange();
        chat.calendar.edit(eventId, change);
        const event = () => chat.calendar.events().find(({ id }) => id === eventId);
        const before = event();

        for (const action of ["keep", "restore"] as const)
          expect(await call({ action, eventId, seen })).toMatchObject({ status: "changed" });
        expect(event()).toEqual(before);
        expect(chat.calendar.tried.filter(({ kind }) => kind === "update")).toEqual([]);
        expect((await read())[0]?.changed?.yours.durationSeconds).toBe(3_000);
      });
    }

    it("restores nothing after a Keep whose answer was lost", async () => {
      const { eventId } = await sendFromChat();
      changeInIntervals(eventId, 40);
      const { seen } = await shownChange();
      expect(await call({ action: "keep", eventId, seen })).toMatchObject({ status: "kept" });

      expect(await call({ action: "restore", eventId, seen })).toMatchObject({
        status: "changed",
        workout: { facts: { durationSeconds: 2_400 }, changed: null },
      });
      expect(movingTime(eventId)).toBe(2_400);
    });

    it("changes nothing when intervals.icu cannot be reached", async () => {
      const { eventId } = await sendFromChat();
      changeInIntervals(eventId, 40);
      const { seen } = await shownChange();
      chat.calendar.now.online = false;
      expect(await call({ action: "restore", eventId, seen })).toEqual({
        status: "refused",
        reason: "unreachable",
      });
      chat.calendar.now.online = true;
      expect((await read())[0]?.changed?.yours.durationSeconds).toBe(3_000);
    });
  });

  describe("Remove", () => {
    it("removes it from intervals.icu, and the Plan does not change", async () => {
      await plan.activate();
      const { eventId } = await sendFromChat();
      const planEvents = plan.planEvents();

      expect(await call({ action: "remove", eventId })).toEqual({ status: "removed" });
      expect(await read()).toEqual([]);
      expect(chat.calendar.events().some(({ id }) => id === eventId)).toBe(false);
      expect(plan.planEvents()).toEqual(planEvents);
    });

    it("keeps the other workout's Replaced mark and its changed version", async () => {
      await plan.activate();
      chat.h.now.plan = await plan.list();
      const planRide = await plan.rideOn(DAY);
      await chat.reply("turn-1", [
        ride({ date: DAY, name: "Replaces the Plan ride" }),
        ride({ date: "1998-03-07", name: "Removed later" }),
      ]);
      const { setId, revision } = await chat.view();
      await chat
        .card()
        .press({ kind: "workout", setId, revision, press: "send", sameDay: "replace" });
      await chat.settled();
      const [kept, removed] = await read();
      if (kept === undefined || removed === undefined) throw new Error("Expected two workouts");
      expect(kept.replaces).toEqual({ planWorkoutId: planRide.id, name: planRide.name });
      chat.calendar.edit(kept.eventId, { movingTime: 40 * 60, description: "- 40m 120w" });
      const changed = (await read())[0];
      expect(changed?.changed).not.toBeNull();

      expect(await call({ action: "remove", eventId: removed.eventId })).toEqual({
        status: "removed",
      });
      expect(await read()).toEqual([changed]);
    });

    it("refuses a Plan workout and a workout that is gone", async () => {
      await plan.activate();
      const [planEvent] = plan.planEvents();
      if (planEvent === undefined) throw new Error("Expected a Plan workout");
      expect(await call({ action: "remove", eventId: planEvent.id })).toEqual({
        status: "refused",
        reason: "gone",
      });
      expect(await call({ action: "open", eventId: 999_999 })).toEqual({
        status: "refused",
        reason: "gone",
      });
      expect(plan.planEvents()).toContainEqual(planEvent);
    });
  });

  it("reads nothing without intervals.icu", async () => {
    chat.calendar.now.account = null;
    expect(await call(WEEK)).toEqual({ status: "refused", reason: "not-connected" });
  });

  it("the two Calendar events carry no workout content", async () => {
    const { eventId } = await sendFromChat("Secret tempo");
    expect(await call({ action: "open", eventId })).toMatchObject({
      status: "opened",
      workout: { facts: { name: "Secret tempo" } },
    });
    expect(await call({ action: "remove", eventId })).toEqual({ status: "removed" });

    expect(recorded).toEqual([
      { name: "calendar_custom_opened" },
      { name: "calendar_custom_removed" },
    ]);
    const bodies = recorded.map((event) => buildUsageEventBody(IDENTITY, event));
    expect(bodies.map((body) => body?.properties)).toEqual([{}, {}]);
    expect(JSON.stringify(bodies)).not.toMatch(/Secret|tempo|120w|1998/u);
  });
});
