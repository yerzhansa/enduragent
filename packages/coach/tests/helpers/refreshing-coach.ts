import { mkdir, mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, vi } from "vitest";
import {
  bundledAcceptedCatalog,
  resolveRuntimeConfig,
  type Config,
  type ReferenceRuntime,
} from "@enduragent/core";
import type { ChatActParams, ConfigureRuntimeRpcParams } from "@enduragent/coach-contract";
import type { ModelTransportDecorator } from "@enduragent/engine";
import { runMigrations } from "@enduragent/kernel/store";
import { MIGRATIONS } from "@enduragent/kernel/store/migrations";
import { inertWriterProtocolListener } from "@enduragent/kernel-node/lock";
import { openSqliteStorage } from "@enduragent/kernel-node/sqlite";
import {
  createLocalCoachComposition,
  type LocalCoachCompositionDependencies,
} from "../../src/composition.js";
import type { CoachOperationsDependencies } from "../../src/operations.js";
import { createInvocationCoordinator } from "../../src/daemon/invocation-coordinator.js";
import { createStoreRuntime, type StoreRuntime } from "../../src/store-runtime.js";
import { firstState } from "./old-desktop-homes.js";

export const INTERVALS_KEY = "synthetic-intervals-key";
export const REPLY_MUST_END_MS = 5_000;
export const SILENT_ADDRESS = "https://silent.invalid/";
const usage = {
  inputTokens: 1,
  outputTokens: 1,
  totalTokens: 2,
  inputTokenDetails: { noCacheTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 },
  outputTokenDetails: { textTokens: 1, reasoningTokens: 0 },
};
interface ToolUse {
  readonly name: string;
  readonly input: unknown;
}

export interface Download {
  readonly apiKey: string;
  readonly signal: AbortSignal | undefined;
  end: "runs" | "done" | "stopped";
}

const cleanups: Array<() => Promise<void> | void> = [];

const completed = (text: string) => ({
  text,
  toolCalls: [],
  finishReason: "stop" as const,
  usage,
  totalUsage: usage,
  steps: 1,
});

const refusedReply = () =>
  Object.assign(new Error("Invalid schema for a tool."), {
    [Symbol.for("vercel.ai.error")]: true,
    [Symbol.for("vercel.ai.error.AI_APICallError")]: true,
    name: "AI_APICallError",
    statusCode: 400,
  });

export function gate() {
  let open = (): void => undefined;
  const opened = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { open, opened };
}

export function aborted(signal: AbortSignal | null | undefined): Promise<never> {
  return new Promise((_resolve, reject) => {
    if (signal?.aborted === true) reject(signal.reason);
    signal?.addEventListener("abort", () => reject(signal.reason), { once: true });
  });
}

export async function afterAllReadyWork(): Promise<void> {
  for (let turn = 0; turn < 20; turn += 1) await new Promise((resolve) => setImmediate(resolve));
}

export function closeCoachesAfterEachTest(): void {
  beforeEach(() => {
    vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("network disabled"));
  });

  afterEach(async () => {
    for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
    vi.restoreAllMocks();
  });
}

export async function makeRoot(): Promise<string> {
  const root = await mkdtemp(join(await realpath(tmpdir()), "reply-during-refresh-"));
  cleanups.push(() => rm(root, { recursive: true, force: true }));
  return root;
}

export async function openCoach({
  root: givenRoot,
  sendsNothing = false,
  intervalsKey = INTERVALS_KEY,
  ownerFailsFirst = false,
  claim,
  download = async () => undefined,
  useTools = [],
  refusesReplies = false,
  environment = {},
  persistRuntimeConfig,
  downloadHistory,
  closeHostAdapters,
}: {
  readonly root?: string;
  readonly sendsNothing?: boolean;
  readonly intervalsKey?: string;
  readonly ownerFailsFirst?: boolean;
  readonly claim?: () => Promise<void>;
  readonly download?: (download: Download) => Promise<void>;
  readonly useTools?: readonly ToolUse[];
  readonly refusesReplies?: boolean;
  readonly environment?: Readonly<Record<string, string>>;
  readonly persistRuntimeConfig?: LocalCoachCompositionDependencies["persistRuntimeConfig"];
  readonly downloadHistory?: CoachOperationsDependencies["backfill"];
  readonly closeHostAdapters?: LocalCoachCompositionDependencies["closeHostAdapters"];
} = {}) {
  const root = givenRoot ?? (await makeRoot());
  const home = {
    root,
    storeDir: join(root, "store"),
    archiveDir: join(root, "archive"),
    configDir: join(root, "config"),
  };
  for (const folder of [join(root, "data"), home.configDir, home.storeDir])
    await mkdir(folder, { recursive: true });
  const store = openSqliteStorage(join(home.storeDir, "store.db"));
  let closeChat = (): void => undefined;
  let closed = false;
  const close = async () => {
    if (closed) return;
    closed = true;
    closeChat();
    await store.close();
  };
  cleanups.push(close);
  await runMigrations(store, MIGRATIONS);
  const config: Config = {
    dataSource: "store",
    ...resolveRuntimeConfig({
      llm: { provider: "anthropic", model: "claude-sonnet-5", apiKey: "synthetic-anthropic-key" },
      intervals: { apiKey: intervalsKey, athleteId: intervalsKey === "" ? "" : "synthetic" },
    }),
    session: {
      historyTokenBudgetRatio: 0.3,
      idleMinutes: 0,
      dailyResetHour: 4,
      resetArchiveRetentionDays: 0,
      timezone: "UTC",
    },
    contextWindowTokens: 200_000,
    dataDir: root,
  };
  const ownerAnswer = gate();
  const modelAnswer = gate();
  const toolAnswers: unknown[] = [];
  let bundlesBuilt = 0;
  let whenBuilt = (): void => undefined;
  let runtime: StoreRuntime | undefined;
  let ownerAsked = 0;
  const downloads: Download[] = [];
  const downloadAddress = (index: number) => `https://downloads.invalid/${index}`;
  let modelAsked = 0;
  const model: ModelTransportDecorator = () => {
    bundlesBuilt += 1;
    whenBuilt();
    return {
      async generate({ options: { signal, tools, messages = [], context } }) {
        if (Object.keys(tools ?? {}).length === 0) return completed("OK");
        modelAsked += 1;
        await Promise.race([
          modelAnswer.opened,
          new Promise((_resolve, reject) => {
            signal?.addEventListener("abort", () => reject(signal.reason), { once: true });
          }),
        ]);
        if (refusesReplies) throw refusedReply();
        for (const { name, input } of useTools) {
          const call = {
            toolCallId: name,
            messages,
            experimental_context: context,
            ...(signal && { abortSignal: signal }),
          };
          toolAnswers.push(await tools?.[name]?.execute?.(input, call));
        }
        return completed("Synthetic reply.");
      },
    };
  };
  const reference = {
    scheduler: { stop() {} },
    async runScheduledOnce() {
      return { kind: "skipped", reason: "cooldown" };
    },
  } as unknown as ReferenceRuntime;
  const catalog = bundledAcceptedCatalog();
  const coach = await createLocalCoachComposition(
    {
      env: { ENDURAGENT_HOME: root, ...environment },
      home,
      context: { home, store, listener: inertWriterProtocolListener },
      config,
      catalog,
      readCatalog: () => catalog,
      deferInitialRefresh: true,
    },
    {
      bootstrap: async () => reference,
      runtimeDependencies: {
        capture: async ({ apiKey, baseFetch, budget }) => {
          const signal = budget?.signal;
          const started: Download = { apiKey, signal, end: "runs" };
          const address = downloadAddress(downloads.push(started) - 1);
          try {
            await baseFetch?.(address);
            started.end = signal?.aborted === true ? "stopped" : "done";
          } catch (error) {
            started.end = "stopped";
            throw error;
          }
          return undefined as never;
        },
        fetch: async (address, request) => {
          if (address === SILENT_ADDRESS) return aborted(request?.signal);
          const asked = downloads.find((_download, index) => address === downloadAddress(index));
          if (asked === undefined) throw new Error("only a download asks intervals.icu");
          await download(asked);
          return new Response("{}");
        },
      },
      ...(persistRuntimeConfig && { persistRuntimeConfig }),
      ...(closeHostAdapters && { closeHostAdapters }),
      ...(downloadHistory && { operationsDependencies: { backfill: downloadHistory } }),
      createRuntime: (options) => (runtime = createStoreRuntime({ ...options, reference })),
      modelTransportDecorator: model,
      assertRuntimeAthleteOwner: async () => {
        ownerAsked += 1;
        if (ownerFailsFirst && ownerAsked === 1) throw new Error("synthetic network failure");
        await ownerAnswer.opened;
        return claim && { claim };
      },
    },
  );
  const invocations = createInvocationCoordinator();
  if (sendsNothing) invocations.closeAdmission();
  const chat = coach.desktopChat?.({
    invocations,
    recorded: (target) => target,
  });
  if (chat === undefined) throw new Error("the desktop Chat is missing");
  closeChat = () => chat.close();
  cleanups.push(async () => {
    ownerAnswer.open();
    modelAnswer.open();
    if (!closed) await coach.close();
  });
  const builtAtStart = bundlesBuilt;
  const act = (actionId: string, action: ChatActParams["action"]) =>
    chat.act({ chatId: "desktop", actionId, action });
  const answered = async () => {
    const { reply, waiting } = await firstState(chat);
    expect({ reply, waiting }, "the reply has ended").toEqual({ reply: null, waiting: [] });
  };
  return {
    root,
    coach,
    store,
    close,
    configFile: join(home.configDir, "config.yaml"),
    closeStoreAtTheSwap: () => {
      whenBuilt = () => void runtime?.close();
    },
    whileTheNextSettingsAreBuilt: (act: () => void) => {
      whenBuilt = () => {
        whenBuilt = () => undefined;
        act();
      };
    },
    beforeTheNext: (turn: "runExclusive" | "runWindowAfter", act: () => void) => {
      if (runtime === undefined) throw new Error("the store runtime is missing");
      const asked = runtime;
      const method = turn as "runExclusive";
      const ask = asked[method];
      vi.spyOn(asked, method).mockImplementationOnce((work) => {
        act();
        return ask.call(asked, work);
      });
    },
    holdStoreLane: () => {
      const lane = gate();
      if (runtime === undefined) throw new Error("the store runtime is missing");
      void runtime.runExclusive(() => lane.opened);
      const asks = vi.spyOn(runtime, "runExclusive");
      return {
        open: lane.open,
        isWaitedFor: () => vi.waitFor(() => expect(asks).toHaveBeenCalled()),
      };
    },
    ownerAnswer,
    modelAnswer,
    toolAnswers,
    ownerAsked: () => vi.waitFor(() => expect(ownerAsked).toBeGreaterThan(0)),
    ownerAskedAgain: () =>
      vi.waitFor(() => expect(ownerAsked).toBeGreaterThan(1), { timeout: REPLY_MUST_END_MS }),
    modelAsked: () => vi.waitFor(() => expect(modelAsked).toBeGreaterThan(0)),
    timesModelAsked: () => modelAsked,
    downloads: () => downloads.length,
    downloadLog: downloads,
    isQueued: (text: string) =>
      vi.waitFor(async () =>
        expect((await firstState(chat)).waiting).toEqual([expect.objectContaining({ text })]),
      ),
    replyRuns: () =>
      vi.waitFor(async () => expect((await firstState(chat)).reply).not.toBeNull(), {
        timeout: REPLY_MUST_END_MS,
      }),
    swapWaits: () => vi.waitFor(() => expect(bundlesBuilt).toBeGreaterThan(builtAtStart)),
    swapIsDone: () =>
      vi.waitFor(
        async () =>
          expect((await coach.operations.getRuntimeConfig({})).intervals).toMatchObject({
            credential_configured: true,
            credential_verification_pending: false,
          }),
        { timeout: REPLY_MUST_END_MS },
      ),
    save: (request: ConfigureRuntimeRpcParams) => {
      let answer: unknown;
      const answered = (result: unknown): void => {
        answer = result;
      };
      void coach.operations.configureRuntime(request).then(answered, answered);
      return { answer: () => answer };
    },
    refresh: () => {
      const refreshed = coach.startInitialRefresh();
      void refreshed.catch(() => undefined);
      return refreshed;
    },
    send: (text: string) =>
      act(`send-${text}`, {
        kind: "send",
        submissionId: `submission-${text}`,
        text,
        attachmentIds: [],
        seenQuestionId: null,
      }),
    stop: async () => {
      const { reply } = await firstState(chat);
      return act("stop", { kind: "stop", turnId: reply?.turnId ?? "" });
    },
    replyEnds: () => vi.waitFor(answered, { timeout: REPLY_MUST_END_MS, interval: 50 }),
    stoppedFor: (reason: string) =>
      vi.waitFor(async () => expect((await firstState(chat)).stopped).toMatchObject({ reason }), {
        timeout: REPLY_MUST_END_MS,
      }),
    checkTheAi: () => act("check-the-ai", { kind: "recheck-ai" }),
    aiCheckSays: (status: string) =>
      vi.waitFor(async () => expect((await firstState(chat)).aiCheck).toMatchObject({ status }), {
        timeout: REPLY_MUST_END_MS,
      }),
  };
}
