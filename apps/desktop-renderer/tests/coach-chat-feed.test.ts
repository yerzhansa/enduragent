import { CoachRpcRemoteError } from "@enduragent/coach-client";
import type { ChatChange, ChatState, RunningReply, StoppedReply } from "@enduragent/coach-contract";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createChatFeed, type ChatLink } from "../src/coach-chat/feed";
import { applyChange, withState } from "../src/coach-chat/state";
import { chatState, fakeCoach, turnItem } from "./coach-chat-harness";

function open() {
  const coach = fakeCoach();
  const links: ChatLink[] = [];
  let state: ChatState | null = null;
  const feed = createChatFeed({
    clients: coach.clients,
    read: () => state,
    show: (next) => (state = next),
    link: (next) => links.push(next),
    heard: () => {},
  });
  feed.open();
  return { coach, feed, links, shown: () => state };
}

const settle = (): Promise<unknown> => vi.advanceTimersByTimeAsync(0);
const today = (day: string): ChatChange => ({ kind: "day", today: day });

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("the feed of the Chat window", () => {
  it("shows the state and then each change in order", async () => {
    const { coach, links, shown } = open();
    await settle();
    coach.watches[0]?.send({ kind: "state", epoch: "a", seq: 4, state: chatState() });
    coach.watches[0]?.send({ kind: "change", epoch: "a", seq: 5, change: today("2031-05-15") });
    expect(shown()?.today).toBe("2031-05-15");
    expect(links.at(-1)).toBe("open");
  });

  it.each([
    ["a change after a gap", { kind: "change", epoch: "a", seq: 6, change: today("2031-05-16") }],
    [
      "a change of a new epoch",
      { kind: "change", epoch: "b", seq: 5, change: today("2031-05-16") },
    ],
    ["a tick that counts more changes", { kind: "tick", epoch: "a", seq: 5 }],
    [
      "reply text that does not fit",
      {
        kind: "change",
        epoch: "a",
        seq: 5,
        change: { kind: "reply-text", turnId: "other", from: 3, text: "x" },
      },
    ],
  ] as const)(
    "the window reads the state again after a gap, 40 seconds of silence or a new epoch: %s",
    async (_, event) => {
      const { coach, links, shown } = open();
      await settle();
      const [first] = coach.watches;
      first?.send({ kind: "state", epoch: "a", seq: 4, state: chatState() });
      first?.send(event);
      await settle();
      expect(coach.watches).toHaveLength(2);
      expect(shown()?.today).toBe("2031-05-14");
      expect(links).toEqual(["connecting", "open"]);
      first?.send({ kind: "change", epoch: "a", seq: 5, change: today("2031-06-01") });
      first?.end("replaced");
      await settle();
      expect(shown()?.today).toBe("2031-05-14");
      coach.watches[1]?.send({
        kind: "state",
        epoch: "b",
        seq: 0,
        state: chatState({ today: "2031-05-16" }),
      });
      await vi.advanceTimersByTimeAsync(20_000);
      expect(shown()?.today).toBe("2031-05-16");
      expect(coach.watches, "the watch that was left opens no third one").toHaveLength(2);
    },
  );

  it("the window reads the state again after a gap, 40 seconds of silence or a new epoch", async () => {
    const { coach, links } = open();
    await settle();
    coach.watches[0]?.send({ kind: "state", epoch: "a", seq: 4, state: chatState() });
    await vi.advanceTimersByTimeAsync(39_000);
    coach.watches[0]?.send({ kind: "tick", epoch: "a", seq: 4 });
    await vi.advanceTimersByTimeAsync(39_000);
    expect(coach.watches).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(coach.watches).toHaveLength(2);
    expect(links.at(-1)).toBe("lost");
  });

  it("the window opens a new watch after the connection closes, and keeps what it shows", async () => {
    const { coach, links, shown } = open();
    await settle();
    const state = chatState({ items: [turnItem(1)] });
    coach.watches[0]?.send({ kind: "state", epoch: "a", seq: 0, state });
    coach.offline = true;
    coach.watches[0]?.fail(new Error("closed"));
    await vi.advanceTimersByTimeAsync(9_000);
    expect(shown()?.items).toHaveLength(1);
    expect(links.at(-1)).toBe("lost");
    coach.offline = false;
    coach.connectionOpens();
    await settle();
    expect(coach.watches).toHaveLength(2);
    coach.watches[1]?.send({ kind: "state", epoch: "b", seq: 0, state });
    expect(links.at(-1)).toBe("open");
  });

  it("a window that shows a state ignores `failed` after it opens a new watch", async () => {
    const { coach, links, shown } = open();
    await settle();
    coach.watches[0]?.send({ kind: "state", epoch: "a", seq: 4, state: chatState() });
    coach.watches[0]?.send({ kind: "tick", epoch: "a", seq: 9 });
    await settle();
    coach.watches[1]?.send({ kind: "failed" });
    expect(shown()).not.toBeNull();
    expect(links).not.toContain("failed");
  });

  it("a window with no state says that Chat could not load, and Try again opens a new watch", async () => {
    const { coach, feed, links } = open();
    await settle();
    coach.watches[0]?.send({ kind: "failed" });
    expect(links.at(-1)).toBe("failed");
    feed.open();
    await settle();
    expect(links.at(-1)).toBe("connecting");
    expect(coach.watches).toHaveLength(2);
    coach.watches[1]?.send({ kind: "state", epoch: "a", seq: 0, state: chatState() });
    expect(links.at(-1)).toBe("open");
  });

  it("stays on the error while the coach process tries again by itself", async () => {
    const { coach, links } = open();
    await settle();
    coach.watches[0]?.send({ kind: "failed" });
    await vi.advanceTimersByTimeAsync(120_000);
    expect(links.at(-1)).toBe("failed");
    expect(coach.watches).toHaveLength(1);
  });

  describe("the end of a reply that has no entry", () => {
    const reply: RunningReply = {
      turnId: "turn",
      messages: [{ messageId: "one", text: "Why?", attachments: [] }],
      text: "Two rest days",
      activity: "thinking",
      stopError: false,
    };
    const stopped: StoppedReply = { ...reply, reason: "not-saved" };
    const queue = { waiting: [], sending: chatState().sending, question: null };

    async function replying(values: Partial<ChatState> = {}) {
      const chat = open();
      await settle();
      const state = chatState({ reply, ...values });
      chat.coach.watches[0]?.send({ kind: "state", epoch: "a", seq: 0, state });
      const change = (seq: number, change: ChatChange): void =>
        chat.coach.watches[0]?.send({ kind: "change", epoch: "a", seq, change });
      return { ...chat, change };
    }

    it("does not take the reply out of view before the stopped one is there", async () => {
      const { change, shown } = await replying();
      change(1, { kind: "reply", reply: null });
      expect(shown()?.reply).toEqual(reply);
      change(2, { kind: "queue", ...queue, stopped: { ...stopped, messages: reply.messages } });
      expect(shown()).toMatchObject({ reply: null, stopped: { text: "Two rest days" } });
    });

    it("goes by itself when nothing takes its place", async () => {
      const { change, coach, shown } = await replying();
      change(1, { kind: "reply", reply: null });
      change(2, today("2031-05-15"));
      await vi.advanceTimersByTimeAsync(500);
      expect(shown()).toMatchObject({ reply: null, today: "2031-05-15" });
      expect(coach.watches).toHaveLength(1);
    });

    it("goes at once when the reply is an entry", async () => {
      const entry = { ...turnItem(1).entry, turnId: "turn" };
      const { change, shown } = await replying({ items: [{ ...turnItem(1), entry }] as never });
      change(1, { kind: "reply", reply: null });
      expect(shown()?.reply).toBeNull();
    });

    it("goes at once when its message waits again for the AI", async () => {
      const { change, shown } = await replying();
      const waiting: ChatState["waiting"] = [
        {
          kind: "message",
          submissionId: "one",
          text: "Why?",
          attachments: [],
          answersQuestionId: null,
        },
      ];
      const sending = { kind: "ai-refused", failure: "auth", provider: "openrouter" } as const;
      change(1, { kind: "queue", ...queue, waiting, sending, stopped: null });
      change(2, { kind: "reply", reply: null });
      expect(shown()).toMatchObject({ reply: null, waiting });
    });

    it("gives its place to the next reply", async () => {
      const { change, shown } = await replying();
      change(1, { kind: "reply", reply: null });
      change(2, { kind: "reply", reply: { ...reply, turnId: "next" } });
      await vi.advanceTimersByTimeAsync(500);
      expect(shown()?.reply?.turnId).toBe("next");
    });
  });

  it("the window stops with a clear error when the coach process has the other switch", async () => {
    const { coach, links } = open();
    await settle();
    coach.watches[0]?.fail(new CoachRpcRemoteError(-32601, "Method not found"));
    await settle();
    expect(links.at(-1)).toBe("wrong-version");
    coach.connectionOpens();
    await vi.advanceTimersByTimeAsync(120_000);
    expect(coach.watches).toHaveLength(1);
  });

  it("a closed feed asks for nothing more", async () => {
    const { coach, feed } = open();
    await settle();
    feed.close();
    coach.watches[0]?.end("closing");
    await vi.advanceTimersByTimeAsync(120_000);
    expect(coach.watches).toHaveLength(1);
  });
});

describe("one change of the state", () => {
  it("puts new and changed entries in the order of their numbers", () => {
    const state = chatState({ items: [turnItem(3), turnItem(5)] });
    const next = applyChange(state, {
      kind: "items",
      upsert: [turnItem(5, { coachText: "Changed" }), turnItem(4), turnItem(6)],
    });
    expect(next?.items.map(({ seq }) => seq)).toEqual([3, 4, 5, 6]);
    expect(next?.items[2]?.entry).toMatchObject({ coachText: "Changed" });
  });

  it("adds reply text at its place, also when a part arrives twice", () => {
    const reply: RunningReply = {
      turnId: "turn",
      messages: [],
      text: "Ride ",
      activity: "thinking",
      stopError: false,
    };
    const text = { kind: "reply-text", turnId: "turn", from: 5, text: "easy" } as const;
    const once = applyChange(chatState({ reply }), text);
    expect(once?.reply?.text).toBe("Ride easy");
    expect(once === null ? null : applyChange(once, text)?.reply?.text).toBe("Ride easy");
    expect(applyChange(chatState({ reply }), { ...text, from: 6 })).toBeNull();
  });

  it("keeps the older entries that were loaded, when the new state follows them", () => {
    const before = chatState({
      items: [turnItem(1), turnItem(2), turnItem(3)],
      reachedStart: true,
    });
    const after = chatState({ items: [turnItem(3), turnItem(4)], reachedStart: false });
    const joined = withState(before, after);
    expect(joined.items.map(({ seq }) => seq)).toEqual([1, 2, 3, 4]);
    expect(joined.reachedStart).toBe(true);
    const gap = withState(before, { ...after, items: [turnItem(9)] });
    expect(gap.items.map(({ seq }) => seq)).toEqual([9]);
    expect(gap.reachedStart).toBe(false);
  });

  it("shows only the new state after Delete history", () => {
    const before = chatState({ items: [turnItem(1), turnItem(2)] });
    const after = chatState({ items: [turnItem(2)] });
    expect(applyChange(before, { kind: "erased", state: after })).toBe(after);
  });
});
