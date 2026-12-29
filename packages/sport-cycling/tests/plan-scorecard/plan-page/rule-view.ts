import { measuredText, sourceText } from "../../../src/plan-scorecard/outcome.js";
import { weekList } from "../../../src/plan-scorecard/quality/amounts.js";
import type { PlanCheck, Violation } from "../../../src/plan-scorecard/result.js";
import type { ScoredCheck } from "../../../src/plan-scorecard/scorecard.js";
import { COPIED_WEEKS_CHECK } from "./copied-weeks.js";
import { capitalized } from "./texts.js";

export interface RuleView {
  readonly id: string;
  readonly short: string;
  readonly full: string;
  readonly isPromise: boolean;
  readonly isSafety: boolean;
}

export interface FailedRule extends RuleView {
  readonly sources: readonly string[];
}

export interface PlaceView {
  readonly where: string;
  readonly messages: readonly string[];
}

export interface Problem {
  readonly title: string | null;
  readonly rules: readonly FailedRule[];
  readonly places: readonly PlaceView[];
  readonly weeks: readonly number[];
  readonly disputes: readonly string[];
}

export interface RulesWithText {
  readonly text: string;
  readonly rules: readonly RuleView[];
}

export interface PlanResults {
  readonly failed: readonly Problem[];
  readonly disputed: readonly Problem[];
  readonly notMeasurable: readonly RulesWithText[];
  readonly notApplicable: readonly RulesWithText[];
  readonly passed: readonly RuleView[];
}

interface OneProblem {
  readonly checkIds: readonly string[];
  readonly titleWhen: (failed: readonly string[]) => string;
}

export const ONE_PROBLEM: readonly OneProblem[] = [
  {
    checkIds: [COPIED_WEEKS_CHECK, "later-blocks-bring-new-work"],
    titleWhen: (failed) =>
      failed.includes(COPIED_WEEKS_CHECK)
        ? "Weeks are copied"
        : "A later block brings no new key session",
  },
  {
    checkIds: ["load-ramp", "load-rises"],
    titleWhen: () => "The load does not rise in small steps",
  },
];

type Failed = ScoredCheck & { readonly outcome: { readonly result: "fail" } };

const hasFailed = (score: ScoredCheck): score is Failed => score.outcome.result === "fail";
const problemWith = ({ check }: ScoredCheck) =>
  ONE_PROBLEM.find(({ checkIds }) => checkIds.includes(check.id));

const ruleOf = ({ id, statement, tier, safety }: PlanCheck): RuleView => ({
  id,
  short: statement.split(/(?<=\.) /u)[0],
  full: statement,
  isPromise: tier === "promise",
  isSafety: safety,
});

function grouped<Item>(items: readonly Item[], keyOf: (item: Item) => string): Item[][] {
  const groups = new Map<string, Item[]>();
  for (const item of items) groups.set(keyOf(item), [...(groups.get(keyOf(item)) ?? []), item]);
  return [...groups.values()];
}

const messageOf = (violation: Violation) => `${violation.problem}; ${measuredText(violation)}.`;

function placesOf(violations: readonly Violation[]): PlaceView[] {
  const perPlace = grouped(
    violations,
    ({ place }) => `${place.week} ${place.session?.name ?? ""}`,
  ).map((among) => ({ place: among[0].place, messages: among.map(messageOf) }));
  return grouped(perPlace, ({ place, messages }) =>
    [place.session?.name ?? "", ...messages].join("\n"),
  ).map((alike) => {
    const [{ place, messages }] = alike;
    const weeks = alike.flatMap((each) => each.place.week ?? []);
    const where = weeks.length === 0 ? "whole plan" : weekList(weeks);
    const session = place.session === undefined ? "" : `, ${place.session.name}`;
    return { where: `${capitalized(where)}${session}`, messages };
  });
}

function problemsIn(scores: readonly Failed[]): Problem[] {
  const violationsOf = ({ outcome }: Failed) => outcome.violations;
  const weekOf = ({ place }: Violation) => place.week ?? 0;
  const firstCheckOf = (score: Failed) => problemWith(score)?.checkIds[0] ?? score.check.id;
  return grouped(scores, firstCheckOf).map((among) => {
    const violations = among
      .flatMap(violationsOf)
      .sort((one, other) => weekOf(one) - weekOf(other));
    return {
      title: problemWith(among[0])?.titleWhen(among.map(({ check }) => check.id)) ?? null,
      rules: among.map((score) => ({
        ...ruleOf(score.check),
        sources: [...new Set(violationsOf(score).map(({ source }) => sourceText(source)))],
      })),
      places: placesOf(violations),
      weeks: violations.flatMap(({ place }) => place.week ?? []),
      disputes: among.flatMap(({ disputed }) => disputed ?? []),
    };
  });
}

function rulesByText(
  found: readonly { readonly text: string; readonly rule: RuleView }[],
): RulesWithText[] {
  return grouped(found, ({ text }) => text).map((among) => ({
    text: among[0].text,
    rules: among.map(({ rule }) => rule),
  }));
}

export function planResultsOf(scores: readonly ScoredCheck[]): PlanResults {
  const failed = scores.filter(hasFailed);
  return {
    failed: problemsIn(failed.filter(({ disputed }) => disputed === null)),
    disputed: problemsIn(failed.filter(({ disputed }) => disputed !== null)),
    notMeasurable: rulesByText(
      scores.flatMap(({ check, outcome }) =>
        outcome.result === "not-measurable" ? [{ text: outcome.missing, rule: ruleOf(check) }] : [],
      ),
    ),
    notApplicable: rulesByText(
      scores.flatMap(({ check, outcome }) =>
        outcome.result === "not-applicable" ? [{ text: outcome.reason, rule: ruleOf(check) }] : [],
      ),
    ),
    passed: scores
      .filter(({ outcome }) => outcome.result === "pass")
      .map(({ check }) => ruleOf(check)),
  };
}
