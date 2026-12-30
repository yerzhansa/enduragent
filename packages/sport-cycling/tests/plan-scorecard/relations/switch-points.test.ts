import { beforeAll, describe, expect, it } from "vitest";
import type { AthleteCard } from "../../../src/plan-scorecard/athlete.js";
import { SMOOTH_PARTS } from "../../../src/plan-scorecard/distance/plan-distance.js";
import type { ScorecardPlan } from "../../../src/plan-scorecard/plan.js";
import { smallStepSmallChange } from "../../../src/plan-scorecard/relations/stability.js";
import { PROVISIONAL_THRESHOLDS } from "../../../src/plan-scorecard/thresholds/index.js";
import { differences } from "../athletes/merge-list.js";
import { HANG_LIMIT_MS } from "../hang-limit.js";
import {
  hardRide,
  rideChanged,
  SOUND_ATHLETE,
  SOUND_PLAN,
  withoutDates,
} from "../plans/sound-plan.js";
import { at, easyRide, SUNDAY, TUESDAY, writtenPlan } from "../plans/written-plan.js";
import {
  hasTwoPlans,
  INPUT_SWEEPS,
  stepsOf,
  SWEPT_ATHLETES,
  type SweptPair,
  type SweptStep,
} from "./input-sweeps.js";
import {
  jumpLines,
  jumpsIn,
  LARGE_JUMPS,
  ONLY_RIDE_DAY_IS_BLOCKED,
  sweptSteps,
} from "./jump-list.js";
import { listedIn, readableChanges } from "./list-file.js";
import { HOW_TO_READ_A_MEASURED_CHANGE, PAIR_LIST_COMMAND } from "./pair-list.js";
import { todaysPlanner, type Planner } from "./pair-run.js";
import { SWITCH_POINTS, switchPointFor } from "./switch-points.js";

const GROUP_RIDE_SWEEP = "limits.rules[fixed-ride].minutes";

let steps: readonly SweptPair[] = [];
let lines: readonly string[] = [];

beforeAll(() => {
  steps = sweptSteps();
  lines = jumpLines(steps);
}, HANG_LIMIT_MS);

const withHardParts = (plan: ScorecardPlan | null, percent: number): ScorecardPlan | null =>
  plan && {
    ...plan,
    weeks: plan.weeks.map((week) => ({
      ...week,
      sessions: week.sessions.map((session) => ({
        ...session,
        steps:
          session.steps?.map((step) =>
            step.target.kind === "range" && step.target.high > 75
              ? { ...step, target: at(percent) }
              : step,
          ) ?? null,
      })),
    })),
  };

const linesAfterTwoHours = (planner: Planner, after: ReturnType<Planner>) =>
  jumpLines(
    stepsOf(GROUP_RIDE_SWEEP, INPUT_SWEEPS[GROUP_RIDE_SWEEP], (input) =>
      input.limits.rules.some((rule) => rule.kind === "fixed-ride" && rule.minutes > 120)
        ? after
        : planner(input),
    ),
  ).filter((line) => line.includes("| 120 minutes to 125 minutes, "));

describe("one small step in one answer", () => {
  it.each(Object.keys(INPUT_SWEEPS))("is tried many times for %s", (input) => {
    const planned = steps.filter((step) => step.input === input).filter(hasTwoPlans);
    expect(planned.length).toBeGreaterThanOrEqual(10);
  });

  it("makes exactly the large jumps on the list, of the same size", () => {
    const listed = listedIn(LARGE_JUMPS);
    const changes = readableChanges({ file: LARGE_JUMPS, today: lines, listed });
    expect(changes, HOW_TO_READ_A_MEASURED_CHANGE).toEqual([]);
  });

  it("has a name for each large jump on the list", () => {
    const nameless = listedIn(LARGE_JUMPS).filter((line) => line.endsWith(LARGE_JUMPS.nameless));
    expect(nameless, LARGE_JUMPS.howToName).toEqual([]);
  });

  it.each([...SWITCH_POINTS.map(({ id }) => id), ONLY_RIDE_DAY_IS_BLOCKED])(
    "still makes a large jump at %s",
    (id) => {
      const help = `The planner no longer jumps at ${id}. If it got better, remove this switch point from switch-points.ts and run ${PAIR_LIST_COMMAND}.`;
      expect(lines.filter((line) => line.endsWith(` ${id}`)).length, help).toBeGreaterThan(0);
    },
  );

  it(
    "makes a jump without a name when the planner reacts too much to one more minute",
    () => {
      const found = linesAfterTwoHours(todaysPlanner, ONE_RIDE);
      expect(found.length).toBeGreaterThanOrEqual(Object.keys(SWEPT_ATHLETES).length);
      expect(found.filter((line) => !line.endsWith(LARGE_JUMPS.nameless))).toEqual([]);
    },
    HANG_LIMIT_MS,
  );

  it(
    "makes other jumps when hard rides are too hard for riders with fixed days who test first",
    () => {
      const sweep = "week.longestWorkoutHours";
      const linesOf = (planner: Planner) =>
        jumpLines(stepsOf(sweep, INPUT_SWEEPS[sweep], planner)).slice(
          Object.keys(INPUT_SWEEPS).length,
        );
      const tooHard: Planner = (input) => {
        const plan = todaysPlanner(input);
        return input.week.mode === "fixed" && input.overrides.ftp?.kind === "test-first"
          ? withHardParts(plan, 150)
          : plan;
      };
      expect(differences(linesOf(tooHard), linesOf(todaysPlanner))).not.toEqual([]);
    },
    HANG_LIMIT_MS,
  );

  it(
    "makes a line without a name when the planner suddenly gives no plan",
    () => {
      const found = linesAfterTwoHours(todaysPlanner, null);
      expect(found).toHaveLength(Object.keys(SWEPT_ATHLETES).length);
      for (const line of found)
        expect(line).toMatch(/, whole plan \| no plan after the step \| NO SWITCH POINT$/u);
    },
    HANG_LIMIT_MS,
  );
});

const ONE_RIDE = writtenPlan("One ride", [{ rides: [easyRide(TUESDAY, 5)] }]);

const lostInTheStep = (step: SweptStep): SweptStep => ({
  ...step,
  after: ONE_RIDE,
  pair: { ...step.pair, after: { ...step.pair.after, plan: ONE_RIDE } },
});

describe("a step that loses almost the whole plan", () => {
  it.each(Object.keys(INPUT_SWEEPS))("has no name for %s", (input) => {
    const lost = steps
      .filter((step) => step.input === input)
      .filter(hasTwoPlans)
      .map(lostInTheStep);
    const stepsWith = (kind: "chosen" | "flexible") =>
      lost.filter(({ pair }) => pair.before.card.rideDays.kind === kind).length;
    expect(stepsWith("chosen")).toBeGreaterThan(0);
    expect(stepsWith("flexible") > 0).toBe(input !== "week[fixed].usableWeekdays");
    expect(new Set(jumpsIn(lost).map(({ step }) => step)).size).toBe(lost.length);
    expect(lost.flatMap((step) => switchPointFor(step)?.id ?? [])).toEqual([]);
  });
});

describe("how far a name of a switch point reaches", () => {
  const weeksOf = (count: number, minutes = 60) =>
    writtenPlan(
      "Weeks",
      Array.from({ length: count }, () => ({ rides: [easyRide(TUESDAY, minutes)] })),
    );
  const stepBetween = (
    input: string,
    before: SweptStep["before"],
    after: SweptStep["after"],
    answers: Partial<AthleteCard> = {},
  ): SweptStep => {
    const card = { ...SOUND_ATHLETE, ...answers };
    const [athlete] = Object.values(SWEPT_ATHLETES);
    return {
      input,
      athlete: "Athlete",
      from: 1,
      to: 2,
      before,
      after,
      edited: { before: athlete, after: athlete, from: "one", to: "two" },
      pair: {
        athlete: "Athlete",
        change: { input, from: "one", to: "two" },
        before: { card, plan: before },
        after: { card, plan: after },
      },
    };
  };
  const nameOf = (...step: Parameters<typeof stepBetween>) =>
    switchPointFor(stepBetween(...step))?.id ?? null;
  const forAnEvent = { goal: { kind: "event", date: "1999-01-31" } } as const;

  it("one more week is much for a plan of up to 10 weeks", () => {
    const name = "short-plan-gets-one-more-week";
    expect(nameOf("today", weeksOf(9), weeksOf(10))).toBe(name);
    expect(nameOf("today", weeksOf(10), weeksOf(11))).toBeNull();
    expect(nameOf("today", weeksOf(8), weeksOf(10))).toBeNull();
  });

  it("one more day is much for an event plan of up to 4 weeks", () => {
    const name = "last-days-before-the-event-move";
    expect(nameOf("today", weeksOf(4), weeksOf(4, 50), forAnEvent)).toBe(name);
    expect(nameOf("today", weeksOf(5), weeksOf(5, 50), forAnEvent)).toBeNull();
    expect(nameOf("today", weeksOf(4), weeksOf(4, 50))).toBeNull();
  });

  it("neither name fits when the weeks lose more than half of their hours", () => {
    expect(nameOf("today", weeksOf(4), weeksOf(4, 30), forAnEvent)).not.toBeNull();
    expect(nameOf("today", weeksOf(4), weeksOf(4, 29), forAnEvent)).toBeNull();
    expect(nameOf("today", weeksOf(9), weeksOf(10, 30))).not.toBeNull();
    expect(nameOf("today", weeksOf(9), weeksOf(10, 29))).toBeNull();
  });
});

describe("the rule for one small step", () => {
  const compare = (after: typeof SOUND_PLAN) =>
    smallStepSmallChange.run(
      {
        athlete: "Athlete",
        change: { input: "weekly hours", from: "6", to: "6.5" },
        before: { card: SOUND_ATHLETE, plan: SOUND_PLAN },
        after: { card: SOUND_ATHLETE, plan: after },
      },
      PROVISIONAL_THRESHOLDS,
    );

  it("passes a small change and leaves the days of the rides out", () => {
    expect(compare(rideChanged(SOUND_PLAN, 1, SUNDAY, { minutes: 110 })).result).toBe("pass");
    expect(compare(withoutDates(SOUND_PLAN)).result).toBe("pass");
  });

  it("names every part of the plan that jumps", () => {
    const outcome = compare(writtenPlan("One hard ride", [{ rides: [hardRide(TUESDAY)] }]));
    expect(
      outcome.result === "fail" ? outcome.violations.map(({ problem }) => problem) : [],
    ).toEqual(SMOOTH_PARTS.map((part) => `the smallest step makes a large jump in ${part}`));
  });
});
