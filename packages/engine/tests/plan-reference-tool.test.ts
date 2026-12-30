import type {
  PlanningReadModel,
  PlanWorkoutContent,
  PlanWorkoutReadModel,
} from "@enduragent/coach-contract";
import { asSchema } from "ai";
import { describe, expect, it, vi } from "vitest";
import { createPlanReferenceTool } from "../src/agent/plan-reference-tool.js";
import { isUntrustedEnvelope, markUntrustedResult } from "../src/agent/prompt-fence.js";
import { createTurnContext } from "../src/agent/turn-context.js";

const planning: PlanningReadModel = {
  schemaVersion: 1,
  status: "ready",
  asOfDateKey: 20260826,
  plan: {
    id: "plan-1",
    name: "Twelve-week base",
    goal: "Build consistency",
    lifecycle: "active",
    startDateKey: 20260824,
    targetDateKey: null,
    currentWeek: 1,
    totalWeeks: 12,
    phase: "Base",
    weekStartDateKey: 20260824,
    weekEndDateKey: 20260830,
    workouts: [
      {
        id: "workout-1",
        dateKey: 20260826,
        sport: "cycling",
        name: "Tempo builder",
        durationSeconds: 3_600,
        targets: "3 × 8 min",
        purpose: "Sustainable power",
        safetyGuardrail: "Stop if the warm-up feels wrong",
        origin: "coach",
        navigation: { destination: "plan", focus: "workout", entityId: "workout-1" },
      },
    ],
    todayWorkout: null,
    navigation: { destination: "plan", focus: "active-plan", entityId: "plan-1" },
  },
};

async function execute(
  request: unknown,
  context = createTurnContext({
    language: { language: "en", source: "default", locale: "en-GB" },
    resolvedCs: null,
    chatId: "desktop",
    athleteText: "Show my Plan",
    turnId: "turn-1",
  }),
) {
  const read = vi.fn(async () => planning);
  const planTool = createPlanReferenceTool({ planning: { getPlanningReadModel: read } });
  const checked = await asSchema(planTool.inputSchema).validate?.(request);
  if (checked?.success !== true) {
    throw new Error("The input form refuses this request.", { cause: checked?.error });
  }
  const result = await (planTool.execute as (input: unknown, options: unknown) => Promise<unknown>)(
    checked.value,
    { experimental_context: context },
  );
  return { context, read, result };
}

const noted: PlanningReadModel = {
  schemaVersion: 1,
  status: "ready",
  asOfDateKey: 19980107,
  plan: {
    id: "plan-1998",
    name: "Synthetic base",
    goal: "Ride longer",
    lifecycle: "active",
    startDateKey: 19980105,
    targetDateKey: null,
    currentWeek: 1,
    totalWeeks: 12,
    phase: "Base",
    weekStartDateKey: 19980105,
    weekEndDateKey: 19980111,
    workouts: [
      {
        id: "workout-1998",
        dateKey: 19980107,
        sport: "cycling",
        name: "Endurance ride",
        durationSeconds: 3_600,
        origin: "coach",
        navigation: { destination: "plan", focus: "workout", entityId: "workout-1998" },
        athleteNote: {
          text: "Legs heavy after moving house.",
          savedAt: "1998-01-04T18:30:00.000Z",
        },
      },
    ],
    todayWorkout: null,
    navigation: { destination: "plan", focus: "active-plan", entityId: "plan-1998" },
    upcomingNotes: [
      {
        planWorkoutId: "workout-1998-later",
        dateKey: 19980114,
        name: "Long ride",
        text: "Riding with a friend, so it may run long.",
        savedAt: "1998-01-04T18:30:00.000Z",
      },
    ],
    upcomingNotesLeftOut: 0,
  },
};

describe("read_plan_reference tool", () => {
  it("returns each workout's purpose and % targets, and whether an FTP is set, inside the untrusted wrapper", async () => {
    const steps = "warm-up 10m 45-65%; 40m 56-75%; cool-down 10m 45%";
    const described: PlanningReadModel = {
      ...noted,
      plan: {
        ...noted.plan,
        ftpKnown: false,
        workouts: [
          {
            id: "workout-1998",
            dateKey: 19980107,
            sport: "Ride",
            name: "endurance 60",
            durationSeconds: 3_600,
            targets: steps,
            purpose: "Builds your aerobic base.",
            safetyGuardrail: null,
            origin: "coach",
            navigation: { destination: "plan", focus: "workout", entityId: "workout-1998" },
          },
        ],
      },
    };
    const planTool = markUntrustedResult(
      createPlanReferenceTool({ planning: { getPlanningReadModel: async () => described } }),
    );
    const execute = planTool.execute;
    if (execute === undefined) throw new Error("Missing read_plan_reference");
    const result: unknown = await execute(
      { kind: "workout_detail", workoutId: "workout-1998" },
      { toolCallId: "tool-1", messages: [] },
    );
    if (!isUntrustedEnvelope(result)) throw new TypeError("Expected the untrusted wrapper");
    expect(result.data).toMatchObject({
      status: "ready",
      plan: { ftpKnown: false, workouts: [{ targets: steps }] },
      workout: { purpose: "Builds your aerobic base.", targets: steps },
    });
    expect(planTool.description).toContain(
      "A workout's targets list its steps in % of FTP, and its purpose says what the workout is for.",
    );
    expect(planTool.description).toContain(
      "When the plan's ftpKnown is false, no FTP is set yet, so the athlete rides those targets by feel.",
    );
  });

  it("leaves out the step rows and FTP watts that the read keeps for the Chat card", async () => {
    const workout: PlanWorkoutReadModel = {
      id: "workout-1998",
      dateKey: 19980107,
      sport: "Ride",
      name: "endurance 60",
      durationSeconds: 3_600,
      targets: "40m 56-75%",
      purpose: "Builds your aerobic base.",
      safetyGuardrail: null,
      origin: "coach",
      navigation: { destination: "plan", focus: "workout", entityId: "workout-1998" },
    };
    const content: PlanWorkoutContent = {
      version: 1,
      zone: "endurance",
      load: 40,
      why: "aerobic-base",
      blocks: [
        {
          kind: "step",
          step: { part: "main", seconds: 2_400, target: { kind: "range", low: 56, high: 75 } },
        },
      ],
    };
    const read = (withCardFields: boolean): PlanningReadModel => ({
      ...noted,
      plan: {
        ...noted.plan,
        ftpKnown: true,
        ...(withCardFields ? { ftpWatts: 250 } : {}),
        workouts: [withCardFields ? { ...workout, content } : workout],
        todayWorkout: withCardFields ? { ...workout, content } : workout,
      },
    });
    const run = async (model: PlanningReadModel): Promise<unknown> => {
      const execute = createPlanReferenceTool({
        planning: { getPlanningReadModel: async () => model },
      }).execute;
      if (execute === undefined) throw new Error("Missing read_plan_reference");
      return execute(
        { kind: "workout_detail", workoutId: "workout-1998" },
        { toolCallId: "tool-1", messages: [] },
      );
    };
    const seen = await run(read(true));
    expect(seen).toEqual(await run(read(false)));
    expect(JSON.stringify(seen)).not.toContain("ftpWatts");
    expect(JSON.stringify(seen)).not.toContain("blocks");
  });

  it("returns the athlete's notes and frames them as the athlete's own words", async () => {
    const planTool = createPlanReferenceTool({
      planning: { getPlanningReadModel: async () => noted },
    });
    const result = await (
      planTool.execute as (input: unknown, options: unknown) => Promise<unknown>
    )({ kind: "workout_detail", workoutId: "workout-1998" }, { experimental_context: undefined });
    expect(result).toMatchObject({
      status: "ready",
      workout: { athleteNote: { text: "Legs heavy after moving house." } },
      plan: { upcomingNotes: [{ text: "Riding with a friend, so it may run long." }] },
    });
    expect(planTool.description).toContain(
      "A workout's athleteNote, and each entry in upcomingNotes, is the athlete's own words about that one workout, written for the coach: take it into account and you may bring it up.",
    );
    expect(planTool.description).toContain(
      "A note is not a request to change the Plan; propose a Plan change only through the usual Chat flow, never on your own.",
    );
    expect(planTool.description).toContain(
      "Before the Plan starts, an outside-plan-dates result still lists upcomingNotes.",
    );
  });

  it.each(["active_plan_summary", "current_week"] as const)(
    "returns the athlete's notes for %s before the Plan starts, and records no card",
    async (kind) => {
      const notBegun: PlanningReadModel = {
        schemaVersion: 1,
        status: "ready",
        asOfDateKey: 19980102,
        plan: {
          ...noted.plan,
          startDateKey: 19980105,
          currentWeek: null,
          phase: null,
          weekStartDateKey: null,
          weekEndDateKey: null,
          workouts: [],
          upcomingNotes: [
            {
              planWorkoutId: "workout-1998-first",
              dateKey: 19980105,
              name: "Endurance ride",
              text: "My knee is sore, please keep the first ride easy.",
              savedAt: "1998-01-02T09:00:00.000Z",
            },
          ],
          upcomingNotesLeftOut: 3,
        },
      };
      const context = createTurnContext({
        language: { language: "en", source: "default", locale: "en-GB" },
        resolvedCs: null,
        chatId: "desktop",
        athleteText: "How should I ride on Monday?",
        turnId: "turn-1",
      });
      const planTool = createPlanReferenceTool({
        planning: { getPlanningReadModel: async () => notBegun },
      });
      const result = await (
        planTool.execute as (input: unknown, options: unknown) => Promise<unknown>
      )({ kind }, { experimental_context: context });
      expect(result).toEqual({
        status: "unavailable",
        reason: "outside-plan-dates",
        upcomingNotes: [
          {
            planWorkoutId: "workout-1998-first",
            dateKey: 19980105,
            name: "Endurance ride",
            text: "My knee is sore, please keep the first ride easy.",
            savedAt: "1998-01-02T09:00:00.000Z",
          },
        ],
        upcomingNotesLeftOut: 3,
      });
      expect(context.planReference.selection).toBeNull();
    },
  );

  it.each([
    ["active_plan_summary", { kind: "active_plan_summary", planId: "plan-1" }],
    ["current_week", { kind: "current_week", planId: "plan-1", weekNumber: 1 }],
  ] as const)("records one typed %s selection for Desktop", async (kind, selection) => {
    const value = await execute({ kind });
    expect(value.read).toHaveBeenCalledOnce();
    expect(value.context.planReference.selection).toEqual(selection);
    expect(value.result).toMatchObject({ status: "ready", selection });
  });

  it("requires the exact Planning-owned workout ID", async () => {
    const ready = await execute({ kind: "workout_detail", workoutId: "workout-1" });
    expect(ready.context.planReference.selection).toEqual({
      kind: "workout_detail",
      planId: "plan-1",
      workoutId: "workout-1",
    });
    const missing = await execute({ kind: "workout_detail", workoutId: "made-up" });
    expect(missing.result).toEqual({ status: "unavailable", reason: "workout-not-found" });
    expect(missing.context.planReference.selection).toBeNull();
  });

  it.each([
    [{ kind: "workout_detail" }, "kind workout_detail needs workoutId"],
    [{ kind: "current_week", workoutId: "workout-1" }, "kind current_week takes no workoutId"],
    [
      { kind: "active_plan_summary", workoutId: "workout-1" },
      "kind active_plan_summary takes no workoutId",
    ],
  ])(
    "says what to correct in a wrong combination, and reads no Plan: %j",
    async (request, says) => {
      const value = await execute(request);
      expect(value.result).toEqual({
        error: "invalid_combination",
        details: expect.stringContaining(says),
      });
      expect(value.read).not.toHaveBeenCalled();
      expect(value.context.planReference.selection).toBeNull();
    },
  );

  it("returns Plan data outside Desktop without recording a host card", async () => {
    const context = createTurnContext({
      language: { language: "en", source: "default", locale: "en-GB" },
      resolvedCs: null,
      chatId: "telegram:42",
      athleteText: "Show my Plan",
      turnId: "turn-1",
    });
    const value = await execute({ kind: "active_plan_summary" }, context);
    expect(value.result).toMatchObject({ status: "ready" });
    expect(context.planReference.selection).toBeNull();
  });
});
