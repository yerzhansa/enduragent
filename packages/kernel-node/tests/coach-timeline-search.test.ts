import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  createCoachTimelineRepository,
  createCoachTimelineSearchRepository,
  runMigrations,
  type CoachTimelineEntryDraft,
  type CoachTimelineRepository,
  type CoachTimelineSearchEngine,
  type CoachTimelineSearchQuery,
  type CoachTimelineSearchRepository,
} from "@enduragent/kernel/store";
import { MIGRATIONS } from "@enduragent/kernel/store/migrations";
import { openSqliteStorage } from "../src/sqlite/index.js";

type Storage = ReturnType<typeof openSqliteStorage>;

function turn(
  id: string,
  occurredAtMs: number,
  athleteText: string,
  coachText: string,
  localDay = "1998-03-02",
): CoachTimelineEntryDraft {
  return {
    id,
    kind: "turn",
    occurredAtMs,
    localDay,
    displayJson: JSON.stringify({ kind: "turn-completed", turnId: id, athleteText, coachText }),
    modelJson: null,
    modelTokens: 0,
    source: "live",
  };
}

function words(
  terms: string[],
  engine: CoachTimelineSearchEngine = "fts",
): CoachTimelineSearchQuery {
  return { terms, engine };
}

describe("coach timeline search", () => {
  let store: Storage;
  let timeline: CoachTimelineRepository;
  let search: CoachTimelineSearchRepository;
  const ids = async (query: CoachTimelineSearchQuery) =>
    (await search.readHits(query, 50)).map((hit) => hit.seq);

  beforeEach(async () => {
    store = openSqliteStorage(":memory:");
    await runMigrations(store, MIGRATIONS);
    timeline = createCoachTimelineRepository(store);
    search = createCoachTimelineSearchRepository(store);
  });

  afterEach(async () => {
    await store.close();
  });

  it("folds case and diacritics on both the text and the query", async () => {
    await timeline.insertEntries([
      turn("a", 1_000, "Coffee at the Café before the ride", "Enjoy it"),
      turn("b", 2_000, "Naïve pacing again", "Start easier"),
      turn("c", 3_000, "Plain cafeteria lunch", "Fine"),
    ]);
    expect(await ids(words(["cafe"]))).toEqual([1, 3]);
    expect(await ids(words(["CAFÉ"]))).toEqual([1, 3]);
    expect(await ids(words(["naive", "pacing"]))).toEqual([2]);
    expect(await ids(words(["NAÏVE"]))).toEqual([2]);
  });

  it("matches entries that have a word starting with every term", async () => {
    await timeline.insertEntries([
      turn("a", 1_000, "Done the long ride, 1 h 40 min.", "Well done"),
      turn("b", 2_000, "The ride was long", "Okay"),
      turn("c", 3_000, "I override the plan", "Noted"),
      turn("d", 4_000, "Question", "A long-ride day on Saturday"),
    ]);
    expect(await ids(words(["long", "rid"]))).toEqual([1, 2, 4]);
    expect(await ids(words(["ride"]))).toEqual([1, 2, 4]);
    expect(await ids(words(["override", "plan"]))).toEqual([3]);
  });

  it("indexes the text the athlete sees on decisions and nothing from boundaries", async () => {
    await timeline.insertEntries([
      {
        ...turn("decision:d1:answered", 1_000, "", ""),
        kind: "decision-answered",
        displayJson: JSON.stringify({
          kind: "decision-answered",
          decisionId: "d1",
          answer: { kind: "custom", text: "Swap it for a tempo session" },
          consequence: "Thursday becomes tempo",
        }),
      },
      {
        ...turn("reset-1", 2_000, "", ""),
        kind: "legacy-boundary",
        displayJson: JSON.stringify({ kind: "conversation-boundary", resetId: "tempo" }),
      },
    ]);
    expect(await ids(words(["tempo"]))).toEqual([1]);
    expect(await ids(words(["thursday"]))).toEqual([1]);
  });

  it("keeps cards and card receipts out of search in both engines", async () => {
    await timeline.insertEntries([
      {
        ...turn("card:morning-check:1998-03-02", 1_000, "", ""),
        kind: "card",
        displayJson: JSON.stringify({
          kind: "card",
          cardId: "card:morning-check:1998-03-02",
          card: { cardType: "morning-check", body: "Sweetspot intervals today" },
        }),
      },
      {
        ...turn("card:morning-check:1998-03-02:resolved", 2_000, "", ""),
        kind: "card-resolved",
        displayJson: JSON.stringify({
          kind: "card-resolved",
          cardId: "card:morning-check:1998-03-02",
          resolution: { kind: "morning-check", text: "Sweetspot ridden as planned" },
        }),
      },
      turn("a", 3_000, "How did the sweetspot go", "Steady"),
    ]);
    expect(await ids(words(["sweetspot"]))).toEqual([3]);
    expect(await ids(words(["sweetspot"], "like"))).toEqual([3]);
  });

  it("never returns an entry that Delete history erased or has started to erase", async () => {
    await timeline.insertEntries([
      turn("old", 1_000, "Knee hurts after the climb", "Rest"),
      turn("middle", 5_000, "Knee is better", "Good"),
      turn("new", 9_000, "Knee fine today", "Great"),
    ]);
    const erasure = await timeline.recordErasure({
      beforeMs: 2_000,
      scope: "older-than-90-days",
      erasedAtMs: 10_000,
    });
    expect(await ids(words(["knee"]))).toEqual([2, 3]);
    await timeline.transaction(() => timeline.erase(erasure));
    expect(await ids(words(["knee"]))).toEqual([2, 3]);
    const everything = await timeline.recordErasure({
      beforeMs: Number.MAX_SAFE_INTEGER,
      scope: "everything",
      erasedAtMs: 11_000,
    });
    await timeline.transaction(() => timeline.erase(everything));
    expect(await ids(words(["knee"]))).toEqual([]);
    const indexed = await store.get("SELECT COUNT(*) AS count FROM coach_timeline_fts");
    expect(indexed?.count).toBe(0);
  });

  it("returns the newest hits by time in display order", async () => {
    await timeline.insertEntries([
      turn("a", 1_000, "sore legs", "one"),
      turn("b", 3_000, "sore back", "two"),
      turn("c", 5_000, "fresh", "three"),
      turn("d", 7_000, "sore knee", "four"),
    ]);
    await timeline.insertEntries([turn("migrated", 2_000, "sore arms", "late seq, early time")]);
    expect(await ids(words(["sore"]))).toEqual([1, 5, 2, 4]);
    const latest = await search.readHits(words(["sore"]), 2);
    expect(latest.map((hit) => hit.seq)).toEqual([2, 4]);
  });

  it("limits hits to a range of local days", async () => {
    await timeline.insertEntries([
      turn("a", 1_000, "threshold test", "one", "1998-01-10"),
      turn("b", 2_000, "threshold again", "two", "1998-02-10"),
      turn("c", 3_000, "threshold third", "three", "1998-03-10"),
    ]);
    const query = { ...words(["threshold"]), fromDay: "1998-02-01", toDay: "1998-03-10" };
    expect(await ids(query)).toEqual([2, 3]);
  });

  it("gives the same hits through the LIKE fallback for plain words", async () => {
    await timeline.insertEntries([
      turn("a", 1_000, "Done the long ride today", "Nice"),
      turn("b", 2_000, "Short ride", "Okay"),
      turn("c", 3_000, "rest day", "The LONG RIDE is Saturday"),
    ]);
    for (const query of [words(["long", "ride"]), words(["ride"])]) {
      expect(await ids({ ...query, engine: "like" })).toEqual(await ids(query));
    }
  });

  it("refuses terms that are not plain letters and digits", async () => {
    await expect(search.readHits(words(['ride" OR "x']), 1)).rejects.toThrow(/search_terms/);
    await expect(search.readHits(words([]), 1)).rejects.toThrow(/search_terms/);
  });

  it("reports SQLite with FTS5 and contentless delete", async () => {
    const support = await search.readSupport();
    expect(support.fts).toBe(true);
    expect(support.sqliteVersion).toMatch(/^3\.\d+\.\d+$/u);
  });
});

describe("coach timeline search backfill", () => {
  it("indexes entries written before migration 048", async () => {
    const store = openSqliteStorage(":memory:");
    await runMigrations(
      store,
      MIGRATIONS.filter((migration) => migration.version <= 47),
    );
    await createCoachTimelineRepository(store).insertEntries([
      turn("before-fts", 1_000, "Saddle height feels low", "Raise it 3 mm"),
    ]);
    await runMigrations(store, MIGRATIONS);
    const search = createCoachTimelineSearchRepository(store);
    expect((await search.readHits(words(["saddle"]), 5)).map((hit) => hit.seq)).toEqual([1]);
    await store.close();
  });
});
