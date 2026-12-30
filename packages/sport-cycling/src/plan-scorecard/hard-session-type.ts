import { effortOf, minutesBetween, spanOf } from "./intensity.js";
import type { PlanSession, PlanStep } from "./plan.js";
import type { Thresholds } from "./thresholds/index.js";

export type WorkTargetType =
  | "tempo"
  | "sweet-spot"
  | "threshold"
  | "over-under"
  | "vo2max"
  | "anaerobic";

export type HardSessionType = WorkTargetType | "test" | "not-stated";

export function isWorkType(type: HardSessionType): type is WorkTargetType {
  return type !== "test" && type !== "not-stated";
}

function overUnderMinutes(steps: readonly PlanStep[], thresholds: Thresholds): number {
  const crosses = thresholds.structure.overUnderCrosses.value;
  const easyUpTo = thresholds.intensity.enduranceUpTo.value;
  const side = steps.map((step) => {
    const { from, to } = spanOf(step.target, thresholds);
    if (step.target.kind === "all-out" || Math.min(from, to) <= easyUpTo) return null;
    const middle = (from + to) / 2;
    return middle === crosses ? null : middle > crosses ? "over" : "under";
  });
  const changesAt = (index: number) =>
    side[index] !== null &&
    [side[index - 1], side[index + 1]].some(
      (next) => next !== undefined && next !== null && next !== side[index],
    );
  return steps.reduce((sum, { minutes }, index) => sum + (changesAt(index) ? minutes : 0), 0);
}

function workTypeOf(steps: readonly PlanStep[], thresholds: Thresholds): WorkTargetType {
  const { intensity, structure } = thresholds;
  const paced = steps.filter(({ target }) => target.kind !== "all-out");
  const allOut = steps
    .filter(({ target }) => target.kind === "all-out")
    .reduce((sum, { minutes }) => sum + minutes, 0);
  const between = (bottom: number, top: number) => minutesBetween(paced, bottom, top, thresholds);
  const overUnders = overUnderMinutes(steps, thresholds);
  const hard = allOut + between(intensity.enduranceUpTo.value, Number.POSITIVE_INFINITY);
  if (overUnders * 100 > hard * structure.overUnderShareAbove.value) return "over-under";
  const hardestFirst: readonly (readonly [WorkTargetType, number])[] = [
    ["anaerobic", allOut + between(intensity.vo2maxUpTo.value, Number.POSITIVE_INFINITY)],
    ["vo2max", between(intensity.thresholdUpTo.value, intensity.vo2maxUpTo.value)],
    ["threshold", between(structure.sweetSpotSessionUpTo.value, intensity.thresholdUpTo.value)],
    ["sweet-spot", between(structure.tempoSessionUpTo.value, structure.sweetSpotSessionUpTo.value)],
    ["tempo", between(intensity.enduranceUpTo.value, structure.tempoSessionUpTo.value)],
  ];
  return hardestFirst.reduce((most, next) => (next[1] > most[1] ? next : most))[0];
}

export function hardSessionTypeOf(
  session: PlanSession,
  thresholds: Thresholds,
): HardSessionType | null {
  if (effortOf(session, thresholds) !== "hard") return null;
  if (session.steps === null) return "not-stated";
  const isTest = session.steps.some(
    ({ minutes, target }) =>
      target.kind === "all-out" && minutes >= thresholds.intensity.hardSessionMinutes.value,
  );
  return isTest ? "test" : workTypeOf(session.steps, thresholds);
}
