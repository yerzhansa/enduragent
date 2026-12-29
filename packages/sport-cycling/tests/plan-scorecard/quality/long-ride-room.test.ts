import { describe, expect, it } from "vitest";
import { eventRide, SUNDAY } from "../plans/written-plan.js";
import {
  daysOff,
  easy,
  groupRide,
  groupRideRule,
  intervals,
  long,
  resultOf,
  riders,
} from "./run-check.js";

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

describe("the longest ride before a century, next to a weekly group ride", () => {
  const CLUB = groupRide(SUNDAY, 120);
  const weeksWith = (peak: number, minutesInTheWindow: number, sundayOff?: string) => {
    const longRides = [180, 195, peak, 120, 150, 165, minutesInTheWindow, 90];
    const training = longRides.map((minutes) => [easy(minutes), CLUB]);
    return riders([...training, [easy(60), eventRide(SUNDAY, "Synthetic Century", 330)]], {
      goal: { kind: "event", date: "1999-03-07" },
      eventType: "century",
      weeklyMinutesLimit: 420,
      rules: [groupRideRule(SUNDAY, 120), ...(sundayOff === undefined ? [] : [daysOff(sundayOff)])],
    });
  };

  it("may not be 43 days early, because only one group ride falls in each week", () => {
    expect(resultOf("long-ride-peak", weeksWith(210, 175))).toBe("fail 3");
    expect(resultOf("long-ride-peak", weeksWith(210, 210))).toBe("pass");
  });

  it("may be early when the ride in the window fills the week next to the group ride", () => {
    expect(resultOf("long-ride-peak", weeksWith(310, 290))).toBe("pass");
    expect(resultOf("long-ride-peak", weeksWith(310, 280))).toBe("fail 3");
  });

  it("may not be early when a day in the window has room for it", () => {
    expect(resultOf("long-ride-peak", weeksWith(300, 290))).toBe("fail 3");
  });

  it("may not be early when the group ride of one Sunday in the window falls away", () => {
    const [firstSunday, lastSunday] = ["1999-02-14", "1999-02-21"];
    expect(resultOf("long-ride-peak", weeksWith(310, 290, firstSunday))).toBe("fail 3");
    expect(resultOf("long-ride-peak", weeksWith(310, 290, lastSunday))).toBe("fail 3");
  });
});
