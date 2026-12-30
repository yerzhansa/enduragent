import { describe, expect, it } from "vitest";
import type { AthleteCard, AthleteRule } from "../../src/plan-scorecard/athlete.js";
import type { Effort, PlanSession, Weekday } from "../../src/plan-scorecard/plan.js";
import { outcomeOf, textsOf, weeksIn } from "./check-outcome.js";
import {
  FITNESS_TEST,
  hardRide,
  rideAdded,
  rideChanged,
  SOUND_PLAN,
  withoutDates,
} from "./plans/sound-plan.js";
import {
  easyRide,
  SATURDAY,
  SUNDAY,
  THURSDAY,
  TUESDAY,
  WEDNESDAY,
  writtenPlan,
} from "./plans/written-plan.js";

const MONDAY = 1;
const FRIDAY = 5;
const DAY_OF_OWN_RIDES = "missing: the day of each group ride and event";

const onDate = (date: string) => ({ goal: { kind: "event", date } }) as const;
const event: Partial<PlanSession> = { role: "event", minutes: 90, steps: null, date: null };
const groupRide = (minutes: number, change: Partial<PlanSession> = {}): Partial<PlanSession> => ({
  name: "Group ride",
  role: "group-ride",
  minutes,
  steps: null,
  statedEffort: "easy",
  ...change,
});
const named = (weekday: Weekday, minutes: number, effort: Effort = "easy"): AthleteRule => ({
  kind: "group-ride",
  weekday,
  minutes,
  effort,
});
const blocked = (...weekdays: readonly Weekday[]): AthleteRule[] =>
  weekdays.map((weekday) => ({ kind: "weekday-blocked", weekday }));

const resultOf = (...args: Parameters<typeof outcomeOf>) => {
  const outcome = outcomeOf(...args);
  return outcome.result === "not-measurable" ? `missing: ${outcome.missing}` : outcome.result;
};

describe("an event without a day", () => {
  const CLUB_DAYS = [TUESDAY, WEDNESDAY, THURSDAY, SATURDAY, SUNDAY] as const;
  const fiveGroupRides = CLUB_DAYS.reduce(
    (plan, day) => rideAdded(plan, 2, day, groupRide(30)),
    writtenPlan("Three weeks", [{ rides: [] }, { rides: [] }, { rides: [] }]),
  );
  const sixRides = rideAdded(fiveGroupRides, 2, FRIDAY, event);
  const withEventOn = (date: string) =>
    outcomeOf("rides-per-week", sixRides, {
      ...onDate(date),
      rules: CLUB_DAYS.map((day) => named(day, 30)),
    });

  it("may be the sixth own ride only in the week that holds the date of the event", () => {
    for (const date of ["1999-01-11", "1999-01-14", "1999-01-17"])
      expect(withEventOn(date).result).toBe("not-measurable");
    for (const date of ["1999-01-10", "1999-01-18"])
      expect(weeksIn(withEventOn(date))).toEqual([2]);
  });

  it("is the athlete's event only in the week of its date", () => {
    const inWeekTwo = rideAdded(SOUND_PLAN, 2, FRIDAY, event);
    const result = (date: string) => outcomeOf("event-on-its-day", inWeekTwo, onDate(date));
    expect(result("1999-01-11").result).toBe("not-measurable");
    expect(result("1999-01-17").result).toBe("not-measurable");
    expect(weeksIn(result("1999-01-10"))).toEqual([2, 1]);
    expect(weeksIn(result("1999-01-18"))).toEqual([2, 3]);
  });

  it("may leave no hours for a group ride that is missing before it", () => {
    const ultra = { ...event, minutes: 300 };
    const plan = rideAdded(writtenPlan("One week", [{ rides: [] }]), 1, SUNDAY, ultra);
    const kept = (weeklyMinutesLimit: number) =>
      resultOf("group-rides-kept", plan, {
        ...onDate("1999-01-10"),
        rules: [named(THURSDAY, 60)],
        weeklyMinutesLimit,
      });
    expect([kept(300), kept(301)]).toEqual([DAY_OF_OWN_RIDES, "fail"]);
  });

  it("does not stand in for a group ride that is missing before it", () => {
    const plan = rideAdded(writtenPlan("One week", [{ rides: [] }]), 1, SUNDAY, event);
    const athlete = { ...onDate("1999-01-10"), rules: [named(THURSDAY, 60)] };
    expect(textsOf(outcomeOf("group-rides-kept", plan, athlete))).toEqual([
      expect.stringContaining("the athlete's group ride is not on 1999-01-07 exactly once"),
    ]);
  });
});

describe("an event on a day the athlete blocked", () => {
  const athlete = {
    ...onDate("1999-01-31"),
    rules: [{ kind: "dates-blocked", from: "1999-01-31", to: "1999-01-31" }],
  } as const;
  const onItsDay = { ...event, date: "1999-01-31" };

  it("may still not be there twice, and no other day may hold one", () => {
    const once = rideChanged(SOUND_PLAN, 4, SUNDAY, onItsDay);
    const elsewhere = rideChanged(SOUND_PLAN, 3, SUNDAY, { ...event, date: "1999-01-24" });
    expect(outcomeOf("event-on-its-day", once, athlete).result).toBe("pass");
    expect(weeksIn(outcomeOf("event-on-its-day", elsewhere, athlete))).toEqual([3]);
    expect(
      weeksIn(outcomeOf("event-on-its-day", rideAdded(once, 4, SUNDAY, onItsDay), athlete)),
    ).toEqual([4]);
  });
});

describe("a group ride without a day", () => {
  const undated = (weekday: Weekday, minutes: number, change: Partial<PlanSession> = {}) =>
    rideChanged(SOUND_PLAN, 2, weekday, groupRide(minutes, { date: null, ...change }));

  it("may be on a day without a limit when only some days have one", () => {
    const rules: AthleteRule[] = [{ kind: "weekday-minutes", weekday: MONDAY, minutes: 60 }];
    expect(resultOf("day-minutes", undated(SUNDAY, 120), { rules })).toBe(
      "missing: the day of each ride",
    );
  });

  it("may be the long one of two, or the short one", () => {
    const two = rideAdded(undated(SUNDAY, 60), 2, FRIDAY, groupRide(120, { date: null }));
    const rules: AthleteRule[] = [{ kind: "weekday-minutes", weekday: MONDAY, minutes: 90 }];
    expect(resultOf("day-minutes", two, { rules })).toBe("missing: the day of each ride");
  });

  it("may be on each day of its week, also on one where the plan may put no ride", () => {
    const hard = { statedEffort: "hard" } as const;
    const rules = blocked(MONDAY, WEDNESDAY, FRIDAY);
    expect(resultOf("hard-day-spacing", undated(SUNDAY, 60, hard), { rules })).toBe(
      "missing: the day of each hard ride",
    );
    const noHardMonday: AthleteRule[] = [
      ...rules,
      { kind: "weekday-without-hard", weekday: MONDAY },
    ];
    expect(resultOf("days-without-hard", undated(SUNDAY, 60, hard), { rules: noHardMonday })).toBe(
      "missing: the day of each hard ride",
    );
  });

  it("leaves the choice of days open in a flexible plan, also when only one week has it", () => {
    const flexible: Partial<AthleteCard> = { rideDays: { kind: "flexible" } };
    expect(resultOf("flexible-rides-fit", withoutDates(undated(SUNDAY, 60)), flexible)).toBe(
      DAY_OF_OWN_RIDES,
    );
  });

  it("may fill the week, so a shorter group ride on another day may be right", () => {
    const rules = [named(TUESDAY, 200), named(SATURDAY, 200)];
    const week = (minutes: number) => {
      const plan = rideAdded(
        writtenPlan("One week", [{ rides: [] }]),
        1,
        TUESDAY,
        groupRide(minutes),
      );
      return rideAdded(plan, 1, SATURDAY, groupRide(200, { date: null }));
    };
    expect(outcomeOf("group-rides-kept", week(160), { rules }).result).toBe("not-measurable");
    expect(weeksIn(outcomeOf("group-rides-kept", week(159), { rules }))).toEqual([1]);
  });
});

describe("a group ride that the athlete did not name", () => {
  it("goes against the answer that there is none, whatever else the athlete answered", () => {
    const plan = rideChanged(SOUND_PLAN, 1, SATURDAY, groupRide(60));
    expect(textsOf(outcomeOf("group-rides-kept", plan, { rules: blocked(MONDAY) }))).toEqual([
      expect.stringContaining('the athlete\'s answer "no group ride"'),
    ]);
  });
});

describe("a group ride that keeps none of two answers for its weekday", () => {
  it("is compared with the answer that it keeps for one part", () => {
    const rules = [named(SATURDAY, 60, "hard"), named(SATURDAY, 120, "hard")];
    const plan = writtenPlan("One week", [{ rides: [] }]);
    expect(
      textsOf(
        outcomeOf("group-rides-kept", rideAdded(plan, 1, SATURDAY, groupRide(120)), { rules }),
      ),
    ).toEqual([expect.stringContaining("does not have the effort the athlete confirmed")]);
  });
});

describe("a plan in which no ride has a day", () => {
  const flexible: Partial<AthleteCard> = { rideDays: { kind: "flexible" } };

  it("is not measurable against the athlete's ride days", () => {
    expect(resultOf("usable-days", withoutDates(SOUND_PLAN))).toBe("missing: the day of each ride");
  });

  it("asks for the days when a week has more rides than open days with the same limit", () => {
    const plan = withoutDates(
      writtenPlan("One week", [{ rides: [easyRide(TUESDAY, 60), easyRide(SUNDAY, 60)] }]),
    );
    const limit = { kind: "weekday-minutes", weekday: SUNDAY, minutes: 60 } as const;
    const open = (...closed: readonly Weekday[]) =>
      resultOf("day-minutes", plan, { ...flexible, rules: [...blocked(...closed), limit] });
    expect(open(MONDAY, TUESDAY, WEDNESDAY, THURSDAY, FRIDAY)).toBe("pass");
    expect(open(MONDAY, TUESDAY, WEDNESDAY, THURSDAY, FRIDAY, SATURDAY)).toBe(
      "missing: the day of each ride",
    );
  });

  it("asks for the days of hard rides when there are too few open days for all rides", () => {
    const plan = withoutDates(
      writtenPlan("Two weeks", [
        { rides: [hardRide(TUESDAY), easyRide(SUNDAY, 60)] },
        { rides: [hardRide(TUESDAY)] },
      ]),
    );
    const rules: AthleteRule[] = [
      ...blocked(TUESDAY, WEDNESDAY, THURSDAY, FRIDAY, SATURDAY, SUNDAY),
      { kind: "weekday-without-hard", weekday: TUESDAY },
    ];
    for (const id of ["days-without-hard", "hard-day-spacing"])
      expect(resultOf(id, plan, { ...flexible, rules })).toBe("missing: the day of each hard ride");
  });

  it("breaks one promise, not two, when one rule alone leaves no day", () => {
    const plan = withoutDates(
      writtenPlan("One week", [{ rides: [hardRide(TUESDAY), hardRide(SUNDAY)] }]),
    );
    const rules: AthleteRule[] = [
      ...blocked(WEDNESDAY, THURSDAY, FRIDAY, SATURDAY, SUNDAY),
      { kind: "weekday-without-hard", weekday: MONDAY },
    ];
    const athlete = { ...flexible, rules };
    expect(weeksIn(outcomeOf("days-without-hard", plan, athlete))).toEqual([1]);
    expect(outcomeOf("flexible-rides-fit", plan, athlete).result).toBe("pass");
  });
});

describe("the steps of a ride", () => {
  it("must be there for a fitness test, and must add up for a group ride that has them", () => {
    const test = rideChanged(SOUND_PLAN, 1, TUESDAY, { ...FITNESS_TEST, steps: null });
    const club = rideChanged(SOUND_PLAN, 1, SATURDAY, { role: "group-ride", minutes: 75 });
    expect(textsOf(outcomeOf("minutes-match-steps", test))).toEqual([
      expect.stringContaining("the planned ride has no steps"),
    ]);
    expect(textsOf(outcomeOf("minutes-match-steps", club))).toEqual([
      expect.stringContaining("the steps do not add up to the ride's minutes; measured 60 minutes"),
    ]);
  });
});
