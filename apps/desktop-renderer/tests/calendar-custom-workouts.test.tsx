import type { CoachClient } from "@enduragent/coach-client";
import type {
  CustomWorkout,
  CustomWorkoutsParams,
  CustomWorkoutsResult,
  WorkoutFacts,
} from "@enduragent/coach-contract";
import { act, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  CALENDAR_START,
  createCalendarController,
  type CalendarViewState,
} from "../src/calendar/controller";
import { CUSTOM_SHEET_CLOSED } from "../src/calendar/custom-workout-controller";
import { startCalendar } from "../src/calendar/wiring";
import type { PlanLibraryActions } from "../src/state/plan-slice";
import { useEnduragentStore } from "../src/state/store";
import { CalendarView } from "../src/ui/calendar/CalendarView";
import { calendarRead, plan, week, workout, workoutId } from "./calendar-fixture";
import { renderLocalized as render } from "./language-harness";

const MONDAY = 19980112;
const EVENT = 9_001;
const REPLACING = 9_002;

const fiftyMinutes: WorkoutFacts = {
  name: "2 × 10 min at 120 W",
  date: "1998-01-14",
  durationSeconds: 3_000,
  trainingLoad: 41,
  description: null,
  power: { unit: "watts", low: 90, high: 120 },
  steps: [
    {
      kind: "step",
      intent: "warmup",
      label: null,
      seconds: 600,
      target: { kind: "ramp", unit: "watts", from: 90, to: 100 },
      cadenceRpm: null,
    },
    {
      kind: "repeat",
      times: 2,
      steps: [
        {
          kind: "step",
          intent: "work",
          label: "Hard",
          seconds: 600,
          target: { kind: "steady", unit: "watts", low: 120, high: 120 },
          cadenceRpm: null,
        },
        {
          kind: "step",
          intent: "recovery",
          label: "Easy",
          seconds: 600,
          target: { kind: "steady", unit: "watts", low: 100, high: 100 },
          cadenceRpm: null,
        },
      ],
    },
  ],
};

function custom(extra: Partial<CustomWorkout> = {}): CustomWorkout {
  return {
    eventId: EVENT,
    sport: "cycling",
    facts: fiftyMinutes,
    changed: null,
    replaces: null,
    ...extra,
  };
}

const groupRide = custom({
  eventId: REPLACING,
  facts: { ...fiftyMinutes, name: "Group ride sim", date: "1998-01-17", durationSeconds: 7_200 },
  replaces: { planWorkoutId: workoutId(2), name: "Long ride" },
});

const changedToForty = custom({
  facts: { ...fiftyMinutes, durationSeconds: 2_400 },
  changed: { yours: fiftyMinutes, seen: "40/50" },
});

const applied = (action: "keep" | "restore", { changed, ...shown }: CustomWorkout) => {
  const facts = action === "restore" && changed !== null ? changed.yours : shown.facts;
  const status = action === "keep" ? "kept" : "restored";
  return { status, workout: { ...shown, facts, changed: null } } as const;
};

const state = () => useEnduragentStore.getState();
const settled = () => act(() => new Promise((resolve) => setTimeout(resolve, 0)));

function connected(
  workouts: () => readonly CustomWorkout[],
  withPlan = true,
  readCustom?: (request: CustomWorkoutsParams) => Promise<CustomWorkoutsResult>,
) {
  const read = calendarRead(
    19980114,
    !withPlan
      ? null
      : plan(
          MONDAY,
          [week(1, MONDAY), week(2, 19980119)],
          [
            workout(1, 19980114, { name: "Controlled effort", durationS: 5_400 }),
            workout(2, 19980117, { name: "Long ride", durationS: 6_600 }),
          ],
          { currentWeek: 1 },
        ),
  );
  const asked: CustomWorkoutsParams[] = [];
  const removed = new Set<number>();
  const shown = () => workouts().filter(({ eventId }) => !removed.has(eventId));
  const answers = new Map<string, CustomWorkoutsResult | Promise<CustomWorkoutsResult>>();
  const call = vi.fn(async (method: string, params: Record<string, unknown>) => {
    if (method === "custom_workouts") {
      const request = params as CustomWorkoutsParams;
      asked.push(request);
      if (request.action === "read")
        return readCustom === undefined
          ? { status: "read", workouts: shown() }
          : readCustom(request);
      const answer = answers.get(request.action);
      if (answer !== undefined) return await answer;
      const found = shown().find(({ eventId }) => eventId === request.eventId);
      if (found === undefined) return { status: "refused", reason: "gone" };
      if (request.action === "open") return { status: "opened", workout: found };
      if (request.action !== "remove") return applied(request.action, found);
      removed.add(request.eventId);
      return { status: "removed" };
    }
    if (params.action === "read") return read;
    return { status: "refused", reason: "no-active-plan" };
  });
  const client: CoachClient = {
    handshake: {} as CoachClient["handshake"],
    call: call as never,
    close: vi.fn(async () => undefined),
  };
  useEnduragentStore.setState({
    planLibraryActions: {
      changeInChat: vi.fn(),
    } as Partial<PlanLibraryActions> as PlanLibraryActions,
  });
  const dispose = startCalendar(useEnduragentStore, {
    getClient: async () => client,
    reconnect: async () => client,
    onConnectionOpen: () => () => undefined,
    close: async () => undefined,
  });
  const actions = (action: CustomWorkoutsParams["action"]) =>
    asked.filter((request) => request.action === action);
  return { dispose, actions, answers };
}

async function openCalendar(): Promise<void> {
  act(() => state().setActiveView("calendar"));
  await settled();
  act(() => state().calendarActions?.showWeekOf(MONDAY));
  await settled();
}

afterEach(() => {
  act(() => {
    useEnduragentStore.setState({
      calendar: CALENDAR_START,
      activeView: "chat",
      planLibraryActions: null,
      composerPrefill: null,
      calendarCustomWorkout: CUSTOM_SHEET_CLOSED,
    });
  });
});

describe("custom workouts in Calendar", () => {
  it("FR-039: Plan time and Custom time are separate, and a custom workout has a Custom badge", async () => {
    const test = connected(() => [custom(), groupRide]);
    render(<CalendarView />);
    await openCalendar();
    const [, first] = screen.getAllByRole("rowheader");
    expect(first).toHaveTextContent("Week 1");
    expect(first).toHaveTextContent("of 3h 25m");
    expect(first).toHaveTextContent("Custom 2h 50m");
    const day = document.querySelector('[data-date-key="19980114"]') as HTMLElement;
    const tile = day.querySelector(`[data-custom-event-id="${EVENT}"]`) as HTMLElement;
    expect(tile).toHaveTextContent("Custom2 × 10 min at 120 W50m");
    expect(day.querySelector(`[data-workout-id="${workoutId(1)}"]`)).toHaveTextContent(
      "Controlled effort1h 30m",
    );
    const replaced = document.querySelector(`[data-workout-id="${workoutId(2)}"]`);
    expect(replaced).toHaveAttribute("data-replaced-by", "Group ride sim");
    expect(replaced).toHaveTextContent("Long rideReplaced by Group ride sim");
    test.dispose();
  });

  it("US10.1: custom workouts show with no Plan, with their own week total", async () => {
    const test = connected(() => [custom()], false);
    render(<CalendarView />);
    await openCalendar();
    expect(screen.getAllByRole("rowheader")[1]).toHaveTextContent("Custom 50m");
    expect(document.querySelector(`[data-custom-event-id="${EVENT}"]`)).not.toBeNull();
    test.dispose();
  });

  it("FR-041: the details show steps, state, Ask the coach and Remove, and Remove asks first", async () => {
    const user = userEvent.setup();
    const test = connected(() => [custom()]);
    render(<CalendarView />);
    await openCalendar();
    await user.click(document.querySelector(`[data-custom-event-id="${EVENT}"]`) as HTMLElement);
    await settled();
    const sheet = screen.getByRole("dialog", { name: "2 × 10 min at 120 W" });
    expect(sheet).toHaveTextContent("Wed 14 Jan · Today · Custom workout");
    expect(sheet).toHaveTextContent("50m90–120 WMade in CoachOn intervals.icu");
    const steps = within(sheet).getByRole("list", { name: "Steps" });
    expect(steps).toHaveTextContent("Warm-up");
    expect(steps).toHaveTextContent("Repeat 2 times");
    expect(within(sheet).getByRole("img", { name: /50m/u })).toBeInTheDocument();
    expect(test.actions("open")).toEqual([{ action: "open", eventId: EVENT }]);
    await user.click(within(sheet).getByRole("button", { name: "Remove…" }));
    expect(sheet).toHaveTextContent(
      "Remove this workout from intervals.icu? Your Plan is not affected.",
    );
    expect(test.actions("remove")).toEqual([]);
    await user.click(within(sheet).getByRole("button", { name: "Remove" }));
    await settled();
    expect(test.actions("remove")).toEqual([{ action: "remove", eventId: EVENT }]);
    expect(screen.queryByRole("dialog")).toBeNull();
    test.dispose();
  });

  it("FR-041: a failed Remove says so and keeps the question open", async () => {
    const user = userEvent.setup();
    const test = connected(() => [custom()]);
    test.answers.set("remove", { status: "refused", reason: "unreachable" });
    render(<CalendarView />);
    await openCalendar();
    await user.click(document.querySelector(`[data-custom-event-id="${EVENT}"]`) as HTMLElement);
    const sheet = screen.getByRole("dialog");
    await user.click(within(sheet).getByRole("button", { name: "Remove…" }));
    await user.click(within(sheet).getByRole("button", { name: "Remove" }));
    await settled();
    expect(sheet).toHaveTextContent("Couldn’t remove it from intervals.icu. Try again.");
    expect(within(sheet).getByRole("button", { name: "Remove" })).toBeEnabled();
    test.dispose();
  });

  it("FR-042: a workout changed in intervals.icu can be kept, and Restore offers your version", async () => {
    const user = userEvent.setup();
    let shown = changedToForty;
    const test = connected(() => [shown]);
    render(<CalendarView />);
    await openCalendar();
    await user.click(document.querySelector(`[data-custom-event-id="${EVENT}"]`) as HTMLElement);
    const sheet = screen.getByRole("dialog");
    expect(sheet).toHaveTextContent("Changed in intervals.icu. It’s now 40m.");
    expect(within(sheet).getByRole("button", { name: "Restore 50m" })).toBeEnabled();
    shown = { ...changedToForty, changed: null };
    await user.click(within(sheet).getByRole("button", { name: "Keep 40m" }));
    await settled();
    expect(test.actions("keep")).toEqual([{ action: "keep", eventId: EVENT, seen: "40/50" }]);
    expect(sheet).toHaveTextContent("Kept your 40m version from intervals.icu.");
    expect(within(sheet).queryByRole("button", { name: "Restore 50m" })).toBeNull();
    test.dispose();
  });

  it("FR-041: Ask the coach puts a question about this workout in the Chat text box", async () => {
    const user = userEvent.setup();
    const test = connected(() => [custom()]);
    render(<CalendarView />);
    await openCalendar();
    await user.click(document.querySelector(`[data-custom-event-id="${EVENT}"]`) as HTMLElement);
    await user.click(screen.getByRole("button", { name: "Ask the coach" }));
    expect(state().activeView).toBe("chat");
    expect(state().composerPrefill?.text).toContain("“2 × 10 min at 120 W”");
    test.dispose();
  });
});

describe("FR-045: long names", () => {
  const LONG_NAME = "Overunderoverunderoverunderoverunder threshold builder";

  it("lets every line of a Plan tile and a custom tile wrap inside the tile", async () => {
    const test = connected(() => [
      custom(),
      { ...groupRide, facts: { ...groupRide.facts, name: LONG_NAME } },
    ]);
    render(<CalendarView />);
    await openCalendar();
    const tiles = [...document.querySelectorAll("[data-custom-event-id], [data-workout-id]")];
    expect(tiles.some((tile) => tile.textContent?.includes(`Replaced by ${LONG_NAME}`))).toBe(true);
    const lines = tiles.flatMap((tile) =>
      [...tile.querySelectorAll("span")].filter(
        (line) =>
          !line.classList.contains("rounded-chip") &&
          [...line.childNodes].some((node) => node.nodeType === 3 && node.textContent?.trim()),
      ),
    );
    expect(lines.length).toBeGreaterThan(0);
    const unwrapped = lines
      .filter(
        (line) => !line.classList.contains("min-w-0") || !line.classList.contains("wrap-anywhere"),
      )
      .map((line) => line.textContent);
    expect(unwrapped).toEqual([]);
    test.dispose();
  });
});

describe("a slow custom workout read", () => {
  it("shows the Plan at once, then the custom workouts, and keeps them through a refresh", async () => {
    const pending: ((result: CustomWorkoutsResult) => void)[] = [];
    const states: CalendarViewState[] = [];
    const controller = createCalendarController({
      read: async () => calendarRead(19980114, null),
      readCustom: () => new Promise((resolve) => pending.push(resolve)),
      firstDayOfWeek: () => 1,
      localTodayDateKey: () => 19980114,
      publish: (next) => states.push(next),
    });
    void controller.open();
    await vi.waitFor(() =>
      expect(states.at(-1)).toMatchObject({
        kind: "ready",
        refresh: "idle",
        custom: { kind: "loading" },
      }),
    );
    pending[0]?.({ status: "read", workouts: [custom()] });
    await vi.waitFor(() =>
      expect(states.at(-1)).toMatchObject({
        custom: { kind: "read", workouts: [{ eventId: EVENT }] },
      }),
    );
    void controller.refresh();
    await vi.waitFor(() => expect(pending).toHaveLength(2));
    await vi.waitFor(() => expect(states.at(-1)).toMatchObject({ refresh: "idle" }));
    expect(states.at(-1)).toMatchObject({
      custom: { kind: "read", workouts: [{ eventId: EVENT }], readingAgain: true },
    });
    pending[1]?.({ status: "read", workouts: [] });
    await vi.waitFor(() => expect(states.at(-1)).toMatchObject({ custom: { workouts: [] } }));
    expect(states.at(-1)).toMatchObject({ custom: { kind: "read" } });
    expect(states.at(-1)).not.toHaveProperty("custom.readingAgain");
  });

  it("keeps the open sheet while the workouts are read again", async () => {
    const user = userEvent.setup();
    let answer = true;
    const test = connected(
      () => [custom()],
      true,
      () =>
        answer
          ? Promise.resolve({ status: "read", workouts: [custom()] })
          : new Promise<CustomWorkoutsResult>(() => undefined),
    );
    render(<CalendarView />);
    await openCalendar();
    await user.click(document.querySelector(`[data-custom-event-id="${EVENT}"]`) as HTMLElement);
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    answer = false;
    act(() => state().calendarActions?.refresh());
    await settled();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    test.dispose();
  });
});

describe("FR-044: Open Calendar on the Sent line", () => {
  it("opens the sent workout's sheet when an earlier Calendar visit already read the week", async () => {
    vi.useFakeTimers({ now: new Date("1998-01-14T12:00:00"), toFake: ["Date"] });
    try {
      let sent = false;
      const test = connected(() => (sent ? [custom()] : []));
      render(<CalendarView />);
      act(() => state().setActiveView("calendar"));
      await settled();
      expect(document.querySelector(`[data-custom-event-id="${EVENT}"]`)).toBeNull();
      act(() => state().setActiveView("chat"));
      sent = true;
      act(() =>
        state().calendarCustomWorkoutActions?.showInCalendar(fiftyMinutes.date, fiftyMinutes.name),
      );
      await settled();
      await settled();
      const sheet = screen.getByRole("dialog", { name: fiftyMinutes.name });
      expect(document.activeElement).toBe(within(sheet).getByRole("heading", { level: 2 }));
      test.dispose();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("FR-044: Open Calendar on the Sent line while a Remove runs", () => {
  it("keeps the Removing sheet and its failure, and shows only the week", async () => {
    vi.useFakeTimers({ now: new Date("1998-01-14T12:00:00"), toFake: ["Date"] });
    try {
      const user = userEvent.setup();
      const test = connected(() => [custom(), groupRide]);
      let fail: (result: CustomWorkoutsResult) => void = () => undefined;
      test.answers.set("remove", new Promise((resolve) => (fail = resolve)));
      render(<CalendarView />);
      await openCalendar();
      await user.click(document.querySelector(`[data-custom-event-id="${EVENT}"]`) as HTMLElement);
      const sheet = screen.getByRole("dialog");
      await user.click(within(sheet).getByRole("button", { name: "Remove…" }));
      await user.click(within(sheet).getByRole("button", { name: "Remove" }));
      await settled();

      act(() => state().setActiveView("chat"));
      act(() =>
        state().calendarCustomWorkoutActions?.showInCalendar(
          groupRide.facts.date,
          groupRide.facts.name,
        ),
      );
      await settled();
      await settled();
      const shown = state().calendarCustomWorkout;
      expect(shown).toMatchObject({ kind: "open", eventId: EVENT, remove: { kind: "removing" } });
      expect(
        test.actions("open").map((request) => "eventId" in request && request.eventId),
      ).toEqual([EVENT]);

      act(() => fail({ status: "refused", reason: "unreachable" }));
      await settled();
      expect(screen.getByRole("dialog")).toHaveTextContent(
        "Couldn’t remove it from intervals.icu. Try again.",
      );
      test.dispose();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("FR-041 FR-042: a sheet action whose result lands after the Calendar moves", () => {
  const FAR = 9_003;
  const farRide = custom({
    eventId: FAR,
    facts: { ...fiftyMinutes, name: "Far tempo", date: "1998-02-18" },
  });
  const FAILED = {
    remove: "Couldn’t remove it from intervals.icu. Try again.",
    restore: "Couldn’t reach intervals.icu, so nothing changed.",
    keep: "Couldn’t keep this version, so nothing changed.",
  } as const;
  const failure = FAILED.remove;
  const tile = (eventId: number) => document.querySelector(`[data-custom-event-id="${eventId}"]`);
  const sheetOf = () => screen.getByRole("dialog", { name: fiftyMinutes.name });

  async function started(action: keyof typeof FAILED = "remove") {
    const user = userEvent.setup();
    const first = action === "remove" ? custom() : changedToForty;
    const test = connected(
      () => [first, farRide],
      true,
      async (read) => {
        const inRange = ({ facts }: CustomWorkout) =>
          read.action === "read" && facts.date >= read.oldest && facts.date <= read.newest;
        return { status: "read", workouts: [first, farRide].filter(inRange) };
      },
    );
    let answer: (result: CustomWorkoutsResult) => void = () => undefined;
    test.answers.set(action, new Promise((resolve) => (answer = resolve)));
    const fail = () => answer({ status: "refused", reason: "unreachable" });
    const succeed = () =>
      answer(action === "remove" ? { status: "removed" } : applied(action, first));
    const view = render(<CalendarView />);
    await openCalendar();
    await user.click(tile(EVENT) as HTMLElement);
    const sheet = screen.getByRole("dialog");
    if (action === "remove") {
      await user.click(within(sheet).getByRole("button", { name: "Remove…" }));
      await user.click(within(sheet).getByRole("button", { name: "Remove" }));
    } else {
      await user.click(
        within(sheet).getByRole("button", { name: action === "keep" ? "Keep 40m" : "Restore 50m" }),
      );
    }
    await settled();
    return { user, test, view, fail: () => act(() => fail()), succeed: () => act(() => succeed()) };
  }
  const removing = () => started("remove");

  async function nextUntilFar(user: ReturnType<typeof userEvent.setup>) {
    for (let page = 0; page < 6 && tile(FAR) === null; page += 1) {
      await user.click(screen.getByRole("button", { name: "Next week" }));
      await settled();
    }
    expect(tile(EVENT)).toBeNull();
    expect(tile(FAR)).not.toBeNull();
  }

  async function openFarFromChat(view: { unmount(): void }) {
    act(() => state().setActiveView("chat"));
    view.unmount();
    act(() =>
      state().calendarCustomWorkoutActions?.showInCalendar(farRide.facts.date, farRide.facts.name),
    );
    render(<CalendarView />);
    await settled();
    await settled();
    await settled();
  }

  it("Open Calendar for a workout on another week keeps the Removing sheet and shows the failure", async () => {
    const { test, view, fail } = await removing();
    await openFarFromChat(view);
    expect(tile(FAR)).not.toBeNull();
    expect(tile(EVENT)).toBeNull();
    expect(within(sheetOf()).getByRole("button", { name: /Removing/u })).toBeDisabled();
    fail();
    await settled();
    expect(sheetOf()).toHaveTextContent(failure);
    expect(document.activeElement).not.toBe(document.body);
    test.dispose();
  });

  it("Next week during the Remove keeps the sheet, shows the failure, and the athlete can open another workout", async () => {
    const { user, test, fail } = await removing();
    await nextUntilFar(user);
    fail();
    await settled();
    expect(sheetOf()).toHaveTextContent(failure);
    await user.click(tile(FAR) as HTMLElement);
    await settled();
    expect(screen.getByRole("dialog", { name: farRide.facts.name })).toBeInTheDocument();
    test.dispose();
  });

  it("a failure that lands while the athlete is in Chat survives Open Calendar for another workout", async () => {
    const { test, view, fail } = await removing();
    act(() => state().setActiveView("chat"));
    fail();
    await settled();
    await openFarFromChat(view);
    expect(tile(FAR)).not.toBeNull();
    expect(sheetOf()).toHaveTextContent(failure);
    test.dispose();
  });

  it("Next week during a Restore keeps the sheet and shows the failure", async () => {
    const { user, test, fail } = await started("restore");
    await nextUntilFar(user);
    expect(within(sheetOf()).getByRole("button", { name: /Restoring/u })).toBeDisabled();
    fail();
    await settled();
    expect(sheetOf()).toHaveTextContent(FAILED.restore);
    test.dispose();
  });

  it("Open Calendar for a workout on another week keeps a running Keep and shows the failure", async () => {
    const { test, view, fail } = await started("keep");
    await openFarFromChat(view);
    expect(tile(FAR)).not.toBeNull();
    expect(within(sheetOf()).getByRole("button", { name: /Keeping/u })).toBeDisabled();
    fail();
    await settled();
    expect(sheetOf()).toHaveTextContent(FAILED.keep);
    test.dispose();
  });

  it("a Restore that succeeds after Next week says so, with the restored time", async () => {
    const { user, test, succeed } = await started("restore");
    await nextUntilFar(user);
    succeed();
    await settled();
    expect(sheetOf()).toHaveTextContent("Restored to 50m on intervals.icu.");
    expect(sheetOf()).not.toHaveTextContent("Changed in intervals.icu");
    test.dispose();
  });

  it("a Keep that succeeds after Open Calendar for another week says so", async () => {
    const { test, view, succeed } = await started("keep");
    await openFarFromChat(view);
    succeed();
    await settled();
    expect(sheetOf()).toHaveTextContent("Kept your 40m version from intervals.icu.");
    test.dispose();
  });

  it("off-week, the date in the caption goes back to the workout's week and focuses the heading", async () => {
    const { user, test, fail } = await removing();
    expect(
      within(sheetOf()).queryByRole("button", { name: "Show the week of Wed 14 Jan" }),
    ).toBeNull();
    await nextUntilFar(user);
    fail();
    await settled();
    const go = within(sheetOf()).getByRole("button", { name: "Show the week of Wed 14 Jan" });
    expect(go).toHaveTextContent("Wed 14 Jan");
    await user.click(go);
    await settled();
    expect(tile(EVENT)).not.toBeNull();
    expect(
      within(sheetOf()).queryByRole("button", { name: "Show the week of Wed 14 Jan" }),
    ).toBeNull();
    expect(sheetOf()).toHaveTextContent("Wed 14 Jan · Today · Custom workout");
    expect(document.activeElement).toBe(within(sheetOf()).getByRole("heading", { level: 2 }));
    expect(sheetOf()).toHaveTextContent(failure);
    test.dispose();
  });

  it("a failure that lands while focus is on Next week leaves focus there", async () => {
    const { user, test, fail } = await removing();
    await nextUntilFar(user);
    const next = screen.getByRole("button", { name: "Next week" });
    expect(document.activeElement).toBe(next);
    fail();
    await settled();
    expect(sheetOf()).toHaveTextContent(failure);
    expect(document.activeElement).toBe(next);
    test.dispose();
  });

  it("a failure that lands while focus is in the sheet moves focus to the failure line, not the Remove button", async () => {
    const { test, fail } = await removing();
    fail();
    await settled();
    expect(document.activeElement).toBe(within(sheetOf()).getByRole("alert"));
    expect(document.activeElement).toHaveTextContent(failure);
    test.dispose();
  });

  it("a Restore failure moves focus to its failure line, and Close is off while it runs", async () => {
    const { test, fail } = await started("restore");
    expect(within(sheetOf()).getByRole("button", { name: "Close" })).toBeDisabled();
    fail();
    await settled();
    expect(within(sheetOf()).getByRole("button", { name: "Close" })).toBeEnabled();
    expect(document.activeElement).toBe(within(sheetOf()).getByRole("alert"));
    expect(document.activeElement).toHaveTextContent(FAILED.restore);
    test.dispose();
  });

  it("Close is off while a Remove runs", async () => {
    const { test, fail } = await removing();
    expect(within(sheetOf()).getByRole("button", { name: "Close" })).toBeDisabled();
    fail();
    await settled();
    expect(within(sheetOf()).getByRole("button", { name: "Close" })).toBeEnabled();
    test.dispose();
  });

  it("Open Calendar for another workout while a Remove runs marks that tile until the athlete pages", async () => {
    const { user, test, view, fail } = await removing();
    await openFarFromChat(view);
    const marked = () => tile(FAR)?.hasAttribute("data-highlighted") ?? false;
    expect(marked()).toBe(true);
    expect(tile(FAR)).toHaveClass("border-brand");
    expect(sheetOf()).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Previous week" }));
    await settled();
    await user.click(screen.getByRole("button", { name: "Next week" }));
    await settled();
    expect(tile(FAR)).not.toBeNull();
    expect(marked()).toBe(false);
    fail();
    await settled();
    test.dispose();
  });

  it("the marked tile loses its mark when its sheet opens", async () => {
    const { user, test, view, fail } = await removing();
    await openFarFromChat(view);
    fail();
    await settled();
    expect(tile(FAR)).toHaveAttribute("data-highlighted");
    await user.click(tile(FAR) as HTMLElement);
    await settled();
    expect(screen.getByRole("dialog", { name: farRide.facts.name })).toBeInTheDocument();
    expect(tile(FAR)).not.toHaveAttribute("data-highlighted");
    test.dispose();
  });

  it("Close, Escape, Ask the coach and another workout wait while a Restore runs", async () => {
    const { user, test, fail } = await started("restore");
    await user.click(within(sheetOf()).getByRole("button", { name: "Close" }));
    await user.keyboard("{Escape}");
    await user.click(within(sheetOf()).getByRole("button", { name: "Ask the coach" }));
    await user.click(document.querySelector(`[data-workout-id="${workoutId(1)}"]`) as HTMLElement);
    expect(state().activeView).toBe("calendar");
    expect(state().calendarWorkout.kind).toBe("closed");
    fail();
    await settled();
    expect(sheetOf()).toHaveTextContent(FAILED.restore);
    test.dispose();
  });
});

describe("FR-044: a Chat send that lands while Calendar is shown", () => {
  const chatWith = (kind: "sending" | null) =>
    ({
      ...state().coachChat,
      state: { workout: kind === null ? null : { state: { kind, done: 0 } } },
    }) as never;

  it("reads the Calendar again so the sent workout and its mark show", async () => {
    const test = connected(() => [custom()]);
    act(() => state().showCoachChat(chatWith("sending")));
    render(<CalendarView />);
    await openCalendar();
    const before = test.actions("read").length;
    act(() => state().showCoachChat(chatWith(null)));
    await settled();
    expect(test.actions("read").length).toBe(before + 1);
    act(() => state().setActiveView("chat"));
    act(() => state().showCoachChat(chatWith("sending")));
    act(() => state().showCoachChat(chatWith(null)));
    await settled();
    expect(test.actions("read").length).toBe(before + 1);
    act(() => state().showCoachChat({ state: null }));
    test.dispose();
  });
});

describe("keyboard focus in the custom workout sheet", () => {
  const focused = () => document.activeElement;

  it("never drops to the page through Remove…, Cancel, Keep and a confirmed Remove", async () => {
    const user = userEvent.setup();
    let shown = changedToForty;
    const test = connected(() => [shown]);
    render(<CalendarView />);
    await openCalendar();
    await user.click(document.querySelector(`[data-custom-event-id="${EVENT}"]`) as HTMLElement);
    const sheet = screen.getByRole("dialog");
    await user.click(within(sheet).getByRole("button", { name: "Remove…" }));
    expect(focused()).not.toBe(document.body);
    expect(sheet.contains(focused())).toBe(true);
    await user.click(within(sheet).getByRole("button", { name: "Cancel" }));
    expect(focused()).toBe(within(sheet).getByRole("button", { name: "Remove…" }));
    shown = { ...changedToForty, changed: null };
    await user.click(within(sheet).getByRole("button", { name: "Keep 40m" }));
    await settled();
    expect(focused()).not.toBe(document.body);
    expect(sheet.contains(focused())).toBe(true);
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();
    await user.click(document.querySelector(`[data-custom-event-id="${EVENT}"]`) as HTMLElement);
    const again = screen.getByRole("dialog");
    await user.click(within(again).getByRole("button", { name: "Remove…" }));
    await user.click(within(again).getByRole("button", { name: "Remove" }));
    await settled();
    await settled();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.querySelector(`[data-custom-event-id="${EVENT}"]`)).toBeNull();
    expect(focused()).toBe(document.querySelector('[role="cell"][data-date-key="19980114"]'));
    test.dispose();
  });
});

describe("a slow open reply after a newer read", () => {
  it("keeps the newer read's version", async () => {
    const user = userEvent.setup();
    let shown = changedToForty;
    const test = connected(() => [shown]);
    let reply: (result: CustomWorkoutsResult) => void = () => undefined;
    test.answers.set("open", new Promise((resolve) => (reply = resolve)));
    render(<CalendarView />);
    await openCalendar();
    await user.click(document.querySelector(`[data-custom-event-id="${EVENT}"]`) as HTMLElement);
    shown = { ...changedToForty, changed: null };
    act(() => state().calendarActions?.refresh());
    await settled();
    await settled();
    const listed = () => {
      const calendar = state().calendar;
      return calendar.kind === "ready" && calendar.custom?.kind === "read"
        ? calendar.custom.workouts[0]?.changed
        : "no list";
    };
    expect(listed()).toBeNull();

    act(() => reply({ status: "opened", workout: changedToForty }));
    await settled();
    await settled();
    expect(listed()).toBeNull();
    test.dispose();
  });
});
