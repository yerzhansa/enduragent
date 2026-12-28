import type { WorkTargetType } from "../hard-session-type.js";
import { judged, notApplicable, weekPlace } from "../outcome.js";
import type { PlanCheck, Violation } from "../result.js";
import type { Threshold, Thresholds } from "../thresholds/index.js";
import { reaches, shownOutside } from "./amounts.js";
import {
  holdsAnUnclearRide,
  planFactsOf,
  STEPS_OF_HARD_RIDES,
  type WeekFacts,
} from "./plan-facts.js";

const WORK_IN_A_PHASE: ReadonlyMap<string, readonly WorkTargetType[]> = new Map([
  ["threshold", ["sweet-spot", "threshold", "over-under"]],
  ["vo2max", ["vo2max", "anaerobic"]],
]);

interface Label {
  readonly violation: Violation | null;
  readonly missing: string | null;
}

const TRUE_LABEL: Label = { violation: null, missing: null };

function lightLabelOf({ week }: WeekFacts, { structure }: Thresholds) {
  if (week.claimedEasier === true || week.claimedPhase === "recovery")
    return { text: "easier", lighterFrom: structure.lightWeekBelowLoading };
  return week.claimedPhase === "taper"
    ? { text: "taper", lighterFrom: structure.taperStepFrom }
    : null;
}

function lightWeek(
  { week, percentBelowLoading }: WeekFacts,
  text: string,
  { value, unit, source }: Threshold,
): Label {
  if (percentBelowLoading === null)
    return {
      violation: null,
      missing: `a loading week before week ${week.number}, which the plan calls ${text}`,
    };
  if (reaches(percentBelowLoading, value)) return TRUE_LABEL;
  return {
    violation: {
      place: weekPlace(week),
      problem: `the plan calls the week ${text}, but it cuts too few of the minutes of the loading week before it`,
      ...shownOutside(percentBelowLoading, { atLeast: value }),
      unit,
      source,
    },
    missing: null,
  };
}

function phaseWithout(facts: WeekFacts, phase: string, thresholds: Thresholds): Violation {
  const found = [...new Set(facts.keySessions.map(({ type }) => type))].sort();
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
  if (light !== null)
    return facts.hasOnlyOwnRides ? TRUE_LABEL : lightWeek(facts, light.text, light.lighterFrom);
  const phase = facts.week.claimedPhase;
  if (phase === null || facts.kind !== "loading") return null;
  const work = WORK_IN_A_PHASE.get(phase);
  if (work === undefined)
    return { violation: null, missing: `what a week of the phase "${phase}" holds` };
  if (facts.keySessions.some(({ type }) => work.includes(type))) return TRUE_LABEL;
  return holdsAnUnclearRide([facts])
    ? { violation: null, missing: STEPS_OF_HARD_RIDES }
    : { violation: phaseWithout(facts, phase, thresholds), missing: null };
}

export const labelsMatchContent: PlanCheck = {
  id: "labels-match-content",
  tier: "quality",
  safety: false,
  statement:
    "A week holds what its label says: an easier week is at least 30 percent lighter than the loading week before it, a taper week at least 15 percent, and a loading week of a threshold or VO2max phase has a key session of that kind. A week with nothing but the athlete's own group rides may be called easier or taper. Other labels have no rule yet.",
  run: (plan, athlete, thresholds) => {
    const labels = planFactsOf(plan, athlete, thresholds).weeks.flatMap(
      (facts) => labelOf(facts, thresholds) ?? [],
    );
    if (labels.length === 0) return notApplicable("The plan gives its weeks no label.");
    const missing = [...new Set(labels.flatMap((label) => label.missing ?? []))];
    return judged(
      labels.flatMap(({ violation }) => violation ?? []),
      labels.length,
      missing.length === 0 ? null : missing.join(", and "),
    );
  },
};
