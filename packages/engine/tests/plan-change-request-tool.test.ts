import { asSchema } from "ai";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createPlanChangeRequestTool,
  planChangeRequestEvents,
} from "../src/agent/plan-change-request-tool.js";
import { createTurnContext } from "../src/agent/turn-context.js";
import type { PlanChangeCheckResult, PlanChangeInReplyPort } from "../src/host-ports.js";
import { callTool, desktopPolicy, modeChat, removeModeChats } from "./helpers/mode-chat.js";

afterEach(removeModeChats);

const activePlan = {
  getPlanningReadModel: async () =>
    ({
      schemaVersion: 1,
      status: "ready",
      asOfDateKey: 19980105,
      plan: { lifecycle: "active" },
    }) as never,
};

const CARD = {
  status: "card",
  changeId: "change-1",
  title: "An easier ride",
  summary: "Easy Monday",
} as const;

async function request(athleteText: string) {
  const context = createTurnContext({
    language: { language: "en", source: "default", locale: "en-GB" },
    resolvedCs: null,
    chatId: "desktop",
    athleteText,
    turnId: "turn-1",
  });
  const tool = createPlanChangeRequestTool({ planning: activePlan });
  const result = await (tool.execute as (input: unknown, options: unknown) => Promise<unknown>)(
    {},
    { toolCallId: "tool-1", experimental_context: context },
  );
  return { result, events: planChangeRequestEvents(context, "turn-1") };
}

describe("request_plan_change", () => {
  it.each([
    { athleteText: "   ", status: "no-text" },
    { athleteText: "a".repeat(2_001), status: "too-long" },
  ])("hands off nothing when the message is $status", async ({ athleteText, status }) => {
    await expect(request(athleteText)).resolves.toEqual({ result: { status }, events: [] });
  });

  it("hands off the athlete's message when it fits a Plan Change check", async () => {
    await expect(request("Make Monday easy")).resolves.toEqual({
      result: { status: "requested" },
      events: [{ type: "plan-change-requested", turnId: "turn-1", text: "Make Monday easy" }],
    });
  });
});

describe("request_plan_change with the check in the reply (FR-017)", () => {
  async function replyWith(input: {
    readonly result?: PlanChangeCheckResult;
    readonly results?: readonly PlanChangeCheckResult[];
    readonly chatId?: string;
    readonly message?: string;
    readonly calls?: readonly object[];
    readonly coachText?: string;
    readonly afterCalls?: () => void;
  }) {
    const left = [...(input.results ?? [])];
    const check = vi.fn<PlanChangeInReplyPort["check"]>(
      async () => left.shift() ?? input.result ?? { status: "failed" },
    );
    const outputs: unknown[] = [];
    const events: string[] = [];
    const chat = modeChat({
      policy: desktopPolicy,
      ports: { planChangeInReply: { check } },
      coachTexts: [input.coachText ?? "Done."],
      onCoachCall: async (options) => {
        outputs.push(
          ...(await Promise.all(
            (input.calls ?? [{}]).map((args) => callTool(options, "request_plan_change", args)),
          )),
        );
        input.afterCalls?.();
      },
    });
    await chat.agent.chat(
      input.chatId ?? "desktop",
      input.message ?? "Make Monday easy",
      undefined,
      (event) => events.push(event.type),
      undefined,
      "turn-1",
    );
    const offered = chat.coachCalls[0]?.tools?.request_plan_change;
    const inputOf = (): object =>
      (asSchema(offered?.inputSchema).jsonSchema as { properties?: object }).properties ?? {};
    return {
      outputs,
      events,
      check,
      checks: chat.checks,
      text: offered?.description,
      inputOf,
    };
  }

  it.each<PlanChangeCheckResult>([
    CARD,
    { status: "unclear", question: "Which Monday?" },
    { status: "not-possible", reason: "The event is too close." },
    { status: "one-at-a-time", waitingTitle: "A shorter long ride" },
    { status: "paused" },
    { status: "no-plan" },
    { status: "failed" },
    { status: "too-long" },
    { status: "no-text" },
  ])("gives the Coach the result $status, and the window starts no check", async (result) => {
    const reply = await replyWith({ result });

    expect(reply.outputs).toEqual([result]);
    expect(reply.events).not.toContain("plan-change-requested");
    expect(reply.check).toHaveBeenCalledExactlyOnceWith({
      turnId: "turn-1",
      text: "Make Monday easy",
      messages: 1,
      signal: expect.any(AbortSignal),
      budget: expect.objectContaining({ chargeGenerateCall: expect.any(Function) }),
    });
  });

  it("a second request in one reply says that the first card waits", async () => {
    const reply = await replyWith({ result: CARD, calls: [{}, {}] });

    expect(reply.outputs).toEqual([
      CARD,
      { status: "one-at-a-time", waitingTitle: "An easier ride" },
    ]);
    expect(reply.check).toHaveBeenCalledOnce();
  });

  it("a second request with no card before it gets the answer for the same message", async () => {
    const result = { status: "unclear", question: "Which Monday?" } as const;
    const reply = await replyWith({ result, calls: [{}, {}] });

    expect(reply.outputs).toEqual([result, result]);
    expect(reply.check).toHaveBeenCalledOnce();
  });

  it("when the AI fails after the card, its next try in the same reply gets the same card", async () => {
    let fails = 1;
    const reply = await replyWith({
      result: CARD,
      afterCalls: () => {
        if (fails-- > 0) throw Object.assign(new Error("timeout"), { name: "TimeoutError" });
      },
    });

    expect(reply.outputs).toEqual([CARD, CARD]);
    expect(reply.check).toHaveBeenCalledOnce();
  });

  it("the AI only says how many messages belong to the request, from 1 to 3, and writes none of it", async () => {
    const reply = await replyWith({
      message: "45 minutes",
      calls: [{ messages: 2, request: "Make every ride 45 minutes" }],
    });

    expect(reply.check.mock.calls[0]?.[0]).toMatchObject({ text: "45 minutes", messages: 2 });
    expect(reply.inputOf()).toEqual({
      messages: expect.objectContaining({ minimum: 1, maximum: 3 }),
    });
  });

  it("a clicked option has no typed text, and the coach process still gets the request", async () => {
    const reply = await replyWith({ message: "", calls: [{ messages: 2 }] });

    expect(reply.check.mock.calls[0]?.[0]).toMatchObject({ text: "", messages: 2 });
  });

  it("checks again in the same reply with another number of messages, but never after a card", async () => {
    const unclear = { status: "unclear", question: "What should be 45 minutes?" } as const;
    const reply = await replyWith({
      results: [unclear, CARD],
      calls: [{}, { messages: 2 }, { messages: 3 }],
    });

    expect(reply.outputs).toEqual([
      unclear,
      CARD,
      { status: "one-at-a-time", waitingTitle: "An easier ride" },
    ]);
    expect(reply.check.mock.calls.map(([{ messages }]) => messages)).toEqual([1, 2]);
  });

  it("only the review-card chat gets this tool; the Telegram bot keeps the tool of today (C-008)", async () => {
    const today = createPlanChangeRequestTool({ planning: activePlan }).description;
    const texts = await Promise.all(
      ["desktop", "telegram:73", "cli"].map(async (chatId) => (await replyWith({ chatId })).text),
    );

    expect(texts[0]).toContain("The check runs now");
    expect(texts.slice(1)).toEqual([today, today]);
  });

  it("the check ends with a reply that fails, so no card can come later", async () => {
    let signal: AbortSignal | undefined;
    const check: PlanChangeInReplyPort["check"] = (reply) => {
      signal = reply.signal;
      return new Promise(() => undefined);
    };
    const chat = modeChat({
      policy: desktopPolicy,
      ports: { planChangeInReply: { check } },
      onCoachCall: async (options) => {
        void callTool(options, "request_plan_change", {});
        await vi.waitFor(() => expect(signal).toBeDefined());
        throw new Error("the stream broke");
      },
    });

    await expect(chat.agent.chat("desktop", "Make Monday easy")).rejects.toThrow();
    expect(signal?.aborted).toBe(true);
  });

  it("takes a reply about the card as it is, with no check for a workout card", async () => {
    const reply = await replyWith({
      result: CARD,
      coachText: "The card below makes Monday easy.",
    });

    expect(reply.checks).toEqual([]);
  });

  it("checks nothing for another chat", async () => {
    const reply = await replyWith({ chatId: "telegram:73" });

    expect(reply.outputs).toEqual([{ status: "unavailable" }]);
    expect(reply.check).not.toHaveBeenCalled();
  });
});
