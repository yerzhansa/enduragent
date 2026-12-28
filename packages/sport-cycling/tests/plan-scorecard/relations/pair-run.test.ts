import { beforeAll, describe, expect, it } from "vitest";
import type { PairRuleKind } from "../../../src/plan-scorecard/relations/pair-rule.js";
import type { PairResult } from "../../../src/plan-scorecard/relations/relation-result.js";
import { differences } from "../athletes/merge-list.js";
import { NAMED_ATHLETES } from "../athletes/named-athletes.js";
import { SOUND_PLAN } from "../plans/sound-plan.js";
import { IGNORED_INPUTS, isIgnoredFor } from "./ignored-inputs.js";
import { INPUT_TABLE } from "./input-table.js";
import {
  listedPairFailures,
  mergePairs,
  NO_FINDING,
  PAIR_LIST_COMMAND,
  pairLines,
} from "./pair-list.js";
import { editsIn, outcomesOf, todaysPlanner, type PairOutcome, type Planner } from "./pair-run.js";
import { RELATION_FINDINGS } from "./relation-findings.js";

const TIME_LIMIT_MS = 30_000;
const ENOUGH_ATHLETES_TO_TELL = 10;

const EDITS = editsIn(INPUT_TABLE);

let outcomes: readonly PairOutcome[] = [];

beforeAll(() => {
  outcomes = mergePairs();
}, TIME_LIMIT_MS);

const RIDING = ["regular", "occasional", "starting-again"] as const;
const mustChange = EDITS.filter(({ edit }) =>
  edit.rules.some(({ kind }) => kind === "must-change"),
);

const outcomesFor = (input: string, edit: string, kind: PairRuleKind) =>
  outcomes.filter((each) => each.input === input && each.edit === edit && each.rule.kind === kind);

const athletesWhere = (result: PairResult["result"], among: readonly PairOutcome[]) =>
  among.filter(({ outcome }) => outcome.result === result).map(({ pair }) => pair.athlete);

describe("today's planner when one answer changes", () => {
  it("breaks exactly the blocking pair rules on the list, by the same numbers", () => {
    const changes = differences(pairLines(outcomes), listedPairFailures());
    const help = `If each change is meant, run ${PAIR_LIST_COMMAND} and explain it in the pull request`;
    expect(changes, help).toEqual([]);
  });

  it("names a finding for each failure", () => {
    expect(listedPairFailures().filter((each) => each.endsWith(NO_FINDING))).toEqual([]);
  });

  it.each(RELATION_FINDINGS.map(({ id }) => id))("%s is still true", (id) => {
    const found = pairLines(outcomes).filter((line) => line.startsWith(`example ${id} `));
    expect(found.some((line) => line.endsWith(` ${id}`))).toBe(true);
  });

  it("shows a failure that no finding explains", () => {
    const wattsMatter: Planner = (input) =>
      (input.ftp ?? 0) > 250 ? SOUND_PLAN : todaysPlanner(input);
    const inputs = NAMED_ATHLETES.map(({ input }) => ({ ...input, ftp: 250 }));
    const lines = EDITS.filter(({ input }) => input === "ftp").flatMap((each) =>
      pairLines(outcomesOf(each, inputs, wattsMatter)),
    );
    expect(lines.length).toBeGreaterThanOrEqual(inputs.length);
    expect(lines.every((line) => line.endsWith(NO_FINDING))).toBe(true);
  });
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
