import type { ControlMode } from "./runner-state.js";
export type PowerSource = "pm" | "trainer";

export interface TrainerPowerRange {
  readonly minW: number;
  readonly maxW: number;
}

export const PM_EWMA_ALPHA = 0.25;
export const OFFSET_DEADBAND_W = 3;
export const OFFSET_GAIN = 0.2;
export const MAX_OFFSET_SLEW_W_PER_S = 4;
export const MIN_OFFSET_W = -60;
export const MAX_OFFSET_W = 80;
export const OFFSET_TARGET_FRACTION = 0.25;
export const STEP_SETTLE_S = 4;
export const STEADY_MIN_CADENCE_RPM = 50;
export const STEADY_MAX_CADENCE_DELTA_RPM = 8;
export const MIN_VALID_POWER_W = 30;
export const PM_DROPOUT_CONFIRM_S = 3;
export const PM_RECONNECT_PACKETS = 3;
export const OFFSET_DECAY_S = 10;
export const SETPOINT_HOLD_TOLERANCE_W = 10;
export const PM_LOST_PILL_KEY = "trainer.powerMatch.pmLost";

export type PmEwma =
  | { readonly initialized: false }
  | { readonly initialized: true; readonly watts: number };

export type PowerMatchLink =
  | { readonly kind: "pm"; readonly silentS: number }
  | { readonly kind: "trainer"; readonly decayStepW: number; readonly validStreak: number };

export interface PowerMatchState {
  readonly link: PowerMatchLink;
  readonly pmEwma: PmEwma;
  readonly learnedOffsetW: number;
  readonly appliedOffsetW: number;
  readonly settledErgS: number;
  readonly previousCadenceRpm: number | null;
  readonly lastValidPmW: number | null;
  readonly lastCommandW: number | null;
}

export interface PowerMatchInput {
  readonly mode: ControlMode;
  readonly targetW: number;
  readonly stepChanged: boolean;
  readonly cadenceRpm: number | null;
  readonly pmW: number | null;
  readonly trainerW: number | null;
  readonly freezeAdaptation: boolean;
  readonly trainerRange: TrainerPowerRange;
}

export type PowerMatchEvent =
  | { readonly kind: "pm_lost"; readonly pillKey: typeof PM_LOST_PILL_KEY }
  | { readonly kind: "pm_restored" };

export interface PowerMatchOutput {
  readonly state: PowerMatchState;
  readonly commandW: number;
  readonly powerSource: PowerSource;
  readonly displayPowerW: number | null;
  readonly events: readonly PowerMatchEvent[];
}

const EMPTY_EWMA: PmEwma = { initialized: false };

export const INITIAL_POWER_MATCH_STATE: PowerMatchState = {
  link: { kind: "pm", silentS: 0 },
  pmEwma: EMPTY_EWMA,
  learnedOffsetW: 0,
  appliedOffsetW: 0,
  settledErgS: 0,
  previousCadenceRpm: null,
  lastValidPmW: null,
  lastCommandW: null,
};

function clamp(value: number, low: number, high: number): number {
  return Math.min(high, Math.max(low, value));
}

function moveToward(value: number, goal: number, maxStep: number): number {
  return value + clamp(goal - value, -maxStep, maxStep);
}

export function clampToTrainerRange(watts: number, range: TrainerPowerRange): number {
  return clamp(watts, range.minW, range.maxW);
}

export function offsetBoundsW(targetW: number): { readonly lowW: number; readonly highW: number } {
  const relativeW = OFFSET_TARGET_FRACTION * Math.max(0, targetW);
  return { lowW: Math.max(MIN_OFFSET_W, 0 - relativeW), highW: Math.min(MAX_OFFSET_W, relativeW) };
}

function clampOffset(offsetW: number, targetW: number): number {
  const { lowW, highW } = offsetBoundsW(targetW);
  return clamp(offsetW, lowW, highW);
}

export function powerMatchOffsetW(state: PowerMatchState, targetW: number): number {
  return clampOffset(state.appliedOffsetW, targetW);
}

function isValidPmPower(pmW: number | null): pmW is number {
  return pmW !== null && Number.isFinite(pmW) && pmW >= MIN_VALID_POWER_W;
}

function isPedaling(input: PowerMatchInput): boolean {
  if (input.trainerW !== null) return input.trainerW >= MIN_VALID_POWER_W;
  return input.cadenceRpm !== null && input.cadenceRpm > 0;
}

function isSteadyCadence(previousRpm: number | null, cadenceRpm: number | null): boolean {
  return (
    previousRpm !== null &&
    cadenceRpm !== null &&
    cadenceRpm >= STEADY_MIN_CADENCE_RPM &&
    Math.abs(cadenceRpm - previousRpm) <= STEADY_MAX_CADENCE_DELTA_RPM
  );
}

function isHoldingSetpoint(trainerW: number | null, setpointW: number | null): boolean {
  return (
    trainerW !== null &&
    setpointW !== null &&
    Math.abs(trainerW - setpointW) <= SETPOINT_HOLD_TOLERANCE_W
  );
}

interface LinkStep {
  readonly link: PowerMatchLink;
  readonly event: PowerMatchEvent | null;
}

function nextLink(
  link: PowerMatchLink,
  pmValid: boolean,
  pedaling: boolean,
  appliedOffsetW: number,
): LinkStep {
  switch (link.kind) {
    case "pm": {
      if (pmValid) return { link: { kind: "pm", silentS: 0 }, event: null };
      const silentS = pedaling ? link.silentS + 1 : link.silentS;
      if (silentS < PM_DROPOUT_CONFIRM_S) return { link: { kind: "pm", silentS }, event: null };
      const decayStepW = Math.min(
        MAX_OFFSET_SLEW_W_PER_S,
        Math.abs(appliedOffsetW) / OFFSET_DECAY_S,
      );
      return {
        link: { kind: "trainer", decayStepW, validStreak: 0 },
        event: { kind: "pm_lost", pillKey: PM_LOST_PILL_KEY },
      };
    }
    case "trainer": {
      const validStreak = pmValid ? link.validStreak + 1 : 0;
      if (validStreak < PM_RECONNECT_PACKETS)
        return { link: { ...link, validStreak }, event: null };
      return { link: { kind: "pm", silentS: 0 }, event: { kind: "pm_restored" } };
    }
  }
}

function nextPmEwma(previous: PmEwma, estimating: boolean, pmW: number | null): PmEwma {
  if (!estimating) return EMPTY_EWMA;
  if (pmW === null) return previous;
  if (!previous.initialized) return { initialized: true, watts: pmW };
  return { initialized: true, watts: previous.watts + PM_EWMA_ALPHA * (pmW - previous.watts) };
}

function adaptOffset(offsetW: number, targetW: number, pmEwmaW: number): number {
  const errorW = targetW - pmEwmaW;
  if (Math.abs(errorW) <= OFFSET_DEADBAND_W) return offsetW;
  const deltaW = clamp(errorW * OFFSET_GAIN, -MAX_OFFSET_SLEW_W_PER_S, MAX_OFFSET_SLEW_W_PER_S);
  return clampOffset(clampOffset(offsetW, targetW) + deltaW, targetW);
}

interface Offsets {
  readonly learnedOffsetW: number;
  readonly appliedOffsetW: number;
}

function nextOffsets(
  state: PowerMatchState,
  link: PowerMatchLink,
  targetW: number,
  adaptationEwmaW: number | null,
): Offsets {
  const { learnedOffsetW, appliedOffsetW } = state;
  if (link.kind === "trainer") {
    return { learnedOffsetW, appliedOffsetW: moveToward(appliedOffsetW, 0, link.decayStepW) };
  }
  if (appliedOffsetW !== learnedOffsetW) {
    return {
      learnedOffsetW,
      appliedOffsetW: moveToward(appliedOffsetW, learnedOffsetW, MAX_OFFSET_SLEW_W_PER_S),
    };
  }
  if (adaptationEwmaW === null) return { learnedOffsetW, appliedOffsetW };
  const adaptedW = adaptOffset(learnedOffsetW, targetW, adaptationEwmaW);
  return { learnedOffsetW: adaptedW, appliedOffsetW: adaptedW };
}

function roundOrNull(watts: number | null): number | null {
  return watts === null || !Number.isFinite(watts) ? null : Math.round(watts);
}

function displayPowerW(
  link: PowerMatchLink,
  input: PowerMatchInput,
  pmW: number | null,
  pedaling: boolean,
  lastValidPmW: number | null,
): number | null {
  if (link.kind === "trainer") return roundOrNull(input.trainerW);
  if (pmW !== null) return Math.round(pmW);
  if (pedaling) return roundOrNull(lastValidPmW);
  return roundOrNull(input.pmW) ?? 0;
}

export function stepPowerMatch(state: PowerMatchState, input: PowerMatchInput): PowerMatchOutput {
  const settledErgS =
    input.stepChanged || input.mode !== "erg" ? 0 : Math.min(state.settledErgS + 1, STEP_SETTLE_S);
  const pmW = isValidPmPower(input.pmW) ? input.pmW : null;
  const pedaling = isPedaling(input);
  const { link, event } = nextLink(state.link, pmW !== null, pedaling, state.appliedOffsetW);
  const estimating =
    settledErgS >= STEP_SETTLE_S &&
    !input.freezeAdaptation &&
    link.kind === "pm" &&
    isHoldingSetpoint(input.trainerW, state.lastCommandW);
  const pmEwma = nextPmEwma(state.pmEwma, estimating, pmW);
  const adaptationEwmaW =
    estimating &&
    pmW !== null &&
    pmEwma.initialized &&
    isSteadyCadence(state.previousCadenceRpm, input.cadenceRpm)
      ? pmEwma.watts
      : null;
  const offsets = nextOffsets(state, link, input.targetW, adaptationEwmaW);
  const commandW = clampToTrainerRange(
    Math.round(input.targetW + clampOffset(offsets.appliedOffsetW, input.targetW)),
    input.trainerRange,
  );
  return {
    state: {
      link,
      pmEwma,
      ...offsets,
      settledErgS,
      previousCadenceRpm: input.cadenceRpm,
      lastValidPmW: pmW ?? state.lastValidPmW,
      lastCommandW: commandW,
    },
    commandW,
    powerSource: link.kind,
    displayPowerW: displayPowerW(link, input, pmW, pedaling, state.lastValidPmW),
    events: event === null ? [] : [event],
  };
}
