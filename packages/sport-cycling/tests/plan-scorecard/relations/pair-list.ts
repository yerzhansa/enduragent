import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { measuredText } from "../../../src/plan-scorecard/outcome.js";
import { sampleAthletes } from "../athletes/random-athletes.js";
import { FINDING_EXAMPLES } from "./finding-examples.js";
import { INPUT_TABLE } from "./input-table.js";
import {
  editsIn,
  outcomesOf,
  remembering,
  todaysPlanner,
  violationsIn,
  type PairOutcome,
} from "./pair-run.js";
import { findingFor } from "./relation-findings.js";

export const PAIR_LIST_COMMAND =
  "pnpm --filter @enduragent/sport-cycling run plan-scorecard:pair-list";
export const NO_FINDING = "NO FINDING";

const MERGE_SEED = 20261228;
const MERGE_ATHLETES = 120;
const FILE = fileURLToPath(new URL("pair-failures.txt", import.meta.url));

export function mergePairs(): PairOutcome[] {
  const edits = editsIn(INPUT_TABLE);
  const athletes = sampleAthletes(MERGE_SEED, MERGE_ATHLETES);
  const planner = remembering(todaysPlanner);
  return [
    ...edits.flatMap((each) =>
      outcomesOf(each, athletes, planner, (index) => `random ${index + 1}`),
    ),
    ...Object.entries(FINDING_EXAMPLES).flatMap(([id, { input, edit, athlete }]) =>
      edits
        .filter((each) => each.input === input && each.edit.name === edit)
        .flatMap((each) => outcomesOf(each, [athlete], planner, () => `example ${id}`)),
    ),
  ];
}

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
          `${outcome.input}: ${outcome.edit}`,
          where.join(", "),
          measuredText(violation),
          findingFor(violation, outcome)?.id ?? NO_FINDING,
        ].join(" | ");
      }),
    );
}

export function listedPairFailures(): string[] {
  return readFileSync(FILE, "utf8").trimEnd().split("\n");
}

export function writePairList(lines: readonly string[]): void {
  writeFileSync(FILE, `${lines.join("\n")}\n`);
}
