import type { ExecutableWorkout, StepIntent, StepTarget } from "@enduragent/kernel/trainer";
import type { WorkoutContent, WorkoutStep, WorkoutTarget } from "../workout-steps.js";
import {
  executableWorkoutFromBlocks,
  percentTarget,
  type TrainerBlock,
  type TrainerStepDraft,
} from "./blocks.js";

export type PlanWorkoutContentInput = Pick<WorkoutContent, "blocks">;

const PART_INTENT: Readonly<Record<WorkoutStep["part"], StepIntent>> = {
  "warm-up": "warmup",
  main: "steady",
  interval: "work",
  recovery: "recovery",
  "cool-down": "cooldown",
};

function planTarget(target: WorkoutTarget): StepTarget {
  switch (target.kind) {
    case "steady":
      return percentTarget(target.percent, target.percent, false);
    case "range":
      return percentTarget(target.low, target.high, false);
    case "ramp":
      return percentTarget(target.from, target.to, true);
    case "max":
      return { kind: "max_effort" };
  }
}

function planStep(step: WorkoutStep): TrainerStepDraft {
  return {
    seconds: step.seconds,
    intent: PART_INTENT[step.part],
    target: planTarget(step.target),
    cadenceRpm: null,
    label: null,
    cues: [],
  };
}

export function planWorkoutContentToExecutable(
  content: PlanWorkoutContentInput,
  title: string,
): ExecutableWorkout {
  const blocks = content.blocks.map((block): TrainerBlock =>
    block.kind === "step"
      ? { kind: "step", step: planStep(block.step) }
      : { kind: "repeat", times: block.times, steps: block.steps.map(planStep) },
  );
  return executableWorkoutFromBlocks(title, blocks);
}
