import { writeSync } from "node:fs";
import { beforeAll, describe, expect, it } from "vitest";
import { notMeasurable } from "../../../src/plan-scorecard/outcome.js";
import { QUALITY_CHECKS } from "../../../src/plan-scorecard/quality/index.js";
import { NAMED_ATHLETES } from "../athletes/named-athletes.js";
import type { InputPopulation } from "../population/athlete-pairs.js";
import type { Input } from "../relations/input-edits.js";
import { remembering, todaysPlanner, type Planner } from "../relations/pair-run.js";
import {
  BASELINE_COMMAND,
  reportOf,
  rewrittenBaseline,
  rowsIn,
  storedTexts,
  textsOf,
} from "./baseline-file.js";
import { compare } from "./compare.js";
import {
  HARD_RIDES_NOBODY_CAN_RIDE,
  hasAnEventAndFixedDays,
  PERCENT_NOBODY_CAN_HOLD,
  withHardRidesNobodyCanRide,
  withThemOnlyInTheLastWeek,
} from "./planted-faults.js";
import {
  planRows,
  populationRows,
  signsFor,
  type Athlete,
  type AthleteSigns,
  type BaselineRow,
} from "./results.js";
import {
  ALL_PAIRS,
  comparedPeople,
  EACH_PAIR,
  mergeAthletes,
  MERGE_SET,
  NAMED,
  namesIn,
} from "./sets.js";

const TIME_LIMIT_MS = 60_000;
const STANDARD_ERROR = 2;

const stored = storedTexts();
const baseline = rowsIn(stored.results);
let people: InputPopulation;
let athletes: readonly Athlete[] = [];
let today: readonly AthleteSigns[] = [];
let todaysRows: readonly BaselineRow[] = [];

beforeAll(() => {
  people = comparedPeople();
  athletes = mergeAthletes();
  today = athletes.map((athlete) => signsFor(athlete, todaysPlanner(athlete.input)));
  todaysRows = allRows(todaysPlanner, () => false);
}, TIME_LIMIT_MS);

const realNames = (set: string, rule: string) =>
  set === MERGE_SET ? athletes.map(({ name }) => name) : namesIn(set, rule, people);
const rowsAbout = (rows: readonly BaselineRow[], about: string) =>
  rows.filter(({ set }) => set === about);

const mergeRows = (planner: Planner, hits: (input: Input) => boolean) =>
  planRows(
    MERGE_SET,
    athletes.map((athlete, index) =>
      hits(athlete.input) ? signsFor(athlete, planner(athlete.input)) : today[index],
    ),
  );

const allRows = (planner: Planner, hits: (input: Input) => boolean) => [
  ...mergeRows(planner, hits),
  ...planRows(
    NAMED,
    NAMED_ATHLETES.map((athlete) => signsFor(athlete, planner(athlete.input))),
  ),
  ...populationRows(people, planner, { eachPair: EACH_PAIR, allPairs: ALL_PAIRS }),
];

describe("today's planner against the baseline", () => {
  it("has no number that is worse", () => {
    const { worse, other } = compare(todaysRows, baseline, realNames);
    const changes = reportOf({ worse: [], other });
    if (worse.length === 0 && other.length > 0) changes.push(`Run ${BASELINE_COMMAND}`);
    if (changes.length > 0) writeSync(STANDARD_ERROR, `${changes.join("\n")}\n`);
    expect(
      worse,
      `Fix the planner. If each change is meant, run ${BASELINE_COMMAND} and explain it in the pull request`,
    ).toEqual([]);
  });

  it("has the numbers and the definitions that belong to the stored results", () => {
    expect(textsOf(baseline), `Run ${BASELINE_COMMAND}`).toEqual(stored);
  });

  it("fails the rules on copied weeks and on kinds of hard sessions", () => {
    for (const rule of ["weeks-not-copied", "hard-session-types"]) {
      const row = rowsAbout(baseline, MERGE_SET).find((each) => each.rule === rule);
      expect(
        row !== undefined && "signs" in row && row.signs.includes("f"),
        `Today's planner fails ${rule} for nobody any more. Take it off this list.`,
      ).toBe(true);
    }
  });
});

describe("a planner that gets worse", () => {
  it.each(HARD_RIDES_NOBODY_CAN_RIDE)(
    "is seen when it plans hard rides that nobody can ride $name",
    ({ hits }) => {
      const rows = mergeRows(withHardRidesNobodyCanRide, hits);
      const { worse } = compare(rows, rowsAbout(todaysRows, MERGE_SET), realNames);
      expect(
        worse,
        "load-ramp no longer sees these rides. Say so in headingsFor in baseline-file.ts.",
      ).toContainEqual(
        expect.stringMatching(
          /^load-ramp, merge set: fails \d+ -> \d+ of \d+\. \d+ changed that way, for example random \d+ \(passes -> fails\), random \d+ .+, random \d+ [^,]+$/u,
        ),
      );
    },
    TIME_LIMIT_MS,
  );

  it(
    "is not seen when it plans them only in the last week before an event, as the file says",
    () => {
      const planner = remembering(withThemOnlyInTheLastWeek);
      const planned = athletes.filter(({ input }) => hasAnEventAndFixedDays(input));
      const efforts = planned.flatMap(({ input }) => {
        const { sessions } = planner(input)?.weeks.at(-1) ?? { sessions: [] };
        const steps = sessions.flatMap((session) => session.steps ?? []);
        return steps.flatMap(({ target, minutes }) =>
          target.kind === "steady" && target.percent === PERCENT_NOBODY_CAN_HOLD ? minutes : [],
        );
      });
      const help = "This fault says too little now. Plant a clearer one in planted-faults.ts.";
      expect(efforts.length, help).toBeGreaterThan(200);
      expect(Math.max(...efforts), help).toBeGreaterThanOrEqual(5);
      expect(
        compare(allRows(planner, hasAnEventAndFixedDays), todaysRows, realNames).worse,
        "The baseline sees these rides now. Say so in headingsFor in baseline-file.ts.",
      ).toEqual([]);
    },
    TIME_LIMIT_MS,
  );

  it("is seen when a rule stops measuring", () => {
    const checks = QUALITY_CHECKS.map((check) =>
      check.id === "load-ramp" ? { ...check, run: () => notMeasurable("a planted gap") } : check,
    );
    const signs = NAMED_ATHLETES.map((athlete) =>
      signsFor(athlete, todaysPlanner(athlete.input), checks),
    );
    const { worse } = compare(planRows(NAMED, signs), rowsAbout(todaysRows, NAMED), realNames);
    expect(worse).toHaveLength(1);
    expect(worse[0]).toMatch(/^load-ramp, named athletes: not measurable \d+ -> 6 of 6\. /u);
  });
});

describe("a lost plan", () => {
  it("is stored as no plan, for an athlete and for a pair", () => {
    expect(signsFor(NAMED_ATHLETES[0], null).get("load-ramp")).toBe("n");
    const [first] = people.veryDifferent;
    const lost = (input: Input) => (input === first.one.input ? null : todaysPlanner(input));
    const rows = populationRows(
      { ...people, veryDifferent: [first], sameHours: people.sameHours.slice(0, 1) },
      lost,
      { eachPair: EACH_PAIR, allPairs: ALL_PAIRS },
    );
    expect(rowsAbout(rows, EACH_PAIR).map((row) => "signs" in row && row.signs)).toEqual([
      "n",
      "n",
    ]);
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

describe("the comparison", () => {
  it.each([
    ["fails", "f"],
    ["not measurable", "m"],
    ["not applicable", "a"],
    ["no plan", "n"],
  ])("finds one more athlete worse: %s", (word, sign) => {
    expect(compared(result(`ppp${sign}p`), result("ppppp"))).toEqual({
      worse: [
        `a-rule, a set: ${word} 0 -> 1 of 5. 1 changed that way, for example Dee (passes -> ${word})`,
      ],
      other: [],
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
      worse: [],
      other: [
        "a-rule, a set: passes 3 -> 4 of 5. 1 changed that way, for example Ann (fails -> passes)",
      ],
    });
  });

  it("lists each worse result of a rule, and its better ones beside them", () => {
    expect(compared(result("pfmfp"), result("fpppp"))).toEqual({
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
    expect(compared(result("pfman"), result("pfman"))).toEqual({ worse: [], other: [] });
    expect(compared(weeks("1-0", "2-3"), weeks("1-0", "2-3"))).toEqual({ worse: [], other: [] });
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
      "copies, a set: 3 of 9 weeks (33.3%) -> 0 of 0 weeks (none). Other weeks are compared now",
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

  it("finds a missing rule, a new rule and another number of athletes", () => {
    expect(compared(null, result("ppppp")).worse).toHaveLength(1);
    expect(compared(result("ppppp"), null).worse).toHaveLength(1);
    expect(compared(result("pppp"), result("ppppp")).worse).toEqual([
      "a-rule, a set: 5 -> 4 athletes, so nothing can be compared. Rewrite the baseline for the new athletes first, with the planner unchanged",
    ]);
    expect(compared(weeks("1", "2"), { ...result("p"), rule: "copies" }).worse).toHaveLength(1);
  });
});

describe("the command that rewrites the baseline", () => {
  const rewrite = (rows: readonly BaselineRow[], before = stored) => {
    const written: string[] = [];
    const report = rewrittenBaseline(rows, before, realNames, ({ numbers, results }) => {
      written.push(numbers, results);
    });
    return { report, written };
  };

  it("writes nothing when nothing changed", () => {
    expect(rewrite(baseline)).toEqual({ report: ["The baseline is up to date."], written: [] });
  });

  it("writes both files and prints what is worse and what is not", () => {
    const named = (rule: string, signs: string): BaselineRow => ({ rule, set: NAMED, signs });
    const before = [named("weeks-not-copied", "ffp"), named("days-not-alike", "ppp")];
    const changed = [named("weeks-not-copied", "pfp"), named("days-not-alike", "fpp")];
    const { report, written } = rewrite(changed, textsOf(before));
    const { numbers, results } = textsOf(changed);
    expect(written).toEqual([numbers, results]);
    expect(report).toHaveLength(3);
    expect(report[0]).toMatch(/^WORSE days-not-alike, named athletes: fails 0 -> 1 of 3\. /u);
    expect(report[1]).toMatch(
      /^CHANGED, NOT WORSE weeks-not-copied, named athletes: passes 1 -> 2 of 3\. /u,
    );
    expect(report[2]).toContain("Explain every line above in the pull request");
  });

  it("says so when only the words changed", () => {
    const { report, written } = rewrite(baseline, { ...stored, numbers: "# other words\n" });
    expect(report[0]).toBe("Only the words changed, no result.");
    expect(written).toEqual([stored.numbers, stored.results]);
  });
});
