import { readFileSync } from "node:fs";
import { beforeAll, describe, expect, it } from "vitest";
import type { AthleteCard } from "../../../src/plan-scorecard/athlete.js";
import type { ScorecardPlan } from "../../../src/plan-scorecard/plan.js";
import { PAIR_RULES } from "../../../src/plan-scorecard/relations/index.js";
import type { PairRule, PlanPair } from "../../../src/plan-scorecard/relations/pair-rule.js";
import { PROVISIONAL_THRESHOLDS } from "../../../src/plan-scorecard/thresholds/index.js";
import { sampleAthletes } from "../athletes/random-athletes.js";
import { hardRide, SOUND_ATHLETE, SOUND_PLAN, withoutRides } from "../plans/sound-plan.js";
import { easyRide, TUESDAY, writtenPlan } from "../plans/written-plan.js";
import { BUILD_INPUT_FILE, builderInputsIn, type BuilderInputs } from "./builder-inputs.js";
import type { EditedPair } from "./input-edits.js";
import { INPUT_SWEEPS, NOT_SWEPT } from "./input-sweeps.js";
import { INPUT_TABLE, INPUTS_THE_BUILDER_LACKS, RELATIONS_LEFT_OUT } from "./input-table.js";
import { editsIn, pairOf, todaysPlanner } from "./pair-run.js";

const listed = INPUT_TABLE.map(({ input }) => input);

function gapsIn(inputs: BuilderInputs): string[] {
  return [
    ...[...inputs.keys()].filter((input) => !listed.includes(input)).map((each) => `new: ${each}`),
    ...listed.filter((input) => !inputs.has(input)).map((each) => `gone: ${each}`),
    ...INPUT_TABLE.filter(
      ({ input, choices = [] }) => (inputs.get(input) ?? []).join() !== choices.join(),
    ).map(({ input }) => `other choices: ${input}`),
  ];
}

const withFieldAdded = (field: string, after: string) => {
  const source = readFileSync(BUILD_INPUT_FILE, "utf8");
  expect(source).toContain(after);
  return builderInputsIn(source.replace(after, `${after}\n${field}`));
};

describe("the table of the builder's inputs", () => {
  it("lists every input and every choice of the builder, once", () => {
    expect(gapsIn(builderInputsIn())).toEqual([]);
    expect(new Set(listed).size).toBe(listed.length);
  });

  it.each([
    ["a new input", "readonly sleepHours: number;", "readonly today: string;", "new: sleepHours"],
    [
      "a new override",
      "readonly longestEffort?: number;",
      "readonly start?: string;",
      "new: overrides.longestEffort",
    ],
    [
      "a new choice",
      `readonly surface: "road" | "gravel";`,
      "readonly today: string;",
      "new: surface",
    ],
  ])("misses %s until it gets a row", (_name, field, after, gap) => {
    expect(gapsIn(withFieldAdded(field, after))).toContain(gap);
  });

  it("notices a new choice of an input that it already lists", () => {
    const source = readFileSync(BUILD_INPUT_FILE, "utf8");
    const inputs = builderInputsIn(source.replace("?: 1 | 2 | 3", "?: 1 | 2 | 3 | 4"));
    expect(gapsIn(inputs)).toEqual(["other choices: overrides.maxHardSessionsPerWeek"]);
  });

  it("sweeps every input across its range, or says why not", () => {
    expect([...Object.keys(INPUT_SWEEPS), ...Object.keys(NOT_SWEPT)].sort()).toEqual(
      [...listed].sort(),
    );
  });

  it("gives a reason for each relation that it leaves out", () => {
    const relations = RELATIONS_LEFT_OUT.map(({ relation }) => relation);
    expect(new Set(relations).size).toBe(relations.length);
    for (const { because } of RELATIONS_LEFT_OUT) expect(because).toMatch(/^[A-Z].+\.$/u);
    const reasons = RELATIONS_LEFT_OUT.map(({ because }) => because).join(" ");
    expect(reasons).not.toContain("nothing judges it");
    expect(reasons).not.toContain("does not ask how much the athlete rode before");
  });

  it("uses every rule for a builder input, for a missing input or in the sweeps", () => {
    const used = new Set([
      ...editsIn(INPUT_TABLE).flatMap(({ edit }) => edit.rules.map(({ id }) => id)),
      ...INPUTS_THE_BUILDER_LACKS.map(({ rule }) => rule.id),
      "small-step-small-change",
    ]);
    expect([...used].sort()).toEqual(PAIR_RULES.map(({ id }) => id).sort());
  });
});

const MERGE_SEED = 20261228;
const MERGE_ATHLETES = 60;
const TIME_LIMIT_MS = 10_000;
const [SHORT_WEEK] = writtenPlan("One short ride", [{ rides: [easyRide(TUESDAY, 5)] }]).weeks;

type WrongPlanner = (pair: PlanPair) => ScorecardPlan | null;

const ignoresTheInput: WrongPlanner = ({ before }) => before.plan;
const changesTooMuch: WrongPlanner = ({ after: { plan } }) =>
  plan === null
    ? null
    : {
        ...plan,
        weeks: plan.weeks.slice(0, 1).map((week) => ({ ...week, sessions: SHORT_WEEK.sessions })),
      };

const WRONG_PLANNER: Readonly<Record<PairRule["kind"], WrongPlanner>> = {
  "must-change": ignoresTheInput,
  extreme: ignoresTheInput,
  "must-not-change": changesTooMuch,
  "never-less": changesTooMuch,
  stability: changesTooMuch,
};

const EVERY_USE = editsIn(INPUT_TABLE).flatMap(({ input, edit }) =>
  edit.rules.map((rule) => [`${input}: ${edit.name}: ${rule.id}`, { input, edit, rule }] as const),
);

describe("every rule of the table can fail", () => {
  let athletes: ReturnType<typeof sampleAthletes> = [];

  beforeAll(() => {
    athletes = sampleAthletes(MERGE_SEED, MERGE_ATHLETES);
  }, TIME_LIMIT_MS);

  it.each(EVERY_USE)(
    "%s",
    (_name, { input, edit, rule }) => {
      const isCaught = (edited: EditedPair) => {
        const pair = pairOf(todaysPlanner, edited, input, "Athlete");
        const wrong = { ...pair, after: { ...pair.after, plan: WRONG_PLANNER[rule.kind](pair) } };
        return rule.run(wrong, PROVISIONAL_THRESHOLDS).result === "fail";
      };
      const caught = athletes.some((athlete) => {
        const edited = edit.edit(athlete);
        return edited !== null && isCaught(edited);
      });
      const help = `${rule.id} fails for none of ${MERGE_ATHLETES} athletes, even with a planner that is wrong on purpose, so it guards nothing here. If the planner got better or the edit no longer fits, change the edit or remove this rule from the row in input-table.ts. Otherwise the rule itself is broken.`;
      expect(caught, help).toBe(true);
    },
    TIME_LIMIT_MS,
  );
});

const HARDER_PLAN = writtenPlan("Harder plan", [
  { rides: [hardRide(2), hardRide(4), hardRide(6)] },
  ...Array.from({ length: 3 }, () => ({ rides: [hardRide(2), hardRide(4)] })),
]);

function answersCompared(
  rule: PairRule,
  answers: readonly [Partial<AthleteCard>, Partial<AthleteCard>],
  plans: readonly [ScorecardPlan, ScorecardPlan] = [SOUND_PLAN, SOUND_PLAN],
) {
  const [before, after] = answers.map((answer, index) => ({
    card: { ...SOUND_ATHLETE, ...answer },
    plan: plans[index],
  }));
  const change = { input: "an answer", from: "one", to: "another" };
  return rule.run({ athlete: "Athlete", change, before, after }, PROVISIONAL_THRESHOLDS);
}

describe("the inputs that the builder does not have yet", () => {
  it.each(INPUTS_THE_BUILDER_LACKS.map(({ input, rule }) => [input, rule] as const))(
    "%s is not measurable, and the result names it",
    (input, rule) => {
      expect(answersCompared(rule, [{}, {}])).toEqual({
        result: "not-measurable",
        missing: expect.stringContaining(input),
      });
    },
  );

  it.each<[string, readonly [Partial<AthleteCard>, Partial<AthleteCard>]]>([
    ["type of the event", [{ eventType: "criterium" }, { eventType: "ultra" }]],
    ["recent training load", [{ recentWeeklyLoad: 200 }, { recentWeeklyLoad: 700 }]],
    ["recent training load", [{ recentWeeklyMinutes: 120 }, { recentWeeklyMinutes: 720 }]],
  ])("%s is judged as soon as both athletes answer it", (input, answers) => {
    const rule = INPUTS_THE_BUILDER_LACKS.find((each) => each.input === input)?.rule;
    if (rule === undefined) throw new Error(`No rule waits for ${input}.`);
    expect(answersCompared(rule, answers).result).toBe("fail");
    expect(answersCompared(rule, answers, [SOUND_PLAN, HARDER_PLAN]).result).toBe("pass");
    expect(answersCompared(rule, answers, [SOUND_PLAN, withoutRides(SOUND_PLAN)]).result).toBe(
      "pass",
    );
    expect(answersCompared(rule, [answers[0], answers[0]]).result).toBe("not-applicable");
  });
});
