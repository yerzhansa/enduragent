import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";
import { WebSocket } from "ws";
import { COACH_RPC_METHOD_REGISTRY, createClientHandshakeFrame } from "@enduragent/coach-contract";
import { serializeBoundaryError } from "../src/daemon/error-boundary.js";
import { createCoachRpcServer, type CoachRpcServerInput } from "../src/daemon/rpc-server.js";
import { DetachedSessionRequestError } from "../src/daemon/session-queue.js";

vi.mock("@enduragent/coach-contract", async (original) => {
  const contract = await original<typeof import("@enduragent/coach-contract")>();
  const { z } = await import("zod");
  const anyParams = Object.entries(contract.COACH_RPC_METHOD_REGISTRY).map(
    ([method, entry]) => [method, { ...entry, requestSchema: z.unknown() }] as const,
  );
  return {
    ...contract,
    CoachRpcRequestEnvelopeSchema: z.unknown(),
    COACH_RPC_METHOD_REGISTRY: Object.fromEntries(anyParams),
  };
});

const TOKEN = "a".repeat(43);
const CHAT_FEED = new Set(["chat.watch", "chat.act"]);
// C-001: the desktop Chat module answers these for "desktop", so they fail here for another chat.
const DESKTOP_CHAT_OWNED = new Set([
  "chat",
  "getCoachDecision",
  "answerCoachDecision",
  "skipCoachDecision",
  "resumeCoachDecision",
]);
const METHODS = Object.keys(COACH_RPC_METHOD_REGISTRY).filter((name) => !CHAT_FEED.has(name));

describe("a request whose operation fails", () => {
  let stop = async () => {};
  afterEach(() => stop());

  const connect = async (error: Error) => {
    const failing = new Proxy(
      {},
      {
        get: (_target, key) =>
          key === "then"
            ? undefined
            : () => {
                throw error;
              },
      },
    );
    const rpc = createCoachRpcServer({
      engine: failing,
      operations: failing,
      spend: failing,
      selfTestOperations: failing,
      telegram: failing,
      owner: "app-supervised",
      token: TOKEN,
      athleteHome: "/synthetic/home",
    } as CoachRpcServerInput);
    const server = createServer();
    server.on("upgrade", rpc.handleUpgrade);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const socket = new WebSocket(`ws://127.0.0.1:${(server.address() as AddressInfo).port}/rpc`);
    await new Promise((resolve) => socket.once("open", resolve));
    socket.send(JSON.stringify(createClientHandshakeFrame(TOKEN)));
    await new Promise((resolve) => socket.once("message", resolve));
    const answers = new Map<string, unknown>();
    socket.on("message", (data) => {
      const frame = JSON.parse(String(data)) as { readonly id: string; readonly error?: unknown };
      answers.set(frame.id, frame.error);
    });
    stop = async () => {
      socket.terminate();
      await rpc.close().catch(() => undefined);
      await new Promise<void>((resolve) => server.close(() => resolve()));
    };
    for (const method of METHODS) {
      const params = { chatId: DESKTOP_CHAT_OWNED.has(method) ? "cli" : "desktop" };
      socket.send(JSON.stringify({ jsonrpc: "2.0", id: method, method, params }));
    }
    return answers;
  };

  it("gets the same internal error from every method", async () => {
    const error = Object.assign(new Error("The store is busy."), { code: "E_BUSY" });
    const answers = await connect(error);
    await expect.poll(() => answers.size, { timeout: 5_000 }).toBe(METHODS.length);
    const internal = {
      code: -32603,
      message: "Internal error",
      data: serializeBoundaryError(error),
    };
    expect(METHODS.filter((method) => answers.get(method) === undefined)).toEqual([]);
    for (const method of METHODS) expect(answers.get(method), method).toEqual(internal);
  });

  it("gets no answer only from `chat` when the session let the request go", async () => {
    const answers = await connect(new DetachedSessionRequestError());
    await expect.poll(() => answers.size, { timeout: 5_000 }).toBe(METHODS.length - 1);
    expect(METHODS.filter((method) => !answers.has(method))).toEqual(["chat"]);
  });
});
