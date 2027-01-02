import { Writable } from "node:stream";
import { describe, expect, it, vi } from "vitest";
import {
  EXIT_AGENT_ERROR,
  EXIT_DAEMON_UNAVAILABLE,
  EXIT_SUCCESS,
  EXIT_VERSION_MISMATCH,
  SelfTestCommandTerminalSchema,
  type SelfTestRpcResult,
} from "@enduragent/coach-contract";
import {
  CoachClientCallAbortedError,
  CoachClientCallTimeoutError,
  CoachClientHandshakeError,
  CoachClientVersionMismatchError,
  type CoachClient,
  type CoachClientCallOptions,
} from "@enduragent/coach-client";
import { runCoachSelfTest } from "../src/self-test.js";

function capture() {
  let text = "";
  return {
    stream: new Writable({
      write(chunk, _encoding, callback) {
        text += String(chunk);
        callback();
      },
    }),
    read: () => text,
  };
}

function result(error?: SelfTestRpcResult extends infer T ? T : never): SelfTestRpcResult {
  if (error !== undefined) return error;
  return {
    schemaVersion: 2,
    type: "self-test-terminal",
    ok: true,
    runtime: { node: "24.18.0", electron: "44.9.1", v8: "15.0" },
    suites: { reply: { cases: 1, passed: 1 } },
  };
}

function client(
  terminalResult: SelfTestRpcResult,
  input: { readonly close?: () => Promise<void>; readonly malformedProgress?: boolean } = {},
) {
  const call = vi.fn(
    async (_method: string, _params: unknown, options?: CoachClientCallOptions<"selfTest">) => {
      const started = { phase: "started", completed: 0, total: 1 } as const;
      const completed = { phase: "completed", completed: 1, total: 1 } as const;
      const events = input.malformedProgress ? [completed, started] : [started, completed];
      for (const event of events) {
        options?.onEvent?.(event);
        options?.onNotificationEnvelope?.({
          jsonrpc: "2.0",
          method: "coach.operationProgress",
          params: { requestId: 1, requestMethod: "selfTest", event },
        });
      }
      options?.onTerminalEnvelope?.({ jsonrpc: "2.0", id: 1, result: terminalResult });
      return terminalResult;
    },
  );
  const close = vi.fn(input.close ?? (async () => {}));
  return { value: { call, close } as unknown as CoachClient, call, close };
}

async function invoke(connect: () => Promise<CoachClient>) {
  const stdout = capture();
  const stderr = capture();
  const exit = await runCoachSelfTest({
    connect,
    terminal: { stdout: stdout.stream, stderr: stderr.stream },
  });
  const lines = stdout.read().trimEnd().split("\n");
  return {
    exit,
    stdout: stdout.read(),
    stderr: stderr.read(),
    lines,
    terminal: SelfTestCommandTerminalSchema.parse(JSON.parse(lines[0]!)),
  };
}

describe("self-test command", () => {
  it("renders one validated success line after exact progress and close", async () => {
    const fake = client(result());
    const outcome = await invoke(async () => fake.value);
    expect(outcome.exit).toBe(EXIT_SUCCESS);
    expect(outcome.lines).toHaveLength(1);
    expect(outcome.stdout.endsWith("\n")).toBe(true);
    expect(outcome.stderr).toBe("");
    expect(outcome.terminal.ok).toBe(true);
    expect(fake.call).toHaveBeenCalledWith("selfTest", {}, expect.any(Object));
    expect(fake.close).toHaveBeenCalledOnce();
  });

  it.each([
    ["REPLY_FAILED", "packaged self-test did not get the scripted answer"],
    ["RUNNER_ERROR", "packaged self-test failed"],
    ["WORKOUT_STORE_FAILED", "packaged self-test could not use the workout store"],
  ] as const)("maps %s to the agent error without changing its terminal", async (code, message) => {
    const expectedExit = EXIT_AGENT_ERROR;
    const failure = {
      schemaVersion: 2,
      type: "self-test-terminal",
      ok: false,
      error: { code, message },
    } as SelfTestRpcResult;
    const fake = client(failure);
    const outcome = await invoke(async () => fake.value);
    expect(outcome.exit).toBe(expectedExit);
    expect(outcome.terminal).toEqual(failure);
    expect(outcome.stderr).toBe("");
  });

  it("maps connection and version failures before dispatch", async () => {
    const unavailable = await invoke(async () => {
      throw new CoachClientHandshakeError();
    });
    expect(unavailable.exit).toBe(EXIT_DAEMON_UNAVAILABLE);
    expect(unavailable.terminal).toMatchObject({ error: { code: "DAEMON_UNAVAILABLE" } });
    const mismatch = await invoke(async () => {
      throw new CoachClientVersionMismatchError(4, 3, "client-newer", "service-managed");
    });
    expect(mismatch.exit).toBe(EXIT_VERSION_MISMATCH);
    expect(mismatch.terminal).toMatchObject({ error: { code: "VERSION_MISMATCH" } });
  });

  it.each([
    new CoachClientCallTimeoutError("selfTest", 2 * 60_000),
    new CoachClientCallAbortedError("selfTest"),
  ])("maps $name to one fixed daemon-unavailable line", async (failure) => {
    const close = vi.fn(async () => {});
    const fake = {
      call: vi.fn(async () => Promise.reject(failure)),
      close,
    } as unknown as CoachClient;

    const outcome = await invoke(async () => fake);

    expect(outcome.exit).toBe(EXIT_DAEMON_UNAVAILABLE);
    expect(outcome.lines).toHaveLength(1);
    expect(outcome.stderr).toBe("");
    expect(outcome.terminal).toMatchObject({ error: { code: "DAEMON_UNAVAILABLE" } });
    expect(close).toHaveBeenCalledOnce();
  });

  it("turns malformed progress and a close failure after success into one fixed failure", async () => {
    const malformed = client(result(), { malformedProgress: true });
    const malformedOutcome = await invoke(async () => malformed.value);
    expect(malformedOutcome.exit).toBe(EXIT_AGENT_ERROR);
    expect(malformedOutcome.terminal).toMatchObject({ error: { code: "RUNNER_ERROR" } });
    const closeFailure = client(result(), {
      close: async () => {
        throw new Error("close failed");
      },
    });
    const closeOutcome = await invoke(async () => closeFailure.value);
    expect(closeOutcome.exit).toBe(EXIT_AGENT_ERROR);
    expect(closeOutcome.terminal).toMatchObject({ error: { code: "RUNNER_ERROR" } });
  });
});
