import { readFileSync, writeFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ChatState } from "@enduragent/coach-contract";
import type { ChatQueueRecord } from "@enduragent/core";
import { chatQueuePath } from "../src/coach-timeline/legacy-files.js";
import type { WorkoutCard } from "../src/desktop-chat/workout-card.js";
import {
  AI,
  fails,
  gate,
  hangs,
  liveChat,
  NO_AI,
  refuses,
  steady,
  type LiveChat,
} from "./helpers/live-chat.js";
import { addFile } from "./helpers/record-old-desktop-home.js";

const ACCEPTED = { status: "accepted" };
const GONE = { status: "refused", reason: "gone" };
const textsOf = ({ waiting }: ChatState) =>
  waiting.map((item) => (item.kind === "message" ? item.text : item.kind));

const card = vi.hoisted(
  () =>
    ({
      turnEnded: async () => undefined,
      press: async () => ({ status: "refused", reason: "failed" }),
    }) as Pick<WorkoutCard, "turnEnded" | "press">,
);

vi.mock("../src/desktop-chat/workout-card.js", async (original) => {
  const real = await original<typeof import("../src/desktop-chat/workout-card.js")>();
  return {
    createWorkoutCard: (...given: Parameters<typeof real.createWorkoutCard>): WorkoutCard => ({
      ...real.createWorkoutCard(...given),
      turnEnded: (...ended) => card.turnEnded(...ended),
      press: (request) => card.press(request),
    }),
  };
});

describe("the actions of the window, in the real coach process", () => {
  let live: LiveChat;
  afterEach(async () => {
    await live.close();
    card.turnEnded = async () => undefined;
  });

  const remove = (submissionId: string) => live.act({ kind: "remove", submissionId });

  it("remove takes a message out of the queue before it goes", async () => {
    const first = gate();
    live = await liveChat("plan-check", { reply: () => first.opened.then(steady) });
    await live.send("One");
    await live.asked(["One"]);
    const two = await live.send("Two");
    await live.send("Three");
    expect(await remove(two)).toEqual(ACCEPTED);
    expect(await remove(two)).toEqual(ACCEPTED);
    expect(textsOf(await live.state())).toEqual(["Three"]);
    first.open();
    await live.asked(["One", "Three"]);
    await live.quiet();
  });

  describe("one Remove takes out one message of a turn that the AI refused", () => {
    const cases = [
      { sent: ["One", "Two"], removed: ["One"], left: ["Two"] },
      { sent: ["One", "Two"], removed: ["Two"], left: ["One"] },
      { sent: ["One", "Two"], removed: ["One", "Two"], left: [] },
      { sent: ["One", "Two", "Three"], removed: ["One"], left: ["Two", "Three"] },
      { sent: ["One", "Two", "Three"], removed: ["Two"], left: ["One", "Three"] },
      { sent: ["One", "Two", "Three"], removed: ["Three"], left: ["One", "Two"] },
      { sent: ["One", "Two", "Three"], removed: ["Two", "One", "Three"], left: [] },
    ].flatMap((given) => [
      { ...given, restarts: false },
      { ...given, restarts: true },
    ]);

    it.each(cases)(
      "of $sent without $removed, $left goes once and keeps the turn id (restart: $restarts)",
      async ({ sent, removed, left, restarts }) => {
        live = await liveChat("plan-check", { llm: NO_AI, reply: refuses });
        const heard: [string, string][] = [];
        card.turnEnded = async (...ended) => void heard.push(ended);
        const ids = new Map<string, string>();
        for (const text of sent) ids.set(text, await live.send(text));
        await live.useKey("first-key");
        await live.until(({ sending }) => sending.kind, "ai-refused");
        await live.send("Later");
        const file = JSON.parse(readFileSync(chatQueuePath(live.home.root), "utf8"));
        const { turnId } = (file as ChatQueueRecord).claim ?? { turnId: "" };
        for (const text of removed) {
          await remove(ids.get(text) ?? "");
          if (restarts) await live.restart({ ...AI, apiKey: "first-key" });
          await live.until(({ sending }) => sending.kind, "ai-refused");
          expect(await remove(ids.get(text) ?? "")).toEqual(ACCEPTED);
        }
        expect(textsOf(await live.state())).toEqual([...left, "Later"]);
        expect(heard).toEqual(left.length === 0 ? [[turnId, "discarded"]] : []);
        live.ai.asked.length = 0;
        live.ai.reply = steady;
        await live.act({ kind: "recheck-ai" });
        const turns = left.length === 0 ? ["Later"] : [left.join("\n\n"), "Later"];
        await live.asked(turns);
        const { items } = await live.quiet();
        const replies = items.flatMap(({ entry }) => (entry.kind === "turn" ? [entry] : []));
        expect(replies.slice(-turns.length).map(({ athleteText }) => athleteText)).toEqual(turns);
        expect(replies.filter((reply) => reply.turnId === turnId)).toHaveLength(
          left.length === 0 ? 0 : 1,
        );
      },
    );
  });

  it("remove names the submission id, and for an id that never arrived it is accepted and the id is remembered", async () => {
    live = await liveChat("plan-check");
    expect(await remove("lost-1")).toEqual(ACCEPTED);
    await live.send("Lost", { submissionId: "lost-1" });
    await live.restart();
    await live.send("Lost", { submissionId: "lost-1" });
    expect(await live.state()).toMatchObject({ waiting: [], reply: null });
    expect(live.ai.asked).toEqual([]);
  });

  it("remove of a message whose reply started is refused as gone", async () => {
    live = await liveChat("plan-check", { reply: hangs });
    const one = await live.send("One");
    await live.asked(["One"]);
    expect(await remove(one)).toEqual(GONE);
    const { reply } = await live.state();
    await live.act({ kind: "stop", turnId: reply?.turnId ?? "" });
    await live.quiet();
    expect(await remove(one)).toEqual(GONE);
    live.ai.reply = steady;
    await live.act({ kind: "retry", turnId: reply?.turnId ?? "" });
    await live.asked(["One", "One"]);
    await live.quiet();
    expect(await remove(one)).toEqual(GONE);
  });

  it("recheck-ai with no hold asks the AI a test message and sends nothing", async () => {
    live = await liveChat("plan-check");
    const before = await live.state();
    expect(await live.act({ kind: "recheck-ai" })).toEqual(ACCEPTED);
    const aiCheck = { provider: "anthropic", status: "works" };
    expect(await live.state()).toEqual({ ...before, aiCheck });
    expect(live.ai.asked).toEqual([]);
  });

  it("Retry and Discard act on the stopped reply only, and only once", async () => {
    live = await liveChat("plan-check", { reply: fails });
    expect(await live.act({ kind: "retry", turnId: "turn-0" })).toEqual(GONE);
    await live.send("One");
    await live.until(({ stopped }) => stopped?.reason, "unknown");
    const turnId = (await live.state()).stopped?.turnId ?? "";
    const answers = await Promise.all([
      live.act({ kind: "discard", turnId }),
      live.act({ kind: "retry", turnId }),
      live.act({ kind: "discard", turnId }),
    ]);
    expect(answers).toEqual([ACCEPTED, GONE, GONE]);
    await live.waits(15_000);
    expect(live.ai.asked).toEqual(["One"]);
  });

  it("Retry and Discard with another turn id, or of a running reply, change nothing", async () => {
    live = await liveChat("plan-check", { reply: fails });
    const bothGone = async (turnId: string) => {
      expect(await live.act({ kind: "retry", turnId })).toEqual(GONE);
      expect(await live.act({ kind: "discard", turnId })).toEqual(GONE);
    };
    await live.send("One");
    const stopped = await live.until((state) => state.stopped?.reason, "unknown");
    await bothGone("another-turn");
    expect((await live.state()).stopped).toEqual(stopped.stopped);
    const first = gate();
    live.ai.reply = () => first.opened.then(steady);
    const turnId = stopped.stopped?.turnId ?? "";
    expect(await live.act({ kind: "retry", turnId })).toEqual(ACCEPTED);
    await live.asked(["One", "One"]);
    await bothGone(turnId);
    expect((await live.state()).reply).toMatchObject({ turnId, messages: [{ text: "One" }] });
    first.open();
    await live.quiet();
    expect(live.ai.asked).toEqual(["One", "One"]);
  });

  it("without an AI a message waits, Retry is refused, and Remove and Discard work", async () => {
    live = await liveChat("reply-running", { llm: NO_AI });
    const { stopped, waiting } = await live.state();
    const turnId = stopped?.turnId ?? "";
    expect(await live.act({ kind: "retry", turnId })).toEqual({
      status: "refused",
      reason: "no-ai",
    });
    expect(await live.act({ kind: "discard", turnId })).toEqual(ACCEPTED);
    const [left] = waiting;
    expect(await remove(left?.kind === "message" ? left.submissionId : "")).toEqual(ACCEPTED);
    expect(await live.state()).toMatchObject({
      waiting: [],
      stopped: null,
      sending: { kind: "no-ai" },
    });
  });

  it("a repeat of a message with a file keeps the file that the athlete added after it", async () => {
    live = await liveChat("plan-check");
    const names = ({ composer }: ChatState) =>
      composer?.draft?.attachments.map(({ displayName }) => displayName);
    const first = { attachmentIds: [await addFile(live.coach, "first.txt", "One")] };
    const submissionId = await live.send("See my file", first);
    await live.askedTimes(1);
    await live.quiet();
    await addFile(live.coach, "next.txt", "Two");
    expect(names(await live.state())).toEqual(["next.txt"]);
    await live.send("See my file", { submissionId, ...first });
    expect(names(await live.state())).toEqual(["next.txt"]);
    expect(live.ai.asked).toHaveLength(1);
  });

  it("a press on the workout card goes to its module, also while a reply runs", async () => {
    live = await liveChat("plan-check", { reply: hangs });
    const pressed: unknown[] = [];
    card.press = async (request) => {
      pressed.push(request);
      return { status: "refused", reason: "changed" };
    };
    await live.send("One");
    await live.asked(["One"]);
    const press = { kind: "workout", setId: "set-1", revision: 3, press: "send" } as const;
    expect(await live.act(press)).toEqual({ status: "refused", reason: "changed" });
    expect(pressed).toEqual([press]);
  });

  it("the workout card hears that a turn was stored or discarded, before its claim closes", async () => {
    live = await liveChat("plan-check", { reply: hangs });
    const heard: (string | undefined)[][] = [];
    card.turnEnded = async (turnId, outcome) => {
      const queue = readFileSync(chatQueuePath(live.home.root), "utf8");
      heard.push([turnId, outcome, (JSON.parse(queue) as ChatQueueRecord).claim?.turnId]);
    };
    const stop = async () => {
      const { reply } = await live.until((state) => state.reply?.activity, "thinking");
      const turnId = reply?.turnId ?? "";
      await live.act({ kind: "stop", turnId });
      await live.quiet();
      return turnId;
    };
    await live.send("One");
    await live.asked(["One"]);
    const discarded = await stop();
    expect(heard).toEqual([]);
    await live.act({ kind: "discard", turnId: discarded });
    expect(heard).toEqual([[discarded, "discarded", discarded]]);
    await live.send("Two");
    await live.asked(["One", "Two"]);
    const stored = await stop();
    live.ai.reply = steady;
    await live.act({ kind: "retry", turnId: stored });
    await live.asked(["One", "Two", "Two"]);
    await live.quiet();
    expect(heard.slice(1)).toEqual([[stored, "stored", stored]]);
  });

  it("a quit after the turn was stored: the workout card hears of it at the next start", async () => {
    const first = gate();
    live = await liveChat("plan-check", { reply: () => first.opened.then(steady) });
    await live.send("One");
    await live.asked(["One"]);
    const turnId = (await live.state()).reply?.turnId ?? "";
    const queue = chatQueuePath(live.home.root);
    const claimed = readFileSync(queue);
    first.open();
    await live.quiet();
    const heard: (string | undefined)[][] = [];
    card.turnEnded = async (...ended) => void heard.push(ended);
    await live.restart(undefined, () => writeFileSync(queue, claimed));
    expect(await live.quiet()).toMatchObject({ stopped: null, waiting: [] });
    expect(heard).toEqual([[turnId, "stored"]]);
    expect(live.ai.asked).toEqual(["One"]);
  });

  it("a workout card that cannot be posted stops neither the messages nor Discard", async () => {
    live = await liveChat("plan-check");
    card.turnEnded = async () => Promise.reject(new Error("The set cannot be read."));
    await live.send("One");
    await live.asked(["One"]);
    expect(await live.quiet()).toMatchObject({ stopped: null, waiting: [] });
    live.ai.reply = fails;
    await live.send("Two");
    const { stopped } = await live.until((state) => state.stopped?.reason, "unknown");
    live.ai.reply = steady;
    expect(await live.act({ kind: "discard", turnId: stopped?.turnId ?? "" })).toEqual(ACCEPTED);
    await live.send("Three");
    await live.asked(["One", "Two", "Three"]);
    expect(await live.quiet()).toMatchObject({ stopped: null, waiting: [] });
  });

  it("Remove and Skip tell the workout card about a refused turn that they end", async () => {
    live = await liveChat("option-saved", { reply: refuses });
    const heard: [string, string][] = [];
    card.turnEnded = async (...ended) => void heard.push(ended);
    const optionTurn = (await live.state()).stopped?.turnId ?? "";
    await live.act({ kind: "retry", turnId: optionTurn });
    const { question } = await live.until(({ sending }) => sending.kind, "ai-refused");
    const questionId = question?.questionId ?? "";
    expect(await live.act({ kind: "skip-question", questionId })).toEqual(ACCEPTED);
    expect(heard).toEqual([[optionTurn, "discarded"]]);
    await live.act({ kind: "recheck-ai" });
    const submissionId = await live.send("One");
    await live.until(({ sending }) => sending.kind, "ai-refused");
    expect(await remove(submissionId)).toEqual(ACCEPTED);
    expect(heard.map(([, outcome]) => outcome)).toEqual(["discarded", "discarded"]);
  });
});
