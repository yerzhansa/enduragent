// C-1: a message is never both waiting and in the history, and never lost, also when the coach
// process stops after any step. The reply is saved in SQLite first; the queue file learns it
// later (`reconcileChatQueue` at the first `settled()`). Each run drives the REAL sender, actions
// and startup (`createDesktopChat`) over the REAL SQLite history and the REAL queue file, then
// stops the process at a random step and opens both stores again from disk.
// The engine is a stand-in for `chat-queue-runner.ts` `runClaimed` + `snapshot` (not exported):
// claimed → markChatQueueSent → the turn record → getCompletedChatQueueClaim → turnStored →
// reconcileChatQueue. Not checked: questions and options, attachments, AI holds, a failed save.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { ChatAction, ChatQueueSnapshot, TurnEvent } from "@enduragent/coach-contract";
import { claimedItems, type createConversationStore } from "@enduragent/core";
import { createChatSender } from "../src/desktop-chat/sender.js";
import { createChatStateReader } from "../src/desktop-chat/state.js";
import { createDesktopChat } from "../src/desktop-chat/wire.js";
import type { WorkoutCard } from "../src/desktop-chat/workout-card.js";
import { desktopChatPorts } from "./helpers/desktop-chat-ports.js";

const RUNS = Number(process.env.FV_RUNS ?? 60);
const CHAT = "desktop";
const SIDS = ["s1", "s2", "s3"] as const;

type Step =
  | { readonly kind: "send" | "remove"; readonly sid: string }
  | { readonly kind: "advance"; readonly outcome: "turn-completed" | "turn-interrupted" }
  | { readonly kind: "retry" | "discard" | "crash" };

const step: fc.Arbitrary<Step> = fc.oneof(
  { weight: 4, arbitrary: fc.constantFrom(...SIDS).map((sid) => ({ kind: "send", sid }) as const) },
  {
    weight: 1,
    arbitrary: fc.constantFrom(...SIDS).map((sid) => ({ kind: "remove", sid }) as const),
  },
  {
    weight: 6,
    arbitrary: fc
      .constantFrom(
        "turn-completed" as const,
        "turn-completed" as const,
        "turn-interrupted" as const,
      )
      .map((outcome) => ({ kind: "advance", outcome }) as const),
  },
  { weight: 1, arbitrary: fc.constant({ kind: "retry" } as const) },
  { weight: 1, arbitrary: fc.constant({ kind: "discard" } as const) },
  { weight: 2, arbitrary: fc.constant({ kind: "crash" } as const) },
);

// What the test knows, kept across a crash. Never read by the app.
interface Oracle {
  readonly accepted: Set<string>;
  readonly gone: Set<string>;
  readonly answeredBy: Map<string, string>;
  readonly broken: string[];
}

const settle = async () => {
  for (let round = 0; round < 20; round += 1) await new Promise((r) => setTimeout(r, 0));
};

async function openApp(path: string, dataDir: string, oracle: Oracle) {
  const h = await desktopChatPorts(path, dataDir);
  const queue = h.ports.bundle().chatStore as unknown as ReturnType<typeof createConversationStore>;
  const workouts = {
    turnEnded: async () => undefined,
    view: async () => null,
  } as unknown as WorkoutCard;
  const sender = createChatSender(() => h.ports, workouts);
  const failures: unknown[] = [];
  const terminal = () => h.ports.conversation.terminalTurnIdSet();
  let gate: { readonly at: "reply" | "finish"; readonly go: (step: Step) => void } | null = null;
  const wait = (at: "reply" | "finish") =>
    new Promise<Step>((go) => {
      gate = { at, go };
    });
  // chat-queue-runner.ts `snapshot`
  const snapshot = async (): Promise<ChatQueueSnapshot> => {
    const done = queue.getCompletedChatQueueClaim(CHAT);
    if (done !== null) await sender.enginePort.turnStored(done.turnId);
    return queue.reconcileChatQueue(CHAT);
  };
  const engine = h.ports.bundle().engine as unknown as Record<string, unknown>;
  engine.getChatQueue = snapshot;
  // chat-queue-runner.ts `runClaimed`, with the agent's turn record in between
  engine.resumeChatQueue = async (_request: unknown, onEvent: (event: TurnEvent) => void) => {
    const turn = sender.enginePort.claimed();
    if (turn === null) return { snapshot: await snapshot() };
    const ids = turn.messages.map(({ messageId }) => messageId);
    for (const id of ids) {
      const by = oracle.answeredBy.get(id);
      if (by !== undefined) oracle.broken.push(`${id} was answered by ${by} and is sent again`);
    }
    const reply = await wait("reply");
    if (reply.kind !== "advance") throw new Error("unreachable");
    if (reply.outcome === "turn-completed") queue.markChatQueueSent(CHAT, turn.claimId);
    await h.ports.conversation.appendTurnRecord(reply.outcome, {
      chatId: CHAT,
      turnId: turn.turnId,
      completedAt: new Date(h.now.ms).toISOString(),
      athleteText: turn.messages.map(({ text }) => text).join("\n\n"),
      coachText: "Ride easy.",
    });
    if (reply.outcome === "turn-completed") {
      for (const id of ids) oracle.answeredBy.set(id, turn.turnId);
    } else {
      onEvent({ type: "interrupted", turnId: turn.turnId } as TurnEvent);
    }
    await wait("finish");
    return { snapshot: await snapshot() };
  };
  const chat = createDesktopChat(h.ports, (error) => failures.push(error), workouts, sender);
  const reader = createChatStateReader(h.ports, sender, workouts, (e) => failures.push(e));
  let acts = 0;
  const act = (action: ChatAction) =>
    chat.act({ chatId: CHAT, actionId: `${action.kind}-${(acts += 1)}`, action });
  return {
    queue,
    failures,
    terminal,
    act,
    state: () => reader.everything(),
    gate: () => gate,
    open(step: Step) {
      const opened = gate;
      gate = null;
      opened?.go(step);
    },
    async crash() {
      chat.close();
      await settle();
      await h.close();
    },
  };
}

type App = Awaited<ReturnType<typeof openApp>>;

async function check(app: App, oracle: Oracle, afterStart: boolean) {
  const record = app.queue.readChatQueue(CHAT);
  const queued = new Set(record.items.map(({ messageId }) => messageId));
  const saved = app.terminal();
  const state = await app.state();
  const shown = [
    ...state.waiting.flatMap((item) => (item.kind === "message" ? [item.submissionId] : [])),
    ...(state.stopped?.messages.map(({ messageId }) => messageId) ?? []),
  ];
  for (const id of shown) {
    const by = oracle.answeredBy.get(id);
    if (by !== undefined && saved.has(by)) oracle.broken.push(`${id} is shown waiting and saved`);
  }
  if (afterStart && record.claim !== undefined && saved.has(record.claim.turnId)) {
    oracle.broken.push(`after the start the saved turn ${record.claim.turnId} is still claimed`);
  }
  for (const id of oracle.accepted) {
    const by = oracle.answeredBy.get(id);
    const inHistory = by !== undefined && saved.has(by);
    if (!queued.has(id) && !inHistory && !oracle.gone.has(id)) oracle.broken.push(`${id} is lost`);
    if (queued.has(id) && inHistory && record.claim?.turnId !== by) {
      oracle.broken.push(`${id} waits again after its reply was saved`);
    }
  }
}

async function run(steps: readonly Step[]): Promise<Oracle> {
  const dataDir = mkdtempSync(join(tmpdir(), "fv-chat-crash-"));
  const path = join(dataDir, "store.db");
  const oracle: Oracle = {
    accepted: new Set(),
    gone: new Set(),
    answeredBy: new Map(),
    broken: [],
  };
  let app = await openApp(path, dataDir, oracle);
  try {
    await settle();
    await check(app, oracle, true);
    const stoppedTurn = async () => (await app.state()).stopped?.turnId;
    const take = async (current: Step) => {
      if (current.kind === "send") {
        const sent = await app.act({
          kind: "send",
          submissionId: current.sid,
          text: current.sid,
          attachmentIds: [],
          seenQuestionId: null,
        });
        if (sent.status === "accepted") oracle.accepted.add(current.sid);
      } else if (current.kind === "remove") {
        const removed = await app.act({ kind: "remove", submissionId: current.sid });
        if (removed.status === "accepted") oracle.gone.add(current.sid);
      } else if (current.kind === "advance") {
        app.open(current);
      } else if (current.kind === "crash") {
        await app.crash();
        app = await openApp(path, dataDir, oracle);
      } else {
        const turnId = await stoppedTurn();
        if (turnId === undefined) return;
        const record = app.queue.readChatQueue(CHAT);
        const result = await app.act({ kind: current.kind, turnId });
        if (current.kind === "discard" && result.status === "accepted") {
          for (const { messageId } of claimedItems(record)) oracle.gone.add(messageId);
        }
      }
      await settle();
      await check(app, oracle, current.kind === "crash");
    };
    for (const current of steps) await take(current);
    // Let everything that waits get its reply.
    for (let round = 0; round < 30; round += 1) {
      if (app.gate() !== null) await take({ kind: "advance", outcome: "turn-completed" });
      else if ((await stoppedTurn()) !== undefined) await take({ kind: "retry" });
      else break;
    }
    const left = app.queue.readChatQueue(CHAT).items.map(({ messageId }) => messageId);
    for (const id of oracle.accepted) {
      if (!oracle.gone.has(id) && !app.terminal().has(oracle.answeredBy.get(id) ?? "")) {
        oracle.broken.push(`${id} never got its reply (left: ${left.join(",")})`);
      }
    }
    expect(app.failures).toEqual([]);
    return oracle;
  } finally {
    await app.crash();
    rmSync(dataDir, { recursive: true, force: true });
  }
}

describe("fv C-1: a crash never shows a message twice or loses it", () => {
  it("stops after any step, opens both stores again, and checks every message", async () => {
    await fc.assert(
      fc.asyncProperty(fc.array(step, { minLength: 1, maxLength: 14 }), async (steps) => {
        const { broken } = await run([{ kind: "send", sid: "s1" }, ...steps]);
        expect(broken).toEqual([]);
      }),
      { numRuns: RUNS },
    );
  }, 600_000);
});
