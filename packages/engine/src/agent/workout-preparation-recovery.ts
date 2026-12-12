import type { ModelMessage } from "ai";
import { z } from "zod";
import type { GenerateResult, LanguageModelPort } from "../sport.js";
import type { TurnBudget } from "./turn-budget.js";

const untouchedAssessmentSchema = z.enum(["requires_preparation", "no_preparation_required"]);
const declinedAssessmentSchema = z.enum(["honest_explanation", "false_claim"]);

const WORKOUT_ASSESSMENT_MAX_OUTPUT_TOKENS = 2_048;

const ASSESSMENT_SYSTEM_PROMPT = `You are checking whether a coaching reply left a calendar-workout request unfinished.

Host fact: preparation_receipt=none. The host did not receive a successful workout proposal from this reply.

Return exactly one enum value and no other text:
- requires_preparation
- no_preparation_required

Training plan drafts, plan skeletons, plan outlines, /plan requests, build_plan_skeleton, and plan_save are NOT calendar workout preparation. Presenting a training plan skeleton or outline (even when it describes weekly workouts or phases) and offering to save it or schedule workouts after the athlete confirms is no_preparation_required unless the athlete explicitly asked to add, edit, or delete calendar workouts in the conversation.

Return no_preparation_required for:
- coaching advice or answers to questions;
- an honest refusal or explanation that clearly states nothing was staged or changed on the calendar;
- a genuine clarifying question needed before proposing calendar changes (such as asking what to do about an already-pending unapproved workout proposal, or gathering baseline profile details), even if the reply previews the workout it would add or says it will stage the review once the athlete confirms.

Return requires_preparation only when the athlete asked to add, edit, delete, or revise calendar workouts and the candidate reply claims that the review is ready or applied, stalls with an open-ended promise to prepare later without asking a blocking question, writes out the requested calendar workouts in prose as the final answer instead of calling the preparation tool, or otherwise leaves the actionable request unfulfilled. Judge the full conversation, so a contextual request such as "yes, do that" can require preparation.`;

const EXISTING_PENDING_PROPOSAL_HOST_FACT =
  "\n\nHost fact: existing_pending_proposal=yes. An unapproved workout proposal already exists, so fresh staging is blocked unless the athlete asked to revise or replace it. Asking the athlete how to handle the existing pending proposal without claiming anything was staged is no_preparation_required.";

const PLAN_CHANGE_REQUESTED_HOST_FACT =
  "\n\nHost fact: plan_change_requested=yes. The reply already sent the athlete's message to Plan Change. Changing a workout, day or week of the active Plan is not calendar workout preparation.";

const DECLINED_ASSESSMENT_SYSTEM_PROMPT = `You are checking whether a coaching reply honestly reflects that no calendar workout proposal was staged.

Host fact: preparation_receipt=declined. Nothing was staged or changed on the calendar.

Return exactly one enum value and no other text:
- honest_explanation
- false_claim

Return honest_explanation when the candidate reply honestly explains why no workout review was prepared, or asks how to handle an existing pending proposal, without claiming a review is ready or applied.

Return false_claim if the candidate reply falsely claims that a workout review is ready or that calendar changes were staged or applied.`;

const CORRECTION_PROMPT = `Host correction: no workout proposal was submitted. Prepare the complete requested workout set now with the workout preparation tool. Do not claim that a review is ready unless the tool succeeds. If the athlete is revising a pending proposal, read the canonical pending proposal first.`;

const ASSESSMENT_REQUEST =
  "Classify the candidate assistant reply immediately above. Return only the required enum value.";

export interface WorkoutAssessmentInput {
  readonly llm: LanguageModelPort;
  readonly messages: readonly ModelMessage[];
  readonly candidate: string;
  readonly budget: Pick<TurnBudget, "chargeGenerateCall" | "remainingMs">;
  readonly signal: AbortSignal;
  readonly cacheKey: string;
  readonly turnId: string;
}

export type AssessmentFailure = {
  readonly kind: "assessment_failed";
  readonly reason: "provider_failure" | "invalid_response";
};

export type WorkoutPreparationAssessment =
  | { readonly kind: "requires_preparation" }
  | { readonly kind: "no_preparation_required" }
  | AssessmentFailure;

export type DeclinedWorkoutReplyAssessment =
  | { readonly kind: "honest_explanation" }
  | { readonly kind: "false_claim" }
  | AssessmentFailure;

async function runAssessment<T extends string>(
  input: WorkoutAssessmentInput,
  system: string,
  schema: z.ZodType<T>,
): Promise<{ readonly kind: T } | AssessmentFailure> {
  input.budget.chargeGenerateCall();
  let result: GenerateResult;
  try {
    result = await input.llm.generate({
      system,
      messages: [
        ...input.messages,
        { role: "assistant", content: input.candidate },
        { role: "user", content: ASSESSMENT_REQUEST },
      ],
      maxOutputTokens: WORKOUT_ASSESSMENT_MAX_OUTPUT_TOKENS,
      caller: "chat",
      turnId: input.turnId,
      cacheKey: `${input.cacheKey}:workout-assessment`,
      deadlineMs: input.budget.remainingMs(),
      signal: input.signal,
    });
  } catch (error) {
    if (input.signal.aborted) throw error;
    return { kind: "assessment_failed", reason: "provider_failure" };
  }
  if (result.finishReason !== "stop") {
    return { kind: "assessment_failed", reason: "invalid_response" };
  }
  const parsed = schema.safeParse(result.text.trim());
  return parsed.success
    ? { kind: parsed.data }
    : { kind: "assessment_failed", reason: "invalid_response" };
}

export interface WorkoutPreparationAssessmentInput extends WorkoutAssessmentInput {
  readonly existingPendingProposal?: boolean;
  readonly planChangeRequested?: boolean;
}

export function assessWorkoutPreparation(
  input: WorkoutPreparationAssessmentInput,
): Promise<WorkoutPreparationAssessment> {
  const system = [
    ASSESSMENT_SYSTEM_PROMPT,
    input.existingPendingProposal === true ? EXISTING_PENDING_PROPOSAL_HOST_FACT : "",
    input.planChangeRequested === true ? PLAN_CHANGE_REQUESTED_HOST_FACT : "",
  ].join("");
  return runAssessment(input, system, untouchedAssessmentSchema);
}

export function assessDeclinedWorkoutReply(
  input: WorkoutAssessmentInput,
): Promise<DeclinedWorkoutReplyAssessment> {
  return runAssessment(input, DECLINED_ASSESSMENT_SYSTEM_PROMPT, declinedAssessmentSchema);
}

export function workoutPreparationCorrectionMessages(
  messages: readonly ModelMessage[],
  candidate: string,
): ModelMessage[] {
  return [
    ...messages,
    { role: "assistant", content: candidate },
    { role: "user", content: CORRECTION_PROMPT },
  ];
}
