import type { ModelMessage } from "ai";
import { tool, zodSchema } from "ai";
import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { estimateMessagesTokens } from "../src/agent/token-utils.js";
import { estimateRequestTokens } from "../src/agent/coach-turn-failure.js";
import {
  FREE_COACH_TEST_MODEL,
  recordingFreeCoachPort,
  refusal,
  removeScriptedEngineHomes,
  reply,
  scriptedEngine,
} from "./helpers/free-coach-engine.js";

const TELEGRAM_CHAT = "424242";
const OUT_OF_CREDITS =
  "Your free credits are used up. Open Enduragent on your computer to choose another AI.";
const OTHER_DEVICE =
  "Free Coach is signed in on another device. Open Enduragent on your computer to sign in again.";
const NOT_ENOUGH =
  "There aren’t enough free credits left for a reply. Open Enduragent on your computer to choose another AI.";
const USUAL_FAILURE = "Sorry, something went wrong. Please try again.";

afterEach(removeScriptedEngineHomes);

describe("Free Coach in a Telegram chat", () => {
  it("answers used up with the exact text at 0 credits", async () => {
    const { port } = recordingFreeCoachPort({ payment: "used-up" });
    const { chat } = scriptedEngine({
      provider: "enduragent-free",
      answer: () => refusal(402),
      freeCoach: port,
    });
    const { error } = await chat(TELEGRAM_CHAT);
    expect(error).toMatchObject({ kind: "free-coach-credits", athleteMessage: OUT_OF_CREDITS });
  });

  it("answers not enough for a reply with the exact text at 1 or 2 credits (CL-018)", async () => {
    const { port } = recordingFreeCoachPort({ payment: "not-enough" });
    const { chat } = scriptedEngine({
      provider: "enduragent-free",
      answer: () => refusal(402),
      freeCoach: port,
    });
    const { error } = await chat(TELEGRAM_CHAT);
    expect(error).toMatchObject({ kind: "free-coach-credits", athleteMessage: NOT_ENOUGH });
  });

  it("answers another device with the exact text and tells the service", async () => {
    const { port, calls } = recordingFreeCoachPort({});
    const { chat } = scriptedEngine({
      provider: "enduragent-free",
      answer: () => refusal(401),
      freeCoach: port,
    });
    const { error } = await chat(TELEGRAM_CHAT);
    expect(error).toMatchObject({ kind: "free-coach-other-device", athleteMessage: OTHER_DEVICE });
    expect(calls).toContainEqual({ kind: "key-refused", value: { key: "synthetic-placeholder" } });
  });

  it("gives an unavailable reply the usual failed answer", async () => {
    const { port } = recordingFreeCoachPort({ payment: "unavailable" });
    const { chat } = scriptedEngine({
      provider: "enduragent-free",
      answer: () => refusal(402),
      freeCoach: port,
    });
    const { error } = await chat(TELEGRAM_CHAT);
    expect(error).toMatchObject({
      kind: "free-coach-unavailable",
      athleteMessage: USUAL_FAILURE,
    });
  });

  it("gives a model failure the usual failed answer, also when the catalog names a new model", async () => {
    for (const model of ["changed", "unchanged"] as const) {
      const { port, calls } = recordingFreeCoachPort({ model });
      const { chat } = scriptedEngine({
        provider: "enduragent-free",
        answer: () => refusal(404, { message: "No endpoints found for vendor/free-coach-model." }),
        freeCoach: port,
      });
      const { error } = await chat(TELEGRAM_CHAT);
      expect(error?.athleteMessage).toBe(USUAL_FAILURE);
      expect(error).toMatchObject({
        kind: model === "changed" ? "model-unavailable" : "free-coach-unavailable",
      });
      expect(calls).toContainEqual({ kind: "model", value: { model: FREE_COACH_TEST_MODEL } });
    }
  });

  it("never tells a Telegram athlete to pick another model", async () => {
    const { port } = recordingFreeCoachPort({ model: "changed" });
    const { chat } = scriptedEngine({
      provider: "enduragent-free",
      answer: () => refusal(403, { message: "This request was blocked." }),
      freeCoach: port,
    });
    const { error } = await chat(TELEGRAM_CHAT);
    expect(error?.kind).toBe("model-unavailable");
    expect(error?.athleteMessage).toBe(USUAL_FAILURE);
    expect(error?.athleteMessage).not.toMatch(/model/iu);
  });

  it("starts a balance read after a reply, with the reply's cost", async () => {
    const { port, calls } = recordingFreeCoachPort({});
    const { chat } = scriptedEngine({
      provider: "enduragent-free",
      answer: () => reply(FREE_COACH_TEST_MODEL, 0.0004),
      freeCoach: port,
    });
    const { outcome } = await chat(TELEGRAM_CHAT);
    expect(outcome.ok).toBe(true);
    expect(calls).toContainEqual({ kind: "reply", value: { costUsd: 0.0004 } });
  });

  it("maps a 402 to unavailable and a 401 to another device with no Free Coach port", async () => {
    const payment = scriptedEngine({ provider: "enduragent-free", answer: () => refusal(402) });
    const paid = await payment.chat(TELEGRAM_CHAT);
    expect(paid.error).toMatchObject({
      kind: "free-coach-unavailable",
      athleteMessage: USUAL_FAILURE,
    });
    removeScriptedEngineHomes();
    const auth = scriptedEngine({ provider: "enduragent-free", answer: () => refusal(401) });
    const refused = await auth.chat(TELEGRAM_CHAT);
    expect(refused.error).toMatchObject({
      kind: "free-coach-other-device",
      athleteMessage: OTHER_DEVICE,
    });
  });
});

describe("the size of the request behind a Free Coach 402 (P3-9)", () => {
  it("counts the system prompt and the tool schemas, not only the messages", () => {
    const messages: ModelMessage[] = [{ role: "user", content: "How should I ride today?" }];
    const tools = {
      read_plan: tool({
        description: "Read the athlete's plan for a range of days.",
        inputSchema: zodSchema(z.object({ from: z.string(), to: z.string() })),
      }),
    };
    const alone = estimateRequestTokens({ messages, systemPrompt: "", tools: {} });
    expect(alone).toBe(estimateMessagesTokens(messages));
    expect(
      estimateRequestTokens({ messages, systemPrompt: "You are a cycling coach.", tools: {} }),
    ).toBeGreaterThan(alone);
    expect(estimateRequestTokens({ messages, systemPrompt: "", tools })).toBeGreaterThan(alone);
  });

  it("passes the full request size to the key read of a real turn", async () => {
    const { port, calls } = recordingFreeCoachPort({ payment: "unavailable" });
    const { chat } = scriptedEngine({
      provider: "enduragent-free",
      answer: () => refusal(402),
      freeCoach: port,
    });
    await chat(TELEGRAM_CHAT, "How should I ride today?");
    const payment = calls.find(({ kind }) => kind === "payment")?.value as
      | { promptTokens: number }
      | undefined;
    const messagesAlone = estimateMessagesTokens([
      { role: "user", content: "How should I ride today?" },
    ]);
    expect(payment?.promptTokens).toBeGreaterThan(messagesAlone + 1_000);
  });
});
