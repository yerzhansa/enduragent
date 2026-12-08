import type { ControlMode } from "./runner-state.js";

export const BIKE_MASS_KG = 8;
export const ROLLING_RESISTANCE_COEFFICIENT = 0.004;
export const DRAG_AREA_M2 = 0.32;
export const AIR_DENSITY_KG_PER_M3 = 1.225;
export const GRAVITY_MPS2 = 9.80665;
export const VIRTUAL_SPEED_TICK_S = 1;
const SOLVER_ITERATIONS = 64;
const COAST_SUBSTEPS = 10;

export interface VirtualSpeedState {
  readonly speedMps: number;
  readonly distanceM: number;
}

export interface VirtualSpeedInput {
  readonly powerW: number;
  readonly riderKg: number;
  readonly mode: ControlMode;
  readonly simGradePercent: number;
}

export interface RoadConditions {
  readonly powerW: number;
  readonly riderKg: number;
  readonly gradePercent: number;
}

interface RoadLoad {
  readonly massKg: number;
  readonly dragNPerMps2: number;
  readonly gravityAndRollingN: number;
}

export const INITIAL_VIRTUAL_SPEED_STATE: VirtualSpeedState = { speedMps: 0, distanceM: 0 };

export function roadGradePercent(mode: ControlMode, simGradePercent: number): number {
  return mode === "slope" ? simGradePercent : 0;
}

function roadLoad(riderKg: number, gradePercent: number): RoadLoad {
  const massKg = riderKg + BIKE_MASS_KG;
  const theta = Math.atan(gradePercent / 100);
  return {
    massKg,
    dragNPerMps2: 0.5 * AIR_DENSITY_KG_PER_M3 * DRAG_AREA_M2,
    gravityAndRollingN:
      massKg * GRAVITY_MPS2 * (ROLLING_RESISTANCE_COEFFICIENT * Math.cos(theta) + Math.sin(theta)),
  };
}

function pedalPowerW(powerW: number): number {
  return Number.isFinite(powerW) && powerW > 0 ? powerW : 0;
}

function solveSteadySpeed(load: RoadLoad, powerW: number, guessMps: number): number {
  const drag = load.dragNPerMps2;
  const linear = load.gravityAndRollingN;
  if (powerW <= 0 && linear >= 0) return 0;
  const residual = (speed: number): number => drag * speed ** 3 + linear * speed - powerW;
  const slope = (speed: number): number => 3 * drag * speed ** 2 + linear;
  let low = linear < 0 ? Math.sqrt(-linear / (3 * drag)) : 0;
  let high = Math.max(Math.cbrt((2 * powerW) / drag), Math.sqrt(Math.max(0, (-2 * linear) / drag)));
  let speed = Math.min(high, Math.max(low, Number.isFinite(guessMps) ? guessMps : 0));
  for (let iteration = 0; iteration < SOLVER_ITERATIONS; iteration++) {
    const value = residual(speed);
    if (value === 0) return speed;
    if (value < 0) low = speed;
    else high = speed;
    const gradient = slope(speed);
    const newton = speed - value / gradient;
    if (newton === speed) return speed;
    speed = gradient > 0 && newton > low && newton < high ? newton : 0.5 * (low + high);
  }
  return speed;
}

export function steadySpeedMps(road: RoadConditions, guessMps = 0): number {
  return solveSteadySpeed(
    roadLoad(road.riderKg, road.gradePercent),
    pedalPowerW(road.powerW),
    guessMps,
  );
}

function coastSpeedMps(load: RoadLoad, speedMps: number): number {
  const dt = VIRTUAL_SPEED_TICK_S / COAST_SUBSTEPS;
  let speed = speedMps;
  for (let substep = 0; substep < COAST_SUBSTEPS; substep++) {
    const resistanceN = load.gravityAndRollingN + load.dragNPerMps2 * speed ** 2;
    speed = Math.max(0, speed - (dt * resistanceN) / load.massKg);
  }
  return speed;
}

export function stepVirtualSpeed(
  state: VirtualSpeedState,
  input: VirtualSpeedInput,
): VirtualSpeedState {
  const load = roadLoad(input.riderKg, roadGradePercent(input.mode, input.simGradePercent));
  const steady = solveSteadySpeed(load, pedalPowerW(input.powerW), state.speedMps);
  const speedMps = Math.max(steady, coastSpeedMps(load, state.speedMps));
  return { speedMps, distanceM: state.distanceM + speedMps * VIRTUAL_SPEED_TICK_S };
}
