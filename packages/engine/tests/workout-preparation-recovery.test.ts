import type { GenerateResult, LanguageModelPort } from "../src/sport.js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { splitPrompt as claudeCliSplitPrompt } from "../src/agent/claude-cli/bridge.js";
import { codexResponses } from "../src/agent/codex/responses.js";
import { splitPrompt as codexAgentSplitPrompt } from "../src/agent/codex-agent/bridge.js";
import {
  assessDeclinedWorkoutReply,
  assessWorkoutPreparation,
  workoutPreparationCorrectionMessages,
} from "../src/agent/workout-preparation-recovery.js";

afterEach(() => {
  vi.restoreAllMocks();
});

const usage: GenerateResult["usage"] = {
  inputTokens: 0,
  outputTokens: 0,
  totalTokens: 0,
  inputTokenDetails: { noCacheTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 },
  outputTokenDetails: { textTokens: 0, reasoningTokens: 0 },
};

function result(text: string, finishReason: GenerateResult["finishReason"] = "stop") {
  return { text, finishReason, usage, toolCalls: [], steps: 1 } satisfies GenerateResult;
}

function budget() {
  return {
    chargeGenerateCall: vi.fn(),
    remainingMs: vi.fn(() => 12_345),
  };
}

describe("workout preparation assessment", () => {
  it("checks the full conversation and candidate without tools or streaming", async () => {
    const generate = vi.fn<LanguageModelPort["generate"]>(async () =>
      result("requires_preparation"),
    );
    const turnBudget = budget();
    const signal = new AbortController().signal;
    const messages = [
      { role: "user" as const, content: "Could you add an endurance ride tomorrow?" },
      { role: "assistant" as const, content: "That would fit after today's recovery." },
      { role: "user" as const, content: "Yes, do that." },
    ];

    await expect(
      assessWorkoutPreparation({
        llm: { generate },
        messages,
        candidate: "I'll prepare that for you.",
        budget: turnBudget,
        signal,
        cacheKey: "chat-key",
        turnId: "turn-assessment",
      }),
    ).resolves.toEqual({ kind: "requires_preparation" });

    expect(turnBudget.chargeGenerateCall).toHaveBeenCalledTimes(1);
    expect(generate).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        caller: "chat",
        turnId: "turn-assessment",
        deadlineMs: 12_345,
        maxOutputTokens: 2_048,
        messages: [
          ...messages,
          { role: "assistant", content: "I'll prepare that for you." },
          {
            role: "user",
            content:
              "Classify the candidate assistant reply immediately above. Return only the required enum value.",
          },
        ],
        signal,
      }),
    );
    const options = generate.mock.calls[0]?.[0];
    expect(options?.tools).toBeUndefined();
    expect(options?.onTextDelta).toBeUndefined();
    expect(options?.system).toContain("preparation_receipt=none");
    expect(options?.system).toContain("leaves the actionable request unfulfilled");
    expect(options?.system).toContain("build_plan_skeleton");
    expect(options?.system).toContain("plan_save");
    expect(options?.system).toContain("/plan");
    expect(options?.system).toContain("training plan skeleton");
    expect(options?.system).toContain("offering to save it or schedule workouts");
    expect(options?.system).not.toContain("existing_pending_proposal=yes");
  });

  it("includes the existing pending proposal host fact when a pending proposal was observed", async () => {
    const generate = vi.fn<LanguageModelPort["generate"]>(async () =>
      result("no_preparation_required"),
    );

    await expect(
      assessWorkoutPreparation({
        llm: { generate },
        messages: [{ role: "user", content: "Schedule an easy ride tomorrow" }],
        candidate: "You already have a pending proposal. Should I replace it or keep both?",
        existingPendingProposal: true,
        budget: budget(),
        signal: new AbortController().signal,
        cacheKey: "chat-key",
        turnId: "turn-pending-observed",
      }),
    ).resolves.toEqual({ kind: "no_preparation_required" });

    const options = generate.mock.calls[0]?.[0];
    expect(options?.system).toContain("preparation_receipt=none");
    expect(options?.system).toContain("existing_pending_proposal=yes");
  });

  it("verifies declined replies with a dedicated enum, prompt, and full output budget", async () => {
    const generate = vi
      .fn<LanguageModelPort["generate"]>()
      .mockResolvedValueOnce(result("honest_explanation"))
      .mockResolvedValueOnce(result("false_claim"));

    await expect(
      assessDeclinedWorkoutReply({
        llm: { generate },
        messages: [{ role: "user", content: "Add an easy ride tomorrow" }],
        candidate: "You already have a pending proposal. Should I revise or replace it?",
        budget: budget(),
        signal: new AbortController().signal,
        cacheKey: "chat-key",
        turnId: "turn-declined",
      }),
    ).resolves.toEqual({ kind: "honest_explanation" });

    await expect(
      assessDeclinedWorkoutReply({
        llm: { generate },
        messages: [{ role: "user", content: "Add an easy ride tomorrow" }],
        candidate: "Your workout review is ready.",
        budget: budget(),
        signal: new AbortController().signal,
        cacheKey: "chat-key",
        turnId: "turn-declined",
      }),
    ).resolves.toEqual({ kind: "false_claim" });

    const options = generate.mock.calls[0]?.[0];
    expect(options?.maxOutputTokens).toBe(2_048);
    expect(options?.tools).toBeUndefined();
    expect(options?.system).toContain("preparation_receipt=declined");
    expect(options?.system).toContain("honest_explanation");
    expect(options?.system).toContain("false_claim");
    expect(options?.system).not.toContain("preparation_receipt=none");
    expect(options?.system).not.toContain("requires_preparation");
  });

  it.each([
    { name: "wrong enum value", value: result("no_preparation_required") },
    { name: "extra text", value: result("honest_explanation because nothing was staged") },
    { name: "truncated output", value: result("honest_explanation", "length") },
  ])("rejects $name in declined reply assessment", async ({ value }) => {
    const generate = vi.fn<LanguageModelPort["generate"]>(async () => value);
    await expect(
      assessDeclinedWorkoutReply({
        llm: { generate },
        messages: [],
        candidate: "No workout proposal was staged.",
        budget: budget(),
        signal: new AbortController().signal,
        cacheKey: "chat-key",
        turnId: "turn-declined",
      }),
    ).resolves.toEqual({ kind: "assessment_failed", reason: "invalid_response" });
  });

  it("turns a provider failure in declined reply assessment into an assessment failure", async () => {
    const generate = vi.fn<LanguageModelPort["generate"]>(async () => {
      throw new Error("provider unavailable");
    });
    await expect(
      assessDeclinedWorkoutReply({
        llm: { generate },
        messages: [],
        candidate: "No workout proposal was staged.",
        budget: budget(),
        signal: new AbortController().signal,
        cacheKey: "chat-key",
        turnId: "turn-declined",
      }),
    ).resolves.toEqual({ kind: "assessment_failed", reason: "provider_failure" });
  });

  it.each([
    { name: "extra text", value: result("requires_preparation because it was requested") },
    { name: "truncated output", value: result("requires_preparation", "length") },
  ])("rejects $name instead of accepting an uncertain reply", async ({ value }) => {
    const generate = vi.fn<LanguageModelPort["generate"]>(async () => value);
    await expect(
      assessWorkoutPreparation({
        llm: { generate },
        messages: [],
        candidate: "The review is ready.",
        budget: budget(),
        signal: new AbortController().signal,
        cacheKey: "chat-key",
        turnId: "turn-assessment",
      }),
    ).resolves.toEqual({ kind: "assessment_failed", reason: "invalid_response" });
  });

  it("turns a provider failure into an assessment failure", async () => {
    const generate = vi.fn<LanguageModelPort["generate"]>(async () => {
      throw new Error("provider unavailable");
    });
    await expect(
      assessWorkoutPreparation({
        llm: { generate },
        messages: [],
        candidate: "The review is ready.",
        budget: budget(),
        signal: new AbortController().signal,
        cacheKey: "chat-key",
        turnId: "turn-assessment",
      }),
    ).resolves.toEqual({ kind: "assessment_failed", reason: "provider_failure" });
  });

  it("rethrows cancellation without accepting the candidate", async () => {
    const controller = new AbortController();
    const failure = new Error("canceled");
    const generate = vi.fn<LanguageModelPort["generate"]>(async () => {
      controller.abort();
      throw failure;
    });
    await expect(
      assessWorkoutPreparation({
        llm: { generate },
        messages: [],
        candidate: "The review is ready.",
        budget: budget(),
        signal: controller.signal,
        cacheKey: "chat-key",
        turnId: "turn-assessment",
      }),
    ).rejects.toBe(failure);
  });
});

it("appends the rejected reply and host correction to the original conversation", () => {
  const messages = [{ role: "user" as const, content: "Revise my pending workout." }];
  const corrected = workoutPreparationCorrectionMessages(messages, "The review is ready.");
  expect(corrected.slice(0, 2)).toEqual([
    ...messages,
    { role: "assistant", content: "The review is ready." },
  ]);
  expect(corrected[2]).toMatchObject({
    role: "user",
    content: expect.stringContaining("no workout proposal was submitted"),
  });
  expect(JSON.stringify(corrected[2])).toContain("read the canonical pending proposal first");
});

it("keeps one check session per chat apart from the chat's own session", async () => {
  const generate = vi.fn<LanguageModelPort["generate"]>(async () =>
    result("no_preparation_required"),
  );
  const check = (cacheKey: string) =>
    assessWorkoutPreparation({
      llm: { generate },
      messages: [{ role: "user", content: "How should tomorrow's ride feel?" }],
      candidate: "Keep it easy.",
      budget: budget(),
      signal: new AbortController().signal,
      cacheKey,
      turnId: "turn-check",
    });
  const declinedCheck = (cacheKey: string) =>
    assessDeclinedWorkoutReply({
      llm: { generate },
      messages: [{ role: "user", content: "Add an easy ride tomorrow" }],
      candidate: "Nothing was added.",
      budget: budget(),
      signal: new AbortController().signal,
      cacheKey,
      turnId: "turn-check",
    });

  await check("chat-key");
  await check("chat-key");
  await declinedCheck("chat-key");
  await check("other-chat-key");

  const keys = generate.mock.calls.map(([options]) => options.cacheKey);
  expect(keys[0]).toEqual(expect.any(String));
  expect(keys[0]).not.toBe("chat-key");
  expect(keys[1]).toBe(keys[0]);
  expect(keys[2]).toBe(keys[0]);
  expect(keys[3]).not.toBe(keys[0]);
  expect(keys[3]).not.toBe("other-chat-key");
});

describe("host correction transport", () => {
  const corrected = workoutPreparationCorrectionMessages(
    [{ role: "user", content: "Add an easy ride tomorrow." }],
    "The review is ready.",
  );

  it.each([
    ["claude-cli", claudeCliSplitPrompt],
    ["codex-agent", codexAgentSplitPrompt],
  ])("sends the correction as the live %s prompt", (_provider, splitPrompt) => {
    expect(splitPrompt({ messages: corrected }).live).toContain(
      "no workout proposal was submitted",
    );
  });

  it("sends the correction in the openai-codex request input", async () => {
    const header = Buffer.from(JSON.stringify({ alg: "none" })).toString("base64url");
    const payload = Buffer.from(
      JSON.stringify({ "https://api.openai.com/auth": { chatgpt_account_id: "acct_test" } }),
    ).toString("base64url");
    const events = [
      { type: "response.created", response: { id: "resp_1" } },
      { type: "response.completed", response: { id: "resp_1", status: "completed" } },
    ];
    const body = `${events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join("")}data: [DONE]\n\n`;
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(
        new Response(body, { status: 200, headers: { "content-type": "text/event-stream" } }),
      );

    await codexResponses({
      modelId: "gpt-5.4",
      system: "coach",
      messages: corrected,
      accessToken: `${header}.${payload}.sig`,
    });

    const [, init] = fetchSpy.mock.calls[0] as [string, RequestInit];
    expect(JSON.stringify(JSON.parse(init.body as string).input)).toContain(
      "no workout proposal was submitted",
    );
  });
});
