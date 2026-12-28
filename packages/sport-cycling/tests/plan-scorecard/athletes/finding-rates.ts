import { PROMISE_FINDINGS } from "./promise-findings.js";

export const SHARE_RUN = { seed: 1674, athletes: 200_000, withoutPlan: 461 } as const;

const FALSE_ALARMS_PER_FINDING = 1e-6;

export const HOW_THE_LIMIT_IS_SET = `Each limit comes from a run of ${SHARE_RUN.athletes} athletes with seed ${SHARE_RUN.seed}. Chance alone passes it once in a million runs, counting the chance in that run too, so a red run means the planner changed.`;

export interface TooOften {
  readonly finding: string;
  readonly plans: number;
  readonly atMost: number;
}

export function mostPlansIn(athletes: number, plansInShareRun: number): number {
  const seen = plansInShareRun + 1;
  const part = athletes / (athletes + SHARE_RUN.athletes);
  let logChance = seen * Math.log1p(-part);
  let covered = Math.exp(logChance);
  let plans = 0;
  while (covered < 1 - FALSE_ALARMS_PER_FINDING) {
    plans += 1;
    logChance += Math.log(((seen + plans - 1) / plans) * part);
    covered += Math.exp(logChance);
  }
  return plans;
}

export function mostWithoutPlanIn(athletes: number): number {
  return mostPlansIn(athletes, SHARE_RUN.withoutPlan);
}

export function findingsTooOften(
  plansPerFinding: ReadonlyMap<string, number>,
  athletes: number,
): TooOften[] {
  return PROMISE_FINDINGS.flatMap(({ id, plansInShareRun }) => {
    const plans = plansPerFinding.get(id) ?? 0;
    const atMost = mostPlansIn(athletes, plansInShareRun);
    return plans > atMost ? [{ finding: id, plans, atMost }] : [];
  });
}
