import {
  clampToTrainerRange,
  INITIAL_POWER_MATCH_STATE,
  powerMatchOffsetW,
  stepPowerMatch,
  type PowerMatchEvent,
  type PowerMatchInput,
  type PowerMatchState,
  type PowerSource,
  type TrainerPowerRange,
} from "./power-match.js";
import {
  applyRunnerCommand,
  createRunner,
  runnerView,
  tickRunner,
  type RunnerCommand,
  type RunnerConfig,
  type RunnerEvent,
  type RunnerState,
  type RunnerStatus,
  type RunnerTransition,
  type RunnerView,
  type TrainerControl,
} from "./runner.js";
import {
  INITIAL_SOFT_CATCH_STATE,
  stepSoftCatch,
  type SoftCatchCommand,
  type SoftCatchEvent,
  type SoftCatchState,
} from "./soft-catch.js";
import {
  INITIAL_VIRTUAL_SPEED_STATE,
  stepVirtualSpeed,
  type VirtualSpeedState,
} from "./virtual-speed.js";
import type { ExecutableStep, ExecutableWorkout } from "./workout.js";

export const PAUSED_ERG_W = 0;
export const PAUSED_RESISTANCE_PERCENT = 0;

export type PowerMeterPairing = "external" | "none";

export interface TrainerSessionConfig {
  readonly runner: RunnerConfig;
  readonly riderKg: number;
  readonly trainerRange: TrainerPowerRange;
  readonly trainerErg: boolean;
  readonly powerMeter: PowerMeterPairing;
}

export type TrainerCommand =
  | { readonly kind: "erg"; readonly watts: number }
  | { readonly kind: "resistance"; readonly percent: number }
  | { readonly kind: "slope"; readonly gradePercent: number }
  | { readonly kind: "none" };

export interface TrainerSensors {
  readonly trainerW: number | null;
  readonly pmW: number | null;
  readonly cadenceRpm: number | null;
  readonly heartRateBpm: number | null;
}

export type SessionControlEvent = (SoftCatchEvent | PowerMatchEvent) & {
  readonly atSeconds: number;
};

export type TrainerSessionEvent = RunnerEvent | SessionControlEvent;

export interface TrainerRecord {
  readonly elapsedSeconds: number;
  readonly stepIndex: number;
  readonly targetW: number | null;
  readonly commandedW: number | null;
  readonly displayPowerW: number | null;
  readonly powerSource: PowerSource;
  readonly cadenceRpm: number | null;
  readonly heartRateBpm: number | null;
  readonly speedMps: number;
  readonly distanceM: number;
}

export type SessionPowerLayer =
  | { readonly kind: "power_match"; readonly state: PowerMatchState }
  | { readonly kind: "trainer_only" };

export interface SessionControlTarget {
  readonly stepIndex: number;
  readonly step: ExecutableStep;
  readonly biasPercent: number;
}

export interface TrainerSessionState {
  readonly config: TrainerSessionConfig;
  readonly runner: RunnerState;
  readonly softCatch: SoftCatchState;
  readonly power: SessionPowerLayer;
  readonly speed: VirtualSpeedState;
  readonly displayPowerW: number | null;
  readonly trainerCommand: TrainerCommand;
  readonly controlTarget: SessionControlTarget | null;
}

export interface TrainerSessionUpdate {
  readonly state: TrainerSessionState;
  readonly events: readonly TrainerSessionEvent[];
  readonly view: RunnerView;
}

export interface TrainerSessionTick extends TrainerSessionUpdate {
  readonly trainerCommand: TrainerCommand;
  readonly displayPowerW: number | null;
  readonly powerSource: PowerSource;
  readonly speedMps: number;
  readonly distanceM: number;
  readonly record: TrainerRecord | null;
}

export class InvalidTrainerSessionConfigError extends Error {
  constructor(
    readonly field: keyof TrainerSessionConfig,
    detail: string,
  ) {
    super(`${field}: ${detail}`);
    this.name = "InvalidTrainerSessionConfigError";
  }
}

const NO_COMMAND: TrainerCommand = { kind: "none" };
const TRAINER_ONLY: SessionPowerLayer = { kind: "trainer_only" };

function validateConfig(config: TrainerSessionConfig): void {
  if (!Number.isFinite(config.riderKg) || config.riderKg <= 0) {
    throw new InvalidTrainerSessionConfigError("riderKg", "must be a positive weight");
  }
  const { minW, maxW } = config.trainerRange;
  if (!Number.isFinite(minW) || !Number.isFinite(maxW) || minW < 0 || maxW < minW) {
    throw new InvalidTrainerSessionConfigError("trainerRange", "must satisfy 0 <= minW <= maxW");
  }
}

export function createTrainerSession(
  workout: ExecutableWorkout,
  config: TrainerSessionConfig,
): TrainerSessionState {
  validateConfig(config);
  const runner = createRunner(workout, config.runner);
  return {
    config,
    runner: config.trainerErg ? runner : applyRunnerCommand(runner, "toggle_mode").state,
    softCatch: INITIAL_SOFT_CATCH_STATE,
    power:
      config.powerMeter === "external"
        ? { kind: "power_match", state: INITIAL_POWER_MATCH_STATE }
        : TRAINER_ONLY,
    speed: INITIAL_VIRTUAL_SPEED_STATE,
    displayPowerW: null,
    trainerCommand: NO_COMMAND,
    controlTarget: null,
  };
}

function runnerTransition(state: TrainerSessionState, command: RunnerCommand): RunnerTransition {
  if (command === "toggle_mode" && !state.config.trainerErg) {
    return { state: state.runner, events: [] };
  }
  return applyRunnerCommand(state.runner, command);
}

export function commandTrainerSession(
  state: TrainerSessionState,
  command: RunnerCommand,
): TrainerSessionUpdate {
  const transition = runnerTransition(state, command);
  return {
    state: transition.state === state.runner ? state : { ...state, runner: transition.state },
    events: transition.events,
    view: runnerView(transition.state),
  };
}

export function isTrainerSessionCommandAvailable(
  state: TrainerSessionState,
  command: RunnerCommand,
): boolean {
  return runnerTransition(state, command).state !== state.runner;
}

function idleCommand(
  config: TrainerSessionConfig,
  status: Exclude<RunnerStatus, "running">,
): TrainerCommand {
  switch (status) {
    case "paused":
      return config.trainerErg
        ? { kind: "erg", watts: clampToTrainerRange(PAUSED_ERG_W, config.trainerRange) }
        : { kind: "resistance", percent: PAUSED_RESISTANCE_PERCENT };
    case "ready":
    case "finished":
      return NO_COMMAND;
  }
}

function controlCommand(control: TrainerControl, ergW: number): TrainerCommand {
  switch (control.mode) {
    case "erg":
      return { kind: "erg", watts: ergW };
    case "resistance":
      return { kind: "resistance", percent: control.levelPercent };
    case "slope":
      return { kind: "slope", gradePercent: control.gradePercent };
  }
}

function simGradePercent(control: TrainerControl): number {
  return control.mode === "slope" ? control.gradePercent : 0;
}

function isNewStep(controlTarget: SessionControlTarget | null, view: RunnerView): boolean {
  return (
    controlTarget === null ||
    controlTarget.stepIndex !== view.stepIndex ||
    controlTarget.step !== view.step
  );
}

function isNewControlTarget(controlTarget: SessionControlTarget | null, view: RunnerView): boolean {
  return isNewStep(controlTarget, view) || controlTarget?.biasPercent !== view.biasPercent;
}

function learnedOffsetW(layer: SessionPowerLayer, targetW: number): number {
  return layer.kind === "power_match" ? powerMatchOffsetW(layer.state, targetW) : 0;
}

function powerSourceOf(layer: SessionPowerLayer): PowerSource {
  return layer.kind === "power_match" ? layer.state.link.kind : "trainer";
}

interface PowerLayerStep {
  readonly layer: SessionPowerLayer;
  readonly commandW: number;
  readonly displayPowerW: number | null;
  readonly powerSource: PowerSource;
  readonly events: readonly PowerMatchEvent[];
}

function stepPowerLayer(layer: SessionPowerLayer, input: PowerMatchInput): PowerLayerStep {
  switch (layer.kind) {
    case "power_match": {
      const output = stepPowerMatch(layer.state, input);
      return {
        layer: { kind: "power_match", state: output.state },
        commandW: output.commandW,
        displayPowerW: output.displayPowerW,
        powerSource: output.powerSource,
        events: output.events,
      };
    }
    case "trainer_only":
      return {
        layer,
        commandW: clampToTrainerRange(Math.round(input.targetW), input.trainerRange),
        displayPowerW:
          input.trainerW === null || !Number.isFinite(input.trainerW)
            ? null
            : Math.round(input.trainerW),
        powerSource: "trainer",
        events: [],
      };
  }
}

function ergWatts(command: SoftCatchCommand, powerMatchW: number): number {
  return command.kind === "power_match" ? powerMatchW : command.ergW;
}

function stamp(
  events: readonly (SoftCatchEvent | PowerMatchEvent)[],
  atSeconds: number,
): readonly SessionControlEvent[] {
  return events.map((event) => ({ ...event, atSeconds }));
}

function idleTick(
  state: TrainerSessionState,
  advanced: RunnerTransition,
  view: RunnerView,
  status: Exclude<RunnerStatus, "running">,
): TrainerSessionTick {
  const trainerCommand = idleCommand(state.config, status);
  return {
    state: {
      ...state,
      runner: advanced.state,
      displayPowerW: null,
      trainerCommand,
      controlTarget: null,
    },
    events: advanced.events,
    view,
    trainerCommand,
    displayPowerW: null,
    powerSource: powerSourceOf(state.power),
    speedMps: state.speed.speedMps,
    distanceM: state.speed.distanceM,
    record: null,
  };
}

export function tickTrainerSession(
  state: TrainerSessionState,
  sensors: TrainerSensors,
): TrainerSessionTick {
  const { config } = state;
  const ridden = runnerView(state.runner);
  const advanced = tickRunner(state.runner);
  const view = runnerView(advanced.state);
  if (ridden.status !== "running") return idleTick(state, advanced, view, ridden.status);

  const stepChanged = isNewControlTarget(state.controlTarget, view);
  const newStep = isNewStep(state.controlTarget, view);
  const targetW = view.targetWatts ?? 0;
  const caught = stepSoftCatch(state.softCatch, {
    mode: view.mode,
    stepChanged: newStep,
    targetW,
    learnedOffsetW: learnedOffsetW(state.power, targetW),
    trainerRange: config.trainerRange,
    prescribedCadence: view.step.cadenceRpm,
    cadenceRpm: sensors.cadenceRpm,
    actualPowerW: state.displayPowerW,
  });
  const power = stepPowerLayer(state.power, {
    mode: view.mode,
    targetW,
    stepChanged,
    cadenceRpm: sensors.cadenceRpm,
    pmW: sensors.pmW,
    trainerW: sensors.trainerW,
    freezeAdaptation: caught.freezeAdaptation,
    trainerRange: config.trainerRange,
  });
  const speed = stepVirtualSpeed(state.speed, {
    powerW: power.displayPowerW ?? 0,
    riderKg: config.riderKg,
    mode: ridden.mode,
    simGradePercent: simGradePercent(ridden.control),
  });
  const trainerCommand =
    view.status === "running"
      ? controlCommand(view.control, ergWatts(caught.command, power.commandW))
      : idleCommand(config, view.status);
  const commandInForce = state.trainerCommand;
  return {
    state: {
      config,
      runner: advanced.state,
      softCatch: caught.state,
      power: power.layer,
      speed,
      displayPowerW: power.displayPowerW,
      trainerCommand,
      controlTarget: { stepIndex: view.stepIndex, step: view.step, biasPercent: view.biasPercent },
    },
    events: [
      ...advanced.events,
      ...stamp(caught.events, view.elapsedSeconds),
      ...stamp(power.events, view.elapsedSeconds),
    ],
    view,
    trainerCommand,
    displayPowerW: power.displayPowerW,
    powerSource: power.powerSource,
    speedMps: speed.speedMps,
    distanceM: speed.distanceM,
    record: {
      elapsedSeconds: view.elapsedSeconds,
      stepIndex: ridden.stepIndex,
      targetW: ridden.targetWatts,
      commandedW: commandInForce.kind === "erg" ? commandInForce.watts : null,
      displayPowerW: power.displayPowerW,
      powerSource: power.powerSource,
      cadenceRpm: sensors.cadenceRpm,
      heartRateBpm: sensors.heartRateBpm,
      speedMps: speed.speedMps,
      distanceM: speed.distanceM,
    },
  };
}
