import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { existsSync, mkdtempSync, readdirSync, realpathSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import {
  query as sdkQuery,
  type SDKMessage,
  type SDKUserMessage,
} from "@anthropic-ai/claude-agent-sdk";

import { claudeCliStateEnv, type ClaudeCliRuntime } from "../../src/agent/claude-cli/env.js";
import {
  CLAUDE_CLI_VERSION_FLOOR,
  compareVersions,
  probeVersion,
  resolveClaudeBinary,
} from "../../src/agent/claude-cli/executable.js";
import { buildQueryOptions, startGeneration } from "../../src/agent/claude-cli/session.js";
import { createClaudeWorkingArea } from "../../src/agent/claude-cli/working-area.js";

const ENABLED = process.env.CLAUDE_CLI_E2E !== undefined && process.env.CLAUDE_CLI_E2E !== "";
const MODEL = "haiku";
const DEADLINE_MS = 120_000;
const workingArea = createClaudeWorkingArea();
let root: string | undefined;
let stateDir = "";
let baseEnv: NodeJS.ProcessEnv = process.env;

async function withDeadline<T>(work: Promise<T>, ms: number, label: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const deadline = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error(`${label} exceeded ${ms}ms`)), ms);
  });
  try {
    return await Promise.race([work, deadline]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

async function resolveRuntime(): Promise<ClaudeCliRuntime> {
  const explicitPath =
    process.env.CLAUDE_CLI_E2E_BINARY ?? join(homedir(), ".local", "bin", "claude");
  const binaryPath = await resolveClaudeBinary({ explicitPath });
  if (binaryPath === null) throw new Error("no Claude Code CLI resolved for the gated e2e run");
  return { binaryPath, billing: "subscription" };
}

function transcriptsUnder(root: string, sessionId: string): string[] {
  if (!existsSync(root)) return [];
  return readdirSync(root, { recursive: true, encoding: "utf8" })
    .filter((entry) => entry.endsWith(`${sessionId}.jsonl`))
    .map((entry) => join(root, entry));
}

function neverEndingPrompt(signal: AbortSignal): AsyncIterable<SDKUserMessage> {
  return {
    [Symbol.asyncIterator]: () => ({
      next: async (): Promise<IteratorResult<SDKUserMessage>> => {
        await new Promise<void>((resolve) => {
          if (signal.aborted) {
            resolve();
            return;
          }
          signal.addEventListener("abort", () => resolve(), { once: true });
        });
        return { done: true, value: undefined };
      },
    }),
  };
}

async function collect(iterable: AsyncIterable<SDKMessage>): Promise<SDKMessage[]> {
  const seen: SDKMessage[] = [];
  for await (const message of iterable) seen.push(message);
  return seen;
}

function sessionIdOf(frames: SDKMessage[]): string {
  for (const frame of frames) {
    const id = (frame as unknown as { session_id?: string }).session_id;
    if (typeof id === "string" && id.length > 0) return id;
  }
  throw new Error("no session_id observed in the frame stream");
}

describe.skipIf(!ENABLED)("real Claude Code CLI", () => {
  beforeAll(() => {
    root = realpathSync(mkdtempSync(join(tmpdir(), "enduragent-claude-e2e-")));
    baseEnv = claudeCliStateEnv(process.env, root);
    stateDir = join(root, "claude-cli");
  });

  afterAll(() => {
    if (root !== undefined) rmSync(root, { recursive: true, force: true });
  });

  it(
    "runs a version pre-probe at or above the supported floor",
    async () => {
      const runtime = await resolveRuntime();
      const version = await withDeadline(
        probeVersion(runtime.binaryPath, { workingArea, baseEnv }),
        30_000,
        "version probe",
      );
      expect(compareVersions(version, CLAUDE_CLI_VERSION_FLOOR)).toBeGreaterThanOrEqual(0);
    },
    DEADLINE_MS,
  );

  it(
    "reports a first-party subscription account through accountInfo()",
    async () => {
      const runtime = await resolveRuntime();
      const controller = new AbortController();
      const binding = await workingArea.prepareForLaunch("account");
      const options = buildQueryOptions({
        runtime,
        baseEnv,
        model: MODEL,
        tools: [],
        allowedTools: [],
        mcpServers: {},
        persistSession: false,
        abortController: controller,
        stderr: () => {},
        cwd: binding.cwd,
        assertWorkingArea: binding.assertCurrent,
      });
      const active = sdkQuery({ prompt: neverEndingPrompt(controller.signal), options });
      try {
        const account = await withDeadline(active.accountInfo(), 25_000, "account probe");
        expect(account.apiProvider).toBe("firstParty");
        expect(typeof account.subscriptionType).toBe("string");
        expect(account.subscriptionType).not.toBe("");
      } finally {
        controller.abort();
        await active.return(undefined).catch(() => undefined);
      }
    },
    DEADLINE_MS,
  );

  it(
    "gives a resumed session a fresh maxTurns budget",
    async () => {
      const runtime = await resolveRuntime();
      const firstBinding = await workingArea.prepareForLaunch("generation");
      const first = startGeneration({
        prompt: "Reply with the single word OK.",
        options: buildQueryOptions({
          runtime,
          baseEnv,
          model: MODEL,
          tools: [],
          allowedTools: [],
          mcpServers: {},
          maxTurns: 1,
          stderr: () => {},
          cwd: firstBinding.cwd,
          assertWorkingArea: firstBinding.assertCurrent,
        }),
      });
      const firstFrames = await withDeadline(collect(first.frames()), 60_000, "first generation");
      const sessionId = sessionIdOf(firstFrames);
      expect(firstFrames.some((frame) => frame.type === "assistant")).toBe(true);

      const resumeBinding = await workingArea.prepareForLaunch("resume");
      const second = startGeneration({
        prompt: "Reply with the single word OK.",
        options: buildQueryOptions({
          runtime,
          baseEnv,
          model: MODEL,
          tools: [],
          allowedTools: [],
          mcpServers: {},
          maxTurns: 1,
          resume: sessionId,
          stderr: () => {},
          cwd: resumeBinding.cwd,
          assertWorkingArea: resumeBinding.assertCurrent,
        }),
      });
      const secondFrames = await withDeadline(
        collect(second.frames()),
        60_000,
        "resumed generation",
      );

      expect(sessionIdOf(secondFrames)).toBe(sessionId);
      expect(secondFrames.some((frame) => frame.type === "assistant")).toBe(true);
    },
    DEADLINE_MS,
  );

  it.each(["/status", "/review"])(
    "delivers %s to the model as plain text instead of running a Claude Code command",
    async (prompt) => {
      const runtime = await resolveRuntime();
      const binding = await workingArea.prepareForLaunch("generation");
      const generation = startGeneration({
        prompt,
        options: buildQueryOptions({
          runtime,
          baseEnv: process.env,
          model: MODEL,
          systemPrompt: "Reply with the user's message exactly as written and nothing else.",
          tools: [],
          allowedTools: [],
          mcpServers: {},
          maxTurns: 1,
          persistSession: false,
          stderr: () => {},
          cwd: binding.cwd,
          assertWorkingArea: binding.assertCurrent,
        }),
      });
      const frames = await withDeadline(collect(generation.frames()), 60_000, prompt);

      const init = frames.find((frame) => frame.type === "system" && frame.subtype === "init");
      expect(init).toMatchObject({ slash_commands: [], skills: [] });
      expect(frames.some((frame) => frame.type === "user")).toBe(false);
      expect(generation.lastResult()).toMatchObject({ subtype: "success", num_turns: 1 });
    },
    DEADLINE_MS,
  );

  it(
    "accepts the session-persistence knob",
    async () => {
      const runtime = await resolveRuntime();
      const binding = await workingArea.prepareForLaunch("maintenance");
      const options = buildQueryOptions({
        runtime,
        baseEnv,
        model: MODEL,
        tools: [],
        allowedTools: [],
        mcpServers: {},
        maxTurns: 1,
        persistSession: false,
        stderr: () => {},
        cwd: binding.cwd,
        assertWorkingArea: binding.assertCurrent,
      });
      expect(options.persistSession).toBe(false);

      const generation = startGeneration({ prompt: "Reply with the single word OK.", options });
      const frames = await withDeadline(collect(generation.frames()), 60_000, "stateless one-shot");
      expect(frames.some((frame) => frame.type === "result")).toBe(true);
      expect(generation.lastResult()).not.toBeNull();
    },
    DEADLINE_MS,
  );
  it(
    "keeps a resumed conversation's transcripts inside the Enduragent state folder",
    async () => {
      const runtime = await resolveRuntime();
      const turn = async (resume?: string): Promise<string> => {
        const binding = await workingArea.prepareForLaunch(
          resume === undefined ? "generation" : "resume",
        );
        const generation = startGeneration({
          prompt: "Reply with the single word OK.",
          options: buildQueryOptions({
            runtime,
            baseEnv,
            model: MODEL,
            tools: [],
            allowedTools: [],
            mcpServers: {},
            maxTurns: 1,
            ...(resume === undefined ? {} : { resume }),
            stderr: () => {},
            cwd: binding.cwd,
            assertWorkingArea: binding.assertCurrent,
          }),
        });
        return sessionIdOf(await withDeadline(collect(generation.frames()), 60_000, "turn"));
      };
      const sessionId = await turn();
      expect(await turn(sessionId)).toBe(sessionId);

      const userProjects = join(
        process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), ".claude"),
        "projects",
      );
      const leaked = transcriptsUnder(userProjects, sessionId);
      try {
        expect({
          inStateFolder: transcriptsUnder(join(stateDir, "projects"), sessionId).length,
          leaked,
        }).toEqual({ inStateFolder: 1, leaked: [] });
      } finally {
        for (const path of leaked) rmSync(path);
      }
    },
    DEADLINE_MS,
  );
});
