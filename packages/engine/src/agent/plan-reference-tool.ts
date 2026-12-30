import { tool, zodSchema } from "ai";
import {
  PlanReferenceToolResultSchema,
  RequestPlanReferenceInputSchema,
  type ActivePlanReadModel,
  type PlanReferenceSelection,
  type PlanWorkoutReadModel,
  type RequestPlanReferenceInput,
} from "@enduragent/coach-contract";
import type { PlanningReadPort } from "../host-ports.js";
import { getTurnContext } from "./turn-context.js";

export const PLAN_REFERENCE_TOOL_NAME = "read_plan_reference";

function coachWorkout({ content: _content, ...workout }: PlanWorkoutReadModel) {
  return workout;
}

function coachPlan({ ftpWatts: _ftpWatts, ...plan }: ActivePlanReadModel) {
  return {
    ...plan,
    workouts: plan.workouts.map(coachWorkout),
    todayWorkout: plan.todayWorkout === null ? null : coachWorkout(plan.todayWorkout),
  };
}

function wrongCombination({ kind, workoutId }: RequestPlanReferenceInput) {
  const error = "invalid_combination" as const;
  if (kind === "workout_detail" && workoutId === undefined) {
    return {
      error,
      details:
        "kind workout_detail needs workoutId. Send the exact workoutId from a prior result, or read current_week first to find it.",
    };
  }
  if (kind !== "workout_detail" && workoutId !== undefined) {
    return {
      error,
      details: `kind ${kind} takes no workoutId. Leave workoutId out, or use workout_detail to read that workout.`,
    };
  }
  return null;
}

export function createPlanReferenceTool(input: { readonly planning: PlanningReadPort }) {
  return tool({
    description:
      "Read the athlete's current saved Plan and request one standard read-only Plan card. Use active_plan_summary for Plan-level questions, current_week for week/date questions, and workout_detail only after a prior result supplied the exact workoutId. A workout's athleteNote, and each entry in upcomingNotes, is the athlete's own words about that one workout, written for the coach: take it into account and you may bring it up. A note is not a request to change the Plan; propose a Plan change only through the usual Chat flow, never on your own. Before the Plan starts, an outside-plan-dates result still lists upcomingNotes. A workout's targets list its steps in % of FTP, and its purpose says what the workout is for. When the plan's ftpKnown is false, no FTP is set yet, so the athlete rides those targets by feel.",
    inputSchema: zodSchema(RequestPlanReferenceInputSchema),
    execute: async (request: RequestPlanReferenceInput, options: unknown) => {
      const refusal = wrongCombination(request);
      if (refusal !== null) return refusal;
      const readModel = await input.planning.getPlanningReadModel();
      if (readModel.status === "no-plan") {
        return PlanReferenceToolResultSchema.parse({ status: "unavailable", reason: "no-plan" });
      }
      const plan = coachPlan(readModel.plan);
      let selection: PlanReferenceSelection;
      let workout = null;
      const outsidePlanDates = () =>
        PlanReferenceToolResultSchema.parse({
          status: "unavailable",
          reason: "outside-plan-dates",
          upcomingNotes: plan.upcomingNotes,
          upcomingNotesLeftOut: plan.upcomingNotesLeftOut,
        });
      if (request.kind === "active_plan_summary") {
        if (plan.currentWeek === null) return outsidePlanDates();
        selection = { kind: request.kind, planId: plan.id };
      } else if (request.kind === "current_week") {
        if (plan.currentWeek === null) return outsidePlanDates();
        selection = { kind: request.kind, planId: plan.id, weekNumber: plan.currentWeek };
      } else {
        workout = plan.workouts.find((candidate) => candidate.id === request.workoutId) ?? null;
        if (workout === null) {
          return PlanReferenceToolResultSchema.parse({
            status: "unavailable",
            reason: "workout-not-found",
          });
        }
        selection = {
          kind: request.kind,
          planId: plan.id,
          workoutId: workout.id,
        };
      }
      const context = getTurnContext(options);
      if (context?.chatId === "desktop") context.planReference.selection = selection;
      return PlanReferenceToolResultSchema.parse({
        status: "ready",
        selection,
        plan,
        workout,
      });
    },
  });
}
