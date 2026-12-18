import { afterEach, describe, expect, it, vi } from "vitest";
import { COACH_TEXT_DEFAULT_EFFORT_TOKENS } from "../src/caller-options.js";
import type { EngineConfig } from "../src/host-ports.js";
import { FREE_COACH_MAX_OUTPUT_TOKENS } from "../src/index.js";
import { LLM } from "../src/llm.js";
import { llmTestPorts } from "./helpers/base-agent-config.js";
import {
  OPENROUTER_TEST_BASE_URL,
  openRouterTestConfig,
  stubOpenRouter,
  type SentRequest,
} from "./helpers/openrouter-wire.js";
import { testModelProfiles } from "./helpers/model-profiles.js";

const MODEL = "vendor/free-coach-model";
const SECOND = "vendor/second-model";
const USAGE = { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15, cost: 0.0001 };

afterEach(() => {
  vi.unstubAllGlobals();
});

function freeCoachConfig(): EngineConfig {
  const openRouter = openRouterTestConfig(MODEL, [SECOND]);
  return {
    ...openRouter,
    llm: { ...openRouter.llm, provider: "enduragent-free" },
    models: testModelProfiles({ provider: "enduragent-free", chat: MODEL }),
  };
}

async function sent(config: EngineConfig, caller: "chat" | "coach-text"): Promise<SentRequest> {
  const requests = stubOpenRouter(MODEL, USAGE);
  const llm = new LLM(config, llmTestPorts());
  await llm
    .generate({ prompt: "How should I ride today?", caller })
    .catch((error: unknown) => error);
  const request = requests.at(-1);
  if (request === undefined) throw new Error("no request was sent");
  return request;
}

describe("the Free Coach model on the wire", () => {
  it("asks for zero data retention, no data collection and the lowest price, with usage and no fallback list", async () => {
    const { url, body } = await sent(freeCoachConfig(), "chat");
    expect(url).toBe(`${OPENROUTER_TEST_BASE_URL}/chat/completions`);
    expect(body.model).toBe(MODEL);
    expect(body.provider).toEqual({ zdr: true, data_collection: "deny", sort: "price" });
    expect(body.usage).toEqual({ include: true });
    expect(body).not.toHaveProperty("models");
  });

  it("caps a chat request at the largest reply a Free Coach request asks for", async () => {
    const { body } = await sent(freeCoachConfig(), "chat");
    expect(FREE_COACH_MAX_OUTPUT_TOKENS).toBe(8_192);
    expect(body.max_tokens).toBe(FREE_COACH_MAX_OUTPUT_TOKENS);
  });

  it("keeps the smaller cap of a coach-text request", async () => {
    const { body } = await sent(freeCoachConfig(), "coach-text");
    expect(body.max_tokens).toBe(COACH_TEXT_DEFAULT_EFFORT_TOKENS);
    expect(body.provider).toEqual({ zdr: true, data_collection: "deny", sort: "price" });
  });
});

describe("the OpenRouter lane stays as it was", () => {
  it("sends no provider preferences, keeps its fallback list and sends no cap on chat", async () => {
    const { body } = await sent(openRouterTestConfig(MODEL, [SECOND]), "chat");
    expect(body).not.toHaveProperty("provider");
    expect(body.models).toEqual([SECOND]);
    expect(body.usage).toEqual({ include: true });
    expect(body).not.toHaveProperty("max_tokens");
  });
});
