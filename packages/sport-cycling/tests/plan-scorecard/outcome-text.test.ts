import { describe, expect, it } from "vitest";
import { judged, measuredText } from "../../src/plan-scorecard/outcome.js";

describe("the text of a measured distance", () => {
  it.each([
    [0.7092662887359751, 0.25, "measured 0.709, expected at most 0.25"],
    [0.5, 0.25, "measured 0.5, expected at most 0.25"],
    [0.25, 0.25, "measured 0.25, expected at most 0.25"],
    [0.25000412, 0.25, "measured 0.250004, expected at most 0.25"],
    [0.2500000000412, 0.25, "measured 0.2500000000412, expected at most 0.25"],
  ])("is short for %s, and never looks like the limit it misses", (measured, atMost, text) => {
    expect(measuredText({ measured, expected: { atMost }, unit: "ratio" })).toBe(text);
  });
});

describe("a check that finds nothing wrong", () => {
  it("says how much it compared", () => {
    expect(judged([], 3)).toEqual({ result: "pass", measures: { compared: 3 } });
  });
});
