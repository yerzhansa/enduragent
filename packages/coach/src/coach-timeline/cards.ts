import { z } from "zod";
import {
  morningCheckCardId,
  planChangeCardId,
  type AnswerCoachCardRpcParams,
  type AnswerCoachCardRpcResult,
  type KnownCoachCard,
  type KnownCoachCardResolution,
} from "@enduragent/coach-contract";
import { PlanChangeEnvelopeSchema } from "@enduragent/kernel/planning";
import type { SqlStore } from "@enduragent/kernel/store";
import { cardModelLine, resolutionModelLine } from "./card-lines.js";
import {
  cardResolvedEntryId,
  type TimelineCardRecord,
  type TimelineCardResolvedRecord,
} from "./card-records.js";
import type { SqliteConversationStore } from "./sqlite-conversation-store.js";
import { itemOf } from "./timeline-page.js";

export interface CoachCards {
  has(cardId: string): Promise<boolean>;
  post(cardId: string, card: KnownCoachCard): Promise<void>;
  openCard(idPrefix: string): Promise<string | null>;
  resolve(cardId: string, resolution: KnownCoachCardResolution): Promise<void>;
  answer(request: AnswerCoachCardRpcParams): Promise<AnswerCoachCardRpcResult>;
}

export interface CoachCardsInput {
  readonly conversation: SqliteConversationStore;
  readonly store: Pick<SqlStore, "get">;
  readonly timezone: () => string;
  readonly now: () => number;
}

const UNKNOWN_CARD: AnswerCoachCardRpcResult = {
  schemaVersion: 1,
  status: "refused",
  reason: "unknown-card",
};

const ChangedWorkoutSchema = z
  .object({ name: z.string().min(1).max(512), date: z.string().nullable(), minutes: z.number() })
  .passthrough();

async function notNowWorkout(
  store: Pick<SqlStore, "get">,
  changeId: string,
): Promise<"unknown" | "open" | Extract<KnownCoachCardResolution, { answer: "not-now" }>> {
  const row = await store.get("SELECT status, diff_json FROM plan_change WHERE id=?", [changeId]);
  if (row === undefined || typeof row.diff_json !== "string") return "unknown";
  if (row.status === "preview" || row.status === "applied") return "open";
  const envelope = PlanChangeEnvelopeSchema.safeParse(JSON.parse(row.diff_json));
  const diff = envelope.success ? envelope.data.diff : [];
  const before = diff.length === 1 ? ChangedWorkoutSchema.safeParse(diff[0]?.before) : null;
  if (before?.success !== true) return "unknown";
  const date = /^\d{4}-\d{2}-\d{2}$/u.test(before.data.date ?? "") ? before.data.date : null;
  return {
    answer: "not-now",
    changeId,
    workout: {
      date,
      name: before.data.name,
      minutes: Math.max(0, Math.round(before.data.minutes)),
    },
  };
}

export function createCoachCards(input: CoachCardsInput): CoachCards {
  const { conversation } = input;

  const resolve = async (
    cardId: string,
    resolution: KnownCoachCardResolution,
  ): Promise<AnswerCoachCardRpcResult> => {
    const atMs = input.now();
    const record: TimelineCardResolvedRecord = {
      version: 1,
      kind: "card-resolved",
      chatId: "desktop",
      cardId,
      resolvedAt: new Date(atMs).toISOString(),
      resolution,
    };
    const entry = await conversation.appendCardRecord(
      record,
      resolutionModelLine(resolution, atMs, input.timezone()),
    );
    return { schemaVersion: 1, status: "answered", item: itemOf(entry) };
  };

  const answered = async (cardId: string): Promise<AnswerCoachCardRpcResult | null> => {
    const entry = await conversation.readCardEntry(cardResolvedEntryId(cardId));
    return entry === undefined
      ? null
      : { schemaVersion: 1, status: "answered", item: itemOf(entry) };
  };

  return {
    async has(cardId) {
      return (await conversation.readCardEntry(cardId)) !== undefined;
    },
    async post(cardId, card) {
      const atMs = input.now();
      const record: TimelineCardRecord = {
        version: 1,
        kind: "card",
        chatId: "desktop",
        cardId,
        postedAt: new Date(atMs).toISOString(),
        card,
      };
      await conversation.appendCardRecord(record, cardModelLine(card, atMs, input.timezone()));
    },
    async openCard(idPrefix) {
      const newest = await conversation.readNewestCardEntry(idPrefix);
      if (newest === undefined) return null;
      return (await conversation.readCardEntry(cardResolvedEntryId(newest.id))) === undefined
        ? newest.id
        : null;
    },
    async resolve(cardId, resolution) {
      if ((await conversation.readCardEntry(cardId)) === undefined) return;
      if ((await answered(cardId)) === null) await resolve(cardId, resolution);
    },
    async answer(request) {
      if (request.answer === "ride-as-planned") {
        const cardId = morningCheckCardId(request.localDay);
        const entry = await conversation.readCardEntry(cardId);
        if (entry === undefined) return UNKNOWN_CARD;
        const card = (JSON.parse(entry.displayJson) as TimelineCardRecord).card;
        if (card.cardType !== "morning-check") return UNKNOWN_CARD;
        return (
          (await answered(cardId)) ??
          resolve(cardId, { answer: "ride-as-planned", workout: card.workout })
        );
      }
      const cardId = planChangeCardId(request.changeId);
      const earlier = await answered(cardId);
      if (earlier !== null) return earlier;
      const resolution = await notNowWorkout(input.store, request.changeId);
      if (resolution === "unknown") return UNKNOWN_CARD;
      if (resolution === "open") {
        return { schemaVersion: 1, status: "refused", reason: "change-not-closed" };
      }
      return resolve(cardId, resolution);
    },
  };
}
