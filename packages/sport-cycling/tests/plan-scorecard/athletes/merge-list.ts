import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { CreationBuildInput } from "../../../src/creation-build-input.js";
import { measuredText, WHOLE_PLAN } from "../../../src/plan-scorecard/outcome.js";
import type { PlanPlace } from "../../../src/plan-scorecard/result.js";
import type { Failure, RunSummary } from "./athlete-run.js";
import { NO_PLAN_FINDINGS, PROMISE_FINDINGS } from "./promise-findings.js";
import { sampleAthletes } from "./random-athletes.js";
import { savedAthletes } from "./saved-athletes.js";

export const MERGE_LIST_COMMAND =
  "pnpm --filter @enduragent/sport-cycling run plan-scorecard:merge-list";

const MERGE_SEED = 20261228;
const MERGE_ATHLETES = 2000;
const FILE = fileURLToPath(new URL("merge-failures.txt", import.meta.url));
const COLUMN = " | ";
const COLUMNS_THAT_NAME_A_FAILURE = 3;

export type MergeSet = ReadonlyMap<CreationBuildInput, string>;

export function mergeSet(): MergeSet {
  return new Map([
    ...sampleAthletes(MERGE_SEED, MERGE_ATHLETES).map(
      (input, index) => [input, `random ${index + 1}`] as const,
    ),
    ...[...PROMISE_FINDINGS, ...NO_PLAN_FINDINGS].map(
      ({ id, example }) => [example, `example ${id}`] as const,
    ),
    ...savedAthletes().map(({ file, input }) => [input, `saved ${file}`] as const),
  ]);
}

function placeText({ week, session }: PlanPlace): string {
  if (week === null) return "whole plan";
  return session === undefined ? `week ${week}` : `week ${week}, ${session.id}`;
}

export function linesOf(failures: readonly Failure[], athletes: MergeSet): string[] {
  return failures.map(({ input, checkId, violation, finding }) =>
    [
      athletes.get(input),
      checkId,
      placeText(violation.place),
      measuredText(violation),
      finding ?? "NO FINDING",
    ].join(COLUMN),
  );
}

export function listOf({ failures, withoutPlan }: RunSummary, athletes: MergeSet): string[] {
  return [
    ...linesOf(failures, athletes),
    ...withoutPlan.map(({ input, reason }) =>
      [athletes.get(input), "no-plan", placeText(WHOLE_PLAN), reason].join(COLUMN),
    ),
  ];
}

function byName(lines: readonly string[]): ReadonlyMap<string, string> {
  const named = new Map<string, string>();
  for (const line of lines) {
    const name = line.split(COLUMN).slice(0, COLUMNS_THAT_NAME_A_FAILURE).join(COLUMN);
    let place = 1;
    while (named.has(`${name} ${place}`)) place += 1;
    named.set(`${name} ${place}`, line);
  }
  return named;
}

export function differences(today: readonly string[], listed: readonly string[]): string[] {
  const now = byName(today);
  const before = byName(listed);
  return [
    ...[...now].flatMap(([name, line]) => {
      const old = before.get(name);
      if (old === undefined) return [`NEW ${line}`];
      return old === line ? [] : [`CHANGED ${line}\n  listed as ${old}`];
    }),
    ...[...before].filter(([name]) => !now.has(name)).map(([, line]) => `GONE ${line}`),
  ];
}

export function listedFailures(): string[] {
  return readFileSync(FILE, "utf8").trimEnd().split("\n");
}

export function writeList(lines: readonly string[]): void {
  writeFileSync(FILE, `${lines.join("\n")}\n`);
}
