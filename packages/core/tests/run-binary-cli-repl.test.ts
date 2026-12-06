import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { z } from "zod";
import type { CoachEngine } from "@enduragent/coach-contract";
import type { Config } from "../src/config.js";
import type { RunBinaryHooks } from "../src/run-binary.js";
import type { Sport } from "../src/sport.js";
import { cyclingBinary } from "./helpers/cycling-binary-fixture.js";

const sport: Sport = {
  id: "cycling",
  soul: "",
  skills: {},
  sessionClusterGapMinutes: 30,
  memorySections: [],
  mustPreserveTokens: () => [],
  intervalsActivityTypes: ["Ride"],
  athleteProfileSchema: z.object({}),
  tools: () => [],
};

const preparingSport: Sport = {
  ...sport,
  workoutPreparation: {
    version: "aggregate-v1",
    replacesTools: [],
    createTool: () => {
      throw new Error("The engine is replaced in this test.");
    },
  },
};

type ChatReply = Awaited<ReturnType<CoachEngine["chat"]>>;

function deferred(): { promise: Promise<ChatReply>; resolve: (reply: ChatReply) => void } {
  let resolve!: (reply: ChatReply) => void;
  const promise = new Promise<ChatReply>((settle) => {
    resolve = settle;
  });
  return { promise, resolve };
}

describe("runBinary CLI REPL", { timeout: 15_000 }, () => {
  let dataDir: string;
  let originalArgv: string[];
  let sendLine: ((line: string) => Promise<void>) | undefined;
  let closeRepl: (() => void) | undefined;
  let replClosed: boolean;
  let intervals: Config["intervals"];
  let exit: MockInstance<typeof process.exit>;
  const prompt = vi.fn(() => {
    if (replClosed) throw new Error("readline was closed");
  });
  const chat = vi.fn(
    async (
      _input: Parameters<CoachEngine["chat"]>[0],
      _onEvent?: Parameters<CoachEngine["chat"]>[1],
    ): Promise<ChatReply> => ({ text: "Ready." }),
  );
  const settle = vi.fn(async () => undefined);

  beforeEach(async () => {
    vi.resetModules();
    chat.mockClear();
    prompt.mockClear();
    settle.mockClear();
    sendLine = undefined;
    closeRepl = undefined;
    replClosed = false;
    intervals = { apiKey: "", athleteId: "0" };
    dataDir = mkdtempSync(join(tmpdir(), "enduragent-cli-repl-"));
    originalArgv = process.argv;
    process.argv = ["node", "cycling-coach"];
    vi.stubEnv("ENDURAGENT_LANGUAGE", "en");
    vi.spyOn(console, "log").mockImplementation(() => {});
    exit = vi.spyOn(process, "exit").mockImplementation((() => undefined) as never);
    const config: Config = {
      dataSource: "platform",
      llm: {
        provider: "openai-codex",
        model: "gpt-5.4",
        apiKey: "",
        authProfile: "openai-codex",
      },
      intervals: { apiKey: "", athleteId: "0" },
      telegram: { botToken: "" },
      session: {
        historyTokenBudgetRatio: 0.3,
        idleMinutes: 0,
        dailyResetHour: 4,
        resetArchiveRetentionDays: 0,
        timezone: "",
      },
      contextWindowTokens: 272_000,
      dataDir,
    };
    vi.doMock("../src/config.js", () => ({
      CONFIG_DIR: dataDir,
      readConfigYaml: () => ({}),
      configuredDataDir: () => dataDir,
      envInt: () => undefined,
      loadConfig: () => ({ ...config, intervals }),
      resolveConfigSecrets: async (value: Config) => value,
    }));
    vi.doMock("../src/process-guard.js", async () => {
      const actual =
        await vi.importActual<typeof import("../src/process-guard.js")>("../src/process-guard.js");
      return { ...actual, installCrashHandlers: vi.fn() };
    });
    vi.doMock("../src/sport.js", () => ({ getEffectiveSections: () => [] }));
    vi.doMock("../src/memory/orphan-sections.js", () => ({ warnOrphanSections: vi.fn() }));
    vi.doMock("../src/usage-ledger.js", () => ({ appendUsageLine: vi.fn() }));
    vi.doMock("../src/reference/runtime.js", () => ({
      bootstrapReference: async () => ({ scheduler: { stop: vi.fn() } }),
    }));
    vi.doMock("../src/agent/coach-engine.js", () => ({
      createCoachEngine: () => ({
        chat,
        settle,
        getMemory: () => undefined,
        confirmations: { peek: () => undefined },
      }),
    }));
    vi.doMock("node:readline", () => ({
      createInterface: () => ({
        on: (event: string, handler: (line: string) => Promise<void>) => {
          if (event === "line") sendLine = handler;
          if (event === "close") {
            closeRepl = () => {
              replClosed = true;
              void handler("");
            };
          }
        },
        prompt,
        close: vi.fn(() => closeRepl?.()),
      }),
    }));
  }, 60_000);

  afterEach(() => {
    process.argv = originalArgv;
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    rmSync(dataDir, { recursive: true, force: true });
  });

  async function start(hooks: RunBinaryHooks = {}, coachSport: Sport = sport) {
    const { runBinary } = await import("../src/run-binary.js");
    await runBinary(coachSport, cyclingBinary, hooks);
    if (sendLine === undefined || closeRepl === undefined) {
      throw new Error("CLI startup did not install its line and close handlers");
    }
    return { sendLine, closeRepl };
  }

  it("starts and answers while intervals.icu is unreachable", async () => {
    intervals = { apiKey: "synthetic-intervals-key", athleteId: "i000000" };
    const intervalsRequests = vi
      .spyOn(globalThis, "fetch")
      .mockRejectedValue(new TypeError("synthetic intervals.icu outage"));

    const cli = await start({ workoutChangeSets: "aggregate-v1" }, preparingSport);
    await cli.sendLine("how was my week?");

    expect(intervalsRequests).toHaveBeenCalled();
    expect(chat.mock.calls.map(([input]) => input.message)).toEqual(["how was my week?"]);
    expect(exit).not.toHaveBeenCalled();
  });

  it("runs a second typed line only after the first turn finishes", async () => {
    const cli = await start();
    const firstReply = deferred();
    chat.mockImplementationOnce(() => firstReply.promise);

    const first = cli.sendLine("first question");
    const second = cli.sendLine("second question");
    await vi.waitFor(() => expect(chat).toHaveBeenCalledTimes(1));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(chat).toHaveBeenCalledTimes(1);

    firstReply.resolve({ text: "First answer." });
    await Promise.all([first, second]);
    expect(chat.mock.calls.map(([input]) => input.message)).toEqual([
      "first question",
      "second question",
    ]);
  });

  it("clears the crash breadcrumb when the athlete exits the CLI", async () => {
    const cli = await start();
    expect(existsSync(join(dataDir, "last-run.json"))).toBe(true);

    cli.closeRepl();
    await vi.waitFor(() => expect(exit).toHaveBeenCalledWith(0));
    expect(settle).toHaveBeenCalledOnce();
    expect(existsSync(join(dataDir, "last-run.json"))).toBe(false);
  });

  it("drops queued lines and stops prompting once the CLI closes mid-turn", async () => {
    const cli = await start();
    prompt.mockClear();
    const firstReply = deferred();
    chat.mockImplementationOnce(() => firstReply.promise);

    const first = cli.sendLine("first question");
    const queued = cli.sendLine("queued question");
    await vi.waitFor(() => expect(chat).toHaveBeenCalledTimes(1));
    cli.closeRepl();
    firstReply.resolve({ text: "First answer." });

    await expect(first).resolves.toBeUndefined();
    await expect(queued).resolves.toBeUndefined();
    expect(chat).toHaveBeenCalledTimes(1);
    expect(prompt).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(exit).toHaveBeenCalledWith(0));
  });
});
