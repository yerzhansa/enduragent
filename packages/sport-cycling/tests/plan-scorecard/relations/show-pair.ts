import { weekdayName, weekdayOf } from "../../../src/plan-scorecard/civil-date.js";
import type { PlanSession, PlanStep, ScorecardPlan } from "../../../src/plan-scorecard/plan.js";
import type { PairRule, PlanPair } from "../../../src/plan-scorecard/relations/pair-rule.js";
import { pairViolationText } from "../../../src/plan-scorecard/relations/relation-result.js";
import { smallStepSmallChange } from "../../../src/plan-scorecard/relations/stability.js";
import { PROVISIONAL_THRESHOLDS } from "../../../src/plan-scorecard/thresholds/index.js";
import type { EditedPair } from "./input-edits.js";
import { INPUT_SWEEPS, stepsOf, SWEPT_ATHLETES } from "./input-sweeps.js";
import { INPUT_TABLE } from "./input-table.js";
import { stepText } from "./jump-list.js";
import { withoutChangeWord } from "./list-file.js";
import { editText, groupText, mergeAthletes, RANDOM } from "./pair-list.js";
import { editsIn, pairOf, todaysPlanner } from "./pair-run.js";

interface FoundPair {
  readonly edited: EditedPair;
  readonly pair: PlanPair;
  readonly rules: readonly PairRule[];
}

export const HOW_TO_NAME_A_PAIR = [
  "No pair has this name. Give a line of one of the three lists, also with NEW, GONE or CHANGED before it, or its first columns:",
  `  "random 53 | week[fixed].usableWeekdays: one more day"`,
  `  "week.weeklyHoursLimit | event rider with flexible days | 6 hours to 6.5 hours"`,
  'For a line of measured-pairs.txt you see its first athlete who fails, or one of its athletes when none fails. For a CHANGED line with its "listed as" line you see the first athlete who fails only now, or else the first who no longer fails. For another, take the number from the last column.',
  `The "steps with two plans" lines of large-jumps.txt count steps and name no pair.`,
];

function sweptPair(input: string, athlete: string, step: string): FoundPair | null {
  if (!Object.hasOwn(INPUT_SWEEPS, input) || !Object.hasOwn(SWEPT_ATHLETES, athlete)) return null;
  const athletes = { [athlete]: SWEPT_ATHLETES[athlete] };
  const found = stepsOf(input, INPUT_SWEEPS[input], todaysPlanner, athletes).find((each) =>
    `${step}, `.startsWith(`${stepText(each)}, `),
  );
  return found === undefined ? null : { ...found, rules: [smallStepSmallChange] };
}

function editedPair(name: string, inputAndEdit: string): FoundPair | null {
  const athlete = mergeAthletes().get(name);
  const found = editsIn(INPUT_TABLE).find(
    ({ input, edit }) => editText({ input, edit: edit.name }) === inputAndEdit,
  );
  if (athlete === undefined || found === undefined) return null;
  const edited = found.edit.edit(athlete);
  if (edited === null) return null;
  const pair = pairOf(todaysPlanner, edited, found.input, name);
  return { edited, pair, rules: found.edit.rules };
}

const columnsOf = (line: string) =>
  withoutChangeWord(line)
    .split(" | ")
    .map((column) => column.trim());

const numbersIn = (line: string) =>
  (columnsOf(line).at(-1) ?? "").split(" ").filter((each) => /^\d+$/u.test(each));

function athleteToShow(line: string, listedAs: string | undefined): string | undefined {
  const failing = numbersIn(line);
  if (listedAs === undefined) return failing.at(0);
  const listed = numbersIn(listedAs);
  const newlyFailing = failing.filter((each) => !listed.includes(each));
  const noLongerFailing = listed.filter((each) => !failing.includes(each));
  return [...newlyFailing, ...noLongerFailing, ...failing].at(0);
}

function measuredPair(
  inputAndEdit: string,
  group: string,
  athlete: string | undefined,
): FoundPair | null {
  const names =
    athlete === undefined
      ? [...mergeAthletes().keys()].filter((name) => name.startsWith(RANDOM))
      : [`${RANDOM}${athlete}`];
  for (const name of names) {
    const found = editedPair(name, inputAndEdit);
    if (found !== null && groupText(found.edited.after) === group) return found;
  }
  return null;
}

function numbersOf({ target }: PlanStep): string {
  switch (target.kind) {
    case "steady":
      return `at ${target.percent}%`;
    case "range":
      return `at ${target.low}-${target.high}%`;
    case "ramp":
      return `from ${target.from}% to ${target.to}%`;
    case "all-out":
      return "all out";
  }
}

function rideText({ date, name, minutes, steps }: PlanSession): string {
  const day = date === null ? "any day" : `${weekdayName(weekdayOf(date))} ${date}`;
  const parts = steps?.map((step) => `${step.minutes} min ${numbersOf(step)}`) ?? ["no steps"];
  return `${day}: ${name}, ${minutes} min (${parts.join(", ")})`;
}

function weekText(plan: ScorecardPlan | null, number: number): string[] {
  if (plan === null) return ["no plan"];
  const week = plan.weeks.find((each) => each.number === number);
  if (week === undefined) return ["no such week"];
  return [`${week.start} to ${week.end}`, ...week.sessions.map(rideText)];
}

function weekLines({ before, after }: PlanPair, number: number): string[] {
  const [was, is] = [before, after].map(({ plan }) => weekText(plan, number));
  const indented = (title: string, lines: readonly string[]) => [
    `  ${title}`,
    ...lines.map((line) => `    ${line}`),
  ];
  return was.join("\n") === is.join("\n")
    ? [`Week ${number} is the same.`]
    : [`Week ${number}`, ...indented("before", was), ...indented("after", is)];
}

function resultLines(rule: PairRule, pair: PlanPair): string[] {
  const outcome = rule.run(pair, PROVISIONAL_THRESHOLDS);
  return [
    `${rule.id}: ${outcome.result}`,
    ...(outcome.result === "fail"
      ? outcome.violations.map((violation) => `  ${pairViolationText(violation)}`)
      : []),
  ];
}

export function shownPair(line: string): string[] | null {
  const [current, listedAs] = line.split("\n");
  const [first = "", second = "", third = ""] = columnsOf(current);
  const found =
    sweptPair(first, second, third) ??
    editedPair(first, second) ??
    measuredPair(first, third, athleteToShow(current, listedAs));
  if (found === null) return null;
  const { edited, pair, rules } = found;
  const weeks = Math.max(
    1,
    ...[pair.before, pair.after].map(({ plan }) => plan?.weeks.length ?? 0),
  );
  return [
    `${pair.athlete}, ${pair.change.input}: ${edited.from} to ${edited.to}`,
    `Input before: ${JSON.stringify(edited.before)}`,
    `Input after: ${JSON.stringify(edited.after)}`,
    ...rules.flatMap((rule) => resultLines(rule, pair)),
    ...Array.from({ length: weeks }, (_, index) => weekLines(pair, index + 1)).flat(),
  ];
}
