import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createConversationStore } from "@enduragent/core";
import { formatCompactionNote, withSessionLock } from "@enduragent/engine";
import { createChatAttachmentRepository, runMigrations } from "@enduragent/kernel/store";
import { MIGRATIONS } from "@enduragent/kernel/store/migrations";
import { openSqliteStorage } from "@enduragent/kernel-node/sqlite";
import { erasureCutoffMs } from "../src/coach-timeline/delete-history.js";
import { chatQueuePath, listLegacyDesktopFiles } from "../src/coach-timeline/legacy-files.js";
import { openCoachTimeline } from "../src/coach-timeline/wiring.js";
import type { PlanningRequestSourceCleanupTarget } from "../src/planning-request-source-cleanup.js";
import { copyFixtureHome } from "./helpers/coach-timeline-homes.js";

const NOW = Date.parse("1998-06-05T12:00:00.000Z");
const roots: string[] = [];
const stores: ReturnType<typeof openSqliteStorage>[] = [];

afterEach(async () => {
  for (const store of stores.splice(0)) await store.close();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

async function seedAttachments(
  store: ReturnType<typeof openSqliteStorage>,
  objectRoot: string,
  attachments: readonly { attachmentId: string; messageId: string; createdAt: string }[],
): Promise<void> {
  const ordinals = new Map<string, number>();
  for (const attachment of attachments) {
    const at = Date.parse(attachment.createdAt);
    const relativePath = `chat-attachments/${sha256("desktop")}/${attachment.attachmentId}`;
    mkdirSync(join(objectRoot, "chat-attachments", sha256("desktop")), { recursive: true });
    writeFileSync(join(objectRoot, relativePath), "abc");
    await store.run(
      "INSERT INTO chat_attachment_object (id, conversation_id, conversation_key, sha256, byte_size, relative_path, status, failure_code, created_at_ms, updated_at_ms) VALUES (?, 'desktop', ?, ?, 3, ?, 'durable', NULL, ?, ?)",
      [
        `obj-${attachment.attachmentId}`,
        sha256("desktop"),
        sha256(attachment.attachmentId),
        relativePath,
        at,
        at,
      ],
    );
    await store.run(
      "INSERT INTO chat_attachment (id, schema_version, conversation_id, object_id, kind, display_name, media_type, extension, byte_size, sha256, status, state_json, message_id, created_at_ms, updated_at_ms) VALUES (?, 1, 'desktop', ?, 'document', 'notes.txt', 'text/plain', 'txt', 3, ?, 'sent', NULL, ?, ?, ?)",
      [
        attachment.attachmentId,
        `obj-${attachment.attachmentId}`,
        sha256(attachment.attachmentId),
        attachment.messageId,
        at,
        at,
      ],
    );
    const ordinal = ordinals.get(attachment.messageId) ?? 0;
    ordinals.set(attachment.messageId, ordinal + 1);
    await store.run(
      "INSERT INTO chat_message_attachment (message_id, conversation_id, attachment_id, ordinal, created_at_ms) VALUES (?, 'desktop', ?, ?, ?)",
      [attachment.messageId, attachment.attachmentId, ordinal, at],
    );
  }
}

function writeDailyNote(home: string, date: string, text: string): void {
  mkdirSync(join(home, "memory"), { recursive: true, mode: 0o700 });
  writeFileSync(join(home, "memory", `${date}.md`), text, { mode: 0o600 });
}

async function prepare() {
  const fixture = copyFixtureHome("three-conversations");
  roots.push(fixture.root);
  const store = openSqliteStorage(":memory:");
  stores.push(store);
  await runMigrations(store, MIGRATIONS);
  await seedAttachments(store, fixture.root, fixture.seed.attachments);
  writeDailyNote(
    fixture.home,
    "1998-03-02",
    `Felt rested.\n${formatCompactionNote("Old talk about hills.")}\nLong ride planned.`,
  );
  writeDailyNote(fixture.home, "1998-03-12", formatCompactionNote("Recent talk."));
  mkdirSync(join(fixture.home, "chat-queues"), { recursive: true, mode: 0o700 });
  writeFileSync(
    chatQueuePath(fixture.home),
    `${JSON.stringify({ schemaVersion: 2, revision: 3, items: [] })}\n`,
    { mode: 0o600 },
  );
  const attachments = createChatAttachmentRepository(store);
  const planningTargets: PlanningRequestSourceCleanupTarget[] = [];
  const jsonl = createConversationStore(fixture.home, 0, { platform: fixture.seed.platform });
  const timeline = await openCoachTimeline({
    root: fixture.home,
    platform: fixture.seed.platform,
    store,
    timezone: () => fixture.seed.timezone,
    now: () => NOW,
    logger: { debug: () => {} },
    withChatStore: (work) => work(jsonl),
    planningCleanup: () => async (_chatId, target) => {
      if (target !== undefined) planningTargets.push(target);
    },
    attachmentCleanup: async (conversationId, attachmentIds) => {
      const objects = await attachments.prepareAttachmentCleanup({ conversationId, attachmentIds });
      for (const object of objects) rmSync(join(fixture.root, object.relative_path));
      await attachments.finalizeAttachmentCleanup({
        conversationId,
        attachmentIds,
        removedObjectIds: objects.map((object) => object.id),
      });
    },
  });
  expect(await timeline.start()).toEqual({ status: "done" });
  return { fixture, store, timeline, planningTargets };
}

async function count(store: ReturnType<typeof openSqliteStorage>, table: string): Promise<number> {
  const row = await store.get(`SELECT COUNT(*) AS count FROM ${table}`);
  return Number(row?.count);
}

describe("Delete history", () => {
  it("removes entries, attachments, legacy files and summary blocks older than 90 days", async () => {
    const { fixture, store, timeline, planningTargets } = await prepare();
    const before = await timeline.operations.getTimelinePage({
      anchor: { kind: "latest" },
      limit: 50,
    });
    expect(before.status === "page" ? before.items.length : -1).toBe(20);

    const result = await timeline.operations.deleteConversationHistory({
      scope: "older-than-90-days",
    });

    expect(result).toEqual({ schemaVersion: 1, status: "deleted", deletedEntries: 8 });
    const page = await timeline.operations.getTimelinePage({
      anchor: { kind: "latest" },
      limit: 50,
    });
    if (page.status !== "page") throw new Error("expected a page");
    expect(page.items.length).toBe(13);
    expect(page.reachedStart).toBe(true);
    expect(page.items[0]?.entry).toMatchObject({ kind: "turn", turnId: "turn-b01" });
    expect(await count(store, "chat_attachment")).toBe(0);
    expect(await count(store, "chat_message_attachment")).toBe(0);
    expect(await count(store, "chat_attachment_object")).toBe(0);
    for (const attachment of fixture.seed.attachments) {
      expect(
        existsSync(
          join(fixture.root, "chat-attachments", sha256("desktop"), attachment.attachmentId),
        ),
      ).toBe(false);
    }
    expect(planningTargets).toEqual([
      {
        messageIds: [
          "turn-a01",
          "turn-a02",
          "dec-a01-message",
          "turn-a03",
          "turn-a04",
          "turn-a05",
          "dec-a02-message",
        ],
        attachmentIds: ["att-a01", "att-a02", "att-a03"],
      },
    ]);
    expect(listLegacyDesktopFiles(fixture.home, fixture.seed.platform).all).toEqual([]);
    expect(readFileSync(join(fixture.home, "memory", "1998-03-02.md"), "utf8")).toBe(
      "Felt rested.\nLong ride planned.",
    );
    expect(readFileSync(join(fixture.home, "memory", "1998-03-12.md"), "utf8")).toContain(
      "Recent talk.",
    );
    expect(existsSync(chatQueuePath(fixture.home))).toBe(true);
    const restart = await timeline.operations.getTimelinePage({
      anchor: { kind: "before", seq: 2 },
      limit: 10,
    });
    expect(restart).toEqual({ schemaVersion: 1, status: "restart-required" });
    expect((await timeline.conversation.load()).messages.length).toBe(13);
  });

  it("empties the timeline and removes every legacy file with Everything", async () => {
    const { fixture, store, timeline } = await prepare();

    const result = await timeline.operations.deleteConversationHistory({ scope: "everything" });

    expect(result).toEqual({ schemaVersion: 1, status: "deleted", deletedEntries: 22 });
    expect(
      await timeline.operations.getTimelinePage({ anchor: { kind: "latest" }, limit: 50 }),
    ).toEqual({
      schemaVersion: 1,
      status: "page",
      items: [],
      reachedStart: true,
      reachedEnd: true,
    });
    expect(await count(store, "coach_timeline_entry")).toBe(0);
    expect(await count(store, "coach_context_episode")).toBe(0);
    expect(listLegacyDesktopFiles(fixture.home, fixture.seed.platform).all).toEqual([]);
    expect(existsSync(chatQueuePath(fixture.home))).toBe(false);
    expect(readFileSync(join(fixture.home, "memory", "1998-03-12.md"), "utf8")).toBe("");
    expect(timeline.conversation.hasSession()).toBe(false);
    expect((await timeline.conversation.load()).messages).toEqual([]);
  });

  it("refuses while a desktop turn holds the session lock", async () => {
    const { timeline } = await prepare();
    let release!: () => void;
    const held = withSessionLock(
      "desktop",
      () =>
        new Promise<void>((resolve) => {
          release = resolve;
        }),
    );

    const result = await timeline.operations.deleteConversationHistory({ scope: "everything" });

    release();
    await held;
    expect(result).toEqual({ schemaVersion: 1, status: "busy" });
    const page = await timeline.operations.getTimelinePage({
      anchor: { kind: "latest" },
      limit: 50,
    });
    expect(page.status === "page" ? page.items.length : -1).toBe(20);
  });

  it("resumes an erasure whose timeline delete never committed", async () => {
    const { fixture, store, timeline } = await prepare();
    await store.run(
      "INSERT INTO coach_timeline_erasure (before_ms, through_seq, scope, erased_at_ms) VALUES (?, 22, 'older-than-90-days', ?)",
      [erasureCutoffMs("older-than-90-days", NOW, fixture.seed.timezone), NOW],
    );

    await timeline.start();

    expect(await count(store, "coach_timeline_entry")).toBe(14);
    expect(listLegacyDesktopFiles(fixture.home, fixture.seed.platform).all).toEqual([]);
  });
});

describe("erasureCutoffMs", () => {
  it("starts the cut-off day in the athlete's timezone across daylight saving changes", () => {
    expect(
      erasureCutoffMs("older-than-90-days", Date.parse("1998-06-27T10:00:00Z"), "Europe/Madrid"),
    ).toBe(Date.parse("1998-03-28T23:00:00.000Z"));
    expect(
      erasureCutoffMs(
        "older-than-90-days",
        Date.parse("2019-02-02T12:00:00Z"),
        "America/Sao_Paulo",
      ),
    ).toBe(Date.parse("2018-11-04T03:00:00.000Z"));
    expect(
      erasureCutoffMs("older-than-1-year", Date.parse("2000-02-29T12:00:00Z"), "Europe/Madrid"),
    ).toBe(Date.parse("1999-02-27T23:00:00.000Z"));
    expect(erasureCutoffMs("everything", 1, "Europe/Madrid")).toBe(Number.MAX_SAFE_INTEGER);
  });
});
