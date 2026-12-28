import { randomInt } from "node:crypto";
import { parseArgs } from "node:util";
import { violationText } from "../../../src/plan-scorecard/outcome.js";
import { plansPerFinding, runOn, withoutFinding, type RunSummary } from "./athlete-run.js";
import {
  findingsTooOften,
  HOW_THE_LIMIT_IS_SET,
  mostPlansIn,
  mostWithoutPlanIn,
} from "./finding-rates.js";
import { PROMISE_FINDINGS, WHAT_STILL_HIDES } from "./promise-findings.js";
import { sampleAthletes } from "./random-athletes.js";
import { saveAthletes } from "./saved-athletes.js";

const LARGEST_SEED = 2_147_483_647;
const USAGE = "Use --seed <whole number> and --count <whole number above 0>.";

function wholeNumber(text: string, least: number): number {
  const value = Number(text);
  if (!Number.isInteger(value) || value < least || value > LARGEST_SEED) throw new Error(USAGE);
  return value;
}

function lines(
  { athletes, withoutPlan, results }: RunSummary,
  perFinding: ReadonlyMap<string, number>,
): string[] {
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

const { values } = parseArgs({
  args: process.argv.slice(2).filter((argument) => argument !== "--"),
  options: { seed: { type: "string" }, count: { type: "string", default: "2000" } },
});
const seed =
  values.seed === undefined ? randomInt(LARGEST_SEED) : wholeNumber(values.seed, -LARGEST_SEED - 1);
console.log(`Seed: ${seed}`);
const summary = runOn(sampleAthletes(seed, wholeNumber(values.count, 1)));
const perFinding = plansPerFinding(summary.failures);
console.log(lines(summary, perFinding).join("\n"));
const tooOften = findingsTooOften(perFinding, summary.athletes);
for (const { finding, plans, atMost } of tooOften)
  console.log(`TOO OFTEN ${finding}: ${plans} plans, at most ${atMost} expected.`);
const lost = summary.withoutPlan.length;
const mostLost = mostWithoutPlanIn(summary.athletes);
if (lost > mostLost)
  console.log(`TOO OFTEN no plan: ${lost} athletes, at most ${mostLost} expected.`);
const unexplained = withoutFinding(summary.failures);
if (unexplained.length > 0) {
  for (const { violation } of unexplained.slice(0, 20))
    console.log(`BROKEN ${violationText(violation)}`);
  const files = saveAthletes(unexplained);
  console.log(`Saved ${files.length} athletes that break a promise:\n${files.join("\n")}`);
}
if (lost > mostLost || tooOften.length + unexplained.length > 0) process.exitCode = 1;
