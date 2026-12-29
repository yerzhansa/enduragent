import { measuredText } from "../../../src/plan-scorecard/outcome.js";
import { sampleAthletes } from "../athletes/random-athletes.js";
import { FINDING_EXAMPLES } from "./finding-examples.js";
import type { Input } from "./input-edits.js";
import { INPUT_TABLE } from "./input-table.js";
import type { ListFile, ListWithNames } from "./list-file.js";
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

export const HOW_TO_READ_A_MEASURED_CHANGE = `This list only measures and blocks no release of the planner. A changed line only has to be seen and explained. ${HOW_TO_READ_A_CHANGE}`;

export const PAIR_FAILURES: ListWithNames = {
  name: "pair-failures.txt",
  headings: [
    "What today's planner breaks of the pair rules that block a release, for 120 random athletes and one example of each finding. A new line needs a better planner or a finding.",
    "Athlete | input and edit | rule and place | what was measured | finding",
  ],
  inputColumn: 1,
  nameless: "NO FINDING",
  howToName:
    "Fix the planner, or add a cause to relation-findings.ts and an athlete who shows it to finding-examples.ts.",
};

export const MEASURED_PAIRS: ListFile = {
  name: "measured-pairs.txt",
  headings: [
    "Results of the pair rules that only measure, for 120 random athletes (seed 20261228). A line here blocks no release of the planner.",
    "No plan can pass 10 of the failures. All are of random 54, whose group ride takes all weekly hours: 8 of training-changes, 1 of climbing-has-longer-efforts and 1 of flexible-rides-have-no-day. Random 29, 37, 59, 63 and 67 can pass climbing-has-longer-efforts only with a hard effort under 8 minutes.",
    "For other random athletes, searches looked for a plan that passes and breaks no promise that today's plan keeps. They did not find one for every failure:",
    "- More hours, a longer longest ride, more ride days and more hard sessions (12,000 athletes: 6,000 of seed 1661, 3,000 of seed 5150 and 3,000 of seed 919): no plan for 2 failures, both of more-hard-sessions-are-used. The plan before the change already had more hard sessions than the promises allow. 7 more failures of that rule pass only with a shorter event ride than today's, which no promise forbids.",
    "- more-ride-days-give-more-riding can ask too much when the new day makes the plan start earlier, in weeks that cannot hold what it asks for: no plan for 2 failures (6,000 athletes, seed 77).",
    "- training-changes, climbing-has-longer-efforts, flexible-rides-have-no-day, longer-group-ride-is-kept and hard-group-ride-is-hard (1,500 athletes, seed 5150): no plan for some failures, mostly when group rides fill the weekly hours.",
    "- longer-plan-has-more-weeks (18,000 athletes, seeds 3101, 3102 and 3103): no plan for 13 failures, all with an event at most 5 days away.",
    "Input and edit | rule | week and usual riding after the edit | results | random athletes that fail",
  ],
  inputColumn: 0,
};

const MERGE_SEED = 20261228;
const MERGE_ATHLETES = 120;
const RESULTS = ["fail", "pass", "not-applicable", "not-measurable"] as const;
export const RANDOM = "random ";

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

export const groupText = ({ week }: Input) => `${week.mode}, ${week.baseline}`;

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
    const group = [editText(each), each.rule.id, groupText(each.edited.after)].join(" | ");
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
