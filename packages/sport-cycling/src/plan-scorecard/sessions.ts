import type { AthleteCard } from "./athlete.js";
import { datesOf, weekdayOf } from "./civil-date.js";
import { groupRidesOn } from "./day-limits.js";
import type { PlanSession, PlanWeek, ScorecardPlan } from "./plan.js";

export interface PlacedSession {
  readonly week: PlanWeek;
  readonly session: PlanSession;
}

export interface DatedSession extends PlacedSession {
  readonly date: string;
}

export function sessionsOf({ weeks }: ScorecardPlan): PlacedSession[] {
  return weeks.flatMap((week) => week.sessions.map((session) => ({ week, session })));
}

export function datedSessionsOf(plan: ScorecardPlan): DatedSession[] {
  return sessionsOf(plan)
    .flatMap(({ week, session }) =>
      session.date === null ? [] : [{ week, session, date: session.date }],
    )
    .sort((left, right) => left.date.localeCompare(right.date));
}

export function undatedIn(week: PlanWeek): PlanSession[] {
  return week.sessions.filter((session) => session.date === null);
}

export function minutesOf(sessions: readonly PlanSession[]): number {
  return sessions.reduce((sum, session) => sum + session.minutes, 0);
}

export function minutesInWeek(week: PlanWeek): number {
  return minutesOf(week.sessions);
}

const saysItIsTheAthletesOwn = ({ role }: PlanSession) => role === "event" || role === "group-ride";

export function ridesToPlace(week: PlanWeek): PlanSession[] {
  return undatedIn(week).filter((session) => !saysItIsTheAthletesOwn(session));
}

export function undatedOwnIn(week: PlanWeek): PlanSession[] {
  return undatedIn(week).filter(saysItIsTheAthletesOwn);
}

export function isAthletesOwn({ role, date }: PlanSession, athlete: AthleteCard): boolean {
  if (date === null) return false;
  if (role === "event") return athlete.goal.kind === "event" && athlete.goal.date === date;
  return role === "group-ride" && groupRidesOn(athlete, weekdayOf(date)).length > 0;
}

export function countAthletesOwn(sessions: readonly PlanSession[], athlete: AthleteCard): number {
  const own = sessions.filter((session) => isAthletesOwn(session, athlete));
  return new Set(own.map(({ role, date }) => `${role} ${date}`)).size;
}

export function groupRideDatesIn(week: PlanWeek, athlete: AthleteCard): string[] {
  return datesOf(week).filter((date) => groupRidesOn(athlete, weekdayOf(date)).length > 0);
}
