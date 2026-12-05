import { afterEach, describe, expect, it } from "vitest";
import {
  GetTimelinePageRpcResultSchema,
  MAX_TIMELINE_PAGE_RESPONSE_BYTES,
} from "@enduragent/coach-contract";
import {
  createCoachTimelineRepository,
  runMigrations,
  type CoachTimelineEntryDraft,
  type CoachTimelineRepository,
} from "@enduragent/kernel/store";
import { MIGRATIONS } from "@enduragent/kernel/store/migrations";
import { openSqliteStorage } from "@enduragent/kernel-node/sqlite";
import { SqliteConversationStore } from "../src/coach-timeline/sqlite-conversation-store.js";
import { ConversationCompactionScheduler } from "@enduragent/engine";
import { readTimelinePage } from "../src/coach-timeline/timeline-page.js";

const stores: ReturnType<typeof openSqliteStorage>[] = [];

afterEach(async () => {
  for (const store of stores.splice(0)) await store.close();
});

function turn(index: number, day: string, coachText = `Reply ${index}.`): CoachTimelineEntryDraft {
  const completedAt = `${day}T0${index % 10}:00:00.000Z`;
  return {
    id: `turn-${index}`,
    kind: "turn",
    occurredAtMs: Date.parse(completedAt),
    localDay: day,
    displayJson: JSON.stringify({
      version: 1,
      kind: "turn-completed",
      chatId: "desktop",
      turnId: `turn-${index}`,
      completedAt,
      athleteText: `Message ${index}.`,
      coachText,
    }),
    modelJson: null,
    modelTokens: 0,
    source: "live",
  };
}

async function repositoryWith(drafts: CoachTimelineEntryDraft[]): Promise<CoachTimelineRepository> {
  const store = openSqliteStorage(":memory:");
  stores.push(store);
  await runMigrations(store, MIGRATIONS);
  const repository = createCoachTimelineRepository(store);
  await repository.insertEntries(drafts);
  return repository;
}

function seqs(result: Awaited<ReturnType<typeof readTimelinePage>>): number[] {
  return result.status === "page" ? result.items.map((item) => item.seq) : [];
}

describe("readTimelinePage", () => {
  it("pages back and forward by seq and reports both ends", async () => {
    const repository = await repositoryWith([
      turn(1, "1998-03-02"),
      turn(2, "1998-03-02"),
      turn(3, "1998-03-03"),
      turn(4, "1998-03-05"),
      turn(5, "1998-03-05"),
    ]);

    const latest = await readTimelinePage(repository, { anchor: { kind: "latest" }, limit: 2 });
    expect(seqs(latest)).toEqual([4, 5]);
    expect(latest).toMatchObject({ reachedStart: false, reachedEnd: true });
    expect(latest.status === "page" ? latest.items[0]?.localDay : null).toBe("1998-03-05");

    const before = await readTimelinePage(repository, {
      anchor: { kind: "before", seq: 4 },
      limit: 2,
    });
    expect(seqs(before)).toEqual([2, 3]);
    expect(before).toMatchObject({ reachedStart: false, reachedEnd: false });

    const first = await readTimelinePage(repository, {
      anchor: { kind: "before", seq: 2 },
      limit: 5,
    });
    expect(seqs(first)).toEqual([1]);
    expect(first).toMatchObject({ reachedStart: true, reachedEnd: false });

    const after = await readTimelinePage(repository, {
      anchor: { kind: "after", seq: 3 },
      limit: 5,
    });
    expect(seqs(after)).toEqual([4, 5]);
    expect(after).toMatchObject({ reachedStart: false, reachedEnd: true });
  });

  it("opens a day at its first entry, or at the next day that has entries", async () => {
    const repository = await repositoryWith([
      turn(1, "1998-03-02"),
      turn(2, "1998-03-03"),
      turn(3, "1998-03-05"),
    ]);

    expect(
      seqs(
        await readTimelinePage(repository, {
          anchor: { kind: "day", localDay: "1998-03-03" },
          limit: 5,
        }),
      ),
    ).toEqual([2, 3]);
    expect(
      seqs(
        await readTimelinePage(repository, {
          anchor: { kind: "day", localDay: "1998-03-04" },
          limit: 5,
        }),
      ),
    ).toEqual([3]);
    expect(
      seqs(
        await readTimelinePage(repository, {
          anchor: { kind: "day", localDay: "1998-04-01" },
          limit: 1,
        }),
      ),
    ).toEqual([3]);
  });

  it("opens the window around an entry, filling from the other side near either end", async () => {
    const repository = await repositoryWith(
      [1, 2, 3, 4, 5, 6].map((index) => turn(index, "1998-03-02")),
    );
    const around = async (seq: number, limit: number) =>
      readTimelinePage(repository, { anchor: { kind: "around", seq }, limit });

    const middle = await around(3, 4);
    expect(seqs(middle)).toEqual([1, 2, 3, 4]);
    expect(middle).toMatchObject({ reachedStart: true, reachedEnd: false });
    expect(seqs(await around(4, 2))).toEqual([3, 4]);
    expect(seqs(await around(6, 4))).toEqual([3, 4, 5, 6]);
    expect(seqs(await around(1, 4))).toEqual([1, 2, 3, 4]);
    expect(seqs(await around(5, 1))).toEqual([5]);
    expect(await around(9, 4)).toEqual({ schemaVersion: 1, status: "restart-required" });
  });

  it("asks the renderer to restart when the anchor was erased", async () => {
    const repository = await repositoryWith([turn(1, "1998-03-02")]);
    expect(
      await readTimelinePage(repository, { anchor: { kind: "before", seq: 9 }, limit: 5 }),
    ).toEqual({ schemaVersion: 1, status: "restart-required" });
  });

  it("drops the far end of a page that would pass the response budget", async () => {
    const big = "x".repeat(100_000);
    const repository = await repositoryWith([
      turn(1, "1998-03-02", big),
      turn(2, "1998-03-02", big),
      turn(3, "1998-03-02", big),
    ]);

    const latest = await readTimelinePage(repository, { anchor: { kind: "latest" }, limit: 3 });
    expect(seqs(latest)).toEqual([2, 3]);
    expect(latest).toMatchObject({ reachedStart: false, reachedEnd: true });
    expect(JSON.stringify(latest).length).toBeLessThanOrEqual(MAX_TIMELINE_PAGE_RESPONSE_BYTES);
    expect(GetTimelinePageRpcResultSchema.parse(latest)).toEqual(latest);

    const forward = await readTimelinePage(repository, {
      anchor: { kind: "day", localDay: "1998-03-02" },
      limit: 3,
    });
    expect(seqs(forward)).toEqual([1, 2]);
    expect(forward).toMatchObject({ reachedStart: true, reachedEnd: false });

    const around = await readTimelinePage(repository, {
      anchor: { kind: "around", seq: 3 },
      limit: 3,
    });
    expect(seqs(around)).toEqual([2, 3]);
    expect(around).toMatchObject({ reachedStart: false, reachedEnd: true });

    const conversation = await SqliteConversationStore.open({
      repository,
      compaction: new ConversationCompactionScheduler({
        localDay: () => "1998-03-02",
        onError: () => undefined,
      }),
      timezone: () => "UTC",
      now: () => 0,
    });
    const transcript = await conversation.readCurrentConversationPage({ cursor: null, limit: 3 });
    expect(transcript.turns.map((item) => item.turnId)).toEqual(["turn-2", "turn-3"]);
  });
});
