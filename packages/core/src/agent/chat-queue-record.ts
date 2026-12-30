import {
  CHAT_ATTACHMENT_LIMITS,
  chatTextBytes,
  ChatQueueHoldSchema,
  MAX_CHAT_TURN_TEXT_BYTES,
  type AiFailedHold,
} from "@enduragent/coach-contract";
import { z } from "zod";

const ACCEPTED_IDS_KEPT = 200;

const LegacyStoredItemSchema = z
  .object({
    queuedMessageId: z.string().min(1),
    submissionId: z.string().min(1),
    text: z.string().refine((value) => /\S/u.test(value)),
    kind: z.enum(["ordinary", "slash-command"]),
  })
  .strict();

const storedItemShape = {
  queuedMessageId: z.string().min(1),
  submissionId: z.string().min(1),
  messageId: z.string().min(1),
  text: z.string(),
  kind: z.enum(["ordinary", "slash-command"]),
  attachmentIds: z.array(z.string().min(1)).max(CHAT_ATTACHMENT_LIMITS.attachmentsPerMessage),
};

function validateStoredItem(
  value: {
    readonly text: string;
    readonly kind: "ordinary" | "slash-command" | "option";
    readonly attachmentIds: readonly string[];
  },
  context: z.RefinementCtx,
): void {
  if (!/\S/u.test(value.text) && value.attachmentIds.length === 0) {
    context.addIssue({ code: "custom", path: ["text"], message: "queued item is empty" });
  }
  if (new Set(value.attachmentIds).size !== value.attachmentIds.length) {
    context.addIssue({
      code: "custom",
      path: ["attachmentIds"],
      message: "attachment ids must be unique",
    });
  }
  if (value.kind === "slash-command" && value.attachmentIds.length !== 0) {
    context.addIssue({
      code: "custom",
      path: ["attachmentIds"],
      message: "slash commands are text-only",
    });
  }
}

const StoredItemV2Schema = z.object(storedItemShape).strict().superRefine(validateStoredItem);

export const StoredItemSchema = z
  .object({
    ...storedItemShape,
    kind: z.enum(["ordinary", "slash-command", "option"]),
    sentRecorded: z.literal(true).optional(),
    answersQuestionId: z.string().min(1).optional(),
    optionId: z.string().min(1).nullable().optional(),
  })
  .strict()
  .superRefine(validateStoredItem);

const storedClaimShape = {
  claimId: z.string().min(1),
  queuedMessageIds: z.array(z.string().min(1)).min(1),
  turnId: z.string().min(1),
  status: z.enum(["claimed", "retry-required"]),
};

const StoredClaimV3Schema = z.object(storedClaimShape).strict();

const SavedNoteSchema = z
  .object({
    kind: z.enum(["daily", "event", "section"]),
    text: z.string(),
    date: z.string().optional(),
    type: z.string().optional(),
  })
  .strict();
export type SavedNote = z.infer<typeof SavedNoteSchema>;

const ReplyEndSchema = z.enum(["stopped", "cut", "failed"]);
export type ReplyEnd = z.infer<typeof ReplyEndSchema>;

const StoredClaimSchema = z
  .object({
    ...storedClaimShape,
    status: z.enum(["claimed", "retry-required", "waiting"]),
    refused: z.literal(true).optional(),
    saved: z.array(SavedNoteSchema).optional(),
    ended: ReplyEndSchema.optional(),
  })
  .strict();

function validateQueueHead(
  value: {
    readonly items: readonly { readonly queuedMessageId: string; readonly submissionId: string }[];
    readonly claim?: { readonly queuedMessageIds: readonly string[] };
  },
  context: z.RefinementCtx,
): void {
  const ids = value.items.map((item) => item.queuedMessageId);
  const submissions = value.items.map((item) => item.submissionId);
  if (new Set(ids).size !== ids.length) {
    context.addIssue({ code: "custom", path: ["items"], message: "duplicate queue ids" });
  }
  if (new Set(submissions).size !== submissions.length) {
    context.addIssue({ code: "custom", path: ["items"], message: "duplicate submissions" });
  }
  if (
    value.claim !== undefined &&
    (value.claim.queuedMessageIds.length > ids.length ||
      value.claim.queuedMessageIds.some((id, index) => id !== ids[index]))
  ) {
    context.addIssue({ code: "custom", path: ["claim"], message: "claim is not queue head" });
  }
}

const LegacyStoredQueueSchema = z
  .object({
    schemaVersion: z.literal(1),
    revision: z.number().int().nonnegative(),
    items: z.array(LegacyStoredItemSchema),
    claim: StoredClaimV3Schema.optional(),
  })
  .strict()
  .superRefine(validateQueueHead);

function validateMessageIds(
  value: { readonly items: readonly { readonly messageId: string }[] },
  context: z.RefinementCtx,
): void {
  const messageIds = value.items.map((item) => item.messageId);
  if (new Set(messageIds).size !== messageIds.length) {
    context.addIssue({ code: "custom", path: ["items"], message: "duplicate message ids" });
  }
}

const StoredQueueV2Schema = z
  .object({
    schemaVersion: z.literal(2),
    revision: z.number().int().nonnegative(),
    items: z.array(StoredItemV2Schema),
    claim: StoredClaimV3Schema.optional(),
  })
  .strict()
  .superRefine((value, context) => {
    validateQueueHead(value, context);
    validateMessageIds(value, context);
  });

const AcceptedIdSchema = z
  .object({ submissionId: z.string().min(1), removed: z.literal(true).optional() })
  .strict();

export const ChatQueueRecordSchema = z
  .object({
    schemaVersion: z.union([z.literal(3), z.literal(4)]),
    revision: z.number().int().nonnegative(),
    items: z.array(StoredItemSchema),
    claim: StoredClaimSchema.optional(),
    hold: ChatQueueHoldSchema.optional(),
    accepted: z.array(AcceptedIdSchema).max(ACCEPTED_IDS_KEPT).optional(),
  })
  .strict()
  .superRefine((value, context) => {
    validateQueueHead(value, context);
    validateMessageIds(value, context);
    if (value.hold !== undefined && !canHold(value)) {
      context.addIssue({
        code: "custom",
        path: ["hold"],
        message: "a hold needs waiting items and no claim",
      });
    }
    if (value.schemaVersion !== versionOf(value)) {
      context.addIssue({ code: "custom", path: ["schemaVersion"], message: "wrong version" });
    }
  });

export type ChatQueueRecord = z.infer<typeof ChatQueueRecordSchema>;
export type ChatQueueItem = ChatQueueRecord["items"][number];
export type StoredClaim = z.infer<typeof StoredClaimSchema>;

export function canHold(record: Pick<ChatQueueRecord, "items" | "claim">): boolean {
  return (
    record.items.length > 0 && (record.claim === undefined || record.claim.status === "waiting")
  );
}

export function versionOf({
  items,
  claim,
  accepted,
}: Pick<ChatQueueRecord, "items" | "claim" | "accepted">): 3 | 4 {
  const added =
    accepted !== undefined ||
    claim?.status === "waiting" ||
    claim?.refused === true ||
    claim?.saved !== undefined ||
    claim?.ended !== undefined ||
    items.some((item) => item.kind === "option" || item.answersQuestionId !== undefined);
  return added ? 4 : 3;
}

const KNOWN_HOLD_KINDS: ReadonlySet<string> = new Set(
  ChatQueueHoldSchema.options.map((option) => option.shape.kind.value),
);

function withoutUnknownHold(value: unknown): unknown {
  if (typeof value !== "object" || value === null || !("hold" in value)) return value;
  const { hold, ...rest } = value;
  const kind = typeof hold === "object" && hold !== null && "kind" in hold ? hold.kind : null;
  return typeof kind === "string" && !KNOWN_HOLD_KINDS.has(kind) ? rest : value;
}

export function parseChatQueueRecord(stored: unknown): ChatQueueRecord {
  const value = withoutUnknownHold(stored);
  const current = ChatQueueRecordSchema.safeParse(value);
  if (current.success) return current.data;
  const previous = StoredQueueV2Schema.safeParse(value);
  if (previous.success) {
    return ChatQueueRecordSchema.parse({
      ...previous.data,
      schemaVersion: 3,
      items: previous.data.items.map((item) => ({ ...item, sentRecorded: true })),
    });
  }
  const legacy = LegacyStoredQueueSchema.parse(value);
  return ChatQueueRecordSchema.parse({
    schemaVersion: 3,
    revision: legacy.revision,
    items: legacy.items.map((item) => ({
      ...item,
      messageId: item.queuedMessageId,
      attachmentIds: [],
      sentRecorded: true,
    })),
    ...(legacy.claim === undefined ? {} : { claim: legacy.claim }),
  });
}

export function waitingItems({ items, claim }: ChatQueueRecord): readonly ChatQueueItem[] {
  return claim === undefined || claim.status === "waiting"
    ? items
    : items.slice(claim.queuedMessageIds.length);
}

export function claimedItems({ items, claim }: ChatQueueRecord): readonly ChatQueueItem[] {
  return items.slice(0, claim?.queuedMessageIds.length ?? 0);
}

function remember(
  { accepted = [] }: ChatQueueRecord,
  entry: z.infer<typeof AcceptedIdSchema>,
): ChatQueueRecord["accepted"] {
  const others = accepted.filter(({ submissionId }) => submissionId !== entry.submissionId);
  return [...others, entry].slice(-ACCEPTED_IDS_KEPT);
}

export function acceptMessage(
  record: ChatQueueRecord,
  message: {
    readonly submissionId: string;
    readonly text: string;
    readonly attachmentIds: readonly string[];
    readonly answersQuestionId: string | null;
  },
): ChatQueueRecord {
  const { submissionId, text, attachmentIds, answersQuestionId } = message;
  if (isAccepted(record, submissionId)) return record;
  const item: ChatQueueItem = {
    queuedMessageId: submissionId,
    messageId: submissionId,
    submissionId,
    text,
    kind: "ordinary",
    attachmentIds: [...attachmentIds],
    ...(answersQuestionId === null ? {} : { answersQuestionId }),
  };
  return {
    ...record,
    items: [...record.items, item],
    accepted: remember(record, { submissionId }),
  };
}

export function isAccepted({ items, accepted = [] }: ChatQueueRecord, id: string): boolean {
  return [...items, ...accepted].some(({ submissionId }) => submissionId === id);
}

export function removeMessage(
  record: ChatQueueRecord,
  submissionId: string,
): ChatQueueRecord | null {
  const waits = waitingItems(record).some((item) => item.submissionId === submissionId);
  const known = record.accepted?.find((entry) => entry.submissionId === submissionId);
  if (!waits && isAccepted(record, submissionId)) return known?.removed === true ? record : null;
  const accepted = remember(record, { submissionId, removed: true });
  return { ...withoutItem(record, submissionId), accepted };
}

export function withoutItem(record: ChatQueueRecord, submissionId: string): ChatQueueRecord {
  const { items: before, claim, hold, ...rest } = record;
  const taken = before.find((item) => item.submissionId === submissionId);
  const items = before.filter((item) => item !== taken);
  const queuedMessageIds =
    claim?.queuedMessageIds.filter((id) => id !== taken?.queuedMessageId) ?? [];
  return {
    ...rest,
    items,
    ...(claim === undefined || queuedMessageIds.length === 0
      ? {}
      : { claim: { ...claim, queuedMessageIds } }),
    ...(hold === undefined || items.length === 0 ? {} : { hold }),
  };
}

export function addOption(
  record: ChatQueueRecord,
  option: { readonly questionId: string; readonly optionId: string | null; readonly text: string },
  stoppedTurnId?: string,
): ChatQueueRecord {
  const id = `option:${option.questionId}`;
  const item: ChatQueueItem = {
    queuedMessageId: id,
    messageId: id,
    submissionId: id,
    text: option.text,
    kind: "option",
    attachmentIds: [],
    answersQuestionId: option.questionId,
    optionId: option.optionId,
  };
  const claimed = claimedItems(record);
  const next = { ...record, items: [...claimed, item, ...record.items.slice(claimed.length)] };
  if (stoppedTurnId === undefined || record.claim !== undefined) return next;
  const { hold: _hold, ...stopped } = next;
  return { ...stopped, claim: claimOf(stoppedTurnId, [item], "retry-required") };
}

function claimOf(
  turnId: string,
  items: readonly ChatQueueItem[],
  status: StoredClaim["status"],
): StoredClaim {
  const queuedMessageIds = items.map((item) => item.queuedMessageId);
  return { claimId: turnId, turnId, queuedMessageIds, status };
}

function fitsOneTurn(items: readonly ChatQueueItem[]): boolean {
  const files = items.flatMap(({ attachmentIds }) => attachmentIds);
  const text = items.map((item) => item.text).join("\n\n");
  return (
    files.length <= CHAT_ATTACHMENT_LIMITS.attachmentsPerMessage &&
    chatTextBytes(text) <= MAX_CHAT_TURN_TEXT_BYTES
  );
}

export function claimNext(record: ChatQueueRecord, turnId: string): ChatQueueRecord {
  const { hold: _hold, claim, items, ...rest } = record;
  let size = 1;
  if (items[0]?.kind !== "option") {
    while (size < items.length && fitsOneTurn(items.slice(0, size + 1))) size += 1;
  }
  return {
    ...rest,
    items,
    claim:
      claim === undefined
        ? claimOf(turnId, items.slice(0, size), "claimed")
        : { ...claim, status: "claimed" },
  };
}

export function withSavedNote(
  record: ChatQueueRecord,
  claimId: string,
  note: SavedNote,
): ChatQueueRecord {
  const { claim } = record;
  if (claim?.claimId !== claimId) return record;
  const saved = claim.saved ?? [];
  const isKept = saved.some(
    ({ kind, text, date, type }) =>
      kind === note.kind && text === note.text && date === note.date && type === note.type,
  );
  if (isKept) return record;
  return { ...record, claim: { ...claim, saved: [...saved, note] } };
}

export function withReplyEnd(
  record: ChatQueueRecord,
  turnId: string,
  ended: ReplyEnd,
): ChatQueueRecord {
  const { claim } = record;
  return claim?.turnId === turnId ? { ...record, claim: { ...claim, ended } } : record;
}

export function waitAgain(record: ChatQueueRecord, refusal?: AiFailedHold): ChatQueueRecord {
  if (record.claim === undefined) return record;
  const { refused: _refused, ended: _ended, ...claim } = record.claim;
  return {
    ...record,
    claim: { ...claim, status: "waiting", ...(refusal === undefined ? {} : { refused: true }) },
    ...(refusal === undefined ? {} : { hold: refusal }),
  };
}

export function withoutHold(record: ChatQueueRecord): ChatQueueRecord {
  if (record.hold === undefined) return record;
  const { hold: _hold, ...rest } = record;
  return rest;
}

export function withoutClaim(record: ChatQueueRecord): ChatQueueRecord {
  const { claim: _claim, hold: _hold, ...rest } = record;
  return { ...rest, items: record.items.slice(claimedItems(record).length) };
}
