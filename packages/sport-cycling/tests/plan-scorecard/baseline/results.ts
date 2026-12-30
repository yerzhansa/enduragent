import type { AthleteCard } from "../../../src/plan-scorecard/athlete.js";
import { athleteCardOf } from "../../../src/plan-scorecard/from-creation-draft.js";
import type { ScorecardPlan } from "../../../src/plan-scorecard/plan.js";
import { POPULATION_RULES } from "../../../src/plan-scorecard/population/index.js";
import type { PopulationRule } from "../../../src/plan-scorecard/population/population-rule.js";
import { QUALITY_CHECKS } from "../../../src/plan-scorecard/quality/index.js";
import type { CheckResult, PlanCheck } from "../../../src/plan-scorecard/result.js";
import { PROVISIONAL_THRESHOLDS } from "../../../src/plan-scorecard/thresholds/index.js";
import type { InputPopulation } from "../population/athlete-pairs.js";
import { plannedPopulation } from "../population/athlete-pairs.js";
import type { Input } from "../relations/input-edits.js";
import type { Planner } from "../relations/pair-run.js";

export const SIGNS = {
  fail: "f",
  "not-measurable": "m",
  "not-applicable": "a",
  pass: "p",
  "no-plan": "n",
} as const;

export const NOT_COMPARED = "-";

export interface Athlete {
  readonly name: string;
  readonly input: Input;
  readonly known?: Partial<AthleteCard>;
}

export interface ResultRow {
  readonly rule: string;
  readonly set: string;
  readonly signs: string;
}

export interface WeeksRow {
  readonly rule: string;
  readonly set: string;
  readonly copies: string;
  readonly compared: string;
}

export type BaselineRow = ResultRow | WeeksRow;

interface CopiedWeeks {
  readonly rule: string;
  readonly statement: string;
  readonly copies: string;
  readonly compared: string;
}

const COPIED_WEEKS_CHECK = "weeks-not-copied";
const MOST_WEEKS = 36;

export const COPIED_WEEKS: readonly CopiedWeeks[] = [
  {
    rule: "copies-of-the-week-before",
    statement: `Of the loading weeks that follow another loading week of the same block, the weeks that ${COPIED_WEEKS_CHECK} calls a copy of the week before. Weeks of a plan that it cannot measure do not count.`,
    copies: "copiesOfTheWeekBefore",
    compared: "neighbours",
  },
  {
    rule: "repeats-of-earlier-blocks",
    statement: `Of the loading weeks with key sessions that come after another block, the weeks that repeat the key sessions of a week there, as ${COPIED_WEEKS_CHECK} counts them. Weeks of a plan that it cannot measure do not count.`,
    copies: "repeatsOfEarlierBlocks",
    compared: "comparedWithEarlierBlocks",
  },
];

function weeksSign(outcome: CheckResult | null, measure: string): string {
  const weeks = outcome !== null && "measures" in outcome ? outcome.measures?.[measure] : undefined;
  if (weeks === undefined) return NOT_COMPARED;
  if (weeks >= MOST_WEEKS) throw new Error(`One sign cannot hold ${weeks} weeks.`);
  return weeks.toString(MOST_WEEKS);
}

const signOf = (outcome: Pick<CheckResult, "result"> | null): string =>
  outcome === null ? SIGNS["no-plan"] : SIGNS[outcome.result];

export type AthleteSigns = ReadonlyMap<string, string>;

const copiesKey = ({ rule }: CopiedWeeks) => `${rule} copies`;
const comparedKey = ({ rule }: CopiedWeeks) => `${rule} compared`;

export function signsFor(
  { input, known }: Athlete,
  plan: ScorecardPlan | null,
  checks: readonly PlanCheck[] = QUALITY_CHECKS,
): AthleteSigns {
  const card = { ...athleteCardOf(input), ...known };
  const signs = new Map<string, string>();
  for (const check of checks) {
    const outcome = plan === null ? null : check.run(plan, card, PROVISIONAL_THRESHOLDS);
    signs.set(check.id, signOf(outcome));
    if (check.id !== COPIED_WEEKS_CHECK) continue;
    for (const share of COPIED_WEEKS) {
      signs.set(copiesKey(share), weeksSign(outcome, share.copies));
      signs.set(comparedKey(share), weeksSign(outcome, share.compared));
    }
  }
  return signs;
}

export function planRows(set: string, athletes: readonly AthleteSigns[]): BaselineRow[] {
  const joined = (key: string) => athletes.map((signs) => signs.get(key) ?? "").join("");
  return [
    ...QUALITY_CHECKS.map(({ id }) => ({ rule: id, set, signs: joined(id) })),
    ...COPIED_WEEKS.map((share) => ({
      rule: share.rule,
      set,
      copies: joined(copiesKey(share)),
      compared: joined(comparedKey(share)),
    })),
  ];
}

export const pairNames = (people: InputPopulation, { farPairs }: PopulationRule): string[] =>
  people[farPairs].map(({ one, other }) => `${one.name} and ${other.name}`);

export function populationRows(
  people: InputPopulation,
  planner: Planner,
  sets: { readonly eachPair: string; readonly allPairs: string },
): BaselineRow[] {
  const population = plannedPopulation(people, planner);
  return POPULATION_RULES.flatMap((rule) => {
    const alone = rule.runOnEachFarPair(population, PROVISIONAL_THRESHOLDS);
    const results = new Map(
      population[rule.farPairs].map(({ athletes }, index) => [
        athletes.join(" and "),
        signOf(alone[index]),
      ]),
    );
    const signs = pairNames(people, rule).map((name) => results.get(name) ?? SIGNS["no-plan"]);
    return [
      { rule: rule.id, set: sets.eachPair, signs: signs.join("") },
      {
        rule: rule.id,
        set: sets.allPairs,
        signs: signOf(rule.run(population, PROVISIONAL_THRESHOLDS)),
      },
    ];
  });
}
