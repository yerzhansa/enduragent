import { describe, expect, it } from "vitest";
import { hardSessionTypeOf } from "../../../src/plan-scorecard/hard-session-type.js";
import { loadOf } from "../../../src/plan-scorecard/intensity.js";
import type { PlanSession, PlanStep } from "../../../src/plan-scorecard/plan.js";
import { PROVISIONAL_THRESHOLDS } from "../../../src/plan-scorecard/thresholds/index.js";
import { at, effort } from "../plans/written-plan.js";

function session(changes: Partial<PlanSession>): PlanSession {
  return {
    id: "ride",
    name: "Ride",
    role: "training",
    date: null,
    minutes: 60,
    steps: null,
    statedEffort: null,
    claimedPurpose: null,
    ...changes,
  };
}

const typeOf = (...steps: readonly PlanStep[]) =>
  hardSessionTypeOf(
    session({ steps, minutes: steps.reduce((sum, { minutes }) => sum + minutes, 0) }),
    PROVISIONAL_THRESHOLDS,
  );

const rest = (minutes: number) => effort(minutes, at(50));
const repeated = (count: number, ...steps: readonly PlanStep[]) =>
  Array.from({ length: count }, () => steps).flat();

describe("the edges between kinds of hard session", () => {
  const overUnders = repeated(2, effort(2, at(95)), effort(2, at(105)));

  it("is not over-under when exactly half of the hard minutes go over and under", () => {
    expect(typeOf(...overUnders, rest(5), effort(8, at(98)))).toBe("threshold");
    expect(typeOf(...overUnders, rest(5), effort(7.9, at(98)))).toBe("over-under");
  });

  it("crosses at 100 percent, not at 102", () => {
    expect(typeOf(...repeated(4, effort(2, at(97)), effort(2, at(101))))).toBe("over-under");
    expect(typeOf(...repeated(4, effort(2, at(97)), effort(2, at(100))))).toBe("threshold");
  });

  it("is a test from 8 all-out minutes in one step", () => {
    expect(typeOf(effort(8, { kind: "all-out" }))).toBe("test");
    expect(typeOf(effort(7.9, { kind: "all-out" }), rest(5), effort(1, at(98)))).toBe("anaerobic");
  });

  it("is not over-under when a rest divides the two sides", () => {
    const divided = repeated(4, effort(2, at(95)), rest(1), effort(2, at(105)), rest(1));
    expect(typeOf(...divided)).toBe("threshold");
  });

  it("is not over-under when the easier side is endurance riding, or starts there", () => {
    const beside = (step: PlanStep) => typeOf(...repeated(4, effort(4, at(110)), step));
    expect(beside(effort(4, at(75)))).toBe("vo2max");
    expect(beside(effort(4, { kind: "ramp", from: 70, to: 90 }))).toBe("vo2max");
    expect(beside(effort(4, at(76)))).toBe("over-under");
  });

  it("is not over-under when one side is exactly 100 percent, or all-out", () => {
    const threshold = (step: PlanStep) => typeOf(...repeated(4, effort(4, at(97)), step));
    expect(typeOf(...repeated(4, effort(4, at(104)), effort(4, at(100))))).toBe("threshold");
    expect(threshold(effort(1, { kind: "all-out" }))).toBe("threshold");
  });

  it("is not anaerobic for a few sprints in threshold work", () => {
    const sprints = repeated(3, effort(0.5, { kind: "all-out" }), rest(4));
    expect(typeOf(...sprints, ...repeated(3, effort(10, at(97)), rest(5)))).toBe("threshold");
  });

  it("calls over-unders that stay at or below 100 percent threshold work", () => {
    const below = repeated(3, ...[80, 95, 80, 100].map((percent) => effort(2, at(percent))));
    expect(typeOf(...below)).toBe("threshold");
  });
});

describe("the load of an hour without a stated power", () => {
  const loadOfAnHour = (changes: Partial<PlanSession>) =>
    Math.round(loadOf(session(changes), PROVISIONAL_THRESHOLDS).load * 100) / 100;

  it.each([
    ["all-out, at 105 percent", { steps: [effort(60, { kind: "all-out" })] }, 110.25],
    ["a hard ride without steps, at 83 percent", { statedEffort: "hard" }, 68.89],
    ["an easy ride without steps, at 65 percent", { statedEffort: "easy" }, 42.25],
    ["an event without steps, at 83 percent", { role: "event" }, 68.89],
  ] as const)("%s", (_name, changes, load) => {
    expect(loadOfAnHour(changes)).toBe(load);
  });

  it("is nothing for steps without minutes, and then no estimate", () => {
    const nothing = session({ steps: [effort(0, at(65))] });
    expect(loadOf(nothing, PROVISIONAL_THRESHOLDS)).toEqual({ load: 0, estimated: false });
  });
});
