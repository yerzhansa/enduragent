import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { WebSocket } from "ws";
import {
  CHAT_WATCH_NOTIFICATION_METHOD,
  createClientHandshakeFrame,
  type ChatWatchEvent,
} from "@enduragent/coach-contract";
import { createDesktopChat } from "../src/desktop-chat/wire.js";
import { createWorkoutCard } from "../src/desktop-chat/workout-card.js";
import { desktopChatPorts, type DesktopChatPortsHarness } from "./helpers/desktop-chat-ports.js";
import { serveDesktopChat } from "./helpers/desktop-chat-server.js";

const chatId = "desktop" as const;

describe("chat.watch in the server of the coach process", () => {
  let h: DesktopChatPortsHarness;
  let server: Awaited<ReturnType<typeof serveDesktopChat>>;
  let closed = false;

  beforeEach(async () => {
    closed = false;
    h = await desktopChatPorts();
    server = await serveDesktopChat({
      desktopChat: createDesktopChat(
        h.ports,
        (error) => {
          if (!closed) throw error;
        },
        createWorkoutCard(() => h.ports),
      ),
      athleteHome: "/synthetic/home",
    });
  });
  afterEach(async () => {
    closed = true;
    await server.close();
    await h.close();
  });

  const watch = async () => {
    const { client, close } = await server.connect();
    const events: ChatWatchEvent[] = [];
    const ended = client.call(
      "chat.watch",
      { chatId },
      { onEvent: (event) => void events.push(event) },
    );
    await expect.poll(() => events.length).toBe(1);
    return { client, close, events, ended };
  };

  it("a second watch on the same connection replaces the first, and another connection keeps its own", async () => {
    const other = await watch();
    const first = await watch();
    const events: ChatWatchEvent[] = [];
    void first.client.call(
      "chat.watch",
      { chatId },
      { onEvent: (event) => void events.push(event) },
    );
    await expect(first.ended).resolves.toEqual({ ended: "replaced" });
    await h.turn("turn-1", "1998-03-03T09:00:00Z");
    await expect.poll(() => events.map(({ seq }) => seq)).toEqual([0, 1]);
    await expect.poll(() => other.events.map(({ seq }) => seq)).toEqual([0, 1]);
    expect(first.events).toHaveLength(1);
  });

  it("the end of the coach process ends the watch first", async () => {
    const { ended } = await watch();
    await server.closeRpc();
    await expect(ended).resolves.toEqual({ ended: "closing" });
  });

  it("looks again at the other parts after each request, so a change by a button shows at once", async () => {
    const { client, events } = await watch();
    h.now.queue = { schemaVersion: 1, revision: 1, items: [] };
    h.now.spend = { ...h.now.spend, capStatus: "reached", capMode: "warn" };
    await client.call("chat.act", {
      chatId,
      actionId: "action-1",
      action: { kind: "stop", turnId: "turn-1" },
    });
    await expect
      .poll(() => events.at(-1))
      .toMatchObject({ change: { kind: "queue", sending: { capReachedUsd: 2 } } });
  });

  it("a window that does not read keeps its connection and gets the full state when it reads again", async () => {
    const socket = new WebSocket(server.url);
    const events: ChatWatchEvent[] = [];
    const closes: number[] = [];
    socket.on("close", (code) => closes.push(code));
    socket.on("message", (data) => {
      const frame = JSON.parse(String(data)) as {
        readonly method?: string;
        readonly params: { readonly event: ChatWatchEvent };
      };
      if (frame.method === CHAT_WATCH_NOTIFICATION_METHOD) events.push(frame.params.event);
    });
    await new Promise((resolve) => socket.once("open", resolve));
    socket.send(JSON.stringify(createClientHandshakeFrame(server.token)));
    await new Promise((resolve) => socket.once("message", resolve));
    socket.send(
      JSON.stringify({ jsonrpc: "2.0", id: 1, method: "chat.watch", params: { chatId } }),
    );
    await expect.poll(() => events.length).toBe(1);

    socket.pause();
    const long = "Ride easy. ".repeat(4_000);
    for (let n = 0; n < 120; n += 1) {
      const at = new Date(Date.parse("1998-03-03T08:00:00Z") + n * 1_000).toISOString();
      await h.turn(`turn-${n}`, at, "turn-completed", long);
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
    socket.resume();
    const lastText = () => {
      const state = events.filter((event) => event.kind === "state").at(-1);
      return state?.kind === "state" ? JSON.stringify(state.state.items.at(-1)) : "";
    };
    await expect.poll(lastText, { timeout: 10_000 }).toContain("turn-119");
    const changes = events.filter((event) => event.kind === "change");
    expect(changes.length).toBeLessThan(120);
    expect(closes).toEqual([]);
    socket.terminate();
  }, 20_000);
});
