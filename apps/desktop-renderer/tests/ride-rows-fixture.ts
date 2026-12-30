import type { PlanCalendarRideRow, PlanCalendarRideRowsRead } from "@enduragent/coach-contract";

export function rideRow(extra: Partial<PlanCalendarRideRow> = {}): PlanCalendarRideRow {
  return {
    numbers: {},
    type: null,
    name: null,
    powerZoneS: [],
    heartRateZoneS: [],
    calculated: [],
    ...extra,
  };
}

export const LAP_ROWS: readonly PlanCalendarRideRow[] = [
  rideRow({
    numbers: {
      startS: 0,
      timeS: 600,
      elapsedS: 600,
      distanceM: 5_020,
      avgPowerW: 152,
      maxPowerW: 312,
      avgHeartRateBpm: 118,
      avgSpeedMps: 8.36,
    },
    powerZoneS: [150, 450],
  }),
  rideRow({
    numbers: {
      startS: 600,
      timeS: 300,
      elapsedS: 320,
      distanceM: 2_910,
      avgPowerW: 243,
      maxPowerW: 281,
      avgSpeedMps: 9.7,
    },
    powerZoneS: [0, 300],
  }),
];

export const INTERVAL_ROWS: readonly PlanCalendarRideRow[] = [
  rideRow({
    numbers: { startS: 0, timeS: 592, elapsedS: 592, avgPowerW: 151, avgHeartRateBpm: 118 },
    type: "recovery",
    name: "Warm-up",
  }),
  rideRow({
    numbers: { startS: 592, timeS: 310, elapsedS: 310, avgPowerW: 242, avgHeartRateBpm: 149 },
    type: "work",
  }),
];

export function rideRowsRead(
  activityId: string,
  extra: Partial<Pick<PlanCalendarRideRowsRead, "laps" | "intervals">> = {},
): PlanCalendarRideRowsRead {
  return {
    status: "ride-rows",
    activityId,
    laps: { kind: "rows", rows: [...LAP_ROWS] },
    intervals: { kind: "rows", source: "intervals-icu", rows: [...INTERVAL_ROWS] },
    ...extra,
  };
}
