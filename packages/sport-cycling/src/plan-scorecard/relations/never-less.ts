import { notApplicable, WHOLE_PLAN, weekPlace } from "../outcome.js";
import type { PlanPlace } from "../result.js";
import {
  featureByWeek,
  HARD_SESSIONS,
  LONGEST_RIDE,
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

const STILL_ALLOWED =
  "Blocks: the looser answer still allows the whole plan of the tighter one, so nothing forces the planner to give less.";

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
        problem: `the whole plan's ${feature.name} falls${index === null ? "" : ", most of all in this week"}`,
        measured: is,
        expected: { atLeast: was },
        unit: feature.unit,
        source: changedAnswer(pair.change),
      });
      return judgedRelation([violation], measures);
    }),
  };
}

export const ridingTimeNeverFalls = neverLess(RIDING_TIME, {
  id: "riding-time-never-falls",
  blocks: true,
  because: STILL_ALLOWED,
  statement: "A looser limit never gives less riding time.",
});

export const trainingLoadNeverFalls = neverLess(TRAINING_LOAD, {
  id: "training-load-never-falls",
  blocks: true,
  because: STILL_ALLOWED,
  statement: "More weekly hours never give less training load.",
});

export const longestRideNeverFalls = neverLess(LONGEST_RIDE, {
  id: "longest-ride-never-falls",
  blocks: true,
  because: STILL_ALLOWED,
  statement: "A longer longest ride never makes the plan's longest ride shorter.",
});

export const hardSessionsNeverFall = neverLess(HARD_SESSIONS, {
  id: "hard-sessions-never-fall",
  blocks: true,
  because: STILL_ALLOWED,
  statement: "More ride days, or more hard sessions allowed, never give fewer hard sessions.",
});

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
