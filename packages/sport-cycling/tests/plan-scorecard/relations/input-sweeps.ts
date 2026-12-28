import type { CreationLimitRule } from "../../../src/creation-limits.js";
import { dateAfter } from "../../../src/plan-scorecard/civil-date.js";
import type { ScorecardPlan } from "../../../src/plan-scorecard/plan.js";
import type { PlanPair } from "../../../src/plan-scorecard/relations/pair-rule.js";
import { PROVISIONAL_THRESHOLDS } from "../../../src/plan-scorecard/thresholds/index.js";
import { NAMED_ATHLETES } from "../athletes/named-athletes.js";
import { dateInPlan, rideDayOf, withRules, withWeek, type Input } from "./input-edits.js";
import { pairOf, type Planner } from "./pair-run.js";

export interface Sweep {
  readonly unit: string;
  readonly hasAmounts: boolean;
  readonly values: readonly number[];
  readonly inputAt: (athlete: Input, value: number) => Input | null;
}

export interface SweptStep {
  readonly input: string;
  readonly athlete: string;
  readonly from: number;
  readonly to: number;
  readonly before: ScorecardPlan;
  readonly after: ScorecardPlan;
  readonly pair: PlanPair;
}

const LARGEST_SMALL_STEP = PROVISIONAL_THRESHOLDS.relations.largestSmallStep.value;
const DATED_LIMIT_MINUTES = 30;
const LONGEST_PLAN_DAYS = 24 * 7;

const between = (first: number, last: number, step = 1): readonly number[] =>
  Array.from({ length: Math.floor((last - first) / step) + 1 }, (_, index) => first + index * step);

const amounts = (unit: string, values: readonly number[], inputAt: Sweep["inputAt"]): Sweep => ({
  unit,
  hasAmounts: true,
  values,
  inputAt,
});

const days = (last: number, inputAt: Sweep["inputAt"]): Sweep => ({
  unit: "days",
  hasAmounts: false,
  values: between(0, last),
  inputAt,
});

const withRule =
  (ruleAt: (athlete: Input, value: number) => CreationLimitRule) =>
  (athlete: Input, value: number): Input =>
    withRules(athlete, ruleAt(athlete, value));

const MINUTES = between(5, 240, 5);

export const INPUT_SWEEPS: Readonly<Record<string, Sweep>> = {
  "goal[event].date": {
    unit: "days from today",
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
      minutes: DATED_LIMIT_MINUTES,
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
      minutes: DATED_LIMIT_MINUTES,
      start: dateInPlan(athlete, day),
    })),
  ),
  "limits.rules[max-duration].end": days(
    14,
    withRule((athlete, day) => ({
      kind: "max-duration",
      minutes: DATED_LIMIT_MINUTES,
      end: dateInPlan(athlete, day),
    })),
  ),
  "limits.rules[max-duration].minutes": amounts(
    "minutes",
    MINUTES,
    withRule((_, minutes) => ({ kind: "max-duration", minutes })),
  ),
  "overrides.start": days(14, (athlete, day) => ({
    ...athlete,
    overrides: { ...athlete.overrides, start: dateAfter(athlete.today, day) },
  })),
  today: days(14, (athlete, day) => ({ ...athlete, today: dateAfter(athlete.today, day) })),
};

const NO_ORDER = "The answers have no order, so no step between them is small.";
const NO_NEIGHBOUR = "Another weekday is another answer: Friday is not a small step from Thursday.";
const CHANGES_NOTHING = "The same-plan rule already covers every step.";

export const NOT_SWEPT: Readonly<Record<string, string>> = {
  "goal.kind": NO_ORDER,
  "goal[event].name": CHANGES_NOTHING,
  "goal[focus].focus": NO_ORDER,
  "week.mode": NO_ORDER,
  "week.baseline": NO_ORDER,
  "limits.rules": "Each kind of limit has a sweep of its own.",
  "limits.rules[].kind": NO_ORDER,
  "limits.rules[weekday-duration].day": NO_NEIGHBOUR,
  "limits.rules[weekday-unavailable].day": NO_NEIGHBOUR,
  "limits.rules[hard-weekday].day": NO_NEIGHBOUR,
  "limits.rules[fixed-ride].day": NO_NEIGHBOUR,
  "limits.rules[fixed-ride].effort": NO_ORDER,
  "overrides.ftp.kind": NO_ORDER,
  "overrides.ftp[eftp|typed].watts": CHANGES_NOTHING,
  "overrides.maxHardSessionsPerWeek":
    "One more hard ride is not a small step: it is up to twice the hard rides.",
  ftp: CHANGES_NOTHING,
  firstDay: NO_NEIGHBOUR,
  fingerprintSource: CHANGES_NOTHING,
};

function namedAthlete(name: string): Input {
  const found = NAMED_ATHLETES.find((athlete) => athlete.name === name);
  if (found === undefined) throw new Error(`No named athlete ${name}.`);
  return found.input;
}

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
  ...Object.fromEntries(NAMED_ATHLETES.map(({ name }) => [name, namedAthlete(name)])),
  "event rider with four fixed days": eventInPlainWeek({
    mode: "fixed",
    weeklyHoursLimit: 7,
    longestWorkoutHours: 3,
    usableWeekdays: [2, 4, 6, 7],
    baseline: "regular",
  }),
  "event rider with flexible days": eventInPlainWeek({
    mode: "flexible",
    weeklyHoursLimit: 9,
    longestWorkoutHours: 3.5,
    baseline: "regular",
  }),
};

const isSmallStep = ({ hasAmounts }: Sweep, from: number, to: number): boolean =>
  !hasAmounts || (to - from) / to <= LARGEST_SMALL_STEP;

export function stepsOf(
  input: string,
  sweep: Sweep,
  planner: Planner,
  athletes: Readonly<Record<string, Input>> = SWEPT_ATHLETES,
): SweptStep[] {
  return Object.entries(athletes).flatMap(([name, athlete]) => {
    const swept = sweep.values.flatMap((value) => {
      const at = sweep.inputAt(athlete, value);
      return at === null ? [] : [{ value, at }];
    });
    return swept.slice(1).flatMap(({ value: to, at: after }, index) => {
      const { value: from, at: before } = swept[index];
      if (!isSmallStep(sweep, from, to)) return [];
      const words = { from: `${from} ${sweep.unit}`, to: `${to} ${sweep.unit}` };
      const pair = pairOf(planner, { before, after, ...words }, input, name);
      if (pair.before.plan === null || pair.after.plan === null) return [];
      return [
        { input, athlete: name, from, to, before: pair.before.plan, after: pair.after.plan, pair },
      ];
    });
  });
}
