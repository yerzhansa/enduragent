import { generateText } from "ai";
import { MockLanguageModelV3 } from "ai/test";
import { vi } from "vitest";
import { codexGenerateText } from "../../src/agent/codex-bridge.js";
import { codexResponses } from "../../src/agent/codex/responses.js";
import type { LLM } from "../../src/llm.js";
import type { GenerateOpts, GenerateResult } from "../../src/llm-types.js";
import {
  generateThroughClaudeCli,
  generateThroughCodexApp,
  type ScriptedCall,
  type ScriptedModel,
} from "./scripted-cli-programs.js";

type Route = (model: ScriptedModel) => LLM;

const llmOf = (generate: (opts: GenerateOpts) => Promise<GenerateResult>): LLM =>
  ({ generate }) as unknown as LLM;

class CallsInFlight {
  private readonly calls = new Map<string, ScriptedCall>();

  constructor(private readonly model: ScriptedModel) {}

  start(context: string): { readonly id: string; readonly call: ScriptedCall }[] {
    return this.model.write(context).map((call) => {
      const id = `call-${this.calls.size + 1}`;
      this.calls.set(id, call);
      return { id, call };
    });
  }

  answer(id: string, answer: string): void {
    const call = this.calls.get(id);
    if (call !== undefined) this.model.read(call, answer);
  }
}

const throughAiSdk: Route = (scripted) => {
  const calls = new CallsInFlight(scripted);
  const model = new MockLanguageModelV3({
    doGenerate: async ({ prompt }) => {
      const last = prompt.at(-1);
      for (const part of last?.role === "tool" ? last.content : []) {
        if (part.type === "tool-result") calls.answer(part.toolCallId, JSON.stringify(part.output));
      }
      const content = calls.start(JSON.stringify(prompt)).map(({ id, call }) => ({
        type: "tool-call" as const,
        toolCallId: id,
        toolName: call.name,
        input: JSON.stringify(call.input),
      }));
      return {
        content: content.length > 0 ? content : [{ type: "text" as const, text: "Done." }],
        finishReason: { unified: content.length > 0 ? "tool-calls" : "stop", raw: undefined },
        usage: {
          inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
          outputTokens: { total: 1, text: 1, reasoning: 0 },
        },
        warnings: [],
      };
    },
  });
  return llmOf(async ({ system, messages, tools, stopWhen, context }) => {
    const { text, finishReason, usage, steps } = await generateText({
      model,
      system,
      messages: messages ?? [],
      tools,
      stopWhen,
      maxRetries: 0,
      experimental_context: context,
    });
    return { text, toolCalls: [], finishReason, usage, steps: steps.length };
  });
};

const throughCodexApi: Route = (scripted) => {
  const calls = new CallsInFlight(scripted);
  vi.mocked(codexResponses).mockImplementation(async ({ messages }) => {
    const last = messages.at(-1);
    for (const part of last?.role === "tool" ? last.content : []) {
      if (part.type === "tool-result" && part.output.type === "text") {
        calls.answer(part.toolCallId, part.output.value);
      }
    }
    const toolCalls = calls
      .start(JSON.stringify(messages))
      .map(({ id, call }) => ({ id, name: call.name, arguments: call.input }));
    const usage = { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2 };
    const stopReason = toolCalls.length > 0 ? "toolUse" : "stop";
    return { text: "Done.", toolCalls, usage, stopReason } as Awaited<
      ReturnType<typeof codexResponses>
    >;
  });
  return llmOf((opts) =>
    codexGenerateText(
      { ...opts, modelId: "gpt-5.4", profileName: "p", stepLimit: opts.maxSteps },
      { getAccessToken: async () => "token", classifyFailure: () => "unknown" },
    ),
  );
};

const throughClaudeCode: Route = (scripted) =>
  llmOf((opts) => generateThroughClaudeCli(scripted, opts));

const throughCodexApp: Route = (scripted) =>
  llmOf((opts) => generateThroughCodexApp(scripted, opts));

export const FLUSH_ROUTES = [
  { route: "the AI SDK", llmFor: throughAiSdk },
  { route: "the Codex API", llmFor: throughCodexApi },
  { route: "Claude Code", llmFor: throughClaudeCode },
  { route: "the Codex app", llmFor: throughCodexApp },
] as const;
