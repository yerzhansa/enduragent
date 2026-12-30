import { plansPerFinding, type RunSummary } from "./athlete-run.js";
import { PROMISE_FINDINGS } from "./promise-findings.js";

export const SHARE_RUN = { seed: 1674, athletes: 200_000, withoutPlan: 461 } as const;

const FALSE_ALARMS_PER_FINDING = 1e-6;

export const HOW_THE_LIMIT_IS_SET = `Each limit comes from a run of ${SHARE_RUN.athletes} athletes with seed ${SHARE_RUN.seed}. Chance alone passes it once in a million runs, counting the chance in that run too, so a red run means the planner changed. After a change that is meant, run the random command with --seed ${SHARE_RUN.seed} --count ${SHARE_RUN.athletes} and copy its counts to SHARE_RUN and to each plansInShareRun.`;

export const LOST_PLANS = "no-plan";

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

export function tooOftenIn(summary: RunSummary): TooOften[] {
  const { athletes, failures, withoutPlan } = summary;
  const found = plansPerFinding(failures);
  return [
    ...PROMISE_FINDINGS.map(({ id, plansInShareRun }) => ({
      finding: id,
      plans: found.get(id) ?? 0,
      atMost: mostPlansIn(athletes, plansInShareRun),
    })),
    { finding: LOST_PLANS, plans: withoutPlan.length, atMost: mostWithoutPlanIn(athletes) },
  ].filter(({ plans, atMost }) => plans > atMost);
}
