import type { AthleteCard } from "../athlete.js";
import { datesOf, weekdayOf } from "../civil-date.js";
import { groupRidesOn, isRideDay, minutesAllowedOn } from "../day-limits.js";
import type { PlanWeek } from "../plan.js";
import type { Thresholds } from "../thresholds/index.js";

export type Days = Pick<PlanWeek, "start" | "end">;

export interface DayRoom {
  readonly date: string;
  readonly holds: "event" | "group-ride" | "training";
  readonly minutes: number;
}

export interface WeekRoom {
  readonly days: readonly DayRoom[];
  readonly groupRides: readonly DayRoom[];
  readonly ownRides: readonly DayRoom[];
  readonly freeDays: readonly DayRoom[];
  readonly mostPlannedRides: number;
  readonly mostPlannedMinutes: number;
}

export const EVENT_DAY_IS_A_DAY_LIKE_ANY_OTHER = null;

const longestFirst = (left: number, right: number): number => right - left;
const minutesPerDay = (days: readonly DayRoom[]) => days.map(({ minutes }) => minutes);

export const minutesIn = (days: readonly DayRoom[]): number =>
  days.reduce((total, { minutes }) => total + minutes, 0);

export function groupRideMinutes(athlete: AthleteCard, date: string): number {
  const asked = groupRidesOn(athlete, weekdayOf(date)).map(({ minutes }) => minutes);
  return Math.min(minutesAllowedOn(athlete, date), Math.max(0, ...asked));
}

function dayRoom(date: string, athlete: AthleteCard, eventDate: string | null): DayRoom {
  if (date === eventDate) return { date, holds: "event", minutes: minutesAllowedOn(athlete, date) };
  if (groupRidesOn(athlete, weekdayOf(date)).length > 0)
    return { date, holds: "group-ride", minutes: groupRideMinutes(athlete, date) };
  const minutes = isRideDay(athlete, date) ? minutesAllowedOn(athlete, date) : 0;
  return { date, holds: "training", minutes };
}

export function weekRoom(
  week: Days,
  athlete: AthleteCard,
  { promises }: Thresholds,
  eventDate: string | null,
): WeekRoom {
  const days = datesOf(week)
    .filter((date) => eventDate === null || date <= eventDate)
    .map((date) => dayRoom(date, athlete, eventDate))
    .filter(({ minutes }) => minutes > 0);
  const groupRides = days.filter(({ holds }) => holds === "group-ride");
  const ownRides = days.filter(({ holds }) => holds !== "training");
  return {
    days,
    groupRides,
    ownRides,
    freeDays: days.filter(({ holds }) => holds === "training"),
    mostPlannedRides: Math.max(0, promises.mostRidesPerWeek.value - ownRides.length),
    mostPlannedMinutes: Math.max(0, athlete.weeklyMinutesLimit - minutesIn(groupRides)),
  };
}

export const roomPerPlannedRide = ({ freeDays, mostPlannedRides }: WeekRoom): number[] =>
  minutesPerDay(freeDays).sort(longestFirst).slice(0, mostPlannedRides);

export const roomPerRide = (room: WeekRoom): number[] =>
  [...minutesPerDay(room.ownRides), ...roomPerPlannedRide(room)].sort(longestFirst);

export const roomInAWeek = (
  roomPerDay: readonly number[],
  { weeklyMinutesLimit }: AthleteCard,
): number =>
  Math.min(
    weeklyMinutesLimit,
    roomPerDay.reduce((total, minutes) => total + minutes, 0),
  );

export const roomForAPlannedRide = (room: WeekRoom): number =>
  Math.min(roomPerPlannedRide(room).at(0) ?? 0, room.mostPlannedMinutes);
