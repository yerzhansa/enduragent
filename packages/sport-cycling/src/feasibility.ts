import type { ExperienceLevel } from "./schemas.js";

export interface FeasibilityInput {
  currentFtp?: number;
  targetFtp?: number;
  targetWkg?: number;
  currentWeightKg?: number;
  experienceLevel: ExperienceLevel;
}

export interface FeasibilityResult {
  severity: "warning" | "ambitious";
  gapPercentage: number;
  realisticMilestone: string;
  estimatedCycles: number;
  coachMessage: string;
  enricherHint: string;
}

export type FeasibilityNeed = "currentFtp" | "currentWeightKg";

export interface UncheckedTarget {
  readonly target: string;
  readonly missing: readonly FeasibilityNeed[];
}

export type FeasibilityCheck =
  | { readonly status: "no-goal" }
  | { readonly status: "not-checked"; readonly unchecked: readonly UncheckedTarget[] }
  | {
      readonly status: "achievable";
      readonly target: string;
      readonly unchecked: readonly UncheckedTarget[];
    }
  | {
      readonly status: "gap";
      readonly result: FeasibilityResult;
      readonly unchecked: readonly UncheckedTarget[];
    };

interface ComparedTarget {
  readonly target: string;
  readonly current: string;
  readonly milestone: string;
  readonly gapFraction: number;
  readonly estimatedCycles: number;
}

type Target = UncheckedTarget | ComparedTarget;

interface Thresholds {
  readonly expectedGain: number;
  readonly warningThreshold: number;
  readonly ambitiousThreshold: number;
}

const FTP_THRESHOLDS: Record<ExperienceLevel, Thresholds> = {
  beginner: {
    expectedGain: 0.25,
    warningThreshold: 0.25,
    ambitiousThreshold: 0.5,
  },
  intermediate: {
    expectedGain: 0.2,
    warningThreshold: 0.2,
    ambitiousThreshold: 0.5,
  },
  advanced: {
    expectedGain: 0.15,
    warningThreshold: 0.15,
    ambitiousThreshold: 0.4,
  },
  elite: {
    expectedGain: 0.08,
    warningThreshold: 0.1,
    ambitiousThreshold: 0.2,
  },
};

function roundTo(value: number, nearest: number): number {
  return Math.round(value / nearest) * nearest;
}

function buildCoachMessage(
  severity: "warning" | "ambitious",
  target: string,
  current: string,
  milestone: string,
  estimatedCycles: number,
): string {
  if (severity === "warning") {
    return `Your target of ${target} is a big jump from ${current}. A realistic goal for this plan is around ${milestone} — think of this as the first step toward ${target}.`;
  }
  const years = (estimatedCycles * 0.33).toFixed(1);
  return `Going from ${current} to ${target} typically takes ${estimatedCycles} plan cycles (~${years} years of consistent training). This plan will focus on building to ${milestone}, setting you up for continued growth.`;
}

function buildEnricherHint(
  target: string,
  current: string,
  milestone: string,
  severity: "warning" | "ambitious",
  gapPercentage: number,
  estimatedCycles: number,
): string {
  return `The athlete targets ${target} but currently benchmarks at ${current}. This is a ${severity} gap (${gapPercentage}% improvement needed). Frame this plan as the first phase of a multi-plan journey. Realistic milestone for this plan: ${milestone}. Use the milestone (not the ultimate target) in the plan's primaryGoal. Acknowledge the athlete's long-term ${target} target in the rationale. Estimated ${estimatedCycles} plan cycles to reach their ultimate target.`;
}

function given(value: number | undefined): value is number {
  return value !== undefined && value > 0;
}

function compare(
  current: number,
  target: number,
  { expectedGain }: Thresholds,
): { gapFraction: number; estimatedCycles: number; milestone: number } {
  return {
    gapFraction: (target - current) / current,
    estimatedCycles: Math.ceil(Math.log(target / current) / Math.log(1 + expectedGain)),
    milestone: current * (1 + expectedGain),
  };
}

function targetInWatts(input: FeasibilityInput, thresholds: Thresholds): Target[] {
  const { currentFtp, targetFtp } = input;
  if (!given(targetFtp)) return [];
  const target = `${targetFtp}W`;
  if (!given(currentFtp)) return [{ target, missing: ["currentFtp"] }];
  const compared = compare(currentFtp, targetFtp, thresholds);
  return [
    {
      ...compared,
      target,
      current: `${currentFtp}W`,
      milestone: `${roundTo(compared.milestone, 5)}W`,
    },
  ];
}

function targetPerKilogram(input: FeasibilityInput, thresholds: Thresholds): Target[] {
  const { currentFtp, currentWeightKg, targetWkg } = input;
  if (!given(targetWkg)) return [];
  const target = `${targetWkg} W/kg`;
  if (!given(currentFtp) || !given(currentWeightKg)) {
    const missing: FeasibilityNeed[] = [];
    if (!given(currentFtp)) missing.push("currentFtp");
    if (!given(currentWeightKg)) missing.push("currentWeightKg");
    return [{ target, missing }];
  }
  const currentWkg = currentFtp / currentWeightKg;
  const compared = compare(currentWkg, targetWkg, thresholds);
  return [
    {
      ...compared,
      target,
      current: `${currentWkg.toFixed(1)} W/kg`,
      milestone: `${compared.milestone.toFixed(1)} W/kg`,
    },
  ];
}

function describeGap(gap: ComparedTarget, thresholds: Thresholds): FeasibilityResult {
  const { target, current, milestone, estimatedCycles } = gap;
  const severity = gap.gapFraction > thresholds.ambitiousThreshold ? "ambitious" : "warning";
  const gapPercentage = Math.round(gap.gapFraction * 100);
  return {
    severity,
    gapPercentage,
    realisticMilestone: milestone,
    estimatedCycles,
    coachMessage: buildCoachMessage(severity, target, current, milestone, estimatedCycles),
    enricherHint: buildEnricherHint(
      target,
      current,
      milestone,
      severity,
      gapPercentage,
      estimatedCycles,
    ),
  };
}

export function assessGoalFeasibility(input: FeasibilityInput): FeasibilityCheck {
  const thresholds = FTP_THRESHOLDS[input.experienceLevel];
  const targets = [...targetInWatts(input, thresholds), ...targetPerKilogram(input, thresholds)];
  if (targets.length === 0) return { status: "no-goal" };

  const unchecked = targets.filter((target) => "missing" in target);
  const [hardest] = targets
    .filter((target) => "gapFraction" in target)
    .sort((a, b) => b.gapFraction - a.gapFraction);
  if (hardest === undefined) return { status: "not-checked", unchecked };
  if (hardest.gapFraction <= thresholds.warningThreshold) {
    return { status: "achievable", target: hardest.target, unchecked };
  }
  return { status: "gap", result: describeGap(hardest, thresholds), unchecked };
}
