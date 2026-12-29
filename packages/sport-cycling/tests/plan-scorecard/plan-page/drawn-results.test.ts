import { describe, expect, it } from "vitest";
import type { ScorecardPlan } from "../../../src/plan-scorecard/plan.js";
import type { CheckResult, PlanCheck, Violation } from "../../../src/plan-scorecard/result.js";
import { scorePlan, type ScoredCheck } from "../../../src/plan-scorecard/scorecard.js";
import { PROVISIONAL_THRESHOLDS } from "../../../src/plan-scorecard/thresholds/index.js";
import { PLAN_C } from "../plans/plan-c.js";
import {
  at,
  easyRide,
  effort,
  keyRide,
  SATURDAY,
  sets,
  SUNDAY,
  THURSDAY,
  TUESDAY,
  writtenPlan,
} from "../plans/written-plan.js";
import { textOf } from "./drawn-page.js";
import { HOW_TO_READ } from "./how-to-read.js";
import { judgedChecks } from "./results-html.js";
import { planResultsOf } from "./rule-view.js";

const violationIn = (week: number, problem = "it is wrong"): Violation => ({
  place: { week },
  problem,
  measured: 2,
  expected: { atMost: 1 },
  unit: "weeks",
  source: { kind: "researcher-draft", reason: "a test" },
});

const failingIn = (...weeks: number[]): CheckResult => {
  const [first, ...rest] = weeks.map((week) => violationIn(week));
  return { result: "fail", measures: {}, violations: [first, ...rest] };
};

const scored = (
  outcome: CheckResult,
  check: Partial<PlanCheck> = {},
  disputed: string | null = null,
): ScoredCheck => ({
  check: {
    id: "a-rule",
    tier: "quality",
    safety: false,
    statement: "The short rule. More about it.",
    run: () => outcome,
    ...check,
  },
  outcome,
  disputed,
});

const markupOf = (...scores: ScoredCheck[]) => judgedChecks(planResultsOf(scores)).markup;
const blocksIn = (markup: string) => markup.split('<div class="result ').slice(1).map(textOf);

describe("a failed check", () => {
  it("is quoted as a rule that the plan breaks, by its first sentence", () => {
    const [block] = blocksIn(markupOf(scored(failingIn(3))));
    expect(block).toContain(
      "✕ Breaks the rule: “The short rule.” a-rule Week 3: it is wrong; measured 2 weeks, expected at most 1 week.",
    );
    expect(block).toContain("The rule in full: a-rule a-rule: The short rule. More about it.");
  });

  it("has another look and another word when it is disputed", () => {
    const markup = markupOf(
      scored(failingIn(3), { id: "one" }),
      scored(failingIn(3), { id: "two" }, "The plan is right."),
    );
    expect(markup.match(/class="result \w+"/gu)).toEqual([
      'class="result fails"',
      'class="result disputed"',
    ]);
    const [one, two] = blocksIn(markup);
    expect(one).toContain("✕ Breaks the rule: “The short rule.” one");
    expect(two).toContain("≠ Disputed, breaks the rule: “The short rule.” two");
    expect(two).toContain("Why it is disputed: The plan is right.");
    expect(textOf(markup)).not.toContain("No check fails");
  });

  it.each([
    [{ tier: "promise", safety: true }, "“The short rule.” a-rule promise of the app safety Week"],
    [{ tier: "promise", safety: false }, "“The short rule.” a-rule promise of the app Week"],
    [{ tier: "quality", safety: true }, "“The short rule.” a-rule safety Week"],
  ] as const)("says for %o what kind of rule it is", (check, text) => {
    expect(blocksIn(markupOf(scored(failingIn(3), check)))[0]).toContain(text);
  });

  it("names every message about a week, and the weeks in order", () => {
    const both: CheckResult = {
      result: "fail",
      measures: {},
      violations: [violationIn(5), violationIn(2, "it is late"), violationIn(2)],
    };
    const [block] = blocksIn(markupOf(scored(both)));
    expect(block).toContain(
      "Week 2: it is late; measured 2 weeks, expected at most 1 week. Also, it is wrong; measured 2 weeks, expected at most 1 week. Week 5: it is wrong;",
    );
  });

  it("folds more than 5 places, and names their weeks", () => {
    const placesFor = (count: number): CheckResult => {
      const [first, ...rest] = Array.from({ length: count }, (_, index) =>
        violationIn(index + 1, `problem ${index + 1}`),
      );
      return { result: "fail", measures: {}, violations: [first, ...rest] };
    };
    const folded = "show what is wrong in each";
    expect(blocksIn(markupOf(scored(placesFor(5))))[0]).not.toContain(folded);
    expect(blocksIn(markupOf(scored(placesFor(6))))[0]).toContain(
      `Weeks 1, 2, 3, 4, 5 and 6: ${folded}`,
    );
  });
});

describe("the other checks", () => {
  it("stand in their own lists, each with its own sign or reason", () => {
    const text = textOf(
      markupOf(
        scored({ result: "pass", measures: {} }, { id: "kept" }),
        scored({ result: "not-applicable", reason: "The plan has no event." }, { id: "other" }),
      ),
    );
    expect(text).toBe(
      "No check fails Checks that this plan passes ✓ The short rule. kept Checks that do not apply to this plan The plan has no event. other",
    );
  });
});

describe("the title of the two checks about copied work", () => {
  const AROUND = { warmUp: 15, coolDown: 10 };
  const vo2max = keyRide(TUESDAY, "VO2max", sets(4, [effort(5, at(110))], 3), AROUND);
  const threshold = keyRide(THURSDAY, "Threshold", sets(3, [effort(12, at(98))], 4), AROUND);
  const copiedWeek = { rides: [vo2max, easyRide(SATURDAY, 80), easyRide(SUNDAY, 150)] };
  const oneBlock = writtenPlan("A week that is copied", [copiedWeek, copiedWeek]);
  const blockThatRepeats = writtenPlan("A block that repeats", [
    { rides: [vo2max, easyRide(SATURDAY, 80), easyRide(SUNDAY, 150)] },
    { rides: [threshold, easyRide(SATURDAY, 90), easyRide(SUNDAY, 165)] },
    { rides: [easyRide(THURSDAY, 60), easyRide(SUNDAY, 80)] },
    { rides: [vo2max, threshold, easyRide(SATURDAY, 60), easyRide(SUNDAY, 120)] },
  ]);
  const athlete = { ...PLAN_C.athlete, longestRideMinutes: 300, weeklyMinutesLimit: 900 };

  const resultsOf = (plan: ScorecardPlan) =>
    textOf(judgedChecks(planResultsOf(scorePlan(plan, athlete, PROVISIONAL_THRESHOLDS))).markup);

  it("is about copied weeks when a week is a copy, also in a plan of one block", () => {
    const text = resultsOf(oneBlock);
    expect(text).toContain(
      "✕ Weeks are copied Breaks the rule: “No loading week copies an earlier loading week.",
    );
    expect(text).not.toContain("A later block brings no new key session");
  });

  it("is about the block when it only repeats key sessions, although no week is copied", () => {
    const text = resultsOf(blockThatRepeats);
    expect(text).toContain(
      "✕ A later block brings no new key session Breaks the rule: “Each later block has at least one key session",
    );
    expect(text).not.toContain("Weeks are copied");
  });
});

describe("how to read the page", () => {
  it("explains each mark that is not a kind of week", () => {
    const marks = [...HOW_TO_READ.markup.matchAll(/<span class="mark (\w+)">/gu)];
    expect(marks.map(([, look]) => look)).toEqual(["copy", "repeat", "unchecked", "event"]);
  });

  it("names the limits that the scorecard uses", () => {
    const { intensity, structure } = PROVISIONAL_THRESHOLDS;
    const [easy, moderate] = [intensity.enduranceUpTo.value, intensity.thresholdUpTo.value];
    const text = textOf(HOW_TO_READ.markup);
    expect(text).toContain(
      `Easy is up to ${easy}% of FTP. Moderate is above that and up to ${moderate}%. Hard is above ${moderate}%`,
    );
    expect(text).toContain(
      `at least ${structure.lightWeekBelowLoading.value}% fewer minutes than the loading week before it`,
    );
  });
});
