import type { PlanCalendarRideRow } from "@enduragent/coach-contract";
import { describe, expect, it } from "vitest";
import {
  rideRowCalculated,
  rideRowsClock,
  rideRowsColumnId,
  rideRowsColumns,
} from "../src/activity-review/ride-rows";
import { rideRow as row } from "./ride-rows-fixture";

describe("the ride page's lap and interval columns", () => {
  it("leads with time, power and heart rate, then type and name, then the rest and the zone times", () => {
    const rows: PlanCalendarRideRow[] = [
      row({
        numbers: {
          startS: 0,
          elapsedS: 600,
          timeS: 590,
          distanceM: 4_800,
          avgHeartRateBpm: 118,
          maxPowerW: 300,
        },
        type: "work",
        powerZoneS: [10, 20],
        heartRateZoneS: [30],
      }),
      row({
        numbers: { avgPowerW: 142, calories: 91 },
        name: "Sweet spot",
        powerZoneS: [0, 40],
        heartRateZoneS: [50],
      }),
    ];

    expect(rideRowsColumns(rows).map(rideRowsColumnId)).toEqual([
      "timeS",
      "avgPowerW",
      "avgHeartRateBpm",
      "type",
      "name",
      "distanceM",
      "startS",
      "maxPowerW",
      "elapsedS",
      "calories",
      "power-zone-1",
      "power-zone-2",
      "heart-rate-zone-1",
    ]);
  });

  it("leaves out every column that no row has a value for", () => {
    expect(
      rideRowsColumns([row({ numbers: { timeS: 60 } }), row({ numbers: { startS: 60 } })]).map(
        rideRowsColumnId,
      ),
    ).toEqual(["timeS", "startS"]);
  });

  it("writes a time as m:ss, and as h:mm:ss from one hour or for a start", () => {
    expect(rideRowsClock(5, false)).toBe("0:05");
    expect(rideRowsClock(599.6, false)).toBe("10:00");
    expect(rideRowsClock(3_600, false)).toBe("1:00:00");
    expect(rideRowsClock(0, true)).toBe("0:00:00");
    expect(rideRowsClock(42_127, true)).toBe("11:42:07");
  });

  it("marks only the numbers the app calculated", () => {
    const lap = row({ numbers: { avgPowerW: 152, maxPowerW: 312 }, calculated: ["avgPowerW"] });

    expect(rideRowCalculated(lap, { kind: "number", key: "avgPowerW" })).toBe(true);
    expect(rideRowCalculated(lap, { kind: "number", key: "maxPowerW" })).toBe(false);
    expect(rideRowCalculated(lap, { kind: "name" })).toBe(false);
  });
});
