import { exceeds, sum, type Range } from "./amounts.js";
import { partOf, type RideLoad } from "./load-range.js";
import type { RoomOfDays } from "./room.js";

export interface Ride {
  readonly weekday: number | null;
  readonly minutes: number;
  readonly load: RideLoad;
}

export interface RidesInTheirRoom extends RoomOfDays {
  readonly rides: readonly Ride[];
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

const mostMinutesTaken = (
  roomPerDay: readonly number[],
  { rides, roomPerDay: ownRoom }: RidesInTheirRoom,
): number => minutesThatFit(rides, ownRoom) - minutesThatFit(rides, roomPerDay);

const haveDates = (rides: readonly Ride[]): boolean =>
  rides.every(({ weekday }) => weekday !== null);

function shareTakenOnItsDay(
  { roomOnWeekday }: RoomOfDays,
  { rides, roomOnWeekday: ownRoom }: RidesInTheirRoom,
  { weekday }: Ride,
): number {
  if (weekday === null) return 1;
  const minutes = sum(rides.filter((ride) => ride.weekday === weekday).map((r) => r.minutes));
  const thatFitInto = (room: ReadonlyMap<number, number>) =>
    Math.min(minutes, room.get(weekday) ?? 0);
  return Math.max(0, thatFitInto(ownRoom) - thatFitInto(roomOnWeekday)) / Math.max(1, minutes);
}

function minutesTakenOnTheirDays(room: RoomOfDays, reference: RidesInTheirRoom): number {
  const { rides } = reference;
  if (!haveDates(rides)) return Number.POSITIVE_INFINITY;
  return sum(rides.map((ride) => ride.minutes * shareTakenOnItsDay(room, reference, ride)));
}

function percentLeft({ rides }: RidesInTheirRoom, taken: number): number {
  const total = sum(rides.map(({ minutes }) => minutes));
  return taken <= 0 ? 100 : 100 - (taken * 100) / total;
}

export const percentThatFits = (room: RoomOfDays, reference: RidesInTheirRoom): number =>
  percentLeft(
    reference,
    Math.min(
      mostMinutesTaken(room.roomPerDay, reference),
      minutesTakenOnTheirDays(room, reference),
    ),
  );

export const leastPercentThatFits = (
  roomPerDay: readonly number[],
  reference: RidesInTheirRoom,
): number => percentLeft(reference, mostMinutesTaken(roomPerDay, reference));

interface LoadsInTheRoom {
  readonly fitting: readonly RideLoad[];
  readonly taken: readonly RideLoad[];
}

const splitLoads = (rides: readonly Ride[], shareKept: (ride: Ride) => number): LoadsInTheRoom => ({
  fitting: rides.map((ride) => partOf(ride.load, shareKept(ride))),
  taken: rides.map((ride) => partOf(ride.load, 1 - shareKept(ride))),
});

export function loadsInTheRoom(
  roomPerDay: readonly number[],
  reference: RidesInTheirRoom,
): LoadsInTheRoom {
  const { rides } = reference;
  if (!isCutAgainst(roomPerDay, reference))
    return { fitting: rides.map(({ load }) => load), taken: [] };
  const kept = ridesThatFit(rides, roomPerDay, ({ load }) => load.most);
  const minutesKept = new Map(kept.map(({ ride, minutes }) => [ride, minutes]));
  return splitLoads(rides, (ride) => (minutesKept.get(ride) ?? 0) / Math.max(1, ride.minutes));
}

export function shareOfLoadThatFits(room: RoomOfDays, reference: RidesInTheirRoom): Range {
  const { rides } = reference;
  const inTheRoom = loadsInTheRoom(room.roomPerDay, reference);
  const onTheirDays = splitLoads(rides, (ride) => 1 - shareTakenOnItsDay(room, reference, ride));
  const shareWhen = (keptAt: keyof Range, takenAt: keyof Range) => {
    const shares = (haveDates(rides) ? [inTheRoom, onTheirDays] : [inTheRoom]).map((loads) => {
      const kept = sum(loads.fitting.map((load) => load[keptAt]));
      const taken = sum(loads.taken.map((load) => load[takenAt]));
      return taken === 0 ? 1 : kept / (kept + taken);
    });
    return Math.max(...shares);
  };
  return { least: shareWhen("least", "most"), most: shareWhen("most", "least") };
}

export const isCutAgainst = (roomPerDay: readonly number[], reference: RidesInTheirRoom): boolean =>
  exceeds(100, leastPercentThatFits(roomPerDay, reference));
