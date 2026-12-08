import type { RunnerCommand, RunnerStatus } from "./runner.js";
import {
  commandTrainerSession,
  createTrainerSession,
  tickTrainerSession,
  type TrainerCommand,
  type TrainerRecord,
  type TrainerSensors,
  type TrainerSessionConfig,
  type TrainerSessionEvent,
  type TrainerSessionState,
} from "./session.js";
import { workoutSeconds, type ExecutableWorkout } from "./workout.js";

export const BENCH_BRAKE_FULL_SCALE_W = 600;
export const BENCH_BRAKE_REFERENCE_RPM = 90;
export const BENCH_SLOPE_FLAT_PERCENT = 20;
export const BENCH_SLOPE_PERCENT_PER_GRADE = 8;
export const BENCH_OVERTIME_SECONDS = 3_600;
export const DEFAULT_BENCH_CADENCE_RPM = 90;

export interface RiderSecond {
  readonly cadenceRpm: number;
  readonly pushW: number | null;
}

export type RiderScript = (second: number) => RiderSecond;

export interface SecondWindow {
  readonly fromSecond: number;
  readonly toSecond: number;
}

export interface HeartModel {
  readonly restBpm: number;
  readonly bpmPerW: number;
  readonly lagS: number;
}

export interface BenchScenario {
  readonly rider: RiderScript;
  readonly riderMaxTorqueNm: number;
  readonly trainerBiasW: number;
  readonly trainerLagS: number;
  readonly pmDropouts: readonly SecondWindow[];
  readonly heart: HeartModel;
}

export interface ScheduledCommand {
  readonly atSecond: number;
  readonly command: RunnerCommand;
}

export interface BenchSecond {
  readonly second: number;
  readonly status: RunnerStatus;
  readonly appliedCommand: TrainerCommand;
  readonly truePowerW: number;
  readonly sensors: TrainerSensors;
  readonly record: TrainerRecord | null;
  readonly events: readonly TrainerSessionEvent[];
}

export interface BenchRun {
  readonly timeline: readonly BenchSecond[];
  readonly records: readonly TrainerRecord[];
  readonly events: readonly TrainerSessionEvent[];
  readonly finished: boolean;
  readonly state: TrainerSessionState;
}

interface Plant {
  readonly heldW: number;
  readonly heartBpm: number;
}

interface PlantStep {
  readonly plant: Plant;
  readonly truePowerW: number;
  readonly sensors: TrainerSensors;
}

export function steadyRider(cadenceRpm: number): RiderScript {
  return () => ({ cadenceRpm, pushW: null });
}

export const DEFAULT_BENCH_SCENARIO: BenchScenario = {
  rider: steadyRider(DEFAULT_BENCH_CADENCE_RPM),
  riderMaxTorqueNm: 60,
  trainerBiasW: 0,
  trainerLagS: 1.5,
  pmDropouts: [],
  heart: { restBpm: 60, bpmPerW: 0.35, lagS: 30 },
};

function lagFraction(lagS: number): number {
  return 1 - Math.exp(-1 / lagS);
}

function brakeW(levelPercent: number, cadenceRpm: number): number {
  return (levelPercent / 100) * BENCH_BRAKE_FULL_SCALE_W * (cadenceRpm / BENCH_BRAKE_REFERENCE_RPM);
}

function slopeLevelPercent(gradePercent: number): number {
  return Math.min(
    100,
    Math.max(0, BENCH_SLOPE_FLAT_PERCENT + gradePercent * BENCH_SLOPE_PERCENT_PER_GRADE),
  );
}

function torqueLimitW(torqueNm: number, cadenceRpm: number): number {
  return (torqueNm * cadenceRpm * 2 * Math.PI) / 60;
}

interface Demand {
  readonly heldW: number;
  readonly demandW: number;
}

function trainerDemand(
  command: TrainerCommand,
  heldW: number,
  cadenceRpm: number,
  scenario: BenchScenario,
): Demand {
  const biasW = scenario.trainerBiasW;
  switch (command.kind) {
    case "erg": {
      const nextHeldW = heldW + (command.watts - heldW) * lagFraction(scenario.trainerLagS);
      return { heldW: nextHeldW, demandW: nextHeldW - biasW };
    }
    case "resistance": {
      const demandW = brakeW(command.percent, cadenceRpm);
      return { heldW: demandW + biasW, demandW };
    }
    case "slope": {
      const demandW = brakeW(slopeLevelPercent(command.gradePercent), cadenceRpm);
      return { heldW: demandW + biasW, demandW };
    }
    case "none":
      return { heldW, demandW: heldW - biasW };
  }
}

function isDropped(windows: readonly SecondWindow[], second: number): boolean {
  return windows.some((window) => second >= window.fromSecond && second < window.toSecond);
}

function stepPlant(
  plant: Plant,
  command: TrainerCommand,
  second: number,
  scenario: BenchScenario,
): PlantStep {
  const rider = scenario.rider(second);
  const cadenceRpm = Math.max(0, rider.cadenceRpm);
  const { heldW, demandW } = trainerDemand(command, plant.heldW, cadenceRpm, scenario);
  const truePowerW =
    cadenceRpm > 0
      ? Math.max(
          0,
          Math.min(rider.pushW ?? demandW, torqueLimitW(scenario.riderMaxTorqueNm, cadenceRpm)),
        )
      : 0;
  const { heart } = scenario;
  const heartBpm =
    plant.heartBpm +
    (heart.restBpm + heart.bpmPerW * truePowerW - plant.heartBpm) * lagFraction(heart.lagS);
  return {
    plant: { heldW, heartBpm },
    truePowerW,
    sensors: {
      trainerW: truePowerW > 0 ? Math.max(0, Math.round(truePowerW + scenario.trainerBiasW)) : 0,
      pmW: isDropped(scenario.pmDropouts, second) ? null : Math.round(truePowerW),
      cadenceRpm,
      heartRateBpm: Math.round(heartBpm),
    },
  };
}

export function runBench(
  workout: ExecutableWorkout,
  config: TrainerSessionConfig,
  scenario: BenchScenario,
  commands: readonly ScheduledCommand[] = [],
): BenchRun {
  const started = commandTrainerSession(createTrainerSession(workout, config), "start");
  const limitSeconds = workoutSeconds(workout) + BENCH_OVERTIME_SECONDS;
  const timeline: BenchSecond[] = [];
  let state = started.state;
  let plant: Plant = { heldW: 0, heartBpm: scenario.heart.restBpm };
  let finished = false;
  for (let second = 0; second < limitSeconds && !finished; second += 1) {
    const events: TrainerSessionEvent[] = second === 0 ? [...started.events] : [];
    for (const scheduled of commands) {
      if (scheduled.atSecond !== second) continue;
      const update = commandTrainerSession(state, scheduled.command);
      state = update.state;
      events.push(...update.events);
    }
    const appliedCommand = state.trainerCommand;
    const physics = stepPlant(plant, appliedCommand, second, scenario);
    const tick = tickTrainerSession(state, physics.sensors);
    events.push(...tick.events);
    timeline.push({
      second,
      status: tick.view.status,
      appliedCommand,
      truePowerW: physics.truePowerW,
      sensors: physics.sensors,
      record: tick.record,
      events,
    });
    state = tick.state;
    plant = physics.plant;
    finished = tick.view.status === "finished";
  }
  return {
    timeline,
    records: timeline.flatMap((entry) => (entry.record === null ? [] : [entry.record])),
    events: timeline.flatMap((entry) => entry.events),
    finished,
    state,
  };
}
