import { chunkBoundaries } from "./runner-cues.js";
import {
  controlMode,
  currentSegment,
  segmentSeconds,
  type ControlMode,
  type RunnerSegment,
  type RunnerState,
  type RunnerStatus,
} from "./runner-state.js";
import {
  stepTargetWatts,
  type ExecutableStep,
  type RepeatPosition,
  type StepIntent,
} from "./workout.js";

export const ERG_GRACE_SECONDS = 5;

export type TrainerControl =
  | { readonly mode: "erg"; readonly watts: number }
  | { readonly mode: "resistance"; readonly levelPercent: number }
  | { readonly mode: "slope"; readonly gradePercent: number };

export interface NextStepPreview {
  readonly stepIndex: number;
  readonly seconds: number;
  readonly intent: StepIntent;
  readonly label: string | null;
  readonly hard: boolean;
  readonly targetWatts: number | null;
}

export interface RunnerView {
  readonly status: RunnerStatus;
  readonly stepIndex: number;
  readonly stepCount: number;
  readonly step: ExecutableStep;
  readonly hard: boolean;
  readonly stepSeconds: number;
  readonly stepElapsedSeconds: number;
  readonly stepRemainingSeconds: number;
  readonly extensionSeconds: number;
  readonly elapsedSeconds: number;
  readonly pausedSeconds: number;
  readonly remainingSeconds: number;
  readonly workLeftSeconds: number;
  readonly repeat: RepeatPosition | null;
  readonly next: NextStepPreview | null;
  readonly mode: ControlMode;
  readonly control: TrainerControl;
  readonly targetWatts: number | null;
  readonly plannedWatts: number | null;
  readonly biasPercent: number;
  readonly ergGraceActive: boolean;
  readonly chunkBoundaries: readonly number[];
}

function plannedWatts(
  state: RunnerState,
  step: ExecutableStep,
  elapsedSeconds: number,
): number | null {
  const watts = stepTargetWatts(step, elapsedSeconds, state.config.ftpWatts);
  return watts === null ? null : Math.round((watts * state.biasPercent) / 100);
}

function trainerControl(
  state: RunnerState,
  step: ExecutableStep,
  watts: number | null,
): TrainerControl {
  const mode = controlMode(step, state.preference);
  if (mode === "erg" && watts !== null) return { mode, watts };
  if (mode === "slope" && step.target.kind === "free_ride" && step.target.slopePercent !== null) {
    return { mode, gradePercent: step.target.slopePercent + state.gradeOffsetPercent };
  }
  return { mode: "resistance", levelPercent: state.resistancePercent };
}

function preview(state: RunnerState, stepIndex: number, segment: RunnerSegment): NextStepPreview {
  return {
    stepIndex,
    seconds: segmentSeconds(segment),
    intent: segment.step.intent,
    label: segment.step.label,
    hard: segment.hard,
    targetWatts: plannedWatts(state, segment.step, 0),
  };
}

export function runnerView(state: RunnerState): RunnerView {
  const segment = currentSegment(state);
  const stepSeconds = segmentSeconds(segment);
  const stepRemainingSeconds = stepSeconds - state.stepElapsedSeconds;
  let remainingSeconds = stepRemainingSeconds;
  let workLeftSeconds = segment.hard ? stepRemainingSeconds : 0;
  for (let index = state.index + 1; index < state.segments.length; index += 1) {
    const later = state.segments[index];
    remainingSeconds += segmentSeconds(later);
    if (later.hard) workLeftSeconds += segmentSeconds(later);
  }
  const nextIndex = state.index + 1;
  const watts = plannedWatts(state, segment.step, state.stepElapsedSeconds);
  const control = trainerControl(state, segment.step, watts);
  return {
    status: state.status,
    stepIndex: state.index,
    stepCount: state.segments.length,
    step: segment.step,
    hard: segment.hard,
    stepSeconds,
    stepElapsedSeconds: state.stepElapsedSeconds,
    stepRemainingSeconds,
    extensionSeconds: segment.extensionSeconds,
    elapsedSeconds: state.elapsedSeconds,
    pausedSeconds: state.pausedSeconds,
    remainingSeconds,
    workLeftSeconds,
    repeat: segment.step.repeat,
    next:
      nextIndex < state.segments.length
        ? preview(state, nextIndex, state.segments[nextIndex])
        : null,
    mode: control.mode,
    control,
    targetWatts: control.mode === "erg" ? control.watts : null,
    plannedWatts: watts,
    biasPercent: state.biasPercent,
    ergGraceActive:
      state.status !== "finished" && segment.hard && state.stepElapsedSeconds < ERG_GRACE_SECONDS,
    chunkBoundaries: chunkBoundaries(segment),
  };
}
