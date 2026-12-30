import { describe, expect, it } from "vitest";
import type { AthleteCard } from "../../../src/plan-scorecard/athlete.js";
import type { ScorecardPlan, StepTarget } from "../../../src/plan-scorecard/plan.js";
import {
  noHardDaysGiveNoHardRides,
  shortDayLimitCapsEveryRide,
} from "../../../src/plan-scorecard/relations/extremes.js";
import { PAIR_RULES } from "../../../src/plan-scorecard/relations/index.js";
import {
  blockedDaysBecomeFree,
  climbingHasLongerEfforts,
  eventTypeChangesTraining,
  flexibleRidesHaveNoDay,
  hardGroupRideIsHard,
  hardRidesLeaveEasyDays,
  longerGroupRideIsKept,
  longerLongestRideIsUsed,
  longerPlanHasMoreWeeks,
  longRidesLeaveShortDays,
  moreHardSessionsAreUsed,
  moreHoursGiveMoreRiding,
  moreRideDaysGiveMoreRiding,
  planStartsLater,
  timeOffGivesLessRiding,
  trainingChanges,
} from "../../../src/plan-scorecard/relations/must-change.js";
import {
  samePlan,
  samePlanMoved,
  sameRidesOnShiftedDays,
} from "../../../src/plan-scorecard/relations/must-not-change.js";
import {
  firstWeekLoadNeverFalls,
  hardSessionsNeverFall,
  longerPlanKeepsItsLoad,
  longestRideNeverFalls,
  moreHoursKeepTheLongRide,
  planNeverGetsShorter,
  ridingTimeNeverFalls,
  trainingLoadNeverFalls,
} from "../../../src/plan-scorecard/relations/never-less.js";
import {
  rideAdded,
  rideChanged,
  SOUND_PLAN,
  startedLater,
  weekChanged,
  withoutDates,
  withoutRides,
} from "../plans/sound-plan.js";
import {
  at,
  easyRide,
  SATURDAY,
  SUNDAY,
  THURSDAY,
  TUESDAY,
  writtenPlan,
} from "../plans/written-plan.js";
import { PROVISIONAL_THRESHOLDS } from "../../../src/plan-scorecard/thresholds/index.js";
import { judge, textsOf, type Answers } from "./judge-pair.js";

const SHORTER = weekChanged(SOUND_PLAN, 2, ({ sessions }) => ({ sessions: sessions.slice(1) }));
const THREE_WEEKS: ScorecardPlan = { ...SOUND_PLAN, weeks: SOUND_PLAN.weeks.slice(0, 3) };
const NO_WEEKS: ScorecardPlan = { ...SOUND_PLAN, weeks: [] };
const GROUP_RIDE_PLAN = rideChanged(SOUND_PLAN, 1, SUNDAY, {
  role: "group-ride",
  steps: null,
  statedEffort: "easy",
});
const everyDay = { from: null, to: null } as const;

describe("every pair rule", () => {
  it.each(PAIR_RULES.map((rule) => [rule.id, rule] as const))(
    "%s says whether it blocks, and why",
    (_id, { blocks, because, kind }) => {
      expect(because).toMatch(blocks ? /^Blocks: .+\.$/u : /^Measured: .+\.$/u);
      expect(blocks && (kind === "must-change" || kind === "stability")).toBe(false);
    },
  );

  it("names the athlete, the change, the week, both numbers and the source", () => {
    expect(textsOf(judge(ridingTimeNeverFalls, SOUND_PLAN, SHORTER))).toEqual([
      "Athlete 1, weekly hours from 6 hours to 7 hours. Week 2: the plan's riding time falls, most of all in this week; measured 1055 minutes, expected at least 1125 minutes (the athlete's answer \"weekly hours is now 7 hours\").",
    ]);
  });
});

describe("a pair without two plans", () => {
  it("fails a rule that needs the plan when the change loses it", () => {
    for (const rule of [ridingTimeNeverFalls, samePlan])
      expect(textsOf(judge(rule, SOUND_PLAN, null))).toEqual([
        expect.stringContaining(
          "there is no plan after the change, although there is one before it; measured 0 weeks, expected at least 4 weeks",
        ),
      ]);
  });

  it("lets a looser answer bring a plan, but not an answer that says nothing about training", () => {
    expect(judge(ridingTimeNeverFalls, null, SOUND_PLAN).result).toBe("not-applicable");
    expect(judge(samePlan, null, SOUND_PLAN).result).toBe("fail");
  });

  it("does not judge what it cannot compare", () => {
    expect(judge(samePlan, null, null).result).toBe("not-applicable");
    expect(judge(trainingChanges, SOUND_PLAN, null).result).toBe("not-applicable");
  });
});

describe("the rules that never allow less", () => {
  it("pass an equal plan and a bigger one", () => {
    expect(judge(ridingTimeNeverFalls, SOUND_PLAN, SOUND_PLAN).result).toBe("pass");
    expect(judge(ridingTimeNeverFalls, SHORTER, SOUND_PLAN).result).toBe("pass");
  });

  it("compare whole plans, so rides may move between weeks", () => {
    const moved = rideAdded(SHORTER, 4, SATURDAY, { minutes: 70 });
    expect(judge(ridingTimeNeverFalls, SOUND_PLAN, moved).result).toBe("pass");
    expect(judge(hardSessionsNeverFall, SOUND_PLAN, moved).result).toBe("fail");
  });

  it("name no week when the two plans have other lengths", () => {
    expect(textsOf(judge(ridingTimeNeverFalls, SOUND_PLAN, THREE_WEEKS))).toEqual([
      expect.stringContaining("The whole plan: the plan's riding time falls; measured"),
    ]);
  });

  it("leave a plan alone when its event is too far away for an event plan", () => {
    const eventOn = (date: string): Answers => ({
      before: { goal: { kind: "event", date: "1999-06-20" } },
      after: { goal: { kind: "event", date } },
    });
    for (const rule of [planNeverGetsShorter, longerPlanKeepsItsLoad]) {
      expect(judge(rule, SOUND_PLAN, THREE_WEEKS, eventOn("1999-06-20")).result).toBe("fail");
      expect(judge(rule, SOUND_PLAN, THREE_WEEKS, eventOn("1999-06-21")).result).toBe(
        "not-applicable",
      );
      expect(judge(rule, SOUND_PLAN, NO_WEEKS, eventOn("1999-06-20")).result).toBe("fail");
    }
  });

  it.each([
    ridingTimeNeverFalls,
    trainingLoadNeverFalls,
    longestRideNeverFalls,
    hardSessionsNeverFall,
    moreHoursKeepTheLongRide,
    firstWeekLoadNeverFalls,
  ])("compare only plans that start on the same day: $id", (rule) => {
    const oneRide = writtenPlan("One ride", [{ rides: [easyRide(TUESDAY, 5)] }]);
    expect(judge(rule, SOUND_PLAN, oneRide).result).toBe("fail");
    expect(judge(rule, SOUND_PLAN, startedLater(oneRide, 7)).result).toBe("not-applicable");
  });

  it("still hold a plan to its length when it starts on another day", () => {
    const shorter = startedLater(THREE_WEEKS, 7);
    expect(judge(planNeverGetsShorter, SOUND_PLAN, shorter).result).toBe("fail");
  });

  it("look at week 1 alone for the load of week 1", () => {
    const later = rideChanged(SOUND_PLAN, 2, SUNDAY, { steps: [{ minutes: 120, target: at(50) }] });
    const first = rideChanged(SOUND_PLAN, 1, SUNDAY, { steps: [{ minutes: 120, target: at(50) }] });
    expect(judge(firstWeekLoadNeverFalls, SOUND_PLAN, later).result).toBe("pass");
    expect(judge(firstWeekLoadNeverFalls, SOUND_PLAN, first).result).toBe("fail");
  });
});

describe("the rules that allow no change", () => {
  it.each<[string, ScorecardPlan, string, ScorecardPlan?]>([
    ["a missing week", THREE_WEEKS, "the plan has another length"],
    ["another start", startedLater(SOUND_PLAN, 7), "the plan starts on another day than expected"],
    ["a missing ride", SHORTER, "the week has another number of rides"],
    [
      "a longer ride",
      rideChanged(SOUND_PLAN, 1, SUNDAY, { minutes: 125 }),
      "the ride has another length",
    ],
    [
      "a moved ride",
      rideChanged(SOUND_PLAN, 1, SUNDAY, { date: "1999-01-09" }),
      "the ride is on another day",
    ],
    ["a ride that lost its day", withoutDates(SOUND_PLAN), "the ride is on another day"],
    [
      "another target",
      rideChanged(SOUND_PLAN, 1, SUNDAY, { steps: [{ minutes: 120, target: at(66) }] }),
      "the ride has other steps or targets",
    ],
    [
      "a ramp instead of a range",
      rideChanged(SOUND_PLAN, 1, SUNDAY, {
        steps: [{ minutes: 120, target: { kind: "ramp", from: 60, to: 70 } }],
      }),
      "the ride has other steps or targets",
    ],
    [
      "lost steps",
      rideChanged(SOUND_PLAN, 1, SUNDAY, { steps: null }),
      "the ride has other steps or targets",
    ],
    [
      "another effort of a ride without steps",
      rideChanged(GROUP_RIDE_PLAN, 1, SUNDAY, { statedEffort: "hard" }),
      "the ride is of another kind",
      GROUP_RIDE_PLAN,
    ],
    [
      "another role",
      rideChanged(SOUND_PLAN, 1, SUNDAY, { role: "group-ride" }),
      "the ride is of another kind",
    ],
  ])("find %s", (_name, after, problem, before = SOUND_PLAN) => {
    expect(textsOf(judge(samePlan, before, after))[0]).toContain(problem);
  });

  it.each<[string, StepTarget, StepTarget]>([
    [
      "the top of a range",
      { kind: "range", low: 88, high: 92 },
      { kind: "range", low: 88, high: 94 },
    ],
    ["the end of a ramp", { kind: "ramp", from: 50, to: 70 }, { kind: "ramp", from: 50, to: 75 }],
    ["steady for all-out", { kind: "steady", percent: 0 }, { kind: "all-out" }],
  ])("find another power: %s", (_name, was, is) => {
    const withTarget = (target: StepTarget) =>
      rideChanged(SOUND_PLAN, 1, SUNDAY, { steps: [{ minutes: 120, target }] });
    expect(judge(samePlan, withTarget(was), withTarget(was)).result).toBe("pass");
    expect(textsOf(judge(samePlan, withTarget(was), withTarget(is)))).toEqual([
      expect.stringContaining("the ride has other steps or targets"),
    ]);
  });

  it("find a step that was added or left out, and steps that are empty instead of missing", () => {
    const withSteps = (...minutes: readonly number[]) =>
      rideChanged(SOUND_PLAN, 1, SUNDAY, {
        steps: minutes.map((each) => ({ minutes: each, target: at(65) })),
      });
    const none = rideChanged(SOUND_PLAN, 1, SUNDAY, { steps: null });
    const pairs = [
      [withSteps(60), withSteps(60, 60)],
      [withSteps(60, 60), withSteps(60)],
      [withSteps(), none],
    ];
    for (const [was, is] of pairs) expect(judge(samePlan, was, is).result).toBe("fail");
  });

  it("find a ride that lost its day or got one, but not a ride that never had one", () => {
    const undated = rideChanged(SOUND_PLAN, 1, SUNDAY, { date: null });
    expect(judge(samePlan, undated, undated).result).toBe("pass");
    expect(judge(samePlan, SOUND_PLAN, undated).result).toBe("fail");
    expect(judge(samePlan, undated, SOUND_PLAN).result).toBe("fail");
  });

  it("say what the plan was before", () => {
    const expected = (after: ScorecardPlan) =>
      textsOf(judge(samePlan, SOUND_PLAN, after))[0].replace(/^.*; (measured .*) \(.*$/u, "$1");
    expect(expected(THREE_WEEKS)).toBe("measured 3 weeks, expected exactly 4 weeks");
    expect(expected(startedLater(SOUND_PLAN, 7))).toBe("measured 7 days, expected exactly 0 days");
    expect(expected(SHORTER)).toBe("measured 3 sessions, expected exactly 4 sessions");
    expect(expected(rideChanged(SOUND_PLAN, 1, SUNDAY, { minutes: 125 }))).toBe(
      "measured 125 minutes, expected exactly 120 minutes",
    );
    expect(expected(rideChanged(SOUND_PLAN, 1, SUNDAY, { date: "1999-01-09" }))).toBe(
      "measured -1 days, expected exactly 0 days",
    );
    expect(expected(rideChanged(SOUND_PLAN, 1, SUNDAY, { role: "group-ride" }))).toBe(
      "measured 1 session, expected at most 0 sessions",
    );
  });

  it("do not look at names", () => {
    const renamed = rideChanged(SOUND_PLAN, 1, SUNDAY, { name: "Sunday spin", id: "other" });
    expect(judge(samePlan, SOUND_PLAN, { ...renamed, title: "Other" }).result).toBe("pass");
  });

  it("expect the rides to move exactly as far as today did", () => {
    const dates: Answers = { before: { today: "1999-01-02" }, after: { today: "1999-01-30" } };
    const moved = startedLater(SOUND_PLAN, 28);
    expect(judge(samePlanMoved, SOUND_PLAN, moved, dates).result).toBe("pass");
    expect(judge(samePlanMoved, SOUND_PLAN, SOUND_PLAN, dates).result).toBe("fail");
    const lateRide = rideChanged(moved, 1, SUNDAY, { date: "1999-02-06" });
    expect(textsOf(judge(samePlanMoved, SOUND_PLAN, lateRide, dates))).toEqual([
      expect.stringContaining("the ride is on another day; measured -1 days"),
    ]);
  });
});

describe("the rule for shifted ride days", () => {
  const oneDayLater = (plan: ScorecardPlan) =>
    ({
      ...plan,
      weeks: plan.weeks.map((week, index) => ({
        ...week,
        sessions: startedLater(plan, 1).weeks[index].sessions,
      })),
    }) satisfies ScorecardPlan;

  it("passes when only the days of the rides move, in any order", () => {
    const moved = oneDayLater(SOUND_PLAN);
    const turned = weekChanged(moved, 1, ({ sessions }) => ({ sessions: [...sessions].reverse() }));
    expect(judge(sameRidesOnShiftedDays, SOUND_PLAN, turned).result).toBe("pass");
  });

  it("names each week with another ride, one ride less or one ride more", () => {
    const longer = rideChanged(SOUND_PLAN, 1, SUNDAY, { minutes: 125 });
    for (const [before, after] of [
      [SOUND_PLAN, longer],
      [SOUND_PLAN, SHORTER],
      [SHORTER, SOUND_PLAN],
    ])
      expect(textsOf(judge(sameRidesOnShiftedDays, before, after))).toEqual([
        expect.stringContaining(
          "the week has other rides, although only their days should move; measured 1 session",
        ),
      ]);
  });

  it("names each week that only one of the two plans has", () => {
    const withoutTheLastWeek: ScorecardPlan = {
      ...SOUND_PLAN,
      weeks: SOUND_PLAN.weeks.slice(0, -1),
    };
    const lastWeek = [
      expect.stringMatching(
        / Week 4: the week has other rides, although only their days should move; measured 3 /u,
      ),
    ];
    for (const [before, after] of [
      [SOUND_PLAN, withoutTheLastWeek],
      [withoutTheLastWeek, SOUND_PLAN],
    ])
      expect(textsOf(judge(sameRidesOnShiftedDays, before, after))).toEqual(lastWeek);
    expect(textsOf(judge(sameRidesOnShiftedDays, SOUND_PLAN, NO_WEEKS))).toHaveLength(4);
  });

  it("does not judge athletes whose limits or event stay on their days", () => {
    const limited: Answers = { after: { rules: [{ kind: "weekday-blocked", weekday: 1 }] } };
    const event: Answers = { before: { goal: { kind: "event", date: "1999-01-31" } } };
    for (const answers of [limited, event])
      expect(judge(sameRidesOnShiftedDays, SOUND_PLAN, SHORTER, answers).result).toBe(
        "not-applicable",
      );
  });
});

describe("a missing input or an empty comparison never passes", () => {
  const EFFORT = "the effort of a ride that has no steps";
  const noStep = rideChanged(SOUND_PLAN, 1, SUNDAY, { steps: null });
  const noKnownHard = [1, 2, 3].reduce(
    (plan, week) => rideChanged(plan, week, TUESDAY, { steps: null }),
    SOUND_PLAN,
  );
  const noHard: Answers = { after: { rules: [{ kind: "dates-without-hard", ...everyDay }] } };
  const noHardUntil: Answers = {
    after: { rules: [{ kind: "dates-without-hard", from: null, to: "1999-01-20" }] },
  };
  const hardGroupRide: Answers = {
    after: { rules: [{ kind: "group-ride", weekday: TUESDAY, minutes: 60, effort: "hard" }] },
  };
  const twoHard: Answers = { after: { maxHardSessionsPerWeek: 2 } };

  it.each(PAIR_RULES)("when neither plan has a ride: $id", (rule) => {
    for (const plan of [NO_WEEKS, withoutRides(SOUND_PLAN)])
      expect(judge(rule, plan, plan)).toEqual({
        result: "not-measurable",
        missing: "a ride in one of the two plans",
      });
  });

  it.each([
    { rule: hardSessionsNeverFall, answers: {} },
    { rule: moreHardSessionsAreUsed, answers: twoHard },
    { rule: climbingHasLongerEfforts, answers: {} },
    { rule: hardGroupRideIsHard, answers: hardGroupRide },
  ])("when the effort of a ride is not known: $rule.id", ({ rule, answers }) => {
    for (const [before, after] of [
      [noStep, SOUND_PLAN],
      [SOUND_PLAN, noStep],
    ])
      expect(judge(rule, before, after, answers)).toEqual({
        result: "not-measurable",
        missing: EFFORT,
      });
  });

  it.each([
    { rule: noHardDaysGiveNoHardRides, answers: noHard },
    { rule: hardRidesLeaveEasyDays, answers: noHardUntil },
  ])("but a known hard ride still fails: $rule.id", ({ rule, answers }) => {
    const missing = { result: "not-measurable", missing: EFFORT };
    expect(judge(rule, SOUND_PLAN, noKnownHard, answers)).toEqual(missing);
    expect(judge(rule, noKnownHard, SOUND_PLAN, answers)).toEqual(missing);
    expect(judge(rule, SOUND_PLAN, noStep, answers).result).toBe("fail");
  });

  it("when a plan on moved dates has no today, which only that rule needs", () => {
    const today = { today: "1999-01-04" };
    for (const answers of [{}, { before: today }, { after: today }])
      expect(judge(samePlanMoved, SOUND_PLAN, SOUND_PLAN, answers)).toEqual({
        result: "not-measurable",
        missing: "today's date",
      });
    expect(judge(samePlan, SOUND_PLAN, SOUND_PLAN).result).toBe("pass");
  });

  it("when only one of the two athletes says what kind of event it is", () => {
    const century = { eventType: "century" } as const;
    for (const answers of [{ before: century }, { after: century }])
      expect(judge(eventTypeChangesTraining, SOUND_PLAN, SOUND_PLAN, answers)).toEqual({
        result: "not-measurable",
        missing: "the type of the event",
      });
  });

  it("when no ride of the new plan has a day", () => {
    const blocked: Answers = { after: { rules: [{ kind: "weekday-blocked", weekday: THURSDAY }] } };
    for (const after of [withoutDates(SOUND_PLAN), withoutRides(SOUND_PLAN)])
      expect(judge(blockedDaysBecomeFree, SOUND_PLAN, after, blocked)).toEqual({
        result: "not-measurable",
        missing: "the day of each ride",
      });
  });
});

describe("the rules for extreme answers", () => {
  const shortDays: Answers = {
    after: { rules: [{ kind: "dates-minutes", ...everyDay, minutes: 60 }] },
  };
  const noHardDays: Answers = { after: { rules: [{ kind: "dates-without-hard", ...everyDay }] } };

  it("name each ride that stays too long or too hard", () => {
    expect(
      textsOf(judge(shortDayLimitCapsEveryRide, SOUND_PLAN, SOUND_PLAN, shortDays)).length,
    ).toBe(7);
    expect(textsOf(judge(noHardDaysGiveNoHardRides, SOUND_PLAN, SOUND_PLAN, noHardDays))).toEqual(
      [1, 2, 3].map((week) => expect.stringContaining(`Week ${week}, Threshold intervals`)),
    );
  });

  it("use the strictest limit, whatever other answers the athlete gave", () => {
    const rules: AthleteCard["rules"] = [
      { kind: "weekday-blocked", weekday: 1 },
      { kind: "dates-minutes", ...everyDay, minutes: 60 },
      { kind: "dates-minutes", ...everyDay, minutes: 90 },
      { kind: "dates-without-hard", ...everyDay },
    ];
    const [longRide] = textsOf(
      judge(shortDayLimitCapsEveryRide, SOUND_PLAN, SOUND_PLAN, { after: { rules } }),
    );
    expect(longRide).toContain("measured 70 minutes, expected at most 60 minutes");
    expect(
      textsOf(judge(noHardDaysGiveNoHardRides, SOUND_PLAN, SOUND_PLAN, { after: { rules } })),
    ).toHaveLength(3);
    const onlyMinutes = { after: { rules: rules.slice(0, 3) } };
    expect(judge(noHardDaysGiveNoHardRides, SOUND_PLAN, SOUND_PLAN, onlyMinutes).result).toBe(
      "not-applicable",
    );
  });

  it("do not apply without such a limit, without such a ride, or without rides", () => {
    const results = [
      judge(shortDayLimitCapsEveryRide, SOUND_PLAN, SOUND_PLAN),
      judge(shortDayLimitCapsEveryRide, withoutRides(SOUND_PLAN), SOUND_PLAN, shortDays),
      judge(shortDayLimitCapsEveryRide, SOUND_PLAN, withoutRides(SOUND_PLAN), shortDays),
      ...[
        { from: null, to: "1999-01-10" },
        { from: "1999-01-10", to: null },
      ].flatMap((dates) => [
        judge(noHardDaysGiveNoHardRides, SOUND_PLAN, SOUND_PLAN, {
          after: { rules: [{ kind: "dates-without-hard", ...dates }] },
        }),
        judge(shortDayLimitCapsEveryRide, SOUND_PLAN, SOUND_PLAN, {
          after: { rules: [{ kind: "dates-minutes", minutes: 60, ...dates }] },
        }),
      ]),
    ];
    expect(results.map(({ result }) => result)).toEqual(results.map(() => "not-applicable"));
  });
});

describe("the rules that ask for a reaction", () => {
  it.each([
    { rule: moreHardSessionsAreUsed, limit: "1 session" },
    { rule: planStartsLater, limit: "1 day" },
    { rule: longerPlanHasMoreWeeks, limit: "1 week" },
  ])("say how small a reaction may be: $rule.id", ({ rule, limit }) => {
    expect(rule.because).toContain(`A change of ${limit} in the whole plan is enough to pass`);
    expect(moreHoursGiveMoreRiding.because).not.toContain("enough to pass");
  });

  it.each([
    { rule: moreHoursGiveMoreRiding, share: "about 28 of 100 pairs" },
    { rule: longerLongestRideIsUsed, share: "about 11 of 100 pairs" },
    { rule: moreRideDaysGiveMoreRiding, share: "about 67 of 100 pairs" },
    { rule: moreHardSessionsAreUsed, share: "about 15 of 100 pairs" },
    {
      rule: climbingHasLongerEfforts,
      share: "a hard ride of at least 8 minutes beside the group rides: about 7 of 100 pairs",
    },
    { rule: flexibleRidesHaveNoDay, share: "about 1 of 100 pairs" },
    {
      rule: longerGroupRideIsKept,
      share:
        "less than 5 percent more time in group rides, also when the old plan did not use all of that time: about 7 of 100 pairs",
    },
  ])("say which athletes they do not ask: $rule.id", ({ rule, share }) => {
    expect(rule.because).toMatch(
      / Not asked when .+: .*about \d+ of 100 pairs from random athletes(?:, .+)?\.$/u,
    );
    expect(rule.because).toContain(share);
  });

  it.each([
    { rule: moreHoursGiveMoreRiding, how: "counts as riding time" },
    { rule: moreRideDaysGiveMoreRiding, how: "counts as riding time" },
    { rule: longerLongestRideIsUsed, how: "takes one ride of its week but no time" },
    { rule: moreHardSessionsAreUsed, how: "takes one ride of its week but no time" },
    { rule: flexibleRidesHaveNoDay, how: "takes one ride of its week but no time" },
  ])("say how the day of the event counts: $rule.id", ({ rule, how }) => {
    expect(rule.because).toMatch(/ The (?:day of the )?event .+\. Not asked /u);
    expect(rule.because).toContain(how);
  });

  it.each([moreHoursGiveMoreRiding, moreRideDaysGiveMoreRiding, moreHardSessionsAreUsed])(
    "say that they do not count the rides from Monday to Sunday: $id",
    ({ because }) => {
      expect(because).toContain("not from Monday to Sunday as one promise does");
    },
  );

  it("say that a long ride of more than half of the weekly hours is not asked for", () => {
    expect(longerLongestRideIsUsed.because).toContain("at most half of the weekly hours");
  });

  it("say that one hard minute can be a longer effort", () => {
    const noHardRides = [1, 2, 3].reduce(
      (plan, week) =>
        rideChanged(plan, week, TUESDAY, { steps: [{ minutes: 60, target: at(60) }] }),
      SOUND_PLAN,
    );
    const oneHardMinute = rideChanged(noHardRides, 1, TUESDAY, {
      steps: [
        { minutes: 1, target: at(90) },
        { minutes: 59, target: at(60) },
      ],
    });
    expect(judge(climbingHasLongerEfforts, noHardRides, oneHardMinute).result).toBe("pass");
    expect(climbingHasLongerEfforts.because).toContain(
      "one hard minute in one ride is enough to pass when the general plan has none",
    );
  });

  const roomy: Answers = { before: { weeklyMinutesLimit: 300 } };

  it("want at least five percent", () => {
    const [small, enough] = [56, 57].map((minutes) =>
      rideAdded(SOUND_PLAN, 4, SATURDAY, { minutes }),
    );
    expect(judge(moreHoursGiveMoreRiding, SOUND_PLAN, small, roomy).result).toBe("fail");
    expect(judge(moreHoursGiveMoreRiding, SOUND_PLAN, enough, roomy).result).toBe("pass");
  });

  it("say how much the plan should have moved, up or down", () => {
    const closed: Answers = {
      after: { rules: [{ kind: "dates-blocked", from: "1999-01-04", to: "1999-01-05" }] },
    };
    const [up] = textsOf(judge(moreHoursGiveMoreRiding, SOUND_PLAN, SOUND_PLAN, roomy));
    const [down] = textsOf(judge(timeOffGivesLessRiding, SOUND_PLAN, SOUND_PLAN, closed));
    expect(up).toContain("measured 1125 minutes, expected at least 1182 minutes");
    expect(down).toContain("measured 1125 minutes, expected at most 1068 minutes");
  });

  it("say how far apart two plans must be when their training should differ", () => {
    const { value } = PROVISIONAL_THRESHOLDS.relations.leastTrainingChange;
    const [text] = textsOf(judge(trainingChanges, SOUND_PLAN, SOUND_PLAN));
    expect(text).toContain(
      "The whole plan: the training is the same or almost the same; measured 0",
    );
    expect(text).toContain(`expected at least ${value} `);
  });

  it("do not ask for more when something else holds the week back", () => {
    const rules: AthleteCard["rules"] = [{ kind: "dates-minutes", ...everyDay, minutes: 60 }];
    const full: Answers = { before: { weeklyMinutesLimit: 720 } };
    expect(
      judge(moreHoursGiveMoreRiding, SOUND_PLAN, SOUND_PLAN, { ...roomy, after: { rules } }).result,
    ).toBe("not-applicable");
    expect(judge(moreHoursGiveMoreRiding, SOUND_PLAN, SOUND_PLAN, full).result).toBe(
      "not-applicable",
    );
  });

  it("do not ask for less riding than none", () => {
    const empty = withoutRides(SOUND_PLAN);
    const closed: Answers = {
      after: { rules: [{ kind: "dates-blocked", from: "1999-01-04", to: "1999-01-05" }] },
    };
    expect(judge(timeOffGivesLessRiding, empty, SOUND_PLAN, closed).result).toBe("not-applicable");
    expect(judge(timeOffGivesLessRiding, SOUND_PLAN, SOUND_PLAN, closed).result).toBe("fail");
  });

  it("name the ride that stays on a closed day", () => {
    const blocked: Answers = { after: { rules: [{ kind: "weekday-blocked", weekday: THURSDAY }] } };
    expect(textsOf(judge(blockedDaysBecomeFree, SOUND_PLAN, SOUND_PLAN, blocked))).toHaveLength(4);
    const cleared = [1, 2, 3, 4].reduce(
      (plan, week) =>
        weekChanged(plan, week, ({ sessions }) => ({
          sessions: sessions.filter(({ id }) => !id.endsWith(`day-${THURSDAY}`)),
        })),
      SOUND_PLAN,
    );
    expect(judge(blockedDaysBecomeFree, SOUND_PLAN, cleared, blocked).result).toBe("pass");
    const day: Answers = {
      after: { rules: [{ kind: "dates-blocked", from: "1999-01-05", to: "1999-01-05" }] },
    };
    expect(textsOf(judge(blockedDaysBecomeFree, SOUND_PLAN, SOUND_PLAN, day))).toEqual([
      expect.stringMatching(
        /Week 1, Threshold intervals on 1999-01-05: .*measured 1 session, expected at most 0 sessions/u,
      ),
    ]);
  });

  it("say when no ride was in the way, and when the rides have no day", () => {
    const limited: Answers = {
      after: { rules: [{ kind: "weekday-minutes", weekday: TUESDAY, minutes: 90 }] },
    };
    expect(judge(longRidesLeaveShortDays, SOUND_PLAN, SOUND_PLAN, limited).result).toBe(
      "not-applicable",
    );
    const undated = withoutDates(SOUND_PLAN);
    expect(judge(longRidesLeaveShortDays, undated, undated, limited)).toEqual({
      result: "not-measurable",
      missing: "the day of each ride",
    });
  });
});
