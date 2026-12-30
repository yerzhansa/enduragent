import type { Weekday } from "./plan.js";

const DAY_MS = 86_400_000;
const WEEKDAYS: readonly Weekday[] = [7, 1, 2, 3, 4, 5, 6];
const NAMES = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

export const DAYS_IN_A_WEEK = 7;

export function dayNumber(date: string): number {
  return Date.parse(`${date}T00:00:00Z`) / DAY_MS;
}

export function civilDate(day: number): string {
  return new Date(day * DAY_MS).toISOString().slice(0, 10);
}

export function daysFrom(from: string, to: string): number {
  return dayNumber(to) - dayNumber(from);
}

export function dateAfter(date: string, days: number): string {
  return civilDate(dayNumber(date) + days);
}

export function holdsDate(
  days: { readonly start: string; readonly end: string },
  date: string | null,
): boolean {
  return date !== null && days.start <= date && date <= days.end;
}

export function weekdayOf(date: string): Weekday {
  return WEEKDAYS[new Date(dayNumber(date) * DAY_MS).getUTCDay()];
}

export function mondayOf(date: string): string {
  return dateAfter(date, 1 - weekdayOf(date));
}

export function weekdayName(weekday: Weekday): string {
  return NAMES[weekday - 1];
}

export function datesOf(week: { readonly start: string; readonly end: string }): string[] {
  const days = Math.max(0, daysFrom(week.start, week.end) + 1);
  return Array.from({ length: days }, (_, index) => dateAfter(week.start, index));
}
