import { beforeAll, describe, expect, it } from "vitest";
import type { AthletePlan } from "../../../src/plan-scorecard/distance/structure-apart.js";
import { athleteCardOf } from "../../../src/plan-scorecard/from-creation-draft.js";
import type { PlanSession, PlanWeek } from "../../../src/plan-scorecard/plan.js";
import { POPULATION_RULES } from "../../../src/plan-scorecard/population/index.js";
import type {
  ComparedAthletes,
  Population,
} from "../../../src/plan-scorecard/population/population-rule.js";
import { PROMISE_CHECKS } from "../../../src/plan-scorecard/promises/index.js";
import { QUALITY_CHECKS } from "../../../src/plan-scorecard/quality/index.js";
import type { PlanCheck } from "../../../src/plan-scorecard/result.js";
import { PROVISIONAL_THRESHOLDS } from "../../../src/plan-scorecard/thresholds/index.js";
import { NAMED_ATHLETES } from "../athletes/named-athletes.js";
import { comparedPeople } from "../baseline/sets.js";
import { HANG_LIMIT_MS } from "../hang-limit.js";
import { PLAN_A } from "../plans/plan-a.js";
import { PLAN_B } from "../plans/plan-b.js";
import { TWELVE_WEEK_EXAMPLE } from "../plans/twelve-week-example.js";
import type { WrittenPlan } from "../plans/written-plan.js";
import { plannedPopulation, type InputPopulation } from "../population/athlete-pairs.js";
import type { Input } from "../relations/input-edits.js";
import { remembering, type Planner } from "../relations/pair-run.js";
import { ONLY_WITHOUT_LIMITS, randomRides } from "./random-rides.js";
import { SMALL_CHANGES, TODAYS_PLANNER, USELESS_PLANNERS } from "./useless-planners.js";

let people: InputPopulation;
let inputs: readonly Input[] = [];

beforeAll(() => {
  people = comparedPeople();
  const { veryDifferent, sameHours, almostTheSame } = people;
  const pairs = [...veryDifferent, ...sameHours, ...almostTheSame];
  inputs = [...new Set(pairs.flatMap(({ one, other }) => [one.input, other.input]))];
}, HANG_LIMIT_MS);

const checkNamed = (id: string) => QUALITY_CHECKS.find((check) => check.id === id);

function resultOverAll(id: string, population: Population): string {
  const rule = POPULATION_RULES.find((each) => each.id === id);
  if (rule === undefined) throw new Error(`No quality or population rule is called ${id}.`);
  return rule.run(population, PROVISIONAL_THRESHOLDS).result;
}

function resultsOf(planner: Planner, check: PlanCheck): string[] {
  return inputs.map((input) => {
    const plan = planner(input);
    return plan === null
      ? "no-plan"
      : check.run(plan, athleteCardOf(input), PROVISIONAL_THRESHOLDS).result;
  });
}

function outcomeOf(planner: Planner, id: string): string {
  const remembered = remembering(planner);
  const check = checkNamed(id);
  if (check === undefined)
    return `${resultOverAll(id, plannedPopulation(people, remembered))} over all athletes together`;
  const results = resultsOf(remembered, check);
  return `fail for ${results.filter((result) => result === "fail").length} of ${results.length}`;
}

describe("the athletes that the planners plan for", () => {
  it("are 138 of 150 random ones, 49 of them again with the goal and riding of another, and 117 again with one answer a small step up", () => {
    const { veryDifferent, sameHours, almostTheSame } = people;
    const drawn = veryDifferent.flatMap(({ one, other }) => [one, other]);
    const asDrawn = new Set(
      [...drawn, ...almostTheSame.map(({ one }) => one)].map((one) => one.name),
    );
    expect([asDrawn.size, sameHours.length, almostTheSame.length]).toEqual([138, 49, 117]);
    expect(new Set(inputs.map((input) => JSON.stringify(input))).size).toBe(138 + 49 + 117);
  });

  it("have no limits on days or dates, no group rides and no fitness test first", () => {
    const cards = inputs.map(athleteCardOf);
    expect(cards.filter(({ rules, testFirst }) => rules.length > 0 || testFirst)).toEqual([]);
  });
});

describe("a useless planner", () => {
  it(
    "fails each check that was named for it before the first run",
    () => {
      const results = USELESS_PLANNERS.filter(({ name }) => name !== TODAYS_PLANNER).map(
        ({ name, planner, mustFail }) =>
          [name, ...mustFail.map((id) => `${id}: ${outcomeOf(planner, id)}`)] as const,
      );
      const overAll = "plans-follow-the-athlete: fail over all athletes together";
      expect(results).toEqual([
        ["the same plan for everyone", overAll],
        ["one week repeated", "weeks-not-copied: fail for 304 of 304"],
        ["one week repeated with small changes", "weeks-not-copied: fail for 304 of 304"],
        ["random rides that keep every promise", "load-ramp: fail for 283 of 304", overAll],
        ["a good plan, whoever asks", overAll],
      ]);
    },
    HANG_LIMIT_MS,
  );

  it("with small changes never plans the same week twice in a row, and mostly never at all", () => {
    const small = USELESS_PLANNERS.find(({ name }) => name === SMALL_CHANGES);
    const differentWeeks = inputs.map((input) => {
      const weeks = small?.planner(input)?.weeks ?? [];
      const rides = weeks.map(({ sessions }) =>
        JSON.stringify(sessions.map(({ minutes, steps }) => [minutes, steps])),
      );
      expect(rides).toHaveLength(12);
      expect(rides.filter((week, index) => week === rides[index - 1])).toEqual([]);
      return new Set(rides).size;
    });
    expect(differentWeeks.filter((count) => count === 12).length).toBeGreaterThan(200);
  });

  it(
    "is what today's planner still is",
    () => {
      const today = USELESS_PLANNERS.filter(({ name }) => name === TODAYS_PLANNER);
      expect(today).toHaveLength(1);
      for (const { planner, mustFail } of today)
        for (const id of mustFail)
          expect(
            outcomeOf(planner, id),
            `Today's planner fails ${id} for nobody any more. Take it off the list of useless planners.`,
          ).not.toBe(`fail for 0 of ${inputs.length}`);
    },
    HANG_LIMIT_MS,
  );
});

describe("random rides", () => {
  const resultsPerPromise = () => {
    const planner = remembering(randomRides);
    return PROMISE_CHECKS.map((check) => ({
      id: check.id,
      results: new Set(resultsOf(planner, check)),
    }));
  };

  it(
    "keep every promise that these athletes are given, and the rest of the promises are not about them",
    () => {
      const perPromise = resultsPerPromise();
      const kept = new Set(["pass", "not-applicable"]);
      const broken = perPromise.filter(({ results }) =>
        [...results].some((each) => !kept.has(each)),
      );
      expect(broken).toEqual([]);
      expect(perPromise.filter(({ results }) => !results.has("pass")).map(({ id }) => id)).toEqual([
        "day-minutes",
        "blocked-days",
        "flexible-rides-fit",
        "days-without-hard",
        "easier-weeks-lighter",
        "group-rides-kept",
      ]);
    },
    HANG_LIMIT_MS,
  );

  it("are the same for the same athlete, and refuse an athlete with limits", () => {
    const [first] = inputs;
    expect(randomRides(first)).toEqual(randomRides(first));
    const limited = NAMED_ATHLETES.find(({ input }) => input.limits.rules.length > 0);
    expect(limited).toBeDefined();
    if (limited !== undefined)
      expect(() => randomRides(limited.input)).toThrow(ONLY_WITHOUT_LIMITS);
  });
});

const GOOD_PLANS = [PLAN_A, PLAN_B, TWELVE_WEEK_EXAMPLE];

const withWeeks = ({ plan, athlete }: WrittenPlan, weeks: readonly PlanWeek[]): WrittenPlan => ({
  athlete,
  plan: { ...plan, weeks },
});

function fiveMinutesLonger(ride: PlanSession): PlanSession {
  if (ride.steps?.length !== 1) return ride;
  const steps = ride.steps.map((step) => ({ ...step, minutes: step.minutes + 5 }));
  return { ...ride, minutes: ride.minutes + 5, steps };
}

const withLongerEasyRides = (written: WrittenPlan): WrittenPlan =>
  withWeeks(
    written,
    written.plan.weeks.map((week) => ({ ...week, sessions: week.sessions.map(fiveMinutesLonger) })),
  );

const withoutTheLastWeek = (written: WrittenPlan): WrittenPlan =>
  withWeeks(written, written.plan.weeks.slice(0, -1));

function goodExamplePopulation(): Population {
  const planOf = ({ plan, athlete }: WrittenPlan): AthletePlan => ({ card: athlete, plan });
  const pair = (one: string, other: string, plans: readonly [WrittenPlan, WrittenPlan]) =>
    ({
      athletes: [one, other],
      inputs: ["the plan"],
      plans: [planOf(plans[0]), planOf(plans[1])],
    }) satisfies ComparedAthletes;
  return {
    veryDifferent: [
      pair("Plan A", "Plan B", [PLAN_A, PLAN_B]),
      pair("Plan A", "12-week example", [PLAN_A, TWELVE_WEEK_EXAMPLE]),
      pair("Plan B", "12-week example", [PLAN_B, TWELVE_WEEK_EXAMPLE]),
    ],
    sameHours: [],
    almostTheSame: [
      pair("Plan A", "Plan A again", [PLAN_A, withLongerEasyRides(PLAN_A)]),
      pair("Plan B", "Plan B again", [PLAN_B, withLongerEasyRides(PLAN_B)]),
      pair("12-week example", "12-week example again", [
        TWELVE_WEEK_EXAMPLE,
        withoutTheLastWeek(TWELVE_WEEK_EXAMPLE),
      ]),
    ],
  };
}

describe("the good plans", () => {
  const named = [...new Set(USELESS_PLANNERS.flatMap(({ mustFail }) => mustFail))];

  it("face the three checks that catch the useless planners", () => {
    expect(named).toEqual(["plans-follow-the-athlete", "weeks-not-copied", "load-ramp"]);
  });

  it.each(named)("pass %s, one by one or as a small example population", (id) => {
    const check = checkNamed(id);
    const results =
      check === undefined
        ? [resultOverAll(id, goodExamplePopulation())]
        : GOOD_PLANS.map(
            ({ plan, athlete }) => check.run(plan, athlete, PROVISIONAL_THRESHOLDS).result,
          );
    expect(new Set(results)).toEqual(new Set(["pass"]));
  });
});
