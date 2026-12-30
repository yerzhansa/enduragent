import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  acceptMessage,
  addOption,
  claimNext,
  removeMessage,
  waitAgain,
  withoutClaim,
  withReplyEnd,
  withSavedNote,
  type ChatQueueRecord,
  type SavedNote,
} from "../src/agent/chat-queue-record.js";
import { ChatQueueStore } from "../src/agent/chat-queue-store.js";

const CHAT = "desktop";
const REFUSED = {
  kind: "ai-failed",
  errorKind: "billing",
  provider: "anthropic",
  access: "key-1",
} as const;

describe("the queue file, version 4", () => {
  const roots: string[] = [];

  afterEach(() => {
    roots.splice(0).forEach((root) => rmSync(root, { recursive: true, force: true }));
  });

  function newRoot() {
    const root = mkdtempSync(join(tmpdir(), "chat-queue-v4-"));
    roots.push(root);
    return root;
  }

  function fileOf(root: string) {
    return join(root, "chat-queues", `${createHash("sha256").update(CHAT).digest("hex")}.json`);
  }

  const saved = (root: string) => JSON.parse(readFileSync(fileOf(root), "utf8"));

  function send(store: ChatQueueStore, submissionId: string, text = submissionId) {
    store.update(CHAT, (record) =>
      acceptMessage(record, { submissionId, text, attachmentIds: [], answersQuestionId: null }),
    );
  }

  const texts = (record: ChatQueueRecord) => record.items.map((item) => item.text);

  it("a version 3 file with a / item opens with that item unchanged, and stays at version 3", () => {
    const root = newRoot();
    const old = new ChatQueueStore(root);
    old.enqueue(CHAT, "submission-1", "/status", "queued-1", "message-1");
    const before = saved(root);

    const opened = new ChatQueueStore(root);
    expect(opened.read(CHAT).items).toEqual(before.items);
    expect(before.items[0]).toMatchObject({ kind: "slash-command", text: "/status" });

    opened.enqueue(CHAT, "submission-2", "Second", "queued-2", "message-2");
    opened.claim(CHAT, { claimId: "claim-1", turnId: "turn-1", queuedMessageIds: ["queued-1"] });
    opened.requireRetry(CHAT, "claim-1");
    opened.complete(CHAT, "claim-1");
    expect(saved(root)).toMatchObject({ schemaVersion: 3, items: [{ text: "Second" }] });
    expect(saved(root)).not.toHaveProperty("accepted");
  });

  it("a repeated submission id is accepted once, also after the queue is empty", () => {
    const root = newRoot();
    const store = new ChatQueueStore(root);
    send(store, "submission-1", "First");
    send(store, "submission-1", "First");
    expect(texts(store.read(CHAT))).toEqual(["First"]);

    store.update(CHAT, (record) => withoutClaim(claimNext(record, "turn-1")));
    send(new ChatQueueStore(root), "submission-1", "First");
    expect(store.read(CHAT).items).toEqual([]);

    store.clear(CHAT);
    send(store, "submission-1", "First");
    expect(store.read(CHAT).items).toEqual([]);
    expect(saved(root).schemaVersion).toBe(4);
  });

  it("keeps the last 200 accepted ids", () => {
    const store = new ChatQueueStore(newRoot());
    const ids = Array.from({ length: 203 }, (_, n) => `submission-${n}`);
    store.update(CHAT, (record) =>
      ids.reduce((next, id) => removeMessage(next, id) ?? next, record),
    );
    const accepted = store.read(CHAT).accepted ?? [];
    expect(accepted).toHaveLength(200);
    expect(accepted[0]).toEqual({ submissionId: "submission-3", removed: true });
  });

  it("a send that arrives after its remove is accepted and puts nothing in the queue, also after a restart", () => {
    const root = newRoot();
    const store = new ChatQueueStore(root);
    store.update(CHAT, (record) => removeMessage(record, "submission-1") ?? record);
    send(store, "submission-1");
    expect(store.read(CHAT).items).toEqual([]);

    const restarted = new ChatQueueStore(root);
    send(restarted, "submission-1");
    expect(restarted.read(CHAT).items).toEqual([]);
  });

  it("remove is refused when the reply started, and can be repeated when it was removed", () => {
    const store = new ChatQueueStore(newRoot());
    send(store, "submission-1");
    const waiting = store.read(CHAT);
    const running = claimNext(waiting, "turn-1");
    expect(removeMessage(running, "submission-1")).toBeNull();
    expect(removeMessage(withoutClaim(running), "submission-1")).toBeNull();

    const removed = removeMessage(waiting, "submission-1") ?? waiting;
    expect(removed.items).toEqual([]);
    expect(removeMessage(removed, "submission-1")).toBe(removed);
  });

  it("a refused turn keeps its turn id and its other messages when one is removed", () => {
    const store = new ChatQueueStore(newRoot());
    send(store, "submission-1");
    send(store, "submission-2");
    store.update(CHAT, (record) => waitAgain(claimNext(record, "turn-1"), REFUSED));
    store.update(CHAT, (record) => removeMessage(record, "submission-1") ?? record);
    expect(store.read(CHAT)).toMatchObject({
      items: [{ submissionId: "submission-2" }],
      claim: { turnId: "turn-1", status: "waiting", queuedMessageIds: ["submission-2"] },
      hold: REFUSED,
    });
    store.update(CHAT, (record) => removeMessage(record, "submission-2") ?? record);
    expect(store.read(CHAT)).not.toHaveProperty("claim");
    expect(store.read(CHAT)).not.toHaveProperty("hold");
  });

  it("a claim knows what its reply saved, also after a restart and a Retry, and the next claim does not", () => {
    const root = newRoot();
    const store = new ChatQueueStore(root);
    const note = { kind: "daily", text: "Thursdays are off" } as const;
    const event = { kind: "event", text: "Rest" } as const;
    const keep = (claimId: string, kept: SavedNote) =>
      store.update(CHAT, (record) => withSavedNote(record, claimId, kept));
    send(store, "submission-1", "First");
    store.update(CHAT, (record) => claimNext(record, "turn-1"));
    expect(saved(root).claim).not.toHaveProperty("saved");
    keep("turn-1", note);
    keep("turn-1", note);
    keep("another-turn", event);
    expect(saved(root)).toMatchObject({ schemaVersion: 4, claim: { saved: [note] } });

    const opened = new ChatQueueStore(root);
    const { retryRequired } = opened.requireRetry(CHAT, "turn-1");
    expect(retryRequired).toMatchObject({ claimId: "turn-1" });
    expect(retryRequired).not.toHaveProperty("saved");
    opened.retry(CHAT, "turn-1", "turn-1");
    keep("turn-1", event);
    expect(opened.read(CHAT).claim?.saved).toEqual([note, event]);
    opened.complete(CHAT, "turn-1");
    send(opened, "submission-2", "Second");
    opened.update(CHAT, (record) => claimNext(record, "turn-2"));
    expect(opened.read(CHAT).claim).not.toHaveProperty("saved");
  });

  it("a claim keeps an event for each day and type, also after a restart", () => {
    const root = newRoot();
    const store = new ChatQueueStore(root);
    const rest = { kind: "event", text: "Rest", date: "1998-03-03", type: "decision" } as const;
    const nextWeek = { ...rest, date: "1998-03-10" };
    const illness = { ...rest, type: "illness" };
    send(store, "submission-1", "First");
    store.update(CHAT, (record) => claimNext(record, "turn-1"));
    for (const event of [rest, nextWeek, illness, rest])
      store.update(CHAT, (record) => withSavedNote(record, "turn-1", event));
    const { claim } = new ChatQueueStore(root).read(CHAT);
    expect(claim?.saved).toEqual([rest, nextWeek, illness]);
    expect(saved(root).schemaVersion).toBe(4);
  });

  it("a claim knows how its reply ended, until the turn goes again", () => {
    const root = newRoot();
    const store = new ChatQueueStore(root);
    send(store, "submission-1", "First");
    store.update(CHAT, (record) => claimNext(record, "turn-1"));
    store.update(CHAT, (record) => withReplyEnd(record, "another-turn", "stopped"));
    expect(saved(root).claim).not.toHaveProperty("ended");
    store.update(CHAT, (record) => withReplyEnd(record, "turn-1", "cut"));
    expect(saved(root)).toMatchObject({ schemaVersion: 4, claim: { ended: "cut" } });

    const opened = new ChatQueueStore(root);
    expect(opened.requireRetry(CHAT, "turn-1").retryRequired).not.toHaveProperty("ended");
    expect(opened.read(CHAT).claim).toMatchObject({ status: "retry-required", ended: "cut" });
    opened.update(CHAT, (record) => waitAgain(record));
    expect(opened.read(CHAT).claim).not.toHaveProperty("ended");
  });

  it("a claim takes the leading messages with at most 5 files, and a first message that is too large alone", () => {
    const store = new ChatQueueStore(newRoot());
    for (const id of ["1", "2", "3", "4"]) send(store, `submission-${id}`);
    const claimed = (files: readonly number[], text = "Ride") => {
      const record = store.read(CHAT);
      const items = record.items.map((item, at) => ({
        ...item,
        text: at === 0 ? text : item.text,
        attachmentIds: Array.from({ length: files[at] ?? 0 }, (_, file) => `file-${at}-${file}`),
      }));
      return claimNext({ ...record, items }, "turn-1").claim?.queuedMessageIds;
    };
    const all = ["submission-1", "submission-2", "submission-3", "submission-4"];
    expect(claimed([3, 2, 0, 0])).toEqual(all);
    expect(claimed([3, 2, 1, 0])).toEqual(all.slice(0, 2));
    expect(claimed([6, 0])).toEqual(all.slice(0, 1));
    expect(claimed([], "a".repeat(70_000))).toEqual(all.slice(0, 1));
  });

  it("an option goes before waiting messages and after a claimed turn, and stays out of the old snapshot", () => {
    const store = new ChatQueueStore(newRoot());
    const option = { questionId: "question-1", optionId: "option-1", text: "Saturday" };
    send(store, "submission-1");
    store.update(CHAT, (record) => claimNext(record, "turn-1"));
    send(store, "submission-2");
    store.update(CHAT, (record) => addOption(record, option));
    expect(texts(store.read(CHAT))).toEqual(["submission-1", "Saturday", "submission-2"]);
    expect(store.get(CHAT).items.map((item) => [item.text, item.position])).toEqual([
      ["submission-1", 0],
      ["submission-2", 1],
    ]);

    store.update(CHAT, (record) => claimNext(withoutClaim(record), "turn-2"));
    expect(store.read(CHAT).claim?.queuedMessageIds).toEqual(["option:question-1"]);
    store.requireRetry(CHAT, "turn-2");
    expect(store.get(CHAT).retryRequired).toBeUndefined();
  });

  it("a quit while the file is written leaves the old or the new file, never a part", () => {
    const root = newRoot();
    new ChatQueueStore(root).enqueue(CHAT, "submission-1", "First", "queued-1", "message-1");
    const before = readFileSync(fileOf(root), "utf8");

    const unreadable = new ChatQueueStore(root, process.platform, {
      afterFileRead: () => {
        if (readFileSync(fileOf(root), "utf8") !== before) throw new Error("The disk failed.");
      },
    });
    expect(() => send(unreadable, "submission-2")).toThrow("The disk failed.");
    expect(readFileSync(fileOf(root), "utf8")).toBe(before);

    const copies: boolean[] = [];
    const store = new ChatQueueStore(root, process.platform, {
      afterFileRead: () => copies.push(existsSync(`${fileOf(root)}.v3`)),
    });
    send(store, "submission-2");
    expect(copies).toEqual([false, true]);
    expect(texts(new ChatQueueStore(root).read(CHAT))).toEqual(["First", "submission-2"]);
    expect(readdirSync(join(root, "chat-queues"))).toHaveLength(1);
  });

  it("a copy that a crash left does not change the new file", () => {
    const root = newRoot();
    const store = new ChatQueueStore(root);
    store.enqueue(CHAT, "submission-1", "First", "queued-1", "message-1");
    const old = readFileSync(fileOf(root));
    send(store, "submission-2");
    writeFileSync(`${fileOf(root)}.v3`, old, { mode: 0o600 });

    const restarted = new ChatQueueStore(root);
    expect(texts(restarted.read(CHAT))).toEqual(["First", "submission-2"]);
    send(restarted, "submission-3");
    expect(existsSync(`${fileOf(root)}.v3`)).toBe(false);
    expect(restarted.read(CHAT).items).toHaveLength(3);
  });
});
