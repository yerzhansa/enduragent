import { mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TurnEvent } from "@enduragent/coach-contract";
import { cyclingSport } from "@enduragent/sport-cycling";
import { vi } from "vitest";
import type { Config } from "../../../core/src/config.js";
import { engineConfigFromConfig } from "../../../core/src/agent/engine-host-adapter.js";
import { bundledAcceptedCatalog } from "../../../core/src/model-catalog.js";
import type { FreeCoachPort } from "../../src/free-coach-port.js";
import type { EngineHostPorts } from "../../src/host-ports.js";
import { createCoachEngine } from "../../src/index.js";
import type { Sport } from "../../src/sport.js";
import { baseAgentConfig } from "./base-agent-config.js";
import { OPENROUTER_TEST_BASE_URL, streamBody, type SentRequest } from "./openrouter-wire.js";

export const FREE_COACH_TEST_MODEL = "vendor/free-coach-model";
export const CHAT_COMPLETIONS = `${OPENROUTER_TEST_BASE_URL}/chat/completions`;

const directories: string[] = [];

export function removeScriptedEngineHomes(): void {
  vi.unstubAllGlobals();
  for (const directory of directories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
}

export function refusal(status: number, error: Record<string, unknown> = {}): Response {
  return new Response(JSON.stringify({ error: { code: status, message: "refused", ...error } }), {
    status,
    headers: { "content-type": "application/json" },
  });
}

export function reply(model = FREE_COACH_TEST_MODEL, costUsd = 0.0004): Response {
  const usage = { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15, cost: costUsd };
  return new Response(streamBody(model, usage), {
    status: 200,
    headers: { "content-type": "text/event-stream" },
  });
}

export interface ScriptedEngineInput {
  readonly provider: "openrouter" | "enduragent-free";
  readonly model?: string;
  readonly answer: (body: Record<string, unknown>, index: number) => Response;
  readonly freeCoach?: FreeCoachPort;
  readonly fallbackModels?: readonly string[];
}

export function scriptedEngine(input: ScriptedEngineInput) {
  const dataDir = mkdtempSync(join(realpathSync(tmpdir()), "free-coach-engine-"));
  directories.push(dataDir);
  mkdirSync(join(dataDir, "memory"), { recursive: true });
  const base = baseAgentConfig(dataDir);
  const selected: Config = {
    ...base,
    llm: {
      provider: input.provider,
      model: input.model ?? FREE_COACH_TEST_MODEL,
      apiKey: "synthetic-placeholder",
      baseUrl: OPENROUTER_TEST_BASE_URL,
      ...(input.fallbackModels === undefined ? {} : { fallbackModels: input.fallbackModels }),
    },
  };
  let turn = 0;
  const ports: EngineHostPorts = {
    ...base,
    config: engineConfigFromConfig(selected, { catalog: bundledAcceptedCatalog() }),
    randomId: () => `synthetic-turn-${(turn += 1)}`,
    usage: { append: () => undefined },
    ...(input.freeCoach === undefined ? {} : { freeCoach: input.freeCoach }),
  };
  const requests: SentRequest[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      requests.push({
        url: String(url),
        headers: Object.fromEntries(new Headers(init?.headers).entries()),
        body,
      });
      return input.answer(body, requests.length - 1);
    }),
  );
  const engine = createCoachEngine({ sport: cyclingSport as unknown as Sport, ports });
  const chat = async (chatId: string, message = "How should I ride today?") => {
    const events: TurnEvent[] = [];
    const outcome = await engine
      .chat({ chatId, message }, (event) => events.push(event))
      .then(
        (response) => ({ ok: true as const, response }),
        (error: unknown) => ({ ok: false as const, error }),
      );
    const error = events.find((event) => event.type === "error");
    return { outcome, events, error };
  };
  const chatRequests = () => requests.filter(({ url }) => url === CHAT_COMPLETIONS);
  return { engine, chat, requests, chatRequests };
}

export function recordingFreeCoachPort(answers: {
  readonly payment?: "used-up" | "not-enough" | "unavailable";
  readonly model?: "changed" | "unchanged";
}) {
  const calls: { readonly kind: string; readonly value?: unknown }[] = [];
  const port: FreeCoachPort = {
    paymentRequired: async (request) => {
      calls.push({ kind: "payment", value: request });
      return answers.payment ?? "unavailable";
    },
    modelFailed: async (request) => {
      calls.push({ kind: "model", value: request });
      return answers.model ?? "unchanged";
    },
    keyRefused: (refusal) => {
      calls.push({ kind: "key-refused", value: refusal });
    },
    replyFinished: (finished) => {
      calls.push({ kind: "reply", value: finished });
    },
    blockedHold: () => null,
  };
  return { port, calls };
}
