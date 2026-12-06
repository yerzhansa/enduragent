import { renderLocalized as render } from "./language-harness";
import { act, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { PlanCalendarRidePlan } from "@enduragent/coach-contract";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ACTIVITY_REVIEW_START, type ActivityReviewState } from "../src/activity-review/controller";
import type { ActivityReviewRead } from "../src/activity-review/rides";
import type { ActivityReviewActions } from "../src/state/activity-review-slice";
import { useEnduragentStore } from "../src/state/store";
import { ActivityReviewView } from "../src/ui/activity-review/ActivityReviewView";
import {
  PLAN_ID,
  TODAY,
  planWorkout,
  ride,
  rideId,
  rides,
  workoutId,
} from "./activity-review-fixture";

const EASY = planWorkout(1, TODAY, "Easy endurance");
const THRESHOLD = planWorkout(2, 19980819, "Threshold 4×8", 4_800);
const SATURDAY = planWorkout(3, 19980822, "Long endurance", 9_000);

function actions(): ActivityReviewActions {
  return {
    openRide: vi.fn(),
    refresh: vi.fn(),
    select: vi.fn(),
    change: vi.fn(),
    otherDay: vi.fn(),
    closeChoices: vi.fn(),
    confirm: vi.fn(),
    extra: vi.fn(),
    rematch: vi.fn(),
    showInCalendar: vi.fn(),
    writeAgain: vi.fn(),
    saveNote: vi.fn(),
    askCoach: vi.fn(),
    checkNow: vi.fn(),
  };
}

function show(
  read: ActivityReviewRead,
  extra: Partial<Extract<ActivityReviewState, { kind: "ready" }>> = {},
  bound = actions(),
): ActivityReviewActions {
  act(() => {
    useEnduragentStore.setState({
      activityReview: {
        kind: "ready",
        read,
        selectedId: null,
        refresh: "idle",
        choices: "closed",
        saving: "idle",
        ...extra,
      },
      activityReviewActions: bound,
    });
  });
  return bound;
}

function withPlan(): ActivityReviewRead {
  return rides([
    ride("a", TODAY, {
      match: { kind: "suggested", ...EASY },
      otherWorkouts: [THRESHOLD, SATURDAY],
    }),
    ride("b", 19980819, {
      name: "Threshold 4×8",
      durationS: 4_440,
      perceivedExertion: 7,
      match: { kind: "confirmed", ...THRESHOLD, outcome: "done-differently", by: "you" },
    }),
    ride("c", 19980818, {
      name: "Endurance",
      durationS: 5_460,
      match: {
        kind: "confirmed",
        ...planWorkout(4, 19980818, "Endurance"),
        outcome: "done-as-planned",
        by: "you",
      },
    }),
    ride("d", 19980814, { name: "Café ride", durationS: 3_300 }),
  ]);
}

function closedPlan(
  status: "closed" | "closed-read-only",
  keep: (entry: ActivityReviewRead["rides"][number]) => boolean = () => true,
): ActivityReviewRead {
  return rides(
    withPlan()
      .rides.filter(keep)
      .map((entry) => ({
        ...entry,
        plan: null,
        otherWorkouts: status === "closed" ? entry.otherWorkouts : [],
      })),
    { weeks: 4, status },
  );
}

afterEach(() => {
  act(() => {
    useEnduragentStore.setState({
      activityReview: ACTIVITY_REVIEW_START,
      activityReviewActions: null,
    });
  });
});

describe("the Activity review page", () => {
  it("lists rides by Training Week with each outcome and asks about the suggested match", () => {
    show(withPlan());
    render(<ActivityReviewView />);
    expect(screen.getByText("Thu 20 Aug · Road ride")).toBeInTheDocument();
    const list = screen.getByRole("navigation", { name: "Activities" });
    expect(within(list).getByText("Activities · Training Week 3")).toBeInTheDocument();
    expect(within(list).getByText("Training Week 2")).toBeInTheDocument();
    const rows = within(list).getAllByRole("button");
    expect(rows.map((row) => row.textContent?.replaceAll("\u00a0", " "))).toEqual([
      "Thu 20 · TodayRoad ride · 52mIs this Easy endurance? Confirm",
      "Wed 19Threshold 4×8 · 1h 14mDone differently",
      "Tue 18Endurance · 1h 31mDone as planned",
      "Fri 14Café ride · 55mExtra",
    ]);
    expect(rows[0]).toHaveAttribute("aria-current", "true");
    expect(
      screen.getByText("Thu 20 Aug, 6:55 AM · Road ride · from intervals.icu"),
    ).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Road ride", level: 2 })).toBeInTheDocument();
    const card = screen.getByRole("region", { name: "Planned workout match" });
    expect(within(card).getByText("Is this Thursday’s Easy endurance?")).toBeInTheDocument();
    expect(card).toHaveTextContent("Planned workout · Thu 20Easy endurance50m");
    expect(card).toHaveTextContent("This rideRoad ride, 52m24.1 km, average 181 W");
    expect(card).toHaveTextContent(
      "Until you answer, this ride doesn’t count and the calendar shows Thursday as waiting.",
    );
    const stats = document.querySelector("dl");
    expect(stats).toHaveTextContent(
      "Riding time52mDistance24.1 kmLoad38Average power181 WWeighted average powerNot recordedAverage heart rate131 bpmPerceived exertionNot givenLaps and best effortsOpen in intervals.icu",
    );
  });

  it("answers the match card: yes, something else, or another day's workout", async () => {
    const user = userEvent.setup();
    const bound = show(withPlan());
    const view = render(<ActivityReviewView />);
    await user.click(screen.getByRole("button", { name: "Yes, it is" }));
    expect(bound.confirm).toHaveBeenCalledWith(EASY.planWorkoutId);
    await user.click(screen.getByRole("button", { name: "No, it was something else" }));
    expect(bound.extra).toHaveBeenCalledOnce();
    await user.click(screen.getByRole("button", { name: "It was another day’s workout" }));
    expect(bound.otherDay).toHaveBeenCalledOnce();
    show(withPlan(), { choices: "other-day" }, bound);
    view.rerender(<ActivityReviewView />);
    await user.click(screen.getByRole("button", { name: /^Sat 22 · Long endurance · 2h\s30m$/u }));
    expect(bound.rematch).toHaveBeenCalledWith(SATURDAY.planWorkoutId);
  });

  it("shows a confirmed match with Change, and the same choices once Change is open", async () => {
    const user = userEvent.setup();
    const bound = show(withPlan(), { selectedId: rideId("b") });
    const view = render(<ActivityReviewView />);
    expect(screen.getByText("Wed 19 Aug · Threshold 4×8")).toBeInTheDocument();
    expect(
      screen.getByText("Matched to Wednesday’s planned workout · confirmed by you"),
    ).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Planned workout match" })).toBeNull();
    expect(document.querySelector("dl")).toHaveTextContent("Perceived exertion7 of 10");
    await user.click(screen.getByRole("button", { name: "Show in calendar" }));
    expect(bound.showInCalendar).toHaveBeenCalledWith(19980819);
    await user.click(screen.getByRole("button", { name: "Change" }));
    expect(bound.change).toHaveBeenCalledOnce();
    show(withPlan(), { selectedId: rideId("b"), choices: "open", saving: "refused" }, bound);
    view.rerender(<ActivityReviewView />);
    const card = screen.getByRole("region", { name: "Planned workout match" });
    expect(within(card).getByText("Is this Wednesday’s Threshold 4×8?")).toBeInTheDocument();
    expect(within(card).getByRole("alert")).toHaveTextContent(
      "This ride’s match changed meanwhile.",
    );
    expect(card).not.toHaveTextContent("Until you answer");
    await user.click(screen.getByRole("button", { name: /Fri 14/u }));
    expect(bound.select).toHaveBeenCalledWith(rideId("d"));
  });

  it("lists rides by calendar week without a Plan and has nothing to compare", () => {
    show(
      rides(
        [
          ride("a", 19980822, { name: "Café ride", durationS: 3_300 }),
          ride("b", 19980816, { name: "Easy spin", durationS: 1_200, fromIntervals: false }),
        ],
        null,
        19980822,
      ),
      { selectedId: null },
    );
    render(<ActivityReviewView />);
    expect(screen.getByText("Sat 22 Aug · Café ride · no Plan")).toBeInTheDocument();
    const list = screen.getByRole("navigation", { name: "Activities" });
    expect(
      within(list)
        .getAllByRole("heading")
        .map((heading) => heading.textContent),
    ).toEqual(["Activities · 17–23 Aug", "10–16 Aug"]);
    expect(within(list).getAllByRole("button")[0]).toHaveTextContent(
      "Sat 22 · TodayCafé ride · 55m",
    );
    expect(within(list).getAllByRole("button")[0]?.textContent).not.toContain("Extra");
    expect(
      screen.getByText("No Plan, so there is nothing planned to compare."),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Change" })).toBeNull();
  });

  it("lets the athlete match an Extra ride to a nearby Plan Workout through Change", async () => {
    const user = userEvent.setup();
    const bound = show(withPlan(), { selectedId: rideId("d") });
    const view = render(<ActivityReviewView />);
    expect(
      screen.getByText("No planned workout is matched to this ride, so it counts as Extra."),
    ).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Planned workout match" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Change" }));
    expect(bound.otherDay).toHaveBeenCalledOnce();
    const extra = rides([
      ride("d", 19980814, {
        name: "Café ride",
        durationS: 3_300,
        otherWorkouts: [planWorkout(5, 19980815, "Long endurance", 8_100)],
      }),
    ]);
    show(extra, { selectedId: rideId("d"), choices: "other-day" }, bound);
    view.rerender(<ActivityReviewView />);
    const picker = screen.getByRole("region", { name: "Planned workout match" });
    expect(within(picker).getByText("Which planned workout was it?")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Change" })).toBeNull();
    await user.click(within(picker).getByRole("button", { name: /^Sat 15 · Long endurance/u }));
    expect(bound.rematch).toHaveBeenCalledWith(workoutId(5));
    await user.click(within(picker).getByRole("button", { name: "Cancel" }));
    expect(bound.closeChoices).toHaveBeenCalledOnce();
    show(rides([ride("d", 19980814)]), { selectedId: rideId("d"), choices: "other-day" }, bound);
    view.rerender(<ActivityReviewView />);
    expect(
      screen.getByText("No other planned workout within three days of this ride is free."),
    ).toBeInTheDocument();
  });

  it("shows the ride's local start on its local day when it began the evening before in UTC", () => {
    show(
      rides([
        ride("a", TODAY, {
          startEpochSeconds: Date.parse("1998-08-19T23:30:00Z") / 1000,
          timezoneOffsetSeconds: 3_600,
        }),
      ]),
    );
    render(<ActivityReviewView />);
    expect(
      screen.getByText("Thu 20 Aug, 12:30 AM · Road ride · from intervals.icu"),
    ).toBeInTheDocument();
    expect(screen.getByRole("navigation", { name: "Activities" })).toHaveTextContent(
      "Thu 20 · Today",
    );
  });

  it("keeps a closed Plan's rides answerable for 14 days, without Show in calendar", async () => {
    const user = userEvent.setup();
    const bound = show(closedPlan("closed"));
    render(<ActivityReviewView />);
    expect(screen.getByText("Thu 20 Aug · Road ride")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Show in calendar" })).not.toBeInTheDocument();
    const list = screen.getByRole("navigation", { name: "Activities" });
    expect(
      within(list).getByText("Activities · Synthetic base, ended 30 Aug · Training Week 3"),
    ).toBeInTheDocument();
    expect(
      within(list).getByText("Synthetic base, ended 30 Aug · Training Week 2"),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Yes, it is" }));
    expect(bound.confirm).toHaveBeenCalledWith(EASY.planWorkoutId);
    expect(screen.getByRole("button", { name: "No, it was something else" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "It was another day’s workout" })).toBeEnabled();
    show(closedPlan("closed"), { selectedId: rideId("b") }, bound);
    expect(screen.getByRole("button", { name: "Change" })).toBeInTheDocument();
  });

  it("shows a closed Plan's rides read-only after 14 days: no Change and no Show in calendar", () => {
    const past = closedPlan("closed-read-only", (entry) => entry.match.kind !== "suggested");
    const bound = show(past, { selectedId: rideId("b") });
    const view = render(<ActivityReviewView />);
    expect(
      screen.getByText("Matched to Wednesday’s planned workout · confirmed by you"),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Change" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Show in calendar" })).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Ask the coach about this ride" }),
    ).toBeInTheDocument();
    show(past, { selectedId: rideId("d") }, bound);
    view.rerender(<ActivityReviewView />);
    expect(
      screen.getByText("No planned workout is matched to this ride, so it counts as Extra."),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Change" })).not.toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Planned workout match" })).not.toBeInTheDocument();
    const list = screen.getByRole("navigation", { name: "Activities" });
    expect(within(list).getByText("Fri 14").closest("button")).toHaveTextContent("Extra");
  });

  it("lists the old Plan's held ride under one heading when the new Plan starts that day", () => {
    const old: PlanCalendarRidePlan = {
      planId: PLAN_ID,
      name: "Synthetic base",
      status: "closed",
      lastDateKey: 19980819,
      trainingWeek: 2,
    };
    const next: PlanCalendarRidePlan = {
      planId: `${"0".repeat(25)}Q`,
      name: "Synthetic next block",
      status: "active",
      lastDateKey: 19980915,
      trainingWeek: 1,
    };
    const at = (iso: string) => Date.parse(iso) / 1000;
    show(
      rides([
        ride("d", TODAY, { plan: next }),
        ride("a", 19980819, { plan: old, startEpochSeconds: at("1998-08-19T15:00:00Z") }),
        ride("b", 19980819, { plan: next, startEpochSeconds: at("1998-08-19T06:40:00Z") }),
        ride("c", 19980818, { plan: old }),
      ]),
    );
    const errors = vi.spyOn(console, "error");
    render(<ActivityReviewView />);
    const sameKey = errors.mock.calls.filter((call) =>
      call.some((part) => /same key/.test(String(part))),
    );
    errors.mockRestore();
    expect(sameKey).toEqual([]);
    const list = screen.getByRole("navigation", { name: "Activities" });
    expect(
      within(list)
        .getAllByRole("heading")
        .map((heading) => heading.textContent),
    ).toEqual(["Activities · Training Week 1", "Synthetic base, ended 19 Aug · Training Week 2"]);
  });

  it("offers Retry when the rides cannot be read", async () => {
    const user = userEvent.setup();
    const bound = actions();
    act(() => {
      useEnduragentStore.setState({
        activityReview: { kind: "unavailable" },
        activityReviewActions: bound,
      });
    });
    render(<ActivityReviewView />);
    await user.click(screen.getByRole("button", { name: "Retry" }));
    expect(bound.refresh).toHaveBeenCalledOnce();
  });
});
