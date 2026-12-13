import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { WebSocket } from "ws";
import {
  CHAT_WATCH_NOTIFICATION_METHOD,
  createClientHandshakeFrame,
  type ChatWatchEvent,
} from "@enduragent/coach-contract";
import { createDesktopChat, type DesktopChat } from "../src/desktop-chat/wire.js";
import { createWorkoutCard } from "../src/desktop-chat/workout-card.js";
import {
  changeIdAt,
  changeOfEveryWorkout,
  desktopChatPorts,
  NO_QUEUE,
  seqsOf,
  type DesktopChatPortsHarness,
} from "./helpers/desktop-chat-ports.js";
import { serveDesktopChat } from "./helpers/desktop-chat-server.js";

const chatId = "desktop" as const;

describe("chat.watch in the server of the coach process", () => {
  let h: DesktopChatPortsHarness;
  let server: Awaited<ReturnType<typeof serveDesktopChat>>;
  let chat: DesktopChat;
  const watches: ReturnType<DesktopChat["watch"]>["ended"][] = [];
  let closed = false;
  let refused = 0;

  beforeEach(async () => {
    closed = false;
    refused = 0;
    watches.length = 0;
    h = await desktopChatPorts();
    chat = createDesktopChat(
      h.ports,
      (error) => {
        if (!closed) throw error;
      },
      createWorkoutCard(() => h.ports, h.dataDir),
    );
    const desktopChat: DesktopChat = {
      ...chat,
      watch(send) {
        const opened = chat.watch((event) => {
          const sent = send(event);
          refused = sent ? 0 : refused + 1;
          return sent;
        });
        watches.push(opened.ended);
        return opened;
      },
    };
    const getChatAttachmentComposer = async () => h.now.composer;
    const configureRuntime = async ({ llm }: { readonly llm?: { readonly model?: string } }) => {
      const { capabilities } = h.now.composer;
      const active = { ...capabilities.active, model: llm?.model ?? capabilities.active.model };
      h.now.composer = { ...h.now.composer, capabilities: { ...capabilities, active } };
      return {
        schemaVersion: 3,
        status: "applied",
        applied: { llm: llm !== undefined, intervals: false, session: false },
      };
    };
    server = await serveDesktopChat({
      desktopChat,
      operations: { getChatAttachmentComposer, configureRuntime },
      athleteHome: "/synthetic/home",
    } as unknown as Parameters<typeof serveDesktopChat>[0]);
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
    await expect.poll(() => seqsOf(events)).toEqual([0, 1]);
    await expect.poll(() => seqsOf(other.events)).toEqual([0, 1]);
    expect(first.events).toHaveLength(1);
  });

  it("the end of the coach process ends the watch first", async () => {
    const { ended } = await watch();
    await server.closeRpc();
    await expect(ended).resolves.toEqual({ ended: "closing" });
  });

  it("looks again at the other parts after each request, so a change by a button shows at once", async () => {
    const { client, events } = await watch();
    h.now.queue = { ...NO_QUEUE, revision: 1 };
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

  it("a closed connection ends its watch", async () => {
    const { close, ended } = await watch();
    const disconnected = expect(ended).rejects.toThrow("disconnected");
    await close();
    await disconnected;
    expect(watches).toHaveLength(1);
    await expect(watches[0]).resolves.toEqual({ ended: "closing" });
  });

  it("looks again at the text box after a request that can change it", async () => {
    const { client, events } = await watch();
    h.now.composer = {
      ...h.now.composer,
      draft: {
        schemaVersion: 1,
        chatId,
        text: "Draft",
        state: "active",
        updatedAt: "1998-03-03T10:00:00.000Z",
        attachments: [],
      },
    };
    await client.call("getChatAttachmentComposer", { chatId });
    await expect
      .poll(() => events.slice(1))
      .toMatchObject([{ change: { kind: "composer", composer: { draft: { text: "Draft" } } } }]);
  });

  it("looks again at the text box after a model switch, because the new model can block an image", async () => {
    const { client, events } = await watch();
    await client.call("configureRuntime", { llm: { model: "text-only" } });
    await expect
      .poll(() => events.slice(1))
      .toMatchObject([
        {
          change: {
            kind: "composer",
            composer: { capabilities: { active: { model: "text-only" } } },
          },
        },
      ]);
  });

  it("a Plan with a very large history opens, with its waiting change and each old change", async () => {
    const at = (n: number) =>
      changeIdAt(new Date(Date.parse("1998-03-01T00:00:00Z") + n * 60_000).toISOString());
    const changes = [
      ...Array.from({ length: 300 }, (_, n) => changeOfEveryWorkout(at(n))),
      changeOfEveryWorkout(at(300), "pending"),
    ];
    expect(Buffer.byteLength(JSON.stringify(changes[0]))).toBeGreaterThan(128_000);
    h.now.plan = { ...h.now.plan, changes };
    const { events } = await watch();
    const [first] = events;
    if (first?.kind !== "state") throw new Error("The first event is not a state.");
    expect(first.state.unread).toEqual([]);
    expect(first.state.plan?.pending).toEqual([changes.at(-1)]);
    expect(first.state.plan?.decided).toHaveLength(300);
    expect(Buffer.byteLength(JSON.stringify(first))).toBeLessThan(300_000);
  });

  it("a window that does not read keeps its connection and gets the full state as soon as it reads again", async () => {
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
    let turns = 0;
    while (refused < 3) {
      if (refused === 0) {
        turns += 1;
        const at = new Date(Date.parse("1998-03-03T08:00:00Z") + turns * 1_000).toISOString();
        await h.turn(`turn-${turns}`, at, "turn-completed", long);
      }
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    socket.resume();
    const lastText = () => {
      const state = events.filter((event) => event.kind === "state").at(-1);
      return state?.kind === "state" ? JSON.stringify(state.state.items.at(-1)) : "";
    };
    await expect.poll(lastText, { timeout: 1_500 }).toContain(`turn-${turns}`);
    const changes = events.filter((event) => event.kind === "change");
    expect(changes.length).toBeLessThan(turns);
    expect(closes).toEqual([]);
    socket.terminate();
  }, 30_000);
});
