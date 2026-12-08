import { mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { TurnEvent } from "@enduragent/coach-contract";
import { cyclingSport } from "@enduragent/sport-cycling";
import type { Config } from "../../core/src/config.js";
import { engineConfigFromConfig } from "../../core/src/agent/engine-host-adapter.js";
import { bundledAcceptedCatalog } from "../../core/src/model-catalog.js";
import { createCoachEngine } from "../src/index.js";
import type { EngineHostPorts, UsageLedgerLine } from "../src/host-ports.js";
import type { Sport } from "../src/sport.js";
import { baseAgentConfig } from "./helpers/base-agent-config.js";
import { OPENROUTER_TEST_BASE_URL } from "./helpers/openrouter-wire.js";

const DATA_POLICY =
  "No endpoints found matching your data policy (Free model publication). Configure: https://openrouter.ai/settings/privacy";
const CHAT_COMPLETIONS = `${OPENROUTER_TEST_BASE_URL}/chat/completions`;

const dirs: string[] = [];

afterEach(() => {
  vi.unstubAllGlobals();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function refusal(shape: "http-404" | "stream-404"): Response {
  const body = { error: { code: 404, message: DATA_POLICY } };
  if (shape === "http-404") {
    return new Response(JSON.stringify(body), {
      status: 404,
      headers: { "content-type": "application/json" },
    });
  }
  return new Response(`data: ${JSON.stringify(body)}\n\ndata: [DONE]\n\n`, {
    status: 200,
    headers: { "content-type": "text/event-stream" },
  });
}

function freeRouteEngine(shape: "http-404" | "stream-404") {
  const dataDir = mkdtempSync(join(realpathSync(tmpdir()), "openrouter-free-data-policy-"));
  dirs.push(dataDir);
  mkdirSync(join(dataDir, "memory"), { recursive: true });
  const base = baseAgentConfig(dataDir);
  const selected: Config = {
    ...base,
    llm: {
      provider: "openrouter",
      model: "openrouter/free",
      apiKey: "test-placeholder",
      baseUrl: OPENROUTER_TEST_BASE_URL,
    },
  };
  const usage: UsageLedgerLine[] = [];
  const ports: EngineHostPorts = {
    ...base,
    config: engineConfigFromConfig(selected, { catalog: bundledAcceptedCatalog() }),
    randomId: () => "turn-free-data-policy",
    usage: { append: (line) => usage.push(line) },
  };
  const requests: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL | Request) => {
      requests.push(String(input));
      return refusal(shape);
    }),
  );
  const engine = createCoachEngine({ sport: cyclingSport as unknown as Sport, ports });
  return { engine, requests, usage };
}

describe("OpenRouter free route data-policy refusal", () => {
  it.each(["http-404", "stream-404"] as const)(
    "reports a %s once, with its own kind and no retry or fallback request",
    async (shape) => {
      const { engine, requests, usage } = freeRouteEngine(shape);
      const events: TurnEvent[] = [];

      await engine
        .chat({ chatId: "desktop", message: "How should I ride today?" }, (event) => {
          events.push(event);
        })
        .catch(() => undefined);

      expect(requests.filter((url) => url === CHAT_COMPLETIONS)).toHaveLength(1);
      expect(events.find((event) => event.type === "error")).toMatchObject({
        kind: "openrouter-free-data-policy",
        athleteMessage: "Sorry, something went wrong. Please try again.",
      });
      expect(usage.filter((line) => line.kind === "generate")).toMatchObject([
        { model: "openrouter/free", outcome: "error", errorClass: "free_data_policy" },
      ]);
    },
  );
});
