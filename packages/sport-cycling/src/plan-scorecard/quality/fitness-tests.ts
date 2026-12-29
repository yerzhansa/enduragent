import type { AthleteCard } from "../athlete.js";
import { daysFrom, DAYS_IN_A_WEEK } from "../civil-date.js";
import { eventDateIn } from "../day-limits.js";
import { hardSessionTypeOf } from "../hard-session-type.js";
import { judged, notApplicable, sessionPlace, weekPlace } from "../outcome.js";
import type { ScorecardPlan } from "../plan.js";
import type { PlanCheck, Violation } from "../result.js";
import { isAthletesOwn, sessionsOf, type PlacedSession } from "../sessions.js";
import type { Thresholds } from "../thresholds/index.js";
import { leavesPlacesForHardRides, NO_PLACE_FOR_HARD_RIDES, planFactsOf } from "./plan-facts.js";
import { DAY_OF_EACH_RIDE } from "./race-weeks.js";

function testsIn(
  plan: ScorecardPlan,
  athlete: AthleteCard,
  thresholds: Thresholds,
): PlacedSession[] {
  return sessionsOf(plan).filter(
    ({ session }) =>
      !isAthletesOwn(session, athlete) &&
      (session.role === "fitness-test" || hardSessionTypeOf(session, thresholds) === "test"),
  );
}

const ESTIMATES = "estimates of the athlete's fitness, which can take the place of a test";

export const testsOftenEnough: PlanCheck = {
  id: "tests-often-enough",
  tier: "quality",
  safety: false,
  statement:
    "A plan longer than 8 weeks tests or estimates the athlete's fitness every 4 to 8 weeks, counted from its start and to its end, when the athlete's answers leave a place for a hard ride. The plan format holds no estimates, so the check can prove only that tests come too soon after each other. Tests in one week count as one.",
  run: (plan, athlete, thresholds) => {
    const { weeksBetweenTestsFrom, weeksBetweenTestsUpTo } = thresholds.quality;
    const testWeeks = new Set(testsIn(plan, athlete, thresholds).map(({ week }) => week));
    const tested = plan.weeks.filter((week) => testWeeks.has(week));
    const length = plan.weeks.length;
    if (length <= weeksBetweenTestsUpTo.value && tested.length < 2)
      return notApplicable(`The plan is not longer than ${weeksBetweenTestsUpTo.value} weeks.`);
    if (!leavesPlacesForHardRides(planFactsOf(plan, athlete, thresholds).weeks, thresholds))
      return notApplicable(NO_PLACE_FOR_HARD_RIDES);
    const points = [0, ...tested.map((week) => plan.weeks.indexOf(week) + 1), length];
    const gaps = points.slice(1).map((week, index) => week - points[index]);
    const { value, unit, source } = weeksBetweenTestsFrom;
    const violations = tested.slice(1).flatMap((week, index): Violation[] => {
      const measured = gaps[index + 1];
      if (measured >= value) return [];
      return [
        {
          place: weekPlace(week),
          problem: "the fitness test comes too soon after the one before it",
          measured,
          expected: { atLeast: value },
          unit,
          source,
        },
      ];
    });
    const hasLongGap = gaps.some((gap) => gap > weeksBetweenTestsUpTo.value);
    return judged(violations, gaps.length, hasLongGap ? ESTIMATES : null);
  },
};

export const noTestBeforeEvent: PlanCheck = {
  id: "no-test-before-event",
  tier: "quality",
  safety: false,
  statement: "No fitness test is less than 10 days before the event.",
  run: (plan, athlete, thresholds) => {
    const eventDate = eventDateIn(plan, athlete);
    if (eventDate === null) return notApplicable("The plan does not lead to an event.");
    const tests = testsIn(plan, athlete, thresholds);
    if (tests.length === 0) return notApplicable("The plan has no fitness test.");
    const { value, unit, source } = thresholds.quality.daysWithoutTestBeforeEvent;
    const violations = tests.flatMap(({ week, session }): Violation[] => {
      const measured = daysFrom(session.date ?? week.start, eventDate);
      if (measured >= value) return [];
      return [
        {
          place: sessionPlace(week, session),
          problem: "the fitness test is too close to the event, counted in days before it",
          measured,
          expected: { atLeast: value },
          unit,
          source,
        },
      ];
    });
    const isUnclear = tests.some(
      ({ week, session }) =>
        session.date === null &&
        daysFrom(week.start, eventDate) >= value &&
        daysFrom(week.start, eventDate) - (DAYS_IN_A_WEEK - 1) < value,
    );
    return judged(violations, tests.length, isUnclear ? DAY_OF_EACH_RIDE : null);
  },
};
