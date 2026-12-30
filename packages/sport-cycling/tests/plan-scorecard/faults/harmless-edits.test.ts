import { describe, expect, it } from "vitest";
import { PLAN_CHECKS } from "../../../src/plan-scorecard/scorecard.js";
import { PROVISIONAL_THRESHOLDS } from "../../../src/plan-scorecard/thresholds/index.js";
import { plansForNamedAthletes, plansForRandomAthletes } from "../athletes/todays-plans.js";
import { weeksIn } from "../check-outcome.js";
import { HANG_LIMIT_MS } from "../hang-limit.js";
import { PLAN_A } from "../plans/plan-a.js";
import { PLAN_B } from "../plans/plan-b.js";
import { PLAN_C } from "../plans/plan-c.js";
import { TWELVE_WEEK_EXAMPLE } from "../plans/twelve-week-example.js";
import type { WrittenPlan } from "../plans/written-plan.js";
import { equalEasyRides, HARMLESS_EDITS } from "./harmless-edits.js";
import { PROVING_PLAN } from "./proving-plan.js";

const SEED = 20_261_228;
const ATHLETES = 100;

const resultsOf = ({ plan, athlete }: WrittenPlan) =>
  PLAN_CHECKS.map((check) => {
    const outcome = check.run(plan, athlete, PROVISIONAL_THRESHOLDS);
    return `${check.id}: ${outcome.result} ${weeksIn(outcome).join(", ")}`;
  });

const WRITTEN: readonly (readonly [string, WrittenPlan])[] = [
  ["the proving plan", PROVING_PLAN],
  ["Plan A", PLAN_A],
  ["Plan B", PLAN_B],
  ["Plan C", PLAN_C],
  ["the 12-week example", TWELVE_WEEK_EXAMPLE],
  ...plansForNamedAthletes().map(
    ([name, written]) => [`today's plan for the ${name}`, written] as const,
  ),
];

const RANDOM = plansForRandomAthletes(SEED, ATHLETES).map((written) => ({
  written,
  results: resultsOf(written),
}));

describe.each(HARMLESS_EDITS)("nothing changes when you $name", ({ apply }) => {
  it.each(WRITTEN)("in %s", (_name, written) => {
    expect(resultsOf(apply(written))).toEqual(resultsOf(written));
  });

  it(
    "in today's plans for 100 random athletes",
    () => {
      for (const { written, results } of RANDOM) expect(resultsOf(apply(written))).toEqual(results);
    },
    HANG_LIMIT_MS,
  );
});

describe("the harmless edits are real edits", () => {
  it("has to move today's date with a plan whose start the athlete did not choose", () => {
    const later = HARMLESS_EDITS.find(({ name }) => name.startsWith("move the start"));
    const withoutChosenStart = plansForNamedAthletes()
      .map(([, written]) => written)
      .filter(({ athlete }) => athlete.chosenStart === undefined);
    expect(withoutChosenStart.length).toBeGreaterThan(0);
    for (const written of withoutChosenStart) {
      const moved = later?.apply(written) ?? written;
      const leftBehind = { ...moved, athlete: { ...moved.athlete, today: written.athlete.today } };
      const startOf = (each: WrittenPlan) =>
        resultsOf(each).find((result) => result.startsWith("start-as-chosen"));
      expect(startOf(written)).toContain("pass");
      expect(startOf(moved)).toContain("pass");
      expect(startOf(leftBehind)).toContain("fail");
    }
  });

  it("has plans with two equal easy days to swap", () => {
    const plans = [...WRITTEN.map(([, written]) => written), ...RANDOM.map((each) => each.written)];
    const swapped = plans.filter(({ plan }) =>
      plan.weeks.some((week) => equalEasyRides(week) !== null),
    );
    expect(swapped.length).toBeGreaterThan(10);
  });

  it.each(HARMLESS_EDITS)("$name changes Plan A or its athlete", ({ apply }) => {
    expect(apply(PLAN_A)).not.toEqual(PLAN_A);
  });
});
