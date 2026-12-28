import type { AthleteCard } from "../../../src/plan-scorecard/athlete.js";
import type { PlanWeek, ScorecardPlan } from "../../../src/plan-scorecard/plan.js";
import { THURSDAY } from "../plans/written-plan.js";
import {
  fires,
  inSessions,
  inWeeks,
  isEvent,
  isKeySession,
  isTest,
  isVo2max,
  longer,
  longerWeeks,
  planned,
  riddenEasily,
  weekOf,
  withPower,
  withRide,
  withSteps,
  type Fault,
} from "./fault.js";
import { ftpTest, PROVING_PLAN } from "./proving-plan.js";

const RACE_WEEK = 12;
const FRIDAY = 5;

const trainingMinutes = (week: number) =>
  weekOf(week)
    .sessions.filter((session) => !isEvent(session))
    .reduce((sum, { minutes }) => sum + minutes, 0);

const withCutGivenBack = (share: number): ScorecardPlan =>
  [11, RACE_WEEK].reduce<ScorecardPlan>((plan, week) => {
    const minutes = trainingMinutes(week);
    const factor = (minutes + (trainingMinutes(10) - minutes) * share) / minutes;
    return inSessions([week], (session) => longer(session, factor), plan);
  }, PROVING_PLAN.plan);

const softerRaceWeek = (points: number): ScorecardPlan =>
  inSessions([RACE_WEEK], (session) =>
    isKeySession(session)
      ? withPower(session, (percent) => (percent > 75 ? percent - points : percent))
      : session,
  );

const joined =
  (isJoined: (index: number) => boolean) =>
  (week: PlanWeek): PlanWeek => {
    const training = week.sessions.filter((session) => !isEvent(session));
    const together = training.filter((_, index) => isJoined(index));
    const last = together.at(-1);
    if (last === undefined) return week;
    const ride = withSteps(
      last,
      together.flatMap(({ steps }) => steps ?? []),
    );
    const others = week.sessions.filter((session) => !together.includes(session));
    return {
      ...week,
      sessions: [...others.filter((each) => !isEvent(each)), ride, ...others.filter(isEvent)],
    };
  };

const TAPER: readonly Fault[] = [
  {
    id: "smaller-taper",
    breaks: "The last two weeks get back part of the riding that the taper took away.",
    mayFire: [
      "labels-match-content",
      "recovery-weeks-exist",
      "long-ride-peak",
      "long-ride-jump",
      "long-ride-grows",
      "load-rises",
      "load-ramp",
      "weekly-hours",
      "weeks-not-copied",
      "key-sessions-progress",
      "phases-differ",
    ],
    cases: [
      { strength: "a quarter", broken: planned(withCutGivenBack(0.25)), mustFire: [] },
      {
        strength: "half",
        broken: planned(withCutGivenBack(0.5)),
        mustFire: fires("taper-cut", RACE_WEEK),
      },
      {
        strength: "all of it",
        broken: planned(withCutGivenBack(1)),
        mustFire: fires("taper-cut", RACE_WEEK),
      },
    ],
  },
  {
    id: "deeper-taper",
    breaks: "The rides of the race week get even shorter.",
    mayFire: [],
    cases: [
      { strength: "5 percent less", broken: planned(longerWeeks([12], 0.95)), mustFire: [] },
      {
        strength: "25 percent less",
        broken: planned(longerWeeks([12], 0.75)),
        mustFire: fires("taper-cut", RACE_WEEK),
      },
    ],
  },
  {
    id: "softer-taper",
    breaks: "The race week keeps its cut but loses its hard work.",
    mayFire: [],
    cases: [
      { strength: "5 points lower", broken: planned(softerRaceWeek(5)), mustFire: [] },
      {
        strength: "10 points lower",
        broken: planned(softerRaceWeek(10)),
        mustFire: fires("taper-keeps-intensity", RACE_WEEK),
      },
      {
        strength: "easy rides only",
        broken: planned(
          inSessions([RACE_WEEK], (session) =>
            isKeySession(session) ? riddenEasily(session) : session,
          ),
        ),
        mustFire: fires("taper-keeps-intensity", RACE_WEEK),
      },
    ],
  },
  {
    id: "earlier-taper",
    breaks: "The easier weeks before the event start a week too early.",
    mayFire: [
      "taper-cut",
      "load-rises",
      "long-ride-peak",
      "long-ride-grows",
      "key-sessions-progress",
      "weeks-not-copied",
      "phases-differ",
    ],
    cases: [
      {
        strength: "one week 10 percent lighter",
        broken: planned(longerWeeks([10], 0.9)),
        mustFire: [],
      },
      {
        strength: "one week 40 percent lighter",
        broken: planned(longerWeeks([10], 0.6)),
        mustFire: fires("taper-length", 10),
      },
    ],
  },
  {
    id: "fewer-taper-rides",
    breaks: "The race week keeps its minutes in fewer rides.",
    mayFire: [],
    cases: [
      {
        strength: "one ride fewer",
        broken: planned(
          inWeeks(
            [RACE_WEEK],
            joined((index) => index < 2),
          ),
        ),
        mustFire: [],
      },
      {
        strength: "two rides fewer",
        broken: planned(
          inWeeks(
            [RACE_WEEK],
            joined(() => true),
          ),
        ),
        mustFire: fires("taper-keeps-rides", RACE_WEEK),
      },
    ],
  },
];

const withTestInstead = (week: number, weekday: 4 | 5): ScorecardPlan =>
  inWeeks([week], (each) => withRide(each, ftpTest(weekday), isVo2max));

const withoutTests = (weeks: readonly number[]): ScorecardPlan =>
  inSessions(weeks, (session) =>
    isTest(session) ? { ...riddenEasily(session), role: "training" } : session,
  );

const TESTS: readonly Fault[] = [
  {
    id: "no-tests",
    breaks: "Fitness tests become easy rides of the same length.",
    mayFire: [],
    cases: [
      { strength: "one of two", broken: planned(withoutTests([4])), mustFire: [] },
      {
        strength: "both",
        broken: planned(withoutTests([4, 8])),
        mustFire: fires("tests-often-enough", null),
      },
    ],
  },
  {
    id: "late-test",
    breaks: "A fitness test takes the place of the last VO2max session.",
    mayFire: [
      "taper-keeps-intensity",
      "usable-days",
      "key-sessions-progress",
      "tests-often-enough",
    ],
    cases: [
      {
        strength: "9 days before the event",
        broken: planned(withTestInstead(11, FRIDAY)),
        mustFire: fires("no-test-before-event", 11),
      },
      {
        strength: "3 days before the event",
        broken: planned(withTestInstead(RACE_WEEK, THURSDAY)),
        mustFire: fires("no-test-before-event", RACE_WEEK),
      },
    ],
  },
  {
    id: "test-after-test",
    breaks: "A third fitness test is one week before the second.",
    mayFire: ["key-sessions-progress", "later-blocks-bring-new-work", "load-rises"],
    cases: [
      {
        strength: "1 week apart",
        broken: planned(withTestInstead(7, THURSDAY)),
        mustFire: fires("tests-often-enough", 7, 8),
      },
    ],
  },
];

const SIMILAR_RIDER: Partial<AthleteCard> = {
  recentWeeklyMinutes: 400,
  longestRecentRideMinutes: 165,
  weeklyMinutesLimit: 540,
};
const NEWER_RIDER: Partial<AthleteCard> = {
  recentWeeklyMinutes: 200,
  longestRecentRideMinutes: 90,
  weeklyMinutesLimit: 300,
  longestRideMinutes: 180,
};

const samePlanFor = (athlete: Partial<AthleteCard>) => planned(PROVING_PLAN.plan, athlete);

const ATHLETES: readonly Fault[] = [
  {
    id: "over-the-limit",
    breaks: "The heaviest week, or its long ride, goes over the athlete's limit.",
    mayFire: ["load-rises"],
    cases: [
      {
        strength: "the week by 1 minute",
        broken: samePlanFor({ weeklyMinutesLimit: 438 }),
        mustFire: fires("weekly-hours", 10),
      },
      {
        strength: "the week by 10 percent",
        broken: samePlanFor({ weeklyMinutesLimit: 395 }),
        mustFire: fires("weekly-hours", 10),
      },
      {
        strength: "the ride by 1 minute",
        broken: samePlanFor({ longestRideMinutes: 199 }),
        mustFire: fires("longest-ride", 10),
      },
      {
        strength: "the ride by 10 percent",
        broken: samePlanFor({ longestRideMinutes: 180 }),
        mustFire: fires("longest-ride", 10),
      },
    ],
  },
  {
    id: "other-athlete",
    breaks: "The plan is given to an athlete it was not written for.",
    mayFire: ["longest-ride", "hard-sessions-per-week", "load-rises", "recovery-weeks-exist"],
    cases: [
      { strength: "a similar rider", broken: samePlanFor(SIMILAR_RIDER), mustFire: [] },
      {
        strength: "a rider with half the training",
        broken: samePlanFor(NEWER_RIDER),
        mustFire: [
          ...fires("first-week-fits", 1),
          ...fires("long-ride-start", 1),
          ...fires("weekly-hours", 1),
        ],
      },
    ],
  },
  {
    id: "other-event",
    breaks: "The plan for a century is used for another event.",
    mayFire: ["specific-work-late"],
    cases: [
      {
        strength: "a gran fondo",
        broken: samePlanFor({ eventType: "gran-fondo" }),
        mustFire: [],
      },
      { strength: "an ultra", broken: samePlanFor({ eventType: "ultra" }), mustFire: [] },
      {
        strength: "a criterium",
        broken: samePlanFor({ eventType: "criterium" }),
        mustFire: [...fires("taper-cut", RACE_WEEK), ...fires("taper-length", 11)],
      },
    ],
  },
  {
    id: "goal-out-of-reach",
    breaks: "The athlete cannot reach the goal in the time of the plan.",
    mayFire: [],
    cases: [
      {
        strength: "an ultra in 12 weeks",
        broken: samePlanFor({ eventType: "ultra" }),
        mustFire: [],
      },
    ],
  },
];

export const EVENT_FAULTS: readonly Fault[] = [...TAPER, ...TESTS, ...ATHLETES];
