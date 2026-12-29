import { dateAfter, datesOf, daysFrom, DAYS_IN_A_WEEK, holdsDate } from "../civil-date.js";
import { judged, notApplicable, notMeasurable, sessionPlace } from "../outcome.js";
import type { AthleteCard } from "../athlete.js";
import type { CheckResult, PlanCheck, Violation } from "../result.js";
import { exceeds, reaches, shownOutside } from "./amounts.js";
import { plannedSessionsIn } from "./key-sessions.js";
import { longRideIn, needsLongRides } from "./long-ride.js";
import { planFactsOf } from "./plan-facts.js";
import { DAY_OF_EACH_RIDE } from "./race-weeks.js";
import { roomForALongRide } from "./room.js";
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
    "For a long event, an endurance goal or a climbing goal, the long ride of each block grows by 10 percent or 15 minutes a loading week, whichever is less, or up to the longest ride the athlete has time for.",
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
      const [first] = rides;
      const full =
        (roomForALongRide(last.week, athlete, thresholds) * atHoursLimitFrom.value) / 100;
      const steps = rides.length - 1;
      const { minutes } = first.ride;
      const byPercent = minutes * (1 + longRideGrowthFrom.value / 100) ** steps;
      const byMinutes = minutes + longRideStepFrom.value * steps;
      const isFull = reaches(minutes, full);
      return isFull ? [] : [{ first, last, atLeast: Math.min(byPercent, byMinutes, full) }];
    });
    if (spans.length === 0)
      return notApplicable("No block of two or more loading weeks has room for a longer ride.");
    const violations = spans.flatMap(({ first, last, atLeast }): Violation[] => {
      if (reaches(last.ride.minutes, atLeast)) return [];
      return [
        {
          place: sessionPlace(last.week, last.ride),
          problem: `the long ride has grown too little since week ${first.week.number}, when it was ${first.ride.minutes} minutes`,
          ...shownOutside(last.ride.minutes, { atLeast }),
          unit: longRideStepFrom.unit,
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
  statement:
    "Before a long event, the longest ride is 14 to 21 days before the event. It may be earlier when days off or limits leave too little room in those days and the longest ride there fills that room.",
  run: (plan, athlete, thresholds) => {
    const other = notAboutLongRides(athlete);
    if (other !== null) return other;
    const { eventDate, weeks } = planFactsOf(plan, athlete, thresholds);
    if (eventDate === null) return notApplicable("The plan does not lead to an event.");
    const { longRidePeakFrom, longRidePeakUpTo, atHoursLimitFrom } = thresholds.quality;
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
    const lastDays = {
      start: dateAfter(eventDate, -longRidePeakUpTo.value),
      end: dateAfter(eventDate, -longRidePeakFrom.value),
    };
    const startsOfSevenDays = datesOf({
      start: lastDays.start,
      end: dateAfter(lastDays.end, 1 - DAYS_IN_A_WEEK),
    });
    const room = Math.max(
      ...startsOfSevenDays.map((start) => {
        const sevenDays = { start, end: dateAfter(start, DAYS_IN_A_WEEK - 1) };
        return roomForALongRide(sevenDays, athlete, thresholds);
      }),
    );
    const longestThere = Math.max(
      0,
      ...weeks
        .flatMap(({ week }) => plannedSessionsIn(week, athlete))
        .filter(({ date }) => holdsDate(lastDays, date))
        .map(({ minutes }) => minutes),
    );
    const isFull = reaches(longestThere * 100, room * atHoursLimitFrom.value);
    if (exceeds(measured, longRidePeakUpTo.value) && exceeds(mostMinutes, room) && isFull)
      return judged([], 1);
    return judged(
      [
        {
          place: sessionPlace(longest.week, longest.ride),
          problem: `the last of the longest rides is too ${measured < longRidePeakFrom.value ? "close to" : "far from"} the event, counted in days before it`,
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
