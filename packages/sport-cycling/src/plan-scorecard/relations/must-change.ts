import type { AthleteCard } from "../athlete.js";
import { DAYS_IN_A_WEEK } from "../civil-date.js";
import { blockedBy, hardBlockedBy, minutesLimitOn } from "../day-limits.js";
import { planDistance, SMOOTH_PARTS } from "../distance/plan-distance.js";
import { effortOf } from "../intensity.js";
import { amountText, notApplicable, notMeasurable, sessionPlace, WHOLE_PLAN } from "../outcome.js";
import type { PlanSession, ScorecardPlan } from "../plan.js";
import type { EvidenceSource, MeasureUnit } from "../result.js";
import { datedSessionsOf, sessionsOf } from "../sessions.js";
import type { Thresholds } from "../thresholds/index.js";
import {
  EVENTS,
  featureByWeek,
  FIRST_DAY,
  FITNESS_TESTS,
  GROUP_RIDE_TIME,
  GROUP_RIDES_ON_THEIR_DAY,
  HARD_GROUP_RIDES,
  HARD_SESSIONS,
  LONGEST_EFFORT,
  LONGEST_RIDE,
  missingEffortIn,
  missingFor,
  PLAN_WEEKS,
  RIDES_WITHOUT_A_DAY,
  RIDING_TIME,
  wholePlan,
  type PlanFeature,
} from "./features.js";
import {
  alwaysApplies,
  changedAnswer,
  comparing,
  foundIn,
  pastTheLongestEventPlan,
  type ComparedPlans,
  type PairRule,
  type PlanPair,
  type WhyNot,
} from "./pair-rule.js";
import { judgedRelation, type PairResult } from "./relation-result.js";
import {
  eventDayIsClosed,
  noDayCloses,
  noDayForAGroupRide,
  noDayForAHardGroupRide,
  noDayForALongerGroupRide,
  noDayForATest,
  noDayMayBeHard,
  noWeekHoldsMoreHardDays,
  startIsPromised,
} from "./room-in-the-plan.js";

const MEASURED =
  "Measured: how strongly a plan must react is a judgement, so a weak reaction does not block.";

type Words = Pick<PairRule, "id" | "statement">;

const isCounted = (unit: MeasureUnit) => unit !== "minutes" && unit !== "load";

const measuredIn = (unit: MeasureUnit) =>
  isCounted(unit)
    ? `${MEASURED} A change of ${amountText(1, unit)} in the whole plan is enough to pass, so a planner that hardly reacts passes too.`
    : MEASURED;

function leastStep(unit: MeasureUnit, was: number, { relations }: Thresholds) {
  if (isCounted(unit)) return 1;
  return Math.max(1, Math.ceil((was * relations.leastReaction.value) / 100));
}

function mustMove(
  feature: PlanFeature,
  direction: "rises" | "falls",
  words: Words,
  whyNot: WhyNot = alwaysApplies,
): PairRule {
  return {
    ...words,
    kind: "must-change",
    blocks: false,
    because: measuredIn(feature.unit),
    run: comparing([], (plans, pair, thresholds) => {
      const reason = whyNot(plans, thresholds);
      if (reason !== null) return notApplicable(reason);
      const { before, after } = plans;
      const missing = missingFor(feature, [before.plan, after.plan], thresholds);
      if (missing !== null) return notMeasurable(missing);
      const [was, is] = [before, after].map(({ plan }) =>
        wholePlan(feature, featureByWeek(feature, plan, after.card, thresholds)),
      );
      if (direction === "falls" && was === 0)
        return notApplicable(`The plan's ${feature.name} is already 0.`);
      const least = leastStep(feature.unit, was, thresholds);
      const measures = { before: was, after: is };
      if (direction === "rises" ? is >= was + least : is <= was - least)
        return judgedRelation([], measures);
      const violation = foundIn(pair, {
        place: WHOLE_PLAN,
        problem: `the ${feature.name} hardly ${direction} or does not change at all`,
        measured: is,
        expected: direction === "rises" ? { atLeast: was + least } : { atMost: was - least },
        unit: feature.unit,
        source: thresholds.relations.leastReaction.source,
      });
      return judgedRelation([violation], measures);
    }),
  };
}

const rideDaysAWeek = ({ rideDays }: AthleteCard) =>
  rideDays.kind === "chosen" ? rideDays.weekdays.length : DAYS_IN_A_WEEK;

const mostMinutesTheDaysHold = (card: AthleteCard, { promises }: Thresholds) =>
  Math.min(rideDaysAWeek(card), promises.mostRidesPerWeek.value) * card.longestRideMinutes;

const otherLimitsBind: WhyNot = ({ before, after }, thresholds) => {
  if (after.card.rules.length > 0) return "Other limits can hold the week back.";
  return mostMinutesTheDaysHold(after.card, thresholds) <= before.card.weeklyMinutesLimit
    ? "The ride days, the most rides a week and the longest ride already hold the week back."
    : null;
};

const longRideIsCapped: WhyNot = ({ before, after }, { relations }) => {
  if (after.card.rules.length > 0) return "Other limits can hold the ride back.";
  const { longestRideMinutes, weeklyMinutesLimit } = before.card;
  return 100 * longestRideMinutes >= relations.longRideUpTo.value * weeklyMinutesLimit
    ? "The long ride already takes as much of the weekly hours as one ride should."
    : null;
};

export const moreHoursGiveMoreRiding = mustMove(
  RIDING_TIME,
  "rises",
  {
    id: "more-hours-give-more-riding",
    statement: "Many more weekly hours give more riding time when the ride days can hold it.",
  },
  otherLimitsBind,
);

export const longerLongestRideIsUsed = mustMove(
  LONGEST_RIDE,
  "rises",
  {
    id: "longer-longest-ride-is-used",
    statement:
      "A longer longest ride gives a longer long ride when the weekly hours leave room for it.",
  },
  longRideIsCapped,
);

export const moreRideDaysGiveMoreRiding = mustMove(
  RIDING_TIME,
  "rises",
  {
    id: "more-ride-days-give-more-riding",
    statement: "One more ride day gives more riding time when the days hold the week back.",
  },
  ({ before, after }, thresholds) => {
    if (after.card.rules.length > 0) return "Other limits can hold the week back.";
    if (rideDaysAWeek(before.card) >= thresholds.promises.mostRidesPerWeek.value)
      return "The athlete already has a day for each ride that a week may hold.";
    return mostMinutesTheDaysHold(before.card, thresholds) >= before.card.weeklyMinutesLimit
      ? "The ride days already hold all weekly hours."
      : null;
  },
);

export const moreHardSessionsAreUsed = mustMove(
  HARD_SESSIONS,
  "rises",
  {
    id: "more-hard-sessions-are-used",
    statement: "A higher limit on hard sessions gives more hard sessions.",
  },
  noWeekHoldsMoreHardDays,
);

export const eventIsInThePlan = mustMove(
  EVENTS,
  "rises",
  {
    id: "event-is-in-the-plan",
    statement: "A plan for an event holds the event; a plan for a focus does not.",
  },
  eventDayIsClosed,
);

export const longerPlanHasMoreWeeks = mustMove(
  PLAN_WEEKS,
  "rises",
  {
    id: "longer-plan-has-more-weeks",
    statement: "One more week before the end gives a plan with one more week.",
  },
  pastTheLongestEventPlan,
);

export const planStartsLater = mustMove(
  FIRST_DAY,
  "rises",
  {
    id: "plan-starts-later",
    statement: "A later start, or a later today, gives a plan that starts later.",
  },
  startIsPromised,
);

export const climbingHasLongerEfforts = mustMove(
  LONGEST_EFFORT,
  "rises",
  {
    id: "climbing-has-longer-efforts",
    statement: "A focus on climbing gives longer hard efforts than a general plan.",
  },
  noDayMayBeHard,
);

export const flexibleRidesHaveNoDay = mustMove(RIDES_WITHOUT_A_DAY, "rises", {
  id: "flexible-rides-have-no-day",
  statement: "A flexible week leaves the day of the rides open.",
});

export const fitnessTestIsPlanned = mustMove(
  FITNESS_TESTS,
  "rises",
  {
    id: "fitness-test-is-planned",
    statement: "An athlete who asks for a fitness test first gets one.",
  },
  noDayForATest,
);

export const longerGroupRideIsKept = mustMove(
  GROUP_RIDE_TIME,
  "rises",
  {
    id: "longer-group-ride-is-kept",
    statement: "A longer group ride takes more time in the plan.",
  },
  noDayForALongerGroupRide,
);

export const hardGroupRideIsHard = mustMove(
  HARD_GROUP_RIDES,
  "rises",
  {
    id: "hard-group-ride-is-hard",
    statement: "A group ride that the athlete calls hard is hard in the plan.",
  },
  noDayForAHardGroupRide,
);

export const groupRideFollowsItsDay = mustMove(
  GROUP_RIDES_ON_THEIR_DAY,
  "rises",
  {
    id: "group-ride-follows-its-day",
    statement: "A group ride that moves to another weekday moves in the plan too.",
  },
  noDayForAGroupRide,
);

export const timeOffGivesLessRiding = mustMove(
  RIDING_TIME,
  "falls",
  {
    id: "time-off-gives-less-riding",
    statement: "Two weeks without training give less riding time.",
  },
  noDayCloses,
);

function largestTrainingChange({ before, after }: ComparedPlans, thresholds: Thresholds): number {
  const distance = planDistance(before, after, thresholds);
  return Math.max(...SMOOTH_PARTS.map((part) => distance[part]));
}

function trainingChangeFound(
  plans: ComparedPlans,
  pair: PlanPair,
  thresholds: Thresholds,
): PairResult {
  const measured = largestTrainingChange(plans, thresholds);
  const { value, unit, source } = thresholds.relations.leastTrainingChange;
  const violation = foundIn(pair, {
    place: WHOLE_PLAN,
    problem: "the training is the same or almost the same",
    measured,
    expected: { atLeast: value },
    unit,
    source,
  });
  return judgedRelation(measured >= value ? [] : [violation], { distance: measured });
}

export const trainingChanges: PairRule = {
  id: "training-changes",
  kind: "must-change",
  blocks: false,
  because: MEASURED,
  statement: "Another answer about the athlete's goal or level gives other training.",
  run: comparing([], trainingChangeFound),
};

function needsAnswer(
  words: Words,
  missing: string,
  answerIn: (card: AthleteCard) => string | number | undefined,
): PairRule {
  return {
    ...words,
    kind: "must-change",
    blocks: false,
    because: MEASURED,
    run: comparing([], (plans, pair, thresholds) => {
      const [was, is] = [plans.before, plans.after].map(({ card }) => answerIn(card));
      if (was === undefined || is === undefined) return notMeasurable(missing);
      return was === is
        ? notApplicable(`Both athletes have the same answer for ${missing}.`)
        : trainingChangeFound(plans, pair, thresholds);
    }),
  };
}

export const eventTypeChangesTraining = needsAnswer(
  {
    id: "event-type-changes-training",
    statement: "Another type of event gives other training.",
  },
  "the type of the event",
  ({ eventType }) => eventType,
);

export const recentLoadChangesTraining = needsAnswer(
  {
    id: "recent-load-changes-training",
    statement: "Another recent training load gives other training.",
  },
  "the athlete's recent training load",
  ({ recentWeeklyLoad, recentWeeklyMinutes }) => recentWeeklyLoad ?? recentWeeklyMinutes,
);

export const levelChangesTraining = needsAnswer(
  {
    id: "level-changes-training",
    statement: "Another level gives other training.",
  },
  "the athlete's level",
  () => undefined,
);

const DAY_OF_EACH_RIDE = "the day of each ride";
const nothingMissing = () => null;

interface ClosedDays {
  readonly closes: (card: AthleteCard, date: string) => EvidenceSource | null;
  readonly breaks: (session: PlanSession, card: AthleteCard, thresholds: Thresholds) => boolean;
  readonly missingIn?: (plan: ScorecardPlan, thresholds: Thresholds) => string | null;
  readonly problem: string;
}

function closedDaysReact(
  words: Words,
  { closes, breaks, missingIn = nothingMissing, problem }: ClosedDays,
): PairRule {
  return {
    ...words,
    kind: "must-change",
    blocks: false,
    because: MEASURED,
    run: comparing([], ({ before, after }, pair, thresholds) => {
      const inTheWay = (plan: ScorecardPlan) =>
        datedSessionsOf(plan).filter(
          ({ date, session }) =>
            closes(after.card, date) !== null &&
            session.role !== "event" &&
            breaks(session, after.card, thresholds),
        );
      const missing = missingIn(before.plan, thresholds) ?? missingIn(after.plan, thresholds);
      if (inTheWay(before.plan).length === 0) {
        if (missing !== null) return notMeasurable(missing);
        return sessionsOf(before.plan).some(({ session }) => session.date === null)
          ? notMeasurable(DAY_OF_EACH_RIDE)
          : notApplicable("No ride was in the way of the new limit.");
      }
      const left = inTheWay(after.plan);
      const violations = left.map(({ week, session, date }) =>
        foundIn(pair, {
          place: sessionPlace(week, session),
          problem,
          measured: 1,
          expected: { atMost: 0 },
          unit: "sessions",
          source: closes(after.card, date) ?? changedAnswer(pair.change),
        }),
      );
      const compared = datedSessionsOf(after.plan).length;
      return judgedRelation(
        violations,
        { compared },
        missing ?? (compared === 0 ? DAY_OF_EACH_RIDE : null),
      );
    }),
  };
}

export const blockedDaysBecomeFree = closedDaysReact(
  {
    id: "blocked-days-become-free",
    statement: "Rides leave the days that the athlete blocks.",
  },
  {
    closes: blockedBy,
    breaks: () => true,
    problem: "the ride stays on a day that the athlete blocked",
  },
);

export const hardRidesLeaveEasyDays = closedDaysReact(
  {
    id: "hard-rides-leave-easy-days",
    statement: "Hard rides leave the days that the athlete keeps free of hard riding.",
  },
  {
    closes: hardBlockedBy,
    breaks: (session, _card, thresholds) => effortOf(session, thresholds) === "hard",
    missingIn: missingEffortIn,
    problem: "the hard ride stays on a day that must have none",
  },
);

export const longRidesLeaveShortDays = closedDaysReact(
  {
    id: "long-rides-leave-short-days",
    statement: "Rides get shorter, or move, on the days that get a minute limit.",
  },
  {
    closes: (card, date) => minutesLimitOn(card, date)?.source ?? null,
    breaks: ({ date, minutes }, card) =>
      date !== null && minutes > (minutesLimitOn(card, date)?.minutes ?? Number.POSITIVE_INFINITY),
    problem: "the ride stays longer than the new limit of its day",
  },
);
