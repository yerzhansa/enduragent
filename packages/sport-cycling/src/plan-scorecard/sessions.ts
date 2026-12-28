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

export function minutesInWeek(week: PlanWeek): number {
  return week.sessions.reduce((sum, session) => sum + session.minutes, 0);
}

export function isAthletesOwn({ role }: PlanSession): boolean {
  return role === "event" || role === "group-ride";
}

export function athletesOwnIn(week: PlanWeek): number {
  return week.sessions.filter(isAthletesOwn).length;
}
