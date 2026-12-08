import { createHash } from "node:crypto";
import { appendFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { ConversationCompactionScheduler } from "@enduragent/engine";
import { createCoachTimelineRepository, runMigrations } from "@enduragent/kernel/store";
import { MIGRATIONS } from "@enduragent/kernel/store/migrations";
import { openSqliteStorage } from "@enduragent/kernel-node/sqlite";
import { importCoachTimeline } from "../src/coach-timeline/importer.js";
import { SqliteConversationStore } from "../src/coach-timeline/sqlite-conversation-store.js";
import { readTimelinePage } from "../src/coach-timeline/timeline-page.js";
import { copyFixtureHome } from "./helpers/coach-timeline-homes.js";

const NOW = Date.parse("1999-02-01T00:00:00.000Z");
const roots: string[] = [];
const stores: ReturnType<typeof openSqliteStorage>[] = [];

afterEach(async () => {
  for (const store of stores.splice(0)) await store.close();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

const attempts = [
  {
    kind: "turn-interrupted",
    completedAt: "1999-01-05T07:00:00.000Z",
    coachText: "Start with an easy",
  },
  {
    kind: "turn-interrupted",
    completedAt: "1999-01-05T07:01:00.000Z",
    coachText: "Start with an easy hour,",
  },
  {
    kind: "turn-completed",
    completedAt: "1999-01-05T07:02:00.000Z",
    coachText: "Start with an easy hour, then add hills.",
  },
] as const;

async function openRepository() {
  const store = openSqliteStorage(":memory:");
  stores.push(store);
  await runMigrations(store, MIGRATIONS);
  return { store, repository: createCoachTimelineRepository(store) };
}

async function latestTurns(repository: ReturnType<typeof createCoachTimelineRepository>) {
  const page = await readTimelinePage(repository, { anchor: { kind: "latest" }, limit: 50 });
  if (page.status !== "page") throw new Error("expected a timeline page");
  return page.items.flatMap(({ entry }) =>
    entry.kind === "turn" && entry.turnId === "turn-retried"
      ? [{ coachText: entry.coachText, delivery: entry.delivery ?? "complete" }]
      : [],
  );
}

const expectedAttempts = [
  { coachText: "Start with an easy", delivery: "retried" },
  { coachText: "Start with an easy hour,", delivery: "retried" },
  { coachText: "Start with an easy hour, then add hills.", delivery: "complete" },
];

async function storedAttempts(repository: ReturnType<typeof createCoachTimelineRepository>) {
  const entries = await repository.readEntriesById([
    "turn-retried",
    "turn-retried:attempt:2",
    "turn-retried:attempt:3",
  ]);
  return entries.map((entry) => (JSON.parse(entry.displayJson) as { coachText: string }).coachText);
}

function idleCompaction(): ConversationCompactionScheduler {
  return new ConversationCompactionScheduler({
    localDay: () => "1998-06-01",
    onError: () => undefined,
  });
}

describe("a retried turn on the coach timeline", () => {
  it("keeps every attempt, marks the retried ones, and marks the turn finished", async () => {
    const { repository } = await openRepository();
    const conversation = await SqliteConversationStore.open({
      repository,
      compaction: idleCompaction(),
      timezone: () => "Europe/Madrid",
      now: () => NOW,
    });

    for (const attempt of attempts) {
      await conversation.appendTurnRecord(attempt.kind, {
        chatId: "desktop",
        turnId: "turn-retried",
        completedAt: attempt.completedAt,
        athleteText: "How should I build up?",
        coachText: attempt.coachText,
      });
    }

    expect(await latestTurns(repository)).toEqual(expectedAttempts);
    expect(await storedAttempts(repository)).toEqual(attempts.map((a) => a.coachText));
    const reopened = await SqliteConversationStore.open({
      repository,
      compaction: idleCompaction(),
      timezone: () => "Europe/Madrid",
      now: () => NOW,
    });
    expect(reopened.terminalTurnIdSet().has("turn-retried")).toBe(true);
  });

  it("marks a stopped attempt retried when its retry is on a newer page", async () => {
    const { repository } = await openRepository();
    const conversation = await SqliteConversationStore.open({
      repository,
      compaction: idleCompaction(),
      timezone: () => "Europe/Madrid",
      now: () => NOW,
    });
    const turn = (turnId: string, completedAt: string, coachText: string) => ({
      chatId: "desktop",
      turnId,
      completedAt,
      athleteText: "How should I build up?",
      coachText,
    });
    await conversation.appendTurnRecord(
      "turn-completed",
      turn("turn-earlier", "1999-01-05T06:00:00.000Z", "Earlier reply"),
    );
    await conversation.appendTurnRecord(
      "turn-interrupted",
      turn("turn-retried", "1999-01-05T07:00:00.000Z", "Start with an easy"),
    );
    await conversation.appendTurnRecord(
      "turn-completed",
      turn("turn-retried", "1999-01-05T07:02:00.000Z", "Start with an easy hour."),
    );

    const newest = await readTimelinePage(repository, { anchor: { kind: "latest" }, limit: 1 });
    if (newest.status !== "page") throw new Error("expected a timeline page");
    const older = await readTimelinePage(repository, {
      anchor: { kind: "before", seq: newest.items[0]!.seq },
      limit: 1,
    });
    if (older.status !== "page") throw new Error("expected a timeline page");
    expect(
      [...older.items, ...newest.items].map(({ entry }) =>
        entry.kind === "turn" ? `${entry.delivery ?? "complete"}: ${entry.coachText}` : entry.kind,
      ),
    ).toEqual(["retried: Start with an easy", "complete: Start with an easy hour."]);
  });

  it("leaves a retried attempt out of the coach's context and memory flush", async () => {
    const { repository } = await openRepository();
    const conversation = await SqliteConversationStore.open({
      repository,
      compaction: idleCompaction(),
      timezone: () => "Europe/Madrid",
      now: () => NOW,
    });
    const lineage = {
      templateHash: "template",
      assembledHash: "assembled",
      provider: "stub",
      model: "stub-model",
      lineageVersion: "1",
    };
    for (const attempt of [attempts[0], attempts[2]]) {
      conversation.appendTurn("How should I build up?", attempt.coachText, lineage, "turn-retried");
      await conversation.appendTurnRecord(attempt.kind, {
        chatId: "desktop",
        turnId: "turn-retried",
        completedAt: attempt.completedAt,
        athleteText: "How should I build up?",
        coachText: attempt.coachText,
      });
    }
    const texts = (messages: readonly { content: unknown }[]) =>
      messages.map(({ content }) => String(content));

    const loaded = texts((await conversation.load()).messages);
    expect(loaded.filter((text) => text.includes("How should I build up?"))).toHaveLength(1);
    expect(loaded.filter((text) => text.startsWith("Start with an easy"))).toEqual([
      "Start with an easy hour, then add hills.",
    ]);
    const flushed = texts(await conversation.context.readFlushWindow(0, 10));
    expect(flushed.filter((text) => text.startsWith("Start with an easy"))).toEqual([
      "Start with an easy hour, then add hills.",
    ]);
  });

  it("moves every attempt of a retried legacy turn and marks the retried ones", async () => {
    const fixture = copyFixtureHome("never-reset");
    roots.push(fixture.root);
    const transcript = join(
      fixture.home,
      "transcripts",
      `${createHash("sha256").update("desktop").digest("hex")}.jsonl`,
    );
    for (const attempt of attempts) {
      appendFileSync(
        transcript,
        `${JSON.stringify({
          version: 1,
          kind: attempt.kind,
          chatId: "desktop",
          turnId: "turn-retried",
          completedAt: attempt.completedAt,
          athleteText: "How should I build up?",
          coachText: attempt.coachText,
        })}\n`,
      );
    }
    const { store, repository } = await openRepository();

    expect(
      await importCoachTimeline({
        root: fixture.home,
        platform: fixture.seed.platform,
        repository,
        store,
        timezone: fixture.seed.timezone,
        now: () => NOW,
      }),
    ).toEqual({ status: "done" });

    expect(await latestTurns(repository)).toEqual(expectedAttempts);
    expect(await storedAttempts(repository)).toEqual(attempts.map((a) => a.coachText));
    const conversation = await SqliteConversationStore.open({
      repository,
      compaction: idleCompaction(),
      timezone: () => fixture.seed.timezone,
      now: () => NOW,
    });
    expect(conversation.terminalTurnIdSet().has("turn-retried")).toBe(true);
  });
});
