import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ModelMessage } from "ai";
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
import {
  copyFixtureHome,
  fixtureRunsHere,
  seedFixtureAttachments,
  type CoachTimelineFixtureName,
  type CopiedFixtureHome,
} from "./helpers/coach-timeline-homes.js";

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

function writeDailyNote(home: string, date: string, text: string): void {
  mkdirSync(join(home, "memory"), { recursive: true, mode: 0o700 });
  writeFileSync(join(home, "memory", `${date}.md`), text, { mode: 0o600 });
}

async function prepare(
  name: CoachTimelineFixtureName = "three-conversations",
  duringErase: () => void = () => undefined,
  now = NOW,
) {
  const fixture = copyFixtureHome(name);
  roots.push(fixture.root);
  const store = openSqliteStorage(":memory:");
  stores.push(store);
  await runMigrations(store, MIGRATIONS);
  await seedFixtureAttachments(store, fixture.root, fixture.seed.attachments);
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
    now: () => now,
    logger: { debug: () => {}, warn: () => {} },
    withChatStore: (work) => work(jsonl),
    planningCleanup: () => async (_chatId, target) => {
      if (target !== undefined) planningTargets.push(target);
      duringErase();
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
  return { fixture, store, timeline, planningTargets, jsonl };
}

async function answerDecisionAcrossMidnight(
  conversation: Awaited<ReturnType<typeof prepare>>["timeline"]["conversation"],
): Promise<void> {
  await conversation.appendDecisionRequested({
    decision: {
      status: "unanswered",
      decisionId: "dec-late",
      chatId: "desktop",
      messageId: "dec-late-message",
      question: "Ride long on Saturday or Sunday?",
      options: [
        {
          id: "dec-late-sat",
          label: "Saturday",
          description: "Ride long on Saturday.",
          recommended: true,
          consequence: "The long ride moves to Saturday.",
        },
        {
          id: "dec-late-sun",
          label: "Sunday",
          description: "Ride long on Sunday.",
          recommended: false,
          consequence: "The long ride moves to Sunday.",
        },
      ],
    },
    turnId: "turn-late-ask",
    toolCallId: "dec-late-call",
    athleteText: "Which day for the long ride?",
    requestedAt: "1998-03-14T22:55:00.000Z",
  });
  await conversation.answerDecision({
    chatId: "desktop",
    decisionId: "dec-late",
    answer: { kind: "option", optionId: "dec-late-sat" },
    consequence: "The long ride moves to Saturday.",
    continuationId: "dec-late-continuation",
    answeredAt: "1998-03-15T06:00:00.000Z",
  });
  await conversation.completeDecisionContinuation({
    chatId: "desktop",
    decisionId: "dec-late",
    continuationId: "dec-late-continuation",
    turnId: "turn-late-reply",
    coachText: "Saturday it is.",
    lineage: {
      templateHash: "template",
      assembledHash: "assembled",
      provider: "stub",
      model: "stub-model",
      lineageVersion: "1",
    },
    completedAt: "1998-03-15T06:01:00.000Z",
  });
}

function orphanToolResults(messages: readonly ModelMessage[]): string[] {
  const calls = new Set<string>();
  const orphans: string[] = [];
  for (const message of messages) {
    if (!Array.isArray(message.content)) continue;
    for (const part of message.content) {
      if (part.type === "tool-call") calls.add(part.toolCallId);
      if (part.type === "tool-result" && !calls.has(part.toolCallId)) orphans.push(part.toolCallId);
    }
  }
  return orphans;
}

async function count(store: ReturnType<typeof openSqliteStorage>, table: string): Promise<number> {
  const row = await store.get(`SELECT COUNT(*) AS count FROM ${table}`);
  return Number(row?.count);
}

describe.runIf(fixtureRunsHere("three-conversations"))("Delete history", () => {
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

  it("forgets a reply that could not be saved", async () => {
    const { store, timeline } = await prepare();
    await store.run(
      "CREATE TRIGGER no_turns BEFORE INSERT ON coach_timeline_entry WHEN NEW.kind = 'turn' BEGIN SELECT RAISE(ABORT, 'disk full'); END",
    );
    const turn = {
      chatId: "desktop",
      turnId: "turn-unsaved",
      completedAt: "1998-06-05T11:59:00.000Z",
      athleteText: "How far on Sunday?",
      coachText: "Ride 40 km.",
    };
    await expect(timeline.conversation.appendTurnRecord("turn-completed", turn)).rejects.toThrow();
    expect(timeline.conversation.unsavedReply("turn-unsaved")).toBe("Ride 40 km.");

    await timeline.operations.deleteConversationHistory({ scope: "everything" });

    expect(timeline.conversation.unsavedReply("turn-unsaved")).toBeNull();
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

  it("keeps a message the athlete queues while Everything runs", async () => {
    const { fixture, timeline, jsonl } = await prepare("three-conversations", () => {
      jsonl.enqueueChatMessage("desktop", "submission-1", "Can I ride tomorrow?", "queued-1");
    });

    const result = await timeline.operations.deleteConversationHistory({ scope: "everything" });

    expect(result).toMatchObject({ schemaVersion: 1, status: "deleted" });
    expect(jsonl.getChatQueue("desktop").items.map((item) => item.text)).toEqual([
      "Can I ride tomorrow?",
    ]);
    expect(existsSync(chatQueuePath(fixture.home))).toBe(true);
  });

  it("keeps a reply that starts while Everything runs", async () => {
    let reply: Promise<void> | undefined;
    const { timeline } = await prepare("three-conversations", () => {
      reply = withSessionLock("desktop", () =>
        timeline.conversation.appendTurnRecord("turn-completed", {
          chatId: "desktop",
          turnId: "turn-during-erase",
          completedAt: new Date(NOW).toISOString(),
          athleteText: "Can I ride tomorrow?",
          coachText: "Yes, keep it easy.",
        }),
      );
    });

    const result = await timeline.operations.deleteConversationHistory({ scope: "everything" });
    await reply;

    expect(result).toMatchObject({ schemaVersion: 1, status: "deleted", deletedEntries: 22 });
    const page = await timeline.operations.getTimelinePage({
      anchor: { kind: "latest" },
      limit: 50,
    });
    expect(page.status === "page" ? page.items.map((item) => item.entry) : []).toMatchObject([
      { kind: "turn", turnId: "turn-during-erase" },
    ]);
  });

  it("keeps a decision whole when the cut-off falls between its question and its answer", async () => {
    const { timeline } = await prepare(
      "three-conversations",
      () => undefined,
      Date.parse("1998-06-13T12:00:00.000Z"),
    );
    await answerDecisionAcrossMidnight(timeline.conversation);

    const result = await timeline.operations.deleteConversationHistory({
      scope: "older-than-90-days",
    });

    expect(result).toMatchObject({ schemaVersion: 1, status: "deleted" });
    expect(await timeline.conversation.getDecision("dec-late")).toMatchObject({
      status: "answered",
      continuation: { status: "completed" },
    });
    const { messages } = await timeline.conversation.load();
    expect(messages.length).toBeGreaterThan(0);
    expect(orphanToolResults(messages)).toEqual([]);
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

async function launchAfterFailedMove(
  fixture: CopiedFixtureHome,
  store: ReturnType<typeof openSqliteStorage>,
  faults: { readonly refuseMove?: boolean; readonly interruptErase?: boolean } = {},
) {
  let refusing = faults.refuseMove === true;
  let interrupting = faults.interruptErase === true;
  const jsonl = createConversationStore(fixture.home, 0, { platform: fixture.seed.platform });
  const timeline = await openCoachTimeline({
    root: fixture.home,
    platform: fixture.seed.platform,
    store: {
      ...store,
      transaction: <T>(work: () => Promise<T>): Promise<T> =>
        refusing ? Promise.reject(new Error("disk I/O error")) : store.transaction(work),
    },
    timezone: () => fixture.seed.timezone,
    now: () => NOW,
    logger: { debug: () => {}, warn: () => {} },
    withChatStore: (work) => work(jsonl),
    planningCleanup: () => async () => {
      if (!interrupting) return;
      interrupting = false;
      throw new Error("erase interrupted");
    },
    attachmentCleanup: async () => undefined,
  });
  const started = await timeline.start();
  refusing = false;
  return { timeline, started };
}

async function cutShortEverythingAfterFailedMove(liveTurn: boolean) {
  const fixture = copyFixtureHome("three-conversations");
  roots.push(fixture.root);
  const store = openSqliteStorage(":memory:");
  stores.push(store);
  await runMigrations(store, MIGRATIONS);
  const first = await launchAfterFailedMove(fixture, store, {
    refuseMove: true,
    interruptErase: true,
  });
  expect(first.started).toEqual({ status: "failed", failureCode: "write_failed" });
  if (liveTurn) {
    await first.timeline.conversation.appendTurnRecord("turn-completed", {
      chatId: "desktop",
      turnId: "turn-live",
      completedAt: new Date(NOW).toISOString(),
      athleteText: "Can I ride tomorrow?",
      coachText: "Yes, keep it easy.",
    });
  }
  await expect(
    first.timeline.operations.deleteConversationHistory({ scope: "everything" }),
  ).rejects.toThrow("erase interrupted");
  return { fixture, store, first };
}

async function expectEverythingDeleted(
  fixture: CopiedFixtureHome,
  timeline: Awaited<ReturnType<typeof launchAfterFailedMove>>["timeline"],
): Promise<void> {
  expect(
    await timeline.operations.getTimelinePage({ anchor: { kind: "latest" }, limit: 50 }),
  ).toEqual({
    schemaVersion: 1,
    status: "page",
    items: [],
    reachedStart: true,
    reachedEnd: true,
  });
  expect(listLegacyDesktopFiles(fixture.home, fixture.seed.platform).all).toEqual([]);
  expect(await timeline.operations.getConversationMigration({})).toEqual({
    schemaVersion: 1,
    status: "empty",
  });
}

describe.runIf(fixtureRunsHere("three-conversations"))(
  "Everything cut short after a failed move",
  () => {
    it.each([
      { liveTurn: true, when: "after the athlete talked to the coach" },
      { liveTurn: false, when: "before the athlete said anything" },
    ])("keeps the old history deleted on the next start $when", async ({ liveTurn }) => {
      const { fixture, store } = await cutShortEverythingAfterFailedMove(liveTurn);

      const second = await launchAfterFailedMove(fixture, store);

      await expectEverythingDeleted(fixture, second.timeline);
    });

    it("keeps the old history deleted when the athlete taps Try again", async () => {
      const { fixture, first } = await cutShortEverythingAfterFailedMove(false);

      expect(await first.timeline.operations.retryConversationMigration({})).toEqual({
        schemaVersion: 1,
        status: "empty",
      });

      await expectEverythingDeleted(fixture, first.timeline);
    });
  },
);

describe("Delete history on a Windows home", () => {
  it("removes the hashed session file, its reset archive and the transcript with Everything", async () => {
    const { fixture, store, timeline } = await prepare("deleted-past-chat-windows");
    const digest = sha256("desktop");
    const legacy = () =>
      ["sessions", "transcripts"].flatMap((folder) =>
        readdirSync(join(fixture.home, folder)).filter((name) => name.startsWith(digest)),
      );
    expect(fixture.seed.platform).toBe("win32");
    expect(legacy().length).toBeGreaterThanOrEqual(3);

    const result = await timeline.operations.deleteConversationHistory({ scope: "everything" });

    expect(result).toMatchObject({ schemaVersion: 1, status: "deleted" });
    expect(await count(store, "coach_timeline_entry")).toBe(0);
    expect(listLegacyDesktopFiles(fixture.home, fixture.seed.platform).all).toEqual([]);
    expect(legacy()).toEqual([]);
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
