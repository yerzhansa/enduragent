import type { PlanCalendarRide } from "@enduragent/coach-contract";

export const POWER_ZONES = ["zone1", "zone2", "zone3", "zone4Up"] as const;

export type PowerZone = (typeof POWER_ZONES)[number];

export interface PowerZoneShare {
  readonly percent: number;
  readonly minutes: number;
}

export type PowerZoneShares = Readonly<Record<PowerZone, PowerZoneShare>>;

const SECONDS_PER_MINUTE = 60;

function sum(parts: readonly number[]): number {
  return parts.reduce((total, part) => total + part, 0);
}

function apportioned(parts: readonly number[], whole: number): number[] {
  const total = sum(parts);
  const exact = parts.map((part) => (part * whole) / total);
  const floors = exact.map((value) => Math.floor(value));
  const raised = new Set(
    exact
      .map((value, index) => ({ index, rest: value - Math.floor(value) }))
      .sort((left, right) => right.rest - left.rest || left.index - right.index)
      .slice(0, whole - sum(floors))
      .map((part) => part.index),
  );
  return floors.map((floor, index) => (raised.has(index) ? floor + 1 : floor));
}

export function shownPowerZones(ride: PlanCalendarRide): PowerZoneShares | null {
  if (ride.plan !== null || ride.powerZoneSeconds === null) return null;
  const [zone1 = 0, zone2 = 0, zone3 = 0, ...above] = ride.powerZoneSeconds;
  const seconds = [zone1, zone2, zone3, sum(above)];
  const total = sum(seconds);
  if (total === 0) return null;
  const percents = apportioned(seconds, 100);
  const minutes = apportioned(seconds, Math.round(total / SECONDS_PER_MINUTE));
  const share = (index: number): PowerZoneShare => ({
    percent: percents[index],
    minutes: minutes[index],
  });
  return { zone1: share(0), zone2: share(1), zone3: share(2), zone4Up: share(3) };
}
