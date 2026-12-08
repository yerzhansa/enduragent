import type { ControlMode } from "./runner-state.js";
import { clampToTrainerRange, type TrainerPowerRange } from "./power-match.js";
import type { CadenceRange } from "./workout.js";

export const SOFT_CATCH_MIN_TARGET_W = 120;
export const ZERO_CADENCE_TRIGGER_S = 2;
export const LOW_CADENCE_TRIGGER_S = 3;
export const LOW_CADENCE_RPM = 55;
export const CADENCE_DROP_CEILING_RPM = 65;
export const CADENCE_DROP_RPM = 20;
export const POWER_SHORTFALL_FRACTION = 0.85;
export const CADENCE_BASELINE_WINDOW_S = 15;
export const CADENCE_BASELINE_FLOOR_RPM = 65;
export const CADENCE_BASELINE_MIN_SAMPLES = 5;
export const STRENGTH_DRILL_CADENCE_RPM = 65;
export const RELIEF_TARGET_FRACTION = 0.45;
export const RELIEF_MAX_W = 110;
export const RELIEF_RESISTANCE_PERCENT = 15;
export const SPIN_UP_CADENCE_RPM = 70;
export const SPIN_UP_S = 2;
export const RAMP_BACK_S = 6;
export const POST_RAMP_FREEZE_S = 4;
export const ERG_PAUSED_PILL_KEY = "trainer.softCatch.ergPaused";

export interface NormalPhase {
  readonly kind: "normal";
  readonly zeroCadenceS: number;
  readonly lowCadenceS: number;
  readonly postRampS: number | null;
}

export interface ReliefPhase {
  readonly kind: "relief";
  readonly spinUpS: number;
}

export interface RampBackPhase {
  readonly kind: "ramp_back";
  readonly fromW: number;
  readonly rampedS: number;
  readonly ergW: number;
}

export type SoftCatchPhase = NormalPhase | ReliefPhase | RampBackPhase;

export interface SoftCatchState {
  readonly phase: SoftCatchPhase;
  readonly stepCadenceRpm: readonly (number | null)[];
}

export interface SoftCatchInput {
  readonly mode: ControlMode;
  readonly stepChanged: boolean;
  readonly targetW: number;
  readonly learnedOffsetW: number;
  readonly trainerRange: TrainerPowerRange;
  readonly prescribedCadence: CadenceRange | null;
  readonly cadenceRpm: number | null;
  readonly actualPowerW: number | null;
}

export type SoftCatchCommand =
  | { readonly kind: "power_match" }
  | { readonly kind: "relief"; readonly ergW: number; readonly resistancePercent: number }
  | { readonly kind: "ramp_back"; readonly ergW: number };

export type SoftCatchEvent =
  | { readonly kind: "erg_paused"; readonly pillKey: typeof ERG_PAUSED_PILL_KEY }
  | { readonly kind: "erg_resumed" };

export interface SoftCatchOutput {
  readonly state: SoftCatchState;
  readonly command: SoftCatchCommand;
  readonly freezeAdaptation: boolean;
  readonly events: readonly SoftCatchEvent[];
}

const NORMAL: NormalPhase = { kind: "normal", zeroCadenceS: 0, lowCadenceS: 0, postRampS: null };
const POWER_MATCH: SoftCatchCommand = { kind: "power_match" };
const ERG_PAUSED: SoftCatchEvent = { kind: "erg_paused", pillKey: ERG_PAUSED_PILL_KEY };
const ERG_RESUMED: SoftCatchEvent = { kind: "erg_resumed" };

export const INITIAL_SOFT_CATCH_STATE: SoftCatchState = { phase: NORMAL, stepCadenceRpm: [] };

export function prescribedCadenceRpm(range: CadenceRange): number {
  return (range.low + range.high) / 2;
}

function isStrengthDrill(range: CadenceRange | null): boolean {
  return range !== null && prescribedCadenceRpm(range) < STRENGTH_DRILL_CADENCE_RPM;
}

function isArmed(input: SoftCatchInput): boolean {
  return (
    input.mode === "erg" &&
    input.targetW >= SOFT_CATCH_MIN_TARGET_W &&
    !isStrengthDrill(input.prescribedCadence)
  );
}

function cadenceBaselineRpm(samples: readonly (number | null)[]): number | null {
  const pedaled = samples.filter(
    (rpm): rpm is number => rpm !== null && rpm >= CADENCE_BASELINE_FLOOR_RPM,
  );
  if (pedaled.length < CADENCE_BASELINE_MIN_SAMPLES) return null;
  return pedaled.reduce((sum, rpm) => sum + rpm, 0) / pedaled.length;
}

function isLowCadence(cadenceRpm: number, baselineRpm: number | null): boolean {
  if (cadenceRpm < LOW_CADENCE_RPM) return true;
  return (
    cadenceRpm < CADENCE_DROP_CEILING_RPM &&
    baselineRpm !== null &&
    baselineRpm - cadenceRpm >= CADENCE_DROP_RPM
  );
}

function reliefErgW(input: SoftCatchInput): number {
  return clampToTrainerRange(
    Math.min(Math.round(RELIEF_TARGET_FRACTION * input.targetW), RELIEF_MAX_W),
    input.trainerRange,
  );
}

function resumeErgW(input: SoftCatchInput): number {
  return clampToTrainerRange(Math.round(input.targetW + input.learnedOffsetW), input.trainerRange);
}

interface PhaseStep {
  readonly phase: SoftCatchPhase;
  readonly command: SoftCatchCommand;
  readonly freezeAdaptation: boolean;
  readonly events: readonly SoftCatchEvent[];
}

function relief(
  input: SoftCatchInput,
  spinUpS: number,
  events: readonly SoftCatchEvent[],
): PhaseStep {
  return {
    phase: { kind: "relief", spinUpS },
    command: {
      kind: "relief",
      ergW: reliefErgW(input),
      resistancePercent: RELIEF_RESISTANCE_PERCENT,
    },
    freezeAdaptation: true,
    events,
  };
}

function stepNormal(
  phase: NormalPhase,
  input: SoftCatchInput,
  baselineRpm: number | null,
): PhaseStep {
  const postRampS = phase.postRampS === null ? null : phase.postRampS + 1;
  const armed = isArmed(input);
  const cadence = input.cadenceRpm;
  const zeroCadenceS = armed && cadence === 0 ? phase.zeroCadenceS + 1 : 0;
  const powerShort =
    input.actualPowerW !== null && input.actualPowerW < POWER_SHORTFALL_FRACTION * input.targetW;
  const lowCadenceS =
    armed && cadence !== null && powerShort && isLowCadence(cadence, baselineRpm)
      ? phase.lowCadenceS + 1
      : 0;
  if (zeroCadenceS >= ZERO_CADENCE_TRIGGER_S || lowCadenceS >= LOW_CADENCE_TRIGGER_S) {
    return relief(input, 0, [ERG_PAUSED]);
  }
  const frozen = postRampS !== null && postRampS < POST_RAMP_FREEZE_S;
  return {
    phase: { kind: "normal", zeroCadenceS, lowCadenceS, postRampS: frozen ? postRampS : null },
    command: POWER_MATCH,
    freezeAdaptation: frozen,
    events: [],
  };
}

function rampFrom(ergW: number): RampBackPhase {
  return { kind: "ramp_back", fromW: ergW, rampedS: 0, ergW };
}

function stepRampBack(
  phase: RampBackPhase,
  input: SoftCatchInput,
  events: readonly SoftCatchEvent[],
): PhaseStep {
  const { fromW } = phase;
  const rampedS = phase.rampedS + 1;
  const ergW = Math.round(fromW + ((resumeErgW(input) - fromW) * rampedS) / RAMP_BACK_S);
  return {
    phase:
      rampedS >= RAMP_BACK_S
        ? { ...NORMAL, postRampS: 0 }
        : { kind: "ramp_back", fromW, rampedS, ergW },
    command: { kind: "ramp_back", ergW },
    freezeAdaptation: true,
    events,
  };
}

function stepPhase(
  phase: SoftCatchPhase,
  input: SoftCatchInput,
  baselineRpm: number | null,
): PhaseStep {
  switch (phase.kind) {
    case "normal":
      return stepNormal(phase, input, baselineRpm);
    case "relief": {
      const spinning = input.cadenceRpm !== null && input.cadenceRpm >= SPIN_UP_CADENCE_RPM;
      const spinUpS = spinning ? phase.spinUpS + 1 : 0;
      if (spinUpS < SPIN_UP_S) return relief(input, spinUpS, []);
      return stepRampBack(rampFrom(reliefErgW(input)), input, [ERG_RESUMED]);
    }
    case "ramp_back":
      return stepRampBack(phase, input, []);
  }
}

function enteredPhase(phase: SoftCatchPhase, input: SoftCatchInput): SoftCatchPhase {
  if (input.mode !== "erg") return NORMAL;
  if (!input.stepChanged) return phase;
  if (phase.kind === "normal" || !isArmed(input)) return NORMAL;
  return phase.kind === "relief" ? { kind: "relief", spinUpS: 0 } : rampFrom(phase.ergW);
}

export function stepSoftCatch(state: SoftCatchState, input: SoftCatchInput): SoftCatchOutput {
  const entered = enteredPhase(state.phase, input);
  const history = input.stepChanged ? [] : state.stepCadenceRpm;
  const step = stepPhase(entered, input, cadenceBaselineRpm(history));
  const resetEvents: readonly SoftCatchEvent[] =
    state.phase.kind === "relief" && entered.kind !== "relief" ? [ERG_RESUMED] : [];
  return {
    state: {
      phase: step.phase,
      stepCadenceRpm: [...history, input.cadenceRpm].slice(-CADENCE_BASELINE_WINDOW_S),
    },
    command: step.command,
    freezeAdaptation: step.freezeAdaptation,
    events: [...resetEvents, ...step.events],
  };
}
