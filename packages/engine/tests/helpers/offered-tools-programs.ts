import { createInterface } from "node:readline";
import { PassThrough } from "node:stream";
import type { Options, query as sdkQuery } from "@anthropic-ai/claude-agent-sdk";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import type { Transport } from "@modelcontextprotocol/sdk/shared/transport.js";
import { claudeCliGenerateText } from "../../src/agent/claude-cli/bridge.js";
import type { ClaudeCliSessionPool } from "../../src/agent/claude-cli/session-pool.js";
import { codexAgentGenerateText } from "../../src/agent/codex-agent/bridge.js";
import {
  CODEX_FIXED_CONFIG_OVERRIDES,
  CODEX_MCP_SERVER_NAME,
  CODEX_MCP_TOOL_APPROVAL_MODE,
} from "../../src/agent/codex-agent/config-overrides.js";
import { CodexProtocolClient } from "../../src/agent/codex-agent/protocol.js";
import type { startAppServer } from "../../src/agent/codex-agent/session.js";
import { keylessBridgeCaller } from "../../src/caller-options.js";
import type { ModelTransport } from "../../src/host-ports.js";
import type { GenerateOpts } from "../../src/llm-types.js";
import { fixedClaudeWorkingArea } from "../claude-cli/helpers/working-area.js";

export interface WantedCall {
  readonly name: string;
  readonly input: Record<string, unknown>;
}

export interface ProgramRequest {
  readonly instructions: string;
  readonly prompt: string;
  readonly resumed: boolean;
}

export interface ProgramReply {
  readonly calls?: readonly WantedCall[];
  readonly text: string;
  readonly diesAfterItsCalls?: boolean;
}

export type ProgramModel = (request: ProgramRequest) => ProgramReply;

export interface ProgramRun extends ProgramRequest {
  readonly caller: GenerateOpts["caller"];
  readonly offered: readonly string[];
  readonly called: readonly { readonly name: string; readonly answer: string }[];
  readonly notOffered: readonly string[];
  readonly keepsSession: boolean;
}

export interface OfferedToolsProgram {
  readonly transport: ModelTransport;
  readonly runs: readonly ProgramRun[];
}

const CLAUDE_TOOL_PREFIX = "mcp__coach__";

async function connect(transport: Transport): Promise<Client> {
  const client = new Client({ name: "stand-in-program", version: "1.0.0" });
  await client.connect(transport);
  return client;
}

async function toolNames(client: Client): Promise<string[]> {
  return (await client.listTools()).tools.map(({ name }) => name);
}

async function callTool(client: Client, { name, input }: WantedCall): Promise<string> {
  const { content } = await client.callTool({ name, arguments: input });
  return (content as { text: string }[]).map(({ text }) => text).join("");
}

interface CallsMade {
  readonly offered: readonly string[];
  readonly called: readonly { readonly name: string; readonly answer: string }[];
  readonly notOffered: readonly string[];
}

const NO_TOOLS_OFFERED = (wanted: readonly WantedCall[]): CallsMade => ({
  offered: [],
  called: [],
  notOffered: wanted.map(({ name }) => name),
});

async function claudeToolServer(options: Options): Promise<Client | undefined> {
  const server = options.mcpServers?.coach as unknown as
    | { readonly instance: { connect(transport: Transport): Promise<void> } }
    | undefined;
  if (server === undefined) return undefined;
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await server.instance.connect(serverSide);
  return connect(clientSide);
}

async function* claudeSession(
  prompt: string,
  options: Options,
  model: ProgramModel,
  note: (request: ProgramRequest, made: CallsMade, keepsSession: boolean) => void,
): AsyncGenerator<unknown, void> {
  const session_id = options.resume ?? options.sessionId ?? "one-shot-session";
  const request: ProgramRequest = {
    instructions: String(options.systemPrompt ?? ""),
    prompt,
    resumed: options.resume !== undefined,
  };
  yield { type: "system", subtype: "init", session_id };
  const reply = model(request);
  const wanted = reply.calls ?? [];
  const client = await claudeToolServer(options);
  let made = NO_TOOLS_OFFERED(wanted);
  if (client !== undefined) {
    const allowed = new Set(options.allowedTools ?? []);
    const offered = (await toolNames(client)).filter((name) =>
      allowed.has(`${CLAUDE_TOOL_PREFIX}${name}`),
    );
    const calls = wanted.filter(({ name }) => offered.includes(name));
    const called: { name: string; answer: string }[] = [];
    for (const [index, call] of calls.entries()) {
      const id = `toolu_${index}`;
      const name = `${CLAUDE_TOOL_PREFIX}${call.name}`;
      const use = [{ type: "tool_use", id, name, input: call.input }];
      yield { type: "assistant", session_id, message: { id: `msg_${index}`, content: use } };
      const answer = await callTool(client, call);
      called.push({ name: call.name, answer });
      const result = [{ type: "tool_result", tool_use_id: id, content: answer }];
      yield { type: "user", session_id, message: { role: "user", content: result } };
    }
    await client.close();
    made = {
      offered,
      called,
      notOffered: wanted.map(({ name }) => name).filter((name) => !offered.includes(name)),
    };
  }
  note(request, made, options.persistSession !== false);
  if (reply.diesAfterItsCalls === true) throw new Error("Claude Code process exited with code 1");
  yield {
    type: "result",
    subtype: "success",
    is_error: false,
    session_id,
    stop_reason: "end_turn",
    num_turns: made.called.length + 1,
    result: reply.text,
  };
}

export interface ClaudeStandIn extends OfferedToolsProgram {
  readonly query: typeof sdkQuery;
}

export function claudeProgram(
  model: ProgramModel,
  options: { readonly pool?: ClaudeCliSessionPool } = {},
): ClaudeStandIn {
  const runs: ProgramRun[] = [];
  const queryFor = (caller: GenerateOpts["caller"]): typeof sdkQuery =>
    ((input: { prompt: string; options: Options }) =>
      claudeSession(input.prompt, input.options, model, (request, made, keepsSession) =>
        runs.push({ caller, ...request, ...made, keepsSession }),
      )) as unknown as typeof sdkQuery;
  const transport: ModelTransport = {
    generate: ({ model: modelId, options: opts }) =>
      claudeCliGenerateText(
        {
          ...opts,
          caller: keylessBridgeCaller(opts.caller),
          modelId,
          stepLimit: opts.maxSteps,
        },
        {
          runtime: { binaryPath: "/stand-in/claude", billing: "subscription" },
          workingArea: fixedClaudeWorkingArea("/stand-in"),
          baseEnv: {},
          ...(options.pool === undefined ? {} : { pool: options.pool }),
          query: queryFor(opts.caller),
        },
      ),
  };
  return { transport, runs, query: queryFor(undefined) };
}

interface CodexToolServer {
  readonly url: string;
  readonly enabledTools: readonly string[];
}

function codexToolServer(configArgs: readonly string[]): CodexToolServer | undefined {
  const own = `mcp_servers.${CODEX_MCP_SERVER_NAME}`;
  const given = (key: string): string | undefined =>
    configArgs.find((arg) => arg.startsWith(`${own}.${key}=`))?.slice(own.length + key.length + 2);
  const url = given("url");
  if (url === undefined) return undefined;
  return {
    url: url.replace(/^"|"$/g, ""),
    enabledTools: JSON.parse(given("enabled_tools") ?? "[]") as string[],
  };
}

function codexConfig(server: CodexToolServer | undefined, rawUrl: string, bearerEnvName: string) {
  const config: Record<string, unknown> = {};
  for (const { key, value } of CODEX_FIXED_CONFIG_OVERRIDES) {
    const keys = key.split(".");
    const last = keys.pop() ?? key;
    let node = config;
    for (const part of keys) node = (node[part] ??= {}) as Record<string, unknown>;
    node[last] = value;
  }
  if (server === undefined) return config;
  return {
    ...config,
    mcp_servers: {
      [CODEX_MCP_SERVER_NAME]: {
        url: rawUrl,
        enabled_tools: server.enabledTools,
        bearer_token_env_var: bearerEnvName,
        default_tools_approval_mode: CODEX_MCP_TOOL_APPROVAL_MODE,
      },
    },
  };
}

type Notify = (method: string, params: object) => void;

async function codexCalls(
  server: CodexToolServer | undefined,
  bearerToken: string,
  wanted: readonly WantedCall[],
  notify: Notify,
): Promise<CallsMade> {
  if (server === undefined) return NO_TOOLS_OFFERED(wanted);
  const client = await connect(
    new StreamableHTTPClientTransport(new URL(server.url), {
      requestInit: { headers: { authorization: `Bearer ${bearerToken}` } },
    }),
  );
  const offered = (await toolNames(client)).filter((name) => server.enabledTools.includes(name));
  const called: { name: string; answer: string }[] = [];
  for (const [index, call] of wanted.filter(({ name }) => offered.includes(name)).entries()) {
    const item = { type: "mcpToolCall", id: `call_${index}`, tool: call.name };
    notify("item/started", { item });
    called.push({ name: call.name, answer: await callTool(client, call) });
    notify("item/completed", { item: { ...item, arguments: call.input } });
  }
  await client.close();
  return {
    offered,
    called,
    notOffered: wanted.map(({ name }) => name).filter((name) => !offered.includes(name)),
  };
}

export interface CodexStandIn extends OfferedToolsProgram {
  readonly startSession: typeof startAppServer;
}

export function codexProgram(model: ProgramModel): CodexStandIn {
  const runs: ProgramRun[] = [];
  const sessionFor =
    (caller: GenerateOpts["caller"]) =>
    async (input: Parameters<typeof startAppServer>[0]): ReturnType<typeof startAppServer> => {
      const requests = new PassThrough();
      const client = new CodexProtocolClient({ send: (line) => void requests.write(line) });
      const toApp = (message: object): void => client.ingest(`${JSON.stringify(message)}\n`);
      const notify: Notify = (method, params) => toApp({ method, params });
      const server = codexToolServer(input.configArgs ?? []);
      const config = codexConfig(server, server?.url ?? "", input.bearer?.envName ?? "");
      const answers: Record<string, object> = {
        "account/read": { account: { type: "chatgpt" } },
        "config/read": { config },
        "thread/start": { thread: { id: "thread" } },
        "turn/start": { turn: { id: "turn" } },
      };
      let instructions = "";
      const runTurn = async (prompt: string): Promise<void> => {
        const request: ProgramRequest = { instructions, prompt, resumed: false };
        const reply = model(request);
        notify("turn/started", {});
        const token = input.bearer?.token ?? "";
        const made = await codexCalls(server, token, reply.calls ?? [], notify);
        runs.push({ caller, ...request, ...made, keepsSession: false });
        if (reply.text !== "") {
          notify("item/completed", {
            item: { type: "agentMessage", id: "msg", text: reply.text, phase: "final_answer" },
          });
        }
        notify("thread/tokenUsage/updated", { tokenUsage: { last: { totalTokens: 1 } } });
        notify("turn/completed", { turn: { status: "completed" } });
      };
      createInterface({ input: requests }).on("line", (line) => {
        const { id, method, params } = JSON.parse(line) as {
          readonly id?: unknown;
          readonly method?: string;
          readonly params?: {
            readonly developerInstructions?: string;
            readonly input?: readonly { readonly text?: string }[];
          };
        };
        toApp({ id, result: answers[String(method)] ?? {} });
        if (method === "thread/start") instructions = params?.developerInstructions ?? "";
        if (method !== "turn/start") return;
        void runTurn(params?.input?.map(({ text }) => text ?? "").join("\n") ?? "").catch(
          (error: unknown) =>
            notify("error", { error: { message: String(error) }, willRetry: false }),
        );
      });
      return {
        client,
        userAgent: "enduragent/0.146.0 (Mac OS 26.0.0; arm64) stand-in",
        notifications: () => client.notifications,
        stderrTail: () => "",
        exitStatus: () => null,
        close: async () => {
          requests.end();
          client.terminate({ code: 0, signal: null });
        },
      } as unknown as Awaited<ReturnType<typeof startAppServer>>;
    };
  const transport: ModelTransport = {
    generate: ({ model: modelId, options: opts }) =>
      codexAgentGenerateText(
        { ...opts, caller: keylessBridgeCaller(opts.caller), modelId },
        {
          runtime: { enabled: true, binaryPath: "/stand-in/codex" },
          platform: "darwin",
          baseEnv: {},
          ensureReady: async () => ({ binaryPath: "/stand-in/codex", foreignServers: [] }),
          startSession: sessionFor(opts.caller),
          terminalErrorGraceMs: 1,
        },
      ),
  };
  return { transport, runs, startSession: sessionFor(undefined) };
}
