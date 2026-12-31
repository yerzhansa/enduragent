import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { query } from "@anthropic-ai/claude-agent-sdk";
import { MockLanguageModelV3 } from "ai/test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Memory } from "../../core/src/memory/store.js";
import { DEFAULT_MODELS, LLM_PROVIDERS, type LlmProvider } from "../../core/src/runtime-config.js";
import { startAppServer } from "../src/agent/codex-agent/session.js";
import { codexResponses } from "../src/agent/codex/responses.js";
import { runMemoryFlush } from "../src/agent/memory-flush.js";
import { buildAiSdkModel } from "../src/ai-sdk-model.js";
import type { ModelTransport } from "../src/host-ports.js";
import { LLM } from "../src/llm.js";
import { fixedClaudeWorkingArea } from "./claude-cli/helpers/working-area.js";
import { llmTestPorts } from "./helpers/base-agent-config.js";
import { testModelProfiles } from "./helpers/model-profiles.js";
import {
  claudeProgram,
  codexProgram,
  type ProgramModel,
} from "./helpers/offered-tools-programs.js";

vi.mock("@anthropic-ai/claude-agent-sdk", async (original) => ({
  ...(await original<object>()),
  query: vi.fn(),
}));
vi.mock("../src/agent/claude-cli/probe.js", async (original) => ({
  ...(await original<object>()),
  ensureClaudeCliReady: async () => ({ binaryPath: "/stand-in/claude" }),
}));
vi.mock("../src/agent/codex-agent/probe.js", async (original) => ({
  ...(await original<object>()),
  ensureCodexAgentReady: async () => ({
    status: "ready",
    binaryPath: "/stand-in/codex",
    foreignServers: [],
  }),
}));
vi.mock("../src/agent/codex-agent/session.js", async (original) => ({
  ...(await original<object>()),
  startAppServer: vi.fn(),
}));
vi.mock("../src/agent/codex/responses.js", () => ({ codexResponses: vi.fn() }));
vi.mock("../src/ai-sdk-model.js", async (original) => ({
  ...(await original<object>()),
  buildAiSdkModel: vi.fn(),
}));

const SECTION = "medical-history";
const FACT = "- Allergic to ibuprofen (athlete, 1998-03-02)";
const SAVE = { name: "memory_write", input: { section: SECTION, content: FACT } };

const savesTheFact: ProgramModel = () => ({ calls: [SAVE], text: "Saved." });

const savesThroughTheAiSdk = (): MockLanguageModelV3 =>
  new MockLanguageModelV3({
    doGenerate: async ({ prompt, tools }) => {
      const saves =
        prompt.at(-1)?.role !== "tool" && tools?.some(({ name }) => name === SAVE.name) === true;
      return {
        content: saves
          ? [
              {
                type: "tool-call" as const,
                toolCallId: "call-1",
                toolName: SAVE.name,
                input: JSON.stringify(SAVE.input),
              },
            ]
          : [{ type: "text" as const, text: "Saved." }],
        finishReason: { unified: saves ? "tool-calls" : "stop", raw: undefined },
        usage: {
          inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
          outputTokens: { total: 1, text: 1, reasoning: 0 },
        },
        warnings: [],
      };
    },
  });

function savesThroughTheCodexApi(): typeof codexResponses {
  return async ({ messages, tools }) => {
    const offered = JSON.stringify(tools ?? []).includes(SAVE.name);
    const saves = messages.at(-1)?.role !== "tool" && offered;
    return {
      text: "Saved.",
      toolCalls: saves ? [{ id: "call-1", name: SAVE.name, arguments: SAVE.input }] : [],
      usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2 },
      stopReason: saves ? "toolUse" : "stop",
    } as unknown as Awaited<ReturnType<typeof codexResponses>>;
  };
}

let root: string;
let memory: Memory;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "memory-save-provider-"));
  memory = new Memory(root);
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  vi.mocked(buildAiSdkModel).mockImplementation(savesThroughTheAiSdk);
  vi.mocked(codexResponses).mockImplementation(savesThroughTheCodexApi());
  vi.mocked(query).mockImplementation(claudeProgram(savesTheFact).query);
  vi.mocked(startAppServer).mockImplementation(codexProgram(savesTheFact).startSession);
});

afterEach(() => {
  vi.restoreAllMocks();
  rmSync(root, { recursive: true, force: true });
});

const offersNoTools = (route: ModelTransport): ModelTransport => ({
  generate: (request) =>
    route.generate({ ...request, options: { ...request.options, tools: undefined } }),
});

function saveMemory(provider: LlmProvider, decorate = (route: ModelTransport) => route) {
  const model = DEFAULT_MODELS[provider];
  const llm = new LLM(
    {
      dataSource: "platform",
      llm: {
        provider,
        model,
        apiKey: "obviously-fake-key",
        claudeCli: {
          enabled: true,
          billing: "subscription",
          cursorStorePath: join(root, "claude-cli-sessions.json"),
        },
        codexAgent: { enabled: true },
      },
      session: {
        historyTokenBudgetRatio: 0.3,
        idleMinutes: 0,
        dailyResetHour: 4,
        resetArchiveRetentionDays: 0,
        timezone: "",
      },
      models: testModelProfiles({ provider, chat: model }),
      contextWindowTokens: 200_000,
      compactContextWindowTokens: 200_000,
    },
    {
      ...llmTestPorts(),
      claudeWorkingArea: fixedClaudeWorkingArea("/stand-in"),
      modelTransportDecorator: decorate,
    },
  );
  return runMemoryFlush({
    llm,
    messages: [{ role: "user", content: "I am allergic to ibuprofen." }],
    memory,
    memorySections: [{ name: SECTION, description: "Allergies and medication" }],
  });
}

describe.each(LLM_PROVIDERS)("the memory save with %s", (provider) => {
  it("puts a new fact into memory", async () => {
    expect(await saveMemory(provider)).toMatchObject({ writes: 1 });
    expect(memory.readSection(SECTION)).toContain(FACT);
  });

  it("is not done when the AI was offered no tools", async () => {
    await expect(saveMemory(provider, offersNoTools)).rejects.toThrow(
      "The memory save got no tools to save with: memory_write, ledger_append",
    );
  });
});
