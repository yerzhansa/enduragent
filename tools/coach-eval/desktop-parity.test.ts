import { asSchema, type ToolSet } from "ai";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ModelTransport, ModelTransportRequest } from "@enduragent/engine";
import type { GenerateResult } from "@enduragent/engine/sport";
import { openOldDesktopHome } from "../../packages/coach/tests/helpers/old-desktop-homes.js";
import { SYSTEM_PROMPT_CACHE_BOUNDARY } from "../../packages/engine/src/agent/system-prompt.js";
import { WORKOUT_CASES } from "./desktop-cases.js";
import { runDesktopEval } from "./desktop-eval.js";

const ENVIRONMENT_KEYS = [
  "ANTHROPIC_API_KEY",
  "OPENAI_API_KEY",
  "OPENROUTER_API_KEY",
  "LLM_API_KEY",
  "LLM_PROVIDER",
  "LLM_MODEL",
  "INTERVALS_API_KEY",
  "TELEGRAM_BOT_TOKEN",
];
const heading = (section: string): string => section.split("\n", 1)[0] ?? "";
const MESSAGE = "Plan an easy ride for Thursday.";
const ATHLETE_DATA = "# Athlete Context";
const TRAINING_CONTEXT = "# Training context";

interface Offered {
  readonly tools: Record<string, { readonly description?: string; readonly schema: unknown }>;
  readonly stable: readonly string[];
  readonly volatile: readonly string[];
}

const sections = (text: string): string[] =>
  text
    .split(/\n---\n/u)
    .map((section) => section.trim())
    .filter((section) => section !== "");

function offered(request: ModelTransportRequest): Offered {
  const tools: ToolSet = request.options.tools ?? {};
  const [stable = "", volatile = ""] = (request.options.system ?? "").split(
    SYSTEM_PROMPT_CACHE_BOUNDARY,
  );
  return {
    tools: Object.fromEntries(
      Object.entries(tools).map(([name, tool]) => [
        name,
        { description: tool.description, schema: asSchema(tool.inputSchema).jsonSchema },
      ]),
    ),
    stable: sections(stable),
    volatile: sections(volatile)
      .filter((section) => !section.startsWith(ATHLETE_DATA))
      .map((section) => (section.startsWith(TRAINING_CONTEXT) ? TRAINING_CONTEXT : section)),
  };
}

async function desktopChat(): Promise<Offered> {
  let seen: Offered | undefined;
  const home = await openOldDesktopHome("reply-running", {
    reply: async (request) => {
      if (request.options.caller === "chat") seen ??= offered(request);
      return "Ride easy.";
    },
  });
  try {
    await home.coach.engine.chat({ chatId: "desktop", message: MESSAGE });
  } finally {
    await home.close();
  }
  if (seen === undefined) throw new Error("The desktop Chat asked no model.");
  return seen;
}

async function evalRequests(messages: readonly string[]): Promise<ModelTransportRequest[]> {
  const requests: ModelTransportRequest[] = [];
  const transport: ModelTransport = {
    generate: async (request): Promise<GenerateResult> => {
      if (request.options.caller === "chat") requests.push(request);
      return {
        text: "Ride easy.",
        toolCalls: [],
        finishReason: "stop",
        steps: 1,
        usage: {
          inputTokens: 10,
          outputTokens: 10,
          totalTokens: 20,
          inputTokenDetails: { noCacheTokens: 10, cacheReadTokens: 0, cacheWriteTokens: 0 },
          outputTokenDetails: { textTokens: 10, reasoningTokens: 0 },
        },
        providerReportedCostUsd: 0,
      };
    },
  };
  const [first] = WORKOUT_CASES;
  if (first === undefined) throw new Error("no workout case");
  await runDesktopEval({
    model: "test/model",
    apiKey: "test-placeholder",
    maxUsd: 1,
    cases: [{ ...first, turns: messages.map((message) => ({ message, expect: [] })) }],
    transport,
  });
  return requests;
}

describe("the desktop eval offers what the desktop Chat offers (SC-008)", () => {
  beforeEach(() => {
    for (const key of ENVIRONMENT_KEYS) vi.stubEnv(key, undefined);
    vi.useFakeTimers({ toFake: ["Date"], now: Date.parse("1998-03-03T10:30:00.000Z") });
    vi.stubGlobal("fetch", () => {
      throw new Error("This test uses no network.");
    });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("has the same tools, tool texts, soul, skills and prompt sections", async () => {
    const app = await desktopChat();
    const [request] = await evalRequests([MESSAGE]);
    if (request === undefined) throw new Error("The desktop eval asked no model.");
    const evaluated = offered(request);
    expect(Object.keys(evaluated.tools).sort()).toEqual(Object.keys(app.tools).sort());
    expect(evaluated.tools).toEqual(app.tools);
    expect(evaluated.stable.map(heading)).toEqual(app.stable.map(heading));
    expect(evaluated.stable).toEqual(app.stable);
    expect(evaluated.volatile).toEqual(app.volatile);
  });

  it("gives the Coach the first turn again in the second, as the desktop timeline does", async () => {
    const [, second] = await evalRequests([MESSAGE, "Make it 50 minutes."]);
    expect(JSON.stringify(second?.options.messages)).toContain(MESSAGE);
  });
});
