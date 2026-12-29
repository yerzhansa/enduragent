import type { AthleteCard } from "../../../src/plan-scorecard/athlete.js";
import { SMOOTH_PARTS } from "../../../src/plan-scorecard/distance/plan-distance.js";
import { smallStepSmallChange } from "../../../src/plan-scorecard/relations/stability.js";
import { PROVISIONAL_THRESHOLDS } from "../../../src/plan-scorecard/thresholds/index.js";
import {
  hasTwoPlans,
  INPUT_SWEEPS,
  stepsOf,
  type SweptPair,
  type SweptStep,
} from "./input-sweeps.js";
import type { ListWithNames } from "./list-file.js";
import { remembering, todaysPlanner, type Planner } from "./pair-run.js";
import { switchPointFor } from "./switch-points.js";

export const LARGE_JUMPS: ListWithNames = {
  name: "large-jumps.txt",
  headings: [
    "Large jumps of today's plan when one answer moves by one small step. The list decides; the name at the end only labels.",
    "It only measures: a line here blocks no release of the planner.",
    "It covers ten athletes only. On 150 random athletes 348 of 6,116 jumps (5.7%) had no name, so other athletes have jumps that no name explains.",
    "A step gets a line only when the load of the weeks, the content of the rides or the mix of intensity changes by more than 0.25 on a scale from 0 to 1, or when a plan is missing. So for every athlete, also these ten, these can go unseen: rides that move to other days, another order of the steps in a ride, other kinds of weeks, and any smaller change.",
    "Too strong a reaction to an answer, or to a combination of answers, that none of the swept athletes gives can go unseen.",
    "Three measured examples, not a limit: hard rides at 150% of FTP stay green when only athletes with these answers get them: an event and a fitness test first (this changes the plans of about 6 of 100 random athletes), a minute limit on one date and dates without hard riding (about 3 of 100), or 14 hours a week or more and dates without hard riding (about 1 of 100).",
    "In the two other lists, same-plan, same-plan-on-moved-dates and same-rides-on-shifted-days do see an unwanted reaction. The other pair rules there fail only when a reaction is too weak, goes the wrong way or leaves no plan.",
    "Input | athlete | step, part of the plan | size of the jump | name",
  ],
  inputColumn: 0,
  nameless: "NO SWITCH POINT",
  howToName: "Fix the planner, or add a switch point to switch-points.ts.",
};

export const ONLY_RIDE_DAY_IS_BLOCKED = "the-only-ride-day-is-blocked";

export interface Jump {
  readonly step: SweptStep;
  readonly part: string;
  readonly measured: number;
}

export function jumpsIn(steps: readonly SweptPair[]): Jump[] {
  return steps.filter(hasTwoPlans).flatMap((step) => {
    const outcome = smallStepSmallChange.run(step.pair, PROVISIONAL_THRESHOLDS);
    return outcome.result === "fail"
      ? outcome.violations.map(({ problem, measured }) => ({
          step,
          part: SMOOTH_PARTS.find((part) => problem.endsWith(` in ${part}`)) ?? problem,
          measured,
        }))
      : [];
  });
}

export function sweptSteps(planner: Planner = todaysPlanner): SweptPair[] {
  const remembered = remembering(planner);
  return Object.entries(INPUT_SWEEPS).flatMap(([input, sweep]) =>
    stepsOf(input, sweep, remembered),
  );
}

export const stepText = ({ pair }: SweptPair) => `${pair.change.from} to ${pair.change.to}`;

function hasNoDayToRide({ rideDays, rules }: AthleteCard): boolean {
  const isBlocked = (day: number) =>
    rules.some((rule) => rule.kind === "weekday-blocked" && rule.weekday === day);
  return rideDays.kind === "chosen" && rideDays.weekdays.every(isBlocked);
}

function lineWithoutAPlan(step: SweptPair): string {
  const without = [step.pair.before, step.pair.after].filter(({ plan }) => plan === null);
  return [
    step.input,
    step.athlete,
    `${stepText(step)}, whole plan`,
    without.length === 2
      ? "no plan"
      : `no plan ${step.after === null ? "after" : "before"} the step`,
    without.every(({ card }) => hasNoDayToRide(card))
      ? ONLY_RIDE_DAY_IS_BLOCKED
      : LARGE_JUMPS.nameless,
  ].join(" | ");
}

export function jumpLines(steps: readonly SweptPair[]): string[] {
  return [
    ...Object.keys(INPUT_SWEEPS).map((input) => {
      const planned = steps.filter((step) => step.input === input).filter(hasTwoPlans);
      return [input, "all athletes", "steps with two plans", planned.length, "count"].join(" | ");
    }),
    ...steps.filter((step) => !hasTwoPlans(step)).map(lineWithoutAPlan),
    ...jumpsIn(steps).map(({ step, part, measured }) =>
      [
        step.input,
        step.athlete,
        `${stepText(step)}, ${part}`,
        Number(measured.toFixed(3)),
        switchPointFor(step)?.id ?? LARGE_JUMPS.nameless,
      ].join(" | "),
    ),
  ];
}
