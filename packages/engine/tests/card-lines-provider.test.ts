import { createAnthropic } from "@ai-sdk/anthropic";
import { createOpenAI } from "@ai-sdk/openai";
import { generateText, type ModelMessage } from "ai";
import { describe, expect, it, vi } from "vitest";

const CARD =
  "[Card 14 Jan 18:05] The app showed the athlete a ride debrief for Synthetic road ride (59 min, 24 km): load 52. Your verdict: Steady.";
const ANSWERED =
  "[Card answered 15 Jan 07:10] Morning check: the athlete chose Ride as planned for Sweet spot 3 x 12 (1 h 30 min).";

function timeline(cardRole: "user" | "system"): ModelMessage[] {
  return [
    { role: "user", content: "How did the week start?" },
    { role: "assistant", content: "Two easy rides so far." },
    { role: cardRole, content: CARD },
    { role: cardRole, content: ANSWERED },
    { role: "user", content: "Can I add ten minutes today?" },
  ];
}

function capturingFetch() {
  const bodies: unknown[] = [];
  const fetcher = vi.fn<typeof fetch>(async (_input, init) => {
    bodies.push(JSON.parse(String(init?.body)));
    return new Response(
      JSON.stringify({
        type: "error",
        error: { type: "invalid_request_error", message: "stub" },
      }),
      { status: 400, headers: { "content-type": "application/json" } },
    );
  });
  return { fetcher, bodies };
}

describe("card lines in the model request", () => {
  it("reach Anthropic as user text between turns, where system lines are passed on as they are", async () => {
    const user = capturingFetch();
    const anthropic = createAnthropic({ apiKey: "test-key", fetch: user.fetcher });
    await expect(
      generateText({
        model: anthropic("claude-sonnet-4-6"),
        system: "You are the coach.",
        messages: timeline("user"),
        maxRetries: 0,
      }),
    ).rejects.toThrow("stub");
    const sent = user.bodies[0] as { messages: { role: string; content: { text: string }[] }[] };
    expect(sent.messages.map((message) => message.role)).toEqual(["user", "assistant", "user"]);
    expect(sent.messages[2]?.content.map((part) => part.text)).toEqual([
      CARD,
      ANSWERED,
      "Can I add ten minutes today?",
    ]);

    const system = capturingFetch();
    const passedOn = createAnthropic({ apiKey: "test-key", fetch: system.fetcher });
    await expect(
      generateText({
        model: passedOn("claude-sonnet-4-6"),
        system: "You are the coach.",
        messages: timeline("system"),
        maxRetries: 0,
      }),
    ).rejects.toThrow("stub");
    const roles = (system.bodies[0] as { messages: { role: string }[] }).messages.map(
      (message) => message.role,
    );
    expect(roles).toEqual(["user", "assistant", "system", "system", "user"]);
  });

  it("reach OpenAI as user input in order", async () => {
    const user = capturingFetch();
    const openai = createOpenAI({ apiKey: "test-key", fetch: user.fetcher });
    await expect(
      generateText({
        model: openai("gpt-5.4"),
        system: "You are the coach.",
        messages: timeline("user"),
        maxRetries: 0,
      }),
    ).rejects.toThrow("stub");
    const sent = JSON.stringify(user.bodies[0]);
    expect(sent.indexOf(CARD)).toBeGreaterThan(sent.indexOf("Two easy rides so far."));
    expect(sent.indexOf(ANSWERED)).toBeGreaterThan(sent.indexOf(CARD));
    expect(sent.indexOf("Can I add ten minutes today?")).toBeGreaterThan(sent.indexOf(ANSWERED));
  });
});
