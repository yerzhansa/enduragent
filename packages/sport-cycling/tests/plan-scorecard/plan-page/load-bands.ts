import { loadOf, minutesBetween, spanOf } from "../../../src/plan-scorecard/intensity.js";
import type { PlanSession, PlanStep } from "../../../src/plan-scorecard/plan.js";
import { sum } from "../../../src/plan-scorecard/quality/amounts.js";
import { PROVISIONAL_THRESHOLDS } from "../../../src/plan-scorecard/thresholds/index.js";

export const BANDS = ["easy", "moderate", "hard", "estimated"] as const;

export type Band = (typeof BANDS)[number];

export type LoadPerBand = Readonly<Record<Band, number>>;

const { enduranceUpTo, thresholdUpTo } = PROVISIONAL_THRESHOLDS.intensity;
const NO_BOTTOM = Number.NEGATIVE_INFINITY;
const NO_TOP = Number.POSITIVE_INFINITY;

function costBetween(steps: readonly PlanStep[], bottom: number, top: number): number {
  return sum(
    steps.map((step) => {
      const { from, to } = spanOf(step.target, PROVISIONAL_THRESHOLDS);
      const low = Math.max(Math.min(from, to), bottom);
      const high = Math.min(Math.max(from, to), top);
      const meanSquare = (low * low + low * high + high * high) / 3;
      return minutesBetween([step], bottom, top, PROVISIONAL_THRESHOLDS) * meanSquare;
    }),
  );
}

export function loadPerBandOf(session: PlanSession): LoadPerBand {
  const { load } = loadOf(session, PROVISIONAL_THRESHOLDS);
  if (session.steps === null) return { easy: 0, moderate: 0, hard: 0, estimated: load };
  const allOut = session.steps.filter(({ target }) => target.kind === "all-out");
  const paced = session.steps.filter(({ target }) => target.kind !== "all-out");
  const easy = costBetween(paced, NO_BOTTOM, enduranceUpTo.value);
  const moderate = costBetween(paced, enduranceUpTo.value, thresholdUpTo.value);
  const hard =
    costBetween(paced, thresholdUpTo.value, NO_TOP) + costBetween(allOut, NO_BOTTOM, NO_TOP);
  const all = easy + moderate + hard;
  const share = (cost: number) => (all === 0 ? 0 : (load * cost) / all);
  return { easy: share(easy), moderate: share(moderate), hard: share(hard), estimated: 0 };
}
