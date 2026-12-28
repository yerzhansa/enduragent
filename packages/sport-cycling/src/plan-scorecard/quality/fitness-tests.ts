import type { AthleteCard } from "../athlete.js";
import { daysFrom, DAYS_IN_A_WEEK } from "../civil-date.js";
import { eventDateIn } from "../day-limits.js";
import { hardSessionTypeOf } from "../hard-session-type.js";
import { judged, notApplicable, sessionPlace, weekPlace, WHOLE_PLAN } from "../outcome.js";
import type { ScorecardPlan } from "../plan.js";
import type { PlanCheck, Violation } from "../result.js";
import { isAthletesOwn, sessionsOf, type PlacedSession } from "../sessions.js";
import type { Thresholds } from "../thresholds/index.js";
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

export const testsOftenEnough: PlanCheck = {
  id: "tests-often-enough",
  tier: "quality",
  safety: false,
  statement:
    "A plan longer than 8 weeks tests the athlete's fitness every 4 to 8 weeks, counted from its start and to its end.",
  run: (plan, athlete, thresholds) => {
    const { weeksBetweenTestsFrom, weeksBetweenTestsUpTo } = thresholds.quality;
    const tests = testsIn(plan, athlete, thresholds);
    const length = plan.weeks.length;
    if (length <= weeksBetweenTestsUpTo.value && tests.length < 2)
      return notApplicable(`The plan is not longer than ${weeksBetweenTestsUpTo.value} weeks.`);
    const points = [0, ...tests.map(({ week }) => plan.weeks.indexOf(week) + 1), length];
    const gaps = points.slice(1).map((week, index) => ({
      week,
      gap: week - points[index],
      isBetweenTests: index > 0 && index < tests.length,
    }));
    const violations = gaps.flatMap(({ week, gap, isBetweenTests }): Violation[] => {
      const isTooLong = gap > weeksBetweenTestsUpTo.value;
      if (!isTooLong && (!isBetweenTests || gap >= weeksBetweenTestsFrom.value)) return [];
      return [
        {
          place: tests.length === 0 ? WHOLE_PLAN : weekPlace(plan.weeks[week - 1]),
          problem: isTooLong
            ? "too many weeks go by without a fitness test"
            : "the fitness test comes too soon after the one before it",
          measured: gap,
          expected: { atLeast: weeksBetweenTestsFrom.value, atMost: weeksBetweenTestsUpTo.value },
          unit: weeksBetweenTestsUpTo.unit,
          source: weeksBetweenTestsUpTo.source,
        },
      ];
    });
    return judged(violations, gaps.length);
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
          problem: "the fitness test is too close to the event",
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
