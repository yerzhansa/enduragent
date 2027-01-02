import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { SELF_TEST_QUESTION, SELF_TEST_SCRIPTED_ANSWER } from "@enduragent/coach-contract";

const SYNTHETIC_MODEL_KEY = "synthetic-packaged-self-test";
const MODEL_ENVIRONMENT_NAME = /^LLM_|_API_KEY$/u;

export type ScriptedReply = string | null;

interface ReceivedRequest {
  readonly path: string | undefined;
  readonly authorization: string | undefined;
  readonly body: unknown;
}

export interface ScriptedModel {
  readonly baseUrl: string;
  requestCount(): number;
  assertOneQuestion(): void;
  close(): Promise<void>;
}

function record(value: unknown): Readonly<Record<string, unknown>> | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function answer(response: ServerResponse, model: string, reply: string, stream: boolean): void {
  const common = { id: "chatcmpl-self-test", created: 902_000_000, model };
  if (!stream) {
    response.writeHead(200, { "content-type": "application/json" });
    response.end(
      JSON.stringify({
        ...common,
        object: "chat.completion",
        choices: [
          { index: 0, message: { role: "assistant", content: reply }, finish_reason: "stop" },
        ],
        usage: { prompt_tokens: 8, completion_tokens: 4, total_tokens: 12 },
      }),
    );
    return;
  }
  const chunk = (delta: object, finishReason: string | null) =>
    `data: ${JSON.stringify({
      ...common,
      object: "chat.completion.chunk",
      choices: [{ index: 0, delta, finish_reason: finishReason }],
    })}\n\n`;
  response.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
  response.write(chunk({ role: "assistant", content: reply }, null));
  response.write(chunk({}, "stop"));
  response.end("data: [DONE]\n\n");
}

function parsed(text: string): unknown {
  try {
    return JSON.parse(text === "" ? "{}" : text);
  } catch {
    return undefined;
  }
}

export async function startScriptedModel(
  reply: ScriptedReply = SELF_TEST_SCRIPTED_ANSWER,
): Promise<ScriptedModel> {
  const received: ReceivedRequest[] = [];
  const server = createServer((request: IncomingMessage, response: ServerResponse) => {
    let text = "";
    request.setEncoding("utf8");
    request.on("data", (chunk: string) => {
      text += chunk;
    });
    request.on("end", () => {
      const body = parsed(text);
      received.push({ path: request.url, authorization: request.headers.authorization, body });
      if (reply === null) {
        response.destroy();
        return;
      }
      const fields = record(body);
      const model = typeof fields?.model === "string" ? fields.model : "";
      answer(response, model, reply, fields?.stream === true);
    });
  });
  await new Promise<void>((ready, failed) => {
    server.once("error", failed);
    server.listen(0, "127.0.0.1", () => ready());
  });
  const { port } = server.address() as AddressInfo;
  return {
    baseUrl: `http://127.0.0.1:${String(port)}`,
    requestCount: () => received.length,
    assertOneQuestion() {
      if (received.length !== 1) {
        throw new Error(`scripted model got ${String(received.length)} requests, expected 1`);
      }
      const [only] = received;
      const body = record(only?.body);
      const messages = Array.isArray(body?.messages) ? body.messages : [];
      const message = record(messages[0]);
      if (
        only?.path !== "/chat/completions" ||
        only.authorization !== `Bearer ${SYNTHETIC_MODEL_KEY}` ||
        body === undefined ||
        Object.hasOwn(body, "tools") ||
        messages.length !== 1 ||
        message?.role !== "user" ||
        message.content !== SELF_TEST_QUESTION
      ) {
        throw new Error("scripted model request was not the one self-test question");
      }
    },
    async close() {
      server.closeAllConnections();
      await new Promise<void>((closed) => server.close(() => closed()));
    },
  };
}

export function scriptedModelConfig(athleteHome: string, baseUrl: string): string {
  return [
    "data_source: store",
    `data_dir: ${JSON.stringify(athleteHome)}`,
    "llm:",
    "  provider: deepseek",
    "  model: deepseek-v4-flash",
    `  api_key: ${JSON.stringify(SYNTHETIC_MODEL_KEY)}`,
    `  base_url: ${JSON.stringify(baseUrl)}`,
    "intervals:",
    "  api_key: ''",
    "  athlete_id: '0'",
    "session:",
    "  timezone: UTC",
    "",
  ].join("\n");
}

export function assertNoModelEnvironment(
  environment: Readonly<Record<string, string | undefined>>,
): void {
  const names = Object.keys(environment).filter(
    (name) => environment[name] !== undefined && MODEL_ENVIRONMENT_NAME.test(name.toUpperCase()),
  );
  if (names.length > 0) throw new Error("the app environment names a model or a provider key");
}

export function selfTestFailureCode(stdout: string): string {
  try {
    const code: unknown = JSON.parse(stdout).error.code;
    return typeof code === "string" && /^[A-Z_]{1,64}$/u.test(code) ? code : "unknown";
  } catch {
    return "unknown";
  }
}
