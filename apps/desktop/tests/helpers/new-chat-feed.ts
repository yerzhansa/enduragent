import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import {
  ChatStateSchema,
  type ChatAction,
  type ChatActResult,
  type ChatAttachmentComposerItem,
  type ChatChange,
  type ChatState,
  type ChatWatchEvent,
  type ChatWatchResult,
  type RunningReply,
  type TimelinePageItem,
} from "@enduragent/coach-contract";
import type { DesktopChat } from "../../../../packages/coach/src/desktop-chat/wire.js";

export const EMPTY_CHAT_STATE: ChatState = {
  today: "1998-08-26",
  items: [],
  reachedStart: true,
  migration: "ready",
  waiting: [],
  reply: null,
  stopped: null,
  sending: { kind: "ready", capReachedUsd: null },
  question: null,
  workout: null,
  plan: {
    calendarConnected: true,
    changesPaused: null,
    creation: null,
    active: null,
    pending: [],
    decided: [],
  },
  planPlaces: [],
  composer: {
    schemaVersion: 1,
    capabilities: {
      schemaVersion: 1,
      active: { provider: "test", model: "text-only", transport: "test" },
      documents: { enabled: true, extensions: ["pdf", "txt", "csv", "docx"] },
      completedActivities: { enabled: true, extensions: ["fit", "tcx", "gpx"] },
      plannedWorkouts: { enabled: true, extensions: ["zwo", "erg", "mrc"] },
      images: {
        enabled: false,
        mediaTypes: [],
        reason: "model_incompatible",
        source: "maintained_catalogue",
        checkedAt: "1998-08-26T00:00:00.000Z",
      },
    },
    draft: null,
  },
  waitingCards: [],
  unread: [],
};

export function turnItem(
  seq: number,
  athleteText: string,
  coachText: string,
  at = new Date(Date.UTC(1998, 7, 26, 8, 0, seq)),
): TimelinePageItem {
  const completedAt = at.toISOString();
  return {
    seq,
    localDay: completedAt.slice(0, 10),
    entry: {
      kind: "turn",
      turnId: `turn-${seq}`,
      completedAt,
      athleteText,
      coachText,
    },
  };
}

export function readyFile(attachmentId: string, displayName: string): ChatAttachmentComposerItem {
  return {
    schemaVersion: 1,
    attachmentId,
    displayName,
    kind: "document",
    extension: "txt",
    byteSize: 20,
    status: "ready",
    preview: { kind: "document", extractedTextChars: 20, visualPageCount: 0 },
  };
}

const MOST_ITEMS = 50;

type Answer = (action: ChatAction) => ChatActResult | Promise<ChatActResult> | undefined;

export interface NewChatFeed {
  readonly chat: DesktopChat;
  readonly actions: readonly ChatAction[];
  state(): ChatState;
  show(next: Partial<ChatState>): void;
  startReply(messages: RunningReply["messages"], text?: string): string;
  write(text: string): void;
  finishReply(text?: string): void;
  showDraft(text: string, attachments: readonly ChatAttachmentComposerItem[]): void;
  answer(answer: Answer | null): void;
  failToOpen(fails: boolean): void;
  loseLink(): void;
  startAgain(): void;
}

const ACCEPTED: ChatActResult = { status: "accepted" };

function changesOf(before: ChatState, after: ChatState): readonly ChatChange[] {
  const differs = (...parts: readonly (keyof ChatState)[]): boolean =>
    parts.some((part) => !isDeepStrictEqual(before[part], after[part]));
  const { items, reply, waiting, stopped, sending, question, plan, planPlaces } = after;
  const upsert = items.filter((item) => !before.items.some((old) => isDeepStrictEqual(old, item)));
  const changes: readonly (ChatChange | false)[] = [
    upsert.length > 0 && { kind: "items", upsert },
    differs("today") && { kind: "day", today: after.today },
    differs("reply") && { kind: "reply", reply },
    differs("waiting", "stopped", "sending", "question", "aiCheck") && {
      kind: "queue",
      waiting,
      stopped,
      sending,
      question,
      aiCheck: after.aiCheck ?? null,
    },
    differs("workout") && { kind: "workout", workout: after.workout },
    differs("plan", "planPlaces") && { kind: "plan", plan, planPlaces },
    differs("composer") && { kind: "composer", composer: after.composer },
    differs("waitingCards") && { kind: "waiting-cards", waitingCards: after.waitingCards },
    differs("unread") && { kind: "unread", unread: after.unread },
  ];
  return changes.filter((change) => change !== false);
}

export function createNewChatFeed(start: Partial<ChatState> = {}): NewChatFeed {
  let state = ChatStateSchema.parse({ ...EMPTY_CHAT_STATE, ...start });
  let epoch = randomUUID();
  let seq = 0;
  let turns = 0;
  let answer: Answer | null = null;
  let fails = false;
  let lost = false;
  const watches = new Set<(event: ChatWatchEvent) => boolean>();
  const actions: ChatAction[] = [];

  const send = (event: ChatWatchEvent): void => {
    for (const watch of watches) watch(event);
  };
  const whole = (): ChatWatchEvent =>
    fails ? { kind: "failed" } : { kind: "state", epoch, seq, state };
  const change = (next: ChatChange): void => {
    seq += 1;
    send({ kind: "change", epoch, seq, change: next });
  };
  const show = (next: Partial<ChatState>): void => {
    const before = state;
    const asked = { ...state, ...next };
    const items = asked.items.slice(-MOST_ITEMS);
    const reachedStart = asked.reachedStart && items.length === asked.items.length;
    state = ChatStateSchema.parse({ ...asked, items, reachedStart });
    const onlyInTheWholeState =
      before.reachedStart !== state.reachedStart || before.migration !== state.migration;
    if (onlyInTheWholeState) send(whole());
    else changesOf(before, state).forEach(change);
  };

  const asTheCoachDoes = (action: ChatAction): ChatActResult => {
    const { waiting, reply, stopped } = state;
    if (action.kind === "send") {
      const { submissionId, text, seenQuestionId } = action;
      const message = { submissionId, text, attachments: [], answersQuestionId: seenQuestionId };
      show({ waiting: [...waiting, { kind: "message", ...message }] });
    }
    if (action.kind === "remove") {
      show({
        waiting: waiting.filter(
          (item) => item.kind !== "message" || item.submissionId !== action.submissionId,
        ),
      });
    }
    if (action.kind === "stop" && reply !== null) {
      const { turnId, messages, text } = reply;
      show({ reply: null, stopped: { turnId, messages, text, reason: "stopped" } });
    }
    if (action.kind === "discard" && stopped !== null) show({ stopped: null });
    return ACCEPTED;
  };

  return {
    chat: {
      watch(listener) {
        if (lost) throw new Error("the chat link is lost");
        let finish: (result: ChatWatchResult) => void;
        const ended = new Promise<ChatWatchResult>((resolve) => {
          finish = resolve;
        });
        watches.add(listener);
        listener(whole());
        return {
          ended,
          drained: () => undefined,
          end(reason) {
            watches.delete(listener);
            finish({ ended: reason });
          },
        };
      },
      async act({ action }) {
        actions.push(action);
        return (await answer?.(action)) ?? asTheCoachDoes(action);
      },
      changed: () => undefined,
      close: () => watches.clear(),
    },
    actions,
    state: () => state,
    show,
    startReply(messages, text = "") {
      turns += 1;
      const turnId = `reply-${turns}`;
      const started = new Set(messages.map(({ messageId }) => messageId));
      show({
        waiting: state.waiting.filter(
          (item) => item.kind !== "message" || !started.has(item.submissionId),
        ),
        stopped: null,
        reply: { turnId, messages, text, activity: "thinking", stopError: false },
      });
      return turnId;
    },
    write(text) {
      const { reply } = state;
      if (reply === null) throw new Error("the Coach writes no reply now");
      state = { ...state, reply: { ...reply, text: reply.text + text } };
      change({ kind: "reply-text", turnId: reply.turnId, from: reply.text.length, text });
    },
    finishReply(text = state.reply?.text ?? "") {
      const { reply, items } = state;
      if (reply === null) throw new Error("the Coach writes no reply now");
      const seq = (items.at(-1)?.seq ?? 0) + 1;
      const athleteText = reply.messages.map((message) => message.text).join("\n\n");
      const { entry, ...place } = turnItem(seq, athleteText, text);
      const item = { ...place, entry: { ...entry, turnId: reply.turnId } } as TimelinePageItem;
      show({ items: [...items, item], reply: null });
    },
    showDraft(text, attachments) {
      const { composer } = state;
      if (composer === null) throw new Error("the text box was not read yet");
      const updatedAt = "1998-08-26T08:00:00.000Z";
      const draft = { schemaVersion: 1, chatId: "desktop", state: "active", updatedAt } as const;
      show({ composer: { ...composer, draft: { ...draft, text, attachments: [...attachments] } } });
    },
    answer(next) {
      answer = next;
    },
    failToOpen(next) {
      fails = next;
    },
    loseLink() {
      lost = true;
      send({ kind: "tick", epoch: randomUUID(), seq });
    },
    startAgain() {
      epoch = randomUUID();
      seq = 0;
      send(whole());
    },
  };
}
