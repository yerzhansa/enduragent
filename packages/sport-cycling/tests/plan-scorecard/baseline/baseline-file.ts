import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { POPULATION_RULES } from "../../../src/plan-scorecard/population/index.js";
import { QUALITY_CHECKS } from "../../../src/plan-scorecard/quality/index.js";
import { linesIn } from "../relations/list-file.js";
import {
  compare,
  countOf,
  isWeeksRow,
  shareText,
  weeksIn,
  type Comparison,
  type NamesIn,
} from "./compare.js";
import { COPIED_WEEKS, SIGNS, type BaselineRow, type ResultRow } from "./results.js";
import { SETS } from "./sets.js";

export const BASELINE_COMMAND =
  "pnpm --filter @enduragent/sport-cycling run plan-scorecard:baseline";

export interface BaselineTexts {
  readonly numbers: string;
  readonly results: string;
}

const COLUMN = " | ";
const NUMBERS = "baseline.txt";
const RESULTS = "baseline-results.txt";
const PLAN_RESULTS = Object.values(SIGNS);

const pathOf = (name: string) => fileURLToPath(new URL(name, import.meta.url));

const DEFINITIONS: ReadonlyMap<string, string> = new Map(
  [
    ...QUALITY_CHECKS.map(({ id, statement }) => ({ rule: id, statement })),
    ...COPIED_WEEKS,
    ...POPULATION_RULES.map(({ id, statement }) => ({ rule: id, statement })),
  ].map(({ rule, statement }) => [rule, statement]),
);

const measuresNobody = ({ signs }: ResultRow) =>
  countOf(signs, SIGNS.fail) + countOf(signs, SIGNS.pass) === 0;

function headingsFor(rows: readonly BaselineRow[]): string[] {
  const nobody = Object.keys(SETS).flatMap((set) => {
    const rules = rows.filter((row) => row.set === set && !isWeeksRow(row) && measuresNobody(row));
    return rules.length === 0 ? [] : [`${set}: ${rules.map(({ rule }) => rule).join(", ")}`];
  });
  return [
    "What today's planner gets from the rules that measure and block no plan. A test fails when a number here gets worse.",
    `Do not change this file by hand. Run ${BASELINE_COMMAND}, and explain in the pull request why a number is worse.`,
    "Worse means more athletes for whom a rule fails, is not measurable or not applicable, or who get no plan, and a larger share of copied weeks. A rule that stops measuring is worse too. So is a plan for an athlete who had none, in each rule that then fails, is not measurable or not applicable: the line says (no plan -> fails). The sets and seeds are fixed, so the numbers are exact and there is no tolerance.",
    "The shares of a rule are shares of all athletes or pairs of the set, also of those without a plan, so a lost plan is worse there. Far pairs together is one result over the pairs that have both plans, so there a lost plan can go unseen. The two shares of copied weeks are shares of the compared weeks.",
    "The athletes:",
    ...Object.entries(SETS).map(([set, text]) => `- ${set}: ${text}`),
    "What this file cannot see:",
    "- How far a plan is from passing. Where a rule already fails an athlete, a worse plan for that athlete changes nothing in the numbers of that rule. The more athletes a rule fails, the less it can still show.",
    "- Rides that nobody can hold. No rule asks how long a rider can hold a power. Hard intervals at 150 percent of FTP can turn the test red, but only through something else, for example because the load jumps: load-ramp fails for the 12-week example plan when some of its hard intervals are at 150 percent. They can also go unseen: in the last week of Plan A, before the event, they make no result worse.",
    "- That other athletes fail. When one athlete starts to fail and another stops, the number stays and the test passes. It prints who changed, because baseline-results.txt holds the result of each athlete. For copied weeks it then does not name the athletes with more of them.",
    "- Words. No rule reads the name of a ride or the title of the plan, or asks whether the reason for a hard ride is true.",
    "- A warm-up in the wrong place. No rule asks whether it comes before the intervals.",
    "- Most lost plans among the almost identical pairs. They only give the average that the far pairs are compared with. With the first 111 of the 117 pairs lost, the test stayed green.",
    "- A better number that nobody writes into this file. The next planner can lose it again, and the test stays green.",
    "- A looser rule. It looks like a better planner.",
    `- What a rule does not measure. These rules measure nobody: ${nobody.join("; ")}.`,
    "- Athletes who are in none of the sets, and how a plan changes when one answer changes. For the second, see the three lists in relations/.",
    "Rule | athletes | fails | not measurable | not applicable | passes | no plan | what the rule asks",
  ];
}

function numberLine(row: BaselineRow): string {
  const { rule, set } = row;
  const definition = DEFINITIONS.get(rule) ?? "";
  if (isWeeksRow(row)) {
    const [copies, compared] = [weeksIn(row.copies), weeksIn(row.compared)];
    const share = `${copies} of ${compared} weeks (${shareText(copies, compared)})`;
    return [rule, `${set}, ${row.copies.length}`, share, definition].join(COLUMN);
  }
  const { signs } = row;
  const counts = PLAN_RESULTS.map((sign) => {
    const count = countOf(signs, sign);
    return `${count} (${shareText(count, signs.length)})`;
  });
  return [rule, `${set}, ${signs.length}`, ...counts, definition].join(COLUMN);
}

const resultLine = (row: BaselineRow): string =>
  [row.rule, row.set, ...(isWeeksRow(row) ? [row.copies, row.compared] : [row.signs])].join(COLUMN);

const RESULT_HEADINGS = [
  `The result of each athlete behind baseline.txt, one sign each, in the order of the set. ${BASELINE_COMMAND} writes both files.`,
  `${PLAN_RESULTS.map((sign, index) => `${sign}: ${Object.keys(SIGNS)[index]}`).join(", ")}. The rows of copied weeks hold the number of copied weeks and then of compared weeks, from 0 to 9 and on from a for 10; -: nothing compared.`,
];

const textOf = (headings: readonly string[], lines: readonly string[]) =>
  `${[...headings.map((heading) => `# ${heading}`), ...lines].join("\n")}\n`;

export const textsOf = (rows: readonly BaselineRow[]): BaselineTexts => ({
  numbers: textOf(headingsFor(rows), rows.map(numberLine)),
  results: textOf(RESULT_HEADINGS, rows.map(resultLine)),
});

export const rowsIn = (results: string): BaselineRow[] =>
  linesIn(results).map((line) => {
    const [rule, set, signs, compared] = line.split(COLUMN);
    return compared === undefined ? { rule, set, signs } : { rule, set, copies: signs, compared };
  });

export const storedTexts = (): BaselineTexts => ({
  numbers: readFileSync(pathOf(NUMBERS), "utf8"),
  results: readFileSync(pathOf(RESULTS), "utf8"),
});

function writeTexts({ numbers, results }: BaselineTexts): void {
  writeFileSync(pathOf(NUMBERS), numbers);
  writeFileSync(pathOf(RESULTS), results);
}

export function reportOf({ worse, other, notCompared }: Comparison): string[] {
  return [
    ...notCompared.map((line) => `NOT COMPARED ${line}`),
    ...worse.map((line) => `WORSE ${line}`),
    ...other.map((line) => `CHANGED ${line}`),
  ];
}

export function rewrittenBaseline(
  today: readonly BaselineRow[],
  stored: BaselineTexts,
  namesIn: NamesIn,
  write: (texts: BaselineTexts) => void = writeTexts,
): string[] {
  const texts = textsOf(today);
  if (texts.numbers === stored.numbers && texts.results === stored.results)
    return ["The baseline is up to date."];
  const report = reportOf(compare(today, rowsIn(stored.results), namesIn));
  write(texts);
  return [
    ...(report.length === 0 ? ["Only the words changed, no result."] : report),
    "Wrote baseline.txt and baseline-results.txt. Explain every line above in the pull request.",
  ];
}
