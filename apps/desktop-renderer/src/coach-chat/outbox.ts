import type { ChatAction, ChatActResult, ChatRefusal } from "@enduragent/coach-contract";
import { waitBeforeTry } from "./feed";

export const OUTBOX_KEY = "enduragent.desktop.chat.outbox";

type SendOrRemove = Extract<ChatAction, { kind: "send" | "remove" }>;

export interface OutboxMessage {
  readonly submissionId: string;
  readonly text: string;
  readonly attachmentIds: readonly string[];
  readonly seenQuestionId: string | null;
}

export interface OutboxItem extends OutboxMessage {
  readonly removed: boolean;
  readonly accepted?: true;
}

export interface Outbox {
  send(message: OutboxMessage): boolean;
  remove(submissionId: string): void;
  connected(): void;
  told(): void;
  close(): void;
}

function isItem(value: unknown): value is OutboxItem {
  const item = value as Partial<OutboxItem> | null;
  return (
    typeof item?.submissionId === "string" &&
    typeof item.text === "string" &&
    Array.isArray(item.attachmentIds) &&
    typeof item.removed === "boolean"
  );
}

function read(storage: Storage): OutboxItem[] {
  try {
    const stored: unknown = JSON.parse(storage.getItem(OUTBOX_KEY) ?? "[]");
    return Array.isArray(stored) ? stored.filter(isItem) : [];
  } catch {
    return [];
  }
}

function request({ removed, submissionId, text, attachmentIds, ...item }: OutboxItem) {
  return (
    removed
      ? { kind: "remove", submissionId }
      : {
          kind: "send",
          submissionId,
          text,
          attachmentIds: [...attachmentIds],
          seenQuestionId: item.seenQuestionId,
        }
  ) satisfies SendOrRemove;
}

export function createOutbox(input: {
  readonly storage: Storage;
  readonly act: (action: SendOrRemove) => Promise<ChatActResult>;
  readonly show: (items: readonly OutboxItem[]) => void;
  readonly refused: (item: OutboxItem, reason: ChatRefusal) => void;
}): Outbox {
  let items: readonly OutboxItem[] = read(input.storage);
  let running = false;
  let closed = false;
  let failures = 0;
  let again: ReturnType<typeof setTimeout> | undefined;
  input.show(items);

  const keep = (next: readonly OutboxItem[]): boolean => {
    items = next;
    input.show(items);
    const notAccepted = next.filter(({ accepted }) => accepted === undefined);
    try {
      input.storage.setItem(OUTBOX_KEY, JSON.stringify(notAccepted));
      return true;
    } catch {
      return false;
    }
  };

  const settle = (asked: OutboxItem, result: ChatActResult): void => {
    const now = items.find(({ submissionId }) => submissionId === asked.submissionId);
    if (now === undefined || now.removed !== asked.removed) return;
    if (result.status === "accepted") {
      keep(items.map((item) => (item === now ? { ...item, accepted: true } : item)));
      return;
    }
    keep(items.filter((item) => item !== now));
    if (!asked.removed || result.reason !== "gone") input.refused(asked, result.reason);
  };

  const run = async (): Promise<void> => {
    if (running || closed) return;
    running = true;
    clearTimeout(again);
    const next = (): OutboxItem | undefined => items.find(({ accepted }) => accepted === undefined);
    try {
      for (let item = next(); item !== undefined && !closed; item = next()) {
        settle(item, await input.act(request(item)));
        failures = 0;
      }
    } catch {
      if (!closed) again = setTimeout(() => void run(), waitBeforeTry(failures));
      failures += 1;
    }
    running = false;
  };

  return {
    send(message) {
      const before = items;
      if (!keep([...before, { ...message, removed: false }])) {
        keep(before);
        return false;
      }
      void run();
      return true;
    },
    remove(submissionId) {
      const known = items.find((item) => item.submissionId === submissionId);
      const { accepted: _, ...message } = known ?? {
        submissionId,
        text: "",
        attachmentIds: [],
        seenQuestionId: null,
      };
      const removed = { ...message, removed: true };
      keep(
        known === undefined
          ? [...items, removed]
          : items.map((item) => (item === known ? removed : item)),
      );
      void run();
    },
    connected() {
      failures = 0;
      void run();
    },
    told() {
      if (items.some(({ accepted }) => accepted)) {
        keep(items.filter(({ accepted }) => accepted === undefined));
      }
    },
    close() {
      closed = true;
      clearTimeout(again);
    },
  };
}
