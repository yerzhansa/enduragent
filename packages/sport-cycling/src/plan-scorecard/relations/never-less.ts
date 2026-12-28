import { notApplicable, notMeasurable, WHOLE_PLAN, weekPlace } from "../outcome.js";
import type { PlanPlace } from "../result.js";
import {
  featureByWeek,
  FIRST_WEEK_LOAD,
  HARD_SESSIONS,
  LONGEST_RIDE,
  missingFor,
  PLAN_WEEKS,
  RIDING_TIME,
  TRAINING_LOAD,
  wholePlan,
  type PlanFeature,
} from "./features.js";
import {
  alwaysApplies,
  changedAnswer,
  comparing,
  foundIn,
  pastTheLongestEventPlan,
  type PairRule,
  type WhyNot,
} from "./pair-rule.js";
import { judgedRelation } from "./relation-result.js";
import { startsOnAnotherDay } from "./room-in-the-plan.js";

const MORE_ROOM =
  "Blocks: the athlete gave the plan more room and took none away, so less is the wrong way round. The new room can also bring a group ride, the event or a fitness test that has to fit, and then a little less can be right: such a pair is kept as a known failure with a name.";

function weekThatLostMost(before: readonly number[], after: readonly number[]): number | null {
  if (before.length !== after.length) return null;
  const lost = before.map((value, index) => value - after[index]);
  return lost.indexOf(Math.max(...lost));
}

function neverLess(
  feature: PlanFeature,
  words: Pick<PairRule, "id" | "blocks" | "because" | "statement">,
  whyNot: WhyNot = alwaysApplies,
): PairRule {
  return {
    ...words,
    kind: "never-less",
    run: comparing(["after"], (plans, pair, thresholds) => {
      const reason = whyNot(plans, thresholds);
      if (reason !== null) return notApplicable(reason);
      const { before, after } = plans;
      const missing = missingFor(feature, [before.plan, after.plan], thresholds);
      if (missing !== null) return notMeasurable(missing);
      const byWeek = [before, after].map(({ plan }) =>
        featureByWeek(feature, plan, after.card, thresholds),
      );
      const [was, is] = byWeek.map((values) => wholePlan(feature, values));
      const measures = { before: was, after: is };
      if (is >= was) return judgedRelation([], measures);
      const index = weekThatLostMost(byWeek[0], byWeek[1]);
      const place: PlanPlace = index === null ? WHOLE_PLAN : weekPlace(after.plan.weeks[index]);
      const violation = foundIn(pair, {
        place,
        problem: `the plan's ${feature.name} falls${index === null ? "" : ", most of all in this week"}`,
        measured: is,
        expected: { atLeast: was },
        unit: feature.unit,
        source: changedAnswer(pair.change),
      });
      return judgedRelation([violation], measures);
    }),
  };
}

export const ridingTimeNeverFalls = neverLess(
  RIDING_TIME,
  {
    id: "riding-time-never-falls",
    blocks: true,
    because: MORE_ROOM,
    statement: "A looser limit never gives less riding time.",
  },
  startsOnAnotherDay,
);

export const trainingLoadNeverFalls = neverLess(
  TRAINING_LOAD,
  {
    id: "training-load-never-falls",
    blocks: true,
    because: MORE_ROOM,
    statement: "More weekly hours never give less training load.",
  },
  startsOnAnotherDay,
);

export const longestRideNeverFalls = neverLess(
  LONGEST_RIDE,
  {
    id: "longest-ride-never-falls",
    blocks: true,
    because: MORE_ROOM,
    statement: "A longer longest ride never makes the plan's longest ride shorter.",
  },
  startsOnAnotherDay,
);

export const hardSessionsNeverFall = neverLess(
  HARD_SESSIONS,
  {
    id: "hard-sessions-never-fall",
    blocks: true,
    because: MORE_ROOM,
    statement: "More ride days, or more hard sessions allowed, never give fewer hard sessions.",
  },
  startsOnAnotherDay,
);

export const planNeverGetsShorter = neverLess(
  PLAN_WEEKS,
  {
    id: "plan-never-gets-shorter",
    blocks: true,
    because: "Blocks: the app promises the length that the athlete asked for.",
    statement: "More weeks, or a later event, never give a shorter plan.",
  },
  pastTheLongestEventPlan,
);

export const longerPlanKeepsItsLoad = neverLess(
  TRAINING_LOAD,
  {
    id: "longer-plan-keeps-its-load",
    blocks: false,
    because:
      "Measured: a longer plan places its easier weeks and phases elsewhere, so no arithmetic forbids a lower total.",
    statement: "A plan with more weeks holds at least as much training load in total.",
  },
  pastTheLongestEventPlan,
);

export const regularRiderKeepsTheLoad = neverLess(TRAINING_LOAD, {
  id: "regular-rider-keeps-the-load",
  blocks: false,
  because: "Measured: the app never promised how much more a regular rider trains.",
  statement: "An athlete who rides regularly gets at least the training load of one who does not.",
});

export const moreHoursKeepTheLongRide = neverLess(
  LONGEST_RIDE,
  {
    id: "more-hours-keep-the-long-ride",
    blocks: false,
    because: "Measured: the app never promised how the long ride grows with the weekly hours.",
    statement: "More weekly hours never make the plan's longest ride shorter.",
  },
  startsOnAnotherDay,
);

export const firstWeekLoadNeverFalls = neverLess(
  FIRST_WEEK_LOAD,
  {
    id: "first-week-load-never-falls",
    blocks: false,
    because:
      "Measured: the app never promised how hard week 1 is for each number of ride days, and a first week with one more ride can be split in another way.",
    statement:
      "One more ride day never gives less training load in week 1, so fewer ride days never give more.",
  },
  startsOnAnotherDay,
);
