import { judged, notApplicable, notMeasurable, sessionPlace } from "../outcome.js";
import type { PlanCheck, Violation } from "../result.js";
import { exceeds, shownOutside } from "./amounts.js";
import { isBackFromTimeOff } from "./recent-riding.js";
import { longRideIn } from "./long-ride.js";
import { planFactsOf } from "./plan-facts.js";
import { roomForALongRide } from "./room.js";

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
          problem: "the first long ride is too big a share of the athlete's longest recent ride",
          ...shownOutside(share, { atMost: value }),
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
    "The longest ride of a week is at most 15 percent or 30 minutes, whichever is more, longer than the longest ride of the weeks before it. When days off or limits left every earlier week less room for a long ride, the difference is added to the rides of those weeks.",
  run: (plan, athlete, thresholds) => {
    const { longRideGrowthUpTo, longRideStepUpTo } = thresholds.quality;
    const rides = planFactsOf(plan, athlete, thresholds).weeks.flatMap((facts) => {
      const ride = longRideIn(facts.week, athlete);
      if (ride === null) return [];
      return [{ week: facts.week, ride, room: roomForALongRide(facts.week, athlete, thresholds) }];
    });
    const compared = rides.slice(1).map(({ week, ride, room }, index) => {
      const before = rides.slice(0, index + 1);
      const most = Math.min(ride.minutes, room);
      const takenByLimits = before.map((each) => Math.max(0, most - each.room));
      const wereAllCut = takenByLimits.every((minutes) => minutes > 0);
      const longestWith = (added: readonly number[]) =>
        Math.max(...before.map((each, earlier) => each.ride.minutes + added[earlier]));
      const longest = longestWith(before.map(() => 0));
      return {
        week,
        ride,
        longest,
        comparedWith: wereAllCut ? longestWith(takenByLimits) : longest,
      };
    });
    if (compared.length === 0) return notApplicable("The plan has no two weeks to compare.");
    const violations = compared.flatMap(({ week, ride, longest, comparedWith }): Violation[] => {
      const atMost = Math.max(
        comparedWith * (1 + longRideGrowthUpTo.value / 100),
        comparedWith + longRideStepUpTo.value,
      );
      if (!exceeds(ride.minutes, atMost)) return [];
      return [
        {
          place: sessionPlace(week, ride),
          problem: `the ride jumps above the longest ride so far, ${longest} minutes`,
          ...shownOutside(ride.minutes, { atMost }),
          unit: longRideStepUpTo.unit,
          source: longRideGrowthUpTo.source,
        },
      ];
    });
    return judged(violations, compared.length);
  },
};
