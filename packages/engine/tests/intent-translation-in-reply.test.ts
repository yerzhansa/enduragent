import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { createTurnBudget, MAX_TURN_GENERATE_CALLS } from "../src/agent/turn-budget.js";
import type { PlanChangeInReplyPort, UsageLedgerLine } from "../src/host-ports.js";
import { createIntentTranslator, type TranslationReply } from "../src/intent-translation.js";
import type { GenerateOptions, GenerateResult } from "../src/sport.js";
import { createFakeLLM } from "./helpers/fake-llm.js";
import { callTool, desktopPolicy, modeChat, removeModeChats } from "./helpers/mode-chat.js";

afterEach(() => {
  vi.useRealTimers();
  removeModeChats();
});

const schema = z.object({ minutes: z.number() }).strict();
const context = { candidates: [], events: [] };
const understood = JSON.stringify({ minutes: 60 });

const replyWith = (changes: Partial<TranslationReply> = {}): TranslationReply => ({
  turnId: "turn-1",
  signal: new AbortController().signal,
  budget: createTurnBudget(() => 0),
  ...changes,
});

function callsLeft(budget: TranslationReply["budget"]): number {
  for (let left = 0; ; left += 1) {
    try {
      budget.chargeGenerateCall();
    } catch {
      return left;
    }
  }
}

describe("the check of a Plan change inside a reply (FR-017, D-018)", () => {
  it("each call counts in the reply budget and in the spend ledger", async () => {
    const lines: UsageLedgerLine[] = [];
    const seen: { left?: number; translated?: unknown } = {};
    const answers = ["not JSON", understood];
    const check: PlanChangeInReplyPort["check"] = async (reply) => {
      seen.translated = await chat.agent.translateIntent(reply.text, schema, context, reply);
      seen.left = callsLeft(reply.budget);
      return { status: "failed" };
    };
    const chat = modeChat({
      policy: desktopPolicy,
      ports: { usage: { append: (line) => lines.push(line) }, planChangeInReply: { check } },
      onCoachCall: async (options) => {
        await callTool(options, "request_plan_change", {});
      },
      check: () => answers.shift() ?? "no_preparation_required",
    });

    await chat.agent.chat("desktop", "Rides of one hour", undefined, undefined, undefined, "t-1");

    expect(seen.translated).toEqual({ minutes: 60 });
    expect(seen.left).toBe(MAX_TURN_GENERATE_CALLS - 3);
    const spent = lines.filter(({ kind }) => kind === "generate");
    expect(spent.map(({ caller, turnId }) => [caller, turnId])).toEqual([
      ["intent-translation", "t-1"],
      ["intent-translation", "t-1"],
      ["chat", "t-1"],
    ]);
  });

  it("asks the AI nothing when the reply has no calls left", async () => {
    const model = createFakeLLM([understood]);
    const reply = replyWith();
    callsLeft(reply.budget);

    await expect(
      createIntentTranslator(model).translateIntent("one hour", schema, context, reply),
    ).resolves.toBeNull();
    expect(model.capturedOpts).toEqual([]);
  });

  it.each([
    [12_000, 12_000],
    [90_000, 30_000],
  ])("with %s ms left in the reply, a call gets at most %s ms", async (left, most) => {
    const model = createFakeLLM([understood]);
    const budget = { ...createTurnBudget(() => 0), remainingMs: () => left };

    await createIntentTranslator(model).translateIntent(
      "one hour",
      schema,
      context,
      replyWith({ budget }),
    );

    expect(model.capturedOpts[0]?.deadlineMs).toBeGreaterThan(most - 1_000);
    expect(model.capturedOpts[0]?.deadlineMs).toBeLessThanOrEqual(most);
  });

  it("Stop ends the call, also when the provider does not answer the stop", async () => {
    const stop = new AbortController();
    const generate = vi.fn<(options: GenerateOptions) => Promise<GenerateResult>>(
      () => new Promise(() => {}),
    );
    const translation = createIntentTranslator({ generate }).translateIntent(
      "one hour",
      schema,
      context,
      replyWith({ signal: stop.signal }),
    );
    await vi.waitFor(() => expect(generate).toHaveBeenCalledOnce());

    stop.abort();

    await expect(translation).rejects.toMatchObject({ name: "AbortError" });
    expect(generate.mock.calls[0]?.[0].signal?.aborted).toBe(true);
  });

  it("a slow AI ends as a check that failed, and not as a Stop", async () => {
    vi.useFakeTimers();
    const reply = replyWith();
    const translation = createIntentTranslator({
      generate: () => new Promise(() => {}),
    }).translateIntent("one hour", schema, context, reply);

    await vi.advanceTimersByTimeAsync(30_000);

    await expect(translation).resolves.toBeNull();
    expect(reply.signal.aborted).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });
});
