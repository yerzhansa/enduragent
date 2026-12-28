import { judged, notApplicable, weekPlace } from "../outcome.js";
import type { PlanCheck } from "../result.js";
import type { WorkTargetType } from "../hard-session-type.js";
import { reaches, shownPercent, sum, weekList } from "./amounts.js";
import { planFactsOf, STEPS_OF_HARD_RIDES, type WeekFacts } from "./plan-facts.js";

type Mix = ReadonlyMap<WorkTargetType, number>;

function mixOf(weeks: readonly WeekFacts[]): Mix {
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

function mainTypeOf(mix: Mix): WorkTargetType | null {
  const [main] = [...mix].sort(([, left], [, right]) => right - left);
  return main?.[0] ?? null;
}

const kindsText = (mix: Mix) => (mix.size === 0 ? "none" : [...mix.keys()].join(" and "));

export const phasesDiffer: PlanCheck = {
  id: "phases-differ",
  tier: "quality",
  safety: false,
  statement:
    "The key sessions of the last third of the loading weeks are other work than those of the first third: a quarter of the hard minutes moves to another kind, and a kind enters, leaves or takes the lead.",
  run: (plan, athlete, thresholds) => {
    const { phasesFrom, partsOfAPlan, phaseMixShiftFrom, fewestHardTypes } = thresholds.quality;
    if (plan.weeks.length < phasesFrom.value)
      return notApplicable(`The plan is shorter than ${phasesFrom.value} weeks.`);
    const { loading } = planFactsOf(plan, athlete, thresholds);
    if (loading.length < 2) return notApplicable("The plan has fewer than two loading weeks.");
    const size = Math.max(1, Math.floor(loading.length / partsOfAPlan.value));
    const [first, last] = [loading.slice(0, size), loading.slice(-size)];
    const [early, late] = [mixOf(first), mixOf(last)];
    if (early.size + late.size === 0)
      return notApplicable("Neither the first nor the last third has a key session.");
    if ([...first, ...last].some(({ hasHardRideWithoutSteps }) => hasHardRideWithoutSteps))
      return judged([], loading.length, STEPS_OF_HARD_RIDES);
    const moved = percentMoved(early, late);
    const thirds = [first, last].map((weeks) => weekList(weeks.map(({ week }) => week.number)));
    const place = weekPlace(last[0].week);
    if (!reaches(moved, phaseMixShiftFrom.value))
      return judged(
        [
          {
            place,
            problem: `the key sessions of ${thirds[1]} (${kindsText(late)}) are the same kind of work as those of ${thirds[0]} (${kindsText(early)})`,
            measured: shownPercent(moved),
            expected: { atLeast: phaseMixShiftFrom.value },
            unit: phaseMixShiftFrom.unit,
            source: phaseMixShiftFrom.source,
          },
        ],
        loading.length,
      );
    const changed = [...early.keys(), ...late.keys()].some(
      (type) => !early.has(type) || !late.has(type),
    );
    if (changed || mainTypeOf(early) !== mainTypeOf(late)) return judged([], loading.length);
    return judged(
      [
        {
          place,
          problem: `no kind of key session enters, leaves or takes the lead between ${thirds[0]} and ${thirds[1]}`,
          measured: 0,
          expected: { atLeast: 1 },
          unit: fewestHardTypes.unit,
          source: phaseMixShiftFrom.source,
        },
      ],
      loading.length,
    );
  },
};
