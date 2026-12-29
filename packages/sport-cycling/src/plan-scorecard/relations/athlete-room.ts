import type { AthleteCard } from "../athlete.js";
import { datesOf, dayNumber, weekdayOf } from "../civil-date.js";
import {
  blockedBy,
  eventDateIn,
  groupRidesOn,
  hardBlockedBy,
  minutesLimitOn,
} from "../day-limits.js";
import type { AthletePlan } from "../distance/structure-apart.js";
import type { Thresholds } from "../thresholds/index.js";

export interface DayRoom {
  readonly date: string;
  readonly holds: "event" | "group-ride" | "training";
  readonly minutes: number;
}

const sum = (values: readonly number[]) => values.reduce((total, value) => total + value, 0);
const minutesOf = (days: readonly DayRoom[]) => sum(days.map(({ minutes }) => minutes));
const isHeld = ({ minutes }: DayRoom) => minutes > 0;
const isTraining = ({ holds }: DayRoom) => holds === "training";
const isGroupRide = ({ holds }: DayRoom) => holds === "group-ride";
const ownRidesIn = (week: readonly DayRoom[]) => week.filter((day) => !isTraining(day));
const timeBesideGroupRides = (week: readonly DayRoom[], { weeklyMinutesLimit }: AthleteCard) =>
  weeklyMinutesLimit - minutesOf(week.filter(isGroupRide));

export function minutesAllowedOn(card: AthleteCard, date: string): number {
  if (blockedBy(card, date) !== null) return 0;
  return Math.min(
    card.longestRideMinutes,
    minutesLimitOn(card, date)?.minutes ?? Number.POSITIVE_INFINITY,
  );
}

export function groupRideMinutes(card: AthleteCard, date: string): number {
  const asked = groupRidesOn(card, weekdayOf(date)).map(({ minutes }) => minutes);
  return Math.min(minutesAllowedOn(card, date), Math.max(0, ...asked));
}

export function isHardGroupRide(card: AthleteCard, date: string): boolean {
  return (
    groupRideMinutes(card, date) > 0 &&
    hardBlockedBy(card, date) === null &&
    groupRidesOn(card, weekdayOf(date)).some(({ effort }) => effort === "hard")
  );
}

function dayRoom(card: AthleteCard, date: string, eventDate: string | null): DayRoom {
  const { rideDays } = card;
  const weekday = weekdayOf(date);
  if (date === eventDate) return { date, holds: "event", minutes: minutesAllowedOn(card, date) };
  if (groupRidesOn(card, weekday).length > 0)
    return { date, holds: "group-ride", minutes: groupRideMinutes(card, date) };
  const isRideDay = rideDays.kind === "flexible" || rideDays.weekdays.includes(weekday);
  return { date, holds: "training", minutes: isRideDay ? minutesAllowedOn(card, date) : 0 };
}

export function weeksWithRoom({ card, plan }: AthletePlan): DayRoom[][] {
  const eventDate = eventDateIn(plan, card);
  return plan.weeks.map((week) =>
    datesOf(week)
      .filter((date) => eventDate === null || date <= eventDate)
      .map((date) => dayRoom(card, date, eventDate))
      .filter(isHeld),
  );
}

function daysForTraining(week: readonly DayRoom[], { promises }: Thresholds): DayRoom[] {
  const ridesLeft = Math.max(0, promises.mostRidesPerWeek.value - ownRidesIn(week).length);
  return week
    .filter(isTraining)
    .sort((left, right) => right.minutes - left.minutes)
    .slice(0, ridesLeft);
}

export function mostGroupRiding(athlete: AthletePlan): number {
  const { weeklyMinutesLimit } = athlete.card;
  return sum(
    weeksWithRoom(athlete).map((week) =>
      Math.min(weeklyMinutesLimit, minutesOf(week.filter(isGroupRide))),
    ),
  );
}

export function mostRidingBesideGroupRides(athlete: AthletePlan, thresholds: Thresholds): number {
  return sum(
    weeksWithRoom(athlete).map((week) =>
      Math.max(
        0,
        Math.min(
          timeBesideGroupRides(week, athlete.card),
          minutesOf(daysForTraining(week, thresholds)),
        ),
      ),
    ),
  );
}

export function mostRiding(athlete: AthletePlan, thresholds: Thresholds): number {
  return sum(
    weeksWithRoom(athlete).map((week) => {
      const held = minutesOf(ownRidesIn(week)) + minutesOf(daysForTraining(week, thresholds));
      return Math.min(athlete.card.weeklyMinutesLimit, held);
    }),
  );
}

export function longestPossibleRide(athlete: AthletePlan, thresholds: Thresholds): number {
  const { weeklyMinutesLimit } = athlete.card;
  const upTo = (thresholds.relations.longRideUpTo.value * weeklyMinutesLimit) / 100;
  const longest = weeksWithRoom(athlete).map((week) => {
    const timeLeft = timeBesideGroupRides(week, athlete.card);
    const [best] = daysForTraining(week, thresholds);
    return Math.max(
      ...week.filter(isGroupRide).map(({ minutes }) => Math.min(minutes, weeklyMinutesLimit)),
      Math.min(best?.minutes ?? 0, timeLeft, upTo),
    );
  });
  return Math.max(0, ...longest);
}

function hardSessionsLeft(
  week: readonly DayRoom[],
  card: AthleteCard,
  hardGroupRides: number,
  { intensity, promises }: Thresholds,
): number {
  return Math.min(
    (card.maxHardSessionsPerWeek ?? Number.POSITIVE_INFINITY) - hardGroupRides,
    promises.mostRidesPerWeek.value - ownRidesIn(week).length,
    Math.floor(timeBesideGroupRides(week, card) / intensity.hardSessionMinutes.value),
  );
}

interface HardSessions {
  readonly groupRides: number;
  readonly planned: number;
}

function hardSessionsIn(athlete: AthletePlan, thresholds: Thresholds): HardSessions {
  const { card } = athlete;
  const apart = thresholds.promises.daysBetweenHardSessions.value;
  const weeks = weeksWithRoom(athlete);
  const isHardGroupDay = (day: DayRoom) => isGroupRide(day) && isHardGroupRide(card, day.date);
  const taken = weeks
    .flat()
    .filter(isHardGroupDay)
    .map(({ date }) => dayNumber(date));
  const groupRides = taken.length;
  for (const week of weeks) {
    const hardGroupRides = week.filter(isHardGroupDay).length;
    let left = hardSessionsLeft(week, card, hardGroupRides, thresholds);
    for (const { date, minutes } of week.filter(isTraining)) {
      const day = dayNumber(date);
      const mayBeHard =
        minutes >= thresholds.intensity.hardSessionMinutes.value &&
        hardBlockedBy(card, date) === null &&
        taken.every((other) => Math.abs(day - other) >= apart);
      if (left < 1 || !mayBeHard) continue;
      taken.push(day);
      left -= 1;
    }
  }
  return { groupRides, planned: taken.length - groupRides };
}

export function mostHardSessions(athlete: AthletePlan, thresholds: Thresholds): number {
  const { groupRides, planned } = hardSessionsIn(athlete, thresholds);
  return groupRides + planned;
}

export const mostHardSessionsBesideGroupRides = (
  athlete: AthletePlan,
  thresholds: Thresholds,
): number => hardSessionsIn(athlete, thresholds).planned;
