import { describe, expect, it } from "vitest";
import { buildCreationDraft } from "../../../src/creation-draft-builder.js";
import { athleteCardOf, planOf } from "../../../src/plan-scorecard/from-creation-draft.js";
import { QUALITY_CHECKS } from "../../../src/plan-scorecard/quality/index.js";
import { scorePlan } from "../../../src/plan-scorecard/scorecard.js";
import { PROVISIONAL_THRESHOLDS } from "../../../src/plan-scorecard/thresholds/index.js";
import { NAMED_ATHLETES } from "../athletes/named-athletes.js";
import { weeksIn } from "../check-outcome.js";
import { PLAN_A } from "../plans/plan-a.js";
import { PLAN_B } from "../plans/plan-b.js";
import { PLAN_C } from "../plans/plan-c.js";
import { QUALITY_DISPUTES } from "../plans/quality-disputes.js";
import { TWELVE_WEEK_EXAMPLE } from "../plans/twelve-week-example.js";
import type { WrittenPlan } from "../plans/written-plan.js";

const failedIn = ({ plan, athlete }: WrittenPlan) =>
  scorePlan(plan, athlete, PROVISIONAL_THRESHOLDS, QUALITY_DISPUTES).flatMap(
    ({ check, outcome, disputed }) =>
      check.tier === "quality" && outcome.result === "fail"
        ? [{ checkId: check.id, weeks: weeksIn(outcome), reason: disputed }]
        : [],
  );

const idsFailedIn = (written: WrittenPlan) => failedIn(written).map(({ checkId }) => checkId);

describe("the good plans against the quality checks", () => {
  it.each([
    ["Plan A", PLAN_A],
    ["Plan B", PLAN_B],
    ["12-week example", TWELVE_WEEK_EXAMPLE],
  ])("%s fails only the checks that are marked as disputed", (name, written) => {
    const disputed = QUALITY_DISPUTES.filter(({ plan }) => plan === name);
    const byId = (left: { checkId: string }, right: { checkId: string }) =>
      left.checkId.localeCompare(right.checkId);
    expect(failedIn(written).sort(byId)).toEqual(
      disputed.map(({ checkId, weeks, reason }) => ({ checkId, weeks, reason })).sort(byId),
    );
  });
});

describe("the plans with the known fault", () => {
  it("Plan C fails for copies, progress, recovery weeks and phases", () => {
    expect(idsFailedIn(PLAN_C)).toEqual(
      expect.arrayContaining([
        "weeks-not-copied",
        "key-sessions-progress",
        "recovery-weeks-exist",
        "phases-differ",
      ]),
    );
  });

  it("Plan C also fails for its taper when it leads to an event", () => {
    const last = PLAN_C.plan.weeks.at(-1);
    const goal = { kind: "event", date: last?.end ?? "" } as const;
    const athlete = { ...PLAN_C.athlete, goal, eventType: "century" } as const;
    expect(idsFailedIn({ plan: PLAN_C.plan, athlete })).toContain("taper-cut");
  });

  it.each(NAMED_ATHLETES)("today's planner copies weeks for the $name", ({ input, known }) => {
    const plan = planOf(buildCreationDraft(input));
    const failed = idsFailedIn({ plan, athlete: { ...athleteCardOf(input), ...known } });
    expect(failed).toContain("weeks-not-copied");
    expect(failed).toContain("hard-session-types");
  });
});

describe("the list of quality checks", () => {
  it("puts every check in the quality tier, and marks load and first week as safety", () => {
    expect(QUALITY_CHECKS.every(({ tier }) => tier === "quality")).toBe(true);
    expect(QUALITY_CHECKS.filter(({ safety }) => safety).map(({ id }) => id)).toEqual([
      "load-ramp",
      "first-week-fits",
      "first-week-hard-days",
    ]);
  });
});
