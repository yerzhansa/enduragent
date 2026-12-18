import type { CoachClient } from "@enduragent/coach-client";
import type {
  CustomWorkout,
  CustomWorkoutsParams,
  CustomWorkoutsResult,
} from "@enduragent/coach-contract";
import { act, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, vi } from "vitest";
import { CALENDAR_START } from "../src/calendar/controller";
import { CUSTOM_SHEET_CLOSED } from "../src/calendar/custom-workout-controller";
import type { PlanCalendarRead } from "../src/calendar/grid";
import { startCalendar } from "../src/calendar/wiring";
import type { PlanLibraryActions } from "../src/state/plan-slice";
import { useEnduragentStore } from "../src/state/store";
import { calendarRead, plan, week, workout } from "./calendar-fixture";

export const MONDAY = 19980112;
export const TODAY = 19980114;
export const NAME = "2 × 10 min at 120 W";

export const custom = (extra: Partial<CustomWorkout> = {}): CustomWorkout => ({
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

export const running = () =>
  calendarRead(
    TODAY,
    plan(
      MONDAY,
      [week(1, MONDAY), week(2, 19980119)],
      [workout(1, TODAY, { name: "Controlled effort" }), workout(2, 19980117)],
      { currentWeek: 1 },
    ),
  );

export const waiting = () =>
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

export function gate<T>(answer: () => T): Held<T> & { readonly next: () => Promise<T> | T } {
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

export const state = () => useEnduragentStore.getState();
export const settled = async () => {
  for (let step = 0; step < 3; step += 1) {
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
  }
};

export function connect(read: () => PlanCalendarRead, workouts = [custom()]) {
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
  started.push(dispose);
  return { dispose, planRead, customRead, remove };
}

export function pressOpenCalendar(): void {
  const chatButton = document.createElement("button");
  document.body.append(chatButton);
  chatButton.focus();
  act(() => state().calendarCustomWorkoutActions?.showInCalendar("1998-01-14", NAME));
  chatButton.remove();
}

export const heading = () => screen.getByRole("heading", { level: 1, name: "Calendar" });
export const customTile = () =>
  document.querySelector<HTMLElement>(`[data-custom-event-id="${custom().eventId}"]`);
export const sheetHeading = () =>
  within(screen.getByRole("dialog", { name: NAME })).getByRole("heading", { name: NAME });

const started: (() => void)[] = [];

export function sidebarItem(): { readonly nav: HTMLElement; readonly sidebar: HTMLButtonElement } {
  const nav = document.createElement("nav");
  const sidebar = document.createElement("button");
  sidebar.setAttribute("aria-current", "page");
  nav.append(sidebar);
  document.body.append(nav);
  return { nav, sidebar };
}

export function calendarFocusHooks(): void {
  beforeEach(() => {
    vi.stubGlobal("enduragentAuth", {
      readStartAtLogin: async () => ({ kind: "known", enabled: false }),
      setStartAtLogin: async () => ({ kind: "known", enabled: false }),
    });
    vi.useFakeTimers({ now: new Date("1998-01-14T12:00:00"), toFake: ["Date"] });
    (document.activeElement as HTMLElement | null)?.blur();
  });

  afterEach(() => {
    for (const stop of started.splice(0)) stop();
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
}
