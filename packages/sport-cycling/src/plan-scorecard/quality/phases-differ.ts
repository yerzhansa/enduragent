import type { WorkTargetType } from "../hard-session-type.js";
import { judged, notApplicable, notMeasurable, weekPlace } from "../outcome.js";
import type { PlanCheck, Violation } from "../result.js";
import type { Thresholds } from "../thresholds/index.js";
import { reaches, shownOutside, sum, weekList } from "./amounts.js";
import {
  holdsAnUnclearRide,
  planFactsOf,
  STEPS_OF_HARD_RIDES,
  type WeekFacts,
} from "./plan-facts.js";

type Weeks = readonly WeekFacts[];
type Mix = ReadonlyMap<WorkTargetType, number>;

function mixOf(weeks: Weeks): Mix {
  const sessions = weeks.flatMap(({ keySessions }) => keySessions);
  const total = sum(sessions.map(({ hardMinutes }) => hardMinutes));
  const shares = new Map<WorkTargetType, number>();
  for (const { type, hardMinutes } of sessions)
    shares.set(type, (shares.get(type) ?? 0) + (hardMinutes * 100) / total);
  return shares;
}

function percentMoved(early: Mix, late: Mix): number {
  const types = new Set([...early.keys(), ...late.keys()]);
  const gains = [...types].map((type) =>
    Math.max(0, (late.get(type) ?? 0) - (early.get(type) ?? 0)),
  );
  return late.size === 0 ? 100 : sum(gains);
}

function mainTypesOf(mix: Mix): WorkTargetType[] {
  const most = Math.max(0, ...mix.values());
  return [...mix].filter(([, share]) => reaches(share, most)).map(([type]) => type);
}

function hasNewKindOrLead(early: Mix, late: Mix): boolean {
  const types = new Set([...early.keys(), ...late.keys()]);
  const lead = mainTypesOf(late);
  return (
    [...types].some((type) => !early.has(type) || !late.has(type)) ||
    !mainTypesOf(early).some((type) => lead.includes(type))
  );
}

function sameWork(first: Weeks, last: Weeks, { quality }: Thresholds): Violation | null {
  const { phaseMixShiftFrom, fewestHardTypes } = quality;
  const [early, late] = [mixOf(first), mixOf(last)];
  const moved = percentMoved(early, late);
  const textOf = (weeks: Weeks, mix: Mix) =>
    `${weekList(weeks.map(({ week }) => week.number))} (${mix.size === 0 ? "none" : [...mix.keys()].sort().join(" and ")})`;
  const between = `between ${textOf(first, early)} and ${textOf(last, late)}`;
  const { source } = phaseMixShiftFrom;
  if (!reaches(moved, phaseMixShiftFrom.value))
    return {
      place: weekPlace(last[0].week),
      problem: `too few of the hard minutes move to another kind of work ${between}`,
      ...shownOutside(moved, { atLeast: phaseMixShiftFrom.value }),
      unit: phaseMixShiftFrom.unit,
      source,
    };
  if (hasNewKindOrLead(early, late)) return null;
  return {
    place: weekPlace(last[0].week),
    problem: `no kind of key session enters, leaves or takes the lead ${between}`,
    measured: 0,
    expected: { atLeast: 1 },
    unit: fewestHardTypes.unit,
    source,
  };
}

const hasKeySessions = (weeks: Weeks) => weeks.some(({ keySessions }) => keySessions.length > 0);

export const phasesDiffer: PlanCheck = {
  id: "phases-differ",
  tier: "quality",
  safety: false,
  statement:
    "The plan does not keep the same mix of key sessions. Two neighbouring phases, or the first and the last third of the loading weeks, hold other work: a quarter of the hard minutes moves to another kind, and a kind enters, leaves or takes the lead.",
  run: (plan, athlete, thresholds) => {
    const { phasesFrom, partsOfAPlan } = thresholds.quality;
    if (plan.weeks.length < phasesFrom.value)
      return notApplicable(`The plan is shorter than ${phasesFrom.value} weeks.`);
    const { loading, phases } = planFactsOf(plan, athlete, thresholds);
    if (loading.length < 2) return notApplicable("The plan has fewer than two loading weeks.");
    const isKnown = (weeks: Weeks) => hasKeySessions(weeks) && !holdsAnUnclearRide(weeks);
    const neighboursDiffer = phases.slice(1).some((phase, index) => {
      const before = phases[index];
      return isKnown(before) && isKnown(phase) && sameWork(before, phase, thresholds) === null;
    });
    if (neighboursDiffer) return judged([], loading.length);
    if (holdsAnUnclearRide(loading)) return notMeasurable(STEPS_OF_HARD_RIDES);
    const size = Math.max(1, Math.floor(loading.length / partsOfAPlan.value));
    const [first, last] = [loading.slice(0, size), loading.slice(-size)];
    if (!hasKeySessions([...first, ...last]))
      return notApplicable("Neither the first nor the last third has a key session.");
    const violation = sameWork(first, last, thresholds);
    return judged(violation === null ? [] : [violation], loading.length);
  },
};
