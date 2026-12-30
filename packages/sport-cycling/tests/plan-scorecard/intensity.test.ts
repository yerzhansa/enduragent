import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { CreationDraft } from "../../src/creation-draft-builder.js";
import { planOf } from "../../src/plan-scorecard/from-creation-draft.js";
import {
  effortOf,
  hardMinutesOf,
  loadOf,
  zoneMinutesOf,
} from "../../src/plan-scorecard/intensity.js";
import type { PlanSession, PlanStep, StepTarget } from "../../src/plan-scorecard/plan.js";
import { PROVISIONAL_THRESHOLDS } from "../../src/plan-scorecard/thresholds/index.js";
import { buildCreationDraft } from "../../src/creation-draft-builder.js";
import { v2Input } from "../helpers/creation-build-input.js";
import { at } from "./plans/written-plan.js";

const GOLDENS = [
  "board-4",
  "focus-climbing",
  "focus-endurance",
  "focus-general",
  "focus-raise-ftp",
];

function golden(name: string): CreationDraft {
  const url = new URL(`../goldens/creation-draft-${name}.json`, import.meta.url);
  return JSON.parse(readFileSync(url, "utf8"));
}

const step = (minutes: number, target: StepTarget): PlanStep => ({ minutes, target });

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

const ride = (...steps: PlanStep[]) =>
  session({ steps, minutes: steps.reduce((sum, { minutes }) => sum + minutes, 0) });

describe("time in each power zone", () => {
  it.each([
    [55, "recovery"],
    [56, "endurance"],
    [75, "endurance"],
    [76, "tempo"],
    [90, "tempo"],
    [91, "threshold"],
    [105, "threshold"],
    [106, "vo2max"],
    [120, "vo2max"],
    [121, "anaerobic"],
  ] as const)("puts a ride at %s%% in %s", (percent, zone) => {
    const zones = zoneMinutesOf([step(10, at(percent))], PROVISIONAL_THRESHOLDS);
    expect(zones[zone]).toBe(10);
    expect(Object.values(zones).reduce((sum, minutes) => sum + minutes, 0)).toBe(10);
  });

  it("reads a range at its middle and an all-out effort at threshold", () => {
    const steps = [step(10, { kind: "range", low: 88, high: 94 }), step(20, { kind: "all-out" })];
    expect(zoneMinutesOf(steps, PROVISIONAL_THRESHOLDS).threshold).toBe(30);
  });

  it("splits a ramp over the zones it passes, in both directions", () => {
    for (const target of [
      { kind: "ramp", from: 45, to: 85 },
      { kind: "ramp", from: 85, to: 45 },
    ] as const) {
      const zones = zoneMinutesOf([step(40, target)], PROVISIONAL_THRESHOLDS);
      expect([zones.recovery, zones.endurance, zones.tempo]).toEqual([10, 20, 10]);
    }
  });
});

describe("how hard a session is", () => {
  it("needs 8 minutes above the endurance zone", () => {
    const of = (minutes: number) =>
      effortOf(ride(step(30, at(65)), step(minutes, at(91))), PROVISIONAL_THRESHOLDS);
    expect([of(7.9), of(8)]).toEqual(["not-hard", "hard"]);
  });

  it.each([76, 95, 110, 130])("counts work at %s%% as hard", (percent) => {
    expect(effortOf(ride(step(8, at(percent))), PROVISIONAL_THRESHOLDS)).toBe("hard");
  });

  it("adds up whole seconds, so short efforts are not lost in fractions", () => {
    const efforts = (count: number) =>
      ride(
        ...Array.from({ length: count }, () => [step(20 / 60, at(110)), step(1, at(50))]).flat(),
      );
    expect([24, 23].map((count) => effortOf(efforts(count), PROVISIONAL_THRESHOLDS))).toEqual([
      "hard",
      "not-hard",
    ]);
  });

  it("follows the steps, whatever the name says", () => {
    const named = { ...ride(step(60, at(65))), name: "Threshold intervals" };
    expect(effortOf(named, PROVISIONAL_THRESHOLDS)).toBe("not-hard");
  });

  it("uses the stated effort of a ride without steps, and names an event or an unknown", () => {
    const efforts = [
      session({ role: "group-ride", statedEffort: "hard" }),
      session({ role: "group-ride", statedEffort: "easy" }),
      session({ role: "event" }),
      session({ role: "group-ride" }),
    ].map((each) => effortOf(each, PROVISIONAL_THRESHOLDS));
    expect(efforts).toEqual(["hard", "not-hard", "event", "unknown"]);
  });

  it.each(GOLDENS)("sorts today's session names correctly in %s", (name) => {
    const byName = new Map<string, Set<string>>();
    for (const each of planOf(golden(name)).weeks.flatMap((week) => week.sessions))
      byName.set(
        each.name,
        (byName.get(each.name) ?? new Set()).add(effortOf(each, PROVISIONAL_THRESHOLDS)),
      );
    expect([...(byName.get("Controlled effort") ?? [])]).toEqual(["hard"]);
    for (const easy of ["Endurance ride", "Easy ride", "Long ride"])
      if (byName.has(easy)) expect([...(byName.get(easy) ?? [])], easy).toEqual(["not-hard"]);
    expect(byName.has("Endurance ride") && byName.has("Long ride")).toBe(true);
  });

  it("calls the fitness test hard from its steps", () => {
    const draft = buildCreationDraft(v2Input({ overrides: { ftp: { kind: "test-first" } } }));
    if (draft.kind !== "draft") throw new Error("The builder gave no plan.");
    const tests = planOf(draft)
      .weeks.flatMap((week) => week.sessions)
      .filter(({ role }) => role === "fitness-test");
    expect(tests.length).toBeGreaterThan(0);
    for (const test of tests) expect(effortOf(test, PROVISIONAL_THRESHOLDS)).toBe("hard");
    expect(hardMinutesOf(tests[0].steps ?? [], PROVISIONAL_THRESHOLDS)).toBeGreaterThanOrEqual(20);
  });
});

describe("the load estimate", () => {
  const load = (each: PlanSession) => loadOf(each, PROVISIONAL_THRESHOLDS).load;

  it("gives an hour at threshold power 100", () => {
    expect(load(ride(step(60, at(100))))).toBeCloseTo(100, 6);
    expect(load(ride(step(120, at(70))))).toBeCloseTo(98, 6);
  });

  it("counts intervals above the same average power ridden steadily", () => {
    const intervals = ride(step(30, at(110)), step(30, at(50)));
    expect(load(intervals)).toBeGreaterThan(load(ride(step(60, at(80)))) + 10);
  });

  it("raises power to the fourth before it takes the average", () => {
    const average = (30 * 110 ** 4 + 30 * 50 ** 4) / 60;
    expect(load(ride(step(30, at(110)), step(30, at(50))))).toBeCloseTo(average ** 0.5 / 100, 6);
  });

  it("weighs power by the exponent in the thresholds", () => {
    const { weightedPowerExponent } = PROVISIONAL_THRESHOLDS.intensity;
    const thresholds = {
      ...PROVISIONAL_THRESHOLDS,
      intensity: {
        ...PROVISIONAL_THRESHOLDS.intensity,
        weightedPowerExponent: { ...weightedPowerExponent, value: 1 },
      },
    };
    const intervals = ride(step(30, at(110)), step(30, at(50)));
    expect(loadOf(intervals, thresholds).load).toBeCloseTo(64, 6);
  });

  it("treats a ramp like the small steady steps it is made of", () => {
    const ramp = ride(step(60, { kind: "ramp", from: 50, to: 100 }));
    const stairs = ride(
      ...Array.from({ length: 600 }, (_, index) => step(0.1, at(50 + (index + 0.5) / 12))),
    );
    expect(load(ramp)).toBeCloseTo(load(stairs), 2);
  });

  it("says when a ride without steps is only an estimate", () => {
    const hard = loadOf(session({ statedEffort: "hard" }), PROVISIONAL_THRESHOLDS);
    const easy = loadOf(session({ statedEffort: "easy" }), PROVISIONAL_THRESHOLDS);
    expect([hard.estimated, easy.estimated]).toEqual([true, true]);
    expect(hard.load).toBeGreaterThan(easy.load);
    expect(load(session({ role: "event" }))).toBeGreaterThan(easy.load);
    expect(loadOf(ride(step(60, at(65))), PROVISIONAL_THRESHOLDS).estimated).toBe(false);
  });
});
