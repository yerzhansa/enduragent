import { performance } from "node:perf_hooks";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  ChatStateSchema,
  type ChatQueueSnapshot,
  type SpendSummary,
} from "@enduragent/coach-contract";
import { createChatStateReader } from "../src/desktop-chat/state.js";
import { createReconfigurableRuntimeBundle } from "../src/runtime-bundle.js";
import {
  changeIdAt,
  desktopChatPorts,
  planChange,
  type DesktopChatPortsHarness,
} from "./helpers/desktop-chat-ports.js";
import {
  firstState,
  OLD_DESKTOP_HOMES,
  openOldDesktopHome,
  recordedDays,
} from "./helpers/old-desktop-homes.js";

function queued(...ids: readonly string[]): ChatQueueSnapshot["items"] {
  return ids.map((id, position) => ({
    text: "One more",
    kind: "ordinary",
    attachmentIds: [],
    restored: false,
    queuedMessageId: `queued-${id}`,
    messageId: `message-${id}`,
    submissionId: `submission-${id}`,
    position,
  }));
}

const EXPECTED = {
  waiting: {
    waiting: [
      ["Here are two route ideas.", "route-ideas.txt"],
      ["/status"],
      ["I can also ride on Friday."],
    ],
    stopped: 0,
    question: "open",
    draft: "An unsent draft",
    cards: ["missed-workout", "sync-problem", "morning-check", "question", "plan-change"],
  },
  "reply-running": {
    waiting: [["Can I ride twice on Saturday?"], ["And what about Sunday?"]],
    stopped: 0,
    question: null,
    draft: null,
    cards: [],
  },
  "option-saved": {
    waiting: [],
    stopped: 0,
    question: "option-waiting",
    draft: null,
    cards: [],
  },
};

describe("the state of the desktop Chat", () => {
  let h: DesktopChatPortsHarness;

  beforeEach(async () => {
    h = await desktopChatPorts();
  });
  afterEach(() => h.close());

  const read = () => createChatStateReader(h.ports, h.replies, h.workouts).everything();

  it("the state has every part that the coach process owns", async () => {
    const change = planChange(changeIdAt("1998-03-03T09:00:00Z"));
    const seq = await h.turn("turn-1", "1998-03-03T08:00:00Z");
    h.now.plan = { ...h.now.plan, changes: [change] };
    h.now.reply = {
      turnId: "turn-3",
      messageIds: ["message-b"],
      text: "I am",
      activity: "thinking",
      stopError: false,
    };
    h.now.stopReason = "rate_limit";
    h.now.queue = {
      schemaVersion: 1,
      revision: 1,
      items: queued("a", "b", "c"),
      retryRequired: {
        claimId: "claim-1",
        queuedMessageIds: ["queued-a"],
        turnId: "turn-2",
        status: "retry-required",
      },
    };
    const state = await read();
    expect(ChatStateSchema.parse(state)).toEqual(state);
    expect(state).toEqual({
      today: "1998-03-03",
      items: [expect.objectContaining({ seq, localDay: "1998-03-03" })],
      reachedStart: true,
      migration: "ready",
      waiting: [
        {
          kind: "message",
          queuedMessageId: "queued-c",
          submissionId: "submission-c",
          text: "One more",
          attachments: [],
          answersQuestionId: null,
        },
      ],
      reply: h.now.reply,
      stopped: { turnId: "turn-2", messageIds: ["message-a"], reason: "rate_limit" },
      sending: { kind: "ready", capReachedUsd: null },
      question: null,
      workout: null,
      plan: h.now.plan,
      planPlaces: [{ changeId: change.changeId, afterSeq: seq }],
      composer: h.now.composer,
      waitingCards: [{ seq, card: "plan-change" }],
    });
  });

  it("says why a message cannot go", async () => {
    const sending = async () => (await read()).sending;
    const reached = { ...h.now.spend, capStatus: "reached" } as SpendSummary;
    h.now.spend = reached;
    expect(await sending()).toEqual({ kind: "ready", capReachedUsd: 2 });
    h.now.spend = { ...reached, capMode: "enforce", timezone: "Europe/Berlin" };
    expect(await sending()).toEqual({
      kind: "spend-cap",
      capUsd: 2,
      opensAt: "1998-03-03T23:00:00.000Z",
    });
    h.now.queue = {
      schemaVersion: 1,
      revision: 1,
      items: queued("a"),
      hold: {
        kind: "ai-failed",
        errorKind: "billing",
        provider: "openrouter",
        access: "access-1",
      },
    };
    expect(await sending()).toEqual({
      kind: "ai-refused",
      failure: "billing",
      provider: "openrouter",
    });
    h.now.ai = { provider: "anthropic", access: "access-2" };
    expect(await sending()).toMatchObject({ kind: "spend-cap" });
    h.now.ai = null;
    expect(await sending()).toEqual({ kind: "no-ai" });
  });

  it("opens while a config change waits for the running reply", async () => {
    const bundle = h.ports.bundle();
    const reconfigurable = createReconfigurableRuntimeBundle(bundle);
    let endReply = (): void => undefined;
    const reply = reconfigurable.withChatStore(
      () => new Promise<void>((resolve) => (endReply = resolve)),
    );
    const change = reconfigurable.replace(
      () => undefined,
      () => bundle,
    );
    const ports = { ...h.ports, bundle: reconfigurable.current };
    const state = createChatStateReader(ports, h.replies, h.workouts).everything();
    const blocked = reconfigurable.withChatStore(async () => "blocked");
    expect(await Promise.race([state.then(({ today }) => today), blocked])).toBe("1998-03-03");
    endReply();
    await Promise.all([reply, change, blocked]);
  });

  it("the first page of 10,000 messages is read within the limit", async () => {
    const startMs = Date.parse("1998-01-01T00:00:00Z");
    await h.ports.timeline.insertEntries(
      Array.from({ length: 10_000 }, (_, n) => {
        const occurredAtMs = startMs + n * 60_000;
        const completedAt = new Date(occurredAtMs).toISOString();
        return {
          id: `turn-${n}`,
          kind: "turn",
          occurredAtMs,
          localDay: completedAt.slice(0, 10),
          displayJson: JSON.stringify({
            version: 1,
            kind: "turn-completed",
            chatId: "desktop",
            turnId: `turn-${n}`,
            completedAt,
            athleteText: `Ride ${n} ${"felt good. ".repeat(20)}`,
            coachText: `Answer ${n} ${"Ride easy tomorrow. ".repeat(40)}`,
          }),
          modelJson: null,
          modelTokens: 0,
          source: "live",
        } as const;
      }),
    );
    h.now.plan = {
      ...h.now.plan,
      changes: Array.from({ length: 30 }, (_, n) => {
        const day = String(1 + (n % 28)).padStart(2, "0");
        return planChange(
          changeIdAt(`1998-01-${day}T06:00:00Z`, "0123456789ABCDEFGHJKMNPQRSTVWX"[n]),
        );
      }),
    };
    const startedAt = performance.now();
    const state = await read();
    const elapsedMs = performance.now() - startedAt;
    expect(state.items).toHaveLength(50);
    expect(state.items.at(-1)?.entry).toMatchObject({ turnId: "turn-9999" });
    expect(state.reachedStart).toBe(false);
    expect(elapsedMs).toBeLessThan(1_000);
  });
});

describe("the folders of the old version", () => {
  it.each(OLD_DESKTOP_HOMES)("%s opens in the real coach process with every part", async (name) => {
    const days = await recordedDays(name);
    expect(days.every((day) => day.localDay.startsWith("1998-03-0"))).toBe(true);
    expect(days.every((day) => day.occurredAt.startsWith("1998-03-0"))).toBe(true);
    const old = await openOldDesktopHome(name);
    try {
      const state = await firstState(old.chat);
      expect(ChatStateSchema.parse(state)).toEqual(state);
      expect(state).toMatchObject({ today: "1998-03-03", migration: "ready", reachedStart: true });
      expect(state.items).toHaveLength(days.length);
      expect({
        waiting: state.waiting.map((item) =>
          item.kind === "message"
            ? [item.text, ...item.attachments.map(({ displayName }) => displayName)]
            : item,
        ),
        stopped: state.stopped?.messageIds.length ?? 0,
        question: state.question?.answer ?? null,
        draft: state.composer.draft?.text ?? null,
        cards: state.waitingCards.map(({ card }) => card),
      }).toEqual(EXPECTED[name]);
    } finally {
      await old.close();
    }
  });
});
