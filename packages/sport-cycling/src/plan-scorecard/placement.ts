import type { AthleteCard } from "./athlete.js";
import { dayNumber } from "./civil-date.js";
import { eventDateIn, hardBlockedBy, minutesLimitOn, openDaysOf } from "./day-limits.js";
import { effortOf } from "./intensity.js";
import type { PlanSession, PlanWeek, ScorecardPlan } from "./plan.js";
import { datedSessionsOf, ridesToPlace } from "./sessions.js";
import type { Thresholds } from "./thresholds/index.js";

export interface PlacementRules {
  readonly dayMinutes: boolean;
  readonly daysWithoutHard: boolean;
  readonly hardDaySpacing: boolean;
}

export interface WeekWithoutPlacement {
  readonly week: PlanWeek;
  readonly hardRides: number;
  readonly roomFor: number;
}

interface OpenDay {
  readonly day: number;
  readonly minutes: number;
  readonly mayBeHard: boolean;
}

interface WeekToPlace {
  readonly days: readonly OpenDay[];
  readonly hard: readonly number[];
  readonly others: readonly number[];
  readonly daysApart: number;
}

const NEVER = Number.NEGATIVE_INFINITY;
const longestFirst = (left: number, right: number) => right - left;

function fitOn(rides: readonly number[], days: readonly OpenDay[]): boolean {
  const room = days.map(({ minutes }) => minutes).sort(longestFirst);
  return rides.every((minutes, index) => minutes <= (room[index] ?? NEVER));
}

function earliestLastHardDay(week: WeekToPlace, hardRides: number, after: number): number | null {
  const hard = week.hard.slice(week.hard.length - hardRides);
  let earliest: number | null = null;
  const choose = (from: number, last: number, chosen: readonly OpenDay[]): void => {
    if (chosen.length === hard.length) {
      const free = week.days.filter((day) => !chosen.includes(day));
      if (!fitOn(hard, chosen) || !fitOn(week.others, free)) return;
      earliest = Math.min(earliest ?? Number.POSITIVE_INFINITY, last);
      return;
    }
    week.days.slice(from).forEach((open, index) => {
      if (open.mayBeHard && open.day - last >= week.daysApart)
        choose(from + index + 1, open.day, [...chosen, open]);
    });
  };
  choose(0, after, []);
  return earliest;
}

function mostHardRides(week: WeekToPlace, after: number): number {
  for (let count = week.hard.length - 1; count > 0; count -= 1)
    if (earliestLastHardDay(week, count, after) !== null) return count;
  return 0;
}

export function weeksWithoutPlacement(
  plan: ScorecardPlan,
  athlete: AthleteCard,
  thresholds: Thresholds,
  rules: PlacementRules,
): WeekWithoutPlacement[] {
  const isHard = (session: PlanSession) => effortOf(session, thresholds) === "hard";
  const daysApart = rules.hardDaySpacing ? thresholds.promises.daysBetweenHardSessions.value : 0;
  const eventDate = eventDateIn(plan, athlete);
  const datedHard = datedSessionsOf(plan)
    .filter(({ session }) => isHard(session))
    .map(({ date }) => dayNumber(date));

  const openDays = (week: PlanWeek): OpenDay[] =>
    openDaysOf(week, athlete, eventDate).map((date) => {
      const day = dayNumber(date);
      const limit = rules.dayMinutes ? minutesLimitOn(athlete, date) : null;
      const apart = datedHard.every((other) => Math.abs(other - day) >= daysApart);
      const allowed = !rules.daysWithoutHard || hardBlockedBy(athlete, date) === null;
      return {
        day,
        minutes: limit?.minutes ?? Number.POSITIVE_INFINITY,
        mayBeHard: apart && allowed,
      };
    });

  const found: WeekWithoutPlacement[] = [];
  let last = NEVER;
  for (const week of plan.weeks) {
    const rides = ridesToPlace(week);
    const days = rides.length === 0 ? [] : openDays(week);
    if (rides.length === 0 || rides.length > days.length) continue;
    const minutesOf = (sessions: readonly PlanSession[]) =>
      sessions.map(({ minutes }) => minutes).sort(longestFirst);
    const toPlace: WeekToPlace = {
      days,
      hard: minutesOf(rides.filter(isHard)),
      others: minutesOf(rides.filter((session) => !isHard(session))),
      daysApart,
    };
    const hardRides = toPlace.hard.length;
    const placed = earliestLastHardDay(toPlace, hardRides, last);
    if (placed === null) found.push({ week, hardRides, roomFor: mostHardRides(toPlace, last) });
    last = placed ?? earliestLastHardDay(toPlace, hardRides, NEVER) ?? NEVER;
  }
  return found;
}
