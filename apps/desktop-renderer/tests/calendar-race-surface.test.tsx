import { renderLocalized as render } from "./language-harness";
import { act, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { PlanCalendarPlan } from "@enduragent/coach-contract";
import { CALENDAR_START } from "../src/calendar/controller";
import { DETAILS_SHEET_CLOSED, type PlanDetails } from "../src/calendar/details-controller";
import { useEnduragentStore } from "../src/state/store";
import { CalendarView } from "../src/ui/calendar/CalendarView";
import { WORKOUT_CARD_CLOSED } from "../src/calendar/workout-card-controller";
import {
  activity,
  calendarRead,
  PLAN_ID,
  plan,
  week,
  workout,
  workoutId,
} from "./calendar-fixture";

const MONDAY = 19980105;
const TODAY = 19980128;
const RACE_DAY = 19980131;
const AFTER_PLAN = 19980705;

const WEEKS = [
  week(1, MONDAY, { status: { kind: "passed" } }),
  week(2, 19980112, { status: { kind: "passed" } }),
  week(3, 19980119, { status: { kind: "passed" } }),
  week(4, 19980126),
];

const DETAILS: PlanDetails = {
  status: "plan-details",
  planId: PLAN_ID,
  version: 1,
  history: [{ kind: "saved", atMs: Date.UTC(1998, 0, 4, 12) }],
  ending: { removes: [], staysToday: [], athleteChanges: [] },
};

function show(planned: PlanCalendarPlan, details = false) {
  act(() => {
    useEnduragentStore.setState({
      calendar: {
        kind: "ready",
        read: calendarRead(TODAY, planned, [activity("r", 19980127, { durationS: 17_520 })]),
        range: { firstRowStart: 19980119, rowCount: 2 },
        refresh: "idle",
      },
      calendarActions: {
        refresh: vi.fn(),
        refreshAfterSync: vi.fn(),
        previous: vi.fn(),
        next: vi.fn(),
        today: vi.fn(),
        showWeekOf: vi.fn(),
        openDetails: vi.fn(),
        openWorkout: vi.fn(),
        openThisWeek: vi.fn(),
      },
      calendarDetails: details
        ? { kind: "open", details: DETAILS, end: null }
        : DETAILS_SHEET_CLOSED,
    });
  });
}

function cell(dateKey: number): Element | null {
  return document.querySelector(`[data-date-key="${dateKey}"]`);
}

afterEach(() => {
  act(() => {
    useEnduragentStore.setState({
      calendar: CALENDAR_START,
      calendarActions: null,
      calendarDetails: DETAILS_SHEET_CLOSED,
      calendarWorkout: WORKOUT_CARD_CLOSED,
    });
  });
});

describe("the Calendar on race day", () => {
  it("names the race and its role on an event's card, not the placeholder length", () => {
    show(
      plan(
        MONDAY,
        WEEKS,
        [
          workout(1, 19980124, { name: "Spring classic", durationS: 2_700, race: "important" }),
          workout(2, 19980125, {
            name: "Club crit",
            durationS: 2_700,
            race: "training",
            outcome: { kind: "missed" },
          }),
          workout(3, RACE_DAY, { name: "Local cycling event", race: "goal" }),
          workout(4, 19980129, { name: "Openers" }),
        ],
        { targetDateKey: RACE_DAY },
      ),
    );
    render(<CalendarView />);
    expect(cell(RACE_DAY)).toHaveTextContent("Local cycling eventRace · your Plan’s goal");
    expect(cell(RACE_DAY)).not.toHaveTextContent("1h 0m");
    expect(cell(19980124)).toHaveTextContent("Spring classicRace · Important");
    expect(cell(19980125)).toHaveTextContent("Club critRace · Training · no ActivityMissed");
    expect(cell(19980129)).toHaveTextContent("Openers1h 0m");
  });

  it("says Race day on the race's Workout sheet, not the placeholder length", () => {
    show(
      plan(
        MONDAY,
        WEEKS,
        [
          workout(3, RACE_DAY, { name: "Local cycling event", race: "goal" }),
          workout(4, 19980129, { name: "Openers" }),
        ],
        { targetDateKey: RACE_DAY },
      ),
    );
    const view = render(<CalendarView />);
    act(() => {
      useEnduragentStore.setState({
        calendarWorkout: { kind: "open", planId: PLAN_ID, workoutId: workoutId(3) },
      });
    });
    view.rerender(<CalendarView />);
    const sheet = screen.getByRole("dialog", { name: "Local cycling event" });
    expect(sheet).toHaveTextContent("Race day");
    expect(sheet).not.toHaveTextContent("1h 0m");
    act(() => {
      useEnduragentStore.setState({
        calendarWorkout: { kind: "open", planId: PLAN_ID, workoutId: workoutId(4) },
      });
    });
    view.rerender(<CalendarView />);
    expect(screen.getByRole("dialog", { name: "Openers" })).toHaveTextContent("1h 0m");
  });

  it("asks Is this it? when a ride synced, and reads Race with the ride's length once confirmed", () => {
    const ride = "r".repeat(64);
    show(
      plan(
        MONDAY,
        WEEKS,
        [
          workout(1, 19980127, {
            name: "Spring classic",
            race: "important",
            outcome: { kind: "is-this-it", matchId: "m", activityId: ride },
          }),
          workout(2, RACE_DAY, {
            name: "Local cycling event",
            race: "goal",
            outcome: { kind: "race", activityId: "s".repeat(64), actualDurationS: 17_520 },
            doneS: 17_520,
          }),
        ],
        { targetDateKey: RACE_DAY },
      ),
    );
    render(<CalendarView />);
    expect(cell(19980127)).toHaveTextContent("Spring classicA 4h 52m ride syncedIs this it?");
    expect(cell(RACE_DAY)).toHaveTextContent("Local cycling eventRace · 4h 52m");
    expect(cell(RACE_DAY)).not.toHaveTextContent("Done differently");
    expect(cell(RACE_DAY)?.querySelector('[data-outcome="race"]')).not.toBeNull();
  });

  it("shows Race {date} at the Event's date for an Event goal, and Ends {date} at a fitness Plan's last day", () => {
    show(plan(MONDAY, WEEKS, [], { targetDateKey: RACE_DAY }));
    const view = render(<CalendarView />);
    expect(document.querySelector("[data-season-strip]")).toHaveTextContent("Race 31 Jan");
    expect(screen.queryByText(/^Ends /u)).toBeNull();

    show(plan(MONDAY, WEEKS, [], { targetDateKey: null }));
    view.rerender(<CalendarView />);
    expect(document.querySelector("[data-season-strip]")).toHaveTextContent("Ends 1 Feb");
    expect(screen.queryByText(/^Race /u)).toBeNull();
  });

  it("gives Plan details the same labels", () => {
    show(plan(MONDAY, WEEKS, [], { targetDateKey: RACE_DAY }), true);
    const view = render(<CalendarView />);
    const sheet = () => screen.getByRole("complementary", { name: "Plan details" });
    expect(sheet()).toHaveTextContent("RaceSat 31 Jan");
    expect(sheet()).not.toHaveTextContent("Ends");

    show(plan(MONDAY, WEEKS, [], { targetDateKey: null }), true);
    view.rerender(<CalendarView />);
    expect(sheet()).toHaveTextContent("EndsSun 1 Feb");
    expect(sheet()).not.toHaveTextContent("RaceSun 1 Feb");
  });

  it("names a Base Plan's race in Plan details, and ends its Season strip on its last day, when the race falls after the Plan", () => {
    show(plan(MONDAY, WEEKS, [], { targetDateKey: AFTER_PLAN }), true);
    render(<CalendarView />);
    const sheet = screen.getByRole("complementary", { name: "Plan details" });
    expect(sheet).toHaveTextContent("RaceSun 5 Jul");
    expect(sheet).not.toHaveTextContent("Ends");
    const strip = document.querySelector("[data-season-strip]");
    expect(strip).toHaveTextContent("Ends 1 Feb");
    expect(strip).not.toHaveTextContent("Race");
  });

  it("counts a race as done in Plan details and on the Season strip", () => {
    show(
      plan(
        MONDAY,
        WEEKS,
        [
          workout(1, RACE_DAY, {
            name: "Local cycling event",
            race: "goal",
            outcome: { kind: "race", activityId: "s".repeat(64), actualDurationS: 17_520 },
            doneS: 17_520,
          }),
        ],
        { targetDateKey: RACE_DAY },
      ),
      true,
    );
    render(<CalendarView />);
    expect(screen.getByRole("complementary", { name: "Plan details" })).toHaveTextContent(
      "1 of 1 workout done or done differently, 0 missed, 0 to confirm.",
    );
    expect(document.querySelector("[data-season-strip] i.bg-brand")).not.toBeNull();
  });
});
