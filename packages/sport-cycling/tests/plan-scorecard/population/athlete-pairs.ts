import { dateAfter, DAYS_IN_A_WEEK } from "../../../src/plan-scorecard/civil-date.js";
import { athleteCardOf } from "../../../src/plan-scorecard/from-creation-draft.js";
import type {
  ComparedAthletes,
  Population,
} from "../../../src/plan-scorecard/population/population-rule.js";
import { sampleAthletes } from "../athletes/random-athletes.js";
import {
  hoursTo,
  longestRideTo,
  oneMoreWeek,
  withWeek,
  type Edit,
  type Input,
} from "../relations/input-edits.js";
import type { Planner } from "../relations/pair-run.js";

const HOURS_APART = 2;

interface NamedInput {
  readonly name: string;
  readonly input: Input;
}

interface InputPair {
  readonly one: NamedInput;
  readonly other: NamedInput;
  readonly inputs: readonly string[];
}

const SMALLEST_STEPS: readonly (readonly [string, Edit])[] = [
  ["weekly hours", hoursTo((hours) => hours + 0.5)],
  ["longest ride", longestRideTo((hours) => hours + 0.5)],
  ["plan weeks", oneMoreWeek],
];

function goalOver(weeks: number, { goal }: Input, today: string): Input["goal"] {
  return goal.kind === "focus"
    ? { ...goal, weeks }
    : { ...goal, date: dateAfter(today, weeks * DAYS_IN_A_WEEK - 1) };
}

function withoutLimits(input: Input, weeks: number, today: string): Input {
  const { maxHardSessionsPerWeek } = input.overrides;
  return {
    ...input,
    goal: goalOver(weeks, input, today),
    limits: { rules: [] },
    overrides: {
      start: today,
      ...(maxHardSessionsPerWeek === undefined ? {} : { maxHardSessionsPerWeek }),
    },
    today,
    firstDay: 1,
  };
}

const isRegular = ({ week }: Input) => week.baseline === "regular";
const goalText = ({ goal }: Input) => (goal.kind === "focus" ? goal.focus : goal.kind);

function areVeryDifferent(one: Input, other: Input): boolean {
  const hours = [one.week.weeklyHoursLimit, other.week.weeklyHoursLimit];
  return (
    one.week.mode === other.week.mode &&
    Math.max(...hours) >= HOURS_APART * Math.min(...hours) &&
    goalText(one) !== goalText(other) &&
    isRegular(one) !== isRegular(other)
  );
}

function veryDifferentPairs(people: readonly NamedInput[]): InputPair[] {
  const left = [...people];
  const pairs: InputPair[] = [];
  while (left.length > 0) {
    const [one] = left.splice(0, 1);
    const index = left.findIndex(({ input }) => areVeryDifferent(one.input, input));
    if (index === -1) continue;
    const [other] = left.splice(index, 1);
    pairs.push({ one, other, inputs: ["weekly hours", "goal", "usual riding"] });
  }
  return pairs;
}

function withGoalAndRidingOf(one: NamedInput, other: NamedInput): InputPair {
  const { goal, week } = other.input;
  return {
    one,
    other: {
      name: `${one.name} with the goal and riding of ${other.name}`,
      input: withWeek({ ...one.input, goal }, { baseline: week.baseline }),
    },
    inputs: ["goal", "usual riding"],
  };
}

function almostTheSamePairs(people: readonly NamedInput[]): InputPair[] {
  return people.flatMap(({ name, input }, index) => {
    const [step, edit] = SMALLEST_STEPS[index % SMALLEST_STEPS.length];
    const edited = edit(input);
    return edited === null
      ? []
      : [
          {
            one: { name, input: edited.before },
            other: { name: `${name} with ${edited.to}`, input: edited.after },
            inputs: [step],
          },
        ];
  });
}

export interface InputPopulation {
  readonly veryDifferent: readonly InputPair[];
  readonly sameHours: readonly InputPair[];
  readonly almostTheSame: readonly InputPair[];
}

export function samplePopulation(seed: number, count: number): InputPopulation {
  const [first] = sampleAthletes(seed, 1);
  const people = sampleAthletes(seed, count).map((input, index) => ({
    name: `Athlete ${index + 1}`,
    input: withoutLimits(input, 12, first.today),
  }));
  const veryDifferent = veryDifferentPairs(people);
  return {
    veryDifferent,
    sameHours: veryDifferent.map(({ one, other }) => withGoalAndRidingOf(one, other)),
    almostTheSame: almostTheSamePairs(people),
  };
}

export function plannedPopulation(population: InputPopulation, planner: Planner): Population {
  const planned = (pairs: readonly InputPair[]) =>
    pairs.flatMap(({ one, other, inputs }): ComparedAthletes[] => {
      const [left, right] = [planner(one.input), planner(other.input)];
      if (left === null || right === null) return [];
      return [
        {
          athletes: [one.name, other.name],
          inputs,
          plans: [
            { card: athleteCardOf(one.input), plan: left },
            { card: athleteCardOf(other.input), plan: right },
          ],
        },
      ];
    });
  return {
    veryDifferent: planned(population.veryDifferent),
    sameHours: planned(population.sameHours),
    almostTheSame: planned(population.almostTheSame),
  };
}
