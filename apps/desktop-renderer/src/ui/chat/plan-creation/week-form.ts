import type {
  PlanCreationBaseline,
  PlanCreationWeek,
  PlanCreationWeekSource,
} from "@enduragent/coach-contract";

export interface WeekForm {
  readonly hours: number | null;
  readonly longest: number | null;
  readonly days: readonly number[];
  readonly flexible: boolean;
  readonly baseline: PlanCreationBaseline | null;
}

export const EMPTY_WEEK_FORM: WeekForm = {
  hours: null,
  longest: null,
  days: [],
  flexible: false,
  baseline: null,
};

const HOURS = { min: 1, max: 30, start: 6 } as const;
const LONGEST = { min: 1, max: 8, start: 2 } as const;
const STEP = 0.5;

export function weekForm(week: PlanCreationWeek): WeekForm {
  return {
    hours: week.weeklyHoursLimit,
    longest: week.longestWorkoutHours,
    days: week.mode === "fixed" ? week.usableWeekdays : [],
    flexible: week.mode === "flexible",
    baseline: week.baseline,
  };
}

export function weekFromForm(
  form: WeekForm,
  source: PlanCreationWeekSource,
): PlanCreationWeek | null {
  if (form.hours === null || form.longest === null || form.baseline === null) return null;
  if (form.longest > form.hours) return null;
  const shared = {
    weeklyHoursLimit: form.hours,
    longestWorkoutHours: form.longest,
    baseline: form.baseline,
    source,
  };
  if (form.flexible) return { mode: "flexible", ...shared };
  if (form.days.length === 0) return null;
  return {
    mode: "fixed",
    usableWeekdays: [...form.days].sort((left, right) => left - right),
    ...shared,
  };
}

export function sameWeekValues(left: PlanCreationWeek, right: PlanCreationWeek): boolean {
  const days = (week: PlanCreationWeek): string =>
    week.mode === "fixed" ? [...week.usableWeekdays].sort().join(",") : "flexible";
  return (
    left.weeklyHoursLimit === right.weeklyHoursLimit &&
    left.longestWorkoutHours === right.longestWorkoutHours &&
    left.baseline === right.baseline &&
    days(left) === days(right)
  );
}

export function acceptedSource(
  week: PlanCreationWeek,
  prefill: PlanCreationWeek | null,
): PlanCreationWeekSource {
  return prefill !== null && sameWeekValues(week, prefill) ? prefill.source : { kind: "athlete" };
}

export interface FormStep {
  readonly canDecrease: boolean;
  readonly canIncrease: boolean;
  readonly decrease: (form: WeekForm) => WeekForm;
  readonly increase: (form: WeekForm) => WeekForm;
}

export function hoursStep(form: WeekForm): FormStep {
  const hours = form.hours;
  const set =
    (next: number) =>
    (current: WeekForm): WeekForm => ({
      ...current,
      hours: next,
      longest: current.longest === null ? null : Math.min(current.longest, next),
    });
  return {
    canDecrease: hours === null || hours > HOURS.min,
    canIncrease: hours === null || hours < HOURS.max,
    decrease: set(hours === null ? HOURS.start : hours - STEP),
    increase: set(hours === null ? HOURS.start : hours + STEP),
  };
}

export function longestStep(form: WeekForm): FormStep {
  const longest = form.longest;
  const ceiling = Math.min(LONGEST.max, form.hours ?? LONGEST.max);
  const set =
    (next: number) =>
    (current: WeekForm): WeekForm => ({ ...current, longest: next });
  const start = Math.min(LONGEST.start, ceiling);
  return {
    canDecrease: longest === null || longest > LONGEST.min,
    canIncrease: longest === null || longest < ceiling,
    decrease: set(longest === null ? start : longest - STEP),
    increase: set(longest === null ? start : longest + STEP),
  };
}

export function toggleDay(form: WeekForm, day: number): WeekForm {
  return {
    ...form,
    days: form.days.includes(day) ? form.days.filter((item) => item !== day) : [...form.days, day],
  };
}
