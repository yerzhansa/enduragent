import { join } from "node:path";
import { performance } from "node:perf_hooks";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { ChatStateSchema, type SpendSummary } from "@enduragent/coach-contract";
import { createConversationStore, type ChatQueueRecord } from "@enduragent/core";
import { createChatStateReader } from "../src/desktop-chat/state.js";
import { createReconfigurableRuntimeBundle } from "../src/runtime-bundle.js";
import {
  changeIdAt,
  desktopChatPorts,
  NO_QUEUE,
  planChange,
  type DesktopChatPortsHarness,
} from "./helpers/desktop-chat-ports.js";
import { liveChat, NO_AI, refuses } from "./helpers/live-chat.js";
import {
  copyOldDesktopHome,
  firstState,
  OLD_DESKTOP_HOMES,
  openOldDesktopHome,
  recordedDays,
} from "./helpers/old-desktop-homes.js";

function queued(...ids: readonly string[]): ChatQueueRecord["items"] {
  return ids.map((id) => ({
    text: `Message ${id}`,
    kind: "ordinary",
    attachmentIds: [],
    queuedMessageId: `queued-${id}`,
    messageId: `message-${id}`,
    submissionId: `submission-${id}`,
  }));
}

const ROUTE = {
  attachmentId: "attachment-1",
  displayName: "route.txt",
  kind: "document",
  extension: "txt",
} as const;

const EXPECTED = {
  waiting: {
    waiting: [
      ["Here are two route ideas.", "route-ideas.txt"],
      ["/status"],
      ["I can also ride on Friday."],
    ],
    stopped: [],
    question: "open",
    draft: "An unsent draft",
    cards: ["missed-workout", "sync-problem", "morning-check", "question", "plan-change"],
  },
  "reply-running": {
    waiting: [["And what about Sunday?"]],
    stopped: ["Can I ride twice on Saturday?"],
    question: null,
    draft: null,
    cards: [],
  },
  "option-saved": {
    waiting: [],
    stopped: [],
    question: null,
    draft: null,
    cards: [],
  },
  "plan-check": {
    waiting: [],
    stopped: [],
    question: null,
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

  const read = () => h.reader().everything();

  it("the state has every part that the coach process owns", async () => {
    const change = planChange(changeIdAt("1998-03-03T09:00:00Z"));
    const seq = await h.turn("turn-1", "1998-03-03T08:00:00Z");
    h.now.plan = { ...h.now.plan, changes: [change] };
    h.now.reply = {
      turnId: "turn-3",
      messages: [{ messageId: "message-b", text: "Message b", attachments: [] }],
      text: "I am",
      activity: "thinking",
      stopError: false,
    };
    h.now.stopReason = "rate_limit";
    h.now.attachments = { "message-a": [ROUTE] };
    h.now.queue = {
      schemaVersion: 3,
      revision: 1,
      items: queued("a", "c"),
      claim: {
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
          submissionId: "submission-c",
          text: "Message c",
          attachments: [],
          answersQuestionId: null,
        },
      ],
      reply: h.now.reply,
      stopped: {
        turnId: "turn-2",
        messages: [{ messageId: "message-a", text: "Message a", attachments: [ROUTE] }],
        text: "",
        reason: "rate_limit",
      },
      sending: { kind: "ready", capReachedUsd: null },
      aiCheck: null,
      question: null,
      workout: null,
      plan: {
        calendarConnected: false,
        changesPaused: null,
        creation: null,
        active: null,
        pending: [change],
        decided: [],
      },
      planPlaces: [{ changeId: change.changeId, afterSeq: seq }],
      composer: h.now.composer,
      waitingCards: [{ seq, card: "plan-change" }],
      unread: [],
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
      ...NO_QUEUE,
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
    let endReply = (): void => undefined;
    const bundle = {
      ...h.ports.bundle(),
      engine: {
        chat: () => new Promise((resolve) => (endReply = () => resolve({ text: "" }))),
        getCoachDecision: async () => "blocked",
      },
    } as never;
    const reconfigurable = createReconfigurableRuntimeBundle(bundle);
    const reply = reconfigurable.engine.chat({ chatId: "desktop", message: "Plan my week." });
    const change = reconfigurable.replace(
      () => undefined,
      () => bundle,
    );
    const ports = { ...h.ports, bundle: reconfigurable.current };
    const state = createChatStateReader(ports, h.replies, h.workouts, (error) => {
      throw error;
    }).everything();
    const blocked = reconfigurable.engine.getCoachDecision({ chatId: "desktop" });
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

it("opens within 2 seconds when the AI provider does not say which files its model takes", async () => {
  const asked: string[] = [];
  vi.stubGlobal("fetch", (url: URL, options?: RequestInit) => {
    asked.push(String(url));
    return new Promise((_resolve, reject) => {
      options?.signal?.addEventListener("abort", () => reject(new Error("The wait is over.")));
    });
  });
  onTestFinished(() => void vi.unstubAllGlobals());
  const old = await openOldDesktopHome("reply-running", {
    llm: { provider: "openrouter", model: "synthetic/model", apiKey: "recorded-key" },
  });
  onTestFinished(old.close);
  const state = await Promise.race([
    firstState(old.chat),
    new Promise((resolve) => setTimeout(resolve, 2_000, "The state did not come.")),
  ]);
  expect(asked).toContainEqual(expect.stringContaining("synthetic/model"));
  expect(state).toMatchObject({ unread: [], composer: { schemaVersion: 1 } });
});

describe("the folders of the old version", () => {
  it("the folder plan-check holds the check of a typed Plan Change, with no Plan Change yet", () => {
    const { home, remove } = copyOldDesktopHome("plan-check");
    onTestFinished(remove);
    const db = new DatabaseSync(join(home.root, "store", "store.db"), { readOnly: true });
    onTestFinished(() => db.close());
    const plan = db
      .prepare("SELECT pending_check_json FROM planning_plan WHERE status='active'")
      .get() as { readonly pending_check_json: string | null };
    const stored = JSON.parse(plan.pending_check_json ?? "null") as { checkJson: string } | null;
    expect(JSON.parse(stored?.checkJson ?? "null")).toMatchObject({
      state: "ready",
      result: { outcome: "understood" },
    });
    expect(db.prepare("SELECT count(*) AS n FROM plan_change").get()).toEqual({ n: 0 });
  });

  it("the message of the folder reply-running is still there after its reply stopped and the app started again", async () => {
    const old = await openOldDesktopHome("reply-running", {
      prepare: ({ root }) => {
        const store = createConversationStore(root, 0, { platform: process.platform });
        store.reconcileChatQueue("desktop");
      },
    });
    onTestFinished(old.close);
    const { waiting, stopped } = await firstState(old.chat);
    expect(stopped?.messages).toEqual([
      { messageId: expect.any(String), text: "Can I ride twice on Saturday?", attachments: [] },
    ]);
    expect(waiting).toMatchObject([{ kind: "message", text: "And what about Sunday?" }]);
  });

  it("the folder option-saved says which option the athlete chose while it waits to go again", async () => {
    const old = await liveChat("option-saved", { reply: refuses });
    onTestFinished(old.close);
    const { stopped } = await old.state();
    await old.act({ kind: "retry", turnId: stopped?.turnId ?? "" });
    const { question, items } = await old.until(
      (state) => state.question?.answer,
      "option-waiting",
    );
    const asked = items.find(({ seq }) => seq === question?.entrySeq)?.entry;
    expect(asked).toMatchObject({
      decision: {
        options: expect.arrayContaining([
          expect.objectContaining({ id: question?.optionId, label: "Saturday" }),
        ]),
      },
    });
  });

  it.each(OLD_DESKTOP_HOMES)("%s opens in the real coach process with every part", async (name) => {
    const days = await recordedDays(name);
    expect(days.every((day) => day.localDay.startsWith("1998-03-0"))).toBe(true);
    expect(days.every((day) => day.occurredAt.startsWith("1998-03-0"))).toBe(true);
    const old = await openOldDesktopHome(name, { llm: NO_AI });
    try {
      const state = await firstState(old.chat);
      expect(ChatStateSchema.parse(state)).toEqual(state);
      expect(state).toMatchObject({ today: "1998-03-03", migration: "ready", reachedStart: true });
      const closedByTheStart = name === "option-saved" ? 1 : 0;
      expect(state.items).toHaveLength(days.length + closedByTheStart);
      expect({
        waiting: state.waiting.map((item) =>
          item.kind === "message"
            ? [item.text, ...item.attachments.map(({ displayName }) => displayName)]
            : item,
        ),
        stopped: state.stopped?.messages.map(({ text }) => text) ?? [],
        question: state.question?.answer ?? null,
        draft: state.composer?.draft?.text ?? null,
        cards: state.waitingCards.map(({ card }) => card),
      }).toEqual(EXPECTED[name]);
    } finally {
      await old.close();
    }
  });
});
