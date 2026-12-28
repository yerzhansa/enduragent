import type { AthleteCard, AthleteGoal, EventType } from "../athlete.js";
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

const isLaterOrWithoutADay = (session: PlanSession, other: PlanSession) =>
  other.date !== null && (session.date === null || session.date > other.date);

export function longRideIn(week: PlanWeek, athlete: AthleteCard): PlanSession | null {
  return plannedSessionsIn(week, athlete)
    .filter(({ role }) => role !== "fitness-test")
    .reduce<PlanSession | null>((longest, session) => {
      if (longest === null || session.minutes > longest.minutes) return session;
      const isEqual = session.minutes === longest.minutes;
      return isEqual && isLaterOrWithoutADay(session, longest) ? session : longest;
    }, null);
}
