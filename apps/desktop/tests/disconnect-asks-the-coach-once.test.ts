import {
  CoachClientCallTimeoutError,
  CoachRpcRemoteError,
  type connectCoachClient,
} from "@enduragent/coach-client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createConnectionRuntimeAuthority } from "../src/main/credential-runtime.js";
import { CredentialRuntimeRefusal } from "../src/main/credential-vault.js";

const QUESTION_LIMIT_MS = 10_000;
const LATE = new CoachClientCallTimeoutError("configureRuntime", 30_000);

function answer(intervals: Record<string, unknown>) {
  return {
    schemaVersion: 3,
    llm: { provider: "anthropic", model: "synthetic-model", credential_configured: true },
    intervals: { athlete_id: "0", credential_verification_pending: false, ...intervals },
    session: {},
  };
}

function coachThat(removal: () => Promise<unknown>, question: () => Promise<unknown>) {
  const asked: string[] = [];
  const connect = vi.fn(async ({ signal }: { signal?: AbortSignal }) => ({
    handshake: {},
    call: (method: string) => {
      asked.push(method);
      if (method === "configureRuntime") return removal();
      return Promise.race([
        question(),
        new Promise((_, reject) =>
          signal?.addEventListener("abort", () => reject(signal.reason as Error), { once: true }),
        ),
      ]);
    },
    close: async () => undefined,
  }));
  const authority = createConnectionRuntimeAuthority(
    { url: "ws://127.0.0.1:45005/rpc", token: "x".repeat(43), athleteHome: "/synthetic/athlete" },
    connect as unknown as typeof connectCoachClient,
  );
  return { authority, asked };
}

const isLate = () => Promise.reject(LATE);

describe("a Disconnect of intervals.icu that ended with an error", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("worked when the coach says that it has no key", async () => {
    const { authority, asked } = coachThat(isLate, async () =>
      answer({ credential_configured: false }),
    );
    await expect(authority.clearCredential("intervals-icu")).resolves.toBe("cleared");
    expect(asked).toEqual(["configureRuntime", "getRuntimeConfig"]);
  });

  it.each([
    ["still has a key", async () => answer({ credential_configured: true })],
    [
      "has a key that it did not check yet",
      async () => answer({ credential_configured: false, credential_verification_pending: true }),
    ],
    ["does not say if it has a key", async () => answer({})],
    ["gives an empty answer", async () => ({})],
    ["gives no answer at all", async () => undefined],
    ["answers with an error", async () => Promise.reject(new CoachRpcRemoteError(-32603, "x"))],
  ])("did not work when the coach %s", async (_name, question) => {
    const { authority, asked } = coachThat(isLate, question);
    await expect(authority.clearCredential("intervals-icu")).rejects.toBe(LATE);
    expect(asked).toEqual(["configureRuntime", "getRuntimeConfig"]);
  });

  it("did not work when the coach does not answer in time", async () => {
    vi.spyOn(AbortSignal, "timeout").mockImplementation((ms) => {
      const limit = new AbortController();
      setTimeout(() => limit.abort(new DOMException("timed out", "TimeoutError")), ms);
      return limit.signal;
    });
    const { authority } = coachThat(isLate, () => new Promise(() => undefined));
    const end = vi.fn();
    void authority.clearCredential("intervals-icu").catch(end);
    await vi.advanceTimersByTimeAsync(QUESTION_LIMIT_MS - 1);
    expect(end).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(end).toHaveBeenCalledExactlyOnceWith(LATE);
  });
});

describe("the coach is not asked", () => {
  it("after it refused the Disconnect because a reply runs", async () => {
    const { authority, asked } = coachThat(
      async () => ({ schemaVersion: 3, status: "refused", reason: "busy-replying" }),
      async () => answer({ credential_configured: false }),
    );
    await expect(authority.clearCredential("intervals-icu")).rejects.toBeInstanceOf(
      CredentialRuntimeRefusal,
    );
    expect(asked).toEqual(["configureRuntime"]);
  });

  it("about a key that the environment manages", async () => {
    const { authority, asked } = coachThat(
      async () => ({ schemaVersion: 3, status: "refused", reason: "managed-by-environment" }),
      async () => answer({ credential_configured: false }),
    );
    await expect(authority.clearCredential("intervals-icu")).resolves.toBe(
      "managed-by-environment",
    );
    expect(asked).toEqual(["configureRuntime"]);
  });

  it("about the key of an AI provider", async () => {
    const { authority, asked } = coachThat(isLate, async () =>
      answer({ credential_configured: false }),
    );
    await expect(authority.clearCredential("anthropic")).rejects.toBe(LATE);
    expect(asked).toEqual(["configureRuntime"]);
  });
});
