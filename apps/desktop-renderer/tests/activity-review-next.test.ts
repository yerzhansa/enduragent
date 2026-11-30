import type {
  PlanCalendarFtpProposal,
  PlanCalendarFtpRead,
  PlanCalendarRide,
} from "@enduragent/coach-contract";
import { describe, expect, it } from "vitest";
import { FTP_PANEL_START, type FtpPanelState } from "../src/activity-review/ftp-controller";
import { rideNext } from "../src/activity-review/ride-next";
import { TODAY, inPlan, planWorkout, ride, rides } from "./activity-review-fixture";

const WEDNESDAY = planWorkout(2, 19980819, "Threshold 4×8", 4_800);
const SATURDAY = planWorkout(3, 19980822, "Long endurance", 8_100);

const DONE = ride("a", TODAY, {
  name: "Easy endurance",
  match: {
    kind: "confirmed",
    ...planWorkout(1, TODAY, "Easy endurance"),
    outcome: "done-as-planned",
    by: "you",
  },
});

const OLDER = ride("b", 19980819, {
  name: "Threshold 4×8",
  match: { kind: "confirmed", ...WEDNESDAY, outcome: "done-differently", by: "you" },
});

const TEST_PROPOSAL: PlanCalendarFtpProposal = {
  kind: "shown",
  watts: 276,
  shownOnDateKey: TODAY,
  percent: 2,
  basis: { kind: "planned-test", testDateKey: TODAY, bestWatts: 291 },
};

const DRIFT_PROPOSAL: PlanCalendarFtpProposal = {
  kind: "shown",
  watts: 288,
  shownOnDateKey: TODAY,
  percent: 2,
  basis: {
    kind: "drift",
    direction: "above",
    sinceDateKey: 19980805,
    lowWatts: 291,
    highWatts: 293,
    lowestWatts: 291,
    ride: null,
  },
};

function ftp(proposal: PlanCalendarFtpProposal = { kind: "none" }): FtpPanelState {
  const read: PlanCalendarFtpRead = {
    status: "ftp",
    todayDateKey: TODAY,
    current: { watts: 270, dateKey: 19980713, source: "intervals" },
    history: [{ watts: 270, dateKey: 19980713, source: "intervals" }],
    estimates: [],
    chart: { startDateKey: 19980223, endDateKey: TODAY, steps: [] },
    proposal,
    outcome: "none",
  };
  return { kind: "ready", read, open: false, busy: null, notice: "none", sheetRead: "fresh" };
}

function shown(read: ReturnType<typeof rides>): PlanCalendarRide {
  return read.rides.find((entry) => entry.activityId === DONE.activityId) ?? DONE;
}

function newest(
  list: readonly PlanCalendarRide[],
  next = SATURDAY,
  today = TODAY,
): ReturnType<typeof rides> {
  return rides(list, { weeks: 4 }, today, next);
}

describe("Next on Activity review", () => {
  it("points the newest ride at the next Plan Workout by its weekday", () => {
    const read = newest([DONE, OLDER]);
    expect(rideNext(read, shown(read), ftp())).toEqual({
      kind: "workout",
      workout: SATURDAY,
      day: "weekday",
    });
  });

  it("uses the weekday for a workout today and up to six days ahead, and the date from seven", () => {
    const dayOf = (dateKey: number, today = TODAY) => {
      const read = newest([DONE], planWorkout(5, dateKey, "Long ride", 6_000), today);
      const next = rideNext(read, shown(read), ftp());
      return next.kind === "workout" ? next.day : next.kind;
    };
    expect(dayOf(TODAY)).toBe("weekday");
    expect(dayOf(19980826)).toBe("weekday");
    expect(dayOf(19980827)).toBe("date");
    expect(dayOf(19980903, 19980828)).toBe("weekday");
    expect(dayOf(19980904, 19980828)).toBe("date");
  });

  it("shows no Next on an older ride, so an old ride never points at today's workout", () => {
    const read = newest([DONE, OLDER]);
    expect(rideNext(read, OLDER, ftp())).toEqual({ kind: "none" });
  });

  it("shows no Next while the newest ride's match waits for Is this it?", () => {
    const pending = ride("a", TODAY, {
      match: { kind: "suggested", ...planWorkout(1, TODAY, "Easy endurance") },
    });
    const read = newest([pending, OLDER]);
    expect(rideNext(read, pending, ftp())).toEqual({ kind: "none" });
    expect(rideNext(read, pending, ftp(TEST_PROPOSAL))).toEqual({ kind: "none" });
  });

  it("asks to check the FTP test's proposal while it waits, and goes back to the workout once it is decided", () => {
    const read = newest([DONE, OLDER]);
    expect(rideNext(read, shown(read), ftp(TEST_PROPOSAL))).toEqual({ kind: "ftp-test" });
    expect(
      rideNext(
        read,
        shown(read),
        ftp({
          ...TEST_PROPOSAL,
          kind: "confirming",
          icuWatts: 270,
          changedSinceUse: false,
          icuChangedAtMs: null,
          workoutsOnIntervals: 8,
        }),
      ),
    ).toEqual({ kind: "ftp-test" });
    expect(rideNext(read, shown(read), ftp(DRIFT_PROPOSAL))).toMatchObject({ kind: "workout" });
    expect(rideNext(read, shown(read), ftp())).toMatchObject({ kind: "workout" });
  });

  it("waits for the FTP read before showing Next, and shows the workout when the read fails", () => {
    const read = newest([DONE]);
    expect(rideNext(read, shown(read), FTP_PANEL_START)).toEqual({ kind: "none" });
    expect(rideNext(read, shown(read), { kind: "unavailable", open: false })).toMatchObject({
      kind: "workout",
    });
  });

  it("offers to ask for a Plan on a ride with no Plan", () => {
    const solo = ride("a", TODAY, { name: "Café ride" });
    const read = rides([solo], null, TODAY, null);
    expect(rideNext(read, solo, ftp())).toEqual({ kind: "no-plan" });
  });

  it("shows no Next when the ride has a Plan but no Plan Workout is left", () => {
    const ended = inPlan(ride("a", TODAY, { name: "Last ride" }), { weeks: 4, status: "closed" });
    const read = rides([ended], { weeks: 4, status: "closed" }, TODAY, null);
    expect(rideNext(read, ended, ftp())).toEqual({ kind: "none" });
  });

  it("points a ride in a replaced Plan at the active Plan's next workout", () => {
    const old = inPlan(ride("a", TODAY, { name: "Old Plan ride" }), {
      weeks: 4,
      status: "closed",
    });
    const read = rides([old], { weeks: 4, status: "closed" }, TODAY, SATURDAY);
    expect(rideNext(read, old, ftp())).toEqual({
      kind: "workout",
      workout: SATURDAY,
      day: "weekday",
    });
  });
});
