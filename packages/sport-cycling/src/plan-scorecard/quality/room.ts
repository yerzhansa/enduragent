import type { AthleteCard } from "../athlete.js";
import { datesOf, dateAfter, daysFrom, weekdayOf } from "../civil-date.js";
import { blockedBy, groupRidesOn, hardBlockedBy, minutesLimitOn } from "../day-limits.js";
import type { PlanWeek } from "../plan.js";
import type { Thresholds } from "../thresholds/index.js";
import { exceeds, sum } from "./amounts.js";

type Days = Pick<PlanWeek, "start" | "end">;

export interface RoomAndRides {
  readonly roomPerDay: readonly number[];
  readonly rideMinutes: readonly number[];
}

export const longestFirst = (left: number, right: number): number => right - left;

const hasGroupRide = (date: string, athlete: AthleteCard) =>
  groupRidesOn(athlete, weekdayOf(date)).length > 0;

function roomOn(date: string, athlete: AthleteCard): number {
  const { rideDays, longestRideMinutes } = athlete;
  const mayRide =
    rideDays.kind === "flexible" ||
    rideDays.weekdays.includes(weekdayOf(date)) ||
    hasGroupRide(date, athlete);
  if (!mayRide || blockedBy(athlete, date) !== null) return 0;
  return Math.min(longestRideMinutes, minutesLimitOn(athlete, date)?.minutes ?? longestRideMinutes);
}

const roomForAPlannedRide = (date: string, athlete: AthleteCard) =>
  hasGroupRide(date, athlete) ? 0 : roomOn(date, athlete);

export const roomForALongRide = (week: Days, athlete: AthleteCard): number =>
  Math.max(0, ...datesOf(week).map((date) => roomForAPlannedRide(date, athlete)));

export const roomPerDayIn = (days: Days, athlete: AthleteCard): readonly number[] =>
  datesOf(days)
    .map((date) => roomOn(date, athlete))
    .sort(longestFirst);

export function roomInAWeek(
  roomPerDay: readonly number[],
  { weeklyMinutesLimit }: AthleteCard,
  { promises }: Thresholds,
): number {
  return Math.min(weeklyMinutesLimit, sum(roomPerDay.slice(0, promises.mostRidesPerWeek.value)));
}

export function isCutAgainst(roomPerDay: readonly number[], reference: RoomAndRides): boolean {
  const minutesThatFit = (room: readonly number[]) =>
    sum(reference.rideMinutes.map((minutes, index) => Math.min(minutes, room[index] ?? 0)));
  return exceeds(minutesThatFit(reference.roomPerDay), minutesThatFit(roomPerDay));
}

function isOwnHardRideOn(date: string, athlete: AthleteCard): boolean {
  return (
    groupRidesOn(athlete, weekdayOf(date)).some(({ effort }) => effort === "hard") &&
    hardBlockedBy(athlete, date) === null &&
    roomOn(date, athlete) > 0
  );
}

export function placesForHardRides(
  week: Days,
  athlete: AthleteCard,
  eventDate: string | null,
  { promises, intensity }: Thresholds,
): number {
  const daysApart = promises.daysBetweenHardSessions.value;
  const isBeforeTheEvent = (date: string) => eventDate === null || date < eventDate;
  const around = { start: dateAfter(week.start, -daysApart), end: dateAfter(week.end, daysApart) };
  const own = datesOf(around).filter(
    (date) => isBeforeTheEvent(date) && isOwnHardRideOn(date, athlete),
  );
  const mayBeHard = datesOf(week).filter(
    (date) =>
      isBeforeTheEvent(date) &&
      hardBlockedBy(athlete, date) === null &&
      roomForAPlannedRide(date, athlete) >= intensity.hardSessionMinutes.value &&
      own.every((other) => Math.abs(daysFrom(other, date)) >= daysApart),
  );
  const chosen = mayBeHard.reduce<string[]>((days, date) => {
    const last = days.at(-1);
    return last === undefined || daysFrom(last, date) >= daysApart ? [...days, date] : days;
  }, []);
  const ownInTheWeek = own.filter((date) => week.start <= date && date <= week.end).length;
  const allowed = athlete.maxHardSessionsPerWeek ?? chosen.length + ownInTheWeek;
  return Math.min(chosen.length, Math.max(0, allowed - ownInTheWeek));
}
