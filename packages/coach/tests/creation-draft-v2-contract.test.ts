import { describe, expect, it } from "vitest";
import {
  PlanCreationDraftSchema,
  PlanCreationInputSchema,
  type PlanCreationInput,
  type PlanCreationLimitRule,
} from "@enduragent/coach-contract";
import { buildCreationDraft, type CreationBuildInput } from "@enduragent/sport-cycling";

const WEEK: PlanCreationInput["week"] = {
  mode: "fixed",
  usableWeekdays: [2, 4, 6, 7],
  weeklyHoursLimit: 7,
  longestWorkoutHours: 3,
  baseline: "regular",
  source: { kind: "history", windowStart: "1998-10-19", windowEnd: "1998-11-29" },
};

function contractInput(
  goal: PlanCreationInput["goal"],
  rules: PlanCreationLimitRule[] = [],
): PlanCreationInput {
  return PlanCreationInputSchema.parse({
    version: 2,
    goal,
    week: WEEK,
    limits: { rules },
    overrides: {},
    history: null,
  });
}

function buildInput(input: PlanCreationInput): CreationBuildInput {
  const { goal } = input;
  if (goal.kind === "event-candidate") throw new Error("resolve the candidate first");
  return {
    goal: goal.kind === "event-manual" ? { kind: "event", name: goal.name, date: goal.date } : goal,
    week: input.week,
    limits: input.limits,
    overrides: input.overrides,
    today: "1998-12-05",
    ftp: 248,
    firstDay: 1,
    fingerprintSource: input,
  };
}

const EVERY_WEEKDAY_GROUP_RIDE = [1, 2, 3, 4, 5, 6, 7].map((day): PlanCreationLimitRule => ({
  kind: "fixed-ride",
  day,
  minutes: 30,
  effort: "easy",
}));

const INPUTS: Readonly<Record<string, PlanCreationInput>> = {
  "raise-ftp": contractInput({ kind: "focus", focus: "raise-ftp", weeks: 8 }),
  endurance: contractInput({ kind: "focus", focus: "endurance", weeks: 24 }),
  climbing: contractInput({ kind: "focus", focus: "climbing", weeks: 12 }),
  general: contractInput({ kind: "focus", focus: "general", weeks: 4 }),
  "board 4 event": contractInput({
    kind: "event-manual",
    name: "Valley Gran Fondo",
    date: "1999-03-27",
  }),
  "a group ride every day": contractInput(
    { kind: "focus", focus: "general", weeks: 8 },
    EVERY_WEEKDAY_GROUP_RIDE,
  ),
};

describe("v2 builder output against the Draft contract", () => {
  it.each(Object.entries(INPUTS))("parses the %s Draft with its input", (_name, input) => {
    const built = buildCreationDraft(buildInput(input));
    if (built.kind !== "draft") throw new Error(built.explanation);
    const parsed = PlanCreationDraftSchema.parse({ ...built, answeredSummaries: [], input });
    expect(parsed.goal).toEqual(built.goal);
    expect(parsed.weeks.map((week) => week.phase)).toEqual(built.weeks.map((week) => week.phase));
    expect(parsed.weeks.every((week) => week.phase !== undefined)).toBe(true);
  });

  it("accepts the seven workouts a week of daily group rides", () => {
    const built = buildCreationDraft(buildInput(INPUTS["a group ride every day"]));
    if (built.kind !== "draft") throw new Error(built.explanation);
    expect(Math.max(...built.weeks.map((week) => week.workouts.length))).toBe(7);
    expect(() => PlanCreationDraftSchema.parse({ ...built, answeredSummaries: [] })).not.toThrow();
  });
});
