import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createAcceptedServerHandshakeFrame,
  PROTOCOL_VERSION,
  serializeCoachRpcEnvelope,
  type ChatChange,
  type ChatWatchEvent,
} from "@enduragent/coach-contract";
import {
  CoachClientDisconnectedError,
  connectCoachClientConnection,
  type CoachClientConnection,
} from "../src/index.js";

const STATE: Extract<ChatChange, { kind: "erased" }>["state"] = {
  today: "1998-03-03",
  items: [],
  reachedStart: true,
  migration: "ready",
  waiting: [],
  reply: null,
  stopped: null,
  sending: { kind: "ready", capReachedUsd: null },
  question: null,
  workout: null,
  plan: {
    calendarConnected: false,
    legacy: null,
    creation: null,
    active: null,
    closed: [],
    changes: [],
    changesPaused: null,
    pendingChangeCheck: null,
  },
  planPlaces: [],
  composer: {
    schemaVersion: 1,
    capabilities: {
      schemaVersion: 1,
      active: { provider: "anthropic", model: "test-model", transport: "ai-sdk" },
      documents: { enabled: true, extensions: ["pdf", "txt", "csv", "docx"] },
      completedActivities: { enabled: true, extensions: ["fit", "tcx", "gpx"] },
      plannedWorkouts: { enabled: true, extensions: ["zwo", "erg", "mrc"] },
      images: {
        enabled: false,
        mediaTypes: [],
        reason: "unknown_model",
        source: "unknown",
        checkedAt: "1998-03-03T00:00:00.000Z",
      },
    },
    draft: null,
  },
  waitingCards: [],
};

class CoachSocket extends EventTarget {
  readyState = 0;
  bufferedAmount = 0;
  readonly requests: { readonly id: number; readonly method: string }[] = [];
  readonly closes: (number | undefined)[] = [];

  open(): void {
    this.readyState = 1;
    this.dispatchEvent(new Event("open"));
  }

  send(text: string): void {
    const frame = JSON.parse(text) as { type?: string; id: number; method: string };
    if (frame.type !== "handshake") {
      this.requests.push({ id: frame.id, method: frame.method });
      return;
    }
    this.receive(
      JSON.stringify(
        createAcceptedServerHandshakeFrame("app-supervised", PROTOCOL_VERSION, {
          athleteHome: "/synthetic/athlete",
          rendererCapability: "A".repeat(43),
        }),
      ),
    );
  }

  close(code?: number): void {
    this.closes.push(code);
    this.readyState = 3;
    this.dispatchEvent(new CloseEvent("close", { code: code ?? 1000, reason: "" }));
  }

  receive(data: string): void {
    this.dispatchEvent(new MessageEvent("message", { data }));
  }

  event(requestId: number, event: ChatWatchEvent): void {
    this.receive(
      serializeCoachRpcEnvelope({
        jsonrpc: "2.0",
        method: "coach.chatWatch",
        params: { requestId, requestMethod: "chat.watch", event },
      }),
    );
  }

  result(id: number, result: unknown): void {
    this.receive(serializeCoachRpcEnvelope({ jsonrpc: "2.0", id, result }));
  }
}

const state = (seq: number): ChatWatchEvent => ({
  kind: "state",
  epoch: "epoch-1",
  seq,
  state: STATE,
});
const day = (seq: number): ChatWatchEvent => ({
  kind: "change",
  epoch: "epoch-1",
  seq,
  change: { kind: "day", today: "1998-03-04" },
});
const tick = (seq: number): ChatWatchEvent => ({ kind: "tick", epoch: "epoch-1", seq });

describe("chat.watch in the client", () => {
  let socket: CoachSocket;
  let connection: CoachClientConnection;

  beforeEach(async () => {
    vi.useFakeTimers();
    socket = new CoachSocket();
    const connecting = connectCoachClientConnection({
      url: "ws://127.0.0.1:49152",
      token: "synthetic-test-token",
      webSocketFactory: () => socket as unknown as WebSocket,
    });
    socket.open();
    connection = await connecting;
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  const watch = () => {
    const events: ChatWatchEvent[] = [];
    const ended = connection.client.call(
      "chat.watch",
      { chatId: "desktop" },
      { onEvent: (event) => events.push(event) },
    );
    return { events, ended };
  };

  it("one long request gets the state, the changes and the ticks", async () => {
    const { events, ended } = watch();
    socket.event(1, state(0));
    socket.event(1, day(1));
    await vi.advanceTimersByTimeAsync(3 * 24 * 60 * 60_000);
    socket.event(1, tick(1));
    expect(events).toEqual([state(0), day(1), tick(1)]);
    socket.result(1, { ended: "closing" });
    await expect(ended).resolves.toEqual({ ended: "closing" });
    expect(socket.closes).toEqual([]);
  });

  it("a second watch on the same connection ends the first one with `replaced`, other open requests keep running, and the client opens no watch by itself", async () => {
    const first = watch();
    socket.event(1, state(0));
    const sync = connection.client.call("getConversationHistory", {});
    const second = watch();
    socket.result(1, { ended: "replaced" });
    socket.event(3, state(0));
    socket.event(3, day(1));
    socket.result(2, { schemaVersion: 1, messages: 3, firstLocalDay: null });

    await expect(first.ended).resolves.toEqual({ ended: "replaced" });
    await expect(sync).resolves.toMatchObject({ messages: 3 });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(first.events).toEqual([state(0)]);
    expect(second.events).toEqual([state(0), day(1)]);
    expect(socket.requests.map((request) => request.method)).toEqual([
      "chat.watch",
      "getConversationHistory",
      "chat.watch",
    ]);
    expect(socket.closes).toEqual([]);
  });

  it("an open watch does not keep a retired connection open", async () => {
    const { ended } = watch();
    const refused = expect(ended).rejects.toBeInstanceOf(CoachClientDisconnectedError);
    const history = connection.client.call("getConversationHistory", {});
    const retired = connection.closeWhenIdle();
    await vi.advanceTimersByTimeAsync(0);
    expect(socket.closes).toEqual([]);
    socket.result(2, { schemaVersion: 1, messages: 0, firstLocalDay: null });
    await history;
    await retired;
    await refused;
    expect(socket.closes).toEqual([1000]);
  });
});
