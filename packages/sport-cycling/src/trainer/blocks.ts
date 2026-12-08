import {
  InvalidExecutableWorkoutError,
  validateExecutableWorkout,
  type ExecutableStep,
  type ExecutableWorkout,
  type PowerUnit,
  type StepIntent,
  type StepTarget,
} from "@enduragent/kernel/trainer";
import { ZONE_INTENSITY_MIDPOINTS, type CyclingPowerZone } from "../zones.js";

export type TrainerStepDraft = Omit<ExecutableStep, "repeat">;

export type UnlabeledStepDraft = Omit<TrainerStepDraft, "intent">;

export type TrainerBlock =
  | { readonly kind: "step"; readonly step: TrainerStepDraft }
  | {
      readonly kind: "repeat";
      readonly times: number;
      readonly steps: readonly TrainerStepDraft[];
    };

export type TrainerSection = "warmup" | "main" | "cooldown";

export const MAX_REPEAT_TIMES = 100;
const MAX_EXPANDED_STEPS = 2_000;

const SECTION_INTENT: Readonly<Record<TrainerSection, StepIntent>> = {
  warmup: "warmup",
  main: "steady",
  cooldown: "cooldown",
};

export function sectionIntent(section: TrainerSection): StepIntent {
  return SECTION_INTENT[section];
}

interface RatedStep {
  readonly step: UnlabeledStepDraft;
  readonly unit: PowerUnit | null;
  readonly intensity: number;
}

function rated(step: UnlabeledStepDraft): RatedStep {
  const target = step.target;
  switch (target.kind) {
    case "steady":
      return { step, unit: target.unit, intensity: (target.low + target.high) / 2 };
    case "ramp":
      return { step, unit: target.unit, intensity: (target.from + target.to) / 2 };
    case "free_ride":
      return { step, unit: null, intensity: 0 };
    case "max_effort":
      return { step, unit: null, intensity: Number.POSITIVE_INFINITY };
  }
}

function repeatIntent(isAboveEasiest: boolean): StepIntent {
  return isAboveEasiest ? "work" : "recovery";
}

export function labelRepeatSteps(steps: readonly UnlabeledStepDraft[]): TrainerStepDraft[] {
  const ratedSteps = steps.map(rated);
  const units = new Set(ratedSteps.flatMap(({ unit }) => (unit === null ? [] : [unit])));
  const easiest = Math.min(...ratedSteps.map(({ intensity }) => intensity));
  const byIntensity = units.size <= 1 && ratedSteps.some(({ intensity }) => intensity > easiest);
  return ratedSteps.map(({ step, intensity }, index) => ({
    ...step,
    intent: repeatIntent(byIntensity ? intensity > easiest : index === 0),
  }));
}

export function zoneFtpFraction(zone: CyclingPowerZone): number {
  return ZONE_INTENSITY_MIDPOINTS[zone];
}

export function percentTarget(low: number, high: number, ramp: boolean): StepTarget {
  return fractionTarget(low / 100, high / 100, ramp);
}

export function fractionTarget(low: number, high: number, ramp: boolean): StepTarget {
  return ramp
    ? { kind: "ramp", unit: "ftp_fraction", from: low, to: high }
    : { kind: "steady", unit: "ftp_fraction", low, high };
}

export function wattsTarget(low: number, high: number, ramp: boolean): StepTarget {
  return ramp
    ? { kind: "ramp", unit: "watts", from: low, to: high }
    : { kind: "steady", unit: "watts", low, high };
}

function expandedLength(blocks: readonly TrainerBlock[]): number {
  return blocks.reduce(
    (sum, block) => sum + (block.kind === "step" ? 1 : block.times * block.steps.length),
    0,
  );
}

export function executableWorkoutFromBlocks(
  title: string,
  blocks: readonly TrainerBlock[],
): ExecutableWorkout {
  if (expandedLength(blocks) > MAX_EXPANDED_STEPS) {
    throw new InvalidExecutableWorkoutError("steps", `must hold 1..${MAX_EXPANDED_STEPS} steps`);
  }
  const steps: ExecutableStep[] = [];
  let group = 0;
  for (const block of blocks) {
    if (block.kind === "step") {
      steps.push({ ...block.step, repeat: null });
      continue;
    }
    group += 1;
    for (let rep = 1; rep <= block.times; rep += 1) {
      for (const step of block.steps) {
        steps.push({ ...step, repeat: { group, rep, reps: block.times } });
      }
    }
  }
  return validateExecutableWorkout({ title, steps });
}
