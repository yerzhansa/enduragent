import { writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";

const CHATGPT_ADDRESS = "https://chatgpt.com/backend-api";
const ACCOUNT = "synthetic-account";
const CONNECTION_CHECK_TEXT = "Reply with OK.";
const ROOT_CHOICES = ["oneOf", "anyOf", "allOf"] as const;

export interface SentTool {
  readonly name: string;
  readonly parameters?: Readonly<Record<string, unknown>>;
}

export interface ChatGptRequest {
  readonly body: string;
  readonly tools: readonly SentTool[];
  readonly refused: boolean;
}

export type RefusalRule = (tools: readonly SentTool[]) => string | null;

export function hasObjectForm({ parameters }: SentTool): boolean {
  return parameters?.type === "object" && !ROOT_CHOICES.some((choice) => choice in parameters);
}

export const refusesFormWithoutObject: RefusalRule = (tools) => {
  const tool = tools.find((sent) => !hasObjectForm(sent));
  return tool === undefined
    ? null
    : `Invalid schema for function '${tool.name}': schema must be a JSON Schema of 'type: "object"', got 'type: "None"'.`;
};

export const refusesEveryTool: RefusalRule = (tools) =>
  tools.length === 0 ? null : "This request cannot be processed with tools.";

function streamedAnswer(model: string, text: string): string {
  const item = { type: "message", id: "msg_synthetic", role: "assistant" };
  const events = [
    { type: "response.created", response: { id: "resp_synthetic", model } },
    { type: "response.output_item.added", output_index: 0, item: { ...item, content: [] } },
    {
      type: "response.content_part.added",
      item_id: item.id,
      part: { type: "output_text", text: "", annotations: [] },
    },
    { type: "response.output_text.delta", item_id: item.id, delta: text },
    {
      type: "response.output_item.done",
      output_index: 0,
      item: { ...item, content: [{ type: "output_text", text, annotations: [] }] },
    },
    {
      type: "response.completed",
      response: {
        id: "resp_synthetic",
        status: "completed",
        usage: { input_tokens: 10, output_tokens: 5, total_tokens: 15 },
      },
    },
  ];
  return events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join("");
}

export class ChatGptStandIn {
  requests: ChatGptRequest[] = [];
  private rule: RefusalRule | null = null;
  private mayAnswer: Promise<void> = Promise.resolve();
  private server: Server | undefined;

  constructor(private readonly reply: string) {}

  refuseWith(rule: RefusalRule | null): void {
    this.rule = rule;
  }

  holdAnswers(): () => void {
    let release = (): void => undefined;
    this.mayAnswer = new Promise<void>((released) => {
      release = released;
    });
    return release;
  }

  requestsWith(text: string): ChatGptRequest[] {
    return this.requests.filter(({ body }) => body.includes(text));
  }

  connectionChecks(): ChatGptRequest[] {
    return this.requestsWith(CONNECTION_CHECK_TEXT);
  }

  environment(): Record<string, string> {
    if (this.server === undefined) throw new Error("the stand-in for ChatGPT is not running");
    const { port } = this.server.address() as AddressInfo;
    return {
      ENDURAGENT_TEST_NETWORK_STAND_INS: JSON.stringify({
        [CHATGPT_ADDRESS]: `http://127.0.0.1:${port}`,
      }),
    };
  }

  async start(): Promise<void> {
    this.requests = [];
    this.rule = null;
    this.mayAnswer = Promise.resolve();
    const server = createServer((request, response) => {
      let body = "";
      request.setEncoding("utf8");
      request.on("data", (chunk: string) => {
        body += chunk;
      });
      request.on("end", async () => {
        if (request.method !== "POST" || !request.url?.endsWith("/codex/responses")) {
          response.writeHead(404, { "content-type": "application/json" }).end("{}");
          return;
        }
        const sent = JSON.parse(body) as { readonly model: string; readonly tools?: SentTool[] };
        const tools = sent.tools ?? [];
        const refusal = this.rule?.(tools) ?? null;
        this.requests.push({ body, tools, refused: refusal !== null });
        await this.mayAnswer;
        if (refusal !== null) {
          response.writeHead(400, { "content-type": "application/json" }).end(
            JSON.stringify({
              error: {
                message: refusal,
                type: "invalid_request_error",
                param: "tools",
                code: "invalid_function_parameters",
              },
            }),
          );
          return;
        }
        response
          .writeHead(200, { "content-type": "text/event-stream" })
          .end(streamedAnswer(sent.model, this.reply));
      });
    });
    await new Promise<void>((ready) => server.listen(0, "127.0.0.1", ready));
    this.server = server;
  }

  async stop(): Promise<void> {
    const { server } = this;
    if (server === undefined) return;
    this.server = undefined;
    server.closeAllConnections();
    await new Promise<void>((closed) => server.close(() => closed()));
  }
}

function syntheticToken(): string {
  const part = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const claims = { "https://api.openai.com/auth": { chatgpt_account_id: ACCOUNT } };
  return [part({ alg: "none", typ: "JWT" }), part(claims), "synthetic"].join(".");
}

export async function writeChatGptSignIn(athleteHome: string): Promise<void> {
  const config = join(athleteHome, "config");
  await writeFile(
    join(config, "config.yaml"),
    [
      "data_source: store",
      `data_dir: ${JSON.stringify(athleteHome)}`,
      "llm:",
      "  provider: openai-codex",
      "  model: gpt-6-luna",
      "  auth_profile: openai-codex",
      "intervals:",
      "  api_key: ''",
      "  athlete_id: '0'",
      "session:",
      "  timezone: UTC",
      "",
    ].join("\n"),
    { mode: 0o600 },
  );
  await writeFile(
    join(config, "auth-profiles.json"),
    JSON.stringify({
      "openai-codex": {
        type: "oauth",
        access: syntheticToken(),
        refresh: "synthetic-refresh",
        expires: Date.now() + 86_400_000,
        accountId: ACCOUNT,
      },
    }),
    { mode: 0o600 },
  );
}
