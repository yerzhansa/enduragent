import type { AthleteCard } from "../athlete.js";
import { dateAfter, datesOf, daysFrom, weekdayOf } from "../civil-date.js";
import { eventDateIn, groupRidesOn, hardBlockedBy } from "../day-limits.js";
import type { ScorecardPlan } from "../plan.js";
import type { Thresholds } from "../thresholds/index.js";
import { roomIn, type DayRoom, type Days } from "./room.js";

export interface HardRidePlaces {
  readonly dates: readonly string[];
  readonly most: number;
}

const earlierOf = (left: string, right: string): string => (left < right ? left : right);
const laterOf = (left: string, right: string): string => (left > right ? left : right);

export function hardRidePlacesIn(
  days: Days,
  plan: ScorecardPlan,
  athlete: AthleteCard,
  thresholds: Thresholds,
): HardRidePlaces {
  const { promises, intensity } = thresholds;
  const fewestDays = promises.daysBetweenHardSessions.value;
  const shortestRide = intensity.hardSessionMinutes.value;
  const eventDate = eventDateIn(plan, athlete);
  const lastDayOfPlan = plan.weeks[plan.weeks.length - 1].end;
  const lastDay =
    eventDate === null ? lastDayOfPlan : earlierOf(lastDayOfPlan, dateAfter(eventDate, -1));
  const roomInThePlan = ({ start, end }: Days) =>
    roomIn(
      { start: laterOf(plan.weeks[0].start, start), end: earlierOf(lastDay, end) },
      athlete,
      thresholds,
    );
  const around = {
    start: dateAfter(days.start, -fewestDays),
    end: dateAfter(days.end, fewestDays),
  };
  const mayBeHard = ({ date }: DayRoom) => hardBlockedBy(athlete, date) === null;
  const isHardGroupRide = ({ date }: DayRoom) =>
    groupRidesOn(athlete, weekdayOf(date)).some(({ effort }) => effort === "hard");
  const own = roomInThePlan(around)
    .groupRides.filter((day) => isHardGroupRide(day) && mayBeHard(day))
    .map(({ date }) => date);
  const { freeDays, mostPlannedRides, mostPlannedMinutes } = roomInThePlan(days);
  const dates = freeDays
    .filter((day) => day.minutes >= shortestRide && mayBeHard(day))
    .map(({ date }) => date)
    .filter((date) => own.every((other) => Math.abs(daysFrom(other, date)) >= fewestDays));
  const inTheseDays = new Set(datesOf(days));
  const ownInTheseDays = own.filter((date) => inTheseDays.has(date)).length;
  const events = eventDate !== null && inTheseDays.has(eventDate) ? 1 : 0;
  const allowed = athlete.maxHardSessionsPerWeek ?? Number.POSITIVE_INFINITY;
  return {
    dates,
    most: Math.max(
      0,
      Math.min(
        allowed - ownInTheseDays,
        mostPlannedRides - events,
        Math.floor(mostPlannedMinutes / shortestRide),
      ),
    ),
  };
}

export function hardRidesThatFit(
  weeks: readonly HardRidePlaces[],
  { promises }: Thresholds,
  mostInAWeek = Number.POSITIVE_INFINITY,
): number {
  const fewestDays = promises.daysBetweenHardSessions.value;
  const chosen: string[] = [];
  for (const { dates, most } of weeks) {
    let left = Math.min(most, mostInAWeek);
    for (const date of dates) {
      const last = chosen.at(-1);
      if (left < 1 || (last !== undefined && daysFrom(last, date) < fewestDays)) continue;
      chosen.push(date);
      left -= 1;
    }
  }
  return chosen.length;
}
