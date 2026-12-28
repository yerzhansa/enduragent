import type { AthleteCard, AthleteGoal, EventType } from "../athlete.js";
import { datesOf, weekdayOf } from "../civil-date.js";
import { blockedBy, minutesLimitOn } from "../day-limits.js";
import type { PlanSession, PlanWeek } from "../plan.js";
import { plannedSessionsIn } from "./key-sessions.js";

type Focus = Extract<AthleteGoal, { readonly kind: "focus" }>["focus"];

const LONG_EVENTS: ReadonlySet<EventType> = new Set([
  "gran-fondo",
  "century",
  "stage-race",
  "ultra",
]);
const LONG_RIDE_FOCUSES: ReadonlySet<Focus> = new Set(["endurance", "climbing"]);

export function needsLongRides({ goal, eventType }: AthleteCard): boolean | "event-type-missing" {
  if (goal.kind === "focus") return LONG_RIDE_FOCUSES.has(goal.focus);
  return eventType === undefined ? "event-type-missing" : LONG_EVENTS.has(eventType);
}

export function longRideIn(week: PlanWeek, athlete: AthleteCard): PlanSession | null {
  return plannedSessionsIn(week, athlete)
    .filter(({ role }) => role !== "fitness-test")
    .reduce<PlanSession | null>(
      (longest, session) =>
        longest === null || session.minutes >= longest.minutes ? session : longest,
      null,
    );
}

export function roomForALongRide(week: PlanWeek, athlete: AthleteCard): number {
  const { rideDays, longestRideMinutes } = athlete;
  const minutes = datesOf(week)
    .filter(
      (date) =>
        (rideDays.kind === "flexible" || rideDays.weekdays.includes(weekdayOf(date))) &&
        blockedBy(athlete, date) === null,
    )
    .map((date) =>
      Math.min(longestRideMinutes, minutesLimitOn(athlete, date)?.minutes ?? longestRideMinutes),
    );
  return Math.max(0, ...minutes);
}
