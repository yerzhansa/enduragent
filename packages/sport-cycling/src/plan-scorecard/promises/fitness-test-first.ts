import type { AthleteCard } from "../athlete.js";
import { datesOf, daysFrom, mondayOf, weekdayOf } from "../civil-date.js";
import { blockedBy, eventDateIn, hardBlockedBy, minutesLimitOn } from "../day-limits.js";
import { hardSessionTypeOf } from "../hard-session-type.js";
import { effortOf } from "../intensity.js";
import {
  appPromise,
  judged,
  notApplicable,
  notMeasurable,
  sessionPlace,
  weekPlace,
} from "../outcome.js";
import type { PlanWeek, ScorecardPlan } from "../plan.js";
import type { EvidenceSource, PlanCheck, Violation } from "../result.js";
import {
  datedSessionsOf,
  isAthletesOwn,
  minutesOf,
  sessionsOf,
  type DatedSession,
  type PlacedSession,
} from "../sessions.js";
import type { Thresholds } from "../thresholds/index.js";

const PROMISE = appPromise("ftp-test.test.ts");
const TEST_FIRST: EvidenceSource = { kind: "athlete-answer", answer: "a fitness test first" };
const NO_TEST: EvidenceSource = { kind: "athlete-answer", answer: "no fitness test" };

interface TestDay {
  readonly week: PlanWeek;
  readonly date: string;
}

function mayTestOn(date: string, athlete: AthleteCard, testMinutes: number): boolean {
  const { rideDays, longestRideMinutes } = athlete;
  const limit = minutesLimitOn(athlete, date)?.minutes ?? longestRideMinutes;
  return (
    (rideDays.kind === "flexible" || rideDays.weekdays.includes(weekdayOf(date))) &&
    blockedBy(athlete, date) === null &&
    hardBlockedBy(athlete, date) === null &&
    Math.min(limit, longestRideMinutes) >= testMinutes
  );
}

function firstDayForATest(
  plan: ScorecardPlan,
  athlete: AthleteCard,
  thresholds: Thresholds,
): TestDay | null {
  const { promises } = thresholds;
  const eventDate = eventDateIn(plan, athlete);
  const dated = datedSessionsOf(plan);
  const own = dated.filter(({ session }) => isAthletesOwn(session, athlete));
  const isApart = (date: string) =>
    own
      .filter(({ session }) => effortOf(session, thresholds) === "hard")
      .every(
        (ride) => Math.abs(daysFrom(ride.date, date)) >= promises.daysBetweenHardSessions.value,
      );
  const isBeforeTheTest = (ride: DatedSession, week: PlanWeek) =>
    ride.week.number < week.number || (ride.week === week && own.includes(ride));
  const hasRoom = (date: string, week: PlanWeek) =>
    dated.filter((ride) => mondayOf(ride.date) === mondayOf(date) && isBeforeTheTest(ride, week))
      .length < promises.mostRidesPerWeek.value;

  for (const week of plan.weeks) {
    const reserved = own.filter((ride) => ride.week === week);
    const testMinutes = promises.fitnessTestMinutes.value;
    const minutesLeft =
      athlete.weeklyMinutesLimit - minutesOf(reserved.map(({ session }) => session));
    const date = datesOf(week).find(
      (day) =>
        minutesLeft >= testMinutes &&
        mayTestOn(day, athlete, testMinutes) &&
        (eventDate === null || daysFrom(day, eventDate) >= promises.daysFromTestToEvent.value) &&
        !reserved.some((ride) => ride.date === day) &&
        isApart(day) &&
        hasRoom(day, week),
    );
    if (date !== undefined) return { week, date };
  }
  return null;
}

function wrongWith(
  test: PlacedSession,
  first: TestDay | null,
  eventDate: string | null,
  { promises }: Thresholds,
): Violation[] {
  const { week, session } = test;
  const place = sessionPlace(week, session);
  const violations: Violation[] = [];
  const { fitnessTestMinutes, daysFromTestToEvent } = promises;
  if (session.minutes !== fitnessTestMinutes.value)
    violations.push({
      place,
      problem: "the fitness test was made shorter or longer",
      measured: session.minutes,
      expected: { atLeast: fitnessTestMinutes.value, atMost: fitnessTestMinutes.value },
      unit: fitnessTestMinutes.unit,
      source: fitnessTestMinutes.source,
    });
  if (session.date === null) return violations;
  if (eventDate !== null && daysFrom(session.date, eventDate) < daysFromTestToEvent.value)
    violations.push({
      place,
      problem: "the fitness test is too close to the event, counted in days before it",
      measured: daysFrom(session.date, eventDate),
      expected: { atLeast: daysFromTestToEvent.value },
      unit: daysFromTestToEvent.unit,
      source: daysFromTestToEvent.source,
    });
  if (first !== null && session.date > first.date)
    violations.push({
      place,
      problem: `the fitness test is late, counted in days after ${first.date}, the first day that can hold it`,
      measured: daysFrom(first.date, session.date),
      expected: { atMost: 0 },
      unit: "days",
      source: PROMISE,
    });
  return violations;
}

export const fitnessTestFirst: PlanCheck = {
  id: "fitness-test-first",
  tier: "promise",
  safety: false,
  statement:
    "An athlete who wants to test first gets one whole fitness test on the first day that can hold it and never in the last days before the event; nobody else gets a test.",
  run: (plan, athlete, thresholds) => {
    const { testFirst } = athlete;
    if (testFirst === undefined) return notMeasurable("whether the athlete wants to test first");
    const tests = sessionsOf(plan).filter(
      ({ session }) => hardSessionTypeOf(session, thresholds) === "test",
    );
    const first = testFirst ? firstDayForATest(plan, athlete, thresholds) : null;
    if (testFirst && first === null && tests.length === 0)
      return notApplicable("No day of the plan can hold a fitness test.");

    const allowed = testFirst ? 1 : 0;
    const violations = tests.slice(allowed).map(({ week, session }): Violation => ({
      place: sessionPlace(week, session),
      problem: "the plan holds a fitness test the athlete did not ask for",
      measured: tests.length,
      expected: { atMost: allowed },
      unit: "sessions",
      source: testFirst ? TEST_FIRST : NO_TEST,
    }));
    if (first !== null && tests.length === 0)
      violations.push({
        place: weekPlace(first.week),
        problem: `the plan holds no fitness test, and ${first.date} can hold it`,
        measured: 0,
        expected: { atLeast: 1, atMost: 1 },
        unit: "sessions",
        source: TEST_FIRST,
      });
    const eventDate = eventDateIn(plan, athlete);
    for (const test of tests.slice(0, allowed))
      violations.push(...wrongWith(test, first, eventDate, thresholds));
    const isUndated = tests.some(({ session }) => session.date === null);
    return judged(violations, 1, isUndated ? "the day of the fitness test" : null);
  },
};
