import { isDeepStrictEqual } from "node:util";
import {
  CHAT_WATCH_TICK_MS,
  type ChatChange,
  type ChatState,
  type ChatStatePart,
  type ChatWatchEvent,
  type ChatWatchResult,
} from "@enduragent/coach-contract";
import type { ChatPart, ChatSignals } from "./ports.js";
import type { ChatStateReader } from "./state.js";

const READ_AGAIN_MS = 1_000;
const READ_FACTS_WITHOUT_A_SIGNAL_MS = 5_000;
const REST = ["day", "queue", "workout", "plan", "waiting-cards"] as const;

export interface ChatWatch {
  readonly ended: Promise<ChatWatchResult>;
  end(ended: ChatWatchResult["ended"]): void;
  drained(): void;
}

export interface ChatFeed {
  watch(send: (event: ChatWatchEvent) => boolean): ChatWatch;
  close(): void;
}

export interface ChatFeedInput {
  readonly reader: ChatStateReader;
  readonly signals: ChatSignals;
  readonly epoch: string;
  readonly failed: (error: unknown) => void;
}

function replyChange(
  shown: ChatState["reply"],
  reply: ChatState["reply"],
): Extract<ChatChange, { kind: "reply" | "reply-text" }> | null {
  if (isDeepStrictEqual(reply, shown)) return null;
  const from = shown?.text.length ?? 0;
  const grew =
    shown !== null &&
    reply !== null &&
    reply.text.length > from &&
    isDeepStrictEqual({ ...reply, text: reply.text.slice(0, from) }, shown);
  return grew
    ? { kind: "reply-text", turnId: reply.turnId, from, text: reply.text.slice(from) }
    : { kind: "reply", reply };
}

function openWatch(
  { reader, epoch, failed }: ChatFeedInput,
  send: (event: ChatWatchEvent) => boolean,
) {
  let seq = 0;
  let shown: ChatState | null = null;
  let over = false;
  let reading = false;
  let failing = false;
  let loaded = false;
  let retries = 0;
  let readAgain: ReturnType<typeof setTimeout> | undefined;
  const held: ChatPart[] = [];
  let resolveEnded!: (result: ChatWatchResult) => void;
  const ended = new Promise<ChatWatchResult>((resolve) => (resolveEnded = resolve));

  const hold = (part: ChatPart) => {
    if (part.kind === "items") held.push(part);
    const kind = part.kind === "items" ? "rest" : part.kind;
    const index = held.findIndex((waiting) => waiting.kind === kind);
    if (kind === "reply" && index !== -1) held.splice(index, 1);
    else if (index !== -1) return;
    held.push({ kind });
  };

  const show = (event: ChatWatchEvent, state: ChatState) => {
    if (over) return;
    shown = send(event) ? state : null;
    loaded ||= shown !== null;
  };
  const sendChange = (change: ChatChange, value: Partial<ChatState> = {}) => {
    if (shown === null) return;
    seq += 1;
    show({ kind: "change", epoch, seq, change }, { ...shown, ...value });
  };

  const readState = async () => {
    held.length = 0;
    const state = await reader.everything();
    show({ kind: "state", epoch, seq, state }, state);
  };
  const readPart = async (kind: ChatStatePart) => {
    if (shown === null) return;
    const { unread, ...value } = await reader.readPart(kind, shown);
    if (!isDeepStrictEqual({ ...shown, ...value }, shown)) {
      sendChange({ kind, ...value } as ChatChange, value);
    }
    if (shown !== null && !isDeepStrictEqual(unread, shown.unread)) {
      sendChange({ kind: "unread", unread }, { unread });
    }
  };
  const readFreeCoach = () => {
    const freeCoach = reader.freeCoach();
    if (freeCoach === undefined || isDeepStrictEqual(freeCoach, shown?.freeCoach)) return;
    sendChange({ kind: "free-coach", freeCoach }, { freeCoach });
  };
  const readNext = async (part: ChatPart) => {
    if (part.kind === "composer") return readPart("composer");
    if (part.kind === "free-coach") return readFreeCoach();
    if (part.kind === "rest") {
      if (shown?.unread.includes("composer")) await readPart("composer");
      readFreeCoach();
      for (const kind of REST) await readPart(kind);
    } else if (part.kind === "items") {
      const upsert = await reader.items(part.seq);
      if (upsert.length > 0) sendChange({ kind: "items", upsert });
    } else if (part.kind === "everything") {
      const state = await reader.everything();
      sendChange({ kind: "erased", state }, state);
    } else {
      const reply = reader.reply();
      const change = replyChange(shown?.reply ?? null, reply);
      if (change === null) return;
      sendChange(change, { reply });
      if (change.kind === "reply") held.unshift({ kind: "rest" });
    }
  };

  const run = async () => {
    if (reading || over) return;
    reading = true;
    try {
      if (shown === null) await readState();
      for (let part = held.shift(); part !== undefined; part = held.shift()) {
        if (over || shown === null) break;
        await readNext(part);
      }
      failing = false;
    } catch (error) {
      shown = null;
      if (!over && !failing) failed(error);
      if (!over && !loaded) send({ kind: "failed" });
      failing = true;
    }
    reading = false;
    if (shown !== null) retries = 0;
    else if (!over) {
      const waitMs = Math.min(READ_AGAIN_MS * 2 ** retries, CHAT_WATCH_TICK_MS);
      retries += 1;
      readAgain = setTimeout(() => void run(), waitMs);
    }
  };
  void run();

  return {
    ended,
    end(reason: ChatWatchResult["ended"]) {
      over = true;
      clearTimeout(readAgain);
      resolveEnded({ ended: reason });
    },
    changed(part: ChatPart) {
      hold(part);
      if (shown !== null) void run();
    },
    drained() {
      if (failing || shown !== null) return;
      retries = 0;
      clearTimeout(readAgain);
      void run();
    },
    tick() {
      if (shown !== null && !over) send({ kind: "tick", epoch, seq });
    },
  };
}

export function createChatFeed(input: ChatFeedInput): ChatFeed {
  const watches = new Set<ReturnType<typeof openWatch>>();
  let closed = false;
  const stopListening = input.signals.listen((part) => {
    for (const watch of watches) watch.changed(part);
  });
  const readRest = () => input.signals.changed({ kind: "rest" });
  const ticks = setInterval(() => {
    for (const watch of watches) watch.tick();
    if (watches.size === 0) readRest();
  }, CHAT_WATCH_TICK_MS);
  const readsWithoutASignal = setInterval(() => {
    if (watches.size > 0) readRest();
  }, READ_FACTS_WITHOUT_A_SIGNAL_MS);
  return {
    watch(send) {
      const watch = openWatch(input, send);
      if (closed) watch.end("closing");
      watches.add(watch);
      void watch.ended.then(() => watches.delete(watch));
      return watch;
    },
    close() {
      closed = true;
      clearInterval(ticks);
      clearInterval(readsWithoutASignal);
      stopListening();
      for (const watch of watches) watch.end("closing");
    },
  };
}
