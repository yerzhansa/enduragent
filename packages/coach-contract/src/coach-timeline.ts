import { z } from "zod";
import {
  AnswerCoachCardRpcParamsSchema,
  TimelineCardEntrySchema,
  TimelineCardResolvedEntrySchema,
  type AnswerCoachCardRpcParams,
} from "./coach-card.js";
import { TranscriptPageEntrySchema } from "./transcript-page.js";
import { TIMELINE_SEARCH_QUERY_MAX_CHARS } from "./timeline-search-text.js";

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
  z.object({ schemaVersion: z.literal(1), status: z.literal("busy") }).strict(),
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

export const MAX_TIMELINE_SEARCH_MATCHES = 50;

export const TimelineSearchCursorSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("before"), seq: TimelineSeqSchema }).strict(),
  z.object({ kind: z.literal("after"), seq: TimelineSeqSchema }).strict(),
  z.object({ kind: z.literal("earliest") }).strict(),
]);
export type TimelineSearchCursor = z.infer<typeof TimelineSearchCursorSchema>;

export const SearchTimelineRpcParamsSchema = z
  .object({
    query: z.string().min(1).max(TIMELINE_SEARCH_QUERY_MAX_CHARS),
    limit: z.number().int().min(1).max(MAX_TIMELINE_SEARCH_MATCHES),
    cursor: TimelineSearchCursorSchema.optional(),
  })
  .strict();
export type SearchTimelineRpcParams = z.infer<typeof SearchTimelineRpcParamsSchema>;

export const TimelineSearchMatchSchema = z
  .object({ seq: TimelineSeqSchema, localDay: TimelineLocalDaySchema })
  .strict();
export type TimelineSearchMatch = z.infer<typeof TimelineSearchMatchSchema>;

export const SearchTimelineRpcResultSchema = z.union([
  z
    .object({
      schemaVersion: z.literal(1),
      status: z.literal("results"),
      total: z.number().int().min(0),
      firstIndex: z.number().int().min(0),
      matches: z.array(TimelineSearchMatchSchema).max(MAX_TIMELINE_SEARCH_MATCHES),
    })
    .strict()
    .refine((value) => value.firstIndex + value.matches.length <= value.total),
  z.object({ schemaVersion: z.literal(1), status: z.literal("restart-required") }).strict(),
]);
export type SearchTimelineRpcResult = z.infer<typeof SearchTimelineRpcResultSchema>;

export const TimelineMonthSchema = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/u);

export const ListTimelineDaysRpcParamsSchema = z.object({ month: TimelineMonthSchema }).strict();
export type ListTimelineDaysRpcParams = z.infer<typeof ListTimelineDaysRpcParamsSchema>;

export const ListTimelineDaysRpcResultSchema = z
  .object({
    schemaVersion: z.literal(1),
    month: TimelineMonthSchema,
    days: z.array(TimelineLocalDaySchema).max(31),
    firstDay: TimelineLocalDaySchema.nullable(),
    today: TimelineLocalDaySchema,
  })
  .strict();
export type ListTimelineDaysRpcResult = z.infer<typeof ListTimelineDaysRpcResultSchema>;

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
  "searchTimeline",
  "listTimelineDays",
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
  searchTimeline(request: SearchTimelineRpcParams): Promise<SearchTimelineRpcResult>;
  listTimelineDays(request: ListTimelineDaysRpcParams): Promise<ListTimelineDaysRpcResult>;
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
    searchTimeline: {
      wireName: "searchTimeline",
      requestSchema: SearchTimelineRpcParamsSchema,
      responseSchema: SearchTimelineRpcResultSchema,
      eventSchema,
    },
    listTimelineDays: {
      wireName: "listTimelineDays",
      requestSchema: ListTimelineDaysRpcParamsSchema,
      responseSchema: ListTimelineDaysRpcResultSchema,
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
