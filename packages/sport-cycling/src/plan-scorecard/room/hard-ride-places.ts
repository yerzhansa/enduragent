import type { AthleteCard } from "../athlete.js";
import { dateAfter, datesOf, daysFrom, weekdayOf } from "../civil-date.js";
import { eventDateIn, groupRidesOn, hardBlockedBy } from "../day-limits.js";
import type { ScorecardPlan } from "../plan.js";
import type { Thresholds } from "../thresholds/index.js";
import { groupRideMinutes, weekRoom, type Days } from "./week-room.js";

export interface HardRidePlaces {
  readonly dates: readonly string[];
  readonly most: number;
  readonly hardGroupRides: number;
}

const earlierOf = (left: string, right: string): string => (left < right ? left : right);
const laterOf = (left: string, right: string): string => (left > right ? left : right);

export function isHardGroupRide(athlete: AthleteCard, date: string): boolean {
  return (
    groupRideMinutes(athlete, date) > 0 &&
    hardBlockedBy(athlete, date) === null &&
    groupRidesOn(athlete, weekdayOf(date)).some(({ effort }) => effort === "hard")
  );
}

export function hardRidePlacesIn(
  days: Days,
  plan: ScorecardPlan,
  athlete: AthleteCard,
  thresholds: Thresholds,
): HardRidePlaces {
  const { promises, intensity } = thresholds;
  const fewestDays = promises.daysBetweenHardSessions.value;
  const shortestRide = intensity.hardSessionMinutes.value;
  const [first, last] = [plan.weeks[0], plan.weeks[plan.weeks.length - 1]];
  const roomInThePlan = ({ start, end }: Days) =>
    weekRoom(
      { start: laterOf(first.start, start), end: earlierOf(last.end, end) },
      athlete,
      thresholds,
      eventDateIn(plan, athlete),
    );
  const around = {
    start: dateAfter(days.start, -fewestDays),
    end: dateAfter(days.end, fewestDays),
  };
  const hardGroupRides = roomInThePlan(around)
    .groupRides.map(({ date }) => date)
    .filter((date) => isHardGroupRide(athlete, date));
  const { freeDays, mostPlannedRides, mostPlannedMinutes } = roomInThePlan(days);
  const dates = freeDays
    .filter(({ date, minutes }) => minutes >= shortestRide && hardBlockedBy(athlete, date) === null)
    .map(({ date }) => date)
    .filter((date) =>
      hardGroupRides.every((other) => Math.abs(daysFrom(other, date)) >= fewestDays),
    );
  const inTheseDays = new Set(datesOf(days));
  const hardGroupRidesHere = hardGroupRides.filter((date) => inTheseDays.has(date)).length;
  const allowed = athlete.maxHardSessionsPerWeek ?? Number.POSITIVE_INFINITY;
  return {
    dates,
    hardGroupRides: hardGroupRidesHere,
    most: Math.max(
      0,
      Math.min(
        allowed - hardGroupRidesHere,
        mostPlannedRides,
        Math.floor(mostPlannedMinutes / shortestRide),
      ),
    ),
  };
}

export function hardRidesThatFit(
  weeks: readonly Pick<HardRidePlaces, "dates" | "most">[],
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
