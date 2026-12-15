import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WorkoutCardViewSchema } from "@enduragent/coach-contract";
import { customWorkoutLedger } from "../src/custom-workouts/ledger.js";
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

  const twoPlanRides = async () => {
    const days = ["1998-03-04", "1998-03-05", "1998-03-06", "1998-03-07", "1998-03-08"];
    const planRides = [];
    for (const date of days) {
      const found = await plan.rideOn(date).catch(() => undefined);
      if (found !== undefined) planRides.push({ date, ...found });
    }
    const [first, second] = planRides;
    if (first === undefined || second === undefined) throw new Error("Expected two Plan rides");
    return [first, second] as const;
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

  describe("a refused Send changes nothing", () => {
    const stalePress = async (sameDay: "alongside" | "replace") => {
      const { setId, revision } = await chat.view();
      const press = { kind: "workout", setId, revision, press: "send", sameDay } as const;
      expect(await chat.card().press(press)).toEqual({ status: "refused", reason: "gone" });
      await chat.settled();
    };

    it("keeps Replace after a refused Add alongside, and Retry marks the Plan ride", async () => {
      await chat.reply("turn-1", [ride({ date: DAY })]);
      chat.calendar.nextWrites("refuse");
      await send("replace");
      await stalePress("alongside");

      expect((await chat.view()).sameDay?.choice).toBe("replace");
      await chat.press("retry-remaining");
      expect(await replaced()).toEqual([{ planWorkoutId: planRide.id, name: planRide.name }]);
    });

    it("keeps Add alongside after a refused Replace, and Retry marks nothing", async () => {
      await chat.reply("turn-1", [ride({ date: DAY })]);
      chat.calendar.nextWrites("refuse");
      await send("alongside");
      await stalePress("replace");

      expect((await chat.view()).sameDay?.choice).toBe("alongside");
      await chat.press("retry-remaining");
      expect(await replaced()).toEqual([null]);
    });
  });

  it("still sends, and shows the error, when the choice cannot be saved", async () => {
    await chat.reply("turn-1", [ride({ date: DAY })]);
    const ledger = customWorkoutLedger(chat.h.dataDir);
    const choose = ledger.choose;
    Object.assign(ledger, {
      choose: () => {
        Object.assign(ledger, { choose });
        return Promise.reject(new Error("The disk is full."));
      },
    });

    expect(await send("replace")).toEqual({ status: "accepted" });
    await expect(chat.card().view()).rejects.toThrow("The disk is full.");
    expect(await chat.card().view()).toBeNull();
    expect(chat.calendar.events().some(({ name }) => name === ride().name)).toBe(true);
  });

  it("keeps the mark of a Replace sent before the day changed and the card was sent again", async () => {
    const later = "1998-03-07";
    await chat.reply("turn-1", [ride({ date: DAY }), ride({ date: later, name: "Later ride" })]);
    chat.calendar.nextWrites(null, "refuse");
    await send("replace");
    expect((await chat.view()).state).toEqual({ kind: "partial", done: 1 });
    const before = (await chat.view()).revision;
    chat.calendar.add({
      category: "WORKOUT",
      name: "Was not there",
      startDateLocal: `${later}T00:00:00`,
      movingTime: 3_600,
    });
    await chat.press("retry-remaining");
    const again = await chat.view();
    expect(again.revision).toBeGreaterThan(before);
    expect(again.state).toMatchObject({ kind: "ready", note: "day-changed" });
    expect(again.sameDay?.choice).toBe("alongside");

    await send("alongside");
    const { custom_workouts } = createCustomWorkouts({
      dataDir: chat.h.dataDir,
      calendar: chat.calendar.client,
    });
    const read = await custom_workouts({ action: "read", oldest: DAY, newest: later });
    if (read.status !== "read") throw new Error(`Expected the custom workouts: ${read.status}`);
    expect(read.workouts.map(({ facts, replaces }) => [facts.name, replaces])).toEqual([
      [expect.any(String), { planWorkoutId: planRide.id, name: planRide.name }],
      ["Later ride", null],
    ]);
  });

  it.each(["alongside", "replace"] as const)(
    "marks by the new version's %s choice when saving it fails once after the day changed",
    async (choice) => {
      const [first, second] = await twoPlanRides();
      await chat.reply("turn-1", [
        ride({ date: first.date, name: "First new" }),
        ride({ date: second.date, name: "Second new" }),
      ]);
      chat.calendar.nextWrites(null, "refuse");
      await send("replace");
      expect((await chat.view()).state).toEqual({ kind: "partial", done: 1 });
      chat.calendar.add({
        category: "WORKOUT",
        name: "Was not there",
        startDateLocal: `${second.date}T00:00:00`,
        movingTime: 3_600,
      });
      await chat.press("retry-remaining");
      expect((await chat.view()).state).toMatchObject({ kind: "ready", note: "day-changed" });

      const ledger = customWorkoutLedger(chat.h.dataDir);
      const choose = ledger.choose;
      Object.assign(ledger, {
        choose: () => {
          Object.assign(ledger, { choose });
          return Promise.reject(new Error("The disk is full."));
        },
      });
      expect(await send(choice)).toEqual({ status: "accepted" });
      await expect(chat.card().view()).rejects.toThrow("The disk is full.");

      const { custom_workouts } = createCustomWorkouts({
        dataDir: chat.h.dataDir,
        calendar: chat.calendar.client,
      });
      const read = await custom_workouts({
        action: "read",
        oldest: first.date,
        newest: second.date,
      });
      if (read.status !== "read") throw new Error(`Expected the custom workouts: ${read.status}`);
      expect(read.workouts.map(({ facts, replaces }) => [facts.name, replaces])).toEqual([
        ["First new", { planWorkoutId: first.id, name: first.name }],
        [
          "Second new",
          choice === "replace" ? { planWorkoutId: second.id, name: second.name } : null,
        ],
      ]);
    },
  );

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

  it("shows Add alongside on the Coach's new version after a Replace click on the old one", async () => {
    await chat.reply("turn-1", [ride({ date: DAY })]);
    const old = await chat.view();
    const revise = chat.attempt("turn-2");
    await revise.prepare({
      kind: "replace",
      base: { setId: old.setId, revision: old.revision },
      changes: [ride({ date: DAY, name: "Revised 50" })],
    });
    await revise.settle("commit");
    await chat.storeTurn("turn-2");

    const stale = { ...old, kind: "workout", press: "send", sameDay: "replace" } as const;
    const { setId, revision, press, sameDay } = stale;
    expect(await chat.card().press({ kind: "workout", setId, revision, press, sameDay })).toEqual({
      status: "refused",
      reason: "changed",
    });
    await chat.settled();
    const shown = await chat.view();
    expect(shown.revision).toBeGreaterThan(old.revision);
    expect(shown.sameDay?.choice).toBe("alongside");
  });

  it("marks each Plan ride by the workout on its own day", async () => {
    const [first, second] = await twoPlanRides();
    await chat.reply("turn-1", [
      ride({ date: first.date, name: "First new" }),
      ride({ date: second.date, name: "Second new" }),
    ]);
    await send("replace");

    const { custom_workouts } = createCustomWorkouts({
      dataDir: chat.h.dataDir,
      calendar: chat.calendar.client,
    });
    const read = await custom_workouts({ action: "read", oldest: first.date, newest: second.date });
    if (read.status !== "read") throw new Error(`Expected the custom workouts: ${read.status}`);
    expect(read.workouts.map(({ facts, replaces }) => [facts.date, replaces])).toEqual([
      [first.date, { planWorkoutId: first.id, name: first.name }],
      [second.date, { planWorkoutId: second.id, name: second.name }],
    ]);
  });

  it("marks the Plan ride when the card posts while the second ride is being written", async () => {
    await chat.reply("turn-1", [
      ride({ date: "1998-03-07", name: "First ride" }),
      ride({ date: DAY, name: "Second ride" }),
    ]);
    const { setId, revision } = await chat.view();
    let releaseSecondWrite = () => undefined as void;
    const secondWriteHeld = new Promise<void>((reached) => {
      const writesBefore = chat.calendar.tried.length;
      chat.calendar.now.beforeWrite = () => {
        if (chat.calendar.tried.length !== writesBefore + 1) return;
        reached();
        return new Promise<void>((release) => (releaseSecondWrite = release));
      };
    });
    const ledger = customWorkoutLedger(chat.h.dataDir);
    const remember = ledger.sent;
    Object.assign(ledger, {
      sent: async (...args: Parameters<typeof remember>) => {
        await remember(...args);
        Object.assign(ledger, { sent: remember });
        releaseSecondWrite();
        await vi.waitFor(async () => expect(await chat.card().view()).toBeNull());
      },
    });

    await chat
      .card()
      .press({ kind: "workout", setId, revision, press: "send", sameDay: "replace" });
    await secondWriteHeld;
    await chat.card().turnEnded("turn-other", "stored");
    await chat.settled();
    expect((await chat.results()).at(-1)?.answer).toBe("workout-sent");
    expect(await replaced()).toEqual([{ planWorkoutId: planRide.id, name: planRide.name }]);

    chat.restart();
    await chat.card().view();
    expect(await replaced()).toEqual([{ planWorkoutId: planRide.id, name: planRide.name }]);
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
