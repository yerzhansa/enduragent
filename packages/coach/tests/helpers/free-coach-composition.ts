import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  EMPTY_DROPPED_ACTIVITIES,
  type ChatActParams,
  type ChatState,
  type ConfigureRuntimeRpcParams,
  type ConfigureRuntimeRpcResult,
  type FreeCoachEvent,
  type UsageEvent,
} from "@enduragent/coach-contract";
import {
  bundledAcceptedCatalog,
  readAcceptedInstallationCatalog,
  withUsageTurnRecorder,
  type Config,
} from "@enduragent/core";
import {
  LATEST_SCHEMA_VERSION,
  SCHEDULER_SCHEMA_VERSION,
} from "@enduragent/kernel/reference/schemas";
import { createPhysicalRequestLedger, runMigrations } from "@enduragent/kernel/store";
import { MIGRATIONS } from "@enduragent/kernel/store/migrations";
import { openSqliteStorage } from "@enduragent/kernel-node/sqlite";
import type { AthleteHome } from "@enduragent/kernel-node/home";
import { inertWriterProtocolListener } from "@enduragent/kernel-node/lock";
import { vi } from "vitest";
import { createLocalCoachComposition, type LocalStoreRuntime } from "../../src/composition.js";
import { createInvocationCoordinator } from "../../src/daemon/invocation-coordinator.js";
import type { DesktopChat } from "../../src/desktop-chat/wire.js";
import type { CoachStoreWriterContext } from "../../src/runtime.js";
import { TEST_CREDITS_PER_USD, TEST_STARTER_CREDITS, usdFor } from "./free-coach-service.js";
import { holdsNoStoreLane } from "../../src/store-runtime.js";

export const FREE_COACH_KEY = `sk-or-v1-${"0".repeat(64)}`;
export const MODEL_A = "vendor/free-coach-model-a";
export const MODEL_B = "vendor/free-coach-model-b";
export const MODEL_C = "vendor/free-coach-model-c";
export const MODEL_MAX_COMPLETION = 65_536;

const roots: string[] = [];
const servers: Server[] = [];
const ENV_KEYS = [
  "OPENROUTER_API_KEY",
  "LLM_API_KEY",
  "LLM_PROVIDER",
  "LLM_MODEL",
  "LLM_BASE_URL",
  "CONTEXT_WINDOW_TOKENS",
  "INTERVALS_API_KEY",
  "INTERVALS_ATHLETE_ID",
  "COACH_TZ",
  "ENDURAGENT_CLAUDE_CLI_DISABLED",
] as const;

export interface Prices {
  readonly prompt: number;
  readonly completion: number;
}

export const SAMPLE_PRICES: Prices = { prompt: 2e-6, completion: 1e-5 };

export type ChatAnswer =
  | { readonly kind: "reply"; readonly costUsd?: number }
  | { readonly kind: "afford" }
  | { readonly kind: "refuse"; readonly status: number; readonly error?: object }
  | { readonly kind: "hold"; readonly until: Promise<void> };

export type KeyAnswer = number | 401 | 503;

export interface SentChat {
  readonly model: string;
  readonly maxTokens: unknown;
  readonly turn: boolean;
  readonly body: Record<string, unknown>;
}

function stream(model: string, costUsd: number): string {
  const chunk = (value: unknown): string => `data: ${JSON.stringify(value)}\n\n`;
  const base = {
    id: "gen-synthetic",
    object: "chat.completion.chunk",
    created: 899_000_000,
    model,
  };
  const usage = { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15, cost: costUsd };
  return [
    chunk({ ...base, choices: [{ index: 0, delta: { role: "assistant", content: "Ride easy" } }] }),
    chunk({ ...base, choices: [{ index: 0, delta: {}, finish_reason: "stop" }] }),
    chunk({ ...base, choices: [], usage }),
    "data: [DONE]\n\n",
  ].join("");
}

function completion(model: string, costUsd: number): string {
  return JSON.stringify({
    id: "gen-synthetic",
    object: "chat.completion",
    created: 899_000_000,
    model,
    choices: [
      { index: 0, message: { role: "assistant", content: "Ride easy." }, finish_reason: "stop" },
    ],
    usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15, cost: costUsd },
  });
}

async function bodyOf(request: IncomingMessage): Promise<string> {
  const parts: Buffer[] = [];
  for await (const part of request) parts.push(part as Buffer);
  return Buffer.concat(parts).toString("utf8");
}

async function listen(server: Server): Promise<string> {
  servers.push(server);
  await new Promise<void>((listening) => server.listen(0, "127.0.0.1", listening));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

export async function fakeOpenRouter() {
  const state = {
    balanceUsd: usdFor(40),
    prices: SAMPLE_PRICES,
    turns: [] as ChatAnswer[],
    keys: [] as KeyAnswer[],
    sent: [] as SentChat[],
    keyReads: [] as (string | undefined)[],
  };
  const answerChat = async (raw: string, response: ServerResponse) => {
    const body = JSON.parse(raw) as Record<string, unknown>;
    const model = String(body.model);
    const turn = Array.isArray(body.tools) && body.tools.length > 0;
    state.sent.push({ model, maxTokens: body.max_tokens, turn, body });
    const answer: ChatAnswer = (turn ? state.turns.shift() : undefined) ?? { kind: "afford" };
    if (answer.kind === "hold") await answer.until;
    if (answer.kind === "refuse") {
      response.statusCode = answer.status;
      response.setHeader("content-type", "application/json");
      response.end(
        JSON.stringify({ error: { code: answer.status, message: "refused", ...answer.error } }),
      );
      return;
    }
    if (answer.kind === "afford") {
      const promptTokens = Math.ceil(raw.length / 4);
      const outputTokens =
        typeof body.max_tokens === "number" ? body.max_tokens : MODEL_MAX_COMPLETION;
      const cost = promptTokens * state.prices.prompt + outputTokens * state.prices.completion;
      if (state.balanceUsd < cost) {
        response.statusCode = 402;
        response.setHeader("content-type", "application/json");
        response.end(JSON.stringify({ error: { code: 402, message: "Insufficient credits" } }));
        return;
      }
    }
    const costUsd = answer.kind === "reply" ? (answer.costUsd ?? 0.0004) : 0.0004;
    if (body.stream === true) {
      response.setHeader("content-type", "text/event-stream");
      response.end(stream(model, costUsd));
    } else {
      response.setHeader("content-type", "application/json");
      response.end(completion(model, costUsd));
    }
  };
  const server = createServer((request, response) => {
    void (async () => {
      const raw = await bodyOf(request);
      if (request.method === "POST" && request.url?.endsWith("/chat/completions")) {
        return answerChat(raw, response);
      }
      if (request.method === "GET" && request.url?.endsWith("/key")) {
        state.keyReads.push(request.headers.authorization);
        const answer = state.keys.shift() ?? state.balanceUsd;
        if (answer === 401 || answer === 503) {
          response.statusCode = answer;
          return response.end(JSON.stringify({ error: { code: answer } }));
        }
        response.setHeader("content-type", "application/json");
        return response.end(JSON.stringify({ data: { limit_remaining: answer } }));
      }
      response.statusCode = 404;
      response.end("{}");
    })();
  });
  const origin = await listen(server);
  return {
    state,
    baseUrl: `${origin}/api/v1`,
    turnsSent: () => state.sent.filter(({ turn }) => turn),
  };
}

export async function fakeCatalog(model: string) {
  const state = {
    model,
    failing: false,
    requests: [] as { method?: string; url?: string; body: string }[],
  };
  const server = createServer((request, response) => {
    void (async () => {
      const body = await bodyOf(request);
      state.requests.push({ method: request.method, url: request.url, body });
      response.setHeader("content-type", "application/json");
      if (state.failing) {
        response.statusCode = 503;
        return response.end(JSON.stringify({ error: "unavailable" }));
      }
      response.end(
        JSON.stringify({
          model: state.model,
          creditsPerUsd: TEST_CREDITS_PER_USD,
          starterCredits: TEST_STARTER_CREDITS,
          freeGrants: "open",
        }),
      );
    })();
  });
  return { state, origin: await listen(server) };
}

function storeRuntime(): LocalStoreRuntime {
  const ledger = createPhysicalRequestLedger({ storeLimit: 64, legacyLimit: 15, totalLimit: 79 });
  let admission = Promise.resolve();
  const runExclusive: LocalStoreRuntime["runExclusive"] = (work) => {
    const run = () => work(new AbortController().signal);
    const task = admission.then(run, run);
    admission = Promise.allSettled([task]).then(() => undefined);
    return task;
  };
  const runWindow = async () => ({
    published: true,
    counts: ledger.snapshot(),
    legacySucceeded: true,
    droppedActivities: EMPTY_DROPPED_ACTIVITIES,
  });
  const none = async () => ({
    ok: false as const,
    error: "not_found" as const,
    message: "synthetic",
  });
  const empty = async () => ({ ok: true as const, value: [] });
  return {
    athleteData: {
      getAthlete: none,
      listWellness: empty,
      listActivities: empty,
      getActivity: none,
      getStreams: none,
      listCalendar: empty,
      freshness: () => undefined,
    },
    currentDroppedActivities: () => EMPTY_DROPPED_ACTIVITIES,
    attemptLedgerForRun: () => ledger,
    runWindow,
    async runWindowAfter(work) {
      await work(new AbortController().signal, globalThis.fetch, holdsNoStoreLane);
      return runWindow();
    },
    runExclusive,
    runOutsideWindow: (work) => runExclusive((signal) => work(signal, holdsNoStoreLane)),
    async runActivityWrite(work) {
      return {
        value: await runExclusive((signal) => work(signal, holdsNoStoreLane)),
        activityReadAvailable: true,
      };
    },
    abortActiveWindow: () => () => {},
    startScheduler() {},
    async close() {},
  } as LocalStoreRuntime;
}

async function storeContext(home: AthleteHome): Promise<CoachStoreWriterContext> {
  const store = openSqliteStorage(join(home.root, "store.db"));
  await runMigrations(store, MIGRATIONS);
  return { home, listener: inertWriterProtocolListener, store } as CoachStoreWriterContext;
}

async function freshHome(): Promise<AthleteHome> {
  const root = await mkdtemp(join(await realpath(tmpdir()), "free-coach-composition-"));
  roots.push(root);
  const home = {
    root,
    storeDir: join(root, "store"),
    archiveDir: join(root, "archive"),
    configDir: join(root, "config"),
  };
  await mkdir(join(root, "data"), { recursive: true });
  await mkdir(home.configDir, { recursive: true });
  await writeFile(
    join(root, "data", "latest.json"),
    JSON.stringify({
      metadata: {
        schema_version: LATEST_SCHEMA_VERSION,
        last_updated: "1998-07-18T00:00:00.000Z",
        freshness: "fresh",
      },
      athlete_profile: { name: "Synthetic Athlete" },
      current_status: { summary: "current" },
      derived_metrics: { eftp: 260 },
      recent_activities: [],
      planned_workouts: [],
      wellness_data: {},
    }),
  );
  await writeFile(
    join(root, "data", ".scheduler.json"),
    JSON.stringify({
      schema_version: SCHEDULER_SCHEMA_VERSION,
      last_sync_at: "1998-07-18T00:00:00.000Z",
      next_sync_at: "1998-07-18T01:00:00.000Z",
    }),
  );
  return home;
}

async function seedPrices(home: AthleteHome, models: readonly string[], prices: Prices) {
  const pricing = { prompt: String(prices.prompt), completion: String(prices.completion) };
  const entries = models.map((modelId) => [
    modelId,
    { modelId, inputModalities: ["text"], fetchedAtMs: Date.now(), pricing },
  ]);
  await writeFile(
    join(home.configDir, "openrouter-model-capabilities.json"),
    JSON.stringify({ version: 1, models: Object.fromEntries(entries) }),
  );
}

export function blockRealHosts(): void {
  for (const key of ENV_KEYS) vi.stubEnv(key, undefined);
  const real = globalThis.fetch;
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.hostname !== "127.0.0.1") throw new Error(`network disabled: ${url.origin}`);
    return real(input, init);
  });
}

export async function closeAll(): Promise<void> {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  await Promise.all(
    servers.splice(0).map((server) => {
      server.closeAllConnections();
      return new Promise((closed) => server.close(closed));
    }),
  );
  await Promise.all(
    roots
      .splice(0)
      .map((root) => rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 })),
  );
}

type Configure = (request: ConfigureRuntimeRpcParams) => Promise<ConfigureRuntimeRpcResult>;

export interface FreeCoachAppOptions {
  readonly model?: string;
  readonly key?: string;
  readonly prices?: Prices;
  readonly configure?: (
    request: ConfigureRuntimeRpcParams,
    real: Configure,
  ) => ReturnType<Configure>;
  readonly env?: Readonly<Record<string, string>>;
  readonly now?: () => number;
}

export async function openFreeCoachApp(options: FreeCoachAppOptions = {}) {
  const openRouter = await fakeOpenRouter();
  const prices = options.prices ?? SAMPLE_PRICES;
  openRouter.state.prices = prices;
  const home = await freshHome();
  await seedPrices(home, [MODEL_A, MODEL_B, MODEL_C], prices);
  const config: Config = {
    dataSource: "store",
    llm: {
      provider: "enduragent-free",
      model: options.model ?? MODEL_A,
      apiKey: options.key ?? FREE_COACH_KEY,
      baseUrl: openRouter.baseUrl,
    },
    intervals: { apiKey: "", athleteId: "synthetic" },
    session: {
      historyTokenBudgetRatio: 0.3,
      idleMinutes: 0,
      dailyResetHour: 4,
      resetArchiveRetentionDays: 0,
      timezone: "UTC",
    },
    contextWindowTokens: 200_000,
    dataDir: home.root,
  };
  const catalog = readAcceptedInstallationCatalog(home.root) ?? bundledAcceptedCatalog();
  const context = await storeContext(home);
  const lifecycle = await createLocalCoachComposition(
    {
      env: { ENDURAGENT_HOME: home.root, ...options.env },
      home,
      context,
      config,
      catalog,
      readCatalog: () => readAcceptedInstallationCatalog(home.root) ?? catalog,
    },
    {
      assertRuntimeAthleteOwner: async () => {},
      bootstrap: async () => ({
        scheduler: { stop() {} },
        async runScheduledOnce() {
          return { kind: "skipped", reason: "cooldown" } as never;
        },
      }),
      createRuntime: () => storeRuntime(),
      createRepository: () => ({
        insertIfAbsent: async () => false,
        readCurrent: async () => undefined,
      }),
      createResolver: () => ({
        resolve: async () => ({ kind: "missing", refusal: "missing-cycling-ftp-anchor" }),
      }),
      ...(options.now === undefined ? {} : { now: options.now }),
    },
  );
  const usage: UsageEvent[] = [];
  const recorder = { record: (event: UsageEvent) => void usage.push(event) };
  const applies: { readonly model: string | undefined; readonly status: string }[] = [];
  const real: Configure = (request) => lifecycle.operations.configureRuntime(request);
  const chat = lifecycle.desktopChat?.({
    invocations: createInvocationCoordinator(),
    recorded: (target) => withUsageTurnRecorder(target, recorder),
    configureRuntime: async (request) => {
      const result = await (options.configure?.(request, real) ?? real(request));
      const status = result.status === "applied" ? "applied" : result.reason;
      applies.push({ model: request.llm?.model, status });
      return result;
    },
    usage: recorder,
  }) as DesktopChat;
  let acts = 0;
  const act = (action: ChatActParams["action"]) =>
    chat.act({ chatId: "desktop", actionId: `synthetic-action-${(acts += 1)}`, action });
  const freeCoach = (event: FreeCoachEvent) => act({ kind: "free-coach", event });
  const send = (text: string) =>
    act({
      kind: "send",
      submissionId: `synthetic-submission-${(acts += 1)}`,
      text,
      attachmentIds: [],
      seenQuestionId: null,
    });
  const state = async (): Promise<ChatState> => {
    let watch: ReturnType<DesktopChat["watch"]> | undefined;
    const read = await new Promise<ChatState>((resolve) => {
      watch = chat.watch((event) => {
        if (event.kind === "state") resolve(event.state);
        return true;
      });
    });
    watch?.end("closing");
    return read;
  };
  const grant = async (remainingCredits: number) => {
    await freeCoach({ kind: "sign-in-started" });
    return freeCoach({
      kind: "sign-in-ended",
      outcome: { status: "granted", remainingCredits, creditsPerUsd: TEST_CREDITS_PER_USD },
    });
  };
  return {
    home,
    lifecycle,
    chat,
    applies,
    openRouter,
    usage,
    act,
    send,
    freeCoach,
    state,
    grant,
    names: () => usage.map(({ name }) => name),
    async close() {
      chat.close();
      await lifecycle.close();
      await context.store.close();
    },
  };
}

export type FreeCoachApp = Awaited<ReturnType<typeof openFreeCoachApp>>;

export async function until(
  app: FreeCoachApp,
  check: (state: ChatState) => void,
  timeout = 15_000,
): Promise<ChatState> {
  let last: ChatState | undefined;
  await vi.waitFor(
    async () => {
      last = await app.state();
      check(last);
    },
    { timeout, interval: 25 },
  );
  return last as ChatState;
}

export async function connectedApp(credits: number, options?: FreeCoachAppOptions) {
  const app = await openFreeCoachApp(options);
  app.openRouter.state.balanceUsd = usdFor(credits);
  await app.grant(credits);
  await vi.waitFor(() => {
    if (app.openRouter.state.keyReads.length === 0) throw new Error("no key read yet");
  });
  await until(app, (state) => {
    if (state.freeCoach?.credits !== credits) throw new Error("credits not shown yet");
  });
  return app;
}
