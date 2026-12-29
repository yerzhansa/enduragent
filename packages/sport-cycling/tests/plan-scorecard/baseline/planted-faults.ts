import {
  buildCreationDraft,
  type CreationDraftResult,
} from "../../../src/creation-draft-builder.js";
import { planOf } from "../../../src/plan-scorecard/from-creation-draft.js";
import type { Input } from "../relations/input-edits.js";
import { todaysPlanner, type Planner } from "../relations/pair-run.js";

export interface PlantedFault {
  readonly name: string;
  readonly hits: (input: Input) => boolean;
}

type Draft = Extract<CreationDraftResult, { readonly kind: "draft" }>;
type Workout = Draft["weeks"][number]["workouts"][number];

export const PERCENT_NOBODY_CAN_HOLD = 150;

const hasRule = ({ limits }: Input, kind: string) =>
  limits.rules.some((rule) => rule.kind === kind);

export const HARD_RIDES_NOBODY_CAN_RIDE: readonly PlantedFault[] = [
  {
    name: "for an event with a fitness test first",
    hits: ({ goal, overrides }) => goal.kind === "event" && overrides.ftp?.kind === "test-first",
  },
  {
    name: "for a minute limit on one date beside dates without hard riding",
    hits: (input) => hasRule(input, "date-duration") && hasRule(input, "no-hard-training"),
  },
  {
    name: "for 14 hours a week or more beside dates without hard riding",
    hits: (input) => input.week.weeklyHoursLimit >= 14 && hasRule(input, "no-hard-training"),
  },
];

function tooHard(workout: Workout): Workout {
  const { content } = workout;
  if (workout.pinned || workout.kind !== "hard" || content === undefined) return workout;
  const target = { kind: "steady", percent: PERCENT_NOBODY_CAN_HOLD } as const;
  const blocks = content.blocks.map((block) => {
    if (block.kind !== "repeat") return block;
    const [work, rest] = block.steps;
    return { ...block, steps: [{ ...work, target }, rest] as const };
  });
  return { ...workout, content: { ...content, blocks } };
}

export const withHardRidesNobodyCanRide: Planner = (input) => {
  const draft = buildCreationDraft(input);
  if (draft.kind !== "draft") return null;
  const weeks = draft.weeks.map((week) => ({ ...week, workouts: week.workouts.map(tooHard) }));
  return planOf({ ...draft, weeks });
};

export const hasAnEventAndFixedDays = ({ goal, week }: Input) =>
  goal.kind === "event" && week.mode === "fixed";

export const withThemOnlyInTheLastWeek: Planner = (input) => {
  const [today, hard] = [todaysPlanner(input), withHardRidesNobodyCanRide(input)];
  if (today === null || hard === null || !hasAnEventAndFixedDays(input)) return today;
  return { ...today, weeks: [...today.weeks.slice(0, -1), ...hard.weeks.slice(-1)] };
};
