import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { ChatStateSchema, isKeylessProvider, type LlmProvider } from "@enduragent/coach-contract";
import { DEFAULT_MODELS, loadConfig } from "@enduragent/core";
import { afterEach, describe, expect, it, vi } from "vitest";
import { parseChatQueueRecord } from "../../core/src/agent/chat-queue-record.js";
import { NO_AI } from "./helpers/live-chat.js";
import { firstState, OLD_DESKTOP_HOMES, openOldDesktopHome } from "./helpers/old-desktop-homes.js";

const FIXTURES = resolve(import.meta.dirname, "fixtures/old-desktop-home");

const OLD_PROVIDERS = [
  "anthropic",
  "openai",
  "google",
  "openai-codex",
  "claude-cli",
  "codex-agent",
  "deepseek",
  "qwen",
  "minimax",
  "kimi",
  "zai",
  "openrouter",
] as const satisfies readonly LlmProvider[];

const ENVIRONMENT = [
  "LLM_PROVIDER",
  "LLM_MODEL",
  "LLM_BASE_URL",
  "LLM_API_KEY",
  "ANTHROPIC_API_KEY",
  "OPENAI_API_KEY",
  "GOOGLE_GENERATIVE_AI_API_KEY",
  "DEEPSEEK_API_KEY",
  "ALIBABA_API_KEY",
  "MINIMAX_API_KEY",
  "MOONSHOT_API_KEY",
  "ZAI_API_KEY",
  "OPENROUTER_API_KEY",
  "ENDURAGENT_CLAUDE_CLI_DISABLED",
];

const cleanups: (() => void)[] = [];

afterEach(() => {
  vi.unstubAllEnvs();
  for (const cleanup of cleanups.splice(0).reverse()) cleanup();
});

function queueFile(home: (typeof OLD_DESKTOP_HOMES)[number]): Record<string, unknown> {
  const directory = join(FIXTURES, home, "chat-queues");
  const [file] = readdirSync(directory);
  if (file === undefined) throw new Error(`no queue file in ${home}`);
  return JSON.parse(readFileSync(join(directory, file), "utf8")) as Record<string, unknown>;
}

function withHold(provider: string) {
  return {
    ...queueFile("waiting"),
    hold: { kind: "ai-failed", errorKind: "billing", provider, access: "fingerprint-1998" },
  };
}

function configDir(provider: LlmProvider): string {
  const directory = mkdtempSync(join(tmpdir(), "free-coach-old-config-"));
  cleanups.push(() => rmSync(directory, { recursive: true, force: true }));
  const key = isKeylessProvider(provider) ? "" : `  api_key: synthetic-key-${provider}\n`;
  const lane = provider === "codex-agent" ? "  codex_agent:\n    enabled: true\n" : "";
  writeFileSync(
    join(directory, "config.yaml"),
    `llm:\n  provider: ${provider}\n  model: ${DEFAULT_MODELS[provider]}\n${key}${lane}`,
  );
  return directory;
}

function loadSelection(provider: LlmProvider) {
  for (const name of ENVIRONMENT) vi.stubEnv(name, undefined);
  const { llm } = loadConfig(configDir(provider));
  return { provider: llm.provider, model: llm.model, apiKey: llm.apiKey };
}

describe("data saved before Free Coach", () => {
  it.each(OLD_DESKTOP_HOMES)("the %s home opens in the coach process unchanged", async (name) => {
    const before = queueFile(name);
    const old = await openOldDesktopHome(name, { llm: NO_AI });
    try {
      const state = await firstState(old.chat);
      expect(ChatStateSchema.parse(state)).toEqual(state);
      expect(state.migration).toBe("ready");
    } finally {
      await old.close();
    }
    expect(queueFile(name)).toEqual(before);
    expect(() => parseChatQueueRecord(before)).not.toThrow();
  });

  it.each(OLD_PROVIDERS)("a queue file held for %s still parses", (provider) => {
    expect(parseChatQueueRecord(withHold(provider)).hold).toEqual({
      kind: "ai-failed",
      errorKind: "billing",
      provider,
      access: "fingerprint-1998",
    });
  });

  it("a queue file held for Free Coach parses", () => {
    expect(parseChatQueueRecord(withHold("enduragent-free")).hold).toMatchObject({
      provider: "enduragent-free",
    });
  });

  it.each(OLD_PROVIDERS)("a config.yaml for %s loads the same lane, model and key", (provider) => {
    expect(loadSelection(provider)).toEqual({
      provider,
      model: DEFAULT_MODELS[provider],
      apiKey: isKeylessProvider(provider) ? "" : `synthetic-key-${provider}`,
    });
  });

  it("a config.yaml for Free Coach loads its model and key", () => {
    expect(loadSelection("enduragent-free")).toEqual({
      provider: "enduragent-free",
      model: DEFAULT_MODELS["enduragent-free"],
      apiKey: "synthetic-key-enduragent-free",
    });
  });
});
