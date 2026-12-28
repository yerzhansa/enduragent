import { describe, expect, it } from "vitest";
import { intervals, long, resultOf, riders } from "./run-check.js";

const longRides = (minutes: readonly number[], longestRideMinutes: number) =>
  riders(
    minutes.map((each) => [intervals(3, 12, 91), long(each)]),
    { longestRideMinutes, goal: { kind: "focus", focus: "endurance", weeks: minutes.length } },
  );

describe("a long ride that reaches the most the athlete can ride", () => {
  it.each([
    [160, 175, 180],
    [165, 180, 180],
    [170, 180, 180],
  ])("has grown enough at %i, %i and %i minutes", (...minutes) => {
    expect(resultOf("long-ride-grows", longRides(minutes, 180))).toBe("pass");
  });

  it("has to come within 95 percent of it", () => {
    expect(resultOf("long-ride-grows", longRides([150, 160, 171], 180))).toBe("pass");
    expect(resultOf("long-ride-grows", longRides([150, 160, 170], 180))).toBe("fail 3");
  });

  it("has to grow as far as the rule asks when the room is larger", () => {
    expect(resultOf("long-ride-grows", longRides([150, 165, 180], 240))).toBe("pass");
    expect(resultOf("long-ride-grows", longRides([150, 160, 170], 240))).toBe("fail 3");
  });
});
