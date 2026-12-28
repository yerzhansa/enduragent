import { measuredText } from "../../../src/plan-scorecard/outcome.js";
import { sampleAthletes } from "../athletes/random-athletes.js";
import { FINDING_EXAMPLES } from "./finding-examples.js";
import type { Input } from "./input-edits.js";
import { INPUT_TABLE } from "./input-table.js";
import type { ListFile } from "./list-file.js";
import {
  editsIn,
  outcomesOf,
  remembering,
  todaysPlanner,
  violationsIn,
  type PairOutcome,
} from "./pair-run.js";
import { findingFor } from "./relation-findings.js";

const PACKAGE_SCRIPT = "pnpm --filter @enduragent/sport-cycling run plan-scorecard";

export const PAIR_LIST_COMMAND = `${PACKAGE_SCRIPT}:pair-list`;
export const SHOW_PAIR_COMMAND = `${PACKAGE_SCRIPT}:show-pair`;

export const HOW_TO_READ_A_CHANGE = `To see both plans, run ${SHOW_PAIR_COMMAND} "<the line>". If the change is meant, run ${PAIR_LIST_COMMAND} and explain it in the pull request.`;

export const PAIR_FAILURES: ListFile = {
  name: "pair-failures.txt",
  headings: [],
  nameless: "NO FINDING",
  howToName:
    "Fix the planner, or add a cause to relation-findings.ts and an athlete who shows it to finding-examples.ts.",
};

export const MEASURED_PAIRS: ListFile = {
  name: "measured-pairs.txt",
  headings: [
    "Results of the pair rules that only measure, for 120 random athletes. A line here blocks no release of the planner.",
    "Input and edit | rule | week and usual riding after the edit | results | random athletes that fail",
  ],
  nameless: "NO NAME",
  howToName: "These lines need no name.",
};

const MERGE_SEED = 20261228;
const MERGE_ATHLETES = 120;
const RESULTS = ["fail", "pass", "not-applicable", "not-measurable"] as const;
const RANDOM = "random ";

const randomAthletes = () => sampleAthletes(MERGE_SEED, MERGE_ATHLETES);
const randomName = (index: number) => `${RANDOM}${index + 1}`;
const exampleName = (id: string) => `example ${id}`;

export function mergePairs(): PairOutcome[] {
  const edits = editsIn(INPUT_TABLE);
  const athletes = randomAthletes();
  const planner = remembering(todaysPlanner);
  return [
    ...edits.flatMap((each) => outcomesOf(each, athletes, planner, randomName)),
    ...Object.entries(FINDING_EXAMPLES).flatMap(([id, { input, edit, athlete }]) =>
      edits
        .filter((each) => each.input === input && each.edit.name === edit)
        .flatMap((each) => outcomesOf(each, [athlete], planner, () => exampleName(id))),
    ),
  ];
}

export function mergeAthletes(): ReadonlyMap<string, Input> {
  return new Map([
    ...randomAthletes().map((input, index) => [randomName(index), input] as const),
    ...Object.entries(FINDING_EXAMPLES).map(
      ([id, { athlete }]) => [exampleName(id), athlete] as const,
    ),
  ]);
}

export const editText = ({ input, edit }: Pick<PairOutcome, "input" | "edit">) =>
  `${input}: ${edit}`;

export function pairLines(outcomes: readonly PairOutcome[]): string[] {
  return outcomes
    .filter(({ rule }) => rule.blocks)
    .flatMap((outcome) =>
      violationsIn(outcome).map((violation) => {
        const { athlete, place } = violation;
        const { week, session } = place;
        const where = [
          outcome.rule.id,
          week === null ? "whole plan" : `week ${week}`,
          ...(session === undefined ? [] : [session.id]),
        ];
        return [
          athlete,
          editText(outcome),
          where.join(", "),
          measuredText(violation),
          findingFor(violation, outcome)?.id ?? PAIR_FAILURES.nameless,
        ].join(" | ");
      }),
    );
}

export function measuredLines(outcomes: readonly PairOutcome[]): string[] {
  const groups = new Map<string, PairOutcome[]>();
  for (const each of outcomes) {
    if (each.rule.blocks || !each.pair.athlete.startsWith(RANDOM)) continue;
    const { mode, baseline } = each.edited.after.week;
    const group = [editText(each), each.rule.id, `${mode}, ${baseline}`].join(" | ");
    groups.set(group, [...(groups.get(group) ?? []), each]);
  }
  return [...groups].map(([group, among]) => {
    const athletesWith = (result: (typeof RESULTS)[number]) =>
      among.filter(({ outcome }) => outcome.result === result).map(({ pair }) => pair.athlete);
    const counts = RESULTS.map((result) => `${athletesWith(result).length} ${result}`);
    const failing = athletesWith("fail").map((name) => name.slice(RANDOM.length));
    return [group, counts.join(", "), failing.join(" ") || "none"].join(" | ");
  });
}
