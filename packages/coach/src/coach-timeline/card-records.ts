import { z } from "zod";
import {
  CoachCardIdSchema,
  KnownCoachCardResolutionSchema,
  KnownCoachCardSchema,
  type KnownCoachCard,
  type KnownCoachCardResolution,
  type TimelinePageEntry,
} from "@enduragent/coach-contract";

const CHAT_ID = "desktop";

export interface TimelineCardRecord {
  readonly version: 1;
  readonly kind: "card";
  readonly chatId: typeof CHAT_ID;
  readonly cardId: string;
  readonly postedAt: string;
  readonly card: KnownCoachCard;
}

export interface TimelineCardResolvedRecord {
  readonly version: 1;
  readonly kind: "card-resolved";
  readonly chatId: typeof CHAT_ID;
  readonly cardId: string;
  readonly resolvedAt: string;
  readonly resolution: KnownCoachCardResolution;
}

export type TimelineCardContentRecord = TimelineCardRecord | TimelineCardResolvedRecord;

const Iso = z.string().refine((value) => {
  const time = Date.parse(value);
  return Number.isFinite(time) && new Date(time).toISOString() === value;
});

const CARD_RECORD_SCHEMAS = {
  card: z
    .object({
      version: z.literal(1),
      kind: z.literal("card"),
      chatId: z.literal(CHAT_ID),
      cardId: CoachCardIdSchema,
      postedAt: Iso,
      card: KnownCoachCardSchema,
    })
    .strict(),
  "card-resolved": z
    .object({
      version: z.literal(1),
      kind: z.literal("card-resolved"),
      chatId: z.literal(CHAT_ID),
      cardId: CoachCardIdSchema,
      resolvedAt: Iso,
      resolution: KnownCoachCardResolutionSchema,
    })
    .strict(),
} as const;

export function isCardRecord(record: {
  readonly kind: string;
}): record is TimelineCardContentRecord {
  return record.kind === "card" || record.kind === "card-resolved";
}

export function assertCardRecord(record: TimelineCardContentRecord): void {
  if (!CARD_RECORD_SCHEMAS[record.kind].safeParse(record).success) {
    throw new TypeError("Coach timeline card record is invalid.");
  }
}

export function cardResolvedEntryId(cardId: string): string {
  return `${cardId}:resolved`;
}

export function cardEntryIdOf(record: TimelineCardContentRecord): string {
  return record.kind === "card" ? record.cardId : cardResolvedEntryId(record.cardId);
}

export function cardOccurredAtOf(record: TimelineCardContentRecord): string {
  return record.kind === "card" ? record.postedAt : record.resolvedAt;
}

export function cardPageEntryOf(record: TimelineCardContentRecord): TimelinePageEntry {
  return record.kind === "card"
    ? { kind: "card", recordedAt: record.postedAt, cardId: record.cardId, card: { ...record.card } }
    : {
        kind: "card-resolved",
        recordedAt: record.resolvedAt,
        cardId: record.cardId,
        resolution: { ...record.resolution },
      };
}
