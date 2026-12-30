import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { discoverModelSuites, selectAffectedSuites } from "./run-local-tla.js";

const REPO_ROOT = resolve(import.meta.dirname, "..");

describe("tools/run-local-tla", () => {
  it("discovers all 12 TLA+ model suites covering 29 models in verification/models", () => {
    const suites = discoverModelSuites(REPO_ROOT);
    expect(suites.length).toBeGreaterThanOrEqual(12);
    const totalModels = suites.reduce((sum, suite) => sum + suite.tlaCount, 0);
    expect(totalModels).toBeGreaterThanOrEqual(29);
    expect(
      suites.every((suite) => suite.coveredFiles.length > 0 || suite.coveredPrefixes.length > 1),
    ).toBe(true);
  });

  it("selects only suites covering changed source files", () => {
    const suites = discoverModelSuites(REPO_ROOT);
    const timelineHit = selectAffectedSuites(suites, [
      "packages/coach/src/coach-timeline/cards.ts",
    ]);
    expect(timelineHit.map((item) => item.suite.name)).toEqual(["verify-desktop-coach-timeline"]);

    const untouchedHit = selectAffectedSuites(suites, ["README.md"]);
    expect(untouchedHit).toEqual([]);
  });

  it("selects a suite when its own TLA+ model or script changes", () => {
    const suites = discoverModelSuites(REPO_ROOT);
    const selfHit = selectAffectedSuites(suites, [
      "verification/models/verify-update-download/model/UpdateDownload.tla",
    ]);
    expect(selfHit.map((item) => item.suite.name)).toEqual(["verify-update-download"]);
  });

  it("selects the six suites of the shared runner when a file of that runner changes", () => {
    const suites = discoverModelSuites(REPO_ROOT);
    const sharedRunnerSuites = [
      "verify-calendar-life-happened",
      "verify-calendar-wiring",
      "verify-coach-runtime",
      "verify-desktop-coach-timeline",
      "verify-workout-change-sets",
      "verify-workout-preparation-turns",
    ];
    for (const file of ["verification/run-model.ts", "verification/run-model/tlc.ts"]) {
      const hit = selectAffectedSuites(suites, [file]);
      expect(hit.map((item) => item.suite.name)).toEqual(sharedRunnerSuites);
    }
    expect(selectAffectedSuites(suites, ["verification/run-model.test.ts"])).toEqual([]);
  });

  it("maps fallback suites without coverage.json to their covered subsystems", () => {
    const suites = discoverModelSuites(REPO_ROOT);
    const coachChangeHit = selectAffectedSuites(suites, ["packages/core/src/runtime-config.ts"]);
    expect(coachChangeHit.map((item) => item.suite.name)).toContain("verify-coach-change");

    const chatHit = selectAffectedSuites(suites, ["packages/coach/src/desktop-chat/sender.ts"]);
    expect(chatHit.map((item) => item.suite.name)).toContain("verify-desktop-chat");

    const ledgerHit = selectAffectedSuites(suites, [
      "packages/coach/src/custom-workouts/ledger.ts",
    ]);
    expect(ledgerHit.map((item) => item.suite.name)).toContain("verify-desktop-chat");
  });
});
