import type { FitLapSpan, FitPosition, FitSample } from "./fit-writer.js";

export interface WorkoutStep {
  readonly minutes: number;
  readonly percent: number;
  readonly rampToPercent?: number;
}

export interface WorkoutBlock {
  readonly label: string;
  readonly repeat?: number;
  readonly steps: readonly WorkoutStep[];
}

export type RideVariant =
  | { readonly kind: "as-planned" }
  | { readonly kind: "cut-short"; readonly repeatBlock: number; readonly cutRep: number }
  | { readonly kind: "easier"; readonly factor: number };

export interface RideTrace {
  readonly samples: readonly FitSample[];
  readonly laps: readonly FitLapSpan[];
}

interface FlatStep {
  readonly durationS: number;
  readonly fromWatts: number;
  readonly toWatts: number;
}

const AIR_DENSITY = 1.2;
const DRAG_AREA = 0.32;
const ROLLING_RESISTANCE = 0.004;
const SYSTEM_MASS_KG = 80;
const GRAVITY = 9.81;
const EARTH_RADIUS_M = 6_371_008.8;
const LOOP_RADIUS_M = 3_200;
const SYNTHETIC_LOOP_CENTER: FitPosition = { latitude: -46, longitude: -127 };

function loopPosition(distanceM: number): FitPosition {
  const angle = distanceM / LOOP_RADIUS_M;
  const degrees = (LOOP_RADIUS_M / EARTH_RADIUS_M) * (180 / Math.PI);
  const latitude = SYNTHETIC_LOOP_CENTER.latitude + degrees * Math.cos(angle);
  return {
    latitude,
    longitude:
      SYNTHETIC_LOOP_CENTER.longitude +
      (degrees * Math.sin(angle)) / Math.cos((latitude * Math.PI) / 180),
  };
}

export function workoutDescription(blocks: readonly WorkoutBlock[]): string {
  return blocks
    .map((block) => {
      const header =
        block.repeat !== undefined && block.repeat > 1
          ? `${block.label} ${block.repeat}x`
          : block.label;
      const steps = block.steps.map((step) =>
        step.rampToPercent === undefined
          ? `- ${step.minutes}m ${step.percent}%`
          : `- ${step.minutes}m ramp ${step.percent}-${step.rampToPercent}%`,
      );
      return [header, ...steps].join("\n");
    })
    .join("\n\n");
}

export function workoutSeconds(blocks: readonly WorkoutBlock[]): number {
  return blocks.reduce(
    (total, block) =>
      total + (block.repeat ?? 1) * block.steps.reduce((sum, step) => sum + step.minutes * 60, 0),
    0,
  );
}

function flatten(
  blocks: readonly WorkoutBlock[],
  ftpWatts: number,
  variant: RideVariant,
): FlatStep[] {
  const flat: FlatStep[] = [];
  const scale = variant.kind === "easier" ? variant.factor : 1;
  blocks.forEach((block, blockIndex) => {
    const repeat = block.repeat ?? 1;
    for (let rep = 0; rep < repeat; rep += 1) {
      const cutting = variant.kind === "cut-short" && variant.repeatBlock === blockIndex;
      if (cutting && rep > variant.cutRep) return;
      block.steps.forEach((step, stepIndex) => {
        const shortened = cutting && rep === variant.cutRep && stepIndex === 0;
        const fromWatts = (step.percent * ftpWatts * scale) / 100;
        flat.push({
          durationS: Math.round(step.minutes * 60 * (shortened ? 0.5 : 1)),
          fromWatts,
          toWatts:
            step.rampToPercent === undefined
              ? fromWatts
              : (step.rampToPercent * ftpWatts * scale) / 100,
        });
      });
    }
  });
  return flat;
}

function speedForWatts(watts: number): number {
  const resistance = ROLLING_RESISTANCE * SYSTEM_MASS_KG * GRAVITY;
  let speed = 8;
  for (let iteration = 0; iteration < 30; iteration += 1) {
    const value =
      0.5 * AIR_DENSITY * DRAG_AREA * speed ** 3 + resistance * speed - Math.max(watts, 20);
    const slope = 1.5 * AIR_DENSITY * DRAG_AREA * speed ** 2 + resistance;
    speed -= value / slope;
  }
  return Math.max(speed, 2);
}

function noise(seed: number): () => number {
  let state = seed % 2_147_483_647;
  if (state <= 0) state += 2_147_483_646;
  return () => {
    state = (state * 16_807) % 2_147_483_647;
    return (state - 1) / 2_147_483_646 - 0.5;
  };
}

export function rideTrace(input: {
  readonly blocks: readonly WorkoutBlock[];
  readonly ftpWatts: number;
  readonly variant: RideVariant;
  readonly power: boolean;
  readonly outdoor: boolean;
  readonly seed: number;
}): RideTrace {
  const steps = flatten(input.blocks, input.ftpWatts, input.variant);
  const random = noise(input.seed);
  const samples: FitSample[] = [];
  const laps: FitLapSpan[] = [];
  let offsetS = 0;
  let distanceM = 0;
  let heartRate = 88;
  let smoothedWatts = steps[0]?.fromWatts ?? 100;
  for (const step of steps) {
    laps.push({ startOffsetS: offsetS, durationS: step.durationS });
    for (let second = 0; second < step.durationS; second += 1) {
      const progress = step.durationS <= 1 ? 0 : second / (step.durationS - 1);
      const target = step.fromWatts + (step.toWatts - step.fromWatts) * progress;
      const watts = Math.max(0, Math.round(target * (1 + 0.05 * random())));
      smoothedWatts += (watts - smoothedWatts) / 30;
      const heartTarget = Math.min(188, Math.max(90, 85 + 82 * (smoothedWatts / input.ftpWatts)));
      heartRate += (heartTarget - heartRate) / 35;
      const speedMps = speedForWatts(watts);
      samples.push({
        offsetS,
        position: input.outdoor ? loopPosition(distanceM) : null,
        watts: input.power ? watts : null,
        heartRate: Math.round(heartRate + random()),
        cadence: watts < 30 ? 0 : Math.round(88 + 4 * random()),
        speedMps,
        distanceM,
      });
      distanceM += speedMps;
      offsetS += 1;
    }
  }
  const last = samples.at(-1);
  if (last !== undefined) {
    samples.push({
      ...last,
      offsetS,
      distanceM,
      position: input.outdoor ? loopPosition(distanceM) : null,
    });
  }
  return { samples, laps };
}
