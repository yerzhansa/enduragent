import type { CreationBuildInput, CreationFocus } from "../../../src/creation-build-input.js";
import type { CreationLimitRule } from "../../../src/creation-limits.js";
import {
  dateAfter,
  DAYS_IN_A_WEEK,
  weekdayName,
  weekdayOf,
} from "../../../src/plan-scorecard/civil-date.js";
import type { Weekday } from "../../../src/plan-scorecard/plan.js";

export type Input = CreationBuildInput;
type Overrides = Input["overrides"];

export interface EditedPair {
  readonly before: Input;
  readonly after: Input;
  readonly from: string;
  readonly to: string;
}

export type Edit = (input: Input) => EditedPair | null;

const LONGEST_FOCUS_PLAN = 24;
const MOST_WEEKLY_HOURS = 30;
const LONGEST_RIDE_HOURS = 8;
const WEEKS_BEFORE_A_DATED_LIMIT = 3;
const ALL_WEEKDAYS: readonly Weekday[] = [1, 2, 3, 4, 5, 6, 7];

export const withWeek = (input: Input, week: Partial<Input["week"]>): Input => ({
  ...input,
  week: { ...input.week, ...week } as Input["week"],
});

const withOverrides = (input: Input, overrides: Overrides): Input => ({
  ...input,
  overrides: { ...input.overrides, ...overrides },
});

export const withRules = (input: Input, ...rules: readonly CreationLimitRule[]): Input => ({
  ...input,
  limits: { rules: [...input.limits.rules, ...rules] },
});

const startOf = ({ overrides, today }: Input) => overrides.start ?? today;

const nextWeekday = (day: number) => ALL_WEEKDAYS[day % ALL_WEEKDAYS.length];

const dayName = (day: number) => weekdayName(ALL_WEEKDAYS[day - 1]);

function ridePairOfDays({ week }: Input): readonly [Weekday, Weekday] {
  const days =
    week.mode === "flexible"
      ? ALL_WEEKDAYS
      : ALL_WEEKDAYS.filter((day) => week.usableWeekdays.includes(day));
  const first = days[Math.floor(days.length / 2)];
  return [first, days.find((day) => day !== first) ?? nextWeekday(first)];
}

export const rideDayOf = (input: Input): Weekday => ridePairOfDays(input)[0];

export function hoursTo(change: (hours: number) => number): Edit {
  return (input) => {
    const { weeklyHoursLimit } = input.week;
    const hours = change(weeklyHoursLimit);
    if (hours > MOST_WEEKLY_HOURS) return null;
    return {
      before: input,
      after: withWeek(input, { weeklyHoursLimit: hours }),
      from: `${weeklyHoursLimit} hours`,
      to: `${hours} hours`,
    };
  };
}

export function longestRideTo(change: (hours: number) => number): Edit {
  return (input) => {
    const { weeklyHoursLimit, longestWorkoutHours } = input.week;
    const hours = change(longestWorkoutHours);
    if (hours > Math.min(weeklyHoursLimit, LONGEST_RIDE_HOURS)) return null;
    return {
      before: input,
      after: withWeek(input, { longestWorkoutHours: hours }),
      from: `${longestWorkoutHours} hours`,
      to: `${hours} hours`,
    };
  };
}

function weekdaysTo(change: (days: readonly number[]) => readonly number[] | null): Edit {
  return (input) => {
    if (input.week.mode !== "fixed") return null;
    const days = change(input.week.usableWeekdays);
    if (days === null) return null;
    return {
      before: input,
      after: withWeek(input, { usableWeekdays: days }),
      from: input.week.usableWeekdays.map(dayName).join(", "),
      to: days.map(dayName).join(", "),
    };
  };
}

export const reversedRideDays = weekdaysTo((days) =>
  days.length < 2 ? null : [...days].reverse(),
);

export const oneMoreRideDay = weekdaysTo((days) => {
  const added = ALL_WEEKDAYS.find((day) => !days.includes(day));
  return added === undefined ? null : [...days, added];
});

export const rideDaysADayLater: Edit = (input) => {
  const { goal, week } = input;
  if (goal.kind === "event" || week.mode !== "fixed") return null;
  const start = startOf(input);
  const lastOfTheWeek = weekdayOf(dateAfter(start, DAYS_IN_A_WEEK - 1));
  if (week.usableWeekdays.includes(lastOfTheWeek)) return null;
  const before: Input = { ...withOverrides(input, { start }), limits: { rules: [] } };
  const days = week.usableWeekdays.map(nextWeekday);
  return {
    before,
    after: withWeek(before, { usableWeekdays: days }),
    from: week.usableWeekdays.map(dayName).join(", "),
    to: days.map(dayName).join(", "),
  };
};

export function baselineFrom(from: Input["week"]["baseline"], to: Input["week"]["baseline"]): Edit {
  return (input) => ({
    before: withWeek(input, { baseline: from }),
    after: withWeek(input, { baseline: to }),
    from,
    to,
  });
}

export const flexibleWeek: Edit = (input) => {
  if (input.week.mode !== "fixed") return null;
  const { weeklyHoursLimit, longestWorkoutHours, baseline } = input.week;
  return {
    before: input,
    after: {
      ...input,
      week: { mode: "flexible", weeklyHoursLimit, longestWorkoutHours, baseline },
    },
    from: "fixed days",
    to: "flexible days",
  };
};

export function focusFrom(from: CreationFocus, to: CreationFocus): Edit {
  return (input) => {
    const weeks = input.goal.kind === "focus" ? input.goal.weeks : 12;
    return {
      before: { ...input, goal: { kind: "focus", focus: from, weeks } },
      after: { ...input, goal: { kind: "focus", focus: to, weeks } },
      from,
      to,
    };
  };
}

export const oneMoreWeek: Edit = (input) => {
  if (input.goal.kind !== "focus" || input.goal.weeks >= LONGEST_FOCUS_PLAN) return null;
  const { focus, weeks } = input.goal;
  return {
    before: input,
    after: { ...input, goal: { kind: "focus", focus, weeks: weeks + 1 } },
    from: `${weeks} weeks`,
    to: `${weeks + 1} weeks`,
  };
};

export const eventForFocus: Edit = (input) => {
  const weeks = input.goal.kind === "focus" ? input.goal.weeks : 12;
  const date = dateAfter(startOf(input), weeks * 7 - 1);
  return {
    before: { ...input, goal: { kind: "focus", focus: "general", weeks } },
    after: { ...input, goal: { kind: "event", name: "Synthetic Gran Fondo", date } },
    from: "general",
    to: `an event on ${date}`,
  };
};

export const eventRenamed: Edit = (input) => {
  if (input.goal.kind !== "event") return null;
  return {
    before: input,
    after: { ...input, goal: { ...input.goal, name: "Synthetic 300 km Race" } },
    from: input.goal.name,
    to: "Synthetic 300 km Race",
  };
};

export function eventLaterBy(days: number): Edit {
  return (input) => {
    if (input.goal.kind !== "event") return null;
    const date = dateAfter(input.goal.date, days);
    return {
      before: input,
      after: { ...input, goal: { ...input.goal, date } },
      from: input.goal.date,
      to: date,
    };
  };
}

function ruleText(rule: CreationLimitRule): string {
  const { kind, ...fields } = rule;
  return [kind, ...Object.entries(fields).map(([name, value]) => `${name} ${value}`)].join(" ");
}

export function ruleAdded(ruleFor: (input: Input) => CreationLimitRule): Edit {
  return (input) => {
    const rule = ruleFor(input);
    return {
      before: input,
      after: withRules(input, rule),
      from: "no such limit",
      to: ruleText(rule),
    };
  };
}

export function ruleChanged(
  rulesFor: (input: Input) => readonly [CreationLimitRule, CreationLimitRule],
): Edit {
  return (input) => {
    const [was, is] = rulesFor(input);
    return {
      before: withRules(input, was),
      after: withRules(input, is),
      from: ruleText(was),
      to: ruleText(is),
    };
  };
}

export const secondGroupRideOnTheDay: Edit = (input) => {
  const [day] = ridePairOfDays(input);
  const withoutGroupRides: Input = {
    ...input,
    limits: { rules: input.limits.rules.filter(({ kind }) => kind !== "fixed-ride") },
  };
  const first: CreationLimitRule = { kind: "fixed-ride", day, minutes: 60, effort: "easy" };
  const second: CreationLimitRule = { kind: "fixed-ride", day, minutes: 90, effort: "hard" };
  return {
    before: withRules(withoutGroupRides, first),
    after: withRules(withoutGroupRides, first, second),
    from: "one group ride",
    to: "a second, longer and hard one",
  };
};

const LIMITS_ON_TIME: ReadonlySet<CreationLimitRule["kind"]> = new Set([
  "date-duration",
  "max-duration",
  "no-training",
  "time-off",
  "weekday-duration",
  "weekday-unavailable",
]);

export const oneTimeLimitDropped: Edit = (input) => {
  const dropped = input.limits.rules.find(({ kind }) => LIMITS_ON_TIME.has(kind));
  if (dropped === undefined) return null;
  return {
    before: input,
    after: { ...input, limits: { rules: input.limits.rules.filter((rule) => rule !== dropped) } },
    from: ruleText(dropped),
    to: "no such limit",
  };
};

function keepsOneGroupRidePerDay(rules: readonly CreationLimitRule[]): boolean {
  const days = rules.flatMap((rule) => (rule.kind === "fixed-ride" ? [rule.day] : []));
  return new Set(days).size === days.length;
}

export const reversedRules: Edit = (input) => {
  const { rules } = input.limits;
  if (rules.length < 2 || !keepsOneGroupRidePerDay(rules)) return null;
  return {
    before: input,
    after: { ...input, limits: { rules: [...rules].reverse() } },
    from: "one order",
    to: "the reverse order",
  };
};

export const limitThatNeverBinds = ruleAdded((input) => ({
  kind: "max-duration",
  minutes: input.week.longestWorkoutHours * 60,
}));

export const onADayWithoutRides =
  (ruleFor: (day: Weekday) => CreationLimitRule): Edit =>
  (input) => {
    const { week, limits, goal } = input;
    if (week.mode !== "fixed") return null;
    const taken: readonly number[] = [
      ...week.usableWeekdays,
      ...limits.rules.flatMap((rule) => (rule.kind === "fixed-ride" ? [rule.day] : [])),
      ...(goal.kind === "event" ? [weekdayOf(goal.date)] : []),
    ];
    const day = ALL_WEEKDAYS.find((each) => !taken.includes(each));
    if (day === undefined) return null;
    return ruleAdded(() => ruleFor(day))(input);
  };

export const onARideDay =
  (rule: (day: Weekday, otherDay: Weekday) => CreationLimitRule) => (input: Input) =>
    rule(...ridePairOfDays(input));

export const onRideDays =
  (rules: (day: Weekday, otherDay: Weekday) => readonly [CreationLimitRule, CreationLimitRule]) =>
  (input: Input) =>
    rules(...ridePairOfDays(input));

export const aWeekdayLater = nextWeekday;

export function dateInPlan(input: Input, days = 0): string {
  return dateAfter(startOf(input), WEEKS_BEFORE_A_DATED_LIMIT * 7 + days);
}

export function overridden(from: Overrides, to: Overrides, words: [string, string]): Edit {
  return (input) => ({
    before: withOverrides(input, from),
    after: withOverrides(input, to),
    from: words[0],
    to: words[1],
  });
}

const mayStartOn = ({ goal }: Input, date: string) => goal.kind === "focus" || date <= goal.date;

export function startLaterBy(days: number): Edit {
  return (input) => {
    const [was, is] = [dateAfter(input.today, 1), dateAfter(input.today, 1 + days)];
    if (!mayStartOn(input, is)) return null;
    return overridden({ start: was }, { start: is }, [was, is])(input);
  };
}

const withoutStart = (input: Input): Input => {
  const { start: _start, ...overrides } = input.overrides;
  return { ...input, overrides };
};

export function todayLaterBy(days: number): Edit {
  return (input) => {
    const [was, is] = [input.today, dateAfter(input.today, days)];
    if (!mayStartOn(input, dateAfter(is, 7))) return null;
    const before = withoutStart(input);
    return { before, after: { ...before, today: is }, from: was, to: is };
  };
}

function ruleLaterBy(rule: CreationLimitRule, days: number): CreationLimitRule {
  switch (rule.kind) {
    case "date-duration":
      return { ...rule, date: dateAfter(rule.date, days) };
    case "time-off":
      return { ...rule, start: dateAfter(rule.start, days), end: dateAfter(rule.end, days) };
    case "no-training":
    case "no-hard-training":
    case "max-duration":
      return {
        ...rule,
        ...(rule.start === undefined ? {} : { start: dateAfter(rule.start, days) }),
        ...(rule.end === undefined ? {} : { end: dateAfter(rule.end, days) }),
      };
    default:
      return rule;
  }
}

export function everyDateLaterBy(days: number): Edit {
  return (input) => {
    const { today, goal, limits, overrides } = input;
    const { start } = overrides;
    return {
      before: input,
      after: {
        ...input,
        today: dateAfter(today, days),
        goal: goal.kind === "event" ? { ...goal, date: dateAfter(goal.date, days) } : goal,
        limits: { rules: limits.rules.map((rule) => ruleLaterBy(rule, days)) },
        overrides:
          start === undefined ? overrides : { ...overrides, start: dateAfter(start, days) },
      },
      from: today,
      to: dateAfter(today, days),
    };
  };
}

export const firstDayAfterToday: Edit = (input) => {
  const weekday = weekdayOf(input.today);
  if (!mayStartOn(input, dateAfter(input.today, 7))) return null;
  const before = { ...withoutStart(input), firstDay: weekday };
  const firstDay = nextWeekday(weekday);
  return { before, after: { ...before, firstDay }, from: dayName(weekday), to: dayName(firstDay) };
};

export const firstDayAfterAChosenStart: Edit = (input) => {
  const weekday = weekdayOf(input.today);
  const before = { ...withOverrides(input, { start: startOf(input) }), firstDay: weekday };
  const firstDay = nextWeekday(weekday);
  return { before, after: { ...before, firstDay }, from: dayName(weekday), to: dayName(firstDay) };
};

export function ftpTo(change: (watts: number) => number | null): Edit {
  return (input) => {
    const was = input.ftp ?? 200;
    const is = change(was);
    return {
      before: { ...input, ftp: was },
      after: { ...input, ftp: is },
      from: `${was} W`,
      to: is === null ? "not known" : `${is} W`,
    };
  };
}

export const otherFingerprint: Edit = (input) => ({
  before: input,
  after: { ...input, fingerprintSource: { history: { longestRideSeconds: 14_400 } } },
  from: "no ride history",
  to: "a ride history",
});
