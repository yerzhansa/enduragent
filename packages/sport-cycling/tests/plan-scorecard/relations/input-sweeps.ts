import type { CreationLimitRule } from "../../../src/creation-limits.js";
import { dateAfter, weekdayName } from "../../../src/plan-scorecard/civil-date.js";
import type { ScorecardPlan, Weekday } from "../../../src/plan-scorecard/plan.js";
import type { PlanPair } from "../../../src/plan-scorecard/relations/pair-rule.js";
import { NAMED_ATHLETES } from "../athletes/named-athletes.js";
import {
  dateInPlan,
  rideDayOf,
  withRules,
  withWeek,
  type EditedPair,
  type Input,
} from "./input-edits.js";
import { pairOf, type Planner } from "./pair-run.js";

export interface Sweep {
  readonly words: (value: number) => string;
  readonly hasAmounts: boolean;
  readonly values: readonly number[];
  readonly inputAt: (athlete: Input, value: number) => Input | null;
}

export interface SweptPair {
  readonly input: string;
  readonly athlete: string;
  readonly from: number;
  readonly to: number;
  readonly before: ScorecardPlan | null;
  readonly after: ScorecardPlan | null;
  readonly edited: EditedPair;
  readonly pair: PlanPair;
}

export interface SweptStep extends SweptPair {
  readonly before: ScorecardPlan;
  readonly after: ScorecardPlan;
}

export const hasTwoPlans = (step: SweptPair): step is SweptStep =>
  step.before !== null && step.after !== null;

export const SHORT_DAY_MINUTES = 30;
export const GROUP_RIDE_MINUTES = 90;
const LONGEST_PLAN_DAYS = 24 * 7;
const HARD_SESSIONS_A_WEEK = [1, 2, 3] as const;

const between = (first: number, last: number, step = 1): readonly number[] =>
  Array.from({ length: Math.floor((last - first) / step) + 1 }, (_, index) => first + index * step);

const amounts = (unit: string, values: readonly number[], inputAt: Sweep["inputAt"]): Sweep => ({
  words: (value) => `${value} ${unit}`,
  hasAmounts: true,
  values,
  inputAt,
});

const days = (last: number, inputAt: Sweep["inputAt"]): Sweep => ({
  words: (value) => `${value} days`,
  hasAmounts: false,
  values: between(0, last),
  inputAt,
});

const withRule =
  (ruleAt: (athlete: Input, value: number) => CreationLimitRule) =>
  (athlete: Input, value: number): Input =>
    withRules(athlete, ruleAt(athlete, value));

const MINUTES = between(5, 240, 5);
const WEEKDAYS: readonly Weekday[] = [1, 2, 3, 4, 5, 6, 7];
const NO_DAY = 0;

const weekdayRule = (ruleOn: (day: Weekday) => CreationLimitRule): Sweep => ({
  words: (value) =>
    WEEKDAYS.filter((day) => day === value)
      .map(weekdayName)
      .at(0) ?? "no such limit",
  hasAmounts: false,
  values: [...WEEKDAYS.flatMap((day) => [NO_DAY, day]), ...WEEKDAYS],
  inputAt: (athlete, value) =>
    withRules(athlete, ...WEEKDAYS.filter((day) => day === value).map(ruleOn)),
});

export const INPUT_SWEEPS: Readonly<Record<string, Sweep>> = {
  "goal[event].date": {
    words: (value) => `${value} days from today`,
    hasAmounts: false,
    values: between(7, LONGEST_PLAN_DAYS + 7),
    inputAt: (athlete, value) =>
      athlete.goal.kind === "event"
        ? { ...athlete, goal: { ...athlete.goal, date: dateAfter(athlete.today, value) } }
        : null,
  },
  "goal[focus].weeks": amounts("weeks", between(4, 24), (athlete, weeks) =>
    athlete.goal.kind === "focus" ? { ...athlete, goal: { ...athlete.goal, weeks } } : null,
  ),
  "week.weeklyHoursLimit": amounts("hours", between(1, 30, 0.5), (athlete, weeklyHoursLimit) =>
    withWeek(athlete, {
      weeklyHoursLimit,
      longestWorkoutHours: Math.min(weeklyHoursLimit, athlete.week.longestWorkoutHours),
    }),
  ),
  "week.longestWorkoutHours": amounts("hours", between(1, 8, 0.5), (athlete, hours) =>
    hours > athlete.week.weeklyHoursLimit
      ? null
      : withWeek(athlete, { longestWorkoutHours: hours }),
  ),
  "week[fixed].usableWeekdays": amounts("ride days", between(1, 7), (athlete, count) =>
    athlete.week.mode === "fixed"
      ? withWeek(athlete, { usableWeekdays: [2, 7, 4, 6, 3, 5, 1].slice(0, count) })
      : null,
  ),
  "limits.rules[weekday-duration].day": weekdayRule((day) => ({
    kind: "weekday-duration",
    day,
    minutes: SHORT_DAY_MINUTES,
  })),
  "limits.rules[weekday-unavailable].day": weekdayRule((day) => ({
    kind: "weekday-unavailable",
    day,
  })),
  "limits.rules[hard-weekday].day": weekdayRule((day) => ({ kind: "hard-weekday", day })),
  "limits.rules[fixed-ride].day": weekdayRule((day) => ({
    kind: "fixed-ride",
    day,
    minutes: GROUP_RIDE_MINUTES,
    effort: "easy",
  })),
  "limits.rules[weekday-duration].minutes": amounts(
    "minutes",
    MINUTES,
    withRule((athlete, minutes) => ({
      kind: "weekday-duration",
      day: rideDayOf(athlete),
      minutes,
    })),
  ),
  "limits.rules[fixed-ride].minutes": amounts(
    "minutes",
    MINUTES,
    withRule((athlete, minutes) => ({
      kind: "fixed-ride",
      day: rideDayOf(athlete),
      minutes,
      effort: "easy",
    })),
  ),
  "limits.rules[time-off].start": days(
    14,
    withRule((athlete, day) => ({
      kind: "time-off",
      start: dateInPlan(athlete, day),
      end: dateInPlan(athlete, 14),
    })),
  ),
  "limits.rules[time-off].end": days(
    14,
    withRule((athlete, day) => ({
      kind: "time-off",
      start: dateInPlan(athlete),
      end: dateInPlan(athlete, day),
    })),
  ),
  "limits.rules[date-duration].date": days(
    14,
    withRule((athlete, day) => ({
      kind: "date-duration",
      date: dateInPlan(athlete, day),
      minutes: SHORT_DAY_MINUTES,
    })),
  ),
  "limits.rules[date-duration].minutes": amounts(
    "minutes",
    MINUTES,
    withRule((athlete, minutes) => ({
      kind: "date-duration",
      date: dateInPlan(athlete),
      minutes,
    })),
  ),
  "limits.rules[no-hard-training|no-training].start": days(
    14,
    withRule((athlete, day) => ({ kind: "no-hard-training", start: dateInPlan(athlete, day) })),
  ),
  "limits.rules[no-hard-training|no-training].end": days(
    14,
    withRule((athlete, day) => ({ kind: "no-hard-training", end: dateInPlan(athlete, day) })),
  ),
  "limits.rules[max-duration].start": days(
    14,
    withRule((athlete, day) => ({
      kind: "max-duration",
      minutes: SHORT_DAY_MINUTES,
      start: dateInPlan(athlete, day),
    })),
  ),
  "limits.rules[max-duration].end": days(
    14,
    withRule((athlete, day) => ({
      kind: "max-duration",
      minutes: SHORT_DAY_MINUTES,
      end: dateInPlan(athlete, day),
    })),
  ),
  "limits.rules[max-duration].minutes": amounts(
    "minutes",
    MINUTES,
    withRule((_, minutes) => ({ kind: "max-duration", minutes })),
  ),
  "overrides.maxHardSessionsPerWeek": amounts(
    "hard sessions",
    HARD_SESSIONS_A_WEEK,
    (athlete, value) => ({
      ...athlete,
      overrides: {
        ...athlete.overrides,
        maxHardSessionsPerWeek: HARD_SESSIONS_A_WEEK.find((each) => each === value),
      },
    }),
  ),
  "overrides.start": days(14, (athlete, day) => ({
    ...athlete,
    overrides: { ...athlete.overrides, start: dateAfter(athlete.today, day) },
  })),
  firstDay: {
    words: (value) =>
      WEEKDAYS.filter((day) => day === value)
        .map(weekdayName)
        .join(),
    hasAmounts: false,
    values: [...WEEKDAYS, 1],
    inputAt: (athlete, value) => ({
      ...athlete,
      firstDay: WEEKDAYS.find((day) => day === value) ?? athlete.firstDay,
    }),
  },
  today: days(14, (athlete, day) => ({ ...athlete, today: dateAfter(athlete.today, day) })),
};

const NO_ORDER = "The answers have no order, so no step between them is small.";
const CHANGES_NOTHING = "The same-plan rule already covers every step.";

export const NOT_SWEPT: Readonly<Record<string, string>> = {
  "goal.kind": NO_ORDER,
  "goal[event].name": CHANGES_NOTHING,
  "goal[focus].focus": NO_ORDER,
  "week.mode": NO_ORDER,
  "week.baseline": NO_ORDER,
  "limits.rules": "Each kind of limit has a sweep of its own.",
  "limits.rules[].kind": NO_ORDER,
  "limits.rules[fixed-ride].effort": NO_ORDER,
  "overrides.ftp.kind": NO_ORDER,
  "overrides.ftp[eftp|typed].watts": CHANGES_NOTHING,
  ftp: CHANGES_NOTHING,
  fingerprintSource: CHANGES_NOTHING,
};

function namedAthlete(name: string): Input {
  const found = NAMED_ATHLETES.find((athlete) => athlete.name === name);
  if (found === undefined) throw new Error(`No named athlete ${name}.`);
  return found.input;
}

const SIX_HOURS = namedAthlete("intermediate with 6 hours a week");

const SWEPT_NAMED_ATHLETES = [
  "beginner with 3 hours a week",
  "intermediate with 6 hours a week",
  "racer with 12 hours a week",
  "rider returning after 4 weeks off",
  "event rider with limits and a group ride",
];

const eventInPlainWeek = (week: Input["week"]): Input => ({
  goal: { kind: "event", name: "Synthetic Gran Fondo", date: "1999-04-25" },
  week,
  limits: { rules: [] },
  overrides: {},
  today: "1999-01-02",
  firstDay: 1,
  ftp: null,
  fingerprintSource: null,
});

export const SWEPT_ATHLETES: Readonly<Record<string, Input>> = {
  ...Object.fromEntries(SWEPT_NAMED_ATHLETES.map((name) => [name, namedAthlete(name)])),
  "rider with fixed days who tests first": {
    ...SIX_HOURS,
    overrides: { ...SIX_HOURS.overrides, ftp: { kind: "test-first" } },
  },
  "event rider with four fixed days": eventInPlainWeek({
    mode: "fixed",
    weeklyHoursLimit: 7,
    longestWorkoutHours: 3,
    usableWeekdays: [2, 4, 6, 7],
    baseline: "regular",
  }),
  "event rider with one fixed day": eventInPlainWeek({
    mode: "fixed",
    weeklyHoursLimit: 3,
    longestWorkoutHours: 3,
    usableWeekdays: [3],
    baseline: "regular",
  }),
  "event rider with two fixed days": eventInPlainWeek({
    mode: "fixed",
    weeklyHoursLimit: 5,
    longestWorkoutHours: 3,
    usableWeekdays: [2, 7],
    baseline: "regular",
  }),
  "event rider with flexible days": eventInPlainWeek({
    mode: "flexible",
    weeklyHoursLimit: 9,
    longestWorkoutHours: 3.5,
    baseline: "regular",
  }),
};

export function stepsOf(
  input: string,
  sweep: Sweep,
  planner: Planner,
  athletes: Readonly<Record<string, Input>> = SWEPT_ATHLETES,
): SweptPair[] {
  return Object.entries(athletes).flatMap(([name, athlete]) => {
    const swept = sweep.values.flatMap((value) => {
      const at = sweep.inputAt(athlete, value);
      return at === null ? [] : [{ value, at }];
    });
    return swept.slice(1).map(({ value: to, at: after }, index) => {
      const { value: from, at: before } = swept[index];
      const edited = { before, after, from: sweep.words(from), to: sweep.words(to) };
      const pair = pairOf(planner, edited, input, name);
      const plans = { before: pair.before.plan, after: pair.after.plan };
      return { input, athlete: name, from, to, ...plans, edited, pair };
    });
  });
}
