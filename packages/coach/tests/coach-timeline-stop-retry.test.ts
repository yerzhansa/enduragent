import { join } from "node:path";
import type { ModelMessage } from "ai";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ModelTransportRequest } from "@enduragent/engine";
import { readTimelinePage } from "../src/coach-timeline/timeline-page.js";
import {
  FIRST_DAY_MS,
  messageText,
  openContinuousCoach,
  StubProvider,
  tempRoot,
  type Clock,
  type ContinuousCoach,
} from "./helpers/continuous-coach.js";

const QUESTION = "Give me a short history of the hour record.";
const PARTIAL = "The hour record began on a velodrome in Paris";
const FULL = "Riders have chased the hour record since 1893, on track and alone.";
const SECOND_STOP = "Riders have chased the hour record since";
const NEXT_QUESTION = "Which attempt was the most famous?";

const cleanups: (() => void | Promise<void>)[] = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

type Reply = { readonly text: string } | { readonly partial: string };

function scriptedChat(provider: StubProvider, replies: Reply[]): ModelTransportRequest[] {
  const chats: ModelTransportRequest[] = [];
  provider.answers.chat = (request) => {
    chats.push(request);
    const reply = replies.shift();
    if (reply === undefined) throw new Error("Coach asked for an unscripted reply");
    if ("text" in reply) return reply.text;
    request.options.onTextDelta?.(reply.partial);
    return new Promise<string>((_resolve, reject) => {
      request.options.signal?.addEventListener("abort", () => reject(new Error("stopped")), {
        once: true,
      });
    });
  };
  return chats;
}

async function open(root: string, provider: StubProvider, clock: Clock) {
  const coach = await openContinuousCoach({
    root,
    storePath: join(root, "store.sqlite"),
    clock,
    provider,
  });
  cleanups.push(() => coach.close());
  return coach;
}

async function stopFirstAnswer(coach: ContinuousCoach, chats: readonly ModelTransportRequest[]) {
  const engine = coach.engine;
  await engine.enqueueChatMessage!({ chatId: "desktop", submissionId: "s1", text: QUESTION });
  let turnId: string | undefined;
  const running = engine.resumeChatQueue!({ chatId: "desktop" }, (event) => {
    if (event.type === "turn-start") turnId = event.turnId;
  });
  await vi.waitFor(() => expect(chats).toHaveLength(1));
  await engine.stopChat!({ chatId: "desktop", turnId: turnId! });
  const stopped = await running;
  const claimId = stopped.snapshot.retryRequired?.claimId;
  if (claimId === undefined) throw new Error("Stopping the answer did not hold the message");
  return claimId;
}

async function stopRetry(coach: ContinuousCoach, claimId: string, chats: readonly unknown[]) {
  const count = chats.length;
  let turnId: string | undefined;
  const retrying = coach.engine.retryQueuedTurn!({ chatId: "desktop", claimId }, (event) => {
    if (event.type === "turn-start") turnId = event.turnId;
  });
  await vi.waitFor(() => expect(chats).toHaveLength(count + 1));
  await coach.engine.stopChat!({ chatId: "desktop", turnId: turnId! });
  const stopped = await retrying;
  return stopped.snapshot.retryRequired?.claimId ?? claimId;
}

async function transcript(coach: ContinuousCoach) {
  const page = await readTimelinePage(coach.repository, { anchor: { kind: "latest" }, limit: 50 });
  if (page.status !== "page") throw new Error("expected a timeline page");
  return page.items.flatMap(({ entry }) =>
    entry.kind === "turn" && entry.delivery !== "retried"
      ? [entry.athleteText, `${entry.delivery ?? "complete"}: ${entry.coachText}`]
      : [],
  );
}

function conversationOf(request: ModelTransportRequest): string[] {
  return ((request.options.messages ?? []) as ModelMessage[])
    .filter((message) => message.role === "user" || message.role === "assistant")
    .map((message) => messageText(message.content));
}

function count(lines: readonly string[], text: string): number {
  return lines.filter((line) => line.includes(text)).length;
}

describe("retrying a stopped coach answer", () => {
  it("replaces the stopped partial on the timeline, after reopening, and in the coach's memory", async () => {
    const root = tempRoot(cleanups);
    const clock: Clock = { ms: FIRST_DAY_MS };
    const provider = new StubProvider();
    const chats = scriptedChat(provider, [
      { partial: PARTIAL },
      { text: FULL },
      { text: "Merckx in 1972." },
    ]);
    const coach = await open(root, provider, clock);

    const claimId = await stopFirstAnswer(coach, chats);
    expect(await transcript(coach)).toEqual([QUESTION, `interrupted: ${PARTIAL}`]);

    const retried = await coach.engine.retryQueuedTurn!({ chatId: "desktop", claimId });
    expect(retried.response?.text).toBe(FULL);

    const retryPrompt = conversationOf(chats[1]!);
    expect(count(retryPrompt, QUESTION)).toBe(1);
    expect(count(retryPrompt, PARTIAL)).toBe(0);

    expect(await transcript(coach)).toEqual([QUESTION, `complete: ${FULL}`]);

    await coach.close();
    cleanups.pop();
    const reopened = await open(root, provider, clock);
    expect(await transcript(reopened)).toEqual([QUESTION, `complete: ${FULL}`]);

    await reopened.engine.enqueueChatMessage!({
      chatId: "desktop",
      submissionId: "s2",
      text: NEXT_QUESTION,
    });
    await reopened.engine.resumeChatQueue!({ chatId: "desktop" });
    const nextPrompt = conversationOf(chats[2]!);
    expect(count(nextPrompt, QUESTION)).toBe(1);
    expect(count(nextPrompt, FULL)).toBe(1);
    expect(count(nextPrompt, PARTIAL)).toBe(0);
  });

  it("keeps the newest partial when the retry is stopped too", async () => {
    const root = tempRoot(cleanups);
    const provider = new StubProvider();
    const chats = scriptedChat(provider, [{ partial: PARTIAL }, { partial: SECOND_STOP }]);
    const coach = await open(root, provider, { ms: FIRST_DAY_MS });

    const claimId = await stopFirstAnswer(coach, chats);
    await stopRetry(coach, claimId, chats);

    expect(await transcript(coach)).toEqual([QUESTION, `interrupted: ${SECOND_STOP}`]);
  });

  it("keeps the first partial when the retry is stopped before any text", async () => {
    const root = tempRoot(cleanups);
    const provider = new StubProvider();
    const chats = scriptedChat(provider, [{ partial: PARTIAL }, { partial: "" }]);
    const coach = await open(root, provider, { ms: FIRST_DAY_MS });

    const claimId = await stopFirstAnswer(coach, chats);
    await stopRetry(coach, claimId, chats);

    expect(await transcript(coach)).toEqual([QUESTION, `interrupted: ${PARTIAL}`]);
  });

  it("keeps a stopped partial when the athlete moves on without retrying", async () => {
    const root = tempRoot(cleanups);
    const provider = new StubProvider();
    const chats = scriptedChat(provider, [{ partial: PARTIAL }, { text: "Merckx in 1972." }]);
    const coach = await open(root, provider, { ms: FIRST_DAY_MS });

    const claimId = await stopFirstAnswer(coach, chats);
    await coach.engine.discardQueuedTurn!({ chatId: "desktop", claimId });
    await coach.engine.enqueueChatMessage!({
      chatId: "desktop",
      submissionId: "s2",
      text: NEXT_QUESTION,
    });
    await coach.engine.resumeChatQueue!({ chatId: "desktop" });

    expect(await transcript(coach)).toEqual([
      QUESTION,
      `interrupted: ${PARTIAL}`,
      NEXT_QUESTION,
      "complete: Merckx in 1972.",
    ]);
    expect(count(conversationOf(chats[1]!), PARTIAL)).toBe(1);
  });
});
