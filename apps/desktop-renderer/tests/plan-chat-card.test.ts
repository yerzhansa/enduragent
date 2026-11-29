import type { PlanningReadModel, PlanWorkoutContent } from "@enduragent/coach-contract";
import { describe, expect, it } from "vitest";
import { projectPlanChatCard } from "../src/plan/chat-card";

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

const legacy: PlanningReadModel = {
  schemaVersion: 1,
  status: "ready",
  asOfDateKey: 19980826,
  plan: {
    id: "plan-1",
    name: "Twelve-week base",
    goal: "Build consistency",
    lifecycle: "active",
    startDateKey: 19980824,
    targetDateKey: null,
    currentWeek: 1,
    totalWeeks: 12,
    phase: "Base",
    weekStartDateKey: 19980824,
    weekEndDateKey: 19980830,
    workouts: [
      {
        id: "workout-1",
        dateKey: 19980826,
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
    todayWorkout: null,
    navigation: { destination: "plan", focus: "active-plan", entityId: "plan-1" },
  },
};

const chatPlan: PlanningReadModel = {
  schemaVersion: 1,
  status: "ready",
  asOfDateKey: 19980103,
  plan: {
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
    ],
    todayWorkout: null,
    navigation: { destination: "plan", focus: "active-plan", entityId: "plan-2" },
    ftpKnown: true,
    ftpWatts: 250,
  },
};

describe("Plan Chat card projection", () => {
  it("projects the three card scopes and keeps the contract's Open Plan action", () => {
    expect(
      projectPlanChatCard({ kind: "active_plan_summary", planId: "plan-1" }, legacy),
    ).toMatchObject({
      kind: "active_plan_summary",
      title: "Twelve-week base",
      phase: "Base",
      action: { label: "Open Plan", target: { focus: "active-plan" } },
    });
    expect(
      projectPlanChatCard({ kind: "current_week", planId: "plan-1", weekNumber: 1 }, legacy),
    ).toMatchObject({
      kind: "current_week",
      summary: "Base",
      workouts: [{ id: "workout-1" }],
      action: { label: "Open Plan", target: { focus: "current-week" } },
    });
    expect(
      projectPlanChatCard(
        { kind: "workout_detail", planId: "plan-1", workoutId: "workout-1" },
        legacy,
      ),
    ).toMatchObject({
      kind: "workout_detail",
      title: "Tempo builder",
      targets: "3 × 8 min · 85–90% FTP",
      purpose: "Sustainable power",
      safetyGuardrail: "Stop if the warm-up feels wrong",
      action: { label: "Open Plan", target: { focus: "workout", entityId: "workout-1" } },
    });
  });

  it("projects every card for a Chat Plan, which has no phase and no guardrail", () => {
    expect(
      projectPlanChatCard({ kind: "active_plan_summary", planId: "plan-2" }, chatPlan),
    ).toMatchObject({ kind: "active_plan_summary", title: "Improve fitness", phase: null });
    expect(
      projectPlanChatCard({ kind: "current_week", planId: "plan-2", weekNumber: 1 }, chatPlan),
    ).toMatchObject({ kind: "current_week", summary: null, phase: null });
    expect(
      projectPlanChatCard(
        { kind: "workout_detail", planId: "plan-2", workoutId: "workout-2" },
        chatPlan,
      ),
    ).toMatchObject({
      kind: "workout_detail",
      title: "Controlled effort",
      safetyGuardrail: null,
      content,
      action: { label: "Open Plan", target: { focus: "workout", entityId: "workout-2" } },
    });
  });

  it("omits stale cards instead of synthesizing data", () => {
    expect(
      projectPlanChatCard({ kind: "active_plan_summary", planId: "stale" }, legacy),
    ).toBeNull();
    expect(
      projectPlanChatCard({ kind: "current_week", planId: "plan-1", weekNumber: 2 }, legacy),
    ).toBeNull();
    expect(
      projectPlanChatCard({ kind: "workout_detail", planId: "plan-1", workoutId: "gone" }, legacy),
    ).toBeNull();
  });
});
