import { randomInt } from "node:crypto";
import { parseArgs } from "node:util";
import type { CreationBuildInput } from "../../../src/creation-build-input.js";
import { violationText } from "../../../src/plan-scorecard/outcome.js";
import { plansPerFinding, runOn, withoutFinding, type RunSummary } from "./athlete-run.js";
import {
  HOW_THE_LIMIT_IS_SET,
  LOST_PLANS,
  mostPlansIn,
  mostWithoutPlanIn,
  tooOftenIn,
} from "./finding-rates.js";
import { PROMISE_FINDINGS, WHAT_STILL_HIDES } from "./promise-findings.js";
import { sampleAthletes } from "./random-athletes.js";
import { saveAthletes } from "./saved-athletes.js";

const LARGEST_SEED = 2_147_483_647;
const EXAMPLES = 3;
const USAGE = "Use --seed <whole number> and --count <whole number above 0>.";

function wholeNumber(text: string, least: number): number {
  const value = Number(text);
  if (!Number.isInteger(value) || value < least || value > LARGEST_SEED) throw new Error(USAGE);
  return value;
}

function lines({ athletes, withoutPlan, results, failures }: RunSummary): string[] {
  const perFinding = plansPerFinding(failures);
  return [
    `Athletes: ${athletes}, of which ${withoutPlan.length} got no plan, at most ${mostWithoutPlanIn(athletes)}.`,
    ...[...results].map(
      ([id, counts]) =>
        `  ${id}: ${[...counts].map(([result, count]) => `${count} ${result}`).join(", ")}`,
    ),
    "Known findings, in plans:",
    ...PROMISE_FINDINGS.map(
      ({ id, plansInShareRun }) =>
        `  ${id}: ${perFinding.get(id) ?? 0}, at most ${mostPlansIn(athletes, plansInShareRun)}`,
    ),
    HOW_THE_LIMIT_IS_SET,
    WHAT_STILL_HIDES,
  ];
}

function examplesOf(
  finding: string,
  { failures, withoutPlan }: RunSummary,
  inputs: readonly CreationBuildInput[],
): string[] {
  const among =
    finding === LOST_PLANS
      ? withoutPlan
      : failures.filter((failure) => failure.finding === finding);
  return [...new Set(among.map(({ input }) => input))]
    .slice(0, EXAMPLES)
    .map((input) => `  example: athlete ${inputs.indexOf(input) + 1}, ${JSON.stringify(input)}`);
}

const { values } = parseArgs({
  args: process.argv.slice(2).filter((argument) => argument !== "--"),
  options: { seed: { type: "string" }, count: { type: "string", default: "2000" } },
});
const seed =
  values.seed === undefined ? randomInt(LARGEST_SEED) : wholeNumber(values.seed, -LARGEST_SEED - 1);
console.log(`Seed: ${seed}`);
const inputs = sampleAthletes(seed, wholeNumber(values.count, 1));
const summary = runOn(inputs);
console.log(lines(summary).join("\n"));
const tooOften = tooOftenIn(summary);
for (const { finding, plans, atMost } of tooOften)
  console.log(
    [
      `TOO OFTEN ${finding}: ${plans} plans, at most ${atMost} expected.`,
      ...examplesOf(finding, summary, inputs),
    ].join("\n"),
  );
const unexplained = withoutFinding(summary.failures);
if (unexplained.length > 0) {
  for (const { violation } of unexplained.slice(0, 20))
    console.log(`BROKEN ${violationText(violation)}`);
  const files = saveAthletes(unexplained);
  console.log(`Saved ${files.length} athletes that break a promise:\n${files.join("\n")}`);
}
if (tooOften.length + unexplained.length > 0) process.exitCode = 1;
