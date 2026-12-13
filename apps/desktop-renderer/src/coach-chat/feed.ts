import { CoachRpcRemoteError } from "@enduragent/coach-client";
import type { ChatChange, ChatState, ChatWatchEvent } from "@enduragent/coach-contract";
import type { DesktopCoachClientProvider } from "../coach-client";
import { applyChange, endsWithoutEntry, withState } from "./state";

const SILENCE_MS = 40_000;
const ENDED_REPLY_MS = 300;
const UNKNOWN_METHOD = -32_601;
const REPLACES_REPLY: ReadonlySet<ChatChange["kind"]> = new Set(["reply", "queue", "erased"]);

export type ChatLink = "connecting" | "open" | "lost" | "failed" | "wrong-version";

export interface ChatFeed {
  open(): void;
  close(): void;
}

export function waitBeforeTry(failures: number): number {
  return Math.min(500 * 2 ** failures, 15_000);
}

export function createChatFeed(input: {
  readonly clients: DesktopCoachClientProvider;
  readonly read: () => ChatState | null;
  readonly show: (state: ChatState) => void;
  readonly link: (link: ChatLink) => void;
  readonly heard: (event: ChatWatchEvent) => void;
}): ChatFeed {
  let watch = 0;
  let place: { readonly epoch: string; readonly seq: number } | null = null;
  let failures = 0;
  let silence: ReturnType<typeof setTimeout> | undefined;
  let again: ReturnType<typeof setTimeout> | undefined;
  let endedReply: ReturnType<typeof setTimeout> | undefined;

  const notShown = (): void => input.link(input.read() === null ? "connecting" : "lost");

  const keepEndedReply = (): void => {
    clearTimeout(endedReply);
    endedReply = setTimeout(() => {
      endedReply = undefined;
      const state = input.read();
      if (state !== null) input.show({ ...state, reply: null });
    }, ENDED_REPLY_MS);
  };

  const endReply = (state: ChatState): ChatState => {
    if (endedReply === undefined) return state;
    clearTimeout(endedReply);
    endedReply = undefined;
    return { ...state, reply: null };
  };

  const leave = (): void => {
    watch += 1;
    place = null;
    clearTimeout(endedReply);
    endedReply = undefined;
    clearTimeout(silence);
    clearTimeout(again);
    again = undefined;
  };

  const listenForSilence = (): void => {
    clearTimeout(silence);
    silence = setTimeout(() => {
      notShown();
      void follow();
    }, SILENCE_MS);
  };

  const ended = (): void => {
    leave();
    notShown();
    again = setTimeout(() => void follow(), waitBeforeTry(failures));
    failures += 1;
  };

  const showNext = (event: Extract<ChatWatchEvent, { kind: "state" | "change" }>): boolean => {
    const before = input.read();
    if (event.kind === "change" && before !== null && endsWithoutEntry(before, event.change)) {
      place = { epoch: event.epoch, seq: event.seq };
      keepEndedReply();
      return true;
    }
    const replaced = event.kind === "state" || REPLACES_REPLY.has(event.change.kind);
    const base = replaced && before !== null ? endReply(before) : before;
    const next =
      event.kind === "state"
        ? withState(base, event.state)
        : base && applyChange(base, event.change);
    if (next === null) return false;
    place = { epoch: event.epoch, seq: event.seq };
    input.show(next);
    return true;
  };

  const follows = (event: Exclude<ChatWatchEvent, { kind: "failed" }>): boolean => {
    if (event.kind === "state") return showNext(event);
    if (place === null) return true;
    if (event.epoch !== place.epoch) return false;
    if (event.kind === "tick") return event.seq === place.seq;
    return event.seq === place.seq + 1 && showNext(event);
  };

  const receive = (event: ChatWatchEvent): void => {
    listenForSilence();
    if (event.kind === "failed") {
      if (input.read() === null) {
        clearTimeout(silence);
        input.link("failed");
      }
      return;
    }
    if (!follows(event)) {
      void follow();
      return;
    }
    if (event.kind === "state") {
      failures = 0;
      input.link("open");
    }
    input.heard(event);
  };

  const follow = async (): Promise<void> => {
    leave();
    const mine = watch;
    listenForSilence();
    try {
      const client = await input.clients.getClient();
      if (mine !== watch) return;
      await client.call(
        "chat.watch",
        { chatId: "desktop" },
        { onEvent: (event) => (mine === watch ? receive(event) : undefined) },
      );
      if (mine === watch) ended();
    } catch (error) {
      if (mine !== watch) return;
      if (error instanceof CoachRpcRemoteError && error.code === UNKNOWN_METHOD) {
        leave();
        input.link("wrong-version");
      } else ended();
    }
  };

  const stopListening = input.clients.onConnectionOpen(() => {
    if (again !== undefined) void follow();
  });

  return {
    open() {
      failures = 0;
      notShown();
      void follow();
    },
    close() {
      leave();
      stopListening();
    },
  };
}
