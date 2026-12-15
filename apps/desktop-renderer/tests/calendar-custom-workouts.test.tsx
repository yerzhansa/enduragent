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
  changed: { yours: fiftyMinutes },
});

const state = () => useEnduragentStore.getState();
const settled = () => act(() => new Promise((resolve) => setTimeout(resolve, 0)));

function connected(workouts: () => readonly CustomWorkout[], withPlan = true) {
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
  const answers = new Map<string, CustomWorkoutsResult>();
  const call = vi.fn(async (method: string, params: Record<string, unknown>) => {
    if (method === "custom_workouts") {
      const request = params as CustomWorkoutsParams;
      asked.push(request);
      if (request.action === "read") return { status: "read", workouts: workouts() };
      const answer = answers.get(request.action);
      if (answer !== undefined) return answer;
      if (request.action === "open") {
        const found = workouts().find(({ eventId }) => eventId === request.eventId);
        return found === undefined
          ? { status: "refused", reason: "gone" }
          : { status: "opened", workout: found };
      }
      return { status: request.action === "keep" ? "kept" : `${request.action}d` };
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
    expect(test.actions("keep")).toEqual([{ action: "keep", eventId: EVENT }]);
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
