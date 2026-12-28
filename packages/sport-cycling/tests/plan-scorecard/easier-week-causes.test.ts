import { describe, expect, it } from "vitest";
import { buildCreationDraft } from "../../src/creation-draft-builder.js";
import { athleteCardOf, planOf } from "../../src/plan-scorecard/from-creation-draft.js";
import type { ScorecardPlan } from "../../src/plan-scorecard/plan.js";
import { causeOfAnEasierWeek, type FailedPlan } from "./athletes/easier-week-causes.js";
import { savedAthletes } from "./athletes/saved-athletes.js";

const AFTER_A_LIMITED_WEEK = "easier-weeks-lighter-279826ba2eda.json";
const WITHOUT_A_LIMIT = "easier-weeks-lighter-8d8dc68804db.json";

function planFor(athlete: string): FailedPlan {
  const saved = savedAthletes().find(({ file }) => file === athlete);
  if (saved === undefined) throw new Error(`${athlete} is not saved`);
  const { input } = saved;
  const draft = buildCreationDraft(input);
  if (draft.kind !== "draft") throw new Error(draft.explanation);
  return { plan: planOf(draft), athlete: athleteCardOf(input), input };
}

function withWeek(plan: ScorecardPlan, number: number, share: number): ScorecardPlan {
  const weeks = plan.weeks.map((week) => {
    if (week.number !== number) return week;
    const sessions = week.sessions.map((session) => ({
      ...session,
      minutes: Math.round(session.minutes * share),
    }));
    return { ...week, sessions };
  });
  return { ...plan, weeks };
}

describe("the cause of an easier week that is not lighter", () => {
  it("is the athlete's limits when they shorten the week before", () => {
    expect(causeOfAnEasierWeek(3, planFor(AFTER_A_LIMITED_WEEK))).toBe("athlete-limits");
  });

  it("is unknown when the easier week is also longer than its share of the hours", () => {
    const failed = planFor(AFTER_A_LIMITED_WEEK);
    const plan = withWeek(failed.plan, 3, 1.3);
    expect(causeOfAnEasierWeek(3, { ...failed, plan })).toBeNull();
  });

  it("is unknown when the week before is short and no limit touches it", () => {
    const failed = planFor(WITHOUT_A_LIMIT);
    const plan = withWeek(failed.plan, 3, 0.6);
    expect(causeOfAnEasierWeek(4, { ...failed, plan })).toBeNull();
  });
});
