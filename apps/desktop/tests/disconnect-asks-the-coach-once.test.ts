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

type Slot = "intervals-icu" | "anthropic";

function answer(slot: Slot, said: Record<string, unknown>) {
  const [llm, intervals] = slot === "intervals-icu" ? [{}, said] : [said, {}];
  return {
    schemaVersion: 3,
    llm: { provider: "anthropic", model: "synthetic-model", credential_configured: true, ...llm },
    intervals: {
      athlete_id: "0",
      credential_configured: true,
      credential_verification_pending: false,
      ...intervals,
    },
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

describe.each(["intervals-icu", "anthropic"] as const)(
  "a removal of the %s key that ended with an error",
  (slot) => {
    beforeEach(() => void vi.useFakeTimers());
    afterEach(() => {
      vi.useRealTimers();
      vi.restoreAllMocks();
    });

    it("worked when the coach says that it has no key", async () => {
      const { authority, asked } = coachThat(isLate, async () =>
        answer(slot, { credential_configured: false }),
      );
      await expect(authority.clearCredential(slot)).resolves.toBe("cleared");
      expect(asked).toEqual(["configureRuntime", "getRuntimeConfig"]);
    });

    it.each([
      ["still has a key", async () => answer(slot, { credential_configured: true })],
      [
        "does not say if it has a key",
        async () => answer(slot, { credential_configured: undefined }),
      ],
      ["gives an empty answer", async () => ({})],
      ["gives no answer at all", async () => undefined],
      ["answers with an error", async () => Promise.reject(new CoachRpcRemoteError(-32603, "x"))],
    ])("did not work when the coach %s", async (_name, question) => {
      const { authority, asked } = coachThat(isLate, question);
      await expect(authority.clearCredential(slot)).rejects.toBe(LATE);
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
      void authority.clearCredential(slot).catch(end);
      await vi.advanceTimersByTimeAsync(QUESTION_LIMIT_MS - 1);
      expect(end).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      expect(end).toHaveBeenCalledExactlyOnceWith(LATE);
    });

    it.each([
      ["because a reply runs", "busy-replying"],
      ["because the environment manages the key", "managed-by-environment"],
    ])("is not asked about when the coach refused it %s", async (_name, reason) => {
      const { authority, asked } = coachThat(
        async () => ({ schemaVersion: 3, status: "refused", reason }),
        async () => answer(slot, { credential_configured: false }),
      );
      const end = authority.clearCredential(slot);
      if (reason === "managed-by-environment") await expect(end).resolves.toBe(reason);
      else await expect(end).rejects.toBeInstanceOf(CredentialRuntimeRefusal);
      expect(asked).toEqual(["configureRuntime"]);
    });
  },
);

describe("an answer that is no proof", () => {
  it("an intervals.icu key that the coach did not check yet", async () => {
    const { authority } = coachThat(isLate, async () =>
      answer("intervals-icu", {
        credential_configured: false,
        credential_verification_pending: true,
      }),
    );
    await expect(authority.clearCredential("intervals-icu")).rejects.toBe(LATE);
  });

  it("another AI provider is active and has no key", async () => {
    const { authority } = coachThat(isLate, async () =>
      answer("anthropic", { provider: "openai", credential_configured: false }),
    );
    await expect(authority.clearCredential("anthropic")).rejects.toBe(LATE);
  });

  it("an AI provider has no key, but intervals.icu still has one", async () => {
    const { authority } = coachThat(isLate, async () =>
      answer("anthropic", { credential_configured: false }),
    );
    await expect(authority.clearCredential("intervals-icu")).rejects.toBe(LATE);
  });
});

it("the coach is not asked about the ChatGPT sign-in", async () => {
  const { authority, asked } = coachThat(isLate, async () =>
    answer("anthropic", { provider: "openai-codex", credential_configured: false }),
  );
  await expect(authority.clearCredential("openai-codex")).rejects.toBe(LATE);
  expect(asked).toEqual(["configureRuntime"]);
});
