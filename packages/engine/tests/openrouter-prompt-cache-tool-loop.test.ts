import { stepCountIs, tool } from "ai";
import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { SYSTEM_PROMPT_CACHE_BOUNDARY } from "../src/agent/system-prompt.js";
import { LLM } from "../src/llm.js";
import { llmTestPorts } from "./helpers/base-agent-config.js";
import { openRouterTestConfig } from "./helpers/openrouter-wire.js";

const SYSTEM = `Stable coaching rules.${SYSTEM_PROMPT_CACHE_BOUNDARY}\n\nToday's athlete snapshot.`;
const MODEL = "anthropic/claude-sonnet-5";
const usage = { prompt_tokens: 9_000, completion_tokens: 20, total_tokens: 9_020, cost: 0.002 };

interface WireMessage {
  readonly role: string;
  readonly content?: unknown;
  readonly cache_control?: unknown;
}

function reply(message: Record<string, unknown>, finish: string): Response {
  return new Response(
    JSON.stringify({
      id: "gen-test",
      object: "chat.completion",
      created: 1_700_000_000,
      model: MODEL,
      choices: [{ index: 0, message: { role: "assistant", ...message }, finish_reason: finish }],
      usage,
    }),
    { status: 200, headers: { "content-type": "application/json" } },
  );
}

function stubToolLoop(): Array<{ messages: WireMessage[] }> {
  const sent: Array<{ messages: WireMessage[] }> = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_input: string | URL | Request, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as { messages: WireMessage[] };
      sent.push(body);
      if (sent.length > 1) return reply({ content: "Ride easy today." }, "stop");
      return reply(
        {
          content: null,
          tool_calls: ["monday", "tuesday"].map((day) => ({
            id: `call_${day}`,
            type: "function",
            function: { name: "read_day", arguments: JSON.stringify({ day }) },
          })),
        },
        "tool_calls",
      );
    }),
  );
  return sent;
}

function markedIndexes(messages: readonly WireMessage[]): number[] {
  return messages.flatMap((message, index) =>
    JSON.stringify(message).includes('"cache_control"') ? [index] : [],
  );
}

function markerCount(messages: readonly WireMessage[]): number {
  return JSON.stringify(messages).split('"cache_control"').length - 1;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("prompt cache markers through a tool loop", () => {
  it("moves the message marker to the newest message and marks one tool result", async () => {
    const sent = stubToolLoop();
    const llm = new LLM(openRouterTestConfig(MODEL), llmTestPorts());

    await llm.generate({
      system: SYSTEM,
      messages: [{ role: "user", content: "How did my week go?" }],
      tools: {
        read_day: tool({
          description: "Read one day of training.",
          inputSchema: z.object({ day: z.string() }),
          execute: async ({ day }) => `${day}: an easy hour`,
        }),
      },
      stopWhen: stepCountIs(3),
      caller: "flush",
    });

    expect(sent).toHaveLength(2);
    const [first, second] = sent.map((body) => body.messages);
    expect(markedIndexes(first ?? [])).toEqual([0, 1, 2]);
    expect(markerCount(first ?? [])).toBe(3);

    const roles = (second ?? []).map((message) => message.role);
    expect(roles).toEqual(["system", "system", "user", "assistant", "tool", "tool"]);
    expect(markedIndexes(second ?? [])).toEqual([0, 1, 5]);
    expect(markerCount(second ?? [])).toBe(3);
  });
});
