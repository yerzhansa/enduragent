export type PowerUnit = "ftp_fraction" | "watts";

export type StepTarget =
  | {
      readonly kind: "steady";
      readonly unit: PowerUnit;
      readonly low: number;
      readonly high: number;
    }
  | {
      readonly kind: "ramp";
      readonly unit: PowerUnit;
      readonly from: number;
      readonly to: number;
    }
  | { readonly kind: "free_ride"; readonly slopePercent: number | null }
  | { readonly kind: "max_effort" };

export type StepIntent = "warmup" | "work" | "recovery" | "cooldown" | "steady";

export interface CadenceRange {
  readonly low: number;
  readonly high: number;
}

export interface WorkoutCue {
  readonly offsetSeconds: number;
  readonly text: string;
}

export interface RepeatPosition {
  readonly group: number;
  readonly rep: number;
  readonly reps: number;
}

export interface ExecutableStep {
  readonly seconds: number;
  readonly intent: StepIntent;
  readonly target: StepTarget;
  readonly cadenceRpm: CadenceRange | null;
  readonly label: string | null;
  readonly cues: readonly WorkoutCue[];
  readonly repeat: RepeatPosition | null;
}

export interface ExecutableWorkout {
  readonly title: string;
  readonly steps: readonly ExecutableStep[];
}

export const HARD_INTENSITY_FTP_FRACTION = 0.85;
export const MAX_WORKOUT_SECONDS = 86_400;
const MAX_STEPS = 2_000;
const MAX_FTP_FRACTION = 3;
const MAX_WATTS = 2_500;
const MAX_SLOPE_PERCENT = 25;

export class InvalidExecutableWorkoutError extends Error {
  constructor(
    readonly path: string,
    detail: string,
  ) {
    super(`${path}: ${detail}`);
    this.name = "InvalidExecutableWorkoutError";
  }
}

function toWatts(unit: PowerUnit, value: number, ftpWatts: number): number {
  return unit === "watts" ? value : value * ftpWatts;
}

export function stepTargetWatts(
  step: ExecutableStep,
  elapsedSeconds: number,
  ftpWatts: number,
): number | null {
  const target = step.target;
  switch (target.kind) {
    case "steady":
      return Math.round(toWatts(target.unit, (target.low + target.high) / 2, ftpWatts));
    case "ramp": {
      const progress = Math.min(1, Math.max(0, elapsedSeconds / step.seconds));
      const value = target.from + (target.to - target.from) * progress;
      return Math.round(toWatts(target.unit, value, ftpWatts));
    }
    case "free_ride":
    case "max_effort":
      return null;
  }
}

export function stepPeakFtpFraction(step: ExecutableStep, ftpWatts: number): number {
  const target = step.target;
  switch (target.kind) {
    case "steady":
      return toWatts(target.unit, (target.low + target.high) / 2, ftpWatts) / ftpWatts;
    case "ramp":
      return toWatts(target.unit, Math.max(target.from, target.to), ftpWatts) / ftpWatts;
    case "free_ride":
      return 0;
    case "max_effort":
      return Number.POSITIVE_INFINITY;
  }
}

export function isHardStep(step: ExecutableStep, ftpWatts: number): boolean {
  return stepPeakFtpFraction(step, ftpWatts) >= HARD_INTENSITY_FTP_FRACTION;
}

export function workoutSeconds(workout: ExecutableWorkout): number {
  return workout.steps.reduce((sum, step) => sum + step.seconds, 0);
}

function requireRange(path: string, value: number, low: number, high: number): void {
  if (!Number.isFinite(value) || value < low || value > high) {
    throw new InvalidExecutableWorkoutError(path, `must be within ${low}..${high}, got ${value}`);
  }
}

function validatePower(path: string, unit: PowerUnit, value: number): void {
  const ceiling = unit === "watts" ? MAX_WATTS : MAX_FTP_FRACTION;
  if (!(value > 0)) throw new InvalidExecutableWorkoutError(path, "power must be positive");
  requireRange(path, value, 0, ceiling);
}

function validateTarget(path: string, target: StepTarget): void {
  switch (target.kind) {
    case "steady":
      validatePower(`${path}.low`, target.unit, target.low);
      validatePower(`${path}.high`, target.unit, target.high);
      if (target.low > target.high) {
        throw new InvalidExecutableWorkoutError(path, "low must not exceed high");
      }
      return;
    case "ramp":
      validatePower(`${path}.from`, target.unit, target.from);
      validatePower(`${path}.to`, target.unit, target.to);
      return;
    case "free_ride":
      if (target.slopePercent !== null) {
        requireRange(
          `${path}.slopePercent`,
          target.slopePercent,
          -MAX_SLOPE_PERCENT,
          MAX_SLOPE_PERCENT,
        );
      }
      return;
    case "max_effort":
      return;
  }
}

function validateStep(path: string, step: ExecutableStep): void {
  if (!Number.isSafeInteger(step.seconds) || step.seconds < 1) {
    throw new InvalidExecutableWorkoutError(`${path}.seconds`, "must be a positive integer");
  }
  validateTarget(`${path}.target`, step.target);
  if (step.cadenceRpm !== null) {
    requireRange(`${path}.cadenceRpm.low`, step.cadenceRpm.low, 1, 250);
    requireRange(`${path}.cadenceRpm.high`, step.cadenceRpm.high, step.cadenceRpm.low, 250);
  }
  step.cues.forEach((cue, index) => {
    requireRange(`${path}.cues[${index}].offsetSeconds`, cue.offsetSeconds, 0, step.seconds - 1);
    if (cue.text.trim().length === 0) {
      throw new InvalidExecutableWorkoutError(`${path}.cues[${index}].text`, "must not be blank");
    }
  });
  if (step.repeat !== null) {
    const { rep, reps } = step.repeat;
    if (!Number.isSafeInteger(rep) || !Number.isSafeInteger(reps) || rep < 1 || rep > reps) {
      throw new InvalidExecutableWorkoutError(`${path}.repeat`, "rep must be within 1..reps");
    }
  }
}

export function validateExecutableWorkout(workout: ExecutableWorkout): ExecutableWorkout {
  if (workout.steps.length < 1 || workout.steps.length > MAX_STEPS) {
    throw new InvalidExecutableWorkoutError("steps", `must hold 1..${MAX_STEPS} steps`);
  }
  workout.steps.forEach((step, index) => validateStep(`steps[${index}]`, step));
  if (workoutSeconds(workout) > MAX_WORKOUT_SECONDS) {
    throw new InvalidExecutableWorkoutError("steps", `must not exceed ${MAX_WORKOUT_SECONDS} s`);
  }
  return workout;
}
