import { renderLocalized as render } from "./language-harness";
import type { CustomWorkout } from "@enduragent/coach-contract";
import { act, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CALENDAR_START, type CalendarViewState } from "../src/calendar/controller";
import type { ActivityReviewActions } from "../src/state/activity-review-slice";
import type { CalendarActions } from "../src/state/calendar-slice";
import type { CoachChatActions } from "../src/state/coach-chat-slice";
import { useEnduragentStore } from "../src/state/store";
import { CalendarView } from "../src/ui/calendar/CalendarView";
import { activity, calendarRead, plan, week, workout } from "./calendar-fixture";

const MONDAY = 19980105;
const TODAY = 19980114;
const CUSTOM_RIDE: CustomWorkout = {
  eventId: 9_001,
  sport: "cycling",
  facts: {
    name: "Easy spin",
    date: "1998-01-21",
    durationSeconds: 3_600,
    trainingLoad: null,
    description: null,
    power: null,
    steps: [],
  },
  changed: null,
  replaces: null,
};

function actions(): CalendarActions {
  return {
    refresh: vi.fn(),
    refreshAfterSync: vi.fn(),
    previous: vi.fn(),
    next: vi.fn(),
    today: vi.fn(),
    showWeekOf: vi.fn(),
    openDetails: vi.fn(),
    openWorkout: vi.fn(),
    openThisWeek: vi.fn(),
  };
}

function weekLabels(): readonly (string | undefined)[] {
  return screen
    .getAllByRole("rowheader")
    .map((label) => label.textContent?.replaceAll("\u00a0", " "));
}

function show(state: CalendarViewState, bound = actions()): CalendarActions {
  act(() => {
    useEnduragentStore.setState({ calendar: state, calendarActions: bound });
  });
  return bound;
}

function runningPlan() {
  const weeks = [
    week(1, MONDAY, { doneS: 5_280, toConfirm: 1, status: { kind: "passed" } }),
    week(2, 19980112),
    week(3, 19980119, { status: { kind: "goes-out", onDateKey: 19980112 } }),
    week(4, 19980126, { status: { kind: "waiting-for-first-approve" } }),
  ];
  const workouts = [
    workout(1, MONDAY, {
      outcome: { kind: "done-as-planned", activityId: "a".repeat(64), actualDurationS: 3_700 },
    }),
    workout(2, 19980107, {
      outcome: { kind: "done-differently", activityId: "b".repeat(64), actualDurationS: 2_520 },
    }),
    workout(3, 19980110, {
      outcome: { kind: "is-this-it", matchId: "m", activityId: "c".repeat(64) },
    }),
    workout(4, 19980112, { outcome: { kind: "missed" } }),
    workout(5, TODAY),
    workout(6, 19980116, {
      copy: {
        kind: "changed-in-intervals",
        change: "edited",
        toDateKey: null,
        name: "Endurance 6",
        durationS: 2_700,
      },
    }),
    workout(7, 19980121, { copy: { kind: "plan-only" } }),
  ];
  return calendarRead(
    TODAY,
    plan(MONDAY, weeks, workouts, { currentWeek: 2, targetDateKey: 19980201 }),
    [activity("c", 19980110, { durationS: 5_400 }), activity("d", 19980106, { name: "Café ride" })],
  );
}

afterEach(() => {
  act(() => {
    useEnduragentStore.setState({
      calendar: CALENDAR_START,
      calendarActions: null,
      coachChatActions: null,
      activeView: "chat",
    });
  });
});

describe("the Calendar page", () => {
  it("shows each Training Week with its totals, status and workout outcomes", () => {
    show({
      kind: "ready",
      read: runningPlan(),
      range: { firstRowStart: MONDAY, rowCount: 4 },
      refresh: "idle",
    });
    render(<CalendarView />);
    expect(screen.getByText("Synthetic base · Training Week 2 of 4")).toBeInTheDocument();
    const [first, second, third, fourth] = screen.getAllByRole("rowheader");
    expect(first).toHaveTextContent("Week 1");
    expect(first).toHaveTextContent("1h 28m of 3h 25m");
    expect(first).toHaveTextContent("1 ride to confirm");
    expect(second).toHaveTextContent("0m of 3h 25m");
    expect(third).toHaveTextContent("3h 25m · Plan only");
    expect(third).toHaveTextContent("Goes out");
    expect(fourth).toHaveTextContent("Waiting for Approve");
    const cell = (dateKey: number) => document.querySelector(`[data-date-key="${dateKey}"]`);
    expect(cell(MONDAY)).toHaveTextContent("1h 2m of 1h 0mDone as planned");
    expect(cell(19980107)).toHaveTextContent("42m of 1h 0mDone differently");
    expect(cell(19980110)).toHaveTextContent("A 1h 30m ride syncedIs this it?");
    expect(cell(19980112)).toHaveTextContent("1h 0m · no ActivityMissed");
    expect(cell(TODAY)).toHaveTextContent("14 · Today");
    expect(cell(19980116)).toHaveTextContent("Changed in intervals.icu");
    expect(cell(19980106)).toHaveTextContent("Café ride1h 5m · 32 kmExtra");
    expect(cell(19980108)).toHaveTextContent("Rest day");
    expect(cell(19980121)?.querySelector('[data-copy="plan-only"]')).not.toBeNull();
    expect(screen.getByText("Race 1 Feb")).toBeInTheDocument();
  });

  it("does not call an open day a rest day when the athlete picks each ride", () => {
    const weeks = [week(1, MONDAY), week(2, 19980112)];
    const picks = Object.assign(
      plan(MONDAY, weeks, [workout(1, 19980117), workout(2, 19980118)], { currentWeek: 2 }),
      { mode: "flexible" as const },
    );
    show({
      kind: "ready",
      read: calendarRead(TODAY, picks),
      range: { firstRowStart: MONDAY, rowCount: 2 },
      refresh: "idle",
    });
    render(<CalendarView />);
    const cell = (dateKey: number) => document.querySelector(`[data-date-key="${dateKey}"]`);
    expect(cell(19980117)).toHaveTextContent("Endurance 1");
    expect(cell(19980118)).toHaveTextContent("Endurance 2");
    expect(screen.queryAllByText("Rest day")).toEqual([]);
    for (const dateKey of [MONDAY, TODAY, 19980116])
      expect(cell(dateKey)).toHaveTextContent("No ride picked");
    expect(screen.getByText("You pick your rides day by day in Chat.")).toBeInTheDocument();
  });

  it("says no planned time and no intervals.icu state for a week with no picked ride", () => {
    const picks = Object.assign(
      plan(
        MONDAY,
        [
          week(1, MONDAY, { plannedS: 0 }),
          week(2, 19980112, { plannedS: 0, status: { kind: "on-intervals" } }),
          week(3, 19980119, { plannedS: 0, status: { kind: "on-intervals" } }),
          week(4, 19980126, { plannedS: 0, status: { kind: "goes-out", onDateKey: 19980119 } }),
        ],
        [],
        { currentWeek: 2 },
      ),
      { mode: "flexible" as const },
    );
    show({
      kind: "ready",
      read: calendarRead(TODAY, picks),
      range: { firstRowStart: MONDAY, rowCount: 4 },
      refresh: "idle",
    });
    render(<CalendarView />);
    const labels = screen.getAllByRole("rowheader").map((label) => label.textContent);
    expect(labels).toEqual([
      "Week 15–11 Jan",
      "Week 212–18 Jan",
      "Week 319–25 Jan",
      "Week 426 Jan–1 Feb",
    ]);
  });

  it("keeps the finished time of a week with no picked ride", () => {
    const race = workout(1, 19980111, {
      name: "Valley Gran Fondo",
      race: "goal",
      outcome: { kind: "race", activityId: "r".repeat(64), actualDurationS: 9_000 },
      doneS: 9_000,
    });
    const picks = Object.assign(
      plan(
        MONDAY,
        [
          week(1, MONDAY, { plannedS: 0, doneS: 9_000, status: { kind: "passed" } }),
          week(2, 19980112, { plannedS: 0 }),
        ],
        [race],
        { currentWeek: 2 },
      ),
      { mode: "flexible" as const },
    );
    show({
      kind: "ready",
      read: calendarRead(TODAY, picks),
      range: { firstRowStart: MONDAY, rowCount: 2 },
      refresh: "idle",
    });
    render(<CalendarView />);
    const labels = weekLabels();
    expect(labels).toEqual(["Week 15–11 Jan2h 30m", "Week 212–18 Jan"]);
  });

  it("keeps the intervals.icu state of a coming week that holds only the race", () => {
    const race = workout(1, 19980125, {
      name: "Valley Gran Fondo",
      race: "goal",
      copy: { kind: "plan-only" },
    });
    const picks = Object.assign(
      plan(
        MONDAY,
        [
          week(1, MONDAY, { plannedS: 0, status: { kind: "passed" } }),
          week(2, 19980112, { plannedS: 0 }),
          week(3, 19980119, { plannedS: 0, status: { kind: "waiting-for-first-approve" } }),
        ],
        [race],
        { currentWeek: 2 },
      ),
      { mode: "flexible" as const },
    );
    show({
      kind: "ready",
      read: calendarRead(TODAY, picks),
      range: { firstRowStart: MONDAY, rowCount: 3 },
      refresh: "idle",
    });
    render(<CalendarView />);
    const labels = screen.getAllByRole("rowheader").map((label) => label.textContent);
    expect(labels).toEqual([
      "Week 15–11 Jan",
      "Week 212–18 Jan",
      "Week 319–25 JanWaiting for Approve",
    ]);
  });

  it("leaves the empty times out of rows that start in the middle of a Training Week", () => {
    const weeks = [
      week(1, MONDAY, { plannedS: 0, doneS: 3_600, status: { kind: "passed" } }),
      week(2, 19980112, { plannedS: 0 }),
      week(3, 19980119, { plannedS: 0 }),
    ];
    show({
      kind: "ready",
      read: calendarRead(TODAY, plan(MONDAY, weeks, [], { currentWeek: 2, mode: "flexible" })),
      range: { firstRowStart: 19980104, rowCount: 3 },
      refresh: "idle",
    });
    render(<CalendarView />);
    const labels = weekLabels();
    expect(labels).toEqual([
      "Week 1starts Mon 5 Jan1h 0m",
      "Week 1 → 2Week 2 starts Mon 12 Jan",
      "Week 2 → 3Week 3 starts Mon 19 Jan",
    ]);
  });

  it("shows custom time before the intervals.icu state of a week that holds only the race", () => {
    const race = workout(1, 19980125, { race: "goal", copy: { kind: "plan-only" } });
    const weeks = [
      week(1, 19980119, { plannedS: 0, status: { kind: "waiting-for-first-approve" } }),
    ];
    show({
      kind: "ready",
      read: calendarRead(TODAY, plan(19980119, weeks, [race], { mode: "flexible" })),
      range: { firstRowStart: 19980119, rowCount: 1 },
      refresh: "idle",
      custom: { kind: "read", workouts: [CUSTOM_RIDE] },
    });
    render(<CalendarView />);
    const labels = weekLabels();
    expect(labels).toEqual(["Week 119–25 JanCustom 1h 0mWaiting for Approve"]);
  });

  it("keeps the texts of a week without a workout when the ride days are fixed", () => {
    show({
      kind: "ready",
      read: calendarRead(TODAY, plan(19980112, [week(1, 19980112, { plannedS: 0 })], [])),
      range: { firstRowStart: 19980112, rowCount: 1 },
      refresh: "idle",
    });
    render(<CalendarView />);
    expect(screen.getByRole("rowheader")).toHaveTextContent("Week 112–18 Jan0m of 0m");
    expect(screen.getAllByText("Rest day")).toHaveLength(7);
    expect(screen.queryByText("You pick your rides day by day in Chat.")).toBeNull();
  });

  it("moves through weeks and jumps to a season week", async () => {
    const user = userEvent.setup();
    const bound = show({
      kind: "ready",
      read: runningPlan(),
      range: { firstRowStart: MONDAY, rowCount: 4 },
      refresh: "idle",
    });
    render(<CalendarView />);
    await user.click(screen.getByRole("button", { name: "Previous week" }));
    await user.click(screen.getByRole("button", { name: "Next week" }));
    await user.click(screen.getByRole("button", { name: "Today" }));
    await user.click(screen.getByRole("button", { name: /^Week 4,/u }));
    expect(bound.previous).toHaveBeenCalledOnce();
    expect(bound.next).toHaveBeenCalledOnce();
    expect(bound.today).toHaveBeenCalledOnce();
    expect(bound.showWeekOf).toHaveBeenCalledWith(19980126);
  });

  it("offers Chat when there is no Plan and lists Activities by date", () => {
    show({
      kind: "ready",
      read: calendarRead(TODAY, null, [activity("a", 19980112)]),
      range: { firstRowStart: MONDAY, rowCount: 4 },
      refresh: "idle",
    });
    render(<CalendarView />);
    expect(screen.getByText("No Plan · your Activities from intervals.icu")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "No Plan yet" })).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "Week" })).toBeInTheDocument();
    const rows = screen.getAllByRole("rowheader");
    expect(rows[1]).toHaveTextContent("12–18 Jan1h 5m so farLoad 60");
    expect(rows[2]).toHaveTextContent("Nothing planned");
  });

  it("starts Plan creation in Chat from Start a Plan in Chat", async () => {
    const user = userEvent.setup();
    const startPlanCreation = vi.fn();
    act(() => {
      useEnduragentStore.setState({
        activeView: "calendar",
        coachChatActions: { startPlanCreation } as Partial<CoachChatActions> as CoachChatActions,
      });
    });
    show({
      kind: "ready",
      read: calendarRead(TODAY, null, []),
      range: { firstRowStart: MONDAY, rowCount: 4 },
      refresh: "idle",
    });
    render(<CalendarView />);
    const start = screen.getByRole("button", { name: "Start a Plan in Chat" });
    expect(start).toBeVisible();

    await user.click(start);

    expect(useEnduragentStore.getState().activeView).toBe("chat");
    expect(startPlanCreation).toHaveBeenCalledOnce();
  });

  it("opens a ride's Activity review from its tile, by click and by keyboard", async () => {
    const user = userEvent.setup();
    const openRide = vi.fn();
    act(() => {
      useEnduragentStore.setState({
        activityReviewActions: { openRide } as unknown as ActivityReviewActions,
      });
    });
    show({
      kind: "ready",
      read: calendarRead(TODAY, null, [
        activity("a", 19980112),
        activity("b", 19980110, { name: "Gravel ride" }),
      ]),
      range: { firstRowStart: MONDAY, rowCount: 4 },
      refresh: "idle",
    });
    render(<CalendarView />);
    const road = screen.getByRole("button", {
      name: "Open Road ride on Mon 12 Jan in Activity review",
    });
    expect(road).toHaveAttribute("data-activity-id", "a".repeat(64));
    expect(road).toHaveClass("cursor-pointer", "focus-visible:outline-brand");
    await user.click(road);
    expect(openRide).toHaveBeenLastCalledWith("a".repeat(64));
    const gravel = screen.getByRole("button", {
      name: "Open Gravel ride on Sat 10 Jan in Activity review",
    });
    gravel.focus();
    await user.keyboard("{Enter}");
    expect(openRide).toHaveBeenLastCalledWith("b".repeat(64));
    act(() => {
      useEnduragentStore.setState({ activityReviewActions: null });
    });
  });

  it("keeps a ride older than Activity review's 120 days as a plain tile", () => {
    show({
      kind: "ready",
      read: calendarRead(TODAY, null, [activity("e", 19970901, { name: "Old ride" })]),
      range: { firstRowStart: 19970825, rowCount: 4 },
      refresh: "idle",
    });
    render(<CalendarView />);
    expect(screen.getByText("Old ride").closest("[data-activity-id]")?.tagName).toBe("DIV");
    expect(screen.queryByRole("button", { name: /Old ride/u })).toBeNull();
  });

  it("keeps the calendar when a refresh fails and offers to try again", async () => {
    const user = userEvent.setup();
    const bound = show({
      kind: "ready",
      read: runningPlan(),
      range: { firstRowStart: MONDAY, rowCount: 4 },
      refresh: "failed",
    });
    render(<CalendarView />);
    const status = screen
      .getAllByRole("status")
      .find((element) => element.textContent?.includes("The calendar could not refresh."));
    if (status === undefined) throw new Error("Expected the refresh notice");
    await user.click(within(status).getByRole("button", { name: "Try again" }));
    expect(bound.refresh).toHaveBeenCalledOnce();
    expect(screen.getAllByRole("rowheader")).toHaveLength(4);
  });

  it("says when the calendar could not load", () => {
    show({ kind: "unavailable", range: null });
    render(<CalendarView />);
    expect(screen.getByRole("alert")).toHaveTextContent("The calendar could not load.");
  });

  it("gives each Training Week its totals and status when rows cross weeks", () => {
    const thursday = 19980108;
    const weeks = [
      week(1, thursday, { status: { kind: "passed" }, doneS: 1_800 }),
      week(2, 19980115, { status: { kind: "waiting-for-first-approve" } }),
      week(3, 19980122, { status: { kind: "goes-out", onDateKey: 19980115 } }),
    ];
    show({
      kind: "ready",
      read: calendarRead(19980116, plan(thursday, weeks, []), []),
      range: { firstRowStart: MONDAY, rowCount: 4 },
      refresh: "idle",
    });
    render(<CalendarView />);
    const [first, second, third, fourth] = screen.getAllByRole("rowheader");
    expect(first).toHaveTextContent("Week 1starts Thu 8 Jan30m of 3h 25m");
    expect(second).toHaveTextContent(
      "Week 1 → 2Week 2 starts Thu 15 Jan0m of 3h 25mWaiting for Approve",
    );
    expect(third).toHaveTextContent(
      "Week 2 → 3Week 3 starts Thu 22 Jan3h 25m · Plan onlyGoes out Thu 15 Jan",
    );
    expect(fourth).toHaveTextContent("Week 3until Wed 28 Jan");
  });

  it("says when intervals.icu is not connected instead of a send day", () => {
    const weeks = [
      week(1, MONDAY, { status: { kind: "due" } }),
      week(2, 19980112, { status: { kind: "goes-out", onDateKey: 19980105 } }),
    ];
    show({
      kind: "ready",
      read: { ...calendarRead(19980107, plan(MONDAY, weeks, [])), calendarConnected: false },
      range: { firstRowStart: MONDAY, rowCount: 2 },
      refresh: "idle",
    });
    render(<CalendarView />);
    const [first, second] = screen.getAllByRole("rowheader");
    expect(first).toHaveTextContent("intervals.icu is not connected");
    expect(second).toHaveTextContent("3h 25m · Plan onlyintervals.icu is not connected");
  });

  it("shows moved, removed, not synced, not sent and intervals.icu changes over Missed", () => {
    const workouts = [
      workout(1, MONDAY, {
        outcome: { kind: "moved", activityId: "a".repeat(64), toDateKey: 19980106 },
      }),
      workout(2, 19980106, { outcome: { kind: "removed-by-you" } }),
      workout(3, 19980107, { outcome: { kind: "not-synced-yet" } }),
      workout(4, 19980108, { copy: { kind: "plan-only" }, lastWrite: "failed" }),
      workout(5, 19980109, {
        outcome: { kind: "missed" },
        copy: {
          kind: "changed-in-intervals",
          change: "deleted",
          toDateKey: null,
          name: null,
          durationS: null,
        },
      }),
      workout(6, 19980110, { outcome: { kind: "missed" }, durationS: null }),
    ];
    show({
      kind: "ready",
      read: calendarRead(19980108, plan(MONDAY, [week(1, MONDAY)], workouts), [
        activity("b", 19980111, { name: null }),
      ]),
      range: { firstRowStart: MONDAY, rowCount: 1 },
      refresh: "idle",
    });
    render(<CalendarView />);
    const cell = (dateKey: number) => document.querySelector(`[data-date-key="${dateKey}"]`);
    expect(cell(MONDAY)).toHaveTextContent("Moved to Tue 6 Jan");
    expect(cell(19980106)).toHaveTextContent("Removed by you");
    expect(cell(19980107)).toHaveTextContent("Not synced yet");
    expect(cell(19980108)).toHaveTextContent("Not sent: intervals.icu did not answer");
    expect(cell(19980109)).toHaveTextContent("Deleted in intervals.icu");
    expect(cell(19980109)).not.toHaveTextContent("Missed");
    expect(cell(19980110)).toHaveTextContent("Endurance 6No ActivityMissed");
    expect(cell(19980111)).toHaveTextContent("Ride");
  });
});

describe("the Calendar for assistive tech", () => {
  const ready = (): CalendarViewState => ({
    kind: "ready",
    read: runningPlan(),
    range: { firstRowStart: MONDAY, rowCount: 4 },
    refresh: "idle",
  });

  it("is a table of rows, and every header and cell sits in a row", () => {
    show(ready());
    render(<CalendarView />);
    const table = screen.getByRole("table");
    const owned = [...table.children].map((child) => child.getAttribute("role"));
    expect(new Set(owned)).toEqual(new Set(["row"]));
    expect(owned).toHaveLength(5);
    const [header, ...weeks] = within(table).getAllByRole("row");
    expect([...(header?.children ?? [])].map((cell) => cell.getAttribute("role"))).toEqual(
      Array(8).fill("columnheader"),
    );
    for (const row of weeks) {
      const roles = [...row.children].map((cell) => cell.getAttribute("role"));
      expect(roles).toEqual(["rowheader", ...Array(7).fill("cell")]);
    }
    expect(header?.className).toBe("contents");
  });

  it("takes focus on its heading when it opens and focus was lost", () => {
    show(ready());
    render(<CalendarView />);
    const heading = screen.getByRole("heading", { level: 1, name: "Calendar" });
    expect(document.activeElement).toBe(heading);
    expect(heading.tabIndex).toBe(-1);
    expect(heading.className).toContain("focus:outline-none");
  });

  it("leaves focus alone when it opens from a control that stays on the screen", () => {
    const nav = document.createElement("button");
    document.body.append(nav);
    nav.focus();
    show(ready());
    render(<CalendarView />);
    expect(document.activeElement).toBe(nav);
    nav.remove();
  });
});
