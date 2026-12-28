import { judged, notApplicable, notMeasurable, sessionPlace } from "../outcome.js";
import type { PlanCheck, Violation } from "../result.js";
import { changePercent, exceeds, shownPercent } from "./amounts.js";
import { isBackFromTimeOff } from "./first-week-fits.js";
import { longRideIn } from "./long-ride.js";
import { planFactsOf } from "./plan-facts.js";

export const longRideStart: PlanCheck = {
  id: "long-ride-start",
  tier: "quality",
  safety: false,
  statement:
    "The longest ride of the first week is at most 110 percent of the athlete's longest ride in the last 30 days.",
  run: (plan, athlete, thresholds) => {
    const [first] = planFactsOf(plan, athlete, thresholds).weeks.filter(
      ({ week }) => longRideIn(week, athlete) !== null,
    );
    const ride = first === undefined ? null : longRideIn(first.week, athlete);
    if (first === undefined || ride === null) return notApplicable("The plan has no rides.");
    if (isBackFromTimeOff(athlete))
      return notMeasurable("the athlete's longest ride before the time off");
    const { longestRecentRideMinutes: recent } = athlete;
    if (recent === undefined || recent === 0)
      return notMeasurable("the athlete's longest ride in the last 30 days");
    const { value, unit, source } = thresholds.quality.longRideStartUpTo;
    const share = (ride.minutes * 100) / recent;
    if (!exceeds(share, value)) return judged([], 1);
    return judged(
      [
        {
          place: sessionPlace(first.week, ride),
          problem: "the first long ride is too long for the athlete's recent rides",
          measured: shownPercent(share),
          expected: { atMost: value },
          unit,
          source,
        },
      ],
      1,
    );
  },
};

export const longRideJump: PlanCheck = {
  id: "long-ride-jump",
  tier: "quality",
  safety: false,
  statement:
    "The longest ride of a week is at most 15 percent, or 30 minutes, longer than the longest ride of any week before it.",
  run: (plan, athlete, thresholds) => {
    const { longRideGrowthUpTo, longRideStepUpTo } = thresholds.quality;
    const rides = planFactsOf(plan, athlete, thresholds)
      .weeks.filter(({ isCutByDatedLimit }) => !isCutByDatedLimit)
      .flatMap(({ week }) => {
        const ride = longRideIn(week, athlete);
        return ride === null ? [] : [{ week, ride }];
      });
    if (rides.length < 2) return notApplicable("The plan has fewer than two weeks with a ride.");
    const violations = rides.slice(1).flatMap(({ week, ride }, index): Violation[] => {
      const longest = Math.max(...rides.slice(0, index + 1).map((each) => each.ride.minutes));
      const growth = changePercent(longest, ride.minutes);
      const isBigStep =
        exceeds(growth, longRideGrowthUpTo.value) &&
        exceeds(ride.minutes - longest, longRideStepUpTo.value);
      if (!isBigStep) return [];
      return [
        {
          place: sessionPlace(week, ride),
          problem: `the ride jumps above the longest ride so far, ${longest} minutes`,
          measured: shownPercent(growth),
          expected: { atMost: longRideGrowthUpTo.value },
          unit: longRideGrowthUpTo.unit,
          source: longRideGrowthUpTo.source,
        },
      ];
    });
    return judged(violations, rides.length - 1);
  },
};
