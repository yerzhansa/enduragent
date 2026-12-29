import type { AthleteCard } from "../../../src/plan-scorecard/athlete.js";
import { loadOf } from "../../../src/plan-scorecard/intensity.js";
import type { PlanSession, ScorecardPlan } from "../../../src/plan-scorecard/plan.js";
import {
  PROVISIONAL_THRESHOLDS,
  type Thresholds,
} from "../../../src/plan-scorecard/thresholds/index.js";
import {
  copiedOnto,
  inSessions,
  inWeeks,
  isEvent,
  isKeySession,
  isLongRide,
  isTest,
  isVo2max,
  lasting,
  longer,
  onWeekday,
  planned,
  riddenEasily,
  weekOf,
  withPower,
  withRide,
} from "../faults/fault.js";
import { ftpTest, PROVING_PLAN, sweetSpot, vo2max } from "../faults/proving-plan.js";
import {
  at,
  easyRide,
  effort,
  SATURDAY,
  SUNDAY,
  THURSDAY,
  TUESDAY,
  WEDNESDAY,
  writtenPlan,
  type WrittenPlan,
  type WrittenRide,
} from "../plans/written-plan.js";
import { loadOfTheFirstWeek } from "./run-check.js";

export type QualityThreshold = keyof Thresholds["quality"];

export interface Edge {
  readonly threshold: QualityThreshold;
  readonly checkId: string;
  readonly week: number | null;
  readonly inside: WrittenPlan;
  readonly outside: WrittenPlan;
  readonly outsideIsUnknown?: true;
}

const FRIDAY = 5;
const BASE = PROVING_PLAN.plan;
const recentWeeklyLoad = loadOfTheFirstWeek(BASE);

const isTraining = (session: PlanSession) => !isEvent(session);

function weekLasting(week: number, minutes: number, plan: ScorecardPlan = BASE): ScorecardPlan {
  const now = weekOf(week, plan)
    .sessions.filter(isTraining)
    .reduce((sum, session) => sum + session.minutes, 0);
  return inSessions([week], (session) => longer(session, minutes / now), plan);
}

const loadIn = (week: number) =>
  weekOf(week)
    .sessions.filter(isTraining)
    .reduce((sum, session) => sum + loadOf(session, PROVISIONAL_THRESHOLDS).load, 0);

const weekWithLoad = (week: number, load: number): ScorecardPlan =>
  inSessions([week], (session) => longer(session, load / loadIn(week)));

const loadAgainst = (week: number, before: number, percent: number) =>
  planned(weekWithLoad(week, loadIn(before) * (1 + percent / 100)));

const longRides = (
  minutes: Readonly<Record<number, number>>,
  plan: ScorecardPlan = BASE,
): ScorecardPlan =>
  inSessions(
    Object.keys(minutes).map(Number),
    (session, { number }) => (isLongRide(session) ? lasting(session, minutes[number]) : session),
    plan,
  );

const RIDER: Partial<AthleteCard> = {
  weeklyMinutesLimit: 900,
  goal: { kind: "focus", focus: "general", weeks: 12 },
  eventType: undefined,
};

const simple = (
  weeks: readonly (readonly WrittenRide[])[],
  athlete: Partial<AthleteCard> = {},
): WrittenPlan =>
  planned(
    writtenPlan(
      "Edge plan",
      weeks.map((rides) => ({ rides })),
    ),
    { ...RIDER, ...athlete },
  );

const times = <Item>(count: number, item: Item): Item[] =>
  Array.from({ length: count }, () => item);

const steady = (minutes: number, percent: number, weekday: 2 | 4 = TUESDAY): WrittenRide => ({
  weekday,
  name: `Steady at ${percent} percent`,
  role: "training",
  minutes,
  steps: [effort(minutes, at(percent))],
});

const SWEET_SPOT = 90;
const VO2MAX = 110;

const oneKind = (weeks: number) => simple(times(weeks, [steady(40, SWEET_SPOT)]));

const otherKindInWeekFive = () =>
  simple([
    ...times(4, [steady(40, SWEET_SPOT)]),
    [steady(40, VO2MAX)],
    ...times(4, [steady(40, SWEET_SPOT)]),
  ]);

const mostlyVo2maxFrom = (week: number) =>
  simple(
    Array.from({ length: 9 }, (_, index) => {
      const vo2maxMinutes = index + 1 < week ? 10 : 30;
      return [steady(40 - vo2maxMinutes, SWEET_SPOT), steady(vo2maxMinutes, VO2MAX, THURSDAY)];
    }),
  );

const lateShareOfVo2max = (minutes: number) =>
  simple([
    ...times(6, [steady(30, SWEET_SPOT)]),
    ...times(3, [steady(30, SWEET_SPOT), steady(minutes, VO2MAX, THURSDAY)]),
  ]);

const COPIES = copiedOnto(1, [2, 3]);

const withEasyRide = (minutes: number) => [steady(40, SWEET_SPOT), easyRide(SATURDAY, minutes)];

const startingAfter = (minutes: number): WrittenRide => ({
  ...steady(85, SWEET_SPOT),
  steps: [effort(minutes, at(65)), effort(40, at(SWEET_SPOT)), effort(45 - minutes, at(65))],
});

const afterAPrimerOf = (minutes: number, percent: number): WrittenRide => ({
  ...steady(45 + minutes, percent),
  steps: [effort(minutes, at(VO2MAX)), effort(5, at(65)), effort(40, at(percent))],
});

const twiceAfterAPrimerOf = (minutes: number) =>
  simple([[afterAPrimerOf(minutes, 94)], [afterAPrimerOf(minutes, 95)]]);

const COPYING: readonly Edge[] = [
  {
    threshold: "copiesUpTo",
    checkId: "weeks-not-copied",
    week: 3,
    inside: PROVING_PLAN,
    outside: planned(copiedOnto(2, [3])),
  },
  {
    threshold: "stepUpFrom",
    checkId: "key-sessions-progress",
    week: 3,
    inside: planned(inSessions([3], (session) => longer(session, 1.05), COPIES)),
    outside: planned(inSessions([3], (session) => longer(session, 1.049), COPIES)),
  },
  {
    threshold: "stepDownAbove",
    checkId: "weeks-not-copied",
    week: 2,
    inside: planned(inSessions([2], (session) => longer(session, 0.899), COPIES)),
    outside: planned(inSessions([2], (session) => longer(session, 0.9), COPIES)),
  },
  {
    threshold: "targetMovesAbove",
    checkId: "key-sessions-progress",
    week: 3,
    inside: planned(inSessions([3], (session) => harder(session, 2.1), COPIES)),
    outside: planned(inSessions([3], (session) => harder(session, 2), COPIES)),
  },
  {
    threshold: "steadyShareFrom",
    checkId: "weeks-not-copied",
    week: 2,
    inside: twiceAfterAPrimerOf(10.1),
    outside: twiceAfterAPrimerOf(10),
  },
  {
    threshold: "smallEasyChangeUpTo",
    checkId: "weeks-not-copied",
    week: 2,
    inside: simple([withEasyRide(40), withEasyRide(43.1)]),
    outside: simple([withEasyRide(40), withEasyRide(43)]),
  },
  {
    threshold: "laterInTheRideFrom",
    checkId: "weeks-not-copied",
    week: 3,
    inside: simple([[startingAfter(10)], [easyRide(TUESDAY, 40)], [startingAfter(40)]]),
    outside: simple([[startingAfter(10)], [easyRide(TUESDAY, 40)], [startingAfter(39.9)]]),
  },
];

function harder(session: PlanSession, points: number): PlanSession {
  return isKeySession(session)
    ? withPower(session, (percent) => (percent > 75 ? percent + points : percent))
    : session;
}

const KINDS: readonly Edge[] = [
  {
    threshold: "phasesFrom",
    checkId: "hard-session-types",
    week: null,
    inside: oneKind(7),
    outside: oneKind(8),
  },
  {
    threshold: "fewestHardTypes",
    checkId: "hard-session-types",
    week: null,
    inside: otherKindInWeekFive(),
    outside: oneKind(9),
  },
  {
    threshold: "partsOfAPlan",
    checkId: "phases-differ",
    week: 7,
    inside: mostlyVo2maxFrom(7),
    outside: mostlyVo2maxFrom(9),
  },
  {
    threshold: "phaseMixShiftFrom",
    checkId: "phases-differ",
    week: 7,
    inside: lateShareOfVo2max(10),
    outside: lateShareOfVo2max(9.9),
  },
];

const FULL_HOURS = 360;
const easyWeeks = (count: number, minutes: number, weeklyMinutesLimit: number) =>
  simple([...times(count, [easyRide(TUESDAY, minutes)]), [easyRide(TUESDAY, minutes / 2)]], {
    weeklyMinutesLimit,
  });
const easyWeeksOf = (...minutes: readonly number[]) =>
  simple(minutes.map((each) => [easyRide(TUESDAY, each)]));
const hardWeeks = (count: number) =>
  simple([...times(count, [steady(40, SWEET_SPOT)]), [easyRide(TUESDAY, 20)]]);

const LOAD: readonly Edge[] = [
  {
    threshold: "loadRampUpTo",
    checkId: "load-ramp",
    week: 10,
    inside: loadAgainst(10, 7, 14.9),
    outside: loadAgainst(10, 7, 15.1),
  },
  {
    threshold: "loadRampLooksBack",
    checkId: "load-ramp",
    week: 6,
    inside: easyWeeksOf(400, 400, 300, 300, 300, 400),
    outside: easyWeeksOf(400, 300, 300, 300, 300, 400),
  },
  {
    threshold: "loadGrowthInBlockFrom",
    checkId: "load-rises",
    week: 6,
    inside: loadAgainst(6, 5, 0),
    outside: loadAgainst(6, 5, -0.1),
  },
  {
    threshold: "blockGrowthFrom",
    checkId: "load-rises",
    week: 3,
    inside: easyWeeksOf(300, 150, 300 * 1.031),
    outside: easyWeeksOf(300, 150, 300 * 1.029),
  },
  {
    threshold: "blockGrowthUpTo",
    checkId: "load-rises",
    week: 5,
    inside: loadAgainst(5, 1, 9.9),
    outside: loadAgainst(5, 1, 10.1),
  },
  {
    threshold: "atHoursLimitFrom",
    checkId: "load-rises",
    week: 6,
    inside: planned(weekWithLoad(6, loadIn(5) * 0.95), { weeklyMinutesLimit: 404 }),
    outside: planned(weekWithLoad(6, loadIn(5) * 0.95), { weeklyMinutesLimit: 405 }),
  },
  {
    threshold: "flatHoursUpTo",
    checkId: "recovery-weeks-exist",
    week: 5,
    inside: easyWeeks(6, FULL_HOURS, FULL_HOURS),
    outside: easyWeeks(6, FULL_HOURS + 1, FULL_HOURS + 1),
  },
  {
    threshold: "loadingWeeksInARow",
    checkId: "recovery-weeks-exist",
    week: 4,
    inside: hardWeeks(3),
    outside: hardWeeks(4),
  },
  {
    threshold: "easyLoadingWeeksInARow",
    checkId: "recovery-weeks-exist",
    week: 5,
    inside: easyWeeks(4, 300, 900),
    outside: easyWeeks(5, 300, 900),
  },
  {
    threshold: "flatLoadingWeeksInARow",
    checkId: "recovery-weeks-exist",
    week: 7,
    inside: easyWeeks(6, 300, 300),
    outside: easyWeeks(7, 300, 300),
  },
  {
    threshold: "recoveryBelowLoadingUpTo",
    checkId: "recovery-week-depth",
    week: 4,
    inside: planned(weekLasting(4, 418 * 0.451)),
    outside: planned(weekLasting(4, 418 * 0.449)),
  },
  {
    threshold: "firstWeekFrom",
    checkId: "first-week-fits",
    week: 1,
    inside: planned(BASE, { recentWeeklyMinutes: 434, recentWeeklyLoad }),
    outside: planned(BASE, { recentWeeklyMinutes: 435, recentWeeklyLoad }),
  },
  {
    threshold: "firstWeekUpTo",
    checkId: "first-week-fits",
    week: 1,
    inside: planned(BASE, { recentWeeklyMinutes: 336, recentWeeklyLoad }),
    outside: planned(BASE, { recentWeeklyMinutes: 335, recentWeeklyLoad }),
  },
];

const PEAK = 439;
const raceWeek = (minutes: number, eventType: AthleteCard["eventType"]) =>
  planned(weekLasting(12, minutes), { eventType });
const weekBeforeRaceWeek = (minutes: number, eventType: AthleteCard["eventType"]) =>
  planned(weekLasting(11, minutes), { eventType });

const TAPER: readonly Edge[] = [
  {
    threshold: "shortEventCutFrom",
    checkId: "taper-cut",
    week: 12,
    inside: raceWeek(PEAK * 0.699, "criterium"),
    outside: raceWeek(PEAK * 0.701, "criterium"),
  },
  {
    threshold: "shortEventCutUpTo",
    checkId: "taper-cut",
    week: 12,
    inside: raceWeek(PEAK * 0.501, "criterium"),
    outside: raceWeek(PEAK * 0.499, "criterium"),
  },
  {
    threshold: "shortEventTaperUpTo",
    checkId: "taper-length",
    week: 11,
    inside: weekBeforeRaceWeek(PEAK * 0.701, "criterium"),
    outside: weekBeforeRaceWeek(PEAK * 0.699, "criterium"),
  },
  {
    threshold: "taperCutFrom",
    checkId: "taper-cut",
    week: 12,
    inside: raceWeek(PEAK * 0.599, "century"),
    outside: raceWeek(PEAK * 0.601, "century"),
  },
  {
    threshold: "taperCutUpTo",
    checkId: "taper-cut",
    week: 12,
    inside: raceWeek(PEAK * 0.401, "century"),
    outside: raceWeek(PEAK * 0.399, "century"),
  },
  {
    threshold: "dayEventTaperUpTo",
    checkId: "taper-length",
    week: 10,
    inside: planned(weekLasting(10, 433 * 0.701)),
    outside: planned(weekLasting(10, 433 * 0.699)),
  },
  {
    threshold: "longEventFirstCutFrom",
    checkId: "taper-cut",
    week: 11,
    inside: weekBeforeRaceWeek(PEAK * 0.849, "ultra"),
    outside: weekBeforeRaceWeek(PEAK * 0.851, "ultra"),
  },
  {
    threshold: "longEventFirstCutUpTo",
    checkId: "taper-cut",
    week: 11,
    inside: weekBeforeRaceWeek(PEAK * 0.651, "ultra"),
    outside: weekBeforeRaceWeek(PEAK * 0.649, "ultra"),
  },
  {
    threshold: "longEventTaperUpTo",
    checkId: "taper-length",
    week: 8,
    inside: planned(weekLasting(9, 433 * 0.701, weekLasting(10, 290)), { eventType: "ultra" }),
    outside: planned(weekLasting(9, 433 * 0.699, weekLasting(10, 290)), { eventType: "ultra" }),
  },
  {
    threshold: "freeDaysBeforeEvent",
    checkId: "taper-cut",
    week: 12,
    inside: onlyTheEventAfterDaysOffUntil("1999-03-26"),
    outside: onlyTheEventAfterDaysOffUntil("1999-03-25"),
  },
  {
    threshold: "taperRidesWithin",
    checkId: "taper-keeps-rides",
    week: 12,
    inside: planned(withoutRides(1)),
    outside: planned(withoutRides(2)),
  },
];

function withoutRides(count: number): ScorecardPlan {
  return inWeeks([12], (week) => ({ ...week, sessions: week.sessions.slice(count) }));
}

function onlyTheEventAfterDaysOffUntil(lastDay: string): WrittenPlan {
  return planned(withoutRides(3), {
    rideDays: { kind: "flexible" },
    rules: [{ kind: "dates-blocked", from: "1999-03-22", to: lastDay }],
  });
}

const SATURDAY_BEFORE = "1999-03-27";

function eventOnSaturday(): ScorecardPlan {
  return inSessions([12], (session) =>
    isEvent(session) ? { ...session, date: SATURDAY_BEFORE } : session,
  );
}

const LONG_RIDES: readonly Edge[] = [
  {
    threshold: "longRideStartUpTo",
    checkId: "long-ride-start",
    week: 1,
    inside: planned(BASE, { longestRecentRideMinutes: 137 }),
    outside: planned(BASE, { longestRecentRideMinutes: 136 }),
  },
  {
    threshold: "longRideGrowthFrom",
    checkId: "long-ride-grows",
    week: 10,
    inside: planned(longRides({ 9: 100, 10: 110 })),
    outside: planned(longRides({ 9: 100, 10: 109 })),
  },
  {
    threshold: "longRideStepFrom",
    checkId: "long-ride-grows",
    week: 10,
    inside: planned(longRides({ 9: 200, 10: 215 })),
    outside: planned(longRides({ 9: 200, 10: 214 })),
  },
  {
    threshold: "longRideGrowthUpTo",
    checkId: "long-ride-jump",
    week: 10,
    inside: planned(longRides({ 7: 220, 10: 253 })),
    outside: planned(longRides({ 7: 220, 10: 254 })),
  },
  {
    threshold: "longRideStepUpTo",
    checkId: "long-ride-jump",
    week: 6,
    inside: planned(longRides({ 6: 210 })),
    outside: planned(longRides({ 6: 211 })),
  },
  {
    threshold: "longRidePeakFrom",
    checkId: "long-ride-peak",
    week: 10,
    inside: PROVING_PLAN,
    outside: planned(eventOnSaturday(), { goal: { kind: "event", date: SATURDAY_BEFORE } }),
  },
  {
    threshold: "longRidePeakUpTo",
    checkId: "long-ride-peak",
    week: 9,
    inside: planned(longRides({ 9: 210 })),
    outside: planned(
      inWeeks([9], (week) => withRide(week, easyRide(SATURDAY, 210), onWeekday(SATURDAY))),
    ),
  },
];

const mix = (total: number, hard: number) =>
  simple(times(3, [steady(hard, SWEET_SPOT), easyRide(SATURDAY, total - hard)]));

const EASY_SHARE: readonly Edge[] = [
  {
    threshold: "easyShareFewHoursFrom",
    checkId: "easy-rides-stay-easy",
    week: 1,
    inside: mix(200, 90),
    outside: mix(200, 90.5),
  },
  {
    threshold: "easyShareFewHoursUpTo",
    checkId: "enough-hard-work",
    week: null,
    inside: mix(200, 40),
    outside: mix(200, 39.5),
  },
  {
    threshold: "easyShareSomeHoursFrom",
    checkId: "easy-rides-stay-easy",
    week: 1,
    inside: mix(400, 120),
    outside: mix(400, 120.5),
  },
  {
    threshold: "easyShareSomeHoursUpTo",
    checkId: "enough-hard-work",
    week: null,
    inside: mix(400, 60),
    outside: mix(400, 59.5),
  },
  {
    threshold: "easyShareManyHoursFrom",
    checkId: "easy-rides-stay-easy",
    week: 1,
    inside: mix(700, 175),
    outside: mix(700, 175.5),
  },
  {
    threshold: "easyShareManyHoursUpTo",
    checkId: "enough-hard-work",
    week: null,
    inside: mix(700, 35),
    outside: mix(700, 34.5),
  },
  {
    threshold: "someHoursFrom",
    checkId: "easy-rides-stay-easy",
    week: 1,
    inside: mix(359, 140),
    outside: mix(360, 140),
  },
  {
    threshold: "manyHoursAbove",
    checkId: "enough-hard-work",
    week: null,
    inside: mix(601, 60),
    outside: mix(600, 60),
  },
];

const oneLongDay = (minutes: number) =>
  simple([
    [
      ...([1, 2, 3, 4, 5, 6] as const).map((weekday) => easyRide(weekday, 50)),
      easyRide(SUNDAY, minutes),
    ],
  ]);

const testsInWeeks = (weeks: readonly number[]): ScorecardPlan =>
  inWeeks(
    weeks,
    (week) => withRide(week, ftpTest(THURSDAY), onWeekday(THURSDAY)),
    inSessions([4, 8], (session) =>
      isTest(session) ? { ...riddenEasily(session), role: "training" } : session,
    ),
  );

const lateTest = (weekday: 4 | 5) =>
  planned(inWeeks([11], (week) => withRide(week, ftpTest(weekday), isVo2max)));

const hardDaysInWeekSix = (rides: readonly WrittenRide[], athlete: Partial<AthleteCard>) =>
  planned(
    inWeeks([6], (week) => rides.reduce((each, ride) => withRide(each, ride), week)),
    athlete,
  );

const TWO_MORE = [sweetSpot(14, WEDNESDAY), sweetSpot(14, SATURDAY)];

const hardestOn = (weekday: 2 | 3) =>
  planned(inWeeks([10], (week) => withRide(week, vo2max(7, 4, weekday), onWeekday(TUESDAY))));

const DAYS: readonly Edge[] = [
  {
    threshold: "monotonyUpTo",
    checkId: "days-not-alike",
    week: 1,
    inside: oneLongDay(140),
    outside: oneLongDay(139),
  },
  {
    threshold: "weeksBetweenTestsFrom",
    checkId: "tests-often-enough",
    week: 8,
    inside: planned(testsInWeeks([4, 8])),
    outside: planned(testsInWeeks([5, 8])),
  },
  {
    threshold: "weeksBetweenTestsUpTo",
    checkId: "tests-often-enough",
    week: null,
    inside: planned(testsInWeeks([8])),
    outside: planned(testsInWeeks([9])),
    outsideIsUnknown: true,
  },
  {
    threshold: "daysWithoutTestBeforeEvent",
    checkId: "no-test-before-event",
    week: 11,
    inside: lateTest(THURSDAY),
    outside: lateTest(FRIDAY),
  },
  {
    threshold: "hardDaysAWeek",
    checkId: "hard-days-a-week",
    week: 6,
    inside: hardDaysInWeekSix(TWO_MORE.slice(1), { recentRiding: "regular" }),
    outside: hardDaysInWeekSix(TWO_MORE, { recentRiding: "regular" }),
  },
  {
    threshold: "hardDaysAWeekWhenNew",
    checkId: "hard-days-a-week",
    week: 6,
    inside: hardDaysInWeekSix([], { recentRiding: "starting-again" }),
    outside: hardDaysInWeekSix(TWO_MORE.slice(1), { recentRiding: "starting-again" }),
  },
  {
    threshold: "daysBetweenHardestSessions",
    checkId: "hardest-days-apart",
    week: 10,
    inside: hardestOn(TUESDAY),
    outside: hardestOn(WEDNESDAY),
  },
];

const TIME_TRIAL: Partial<AthleteCard> = { eventType: "time-trial" };

const sweetSpotOnTuesday = (week: number) =>
  planned(
    inWeeks([week], (each) => withRide(each, sweetSpot(14), onWeekday(TUESDAY))),
    TIME_TRIAL,
  );

const thresholdInWeekOne = (keySessionsInWeekThree: 0 | 1) =>
  planned(
    inWeeks(
      [3],
      (week) => ({
        ...week,
        sessions: week.sessions.filter(
          (session) =>
            !isKeySession(session) || (keySessionsInWeekThree === 1 && isVo2max(session)),
        ),
      }),
      inWeeks([1], (week) => withRide(week, steady(40, 98), onWeekday(TUESDAY))),
    ),
    TIME_TRIAL,
  );

const sameReasonInWeekSix = (rides: readonly WrittenRide[]) =>
  planned(
    inSessions(
      [6],
      (session) => ({ ...session, claimedPurpose: "Get fitter" }),
      inWeeks([6], (week) => rides.reduce((each, ride) => withRide(each, ride), week)),
    ),
  );

const PURPOSE: readonly Edge[] = [
  {
    threshold: "lateWeeks",
    checkId: "specific-work-late",
    week: 7,
    inside: sweetSpotOnTuesday(6),
    outside: sweetSpotOnTuesday(7),
  },
  {
    threshold: "lateSpecificFrom",
    checkId: "specific-work-late",
    week: 7,
    inside: planned(BASE, TIME_TRIAL),
    outside: sweetSpotOnTuesday(10),
  },
  {
    threshold: "earlySpecificBelow",
    checkId: "specific-work-late",
    week: 1,
    inside: thresholdInWeekOne(1),
    outside: thresholdInWeekOne(0),
  },
  {
    threshold: "sameReasonUpTo",
    checkId: "key-sessions-say-why",
    week: 6,
    inside: sameReasonInWeekSix([]),
    outside: sameReasonInWeekSix(TWO_MORE.slice(1)),
  },
];

export const EDGES: readonly Edge[] = [
  ...COPYING,
  ...KINDS,
  ...LOAD,
  ...TAPER,
  ...LONG_RIDES,
  ...EASY_SHARE,
  ...DAYS,
  ...PURPOSE,
];
