import { z } from "zod";
import {
  ChatAttachmentReferenceSchema,
  chatTextBytes,
  MAX_CHAT_TURN_TEXT_BYTES,
  CoachDecisionAnswerSchema,
  CoachDecisionContinuationLineageSchema,
  CoachDecisionReadModelSchema,
  PlanHandoffSuggestionSchema,
  PlanIntakePatchSchema,
  PlanReferenceSelectionSchema,
  type CoachDecisionReadModel,
  type TranscriptPageEntry,
  type TranscriptPageTurn,
} from "@enduragent/coach-contract";
import type { TranscriptDecisionRecord, TranscriptTurnRecord } from "@enduragent/core";
import type {
  CoachTimelineEntry,
  CoachTimelineEntryKind,
  CoachTimelineRepository,
} from "@enduragent/kernel/store";

export const TIMELINE_CHAT_ID = "desktop";
export const MAX_RECORD_BYTES = 262_144;
const RECORD_REST_BYTES = 32_768;

export interface TimelineBoundaryRecord {
  readonly version: 1;
  readonly kind: "conversation-boundary";
  readonly resetId: string;
  readonly chatId: string;
  readonly boundaryAt: string;
  readonly reason: "explicit-reset" | "stale-reset";
}

export type TimelineDecisionRecord = TranscriptDecisionRecord & { readonly turnId?: string };
export type TimelineContentRecord = TranscriptTurnRecord | TimelineDecisionRecord;
export type TimelineRecord = TimelineContentRecord | TimelineBoundaryRecord;

function isIsoTimestamp(value: string): boolean {
  const time = Date.parse(value);
  return Number.isFinite(time) && new Date(time).toISOString() === value;
}

const Iso = z.string().refine(isIsoTimestamp);
const Id = z.string().min(1);
const Base = { version: z.literal(1), chatId: z.literal(TIMELINE_CHAT_ID) };

const TurnSchema = z
  .object({
    ...Base,
    kind: z.enum(["turn-completed", "turn-interrupted"]),
    turnId: Id,
    completedAt: Iso,
    athleteText: z.string(),
    coachText: z.string(),
    attachments: ChatAttachmentReferenceSchema.array().optional(),
    planReference: PlanReferenceSelectionSchema.optional(),
    planHandoff: PlanHandoffSuggestionSchema.optional(),
  })
  .strict()
  .refine(
    (record) =>
      record.kind === "turn-completed" ||
      (record.planReference === undefined && record.planHandoff === undefined),
  );

const RECORD_SCHEMAS = {
  "turn-completed": TurnSchema,
  "turn-interrupted": TurnSchema,
  "conversation-boundary": z
    .object({
      ...Base,
      kind: z.literal("conversation-boundary"),
      resetId: z.string().regex(/^[a-f0-9]{64}$/u),
      boundaryAt: Iso,
      reason: z.enum(["explicit-reset", "stale-reset"]),
    })
    .strict(),
  "decision-requested": z
    .object({
      ...Base,
      kind: z.literal("decision-requested"),
      turnId: Id.optional(),
      decisionId: Id,
      toolCallId: Id,
      messageId: Id,
      athleteText: z.string(),
      question: z.string(),
      options: z.array(z.unknown()),
      requestedAt: Iso,
      planIntakePatch: PlanIntakePatchSchema.optional(),
    })
    .strict()
    .refine(
      (record) =>
        CoachDecisionReadModelSchema.safeParse({
          status: "unanswered",
          decisionId: record.decisionId,
          chatId: record.chatId,
          messageId: record.messageId,
          question: record.question,
          options: record.options,
        }).success,
    ),
  "decision-answered": z
    .object({
      ...Base,
      kind: z.literal("decision-answered"),
      decisionId: Id,
      answer: CoachDecisionAnswerSchema,
      consequence: z.string().min(1).max(2_000),
      continuationId: Id,
      turnId: Id.optional(),
      answeredAt: Iso,
    })
    .strict(),
  "decision-skipped": z
    .object({ ...Base, kind: z.literal("decision-skipped"), decisionId: Id, skippedAt: Iso })
    .strict(),
  "decision-abandoned": z
    .object({
      ...Base,
      kind: z.literal("decision-abandoned"),
      decisionId: Id,
      reason: z.literal("new_conversation"),
      abandonedAt: Iso,
    })
    .strict(),
  "decision-continuation-completed": z
    .object({
      ...Base,
      kind: z.literal("decision-continuation-completed"),
      decisionId: Id,
      continuationId: Id,
      turnId: Id,
      coachText: z.string(),
      lineage: CoachDecisionContinuationLineageSchema.optional(),
      completedAt: Iso,
    })
    .strict(),
} as const;

export function parseTimelineRecord(line: string): TimelineRecord | null {
  if (Buffer.byteLength(line, "utf8") + 1 > MAX_RECORD_BYTES) return null;
  let value: unknown;
  try {
    value = JSON.parse(line);
  } catch {
    return null;
  }
  if (value === null || typeof value !== "object" || Array.isArray(value)) return null;
  const kind = (value as { kind?: unknown }).kind;
  if (typeof kind !== "string" || !Object.hasOwn(RECORD_SCHEMAS, kind)) return null;
  const schema = RECORD_SCHEMAS[kind as keyof typeof RECORD_SCHEMAS];
  return schema.safeParse(value).success ? (value as TimelineRecord) : null;
}

function startOf(text: string, maxBytes: number): string {
  let start = text;
  while (chatTextBytes(start) > maxBytes) {
    start = start.slice(0, Math.floor((start.length * maxBytes) / chatTextBytes(start)));
  }
  return start === text ? text : `${start.replace(/\p{Cs}$/u, "")}…`;
}

export function shortened(record: TranscriptTurnRecord): TranscriptTurnRecord {
  const coachBytes = MAX_RECORD_BYTES - MAX_CHAT_TURN_TEXT_BYTES - RECORD_REST_BYTES;
  return {
    ...record,
    athleteText: startOf(record.athleteText, MAX_CHAT_TURN_TEXT_BYTES),
    coachText: startOf(record.coachText, coachBytes),
  };
}

export function assertTimelineRecord(record: TimelineRecord): void {
  const line = JSON.stringify(record);
  if (parseTimelineRecord(line) === null) throw new TypeError("Coach timeline record is invalid.");
}

export function entryKindOf(record: TimelineRecord): CoachTimelineEntryKind {
  if (record.kind === "turn-completed") return "turn";
  if (record.kind === "conversation-boundary") return "legacy-boundary";
  return record.kind;
}

export function decisionEntryId(
  decisionId: string,
  part: "requested" | "answered" | "skipped" | "abandoned" | "continuation",
): string {
  return `decision:${decisionId}:${part}`;
}

export function turnEntryId(turnId: string, attempt: number): string {
  return attempt === 1 ? turnId : `${turnId}:attempt:${attempt}`;
}

const ATTEMPT_BATCH = 8;

export async function turnAttempts(
  repository: Pick<CoachTimelineRepository, "readEntriesById">,
  turnId: string,
): Promise<CoachTimelineEntry[]> {
  const attempts: CoachTimelineEntry[] = [];
  for (let first = 1; ; first += ATTEMPT_BATCH) {
    const ids = Array.from({ length: ATTEMPT_BATCH }, (_, n) => turnEntryId(turnId, first + n));
    const found = await repository.readEntriesById(ids);
    attempts.push(...found);
    if (found.length < ATTEMPT_BATCH) return attempts.sort((a, b) => a.seq - b.seq);
  }
}

export function hasCoachText({ displayJson }: Pick<CoachTimelineEntry, "displayJson">): boolean {
  const { coachText } = JSON.parse(displayJson) as TranscriptTurnRecord;
  return /\S/u.test(coachText);
}

export async function retriedTurnSeqs(
  repository: Pick<CoachTimelineRepository, "readEntriesById">,
  entries: readonly Pick<CoachTimelineEntry, "displayJson">[],
): Promise<ReadonlySet<number>> {
  const turnIds = new Set<string>();
  for (const entry of entries) {
    const record = JSON.parse(entry.displayJson) as TimelineRecord;
    if (record.kind === "turn-interrupted") turnIds.add(record.turnId);
  }
  const retried = new Set<number>();
  for (const turnId of turnIds) {
    let replaced = false;
    for (const attempt of (await turnAttempts(repository, turnId)).reverse()) {
      const record = JSON.parse(attempt.displayJson) as TranscriptTurnRecord;
      if (replaced && record.kind === "turn-interrupted") retried.add(attempt.seq);
      if (record.kind === "turn-completed" || /\S/u.test(record.coachText)) replaced = true;
    }
  }
  return retried;
}

export function entryIdOf(record: Exclude<TimelineRecord, TranscriptTurnRecord>): string {
  switch (record.kind) {
    case "conversation-boundary":
      return record.resetId;
    case "decision-requested":
      return decisionEntryId(record.decisionId, "requested");
    case "decision-answered":
      return decisionEntryId(record.decisionId, "answered");
    case "decision-skipped":
      return decisionEntryId(record.decisionId, "skipped");
    case "decision-abandoned":
      return decisionEntryId(record.decisionId, "abandoned");
    case "decision-continuation-completed":
      return decisionEntryId(record.decisionId, "continuation");
  }
}

export function occurredAtOf(record: TimelineRecord): string {
  switch (record.kind) {
    case "turn-completed":
    case "turn-interrupted":
    case "decision-continuation-completed":
      return record.completedAt;
    case "conversation-boundary":
      return record.boundaryAt;
    case "decision-requested":
      return record.requestedAt;
    case "decision-answered":
      return record.answeredAt;
    case "decision-skipped":
      return record.skippedAt;
    case "decision-abandoned":
      return record.abandonedAt;
  }
}

export function pageTurnOf(record: TranscriptTurnRecord): TranscriptPageTurn {
  return {
    turnId: record.turnId,
    completedAt: record.completedAt,
    athleteText: record.athleteText,
    coachText: record.coachText,
    ...(record.attachments === undefined ? {} : { attachments: [...record.attachments] }),
    ...(record.planReference === undefined ? {} : { planReference: record.planReference }),
    ...(record.planHandoff === undefined ? {} : { planHandoff: record.planHandoff }),
    ...(record.kind === "turn-interrupted" ? { delivery: "interrupted" as const } : {}),
  };
}

export function pageEntryOf(record: TimelineContentRecord): TranscriptPageEntry {
  switch (record.kind) {
    case "turn-completed":
    case "turn-interrupted":
      return { kind: "turn", ...pageTurnOf(record) };
    case "decision-requested":
      return {
        kind: record.kind,
        recordedAt: record.requestedAt,
        athleteText: record.athleteText,
        decision: unansweredDecision(record),
      };
    case "decision-answered":
      return {
        kind: record.kind,
        recordedAt: record.answeredAt,
        decisionId: record.decisionId,
        answer: record.answer,
        consequence: record.consequence,
        continuationId: record.continuationId,
      };
    case "decision-skipped":
      return { kind: record.kind, recordedAt: record.skippedAt, decisionId: record.decisionId };
    case "decision-abandoned":
      return {
        kind: record.kind,
        recordedAt: record.abandonedAt,
        decisionId: record.decisionId,
        reason: record.reason,
      };
    case "decision-continuation-completed":
      return {
        kind: record.kind,
        recordedAt: record.completedAt,
        completedAt: record.completedAt,
        decisionId: record.decisionId,
        continuationId: record.continuationId,
        turnId: record.turnId,
        coachText: record.coachText,
        ...(record.lineage === undefined ? {} : { lineage: record.lineage }),
      };
  }
}

function unansweredDecision(
  record: Extract<TranscriptDecisionRecord, { kind: "decision-requested" }>,
): CoachDecisionReadModel {
  return {
    status: "unanswered",
    decisionId: record.decisionId,
    chatId: record.chatId,
    messageId: record.messageId,
    question: record.question,
    options: record.options,
  };
}

export function foldDecision(
  records: readonly TimelineDecisionRecord[],
): CoachDecisionReadModel | null {
  let decision: CoachDecisionReadModel | null = null;
  let unanswered: CoachDecisionReadModel | null = null;
  for (const record of records) {
    if (record.kind === "decision-requested") {
      unanswered = unansweredDecision(record);
      decision = unanswered;
      continue;
    }
    if (decision === null || unanswered === null) continue;
    if (record.kind === "decision-answered" && decision.status === "unanswered") {
      decision = {
        ...decision,
        status: "answered",
        answer: record.answer,
        consequence: record.consequence,
        continuation:
          record.turnId === undefined
            ? { continuationId: record.continuationId, status: "pending" }
            : {
                continuationId: record.continuationId,
                status: "completed",
                turnId: record.turnId,
                coachText: "",
              },
      };
    } else if (
      record.kind === "decision-skipped" &&
      (decision.status === "unanswered" || decision.status === "answered")
    ) {
      decision = { ...unanswered, status: "skipped" };
    } else if (record.kind === "decision-abandoned" && decision.status === "unanswered") {
      decision = { ...decision, status: "abandoned", reason: record.reason };
    } else if (
      record.kind === "decision-continuation-completed" &&
      decision.status === "answered" &&
      decision.continuation.continuationId === record.continuationId
    ) {
      decision = {
        ...decision,
        continuation: {
          continuationId: record.continuationId,
          status: "completed",
          turnId: record.turnId,
          coachText: record.coachText,
          ...(record.lineage === undefined ? {} : { lineage: record.lineage }),
        },
      };
    }
  }
  return decision;
}
