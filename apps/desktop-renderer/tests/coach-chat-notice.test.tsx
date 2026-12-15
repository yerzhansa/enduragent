import type { AiFailedHold, ChatState, StoppedReply } from "@enduragent/coach-contract";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { chatNotice, setupFacts } from "../src/coach-chat/notice";
import { EMPTY_CHAT } from "../src/coach-chat/state";
import { noticeView } from "../src/ui/coach-chat/notice-view";
import { chatState, startChat, turnItem } from "./coach-chat-harness";

const PROBLEM: AiFailedHold = {
  kind: "ai-failed",
  errorKind: "auth",
  provider: "anthropic",
  access: "",
};
const STOPPED: StoppedReply = { turnId: "turn", messages: [], text: "", reason: "stopped" };
const NO_PROBLEM = { keyNotice: null, freeModelInUse: false };
const CAP = { kind: "spend-cap", capUsd: 0.5, opensAt: "2031-05-15T00:00:00.000Z" } as const;
const REFUSED = { kind: "ai-refused", failure: "auth", provider: "anthropic" } as const;
const WAITING: ChatState["waiting"] = [
  { kind: "message", submissionId: "one", text: "Hi", attachments: [], answersQuestionId: null },
];

const open = (values: Partial<ChatState>) =>
  ({ ...EMPTY_CHAT, link: "open", state: chatState(values) }) as const;

describe("the one notice", () => {
  it("the order of notices is fixed, also during Plan creation", () => {
    const creation = { creationId: "creation" } as NonNullable<ChatState["plan"]>["creation"];
    const plan = { creation } as ChatState["plan"];
    for (const values of [{}, { plan }]) {
      const all = { ...open({ ...values, sending: CAP, stopped: STOPPED }), link: "lost" } as const;
      const kinds = [
        chatNotice(all, { keyNotice: PROBLEM, freeModelInUse: true }),
        chatNotice(all, { keyNotice: null, freeModelInUse: true }),
        chatNotice(
          { ...all, state: chatState({ ...values, stopped: STOPPED }) },
          { keyNotice: null, freeModelInUse: true },
        ),
        chatNotice({ ...all, state: chatState(values) }, { keyNotice: null, freeModelInUse: true }),
        chatNotice({ ...all, state: chatState(values) }, NO_PROBLEM),
        chatNotice(open(values), NO_PROBLEM),
      ].map((notice) => notice?.kind ?? null);
      expect(kinds).toEqual(["key", "spend-cap", "stopped", "free-model", "connecting", null]);
    }
  });

  it("an error from one action is not a notice", () => {
    const actions = { send: "failed", "stop:turn": "stop-failed", "remove:one": "failed" } as const;
    expect(chatNotice({ ...open({}), actions }, NO_PROBLEM)).toBeNull();
  });

  it("says if new messages wait at the daily limit", () => {
    expect(chatNotice(open({ sending: CAP }), NO_PROBLEM)).toMatchObject({ waits: true });
    const warns = open({ sending: { kind: "ready", capReachedUsd: 0.5 } });
    expect(chatNotice(warns, NO_PROBLEM)).toMatchObject({ waits: false, capUsd: 0.5 });
  });

  it("turns Retry off with no AI, but a reply that only needs a save can go again", () => {
    const sending = { kind: "no-ai" } as const;
    const retry = (stopped: StoppedReply) => chatNotice(open({ sending, stopped }), NO_PROBLEM);
    expect(retry(STOPPED)).toMatchObject({ canRetry: false });
    expect(retry({ ...STOPPED, reason: "not-saved" })).toMatchObject({ canRetry: true });
  });

  it.each(["app-closed", "detached"] as const)(
    "after %s, says the written part is kept only when the conversation shows it",
    (reason) => {
      const names = { provider: String, activeProvider: null, amount: String };
      const stopped = { ...STOPPED, turnId: "turn-1", reason };
      const textOf = (items: ChatState["items"]) => {
        const notice = chatNotice(open({ items, stopped }), NO_PROBLEM);
        return notice === null ? null : noticeView(notice, names).text.key;
      };
      expect(textOf([turnItem(1, { coachText: "Two rest days give" })])).toBe(
        "coachChat.notice.keptAtStop",
      );
      const nothingSaved = "coachChat.notice.interruptedNothingSaved";
      expect(textOf([])).toBe(nothingSaved);
      expect(textOf([turnItem(2)])).toBe(nothingSaved);
      expect(textOf([turnItem(1, { coachText: "" })])).toBe(nothingSaved);
    },
  );

  it("after Stop, says the written part is kept", () => {
    const names = { provider: String, activeProvider: null, amount: String };
    const items = [turnItem(1, { coachText: "Two rest days give" })];
    const notice = chatNotice(
      open({ items, stopped: { ...STOPPED, turnId: "turn-1" } }),
      NO_PROBLEM,
    );
    expect(notice === null ? null : noticeView(notice, names).text.key).toBe(
      "coachChat.notice.stopped",
    );
  });

  it("says nothing about the connection before the first state, because the conversation says it", () => {
    expect(chatNotice(EMPTY_CHAT, NO_PROBLEM)).toBeNull();
    expect(chatNotice({ ...EMPTY_CHAT, link: "failed" }, NO_PROBLEM)).toBeNull();
    expect(chatNotice({ ...EMPTY_CHAT, link: "wrong-version" }, NO_PROBLEM)).toBeNull();
  });
});

describe("what the setup cards need from Chat", () => {
  it("asks for an AI only when a message waits for it", () => {
    const sending = { kind: "no-ai" } as const;
    expect(setupFacts(open({ sending })).hold).toBeNull();
    expect(setupFacts(open({ sending, waiting: WAITING })).hold).toEqual({ kind: "no-ai" });
  });

  it("gives the same problem again while nothing changed", () => {
    const chat = open({ sending: REFUSED, waiting: WAITING });
    expect(setupFacts(chat).hold).toMatchObject({ errorKind: "auth", provider: "anthropic" });
    expect(setupFacts(chat).hold).toBe(setupFacts({ ...chat, text: "typed" }).hold);
  });

  it("knows an empty conversation", () => {
    expect(setupFacts(EMPTY_CHAT).conversationEmpty).toBe(false);
    expect(setupFacts(open({})).conversationEmpty).toBe(true);
    for (const values of [{ items: [turnItem(1)] }, { waiting: WAITING }, { stopped: STOPPED }]) {
      expect(setupFacts(open(values)).conversationEmpty).toBe(false);
    }
  });
});

describe("recheck-ai", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("goes at the first state and at each focus while the AI refuses", async () => {
    const { chat, coach, show } = startChat();
    await show(chatState({ sending: REFUSED }));
    chat.focused();
    await vi.advanceTimersByTimeAsync(0);
    expect(coach.actions).toEqual([{ kind: "recheck-ai" }, { kind: "recheck-ai" }]);
  });

  it.each([{ kind: "ready", capReachedUsd: null }, { kind: "no-ai" }, CAP] as const)(
    "does not go in another state: $kind",
    async (sending) => {
      const { chat, coach, show } = startChat();
      chat.focused();
      await show(chatState({ sending }));
      chat.focused();
      await vi.advanceTimersByTimeAsync(0);
      expect(coach.actions).toEqual([]);
    },
  );
});
