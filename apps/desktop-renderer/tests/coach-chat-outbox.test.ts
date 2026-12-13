import type { ChatActResult } from "@enduragent/coach-contract";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CoachRpcRemoteError } from "@enduragent/coach-client";
import { createOutbox, OUTBOX_KEY, type OutboxItem } from "../src/coach-chat/outbox";
import { chatState, memoryStorage } from "./coach-chat-harness";

const ACCEPTED: ChatActResult = { status: "accepted" };
const message = (submissionId: string, text = `Text ${submissionId}`) => ({
  submissionId,
  text,
  attachmentIds: [],
  seenQuestionId: null,
});

function open(storage = memoryStorage()) {
  const asked: string[] = [];
  const refused = vi.fn();
  let shown: readonly OutboxItem[] = [];
  const coach: { answer: (asked: string) => Promise<ChatActResult> | ChatActResult } = {
    answer: () => ACCEPTED,
  };
  const outbox = createOutbox({
    storage,
    act: async (action) => {
      const name = `${action.kind} ${action.submissionId}`;
      asked.push(name);
      return coach.answer(name);
    },
    show: (next) => (shown = next),
    refused,
  });
  return {
    asked,
    coach,
    outbox,
    refused,
    storage,
    kept: (): unknown[] => JSON.parse(storage.getItem(OUTBOX_KEY) ?? "[]"),
    shown: () => shown.filter(({ removed }) => !removed).map(({ submissionId }) => submissionId),
    hidden: () => shown.filter(({ removed }) => removed).map(({ submissionId }) => submissionId),
  };
}

const waitingOf = (...ids: string[]) =>
  chatState({
    waiting: ids.map((submissionId) => ({
      kind: "message",
      submissionId,
      text: "",
      attachments: [],
      answersQuestionId: null,
    })),
  });
const offline = (): never => {
  throw new Error("no connection");
};
const settle = (): Promise<unknown> => vi.advanceTimersByTimeAsync(0);

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("the messages that the coach process has not accepted", () => {
  it("only messages that are not accepted are kept, and each one goes when it is accepted", async () => {
    const { asked, coach, kept, outbox, shown } = open();
    let accept: (result: ChatActResult) => void = () => {};
    coach.answer = () => new Promise((resolve) => (accept = resolve));
    outbox.send(message("one"));
    outbox.send(message("two"));
    await settle();
    expect(asked, "the second one waits for the first").toEqual(["send one"]);
    expect(kept()).toHaveLength(2);
    accept(ACCEPTED);
    await settle();
    expect(asked).toEqual(["send one", "send two"]);
    expect(kept()).toEqual([{ ...message("two"), removed: false }]);
    accept(ACCEPTED);
    await settle();
    expect(kept()).toEqual([]);
    expect(shown(), "they stay in view until the state shows them").toEqual(["one", "two"]);
    outbox.told(waitingOf("one"), false);
    expect(shown()).toEqual(["two"]);
    outbox.told(waitingOf("one", "two"), false);
    expect(shown()).toEqual([]);
  });

  it("an accepted message never goes out of view before the state shows it", async () => {
    const { outbox, shown } = open();
    outbox.send(message("one"));
    await settle();
    outbox.told(chatState(), false);
    expect(shown(), "a change that was read before the message was saved").toEqual(["one"]);
    outbox.told(chatState(), true);
    expect(shown(), "a full state knows every message").toEqual([]);
  });

  it("a message that the state showed before the answer goes when it is accepted", async () => {
    const { coach, outbox, shown } = open();
    let accept: (result: ChatActResult) => void = () => {};
    coach.answer = () => new Promise((resolve) => (accept = resolve));
    outbox.send(message("one"));
    await settle();
    outbox.told(waitingOf("one"), false);
    outbox.told(chatState(), false);
    expect(shown()).toEqual(["one"]);
    accept(ACCEPTED);
    await settle();
    expect(shown()).toEqual([]);
  });

  it("a request that the coach process cannot read does not hold the next message", async () => {
    const { asked, coach, outbox, refused } = open();
    coach.answer = (name) => {
      if (name === "send one") throw new CoachRpcRemoteError(-32602, "Invalid params");
      return ACCEPTED;
    };
    outbox.send(message("one"));
    outbox.send(message("two"));
    await settle();
    expect(asked).toEqual(["send one", "send two"]);
    expect(refused).toHaveBeenCalledWith(expect.objectContaining(message("one")), "failed");
  });

  it("sends the same message again after the answer is lost", async () => {
    const { asked, coach, kept, outbox } = open();
    coach.answer = offline;
    outbox.send(message("one"));
    await settle();
    expect(kept()).toHaveLength(1);
    coach.answer = () => ACCEPTED;
    outbox.connected();
    await settle();
    expect(asked).toEqual(["send one", "send one"]);
    expect(kept()).toEqual([]);
  });

  it("tries again by itself when the connection stays open", async () => {
    const { asked, coach, outbox } = open();
    coach.answer = offline;
    outbox.send(message("one"));
    await vi.advanceTimersByTimeAsync(1_600);
    expect(asked.length).toBeGreaterThan(2);
  });

  it("sends what is left after a restart of the window", async () => {
    const before = open();
    before.coach.answer = offline;
    before.outbox.send(message("one"));
    before.outbox.send(message("two"));
    before.outbox.close();
    const after = open(before.storage);
    expect(after.shown()).toEqual(["one", "two"]);
    after.outbox.connected();
    await settle();
    expect(after.asked).toEqual(["send one", "send two"]);
  });

  it("starts empty when the stored list cannot be read", () => {
    for (const stored of ["{", "null", '[{"submissionId":4}]', "7"]) {
      expect(open(memoryStorage({ [OUTBOX_KEY]: stored })).shown()).toEqual([]);
    }
  });

  it("says that a message cannot be kept when the storage is full", () => {
    const storage = memoryStorage();
    storage.setItem = () => {
      throw new DOMException("full", "QuotaExceededError");
    };
    const { asked, outbox, shown } = open(storage);
    expect(outbox.send(message("one"))).toBe(false);
    expect(shown()).toEqual([]);
    expect(asked).toEqual([]);
  });

  it("gives back a message that the coach process refuses, and sends the next one", async () => {
    const { asked, coach, kept, outbox, refused } = open();
    coach.answer = (name) =>
      name === "send one" ? { status: "refused", reason: "failed" } : ACCEPTED;
    outbox.send(message("one"));
    outbox.send(message("two"));
    await settle();
    expect(refused).toHaveBeenCalledWith(expect.objectContaining(message("one")), "failed");
    expect(asked).toEqual(["send one", "send two"]);
    expect(kept()).toEqual([]);
  });
});

describe("Remove", () => {
  it("Remove hides a message that may be accepted, and the remove goes after the connection returns, also after a restart", async () => {
    const before = open();
    before.coach.answer = offline;
    before.outbox.send(message("one"));
    await settle();
    before.outbox.remove("one");
    expect(before.shown()).toEqual([]);
    before.outbox.close();

    const after = open(before.storage);
    expect(after.hidden()).toEqual(["one"]);
    after.outbox.connected();
    await settle();
    expect(after.asked).toEqual(["remove one"]);
    expect(after.kept()).toEqual([]);
  });

  it("takes out a message that the coach process already has", async () => {
    const { asked, hidden, outbox } = open();
    outbox.remove("waiting");
    expect(hidden()).toEqual(["waiting"]);
    await settle();
    expect(asked).toEqual(["remove waiting"]);
    outbox.told(waitingOf("waiting"), false);
    expect(hidden(), "a change that was read before the remove").toEqual(["waiting"]);
    outbox.told(chatState(), false);
    expect(hidden()).toEqual([]);
  });

  it("wins over a send that is on its way", async () => {
    const { asked, coach, outbox, shown } = open();
    let accept: (result: ChatActResult) => void = () => {};
    coach.answer = () => new Promise((resolve) => (accept = resolve));
    outbox.send(message("one"));
    await settle();
    outbox.remove("one");
    expect(shown()).toEqual([]);
    accept(ACCEPTED);
    await settle();
    expect(asked).toEqual(["send one", "remove one"]);
  });

  it("a message whose reply already started shows again", async () => {
    const { coach, hidden, kept, outbox, refused } = open();
    coach.answer = () => ({ status: "refused", reason: "gone" });
    outbox.remove("one");
    await settle();
    expect(hidden()).toEqual([]);
    expect(kept()).toEqual([]);
    expect(refused).not.toHaveBeenCalled();
  });

  it("says when the message could not be removed", async () => {
    const { coach, hidden, outbox, refused } = open();
    coach.answer = () => ({ status: "refused", reason: "failed" });
    outbox.remove("one");
    await settle();
    expect(hidden()).toEqual([]);
    expect(refused).toHaveBeenCalledWith(
      expect.objectContaining({ submissionId: "one", removed: true }),
      "failed",
    );
  });
});
