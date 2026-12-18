import { CoachRpcRemoteError } from "@enduragent/coach-client";
import type { FreeCoachMainEvent } from "@enduragent/coach-contract";
import { describe, expect, it, vi } from "vitest";
import { createFreeCoachCoachLink } from "../src/main/free-coach/coach-link.js";
import { testClock } from "./helpers/free-coach-test-clock.js";

const CONNECTION = {
  url: "ws://127.0.0.1:45901/rpc" as const,
  token: "x".repeat(43),
  athleteHome: "/synthetic/athlete",
};

function fakeConnect(answer: (method: string, params: unknown) => Promise<unknown>) {
  const calls: Array<{ method: string; params: unknown }> = [];
  const connect = vi.fn(async () => ({
    handshake: undefined as never,
    close: async () => undefined,
    call: async (method: string, params: unknown) => {
      calls.push({ method, params });
      return answer(method, params);
    },
  }));
  return { connect, calls };
}

describe("the Free Coach coach link", () => {
  it("sends each event as a free-coach chat action over main's connection, in order", async () => {
    let release: () => void = () => undefined;
    const first = new Promise<void>((resolve) => {
      release = resolve;
    });
    let answered = 0;
    const { connect, calls } = fakeConnect(async () => {
      answered += 1;
      if (answered === 1) await first;
      return { status: "accepted" };
    });
    let id = 0;
    const link = createFreeCoachCoachLink({
      connection: () => CONNECTION,
      connect: connect as never,
      createId: () => `action-${(id += 1)}`,
    });

    const started = link.send({ kind: "sign-in-started" });
    const ended = link.send({ kind: "sign-in-ended", outcome: { status: "canceled" } });
    await vi.waitFor(() => expect(calls).toHaveLength(1));
    release();

    await expect(started).resolves.toBe("accepted");
    await expect(ended).resolves.toBe("accepted");
    expect(calls).toEqual([
      {
        method: "chat.act",
        params: {
          chatId: "desktop",
          actionId: "action-1",
          action: { kind: "free-coach", event: { kind: "sign-in-started" } },
        },
      },
      {
        method: "chat.act",
        params: {
          chatId: "desktop",
          actionId: "action-2",
          action: {
            kind: "free-coach",
            event: { kind: "sign-in-ended", outcome: { status: "canceled" } },
          },
        },
      },
    ]);
    expect(connect).toHaveBeenCalledWith({
      url: CONNECTION.url,
      token: CONNECTION.token,
      expectedAthleteHome: CONNECTION.athleteHome,
    });
  });

  it("answers not-delivered for a best-effort event while the runtime is not ready or gone", async () => {
    const accepted = fakeConnect(async () => ({ status: "accepted" }));
    const notReady = createFreeCoachCoachLink({
      connection: () => undefined,
      connect: accepted.connect as never,
      clock: testClock(),
    });
    await expect(
      notReady.send({ kind: "sign-in-phase", phase: "waiting-for-browser" }),
    ).resolves.toBe("not-delivered");
    await expect(notReady.send({ kind: "switch-committed" })).resolves.toBe("not-delivered");
    expect(accepted.connect).not.toHaveBeenCalled();

    const gone = createFreeCoachCoachLink({
      connection: () => CONNECTION,
      connect: vi.fn(async () => {
        throw new Error("connection refused");
      }) as never,
      clock: testClock(),
    });
    await expect(gone.send({ kind: "sign-in-started" })).resolves.toBe("not-delivered");
  });

  it.each<[string, FreeCoachMainEvent]>([
    ["sign-in-ended", { kind: "sign-in-ended", outcome: { status: "canceled" } }],
    ["delete-ended", { kind: "delete-ended", outcome: "erased" }],
    ["signed-out", { kind: "signed-out" }],
    ["key-lost", { kind: "key-lost" }],
  ])("retries %s after a failed connect and delivers it exactly once", async (_kind, event) => {
    let connects = 0;
    const calls: unknown[] = [];
    const clock = testClock();
    const link = createFreeCoachCoachLink({
      connection: () => CONNECTION,
      clock,
      createId: () => "action-1",
      connect: vi.fn(async () => {
        connects += 1;
        if (connects === 1) throw new Error("socket closed");
        return {
          handshake: undefined as never,
          close: async () => undefined,
          call: async (_method: string, params: unknown) => {
            calls.push(params);
            return { status: "accepted" };
          },
        };
      }) as never,
    });

    await expect(link.send(event)).resolves.toBe("accepted");

    expect(connects).toBe(2);
    expect(calls).toEqual([
      { chatId: "desktop", actionId: "action-1", action: { kind: "free-coach", event } },
    ]);
    expect(clock.sleeps).toEqual([250]);
  });

  it.each<[string, FreeCoachMainEvent]>([
    [
      "sign-in-ended",
      {
        kind: "sign-in-ended",
        outcome: { status: "granted", remainingCredits: 44, creditsPerUsd: 7 },
      },
    ],
    ["delete-ended", { kind: "delete-ended", outcome: "failed" }],
    ["signed-out", { kind: "signed-out" }],
    ["key-lost", { kind: "key-lost" }],
  ])("never resends %s once the coach answered it", async (_kind, event) => {
    const refused = fakeConnect(async () => ({ status: "refused", reason: "failed" }));
    const clock = testClock();
    const link = createFreeCoachCoachLink({
      connection: () => CONNECTION,
      connect: refused.connect as never,
      clock,
    });

    await expect(link.send(event)).resolves.toBe("refused");

    expect(refused.calls).toHaveLength(1);
    expect(clock.sleeps).toEqual([]);
  });

  it("resends a final event with the same action id after a transport error on the call", async () => {
    const ids: string[] = [];
    let answered = 0;
    let id = 0;
    const link = createFreeCoachCoachLink({
      connection: () => CONNECTION,
      clock: testClock(),
      createId: () => `action-${(id += 1)}`,
      connect: vi.fn(async () => ({
        handshake: undefined as never,
        close: async () => undefined,
        call: async (_method: string, params: unknown) => {
          ids.push((params as { actionId: string }).actionId);
          answered += 1;
          if (answered === 1) throw new Error("socket hang up");
          return { status: "accepted" };
        },
      })) as never,
    });

    await expect(link.send({ kind: "key-lost" })).resolves.toBe("accepted");

    expect(ids).toEqual(["action-1", "action-1"]);
  });

  it("never resends an answered event, also when the coach refuses it", async () => {
    const refused = fakeConnect(async () => ({ status: "refused", reason: "failed" }));
    const link = createFreeCoachCoachLink({
      connection: () => CONNECTION,
      connect: refused.connect as never,
      clock: testClock(),
    });

    await expect(
      link.send({ kind: "sign-in-ended", outcome: { status: "canceled" } }),
    ).resolves.toBe("refused");
    expect(refused.calls).toHaveLength(1);

    const invalid = fakeConnect(async () => {
      throw new CoachRpcRemoteError(-32602, "Invalid params");
    });
    const strict = createFreeCoachCoachLink({
      connection: () => CONNECTION,
      connect: invalid.connect as never,
      clock: testClock(),
    });
    await expect(strict.send({ kind: "delete-ended", outcome: "erased" })).resolves.toBe("refused");
    expect(invalid.calls).toHaveLength(1);
  });

  it("holds a final event sent while the runtime recovers and delivers it once ready, in order", async () => {
    let ready = false;
    const delivered = fakeConnect(async () => ({ status: "accepted" }));
    const clock = testClock();
    const sleep = clock.sleep;
    clock.sleep = async (ms, signal) => {
      await sleep(ms, signal);
      if (clock.sleeps.length === 3) ready = true;
    };
    const link = createFreeCoachCoachLink({
      connection: () => (ready ? CONNECTION : undefined),
      connect: delivered.connect as never,
      clock,
    });

    const ended = link.send({ kind: "delete-ended", outcome: "erased" });
    const after = link.send({ kind: "sign-in-started" });

    await expect(ended).resolves.toBe("accepted");
    await expect(after).resolves.toBe("accepted");
    expect(clock.sleeps).toEqual([250, 500, 1_000]);
    expect(
      delivered.calls.map(
        (call) => (call.params as { action: { event: { kind: string } } }).action.event.kind,
      ),
    ).toEqual(["delete-ended", "sign-in-started"]);
  });
});
