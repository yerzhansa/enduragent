import { beforeAll, describe, expect, it } from "vitest";
import type { PairRuleKind } from "../../../src/plan-scorecard/relations/pair-rule.js";
import type { PairResult } from "../../../src/plan-scorecard/relations/relation-result.js";
import { NAMED_ATHLETES } from "../athletes/named-athletes.js";
import { HANG_LIMIT_MS } from "../hang-limit.js";
import { SOUND_PLAN } from "../plans/sound-plan.js";
import { IGNORED_INPUTS, isIgnoredFor } from "./ignored-inputs.js";
import { INPUT_TABLE } from "./input-table.js";
import { listedIn, readableChanges } from "./list-file.js";
import {
  HOW_TO_READ_A_CHANGE,
  HOW_TO_READ_A_MEASURED_CHANGE,
  MEASURED_PAIRS,
  measuredLines,
  mergePairs,
  PAIR_FAILURES,
  PAIR_LIST_COMMAND,
  pairLines,
} from "./pair-list.js";
import { editsIn, outcomesOf, todaysPlanner, type PairOutcome, type Planner } from "./pair-run.js";
import { RELATION_FINDINGS } from "./relation-findings.js";

const EDITS = editsIn(INPUT_TABLE);

let outcomes: readonly PairOutcome[] = [];

beforeAll(() => {
  outcomes = mergePairs();
}, HANG_LIMIT_MS);

const outcomesFor = (input: string, edit: string, kind: PairRuleKind) =>
  outcomes.filter((each) => each.input === input && each.edit === edit && each.rule.kind === kind);

const athletesWhere = (result: PairResult["result"], among: readonly PairOutcome[]) =>
  among.filter(({ outcome }) => outcome.result === result).map(({ pair }) => pair.athlete);

describe("today's planner when one answer changes", () => {
  it("breaks exactly the blocking pair rules on the list, by the same numbers", () => {
    const changes = readableChanges({
      file: PAIR_FAILURES,
      today: pairLines(outcomes),
      listed: listedIn(PAIR_FAILURES),
    });
    expect(changes, HOW_TO_READ_A_CHANGE).toEqual([]);
  });

  it("gives the same results as listed for the pair rules that only measure", () => {
    const changes = readableChanges({
      file: MEASURED_PAIRS,
      today: measuredLines(outcomes),
      listed: listedIn(MEASURED_PAIRS),
    });
    expect(changes, HOW_TO_READ_A_MEASURED_CHANGE).toEqual([]);
  });

  it("names a finding for each failure", () => {
    const nameless = listedIn(PAIR_FAILURES).filter((line) =>
      line.endsWith(PAIR_FAILURES.nameless),
    );
    expect(nameless, PAIR_FAILURES.howToName).toEqual([]);
  });

  it.each(RELATION_FINDINGS.map(({ id }) => id))("%s is still true", (id) => {
    const found = pairLines(outcomes).filter((line) => line.startsWith(`example ${id} `));
    const help = `The planner no longer shows ${id}. If it got better, remove this finding from relation-findings.ts and its example from finding-examples.ts, and run ${PAIR_LIST_COMMAND}.`;
    expect(found.filter((line) => line.endsWith(` ${id}`)).length, help).toBeGreaterThan(0);
  });

  it("shows a failure that no finding explains", () => {
    const wattsMatter: Planner = (input) =>
      (input.ftp ?? 0) > 250 ? SOUND_PLAN : todaysPlanner(input);
    const inputs = NAMED_ATHLETES.map(({ input }) => ({ ...input, ftp: 250 }));
    const lines = EDITS.filter(({ input }) => input === "ftp").flatMap((each) =>
      pairLines(outcomesOf(each, inputs, wattsMatter)),
    );
    expect(lines.length).toBeGreaterThanOrEqual(inputs.length);
    expect(lines.every((line) => line.endsWith(PAIR_FAILURES.nameless))).toBe(true);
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
      const help = isRight
        ? "This input must not change the plan. Fix the planner."
        : "The planner now follows this input for some athletes. If it got better, remove the entry from ignored-inputs.ts.";
      expect(athletesWhere(isRight ? "fail" : "pass", among), help).toEqual([]);
      expect(athletesWhere(isRight ? "pass" : "fail", among).length).toBeGreaterThanOrEqual(50);
    },
  );
});
