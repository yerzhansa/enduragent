import type { RideSample } from "./planned-done.js";

export interface LapNumbers {
  readonly averagePowerW: number | null;
  readonly readingsAveragePowerW: number | null;
  readonly maxPowerW: number | null;
  readonly averageHeartRateBpm: number | null;
  readonly maxHeartRateBpm: number | null;
}

function firstAtOrAfter(samples: readonly RideSample[], offsetS: number): number {
  let low = 0;
  let high = samples.length;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    const sample = samples[middle];
    if (sample !== undefined && sample.offsetS < offsetS) low = middle + 1;
    else high = middle;
  }
  return low;
}

export function samplesIn(
  samples: readonly RideSample[],
  fromS: number,
  toS: number,
): RideSample[] {
  return samples.slice(firstAtOrAfter(samples, fromS), firstAtOrAfter(samples, toS));
}

function known(values: readonly (number | null)[]): number[] {
  return values.filter((value): value is number => value !== null && Number.isFinite(value));
}

function total(values: readonly number[]): number {
  return values.reduce((sum, value) => sum + value, 0);
}

function highest(values: readonly number[]): number {
  return values.reduce((max, value) => Math.max(max, value));
}

export function lapNumbers(samples: readonly RideSample[], fromS: number, toS: number): LapNumbers {
  const inLap = samplesIn(samples, fromS, toS);
  const power = known(inLap.map((sample) => sample.power));
  const heartRate = known(inLap.map((sample) => sample.heartRate));
  return {
    averagePowerW: power.length === 0 ? null : Math.round(total(power) / inLap.length),
    readingsAveragePowerW: power.length === 0 ? null : Math.round(total(power) / power.length),
    maxPowerW: power.length === 0 ? null : highest(power),
    averageHeartRateBpm:
      heartRate.length === 0 ? null : Math.round(total(heartRate) / heartRate.length),
    maxHeartRateBpm: heartRate.length === 0 ? null : highest(heartRate),
  };
}
