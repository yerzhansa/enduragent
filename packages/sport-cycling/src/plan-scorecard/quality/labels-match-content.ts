import type { WorkTargetType } from "../hard-session-type.js";
import { judged, notApplicable, weekPlace } from "../outcome.js";
import type { PlanCheck, Violation } from "../result.js";
import type { Threshold, Thresholds } from "../thresholds/index.js";
import { reaches, shownPercent } from "./amounts.js";
import { planFactsOf, STEPS_OF_HARD_RIDES, type WeekFacts } from "./plan-facts.js";

const WORK_IN_A_PHASE: ReadonlyMap<string, readonly WorkTargetType[]> = new Map([
  ["threshold", ["sweet-spot", "threshold", "over-under"]],
  ["vo2max", ["vo2max", "anaerobic"]],
]);

interface Label {
  readonly facts: WeekFacts;
  readonly isUnclear: boolean;
  readonly violation: Violation | null;
}

function lightLabelOf({ week }: WeekFacts, { quality, structure }: Thresholds) {
  if (week.claimedEasier === true || week.claimedPhase === "recovery")
    return { text: "easier", lighterFrom: structure.lightWeekBelowLoading };
  return week.claimedPhase === "taper"
    ? { text: "taper", lighterFrom: quality.longEventFirstCutFrom }
    : null;
}

function lightWeekViolation(
  facts: WeekFacts,
  percentLighter: number,
  text: string,
  { value, unit, source }: Threshold,
): Violation | null {
  if (reaches(percentLighter, value)) return null;
  return {
    place: weekPlace(facts.week),
    problem: `the plan calls the week ${text}, but it is not that much lighter than the loading week before it`,
    measured: shownPercent(percentLighter),
    expected: { atLeast: value },
    unit,
    source,
  };
}

function phaseWorkViolation(facts: WeekFacts, phase: string, thresholds: Thresholds): Violation {
  const found = [...new Set(facts.keySessions.map(({ type }) => type))];
  const holds = found.length === 0 ? "no key session" : `only ${found.join(" and ")} work`;
  return {
    place: weekPlace(facts.week),
    problem: `the plan calls the phase ${phase}, but the week has ${holds}`,
    measured: 0,
    expected: { atLeast: 1 },
    unit: "sessions",
    source: thresholds.structure.sweetSpotSessionUpTo.source,
  };
}

function labelOf(facts: WeekFacts, thresholds: Thresholds): Label | null {
  const light = lightLabelOf(facts, thresholds);
  if (light !== null) {
    if (facts.percentBelowLoading === null) return null;
    const { text, lighterFrom } = light;
    const violation = lightWeekViolation(facts, facts.percentBelowLoading, text, lighterFrom);
    return { facts, isUnclear: false, violation };
  }
  const phase = facts.week.claimedPhase ?? "";
  const work = WORK_IN_A_PHASE.get(phase);
  if (work === undefined || facts.kind !== "loading") return null;
  if (facts.keySessions.some(({ type }) => work.includes(type)))
    return { facts, isUnclear: false, violation: null };
  if (facts.hasHardRideWithoutSteps) return { facts, isUnclear: true, violation: null };
  return {
    facts,
    isUnclear: false,
    violation: phaseWorkViolation(facts, phase, thresholds),
  };
}

export const labelsMatchContent: PlanCheck = {
  id: "labels-match-content",
  tier: "quality",
  safety: false,
  statement:
    "A week holds what its label says: an easier week is at least 30 percent lighter than the loading week before it, a taper week at least 15 percent, and a loading week of a threshold or VO2max phase has a key session of that kind.",
  run: (plan, athlete, thresholds) => {
    const labels = planFactsOf(plan, athlete, thresholds).weeks.flatMap(
      (facts) => labelOf(facts, thresholds) ?? [],
    );
    if (labels.length === 0)
      return notApplicable("The plan has no label that says what a week holds.");
    return judged(
      labels.flatMap(({ violation }) => violation ?? []),
      labels.length,
      labels.some(({ isUnclear }) => isUnclear) ? STEPS_OF_HARD_RIDES : null,
    );
  },
};
