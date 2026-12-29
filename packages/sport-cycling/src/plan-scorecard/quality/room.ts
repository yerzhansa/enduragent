import type { AthleteCard } from "../athlete.js";
import { datesOf, weekdayOf } from "../civil-date.js";
import { blockedBy, groupRidesOn, minutesLimitOn } from "../day-limits.js";
import type { PlanWeek } from "../plan.js";
import type { Thresholds } from "../thresholds/index.js";
import { sum } from "./amounts.js";

export type Days = Pick<PlanWeek, "start" | "end">;

export interface DayRoom {
  readonly date: string;
  readonly minutes: number;
  readonly isGroupRide: boolean;
}

interface Room {
  readonly groupRides: readonly DayRoom[];
  readonly freeDays: readonly DayRoom[];
  readonly mostPlannedRides: number;
  readonly mostPlannedMinutes: number;
}

export interface RoomOfDays {
  readonly roomPerDay: readonly number[];
  readonly roomOnWeekday: ReadonlyMap<number, number>;
}

const longestFirst = (left: number, right: number): number => right - left;

function timeOn(date: string, athlete: AthleteCard): number {
  if (blockedBy(athlete, date) !== null) return 0;
  const { longestRideMinutes } = athlete;
  return Math.min(longestRideMinutes, minutesLimitOn(athlete, date)?.minutes ?? longestRideMinutes);
}

function roomOn(date: string, athlete: AthleteCard): DayRoom {
  const { rideDays } = athlete;
  const weekday = weekdayOf(date);
  const groupRides = groupRidesOn(athlete, weekday).map(({ minutes }) => minutes);
  if (groupRides.length > 0) {
    const minutes = Math.min(timeOn(date, athlete), Math.max(...groupRides));
    return { date, minutes, isGroupRide: true };
  }
  const isRideDay = rideDays.kind === "flexible" || rideDays.weekdays.includes(weekday);
  return { date, minutes: isRideDay ? timeOn(date, athlete) : 0, isGroupRide: false };
}

export function roomIn(days: Days, athlete: AthleteCard, { promises }: Thresholds): Room {
  const open = datesOf(days)
    .map((date) => roomOn(date, athlete))
    .filter(({ minutes }) => minutes > 0);
  const groupRides = open.filter(({ isGroupRide }) => isGroupRide);
  const taken = sum(groupRides.map(({ minutes }) => minutes));
  return {
    groupRides,
    freeDays: open.filter(({ isGroupRide }) => !isGroupRide),
    mostPlannedRides: Math.max(0, promises.mostRidesPerWeek.value - groupRides.length),
    mostPlannedMinutes: Math.max(0, athlete.weeklyMinutesLimit - taken),
  };
}

const minutesPerDay = (days: readonly DayRoom[]) =>
  days.map(({ minutes }) => minutes).sort(longestFirst);

export function roomForALongRide(days: Days, athlete: AthleteCard, thresholds: Thresholds): number {
  const { freeDays, mostPlannedRides, mostPlannedMinutes } = roomIn(days, athlete, thresholds);
  const [longest = 0] = minutesPerDay(freeDays).slice(0, mostPlannedRides);
  return Math.min(longest, mostPlannedMinutes);
}

export function roomOfDays(days: Days, athlete: AthleteCard, thresholds: Thresholds): RoomOfDays {
  const { groupRides, freeDays, mostPlannedRides } = roomIn(days, athlete, thresholds);
  const planned = minutesPerDay(freeDays).slice(0, mostPlannedRides);
  return {
    roomPerDay: [...minutesPerDay(groupRides), ...planned].sort(longestFirst),
    roomOnWeekday: new Map(
      [...groupRides, ...freeDays].map(({ date, minutes }) => [weekdayOf(date), minutes]),
    ),
  };
}

export const roomInAWeek = (
  roomPerDay: readonly number[],
  { weeklyMinutesLimit }: AthleteCard,
): number => Math.min(weeklyMinutesLimit, sum(roomPerDay));
