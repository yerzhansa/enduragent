import type { ModelMessage } from "ai";
import { afterEach, describe, expect, it } from "vitest";
import type { ChatState } from "@enduragent/coach-contract";
import type { ModelTransportRequest } from "@enduragent/engine";
import { messageText } from "./helpers/continuous-coach.js";
import { liveChat, type LiveChat } from "./helpers/live-chat.js";

const QUESTION = "Give me a short history of the hour record.";
const PARTIAL = "The hour record began on a velodrome in Paris";
const FULL = "Riders have chased the hour record since 1893, on track and alone.";
const SECOND_STOP = "Riders have chased the hour record since";
const NEXT_QUESTION = "Which attempt was the most famous?";

type Reply = { readonly text: string } | { readonly partial: string };

function scripted(replies: Reply[]) {
  const chats: ModelTransportRequest[] = [];
  const reply = (request: ModelTransportRequest): Promise<string> => {
    if (request.options.caller !== "chat") return Promise.resolve("");
    chats.push(request);
    const next = replies.shift();
    if (next === undefined) throw new Error("Coach asked for an unscripted reply");
    if ("text" in next) return Promise.resolve(next.text);
    request.options.onTextDelta?.(next.partial);
    return new Promise<string>((_resolve, reject) => {
      request.options.signal?.addEventListener("abort", () => reject(new Error("stopped")), {
        once: true,
      });
    });
  };
  return { chats, reply };
}

function conversationOf(request: ModelTransportRequest): string[] {
  return ((request.options.messages ?? []) as ModelMessage[])
    .filter((message) => message.role === "user" || message.role === "assistant")
    .map((message) => messageText(message.content));
}

function count(lines: readonly string[], text: string): number {
  return lines.filter((line) => line.includes(text)).length;
}

const ours = [QUESTION, NEXT_QUESTION];

function transcript({ items }: ChatState): string[] {
  return items.flatMap(({ entry }) =>
    entry.kind === "turn" && entry.delivery !== "retried" && ours.includes(entry.athleteText)
      ? [entry.athleteText, `${entry.delivery ?? "complete"}: ${entry.coachText}`]
      : [],
  );
}

async function stop(live: LiveChat, partial: string): Promise<string> {
  const { reply } = await live.until(({ reply }) => reply?.text, partial);
  const turnId = reply?.turnId ?? "";
  expect(await live.act({ kind: "stop", turnId })).toEqual({ status: "accepted" });
  await live.until(({ stopped }) => stopped?.reason, "stopped");
  return turnId;
}

describe("retrying a stopped coach answer", () => {
  let live: LiveChat;
  afterEach(() => live.close());

  it("replaces the stopped partial on the timeline, after reopening, and in the coach's memory", async () => {
    const { chats, reply } = scripted([
      { partial: PARTIAL },
      { text: FULL },
      { text: "Merckx in 1972." },
    ]);
    live = await liveChat("plan-check", { reply });
    await live.send(QUESTION);
    const turnId = await stop(live, PARTIAL);
    expect(transcript(await live.state())).toEqual([QUESTION, `interrupted: ${PARTIAL}`]);

    expect(await live.act({ kind: "retry", turnId })).toEqual({ status: "accepted" });
    expect(transcript(await live.quiet())).toEqual([QUESTION, `complete: ${FULL}`]);
    const retryPrompt = conversationOf(chats[1]!);
    expect(count(retryPrompt, QUESTION)).toBe(1);
    expect(count(retryPrompt, PARTIAL)).toBe(0);

    await live.restart();
    expect(transcript(await live.state())).toEqual([QUESTION, `complete: ${FULL}`]);
    await live.send(NEXT_QUESTION);
    await live.quiet();
    const nextPrompt = conversationOf(chats[2]!);
    expect(count(nextPrompt, QUESTION)).toBe(1);
    expect(count(nextPrompt, FULL)).toBe(1);
    expect(count(nextPrompt, PARTIAL)).toBe(0);
  });

  it("keeps the newest partial when the retry is stopped too", async () => {
    const { reply } = scripted([{ partial: PARTIAL }, { partial: SECOND_STOP }]);
    live = await liveChat("plan-check", { reply });
    await live.send(QUESTION);
    const turnId = await stop(live, PARTIAL);
    await live.act({ kind: "retry", turnId });
    await stop(live, SECOND_STOP);

    expect(transcript(await live.state())).toEqual([QUESTION, `interrupted: ${SECOND_STOP}`]);
  });

  it("keeps the first partial when the retry is stopped before any text", async () => {
    const { chats, reply } = scripted([{ partial: PARTIAL }, { partial: "" }]);
    live = await liveChat("plan-check", { reply });
    await live.send(QUESTION);
    const turnId = await stop(live, PARTIAL);
    await live.act({ kind: "retry", turnId });
    await expect.poll(() => chats.length).toBe(2);
    await stop(live, "");

    expect(transcript(await live.state())).toEqual([QUESTION, `interrupted: ${PARTIAL}`]);
  });

  it("keeps a stopped partial when the athlete moves on without retrying", async () => {
    const { chats, reply } = scripted([{ partial: PARTIAL }, { text: "Merckx in 1972." }]);
    live = await liveChat("plan-check", { reply });
    await live.send(QUESTION);
    const turnId = await stop(live, PARTIAL);
    expect(await live.act({ kind: "discard", turnId })).toEqual({ status: "accepted" });
    await live.send(NEXT_QUESTION);

    expect(transcript(await live.quiet())).toEqual([
      QUESTION,
      `interrupted: ${PARTIAL}`,
      NEXT_QUESTION,
      "complete: Merckx in 1972.",
    ]);
    expect(count(conversationOf(chats[1]!), PARTIAL)).toBe(1);
  });
});
