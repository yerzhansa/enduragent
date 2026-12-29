import { writeSync } from "node:fs";
import { beforeAll, describe, expect, it } from "vitest";
import { notMeasurable } from "../../../src/plan-scorecard/outcome.js";
import type { ScorecardPlan } from "../../../src/plan-scorecard/plan.js";
import { QUALITY_CHECKS } from "../../../src/plan-scorecard/quality/index.js";
import type { PlanCheck } from "../../../src/plan-scorecard/result.js";
import { NAMED_ATHLETES } from "../athletes/named-athletes.js";
import { HANG_LIMIT_MS } from "../hang-limit.js";
import { PLAN_A } from "../plans/plan-a.js";
import { TWELVE_WEEK_EXAMPLE } from "../plans/twelve-week-example.js";
import type { Input } from "../relations/input-edits.js";
import { todaysPlanner } from "../relations/pair-run.js";
import {
  BASELINE_COMMAND,
  reportOf,
  rewrittenBaseline,
  rowsIn,
  storedTexts,
  textsOf,
} from "./baseline-file.js";
import { compare, type Comparison } from "./compare.js";
import {
  HIT_ATHLETES,
  PERCENT_NOBODY_CAN_HOLD,
  withHardRidesNobodyCanRide,
  withThemOnlyInTheLastWeek,
} from "./planted-faults.js";
import { planRows, populationRows, signsFor, type Athlete, type BaselineRow } from "./results.js";
import {
  ALL_PAIRS,
  comparedPeople,
  EACH_PAIR,
  mergeAthletes,
  MERGE_SET,
  NAMED,
  namesIn,
  rowsOf,
} from "./sets.js";

const STANDARD_ERROR = 2;

const stored = storedTexts();
const baseline = rowsIn(stored.results);

describe("today's planner against the baseline", () => {
  let found: Comparison;

  beforeAll(() => {
    const people = comparedPeople();
    found = compare(rowsOf(todaysPlanner), baseline, (set, rule) => namesIn(set, rule, people));
  }, HANG_LIMIT_MS);

  it("has the rules and the athletes of the stored results", () => {
    expect(
      found.notCompared,
      `These rows cannot be compared with the stored ones. Look at what changed in the rules, the athletes and the stored files. If it is meant, rewrite the baseline first: run ${BASELINE_COMMAND} with the planner unchanged`,
    ).toEqual([]);
  });

  it("has no number that is worse", () => {
    const { worse, other, notCompared } = found;
    const changes = reportOf({ worse: [], other, notCompared: [] });
    if (changes.length > 0 && worse.length + notCompared.length === 0)
      changes.push(`Run ${BASELINE_COMMAND}`);
    if (changes.length > 0) writeSync(STANDARD_ERROR, `${changes.join("\n")}\n`);
    expect(
      worse,
      `These results are worse than the stored ones. Look at what changed in the planner, the rules, the athletes and the stored files. If each change is meant, run ${BASELINE_COMMAND} and explain it in the pull request`,
    ).toEqual([]);
  });
});

describe("the stored baseline", () => {
  it("has the numbers and the definitions that belong to the stored results", () => {
    expect(
      textsOf(baseline),
      `The two files do not hold the texts that the code writes for the stored results. Look at what changed in the files, their headings and the texts of the rules. Then run ${BASELINE_COMMAND} and commit both files`,
    ).toEqual(stored);
  });

  it.each(["weeks-not-copied", "hard-session-types"])(
    "has athletes of the merge set who fail %s",
    (rule) => {
      const signs = baseline.flatMap((row) =>
        row.set === MERGE_SET && row.rule === rule && "signs" in row ? [...row.signs] : [],
      );
      expect(
        signs.includes("f"),
        `baseline-results.txt has no athlete of the merge set who fails ${rule}. Look at what changed in the planner and the rule. If it is meant, take the rule off this list.`,
      ).toBe(true);
    },
  );
});

const HIT = "the hit athletes";

const rowsWith = (
  athletes: readonly Athlete[],
  plan: ScorecardPlan,
  checks: readonly PlanCheck[] = QUALITY_CHECKS,
) =>
  planRows(
    HIT,
    athletes.map((athlete) => signsFor(athlete, plan, checks)),
  );

const worseFor = (
  athletes: readonly Athlete[],
  now: readonly BaselineRow[],
  before: readonly BaselineRow[],
) => compare(now, before, () => athletes.map(({ name }) => name)).worse;

describe("a fixed plan that gets worse", () => {
  const example = TWELVE_WEEK_EXAMPLE.plan;

  it.each(HIT_ATHLETES)(
    "is seen when it has hard rides that nobody can ride $name",
    ({ hits }) => {
      const athletes = mergeAthletes().filter(({ input }) => hits(input));
      expect(
        worseFor(
          athletes,
          rowsWith(athletes, withHardRidesNobodyCanRide(example)),
          rowsWith(athletes, example),
        ),
        `The comparison does not say that load-ramp fails for more of these athletes when some of the hard intervals of the 12-week example are at ${PERCENT_NOBODY_CAN_HOLD} percent of FTP. Look at what changed in load-ramp, the plan, the athletes and the comparison. If it is meant, correct headingsFor in baseline-file.ts and this test.`,
      ).toContainEqual(expect.stringContaining(`load-ramp, ${HIT}: fails `));
    },
    HANG_LIMIT_MS,
  );

  it("is not seen when it has them only in the last week before the event, as the file says", () => {
    const { plan, athlete } = PLAN_A;
    const planted = withThemOnlyInTheLastWeek(plan);
    const steps = planted.weeks.at(-1)?.sessions.flatMap((ride) => ride.steps ?? []) ?? [];
    expect(
      steps.flatMap(({ target, minutes }) =>
        target.kind === "steady" && target.percent === PERCENT_NOBODY_CAN_HOLD ? minutes : [],
      ),
      `The last week of Plan A should have two intervals of 5 minutes at ${PERCENT_NOBODY_CAN_HOLD} percent of FTP here. Look at what changed in Plan A and planted-faults.ts.`,
    ).toEqual([5, 5]);
    const itsAthletes = [{ ...NAMED_ATHLETES[0], name: "the athlete of Plan A", known: athlete }];
    expect(
      worseFor(itsAthletes, rowsWith(itsAthletes, planted), rowsWith(itsAthletes, plan)),
      `The comparison finds something worse when the last week of Plan A has its intervals at ${PERCENT_NOBODY_CAN_HOLD} percent of FTP. Look at what changed in the rules and the plan. If it is meant, correct headingsFor in baseline-file.ts and this test.`,
    ).toEqual([]);
  });

  it("is seen when a rule stops measuring", () => {
    const checks = QUALITY_CHECKS.map((check) =>
      check.id === "load-ramp" ? { ...check, run: () => notMeasurable("a planted gap") } : check,
    );
    const everybody = NAMED_ATHLETES.length;
    expect(
      worseFor(
        NAMED_ATHLETES,
        rowsWith(NAMED_ATHLETES, example, checks),
        rowsWith(NAMED_ATHLETES, example),
      ),
      "load-ramp should measure the 12-week example for every named athlete, and for nobody after the planted gap. Look at what changed in load-ramp, the plan, the named athletes and the comparison.",
    ).toEqual([
      expect.stringContaining(
        `load-ramp, ${HIT}: not measurable 0 -> ${everybody} of ${everybody}. `,
      ),
    ]);
  });
});

describe("a lost plan", () => {
  it("is stored as no plan, for an athlete and for a pair", () => {
    expect(signsFor(NAMED_ATHLETES[0], null).get("load-ramp")).toBe("n");
    const people = comparedPeople();
    const [first] = people.veryDifferent;
    const lost = (input: Input) => (input === first.one.input ? null : TWELVE_WEEK_EXAMPLE.plan);
    const rows = populationRows(
      { ...people, veryDifferent: [first], sameHours: people.sameHours.slice(0, 1) },
      lost,
      { eachPair: EACH_PAIR, allPairs: ALL_PAIRS },
    );
    expect(
      rows.flatMap((row) => (row.set === EACH_PAIR && "signs" in row ? row.signs : [])),
    ).toEqual(["n", "n"]);
  });
});

const NAMES = ["Ann", "Ben", "Cas", "Dee", "Eve"];
const result = (signs: string, rule = "a-rule"): BaselineRow => ({ rule, set: "a set", signs });
const weeks = (copies: string, compared: string): BaselineRow => ({
  rule: "copies",
  set: "a set",
  copies,
  compared,
});
const compared = (now: BaselineRow | null, was: BaselineRow | null) =>
  compare(now === null ? [] : [now], was === null ? [] : [was], () => NAMES);

const nothing: Comparison = { worse: [], other: [], notCompared: [] };

describe("the comparison", () => {
  it.each([
    ["fails", "f"],
    ["not measurable", "m"],
    ["not applicable", "a"],
    ["no plan", "n"],
  ])("finds one more athlete worse: %s", (word, sign) => {
    expect(compared(result(`ppp${sign}p`), result("ppppp"))).toEqual({
      ...nothing,
      worse: [
        `a-rule, a set: ${word} 0 -> 1 of 5. 1 changed that way, for example Dee (passes -> ${word})`,
      ],
    });
  });

  it("finds a rule worse that stops measuring its failures", () => {
    const { worse } = compared(result("mmppp"), result("ffppp"));
    expect(worse).toEqual([
      "a-rule, a set: not measurable 0 -> 2 of 5. 2 changed that way, for example Ann (fails -> not measurable), Ben (fails -> not measurable)",
    ]);
  });

  it("names three athletes at most", () => {
    const [line] = compared(result("fffff"), result("pfppp")).worse;
    expect(line).toContain("fails 1 -> 5 of 5. 4 changed that way, for example Ann ");
    expect(NAMES.filter((name) => line.includes(name))).toEqual(["Ann", "Cas", "Dee"]);
  });

  it("lets a better number pass and says what changed", () => {
    expect(compared(result("pfppp"), result("ffppp"))).toEqual({
      ...nothing,
      other: [
        "a-rule, a set: passes 3 -> 4 of 5. 1 changed that way, for example Ann (fails -> passes)",
      ],
    });
  });

  it("lists each worse result of a rule, and its better ones beside them", () => {
    expect(compared(result("pfmfp"), result("fpppp"))).toEqual({
      ...nothing,
      worse: [
        "a-rule, a set: fails 1 -> 2 of 5. 2 changed that way, for example Ben (passes -> fails), Dee (passes -> fails)",
        "a-rule, a set: not measurable 0 -> 1 of 5. 1 changed that way, for example Cas (passes -> not measurable)",
      ],
      other: [
        "a-rule, a set: passes 4 -> 2 of 5. 1 changed that way, for example Ann (fails -> passes)",
      ],
    });
  });

  it("lets the same number pass for other athletes, and names them", () => {
    const { worse, other } = compared(result("pfppp"), result("fpppp"));
    expect(worse).toEqual([]);
    expect(other.join("\n")).toContain("Ben (passes -> fails)");
    expect(other.join("\n")).toContain("Ann (fails -> passes)");
  });

  it("says nothing when nothing changed", () => {
    expect(compared(result("pfman"), result("pfman"))).toEqual(nothing);
    expect(compared(weeks("1-0", "2-3"), weeks("1-0", "2-3"))).toEqual(nothing);
  });

  it("finds a larger share of copied weeks worse, not only more copied weeks", () => {
    expect(compared(weeks("310", "432"), weeks("210", "432")).worse).toEqual([
      "copies, a set: 3 of 9 weeks (33.3%) -> 4 of 9 weeks (44.4%). 1 changed that way, for example Ann (2 weeks -> 3 weeks)",
    ]);
    expect(compared(weeks("210", "332"), weeks("210", "432")).worse).toHaveLength(1);
    expect(compared(weeks("310", "a32"), weeks("210", "432"))).toMatchObject({ worse: [] });
    expect(compared(weeks("110", "220"), weeks("100", "200"))).toMatchObject({ worse: [] });
    expect(compared(weeks("110", "432"), weeks("210", "432"))).toMatchObject({
      worse: [],
      other: [expect.stringContaining("Ann (2 weeks -> 1 weeks)")],
    });
  });

  it("finds it worse when no week is compared any more", () => {
    expect(compared(weeks("---", "---"), weeks("210", "432")).worse).toEqual([
      "copies, a set: 3 of 9 weeks (33.3%) -> 0 of 0 weeks (none). No week is compared now",
    ]);
  });

  it("says that other weeks are compared when no athlete changed that way", () => {
    expect(compared(weeks("210", "322"), weeks("210", "432")).worse).toEqual([
      "copies, a set: 3 of 9 weeks (33.3%) -> 3 of 7 weeks (42.9%). Other weeks are compared now",
    ]);
    expect(compared(weeks("310", "a32"), weeks("210", "432")).other).toEqual([
      "copies, a set: 3 of 9 weeks (33.3%) -> 4 of 15 weeks (26.7%). Other weeks are compared now",
    ]);
  });

  it("compares nothing for a missing rule, a new rule and another number of athletes", () => {
    expect(compared(null, result("ppppp"))).toEqual({
      ...nothing,
      notCompared: ["a-rule, a set: in the baseline, but no rule measures it now"],
    });
    expect(compared(result("ppppp"), null)).toEqual({
      ...nothing,
      notCompared: ["a-rule, a set: not in the baseline yet"],
    });
    expect(compared(result("pppp"), result("ppppp"))).toEqual({
      ...nothing,
      notCompared: [
        "a-rule, a set: 5 -> 4 athletes or pairs, so nothing can be compared. Rewrite the baseline for them first, with the planner unchanged",
      ],
    });
    expect(compared(weeks("1", "2"), { ...result("p"), rule: "copies" })).toEqual({
      ...nothing,
      notCompared: ["copies, a set: another kind of number"],
    });
  });
});

describe("the command that rewrites the baseline", () => {
  const named = (rule: string, signs: string): BaselineRow => ({ rule, set: NAMED, signs });
  const before = [named("weeks-not-copied", "ffp"), named("days-not-alike", "ppp")];
  const rewrite = (rows: readonly BaselineRow[], texts = textsOf(before)) => {
    const written: string[] = [];
    const report = rewrittenBaseline(
      rows,
      texts,
      () => NAMES,
      ({ numbers, results }) => {
        written.push(numbers, results);
      },
    );
    return { report, written };
  };

  it("writes nothing when nothing changed", () => {
    expect(rewrite(before)).toEqual({ report: ["The baseline is up to date."], written: [] });
  });

  it("writes both files and prints what is worse, what else changed and what is not compared", () => {
    const changed = [
      named("weeks-not-copied", "pfp"),
      named("days-not-alike", "fpp"),
      named("load-ramp", "ppp"),
    ];
    const { report, written } = rewrite(changed);
    const { numbers, results } = textsOf(changed);
    expect(written).toEqual([numbers, results]);
    expect(report).toEqual([
      "NOT COMPARED load-ramp, named athletes: not in the baseline yet",
      "WORSE days-not-alike, named athletes: fails 0 -> 1 of 3. 1 changed that way, for example Ann (passes -> fails)",
      "CHANGED weeks-not-copied, named athletes: passes 1 -> 2 of 3. 1 changed that way, for example Ann (fails -> passes)",
      "Wrote baseline.txt and baseline-results.txt. Explain every line above in the pull request.",
    ]);
  });

  it("says so when only the words changed", () => {
    const { numbers, results } = textsOf(before);
    const { report, written } = rewrite(before, { numbers: "# other words\n", results });
    expect(report[0]).toBe("Only the words changed, no result.");
    expect(written).toEqual([numbers, results]);
  });
});
