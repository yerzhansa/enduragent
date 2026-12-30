import { chmodSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { ChatStateSchema, type ChatState } from "@enduragent/coach-contract";
import type { ChatQueueRecord } from "@enduragent/core";
import { openSqliteStorage } from "@enduragent/kernel-node/sqlite";
import { chatQueuePath } from "../src/coach-timeline/legacy-files.js";
import { liveChat, NO_AI, steady, type LiveChat } from "./helpers/live-chat.js";
import { addFile, type Reply } from "./helpers/record-old-desktop-home.js";

const TICK_MS = 15_000;
const LIMIT_BYTES = 65_536;
const FAILED = { status: "refused", reason: "failed" };
const GONE = { status: "refused", reason: "gone" };
const NO_TURNS =
  "CREATE TRIGGER no_turns BEFORE INSERT ON coach_timeline_entry WHEN NEW.kind = 'turn' BEGIN SELECT RAISE(ABORT, 'disk full'); END";
const TURNS_AGAIN = "DROP TRIGGER no_turns";

const changeHistory = async ({ home }: LiveChat, sql: string) => {
  const store = openSqliteStorage(join(home.storeDir, "store.db"));
  await store.run(sql, []);
  await store.close();
};

const turnsOf = ({ items }: ChatState) =>
  items.flatMap(({ entry }) => (entry.kind === "turn" ? [entry] : []));
const textsOf = ({ waiting }: ChatState) =>
  waiting.map((item) => (item.kind === "message" ? item.text : item.kind));

describe("a turn that the history can store", () => {
  let live: LiveChat;
  afterEach(() => live.close());

  it("waiting messages with more than 5 files go as more than one turn", async () => {
    live = await liveChat("plan-check", { llm: NO_AI });
    for (const message of ["One", "Two"]) {
      const attachmentIds: string[] = [];
      for (const name of ["a", "b", "c"]) {
        attachmentIds.push(await addFile(live.coach, `${message}-${name}.txt`, message + name));
      }
      await live.send(message, { attachmentIds });
    }
    await live.send("Three");
    await live.useKey("first-key");
    await live.askedTimes(2);
    const state = await live.quiet();
    expect(state).toMatchObject({ stopped: null, waiting: [] });
    const turns = turnsOf(state).slice(-2);
    expect(turns.map(({ athleteText }) => athleteText)).toEqual(["One", "Two\n\nThree"]);
    expect(turns.map(({ attachments }) => attachments?.length)).toEqual([3, 3]);
  });

  it.each([
    ["at once", false],
    ["later", true],
  ])("a stopped turn of the old version keeps its 6 files, saved %s", async (_name, later) => {
    live = await liveChat("plan-check", { llm: NO_AI });
    const names: string[] = [];
    for (const message of ["One", "Two"]) {
      const attachmentIds: string[] = [];
      for (const name of ["a.txt", "b.txt", "c.txt"]) {
        names.push(`${message}-${name}`);
        attachmentIds.push(await addFile(live.coach, `${message}-${name}`, message + name));
      }
      await live.send(message, { attachmentIds });
    }
    await live.restart(undefined, () => {
      const path = chatQueuePath(live.home.root);
      const queue = JSON.parse(readFileSync(path, "utf8")) as ChatQueueRecord;
      const queuedMessageIds = queue.items.map((item) => item.queuedMessageId);
      const claim = { claimId: "old", turnId: "old", queuedMessageIds, status: "retry-required" };
      writeFileSync(path, JSON.stringify({ ...queue, claim }));
    });
    await live.until(({ stopped }) => stopped?.messages.length, 2);
    if (later) await changeHistory(live, NO_TURNS);
    expect(await live.act({ kind: "retry", turnId: "old" })).toEqual({ status: "accepted" });
    await live.askedTimes(1);
    if (later) {
      await live.until(({ stopped }) => stopped?.reason, "not-saved");
      await changeHistory(live, TURNS_AGAIN);
      await live.waits(TICK_MS);
    }
    const state = await live.quiet();
    expect(state).toMatchObject({ stopped: null, waiting: [] });
    const { attachments = [] } = turnsOf(ChatStateSchema.parse(state)).at(-1) ?? {};
    expect(attachments.map(({ displayName }) => displayName)).toEqual(names);
  });

  it.each([
    ["in Chinese", "骑", 15_000],
    ["of line breaks", "\n", 20_000],
  ])("long waiting messages %s go in order, each as one turn", async (_name, sign, length) => {
    live = await liveChat("plan-check", { llm: NO_AI });
    const texts = ["1", "2", "3"].map((start) => `${start}${sign.repeat(length)}.`);
    for (const text of texts) await live.send(text);
    await live.useKey("first-key");
    await live.askedTimes(3);
    const state = await live.quiet();
    expect(state).toMatchObject({ stopped: null, waiting: [] });
    const stored = turnsOf(state).slice(-3);
    expect(stored.map(({ athleteText }) => athleteText === texts[0])).toEqual([true, false, false]);
    expect(stored.every(({ athleteText }, at) => athleteText === texts[at])).toBe(true);
  });

  it("a message that is too long is refused by its bytes, and one at the limit goes", async () => {
    live = await liveChat("plan-check");
    const send = (text: string) =>
      live.act({
        kind: "send",
        submissionId: `long-${text.length}`,
        text,
        attachmentIds: [],
        seenQuestionId: null,
      });
    const long = { status: "refused", reason: "too-long" };
    expect(await send("骑".repeat(LIMIT_BYTES / 3 + 1))).toEqual(long);
    expect(await send("a".repeat(LIMIT_BYTES + 1))).toEqual(long);
    expect(await live.state()).toMatchObject({ waiting: [], reply: null, stopped: null });
    await live.send("a".repeat(LIMIT_BYTES - 2));
    await live.askedTimes(1);
    expect(await live.quiet()).toMatchObject({ stopped: null, waiting: [] });
  });

  it("a very large message of the old version gets one reply, and its start stays in the history", async () => {
    const large = "骑".repeat(92_000);
    live = await liveChat("waiting", {
      llm: NO_AI,
      prepare: (home) => {
        const path = chatQueuePath(home.root);
        const queue = JSON.parse(readFileSync(path, "utf8")) as ChatQueueRecord;
        const items = queue.items.map((item, at) => (at === 0 ? { ...item, text: large } : item));
        writeFileSync(path, JSON.stringify({ ...queue, items }));
      },
    });
    await live.useKey("first-key");
    await live.askedTimes(2);
    const state = await live.quiet();
    expect(state).toMatchObject({ stopped: null, waiting: [] });
    const text = turnsOf(state).at(-2)?.athleteText ?? "";
    expect(text.endsWith("骑…")).toBe(true);
    expect(text.length).toBeGreaterThan(20_000);
    expect(live.ai.asked[0] === large).toBe(true);
  });

  it.each([
    ["in English", "Ride easy. ", 30_000],
    ["in Chinese", "骑", 100_000],
    ["of emoji", "🚴", 100_000],
    ["of emoji after a letter", "🚴", 100_000, "a"],
  ])("a very long reply %s is kept from its start, and the next message goes", async (...given) => {
    const [, words, times, start = ""] = given;
    const reply = start + words.repeat(times);
    live = await liveChat("plan-check", { reply: async () => reply });
    await live.send("One");
    await live.asked(["One"]);
    const state = await live.quiet();
    expect(state).toMatchObject({ stopped: null, waiting: [] });
    const { coachText = "" } = turnsOf(state).at(-1) ?? {};
    expect(coachText.endsWith("…")).toBe(true);
    expect(/\p{Cs}/u.test(coachText)).toBe(false);
    expect(reply.startsWith(coachText.slice(0, -1))).toBe(true);
    expect(Buffer.byteLength(coachText)).toBeGreaterThan(150_000);
    live.ai.reply = steady;
    await live.send("Two");
    await live.asked(["One", "Two"]);
    await live.quiet();
  });
});

describe("a finished reply that could not be saved", () => {
  let live: LiveChat;
  afterEach(() => live.close());

  const unsaved = async (reply: Reply = steady) => {
    live = await liveChat("plan-check", { reply });
    await changeHistory(live, NO_TURNS);
    await live.send("One");
    await live.until(({ stopped }) => stopped?.reason, "not-saved");
    await live.send("Two");
    return (await live.state()).stopped?.turnId ?? "";
  };

  const withoutQueueWrites = async (work: () => Promise<void>) => {
    const queues = dirname(chatQueuePath(live.home.root));
    chmodSync(queues, 0o500);
    await work().finally(() => chmodSync(queues, 0o700));
  };

  it("is kept and saved again by itself, and the athlete pays once", async () => {
    const turnId = await unsaved();
    expect(await live.act({ kind: "retry", turnId })).toEqual(FAILED);
    await live.waits(TICK_MS);
    expect(await live.state()).toMatchObject({
      reply: null,
      stopped: { turnId, reason: "not-saved", text: "Ride easy.", messages: [{ text: "One" }] },
    });
    expect(live.ai.asked).toEqual(["One"]);
    await changeHistory(live, TURNS_AGAIN);
    await live.waits(TICK_MS);
    await live.asked(["One", "Two"]);
    const state = await live.quiet();
    expect(state).toMatchObject({ stopped: null, waiting: [] });
    expect(turnsOf(state).slice(-2)).toMatchObject([
      { turnId, athleteText: "One", coachText: "Ride easy." },
      { athleteText: "Two" },
    ]);
    expect(await live.act({ kind: "retry", turnId })).toEqual(GONE);
    expect(live.ai.asked).toEqual(["One", "Two"]);
  });

  it("is in the Coach's memory after it was saved later", async () => {
    await unsaved(async () => "Ride 40 km on Sunday.");
    const seen: string[] = [];
    live.ai.reply = async ({ options }) => {
      seen.push(JSON.stringify(options.messages));
      return "Ride easy.";
    };
    await changeHistory(live, TURNS_AGAIN);
    await live.waits(TICK_MS);
    await live.asked(["One", "Two"]);
    expect(seen[0]).toContain("Ride 40 km on Sunday.");
  });

  it("is not stopped any more when it was saved but the queue cannot be written", async () => {
    const turnId = await unsaved();
    await withoutQueueWrites(async () => {
      await changeHistory(live, TURNS_AGAIN);
      await live.waits(TICK_MS);
      const state = await live.until((now) => turnsOf(now).at(-1)?.turnId, turnId);
      expect(state).toMatchObject({ stopped: null, waiting: [{ text: "Two" }] });
      expect(await live.act({ kind: "retry", turnId })).toEqual(FAILED);
      expect(live.ai.asked).toEqual(["One"]);
    });
    await live.waits(TICK_MS);
    await live.asked(["One", "Two"]);
    const state = await live.quiet();
    expect(turnsOf(state).filter((turn) => turn.turnId === turnId)).toHaveLength(1);
  });

  it("stays in the state as it will be saved, also when it is longer than the state can be", async () => {
    const turnId = await unsaved(async () => "Ride easy. ".repeat(100_000));
    const { stopped, unread } = await live.state();
    expect(unread).toEqual([]);
    expect(stopped?.text.endsWith("…")).toBe(true);
    await changeHistory(live, TURNS_AGAIN);
    expect(await live.act({ kind: "retry", turnId })).toEqual({ status: "accepted" });
    const saved = turnsOf(await live.state()).find((turn) => turn.turnId === turnId);
    expect(saved?.coachText === stopped?.text).toBe(true);
  });

  it("Retry saves it when that is possible, and does not ask the AI again", async () => {
    const turnId = await unsaved();
    await changeHistory(live, TURNS_AGAIN);
    expect(await live.act({ kind: "retry", turnId })).toEqual({ status: "accepted" });
    await live.asked(["One", "Two"]);
    const state = await live.quiet();
    expect(turnsOf(state).filter((turn) => turn.turnId === turnId)).toHaveLength(1);
  });

  it("Retry after Discard is refused, because the reply is gone", async () => {
    const turnId = await unsaved();
    await live.act({ kind: "remove", submissionId: "sent-2" });
    await live.act({ kind: "discard", turnId });
    expect(await live.act({ kind: "retry", turnId })).toEqual(GONE);
  });

  it("is dropped by Discard, and only when Discard worked", async () => {
    const turnId = await unsaved();
    await withoutQueueWrites(async () => {
      expect(await live.act({ kind: "discard", turnId })).toEqual(FAILED);
      const { stopped } = await live.state();
      expect(stopped).toMatchObject({ turnId, reason: "not-saved", text: "Ride easy." });
    });
    expect(await live.act({ kind: "discard", turnId })).toEqual({ status: "accepted" });
  });

  it("is lost by a restart, and nothing says that it was cut off", async () => {
    const turnId = await unsaved(async ({ options }) => {
      options.onTextDelta?.("Ride easy.");
      return "Ride easy.";
    });
    await live.restart(undefined, () => undefined);
    const { stopped } = await live.state();
    expect(stopped).toMatchObject({ turnId, reason: "app-closed", text: "" });
    expect(stopped).not.toHaveProperty("partWritten");
  });

  it("Discard lets the next message go", async () => {
    const turnId = await unsaved();
    expect(textsOf(await live.state())).toEqual(["Two"]);
    expect(await live.act({ kind: "discard", turnId })).toEqual({ status: "accepted" });
    await live.asked(["One", "Two"]);
    await changeHistory(live, TURNS_AGAIN);
    await live.waits(TICK_MS);
    const state = await live.until(({ stopped }) => stopped, null);
    expect(turnsOf(state).at(-1)).toMatchObject({ athleteText: "Two", coachText: "Ride easy." });
    expect(turnsOf(state).filter((turn) => turn.turnId === turnId)).toEqual([]);
  });
});
