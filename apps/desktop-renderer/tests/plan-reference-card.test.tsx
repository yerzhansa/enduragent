import { renderLocalized as render, renderWithCatalog } from "./language-harness";
import { act, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type {
  ActivePlanReadModel,
  PlanningReadModel,
  PlanWorkoutContent,
} from "@enduragent/coach-contract";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { CalendarActions } from "../src/state/calendar-slice";
import { useEnduragentStore } from "../src/state/store";
import { PlanReferenceCard } from "../src/ui/chat/PlanReferenceCard";

const content: PlanWorkoutContent = {
  version: 1,
  zone: "sweet-spot",
  load: 52,
  why: "sustained-power",
  blocks: [
    {
      kind: "step",
      step: { part: "warm-up", seconds: 600, target: { kind: "ramp", from: 45, to: 65 } },
    },
    {
      kind: "repeat",
      times: 3,
      steps: [
        { part: "interval", seconds: 360, target: { kind: "range", low: 88, high: 94 } },
        { part: "recovery", seconds: 180, target: { kind: "steady", percent: 50 } },
      ],
    },
    {
      kind: "step",
      step: { part: "cool-down", seconds: 480, target: { kind: "steady", percent: 45 } },
    },
  ],
};

const chatPlan: ActivePlanReadModel = {
  id: "plan-2",
  name: "Improve fitness",
  goal: "Ride four steady hours",
  lifecycle: "active",
  startDateKey: 19980103,
  targetDateKey: null,
  currentWeek: 1,
  totalWeeks: 4,
  phase: null,
  weekStartDateKey: 19980103,
  weekEndDateKey: 19980109,
  workouts: [
    {
      id: "workout-2",
      dateKey: 19980103,
      sport: "Ride",
      name: "Controlled effort",
      durationSeconds: 2_700,
      targets: "warm-up 10m ramp 45-65%; 3x (6m 88-94%, 3m 50%); cool-down 8m 45%",
      purpose: "Builds sustained power just under your threshold.",
      safetyGuardrail: null,
      content,
      origin: "coach",
      navigation: { destination: "plan", focus: "workout", entityId: "workout-2" },
    },
    {
      id: "workout-3",
      dateKey: 19980105,
      sport: "Ride",
      name: "Endurance ride",
      durationSeconds: 3_600,
      origin: "coach",
      navigation: { destination: "plan", focus: "workout", entityId: "workout-3" },
    },
  ],
  todayWorkout: null,
  navigation: { destination: "plan", focus: "active-plan", entityId: "plan-2" },
  ftpKnown: true,
  ftpWatts: 250,
};

function ready(plan: ActivePlanReadModel): PlanningReadModel {
  return { schemaVersion: 1, status: "ready", asOfDateKey: 19980103, plan };
}

function calendarActions(): CalendarActions {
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

function show(model: PlanningReadModel, calendar: CalendarActions | null = calendarActions()) {
  act(() =>
    useEnduragentStore.setState({
      activeView: "chat",
      planSurface: { status: "ready", value: model },
      calendarActions: calendar,
    }),
  );
  return calendar;
}

afterEach(() => {
  act(() =>
    useEnduragentStore.setState({
      activeView: "chat",
      planSurface: { status: "loading", value: null },
      calendarActions: null,
    }),
  );
});

describe("Plan reference card", () => {
  it("reads Plan reference labels and actions from an injected Italian catalog", async () => {
    useEnduragentStore.setState((state) => ({
      settings: { ...state.settings, language: { status: "ready", value: "it" } },
    }));
    show(ready(chatPlan));
    await renderWithCatalog(
      <PlanReferenceCard selection={{ kind: "current_week", planId: "plan-2", weekNumber: 1 }} />,
      {
        chat: {
          planReference: {
            currentWeek: "Settimana corrente",
            weekTitle: "Settimana {{week}} di {{total}}",
            openCalendar: "Apri il calendario",
            minutes: "{{minutes}} minuti",
          },
        },
      },
    );
    expect(screen.getByRole("heading", { name: "Settimana 1 di 4" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Apri il calendario" })).toBeInTheDocument();
    expect(screen.getByText("60 minuti")).toBeInTheDocument();
    expect(screen.getByText("Endurance ride")).toBeInTheDocument();
  });

  it("shows a Chat Plan's Plan card without a Phase row and opens Plan details", async () => {
    const calendar = show(ready(chatPlan));
    const user = userEvent.setup();
    render(<PlanReferenceCard selection={{ kind: "active_plan_summary", planId: "plan-2" }} />);

    expect(screen.getByRole("heading", { name: "Improve fitness" })).toBeVisible();
    expect(screen.getByText("1 of 4")).toBeVisible();
    expect(screen.getByText("Active")).toBeVisible();
    expect(screen.queryByText("Phase")).toBeNull();
    expect(screen.queryByRole("button", { name: "Open Plan" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Open Plan details" }));
    expect(calendar?.openDetails).toHaveBeenCalledWith("plan-2");
  });

  it("shows a Chat Plan's week in the Calendar's date format and opens the Calendar", async () => {
    const calendar = show(ready(chatPlan));
    const user = userEvent.setup();
    render(
      <PlanReferenceCard selection={{ kind: "current_week", planId: "plan-2", weekNumber: 1 }} />,
    );

    expect(screen.getByRole("heading", { name: "Week 1 of 4" })).toBeVisible();
    expect(screen.getByText("Sat 3 Jan")).toBeVisible();
    expect(screen.getByText("Mon 5 Jan")).toBeVisible();
    expect(screen.queryByText("Jan 3")).toBeNull();
    expect(screen.getByText("45 min")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Open Calendar" }));
    expect(calendar?.openThisWeek).toHaveBeenCalledOnce();
  });

  it("shows a Chat Plan's workout with Steps rows in watts and no Safety guardrail, and opens it", async () => {
    const calendar = show(ready(chatPlan));
    const user = userEvent.setup();
    render(
      <PlanReferenceCard
        selection={{ kind: "workout_detail", planId: "plan-2", workoutId: "workout-2" }}
      />,
    );

    expect(screen.getByRole("heading", { name: "Controlled effort" })).toBeVisible();
    expect(screen.getByText("Sat 3 Jan")).toBeVisible();
    expect(screen.queryByText("Targets")).toBeNull();
    const steps = screen.getByRole("list", { name: "Steps" });
    expect(
      within(steps)
        .getAllByRole("listitem")
        .map((row) => row.textContent),
    ).toEqual([
      "10mWarm-up45 → 65% · 113 → 163 W",
      "3 × 6mIntervals, 3m easy after each88–94% · 220–235 W",
      "8mCool-down45% · 113 W",
    ]);
    expect(screen.getByText("Builds sustained power just under your threshold.")).toBeVisible();
    expect(screen.queryByText("Safety guardrail")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Open workout" }));
    expect(calendar?.openWorkout).toHaveBeenCalledWith("workout-2", 19980103);
  });

  it("shows the steps in percent only when no FTP is known", () => {
    show(ready({ ...chatPlan, ftpKnown: false, ftpWatts: null }));
    render(
      <PlanReferenceCard
        selection={{ kind: "workout_detail", planId: "plan-2", workoutId: "workout-2" }}
      />,
    );
    expect(
      within(screen.getByRole("list", { name: "Steps" }))
        .getAllByRole("listitem")
        .map((row) => row.textContent),
    ).toEqual([
      "10mWarm-up45 → 65%",
      "3 × 6mIntervals, 3m easy after each88–94%",
      "8mCool-down45%",
    ]);
  });

  it("shows the Safety guardrail row and the one-line steps of a workout that has them", () => {
    show(
      ready({
        ...chatPlan,
        phase: "Base",
        workouts: [
          {
            id: "workout-1",
            dateKey: 19980103,
            sport: "cycling",
            name: "Tempo builder",
            durationSeconds: 3_600,
            targets: "3 × 8 min · 85–90% FTP",
            purpose: "Sustainable power",
            safetyGuardrail: "Stop if the warm-up feels wrong",
            origin: "coach",
            navigation: { destination: "plan", focus: "workout", entityId: "workout-1" },
          },
        ],
      }),
    );
    render(
      <PlanReferenceCard
        selection={{ kind: "workout_detail", planId: "plan-2", workoutId: "workout-1" }}
      />,
    );
    expect(screen.getByText("Steps")).toBeVisible();
    expect(screen.getByText("3 × 8 min · 85–90% FTP")).toBeVisible();
    expect(screen.getByText("Sustainable power")).toBeVisible();
    expect(screen.getByText("Safety guardrail")).toBeVisible();
    expect(screen.getByText("Stop if the warm-up feels wrong")).toBeVisible();
  });

  it("renders nothing when current Plan data cannot resolve the saved selection", () => {
    show(ready(chatPlan));
    const view = render(
      <PlanReferenceCard
        selection={{ kind: "workout_detail", planId: "plan-2", workoutId: "missing" }}
      />,
    );
    expect(view.container).toBeEmptyDOMElement();
  });

  it("keeps missing duration explicit", () => {
    show(
      ready({
        ...chatPlan,
        workouts: chatPlan.workouts.map((workout) => ({ ...workout, durationSeconds: null })),
      }),
    );
    render(
      <PlanReferenceCard selection={{ kind: "current_week", planId: "plan-2", weekNumber: 1 }} />,
    );
    expect(screen.getAllByText("Duration unavailable")).toHaveLength(2);
    expect(screen.getByText("Controlled effort")).toBeInTheDocument();
  });

  it("shows an empty week without inventing Workout facts", () => {
    show(ready({ ...chatPlan, workouts: [] }), null);
    render(
      <PlanReferenceCard selection={{ kind: "current_week", planId: "plan-2", weekNumber: 1 }} />,
    );
    expect(screen.getByText("No workouts in this week.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Open Calendar" })).toBeDisabled();
  });
});
