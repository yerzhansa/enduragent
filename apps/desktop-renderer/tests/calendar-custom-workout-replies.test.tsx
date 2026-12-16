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
import { CALENDAR_START } from "../src/calendar/controller";
import { CUSTOM_SHEET_CLOSED } from "../src/calendar/custom-workout-controller";
import { startCalendar } from "../src/calendar/wiring";
import type { PlanLibraryActions } from "../src/state/plan-slice";
import { useEnduragentStore } from "../src/state/store";
import { CalendarView } from "../src/ui/calendar/CalendarView";
import { calendarRead } from "./calendar-fixture";
import { renderLocalized as render } from "./language-harness";

const MONDAY = 19980112;
const EVENT = 9_001;
const FAR = 9_003;
const NAME = "2 × 10 min at 120 W";
const state = () => useEnduragentStore.getState();
const settled = () => act(() => new Promise((resolve) => setTimeout(resolve, 0)));

const facts = (minutes: number, name = NAME, date = "1998-01-14"): WorkoutFacts => ({
  name,
  date,
  durationSeconds: minutes * 60,
  trainingLoad: 41,
  description: null,
  power: null,
  steps: [],
});

const farRide: CustomWorkout = {
  eventId: FAR,
  sport: "cycling",
  facts: facts(50, "Far tempo", "1998-02-18"),
  changed: null,
  replaces: null,
};

type Landing = "served" | "lost";

function intervals(start: { readonly now: number; readonly yours: number }) {
  const server = { ...start, deleted: false };
  const seen = () => `${server.now}/${server.yours}`;
  const changed = (): CustomWorkout => ({
    eventId: EVENT,
    sport: "cycling",
    facts: facts(server.now),
    changed: server.now === server.yours ? null : { yours: facts(server.yours), seen: seen() },
    replaces: null,
  });
  const serve = (request: Extract<CustomWorkoutsParams, { action: "keep" | "restore" }>) => {
    if (server.deleted) return { status: "refused", reason: "gone" } as const;
    if ("seen" in request && request.seen !== seen())
      return { status: "changed", workout: changed() } as const;
    if (request.action === "keep") server.yours = server.now;
    else server.now = server.yours;
    const status = request.action === "keep" ? "kept" : "restored";
    return { status, workout: changed() } as const;
  };
  let land: (landing: Landing) => void = () => undefined;
  const call = vi.fn(async (method: string, params: Record<string, unknown>) => {
    if (method !== "custom_workouts") {
      if (params.action === "read") return calendarRead(19980114, null);
      return { status: "refused", reason: "no-active-plan" };
    }
    const request = params as CustomWorkoutsParams;
    if (request.action === "read") {
      const all = server.deleted ? [farRide] : [changed(), farRide];
      const workouts = all.filter(
        ({ facts: { date } }) => date >= request.oldest && date <= request.newest,
      );
      return { status: "read", workouts };
    }
    if (request.action === "open")
      return server.deleted
        ? { status: "refused", reason: "gone" }
        : { status: "opened", workout: request.eventId === FAR ? farRide : changed() };
    if (request.action !== "keep" && request.action !== "restore")
      return { status: "refused", reason: "unreachable" };
    return new Promise<CustomWorkoutsResult>((resolve, reject) => {
      land = (landing) => {
        const answer = serve(request);
        if (landing === "lost") reject(new TypeError("The answer was lost."));
        else resolve(answer as CustomWorkoutsResult);
      };
    });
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
  const asked = (action: "keep" | "restore") =>
    call.mock.calls
      .map(([, params]) => params as CustomWorkoutsParams)
      .filter((request) => request.action === action);
  return {
    server,
    dispose,
    asked,
    land: async (landing: Landing = "served") => {
      act(() => land(landing));
      await settled();
      await settled();
    },
  };
}

async function openCalendar(): Promise<void> {
  act(() => state().setActiveView("calendar"));
  await settled();
  act(() => state().calendarActions?.showWeekOf(MONDAY));
  await settled();
}

const tile = (eventId: number) => document.querySelector(`[data-custom-event-id="${eventId}"]`);
const sheet = () => screen.queryByRole("dialog", { name: NAME });

async function press(user: ReturnType<typeof userEvent.setup>, button: string): Promise<void> {
  await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: button }));
  await settled();
}

async function opened(start: { readonly now: number; readonly yours: number }) {
  vi.useFakeTimers({ now: new Date("1998-01-14T12:00:00"), toFake: ["Date"] });
  const user = userEvent.setup();
  const test = intervals(start);
  render(<CalendarView />);
  await openCalendar();
  await user.click(tile(EVENT) as HTMLElement);
  await settled();
  return { user, test };
}

async function nextUntilFar(user: ReturnType<typeof userEvent.setup>): Promise<void> {
  for (let page = 0; page < 6 && tile(FAR) === null; page += 1) {
    await user.click(screen.getByRole("button", { name: "Next week" }));
    await settled();
  }
  expect(tile(EVENT)).toBeNull();
  expect(tile(FAR)).not.toBeNull();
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
  vi.useRealTimers();
});

function expectGoneSheet(): HTMLElement {
  const shown = sheet() as HTMLElement;
  expect(shown, "the sheet closed before the athlete saw the result").not.toBeNull();
  expect(within(shown).getByRole("status")).toHaveTextContent("Not on intervals.icu");
  expect(shown.querySelector("[data-custom-changed]")).toBeNull();
  expect(within(shown).queryByRole("button", { name: /^(Keep|Restore) / })).toBeNull();
  expect(within(shown).getByRole("button", { name: "Remove…" })).toBeEnabled();
  expect(document.activeElement).not.toBe(document.body);
  return shown;
}

describe("FR-042: a Keep or Restore whose workout is gone from intervals.icu", () => {
  for (const button of ["Restore 50m", "Keep 40m"]) {
    it(`${button}, then Next week twice: the sheet stays and says Not on intervals.icu`, async () => {
      const { user, test } = await opened({ now: 40, yours: 50 });
      await press(user, button);
      await nextUntilFar(user);
      expect(sheet()).not.toBeNull();
      test.server.deleted = true;
      await test.land();
      expectGoneSheet();
      expect(document.activeElement).toBe(screen.getByRole("button", { name: "Next week" }));
      test.dispose();
    });
  }

  it("on the shown week, a refresh without the workout lands first, then the reply", async () => {
    const { user, test } = await opened({ now: 40, yours: 50 });
    await press(user, "Restore 50m");
    test.server.deleted = true;
    act(() => state().calendarActions?.refresh());
    await settled();
    await settled();
    expect(tile(EVENT)).toBeNull();
    expect(sheet()).toHaveTextContent("Restoring");
    await test.land();
    const shown = expectGoneSheet();
    expect(document.activeElement).toBe(within(shown).getByRole("status"));
    test.dispose();
  });

  it("on the shown week with no read in between, it says Not on intervals.icu", async () => {
    const { user, test } = await opened({ now: 40, yours: 50 });
    await press(user, "Restore 50m");
    test.server.deleted = true;
    await test.land();
    const shown = expectGoneSheet();
    expect(document.activeElement).toBe(within(shown).getByRole("status"));
    expect(tile(EVENT), "the deleted workout stays on the Calendar").toBeNull();
    test.dispose();
  });

  it("a workout deleted before the sheet's read offers no Keep or Restore", async () => {
    vi.useFakeTimers({ now: new Date("1998-01-14T12:00:00"), toFake: ["Date"] });
    const user = userEvent.setup();
    const test = intervals({ now: 40, yours: 50 });
    render(<CalendarView />);
    await openCalendar();
    test.server.deleted = true;
    await user.click(tile(EVENT) as HTMLElement);
    await settled();
    expectGoneSheet();
    expect(document.activeElement).toBe(screen.getByRole("heading", { name: NAME }));
    test.dispose();
  });
});

describe("FR-042: Keep and Restore act only on the version the athlete saw", () => {
  it("Keep after another change in intervals.icu keeps nothing and shows the new version", async () => {
    const { user, test } = await opened({ now: 40, yours: 50 });
    expect(sheet()).toHaveTextContent("It’s now 40m.");
    test.server.now = 30;
    await press(user, "Keep 40m");
    await test.land();
    expect(test.asked("keep")).toEqual([{ action: "keep", eventId: EVENT, seen: "40/50" }]);
    expect(test.server.yours).toBe(50);
    expect(sheet()).not.toHaveTextContent("Kept your");
    expect(sheet()).toHaveTextContent("It’s now 30m.");
    expect(within(sheet() as HTMLElement).getByRole("button", { name: "Keep 30m" })).toBeEnabled();
    expect(
      within(sheet() as HTMLElement).getByRole("button", { name: "Restore 50m" }),
    ).toBeEnabled();
    test.dispose();
  });

  it("Restore after a Keep whose answer was lost restores nothing, and never says Restored to 50m", async () => {
    const { user, test } = await opened({ now: 10, yours: 50 });
    await press(user, "Keep 10m");
    await test.land("lost");
    expect(sheet()).toHaveTextContent("Couldn’t keep this version, so nothing changed.");
    await nextUntilFar(user);
    await press(user, "Restore 50m");
    await test.land();
    expect(test.server.now).toBe(10);
    expect(sheet(), "the sheet closed before the athlete saw the result").not.toBeNull();
    expect(sheet()).not.toHaveTextContent("Restored to 50m");
    expect(sheet()).toHaveTextContent("10m");
    expect(
      within(sheet() as HTMLElement).queryByRole("button", { name: "Restore 50m" }),
    ).toBeNull();
    expect(document.activeElement).not.toBe(document.body);
    test.dispose();
  });

  it("the done line names the version intervals.icu holds after the Restore", async () => {
    const { user, test } = await opened({ now: 40, yours: 50 });
    await press(user, "Restore 50m");
    await test.land();
    expect(test.asked("restore")).toEqual([{ action: "restore", eventId: EVENT, seen: "40/50" }]);
    expect(test.server.now).toBe(50);
    expect(sheet()).toHaveTextContent("Restored to 50m on intervals.icu.");
    test.dispose();
  });
});
