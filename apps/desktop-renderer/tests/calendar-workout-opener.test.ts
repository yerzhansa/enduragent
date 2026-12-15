import type { CustomWorkout } from "@enduragent/coach-contract";
import { describe, expect, it, vi } from "vitest";
import type { CalendarViewState } from "../src/calendar/controller";
import { defaultRange, type CustomWorkoutsShown } from "../src/calendar/grid";
import { createWorkoutOpener, type WorkoutOpenRequest } from "../src/calendar/workout-opener";
import { calendarRead, PLAN_ID, plan, week, workout, workoutId } from "./calendar-fixture";

const TODAY = 19980105;

const read = calendarRead(
  TODAY,
  plan(
    TODAY,
    [week(1, 19980105), week(2, 19980112), week(3, 19980119), week(4, 19980126)],
    [
      workout(1, 19980107, { name: "Controlled effort" }),
      workout(2, 19980209, { name: "Long ride" }),
      workout(3, 19980109, {
        name: "Edited in intervals.icu",
        copy: {
          kind: "changed-in-intervals",
          change: "moved",
          toDateKey: 19980110,
          name: null,
          durationS: null,
        },
      }),
      workout(4, 19980108, { name: "Kept here", copy: { kind: "kept-as-yours" } }),
      workout(5, 19980216, { name: "Kept later", copy: { kind: "kept-as-yours" } }),
    ],
  ),
);

function ready(
  dateKey: number,
  refresh: "idle" | "refreshing" | "failed" = "idle",
): CalendarViewState {
  return { kind: "ready", read, range: defaultRange(dateKey, 1), refresh };
}

function sheet(index: number, dateKey: number): WorkoutOpenRequest {
  return { planWorkoutId: workoutId(index), dateKey, show: "sheet" };
}

function opener() {
  const deps = {
    showWeekOf: vi.fn(),
    openCard: vi.fn(),
    openChange: vi.fn(),
    openCustom: vi.fn(),
  };
  return { deps, opener: createWorkoutOpener(deps) };
}

function opened(deps: ReturnType<typeof opener>["deps"]) {
  return [...deps.openCard.mock.calls, ...deps.openChange.mock.calls];
}

describe("opening a Plan workout's sheet from outside the Calendar", () => {
  it("waits for the Calendar's own read, then opens the workout's sheet once", () => {
    const { deps, opener: subject } = opener();
    subject.request(sheet(1, 19980107));
    subject.observe({ kind: "loading", range: null });
    subject.observe(ready(TODAY, "refreshing"));
    expect(deps.openCard).not.toHaveBeenCalled();
    subject.observe(ready(TODAY));
    subject.observe(ready(TODAY));
    expect(deps.openCard).toHaveBeenCalledTimes(1);
    expect(deps.openCard).toHaveBeenCalledWith(PLAN_ID, workoutId(1));
    expect(deps.showWeekOf).not.toHaveBeenCalled();
  });

  it("first shows the week of a workout outside the shown weeks, then opens it", () => {
    const { deps, opener: subject } = opener();
    subject.request(sheet(2, 19980209));
    subject.observe(ready(TODAY));
    expect(deps.showWeekOf).toHaveBeenCalledWith(19980209);
    expect(deps.openCard).not.toHaveBeenCalled();
    subject.observe(ready(19980209));
    expect(deps.openCard).toHaveBeenCalledWith(PLAN_ID, workoutId(2));
  });

  it("opens the change sheet for a workout changed in intervals.icu, as a click on it does", () => {
    const { deps, opener: subject } = opener();
    subject.request(sheet(3, 19980109));
    subject.observe(ready(TODAY));
    expect(deps.openChange).toHaveBeenCalledWith(PLAN_ID, workoutId(3));
    expect(deps.openCard).not.toHaveBeenCalled();
  });

  it("shows the week of a workout the Calendar hides as kept as yours, with no sheet", () => {
    const { deps, opener: subject } = opener();
    subject.request(sheet(4, 19980108));
    subject.observe(ready(TODAY));
    expect(deps.showWeekOf).not.toHaveBeenCalled();
    subject.request(sheet(5, 19980216));
    subject.observe(ready(TODAY));
    expect(deps.showWeekOf).toHaveBeenCalledWith(19980216);
    subject.observe(ready(19980216));
    expect(opened(deps)).toEqual([]);
  });

  it("shows only the workout's week while a change, move or End Plan is running", () => {
    const { deps, opener: subject } = opener();
    subject.request({ planWorkoutId: workoutId(1), dateKey: 19980107, show: "week" });
    subject.observe(ready(TODAY));
    expect(deps.showWeekOf).not.toHaveBeenCalled();
    subject.request({ planWorkoutId: workoutId(2), dateKey: 19980209, show: "week" });
    subject.observe(ready(TODAY));
    expect(deps.showWeekOf).toHaveBeenCalledWith(19980209);
    subject.observe(ready(19980209));
    expect(opened(deps)).toEqual([]);
  });

  it("shows the asked-for week when the workout is not in the Calendar's active Plan", () => {
    const { deps, opener: subject } = opener();
    subject.request({ planWorkoutId: "gone", dateKey: 19980302, show: "sheet" });
    subject.observe(ready(TODAY));
    expect(deps.showWeekOf).toHaveBeenCalledWith(19980302);
    subject.observe(ready(19980302));
    subject.observe(ready(19980302));
    expect(deps.showWeekOf).toHaveBeenCalledTimes(1);
    expect(opened(deps)).toEqual([]);
  });

  it("drops the request when the read fails", () => {
    const { deps, opener: subject } = opener();
    subject.request(sheet(1, 19980107));
    subject.observe(ready(TODAY, "failed"));
    subject.observe(ready(TODAY));
    subject.request(sheet(1, 19980107));
    subject.observe({ kind: "unavailable", range: null });
    subject.observe(ready(TODAY));
    expect(opened(deps)).toEqual([]);
    expect(deps.showWeekOf).not.toHaveBeenCalled();
  });

  it("does nothing until a workout is requested", () => {
    const { deps, opener: subject } = opener();
    subject.observe(ready(TODAY));
    expect(opened(deps)).toEqual([]);
  });
});

describe("opening a sent custom workout from Chat", () => {
  const sent = {
    eventId: 9_001,
    sport: "cycling",
    facts: { name: "4 × 10 min", date: "1998-01-07" },
    changed: null,
    replaces: null,
  } as unknown as CustomWorkout;
  const request: WorkoutOpenRequest = {
    customName: "4 × 10 min",
    dateKey: 19980107,
    show: "sheet",
  };
  const withCustom = (custom: CustomWorkoutsShown): CalendarViewState => ({
    kind: "ready",
    read,
    range: defaultRange(TODAY, 1),
    refresh: "idle",
    custom,
  });

  it("waits past the last read's list for the new read, then opens the workout once", () => {
    const { deps, opener: subject } = opener();
    subject.request(request);
    subject.observe(withCustom({ kind: "read", workouts: [], readingAgain: true }));
    expect(deps.openCustom).not.toHaveBeenCalled();
    subject.observe(withCustom({ kind: "read", workouts: [sent] }));
    subject.observe(withCustom({ kind: "read", workouts: [sent] }));
    expect(deps.openCustom).toHaveBeenCalledTimes(1);
    expect(deps.openCustom).toHaveBeenCalledWith(9_001);
  });

  it("opens at once a workout the last read already shows", () => {
    const { deps, opener: subject } = opener();
    subject.request(request);
    subject.observe(withCustom({ kind: "read", workouts: [sent], readingAgain: true }));
    expect(deps.openCustom).toHaveBeenCalledWith(9_001);
  });

  it("shows only the week when another sheet's change was still running", () => {
    const { deps, opener: subject } = opener();
    subject.request({ ...request, show: "week" });
    subject.observe(withCustom({ kind: "read", workouts: [sent] }));
    expect(deps.openCustom).not.toHaveBeenCalled();
  });

  it("drops the request when the new read does not have the workout", () => {
    const { deps, opener: subject } = opener();
    subject.request(request);
    subject.observe(withCustom({ kind: "loading" }));
    subject.observe(withCustom({ kind: "read", workouts: [] }));
    subject.observe(withCustom({ kind: "read", workouts: [sent] }));
    expect(deps.openCustom).not.toHaveBeenCalled();
  });
});
