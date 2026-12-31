import { cyclingSport } from "@enduragent/sport-cycling";
import type { Tool } from "ai";
import { z } from "zod";
import type { Config } from "../../../core/src/config.js";
import type { Memory } from "../../../core/src/memory/store.js";
import { CoachAgent } from "../../src/agent/coach-agent.js";
import type { GenerateOpts, GenerateResult } from "../../src/llm-types.js";
import type { Sport } from "../../src/sport.js";
import { getEffectiveSections } from "../../src/sport/effective-sections.js";
import { createMemoryTools } from "../../src/sport/memory-tools.js";
import { baseAgentConfig } from "./base-agent-config.js";
import { FLUSH_ROUTES } from "./flush-routes.js";
import {
  replyThroughClaudeCli,
  replyThroughCodexApp,
  type ScriptedModel,
  type ScriptedReply,
} from "./scripted-cli-programs.js";

type Answer = (
  model: ScriptedModel,
  opts: GenerateOpts,
  read: (instructions: string) => void,
) => Promise<GenerateResult>;

export interface ChatRoute {
  readonly route: string;
  readonly llm: Config["llm"];
  readonly answer: Answer;
}

const throughAKey =
  ({ llmFor }: (typeof FLUSH_ROUTES)[number]): Answer =>
  (model, opts, readInstructions) => {
    readInstructions(String(opts.system));
    return llmFor(model).generate(opts);
  };

const throughAProgram =
  (run: (reply: ScriptedReply) => Promise<string>): Answer =>
  async (model, { system, tools = {}, messages = [], context = {} }, readInstructions) => {
    const scripted = { model, tools, messages, context: context as object, system };
    const text = await run({ ...scripted, readInstructions });
    const usage = { inputTokens: 1, outputTokens: 1, totalTokens: 2 };
    return {
      text,
      toolCalls: [],
      finishReason: "stop",
      usage,
      steps: 1,
    } as unknown as GenerateResult;
  };

export const API_KEY: ChatRoute = {
  route: "an API key",
  llm: { provider: "anthropic", model: "claude-sonnet-5-6", apiKey: "scripted" },
  answer: throughAKey(FLUSH_ROUTES[0]),
};

export const CODEX_API: ChatRoute = {
  route: "the Codex API",
  llm: {
    provider: "openai-codex",
    model: "gpt-5.4",
    apiKey: "",
    authProfile: "openai-codex",
  },
  answer: throughAKey(FLUSH_ROUTES[1]),
};

export const CODEX_APP: ChatRoute = {
  route: "the Codex app",
  llm: {
    provider: "codex-agent",
    model: "gpt-6-luna",
    apiKey: "",
    codexAgent: { enabled: true, binaryPath: "/scripted/codex" },
  },
  answer: throughAProgram((reply) => replyThroughCodexApp(reply, "0.146.0", 12_000)),
};

export const CLAUDE_CLI: ChatRoute = {
  route: "the Claude CLI",
  llm: {
    provider: "claude-cli",
    model: "haiku",
    apiKey: "",
    claudeCli: { enabled: true, billing: "subscription" },
  },
  answer: throughAProgram((reply) => replyThroughClaudeCli(reply)),
};

const sport: Sport = {
  ...cyclingSport,
  tools: ({ memory, tz }) => {
    const tools = createMemoryTools(memory, getEffectiveSections(cyclingSport), { tz });
    return (["memory_read", "memory_write"] as const).map((name) => ({
      name,
      description: tools[name].description ?? "",
      inputSchema: z.unknown(),
      tool: tools[name] as Tool,
    }));
  },
};

export async function chatThrough(
  { llm, answer }: ChatRoute,
  { root, memory }: { readonly root: string; readonly memory: Memory },
  model: ScriptedModel,
  chatId = "chat-1",
): Promise<string> {
  let instructions = "";
  const agent = new CoachAgent(sport, {
    ...baseAgentConfig(root, llm),
    memory,
    modelTransportDecorator: () => ({
      generate: ({ options }) => answer(model, options, (text) => void (instructions = text)),
    }),
  });
  await agent.chat(chatId, "Something new happened.");
  return instructions;
}
