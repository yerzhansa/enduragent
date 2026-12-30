import { describe, expect, it } from "vitest";
import { EXPECTED_MISSES } from "../../../src/plan-scorecard/quality/expected-misses.js";
import { QUALITY_CHECKS } from "../../../src/plan-scorecard/quality/index.js";
import { PLAN_CHECKS } from "../../../src/plan-scorecard/scorecard.js";
import { HANG_LIMIT_MS } from "../hang-limit.js";
import { FAULTS } from "./index.js";
import { newFindings } from "./new-findings.js";

const NEVER_MEASURED = [
  "first-week-hard-days",
  "long-ride-below-event-cap",
  "fitness-below-ceiling",
  "goal-in-reach",
];

const CASES = FAULTS.flatMap((fault) =>
  fault.cases.map((each) => ({ fault, each, name: `${fault.id}, ${each.strength}` })),
);

const missesOf = (faultId: string, strength: string) =>
  EXPECTED_MISSES.filter((miss) => miss.fault === faultId && miss.strength === strength);

describe("each fault trips the check that is meant to catch it", () => {
  it.each(CASES)("$name", ({ fault, each }) => {
    const found = newFindings(each);
    expect(found).toEqual(expect.arrayContaining([...each.mustFire]));
    const declared = new Set([...each.mustFire.map(({ checkId }) => checkId), ...fault.mayFire]);
    expect(found.filter(({ checkId }) => !declared.has(checkId))).toEqual([]);
    const missed = missesOf(fault.id, each.strength).map(({ checkId }) => checkId);
    expect(found.filter(({ checkId }) => missed.includes(checkId))).toEqual([]);
  });
});

describe("the table of faults is complete", () => {
  it(
    "names no side effect that never happens",
    () => {
      const unused = FAULTS.flatMap(({ id, mayFire, cases }) => {
        const sideEffects = cases.flatMap((each) =>
          newFindings(each)
            .map(({ checkId }) => checkId)
            .filter((checkId) => !each.mustFire.some((must) => must.checkId === checkId)),
        );
        return mayFire
          .filter((checkId) => !sideEffects.includes(checkId))
          .map((each) => [id, each]);
      });
      expect(unused).toEqual([]);
    },
    HANG_LIMIT_MS,
  );

  it("has a fault for every quality check that can measure something", () => {
    const caught = new Set(
      CASES.flatMap(({ each }) => each.mustFire.map(({ checkId }) => checkId)),
    );
    const untested = QUALITY_CHECKS.map(({ id }) => id).filter((id) => !caught.has(id));
    expect(untested).toEqual(NEVER_MEASURED);
  });

  it("names only checks that exist", () => {
    const ids = PLAN_CHECKS.map(({ id }) => id);
    const named = [
      ...FAULTS.flatMap(({ mayFire }) => mayFire),
      ...CASES.flatMap(({ each }) => each.mustFire.map(({ checkId }) => checkId)),
      ...EXPECTED_MISSES.map(({ checkId }) => checkId),
    ];
    expect(named.filter((id) => !ids.includes(id))).toEqual([]);
  });

  it("writes down why each strength that trips nothing is missed", () => {
    const silent = CASES.filter(({ each }) => each.mustFire.length === 0);
    const unexplained = silent.filter(
      ({ fault, each }) => missesOf(fault.id, each.strength).length === 0,
    );
    expect(unexplained.map(({ name }) => name)).toEqual([]);
  });

  it("has a case for every expected miss", () => {
    const names = CASES.map(({ name }) => name);
    const unknown = EXPECTED_MISSES.map(({ fault, strength }) => `${fault}, ${strength}`).filter(
      (name) => !names.includes(name),
    );
    expect(unknown).toEqual([]);
  });
});
