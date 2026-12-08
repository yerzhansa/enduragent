import {
  InvalidExecutableWorkoutError,
  validateExecutableWorkout,
  type ExecutableStep,
  type ExecutableWorkout,
  type StepIntent,
  type StepTarget,
} from "@enduragent/kernel/trainer";
import { ZONE_INTENSITY_MIDPOINTS, type CyclingPowerZone } from "../zones.js";

export type TrainerStepDraft = Omit<ExecutableStep, "repeat">;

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

export function repeatedStepIntent(index: number): StepIntent {
  return index === 0 ? "work" : "recovery";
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
