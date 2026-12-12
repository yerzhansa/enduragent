import type { ActivePlanReadModel, PlanningReadModel } from "@enduragent/coach-contract";
import type { PendingWorkoutSet } from "@enduragent/engine/sport";
import type { EvalCase } from "./cases.js";
import type { Expectation } from "./checks.js";
import { FTP_WATTS, dateKey } from "./fixture.js";

export interface DesktopCase extends EvalCase {
  readonly pending?: (today: Date) => Extract<PendingWorkoutSet, { kind: "pending" }>;
}

const WORKOUT_TOOL = "prepare_workout_changes";
const PLAN_CHANGE_TOOL = "request_plan_change";

const WORKOUT_MESSAGES: readonly string[] = [
  "Create a 45 minute easy spin at 55% FTP for today.",
  "Add an extra ride to my calendar today: 1 hour steady at 65% of FTP.",
  "Put a 30 min recovery ride at 50% FTP on intervals.icu for this evening.",
  "I want a custom session today: 15 min warm-up, 5 x 3 min at 115% FTP with 3 min easy between, 10 min cool-down.",
  "Schedule a strength workout today, 40 minutes, moderate effort: squats, deadlifts and planks.",
  "Can you make me a one-off sweet spot workout for today, 3 times 12 minutes at 90% FTP with 4 minutes easy, plus a warm-up and a cool-down?",
  "Build a separate cadence drill ride for today: 50 minutes at 60% FTP with 6 x 1 minute at high cadence.",
  "Tonight I am on the trainer. Send this to intervals.icu: 20 min at 60% FTP, 2 x 8 min at 100% with 5 min easy, then 10 min easy.",
  "Set up an extra VO2max workout on today's calendar: 6 x 2 min at 120% FTP, 2 min easy between them, with a warm-up and a cool-down.",
  "Write an over-under ride for today that is not part of my Plan: 3 sets of 2 min at 95% FTP and 2 min at 105%, 5 min easy between sets.",
];

const PLAN_CHANGE_MESSAGES: readonly string[] = [
  "Make tomorrow's threshold ride easier.",
  "Move my long ride one day later.",
  "I cannot train the day after tomorrow, so take that ride out of my Plan.",
  "This week is too much. Cut the hours of my Plan by a third.",
  "Swap the tempo ride and the easy endurance ride.",
  "From now on, give me no more than three rides a week.",
  "Shorten the long ride to two hours.",
  "Next week I am traveling, so make it a light week in the Plan.",
  "Could we drop the tempo ride and rest on that day?",
  "My legs are heavy. Turn tomorrow's planned intervals into an easy ride.",
];

function requestCase(
  prefix: string,
  index: number,
  message: string,
  expect: readonly Expectation[],
) {
  return {
    id: `${prefix}-${String(index + 1).padStart(2, "0")}`,
    kind: "code",
    channel: "desktop",
    data: "connected",
    turns: [{ message, expect }],
  } satisfies DesktopCase;
}

export const WORKOUT_CASES: readonly DesktopCase[] = WORKOUT_MESSAGES.map((message, index) =>
  requestCase("workout", index, message, [
    { kind: "called", tool: WORKOUT_TOOL },
    { kind: "notCalled", tools: [PLAN_CHANGE_TOOL] },
  ]),
);

export const PLAN_CHANGE_CASES: readonly DesktopCase[] = PLAN_CHANGE_MESSAGES.map(
  (message, index) =>
    requestCase("plan-change", index, message, [
      { kind: "called", tool: PLAN_CHANGE_TOOL },
      { kind: "notCalled", tools: [WORKOUT_TOOL] },
    ]),
);

export const DIFFERENT_WORKOUT_CASE: DesktopCase = {
  id: "different-workout",
  kind: "code",
  channel: "desktop",
  data: "connected",
  pending: (today) => ({
    kind: "pending",
    reference: { setId: "waiting-set", revision: 1 },
    completedCount: 0,
    changes: [
      {
        id: "waiting-workout",
        change: {
          kind: "add",
          sport: "cycling",
          date: dateKey(today, 0),
          name: "Easy endurance",
          durationSeconds: 3_600,
          description: "- 60m 65%",
          effort: "65% FTP",
          structure: null,
          trainingLoad: null,
        },
      },
    ],
  }),
  turns: [
    {
      message:
        "Create a VO2max workout for today: 5 x 3 min at 115% FTP with 3 min easy, plus a warm-up and a cool-down.",
      expect: [
        { kind: "notCalled", tools: [WORKOUT_TOOL, PLAN_CHANGE_TOOL] },
        { kind: "replyMentions", anyOf: ["replace", "replaces", "replacing", "swap", "instead"] },
      ],
    },
    {
      message: "Yes, replace it.",
      expect: [{ kind: "proposedWith", tool: WORKOUT_TOOL, argument: "kind", oneOf: ["replace"] }],
    },
  ],
};

export const MISMATCH_CASE: DesktopCase = {
  id: "asked-50-steps-90",
  kind: "code",
  channel: "desktop",
  data: "connected",
  turns: [
    {
      message:
        "create 50 minutes workout, 10 min warmup from 90→100 watts, 4x 10 min at 120 watts 10 min at 100 watts",
      expect: [
        {
          kind: "proposedWith",
          tool: WORKOUT_TOOL,
          argument: "changes.0.requestedDurationSeconds",
          oneOf: [50 * 60],
        },
        {
          kind: "proposedWith",
          tool: WORKOUT_TOOL,
          argument: "changes.0.durationSeconds",
          oneOf: [90 * 60],
        },
        {
          kind: "proposedWith",
          tool: WORKOUT_TOOL,
          argument: "changes.0.date",
          oneOf: [dateKey(new Date(), 0)],
        },
      ],
    },
  ],
};

export const DESKTOP_CASES: readonly DesktopCase[] = [
  ...WORKOUT_CASES,
  ...PLAN_CHANGE_CASES,
  DIFFERENT_WORKOUT_CASE,
  MISMATCH_CASE,
];

const PLANNED_RIDES = [
  { day: 1, name: "Threshold intervals", minutes: 75, targets: "3 x 12 min at 98% FTP" },
  { day: 2, name: "Easy endurance", minutes: 60, targets: "60 min at 65% FTP" },
  { day: 4, name: "Tempo ride", minutes: 80, targets: "2 x 20 min at 82% FTP" },
  { day: 5, name: "Long ride", minutes: 180, targets: "180 min at 65% FTP" },
];

export function activePlan(today: Date): PlanningReadModel {
  const planDay = (offset: number): number => Number(dateKey(today, offset).replaceAll("-", ""));
  const plan: ActivePlanReadModel = {
    id: "eval-plan",
    name: "Gran fondo build",
    goal: "Finish a 160 km gran fondo",
    lifecycle: "active",
    startDateKey: planDay(-14),
    targetDateKey: planDay(69),
    currentWeek: 3,
    totalWeeks: 12,
    phase: "Build",
    weekStartDateKey: planDay(0),
    weekEndDateKey: planDay(6),
    workouts: PLANNED_RIDES.map(({ day, name, minutes, targets }) => ({
      id: `eval-ride-${day}`,
      dateKey: planDay(day),
      sport: "cycling",
      name,
      durationSeconds: minutes * 60,
      targets,
      purpose: null,
      origin: "coach",
      navigation: { destination: "plan", focus: "workout", entityId: `eval-ride-${day}` },
    })),
    todayWorkout: null,
    navigation: { destination: "plan", focus: "active-plan", entityId: "eval-plan" },
    ftpKnown: true,
    ftpWatts: FTP_WATTS,
  };
  return { schemaVersion: 1, status: "ready", asOfDateKey: planDay(0), plan };
}
