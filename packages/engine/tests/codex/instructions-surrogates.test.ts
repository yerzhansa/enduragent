import { afterEach, describe, expect, it, vi } from "vitest";
import type { EngineConfig } from "../../src/host-ports.js";
import { LLM } from "../../src/llm.js";
import { llmTestPorts } from "../helpers/base-agent-config.js";
import { testModelProfiles } from "../helpers/model-profiles.js";

const LONE_HIGH = "\uD800";
const LONE_LOW = "\uDC00";
const UNPAIRED = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/u;

afterEach(() => {
  vi.unstubAllGlobals();
});

function codexToken(): string {
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const claims = { "https://api.openai.com/auth": { chatgpt_account_id: "acct_test" } };
  return `${encode({ alg: "none", typ: "JWT" })}.${encode(claims)}.sig`;
}

function codexConfig(): EngineConfig {
  return {
    dataSource: "platform",
    llm: { provider: "openai-codex", model: "gpt-5.4", apiKey: "", authProfile: "openai-codex" },
    session: {
      historyTokenBudgetRatio: 0.3,
      idleMinutes: 0,
      dailyResetHour: 4,
      resetArchiveRetentionDays: 0,
      timezone: "",
    },
    models: testModelProfiles({
      provider: "openai-codex",
      chat: "gpt-5.4",
      chatContextWindowTokens: 272_000,
    }),
    contextWindowTokens: 272_000,
    compactContextWindowTokens: 272_000,
  };
}

async function codexWireBody(input: {
  readonly system: string;
  readonly messages: { role: "system" | "user"; content: string }[];
}): Promise<{ instructions: string; inputText: string }> {
  let raw: string | undefined;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      raw = String(init?.body);
      throw new Error("wire body captured");
    }),
  );
  const llm = new LLM(codexConfig(), {
    ...llmTestPorts(),
    getAccessToken: async () => codexToken(),
  });
  await llm
    .generate({ system: input.system, messages: input.messages, caller: "chat" })
    .catch(() => undefined);
  if (raw === undefined) throw new Error("no request was sent");
  const body = JSON.parse(raw) as {
    instructions: string;
    input: { content: { text: string }[] }[];
  };
  return {
    instructions: body.instructions,
    inputText: body.input.flatMap((item) => item.content.map((part) => part.text)).join("\n"),
  };
}

describe("Codex instructions and unpaired surrogates", () => {
  it("strips a lone surrogate from a system message folded into the instructions", async () => {
    const { instructions, inputText } = await codexWireBody({
      system: "You are a coach.",
      messages: [
        { role: "system", content: `Memory note ${LONE_HIGH} cut mid-emoji.` },
        { role: "user", content: `Hello ${LONE_HIGH} coach.` },
      ],
    });

    expect(instructions).toContain("You are a coach.");
    expect(instructions).toContain("Memory note  cut mid-emoji.");
    expect(UNPAIRED.test(instructions)).toBe(false);
    expect(inputText).toBe("Hello  coach.");
  });

  it("strips a lone surrogate from the base system prompt", async () => {
    const { instructions } = await codexWireBody({
      system: `You are a coach ${LONE_LOW} for cyclists.`,
      messages: [{ role: "user", content: "Hello coach." }],
    });

    expect(instructions).toBe("You are a coach  for cyclists.");
  });

  it("keeps a whole emoji pair in the instructions", async () => {
    const { instructions } = await codexWireBody({
      system: "You are a coach.",
      messages: [
        { role: "system", content: "Memory note 🚴 ride." },
        { role: "user", content: "Hello coach." },
      ],
    });

    expect(instructions).toContain("Memory note 🚴 ride.");
    expect(UNPAIRED.test(instructions)).toBe(false);
  });
});
