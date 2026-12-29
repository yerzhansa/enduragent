import type { PlanSession, PlanWeek, ScorecardPlan } from "../../../src/plan-scorecard/plan.js";
import {
  easyRide,
  SATURDAY,
  SUNDAY,
  THURSDAY,
  TUESDAY,
  WEDNESDAY,
  writtenPlan,
  type WrittenPlan,
} from "../plans/written-plan.js";
import {
  inSessions,
  inWeeks,
  isEasyRide,
  isKeySession,
  isLongRide,
  isVo2max,
  lasting,
  LOADING_WEEKS,
  longerWeeks,
  planned,
  weekOf,
  withRide,
  withSessionsOf,
  type Fault,
} from "./fault.js";

const isEndurance = (session: PlanSession) => isEasyRide(session) && !isLongRide(session);

const keySessionsOf = (from: number, easyMinutes: number) => (week: PlanWeek) => ({
  ...week,
  sessions: [
    ...weekOf(from)
      .sessions.filter(isKeySession)
      .map((session, index) => ({
        ...session,
        id: `${week.sessions[index].id}-key`,
        date: week.sessions[index].date,
      })),
    lasting(week.sessions[week.sessions.length - 1], easyMinutes),
  ],
});

const withVo2maxBeforeTheLongRide = (): ScorecardPlan =>
  inWeeks(LOADING_WEEKS, (week) => {
    const [hard, endurance] = [week.sessions.find(isVo2max), week.sessions.find(isEndurance)];
    const swapped = week.sessions.map((session) => {
      if (session === hard) return { ...session, date: endurance?.date ?? null };
      return session === endurance ? { ...session, date: hard?.date ?? null } : session;
    });
    return { ...week, sessions: swapped };
  });

const withASplitRide = (): ScorecardPlan =>
  inWeeks(LOADING_WEEKS, (week) => {
    const shorter = week.sessions.map((session) =>
      isEndurance(session) ? lasting(session, session.minutes - 5) : session,
    );
    return withRide({ ...week, sessions: shorter }, easyRide(WEDNESDAY, 5));
  });

const isPhaseWork = (session: PlanSession) => isKeySession(session) && !isVo2max(session);

const NINETY_MINUTES_AT_MOST = {
  kind: "dates-minutes",
  from: "1999-01-04",
  to: "1999-02-14",
  minutes: 90,
} as const;

const sixShortWeeksThen = (
  tuesday: number,
  thursday: number,
  saturday: number,
  sunday: number,
): WrittenPlan => {
  const days = (minutes: readonly [number, number, number, number]) => ({
    rides: [
      easyRide(TUESDAY, minutes[0]),
      easyRide(THURSDAY, minutes[1]),
      easyRide(SATURDAY, minutes[2]),
      easyRide(SUNDAY, minutes[3], "Long ride"),
    ],
  });
  const short = days([90, 90, 90, 90]);
  return planned(
    writtenPlan("Six short weeks", [
      ...Array.from({ length: 6 }, () => short),
      days([tuesday, thursday, saturday, sunday]),
    ]),
    { rules: [NINETY_MINUTES_AT_MOST] },
  );
};

export const UNSEEN_FAULTS: readonly Fault[] = [
  {
    id: "empty-first-taper-week",
    breaks: "The week before the race week of a century is cut to a fifth.",
    mayFire: [],
    cases: [{ strength: "57 minutes", broken: planned(longerWeeks([11], 0.2)), mustFire: [] }],
  },
  {
    id: "hard-easier-weeks",
    breaks: "Easier weeks keep both key sessions of a loading week and lose only easy riding.",
    mayFire: [],
    cases: [
      {
        strength: "weeks 4 and 8",
        broken: planned(inWeeks([8], keySessionsOf(7, 80), inWeeks([4], keySessionsOf(3, 60)))),
        mustFire: [],
      },
    ],
  },
  {
    id: "tired-long-ride",
    breaks: "The long ride comes the day after the VO2max session.",
    mayFire: [],
    cases: [
      {
        strength: "every loading week",
        broken: planned(withVo2maxBeforeTheLongRide()),
        mustFire: [],
      },
    ],
  },
  {
    id: "split-ride",
    breaks: "Five minutes of an easy ride become a ride of their own.",
    mayFire: [],
    cases: [{ strength: "every loading week", broken: planned(withASplitRide()), mustFire: [] }],
  },
  {
    id: "senseless-reasons",
    breaks: "Every session has a reason of its own, and none of them means anything.",
    mayFire: [],
    cases: [
      {
        strength: "the whole plan",
        broken: planned(
          inSessions([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12], (session) => ({
            ...session,
            claimedPurpose: `Reason ${session.id}`,
          })),
        ),
        mustFire: [],
      },
    ],
  },
  {
    id: "long-ride-after-a-limit",
    breaks: "After six weeks with a limit of 90 minutes the first long ride has 240.",
    mayFire: [],
    cases: [
      {
        strength: "from 90 to 240 minutes",
        base: sixShortWeeksThen(90, 90, 90, 90),
        broken: sixShortWeeksThen(40, 40, 40, 240),
        mustFire: [],
      },
    ],
  },
  {
    id: "phases-without-order",
    breaks:
      "The kind of the Tuesday session changes back and forth, so no phase builds on another.",
    mayFire: ["load-rises"],
    cases: [
      {
        strength: "weeks 2, 5, 7 and 9",
        broken: planned(withSessionsOf({ 2: 5, 5: 2, 7: 9, 9: 7 }, isPhaseWork)),
        mustFire: [],
      },
    ],
  },
];
