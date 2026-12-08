import { settle } from "./runner-cues.js";
import {
  controlMode,
  currentSegment,
  hasHardWorkAhead,
  segmentSeconds,
  toSegment,
  type BiasStepPercent,
  type ResolvedRunnerConfig,
  type RunnerCommand,
  type RunnerConfig,
  type RunnerSegment,
  type RunnerState,
  type RunnerStatus,
  type RunnerTransition,
} from "./runner-state.js";
import {
  validateExecutableWorkout,
  type ExecutableStep,
  type ExecutableWorkout,
  type StepTarget,
} from "./workout.js";

export {
  COUNTDOWN_EMPHASIS_SECONDS_BEFORE_HARD,
  COUNTDOWN_SECONDS,
  HEADS_UP_SECONDS_BEFORE_HARD,
  PROMOTE_SECONDS_BEFORE_HARD,
  QUARTER_CHUNK_MIN_SECONDS,
  TWO_MINUTE_CHUNK_MIN_SECONDS,
  TWO_MINUTE_CHUNK_SECONDS,
} from "./runner-cues.js";
export type {
  BiasStepPercent,
  BridgeCueKind,
  ControlMode,
  ControlPreference,
  RunnerCommand,
  RunnerConfig,
  RunnerEvent,
  RunnerState,
  RunnerStatus,
  RunnerTransition,
} from "./runner-state.js";
export { ERG_GRACE_SECONDS, runnerView } from "./runner-view.js";
export type { NextStepPreview, RunnerView, TrainerControl } from "./runner-view.js";

export const BIAS_STEP_PERCENT_CHOICES: readonly BiasStepPercent[] = [3, 5];
export const DEFAULT_BIAS_STEP_PERCENT: BiasStepPercent = 5;
export const DEFAULT_MIN_BIAS_PERCENT = 50;
export const DEFAULT_MAX_BIAS_PERCENT = 150;
export const BIAS_CEILING_PERCENT = 200;
export const MAX_RUNNER_FTP_WATTS = 2_500;
export const RESISTANCE_STEP_PERCENT = 5;
export const DEFAULT_RESISTANCE_PERCENT = 30;
export const GRADE_STEP_PERCENT = 0.5;
export const GRADE_OFFSET_LIMIT_PERCENT = 5;
export const EXTEND_RECOVERY_SECONDS = 60;
export const MAX_EXTENSION_SECONDS_PER_STEP = 120;
export const FINISH_AS_Z2_FTP_FRACTION = 0.65;

const Z2_TARGET: StepTarget = {
  kind: "steady",
  unit: "ftp_fraction",
  low: FINISH_AS_Z2_FTP_FRACTION,
  high: FINISH_AS_Z2_FTP_FRACTION,
};

export class InvalidRunnerConfigError extends Error {
  constructor(
    readonly field: keyof RunnerConfig,
    detail: string,
  ) {
    super(`${field}: ${detail}`);
    this.name = "InvalidRunnerConfigError";
  }
}

function resolveConfig(config: RunnerConfig): ResolvedRunnerConfig {
  const resolved: ResolvedRunnerConfig = {
    ftpWatts: config.ftpWatts,
    biasStepPercent: config.biasStepPercent ?? DEFAULT_BIAS_STEP_PERCENT,
    minBiasPercent: config.minBiasPercent ?? DEFAULT_MIN_BIAS_PERCENT,
    maxBiasPercent: config.maxBiasPercent ?? DEFAULT_MAX_BIAS_PERCENT,
  };
  if (
    !Number.isFinite(resolved.ftpWatts) ||
    resolved.ftpWatts <= 0 ||
    resolved.ftpWatts > MAX_RUNNER_FTP_WATTS
  ) {
    throw new InvalidRunnerConfigError("ftpWatts", `must be within 0..${MAX_RUNNER_FTP_WATTS}`);
  }
  if (!BIAS_STEP_PERCENT_CHOICES.includes(resolved.biasStepPercent)) {
    throw new InvalidRunnerConfigError("biasStepPercent", "must be 3 or 5");
  }
  const { minBiasPercent, maxBiasPercent } = resolved;
  if (!Number.isSafeInteger(minBiasPercent) || minBiasPercent < 1 || minBiasPercent > 100) {
    throw new InvalidRunnerConfigError("minBiasPercent", "must be an integer within 1..100");
  }
  if (
    !Number.isSafeInteger(maxBiasPercent) ||
    maxBiasPercent < 100 ||
    maxBiasPercent > BIAS_CEILING_PERCENT
  ) {
    throw new InvalidRunnerConfigError(
      "maxBiasPercent",
      `must be an integer within 100..${BIAS_CEILING_PERCENT}`,
    );
  }
  return resolved;
}

export function createRunner(workout: ExecutableWorkout, config: RunnerConfig): RunnerState {
  const resolved = resolveConfig(config);
  return {
    config: resolved,
    segments: validateExecutableWorkout(workout).steps.map((step) =>
      toSegment(step, resolved.ftpWatts, 0),
    ),
    status: "ready",
    index: 0,
    stepElapsedSeconds: 0,
    elapsedSeconds: 0,
    pausedSeconds: 0,
    hardWorkRidden: false,
    preference: "erg",
    biasPercent: 100,
    resistancePercent: DEFAULT_RESISTANCE_PERCENT,
    gradeOffsetPercent: 0,
    cueFloors: [],
  };
}

function enterNextSegment(state: RunnerState): RunnerState {
  const index = state.index + 1;
  if (index < state.segments.length) return { ...state, index, stepElapsedSeconds: 0 };
  return {
    ...state,
    status: "finished",
    stepElapsedSeconds: segmentSeconds(currentSegment(state)),
  };
}

function rideOneSecond(state: RunnerState): RunnerState {
  const segment = currentSegment(state);
  const ridden: RunnerState = {
    ...state,
    elapsedSeconds: state.elapsedSeconds + 1,
    stepElapsedSeconds: state.stepElapsedSeconds + 1,
    hardWorkRidden: state.hardWorkRidden || segment.hard,
  };
  return ridden.stepElapsedSeconds < segmentSeconds(segment) ? ridden : enterNextSegment(ridden);
}

export function tickRunner(state: RunnerState): RunnerTransition {
  switch (state.status) {
    case "ready":
    case "finished":
      return { state, events: [] };
    case "paused":
      return { state: { ...state, pausedSeconds: state.pausedSeconds + 1 }, events: [] };
    case "running":
      return settle(state, rideOneSecond(state));
  }
}

function within(value: number, low: number, high: number): boolean {
  return value >= low && value <= high;
}

function nudge(state: RunnerState, direction: 1 | -1): RunnerState {
  const { config } = state;
  switch (controlMode(currentSegment(state).step, state.preference)) {
    case "erg": {
      const biasPercent = state.biasPercent + direction * config.biasStepPercent;
      return within(biasPercent, config.minBiasPercent, config.maxBiasPercent)
        ? { ...state, biasPercent }
        : state;
    }
    case "resistance": {
      const resistancePercent = state.resistancePercent + direction * RESISTANCE_STEP_PERCENT;
      return within(resistancePercent, 0, 100) ? { ...state, resistancePercent } : state;
    }
    case "slope": {
      const gradeOffsetPercent = state.gradeOffsetPercent + direction * GRADE_STEP_PERCENT;
      return within(gradeOffsetPercent, -GRADE_OFFSET_LIMIT_PERCENT, GRADE_OFFSET_LIMIT_PERCENT)
        ? { ...state, gradeOffsetPercent }
        : state;
    }
  }
}

function extendRecovery(state: RunnerState): RunnerState {
  const segment = currentSegment(state);
  const extensionSeconds = segment.extensionSeconds + EXTEND_RECOVERY_SECONDS;
  if (segment.hard || extensionSeconds > MAX_EXTENSION_SECONDS_PER_STEP) return state;
  return {
    ...state,
    segments: state.segments.map((entry, index) =>
      index === state.index ? { ...entry, extensionSeconds } : entry,
    ),
  };
}

function easyEndurance(step: ExecutableStep): ExecutableStep {
  return {
    seconds: step.seconds,
    intent: "steady",
    target: Z2_TARGET,
    cadenceRpm: null,
    label: null,
    cues: [],
    repeat: null,
  };
}

function finishAsZ2(state: RunnerState): RunnerState {
  if (!hasHardWorkAhead(state)) return state;
  const convert = (segment: RunnerSegment, index: number): RunnerSegment =>
    index >= state.index && segment.hard
      ? toSegment(easyEndurance(segment.step), state.config.ftpWatts, segment.extensionSeconds)
      : segment;
  return { ...state, segments: state.segments.map(convert) };
}

const ADJUSTABLE: readonly RunnerStatus[] = ["ready", "running", "paused"];
const ACTIVE: readonly RunnerStatus[] = ["running", "paused"];

const COMMANDS: Readonly<
  Record<
    RunnerCommand,
    { readonly from: readonly RunnerStatus[]; readonly apply: (state: RunnerState) => RunnerState }
  >
> = {
  start: { from: ["ready"], apply: (state) => ({ ...state, status: "running" }) },
  pause: { from: ["running"], apply: (state) => ({ ...state, status: "paused" }) },
  resume: { from: ["paused"], apply: (state) => ({ ...state, status: "running" }) },
  skip: { from: ACTIVE, apply: enterNextSegment },
  finish_as_z2: { from: ACTIVE, apply: finishAsZ2 },
  bias_up: { from: ADJUSTABLE, apply: (state) => nudge(state, 1) },
  bias_down: { from: ADJUSTABLE, apply: (state) => nudge(state, -1) },
  toggle_mode: {
    from: ADJUSTABLE,
    apply: (state) => ({
      ...state,
      preference: state.preference === "erg" ? "resistance" : "erg",
    }),
  },
  extend_recovery: { from: ADJUSTABLE, apply: extendRecovery },
};

export function applyRunnerCommand(state: RunnerState, command: RunnerCommand): RunnerTransition {
  const { from, apply } = COMMANDS[command];
  if (!from.includes(state.status)) return { state, events: [] };
  const next = apply(state);
  return next === state ? { state, events: [] } : settle(state, next);
}

export function isRunnerCommandAvailable(state: RunnerState, command: RunnerCommand): boolean {
  return applyRunnerCommand(state, command).state !== state;
}
