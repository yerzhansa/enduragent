import type { AthleteCard } from "../athlete.js";
import { dateAfter, datesOf, daysFrom, weekdayOf } from "../civil-date.js";
import { groupRidesOn, hardBlockedBy } from "../day-limits.js";
import type { Thresholds } from "../thresholds/index.js";
import { roomIn, type DayRoom, type Days } from "./room.js";

function daysApart(dates: readonly string[], fewestDays: number): string[] {
  return dates.reduce<string[]>((chosen, date) => {
    const last = chosen.at(-1);
    return last === undefined || daysFrom(last, date) >= fewestDays ? [...chosen, date] : chosen;
  }, []);
}

function upToTheEvent({ start, end }: Days, eventDate: string | null): Days {
  if (eventDate === null || end < eventDate) return { start, end };
  return { start, end: dateAfter(eventDate, -1) };
}

export function placesForHardRides(
  week: Days,
  athlete: AthleteCard,
  eventDate: string | null,
  thresholds: Thresholds,
): number {
  const { promises, intensity } = thresholds;
  const fewestDays = promises.daysBetweenHardSessions.value;
  const shortestRide = intensity.hardSessionMinutes.value;
  const roomBeforeTheEvent = (days: Days) =>
    roomIn(upToTheEvent(days, eventDate), athlete, thresholds);
  const around = {
    start: dateAfter(week.start, -fewestDays),
    end: dateAfter(week.end, fewestDays),
  };
  const mayBeHard = ({ date }: DayRoom) => hardBlockedBy(athlete, date) === null;
  const isHardGroupRide = ({ date }: DayRoom) =>
    groupRidesOn(athlete, weekdayOf(date)).some(({ effort }) => effort === "hard");
  const own = roomBeforeTheEvent(around)
    .groupRides.filter((day) => isHardGroupRide(day) && mayBeHard(day))
    .map(({ date }) => date);
  const { freeDays, mostPlannedRides, mostPlannedMinutes } = roomBeforeTheEvent(week);
  const possible = freeDays
    .filter((day) => day.minutes >= shortestRide && mayBeHard(day))
    .map(({ date }) => date)
    .filter((date) => own.every((other) => Math.abs(daysFrom(other, date)) >= fewestDays));
  const inTheWeek = new Set(datesOf(week));
  const ownInTheWeek = own.filter((date) => inTheWeek.has(date)).length;
  const events = eventDate !== null && inTheWeek.has(eventDate) ? 1 : 0;
  const allowed = athlete.maxHardSessionsPerWeek ?? Number.POSITIVE_INFINITY;
  return Math.max(
    0,
    Math.min(
      daysApart(possible, fewestDays).length,
      allowed - ownInTheWeek,
      mostPlannedRides - events,
      Math.floor(mostPlannedMinutes / shortestRide),
    ),
  );
}
