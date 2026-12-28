import { randomInt } from "node:crypto";
import { parseArgs } from "node:util";
import { runOn, type RunSummary } from "./athlete-run.js";
import { sampleAthletes } from "./random-athletes.js";
import { saveAthletes } from "./saved-athletes.js";

const LARGEST_SEED = 2_147_483_647;
const USAGE = "Use --seed <whole number> and --count <whole number above 0>.";

function wholeNumber(text: string, least: number): number {
  const value = Number(text);
  if (!Number.isInteger(value) || value < least || value > LARGEST_SEED) throw new Error(USAGE);
  return value;
}

function lines({ athletes, withoutPlan, results, plansPerFinding }: RunSummary): string[] {
  return [
    `Athletes: ${athletes}, of which ${withoutPlan} got no plan.`,
    ...[...results].map(
      ([id, counts]) =>
        `  ${id}: ${[...counts].map(([result, count]) => `${count} ${result}`).join(", ")}`,
    ),
    "Known findings, in plans:",
    ...[...plansPerFinding].map(([id, count]) => `  ${id}: ${count}`),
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
console.log(lines(summary).join("\n"));
if (summary.unexplained.length > 0) {
  for (const { text } of summary.unexplained.slice(0, 20)) console.log(`BROKEN ${text}`);
  const files = saveAthletes(summary.unexplained);
  console.log(`Saved ${files.length} athletes that break a promise:\n${files.join("\n")}`);
  process.exitCode = 1;
}
