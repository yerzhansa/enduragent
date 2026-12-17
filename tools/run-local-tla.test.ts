import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { discoverModelSuites, selectAffectedSuites } from "./run-local-tla.js";

const REPO_ROOT = resolve(import.meta.dirname, "..");

describe("tools/run-local-tla", () => {
  it("discovers all 14 TLA+ model suites covering 35 models in verification/models", () => {
    const suites = discoverModelSuites(REPO_ROOT);
    expect(suites.length).toBeGreaterThanOrEqual(14);
    const totalModels = suites.reduce((sum, suite) => sum + suite.tlaCount, 0);
    expect(totalModels).toBeGreaterThanOrEqual(35);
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

  it("maps fallback suites without coverage.json to their covered subsystems", () => {
    const suites = discoverModelSuites(REPO_ROOT);
    const calendarHit = selectAffectedSuites(suites, [
      "apps/desktop-renderer/src/calendar/workout-actions.ts",
    ]);
    expect(calendarHit.map((item) => item.suite.name)).toContain("verify-calendar-machines");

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
