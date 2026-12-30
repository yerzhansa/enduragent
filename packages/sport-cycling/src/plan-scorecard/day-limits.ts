import type { AthleteCard, AthleteRule, DateWindow } from "./athlete.js";
import { datesOf, weekdayName, weekdayOf } from "./civil-date.js";
import type { PlanWeek, ScorecardPlan, Weekday } from "./plan.js";
import type { EvidenceSource } from "./result.js";

export type GroupRide = Extract<AthleteRule, { readonly kind: "group-ride" }>;

export interface MinutesLimit {
  readonly minutes: number;
  readonly source: EvidenceSource;
}

function answer(text: string): EvidenceSource {
  return { kind: "athlete-answer", answer: text };
}

function covers(window: DateWindow, date: string): boolean {
  return (window.from === null || window.from <= date) && (window.to === null || date <= window.to);
}

function windowText({ from, to }: DateWindow): string {
  if (from !== null && from === to) return `on ${from}`;
  const start = from === null ? "" : ` from ${from}`;
  const end = to === null ? "" : ` until ${to}`;
  return start + end === "" ? "at any time" : (start + end).trim();
}

export function blockedBy(athlete: AthleteCard, date: string): EvidenceSource | null {
  for (const rule of athlete.rules) {
    if (rule.kind === "weekday-blocked" && rule.weekday === weekdayOf(date))
      return answer(`no riding on ${weekdayName(rule.weekday)}`);
    if (rule.kind === "dates-blocked" && covers(rule, date))
      return answer(`no riding ${windowText(rule)}`);
  }
  return null;
}

export function hardBlockedBy(athlete: AthleteCard, date: string): EvidenceSource | null {
  for (const rule of athlete.rules) {
    if (rule.kind === "weekday-without-hard" && rule.weekday === weekdayOf(date))
      return answer(`no hard riding on ${weekdayName(rule.weekday)}`);
    if (rule.kind === "dates-without-hard" && covers(rule, date))
      return answer(`no hard riding ${windowText(rule)}`);
  }
  return null;
}

export function minutesLimitOn(athlete: AthleteCard, date: string): MinutesLimit | null {
  let limit: MinutesLimit | null = null;
  for (const rule of athlete.rules) {
    const minutes = minutesOf(rule, date);
    if (minutes === null || (limit !== null && limit.minutes <= minutes)) continue;
    limit = { minutes, source: answer(`at most ${minutes} minutes ${whenText(rule)}`) };
  }
  return limit;
}

export const longestRideOn = (athlete: AthleteCard, date: string): number =>
  Math.min(
    athlete.longestRideMinutes,
    minutesLimitOn(athlete, date)?.minutes ?? Number.POSITIVE_INFINITY,
  );

export const minutesAllowedOn = (athlete: AthleteCard, date: string): number =>
  blockedBy(athlete, date) === null ? longestRideOn(athlete, date) : 0;

export const isRideDay = ({ rideDays }: AthleteCard, date: string): boolean =>
  rideDays.kind === "flexible" || rideDays.weekdays.includes(weekdayOf(date));

function minutesOf(rule: AthleteRule, date: string): number | null {
  if (rule.kind === "weekday-minutes")
    return rule.weekday === weekdayOf(date) ? rule.minutes : null;
  if (rule.kind === "dates-minutes") return covers(rule, date) ? rule.minutes : null;
  return null;
}

function whenText(rule: AthleteRule): string {
  if (rule.kind === "dates-minutes") return windowText(rule);
  return rule.kind === "weekday-minutes" ? `on ${weekdayName(rule.weekday)}` : "";
}

export function groupRidesOn(athlete: AthleteCard, weekday: Weekday): GroupRide[] {
  return athlete.rules.filter(
    (rule): rule is GroupRide => rule.kind === "group-ride" && rule.weekday === weekday,
  );
}

export function eventDateIn(plan: ScorecardPlan, athlete: AthleteCard): string | null {
  const first = plan.weeks.at(0);
  const last = plan.weeks.at(-1);
  if (athlete.goal.kind !== "event" || first === undefined || last === undefined) return null;
  const { date } = athlete.goal;
  return first.start <= date && date <= last.end ? date : null;
}

export function openDaysOf(
  week: PlanWeek,
  athlete: AthleteCard,
  eventDate: string | null,
): string[] {
  const taken = new Set(week.sessions.map((session) => session.date));
  return datesOf(week).filter(
    (date) =>
      !taken.has(date) &&
      (eventDate === null || date < eventDate) &&
      blockedBy(athlete, date) === null &&
      minutesLimitOn(athlete, date)?.minutes !== 0,
  );
}
