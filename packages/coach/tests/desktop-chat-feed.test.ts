import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ChatWatchEventSchema,
  morningCheckCardId,
  type ChatWatchEvent,
  type RunningReply,
} from "@enduragent/coach-contract";
import { createChatFeed, type ChatFeed } from "../src/desktop-chat/feed.js";
import { createDesktopChat } from "../src/desktop-chat/wire.js";
import { createWorkoutCard } from "../src/desktop-chat/workout-card.js";
import { replyCommandId } from "../src/desktop-chat/waiting.js";
import { createSyncProblems } from "../src/proactive-cards/sync-problem.js";
import {
  changeIdAt,
  desktopChatPorts,
  NO_QUEUE,
  planChange,
  seqsOf,
  type DesktopChatPortsHarness,
} from "./helpers/desktop-chat-ports.js";

const REPLY: RunningReply = {
  turnId: "turn-1",
  messages: [{ messageId: "message-1", text: "Can I ride?", attachments: [] }],
  text: "",
  activity: "thinking",
  stopError: false,
};

describe("the feed of the desktop Chat", () => {
  let h: DesktopChatPortsHarness;
  let feed: ChatFeed;
  let epoch: number;

  const openFeed = () =>
    createChatFeed({
      reader: h.reader(),
      signals: h.ports.signals,
      epoch: `epoch-${++epoch}`,
      failed: (error) => h.failures.push(error),
    });

  beforeEach(async () => {
    epoch = 0;
    h = await desktopChatPorts();
    await h.reader().everything();
    vi.useFakeTimers({
      toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"],
    });
    feed = openFeed();
  });
  afterEach(async () => {
    feed.close();
    vi.useRealTimers();
    await h.close();
    expect(h.failures).toEqual([]);
  });

  const open = () => {
    const events: ChatWatchEvent[] = [];
    const window = { events, reads: true };
    const watch = feed.watch((event) => {
      if (!window.reads) return false;
      events.push(ChatWatchEventSchema.parse(event));
      return true;
    });
    return Object.assign(window, { watch });
  };
  const settle = async (ms = 0) => {
    const idle = async () => {
      for (let n = 0; n < 50; n += 1) await new Promise((resolve) => setImmediate(resolve));
    };
    await idle();
    await vi.advanceTimersByTimeAsync(ms);
    await idle();
  };
  const kinds = (events: readonly ChatWatchEvent[]) =>
    events.map((event) => (event.kind === "change" ? event.change.kind : event.kind));
  const changesOf = (events: readonly ChatWatchEvent[]) =>
    events.flatMap((event) => (event.kind === "change" ? [event.change] : []));
  const signal = (kind: "reply" | "composer" | "rest") => h.ports.signals.changed({ kind });

  it("sends one full state and then each change with the next number, and ticks with the last number", async () => {
    const window = open();
    await settle();
    expect(window.events).toEqual([
      expect.objectContaining({ kind: "state", epoch: "epoch-1", seq: 0 }),
    ]);
    const seq = await h.turn("turn-1", "1998-03-03T09:00:00Z");
    await settle();
    h.now.composer = {
      ...h.now.composer,
      draft: {
        schemaVersion: 1,
        chatId: "desktop",
        text: "Draft",
        state: "active",
        updatedAt: "1998-03-03T10:00:00.000Z",
        attachments: [],
      },
    };
    signal("composer");
    signal("composer");
    await settle(15_000);
    expect(window.events.slice(1)).toEqual([
      {
        kind: "change",
        epoch: "epoch-1",
        seq: 1,
        change: { kind: "items", upsert: [expect.objectContaining({ seq })] },
      },
      {
        kind: "change",
        epoch: "epoch-1",
        seq: 2,
        change: { kind: "composer", composer: h.now.composer },
      },
      { kind: "tick", epoch: "epoch-1", seq: 2 },
    ]);
  });

  it("sends a change that came while the state was read after that state", async () => {
    let finishRead = (): void => undefined;
    vi.spyOn(h.ports, "plans").mockImplementationOnce(async () => {
      await new Promise<void>((resolve) => (finishRead = resolve));
      return h.now.plan;
    });
    const window = open();
    await settle();
    const seq = await h.turn("turn-1", "1998-03-03T09:00:00Z");
    finishRead();
    await settle();
    expect(window.events).toMatchObject([
      { kind: "state", state: { items: [] } },
      { kind: "change", change: { kind: "items", upsert: [{ seq }] } },
    ]);
  });

  it("sends a reply and a spend limit that came while the state was read, with no wait for a tick", async () => {
    let finishRead = (): void => undefined;
    vi.spyOn(h.ports, "composer").mockImplementationOnce(async () => {
      await new Promise<void>((resolve) => (finishRead = resolve));
      return h.now.composer;
    });
    const window = open();
    await settle();
    h.now.reply = REPLY;
    signal("reply");
    h.now.queue = { ...NO_QUEUE, revision: 1 };
    h.now.spend = { ...h.now.spend, capStatus: "reached", capMode: "warn" };
    signal("rest");
    finishRead();
    await settle();
    expect(window.events).toMatchObject([
      { kind: "state", state: { reply: null, sending: { capReachedUsd: null } } },
      { kind: "change", change: { kind: "reply", reply: REPLY } },
      { kind: "change", change: { kind: "queue", sending: { capReachedUsd: 2 } } },
    ]);
  });

  it("sends only the new text of a reply, with its place", async () => {
    const window = open();
    await settle();
    for (const reply of [
      REPLY,
      { ...REPLY, text: "Ride" },
      { ...REPLY, text: "Ride easy" },
      { ...REPLY, text: "Ride easy", activity: "reading-data" as const },
      null,
    ]) {
      h.now.reply = reply;
      signal("reply");
      await settle();
    }
    expect(changesOf(window.events)).toEqual([
      { kind: "reply", reply: REPLY },
      { kind: "reply-text", turnId: "turn-1", from: 0, text: "Ride" },
      { kind: "reply-text", turnId: "turn-1", from: 4, text: " easy" },
      { kind: "reply", reply: { ...REPLY, text: "Ride easy", activity: "reading-data" } },
      { kind: "reply", reply: null },
    ]);
  });

  it("after the turn that made a Plan Change is stored, its new place is sent before the entry of the next message", async () => {
    const change = planChange(changeIdAt("1998-03-03T08:30:00Z"));
    await h.linkChange(change.changeId, replyCommandId("turn-1"));
    const window = open();
    await settle();
    h.now.reply = REPLY;
    signal("reply");
    h.now.plan = { ...h.now.plan, changes: [change] };
    signal("rest");
    await settle();
    expect(changesOf(window.events).at(-2)).toMatchObject({
      kind: "plan",
      planPlaces: [{ changeId: change.changeId, afterSeq: null }],
    });

    window.events.length = 0;
    const stored = await h.turn("turn-1", "1998-03-03T09:00:00Z");
    h.now.reply = null;
    signal("reply");
    const next = await h.turn("turn-2", "1998-03-03T09:05:00Z");
    await settle();
    const order = changesOf(window.events).flatMap((sent): (number | string)[] =>
      sent.kind === "items"
        ? sent.upsert.map((item) => item.seq)
        : sent.kind === "plan"
          ? [`place ${sent.planPlaces[0]?.afterSeq}`]
          : [],
    );
    expect(order).toEqual([stored, `place ${stored}`, next]);
  });

  it("sends a stored turn before the end of its reply, also when a reply change already waits", async () => {
    const window = open();
    await settle();
    h.now.reply = REPLY;
    signal("reply");
    await settle();
    window.events.length = 0;
    signal("rest");
    h.now.reply = { ...REPLY, text: "Ride easy" };
    signal("reply");
    const stored = await h.turn("turn-1", "1998-03-03T09:00:00Z");
    h.now.reply = null;
    signal("reply");
    await settle();
    const order = changesOf(window.events).flatMap((sent) =>
      sent.kind === "items"
        ? sent.upsert.map(({ seq }) => `items ${seq}`)
        : sent.kind === "reply" && sent.reply === null
          ? ["reply ended"]
          : [],
    );
    expect(order).toEqual([`items ${stored}`, "reply ended"]);
  });

  it("sends a stopped attempt again as retried when its turn is stored", async () => {
    const stopped = await h.turn("turn-1", "1998-03-03T09:00:00Z", "turn-interrupted");
    const window = open();
    await settle();
    const stored = await h.turn("turn-1", "1998-03-03T09:05:00Z");
    await settle();
    expect(changesOf(window.events)).toEqual([
      {
        kind: "items",
        upsert: [
          expect.objectContaining({
            seq: stopped,
            entry: expect.objectContaining({ delivery: "retried" }),
          }),
          expect.objectContaining({ seq: stored }),
        ],
      },
    ]);
  });

  it("local midnight sends the day", async () => {
    const window = open();
    await settle();
    h.now.ms = Date.parse("1998-03-03T23:59:59Z");
    await settle(15_000);
    h.now.ms = Date.parse("1998-03-04T00:00:00Z");
    await settle(15_000);
    expect(changesOf(window.events)).toEqual([{ kind: "day", today: "1998-03-04" }]);
  });

  it("a new card is sent within 2 seconds after it is saved", async () => {
    const window = open();
    await settle();
    await h.cards.post(morningCheckCardId("1998-03-03"), {
      cardType: "morning-check",
      localDay: "1998-03-03",
      workout: { planWorkoutId: "0".repeat(26), name: "Ride", durationS: null },
      facts: { hrv: null, sleepS: null, form: null, restingHeartRateBpm: null },
      body: null,
      actions: ["ride-as-planned", "make-it-easier"],
    });
    await settle(2_000);
    expect(changesOf(window.events)).toEqual([
      {
        kind: "items",
        upsert: [expect.objectContaining({ entry: expect.objectContaining({ kind: "card" }) })],
      },
      { kind: "waiting-cards", waitingCards: [{ seq: 1, card: "morning-check" }] },
    ]);
  });

  it("the card of a background job and its end are each sent before the next tick", async () => {
    const job = createSyncProblems({
      store: h.store,
      cards: h.cards,
      credentialRejected: () => true,
    });
    const window = open();
    await settle();
    await job.failed(h.now.ms);
    await settle();
    expect(changesOf(window.events).at(-1)).toEqual({
      kind: "waiting-cards",
      waitingCards: [{ seq: 1, card: "sync-problem" }],
    });
    await job.succeeded();
    await settle();
    expect(changesOf(window.events).at(-1)).toEqual({ kind: "waiting-cards", waitingCards: [] });
    expect(kinds(window.events)).not.toContain("tick");
  });

  it("a tick sends no change when nothing changed", async () => {
    await h.turn("turn-1", "1998-03-03T09:00:00Z");
    const window = open();
    await settle();
    await settle(45_000);
    expect(kinds(window.events)).toEqual(["state", "tick", "tick", "tick"]);
  });

  it("the new day is sent at local midnight, before the next tick", async () => {
    h.now.ms = Date.parse("1998-03-03T23:59:58Z");
    const workouts = createWorkoutCard(() => h.ports, h.dataDir);
    await workouts.view();
    const chat = createDesktopChat(h.ports, (error) => h.failures.push(error), workouts);
    const events: ChatWatchEvent[] = [];
    chat.watch((event) => events.push(event) > 0);
    await settle();
    h.now.ms = Date.parse("1998-03-04T00:00:00Z");
    await settle(2_000);
    expect(changesOf(events)).toEqual([{ kind: "day", today: "1998-03-04" }]);
    expect(kinds(events)).not.toContain("tick");
    chat.close();
  });

  it("a missed number, a slow window and a new epoch each get a full state", async () => {
    const missed = open();
    await settle();
    await h.turn("turn-1", "1998-03-03T09:00:00Z");
    await settle();
    missed.watch.end("replaced");
    const again = open();
    await settle();
    expect(again.events).toEqual([
      expect.objectContaining({ kind: "state", epoch: "epoch-1", seq: 0 }),
    ]);

    again.reads = false;
    await h.turn("turn-2", "1998-03-03T09:05:00Z");
    await h.turn("turn-3", "1998-03-03T09:06:00Z");
    await settle(20_000);
    expect(again.events).toHaveLength(1);
    again.reads = true;
    again.watch.drained();
    await settle();
    await h.turn("turn-4", "1998-03-03T09:07:00Z");
    await settle();
    expect(kinds(again.events)).toEqual(["state", "state", "items"]);
    const [, full] = again.events;
    expect(full?.kind === "state" && full.state.items).toHaveLength(3);
    const [, fullSeq, nextSeq] = seqsOf(again.events);
    expect(fullSeq).toBeGreaterThan(0);
    expect(nextSeq).toBe((fullSeq ?? 0) + 1);

    feed.close();
    feed = openFeed();
    const restarted = open();
    await settle();
    expect(restarted.events).toEqual([
      expect.objectContaining({ kind: "state", epoch: "epoch-2", seq: 0 }),
    ]);
  });

  it("after a watch is replaced, no change from it arrives, and the new one starts with the full state and its own numbering", async () => {
    const old = open();
    await settle();
    await h.turn("turn-1", "1998-03-03T09:00:00Z");
    await settle();
    await h.turn("turn-2", "1998-03-03T09:05:00Z");
    await settle();
    const before = old.events.length;
    h.now.plan = { ...h.now.plan, changes: [planChange(changeIdAt("1998-03-03T08:30:00Z"))] };
    signal("rest");
    old.watch.end("replaced");
    const next = open();
    await settle(15_000);
    await expect(old.watch.ended).resolves.toEqual({ ended: "replaced" });
    expect(old.events).toHaveLength(before);
    await h.turn("turn-3", "1998-03-03T09:10:00Z");
    await settle();
    expect(next.events.map(({ kind }) => kind)).toEqual(["state", "tick", "change"]);
    expect(seqsOf(next.events)).toEqual([0, 0, 1]);
  });

  it("two connections each keep their own watch", async () => {
    const first = open();
    await settle();
    await h.turn("turn-1", "1998-03-03T09:00:00Z");
    await settle();
    const second = open();
    await settle();
    await h.turn("turn-2", "1998-03-03T09:05:00Z");
    await settle();
    expect(seqsOf(first.events)).toEqual([0, 1, 2]);
    expect(seqsOf(second.events)).toEqual([0, 1]);
    first.watch.end("closing");
    await h.turn("turn-3", "1998-03-03T09:10:00Z");
    await settle();
    expect(first.events).toHaveLength(3);
    expect(second.events).toHaveLength(3);
  });

  it("sends the new state after Delete history, also when nothing is left as at the start", async () => {
    const window = open();
    await settle();
    await h.turn("turn-1", "1998-03-03T09:00:00Z");
    await settle();
    await h.store.run(
      `INSERT INTO coach_timeline_erasure (before_ms,through_seq,scope,erased_at_ms)
       VALUES (?,1,'everything',?)`,
      [h.now.ms, h.now.ms],
    );
    await h.store.run("DELETE FROM coach_timeline_entry", []);
    await h.ports.conversation.refresh();
    await settle();
    expect(changesOf(window.events).at(-1)).toMatchObject({ kind: "erased", state: { items: [] } });
  });

  it("says that it could not load when the messages or the state of the move cannot be read, and then loads by itself", async () => {
    const broken = [
      () => vi.spyOn(h.ports.timeline, "readVisibleBefore"),
      () => vi.spyOn(h.ports, "migration"),
    ];
    for (const spy of broken) {
      const read = spy().mockRejectedValue(new Error("Private words of the athlete."));
      const window = open();
      await settle();
      expect(window.events).toEqual([{ kind: "failed" }]);
      expect(h.failures.splice(0)).toHaveLength(1);
      read.mockRestore();
      await settle(1_000);
      expect(kinds(window.events)).toEqual(["failed", "state"]);
      window.watch.end("replaced");
    }
  });

  it("Try again opens a new watch, which says at once if it could not load", async () => {
    const page = vi
      .spyOn(h.ports.timeline, "readVisibleBefore")
      .mockRejectedValue(new Error("The store is busy."));
    const first = open();
    await settle(20_000);
    first.watch.end("replaced");
    const before = first.events.length;
    const again = open();
    await settle();
    expect(again.events).toEqual([{ kind: "failed" }]);
    again.watch.end("replaced");
    page.mockRestore();
    const last = open();
    await settle();
    expect(kinds(last.events)).toEqual(["state"]);
    expect(first.events).toHaveLength(before);
    h.failures.length = 0;
  });

  it("says that it could not load when the messages of the reply alone are too large", async () => {
    const message = { messageId: "message-1", text: "x".repeat(600_000), attachments: [] };
    h.now.reply = { ...REPLY, messages: [message, message] };
    const window = open();
    await settle(1_000);
    expect(window.events).toEqual([{ kind: "failed" }, { kind: "failed" }]);
    expect(h.failures.splice(0).map(String)).toEqual([
      expect.stringMatching(/too large: 12\d{5} /u),
    ]);
    h.now.reply = null;
    await settle(2_000);
    expect(kinds(window.events).at(-1)).toBe("state");
  });

  it("a later failed read sends nothing, and the next full state replaces the old one", async () => {
    const window = open();
    await settle();
    const page = vi
      .spyOn(h.ports.timeline, "readVisibleBefore")
      .mockRejectedValue(new Error("The store is busy."));
    const entry = vi
      .spyOn(h.ports.timeline, "readEntriesInRange")
      .mockRejectedValue(new Error("The store is busy."));
    const seq = await h.turn("turn-1", "1998-03-03T09:00:00Z");
    await settle(30_000);
    expect(kinds(window.events)).toEqual(["state"]);
    expect(h.failures.splice(0)).toHaveLength(1);
    page.mockRestore();
    entry.mockRestore();
    await settle(15_000);
    expect(window.events[1]).toMatchObject({ kind: "state", state: { items: [{ seq }] } });

    window.events.length = 0;
    vi.spyOn(h.ports.timeline, "readEntriesInRange").mockRejectedValueOnce(new Error("Busy."));
    await h.turn("turn-2", "1998-03-03T09:05:00Z");
    await settle(1_000);
    expect(kinds(window.events)).toEqual(["state"]);
    expect(h.failures.splice(0)).toHaveLength(1);
  });

  it("tries again after 1, 2, 4 and 8 seconds, and then once in 15 seconds, also for a window that does not read", async () => {
    const page = vi.spyOn(h.ports.timeline, "readVisibleBefore");
    for (const reads of [true, false]) {
      page.mockClear();
      if (reads) page.mockRejectedValue(new Error("The store is busy."));
      else page.mockRestore();
      const migration = vi.spyOn(h.ports, "migration");
      const window = open();
      window.reads = reads;
      const attempts = reads ? page : migration;
      await settle();
      const counts = [attempts.mock.calls.length];
      for (const ms of [1_000, 2_000, 4_000, 8_000, 14_000, 1_000]) {
        if (reads) window.watch.drained();
        await settle(ms);
        counts.push(attempts.mock.calls.length);
      }
      expect(counts).toEqual([1, 2, 3, 4, 5, 5, 6]);
      window.watch.end("closing");
      migration.mockRestore();
    }
    h.failures.length = 0;
  });

  it("a part that cannot be read is named, the rest shows, and it comes back by itself", async () => {
    const failing = [
      { part: "plan", port: "plans", unread: ["plan", "waiting-cards"] },
      { part: "composer", port: "composer", unread: ["composer"] },
    ] as const;
    for (const { part, port, unread } of failing) {
      const read = vi.spyOn(h.ports, port).mockRejectedValue(new Error("The store is busy."));
      const turns = open();
      await settle();
      expect(turns.events).toMatchObject([{ kind: "state", state: { [part]: null, unread } }]);
      const seq = await h.turn(`turn-${part}`, "1998-03-03T09:00:00Z");
      await settle(30_000);
      expect(changesOf(turns.events)).toEqual([
        { kind: "items", upsert: [expect.objectContaining({ seq })] },
      ]);
      expect(h.failures.splice(0)).toHaveLength(1);
      read.mockRestore();
      await settle(15_000);
      expect(changesOf(turns.events).slice(1)).toEqual([
        expect.objectContaining({ kind: part }),
        ...unread.map((_, n) => ({ kind: "unread", unread: unread.slice(n + 1) })),
      ]);
      turns.watch.end("closing");
    }
  });

  it("says that the waiting cards are not complete while the Plan cannot be read", async () => {
    h.now.plan = { ...h.now.plan, changes: [planChange(changeIdAt("1998-03-03T08:30:00Z"))] };
    const read = vi.spyOn(h.ports, "plans").mockRejectedValue(new Error("The store is busy."));
    const window = open();
    await settle();
    expect(window.events).toMatchObject([
      { kind: "state", state: { waitingCards: [], unread: ["plan", "waiting-cards"] } },
    ]);
    expect(h.failures.splice(0)).toHaveLength(1);
    read.mockRestore();
    signal("rest");
    await settle();
    expect(changesOf(window.events)).toEqual([
      expect.objectContaining({ kind: "plan" }),
      { kind: "unread", unread: ["waiting-cards"] },
      { kind: "waiting-cards", waitingCards: [{ seq: null, card: "plan-change" }] },
      { kind: "unread", unread: [] },
    ]);
  });

  it("logs a part again when it fails after it came back", async () => {
    const window = open();
    await settle();
    for (const failure of ["first", "second"]) {
      const read = vi.spyOn(h.ports, "plans").mockRejectedValue(new Error(failure));
      signal("rest");
      await settle(30_000);
      read.mockRestore();
      signal("rest");
      await settle();
    }
    expect(h.failures.splice(0).map(String)).toEqual(["Error: first", "Error: second"]);
    expect(changesOf(window.events).at(-1)).toEqual({ kind: "unread", unread: [] });
  });

  it("a Plan that is too large is left out, and the log gets only its size, once", async () => {
    const change = planChange(changeIdAt("1998-03-03T08:30:00Z"));
    h.now.plan = { ...h.now.plan, changes: [{ ...change, title: "Private".repeat(200_000) }] };
    const plans = vi.spyOn(h.ports, "plans");
    const window = open();
    await settle(60_000);
    expect(window.events[0]).toMatchObject({
      kind: "state",
      state: { plan: null, unread: ["plan", "waiting-cards"] },
    });
    expect(kinds(window.events).slice(1)).toEqual(["tick", "tick", "tick", "tick"]);
    expect(plans).toHaveBeenCalledTimes(13);
    window.watch.end("replaced");
    open();
    await settle();
    expect(plans).toHaveBeenCalledTimes(14);
    expect(h.failures.splice(0).map(String)).toEqual([
      expect.stringMatching(
        /^Error: The state of the Chat is too large with plan: 14\d{5} bytes\.$/u,
      ),
    ]);
  });

  it("keeps the last value of a part that can no longer be read", async () => {
    h.now.plan = { ...h.now.plan, changes: [planChange(changeIdAt("1998-03-03T08:30:00Z"))] };
    const window = open();
    await settle();
    const read = vi.spyOn(h.ports, "plans").mockRejectedValue(new Error("The store is busy."));
    signal("rest");
    await settle(30_000);
    expect(changesOf(window.events)).toEqual([
      { kind: "unread", unread: ["plan"] },
      { kind: "unread", unread: ["plan", "waiting-cards"] },
    ]);
    expect(h.failures.splice(0)).toHaveLength(1);
    read.mockRestore();
    signal("rest");
    await settle();
    expect(changesOf(window.events).slice(2)).toEqual([
      { kind: "unread", unread: ["waiting-cards"] },
      { kind: "unread", unread: [] },
    ]);
  });

  it("looks again at the other parts when a reply starts and when it stops", async () => {
    const window = open();
    await settle();
    for (const reply of [REPLY, null]) {
      window.events.length = 0;
      h.now.reply = reply;
      const workout = reply === null ? "workout-2" : "workout-1";
      h.now.workout = {
        setId: workout,
        revision: 1,
        entrySeq: null,
        workouts: [
          {
            id: workout,
            change: "create",
            before: null,
            after: null,
            sport: null,
            mismatch: null,
            delivery: "not-tried",
          },
        ],
        state: { kind: "ready", note: "none" },
      };
      signal("reply");
      await settle();
      expect(changesOf(window.events)).toContainEqual({ kind: "workout", workout: h.now.workout });
      expect(kinds(window.events)).not.toContain("tick");
    }
  });

  it("close ends every watch", async () => {
    const window = open();
    await settle();
    feed.close();
    await expect(window.watch.ended).resolves.toEqual({ ended: "closing" });
  });
});
