import { afterEach, describe, expect, it } from "vitest";
import type { PlanChangeCheckResult } from "@enduragent/engine";
import { gate, liveChat, steady, type LiveChat } from "./helpers/live-chat.js";
import type { Reply } from "./helpers/record-old-desktop-home.js";

const SHORTER = JSON.stringify({
  outcome: "understood",
  title: "Did I read this right?",
  body: "No ride is longer than half an hour.",
  value: { kind: "longest-workout", minutes: 30 },
});

type Request = Parameters<Reply>[0];

const checkOf = async ({ options }: Request, messages: number) =>
  (await options.tools?.request_plan_change?.execute?.(
    { messages },
    { toolCallId: "check-1", messages: [], experimental_context: options.context },
  )) as PlanChangeCheckResult;

describe("the check of a Plan change in a reply that the queue started", () => {
  let live: LiveChat;
  afterEach(() => live.close());

  it.each([
    [1, "Sunday"],
    [2, "Where does my long ride go?\nSunday"],
  ])("a clicked option counts as the athlete's message: the last %i", async (messages, text) => {
    live = await liveChat("plan-check", { reply: (request) => live.asksWhichDay(request) });
    await live.send("Where does my long ride go?");
    const { question, items } = await live.until((state) => state.question?.answer, "open");
    await live.quiet();
    const entry = items.find(({ seq }) => seq === question?.entrySeq)?.entry;
    const options = entry?.kind === "decision-requested" ? entry.decision.options : [];
    const results: PlanChangeCheckResult[] = [];
    live.ai.reply = async (request) => {
      if (request.options.caller === "intent-translation") return SHORTER;
      results.push(await checkOf(request, messages));
      return "I looked at your Plan.";
    };
    const optionId = options.find(({ label }) => label === "Sunday")?.id ?? "";
    await live.act({
      kind: "answer-option",
      questionId: question?.questionId ?? "",
      optionId,
    });
    const { plan } = await live.until((state) => state.plan?.pending.length, 1);
    expect(results).toMatchObject([{ status: "card" }]);
    const request = plan?.pending[0]?.premises.find(({ id }) => id === "request");
    expect(request?.value).toEqual({ kind: "text", text });
  });

  it.each(["Stop", "a failure"])(
    "Discard after %s leaves no check that makes a card later",
    async (why) => {
      const [reached, answer, left] = [gate(), gate(), gate()];
      const checks: Promise<unknown>[] = [];
      live = await liveChat("plan-check", {
        reply: async (request) => {
          if (request.options.caller === "intent-translation") {
            reached.open();
            await answer.opened;
            return SHORTER;
          }
          const check = checkOf(request, 1).finally(left.open);
          checks.push(check);
          check.catch(() => undefined);
          await reached.opened;
          if (why === "a failure") throw new Error("the stream broke");
          return (await check).status;
        },
      });
      await live.send("Keep every ride under half an hour");
      await reached.opened;
      const turnId = (await live.state()).reply?.turnId ?? "";
      if (why === "Stop") await live.act({ kind: "stop", turnId });
      const { stopped } = await live.until((state) => state.stopped !== null, true);
      live.ai.reply = steady;
      await live.send("How was my week?");
      const discard = { kind: "discard", turnId: stopped?.turnId ?? "" } as const;
      expect(await live.act(discard)).toEqual({ status: "accepted" });
      answer.open();
      await left.opened;
      await expect(checks[0]).rejects.toThrow();
      await live.asked(["Keep every ride under half an hour", "How was my week?"]);
      const state = await live.quiet();
      expect(state).toMatchObject({ stopped: null, waiting: [] });
      expect(state.plan?.pending).toEqual([]);
    },
  );
});
