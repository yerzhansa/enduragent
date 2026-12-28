import { describe, expect, it } from "vitest";
import { effortOf } from "../../../src/plan-scorecard/intensity.js";
import type { PlanSession } from "../../../src/plan-scorecard/plan.js";
import { QUALITY_CHECKS } from "../../../src/plan-scorecard/quality/index.js";
import { PROVISIONAL_THRESHOLDS } from "../../../src/plan-scorecard/thresholds/index.js";
import { copiedOnto, inSessions, isKeySession, isTest, planned } from "../faults/fault.js";
import { PROVING_PLAN } from "../faults/proving-plan.js";
import { PLAN_A } from "../plans/plan-a.js";
import { PLAN_B } from "../plans/plan-b.js";
import { PLAN_C } from "../plans/plan-c.js";
import { TWELVE_WEEK_EXAMPLE } from "../plans/twelve-week-example.js";
import { at, easyRide, effort, SATURDAY, type WrittenPlan } from "../plans/written-plan.js";
import { easy, intervals, long, NO_STEPS, resultOf, riders } from "./run-check.js";

const isHard = (session: PlanSession) =>
  isKeySession(session) || isTest(session) || session.name.startsWith("4 x");

const withoutSteps = (weeks: readonly number[], { plan, athlete }: WrittenPlan): WrittenPlan => ({
  plan: inSessions(
    weeks,
    (session) => (isHard(session) ? { ...session, steps: null, statedEffort: "hard" } : session),
    plan,
  ),
  athlete,
});

describe("a plan with steps for its first weeks only", () => {
  it("is not called a copy, and does not pass", () => {
    const written = withoutSteps([4, 5, 6, 7, 8, 9, 10, 11, 12], TWELVE_WEEK_EXAMPLE);
    expect(resultOf("weeks-not-copied", written)).toBe(NO_STEPS);
  });
});

describe("a block of copies whose steps are missing", () => {
  const copies = planned(copiedOnto(5, [6, 7]));

  it("does not hide that the block does not grow", () => {
    expect(resultOf("key-sessions-progress", copies)).toBe("fail 7");
    expect(resultOf("key-sessions-progress", withoutSteps([5, 6, 7], copies))).toBe(NO_STEPS);
  });
});

describe("the athlete's own hard ride without steps", () => {
  const groupRide = { ...easy(120), name: "Group ride", role: "group-ride", steps: null } as const;
  const weeks = (...minutes: readonly number[]) =>
    riders(
      minutes.map((each) => [groupRide, long(each)]),
      { rules: [{ kind: "group-ride", weekday: SATURDAY, minutes: 120, effort: "hard" }] },
    );

  it("has the same load in both weeks, so a jump of the other rides is certain", () => {
    expect(resultOf("load-ramp", weeks(200, 300))).toBe("fail 2");
    expect(resultOf("load-ramp", weeks(200, 205))).toBe("pass");
  });
});

describe("a run of 4 weeks that may all be easy", () => {
  const ride = { ...intervals(3, 12, 91), steps: null };
  const fourWeeks = (weeks: number) =>
    riders([...Array.from({ length: weeks }, () => [ride, long(120)]), [easy(60)]]);

  it("asks for the steps, because 4 weeks are allowed only without key sessions", () => {
    expect(resultOf("recovery-weeks-exist", fourWeeks(3))).toBe("pass");
    expect(resultOf("recovery-weeks-exist", fourWeeks(4))).toBe(NO_STEPS);
    expect(resultOf("recovery-weeks-exist", fourWeeks(5))).toBe("fail 5");
  });
});

describe("a day whose load is not known", () => {
  it("may be like the other days at a power between the lowest and the highest", () => {
    const known = [
      easyRide(1, 60),
      easyRide(2, 90),
      easyRide(3, 90),
      easyRide(4, 120),
      easyRide(5, 120),
    ];
    const at84Percent = { ...easyRide(6, 60), steps: [effort(60, at(84))] };
    expect(resultOf("days-not-alike", riders([[...known, at84Percent]]))).toBe("fail 1");
    const unclear = { ...at84Percent, steps: null };
    expect(resultOf("days-not-alike", riders([[...known, unclear]]))).toBe(NO_STEPS);
  });
});

const WRITTEN = [
  ["the proving plan", PROVING_PLAN],
  ["Plan A", PLAN_A],
  ["Plan B", PLAN_B],
  ["Plan C", PLAN_C],
  ["the 12-week example", TWELVE_WEEK_EXAMPLE],
] as const;

type Pick = (session: PlanSession, week: number) => boolean;

describe("steps that go missing", () => {
  const isHardRide: Pick = (session) => effortOf(session, PROVISIONAL_THRESHOLDS) === "hard";
  const without = ({ plan, athlete }: WrittenPlan, isPicked: Pick, isStated: boolean) => {
    const statedEffort = (session: PlanSession) => (isHardRide(session, 0) ? "hard" : "easy");
    return {
      athlete,
      plan: inSessions(
        plan.weeks.map(({ number }) => number),
        (session, week) =>
          session.steps !== null && isPicked(session, week.number)
            ? { ...session, steps: null, statedEffort: isStated ? statedEffort(session) : null }
            : session,
        plan,
      ),
    };
  };
  const kindsOf = ({ plan, athlete }: WrittenPlan) =>
    QUALITY_CHECKS.map((check) => check.run(plan, athlete, PROVISIONAL_THRESHOLDS).result);

  it.each(WRITTEN)("never turn a pass into a fail or a fail into a pass: %s", (_name, written) => {
    const { weeks } = written.plan;
    const picks: readonly Pick[] = [
      () => true,
      isHardRide,
      ...weeks.flatMap(({ number }): Pick[] => [
        (session, week) => week === number && isHardRide(session, week),
        (session, week) => week >= number && isHardRide(session, week),
        (session, week) => week <= number && isHardRide(session, week),
      ]),
      ...weeks.flatMap(({ sessions }) =>
        sessions.map(
          (picked): Pick =>
            (session) =>
              session.id === picked.id,
        ),
      ),
    ];
    const full = kindsOf(written);
    const flips = picks.flatMap((isPicked) =>
      [true, false].flatMap((isStated) =>
        kindsOf(without(written, isPicked, isStated)).flatMap((result, index) => {
          const pair = `${full[index]} to ${result}`;
          return pair === "pass to fail" || pair === "fail to pass"
            ? [`${QUALITY_CHECKS[index].id}: ${pair}`]
            : [];
        }),
      ),
    );
    expect(flips).toEqual([]);
  });
});
