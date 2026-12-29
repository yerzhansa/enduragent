import { describe, expect, it } from "vitest";
import { QUALITY_CHECKS } from "../../../src/plan-scorecard/quality/index.js";
import type { CheckResult } from "../../../src/plan-scorecard/result.js";
import { PROVISIONAL_THRESHOLDS } from "../../../src/plan-scorecard/thresholds/index.js";
import {
  ALL_WEEKS,
  inSessions,
  isEvent,
  isVo2max,
  longerWeeks,
  planned,
  riddenEasily,
  withPower,
} from "../faults/fault.js";
import { PROVING_PLAN } from "../faults/proving-plan.js";
import type { WrittenPlan } from "../plans/written-plan.js";

const textOf = (outcome: CheckResult): string => {
  switch (outcome.result) {
    case "not-measurable":
      return `missing: ${outcome.missing}`;
    case "not-applicable":
      return "not-applicable";
    default:
      return outcome.result;
  }
};

const resultsFor = ({ plan, athlete }: WrittenPlan): Record<string, string> =>
  Object.fromEntries(
    QUALITY_CHECKS.map((check) => [
      check.id,
      textOf(check.run(plan, athlete, PROVISIONAL_THRESHOLDS)),
    ]),
  );

const PROVED = resultsFor(PROVING_PLAN);

const changesIn = (written: WrittenPlan) =>
  Object.fromEntries(
    Object.entries(resultsFor(written)).filter(([id, result]) => PROVED[id] !== result),
  );

const NO_STEPS = "missing: the steps of a hard ride";
const NO_LOAD = "missing: the steps of each ride";
const NO_DAY = "missing: the day of each ride";
const NO_EVENT_TYPE = "missing: the type of the event";

const rideDaysUnknown = inSessions(ALL_WEEKS, (session) =>
  isEvent(session) ? session : { ...session, date: null },
);
const stepsUnknown = inSessions(ALL_WEEKS, (session) =>
  isEvent(session)
    ? session
    : { ...session, steps: null, statedEffort: session.steps?.length === 1 ? "easy" : "hard" },
);
const easyOnly = inSessions(ALL_WEEKS, (session) =>
  isEvent(session) ? session : { ...riddenEasily(session), role: "training" },
);

describe("what the quality checks say when they cannot measure", () => {
  it("names what is missing for a plan with everything a plan can hold", () => {
    const missing = Object.entries(PROVED).filter(([, result]) => result.startsWith("missing"));
    expect(missing).toEqual([
      ["first-week-fits", "missing: the athlete's weekly load in recent weeks"],
      [
        "first-week-hard-days",
        "missing: how many hard days a week the athlete rode in recent weeks",
      ],
      ["long-ride-below-event-cap", "missing: how long the athlete expects the event to take"],
      ["fitness-below-ceiling", "missing: the athlete's long-term training load today"],
      ["specific-work-late", "missing: how long the athlete expects the event to take"],
      ["goal-in-reach", "missing: what the event asks for, such as its distance and climbing"],
    ]);
  });

  it("asks for the days in a flexible plan, whose event is on the last day of a week", () => {
    expect(changesIn(planned(rideDaysUnknown))).toEqual({
      "long-ride-peak": NO_DAY,
      "hardest-days-apart": NO_DAY,
    });
  });

  it("asks for the days of the taper when the event is inside a week", () => {
    const athlete = { goal: { kind: "event", date: "1999-03-27" } } as const;
    const onSaturday = inSessions(
      [12],
      (session) => (isEvent(session) ? { ...session, date: "1999-03-27" } : session),
      rideDaysUnknown,
    );
    expect(changesIn(planned(onSaturday, athlete))).toEqual({
      "taper-cut": NO_DAY,
      "taper-length": NO_DAY,
      "taper-keeps-intensity": NO_DAY,
      "taper-keeps-rides": NO_DAY,
      "long-ride-peak": NO_DAY,
      "hardest-days-apart": NO_DAY,
    });
  });

  it("asks for the steps of hard rides that have none", () => {
    expect(changesIn(planned(stepsUnknown))).toEqual({
      "weeks-not-copied": NO_STEPS,
      "later-blocks-bring-new-work": NO_STEPS,
      "key-sessions-progress": NO_STEPS,
      "hard-session-types": NO_STEPS,
      "phases-differ": NO_STEPS,
      "labels-match-content": NO_STEPS,
      "load-ramp": NO_LOAD,
      "load-rises": NO_LOAD,
      "taper-keeps-intensity": NO_STEPS,
      "easy-rides-stay-easy": NO_STEPS,
      "enough-hard-work": NO_STEPS,
      "hardest-days-apart": "not-applicable",
      "key-sessions-say-why": NO_STEPS,
    });
  });

  it("asks for the steps when a ride without them is next to a VO2max session", () => {
    const oneUnclear = inSessions([2], (session) =>
      isVo2max(session)
        ? { ...session, date: "1999-01-13", steps: null, statedEffort: "hard" }
        : session,
    );
    const nextToVo2max = inSessions(
      [2],
      (session) =>
        session.name.startsWith("Sweet spot")
          ? withPower(session, (percent) => (percent > 75 ? 110 : percent))
          : session,
      oneUnclear,
    );
    expect(changesIn(planned(nextToVo2max))).toMatchObject({ "hardest-days-apart": NO_STEPS });
  });

  it("never passes a check on key sessions when the plan has no hard ride", () => {
    expect(changesIn(planned(easyOnly))).toEqual({
      "later-blocks-bring-new-work": "not-applicable",
      "key-sessions-progress": "not-applicable",
      "hard-session-types": "fail",
      "phases-differ": "not-applicable",
      "labels-match-content": "fail",
      "taper-keeps-intensity": "not-applicable",
      "enough-hard-work": "fail",
      "tests-often-enough":
        "missing: estimates of the athlete's fitness, which can take the place of a test",
      "no-test-before-event": "not-applicable",
      "hard-days-a-week": "not-applicable",
      "hardest-days-apart": "not-applicable",
      "key-sessions-say-why": "not-applicable",
    });
  });

  it("asks for the athlete's facts that are not on the card", () => {
    const card = {
      eventType: undefined,
      recentWeeklyMinutes: undefined,
      longestRecentRideMinutes: undefined,
    };
    expect(changesIn(planned(PROVING_PLAN.plan, card))).toEqual({
      "first-week-fits": "missing: the athlete's weekly minutes in the last 4 to 6 weeks",
      "taper-cut": NO_EVENT_TYPE,
      "taper-length": NO_EVENT_TYPE,
      "long-ride-start": "missing: the athlete's longest ride in the last 30 days",
      "long-ride-grows": NO_EVENT_TYPE,
      "long-ride-peak": NO_EVENT_TYPE,
      "specific-work-late": NO_EVENT_TYPE,
    });
  });

  it("asks a rider who is back from time off for the weeks before it", () => {
    expect(changesIn(planned(PROVING_PLAN.plan, { weeksOff: 4 }))).toEqual({
      "first-week-fits": "missing: the athlete's weekly minutes before the time off",
      "long-ride-start": "missing: the athlete's longest ride before the time off",
    });
  });

  it("does not compare the blocks of a rider who may return to an old load", () => {
    const sameStart = planned(longerWeeks([5], 0.918));
    const back = { ...sameStart, athlete: { ...sameStart.athlete, weeksOff: 4 } };
    expect(resultsFor(sameStart)["load-rises"]).toBe("fail");
    expect(resultsFor(back)["load-rises"]).toBe("pass");
  });

  it.each([
    ["no weeks", 0],
    ["one week", 1],
  ])("gives an answer for a plan of %s", (_name, count) => {
    const plan = { ...PROVING_PLAN.plan, weeks: PROVING_PLAN.plan.weeks.slice(0, count) };
    expect(Object.values(resultsFor(planned(plan)))).not.toContain("fail");
  });
});

describe("the goal that no plan can show yet", () => {
  it("needs what the event asks for, or what the athlete wants to be able to do", () => {
    const { plan, athlete } = PROVING_PLAN;
    const focus = { ...athlete, goal: { kind: "focus", focus: "general", weeks: 12 } } as const;
    expect(
      [athlete, focus].map((card) => resultsFor({ plan, athlete: card })["goal-in-reach"]),
    ).toEqual([
      "missing: what the event asks for, such as its distance and climbing",
      "missing: what the athlete wants to be able to do at the end of the plan",
    ]);
  });
});
