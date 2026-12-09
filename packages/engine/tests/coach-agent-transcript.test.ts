import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TurnEvent } from "@enduragent/coach-contract";
import { cyclingSport } from "@enduragent/sport-cycling";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CoachAgent } from "../src/agent/coach-agent.js";
import type {
  EngineHostPorts,
  ModelTransport,
  ConversationResetInput,
  TranscriptCompletedTurnInput,
  TranscriptInterruptedTurnInput,
} from "../src/host-ports.js";
import type { GenerateResult } from "../src/sport.js";
import { baseAgentConfig } from "./helpers/base-agent-config.js";

const roots: string[] = [];

function makeDataDir(): string {
  const dataDir = mkdtempSync(join(tmpdir(), "engine-transcript-"));
  roots.push(dataDir);
  mkdirSync(join(dataDir, "memory"), { recursive: true });
  return dataDir;
}

function result(text: string): GenerateResult {
  const usage = {
    inputTokens: 2,
    outputTokens: 1,
    totalTokens: 3,
    inputTokenDetails: {
      noCacheTokens: 2,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
    },
    outputTokenDetails: { textTokens: 1, reasoningTokens: 0 },
  };
  return {
    text,
    toolCalls: [],
    finishReason: "stop",
    usage,
    totalUsage: usage,
    steps: 1,
  };
}

function harness(input: {
  generate: ModelTransport["generate"];
  classifyFailure?: EngineHostPorts["classifyFailure"];
  appendCompletedTurn?: (turn: TranscriptCompletedTurnInput) => void;
  appendInterruptedTurn?: (turn: TranscriptInterruptedTurnInput) => void;
  config?: Partial<EngineHostPorts["config"]["session"]>;
  randomId?: () => string;
  planningRead?: EngineHostPorts["planningRead"];
  planCreation?: EngineHostPorts["planCreation"];
}) {
  const dataDir = makeDataDir();
  const base = baseAgentConfig(dataDir);
  const completed: TranscriptCompletedTurnInput[] = [];
  const interrupted: TranscriptInterruptedTurnInput[] = [];
  const boundaries: ConversationResetInput[] = [];
  const warnings: Array<{ event: string; error: unknown; fields: unknown }> = [];
  vi.spyOn(base.chatStore, "resetConversation").mockImplementation((boundary) => {
    boundaries.push(boundary);
  });
  const ports: EngineHostPorts = {
    ...base,
    config: {
      ...base.config,
      session: { ...base.config.session, timezone: "UTC", ...input.config },
    },
    now: () => Date.parse("2026-07-22T12:34:56.789Z"),
    randomId: input.randomId ?? (() => "turn-transcript-1"),
    classifyFailure: input.classifyFailure ?? base.classifyFailure,
    logger: {
      ...base.logger,
      warn: (event, error, fields) => warnings.push({ event, error, fields }),
    },
    transcriptWriter: {
      appendCompletedTurn: input.appendCompletedTurn ?? ((turn) => completed.push(turn)),
      appendInterruptedTurn: input.appendInterruptedTurn ?? ((turn) => interrupted.push(turn)),
    },
    modelTransportDecorator: () => ({ generate: input.generate }),
    ...(input.planningRead === undefined ? {} : { planningRead: input.planningRead }),
    ...(input.planCreation === undefined ? {} : { planCreation: input.planCreation }),
  };
  return {
    dataDir,
    completed,
    interrupted,
    boundaries,
    warnings,
    agent: new CoachAgent(cyclingSport, ports),
  };
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe("CoachAgent transcript recording", () => {
  it("records one original-athlete/canonical-coach pair before final delivery", async () => {
    const trace: string[] = [];
    const completed: TranscriptCompletedTurnInput[] = [];
    const setup = harness({
      generate: async () => result("  canonical coach text 🚴  "),
      appendCompletedTurn: (turn) => {
        trace.push("transcript");
        completed.push(turn);
      },
    });
    const events: TurnEvent[] = [];

    const text = await setup.agent.chat(
      "chat-normal",
      "  original athlete text\n",
      undefined,
      (event) => {
        events.push(event);
        if (event.type === "final-text") trace.push("final");
      },
    );

    expect(text).toBe("  canonical coach text 🚴  ");
    expect(completed).toEqual([
      {
        chatId: "chat-normal",
        turnId: "turn-transcript-1",
        completedAt: "2026-07-22T12:34:56.789Z",
        athleteText: "  original athlete text\n",
        coachText: "  canonical coach text 🚴  ",
      },
    ]);
    expect(trace).toEqual(["transcript", "final"]);
    expect(events.filter((event) => event.type === "final-text")).toHaveLength(1);
  });

  it("records once across overflow compaction and retry", async () => {
    let chatAttempts = 0;
    const setup = harness({
      classifyFailure: () => "overflow",
      generate: async (request) => {
        if (request.options.caller === "flush") return result("flush complete");
        if (request.options.caller === "compact") return result("compact summary");
        chatAttempts += 1;
        if (chatAttempts === 1) throw new Error("synthetic overflow");
        return result("recovered response");
      },
    });

    await expect(setup.agent.chat("chat-retry", "athlete retry text")).resolves.toBe(
      "recovered response",
    );
    expect(chatAttempts).toBe(2);
    expect(setup.completed).toHaveLength(1);
    expect(setup.completed[0]).toMatchObject({
      athleteText: "athlete retry text",
      coachText: "recovered response",
    });
  });

  it("emits and persists one Desktop Plan reference before final text", async () => {
    const setup = harness({
      planningRead: {
        getPlanningReadModel: async () => ({
          schemaVersion: 1,
          status: "ready",
          asOfDateKey: 20260826,
          plan: {
            id: "plan-1",
            name: "Twelve-week base",
            goal: "Build consistency",
            lifecycle: "active",
            startDateKey: 20260824,
            targetDateKey: null,
            currentWeek: 1,
            totalWeeks: 12,
            phase: "Base",
            weekStartDateKey: 20260824,
            weekEndDateKey: 20260830,
            workouts: [],
            todayWorkout: null,
            navigation: { destination: "plan", focus: "active-plan", entityId: "plan-1" },
          },
        }),
      },
      generate: async (request) => {
        const planTool = request.options.tools?.read_plan_reference;
        if (planTool?.execute === undefined) throw new TypeError("Plan reference tool missing");
        await (planTool.execute as (input: unknown, options: unknown) => Promise<unknown>)(
          { kind: "active_plan_summary" },
          { toolCallId: "tool-1", experimental_context: request.options.context },
        );
        return result("Your current Plan is Twelve-week base.");
      },
    });
    const events: TurnEvent[] = [];

    await setup.agent.chat("desktop", "Show my Plan", undefined, (event) => events.push(event));

    const selection = { kind: "active_plan_summary" as const, planId: "plan-1" };
    expect(setup.completed).toMatchObject([{ planReference: selection }]);
    expect(events.slice(-2)).toEqual([
      { type: "plan-reference", turnId: "turn-transcript-1", selection },
      {
        type: "final-text",
        turnId: "turn-transcript-1",
        text: "Your current Plan is Twelve-week base.",
      },
    ]);
  });

  it("offers the Desktop coach the same tools as the Telegram coach, with no Plan handoff", async () => {
    const offered: string[][] = [];
    const setup = harness({
      generate: async (request) => {
        offered.push(Object.keys(request.options.tools ?? {}).sort());
        return result("Ask me here and I will change it with you.");
      },
    });

    await setup.agent.chat("desktop", "Can we move Friday?");
    await setup.agent.chat("telegram:42", "Can we move Friday?");

    expect(offered).toHaveLength(2);
    expect(offered[0]).not.toContain("request_plan_handoff");
    expect(offered[0]).toEqual(offered[1]);
    expect(setup.completed[0]).not.toHaveProperty("planHandoff");
  });

  it("opens Plan creation for a Plan asked in plain words, and tells the desktop window once before final text", async () => {
    const open = vi.fn(async () => ({ status: "opened" as const, outcome: "created" as const }));
    const answers: unknown[] = [];
    const setup = harness({
      planCreation: { open, change: vi.fn() },
      generate: async (request) => {
        const start = request.options.tools?.start_plan_creation;
        if (start?.execute === undefined) throw new TypeError("Plan creation tool missing");
        answers.push(
          await (start.execute as (input: unknown, options: unknown) => Promise<unknown>)(
            {},
            { toolCallId: "tool-1", experimental_context: request.options.context },
          ),
        );
        return result("Plan creation is open below. Its first question is waiting.");
      },
    });
    const events: TurnEvent[] = [];

    await setup.agent.chat(
      "desktop",
      "I want a training plan for my gran fondo in January",
      undefined,
      (event) => events.push(event),
    );

    expect(open).toHaveBeenCalledTimes(1);
    expect(answers).toEqual([{ status: "opened", outcome: "created" }]);
    expect(events.slice(-2)).toEqual([
      { type: "plan-creation-opened", turnId: "turn-transcript-1" },
      {
        type: "final-text",
        turnId: "turn-transcript-1",
        text: "Plan creation is open below. Its first question is waiting.",
      },
    ]);
    expect(Object.keys(setup.completed[0] ?? {}).sort()).toEqual([
      "athleteText",
      "chatId",
      "coachText",
      "completedAt",
      "turnId",
    ]);
  });

  const planChangeHarness = (lifecycle: "active" | "draft" | null, answers: unknown[]) =>
    harness({
      planningRead: {
        getPlanningReadModel: async () =>
          (lifecycle === null
            ? { schemaVersion: 1, status: "no-plan", asOfDateKey: 20260722, plan: null }
            : {
                schemaVersion: 1,
                status: "ready",
                asOfDateKey: 20260722,
                plan: { lifecycle },
              }) as never,
      },
      generate: async (request) => {
        const change = request.options.tools?.request_plan_change;
        if (change?.execute === undefined) throw new TypeError("Plan Change tool missing");
        answers.push(
          await (change.execute as (input: unknown, options: unknown) => Promise<unknown>)(
            {},
            { toolCallId: "tool-1", experimental_context: request.options.context },
          ),
        );
        return result("I sent that to Plan Change below.");
      },
    });

  it("hands a typed change to the active Plan to Plan Change with the athlete's own words", async () => {
    const answers: unknown[] = [];
    const setup = planChangeHarness("active", answers);
    const events: TurnEvent[] = [];
    const athleteText =
      "Please make next week's Tuesday controlled effort an easy endurance ride instead.";

    await setup.agent.chat("desktop", athleteText, undefined, (event) => events.push(event));

    expect(answers).toEqual([{ status: "requested" }]);
    expect(events.slice(-2)).toEqual([
      { type: "plan-change-requested", turnId: "turn-transcript-1", text: athleteText },
      {
        type: "final-text",
        turnId: "turn-transcript-1",
        text: "I sent that to Plan Change below.",
      },
    ]);
  });

  it.each([
    { chatId: "desktop", lifecycle: null, status: "no-plan" },
    { chatId: "desktop", lifecycle: "draft", status: "no-plan" },
    { chatId: "telegram:42", lifecycle: "active", status: "unavailable" },
  ] as const)(
    "requests no Plan Change in $chatId when the Plan is $lifecycle",
    async ({ chatId, lifecycle, status }) => {
      const answers: unknown[] = [];
      const setup = planChangeHarness(lifecycle, answers);
      const events: TurnEvent[] = [];

      await setup.agent.chat(chatId, "Make Tuesday easy", undefined, (event) => events.push(event));

      expect(answers).toEqual([{ status }]);
      expect(events.map((event) => event.type)).not.toContain("plan-change-requested");
    },
  );

  it("keeps Plan creation on the desktop Coach page: a Telegram Plan request opens nothing", async () => {
    const open = vi.fn(async () => ({ status: "opened" as const, outcome: "created" as const }));
    const answers: unknown[] = [];
    const setup = harness({
      planCreation: { open, change: vi.fn() },
      generate: async (request) => {
        const start = request.options.tools?.start_plan_creation;
        if (start?.execute === undefined) throw new TypeError("Plan creation tool missing");
        answers.push(
          await (start.execute as (input: unknown, options: unknown) => Promise<unknown>)(
            {},
            { toolCallId: "tool-1", experimental_context: request.options.context },
          ),
        );
        return result("Plans are made on the Coach page of the Enduragent desktop app.");
      },
    });
    const events: TurnEvent[] = [];

    await setup.agent.chat("telegram:42", "Make me a plan", undefined, (event) =>
      events.push(event),
    );

    expect(open).not.toHaveBeenCalled();
    expect(answers).toEqual([{ status: "unavailable" }]);
    expect(events.map((event) => event.type)).not.toContain("plan-creation-opened");
  });

  const changeHarness = (
    change: NonNullable<EngineHostPorts["planCreation"]>["change"],
    answers: unknown[],
  ) =>
    harness({
      planCreation: { open: vi.fn(), change },
      generate: async (request) => {
        const tool = request.options.tools?.change_plan_creation;
        if (tool?.execute === undefined) throw new TypeError("Plan creation change tool missing");
        answers.push(
          await (tool.execute as (input: unknown, options: unknown) => Promise<unknown>)(
            { change: { kind: "week", weeklyHoursLimit: 6 } },
            { toolCallId: "tool-1", experimental_context: request.options.context },
          ),
        );
        return result("Your usual week is now 6 hours.");
      },
    });

  it("changes one Plan creation input from desktop words and tells the window once before final text", async () => {
    const change = vi.fn(async () => ({ status: "changed" as const }));
    const answers: unknown[] = [];
    const setup = changeHarness(change, answers);
    const events: TurnEvent[] = [];

    await setup.agent.chat("desktop", "Make my week 6 hours", undefined, (event) =>
      events.push(event),
    );

    expect(change).toHaveBeenCalledWith({ kind: "week", weeklyHoursLimit: 6 });
    expect(answers).toEqual([{ status: "changed" }]);
    expect(events.slice(-2)).toEqual([
      { type: "plan-creation-opened", turnId: "turn-transcript-1" },
      {
        type: "final-text",
        turnId: "turn-transcript-1",
        text: "Your usual week is now 6 hours.",
      },
    ]);
  });

  it.each([
    { status: "rejected" as const, reason: "invalid-input" },
    { status: "no-creation" as const },
  ])(
    "passes a desktop change result $status through without telling the window",
    async (outcome) => {
      const change = vi.fn(async () => outcome);
      const answers: unknown[] = [];
      const setup = changeHarness(change, answers);
      const events: TurnEvent[] = [];

      await setup.agent.chat("desktop", "Make my week 6 hours", undefined, (event) =>
        events.push(event),
      );

      expect(answers).toEqual([outcome]);
      expect(events.map((event) => event.type)).not.toContain("plan-creation-opened");
    },
  );

  it("changes nothing from Telegram", async () => {
    const change = vi.fn(async () => ({ status: "changed" as const }));
    const answers: unknown[] = [];
    const setup = changeHarness(change, answers);
    const events: TurnEvent[] = [];

    await setup.agent.chat("telegram:42", "Make my week 6 hours", undefined, (event) =>
      events.push(event),
    );

    expect(change).not.toHaveBeenCalled();
    expect(answers).toEqual([{ status: "unavailable" }]);
    expect(events.map((event) => event.type)).not.toContain("plan-creation-opened");
  });

  it.each(["ENOSPC", "EACCES"])(
    "keeps final delivery exact and single when the transcript writer throws %s",
    async (code) => {
      const append = vi.fn(() => {
        throw Object.assign(new Error("synthetic transcript failure"), { code });
      });
      const setup = harness({
        generate: async () => result("delivered exactly once"),
        appendCompletedTurn: append,
      });
      const events: TurnEvent[] = [];

      await expect(
        setup.agent.chat("chat-failure", "private athlete content", undefined, (event) =>
          events.push(event),
        ),
      ).resolves.toBe("delivered exactly once");

      expect(append).toHaveBeenCalledTimes(1);
      expect(events.filter((event) => event.type === "final-text")).toEqual([
        {
          type: "final-text",
          turnId: "turn-transcript-1",
          text: "delivered exactly once",
        },
      ]);
      expect(setup.warnings).toEqual([
        {
          event: "transcript_record_failed",
          error: undefined,
          fields: {
            operation: "turn-completed",
            reason: code === "ENOSPC" ? "storage-full" : "permission-denied",
          },
        },
      ]);
      expect(JSON.stringify(setup.warnings)).not.toContain("private athlete content");
      expect(JSON.stringify(setup.warnings)).not.toContain("delivered exactly once");
    },
  );

  it("delivers once and logs fixed metadata when transcript capture is too large", async () => {
    const append = vi.fn(() => {
      throw Object.assign(new Error("synthetic oversize transcript failure"), {
        code: "TRANSCRIPT_RECORD_TOO_LARGE",
      });
    });
    const setup = harness({
      generate: async () => result("synthetic exact coach response"),
      appendCompletedTurn: append,
    });
    const events: TurnEvent[] = [];

    await expect(
      setup.agent.chat("chat-oversize", "synthetic athlete input", undefined, (event) =>
        events.push(event),
      ),
    ).resolves.toBe("synthetic exact coach response");

    expect(append).toHaveBeenCalledTimes(1);
    expect(events.filter((event) => event.type === "final-text")).toEqual([
      {
        type: "final-text",
        turnId: "turn-transcript-1",
        text: "synthetic exact coach response",
      },
    ]);
    expect(setup.warnings).toEqual([
      {
        event: "transcript_record_failed",
        error: undefined,
        fields: {
          operation: "turn-completed",
          reason: "record-too-large",
        },
      },
    ]);
  });

  it("records no completed turn for an ordinary terminal failure", async () => {
    const failure = new Error("synthetic terminal failure");
    const setup = harness({
      classifyFailure: () => "invalid_request",
      generate: async () => {
        throw failure;
      },
    });
    const events: TurnEvent[] = [];

    await expect(
      setup.agent.chat("chat-terminal", "not delivered", undefined, (event) => events.push(event)),
    ).rejects.toBe(failure);
    expect(setup.completed).toEqual([]);
    expect(events.some((event) => event.type === "final-text")).toBe(false);
  });

  it("stops only the active response, records its partial text, and accepts the next turn", async () => {
    let releaseFirst: (() => void) | undefined;
    let attempt = 0;
    const setup = harness({
      generate: async (request) => {
        attempt += 1;
        if (attempt > 1) return result("next response");
        request.options.onTextDelta?.("Partial response");
        await new Promise<void>((resolve, reject) => {
          releaseFirst = resolve;
          request.options.signal?.addEventListener(
            "abort",
            () => reject(request.options.signal?.reason ?? new Error("aborted")),
            { once: true },
          );
        });
        return result("unreachable");
      },
    });
    const events: TurnEvent[] = [];
    const first = setup.agent.chat("chat-stop", "stop this", undefined, (event) =>
      events.push(event),
    );

    await vi.waitFor(() => expect(releaseFirst).toBeTypeOf("function"));
    expect(setup.agent.stopChat("chat-stop", "turn-transcript-1")).toBe(true);
    await expect(first).resolves.toBe("Partial response");
    expect(setup.agent.stopChat("chat-stop", "turn-transcript-1")).toBe(false);
    expect(setup.completed).toEqual([]);
    expect(setup.interrupted).toEqual([
      {
        chatId: "chat-stop",
        turnId: "turn-transcript-1",
        completedAt: "2026-07-22T12:34:56.789Z",
        athleteText: "stop this",
        coachText: "Partial response",
      },
    ]);
    expect(events.at(0)).toEqual({
      type: "turn-start",
      turnId: "turn-transcript-1",
      chatId: "chat-stop",
    });
    expect(events.at(-1)).toEqual({
      type: "interrupted",
      turnId: "turn-transcript-1",
      chatId: "chat-stop",
      text: "Partial response",
    });

    await expect(setup.agent.chat("chat-stop", "continue")).resolves.toBe("next response");
    releaseFirst?.();
  });

  it("ignores a delayed Stop for a completed turn after its successor starts", async () => {
    const ids = ["turn-a", "turn-b"];
    let secondStarted!: () => void;
    const activeSecond = new Promise<void>((resolve) => {
      secondStarted = resolve;
    });
    let secondSignal: AbortSignal | undefined;
    let attempt = 0;
    const setup = harness({
      randomId: () => ids.shift() ?? "unexpected-turn",
      generate: async (request) => {
        attempt += 1;
        if (attempt === 1) return result("First response");
        secondSignal = request.options.signal;
        secondStarted();
        await new Promise<void>((_resolve, reject) => {
          request.options.signal?.addEventListener("abort", () => reject(new Error("stopped")), {
            once: true,
          });
        });
        return result("unreachable");
      },
    });

    await setup.agent.chat("chat-stop-scope", "first");
    const second = setup.agent.chat("chat-stop-scope", "second");
    await activeSecond;
    expect(setup.agent.stopChat("chat-stop-scope", "turn-a")).toBe(false);
    expect(secondSignal?.aborted).toBe(false);
    expect(setup.agent.stopChat("chat-stop-scope", "turn-b")).toBe(true);
    await expect(second).resolves.toBe("");
  });

  it.each([
    {
      name: "daily",
      lastMessageTime: "2026-06-11T03:00:00.000Z",
      session: { dailyResetHour: 4, idleMinutes: 0 },
    },
    {
      name: "idle",
      lastMessageTime: "2026-06-11T11:29:00.000Z",
      session: { dailyResetHour: 0, idleMinutes: 30 },
    },
  ])("appends a stale boundary after a successful $name reset", async (fixture) => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-06-11T12:00:00.000Z"));
    const setup = harness({
      config: fixture.session,
      generate: async (request) =>
        request.options.caller === "flush" ? result("flush complete") : result("new response"),
    });
    writeFileSync(
      join(setup.dataDir, "sessions", "stale-chat.jsonl"),
      [
        { role: "user", content: "old athlete", ts: fixture.lastMessageTime },
        { role: "assistant", content: "old coach", ts: fixture.lastMessageTime },
      ]
        .map((line) => JSON.stringify(line))
        .join("\n") + "\n",
      { mode: 0o600 },
    );

    const replyAfterArchive = await setup.agent.chat("stale-chat", "new athlete");
    expect(replyAfterArchive.startsWith("Started a fresh session")).toBe(true);
    expect(replyAfterArchive).toContain("new response");
    expect(setup.boundaries).toEqual([
      {
        chatId: "stale-chat",
        boundaryAt: "2026-07-22T12:34:56.789Z",
        reason: "stale-reset",
      },
    ]);
    expect(setup.completed).toHaveLength(1);
  });
});
