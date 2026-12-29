import { describe, expect, it } from "vitest";
import {
  longerLongestRideIsUsed,
  moreHoursGiveMoreRiding,
  moreRideDaysGiveMoreRiding,
} from "../../../src/plan-scorecard/relations/must-change.js";
import type { PairRule } from "../../../src/plan-scorecard/relations/pair-rule.js";
import { sampleAthletes } from "../athletes/random-athletes.js";
import { HANG_LIMIT_MS } from "../hang-limit.js";
import { withWeek, type Input } from "./input-edits.js";
import { INPUT_TABLE } from "./input-table.js";
import { editsIn, outcomesOf, remembering, todaysPlanner, type Planner } from "./pair-run.js";

const SEED = 20261228;
const ATHLETES = 120;

const athletes = sampleAthletes(SEED, ATHLETES);
const today = remembering(todaysPlanner);

const hasLimits = ({ limits }: Input) => limits.rules.length > 0;

const forgets =
  (answer: (input: Input) => Input): Planner =>
  (input) =>
    hasLimits(input) ? todaysPlanner(answer(input)) : today(input);

function failuresOf(rule: PairRule, planner: Planner): number {
  return editsIn(INPUT_TABLE)
    .filter(({ edit }) => edit.rules.includes(rule))
    .flatMap((each) => outcomesOf(each, athletes, planner))
    .filter((each) => each.rule === rule && each.outcome.result === "fail").length;
}

describe("a planner that forgets an answer of athletes with a limit", () => {
  it.each<[string, PairRule, (input: Input) => Input]>([
    [
      "weekly hours above 6",
      moreHoursGiveMoreRiding,
      (input) =>
        withWeek(input, {
          weeklyHoursLimit: Math.min(6, input.week.weeklyHoursLimit),
          longestWorkoutHours: Math.min(6, input.week.longestWorkoutHours),
        }),
    ],
    [
      "a longest ride above 2 hours",
      longerLongestRideIsUsed,
      (input) =>
        withWeek(input, { longestWorkoutHours: Math.min(2, input.week.longestWorkoutHours) }),
    ],
    [
      "ride days after the third",
      moreRideDaysGiveMoreRiding,
      (input) =>
        input.week.mode === "fixed"
          ? withWeek(input, { usableWeekdays: [...input.week.usableWeekdays].sort().slice(0, 3) })
          : input,
    ],
  ])(
    "fails the rule of that answer more often: %s",
    (_name, rule, answer) => {
      expect(failuresOf(rule, forgets(answer))).toBeGreaterThan(failuresOf(rule, today));
    },
    HANG_LIMIT_MS,
  );
});
