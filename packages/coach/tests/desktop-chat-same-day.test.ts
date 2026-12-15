import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { WorkoutCardViewSchema } from "@enduragent/coach-contract";
import { createCustomWorkouts } from "../src/custom-workouts/operations.js";
import {
  desktopWorkoutCard,
  ride,
  type DesktopWorkoutCardHarness,
} from "./helpers/desktop-workout-card.js";
import { planOnCalendar, type PlanOnCalendar } from "./helpers/plan-on-calendar.js";

const DAY = "1998-03-05";

describe("a new ride on a day that already has a Plan ride", () => {
  let chat: DesktopWorkoutCardHarness;
  let plan: PlanOnCalendar;
  let planRide: { readonly id: string; readonly name: string };

  beforeEach(async () => {
    chat = await desktopWorkoutCard();
    plan = planOnCalendar(chat.h.store, chat.calendar);
    await plan.activate();
    chat.h.now.plan = await plan.list();
    planRide = await plan.rideOn(DAY);
  });
  afterEach(async () => {
    await plan.close();
    await chat.close();
  });

  const replaced = async () => {
    const { custom_workouts } = createCustomWorkouts({
      dataDir: chat.h.dataDir,
      calendar: chat.calendar.client,
    });
    const read = await custom_workouts({ action: "read", oldest: DAY, newest: DAY });
    if (read.status !== "read") throw new Error(`Expected the custom workouts: ${read.status}`);
    return read.workouts.map((workout) => workout.replaces);
  };
  const send = async (sameDay: "alongside" | "replace") => {
    const { setId, revision } = await chat.view();
    const result = await chat
      .card()
      .press({ kind: "workout", setId, revision, press: "send", sameDay });
    await chat.settled();
    return result;
  };

  it("offers Add alongside first, and names the Plan ride", async () => {
    await chat.reply("turn-1", [ride({ date: DAY })]);
    const view = await chat.view();
    expect(WorkoutCardViewSchema.parse(view)).toEqual(view);
    expect(view.sameDay).toEqual({
      planRides: [expect.objectContaining({ date: DAY, name: planRide.name })],
      choice: "alongside",
    });
  });

  it("asks nothing on a day without a Plan ride", async () => {
    await chat.reply("turn-1", [ride({ date: "1998-03-07" })]);
    expect((await chat.view()).sameDay).toBeUndefined();
  });

  it("marks the Plan ride Replaced after the send, and keeps it in the Plan", async () => {
    await chat.reply("turn-1", [ride({ date: DAY })]);
    expect(await send("replace")).toEqual({ status: "accepted" });

    expect(await replaced()).toEqual([{ planWorkoutId: planRide.id, name: planRide.name }]);
    expect(await plan.rideOn(DAY)).toEqual(planRide);
    expect(plan.planEvents().map(({ startDateLocal }) => startDateLocal?.slice(0, 10))).toContain(
      DAY,
    );
  });

  it("marks nothing with Add alongside", async () => {
    await chat.reply("turn-1", [ride({ date: DAY })]);
    await send("alongside");
    expect(await replaced()).toEqual([null]);
  });

  it("does not mark the Plan ride when intervals.icu refuses the send", async () => {
    await chat.reply("turn-1", [ride({ date: DAY })]);
    chat.calendar.nextWrites("refuse");
    await send("replace");

    expect((await chat.view()).state).toEqual({ kind: "partial", done: 0 });
    expect((await chat.view()).sameDay?.choice).toBe("replace");
    expect(await replaced()).toEqual([]);

    await chat.press("retry-remaining");
    expect(await replaced()).toEqual([{ planWorkoutId: planRide.id, name: planRide.name }]);
  });

  const planFailsOnce = () => {
    const ports = chat.ports();
    const { plans } = ports;
    Object.assign(ports, {
      plans: () => {
        Object.assign(ports, { plans });
        return Promise.reject(new Error("The Plan store did not answer."));
      },
    });
  };

  it("a Plan that cannot be read at Send refuses the Send, and the next Send works", async () => {
    await chat.reply("turn-1", [ride({ date: DAY })]);
    const { setId, revision } = await chat.view();
    planFailsOnce();
    const press = { kind: "workout", setId, revision, press: "send", sameDay: "replace" } as const;
    expect(await chat.card().press(press)).toEqual({ status: "refused", reason: "failed" });
    await chat.settled();
    expect((await chat.view()).state).toEqual({ kind: "ready", note: "none" });

    expect(await send("replace")).toEqual({ status: "accepted" });
    expect(await replaced()).toEqual([{ planWorkoutId: planRide.id, name: planRide.name }]);
  });

  it("still shows the card when the Plan cannot be read, with no same-day choice", async () => {
    await chat.reply("turn-1", [ride({ date: DAY })]);
    planFailsOnce();
    const view = await chat.view();
    expect(view.state).toEqual({ kind: "ready", note: "none" });
    expect(view.sameDay).toBeUndefined();
  });

  it("marks the Plan ride after a restart, when the app quit between the send and the mark", async () => {
    await chat.reply("turn-1", [ride({ date: DAY })]);
    chat.calendar.nextWrites("the-app-quits-after");
    const { setId, revision } = await chat.view();
    const writes = chat.calendar.tried.length;
    await chat
      .card()
      .press({ kind: "workout", setId, revision, press: "send", sameDay: "replace" });
    await expect.poll(() => chat.calendar.tried.length).toBe(writes + 1);
    expect(await replaced()).toEqual([null]);

    chat.restart();
    chat.h.now.ms += 60_000;
    await expect
      .poll(async () => {
        await chat.card().view();
        return replaced();
      })
      .toEqual([{ planWorkoutId: planRide.id, name: planRide.name }]);
  });
});
