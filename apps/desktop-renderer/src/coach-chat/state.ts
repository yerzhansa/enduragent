import type {
  AttachmentAdmissionReadModel,
  ChatAttachmentDraftReadModel,
  ChatChange,
  ChatRefusal,
  ChatState,
  TimelinePageItem,
} from "@enduragent/coach-contract";
import type { ChatLink } from "./feed";
import type { OutboxItem } from "./outbox";

export interface ChatSurface {
  readonly link: ChatLink;
  readonly state: ChatState | null;
  readonly outbox: readonly OutboxItem[];
  readonly text: string;
  readonly notAdded: readonly AttachmentAdmissionReadModel[];
  readonly older: "idle" | "loading" | "failed";
  readonly actions: Readonly<Record<string, "busy" | ChatRefusal>>;
}

export const CHECK_AI = "check-ai";

export const EMPTY_CHAT: ChatSurface = {
  link: "connecting",
  state: null,
  outbox: [],
  text: "",
  notAdded: [],
  older: "idle",
  actions: {},
};

export interface WaitingMessage {
  readonly submissionId: string;
  readonly text: string;
  readonly files: readonly string[];
}

export type WaitReason =
  | "afterReply"
  | "afterChoice"
  | "afterSave"
  | "afterMessage"
  | "spendCap"
  | "connecting"
  | "reconnecting";

export interface WaitingMessages {
  readonly head: WaitingMessage | null;
  readonly inFrame: readonly WaitingMessage[];
  readonly reason: WaitReason;
}

function blocker({ link, state }: ChatSurface): WaitReason | null {
  if (state === null) return "connecting";
  const { kind } = state.sending;
  const waitsForAi = kind === "no-ai" || kind === "ai-refused";
  if (waitsForAi && state.reply === null && state.stopped === null) return null;
  if (link !== "open") return "reconnecting";
  if (state.reply !== null) return "afterReply";
  if (state.stopped !== null) {
    return state.stopped.reason === "not-saved" ? "afterSave" : "afterChoice";
  }
  return kind === "spend-cap" ? "spendCap" : null;
}

export function waitingMessages(chat: ChatSurface): WaitingMessages {
  const { state, outbox } = chat;
  const draft = state?.composer?.draft?.attachments ?? [];
  const shown = new Set([
    ...outbox.filter(({ removed }) => removed).map(({ submissionId }) => submissionId),
    ...[state?.reply, state?.stopped].flatMap(
      (turn) => turn?.messages.map(({ messageId }) => messageId) ?? [],
    ),
  ]);
  const messages: WaitingMessage[] = [];
  const add = (message: WaitingMessage): void => {
    if (shown.has(message.submissionId)) return;
    shown.add(message.submissionId);
    messages.push(message);
  };
  for (const item of state?.waiting ?? []) {
    if (item.kind === "option") continue;
    const files = item.attachments.map(({ displayName }) => displayName);
    add({ submissionId: item.submissionId, text: item.text, files });
  }
  for (const { submissionId, text, attachmentIds } of outbox) {
    const files = draft.filter(({ attachmentId }) => attachmentIds.includes(attachmentId));
    add({ submissionId, text, files: files.map(({ displayName }) => displayName) });
  }
  const reason = blocker(chat);
  if (reason !== null) return { head: null, inFrame: messages, reason };
  const [head = null, ...inFrame] = messages;
  return { head, inFrame, reason: "afterMessage" };
}

export function draftFiles({
  state,
  outbox,
}: ChatSurface): ChatAttachmentDraftReadModel["attachments"] {
  const sent = new Set(outbox.flatMap(({ attachmentIds }) => attachmentIds));
  const files = state?.composer?.draft?.attachments ?? [];
  return files.filter(({ attachmentId }) => !sent.has(attachmentId));
}

function upsertItems(
  { items, reachedStart }: ChatState,
  upsert: readonly TimelinePageItem[],
): TimelinePageItem[] {
  const first = items[0]?.seq ?? 0;
  const bySeq = new Map(items.map((item) => [item.seq, item]));
  for (const item of upsert) {
    if (reachedStart || item.seq >= first) bySeq.set(item.seq, item);
  }
  return [...bySeq.values()].sort((left, right) => left.seq - right.seq);
}

export function applyChange(state: ChatState, change: ChatChange): ChatState | null {
  switch (change.kind) {
    case "items":
      return { ...state, items: upsertItems(state, change.upsert) };
    case "erased":
      return change.state;
    case "reply-text": {
      const { reply } = state;
      if (reply?.turnId !== change.turnId || change.from > reply.text.length) return null;
      const text = reply.text.slice(0, change.from) + change.text;
      return { ...state, reply: { ...reply, text } };
    }
    default: {
      const { kind: _, ...value } = change;
      return { ...state, ...value };
    }
  }
}

export function endsWithoutEntry(
  { items, reply, question, waiting }: ChatState,
  change: ChatChange,
): boolean {
  if (change.kind !== "reply" || change.reply !== null || reply === null) return false;
  const saved = items.some(({ entry }) => entry.kind === "turn" && entry.turnId === reply.turnId);
  const waitsAgain = waiting.some(
    (item) =>
      item.kind === "message" &&
      reply.messages.some(({ messageId }) => messageId === item.submissionId),
  );
  return !saved && !waitsAgain && question === null;
}

export function withOlder(
  state: ChatState,
  older: readonly TimelinePageItem[],
  reachedStart: boolean,
): ChatState {
  return { ...state, items: [...older, ...state.items], reachedStart };
}

export function withState(before: ChatState | null, next: ChatState): ChatState {
  const first = next.items[0]?.seq;
  const place = before?.items.findIndex(({ seq }) => seq === first) ?? -1;
  if (before === null || next.reachedStart || place < 1) return next;
  return withOlder(next, before.items.slice(0, place), before.reachedStart);
}
