import type { PlanSession, PlanStep, StepTarget } from "./plan.js";
import type { Thresholds } from "./thresholds/index.js";

export const POWER_ZONES = [
  "recovery",
  "endurance",
  "tempo",
  "threshold",
  "vo2max",
  "anaerobic",
] as const;

export type PowerZone = (typeof POWER_ZONES)[number];

export type ZoneMinutes = Readonly<Record<PowerZone, number>>;

export type SessionEffort = "hard" | "not-hard" | "event" | "unknown";

export interface SessionLoad {
  readonly load: number;
  readonly estimated: boolean;
}

export interface PowerSpan {
  readonly from: number;
  readonly to: number;
}

export function spanOf(target: StepTarget, { intensity }: Thresholds): PowerSpan {
  switch (target.kind) {
    case "steady":
      return { from: target.percent, to: target.percent };
    case "range": {
      const middle = (target.low + target.high) / 2;
      return { from: middle, to: middle };
    }
    case "ramp":
      return { from: target.from, to: target.to };
    case "all-out":
      return { from: intensity.allOutPercent.value, to: intensity.allOutPercent.value };
  }
}

function zoneTops({ intensity }: Thresholds): readonly number[] {
  return [
    intensity.recoveryUpTo.value,
    intensity.enduranceUpTo.value,
    intensity.tempoUpTo.value,
    intensity.thresholdUpTo.value,
    intensity.vo2maxUpTo.value,
    Number.POSITIVE_INFINITY,
  ];
}

function shareBetween(span: PowerSpan, bottom: number, top: number): number {
  const low = Math.min(span.from, span.to);
  const high = Math.max(span.from, span.to);
  if (low === high) return low > bottom && low <= top ? 1 : 0;
  return Math.max(0, Math.min(high, top) - Math.max(low, bottom)) / (high - low);
}

export function minutesBetween(
  steps: readonly PlanStep[],
  bottom: number,
  top: number,
  thresholds: Thresholds,
): number {
  return steps.reduce(
    (sum, step) => sum + step.minutes * shareBetween(spanOf(step.target, thresholds), bottom, top),
    0,
  );
}

export function zoneMinutesOf(steps: readonly PlanStep[], thresholds: Thresholds): ZoneMinutes {
  const tops = zoneTops(thresholds);
  const minutesIn = (zone: PowerZone) => {
    const index = POWER_ZONES.indexOf(zone);
    const bottom = index === 0 ? Number.NEGATIVE_INFINITY : tops[index - 1];
    return minutesBetween(steps, bottom, tops[index], thresholds);
  };
  return {
    recovery: minutesIn("recovery"),
    endurance: minutesIn("endurance"),
    tempo: minutesIn("tempo"),
    threshold: minutesIn("threshold"),
    vo2max: minutesIn("vo2max"),
    anaerobic: minutesIn("anaerobic"),
  };
}

export function hardMinutesOf(steps: readonly PlanStep[], thresholds: Thresholds): number {
  const { tempo, threshold, vo2max, anaerobic } = zoneMinutesOf(steps, thresholds);
  return Math.round((tempo + threshold + vo2max + anaerobic) * 60) / 60;
}

export function effortOf(session: PlanSession, thresholds: Thresholds): SessionEffort {
  if (session.role === "event") return "event";
  if (session.steps !== null) {
    const enough = thresholds.intensity.hardSessionMinutes.value;
    return hardMinutesOf(session.steps, thresholds) >= enough ? "hard" : "not-hard";
  }
  if (session.statedEffort === null) return "unknown";
  return session.statedEffort === "hard" ? "hard" : "not-hard";
}

function meanWeightedPower({ from, to }: PowerSpan, power: number): number {
  return from === to
    ? from ** power
    : (to ** (power + 1) - from ** (power + 1)) / ((power + 1) * (to - from));
}

export function loadAt(percent: number, minutes: number): number {
  return (minutes / 60) * (percent / 100) ** 2 * 100;
}

export function percentWithoutSteps(effort: SessionEffort, { intensity }: Thresholds): number {
  switch (effort) {
    case "hard":
      return intensity.hardRideWithoutSteps.value;
    case "event":
      return intensity.eventWithoutSteps.value;
    case "not-hard":
    case "unknown":
      return intensity.easyRideWithoutSteps.value;
  }
}

export function loadOf(session: PlanSession, thresholds: Thresholds): SessionLoad {
  if (session.steps === null) {
    const percent = percentWithoutSteps(effortOf(session, thresholds), thresholds);
    return { load: loadAt(percent, session.minutes), estimated: true };
  }
  const minutes = session.steps.reduce((sum, step) => sum + step.minutes, 0);
  if (minutes === 0) return { load: 0, estimated: false };
  const power = thresholds.intensity.weightedPowerExponent.value;
  const weighted = session.steps.reduce(
    (sum, step) => sum + step.minutes * meanWeightedPower(spanOf(step.target, thresholds), power),
    0,
  );
  const percent = (weighted / minutes) ** (1 / power);
  return { load: loadAt(percent, minutes), estimated: false };
}
