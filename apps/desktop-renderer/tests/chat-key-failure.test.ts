import { describe, expect, it } from "vitest";
import type { CoachClientCallOptions } from "@enduragent/coach-client";
import type {
  AiFailedHold,
  ChatQueueRunResult,
  ChatQueueSnapshot,
} from "@enduragent/coach-contract";
import type { ChatSurfaceState } from "../src/state/chat-slice";
import { chatResumeDue, heldAiRecheckDue, READY_ONBOARDING } from "../src/state/onboarding-slice";
import { useEnduragentStore } from "../src/state/store";
import { coachSurface, daemon, deferred, deliver, settle, WAITING } from "./chat-queue-harness";

const KEY_REJECTED: AiFailedHold = {
  kind: "ai-failed",
  errorKind: "auth",
  provider: "openai",
  access: "access-1",
};
const UNHELD: ChatQueueSnapshot = { schemaVersion: 1, revision: 1, items: [WAITING] };

function held(hold: AiFailedHold, revision = 2): ChatQueueSnapshot {
  return { schemaVersion: 1, revision, items: [WAITING], hold };
}

function athleteBubbles(surfaces: readonly ChatSurfaceState[]): number {
  return surfaces.filter((surface) =>
    surface.messages.some((message) => message.role === "athlete"),
  ).length;
}

describe("a rejected AI key holds the message (ADR-0095 Slice 4)", () => {
  it("KeyProblemStaysVisible: a rejected key puts the message back to waiting with no Retry and no generic error", async () => {
    let queue = UNHELD;
    const fake = daemon({
      queue: () => queue,
      resume: async (options) => {
        deliver(options, { type: "turn-start", turnId: "turn-1", chatId: "desktop" });
        deliver(options, {
          type: "error",
          turnId: "turn-1",
          chatId: "desktop",
          error_class: "unknown",
          kind: "provider-auth",
          athleteMessage:
            "The model provider rejected the API key — check your provider credentials.",
          overflowAttempts: 0,
          timeoutAttempts: 0,
          rateLimitAttempts: 0,
          duration_ms: 1,
          compactions: 0,
        });
        queue = held(KEY_REJECTED);
        throw new Error("synthetic 401");
      },
    });
    const { controller, latest, athlete } = coachSurface(fake.clients, () => true);
    await controller.start();

    await expect.poll(() => latest().queueHold).toEqual(KEY_REJECTED);

    expect(fake.resumeCalls(), "the drain resent to a rejected key").toBe(1);
    expect(latest().status).toBe("idle");
    expect(latest().retryRequired).toBeNull();
    expect(latest().notice, "the generic failure showed beside the key notice").toBeNull();
    expect(latest().queued.map((message) => message.id)).toEqual([WAITING.queuedMessageId]);
    expect(athlete(), "the message showed twice: once sent, once waiting").toEqual([]);
    controller.dispose();
  });

  it("KeyProblemStaysVisible: after a restart the held message waits and nothing is sent", async () => {
    const fake = daemon({
      queue: () => held(KEY_REJECTED),
      resume: () => Promise.reject(new Error("no send to a rejected key")),
    });
    const { controller, latest } = coachSurface(fake.clients, () => true);
    await controller.start();
    await settle();

    expect(fake.resumeCalls()).toBe(0);
    expect(latest().queueHold).toEqual(KEY_REJECTED);
    expect(latest().queued.map((message) => message.id)).toEqual([WAITING.queuedMessageId]);
    controller.dispose();
  });

  it("an unrelated setup change re-reads the queue and neither resends nor flashes the message", async () => {
    const fake = daemon({
      queue: () => held(KEY_REJECTED),
      resume: () => Promise.reject(new Error("no send to a rejected key")),
    });
    const { controller, history } = coachSurface(fake.clients, () => true);
    await controller.start();
    await settle();
    const reads = fake.queueReads();

    await controller.resume();
    await settle();

    expect(fake.queueReads()).toBe(reads + 1);
    expect(fake.resumeCalls()).toBe(0);
    expect(athleteBubbles(history()), "the held message flashed as sent").toBe(0);
    controller.dispose();
  });

  it("WaitingMessageNeverStuck, OneReplyPerMessage: switching AI lets the daemon drop the hold, then the message sends once", async () => {
    let queue = held(KEY_REJECTED);
    const run = deferred<ChatQueueRunResult>();
    let runOptions: CoachClientCallOptions<"chat"> | undefined;
    const fake = daemon({
      queue: () => queue,
      resume: (options) => {
        runOptions = options;
        return run.promise;
      },
    });
    const { controller, latest, athlete } = coachSurface(fake.clients, () => true);
    await controller.start();
    await settle();
    expect(fake.resumeCalls()).toBe(0);

    queue = { ...UNHELD, revision: 3 };
    void controller.resume();
    await expect.poll(() => runOptions).toBeDefined();
    deliver(runOptions, { type: "turn-start", turnId: "turn-2", chatId: "desktop" });
    deliver(runOptions, { type: "final-text", turnId: "turn-2", text: "Ride easy." });
    runOptions?.onTerminalEnvelope?.({ jsonrpc: "2.0", id: 1, result: {} });
    queue = { schemaVersion: 1, revision: 4, items: [] };
    run.resolve({ snapshot: queue, response: { text: "Ride easy." } });

    await expect.poll(() => latest().status).toBe("idle");
    await settle();
    expect(fake.resumeCalls()).toBe(1);
    expect(athlete()).toEqual([{ text: WAITING.text, caption: undefined }]);
    expect(latest().queueHold).toBeNull();
    controller.dispose();
  });

  it("asks the daemon to recheck a billing hold once the athlete comes back from adding credit", async () => {
    const requests: unknown[] = [];
    const fake = daemon({
      queue: () => held({ ...KEY_REJECTED, errorKind: "billing" }),
      resume: async (_options, request) => {
        requests.push(request);
        return {
          snapshot: held({ ...KEY_REJECTED, errorKind: "billing" }, 3),
          refusal: { kind: "ai-failed" },
        };
      },
    });
    const { controller } = coachSurface(fake.clients, () => true);
    await controller.start();
    await settle();

    await controller.recheckHeldAi();
    await settle();

    expect(requests).toEqual([{ chatId: "desktop", recheckHeldAi: true }]);
    await controller.resume();
    await settle();
    expect(requests, "a plain resume rechecked again").toHaveLength(1);
    controller.dispose();
  });

  it("rechecks a held message once a key or model save finishes without an error", () => {
    const base = { ...useEnduragentStore.getState(), onboarding: READY_ONBOARDING };
    const chat = { ...base.chat, queueHold: KEY_REJECTED };
    const saving = {
      ...base,
      chat,
      onboarding: {
        ...READY_ONBOARDING,
        lastCommit: "provider" as const,
        wizard: { ...READY_ONBOARDING.wizard, busy: true },
      },
    };
    const saved = {
      ...saving,
      onboarding: { ...saving.onboarding, wizard: { ...READY_ONBOARDING.wizard, busy: false } },
    };
    const failed = {
      ...saved,
      onboarding: {
        ...saved.onboarding,
        wizard: { ...saved.onboarding.wizard, fixedError: "invalid-input" as const },
      },
    };
    expect(heldAiRecheckDue(saved, saving)).toBe(true);
    expect(heldAiRecheckDue(failed, saving), "a failed save rechecks").toBe(false);
    expect(heldAiRecheckDue(saved, saved), "no save finished").toBe(false);
    expect(
      heldAiRecheckDue({ ...saved, chat: { ...chat, queueHold: null } }, saving),
      "nothing is held",
    ).toBe(false);
  });

  it("drops the mirrored hold as soon as a recheck claims the message", async () => {
    const run = deferred<ChatQueueRunResult>();
    const fake = daemon({
      queue: () => held({ ...KEY_REJECTED, errorKind: "billing" }),
      resume: () => run.promise,
    });
    const { controller, latest } = coachSurface(fake.clients, () => true);
    await controller.start();
    await settle();

    void controller.recheckHeldAi();
    await expect.poll(() => fake.resumeCalls()).toBe(1);
    expect(latest().queueHold, "the key notice stayed up while the reply runs").toBeNull();
    run.resolve({ snapshot: { schemaVersion: 1, revision: 5, items: [] } });
    controller.dispose();
  });

  it("resumes on a setup change while a key problem holds the message", () => {
    const base = { ...useEnduragentStore.getState(), onboarding: READY_ONBOARDING };
    const failing = { ...base, chat: { ...base.chat, queueHold: KEY_REJECTED } };
    const switched = { ...failing, onboarding: { ...READY_ONBOARDING } };
    expect(chatResumeDue(switched, failing)).toBe(true);
    expect(chatResumeDue(failing, failing)).toBe(false);
  });
});
