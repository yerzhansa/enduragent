import { lapNumbers, type RideSample } from "@enduragent/engine/calendar";

export const CALCULATED_LAP_FIELDS = [
  "avg_power",
  "max_power",
  "avg_heart_rate",
  "max_heart_rate",
] as const;

export type CalculatedLapField = (typeof CALCULATED_LAP_FIELDS)[number];

export function lapNumbersFromSamples(
  samples: readonly RideSample[],
  fromOffsetS: number,
  toOffsetS: number,
): Partial<Record<CalculatedLapField, number>> {
  const numbers = lapNumbers(samples, fromOffsetS, toOffsetS);
  return {
    ...(numbers.averagePowerW === null ? {} : { avg_power: numbers.averagePowerW }),
    ...(numbers.maxPowerW === null ? {} : { max_power: numbers.maxPowerW }),
    ...(numbers.averageHeartRateBpm === null
      ? {}
      : { avg_heart_rate: numbers.averageHeartRateBpm }),
    ...(numbers.maxHeartRateBpm === null ? {} : { max_heart_rate: numbers.maxHeartRateBpm }),
  };
}
