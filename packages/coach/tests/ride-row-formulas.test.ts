import { describe, expect, it } from "vitest";
import { ridePlanDetail } from "@enduragent/engine/calendar";
import { lapNumbersFromSamples } from "../src/ride-row-formulas.js";

function samples(
  power: readonly (number | null)[],
  heartRate: readonly (number | null)[] = power.map(() => null),
  fromS = 0,
) {
  return power.map((watts, index) => ({
    offsetS: fromS + index,
    power: watts,
    heartRate: heartRate[index] ?? null,
  }));
}

describe("a lap's numbers calculated from the ride's samples", () => {
  it("averages power over every recorded second, coasting at 0 W included", () => {
    expect(lapNumbersFromSamples(samples([200, 0, 400, 200]), 0, 4)).toEqual({
      avg_power: 200,
      max_power: 400,
    });
  });

  it("counts a second with no power reading as 0 W, as the head unit and intervals.icu do", () => {
    expect(lapNumbersFromSamples(samples([null, null, 300, 300]), 0, 4)).toMatchObject({
      avg_power: 150,
      max_power: 300,
    });
  });

  it("averages heart rate over the seconds that have a reading", () => {
    expect(lapNumbersFromSamples(samples([null, null, null], [140, null, 151]), 0, 3)).toEqual({
      avg_heart_rate: 146,
      max_heart_rate: 151,
    });
  });

  it("rounds an average to the nearest whole number", () => {
    expect(lapNumbersFromSamples(samples([201, 202], [150, 151]), 0, 2)).toMatchObject({
      avg_power: 202,
      avg_heart_rate: 151,
    });
    expect(lapNumbersFromSamples(samples([200, 201, 200]), 0, 3)).toMatchObject({
      avg_power: 200,
    });
  });

  it("takes the samples from the lap's start up to, and not at, its end", () => {
    const ride = samples([100, 100, 300, 300, 500], [120, 120, 160, 160, 190]);

    expect(lapNumbersFromSamples(ride, 2, 4)).toEqual({
      avg_power: 300,
      max_power: 300,
      avg_heart_rate: 160,
      max_heart_rate: 160,
    });
  });

  it("leaves a pause out, because the ride has no samples for it", () => {
    const ride = [...samples([200, 200]), ...samples([400, 400], [null, null], 60)];

    expect(lapNumbersFromSamples(ride, 0, 62)).toMatchObject({ avg_power: 300 });
  });

  it("matches the planned-against-done table for a lap whose power and heart rate drop out", () => {
    const warmUp = samples(
      Array.from({ length: 600 }, () => 150),
      Array.from({ length: 600 }, () => 120),
    );
    const main = samples(
      Array.from({ length: 600 }, (_, second) => (second < 150 ? null : 240)),
      Array.from({ length: 600 }, (_, second) => (second < 300 ? 150 : second < 400 ? null : 165)),
      600,
    );
    const ride = [...warmUp, ...main];
    const detail = ridePlanDetail({
      planWorkoutId: "0000000000000000000000000A",
      plannedS: 1_200,
      race: null,
      content: {
        version: 1,
        zone: "endurance",
        load: 20,
        why: "aerobic-base",
        blocks: [
          {
            kind: "step",
            step: { part: "warm-up", seconds: 600, target: { kind: "range", low: 45, high: 65 } },
          },
          {
            kind: "step",
            step: { part: "main", seconds: 600, target: { kind: "range", low: 65, high: 75 } },
          },
        ],
      },
      ftpWatts: 280,
      ride: { seconds: 1_200, load: 20, averagePowerW: 165 },
      laps: {
        kind: "read",
        laps: [
          { startS: 0, elapsedS: 600, timerS: 600 },
          { startS: 600, elapsedS: 600, timerS: 600 },
        ],
        readAtMs: null,
      },
      samples: ride,
      heartRateZoneSeconds: null,
    });
    if (detail.kind !== "steps" || detail.alignedBy.kind !== "laps") {
      throw new Error("Expected the ride lined up by lap");
    }
    const lap = lapNumbersFromSamples(ride, 600, 1_200);

    expect(lap).toMatchObject({ avg_power: 180, avg_heart_rate: 156 });
    expect(detail.alignedBy.slots[1]?.done).toMatchObject({
      averagePowerW: lap.avg_power,
      averageHeartRateBpm: lap.avg_heart_rate,
    });
  });

  it("gives no power for a lap with no power reading, and nothing for a lap with no samples", () => {
    expect(lapNumbersFromSamples(samples([null, null], [130, 132]), 0, 2)).toEqual({
      avg_heart_rate: 131,
      max_heart_rate: 132,
    });
    expect(lapNumbersFromSamples(samples([200, 200]), 10, 20)).toEqual({});
  });
});
