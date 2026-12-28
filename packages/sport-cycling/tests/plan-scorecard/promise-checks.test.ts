import { describe, expect, it } from "vitest";
import type { AthleteCard } from "../../src/plan-scorecard/athlete.js";
import { violationText } from "../../src/plan-scorecard/outcome.js";
import type { PlanSession, ScorecardPlan } from "../../src/plan-scorecard/plan.js";
import { PROMISE_CHECKS } from "../../src/plan-scorecard/promises/index.js";
import { PLAN_CHECKS, scorePlan } from "../../src/plan-scorecard/scorecard.js";
import { PROVISIONAL_THRESHOLDS } from "../../src/plan-scorecard/thresholds/index.js";
import { outcomeOf, textsOf, weeksIn } from "./check-outcome.js";
import { KNOWN_BREAKS } from "./plans/known-breaks.js";
import { PLAN_A } from "./plans/plan-a.js";
import { PLAN_B } from "./plans/plan-b.js";
import { PLAN_C } from "./plans/plan-c.js";
import {
  hardRide,
  rideAdded,
  rideChanged,
  SOUND_ATHLETE,
  SOUND_PLAN,
  startedLater,
  testedIn,
  weekChanged,
  withoutDates,
  withoutRides,
} from "./plans/sound-plan.js";
import { TWELVE_WEEK_EXAMPLE } from "./plans/twelve-week-example.js";
import {
  easyRide,
  eventRide,
  PLAN_START,
  SATURDAY,
  SUNDAY,
  THURSDAY,
  TUESDAY,
  WEDNESDAY,
  writtenPlan,
  type WrittenPlan,
} from "./plans/written-plan.js";

const FRIDAY = 5;
const EVENT_DATE = "1999-01-31";

interface PromiseCase {
  readonly kept?: ScorecardPlan;
  readonly broken: ScorecardPlan;
  readonly athlete?: Partial<AthleteCard>;
  readonly says: string;
}

const hardSteps = hardRide(TUESDAY).steps;
const event: Partial<PlanSession> = {
  name: "Synthetic Gran Fondo",
  role: "event",
  minutes: 90,
  steps: null,
};
const EVENT_WEEK = [easyRide(TUESDAY, 30), eventRide(SUNDAY, "Synthetic Gran Fondo", 60)];
const eventGoal = { goal: { kind: "event", date: EVENT_DATE } } as const;
const EVENT_PLAN = rideChanged(SOUND_PLAN, 4, SUNDAY, event);
const groupRide: Partial<PlanSession> = {
  name: "Group ride",
  role: "group-ride",
  steps: null,
  statedEffort: "easy",
};
const GROUP_PLAN = [1, 2, 3].reduce(
  (plan, week) => rideChanged(plan, week, SATURDAY, groupRide),
  rideAdded(SOUND_PLAN, 4, SATURDAY, { ...groupRide, minutes: 60 }),
);
const groupRule = {
  rules: [{ kind: "group-ride", weekday: SATURDAY, minutes: 60, effort: "easy" }],
} as const satisfies Partial<AthleteCard>;
const twoRidesAWeek = withoutDates(
  writtenPlan(
    "Two rides",
    Array.from({ length: 4 }, () => ({ rides: [easyRide(TUESDAY, 60), easyRide(SUNDAY, 90)] })),
  ),
);
const twoOpenDays = {
  rideDays: { kind: "flexible" },
  rules: ([1, 2, 3, 4, 5] as const).map((weekday) => ({ kind: "weekday-blocked", weekday })),
} as const satisfies Partial<AthleteCard>;
const fromWednesday = startedLater(SOUND_PLAN, 2);
const sixInACalendarWeek = rideAdded(rideAdded(fromWednesday, 2, 1), 2, 3);

const CASES: Readonly<Record<string, PromiseCase>> = {
  "weeks-in-order": {
    broken: { ...SOUND_PLAN, weeks: SOUND_PLAN.weeks.filter(({ number }) => number !== 2) },
    says: "Week 3: the week number is out of order; measured 3 weeks, expected exactly 2 weeks (the app's promise in packages/sport-cycling/tests/creation-draft-rules.test.ts).",
  },
  "dates-inside-week": {
    broken: rideChanged(SOUND_PLAN, 1, SUNDAY, { date: "1999-01-11" }),
    says: "Week 1, Easy ride on 1999-01-11: the session is outside its week, counted in days after the week starts; measured 7 days, expected at least 0 days and at most 6 days (the app's promise in packages/sport-cycling/tests/creation-draft-rules.test.ts).",
  },
  "minutes-match-steps": {
    broken: rideChanged(SOUND_PLAN, 2, THURSDAY, { minutes: 65 }),
    says: "Week 2, Easy ride on 1999-01-14: the steps do not add up to the ride's minutes; measured 60 minutes, expected exactly 65 minutes (the app's promise in packages/sport-cycling/tests/creation-draft-builder.test.ts).",
  },
  "length-as-asked": {
    broken: { ...SOUND_PLAN, weeks: SOUND_PLAN.weeks.slice(0, 3) },
    says: 'The whole plan: the plan does not have the length it should; measured 3 weeks, expected exactly 4 weeks (the athlete\'s answer "a plan of 4 weeks").',
  },
  "holds-a-ride": {
    broken: withoutRides(SOUND_PLAN),
    says: "The whole plan: the plan holds no ride; measured 0 sessions, expected at least 1 session (the app's promise in packages/sport-cycling/tests/creation-draft-builder.test.ts).",
  },
  "one-ride-a-day": {
    broken: rideAdded(SOUND_PLAN, 2, SATURDAY),
    says: "Week 2, Added ride on 1999-01-16: the day already holds a ride; measured 2 sessions, expected at most 1 session (the app's promise in packages/sport-cycling/tests/creation-draft-rules.test.ts).",
  },
  "start-as-chosen": {
    broken: startedLater(SOUND_PLAN, 1),
    athlete: { today: "1999-01-02", chosenStart: PLAN_START },
    says: 'The whole plan: the plan starts on 1999-01-05, counted in days after 1999-01-04; measured 1 day, expected exactly 0 days (the athlete\'s answer "start on 1999-01-04").',
  },
  "fitness-test-first": {
    kept: testedIn(1),
    broken: SOUND_PLAN,
    athlete: { testFirst: true },
    says: 'Week 1: the plan holds no fitness test, and 1999-01-05 can hold it; measured 0 sessions, expected exactly 1 session (the athlete\'s answer "a fitness test first").',
  },
  "weekly-hours": {
    broken: rideChanged(SOUND_PLAN, 3, SUNDAY, { minutes: 175 }),
    says: "Week 3: the week is above the athlete's weekly hours; measured 365 minutes, expected at most 360 minutes (the athlete's answer \"at most 360 minutes a week\").",
  },
  "longest-ride": {
    broken: rideChanged(SOUND_PLAN, 2, SUNDAY, { minutes: 181 }),
    says: "Week 2, Easy ride on 1999-01-17: the ride is longer than the athlete's longest ride; measured 181 minutes, expected at most 180 minutes (the athlete's answer \"the longest ride is 180 minutes\").",
  },
  "day-minutes": {
    broken: rideChanged(SOUND_PLAN, 2, THURSDAY, { minutes: 61 }),
    athlete: { rules: [{ kind: "weekday-minutes", weekday: THURSDAY, minutes: 60 }] },
    says: "Week 2, Easy ride on 1999-01-14: the day is above the athlete's limit for it; measured 61 minutes, expected at most 60 minutes (the athlete's answer \"at most 60 minutes on Thursday\").",
  },
  "blocked-days": {
    broken: rideAdded(SOUND_PLAN, 1, WEDNESDAY),
    athlete: { rules: [{ kind: "dates-blocked", from: "1999-01-06", to: "1999-01-06" }] },
    says: 'Week 1, Added ride on 1999-01-06: the ride is on a day the athlete blocked; measured 1 session, expected at most 0 sessions (the athlete\'s answer "no riding on 1999-01-06").',
  },
  "usable-days": {
    broken: rideAdded(SOUND_PLAN, 1, WEDNESDAY),
    says: 'Week 1, Added ride on 1999-01-06: the ride is on a Wednesday, which is not a ride day; measured 1 session, expected at most 0 sessions (the athlete\'s answer "ride days are Tuesday, Thursday, Saturday, Sunday").',
  },
  "flexible-rides-fit": {
    kept: twoRidesAWeek,
    broken: rideAdded(twoRidesAWeek, 3, FRIDAY, { date: null }),
    athlete: twoOpenDays,
    says: "Week 3: the week holds more rides than it has open days; measured 3 sessions, expected at most 2 sessions (the app's promise in packages/sport-cycling/tests/creation-draft-body.test.ts).",
  },
  "days-without-hard": {
    broken: rideChanged(SOUND_PLAN, 2, THURSDAY, { steps: hardSteps }),
    athlete: { rules: [{ kind: "weekday-without-hard", weekday: THURSDAY }] },
    says: 'Week 2, Easy ride on 1999-01-14: the hard ride is on a day the athlete keeps free of hard riding; measured 1 session, expected at most 0 sessions (the athlete\'s answer "no hard riding on Thursday").',
  },
  "hard-day-spacing": {
    broken: rideAdded(SOUND_PLAN, 2, WEDNESDAY, { steps: hardSteps }),
    says: "Week 2, Added ride on 1999-01-13: the hard session is too close to Threshold intervals on 1999-01-12; measured 1 day, expected at least 2 days (the app's promise in packages/sport-cycling/tests/creation-draft-body.test.ts).",
  },
  "hard-sessions-per-week": {
    broken: rideChanged(SOUND_PLAN, 2, SATURDAY, { steps: hardSteps }),
    says: 'Week 2: the week holds more hard sessions than the athlete allows; measured 2 sessions, expected at most 1 session (the athlete\'s answer "at most 1 hard session a week").',
  },
  "rides-per-week": {
    broken: rideAdded(rideAdded(SOUND_PLAN, 2, WEDNESDAY), 2, FRIDAY),
    says: "Week 2: the week holds too many rides; measured 6 sessions, expected at most 5 sessions (the app's promise in packages/sport-cycling/tests/creation-draft-body.test.ts).",
  },
  "rides-per-calendar-week": {
    kept: fromWednesday,
    broken: sixInACalendarWeek,
    says: "Week 2, Easy ride on 1999-01-16: the week from Monday 1999-01-11 holds too many rides; measured 6 sessions, expected at most 5 sessions (the app's promise in packages/sport-cycling/tests/creation-draft-body.test.ts).",
  },
  "easier-weeks-lighter": {
    broken: rideChanged(SOUND_PLAN, 4, SUNDAY, { minutes: 205 }),
    says: "Week 4: the plan calls the week easier, but it is not lighter than the week before it; measured 310 minutes, expected less than 310 minutes (the app's promise in packages/sport-cycling/tests/creation-draft-body.test.ts).",
  },
  "group-rides-kept": {
    kept: GROUP_PLAN,
    broken: rideChanged(GROUP_PLAN, 2, SATURDAY, { minutes: 45 }),
    athlete: groupRule,
    says: 'Week 2, Group ride on 1999-01-16: the group ride does not have the minutes the athlete confirmed; measured 45 minutes, expected exactly 60 minutes (the athlete\'s answer "easy group ride of 60 minutes on Saturday").',
  },
  "event-on-its-day": {
    kept: EVENT_PLAN,
    broken: SOUND_PLAN,
    athlete: eventGoal,
    says: `Week 4: the event is not on ${EVENT_DATE} exactly once; measured 0 sessions, expected exactly 1 session (the athlete's answer "the event is on ${EVENT_DATE}").`,
  },
  "nothing-after-event": {
    kept: EVENT_PLAN,
    broken: rideAdded(EVENT_PLAN, 4, SUNDAY),
    athlete: eventGoal,
    says: `Week 4, Added ride on ${EVENT_DATE}: the ride is not before the event, counted in days before it; measured 0 days, expected at least 1 day (the app's promise in packages/sport-cycling/tests/creation-draft-body.test.ts).`,
  },
};

function brokenBy({ plan, athlete }: WrittenPlan) {
  return scorePlan(plan, athlete, PROVISIONAL_THRESHOLDS).flatMap(({ check, outcome }) =>
    check.tier === "promise" && outcome.result === "fail"
      ? outcome.violations.map(violationText)
      : [],
  );
}

describe("the promise checks", () => {
  it("has a broken plan for every promise check", () => {
    expect(Object.keys(CASES).sort()).toEqual(PROMISE_CHECKS.map(({ id }) => id).sort());
  });

  it("gives every check its own id", () => {
    expect(new Set(PLAN_CHECKS.map(({ id }) => id)).size).toBe(PLAN_CHECKS.length);
  });

  it.each(Object.entries(CASES))(
    "%s catches a plan that breaks it and passes one that keeps it",
    (id, { kept = SOUND_PLAN, broken, athlete, says }) => {
      expect(outcomeOf(id, kept, athlete).result).toBe("pass");
      expect(textsOf(outcomeOf(id, broken, athlete))[0]).toBe(says);
    },
  );

  it("finds nothing wrong with the sound plan", () => {
    expect(brokenBy({ plan: SOUND_PLAN, athlete: SOUND_ATHLETE })).toEqual([]);
  });
});

describe("a check that needs a day the plan does not give", () => {
  const flexible = { rideDays: { kind: "flexible" } } as const satisfies Partial<AthleteCard>;
  const undated = withoutDates(SOUND_PLAN);

  it("cannot say whether hard rides are apart", () => {
    expect(outcomeOf("hard-day-spacing", undated, flexible)).toEqual({
      result: "not-measurable",
      missing: "the day of each hard ride",
    });
  });

  it.each([
    ["blocked-days", { kind: "weekday-blocked", weekday: 1 }, "the day of each ride"],
    ["day-minutes", { kind: "weekday-minutes", weekday: 1, minutes: 90 }, "the day of each ride"],
    [
      "days-without-hard",
      { kind: "weekday-without-hard", weekday: 1 },
      "the day of each hard ride",
    ],
  ] as const)("%s cannot say whether one weekday is respected", (id, rule, missing) => {
    expect(outcomeOf(id, undated, { ...flexible, rules: [rule] })).toEqual({
      result: "not-measurable",
      missing,
    });
  });

  it("still fails when no day of the week can hold the ride", () => {
    const everyDay = { from: null, to: null } as const;
    const tooLong = outcomeOf("day-minutes", undated, {
      ...flexible,
      rules: [{ kind: "dates-minutes", minutes: 100, ...everyDay }],
    });
    expect(textsOf(tooLong)[0]).toBe(
      "Week 1, Easy ride on any day: the ride is above the athlete's limit on every open day of the week; measured 120 minutes, expected at most 100 minutes (the athlete's answer \"at most 100 minutes at any time\").",
    );
    const tooHard = outcomeOf("days-without-hard", undated, {
      ...flexible,
      rules: [{ kind: "dates-without-hard", ...everyDay }],
    });
    expect(textsOf(tooHard)).toHaveLength(3);
  });

  it("passes when every open day can hold every ride", () => {
    const rules = [{ kind: "weekday-minutes", weekday: 1, minutes: 120 }] as const;
    expect(outcomeOf("day-minutes", undated, { ...flexible, rules }).result).toBe("pass");
  });
});

describe("a ride without steps", () => {
  it("is not measurable when the plan does not say how hard it is", () => {
    const plan = rideChanged(SOUND_PLAN, 2, SATURDAY, { ...groupRide, statedEffort: null });
    const missing = "the effort of a ride that has no steps";
    expect(outcomeOf("hard-day-spacing", plan)).toEqual({ result: "not-measurable", missing });
    expect(outcomeOf("hard-sessions-per-week", plan)).toEqual({
      result: "not-measurable",
      missing,
    });
  });

  it("breaks the steps promise when the app planned it", () => {
    const plan = rideChanged(SOUND_PLAN, 2, SATURDAY, { steps: null });
    expect(textsOf(outcomeOf("minutes-match-steps", plan))[0]).toContain(
      "the planned ride has no steps; measured 0 minutes, expected exactly 60 minutes",
    );
  });
});

describe("the athlete's own group ride", () => {
  const saturday = (change: Partial<PlanSession>) => rideChanged(GROUP_PLAN, 2, SATURDAY, change);

  it("must keep the effort the athlete confirmed", () => {
    const outcome = outcomeOf("group-rides-kept", saturday({ statedEffort: "hard" }), groupRule);
    expect(textsOf(outcome)[0]).toContain("does not have the effort the athlete confirmed");
  });

  it("must be in every week", () => {
    const plan = weekChanged(GROUP_PLAN, 2, ({ sessions }) => ({
      sessions: sessions.filter(({ role }) => role !== "group-ride"),
    }));
    expect(textsOf(outcomeOf("group-rides-kept", plan, groupRule))[0]).toContain(
      "Week 2: the athlete's group ride is not on 1999-01-16 exactly once; measured 0 sessions",
    );
  });

  it("may be shorter when the athlete limits that day", () => {
    const rules = [
      ...groupRule.rules,
      { kind: "weekday-minutes", weekday: SATURDAY, minutes: 45 },
    ] as const;
    const plan = [1, 2, 3, 4].reduce(
      (changed, week) => rideChanged(changed, week, SATURDAY, { minutes: 45 }),
      GROUP_PLAN,
    );
    expect(outcomeOf("group-rides-kept", plan, { rules }).result).toBe("pass");
  });
});

describe("the event's own minutes", () => {
  const weekFour = (weeklyMinutesLimit: number) =>
    textsOf(
      outcomeOf("weekly-hours", writtenPlan("Event week", [{ rides: EVENT_WEEK }]), {
        ...eventGoal,
        weeklyMinutesLimit,
      }),
    )[0];

  it("count against the weekly hours, as they do in the app", () => {
    expect(weekFour(90)).toBe("pass");
    expect(weekFour(89)).toContain("Week 1: the week is above the athlete's weekly hours");
  });
});

describe("the hand-written plans against the promises", () => {
  it.each([
    ["Plan A", PLAN_A],
    ["Plan B", PLAN_B],
    ["Plan C", PLAN_C],
    ["the 12-week example", TWELVE_WEEK_EXAMPLE],
  ] as const)("%s keeps every promise except its known breaks", (name, { plan, athlete }) => {
    const broken = scorePlan(plan, athlete, PROVISIONAL_THRESHOLDS, KNOWN_BREAKS).flatMap(
      ({ check, outcome, disputed }) =>
        check.tier === "promise" && outcome.result === "fail"
          ? [{ checkId: check.id, weeks: weeksIn(outcome), reason: disputed }]
          : [],
    );
    const known = KNOWN_BREAKS.filter((each) => each.plan === name.replace("the ", ""));
    expect(broken).toEqual(known.map(({ checkId, weeks, reason }) => ({ checkId, weeks, reason })));
  });

  it("marks a check as disputed only for the plan and the rule that are named", () => {
    const disputedIn = (plan: ScorecardPlan) =>
      scorePlan(plan, PLAN_A.athlete, PROVISIONAL_THRESHOLDS, KNOWN_BREAKS)
        .filter(({ disputed }) => disputed !== null)
        .map(({ check }) => check.id);
    expect(disputedIn(PLAN_A.plan)).toEqual(["weekly-hours"]);
    expect(disputedIn({ ...PLAN_A.plan, title: "Another plan" })).toEqual([]);
  });
});
