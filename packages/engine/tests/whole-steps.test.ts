import type { LanguageModelV3, LanguageModelV3StreamPart } from "@ai-sdk/provider";
import { describe, expect, it } from "vitest";
import { runsOnlyWholeSteps } from "../src/whole-steps.js";

type Finish = Extract<LanguageModelV3StreamPart, { type: "finish" }>["finishReason"];

const CALL: LanguageModelV3StreamPart = {
  type: "tool-call",
  toolCallId: "call-1",
  toolName: "memory_write",
  input: "{}",
};
const ends = (finishReason: Finish): LanguageModelV3StreamPart => ({
  type: "finish",
  finishReason,
  usage: {
    inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
    outputTokens: { total: 1, text: 1, reasoning: 0 },
  },
});

async function givenOut(finish: Finish, stop?: AbortController): Promise<readonly string[]> {
  const parts = [CALL, ends(finish)];
  const model: LanguageModelV3 = {
    specificationVersion: "v3",
    provider: "synthetic",
    modelId: "synthetic",
    supportedUrls: {},
    doGenerate: () => Promise.reject(new Error("Chat only streams.")),
    doStream: async () => ({
      stream: new ReadableStream({
        pull(stream) {
          const part = parts.shift();
          if (part === undefined) return stream.close();
          if (part.type === "finish") stop?.abort();
          stream.enqueue(part);
        },
      }),
    }),
  };
  const whole = runsOnlyWholeSteps(model, "synthetic") as LanguageModelV3;
  const { stream } = await whole.doStream({
    prompt: [],
    ...(stop === undefined ? {} : { abortSignal: stop.signal }),
  });
  const types: string[] = [];
  for await (const { type } of stream) types.push(type);
  return types;
}

const ASKED: Finish = { unified: "tool-calls", raw: "tool_calls" };

describe("a tool call that waits for the end of its step", () => {
  it.each<[string, Finish]>([
    ["the AI asked for its tools", ASKED],
    ["the AI is done", { unified: "stop", raw: "stop" }],
    ["the AI reached its limit after a whole call", { unified: "length", raw: "length" }],
  ])("starts when %s", async (_what, finish) => {
    expect(await givenOut(finish)).toEqual(["tool-call", "finish"]);
  });

  it.each<[string, Finish]>([
    ["an error with no word", { unified: "error", raw: undefined }],
    ["an error with a word", { unified: "error", raw: "server_error" }],
    ["a lost stream", { unified: "other", raw: "network_error" }],
  ])("never starts after %s", async (_what, finish) => {
    expect(await givenOut(finish)).toEqual(["finish"]);
  });

  it("never starts when Stop comes before the end of the step", async () => {
    expect(await givenOut(ASKED, new AbortController())).toEqual(["finish"]);
  });
});
