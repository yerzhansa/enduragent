import { describe, expect, it } from "vitest";
import { cyclingPowerZoneBounds, cyclingPowerZoneForWatts } from "../src/zones.js";

describe("cyclingPowerZoneForWatts", () => {
  it("puts each Coggan upper bound in its own zone and one watt above in the next", () => {
    const ftp = 200;
    const cases: readonly (readonly [number, number])[] = [
      [0, 1],
      [110, 1],
      [111, 2],
      [150, 2],
      [151, 3],
      [180, 3],
      [181, 4],
      [210, 4],
      [211, 5],
      [240, 5],
      [241, 6],
      [300, 6],
      [301, 7],
      [2_000, 7],
    ];
    for (const [watts, zone] of cases) {
      expect(cyclingPowerZoneForWatts(watts, ftp), `${watts} W`).toBe(zone);
    }
  });

  it("splits a boundary that falls between whole watts at the exact percent of FTP", () => {
    expect(cyclingPowerZoneForWatts(155, 283)).toBe(1);
    expect(cyclingPowerZoneForWatts(155.7, 283)).toBe(2);
    expect(cyclingPowerZoneForWatts(156, 283)).toBe(2);
  });

  it("keeps exact percent boundaries free of floating-point drift", () => {
    expect(cyclingPowerZoneForWatts(261, 290)).toBe(3);
    expect(cyclingPowerZoneForWatts(55, 100)).toBe(1);
  });

  it("rejects a non-positive FTP and negative or non-finite watts", () => {
    expect(() => cyclingPowerZoneForWatts(100, 0)).toThrow(RangeError);
    expect(() => cyclingPowerZoneForWatts(-1, 250)).toThrow(RangeError);
    expect(() => cyclingPowerZoneForWatts(Number.NaN, 250)).toThrow(RangeError);
  });
});

describe("cyclingPowerZoneBounds", () => {
  it("lists Z1 through Z7 with contiguous watt bounds and an open Z7", () => {
    expect(cyclingPowerZoneBounds(200)).toEqual([
      { zone: 1, lowWatts: 0, highWatts: 110 },
      { zone: 2, lowWatts: 110, highWatts: 150 },
      { zone: 3, lowWatts: 150, highWatts: 180 },
      { zone: 4, lowWatts: 180, highWatts: 210 },
      { zone: 5, lowWatts: 210, highWatts: 240 },
      { zone: 6, lowWatts: 240, highWatts: 300 },
      { zone: 7, lowWatts: 300, highWatts: null },
    ]);
  });

  it("agrees with the zone lookup for every watt from 0 to 600 at FTP 277", () => {
    const ftp = 277;
    const bounds = cyclingPowerZoneBounds(ftp);
    for (let watts = 0; watts <= 600; watts += 1) {
      const containing = bounds.filter(
        (band) =>
          (band.zone === 1 ? watts >= band.lowWatts : watts > band.lowWatts) &&
          (band.highWatts === null || watts <= band.highWatts),
      );
      expect(containing.map((band) => band.zone)).toEqual([cyclingPowerZoneForWatts(watts, ftp)]);
    }
  });
});
