import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  bundledAcceptedCatalog,
  resolveRuntimeConfig,
  type Config,
  type ReferenceRuntime,
} from "@enduragent/core";
import type { ChatActParams, ConfigureRuntimeRpcParams } from "@enduragent/coach-contract";
import type { ModelTransportDecorator } from "@enduragent/engine";
import { createCoachTimelineRepository, runMigrations } from "@enduragent/kernel/store";
import { MIGRATIONS } from "@enduragent/kernel/store/migrations";
import { inertWriterProtocolListener } from "@enduragent/kernel-node/lock";
import { openSqliteStorage } from "@enduragent/kernel-node/sqlite";
import { createLocalCoachComposition } from "../src/composition.js";
import { createInvocationCoordinator } from "../src/daemon/invocation-coordinator.js";
import { createStoreRuntime, type StoreRuntime } from "../src/store-runtime.js";
import { firstState } from "./helpers/old-desktop-homes.js";

const INTERVALS_KEY = "synthetic-intervals-key";
const REPLY_MUST_END_MS = 5_000;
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

function gate() {
  let open = (): void => undefined;
  const opened = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { open, opened };
}

async function afterAllReadyWork(): Promise<void> {
  for (let turn = 0; turn < 20; turn += 1) await new Promise((resolve) => setImmediate(resolve));
}

beforeEach(() => {
  vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("network disabled"));
});

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
  vi.restoreAllMocks();
});

async function makeRoot(): Promise<string> {
  const root = await mkdtemp(join(await realpath(tmpdir()), "reply-during-refresh-"));
  cleanups.push(() => rm(root, { recursive: true, force: true }));
  return root;
}

async function openCoach({
  root: givenRoot,
  sendsNothing = false,
  intervalsKey = INTERVALS_KEY,
  ownerFailsFirst = false,
  claim,
  download = async () => undefined,
  useTools = [],
  refusesReplies = false,
}: {
  readonly root?: string;
  readonly sendsNothing?: boolean;
  readonly intervalsKey?: string;
  readonly ownerFailsFirst?: boolean;
  readonly claim?: () => Promise<void>;
  readonly download?: () => Promise<void>;
  readonly useTools?: readonly ToolUse[];
  readonly refusesReplies?: boolean;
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
  let downloads = 0;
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
      env: { ENDURAGENT_HOME: root },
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
        capture: async () => {
          downloads += 1;
          await download();
          return undefined as never;
        },
      },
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
    downloads: () => downloads,
    isQueued: (text: string) =>
      vi.waitFor(async () =>
        expect((await firstState(chat)).waiting).toEqual([expect.objectContaining({ text })]),
      ),
    replyRuns: () => vi.waitFor(async () => expect((await firstState(chat)).reply).not.toBeNull()),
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

const sameKey = { intervals: { api_key: INTERVALS_KEY } };
const sameTimezone = { session: { timezone: "UTC" } };
const disconnect = { intervals: { clear_credential: true } } as const;
const busyReplying = { schemaVersion: 3, status: "refused", reason: "busy-replying" } as const;
const firstKey = { intervals: { api_key: "synthetic-first-key", athlete_id: "synthetic" } };

describe("a reply while the app swaps its coach settings", { timeout: 15_000 }, () => {
  it("ends a reply that runs when the first refresh starts", async () => {
    const app = await openCoach();
    await app.send("early");
    await app.modelAsked();
    void app.refresh();
    app.ownerAnswer.open();
    await app.swapWaits();
    app.modelAnswer.open();
    await app.replyEnds();
    await app.swapIsDone();
  });

  it("answers a message while intervals.icu still checks the account", async () => {
    const app = await openCoach();
    void app.refresh();
    await app.ownerAsked();
    app.modelAnswer.open();
    await app.send("during the check");
    await app.replyEnds();
    app.ownerAnswer.open();
    await app.swapIsDone();
  });

  it("ends a reply that runs when the account check ends", async () => {
    const app = await openCoach();
    void app.refresh();
    await app.ownerAsked();
    await app.send("during the check");
    await app.modelAsked();
    app.ownerAnswer.open();
    await app.swapWaits();
    app.modelAnswer.open();
    await app.replyEnds();
    await app.swapIsDone();
  });

  it("ends a reply that runs when a failed first refresh is tried again", async () => {
    const app = await openCoach({ ownerFailsFirst: true });
    await expect(app.refresh()).rejects.toThrow("synthetic network failure");
    await app.send("later");
    await app.modelAsked();
    await app.ownerAskedAgain();
    app.ownerAnswer.open();
    await app.swapWaits();
    app.modelAnswer.open();
    await app.replyEnds();
    await app.swapIsDone();
  });

  it("ends a reply and then the save when the same intervals.icu key is saved again", async () => {
    const app = await openCoach();
    await app.send("early");
    await app.modelAsked();
    app.ownerAnswer.open();
    const saved = app.coach.operations.configureRuntime(sameKey);
    await app.swapWaits();
    app.modelAnswer.open();
    await app.replyEnds();
    await app.swapIsDone();
    await expect(saved).resolves.toMatchObject({ status: "applied" });
  });

  it("ends a reply when a save waits for it and the first refresh waits for the save", async () => {
    const app = await openCoach();
    await app.send("early");
    await app.modelAsked();
    const saved = app.coach.operations.configureRuntime(sameTimezone);
    await app.swapWaits();
    void app.refresh();
    await app.ownerAsked();
    app.ownerAnswer.open();
    app.modelAnswer.open();
    await app.replyEnds();
    await app.swapIsDone();
    await expect(saved).resolves.toMatchObject({ status: "applied" });
  });

  it("ends the reply to a queued message that the app sends by itself after a new start", async () => {
    const root = await makeRoot();
    const before = await openCoach({ root, sendsNothing: true });
    await before.send("queued");
    await before.isQueued("queued");
    await before.close();

    const app = await openCoach({ root });
    await app.modelAsked();
    void app.refresh();
    app.ownerAnswer.open();
    await app.swapWaits();
    app.modelAnswer.open();
    await app.replyEnds();
    await app.swapIsDone();
    expect(app.timesModelAsked()).toBe(1);
  });

  it("ends a reply that uses its tools while the swap waits for it", async () => {
    const app = await openCoach({
      useTools: [
        { name: "read_plan_reference", input: {} },
        { name: "request_plan_change", input: {} },
        { name: "conversation_search", input: { query: "ride" } },
        { name: "intervals_fetch_athlete", input: {} },
        { name: "start_plan_creation", input: {} },
      ],
    });
    await app.send("early");
    await app.modelAsked();
    void app.refresh();
    app.ownerAnswer.open();
    await app.swapWaits();
    app.modelAnswer.open();
    await app.replyEnds();
    await app.swapIsDone();
    expect(app.toolAnswers, "every tool gave its real answer").toMatchObject([
      { data: { reason: "no-plan" } },
      { status: "no-plan" },
      { data: { status: "results" } },
      { data: { error: "store_read_unavailable" } },
      { status: "opened", outcome: "created" },
    ]);
  });

  it("stops a reply while intervals.icu still checks the account", async () => {
    const app = await openCoach();
    void app.refresh();
    await app.ownerAsked();
    await app.send("during the check");
    await app.modelAsked();
    await expect(app.stop()).resolves.toEqual({ status: "accepted" });
    await app.replyEnds();
    app.ownerAnswer.open();
    await app.swapIsDone();
  });

  it("stops a reply while the swap waits for it", async () => {
    const app = await openCoach();
    await app.send("early");
    await app.modelAsked();
    void app.refresh();
    app.ownerAnswer.open();
    await app.swapWaits();
    await expect(app.stop()).resolves.toEqual({ status: "accepted" });
    await app.replyEnds();
    await app.swapIsDone();
  });

  it("ends a reply that starts after the first refresh", async () => {
    const app = await openCoach();
    app.ownerAnswer.open();
    app.modelAnswer.open();
    await app.refresh().catch(() => undefined);
    await app.send("after");
    await app.replyEnds();
    await app.swapIsDone();
  });
});

describe(
  "a reply that is refused while a change of the settings waits",
  { timeout: 15_000 },
  () => {
    it.each([
      ["the first refresh", undefined],
      ["a save of the same intervals.icu key", sameKey],
      ["a save of the same time zone", sameTimezone],
    ])("is remembered after %s and after a new start", async (_name, save) => {
      const app = await openCoach({ refusesReplies: true });
      await app.send("early");
      await app.modelAsked();
      app.ownerAnswer.open();
      const change =
        save === undefined ? app.refresh() : app.coach.operations.configureRuntime(save);
      await app.swapWaits();
      await app.replyRuns();
      app.modelAnswer.open();
      await app.stoppedFor("provider-refused");
      await change;

      await app.checkTheAi();
      await app.aiCheckSays("not-answering");
      await app.close();

      const again = await openCoach({ root: app.root });
      await again.aiCheckSays("not-answering");
    });
  },
);

describe("a save while the first refresh waits for a reply", { timeout: 15_000 }, () => {
  async function openWithWaitingSwap(options: { readonly intervalsKey?: string } = {}) {
    const app = await openCoach(options);
    await app.send("early");
    await app.modelAsked();
    const refreshed = app.refresh();
    app.ownerAnswer.open();
    await app.swapWaits();
    return { app, refreshed };
  }

  it.each([
    ["a disconnect", disconnect],
    ["a new key", { intervals: { api_key: "synthetic-other-key" } }],
    ["another athlete", { intervals: { athlete_id: "synthetic-other" } }],
  ])("refuses %s at once, and the refresh still finishes", async (_name, change) => {
    const { app, refreshed } = await openWithWaitingSwap();
    const save = app.save(change);
    await vi.waitFor(() => expect(save.answer()).toEqual(busyReplying));
    const settings = await app.coach.operations.getRuntimeConfig({});
    expect(settings.intervals).toMatchObject({
      athlete_id: "synthetic",
      credential_configured: true,
      credential_verification_pending: true,
    });
    app.modelAnswer.open();
    await app.replyEnds();
    await expect(refreshed).resolves.toBeUndefined();
    await app.swapIsDone();
    expect(app.downloads()).toBe(1);
  });

  it("applies the same key after the reply, and the refresh finishes", async () => {
    const { app, refreshed } = await openWithWaitingSwap();
    const save = app.save(sameKey);
    await afterAllReadyWork();
    expect(save.answer()).toBeUndefined();
    app.modelAnswer.open();
    await app.replyEnds();
    await expect(refreshed).resolves.toBeUndefined();
    await vi.waitFor(() => expect(save.answer()).toMatchObject({ status: "applied" }));
    await app.swapIsDone();
  });

  it("answers a disconnect at once when there is no key to clear", async () => {
    const { app, refreshed } = await openWithWaitingSwap({ intervalsKey: "" });
    const newKey = app.save(firstKey);
    await vi.waitFor(() => expect(newKey.answer()).toEqual(busyReplying));
    const save = app.save(disconnect);
    await vi.waitFor(() =>
      expect(save.answer()).toEqual({
        schemaVersion: 3,
        status: "refused",
        reason: "credential-required",
      }),
    );
    app.modelAnswer.open();
    await app.replyEnds();
    await expect(refreshed).resolves.toBeUndefined();
    expect((await app.coach.operations.getRuntimeConfig({})).intervals).toMatchObject({
      credential_configured: false,
    });
  });

  it("downloads the training data by itself when a refused first key is sent again", async () => {
    const { app, refreshed } = await openWithWaitingSwap({ intervalsKey: "" });
    const refused = app.save(firstKey);
    await vi.waitFor(() => expect(refused.answer()).toEqual(busyReplying));
    app.modelAnswer.open();
    await app.replyEnds();
    await expect(refreshed).resolves.toBeUndefined();
    const downloadsBefore = app.downloads();

    const again = app.save(firstKey);
    await vi.waitFor(() => expect(again.answer()).toMatchObject({ status: "applied" }));
    await vi.waitFor(() => expect(app.downloads()).toBe(downloadsBefore + 1));
    await app.swapIsDone();
  });

  it("does not do a refused disconnect after the reply", async () => {
    const app = await openCoach();
    app.ownerAnswer.open();
    await app.refresh();
    await app.send("early");
    await app.modelAsked();
    const save = app.save(disconnect);
    await vi.waitFor(() => expect(save.answer()).toEqual(busyReplying));
    app.modelAnswer.open();
    await app.replyEnds();
    await afterAllReadyWork();
    await app.swapIsDone();
  });

  it("starts the refresh again when a disconnect ended it and is then refused", async () => {
    const held = gate();
    const app = await openCoach({ download: () => held.opened });
    app.ownerAnswer.open();
    const refreshed = app.refresh();
    await vi.waitFor(() => expect(app.downloads()).toBe(1));
    const save = app.save(disconnect);
    await app.send("after the disconnect");
    await app.replyRuns();
    held.open();
    await expect(refreshed).rejects.toThrow("intervals.icu credential cleared");
    await vi.waitFor(() => expect(save.answer()).toEqual(busyReplying));
    app.modelAnswer.open();
    await app.replyEnds();
    await vi.waitFor(() => expect(app.downloads()).toBe(2), { timeout: REPLY_MUST_END_MS });
    await app.swapIsDone();
  });
});

describe("a tried again Delete everything", { timeout: 15_000 }, () => {
  const erasedAt = Date.parse("1998-03-02T08:00:00Z");
  const oldTurn = {
    id: "turn-old",
    kind: "turn",
    occurredAtMs: erasedAt - 1,
    localDay: "1998-03-02",
    displayJson: JSON.stringify({
      version: 1,
      kind: "turn-completed",
      chatId: "desktop",
      turnId: "old",
      completedAt: new Date(erasedAt - 1).toISOString(),
      athleteText: "Synthetic old question.",
      coachText: "Synthetic old answer.",
      attachments: [
        {
          attachmentId: "synthetic-attachment",
          displayName: "synthetic.pdf",
          kind: "document",
          extension: "pdf",
        },
      ],
    }),
    modelJson: null,
    modelTokens: 0,
    source: "live",
  } as const;

  it("ends together with a reply and a save that started while it ran", async () => {
    const app = await openCoach();
    const timeline = createCoachTimelineRepository(app.store);
    await timeline.insertEntries([oldTurn]);
    await timeline.recordErasure({
      beforeMs: Number.MAX_SAFE_INTEGER,
      scope: "everything",
      erasedAtMs: erasedAt,
    });
    const storeLane = app.holdStoreLane();
    const erased = app.coach.operations.retryConversationMigration!({});
    await storeLane.isWaitedFor();
    await app.send("while the erase runs");
    await app.replyRuns();
    const saved = app.coach.operations.configureRuntime(sameTimezone);
    await app.swapWaits();
    app.modelAnswer.open();
    storeLane.open();
    await app.replyEnds();
    await expect(erased).resolves.toMatchObject({ status: "empty" });
    await expect(saved).resolves.toMatchObject({ status: "applied" });
  });
});

describe("a first intervals.icu key", { timeout: 15_000 }, () => {
  it("lets no other store work run while its account claim is written", async () => {
    const steps: string[] = [];
    const written = gate();
    const app = await openCoach({
      intervalsKey: "",
      claim: async () => {
        steps.push("claim starts");
        await written.opened;
        steps.push("claim ends");
      },
    });
    app.ownerAnswer.open();
    const save = app.save(firstKey);
    await vi.waitFor(() => expect(steps).toEqual(["claim starts"]));
    const otherWork = app.coach.operations.getLanguagePreference!({}).then(() => {
      steps.push("other work ends");
    });
    await afterAllReadyWork();
    written.open();
    await otherWork;
    expect(steps).toEqual(["claim starts", "claim ends", "other work ends"]);
    await vi.waitFor(() => expect(save.answer()).toMatchObject({ status: "applied" }));
  });
});

describe("a first intervals.icu key that cannot be saved", { timeout: 15_000 }, () => {
  const before = "sentinel: unchanged\n";

  it("keeps the old settings and answers the next message when the account claim fails", async () => {
    const app = await openCoach({
      intervalsKey: "",
      claim: () => Promise.reject(new Error("synthetic claim failure")),
    });
    await writeFile(app.configFile, before);
    app.ownerAnswer.open();
    await expect(app.coach.operations.configureRuntime(firstKey)).rejects.toThrow(
      "synthetic claim failure",
    );
    expect(await readFile(app.configFile, "utf8")).toBe(before);
    await expect(app.coach.operations.getRuntimeConfig({})).resolves.toMatchObject({
      intervals: { credential_configured: false },
    });
    app.modelAnswer.open();
    await app.send("next");
    await app.replyEnds();
  });

  it("keeps the old settings and lets calls in when the store closes at the swap", async () => {
    const claim = vi.fn(async () => undefined);
    const app = await openCoach({ intervalsKey: "", claim });
    await writeFile(app.configFile, before);
    app.ownerAnswer.open();
    app.closeStoreAtTheSwap();
    await expect(app.coach.operations.configureRuntime(firstKey)).rejects.toThrow("closed");
    expect(claim).not.toHaveBeenCalled();
    expect(await readFile(app.configFile, "utf8")).toBe(before);
    await expect(app.coach.operations.getRuntimeConfig({})).resolves.toMatchObject({
      intervals: { credential_configured: false },
    });
    await expect(
      app.coach.engine.stopChat!({ chatId: "desktop", turnId: "turn-1" }),
    ).resolves.toEqual({ stopped: false });
  });
});
