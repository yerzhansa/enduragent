import type { RideSample } from "@enduragent/engine/calendar";

export const CALCULATED_LAP_FIELDS = [
  "avg_power",
  "max_power",
  "avg_heart_rate",
  "max_heart_rate",
] as const;

export type CalculatedLapField = (typeof CALCULATED_LAP_FIELDS)[number];

function firstAtOrAfter(samples: readonly RideSample[], offsetS: number): number {
  let low = 0;
  let high = samples.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if ((samples[middle]?.offsetS ?? 0) < offsetS) low = middle + 1;
    else high = middle;
  }
  return low;
}

function known(values: readonly (number | null)[]): number[] {
  return values.filter((value): value is number => value !== null && Number.isFinite(value));
}

function total(values: readonly number[]): number {
  return values.reduce((sum, value) => sum + value, 0);
}

export function lapNumbersFromSamples(
  samples: readonly RideSample[],
  fromOffsetS: number,
  toOffsetS: number,
): Partial<Record<CalculatedLapField, number>> {
  const inLap = samples.slice(
    firstAtOrAfter(samples, fromOffsetS),
    firstAtOrAfter(samples, toOffsetS),
  );
  const power = known(inLap.map((sample) => sample.power));
  const heartRate = known(inLap.map((sample) => sample.heartRate));
  return {
    ...(power.length === 0
      ? {}
      : {
          avg_power: Math.round(total(power) / inLap.length),
          max_power: Math.max(...power),
        }),
    ...(heartRate.length === 0
      ? {}
      : {
          avg_heart_rate: Math.round(total(heartRate) / heartRate.length),
          max_heart_rate: Math.max(...heartRate),
        }),
  };
}
