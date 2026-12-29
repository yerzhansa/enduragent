import type { AthleteCard } from "../athlete.js";
import { hardSessionTypeOf, isWorkType, type WorkTargetType } from "../hard-session-type.js";
import { minutesBetween, spanOf } from "../intensity.js";
import type { PlanSession, PlanStep, PlanWeek } from "../plan.js";
import { isAthletesOwn, type PlacedSession } from "../sessions.js";
import type { Thresholds } from "../thresholds/index.js";
import { exceeds, reaches, stepBetween, sum } from "./amounts.js";

interface Dose {
  readonly type: WorkTargetType;
  readonly hardMinutes: number;
  readonly intervalMinutes: number;
  readonly targetPercent: number;
  readonly hasOneSteadyTarget: boolean;
  readonly restMinutes: number;
  readonly startsAfterMinutes: number;
}

export interface KeySession extends PlacedSession, Dose {}

function hardPartOf(step: PlanStep, thresholds: Thresholds) {
  const easyUpTo = thresholds.intensity.enduranceUpTo.value;
  const { from, to } = spanOf(step.target, thresholds);
  const minutes = minutesBetween([step], easyUpTo, Number.POSITIVE_INFINITY, thresholds);
  const percent = (Math.max(Math.min(from, to), easyUpTo) + Math.max(from, to)) / 2;
  return { minutes, percent };
}

interface WorkedStep {
  readonly step: PlanStep;
  readonly hard: ReturnType<typeof hardPartOf>;
}

function haveOneSteadyTarget(parts: readonly WorkedStep[], thresholds: Thresholds): boolean {
  const steady = parts.filter(({ step: { target } }) => {
    const { from, to } = spanOf(target, thresholds);
    return target.kind !== "all-out" && from === to;
  });
  const minutesAt = (percent: number) =>
    sum(steady.filter(({ hard }) => hard.percent === percent).map(({ hard }) => hard.minutes));
  const enough =
    (sum(parts.map(({ hard }) => hard.minutes)) * thresholds.quality.steadyShareFrom.value) / 100;
  return steady.some(({ hard }) => reaches(minutesAt(hard.percent), enough));
}

function doseOf(steps: readonly PlanStep[], type: WorkTargetType, thresholds: Thresholds): Dose {
  const parts = steps.map((step) => ({ step, hard: hardPartOf(step, thresholds) }));
  const isHard = parts.map(({ hard }) => hard.minutes > 0);
  const intervals = isHard.filter((hard, index) => hard && isHard[index - 1] !== true).length;
  const hardMinutes = sum(parts.map(({ hard }) => hard.minutes));
  const between = parts.slice(isHard.indexOf(true), isHard.lastIndexOf(true) + 1);
  const rest = sum(between.map(({ step, hard }) => (hard.minutes > 0 ? 0 : step.minutes)));
  return {
    type,
    hardMinutes,
    intervalMinutes: hardMinutes / intervals,
    targetPercent: sum(parts.map(({ hard }) => hard.minutes * hard.percent)) / hardMinutes,
    hasOneSteadyTarget: type !== "over-under" && haveOneSteadyTarget(parts, thresholds),
    restMinutes: intervals > 1 ? rest / (intervals - 1) : 0,
    startsAfterMinutes: sum(steps.slice(0, isHard.indexOf(true)).map(({ minutes }) => minutes)),
  };
}

function keySessionOf(
  week: PlanWeek,
  session: PlanSession,
  thresholds: Thresholds,
): KeySession | null {
  if (session.role === "fitness-test") return null;
  const type = hardSessionTypeOf(session, thresholds);
  if (type === null || !isWorkType(type) || session.steps === null) return null;
  return { week, session, ...doseOf(session.steps, type, thresholds) };
}

export function plannedSessionsIn(week: PlanWeek, athlete: AthleteCard): PlanSession[] {
  return week.sessions.filter((session) => !isAthletesOwn(session, athlete));
}

export function trainingIn(week: PlanWeek, athlete: AthleteCard): PlanSession[] {
  return week.sessions.filter(
    (session) => session.role !== "event" || !isAthletesOwn(session, athlete),
  );
}

export function keySessionsIn(
  week: PlanWeek,
  athlete: AthleteCard,
  thresholds: Thresholds,
): KeySession[] {
  return plannedSessionsIn(week, athlete).flatMap(
    (session) => keySessionOf(week, session, thresholds) ?? [],
  );
}

const targetMoves = (from: number, to: number, { quality }: Thresholds) =>
  exceeds(to - from, quality.targetMovesAbove.value);

const hasTheSameAmounts = (before: Dose, after: Dose, thresholds: Thresholds): boolean =>
  stepBetween(before.hardMinutes, after.hardMinutes, thresholds) === "same" &&
  stepBetween(before.intervalMinutes, after.intervalMinutes, thresholds) === "same" &&
  !targetMoves(before.targetPercent, after.targetPercent, thresholds) &&
  !targetMoves(after.targetPercent, before.targetPercent, thresholds);

export const isSameDose = (before: Dose, after: Dose, thresholds: Thresholds): boolean =>
  before.type === after.type && hasTheSameAmounts(before, after, thresholds);

export function isSameSession(before: Dose, after: Dose, thresholds: Thresholds): boolean {
  const areBothSteady = before.hasOneSteadyTarget && after.hasOneSteadyTarget;
  return (
    (before.type === after.type || areBothSteady) && hasTheSameAmounts(before, after, thresholds)
  );
}

export function isDoneBefore(earlier: Dose, later: Dose, thresholds: Thresholds): boolean {
  const { laterInTheRideFrom } = thresholds.quality;
  return (
    isSameSession(earlier, later, thresholds) &&
    stepBetween(earlier.restMinutes, later.restMinutes, thresholds) !== "down" &&
    !reaches(later.startsAfterMinutes - earlier.startsAfterMinutes, laterInTheRideFrom.value)
  );
}

export function growsFrom(before: Dose, after: Dose, thresholds: Thresholds): boolean {
  const minutes = stepBetween(before.hardMinutes, after.hardMinutes, thresholds);
  const isEasierKind =
    before.type !== after.type &&
    targetMoves(after.targetPercent, before.targetPercent, thresholds);
  return (
    !isEasierKind &&
    minutes !== "down" &&
    (minutes === "up" ||
      stepBetween(before.intervalMinutes, after.intervalMinutes, thresholds) === "up" ||
      targetMoves(before.targetPercent, after.targetPercent, thresholds))
  );
}
