import { describe, expect, it } from "vitest";
import { LARGE_JUMPS } from "./jump-list.js";
import { listedIn } from "./list-file.js";
import { PAIR_FAILURES } from "./pair-list.js";
import { shownPair } from "./show-pair.js";

describe("the command that shows both plans of a pair", () => {
  it("takes a line of the failure list and shows the inputs, the results and the weeks", () => {
    const [line] = listedIn(PAIR_FAILURES);
    const [athlete, edit, rule] = line.split(" | ");
    const shown = shownPair(line) ?? [];
    expect(shown[0]).toContain(athlete);
    expect(shown[0]).toContain(edit.slice(0, edit.indexOf(": ")));
    expect(shown[1]).toMatch(/^Input before: \{.+\}$/u);
    expect(shown[2]).toMatch(/^Input after: \{.+\}$/u);
    expect(shown).toContain(`${rule.split(", ")[0]}: fail`);
    expect(shown).toContain("  before");
    expect(shown).toContain("  after");
    expect(shown.some((each) => /^ {4}\w+day \d{4}-\d{2}-\d{2}: .+ min \(.+\)$/u.test(each))).toBe(
      true,
    );
  });

  it("takes a line of the jump list, also one where a side has no plan", () => {
    const lines = listedIn(LARGE_JUMPS).filter((line) => !line.endsWith(" | count"));
    const withoutPlan = lines.find((line) => line.includes("no plan after")) ?? "";
    const jump = lines.find((line) => line.includes("load-shape")) ?? "";
    expect(shownPair(withoutPlan)).toContain("    no plan");
    expect(shownPair(jump)).toContain("small-step-small-change: fail");
  });

  it("finds nothing for another name", () => {
    expect(shownPair("random 999 | week.weeklyHoursLimit: twice the hours")).toBeNull();
    expect(shownPair("random 1 | week.weeklyHoursLimit: no such edit")).toBeNull();
    expect(shownPair("week.weeklyHoursLimit | nobody | 6 hours to 6.5 hours")).toBeNull();
    expect(shownPair("")).toBeNull();
  });
});
