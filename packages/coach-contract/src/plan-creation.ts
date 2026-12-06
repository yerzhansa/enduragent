import { z } from "zod";
import {
  PlanCreationEstimateWattsSchema,
  PlanCreationFocusSchema,
  PlanCreationHistorySchema,
  PlanCreationInputGoalSchema,
  PlanCreationInputSchema,
  PlanCreationLimitRuleSchema,
  PlanCreationLimitsSchema,
  PlanCreationOverridesSchema,
  PlanCreationWeekSchema,
} from "./plan-creation-input.js";
import {
  PlanCreationCivilDateSchema,
  PlanCreationPlanLengthWeeksSchema,
  PlanCreationUlidSchema,
} from "./plan-creation-values.js";
import { PlanCreationDraftWorkoutSchema } from "./plan-workout-content.js";

const PlanCreationCommandIdSchema = z.string().min(1).max(512);
const PlanCreationFingerprintSchema = z.string().regex(/^[0-9a-f]{64}$/u);

export const PLAN_CREATION_STEPS = ["goal", "week", "limits", "draft"] as const;
export const PlanCreationStepSchema = z.enum(PLAN_CREATION_STEPS);
export type PlanCreationStep = z.infer<typeof PlanCreationStepSchema>;

export const PlanCreationRacePrioritySchema = z.enum(["A", "B", "C"]);
export type PlanCreationRacePriority = z.infer<typeof PlanCreationRacePrioritySchema>;

export const GoalEventCandidateSchema = z
  .object({
    candidateId: PlanCreationUlidSchema,
    name: z.string().min(1).max(512),
    date: PlanCreationCivilDateSchema,
    priority: PlanCreationRacePrioritySchema.nullable(),
    weeksAway: z.number().int().min(0).max(5_000),
  })
  .strict();
export type GoalEventCandidate = z.infer<typeof GoalEventCandidateSchema>;

export const PlanCreationFtpFactsSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("intervals"), watts: PlanCreationEstimateWattsSchema }).strict(),
  z.object({ kind: z.literal("estimate"), watts: PlanCreationEstimateWattsSchema }).strict(),
  z
    .object({
      kind: z.literal("none"),
      reason: z.enum(["not-connected", "no-ride-settings", "no-estimate"]),
    })
    .strict(),
]);
export type PlanCreationFtpFacts = z.infer<typeof PlanCreationFtpFactsSchema>;

export const PlanCreationWeekEvidenceSchema = z
  .object({
    fullestWeeksMeanSeconds: z.number().int().min(0),
    riddenWeeks: z.number().int().min(0),
    rideDayMinWeeks: z.number().int().min(1),
  })
  .strict();
export type PlanCreationWeekEvidence = z.infer<typeof PlanCreationWeekEvidenceSchema>;

export const PLAN_CREATION_QUICK_CHANGES = [
  "one-less-hard-day",
  "longer-weekend-ride",
  "start-a-week-later",
] as const;
export const PlanCreationQuickChangeSchema = z.enum(PLAN_CREATION_QUICK_CHANGES);
export type PlanCreationQuickChange = z.infer<typeof PlanCreationQuickChangeSchema>;

const PlanCreationLegacyAnswerSummarySchema = z
  .object({
    answerKey: z.string().min(1).max(64),
    title: z.string().min(1).max(128),
    detail: z.string().min(1).max(2_000),
    source: z.discriminatedUnion("kind", [
      z.object({ kind: z.literal("athlete") }).strict(),
      z.object({ kind: z.literal("derived"), label: z.string().min(1).max(128) }).strict(),
    ]),
    question: z.unknown(),
    answer: z.unknown(),
  })
  .strict();

export const SupportingEventRoleSchema = z.enum(["Important", "Training"]);

export const SupportingEventSchema = z
  .object({
    id: z.string().min(1).max(128),
    name: z.string().trim().min(1).max(512),
    date: PlanCreationCivilDateSchema,
    role: SupportingEventRoleSchema,
    source: z.discriminatedUnion("kind", [
      z.object({ kind: z.literal("manual") }).strict(),
      z
        .object({
          kind: z.literal("synced"),
          providerId: z.string().min(1),
          sourceRevision: z.string().regex(/^[0-9a-f]{64}$/u),
        })
        .strict(),
    ]),
  })
  .strict();
export type SupportingEvent = z.infer<typeof SupportingEventSchema>;

export const PlanCreationDraftWeekPhaseSchema = z
  .object({
    block: z.enum(["base", "build", "peak", "taper"]),
    emphasis: z.enum([
      "base-building",
      "aerobic-development",
      "threshold",
      "vo2max",
      "race-prep",
      "taper",
      "recovery",
      "maintenance",
      "general-fitness",
    ]),
    easier: z.boolean(),
  })
  .strict();
export type PlanCreationDraftWeekPhase = z.infer<typeof PlanCreationDraftWeekPhaseSchema>;

export const PlanCreationDraftSchema = z
  .object({
    kind: z.literal("draft"),
    input: PlanCreationInputSchema.optional(),
    answeredSummaries: z.array(PlanCreationLegacyAnswerSummarySchema).max(16).optional(),
    goal: z.discriminatedUnion("kind", [
      z
        .object({
          kind: z.literal("fitness"),
          outcome: z.string().min(1).max(2_000).optional(),
          weeks: PlanCreationPlanLengthWeeksSchema,
        })
        .strict(),
      z
        .object({
          kind: z.literal("event"),
          name: z.string().min(1).max(512),
          date: PlanCreationCivilDateSchema,
        })
        .strict(),
      z
        .object({
          kind: z.literal("focus"),
          focus: PlanCreationFocusSchema,
          weeks: z.number().int().min(4).max(24),
        })
        .strict(),
    ]),
    mode: z.enum(["fixed", "flexible"]),
    start: PlanCreationCivilDateSchema,
    end: PlanCreationCivilDateSchema,
    spanKind: z.enum(["Short block", "Event preparation", "Base Plan", "Fitness Plan"]),
    computedWeeks: z.number().int().positive(),
    weeks: z
      .array(
        z
          .object({
            number: z.number().int().min(1).max(24),
            start: PlanCreationCivilDateSchema,
            end: PlanCreationCivilDateSchema,
            workouts: z.array(PlanCreationDraftWorkoutSchema).max(7),
            notes: z.array(z.string().min(1).max(2_000)).max(32),
            phase: PlanCreationDraftWeekPhaseSchema.optional(),
          })
          .strict(),
      )
      .min(1)
      .max(24),
    notes: z.array(z.string().min(1).max(2_000)).max(1_000),
    guidance: z.string().min(1).max(512),
    ftp: z.number().int().min(1).max(9_999).nullable(),
    supportingEvents: z.array(SupportingEventSchema).default([]),
    builderId: z.string().min(1).max(128),
    builderVersion: z.string().min(1).max(128),
    inputFingerprint: z.string().regex(/^[0-9a-f]{64}$/u),
    outputFingerprint: z.string().regex(/^[0-9a-f]{64}$/u),
  })
  .strict();
export type PlanCreationDraft = z.infer<typeof PlanCreationDraftSchema>;

export const PlanCreationCardDraftSchema = PlanCreationDraftSchema.omit({
  answeredSummaries: true,
}).extend({ input: PlanCreationInputSchema });
export type PlanCreationCardDraft = z.infer<typeof PlanCreationCardDraftSchema>;

const PlanCreationDraftProblemSchema = z
  .object({ reason: z.literal("no-workouts"), explanation: z.string().min(1).max(2_000) })
  .strict();

export function planCreationStep(inputs: {
  readonly goal: unknown;
  readonly week: { readonly value: unknown };
  readonly limits: unknown;
}): PlanCreationStep {
  if (inputs.goal === null) return "goal";
  if (inputs.week.value === null) return "week";
  return inputs.limits === null ? "limits" : "draft";
}

export const PlanCreationCardModelSchema = z
  .object({
    creationId: PlanCreationUlidSchema,
    version: z.number().int().positive(),
    status: z.enum(["in-progress", "review"]),
    step: PlanCreationStepSchema,
    goal: PlanCreationInputGoalSchema.nullable(),
    candidates: z.array(GoalEventCandidateSchema).max(10),
    week: z
      .object({
        value: PlanCreationWeekSchema.nullable(),
        prefill: PlanCreationWeekSchema.nullable(),
        history: PlanCreationHistorySchema.nullable(),
        evidence: PlanCreationWeekEvidenceSchema.nullable(),
        window: z
          .object({ start: PlanCreationCivilDateSchema, end: PlanCreationCivilDateSchema })
          .strict(),
      })
      .strict(),
    limits: PlanCreationLimitsSchema.nullable(),
    overrides: PlanCreationOverridesSchema,
    ftp: PlanCreationFtpFactsSchema,
    startDefault: PlanCreationCivilDateSchema,
    draft: PlanCreationCardDraftSchema.nullable(),
    draftProblem: PlanCreationDraftProblemSchema.nullable(),
    quickChanges: z.array(PlanCreationQuickChangeSchema).max(PLAN_CREATION_QUICK_CHANGES.length),
    calendarWindow: z
      .object({
        startDate: PlanCreationCivilDateSchema,
        endDate: PlanCreationCivilDateSchema,
      })
      .strict()
      .nullable(),
  })
  .strict()
  .superRefine((card, context) => {
    if (card.step !== planCreationStep(card)) {
      context.addIssue({ code: "custom", path: ["step"], message: "step contradicts the inputs" });
    }
    const built = (card.draft === null ? 0 : 1) + (card.draftProblem === null ? 0 : 1);
    if (built !== (card.step === "draft" ? 1 : 0)) {
      context.addIssue({
        code: "custom",
        path: ["draft"],
        message: "only the draft step carries exactly one Draft or Draft problem",
      });
    }
    if (card.draft === null && card.quickChanges.length > 0) {
      context.addIssue({
        code: "custom",
        path: ["quickChanges"],
        message: "quick changes need a Draft",
      });
    }
  });
export type PlanCreationCardModel = z.infer<typeof PlanCreationCardModelSchema>;

const PlanCreationCardRejectionFields = {
  status: z.literal("rejected"),
  planCreation: PlanCreationCardModelSchema.nullable(),
};

export const PlanCreationStartRpcParamsSchema = z
  .object({ commandId: PlanCreationCommandIdSchema })
  .strict();
export type PlanCreationStartRpcParams = z.infer<typeof PlanCreationStartRpcParamsSchema>;

export const PlanCreationStartRpcResultSchema = z.discriminatedUnion("status", [
  z
    .object({
      status: z.literal("started"),
      outcome: z.enum(["created", "resumed"]),
      planCreation: PlanCreationCardModelSchema,
    })
    .strict(),
  z.object({ status: z.literal("rejected"), reason: z.literal("command-conflict") }).strict(),
]);
export type PlanCreationStartRpcResult = z.infer<typeof PlanCreationStartRpcResultSchema>;

const PlanCreationCommandFields = {
  commandId: PlanCreationCommandIdSchema,
  creationId: PlanCreationUlidSchema,
  expectedVersion: z.number().int().positive(),
};

export const PlanCreationSetRpcParamsSchema = z.discriminatedUnion("key", [
  z
    .object({
      ...PlanCreationCommandFields,
      key: z.literal("goal"),
      value: PlanCreationInputGoalSchema,
    })
    .strict(),
  z
    .object({ ...PlanCreationCommandFields, key: z.literal("week"), value: PlanCreationWeekSchema })
    .strict(),
  z
    .object({
      ...PlanCreationCommandFields,
      key: z.literal("limits"),
      value: PlanCreationLimitsSchema,
    })
    .strict(),
  z
    .object({
      ...PlanCreationCommandFields,
      key: z.literal("overrides"),
      value: PlanCreationOverridesSchema,
    })
    .strict(),
]);
export type PlanCreationSetRpcParams = z.infer<typeof PlanCreationSetRpcParamsSchema>;

export const PlanCreationSetRpcResultSchema = z.discriminatedUnion("status", [
  z.object({ status: z.literal("set"), planCreation: PlanCreationCardModelSchema }).strict(),
  z
    .object({
      ...PlanCreationCardRejectionFields,
      reason: z.enum([
        "stale-version",
        "command-conflict",
        "no-unfinished-creation",
        "invalid-input",
      ]),
    })
    .strict(),
]);
export type PlanCreationSetRpcResult = z.infer<typeof PlanCreationSetRpcResultSchema>;

export const PlanCreationQuickChangeRpcParamsSchema = z
  .object({ ...PlanCreationCommandFields, change: PlanCreationQuickChangeSchema })
  .strict();
export type PlanCreationQuickChangeRpcParams = z.infer<
  typeof PlanCreationQuickChangeRpcParamsSchema
>;

export const PlanCreationReadLimitsRpcParamsSchema = z
  .object({ text: z.string().trim().min(1).max(2_000) })
  .strict();
export type PlanCreationReadLimitsRpcParams = z.infer<typeof PlanCreationReadLimitsRpcParamsSchema>;

export const PLAN_CREATION_UNMATCHED_LIMITS = { fragments: 5, length: 200 } as const;
export const PlanCreationUnmatchedLimitTextSchema = z
  .array(z.string().trim().min(1).max(PLAN_CREATION_UNMATCHED_LIMITS.length))
  .max(PLAN_CREATION_UNMATCHED_LIMITS.fragments);

export const PlanCreationReadLimitsRpcResultSchema = z.discriminatedUnion("status", [
  z
    .object({
      status: z.literal("read"),
      rules: z.array(PlanCreationLimitRuleSchema).max(32),
      unmatched: PlanCreationUnmatchedLimitTextSchema,
    })
    .strict(),
  z.object({ status: z.literal("failed") }).strict(),
]);
export type PlanCreationReadLimitsRpcResult = z.infer<typeof PlanCreationReadLimitsRpcResultSchema>;

export const PlanCreationDiscardRpcParamsSchema = z.object(PlanCreationCommandFields).strict();
export type PlanCreationDiscardRpcParams = z.infer<typeof PlanCreationDiscardRpcParamsSchema>;

export const PlanCreationDiscardRpcResultSchema = z.discriminatedUnion("status", [
  z.object({ status: z.literal("discarded") }).strict(),
  z
    .object({
      ...PlanCreationCardRejectionFields,
      reason: z.enum(["stale-version", "command-conflict", "no-unfinished-creation"]),
    })
    .strict(),
]);
export type PlanCreationDiscardRpcResult = z.infer<typeof PlanCreationDiscardRpcResultSchema>;

export const PlanCreationPreviewRpcParamsSchema = z
  .object({
    creationId: PlanCreationUlidSchema,
    expectedVersion: z.number().int().positive(),
    limits: PlanCreationLimitsSchema.optional(),
  })
  .strict();
export type PlanCreationPreviewRpcParams = z.infer<typeof PlanCreationPreviewRpcParamsSchema>;

export const PlanCreationPreviewRpcResultSchema = z.discriminatedUnion("status", [
  z.object({ status: z.literal("previewed"), draft: PlanCreationCardDraftSchema }).strict(),
  z
    .object({ status: z.literal("no-workouts"), explanation: z.string().min(1).max(2_000) })
    .strict(),
  z
    .object({
      ...PlanCreationCardRejectionFields,
      reason: z.enum(["stale-version", "no-unfinished-creation", "not-ready"]),
    })
    .strict(),
]);
export type PlanCreationPreviewRpcResult = z.infer<typeof PlanCreationPreviewRpcResultSchema>;

export const PlanCreationActivateRpcParamsSchema = z
  .object({
    ...PlanCreationCommandFields,
    incumbent: z
      .object({ planId: PlanCreationUlidSchema, version: z.number().int().positive() })
      .strict()
      .nullable(),
    outputFingerprint: PlanCreationFingerprintSchema,
  })
  .strict();
export type PlanCreationActivateRpcParams = z.infer<typeof PlanCreationActivateRpcParamsSchema>;

export const PlanCreationActivateRpcResultSchema = z.discriminatedUnion("status", [
  z
    .object({
      status: z.literal("activated"),
      creationId: PlanCreationUlidSchema,
      planId: PlanCreationUlidSchema,
      closedPlanId: PlanCreationUlidSchema.nullable(),
      activatedAt: PlanCreationCivilDateSchema,
    })
    .strict(),
  z
    .object({ status: z.literal("draft-changed"), planCreation: PlanCreationCardModelSchema })
    .strict()
    .refine((result) => result.planCreation.draft !== null, { path: ["planCreation", "draft"] }),
  z
    .object({ ...PlanCreationCardRejectionFields, reason: z.enum(["not-ready", "no-workouts"]) })
    .strict(),
]);
export type PlanCreationActivateRpcResult = z.infer<typeof PlanCreationActivateRpcResultSchema>;

export const PlanCloseRpcParamsSchema = z
  .object({
    commandId: PlanCreationCommandIdSchema,
    planId: PlanCreationUlidSchema,
    expectedVersion: z.number().int().positive(),
  })
  .strict();
export type PlanCloseRpcParams = z.infer<typeof PlanCloseRpcParamsSchema>;

export const PlanCloseResultSchema = z.discriminatedUnion("status", [
  z
    .object({
      status: z.literal("closed"),
      planId: PlanCreationUlidSchema,
      closedAt: z.number().int().nonnegative(),
      cleanupJobId: PlanCreationUlidSchema,
    })
    .strict(),
  z
    .object({
      status: z.literal("rejected"),
      reason: z.enum(["stale-version", "no-active-plan", "command-conflict"]),
    })
    .strict(),
]);
export type PlanCloseResult = z.infer<typeof PlanCloseResultSchema>;

export interface PlanCreationOperations {
  "plan.close"(request: PlanCloseRpcParams): Promise<PlanCloseResult>;
  "plan_creation.activate"(
    request: PlanCreationActivateRpcParams,
  ): Promise<PlanCreationActivateRpcResult>;
  "plan_creation.preview"(
    request: PlanCreationPreviewRpcParams,
  ): Promise<PlanCreationPreviewRpcResult>;
  "plan_creation.start"(request: PlanCreationStartRpcParams): Promise<PlanCreationStartRpcResult>;
  "plan_creation.set"(request: PlanCreationSetRpcParams): Promise<PlanCreationSetRpcResult>;
  "plan_creation.quick_change"(
    request: PlanCreationQuickChangeRpcParams,
  ): Promise<PlanCreationSetRpcResult>;
  "plan_creation.read_limits"(
    request: PlanCreationReadLimitsRpcParams,
  ): Promise<PlanCreationReadLimitsRpcResult>;
  "plan_creation.discard"(
    request: PlanCreationDiscardRpcParams,
  ): Promise<PlanCreationDiscardRpcResult>;
}
