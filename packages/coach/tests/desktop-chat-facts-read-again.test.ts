import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ChatWatchEventSchema, type ChatWatchEvent } from "@enduragent/coach-contract";
import { createPlanWorkoutMatchRepository } from "@enduragent/kernel/planning";
import { createChatFeed, type ChatFeed } from "../src/desktop-chat/feed.js";
import { readPlanChangesPaused } from "../src/plan-change-preview.js";
import {
  desktopChatPorts,
  planChange,
  type DesktopChatPortsHarness,
} from "./helpers/desktop-chat-ports.js";

const HOUR = 3_600_000;

describe("facts of the desktop Chat that change without a signal", () => {
  let h: DesktopChatPortsHarness;
  let feed: ChatFeed;
  let rests: number;

  beforeEach(async () => {
    h = await desktopChatPorts();
    await h.reader().everything();
    vi.useFakeTimers({
      toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"],
    });
    rests = 0;
    h.ports.signals.listen(({ kind }) => (rests += kind === "rest" ? 1 : 0));
    feed = createChatFeed({
      reader: h.reader(),
      signals: h.ports.signals,
      epoch: "epoch-1",
      failed: (error) => h.failures.push(error),
    });
  });
  afterEach(async () => {
    feed.close();
    vi.useRealTimers();
    await h.close();
    expect(h.failures).toEqual([]);
  });

  const open = () => {
    const events: ChatWatchEvent[] = [];
    const watch = feed.watch((event) => events.push(ChatWatchEventSchema.parse(event)) > 0);
    return { events, watch };
  };
  const settle = async (ms = 0) => {
    const idle = async () => {
      for (let n = 0; n < 50; n += 1) await new Promise((resolve) => setImmediate(resolve));
    };
    await idle();
    await vi.advanceTimersByTimeAsync(ms);
    await idle();
  };
  const changesOf = (events: readonly ChatWatchEvent[]) =>
    events.flatMap((event) => (event.kind === "change" ? [event.change] : []));
  const syncSaved = (id: string, atMs: number) =>
    h.store.run(
      `INSERT INTO training_history_coverage_commit(source,lane,authority_kind,authority_id,
        calendar_timezone,covered_oldest_date_key,covered_newest_date_key,committed_epoch_seconds,gap_state)
       VALUES('intervals-icu','activities','reference-capture',?,'UTC',19980101,19980303,?,'none')`,
      [id, atMs / 1000],
    );
  const pausedWhenTheSyncIsOld = () => {
    const list = h.ports.plans;
    const { readSyncStatus } = createPlanWorkoutMatchRepository(h.store);
    h.now.plan = { ...h.now.plan, changes: [planChange("01J00000000000000000000002")] };
    vi.spyOn(h.ports, "plans").mockImplementation(async () => ({
      ...(await list()),
      changesPaused: await readPlanChangesPaused({
        calendarConnected: async () => true,
        syncStatus: readSyncStatus,
        now: () => h.now.ms,
      }),
    }));
  };

  it("a paused Plan Change card is free 5 seconds after a sync in the background", async () => {
    await syncSaved("sync-1", h.now.ms - 48 * HOUR);
    pausedWhenTheSyncIsOld();
    const window = open();
    await settle();
    expect(window.events).toMatchObject([
      { kind: "state", state: { plan: { changesPaused: { reason: "sync-stale" } } } },
    ]);
    await syncSaved("sync-2", h.now.ms);
    await settle(5_000);
    expect(changesOf(window.events)).toMatchObject([
      { kind: "plan", plan: { changesPaused: null, pending: [{}] } },
    ]);
  });

  it("a Plan Change card pauses 5 seconds after the last sync is a day old", async () => {
    await syncSaved("sync-1", h.now.ms - 24 * HOUR);
    pausedWhenTheSyncIsOld();
    const window = open();
    await settle();
    expect(window.events).toMatchObject([{ state: { plan: { changesPaused: null } } }]);
    h.now.ms += 1_000;
    await settle(5_000);
    expect(changesOf(window.events)).toMatchObject([
      { kind: "plan", plan: { changesPaused: { reason: "sync-stale" } } },
    ]);
  });

  it("shows the new day 5 seconds after the Mac slept over midnight", async () => {
    const window = open();
    await settle();
    h.now.ms += 20 * HOUR;
    await settle(5_000);
    expect(changesOf(window.events)).toEqual([{ kind: "day", today: "1998-03-04" }]);
  });

  it("reads a part that failed again after 5 seconds", async () => {
    vi.spyOn(h.ports, "composer").mockRejectedValueOnce(new Error("The store is busy."));
    const window = open();
    await settle();
    expect(window.events).toMatchObject([{ state: { composer: null, unread: ["composer"] } }]);
    expect(h.failures.splice(0)).toHaveLength(1);
    await settle(5_000);
    expect(changesOf(window.events)).toMatchObject([
      { kind: "composer", composer: h.now.composer },
      { kind: "unread", unread: [] },
    ]);
  });

  it("wakes the readers every 5 seconds while a window follows, and else every 15 seconds", async () => {
    await settle(30_000);
    expect(rests).toBe(2);
    const { watch } = open();
    await settle(30_000);
    expect(rests).toBe(2 + 6);
    const { watch: second } = open();
    await settle(30_000);
    expect(rests).toBe(2 + 6 + 6);
    watch.end("closing");
    await settle(30_000);
    expect(rests).toBe(2 + 6 + 6 + 6);
    second.end("closing");
    await settle(30_000);
    expect(rests).toBe(2 + 6 + 6 + 6 + 2);
  });

  it("keeps the tick to the window at 15 seconds", async () => {
    const { events } = open();
    await settle(45_000);
    expect(events.map(({ kind }) => kind)).toEqual(["state", "tick", "tick", "tick"]);
  });

  it("slow reads do not pile up, and nothing is read after close", async () => {
    open();
    await settle();
    let finishRead = (): void => undefined;
    const reads = vi.spyOn(h.ports, "plans").mockImplementationOnce(async () => {
      await new Promise<void>((resolve) => (finishRead = resolve));
      return h.now.plan;
    });
    await settle(60_000);
    expect(reads).toHaveBeenCalledTimes(1);
    finishRead();
    await settle();
    expect(reads).toHaveBeenCalledTimes(2);
    feed.close();
    expect(vi.getTimerCount()).toBe(0);
    rests = 0;
    await settle(60_000);
    expect(reads).toHaveBeenCalledTimes(2);
    expect(rests).toBe(0);
  });
});
