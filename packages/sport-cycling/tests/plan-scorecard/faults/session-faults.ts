import type { AthleteCard } from "../../../src/plan-scorecard/athlete.js";
import { dateAfter } from "../../../src/plan-scorecard/civil-date.js";
import type { PlanSession, PlanWeek, ScorecardPlan } from "../../../src/plan-scorecard/plan.js";
import {
  easyRide,
  SATURDAY,
  SUNDAY,
  THURSDAY,
  TUESDAY,
  WEDNESDAY,
  writtenPlan,
} from "../plans/written-plan.js";
import {
  ALL_WEEKS,
  fires,
  inSessions,
  inWeeks,
  isEasyRide,
  isKeySession,
  isVo2max,
  LOADING_WEEKS,
  onWeekday,
  planned,
  riddenEasily,
  withPower,
  withRide,
  withSessionsOf,
  type Fault,
} from "./fault.js";
import { PROVING_PLAN, sweetSpot, vo2max } from "./proving-plan.js";

const MONDAY = 1;
const FRIDAY = 5;
const EASY_LOAD_A_MINUTE = (0.65 ** 2 * 100) / 60;

const isPhaseWork = (session: PlanSession) => isKeySession(session) && !isVo2max(session);

const harderEasyRides = (points: number): ScorecardPlan =>
  inSessions(ALL_WEEKS, (session) =>
    isEasyRide(session) ? withPower(session, (percent) => percent + points) : session,
  );

const allAt = (power: number, weeks: readonly number[], plan?: ScorecardPlan): ScorecardPlan =>
  inSessions(
    weeks,
    (session) =>
      isKeySession(session)
        ? {
            ...withPower(session, (percent) => (percent > 75 ? power : percent)),
            name: "Sweet spot",
          }
        : session,
    plan,
  );

const FRESH_CARD: Partial<AthleteCard> = { maxHardSessionsPerWeek: null };
const NEW_RIDER: Partial<AthleteCard> = { ...FRESH_CARD, recentRiding: "occasional" };

const withThirdHardDay = (week: PlanWeek) => withRide(week, sweetSpot(14, SATURDAY), onWeekday(6));

const INTENSITY: readonly Fault[] = [
  {
    id: "harder-easy-rides",
    breaks: "Every easy ride has a higher target.",
    mayFire: ["hard-sessions-per-week", "hard-day-spacing", "hard-days-a-week", "phases-differ"],
    cases: [
      { strength: "3 points", broken: planned(harderEasyRides(3)), mustFire: [] },
      { strength: "10 points", broken: planned(harderEasyRides(10)), mustFire: [] },
      {
        strength: "11 points",
        broken: planned(harderEasyRides(11)),
        mustFire: fires("easy-rides-stay-easy", ...LOADING_WEEKS),
      },
      {
        strength: "20 points",
        broken: planned(harderEasyRides(20)),
        mustFire: fires("easy-rides-stay-easy", ...LOADING_WEEKS),
      },
    ],
  },
  {
    id: "easier-key-sessions",
    breaks: "Key sessions become easy rides of the same length.",
    mayFire: ["taper-keeps-intensity", "labels-match-content", "load-rises"],
    cases: [
      {
        strength: "VO2max of one block",
        broken: planned(
          inSessions([1, 2, 3], (session) => (isVo2max(session) ? riddenEasily(session) : session)),
        ),
        mustFire: [],
      },
      {
        strength: "every key session of the last block",
        broken: planned(
          inSessions([9, 10], (session) =>
            isKeySession(session) ? riddenEasily(session) : session,
          ),
        ),
        mustFire: [...fires("enough-hard-work", null), ...fires("labels-match-content", 9, 10)],
      },
      {
        strength: "every VO2max session",
        broken: planned(
          inSessions(ALL_WEEKS, (session) => (isVo2max(session) ? riddenEasily(session) : session)),
        ),
        mustFire: fires("enough-hard-work", null),
      },
      {
        strength: "every key session",
        broken: planned(
          inSessions(ALL_WEEKS, (session) =>
            isKeySession(session) ? riddenEasily(session) : session,
          ),
        ),
        mustFire: [...fires("enough-hard-work", null), ...fires("hard-session-types", null)],
      },
    ],
  },
];

const LONGER_BUT_SOFTER = [
  { week: 1, minutes: 4, power: 119 },
  { week: 2, minutes: 5, power: 113 },
  { week: 3, minutes: 6, power: 106 },
];

const KINDS: readonly Fault[] = [
  {
    id: "same-hard-session",
    breaks: "Later phases get the Tuesday session of the first phase.",
    mayFire: ["later-blocks-bring-new-work", "load-rises"],
    cases: [
      {
        strength: "the middle phase",
        broken: planned(withSessionsOf({ 5: 1, 6: 2, 7: 3 }, isPhaseWork)),
        mustFire: [],
      },
      {
        strength: "the last phase",
        broken: planned(withSessionsOf({ 9: 1, 10: 2 }, isPhaseWork)),
        mustFire: [],
      },
      {
        strength: "every phase, except one week",
        broken: planned(withSessionsOf({ 5: 1, 7: 3, 9: 1, 10: 2 }, isPhaseWork)),
        mustFire: [],
      },
      {
        strength: "every phase",
        broken: planned(withSessionsOf({ 5: 1, 6: 2, 7: 3, 9: 1, 10: 2 }, isPhaseWork)),
        mustFire: fires("phases-differ", 9),
      },
    ],
  },
  {
    id: "one-kind",
    breaks: "Every interval is ridden at almost the same power.",
    mayFire: ["load-rises"],
    cases: [
      { strength: "one phase", broken: planned(allAt(91, [1, 2, 3])), mustFire: [] },
      {
        strength: "the whole plan",
        broken: planned(allAt(91, ALL_WEEKS)),
        mustFire: [
          ...fires("hard-session-types", null),
          ...fires("phases-differ", 9),
          ...fires("labels-match-content", 9, 10),
        ],
      },
      {
        strength: "94 percent of FTP, then 95 percent",
        broken: planned(allAt(95, [7, 8, 9, 10, 11, 12], allAt(94, [1, 2, 3, 4, 5, 6]))),
        mustFire: fires("labels-match-content", 9, 10),
      },
    ],
  },
  {
    id: "wrong-labels",
    breaks: "The plan's labels do not match what its weeks hold.",
    mayFire: [],
    cases: [
      {
        strength: "a loading week called easier",
        broken: planned(inWeeks([2], (week) => ({ ...week, claimedEasier: true }))),
        mustFire: [...fires("labels-match-content", 2), ...fires("easier-weeks-lighter", 2)],
      },
      {
        strength: "a loading week called taper",
        broken: planned(inWeeks([10], (week) => ({ ...week, claimedPhase: "taper" }))),
        mustFire: fires("labels-match-content", 10),
      },
      {
        strength: "threshold and VO2max swapped",
        broken: planned(
          inWeeks([5, 6, 7, 9, 10], (week) => ({
            ...week,
            claimedPhase: week.claimedPhase === "vo2max" ? "threshold" : "vo2max",
          })),
        ),
        mustFire: [],
      },
      {
        strength: "the last block called base",
        broken: planned(inWeeks([9, 10], (week) => ({ ...week, claimedPhase: "base" }))),
        mustFire: [],
      },
    ],
  },
  {
    id: "phases-out-of-order",
    breaks: "The first and the last phase of a time trial plan swap their Tuesday sessions.",
    mayFire: ["load-rises", "key-sessions-progress"],
    cases: [
      {
        strength: "1 week each",
        base: planned(PROVING_PLAN.plan, { eventType: "time-trial" }),
        broken: planned(withSessionsOf({ 1: 10, 10: 1 }, isPhaseWork), { eventType: "time-trial" }),
        mustFire: fires("specific-work-late", 7),
      },
      {
        strength: "2 weeks each",
        base: planned(PROVING_PLAN.plan, { eventType: "time-trial" }),
        broken: planned(withSessionsOf({ 1: 9, 2: 10, 9: 1, 10: 2 }, isPhaseWork), {
          eventType: "time-trial",
        }),
        mustFire: fires("specific-work-late", 1, 7),
      },
    ],
  },
];

const twoKindsInTurn = (sweetSpotMinutes: number, vo2maxMinutes: number) =>
  writtenPlan("Two kinds in turn", [
    { rides: [sweetSpot(14), easyRide(SUNDAY, 150)] },
    { rides: [vo2max(7, 6, TUESDAY), easyRide(SUNDAY, 165)] },
    { rides: [sweetSpot(sweetSpotMinutes), easyRide(SUNDAY, 180)] },
    { rides: [vo2max(7, vo2maxMinutes, TUESDAY), easyRide(SUNDAY, 195)] },
  ]);

const PROGRESS: readonly Fault[] = [
  {
    id: "mixed-progress",
    breaks: "In one block a key session gets smaller while another one grows.",
    mayFire: ["load-rises"],
    cases: [
      {
        strength: "threshold from 54 to 42 minutes",
        broken: planned(withSessionsOf({ 5: 7, 7: 5 }, isPhaseWork)),
        mustFire: [],
      },
      {
        strength: "two kinds in turn, and neither grows",
        base: planned(twoKindsInTurn(16, 7)),
        broken: planned(twoKindsInTurn(14, 6)),
        mustFire: [],
      },
    ],
  },
  {
    id: "longer-but-softer",
    breaks: "The only key session that changes in block 1 gets longer while its power falls.",
    mayFire: [],
    cases: [
      {
        strength: "from 16 minutes at 119 percent to 24 at 106",
        broken: planned(
          LONGER_BUT_SOFTER.reduce(
            (plan, { week, minutes, power }) =>
              inWeeks(
                [week],
                (each) => withRide(each, vo2max(4, minutes, THURSDAY, power), isVo2max),
                plan,
              ),
            withSessionsOf({ 2: 1, 3: 1 }, isPhaseWork),
          ),
        ),
        mustFire: [],
      },
    ],
  },
];

const isOnWednesday = (session: PlanSession): PlanSession => ({
  ...session,
  id: session.id.replace("-day-4", "-day-3"),
  date: session.date === null ? null : dateAfter(session.date, -1),
});

const onNeighbouringDays = (weeks: readonly number[]): ScorecardPlan =>
  inSessions(weeks, (session) => (isVo2max(session) ? isOnWednesday(session) : session));

const twoHardest = (weeks: readonly number[]): ScorecardPlan =>
  inWeeks(weeks, (week) => withRide(week, vo2max(7, 4, WEDNESDAY), isPhaseWork));

const evenedOut = (share: number): ScorecardPlan =>
  inWeeks([2], (week) => {
    const loadOnDay = [0, 93, 0, 75, 0, 56, 116];
    const mean = loadOnDay.reduce((sum, load) => sum + load, 0) / 7;
    const wanted = loadOnDay.map((load) => load + (mean - load) * share);
    const ridden: PlanWeek = {
      ...week,
      sessions: week.sessions.map((session) => {
        const day = Number(session.id.slice(-1)) - 1;
        const factor = wanted[day] / loadOnDay[day];
        const steps = session.steps?.map((step) => ({ ...step, minutes: step.minutes * factor }));
        return { ...session, steps: steps ?? null, minutes: session.minutes * factor };
      }),
    };
    return ([MONDAY, WEDNESDAY, FRIDAY] as const).reduce<PlanWeek>(
      (filled, day) => withRide(filled, easyRide(day, wanted[day - 1] / EASY_LOAD_A_MINUTE)),
      ridden,
    );
  });

const EVERY_DAY: Partial<AthleteCard> = {
  rideDays: { kind: "chosen", weekdays: [1, 2, 3, 4, 5, 6, 7] },
};

const DAYS: readonly Fault[] = [
  {
    id: "hard-days-together",
    breaks: "The VO2max session moves next to the other key session.",
    mayFire: [],
    cases: [
      {
        strength: "1 pair",
        broken: planned(onNeighbouringDays([2])),
        mustFire: fires("hard-day-spacing", 2),
      },
      {
        strength: "2 pairs",
        broken: planned(onNeighbouringDays([2, 6])),
        mustFire: fires("hard-day-spacing", 2, 6),
      },
    ],
  },
  {
    id: "hardest-days-together",
    breaks: "Two VO2max sessions are on neighbouring days.",
    mayFire: ["later-blocks-bring-new-work", "key-sessions-progress"],
    cases: [
      {
        strength: "1 pair",
        broken: planned(twoHardest([10])),
        mustFire: [...fires("hardest-days-apart", 10), ...fires("hard-day-spacing", 10)],
      },
      {
        strength: "2 pairs",
        broken: planned(twoHardest([9, 10])),
        mustFire: [...fires("hardest-days-apart", 9, 10), ...fires("hard-day-spacing", 9, 10)],
      },
    ],
  },
  {
    id: "more-hard-days",
    breaks: "Week 6 gets more hard sessions, for an athlete who set no maximum.",
    mayFire: ["hard-day-spacing", "load-ramp", "load-rises", "easy-rides-stay-easy", "taper-cut"],
    cases: [
      {
        strength: "3 for a regular rider",
        base: planned(PROVING_PLAN.plan, FRESH_CARD),
        broken: planned(inWeeks([6], withThirdHardDay), FRESH_CARD),
        mustFire: [],
      },
      {
        strength: "4 for a regular rider",
        base: planned(PROVING_PLAN.plan, FRESH_CARD),
        broken: planned(
          inWeeks([6], (week) => withRide(withThirdHardDay(week), sweetSpot(14, WEDNESDAY))),
          FRESH_CARD,
        ),
        mustFire: fires("hard-days-a-week", 6),
      },
      {
        strength: "3 for an occasional rider",
        base: planned(PROVING_PLAN.plan, NEW_RIDER),
        broken: planned(inWeeks([6], withThirdHardDay), NEW_RIDER),
        mustFire: fires("hard-days-a-week", 6),
      },
    ],
  },
  {
    id: "even-days",
    breaks: "The load of week 2 is spread over all seven days, with the same total.",
    mayFire: ["rides-per-week"],
    cases: [
      {
        strength: "a quarter of the way",
        base: planned(PROVING_PLAN.plan, EVERY_DAY),
        broken: planned(evenedOut(0.25), EVERY_DAY),
        mustFire: [],
      },
      {
        strength: "half way",
        base: planned(PROVING_PLAN.plan, EVERY_DAY),
        broken: planned(evenedOut(0.5), EVERY_DAY),
        mustFire: fires("days-not-alike", 2),
      },
      {
        strength: "fully",
        base: planned(PROVING_PLAN.plan, EVERY_DAY),
        broken: planned(evenedOut(1), EVERY_DAY),
        mustFire: fires("days-not-alike", 2),
      },
    ],
  },
];

const withReason = (weeks: readonly number[], reason: string | null) =>
  inSessions(weeks, (session) => ({ ...session, claimedPurpose: reason }));

const REASONS: readonly Fault[] = [
  {
    id: "empty-reasons",
    breaks: "Key sessions lose the reason why they are in the plan.",
    mayFire: [],
    cases: [
      {
        strength: "one key session",
        broken: planned(
          inSessions([2], (session) =>
            isVo2max(session) ? { ...session, claimedPurpose: "" } : session,
          ),
        ),
        mustFire: fires("key-sessions-say-why", 2),
      },
      {
        strength: "one week",
        broken: planned(withReason([2], null)),
        mustFire: fires("key-sessions-say-why", 2),
      },
      {
        strength: "no reason in the whole plan",
        broken: planned(withReason(ALL_WEEKS, null)),
        mustFire: [],
      },
      {
        strength: "the same reason everywhere",
        broken: planned(withReason(ALL_WEEKS, "Get fitter")),
        mustFire: [],
      },
    ],
  },
];

export const SESSION_FAULTS: readonly Fault[] = [
  ...INTENSITY,
  ...KINDS,
  ...PROGRESS,
  ...DAYS,
  ...REASONS,
];
