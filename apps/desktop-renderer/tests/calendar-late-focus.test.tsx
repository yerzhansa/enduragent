import type { CoachClient } from "@enduragent/coach-client";
import type {
  CustomWorkout,
  CustomWorkoutsParams,
  CustomWorkoutsResult,
} from "@enduragent/coach-contract";
import { act, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CALENDAR_START } from "../src/calendar/controller";
import {
  CUSTOM_SHEET_CLOSED,
  type CustomSheetState,
} from "../src/calendar/custom-workout-controller";
import type { PlanCalendarRead } from "../src/calendar/grid";
import { startCalendar } from "../src/calendar/wiring";
import type { CustomTileMark } from "../src/state/calendar-custom-workout-slice";
import type { PlanLibraryActions } from "../src/state/plan-slice";
import { useEnduragentStore } from "../src/state/store";
import { CalendarView } from "../src/ui/calendar/CalendarView";
import { calendarRead, plan, week, workout, workoutId } from "./calendar-fixture";
import { renderLocalized as render } from "./language-harness";

const MONDAY = 19980112;
const TODAY = 19980114;
const NAME = "2 × 10 min at 120 W";

const custom = (extra: Partial<CustomWorkout> = {}): CustomWorkout => ({
  eventId: 9_001,
  sport: "cycling",
  changed: null,
  replaces: null,
  facts: {
    name: NAME,
    date: "1998-01-14",
    durationSeconds: 3_000,
    trainingLoad: 41,
    description: null,
    power: null,
    steps: [],
  },
  ...extra,
});

const running = () =>
  calendarRead(
    TODAY,
    plan(
      MONDAY,
      [week(1, MONDAY), week(2, 19980119)],
      [workout(1, TODAY, { name: "Controlled effort" }), workout(2, 19980117)],
      { currentWeek: 1 },
    ),
  );

const waiting = () =>
  calendarRead(
    TODAY,
    plan(
      MONDAY,
      [
        week(1, MONDAY, { status: { kind: "waiting-for-first-approve" } }),
        week(2, 19980119, { status: { kind: "waiting-for-first-approve" } }),
      ],
      [
        workout(1, TODAY, { copy: { kind: "plan-only" } }),
        workout(2, 19980117, { copy: { kind: "plan-only" } }),
      ],
    ),
  );

interface Held<T> {
  readonly reads: () => number;
  release: (value: T) => void;
  hold: boolean;
}

function gate<T>(answer: () => T): Held<T> & { readonly next: () => Promise<T> | T } {
  let count = 0;
  let release: (value: T) => void = () => undefined;
  const held = {
    hold: false,
    reads: () => count,
    release: (value: T) => release(value),
    next: () => {
      count += 1;
      if (!held.hold) return answer();
      return new Promise<T>((resolve) => (release = resolve));
    },
  };
  return held;
}

const state = () => useEnduragentStore.getState();
const settled = async () => {
  for (let step = 0; step < 3; step += 1) {
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
  }
};

function connect(read: () => PlanCalendarRead, workouts = [custom()]) {
  const planRead = gate(read);
  const removed = new Set<number>();
  const shown = () => workouts.filter(({ eventId }) => !removed.has(eventId));
  const customRead = gate<CustomWorkoutsResult>(() => ({ status: "read", workouts: shown() }));
  const remove = gate<CustomWorkoutsResult>(() => ({ status: "removed" }));
  const call = vi.fn(async (method: string, params: Record<string, unknown>) => {
    if (method === "custom_workouts") {
      const request = params as CustomWorkoutsParams;
      if (request.action === "read") return customRead.next();
      const found = shown().find(({ eventId }) => eventId === request.eventId);
      if (found === undefined) return { status: "refused", reason: "gone" };
      if (request.action !== "remove") return { status: "opened", workout: found };
      const answer = await remove.next();
      removed.add(request.eventId);
      return answer;
    }
    if (params.action === "read") return planRead.next();
    if (params.action === "read-settings")
      return { status: "settings", weekDelivery: "send-each-week" };
    return { status: "refused", reason: "no-active-plan" };
  });
  const client = {
    handshake: {},
    call,
    close: async () => undefined,
  } as unknown as CoachClient;
  useEnduragentStore.setState({
    activeView: "chat",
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
  return { dispose, planRead, customRead, remove };
}

function pressOpenCalendar(): void {
  const chatButton = document.createElement("button");
  document.body.append(chatButton);
  chatButton.focus();
  act(() => state().calendarCustomWorkoutActions?.showInCalendar("1998-01-14", NAME));
  chatButton.remove();
}

const heading = () => screen.getByRole("heading", { level: 1, name: "Calendar" });
const customTile = () =>
  document.querySelector<HTMLElement>(`[data-custom-event-id="${custom().eventId}"]`);
const sheetHeading = () =>
  within(screen.getByRole("dialog", { name: NAME })).getByRole("heading", { name: NAME });

let dispose = () => undefined as void;

beforeEach(() => {
  vi.stubGlobal("enduragentAuth", {
    readStartAtLogin: async () => ({ kind: "known", enabled: false }),
    setStartAtLogin: async () => ({ kind: "known", enabled: false }),
  });
  vi.useFakeTimers({ now: new Date("1998-01-14T12:00:00"), toFake: ["Date"] });
  (document.activeElement as HTMLElement | null)?.blur();
});

afterEach(() => {
  dispose();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  act(() => {
    useEnduragentStore.setState({
      calendar: CALENDAR_START,
      activeView: "chat",
      planLibraryActions: null,
      calendarCustomWorkout: CUSTOM_SHEET_CLOSED,
      calendarCustomMark: null,
    });
  });
});

describe("keyboard focus: a custom workout sheet that opens late", () => {
  it("moves from the Calendar heading to the sheet heading after Open Calendar", async () => {
    const wired = connect(running);
    dispose = wired.dispose;
    wired.customRead.hold = true;
    pressOpenCalendar();
    render(<CalendarView />);
    await settled();
    expect(heading()).toHaveFocus();
    act(() => wired.customRead.release({ status: "read", workouts: [custom()] }));
    await settled();
    expect(sheetHeading()).toHaveFocus();
  });

  it("stays on a Plan tile the athlete Tabbed to while the first custom read is out", async () => {
    const wired = connect(running);
    dispose = wired.dispose;
    wired.customRead.hold = true;
    pressOpenCalendar();
    render(<CalendarView />);
    await settled();
    expect(heading()).toHaveFocus();
    const tile = document.querySelector<HTMLElement>(`[data-workout-id="${workoutId(1)}"]`);
    tile?.focus();
    expect(tile).toHaveFocus();
    act(() => wired.customRead.release({ status: "read", workouts: [custom()] }));
    await settled();
    expect(state().calendarCustomWorkout.kind).toBe("open");
    expect(screen.getByRole("dialog", { name: NAME })).toBeInTheDocument();
    expect(tile).toHaveFocus();
  });

  it("stays on the requested workout's own tile when the athlete Tabbed to it during a re-read", async () => {
    const wired = connect(running);
    dispose = wired.dispose;
    act(() => state().setActiveView("calendar"));
    const first = render(<CalendarView />);
    await settled();
    first.unmount();
    act(() => state().setActiveView("chat"));
    wired.planRead.hold = true;
    pressOpenCalendar();
    render(<CalendarView />);
    await settled();
    expect(heading()).toHaveFocus();
    const tile = customTile();
    tile?.focus();
    expect(tile).toHaveFocus();
    act(() => wired.planRead.release(running()));
    await settled();
    expect(state().calendarCustomWorkout.kind).toBe("open");
    expect(tile).toHaveFocus();
  });

  it("moves to the sheet heading when the athlete presses a custom tile", async () => {
    const user = userEvent.setup();
    const wired = connect(running);
    dispose = wired.dispose;
    act(() => state().setActiveView("calendar"));
    render(<CalendarView />);
    await settled();
    const tile = customTile();
    if (tile === null) throw new Error("no custom tile");
    await user.click(tile);
    await settled();
    expect(sheetHeading()).toHaveFocus();
  });
});

describe("keyboard focus: a custom workout sheet still working when the Calendar opens", () => {
  const reopen = async (
    sheet: (workout: CustomWorkout) => CustomSheetState,
    mark: CustomTileMark | null,
  ) => {
    const changed = custom({
      facts: { ...custom().facts, durationSeconds: 2_400 },
      changed: { yours: custom().facts, seen: "40/50" },
    });
    const wired = connect(running, [changed]);
    dispose = wired.dispose;
    act(() => state().setActiveView("calendar"));
    const first = render(<CalendarView />);
    await settled();
    first.unmount();
    act(() => useEnduragentStore.setState({ calendarCustomWorkout: sheet(changed) }));
    act(() => useEnduragentStore.setState({ calendarCustomMark: mark }));
    (document.activeElement as HTMLElement | null)?.blur();
    render(<CalendarView />);
    await settled();
  };

  it("does not put focus on the changed choice while Keep runs", async () => {
    await reopen(
      (workout) => ({
        kind: "open",
        eventId: workout.eventId,
        via: "tile",
        gone: false,
        changed: { kind: "working", action: "keep", workout },
        remove: { kind: "none" },
      }),
      null,
    );
    const lead = document.querySelector("[data-custom-changed] p");
    expect(lead).not.toBeNull();
    expect(lead).not.toHaveFocus();
    expect(sheetHeading()).toHaveFocus();
  });

  it("leaves focus on the Calendar heading when Open Calendar marked another tile", async () => {
    await reopen(
      (workout) => ({
        kind: "open",
        eventId: workout.eventId,
        via: "tile",
        gone: false,
        changed: { kind: "ask" },
        remove: { kind: "removing", workout },
      }),
      { name: "Far tempo", dateKey: 19980211 },
    );
    expect(screen.getByRole("dialog", { name: NAME })).toBeInTheDocument();
    expect(heading()).toHaveFocus();
  });
});

describe("keyboard focus: a Remove that finishes after the athlete moved on", () => {
  const removing = async () => {
    const user = userEvent.setup();
    const wired = connect(running);
    dispose = wired.dispose;
    act(() => state().setActiveView("calendar"));
    render(<CalendarView />);
    await settled();
    const tile = customTile();
    if (tile === null) throw new Error("no custom tile");
    await user.click(tile);
    await settled();
    const sheet = screen.getByRole("dialog", { name: NAME });
    await user.click(within(sheet).getByRole("button", { name: "Remove…" }));
    wired.remove.hold = true;
    await user.click(within(sheet).getByRole("button", { name: "Remove", exact: true }));
    await settled();
    expect(state().calendarCustomWorkout).toMatchObject({ remove: { kind: "removing" } });
    return async () => {
      act(() => wired.remove.release({ status: "removed" }));
      await settled();
      expect(screen.queryByRole("dialog", { name: NAME })).toBeNull();
    };
  };
  const day = () => document.querySelector<HTMLElement>(`[role="cell"][data-date-key="${TODAY}"]`);

  it("leaves focus on the sidebar item the athlete moved to", async () => {
    const finish = await removing();
    const sidebar = document.createElement("button");
    document.body.append(sidebar);
    sidebar.focus();
    await finish();
    expect(sidebar).toHaveFocus();
    sidebar.remove();
  });

  it("leaves focus on Next week when the athlete moved there", async () => {
    const finish = await removing();
    const next = screen.getByRole("button", { name: "Next week" });
    next.focus();
    await finish();
    expect(next).toHaveFocus();
  });

  it("moves focus to the workout's day from the Calendar heading", async () => {
    const finish = await removing();
    heading().focus();
    await finish();
    expect(day()).toHaveFocus();
  });

  it("moves focus to the workout's day when focus was lost", async () => {
    const finish = await removing();
    (document.activeElement as HTMLElement | null)?.blur();
    await finish();
    expect(day()).toHaveFocus();
  });
});

describe("keyboard focus: the Approve panel that opens with the Calendar", () => {
  it("stays on the Calendar heading after Open Calendar", async () => {
    const wired = connect(waiting, []);
    dispose = wired.dispose;
    wired.planRead.hold = true;
    pressOpenCalendar();
    render(<CalendarView />);
    await settled();
    expect(heading()).toHaveFocus();
    act(() => wired.planRead.release(waiting()));
    await settled();
    expect(document.querySelector("[data-approve-sheet]")).not.toBeNull();
    expect(heading()).toHaveFocus();
  });

  it("stays on a week button the athlete Tabbed to while the Plan re-read is out", async () => {
    let read = running;
    const wired = connect(() => read(), []);
    dispose = wired.dispose;
    act(() => state().setActiveView("calendar"));
    const first = render(<CalendarView />);
    await settled();
    first.unmount();
    act(() => state().setActiveView("chat"));
    read = waiting;
    wired.planRead.hold = true;
    pressOpenCalendar();
    render(<CalendarView />);
    await settled();
    expect(heading()).toHaveFocus();
    const next = screen.getByRole("button", { name: "Next week" });
    next.focus();
    expect(next).toHaveFocus();
    act(() => wired.planRead.release(waiting()));
    await settled();
    expect(document.querySelector("[data-approve-sheet]")).not.toBeNull();
    expect(next).toHaveFocus();
  });

  it("stays on a Plan tile the athlete Tabbed to while the Plan re-read is out", async () => {
    let read = running;
    const wired = connect(() => read(), []);
    dispose = wired.dispose;
    act(() => state().setActiveView("calendar"));
    const first = render(<CalendarView />);
    await settled();
    first.unmount();
    act(() => state().setActiveView("chat"));
    read = waiting;
    wired.planRead.hold = true;
    pressOpenCalendar();
    render(<CalendarView />);
    await settled();
    const tile = document.querySelector<HTMLElement>(`[data-workout-id="${workoutId(1)}"]`);
    tile?.focus();
    expect(tile).toHaveFocus();
    act(() => wired.planRead.release(waiting()));
    await settled();
    expect(document.querySelector("[data-approve-sheet]")).not.toBeNull();
    expect(tile).toHaveFocus();
  });

  it("takes focus from the sidebar control that opened the Calendar", async () => {
    const wired = connect(waiting, []);
    dispose = wired.dispose;
    wired.planRead.hold = true;
    const sidebar = document.createElement("button");
    document.body.append(sidebar);
    sidebar.focus();
    act(() => state().setActiveView("calendar"));
    render(<CalendarView />);
    await settled();
    expect(sidebar).toHaveFocus();
    act(() => wired.planRead.release(waiting()));
    await settled();
    const panel = document.querySelector<HTMLElement>("[data-approve-sheet]");
    expect(panel).not.toBeNull();
    expect(panel?.contains(document.activeElement)).toBe(true);
    sidebar.remove();
  });
});
