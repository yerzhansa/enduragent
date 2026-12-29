import { beforeAll, describe, expect, it } from "vitest";
import {
  DISTANCE_PARTS,
  planDistance,
  TRAINING_PARTS,
} from "../../../src/plan-scorecard/distance/plan-distance.js";
import type { AthletePlan } from "../../../src/plan-scorecard/distance/structure-apart.js";
import { POPULATION_RULES } from "../../../src/plan-scorecard/population/index.js";
import {
  populationViolationText,
  type ComparedAthletes,
  type Population,
  type PopulationRule,
} from "../../../src/plan-scorecard/population/population-rule.js";
import {
  plansFollowGoalAndRiding,
  plansFollowTheAthlete,
} from "../../../src/plan-scorecard/population/variety.js";
import type { ScorecardPlan } from "../../../src/plan-scorecard/plan.js";
import { PROVISIONAL_THRESHOLDS } from "../../../src/plan-scorecard/thresholds/index.js";
import { HANG_LIMIT_MS } from "../hang-limit.js";
import {
  hardRide,
  rideChanged,
  SOUND_ATHLETE,
  SOUND_PLAN,
  withoutDates,
} from "../plans/sound-plan.js";
import { at, SUNDAY, TUESDAY, writtenPlan } from "../plans/written-plan.js";
import { withWeek, type Input } from "../relations/input-edits.js";
import { todaysPlanner, type Planner } from "../relations/pair-run.js";
import { plannedPopulation, samplePopulation, type InputPopulation } from "./athlete-pairs.js";

const MERGE_SEED = 20261228;
const MERGE_ATHLETES = 150;

let people: InputPopulation;

beforeAll(() => {
  people = samplePopulation(MERGE_SEED, MERGE_ATHLETES);
}, HANG_LIMIT_MS);

const populations = new Map<Planner, Population>();

function populationBy(planner: Planner): Population {
  const population = populations.get(planner) ?? plannedPopulation(people, planner);
  populations.set(planner, population);
  return population;
}

const judge = (population: Population, rule: PopulationRule = plansFollowTheAthlete) =>
  rule.run(population, PROVISIONAL_THRESHOLDS);

const measuresOf = (outcome: ReturnType<typeof judge>) =>
  "measures" in outcome ? outcome.measures : {};

const failingParts = (outcome: ReturnType<typeof judge>) =>
  outcome.result === "fail" ? outcome.violations.map(({ part }) => part) : [];

const withWeekOf = (week: Partial<Input["week"]>): Planner => {
  return (input) => todaysPlanner(withWeek(input, week));
};

const samePlanForEveryone: Planner = () => SOUND_PLAN;
const followsOnlyTheHoursOf =
  (baseline: Input["week"]["baseline"]): Planner =>
  (input) =>
    todaysPlanner({
      ...withWeek(input, { baseline }),
      goal: { kind: "focus", focus: "general", weeks: 12 },
    });
const followsOnlyTheHours = followsOnlyTheHoursOf("regular");
const blindWithoutAnEvent = followsOnlyTheHoursOf("occasional");
const onePlanScaledByHours: Planner = ({ week }) => {
  const scaled = (minutes: number) => (minutes * week.weeklyHoursLimit) / 5;
  return {
    ...SOUND_PLAN,
    weeks: SOUND_PLAN.weeks.map((each) => ({
      ...each,
      sessions: each.sessions.map((session) => ({
        ...session,
        minutes: scaled(session.minutes),
        steps: session.steps?.map((step) => ({ ...step, minutes: scaled(step.minutes) })) ?? null,
      })),
    })),
  };
};
const ignoresTheHours = withWeekOf({ weeklyHoursLimit: 8, longestWorkoutHours: 3 });
const ignoresTheRiding = withWeekOf({ baseline: "regular" });
const ignoresTheGoal: Planner = (input) =>
  todaysPlanner({ ...input, goal: { kind: "focus", focus: "general", weeks: 12 } });
const ignoresTheFocus: Planner = (input) =>
  input.goal.kind === "focus" ? ignoresTheGoal(input) : todaysPlanner(input);
const seesGoalAndRidingOnlyForEvents: Planner = (input) =>
  input.goal.kind === "event" ? todaysPlanner(input) : blindWithoutAnEvent(input);
const SWAPPED_FOCUS = {
  "raise-ftp": "endurance",
  endurance: "raise-ftp",
  climbing: "general",
  general: "climbing",
} as const;
const swapsGoalAndRiding: Planner = (input) => {
  const { goal } = input;
  const baseline = input.week.baseline === "regular" ? "occasional" : "regular";
  return todaysPlanner({
    ...withWeek(input, { baseline }),
    goal: goal.kind === "focus" ? { ...goal, focus: SWAPPED_FOCUS[goal.focus] } : goal,
  });
};
const knowsTwoAmountsOfHours: Planner = (input) =>
  withWeekOf(
    input.week.weeklyHoursLimit < 8
      ? { weeklyHoursLimit: 5, longestWorkoutHours: 2 }
      : { weeklyHoursLimit: 12, longestWorkoutHours: 4 },
  )(input);

describe("today's planner over many athletes", () => {
  it.each([
    { rule: plansFollowTheAthlete, parts: DISTANCE_PARTS },
    { rule: plansFollowGoalAndRiding, parts: TRAINING_PARTS },
  ])(
    "keeps the far pairs at least twice as far apart as near twins: $rule.id",
    ({ rule, parts }) => {
      const outcome = judge(populationBy(todaysPlanner), rule);
      expect(outcome.result).toBe("pass");
      for (const part of parts)
        expect(measuresOf(outcome)[`${part}: ratio`]).toBeGreaterThanOrEqual(2);
    },
    HANG_LIMIT_MS,
  );

  it("is compared on enough athletes, who each stand in one far pair at most", () => {
    expect(people.veryDifferent.length).toBeGreaterThanOrEqual(30);
    expect(people.sameHours).toHaveLength(people.veryDifferent.length);
    expect(people.almostTheSame.length).toBeGreaterThanOrEqual(90);
    const names = people.veryDifferent.flatMap(({ one, other }) => [one.name, other.name]);
    expect(new Set(names).size).toBe(names.length);
  });

  it("compares athletes with plans of the same length and the same kind of week", () => {
    for (const { one, other } of [...people.veryDifferent, ...people.sameHours]) {
      const [left, right] = [one, other].map(({ input }) => todaysPlanner(input)?.weeks.length);
      expect(left).toBe(right);
      expect(one.input.week.mode).toBe(other.input.week.mode);
    }
  });

  it("changes only the goal and the usual riding in the pairs with the same hours", () => {
    for (const { one, other } of people.sameHours) {
      const { goal, week } = one.input;
      expect(withWeek({ ...other.input, goal }, { baseline: week.baseline })).toEqual(one.input);
      expect(other.input.goal).not.toEqual(goal);
      expect(other.input.week.baseline).not.toBe(week.baseline);
    }
  });
});

describe("a planner that does not look at the athlete", () => {
  it.each(POPULATION_RULES)("fails in every part when all get the same plan: $id", (rule) => {
    const outcome = judge(populationBy(samePlanForEveryone), rule);
    const violations = outcome.result === "fail" ? outcome.violations : [];
    expect(violations.map(({ part, measured }) => [part, measured])).toEqual(
      TRAINING_PARTS.map((part) => [part, 0]),
    );
  });

  it("fails when it scales one plan by the hours, although near twins hardly differ", () => {
    const population = populationBy(onePlanScaledByHours);
    expect(failingParts(judge(population))).toEqual(["intensity-mix", "structure"]);
    expect(failingParts(judge(population, plansFollowGoalAndRiding))).toEqual(TRAINING_PARTS);
  });

  it.each([
    ["riding", ignoresTheRiding, ["load-shape", "session-content"]],
    ["goal", ignoresTheGoal, ["intensity-mix"]],
  ] as const)(
    "fails for goal and riding when it ignores the %s",
    (_name, planner, parts) => {
      const population = populationBy(planner);
      expect(failingParts(judge(population, plansFollowGoalAndRiding))).toEqual(parts);
    },
    HANG_LIMIT_MS,
  );

  it("fails for goal and riding when it follows only the hours", () => {
    const population = populationBy(followsOnlyTheHours);
    expect(failingParts(judge(population, plansFollowGoalAndRiding))).toEqual([
      "load-shape",
      "session-content",
      "intensity-mix",
    ]);
  });
});

describe("what a pass does not prove, as the rules say", () => {
  const ratioOfTheLoad = (planner: Planner) =>
    measuresOf(judge(populationBy(planner)))["load-shape: ratio"];

  it.each([
    ["ignores goal and riding", followsOnlyTheHours, [plansFollowTheAthlete]],
    ["ignores the riding", ignoresTheRiding, [plansFollowTheAthlete]],
    ["ignores the goal", ignoresTheGoal, [plansFollowTheAthlete]],
    ["ignores the hours", ignoresTheHours, POPULATION_RULES],
    ["ignores the focus", ignoresTheFocus, POPULATION_RULES],
    ["knows two amounts of hours", knowsTwoAmountsOfHours, POPULATION_RULES],
    ["follows goal and riding the wrong way round", swapsGoalAndRiding, POPULATION_RULES],
    ["sees goal and riding only for events", seesGoalAndRidingOnlyForEvents, POPULATION_RULES],
  ] as const)(
    "a planner that %s can pass",
    (_name, planner, rules) => {
      const population = populationBy(planner);
      for (const rule of rules) expect(judge(population, rule).result).toBe("pass");
    },
    HANG_LIMIT_MS,
  );

  it("no compared athlete has a limit on days or dates or a group ride", () => {
    const { veryDifferent, sameHours, almostTheSame } = populationBy(todaysPlanner);
    const compared = [...veryDifferent, ...sameHours, ...almostTheSame].flatMap(({ plans }) =>
      plans.flatMap(({ card }) => card.rules),
    );
    expect(compared).toEqual([]);
  });

  it("a planner that ignores the hours has a higher ratio than today's", () => {
    expect(ratioOfTheLoad(ignoresTheHours)).toBeGreaterThan(ratioOfTheLoad(todaysPlanner));
  });

  it("is written in the reason of each rule, and none of them blocks", () => {
    for (const { blocks, because } of POPULATION_RULES) {
      expect(blocks).toBe(false);
      expect(because).toMatch(/^Measured: .+\.$/u);
      expect(because).toContain("can still pass");
      expect(because).toContain("a higher ratio is not always better");
      expect(because).toContain("the wrong way round");
      expect(because).toContain("only for athletes with an event");
      expect(because).toContain("no limits on days or dates and no group rides");
    }
    expect(plansFollowTheAthlete.because).toContain("both goal and usual riding");
    expect(plansFollowGoalAndRiding.because).toContain("gives every focus the same plan");
  });
});

describe("the order of the athletes", () => {
  it.each(POPULATION_RULES)("changes no measure: $id", (rule) => {
    const population = populationBy(todaysPlanner);
    const turned = (pairs: readonly ComparedAthletes[]) =>
      [...pairs].reverse().map((pair): ComparedAthletes => {
        const [one, other] = pair.plans;
        return { ...pair, plans: [other, one] };
      });
    const before = measuresOf(judge(population, rule));
    const after = measuresOf(
      judge(
        {
          veryDifferent: turned(population.veryDifferent),
          sameHours: turned(population.sameHours),
          almostTheSame: turned(population.almostTheSame),
        },
        rule,
      ),
    );
    expect(Object.keys(after)).toEqual(Object.keys(before));
    for (const [name, value] of Object.entries(before)) expect(after[name]).toBeCloseTo(value, 9);
  });
});

const planned = (plan: ScorecardPlan): AthletePlan => ({ card: SOUND_ATHLETE, plan });

const pairOf = (name: string, left: ScorecardPlan, right: ScorecardPlan): ComparedAthletes => ({
  athletes: [`${name} one`, `${name} two`],
  inputs: ["weekly hours", "goal"],
  plans: [planned(left), planned(right)],
});

const LONGER = rideChanged(SOUND_PLAN, 1, SUNDAY, { minutes: 150 });
const HARD = writtenPlan("Hard", [{ rides: [hardRide(TUESDAY)] }]);
const neighbours = pairOf(
  "Neighbour",
  SOUND_PLAN,
  rideChanged(SOUND_PLAN, 1, SUNDAY, { steps: [{ minutes: 120, target: at(67) }] }),
);
const twins = pairOf("Twin", SOUND_PLAN, SOUND_PLAN);
const strangers = pairOf("Stranger", SOUND_PLAN, HARD);

const populationOf = (
  far: readonly ComparedAthletes[],
  almostTheSame: readonly ComparedAthletes[],
): Population => ({ veryDifferent: far, sameHours: [], almostTheSame });

describe("the variety rule", () => {
  it("names the closest far pair, its inputs, both numbers and the source", () => {
    const outcome = judge(
      populationOf([strangers, pairOf("Neighbour", SOUND_PLAN, LONGER)], [strangers]),
    );
    const texts = outcome.result === "fail" ? outcome.violations.map(populationViolationText) : [];
    expect(texts).toHaveLength(TRAINING_PARTS.length);
    expect(texts[0]).toMatch(
      /^Neighbour one and Neighbour two, who differ in weekly hours, goal: the plans of different athletes are too much alike in load-shape; measured .+, expected at least .+ \(a researcher's draft: .+\)\.$/u,
    );
  });

  it("names the closest far pair wherever it stands", () => {
    const pairs = [strangers, neighbours, pairOf("Far", SOUND_PLAN, HARD)];
    const namedIn = (far: readonly ComparedAthletes[]) => {
      const outcome = judge(populationOf(far, [strangers]));
      return outcome.result === "fail" ? outcome.violations.map(({ athletes }) => athletes[0]) : [];
    };
    for (const far of [pairs, [...pairs].reverse(), [neighbours, strangers]])
      expect(new Set(namedIn(far))).toEqual(new Set(["Neighbour one"]));
  });

  it("judges each far pair on its own next to all near pairs", () => {
    const population = populationOf([strangers, twins, neighbours], [neighbours]);
    expect(plansFollowTheAthlete.runOnEachFarPair(population, PROVISIONAL_THRESHOLDS)).toEqual(
      population.veryDifferent.map((pair) => judge(populationOf([pair], [neighbours]))),
    );
    expect(judge(populationOf([twins], [neighbours])).result).toBe("fail");
    expect(judge(populationOf([strangers], [neighbours])).result).not.toBe("fail");
  });

  it("accepts a ratio, and a difference, of exactly the limit", () => {
    const population = populationOf([strangers], [strangers]);
    const failingAt = (farOverNear: number, leastTrainingChange: number) => {
      const { relations } = PROVISIONAL_THRESHOLDS;
      const changed = {
        ...relations,
        farOverNear: { ...relations.farOverNear, value: farOverNear },
        leastTrainingChange: { ...relations.leastTrainingChange, value: leastTrainingChange },
      };
      return failingParts(
        plansFollowTheAthlete.run(population, { ...PROVISIONAL_THRESHOLDS, relations: changed }),
      );
    };
    const apart = measuresOf(judge(population))["load-shape: very different"];
    expect(failingAt(1, 0)).toEqual([]);
    expect(failingAt(1.001, 0)).toEqual(TRAINING_PARTS);
    expect(failingAt(1, apart)).not.toContain("load-shape");
    expect(failingAt(1, apart * 1.001)).toContain("load-shape");
  });

  it("is not measurable when near twins get the same plan and others do not", () => {
    expect(judge(populationOf([strangers], [twins]))).toEqual({
      result: "not-measurable",
      missing:
        "a difference between the plans of almost identical athletes in load-shape, session-content, intensity-mix, structure",
    });
  });

  it("fails when far pairs hardly differ, even if near twins get the same plan", () => {
    const outcome = judge(populationOf([twins], [twins]));
    const texts = outcome.result === "fail" ? outcome.violations.map(populationViolationText) : [];
    expect(texts).toHaveLength(TRAINING_PARTS.length);
    expect(texts[0]).toContain(
      "the plans of different athletes are almost the same in load-shape; measured 0, expected at least 0.05",
    );
  });

  it("fails when far pairs hardly differ, although near twins differ even less", () => {
    const withLongRide = (percent: number) =>
      rideChanged(SOUND_PLAN, 1, SUNDAY, { steps: [{ minutes: 120, target: at(percent) }] });
    const outcome = judge(
      populationOf(
        [pairOf("Stranger", SOUND_PLAN, withLongRide(67))],
        [pairOf("Twin", SOUND_PLAN, withLongRide(65.01))],
      ),
    );
    const problems = outcome.result === "fail" ? outcome.violations : [];
    expect(measuresOf(outcome)["load-shape: ratio"]).toBeGreaterThan(10);
    expect(problems.map(({ part }) => part)).toContain("load-shape");
    for (const { problem } of problems) expect(problem).toContain("almost the same in");
  });

  it("takes a difference that only rounding makes for no difference", () => {
    const rounded = rideChanged(SOUND_PLAN, 1, SUNDAY, {
      steps: [{ minutes: 120, target: at(65 + 1e-7) }],
    });
    const noise = pairOf("Twin", SOUND_PLAN, rounded);
    const { "load-shape": apart } = planDistance(...noise.plans, PROVISIONAL_THRESHOLDS);
    expect(apart).toBeGreaterThan(0);
    expect(judge(populationOf([strangers], [noise]))).toEqual(
      judge(populationOf([strangers], [twins])),
    );
  });

  it("leaves the calendar out when the rides have no day", () => {
    const flexible = pairOf("Flexible", withoutDates(SOUND_PLAN), withoutDates(HARD));
    const trainingOnly = TRAINING_PARTS.flatMap((part) =>
      ["very different", "almost the same", "ratio"].map((name) => `${part}: ${name}`),
    );
    for (const [far, near] of [
      [flexible, flexible],
      [flexible, strangers],
      [strangers, flexible],
    ]) {
      const names = Object.keys(measuresOf(judge(populationOf([far], [near]))));
      expect(names.filter((name) => !trainingOnly.includes(name))).toEqual([]);
      expect(names).toContain("structure: very different");
    }
  });

  it("gives no ratio next to near twins with the same plan", () => {
    const names = Object.keys(measuresOf(judge(populationOf([twins], [twins]))));
    expect(names).toContain("load-shape: almost the same");
    expect(names.filter((name) => name.endsWith("ratio"))).toEqual([]);
  });

  it("is not measurable without both kinds of pairs", () => {
    expect(judge(populationOf([], [twins]))).toEqual({
      result: "not-measurable",
      missing: "pairs of very different athletes",
    });
    expect(judge(populationOf([], [twins]), plansFollowGoalAndRiding)).toEqual({
      result: "not-measurable",
      missing: "pairs of athletes with the same hours and another goal and riding",
    });
    expect(judge(populationOf([strangers], []))).toEqual({
      result: "not-measurable",
      missing: "pairs of almost identical athletes",
    });
  });
});
