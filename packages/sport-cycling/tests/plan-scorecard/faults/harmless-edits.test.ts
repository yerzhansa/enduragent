import { describe, expect, it } from "vitest";
import { buildCreationDraft } from "../../../src/creation-draft-builder.js";
import { athleteCardOf, planOf } from "../../../src/plan-scorecard/from-creation-draft.js";
import { PLAN_CHECKS } from "../../../src/plan-scorecard/scorecard.js";
import { PROVISIONAL_THRESHOLDS } from "../../../src/plan-scorecard/thresholds/index.js";
import { NAMED_ATHLETES } from "../athletes/named-athletes.js";
import { sampleAthletes } from "../athletes/random-athletes.js";
import { weeksIn } from "../check-outcome.js";
import { PLAN_A } from "../plans/plan-a.js";
import { PLAN_B } from "../plans/plan-b.js";
import { PLAN_C } from "../plans/plan-c.js";
import { TWELVE_WEEK_EXAMPLE } from "../plans/twelve-week-example.js";
import type { WrittenPlan } from "../plans/written-plan.js";
import { equalEasyRides, HARMLESS_EDITS } from "./harmless-edits.js";
import { PROVING_PLAN } from "./proving-plan.js";

const SEED = 20_261_228;
const ATHLETES = 100;
const TIME_LIMIT_MS = 30_000;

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
  ...NAMED_ATHLETES.map(({ name, input, known }) => {
    const athlete = { ...athleteCardOf(input), ...known };
    return [
      `today's plan for the ${name}`,
      { plan: planOf(buildCreationDraft(input)), athlete },
    ] as const;
  }),
];

const RANDOM: readonly WrittenPlan[] = sampleAthletes(SEED, ATHLETES).flatMap((input) => {
  const draft = buildCreationDraft(input);
  return draft.kind === "draft" ? [{ plan: planOf(draft), athlete: athleteCardOf(input) }] : [];
});

describe.each(HARMLESS_EDITS)("nothing changes when you $name", ({ apply }) => {
  it.each(WRITTEN)("in %s", (_name, written) => {
    expect(resultsOf(apply(written))).toEqual(resultsOf(written));
  });

  it(
    "in today's plans for 100 random athletes",
    () => {
      for (const written of RANDOM) expect(resultsOf(apply(written))).toEqual(resultsOf(written));
    },
    TIME_LIMIT_MS,
  );
});

describe("the harmless edits are real edits", () => {
  it("has plans with two equal easy days to swap", () => {
    const plans = [...WRITTEN.map(([, written]) => written), ...RANDOM];
    const swapped = plans.filter(({ plan }) =>
      plan.weeks.some((week) => equalEasyRides(week) !== null),
    );
    expect(swapped.length).toBeGreaterThan(10);
  });

  it.each(HARMLESS_EDITS)("$name changes Plan A or its athlete", ({ apply }) => {
    expect(apply(PLAN_A)).not.toEqual(PLAN_A);
  });
});
