import { renderLocalized as render } from "./language-harness";
import { act, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import type { PlanCalendarRide, PlanCalendarRidePlanDetail } from "@enduragent/coach-contract";
import { ACTIVITY_REVIEW_START } from "../src/activity-review/controller";
import { RIDE_DETAIL_NONE } from "../src/activity-review/ride-detail-controller";
import { rideOutcome } from "../src/activity-review/rides";
import { useEnduragentStore } from "../src/state/store";
import { ActivityReviewView } from "../src/ui/activity-review/ActivityReviewView";
import { inPlan, planWorkout, ride, rideId, rides } from "./activity-review-fixture";
import { wholeRide } from "./planned-done-fixture";

const RACE_DAY = 19980816;
const EVENT = planWorkout(5, RACE_DAY, "Local cycling event", 3_600);
const OPENERS = planWorkout(6, 19980814, "Openers", 1_800);
const RACE = rideId("r");

function raceRide(by: "you" | "intervals"): PlanCalendarRide {
  return inPlan(
    ride("r", RACE_DAY, {
      name: "Local cycling event",
      durationS: 17_520,
      match: { kind: "confirmed", ...EVENT, outcome: "race", by },
    }),
  );
}

function show(read: PlanCalendarRide[], detail?: PlanCalendarRidePlanDetail): void {
  act(() => {
    useEnduragentStore.setState({
      activityReview: {
        kind: "ready",
        read: rides(read),
        selectedId: RACE,
        refresh: "idle",
        choices: "closed",
        saving: "idle",
      },
      rideDetail:
        detail === undefined
          ? RIDE_DETAIL_NONE
          : { kind: "ready", activityId: RACE, detail, waitedForLaps: false },
    });
  });
}

afterEach(() => {
  act(() => {
    useEnduragentStore.setState({
      activityReview: ACTIVITY_REVIEW_START,
      rideDetail: RIDE_DETAIL_NONE,
    });
  });
});

describe("a race in Activity review", () => {
  it("reads Race in the list instead of Done as planned or Done differently", () => {
    show([
      raceRide("you"),
      inPlan(
        ride("o", 19980814, {
          name: "Openers",
          durationS: 1_800,
          match: { kind: "confirmed", ...OPENERS, outcome: "done-as-planned", by: "you" },
        }),
      ),
    ]);
    render(<ActivityReviewView />);
    const list = screen.getByRole("navigation", { name: "Activities" });
    const row = list.querySelector<HTMLElement>(`[data-ride-id="${RACE}"]`);
    if (row === null) throw new Error("The race is not in the list");
    expect(row).toHaveTextContent(/Local cycling event · 4h\s52m\s*Race$/u);
    expect(within(row).getByText("Race")).toHaveClass("text-brand");
    expect(list.querySelector(`[data-ride-id="${rideId("o")}"]`)).toHaveTextContent(
      "Done as planned",
    );
    expect(list).not.toHaveTextContent("Done differently");
  });

  it("says the ride is matched to the day's Event, by the athlete or by intervals.icu", () => {
    show([raceRide("you")]);
    const view = render(<ActivityReviewView />);
    expect(screen.getByText("Matched to Sunday’s Event · confirmed by you")).toBeInTheDocument();

    show([raceRide("intervals")]);
    view.rerender(<ActivityReviewView />);
    expect(
      screen.getByText("Matched to Sunday’s Event · paired in intervals.icu"),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Plan Workout · (confirmed|paired)/u)).toBeNull();
  });

  it("shows a race ride's detail as today's whole-ride row until the race page lands", () => {
    const whole = wholeRide({
      plannedS: 3_600,
      plannedLoad: null,
      doneS: 17_520,
      doneLoad: 305,
      doneAveragePowerW: 205,
      length: { kind: "long", seconds: 13_920 },
    });
    show([raceRide("you")], {
      kind: "race",
      planWorkoutId: EVENT.planWorkoutId,
      role: "goal",
      whole,
      power: {
        bar: "hour",
        unit: "percent-of-ftp",
        bars: [{ startS: 0, endS: 17_520, value: 71 }],
      },
    });
    const race = render(<ActivityReviewView />);
    const raceTable = screen.getByRole("table", { name: "Planned against done" }).textContent;
    race.unmount();

    show([raceRide("you")], { kind: "no-steps", planWorkoutId: EVENT.planWorkoutId, whole });
    render(<ActivityReviewView />);
    expect(raceTable).toBe(screen.getByRole("table", { name: "Planned against done" }).textContent);
    expect(raceTable).toContain("Whole ride");
  });

  it("gives the list's outcome as race for a confirmed event", () => {
    expect(rideOutcome(raceRide("you"))).toEqual({ kind: "race" });
  });
});
