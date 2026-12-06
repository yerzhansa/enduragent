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
  { coachText: "Start with an easy", delivery: "interrupted" },
  { coachText: "Start with an easy hour,", delivery: "interrupted" },
  { coachText: "Start with an easy hour, then add hills.", delivery: "complete" },
];

function idleCompaction(): ConversationCompactionScheduler {
  return new ConversationCompactionScheduler({
    localDay: () => "1998-06-01",
    onError: () => undefined,
  });
}

describe("a retried turn on the coach timeline", () => {
  it("keeps every live attempt and marks the turn finished once it completes", async () => {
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
    const reopened = await SqliteConversationStore.open({
      repository,
      compaction: idleCompaction(),
      timezone: () => "Europe/Madrid",
      now: () => NOW,
    });
    expect(reopened.terminalTurnIdSet().has("turn-retried")).toBe(true);
  });

  it("moves every attempt of a retried legacy turn", async () => {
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
    const conversation = await SqliteConversationStore.open({
      repository,
      compaction: idleCompaction(),
      timezone: () => fixture.seed.timezone,
      now: () => NOW,
    });
    expect(conversation.terminalTurnIdSet().has("turn-retried")).toBe(true);
  });
});
