import { z } from "zod";
import {
  AnswerCoachCardRpcParamsSchema,
  TimelineCardEntrySchema,
  TimelineCardResolvedEntrySchema,
  type AnswerCoachCardRpcParams,
} from "./coach-card.js";
import { TranscriptPageEntrySchema } from "./transcript-page.js";

export const MAX_TIMELINE_PAGE_ENTRIES = 50;
export const MAX_TIMELINE_PAGE_RESPONSE_BYTES = 266_240;

const TIMELINE_TEXT_ENCODER = new TextEncoder();
const TimelineSeqSchema = z.number().int().min(1).max(Number.MAX_SAFE_INTEGER);
export const TimelineLocalDaySchema = z
  .string()
  .regex(/^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/u);

export const TimelineAnchorSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("latest") }).strict(),
  z.object({ kind: z.literal("before"), seq: TimelineSeqSchema }).strict(),
  z.object({ kind: z.literal("after"), seq: TimelineSeqSchema }).strict(),
  z.object({ kind: z.literal("day"), localDay: TimelineLocalDaySchema }).strict(),
  z.object({ kind: z.literal("around"), seq: TimelineSeqSchema }).strict(),
]);
export type TimelineAnchor = z.infer<typeof TimelineAnchorSchema>;

export const GetTimelinePageRpcParamsSchema = z
  .object({
    anchor: TimelineAnchorSchema,
    limit: z.number().int().min(1).max(MAX_TIMELINE_PAGE_ENTRIES),
  })
  .strict();
export type GetTimelinePageRpcParams = z.infer<typeof GetTimelinePageRpcParamsSchema>;

export const TimelinePageEntrySchema = z.discriminatedUnion("kind", [
  ...TranscriptPageEntrySchema.options,
  TimelineCardEntrySchema,
  TimelineCardResolvedEntrySchema,
]);
export type TimelinePageEntry = z.infer<typeof TimelinePageEntrySchema>;

export const TimelinePageItemSchema = z
  .object({
    seq: TimelineSeqSchema,
    localDay: TimelineLocalDaySchema,
    entry: TimelinePageEntrySchema,
  })
  .strict();
export type TimelinePageItem = z.infer<typeof TimelinePageItemSchema>;

export const GetTimelinePageRpcResultSchema = z
  .union([
    z
      .object({
        schemaVersion: z.literal(1),
        status: z.literal("page"),
        items: z.array(TimelinePageItemSchema).max(MAX_TIMELINE_PAGE_ENTRIES),
        reachedStart: z.boolean(),
        reachedEnd: z.boolean(),
      })
      .strict(),
    z.object({ schemaVersion: z.literal(1), status: z.literal("restart-required") }).strict(),
  ])
  .superRefine((value, context) => {
    if (
      TIMELINE_TEXT_ENCODER.encode(JSON.stringify(value)).byteLength >
      MAX_TIMELINE_PAGE_RESPONSE_BYTES
    ) {
      context.addIssue({ code: "custom", message: "timeline page exceeds response budget" });
    }
  });
export type GetTimelinePageRpcResult = z.infer<typeof GetTimelinePageRpcResultSchema>;

export const ConversationHistoryScopeSchema = z.enum([
  "older-than-90-days",
  "older-than-1-year",
  "everything",
]);
export type ConversationHistoryScope = z.infer<typeof ConversationHistoryScopeSchema>;

export const DeleteHistoryRefusalSchema = z.enum([
  "reply-running",
  "message-waiting",
  "reply-stopped",
  "option-waiting",
  "workout-sending",
]);
export type DeleteHistoryRefusal = z.infer<typeof DeleteHistoryRefusalSchema>;

export const DeleteConversationHistoryRpcParamsSchema = z
  .object({ scope: ConversationHistoryScopeSchema })
  .strict();
export type DeleteConversationHistoryRpcParams = z.infer<
  typeof DeleteConversationHistoryRpcParamsSchema
>;

export const DeleteConversationHistoryRpcResultSchema = z.discriminatedUnion("status", [
  z
    .object({
      schemaVersion: z.literal(1),
      status: z.literal("deleted"),
      deletedEntries: z.number().int().min(0),
    })
    .strict(),
  z.object({ schemaVersion: z.literal(1), status: z.literal("migration-incomplete") }).strict(),
  z
    .object({
      schemaVersion: z.literal(2),
      status: z.literal("refused"),
      reason: DeleteHistoryRefusalSchema,
    })
    .strict(),
]);
export type DeleteConversationHistoryRpcResult = z.infer<
  typeof DeleteConversationHistoryRpcResultSchema
>;

export const ConversationMigrationRpcParamsSchema = z.object({}).strict();
export type ConversationMigrationRpcParams = z.infer<typeof ConversationMigrationRpcParamsSchema>;

export const ConversationMigrationRpcResultSchema = z.union([
  z.object({ schemaVersion: z.literal(1), status: z.enum(["pending", "done", "empty"]) }).strict(),
  z
    .object({
      schemaVersion: z.literal(1),
      status: z.literal("failed"),
      failureCode: z.string().regex(/^[a-z_]{1,64}$/u),
    })
    .strict(),
]);
export type ConversationMigrationRpcResult = z.infer<typeof ConversationMigrationRpcResultSchema>;

export const ConversationHistoryRpcResultSchema = z
  .object({
    schemaVersion: z.literal(1),
    messages: z.number().int().min(0),
    firstLocalDay: TimelineLocalDaySchema.nullable(),
    refusal: DeleteHistoryRefusalSchema.nullable().optional(),
  })
  .strict();
export type ConversationHistoryRpcResult = z.infer<typeof ConversationHistoryRpcResultSchema>;

export const AnswerCoachCardRpcResultSchema = z.discriminatedUnion("status", [
  z
    .object({
      schemaVersion: z.literal(1),
      status: z.literal("answered"),
      item: TimelinePageItemSchema,
    })
    .strict(),
  z
    .object({
      schemaVersion: z.literal(1),
      status: z.literal("refused"),
      reason: z.enum(["unknown-card", "change-not-closed"]),
    })
    .strict(),
]);
export type AnswerCoachCardRpcResult = z.infer<typeof AnswerCoachCardRpcResultSchema>;

export const COACH_TIMELINE_RPC_METHOD_NAMES = [
  "getTimelinePage",
  "getConversationHistory",
  "deleteConversationHistory",
  "getConversationMigration",
  "retryConversationMigration",
  "answerCoachCard",
] as const;

export interface CoachTimelineOperations {
  getTimelinePage(request: GetTimelinePageRpcParams): Promise<GetTimelinePageRpcResult>;
  getConversationHistory(
    request: ConversationMigrationRpcParams,
  ): Promise<ConversationHistoryRpcResult>;
  deleteConversationHistory(
    request: DeleteConversationHistoryRpcParams,
  ): Promise<DeleteConversationHistoryRpcResult>;
  getConversationMigration(
    request: ConversationMigrationRpcParams,
  ): Promise<ConversationMigrationRpcResult>;
  retryConversationMigration(
    request: ConversationMigrationRpcParams,
  ): Promise<ConversationMigrationRpcResult>;
  answerCoachCard(request: AnswerCoachCardRpcParams): Promise<AnswerCoachCardRpcResult>;
}

export function coachTimelineRpcRegistry<Event extends z.ZodType>(eventSchema: Event) {
  return {
    getTimelinePage: {
      wireName: "getTimelinePage",
      requestSchema: GetTimelinePageRpcParamsSchema,
      responseSchema: GetTimelinePageRpcResultSchema,
      eventSchema,
    },
    getConversationHistory: {
      wireName: "getConversationHistory",
      requestSchema: ConversationMigrationRpcParamsSchema,
      responseSchema: ConversationHistoryRpcResultSchema,
      eventSchema,
    },
    deleteConversationHistory: {
      wireName: "deleteConversationHistory",
      requestSchema: DeleteConversationHistoryRpcParamsSchema,
      responseSchema: DeleteConversationHistoryRpcResultSchema,
      eventSchema,
    },
    getConversationMigration: {
      wireName: "getConversationMigration",
      requestSchema: ConversationMigrationRpcParamsSchema,
      responseSchema: ConversationMigrationRpcResultSchema,
      eventSchema,
    },
    retryConversationMigration: {
      wireName: "retryConversationMigration",
      requestSchema: ConversationMigrationRpcParamsSchema,
      responseSchema: ConversationMigrationRpcResultSchema,
      eventSchema,
    },
    answerCoachCard: {
      wireName: "answerCoachCard",
      requestSchema: AnswerCoachCardRpcParamsSchema,
      responseSchema: AnswerCoachCardRpcResultSchema,
      eventSchema,
    },
  } as const;
}
