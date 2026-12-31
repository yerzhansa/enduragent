import { createInterface } from "node:readline";
import { PassThrough } from "node:stream";
import { setImmediate as modelThinks, setTimeout as wait } from "node:timers/promises";
import type { HookEvent, Options, query as sdkQuery } from "@anthropic-ai/claude-agent-sdk";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import type { Transport } from "@modelcontextprotocol/sdk/shared/transport.js";
import type { ModelMessage, ToolSet } from "ai";
import { claudeCliGenerateText } from "../../src/agent/claude-cli/bridge.js";
import { codexAgentGenerateText } from "../../src/agent/codex-agent/bridge.js";
import {
  CODEX_FIXED_CONFIG_OVERRIDES,
  CODEX_MCP_SERVER_NAME,
  CODEX_MCP_TOOL_APPROVAL_MODE,
} from "../../src/agent/codex-agent/config-overrides.js";
import { CodexProtocolClient } from "../../src/agent/codex-agent/protocol.js";
import type { startAppServer } from "../../src/agent/codex-agent/session.js";
import type { GenerateOpts, GenerateResult } from "../../src/llm-types.js";
import { fixedClaudeWorkingArea } from "../claude-cli/helpers/working-area.js";

export interface ScriptedCall {
  readonly name: string;
  readonly input: Record<string, unknown>;
}

export interface ScriptedModel {
  sessionIsShortened(): boolean;
  write(context: string): readonly ScriptedCall[];
  read(call: ScriptedCall, answer: string): void;
}

export interface ScriptedReply {
  readonly model: ScriptedModel;
  readonly tools: ToolSet;
  readonly messages: ModelMessage[];
  readonly context: object;
  readonly system?: string;
  readonly readInstructions?: (instructions: string) => void;
}

export type ClaudeHooks = "work" | "answer-is-lost" | "fail" | "are-off";

const CLAUDE_TOOL_PREFIX = "mcp__coach__";
const SCRIPTED_SECOND_MS = 5;
const SUMMARY = "summary of the session";
const CLAUDE_ANSWER_MAX_CHARS = 50_000;
const CLAUDE_PREVIEW_CHARS = 2_000;
const TURNS_ABOVE_THE_LIMIT_IN_A_LIVE_RUN_OF_SDK_0_3_220 = 1;

export function previewOfALongAnswer(answer: string): string {
  if (answer.length <= CLAUDE_ANSWER_MAX_CHARS) return answer;
  const preview = answer.slice(0, CLAUDE_PREVIEW_CHARS);
  return `<persisted-output>\nOutput too large. Full output saved to: /scripted/answer.txt\n\nPreview:\n${preview}\n...\n</persisted-output>`;
}

async function connect(transport: Transport): Promise<Client> {
  const client = new Client({ name: "scripted-program", version: "1.0.0" });
  await client.connect(transport);
  return client;
}

async function callTool(client: Client, { name, input }: ScriptedCall): Promise<string> {
  const { content } = await client.callTool({ name, arguments: input });
  return (content as { text: string }[]).map(({ text }) => text).join("");
}

async function runHooks(options: Options, event: HookEvent, hooks: ClaudeHooks): Promise<void> {
  if (hooks === "are-off") return;
  for (const { hooks: callbacks, timeout, onFailure } of options.hooks?.[event] ?? []) {
    if (hooks === "fail") {
      if (onFailure === "block") throw new Error(`the ${event} hook blocked the reply`);
      continue;
    }
    for (const callback of callbacks) {
      const answer = callback({ hook_event_name: event } as never, undefined, {
        signal: new AbortController().signal,
      });
      if (hooks === "work") await answer;
      else if (timeout === undefined) await new Promise(() => undefined);
      else await wait(timeout * SCRIPTED_SECOND_MS);
    }
  }
}

async function* claudeSession(
  prompt: unknown,
  options: Options,
  model: ScriptedModel,
  hooks: ClaudeHooks,
): AsyncGenerator<unknown, void> {
  const session_id = options.sessionId ?? "scripted-session";
  const server = options.mcpServers?.coach as unknown as {
    instance: { connect(transport: Transport): Promise<void> };
  };
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await server.instance.connect(serverSide);
  const client = await connect(clientSide);
  let context: unknown[] = [prompt];
  yield { type: "system", subtype: "init", session_id };
  let message = 1;
  for (; ; message += 1) {
    if (message > (options.maxTurns ?? Number.POSITIVE_INFINITY)) {
      await client.close();
      const num_turns = message - 1 + TURNS_ABOVE_THE_LIMIT_IN_A_LIVE_RUN_OF_SDK_0_3_220;
      yield { type: "result", subtype: "error_max_turns", is_error: true, session_id, num_turns };
      return;
    }
    if (model.sessionIsShortened()) {
      await runHooks(options, "PreCompact", hooks);
      context = [SUMMARY];
      yield { type: "system", subtype: "compact_boundary", session_id };
    }
    await modelThinks();
    const calls = model.write(JSON.stringify(context));
    if (calls.length === 0) break;
    const written = calls.map((call, index) => ({ call, id: `toolu_${message}_${index}` }));
    for (const { call, id } of written) {
      const name = `${CLAUDE_TOOL_PREFIX}${call.name}`;
      const content = [{ type: "tool_use", id, name, input: call.input }];
      yield { type: "assistant", session_id, message: { id: `msg_${message}`, content } };
    }
    for (const { call, id } of written) {
      const answer = previewOfALongAnswer(await callTool(client, call));
      model.read(call, answer);
      context.push({ call, answer });
      const content = [{ type: "tool_result", tool_use_id: id, content: answer }];
      yield { type: "user", session_id, message: { role: "user", content } };
    }
    await runHooks(options, "PostToolBatch", hooks);
  }
  await client.close();
  yield {
    type: "result",
    subtype: "success",
    is_error: false,
    session_id,
    num_turns: message,
    result: "Done.",
  };
}

export function generateThroughClaudeCli(
  model: ScriptedModel,
  opts: GenerateOpts,
  hooks: ClaudeHooks = "work",
  readInstructions?: ScriptedReply["readInstructions"],
): Promise<GenerateResult> {
  const query = ({ prompt, options }: { prompt: unknown; options: Options }) => {
    readInstructions?.(String(options.systemPrompt));
    return claudeSession(prompt, options, model, hooks);
  };
  return claudeCliGenerateText(
    { ...opts, modelId: "haiku", stepLimit: opts.maxSteps },
    {
      runtime: { binaryPath: "/scripted/claude", billing: "subscription" },
      workingArea: fixedClaudeWorkingArea("/scripted"),
      baseEnv: {},
      query: query as unknown as typeof sdkQuery,
    },
  );
}

export async function replyThroughClaudeCli(
  { model, tools, messages, context, system, readInstructions }: ScriptedReply,
  hooks: ClaudeHooks = "work",
): Promise<string> {
  const opts: GenerateOpts = { caller: "chat", system, messages, tools, context };
  return (await generateThroughClaudeCli(model, opts, hooks, readInstructions)).text;
}

const TOKEN_COUNT_WAITS_FOR_TOOLS_SINCE = 131;

export function cutInTheMiddle(answer: string, maxBytes: number): string {
  const bytes = Buffer.from(JSON.stringify(answer), "utf8");
  if (bytes.length <= maxBytes) return answer;
  const half = Math.floor(maxBytes / 2);
  const ends = [bytes.subarray(0, half), bytes.subarray(bytes.length - half)];
  return ends.map((end) => end.toString("utf8").replaceAll("\uFFFD", "")).join("…truncated…");
}

function countsTokensWhileToolsWait(version: string): boolean {
  return Number(version.split(".")[1]) < TOKEN_COUNT_WAITS_FOR_TOOLS_SINCE;
}

function codexConfig(configArgs: readonly string[], bearerEnvName: string): object {
  const config: Record<string, unknown> = {};
  const put = (path: string, value: unknown): void => {
    const keys = path.split(".");
    const last = keys.pop() ?? path;
    let node = config;
    for (const key of keys) node = (node[key] ??= {}) as Record<string, unknown>;
    node[last] = value;
  };
  for (const { key, value } of CODEX_FIXED_CONFIG_OVERRIDES) put(key, value);
  const own = `mcp_servers.${CODEX_MCP_SERVER_NAME}`;
  const given = (key: string): string =>
    configArgs
      .find((arg) => arg.startsWith(`${own}.${key}=`))
      ?.slice(own.length + key.length + 2) ?? "";
  put(`${own}.url`, given("url"));
  put(`${own}.enabled_tools`, JSON.parse(given("enabled_tools")));
  put(`${own}.bearer_token_env_var`, bearerEnvName);
  put(`${own}.default_tools_approval_mode`, CODEX_MCP_TOOL_APPROVAL_MODE);
  return config;
}

async function codexTurn(
  model: ScriptedModel,
  countsTokensEarly: boolean,
  answerMaxBytes: number,
  prompt: string,
  transport: Transport,
  notify: (method: string, params: object) => void,
): Promise<void> {
  const client = await connect(transport);
  const countTokens = (): void =>
    notify("thread/tokenUsage/updated", { tokenUsage: { last: { totalTokens: 1 } } });
  const item = (stage: "started" | "completed", value: object): void =>
    notify(`item/${stage}`, { item: value });
  let context: unknown[] = [prompt];
  notify("turn/started", {});
  for (let message = 1; ; message += 1) {
    if (model.sessionIsShortened()) {
      const compaction = { type: "contextCompaction", id: `compact_${message}` };
      item("started", compaction);
      context = [SUMMARY];
      item("completed", compaction);
      countTokens();
    }
    await modelThinks();
    const calls = model.write(JSON.stringify(context));
    if (calls.length === 0) break;
    for (const [index, call] of calls.entries()) {
      const started = { type: "mcpToolCall", id: `call_${message}_${index}`, tool: call.name };
      item("started", started);
      const answer = cutInTheMiddle(await callTool(client, call), answerMaxBytes);
      model.read(call, answer);
      context.push({ call, answer });
      item("completed", { ...started, arguments: call.input });
      if (index === 0 && countsTokensEarly) countTokens();
    }
    if (!countsTokensEarly) countTokens();
  }
  await client.close();
  item("completed", { type: "agentMessage", id: "msg", text: "Done." });
  countTokens();
  notify("turn/completed", { turn: { status: "completed" } });
}

export function generateThroughCodexApp(
  model: ScriptedModel,
  opts: GenerateOpts,
  version = "0.146.0",
  answerMaxBytes = Number.POSITIVE_INFINITY,
  readInstructions?: ScriptedReply["readInstructions"],
): Promise<GenerateResult> {
  const startSession = async (
    input: Parameters<typeof startAppServer>[0],
  ): ReturnType<typeof startAppServer> => {
    const requests = new PassThrough();
    const client = new CodexProtocolClient({ send: (line) => void requests.write(line) });
    const toApp = (message: object): void => client.ingest(`${JSON.stringify(message)}\n`);
    const config = codexConfig(input.configArgs ?? [], input.bearer?.envName ?? "");
    const endpoint = (config as { mcp_servers: Record<string, { url: string }> }).mcp_servers;
    const answers: Record<string, object> = {
      "account/read": { account: { type: "chatgpt" } },
      "config/read": { config },
      "thread/start": { thread: { id: "thread" } },
      "turn/start": { turn: { id: "turn" } },
    };
    createInterface({ input: requests }).on("line", (line) => {
      const { id, method, params } = JSON.parse(line) as Record<string, unknown>;
      toApp({ id, result: answers[String(method)] ?? {} });
      if (method === "thread/start") {
        readInstructions?.((params as { developerInstructions: string }).developerInstructions);
      }
      if (method !== "turn/start") return;
      const transport = new StreamableHTTPClientTransport(
        new URL(endpoint[CODEX_MCP_SERVER_NAME]?.url ?? ""),
        { requestInit: { headers: { authorization: `Bearer ${input.bearer?.token ?? ""}` } } },
      );
      void codexTurn(
        model,
        countsTokensWhileToolsWait(version),
        answerMaxBytes,
        JSON.stringify(params),
        transport,
        (name, values) => toApp({ method: name, params: values }),
      ).catch((error: unknown) =>
        toApp({ method: "error", params: { error: { message: String(error) }, willRetry: false } }),
      );
    });
    return {
      client,
      userAgent: `enduragent/${version} (Mac OS 26.0.0; arm64) scripted`,
      notifications: () => client.notifications,
      stderrTail: () => "",
      exitStatus: () => null,
      close: async () => {
        requests.end();
        client.terminate({ code: 0, signal: null });
      },
    } as unknown as Awaited<ReturnType<typeof startAppServer>>;
  };
  return codexAgentGenerateText(
    { ...opts, modelId: "gpt-6.2-sol" },
    {
      runtime: { enabled: true, binaryPath: "/scripted/codex" },
      platform: "darwin",
      baseEnv: {},
      ensureReady: async () => ({ binaryPath: "/scripted/codex", foreignServers: [] }),
      startSession,
      terminalErrorGraceMs: 1,
    },
  );
}

export async function replyThroughCodexApp(
  { model, tools, messages, context, system, readInstructions }: ScriptedReply,
  version?: string,
  answerMaxBytes?: number,
): Promise<string> {
  const opts: GenerateOpts = { caller: "chat", system, messages, tools, context };
  const reply = generateThroughCodexApp(model, opts, version, answerMaxBytes, readInstructions);
  return (await reply).text;
}
