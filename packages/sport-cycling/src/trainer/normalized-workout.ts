import {
  validateExecutableWorkout,
  type ExecutableStep,
  type ExecutableWorkout,
  type StepTarget,
} from "@enduragent/kernel/trainer";
import type {
  NormalizedWorkout,
  NormalizedWorkoutSegment,
  WorkoutPowerTarget,
} from "../workout-import/types.js";
import { fractionTarget, wattsTarget } from "./blocks.js";

function powerTarget(power: WorkoutPowerTarget, ramp: boolean, descending: boolean): StepTarget {
  const [from, to] = descending ? [power.high, power.low] : [power.low, power.high];
  switch (power.kind) {
    case "ftp_fraction_range":
      return fractionTarget(from, to, ramp);
    case "ftp_percent_range":
      return fractionTarget(from / 100, to / 100, ramp);
    case "watts_range":
      return wattsTarget(from, to, ramp);
  }
}

function segmentTarget(segment: NormalizedWorkoutSegment): StepTarget {
  if (segment.kind === "free_ride" || segment.power === undefined) {
    return { kind: "free_ride", slopePercent: segment.slopePercent ?? null };
  }
  const ramp = segment.kind === "ramp";
  return powerTarget(segment.power, ramp, ramp && segment.descending === true);
}

function segmentStep(segment: NormalizedWorkoutSegment): ExecutableStep {
  return {
    seconds: segment.seconds,
    intent: segment.intent ?? "steady",
    target: segmentTarget(segment),
    cadenceRpm: segment.cadenceRpm ?? null,
    label: null,
    cues: segment.cues ?? [],
    repeat: segment.repeat ?? null,
  };
}

export function normalizedWorkoutToExecutable(workout: NormalizedWorkout): ExecutableWorkout {
  return validateExecutableWorkout({
    title: workout.title,
    steps: workout.segments.map(segmentStep),
  });
}
