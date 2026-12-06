import { addDays, daysBetween, rowStart, type FirstDayOfWeek } from "../calendar/dates";

export interface RunningPlan {
  readonly name: string;
  readonly startDateKey: number;
  readonly totalWeeks: number;
}

export type TimelineWeek =
  | {
      readonly kind: "training";
      readonly week: number;
      readonly startDateKey: number;
      readonly endDateKey: number;
      readonly planName: string;
    }
  | {
      readonly kind: "before-plan" | "no-plan";
      readonly startDateKey: number;
      readonly endDateKey: number;
    };

export type TimelineDivider =
  | { readonly kind: "week"; readonly key: string; readonly week: TimelineWeek }
  | { readonly kind: "day"; readonly key: string; readonly dateKey: number };

export type TimelineRow<Row> =
  | { readonly kind: "row"; readonly row: Row }
  | { readonly kind: "divider"; readonly divider: TimelineDivider };

export function dateKeyOfLocalDay(localDay: string): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/u.exec(localDay);
  return match === null ? null : Number(`${match[1]}${match[2]}${match[3]}`);
}

export function dateKeyOfTime(occurredAtMs: number): number {
  const date = new Date(occurredAtMs);
  return date.getFullYear() * 10_000 + (date.getMonth() + 1) * 100 + date.getDate();
}

export function timelineWeek(
  dateKey: number,
  plan: RunningPlan | null,
  firstDay: FirstDayOfWeek,
): TimelineWeek {
  const regionStart = rowStart(dateKey, firstDay);
  if (plan === null) {
    return { kind: "no-plan", startDateKey: regionStart, endDateKey: addDays(regionStart, 6) };
  }
  const offset = daysBetween(plan.startDateKey, dateKey);
  if (offset < 0) {
    const regionEnd = addDays(regionStart, 6);
    const dayBeforePlan = addDays(plan.startDateKey, -1);
    return {
      kind: "before-plan",
      startDateKey: regionStart,
      endDateKey: regionEnd < dayBeforePlan ? regionEnd : dayBeforePlan,
    };
  }
  const index = Math.floor(offset / 7);
  if (index < plan.totalWeeks) {
    const startDateKey = addDays(plan.startDateKey, index * 7);
    return {
      kind: "training",
      week: index + 1,
      startDateKey,
      endDateKey: addDays(startDateKey, 6),
      planName: plan.name,
    };
  }
  const dayAfterPlan = addDays(plan.startDateKey, plan.totalWeeks * 7);
  return {
    kind: "no-plan",
    startDateKey: regionStart > dayAfterPlan ? regionStart : dayAfterPlan,
    endDateKey: addDays(regionStart, 6),
  };
}

export function withTimelineDividers<Row>(input: {
  readonly rows: readonly Row[];
  readonly dateKeyOf: (row: Row) => number | null;
  readonly plan: RunningPlan | null;
  readonly firstDay: FirstDayOfWeek;
}): readonly TimelineRow<Row>[] {
  const result: TimelineRow<Row>[] = [];
  const seen = new Map<string, number>();
  const uniqueKey = (key: string): string => {
    const count = seen.get(key) ?? 0;
    seen.set(key, count + 1);
    return count === 0 ? key : `${key}:${count}`;
  };
  let currentDay: number | null = null;
  let currentWeekStart: number | null = null;
  for (const row of input.rows) {
    const dateKey = input.dateKeyOf(row);
    if (dateKey !== null && dateKey !== currentDay) {
      const week = timelineWeek(dateKey, input.plan, input.firstDay);
      if (week.startDateKey !== currentWeekStart || currentDay === null || dateKey < currentDay) {
        result.push({
          kind: "divider",
          divider: { kind: "week", key: uniqueKey(`week:${week.startDateKey}`), week },
        });
      }
      result.push({
        kind: "divider",
        divider: { kind: "day", key: uniqueKey(`day:${dateKey}`), dateKey },
      });
      currentDay = dateKey;
      currentWeekStart = week.startDateKey;
    }
    result.push({ kind: "row", row });
  }
  return result;
}
