import { daysFrom, DAYS_IN_A_WEEK } from "../civil-date.js";
import { judged, notApplicable, notMeasurable, sessionPlace } from "../outcome.js";
import type { AthleteCard } from "../athlete.js";
import type { CheckResult, PlanCheck, Violation } from "../result.js";
import { exceeds, reaches, shownPercent } from "./amounts.js";
import { longRideIn, needsLongRides, roomForALongRide } from "./long-ride.js";
import { planFactsOf } from "./plan-facts.js";
import { DAY_OF_EACH_RIDE } from "./race-weeks.js";
import { EVENT_TYPE } from "./taper-size.js";

function notAboutLongRides(athlete: AthleteCard): CheckResult | null {
  const needed = needsLongRides(athlete);
  if (needed === "event-type-missing") return notMeasurable(EVENT_TYPE);
  return needed ? null : notApplicable("The athlete's goal does not depend on long rides.");
}

export const longRideGrows: PlanCheck = {
  id: "long-ride-grows",
  tier: "quality",
  safety: false,
  statement:
    "For a long event, an endurance goal or a climbing goal, the long ride of each block grows by at least 10 percent or 15 minutes a loading week, until it fills the time the athlete has.",
  run: (plan, athlete, thresholds) => {
    const other = notAboutLongRides(athlete);
    if (other !== null) return other;
    const { longRideGrowthFrom, longRideStepFrom, atHoursLimitFrom } = thresholds.quality;
    const spans = planFactsOf(plan, athlete, thresholds).blocks.flatMap((block) => {
      const rides = block.flatMap(({ week }) => {
        const ride = longRideIn(week, athlete);
        return ride === null ? [] : [{ week, ride }];
      });
      const last = rides.at(-1);
      if (rides.length < 2 || last === undefined) return [];
      const room = roomForALongRide(last.week, athlete);
      const isFull = reaches(rides[0].ride.minutes * 100, room * atHoursLimitFrom.value);
      return isFull ? [] : [{ first: rides[0].ride, last, steps: rides.length - 1 }];
    });
    if (spans.length === 0)
      return notApplicable("No block of two or more loading weeks has room for a longer ride.");
    const violations = spans.flatMap(({ first, last, steps }): Violation[] => {
      const { minutes } = last.ride;
      const growth = ((minutes / first.minutes) ** (1 / steps) - 1) * 100;
      if (
        reaches(growth, longRideGrowthFrom.value) ||
        reaches((minutes - first.minutes) / steps, longRideStepFrom.value)
      )
        return [];
      return [
        {
          place: sessionPlace(last.week, last.ride),
          problem: `the long ride grows too slowly from the start of the block, ${first.minutes} minutes`,
          measured: shownPercent(growth),
          expected: { atLeast: longRideGrowthFrom.value },
          unit: longRideGrowthFrom.unit,
          source: longRideGrowthFrom.source,
        },
      ];
    });
    return judged(violations, spans.length);
  },
};

export const longRidePeak: PlanCheck = {
  id: "long-ride-peak",
  tier: "quality",
  safety: false,
  statement: "Before a long event, the longest ride is 14 to 21 days before the event.",
  run: (plan, athlete, thresholds) => {
    const other = notAboutLongRides(athlete);
    if (other !== null) return other;
    const { eventDate, weeks } = planFactsOf(plan, athlete, thresholds);
    if (eventDate === null) return notApplicable("The plan does not lead to an event.");
    const { longRidePeakFrom, longRidePeakUpTo } = thresholds.quality;
    if (weeks.length * DAYS_IN_A_WEEK <= longRidePeakUpTo.value)
      return notApplicable("The plan is too short to place the longest ride.");
    const rides = weeks.flatMap(({ week }) => {
      const ride = longRideIn(week, athlete);
      return ride === null ? [] : [{ week, ride }];
    });
    const mostMinutes = Math.max(0, ...rides.map(({ ride }) => ride.minutes));
    const longest = rides.filter(({ ride }) => ride.minutes === mostMinutes).at(-1);
    if (longest === undefined) return notApplicable("The plan has no rides.");
    if (longest.ride.date === null) return notMeasurable(DAY_OF_EACH_RIDE);
    const measured = daysFrom(longest.ride.date, eventDate);
    if (reaches(measured, longRidePeakFrom.value) && !exceeds(measured, longRidePeakUpTo.value))
      return judged([], 1);
    return judged(
      [
        {
          place: sessionPlace(longest.week, longest.ride),
          problem: `the last of the longest rides is too ${measured < longRidePeakFrom.value ? "close to" : "far from"} the event`,
          measured,
          expected: { atLeast: longRidePeakFrom.value, atMost: longRidePeakUpTo.value },
          unit: longRidePeakFrom.unit,
          source: longRidePeakFrom.source,
        },
      ],
      1,
    );
  },
};
