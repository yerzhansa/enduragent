import { z } from "zod";
import { CoachDecisionReadModelSchema } from "./coach-decision.js";
import { PlanReferenceSelectionSchema } from "./plan-chat-card.js";

export const MessageSchema = z
  .object({
    key: z.string().min(1),
    vars: z.record(z.string(), z.union([z.string(), z.number()])).optional(),
  })
  .strict();

export const TurnErrorClassSchema = z.enum([
  "budget",
  "overflow",
  "timeout",
  "rate_limit",
  "unknown",
]);
export type TurnErrorClass = z.infer<typeof TurnErrorClassSchema>;

export const TurnFailureKindSchema = z.enum([
  "auth",
  "billing",
  "model",
  "rate",
  "network",
  "timeout",
  "data_policy",
  "other",
]);
export type TurnFailureKind = z.infer<typeof TurnFailureKindSchema>;

export const HeldTurnFailureKindSchema = TurnFailureKindSchema.extract([
  "auth",
  "billing",
  "model",
]);
export type HeldTurnFailureKind = z.infer<typeof HeldTurnFailureKindSchema>;

export const AgentErrorKindSchema = z.enum([
  "rate_limit",
  "provider-auth",
  "provider-down",
  "intervals",
  "unknown",
  "detached",
  "openrouter-credits",
  "subscription-signed-out",
  "provider-credits",
  "model-unavailable",
  "openrouter-free-data-policy",
  "free-coach-credits",
  "free-coach-other-device",
  "free-coach-unavailable",
  "provider-refused",
  "reply-cut",
]);
export type AgentErrorKind = z.infer<typeof AgentErrorKindSchema>;

export const TurnStartEventSchema = z
  .object({
    type: z.literal("turn-start"),
    turnId: z.string(),
    chatId: z.string(),
  })
  .strict();

export const ToolStartEventSchema = z
  .object({
    type: z.literal("tool-start"),
    turnId: z.string(),
    toolName: z.string(),
  })
  .strict();

export const ToolEndEventSchema = z
  .object({
    type: z.literal("tool-end"),
    turnId: z.string(),
    toolName: z.string(),
    summary: z.string().optional(),
  })
  .strict();

export const StepTextEventSchema = z
  .object({
    type: z.literal("step-text"),
    turnId: z.string(),
    text: z.string(),
  })
  .strict();

export const FinalTextEventSchema = z
  .object({
    type: z.literal("final-text"),
    turnId: z.string(),
    text: z.string(),
    message: MessageSchema.optional(),
  })
  .strict();

export const InterruptedEventSchema = z
  .object({
    type: z.literal("interrupted"),
    turnId: z.string(),
    chatId: z.string(),
    text: z.string(),
  })
  .strict();

export const ErrorEventSchema = z
  .object({
    type: z.literal("error"),
    turnId: z.string(),
    chatId: z.string(),
    error_class: TurnErrorClassSchema,
    kind: AgentErrorKindSchema,
    athleteMessage: z.string(),
    message: MessageSchema.optional(),
    overflowAttempts: z.number(),
    timeoutAttempts: z.number(),
    rateLimitAttempts: z.number(),
    duration_ms: z.number(),
    compactions: z.number(),
  })
  .strict();

export const TextDeltaEventSchema = z
  .object({
    type: z.literal("text_delta"),
    turnId: z.string(),
    delta: z.string(),
  })
  .strict();

export const TextResetEventSchema = z
  .object({
    type: z.literal("text-reset"),
    turnId: z.string(),
  })
  .strict();

export const DecisionRequestedEventSchema = z
  .object({
    type: z.literal("decision-requested"),
    turnId: z.string().min(1),
    chatId: z.string().min(1),
    decision: CoachDecisionReadModelSchema,
  })
  .strict()
  .superRefine((value, context) => {
    if (value.decision.status !== "unanswered") {
      context.addIssue({
        code: "custom",
        path: ["decision", "status"],
        message: "decision request event requires an unanswered decision",
      });
    }
    if (value.decision.chatId !== value.chatId) {
      context.addIssue({
        code: "custom",
        path: ["decision", "chatId"],
        message: "decision chatId must match the event",
      });
    }
  });

export const PlanReferenceSelectedEventSchema = z
  .object({
    type: z.literal("plan-reference"),
    turnId: z.string().min(1),
    selection: PlanReferenceSelectionSchema,
  })
  .strict();

export const PlanCreationOpenedEventSchema = z
  .object({
    type: z.literal("plan-creation-opened"),
    turnId: z.string().min(1),
  })
  .strict();

export const TurnEventSchema = z.discriminatedUnion("type", [
  TurnStartEventSchema,
  ToolStartEventSchema,
  ToolEndEventSchema,
  StepTextEventSchema,
  FinalTextEventSchema,
  InterruptedEventSchema,
  ErrorEventSchema,
  TextDeltaEventSchema,
  TextResetEventSchema,
  DecisionRequestedEventSchema,
  PlanReferenceSelectedEventSchema,
  PlanCreationOpenedEventSchema,
]);
export type TurnEvent = z.infer<typeof TurnEventSchema>;

export type TurnEventHandler = (event: TurnEvent) => void;
