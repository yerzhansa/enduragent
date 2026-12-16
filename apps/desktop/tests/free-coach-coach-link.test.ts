import { describe, expect, it, vi } from "vitest";
import { createFreeCoachCoachLink } from "../src/main/free-coach/coach-link.js";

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

    await expect(started).resolves.toBe(true);
    await expect(ended).resolves.toBe(true);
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

  it("refuses while the runtime is not ready, and when the coach refuses or is gone", async () => {
    const refused = fakeConnect(async () => ({ status: "refused", reason: "failed" }));
    const notReady = createFreeCoachCoachLink({
      connection: () => undefined,
      connect: refused.connect as never,
    });
    await expect(notReady.send({ kind: "signed-out" })).resolves.toBe(false);
    expect(refused.connect).not.toHaveBeenCalled();

    const coachRefuses = createFreeCoachCoachLink({
      connection: () => CONNECTION,
      connect: refused.connect as never,
    });
    await expect(coachRefuses.send({ kind: "signed-out" })).resolves.toBe(false);

    const gone = createFreeCoachCoachLink({
      connection: () => CONNECTION,
      connect: vi.fn(async () => {
        throw new Error("connection refused");
      }) as never,
    });
    await expect(gone.send({ kind: "key-lost" })).resolves.toBe(false);
    await expect(gone.send({ kind: "key-lost" })).resolves.toBe(false);
  });
});
