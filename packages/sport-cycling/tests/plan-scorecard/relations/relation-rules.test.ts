import { describe, expect, it } from "vitest";
import type { AthleteCard } from "../../../src/plan-scorecard/athlete.js";
import type { ScorecardPlan } from "../../../src/plan-scorecard/plan.js";
import {
  noHardDaysGiveNoHardRides,
  shortDayLimitCapsEveryRide,
} from "../../../src/plan-scorecard/relations/extremes.js";
import { PAIR_RULES } from "../../../src/plan-scorecard/relations/index.js";
import {
  blockedDaysBecomeFree,
  longRidesLeaveShortDays,
  moreHoursGiveMoreRiding,
  moreRideDaysGiveMoreRiding,
  timeOffGivesLessRiding,
  trainingChanges,
} from "../../../src/plan-scorecard/relations/must-change.js";
import { samePlan, samePlanMoved } from "../../../src/plan-scorecard/relations/must-not-change.js";
import {
  hardSessionsNeverFall,
  longerPlanKeepsItsLoad,
  planNeverGetsShorter,
  ridingTimeNeverFalls,
} from "../../../src/plan-scorecard/relations/never-less.js";
import type { PairRule } from "../../../src/plan-scorecard/relations/pair-rule.js";
import {
  pairViolationText,
  type PairResult,
} from "../../../src/plan-scorecard/relations/relation-result.js";
import { PROVISIONAL_THRESHOLDS } from "../../../src/plan-scorecard/thresholds/index.js";
import {
  rideAdded,
  rideChanged,
  SOUND_ATHLETE,
  SOUND_PLAN,
  startedLater,
  weekChanged,
  withoutDates,
  withoutRides,
} from "../plans/sound-plan.js";
import { at, SATURDAY, SUNDAY, THURSDAY, TUESDAY } from "../plans/written-plan.js";

interface Answers {
  readonly before?: Partial<AthleteCard>;
  readonly after?: Partial<AthleteCard>;
}

function judge(
  rule: PairRule,
  before: ScorecardPlan | null,
  after: ScorecardPlan | null,
  answers: Answers = {},
): PairResult {
  return rule.run(
    {
      athlete: "Athlete 1",
      change: { input: "weekly hours", from: "6 hours", to: "7 hours" },
      before: { card: { ...SOUND_ATHLETE, ...answers.before }, plan: before },
      after: { card: { ...SOUND_ATHLETE, ...answers.after }, plan: after },
    },
    PROVISIONAL_THRESHOLDS,
  );
}

const textsOf = (outcome: PairResult): string[] =>
  outcome.result === "fail" ? outcome.violations.map(pairViolationText) : [outcome.result];

const SHORTER = weekChanged(SOUND_PLAN, 2, ({ sessions }) => ({ sessions: sessions.slice(1) }));
const THREE_WEEKS: ScorecardPlan = { ...SOUND_PLAN, weeks: SOUND_PLAN.weeks.slice(0, 3) };
const NO_WEEKS: ScorecardPlan = { ...SOUND_PLAN, weeks: [] };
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
});

describe("the rules that allow no change", () => {
  it.each<[string, ScorecardPlan, string]>([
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
      "another role",
      rideChanged(SOUND_PLAN, 1, SUNDAY, { role: "group-ride" }),
      "the ride is of another kind",
    ],
  ])("find %s", (_name, after, problem) => {
    expect(textsOf(judge(samePlan, SOUND_PLAN, after))[0]).toContain(problem);
  });

  it("do not look at names", () => {
    const renamed = rideChanged(SOUND_PLAN, 1, SUNDAY, { name: "Sunday spin", id: "other" });
    expect(judge(samePlan, SOUND_PLAN, { ...renamed, title: "Other" }).result).toBe("pass");
    expect(judge(samePlan, NO_WEEKS, NO_WEEKS).result).toBe("pass");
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

  it("do not apply without such a limit, without such a ride, or without rides", () => {
    const results = [
      judge(shortDayLimitCapsEveryRide, SOUND_PLAN, SOUND_PLAN),
      judge(shortDayLimitCapsEveryRide, withoutRides(SOUND_PLAN), SOUND_PLAN, shortDays),
      judge(shortDayLimitCapsEveryRide, SOUND_PLAN, withoutRides(SOUND_PLAN), shortDays),
      judge(noHardDaysGiveNoHardRides, SOUND_PLAN, SOUND_PLAN, {
        after: { rules: [{ kind: "dates-without-hard", from: null, to: "1999-01-10" }] },
      }),
    ];
    expect(results.map(({ result }) => result)).toEqual(results.map(() => "not-applicable"));
  });
});

describe("the rules that ask for a reaction", () => {
  const roomy: Answers = { before: { weeklyMinutesLimit: 300 } };

  it("want at least five percent", () => {
    const [small, enough] = [56, 57].map((minutes) =>
      rideAdded(SOUND_PLAN, 4, SATURDAY, { minutes }),
    );
    expect(judge(moreHoursGiveMoreRiding, SOUND_PLAN, small, roomy).result).toBe("fail");
    expect(judge(moreHoursGiveMoreRiding, SOUND_PLAN, enough, roomy).result).toBe("pass");
  });

  it("do not ask for more when something else holds the week back", () => {
    const rules: AthleteCard["rules"] = [{ kind: "weekday-blocked", weekday: 1 }];
    const full: Answers = { before: { weeklyMinutesLimit: 720 } };
    expect(
      judge(moreHoursGiveMoreRiding, SOUND_PLAN, SOUND_PLAN, { ...roomy, after: { rules } }).result,
    ).toBe("not-applicable");
    expect(judge(moreHoursGiveMoreRiding, SOUND_PLAN, SOUND_PLAN, full).result).toBe(
      "not-applicable",
    );
    expect(judge(moreRideDaysGiveMoreRiding, SOUND_PLAN, SOUND_PLAN, roomy).result).toBe(
      "not-applicable",
    );
  });

  it("do not ask for less riding than none", () => {
    const empty = withoutRides(SOUND_PLAN);
    expect(judge(timeOffGivesLessRiding, empty, empty).result).toBe("not-applicable");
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
