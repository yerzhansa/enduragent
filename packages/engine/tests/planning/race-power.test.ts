import { describe, expect, it } from "vitest";
import { PlanCalendarRacePowerSchema } from "@enduragent/coach-contract";
import type { RideSample } from "../../src/planning/planned-done.js";
import { racePower } from "../../src/planning/race-power.js";

const MINUTE = 60;
const HOUR = 3_600;

function ride(seconds: number, watts: (offsetS: number) => number | null): RideSample[] {
  return Array.from({ length: seconds }, (_, offsetS) => ({
    offsetS,
    power: watts(offsetS),
    heartRate: 140,
  }));
}

function steady(seconds: number, watts: number): RideSample[] {
  return ride(seconds, () => watts);
}

function byHour(...watts: readonly number[]): (offsetS: number) => number {
  return (offsetS) => watts[Math.min(watts.length - 1, Math.floor(offsetS / HOUR))] ?? 0;
}

function bars(samples: readonly RideSample[] | null, ftpWatts: number | null) {
  const power = racePower(samples, ftpWatts);
  if (power !== null) PlanCalendarRacePowerSchema.parse(power);
  return power;
}

describe("the race's power by the hour", () => {
  it("averages each whole hour as % of the ride's FTP, with the last part under an hour as its own bar", () => {
    expect(bars(ride(4 * HOUR + 52 * MINUTE, byHour(219, 216, 210, 196, 184)), 288)).toEqual({
      bar: "hour",
      unit: "percent-of-ftp",
      bars: [
        { startS: 0, endS: HOUR, value: 76 },
        { startS: HOUR, endS: 2 * HOUR, value: 75 },
        { startS: 2 * HOUR, endS: 3 * HOUR, value: 73 },
        { startS: 3 * HOUR, endS: 4 * HOUR, value: 68 },
        { startS: 4 * HOUR, endS: 4 * HOUR + 52 * MINUTE, value: 64 },
      ],
    });
  });

  it("joins a last part of 19 minutes to the hour before it", () => {
    const power = bars(ride(3 * HOUR + 19 * MINUTE, byHour(200, 200, 150, 120)), 250);
    expect(power?.bars).toEqual([
      { startS: 0, endS: HOUR, value: 80 },
      { startS: HOUR, endS: 2 * HOUR, value: 80 },
      {
        startS: 2 * HOUR,
        endS: 3 * HOUR + 19 * MINUTE,
        value: Math.round(((60 * 150 + 19 * 120) / 79 / 250) * 100),
      },
    ]);
  });

  it("keeps a last part of exactly 20 minutes as its own bar", () => {
    const power = bars(ride(3 * HOUR + 20 * MINUTE, byHour(200, 200, 150, 120)), 250);
    expect(power?.bars).toEqual([
      { startS: 0, endS: HOUR, value: 80 },
      { startS: HOUR, endS: 2 * HOUR, value: 80 },
      { startS: 2 * HOUR, endS: 3 * HOUR, value: 60 },
      { startS: 3 * HOUR, endS: 3 * HOUR + 20 * MINUTE, value: 48 },
    ]);
  });

  it("uses 20-minute bars for a race of 1 h 59, and joins a last part under 20 minutes to the bar before", () => {
    const power = bars(steady(HOUR + 59 * MINUTE, 200), 250);
    expect(power?.bar).toBe("twenty-minutes");
    expect(power?.bars.map(({ startS, endS }) => [startS / MINUTE, endS / MINUTE])).toEqual([
      [0, 20],
      [20, 40],
      [40, 60],
      [60, 80],
      [80, 119],
    ]);
    expect(power?.bars.every((bar) => bar.value === 80)).toBe(true);
  });

  it("uses hourly bars for a race of exactly 2 hours", () => {
    expect(bars(steady(2 * HOUR, 200), 250)).toEqual({
      bar: "hour",
      unit: "percent-of-ftp",
      bars: [
        { startS: 0, endS: HOUR, value: 80 },
        { startS: HOUR, endS: 2 * HOUR, value: 80 },
      ],
    });
  });

  it("shows one bar for a race under 20 minutes", () => {
    expect(bars(steady(15 * MINUTE, 300), 250)?.bars).toEqual([
      { startS: 0, endS: 15 * MINUTE, value: 120 },
    ]);
  });

  it("shows watts when no FTP is known for the ride", () => {
    expect(bars(ride(4 * HOUR + 52 * MINUTE, byHour(219, 216, 210, 196, 184)), null)).toEqual({
      bar: "hour",
      unit: "watts",
      bars: [
        { startS: 0, endS: HOUR, value: 219 },
        { startS: HOUR, endS: 2 * HOUR, value: 216 },
        { startS: 2 * HOUR, endS: 3 * HOUR, value: 210 },
        { startS: 3 * HOUR, endS: 4 * HOUR, value: 196 },
        { startS: 4 * HOUR, endS: 4 * HOUR + 52 * MINUTE, value: 184 },
      ],
    });
  });

  it("has no bars when the ride has no power", () => {
    expect(
      bars(
        ride(3 * HOUR, () => null),
        250,
      ),
    ).toBeNull();
    expect(bars(null, 250)).toBeNull();
    expect(bars([], 250)).toBeNull();
  });

  it("leaves an hour with no power reading empty, and counts zeros while coasting", () => {
    const power = bars(
      ride(3 * HOUR, (offsetS) =>
        offsetS < HOUR ? (offsetS % 2 === 0 ? 0 : 400) : offsetS < 2 * HOUR ? null : 250,
      ),
      250,
    );
    expect(power?.bars.map((bar) => bar.value)).toEqual([80, null, 100]);
  });
});
