import { z } from "zod";
import { ChatAttachmentReferenceSchema } from "./chat-attachment.js";
import {
  CoachDecisionAnswerSchema,
  CoachDecisionContinuationLineageSchema,
  CoachDecisionReadModelSchema,
} from "./coach-decision.js";
import { PlanHandoffSuggestionSchema, PlanReferenceSelectionSchema } from "./plan-chat-card.js";

export function canonicalTranscriptTimestamp(value: string): boolean {
  try {
    return new Date(value).toISOString() === value;
  } catch {
    return false;
  }
}

export const TranscriptPageTurnSchema = z
  .object({
    turnId: z.string().min(1),
    completedAt: z.string().refine(canonicalTranscriptTimestamp),
    athleteText: z.string(),
    coachText: z.string(),
    delivery: z.enum(["interrupted", "retried"]).optional(),
    attachments: z.array(ChatAttachmentReferenceSchema).max(5).optional(),
    planReference: PlanReferenceSelectionSchema.optional(),
    planHandoff: PlanHandoffSuggestionSchema.optional(),
  })
  .strict()
  .superRefine((value, context) => {
    if (
      value.delivery !== undefined &&
      (value.planReference !== undefined || value.planHandoff !== undefined)
    ) {
      context.addIssue({
        code: "custom",
        path: ["planHandoff"],
        message: "interrupted turns cannot carry Plan metadata",
      });
    }
  });
export type TranscriptPageTurn = z.infer<typeof TranscriptPageTurnSchema>;

export const TranscriptPageEntrySchema = z.discriminatedUnion("kind", [
  TranscriptPageTurnSchema.extend({ kind: z.literal("turn") }).strict(),
  z
    .object({
      kind: z.literal("decision-requested"),
      recordedAt: z.string().refine(canonicalTranscriptTimestamp),
      athleteText: z.string(),
      decision: CoachDecisionReadModelSchema,
    })
    .strict()
    .superRefine((value, context) => {
      if (value.decision.status !== "unanswered") {
        context.addIssue({
          code: "custom",
          path: ["decision", "status"],
          message: "decision request entry requires an unanswered decision",
        });
      }
    }),
  z
    .object({
      kind: z.literal("decision-answered"),
      recordedAt: z.string().refine(canonicalTranscriptTimestamp),
      decisionId: z.string().min(1),
      answer: CoachDecisionAnswerSchema,
      consequence: z.string().min(1).max(2_000),
      continuationId: z.string().min(1),
    })
    .strict(),
  z
    .object({
      kind: z.literal("decision-skipped"),
      recordedAt: z.string().refine(canonicalTranscriptTimestamp),
      decisionId: z.string().min(1),
    })
    .strict(),
  z
    .object({
      kind: z.literal("decision-abandoned"),
      recordedAt: z.string().refine(canonicalTranscriptTimestamp),
      decisionId: z.string().min(1),
      reason: z.literal("new_conversation"),
    })
    .strict(),
  z
    .object({
      kind: z.literal("decision-continuation-completed"),
      recordedAt: z.string().refine(canonicalTranscriptTimestamp),
      completedAt: z.string().refine(canonicalTranscriptTimestamp),
      decisionId: z.string().min(1),
      continuationId: z.string().min(1),
      turnId: z.string().min(1),
      coachText: z.string(),
      lineage: CoachDecisionContinuationLineageSchema.optional(),
    })
    .strict()
    .superRefine((value, context) => {
      if (value.recordedAt !== value.completedAt) {
        context.addIssue({
          code: "custom",
          path: ["completedAt"],
          message: "continuation completion timestamps must match",
        });
      }
    }),
]);
export type TranscriptPageEntry = z.infer<typeof TranscriptPageEntrySchema>;
