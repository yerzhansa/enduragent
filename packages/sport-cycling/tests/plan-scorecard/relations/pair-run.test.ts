import { beforeAll, describe, expect, it } from "vitest";
import type { PairRuleKind } from "../../../src/plan-scorecard/relations/pair-rule.js";
import {
  pairViolationText,
  type PairResult,
} from "../../../src/plan-scorecard/relations/relation-result.js";
import { sampleAthletes } from "../athletes/random-athletes.js";
import { FINDING_EXAMPLES } from "./finding-examples.js";
import { IGNORED_INPUTS, isIgnoredFor } from "./ignored-inputs.js";
import type { Input } from "./input-edits.js";
import { INPUT_TABLE } from "./input-table.js";
import {
  editsIn,
  outcomesOf,
  remembering,
  todaysPlanner,
  violationsIn,
  type PairOutcome,
} from "./pair-run.js";
import { findingFor, RELATION_FINDINGS } from "./relation-findings.js";

const MERGE_SEED = 20261228;
const MERGE_ATHLETES = 120;
const TIME_LIMIT_MS = 30_000;
const ENOUGH_ATHLETES_TO_TELL = 10;

const EDITS = editsIn(INPUT_TABLE);
const planner = remembering(todaysPlanner);

let athletes: readonly Input[] = [];
let outcomes: readonly PairOutcome[] = [];

beforeAll(() => {
  athletes = sampleAthletes(MERGE_SEED, MERGE_ATHLETES);
  outcomes = EDITS.flatMap((each) => outcomesOf(each, athletes, planner));
}, TIME_LIMIT_MS);

const editNamed = (input: string, name: string) => {
  const found = EDITS.find((each) => each.input === input && each.edit.name === name);
  if (found === undefined) throw new Error(`The table has no edit "${name}" of ${input}.`);
  return found;
};

const findingsIn = (outcome: PairOutcome) =>
  violationsIn(outcome).map((violation) => ({
    id: findingFor(violation, outcome)?.id ?? null,
    text: pairViolationText(violation),
  }));

const RIDING = ["regular", "occasional", "starting-again"] as const;
const mustChange = EDITS.filter(({ edit }) =>
  edit.rules.some(({ kind }) => kind === "must-change"),
);

const outcomesFor = (input: string, edit: string, kind: PairRuleKind) =>
  outcomes.filter((each) => each.input === input && each.edit === edit && each.rule.kind === kind);

const athletesWhere = (result: PairResult["result"], among: readonly PairOutcome[]) =>
  among.filter(({ outcome }) => outcome.result === result).map(({ pair }) => pair.athlete);

describe("today's planner when one answer changes", () => {
  it("breaks no blocking pair rule beyond the known findings", () => {
    const unexplained = outcomes
      .filter(({ rule }) => rule.blocks)
      .flatMap(findingsIn)
      .filter(({ id }) => id === null);
    expect(unexplained).toEqual([]);
  });

  it.each(RELATION_FINDINGS.map((finding) => [finding.id, finding] as const))(
    "%s touches no more pairs than when it was found",
    (id, { atMostPairs }) => {
      const touched = outcomes.filter((outcome) =>
        findingsIn(outcome).some((each) => each.id === id),
      );
      expect(touched.length).toBeLessThanOrEqual(atMostPairs);
    },
  );

  it.each(RELATION_FINDINGS.map((finding) => [finding.id, finding] as const))(
    "%s is still true",
    (id) => {
      const { input, edit, athlete } = FINDING_EXAMPLES[id];
      const found = outcomesOf(editNamed(input, edit), [athlete], todaysPlanner)
        .filter(({ rule }) => rule.blocks)
        .flatMap(findingsIn);
      expect([...new Set(found.map((each) => each.id))]).toContain(id);
      expect(found.filter((each) => each.id === null)).toEqual([]);
    },
  );
});

describe("the inputs that change nothing today", () => {
  it.each(IGNORED_INPUTS.map((ignored) => [`${ignored.input}: ${ignored.edit}`, ignored] as const))(
    "%s still changes nothing, or almost nothing",
    (_name, ignored) => {
      const isRight = ignored.effect === "right";
      const among = outcomesFor(
        ignored.input,
        ignored.edit,
        isRight ? "must-not-change" : "must-change",
      ).filter(({ edited }) => isIgnoredFor(ignored, edited.after));
      expect(athletesWhere(isRight ? "fail" : "pass", among)).toEqual([]);
      expect(athletesWhere(isRight ? "pass" : "fail", among).length).toBeGreaterThanOrEqual(50);
    },
  );

  it.each(mustChange.map((each) => [`${each.input}: ${each.edit.name}`, each] as const))(
    "%s changes the plan of some athletes, or is on the list",
    (_name, { input, edit }) => {
      const among = outcomesFor(input, edit.name, "must-change").filter(
        ({ edited }) =>
          !IGNORED_INPUTS.some(
            (one) =>
              one.input === input && one.edit === edit.name && isIgnoredFor(one, edited.after),
          ),
      );
      const silent = RIDING.filter((riding) => {
        const group = among.filter(({ edited }) => edited.after.week.baseline === riding);
        return (
          athletesWhere("fail", group).length >= ENOUGH_ATHLETES_TO_TELL &&
          athletesWhere("pass", group).length === 0
        );
      });
      expect(silent).toEqual([]);
      expect(among.length === 0 || athletesWhere("pass", among).length > 0).toBe(true);
    },
  );
});
