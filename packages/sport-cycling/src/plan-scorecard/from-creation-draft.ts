import type { CreationBuildInput } from "../creation-build-input.js";
import type { CreationDraft } from "../creation-draft-builder.js";
import type { CreationLimitRule } from "../creation-limits.js";
import type { WorkoutBlock, WorkoutStep } from "../workout-steps.js";
import type { AthleteCard, AthleteGoal, AthleteRule } from "./athlete.js";
import type {
  PlanSession,
  PlanStep,
  PlanWeek,
  ScorecardPlan,
  SessionRole,
  StepTarget,
  Weekday,
} from "./plan.js";

type DraftWeek = CreationDraft["weeks"][number];
type DraftWorkout = DraftWeek["workouts"][number];

const WEEKDAYS: readonly Weekday[] = [1, 2, 3, 4, 5, 6, 7];

function weekday(day: number): Weekday {
  const found = WEEKDAYS.find((candidate) => candidate === day);
  if (found === undefined) throw new RangeError(`A weekday is 1 to 7, not ${day}.`);
  return found;
}

function ruleOf(rule: CreationLimitRule): AthleteRule {
  switch (rule.kind) {
    case "weekday-duration":
      return { kind: "weekday-minutes", weekday: weekday(rule.day), minutes: rule.minutes };
    case "weekday-unavailable":
      return { kind: "weekday-blocked", weekday: weekday(rule.day) };
    case "hard-weekday":
      return { kind: "weekday-without-hard", weekday: weekday(rule.day) };
    case "fixed-ride":
      return {
        kind: "group-ride",
        weekday: weekday(rule.day),
        minutes: rule.minutes,
        effort: rule.effort,
      };
    case "time-off":
      return { kind: "dates-blocked", from: rule.start, to: rule.end };
    case "date-duration":
      return { kind: "dates-minutes", from: rule.date, to: rule.date, minutes: rule.minutes };
    case "no-training":
      return { kind: "dates-blocked", from: rule.start ?? null, to: rule.end ?? null };
    case "no-hard-training":
      return { kind: "dates-without-hard", from: rule.start ?? null, to: rule.end ?? null };
    case "max-duration":
      return {
        kind: "dates-minutes",
        from: rule.start ?? null,
        to: rule.end ?? null,
        minutes: rule.minutes,
      };
  }
}

function goalOf(goal: CreationBuildInput["goal"]): AthleteGoal {
  return goal.kind === "event"
    ? { kind: "event", date: goal.date }
    : { kind: "focus", focus: goal.focus, weeks: goal.weeks };
}

function ftpOf({ ftp, overrides }: CreationBuildInput): number | null {
  switch (overrides.ftp?.kind) {
    case undefined:
    case "intervals-ftp":
      return ftp;
    case "eftp":
    case "typed":
      return overrides.ftp.watts;
    case "test-first":
    case "by-feel":
      return null;
  }
}

export function athleteCardOf(input: CreationBuildInput): AthleteCard {
  const { week, limits, overrides } = input;
  return {
    weeklyMinutesLimit: week.weeklyHoursLimit * 60,
    longestRideMinutes: week.longestWorkoutHours * 60,
    rideDays:
      week.mode === "fixed"
        ? { kind: "chosen", weekdays: week.usableWeekdays.map(weekday) }
        : { kind: "flexible" },
    rules: limits.rules.map(ruleOf),
    maxHardSessionsPerWeek: overrides.maxHardSessionsPerWeek ?? null,
    goal: goalOf(input.goal),
    recentRiding: week.baseline,
    ftpWatts: ftpOf(input),
    today: input.today,
    ...(overrides.start === undefined ? {} : { chosenStart: overrides.start }),
    weekStartsOn: weekday(input.firstDay),
    testFirst: overrides.ftp?.kind === "test-first",
  };
}

function targetOf(target: WorkoutStep["target"]): StepTarget {
  switch (target.kind) {
    case "steady":
      return { kind: "steady", percent: target.percent };
    case "range":
      return { kind: "range", low: target.low, high: target.high };
    case "ramp":
      return { kind: "ramp", from: target.from, to: target.to };
    case "max":
      return { kind: "all-out" };
  }
}

function stepOf(step: WorkoutStep): PlanStep {
  return { minutes: step.seconds / 60, target: targetOf(step.target) };
}

function stepsOf(blocks: readonly WorkoutBlock[]): PlanStep[] {
  return blocks.flatMap((block) =>
    block.kind === "step"
      ? [stepOf(block.step)]
      : Array.from({ length: block.times }, () => block.steps.map(stepOf)).flat(),
  );
}

function roleOf(workout: DraftWorkout): SessionRole {
  if (workout.kind === "event") return "event";
  if (workout.kind === "ftp-test") return "fitness-test";
  return workout.pinned ? "group-ride" : "training";
}

function sessionOf(workout: DraftWorkout): PlanSession {
  const role = roleOf(workout);
  return {
    id: workout.id,
    name: workout.name,
    role,
    date: workout.date,
    minutes: workout.minutes,
    steps: workout.content === undefined ? null : stepsOf(workout.content.blocks),
    statedEffort: role === "group-ride" ? (workout.kind === "hard" ? "hard" : "easy") : null,
    claimedPurpose: workout.content?.why ?? null,
  };
}

function weekOf(week: DraftWeek): PlanWeek {
  return {
    number: week.number,
    start: week.start,
    end: week.end,
    sessions: week.workouts.map(sessionOf),
    claimedPhase: week.phase?.emphasis ?? null,
    claimedEasier: week.phase?.easier ?? null,
  };
}

function titleOf(goal: CreationDraft["goal"]): string {
  if (goal.kind === "event") return goal.name;
  return goal.kind === "focus" ? goal.focus : (goal.outcome ?? goal.kind);
}

export function planOf(draft: CreationDraft): ScorecardPlan {
  return { title: titleOf(draft.goal), weeks: draft.weeks.map(weekOf) };
}
