import { isHardStep, type ExecutableStep } from "./workout.js";

export type RunnerStatus = "ready" | "running" | "paused" | "finished";

export type ControlPreference = "erg" | "resistance";

export type ControlMode = "erg" | "resistance" | "slope";

export type BiasStepPercent = 3 | 5;

export type RunnerCommand =
  | "start"
  | "pause"
  | "resume"
  | "skip"
  | "bias_up"
  | "bias_down"
  | "toggle_mode"
  | "extend_recovery"
  | "finish_as_z2";

export interface RunnerConfig {
  readonly ftpWatts: number;
  readonly biasStepPercent?: BiasStepPercent;
  readonly minBiasPercent?: number;
  readonly maxBiasPercent?: number;
}

export interface ResolvedRunnerConfig {
  readonly ftpWatts: number;
  readonly biasStepPercent: BiasStepPercent;
  readonly minBiasPercent: number;
  readonly maxBiasPercent: number;
}

export interface RunnerSegment {
  readonly step: ExecutableStep;
  readonly hard: boolean;
  readonly extensionSeconds: number;
}

export interface CueFloor {
  readonly stepIndex: number;
  readonly secondsToHard: number;
}

export interface RunnerState {
  readonly config: ResolvedRunnerConfig;
  readonly segments: readonly RunnerSegment[];
  readonly status: RunnerStatus;
  readonly index: number;
  readonly stepElapsedSeconds: number;
  readonly elapsedSeconds: number;
  readonly pausedSeconds: number;
  readonly hardWorkRidden: boolean;
  readonly preference: ControlPreference;
  readonly biasPercent: number;
  readonly resistancePercent: number;
  readonly gradeOffsetPercent: number;
  readonly cueFloors: readonly CueFloor[];
}

export type BridgeCueKind =
  | "promote"
  | "heads_up"
  | "countdown_emphasis"
  | "countdown"
  | "hard_start";

export type RunnerEvent =
  | { readonly kind: "step_started"; readonly atSeconds: number; readonly stepIndex: number }
  | {
      readonly kind: BridgeCueKind;
      readonly atSeconds: number;
      readonly stepIndex: number;
      readonly secondsToHard: number;
    }
  | { readonly kind: "relief"; readonly atSeconds: number; readonly stepIndex: number }
  | { readonly kind: "hard_work_done"; readonly atSeconds: number }
  | {
      readonly kind: "chunk_boundary";
      readonly atSeconds: number;
      readonly stepIndex: number;
      readonly chunk: number;
      readonly chunks: number;
    }
  | {
      readonly kind: "text_cue";
      readonly atSeconds: number;
      readonly stepIndex: number;
      readonly text: string;
    }
  | { readonly kind: "workout_finished"; readonly atSeconds: number };

export interface RunnerTransition {
  readonly state: RunnerState;
  readonly events: readonly RunnerEvent[];
}

export function toSegment(
  step: ExecutableStep,
  ftpWatts: number,
  extensionSeconds: number,
): RunnerSegment {
  return { step, hard: isHardStep(step, ftpWatts), extensionSeconds };
}

export function segmentSeconds(segment: RunnerSegment): number {
  return segment.step.seconds + segment.extensionSeconds;
}

export function currentSegment(state: RunnerState): RunnerSegment {
  return state.segments[state.index];
}

export function inHardWork(state: RunnerState): boolean {
  return state.status !== "finished" && currentSegment(state).hard;
}

export function hasHardWorkAhead(state: RunnerState): boolean {
  if (state.status === "finished") return false;
  for (let index = state.index; index < state.segments.length; index += 1) {
    if (state.segments[index].hard) return true;
  }
  return false;
}

export function isHardBlockStart(segments: readonly RunnerSegment[], index: number): boolean {
  return segments[index].hard && (index === 0 || !segments[index - 1].hard);
}

export function controlMode(step: ExecutableStep, preference: ControlPreference): ControlMode {
  if (preference === "resistance") return "resistance";
  switch (step.target.kind) {
    case "steady":
    case "ramp":
      return "erg";
    case "free_ride":
      return step.target.slopePercent === null ? "resistance" : "slope";
    case "max_effort":
      return "resistance";
  }
}
