import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { TEST_CREDITS_PER_USD, type FakeFreeCoachAccount } from "./fake-credits-service.js";

/** Made-up prices in USD per token, seeded as the model data of every Free Coach model. */
export const FREE_COACH_TEST_PRICES = { prompt: "0.000002", completion: "0.00001" } as const;
export const FREE_COACH_REPLY = "Keep Saturday's ride easy and steady.";
export const OWN_AI_REPLY = "Noted, an easy hour it is.";
/** The largest reply OpenRouter assumes when a request carries no `max_tokens`. */
export const MODEL_MAX_COMPLETION = 65_536;

export const OPENROUTER_REFUSALS = {
  noCredits: { status: 402, body: { error: { code: 402, message: "Insufficient credits" } } },
  keyLimit: {
    status: 403,
    body: {
      error: {
        code: 403,
        message: "Key limit exceeded",
        metadata: { limit_source: "openrouter_key_limit" },
      },
    },
  },
  guardrail: {
    status: 403,
    body: { error: { code: 403, message: "Request blocked by a guardrail" } },
  },
  modelGone: {
    status: 404,
    body: { error: { code: 404, message: "No endpoints found for this model" } },
  },
} as const;

export type ChatScript =
  | { readonly kind: "reply"; readonly text?: string; readonly costUsd?: number }
  | { readonly kind: "refuse"; readonly status: number; readonly body: object }
  | { readonly kind: "hold"; readonly until: Promise<void> };

export type KeyScript = { readonly credits: number } | { readonly usd: number } | 401 | 503;

export interface OpenRouterRequest {
  readonly method: string;
  readonly path: string;
  readonly authorization: string | undefined;
  readonly body: string;
}

export interface SentChat {
  readonly path: string;
  readonly freeCoach: boolean;
  readonly turn: boolean;
  readonly key: string | undefined;
  readonly body: Record<string, unknown>;
  readonly answered: number;
}

export interface FakeOpenRouter {
  /** The Free Coach base URL, as main applies it in acceptance mode. */
  readonly baseUrl: string;
  /** A base URL for an own-AI lane; it answers every chat request. */
  readonly ownAiBaseUrl: string;
  readonly requests: OpenRouterRequest[];
  readonly chats: SentChat[];
  /** Scripted answers for the next Free Coach chat turns (requests that carry tools). */
  readonly turns: ChatScript[];
  /** Scripted answers for the next `GET /key` reads of a live key. */
  readonly keyReads: KeyScript[];
  /** Scripted answers for the next own-AI chat turns. */
  readonly ownTurns: ChatScript[];
  /** Answers `402` when the balance cannot pay for the request (P1-2). */
  afford: boolean;
  freeCoachTurns(): SentChat[];
  keyReadCount(): number;
  close(): Promise<void>;
}

async function bodyOf(request: IncomingMessage): Promise<string> {
  const parts: Buffer[] = [];
  for await (const part of request) parts.push(part as Buffer);
  return Buffer.concat(parts).toString("utf8");
}

function json(response: ServerResponse, status: number, body: unknown): void {
  response.writeHead(status, { "content-type": "application/json" });
  response.end(JSON.stringify(body));
}

function bearer(request: IncomingMessage): string | undefined {
  return request.headers.authorization?.replace(/^Bearer /u, "");
}

function reply(model: string, text: string, costUsd: number, stream: boolean): string {
  const base = { id: "gen-synthetic", created: 899_000_000, model };
  const usage = { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15, cost: costUsd };
  if (!stream) {
    return JSON.stringify({
      ...base,
      object: "chat.completion",
      choices: [{ index: 0, message: { role: "assistant", content: text }, finish_reason: "stop" }],
      usage,
    });
  }
  const chunk = (value: object): string =>
    `data: ${JSON.stringify({ ...base, object: "chat.completion.chunk", ...value })}\n\n`;
  return [
    chunk({ choices: [{ index: 0, delta: { role: "assistant", content: text } }] }),
    chunk({ choices: [{ index: 0, delta: {}, finish_reason: "stop" }] }),
    chunk({ choices: [], usage }),
    "data: [DONE]\n\n",
  ].join("");
}

function anthropicReply(model: string, text: string, stream: boolean): string {
  const usage = { input_tokens: 10, output_tokens: 1 };
  const message = { id: "msg_synthetic", type: "message", role: "assistant", model };
  if (!stream) {
    return JSON.stringify({
      ...message,
      content: [{ type: "text", text }],
      stop_reason: "end_turn",
      stop_sequence: null,
      usage,
    });
  }
  const event = (type: string, data: object): string =>
    `event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`;
  return [
    event("message_start", {
      message: { ...message, content: [], stop_reason: null, stop_sequence: null, usage },
    }),
    event("content_block_start", { index: 0, content_block: { type: "text", text: "" } }),
    event("content_block_delta", { index: 0, delta: { type: "text_delta", text } }),
    event("content_block_stop", { index: 0 }),
    event("message_delta", {
      delta: { stop_reason: "end_turn", stop_sequence: null },
      usage: { output_tokens: 1 },
    }),
    event("message_stop", {}),
  ].join("");
}

function requestCostUsd(raw: string, body: Record<string, unknown>): number {
  const promptTokens = Math.ceil(raw.length / 4);
  const output = typeof body.max_tokens === "number" ? body.max_tokens : MODEL_MAX_COMPLETION;
  return (
    promptTokens * Number(FREE_COACH_TEST_PRICES.prompt) +
    output * Number(FREE_COACH_TEST_PRICES.completion)
  );
}

/** OpenRouter on loopback: Free Coach chat, `GET /key` and model data, plus a plain own-AI lane. */
export async function startFakeOpenRouter(account: FakeFreeCoachAccount): Promise<FakeOpenRouter> {
  const requests: OpenRouterRequest[] = [];
  const chats: SentChat[] = [];
  const turns: ChatScript[] = [];
  const keyReads: KeyScript[] = [];
  const ownTurns: ChatScript[] = [];
  const state = { afford: true };

  const answerChat = async (
    request: IncomingMessage,
    raw: string,
    response: ServerResponse,
    freeCoach: boolean,
  ): Promise<void> => {
    const body = JSON.parse(raw === "" ? "{}" : raw) as Record<string, unknown>;
    const model = typeof body.model === "string" ? body.model : "";
    const turn = Array.isArray(body.tools) && body.tools.length > 0;
    const key = bearer(request);
    const stream = body.stream === true;
    const record = (answered: number): void => {
      chats.push({ path: request.url ?? "", freeCoach, turn, key, body, answered });
    };
    const ownScript = !freeCoach && turn ? ownTurns.shift() : undefined;
    if (ownScript?.kind === "refuse") {
      record(ownScript.status);
      json(response, ownScript.status, ownScript.body);
      return;
    }
    if (!freeCoach) {
      record(200);
      response.writeHead(200, {
        "content-type": stream ? "text/event-stream" : "application/json",
      });
      const text = turn || stream ? OWN_AI_REPLY : "null";
      response.end(
        request.url?.endsWith("/messages") === true
          ? anthropicReply(model, text, stream)
          : reply(model, text, 0, stream),
      );
      return;
    }
    if (!account.live(key)) {
      record(401);
      json(response, 401, { error: { code: 401, message: "User not found." } });
      return;
    }
    let script = turn ? turns.shift() : undefined;
    if (script?.kind === "hold") {
      await script.until;
      script = turns.shift();
    }
    if (script?.kind === "refuse") {
      record(script.status);
      json(response, script.status, script.body);
      return;
    }
    if (state.afford && account.balanceUsd < requestCostUsd(raw, body)) {
      record(402);
      json(response, 402, OPENROUTER_REFUSALS.noCredits.body);
      return;
    }
    const costUsd = script?.kind === "reply" ? (script.costUsd ?? 0) : 0;
    account.balanceUsd = Math.max(0, account.balanceUsd - costUsd);
    record(200);
    response.writeHead(200, { "content-type": stream ? "text/event-stream" : "application/json" });
    const text = script?.kind === "reply" ? (script.text ?? FREE_COACH_REPLY) : FREE_COACH_REPLY;
    response.end(reply(model, turn || stream ? text : "null", costUsd, stream));
  };

  const answerKey = (request: IncomingMessage, response: ServerResponse): void => {
    if (!account.live(bearer(request))) {
      json(response, 401, { error: { code: 401, message: "User not found." } });
      return;
    }
    const script = keyReads.shift();
    if (script === 401 || script === 503) {
      json(response, script, { error: { code: script, message: "synthetic refusal" } });
      return;
    }
    const usd =
      script === undefined
        ? account.balanceUsd
        : "usd" in script
          ? script.usd
          : script.credits / TEST_CREDITS_PER_USD;
    json(response, 200, { data: { label: "synthetic", limit_remaining: usd } });
  };

  const answerModel = (path: string, response: ServerResponse): void => {
    const id = decodeURIComponent(path.slice("/api/v1/model/".length));
    json(response, 200, {
      data: { id, architecture: { input_modalities: ["text"] }, pricing: FREE_COACH_TEST_PRICES },
    });
  };

  const server: Server = createServer((request, response) => {
    void (async () => {
      const raw = await bodyOf(request);
      const path = request.url ?? "/";
      const method = request.method ?? "GET";
      requests.push({ method, path, authorization: request.headers.authorization, body: raw });
      if (method === "POST" && (path.endsWith("/chat/completions") || path.endsWith("/messages"))) {
        return answerChat(request, raw, response, path.startsWith("/api/v1/"));
      }
      if (method === "GET" && path === "/api/v1/key") return answerKey(request, response);
      if (method === "GET" && path.startsWith("/api/v1/model/")) {
        return answerModel(path, response);
      }
      if (method === "GET" && path.endsWith("/models")) return json(response, 200, { data: [] });
      json(response, 404, { error: { code: 404, message: "Not found" } });
    })();
  });
  await new Promise<void>((ready) => server.listen(0, "127.0.0.1", ready));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    baseUrl: `${origin}/api/v1`,
    ownAiBaseUrl: `${origin}/own`,
    requests,
    chats,
    turns,
    keyReads,
    ownTurns,
    get afford() {
      return state.afford;
    },
    set afford(value) {
      state.afford = value;
    },
    freeCoachTurns: () => chats.filter((chat) => chat.freeCoach && chat.turn),
    keyReadCount: () => requests.filter(({ path }) => path === "/api/v1/key").length,
    close: () => {
      server.closeAllConnections();
      return new Promise<void>((closed) => server.close(() => closed()));
    },
  };
}
