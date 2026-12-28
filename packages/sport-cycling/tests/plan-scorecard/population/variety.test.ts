import { beforeAll, describe, expect, it } from "vitest";
import {
  DISTANCE_PARTS,
  TRAINING_PARTS,
} from "../../../src/plan-scorecard/distance/plan-distance.js";
import type { AthletePlan } from "../../../src/plan-scorecard/distance/structure-apart.js";
import { POPULATION_RULES } from "../../../src/plan-scorecard/population/index.js";
import {
  populationViolationText,
  type ComparedAthletes,
  type Population,
} from "../../../src/plan-scorecard/population/population-rule.js";
import {
  plansFollowTheAthlete,
  varietyRatio,
} from "../../../src/plan-scorecard/population/variety.js";
import type { ScorecardPlan } from "../../../src/plan-scorecard/plan.js";
import { PROVISIONAL_THRESHOLDS } from "../../../src/plan-scorecard/thresholds/index.js";
import {
  hardRide,
  rideChanged,
  SOUND_ATHLETE,
  SOUND_PLAN,
  withoutDates,
} from "../plans/sound-plan.js";
import { SUNDAY, TUESDAY, writtenPlan } from "../plans/written-plan.js";
import { todaysPlanner, type Planner } from "../relations/pair-run.js";
import { plannedPopulation, samplePopulation, type InputPopulation } from "./athlete-pairs.js";

const MERGE_SEED = 20261228;
const MERGE_ATHLETES = 150;
const TIME_LIMIT_MS = 30_000;

let people: InputPopulation;

beforeAll(() => {
  people = samplePopulation(MERGE_SEED, MERGE_ATHLETES);
}, TIME_LIMIT_MS);

const judge = (population: Population) =>
  plansFollowTheAthlete.run(population, PROVISIONAL_THRESHOLDS);

const samePlanForEveryone: Planner = () => SOUND_PLAN;

describe("today's planner over many athletes", () => {
  it(
    "keeps very different athletes at least twice as far apart as near twins, in every part",
    () => {
      const outcome = judge(plannedPopulation(people, todaysPlanner));
      expect(outcome.result).toBe("pass");
      const measures = "measures" in outcome ? outcome.measures : {};
      for (const part of DISTANCE_PARTS)
        expect(measures[`${part}: ratio`]).toBeGreaterThanOrEqual(2);
    },
    TIME_LIMIT_MS,
  );

  it("is compared on enough athletes, who each stand in one far pair at most", () => {
    expect(people.veryDifferent.length).toBeGreaterThanOrEqual(30);
    expect(people.almostTheSame.length).toBeGreaterThanOrEqual(90);
    const names = people.veryDifferent.flatMap(({ one, other }) => [one.name, other.name]);
    expect(new Set(names).size).toBe(names.length);
  });

  it("compares athletes with plans of the same length and the same kind of week", () => {
    for (const { one, other } of people.veryDifferent) {
      const [left, right] = [one, other].map(({ input }) => todaysPlanner(input)?.weeks.length);
      expect(left).toBe(right);
      expect(one.input.week.mode).toBe(other.input.week.mode);
    }
  });
});

describe("a planner that gives everyone the same plan", () => {
  it("fails in every training part, with a ratio of zero", () => {
    const outcome = judge(plannedPopulation(people, samePlanForEveryone));
    const violations = outcome.result === "fail" ? outcome.violations : [];
    expect(violations.map(({ part, measured }) => [part, measured])).toEqual(
      TRAINING_PARTS.map((part) => [part, 0]),
    );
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
const twins = pairOf("Twin", SOUND_PLAN, SOUND_PLAN);
const strangers = pairOf("Stranger", SOUND_PLAN, HARD);

describe("the variety rule", () => {
  it("names the closest far pair, its inputs, both numbers and the source", () => {
    const outcome = judge({
      veryDifferent: [strangers, pairOf("Neighbour", SOUND_PLAN, LONGER)],
      almostTheSame: [strangers],
    });
    const texts = outcome.result === "fail" ? outcome.violations.map(populationViolationText) : [];
    expect(texts).toHaveLength(TRAINING_PARTS.length);
    expect(texts[0]).toMatch(
      /^Neighbour one and Neighbour two, who differ in weekly hours, goal: the plans of different athletes are too much alike in load-shape; measured .+, expected at least .+ \(a researcher's draft: .+\)\.$/u,
    );
  });

  it("has no ratio when near twins get the same plan and others do not", () => {
    const outcome = judge({ veryDifferent: [strangers], almostTheSame: [twins] });
    expect(outcome.result).toBe("pass");
    expect("measures" in outcome ? Object.keys(outcome.measures) : []).not.toContain(
      "load-shape: ratio",
    );
    expect([
      varietyRatio(0, 0),
      varietyRatio(0, 1),
      varietyRatio(1, 0),
      varietyRatio(1, 0.25),
    ]).toEqual([0, 0, null, 4]);
  });

  it("leaves the calendar out when the rides have no day", () => {
    const flexible = pairOf("Flexible", withoutDates(SOUND_PLAN), withoutDates(HARD));
    const outcome = judge({ veryDifferent: [flexible], almostTheSame: [flexible] });
    const names = "measures" in outcome ? Object.keys(outcome.measures) : [];
    expect(names.some((name) => name.startsWith("structure"))).toBe(true);
    expect(names.some((name) => name.startsWith("calendar"))).toBe(false);
  });

  it("is not measurable without both kinds of pairs", () => {
    expect(judge({ veryDifferent: [], almostTheSame: [twins] })).toEqual({
      result: "not-measurable",
      missing: "pairs of very different athletes",
    });
    expect(judge({ veryDifferent: [strangers], almostTheSame: [] })).toEqual({
      result: "not-measurable",
      missing: "pairs of almost identical athletes",
    });
  });

  it("never blocks, and says why", () => {
    for (const { blocks, because } of POPULATION_RULES) {
      expect(blocks).toBe(false);
      expect(because).toMatch(/^Measured: .+\.$/u);
    }
  });
});
