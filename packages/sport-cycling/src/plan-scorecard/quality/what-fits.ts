import { exceeds, sum } from "./amounts.js";
import type { RideLoad } from "./load-range.js";

export interface Ride {
  readonly minutes: number;
  readonly load: RideLoad;
}

export interface RidesInTheirRoom {
  readonly rides: readonly Ride[];
  readonly roomPerDay: readonly number[];
}

interface RideThatFits {
  readonly ride: Ride;
  readonly minutes: number;
}

function ridesThatFit(
  rides: readonly Ride[],
  roomPerDay: readonly number[],
  sizeOf: (ride: Ride) => number,
): RideThatFits[] {
  return [...rides]
    .sort((left, right) => sizeOf(left) - sizeOf(right))
    .slice(0, roomPerDay.length)
    .sort((left, right) => right.minutes - left.minutes)
    .map((ride, day) => ({ ride, minutes: Math.min(ride.minutes, roomPerDay[day]) }));
}

function minutesThatFit(rides: readonly Ride[], roomPerDay: readonly number[]): number {
  const kept = ridesThatFit(rides, roomPerDay, ({ minutes }) => minutes);
  return sum(kept.map(({ minutes }) => minutes));
}

export function percentThatFits(
  roomPerDay: readonly number[],
  { rides, roomPerDay: ownRoom }: RidesInTheirRoom,
): number {
  const total = sum(rides.map(({ minutes }) => minutes));
  const taken = minutesThatFit(rides, ownRoom) - minutesThatFit(rides, roomPerDay);
  return taken <= 0 ? 100 : 100 - (taken * 100) / total;
}

export const isCutAgainst = (roomPerDay: readonly number[], reference: RidesInTheirRoom): boolean =>
  exceeds(100, percentThatFits(roomPerDay, reference));
