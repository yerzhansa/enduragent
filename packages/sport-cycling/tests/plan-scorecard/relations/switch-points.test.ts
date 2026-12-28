import { beforeAll, describe, expect, it } from "vitest";
import { SMOOTH_PARTS } from "../../../src/plan-scorecard/distance/plan-distance.js";
import { pairViolationText } from "../../../src/plan-scorecard/relations/relation-result.js";
import { smallStepSmallChange } from "../../../src/plan-scorecard/relations/stability.js";
import { PROVISIONAL_THRESHOLDS } from "../../../src/plan-scorecard/thresholds/index.js";
import {
  hardRide,
  rideChanged,
  SOUND_ATHLETE,
  SOUND_PLAN,
  withoutDates,
} from "../plans/sound-plan.js";
import { easyRide, SUNDAY, TUESDAY, writtenPlan } from "../plans/written-plan.js";
import { INPUT_SWEEPS, stepsOf, SWEPT_ATHLETES, type SweptStep } from "./input-sweeps.js";
import { todaysPlanner, type Planner } from "./pair-run.js";
import { SWITCH_POINTS, switchPointFor } from "./switch-points.js";

const TIME_LIMIT_MS = 30_000;

const jumpsIn = (steps: readonly SweptStep[]) =>
  steps.flatMap((step) => {
    const outcome = smallStepSmallChange.run(step.pair, PROVISIONAL_THRESHOLDS);
    return outcome.result === "fail"
      ? [{ step, text: pairViolationText(outcome.violations[0]) }]
      : [];
  });

let steps: readonly SweptStep[] = [];
let jumps: ReturnType<typeof jumpsIn> = [];

beforeAll(() => {
  steps = Object.entries(INPUT_SWEEPS).flatMap(([input, sweep]) =>
    stepsOf(input, sweep, todaysPlanner),
  );
  jumps = jumpsIn(steps);
}, TIME_LIMIT_MS);

describe("one small step in one answer", () => {
  it.each(Object.keys(INPUT_SWEEPS))("is tried many times for %s", (input) => {
    expect(steps.filter((step) => step.input === input).length).toBeGreaterThanOrEqual(10);
  });

  it("makes no large jump outside the named switch points", () => {
    const unnamed = jumps.filter(({ step }) => switchPointFor(step) === null);
    expect(unnamed.map(({ text }) => text)).toEqual([]);
  });

  it.each(SWITCH_POINTS.map(({ id }) => id))("still makes a large jump at %s", (id) => {
    expect(jumps.some(({ step }) => switchPointFor(step)?.id === id)).toBe(true);
  });

  it("makes an unnamed jump when the planner reacts too much to one more minute", () => {
    const nervous: Planner = (input) =>
      input.limits.rules.some((rule) => rule.kind === "fixed-ride" && rule.minutes > 120)
        ? ONE_RIDE
        : todaysPlanner(input);
    const input = "limits.rules[fixed-ride].minutes";
    const found = jumpsIn(stepsOf(input, INPUT_SWEEPS[input], nervous)).filter(
      ({ step }) => step.from === 120,
    );
    expect(found).toHaveLength(Object.keys(SWEPT_ATHLETES).length);
    expect(found.map(({ step }) => switchPointFor(step))).toEqual(found.map(() => null));
  });
});

const ONE_RIDE = writtenPlan("One ride", [{ rides: [easyRide(TUESDAY, 5)] }]);

const lostInTheStep = (step: SweptStep): SweptStep => ({
  ...step,
  after: ONE_RIDE,
  pair: { ...step.pair, after: { ...step.pair.after, plan: ONE_RIDE } },
});

describe("a step that loses almost the whole plan", () => {
  it.each(Object.keys(INPUT_SWEEPS))("has no name for %s", (input) => {
    const lost = steps.filter((step) => step.input === input).map(lostInTheStep);
    const stepsWith = (kind: "chosen" | "flexible") =>
      lost.filter(({ pair }) => pair.before.card.rideDays.kind === kind).length;
    expect(stepsWith("chosen")).toBeGreaterThan(0);
    expect(stepsWith("flexible") > 0).toBe(input !== "week[fixed].usableWeekdays");
    expect(jumpsIn(lost)).toHaveLength(lost.length);
    expect(lost.flatMap((step) => switchPointFor(step)?.id ?? [])).toEqual([]);
  });
});

describe("the rule for one small step", () => {
  const compare = (after: typeof SOUND_PLAN) =>
    smallStepSmallChange.run(
      {
        athlete: "Athlete",
        change: { input: "weekly hours", from: "6", to: "6.5" },
        before: { card: SOUND_ATHLETE, plan: SOUND_PLAN },
        after: { card: SOUND_ATHLETE, plan: after },
      },
      PROVISIONAL_THRESHOLDS,
    );

  it("passes a small change and leaves the days of the rides out", () => {
    expect(compare(rideChanged(SOUND_PLAN, 1, SUNDAY, { minutes: 110 })).result).toBe("pass");
    expect(compare(withoutDates(SOUND_PLAN)).result).toBe("pass");
  });

  it("names every part of the plan that jumps", () => {
    const outcome = compare(writtenPlan("One hard ride", [{ rides: [hardRide(TUESDAY)] }]));
    expect(
      outcome.result === "fail" ? outcome.violations.map(({ problem }) => problem) : [],
    ).toEqual(SMOOTH_PARTS.map((part) => `the smallest step makes a large jump in ${part}`));
  });
});
