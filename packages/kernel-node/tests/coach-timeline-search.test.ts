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

function phrase(
  terms: string[],
  engine: CoachTimelineSearchEngine = "fts",
): CoachTimelineSearchQuery {
  return { terms, mode: "phrase", engine };
}

describe("coach timeline search", () => {
  let store: Storage;
  let timeline: CoachTimelineRepository;
  let search: CoachTimelineSearchRepository;
  const ids = async (query: CoachTimelineSearchQuery) =>
    (await search.readHits(query, { kind: "earliest" }, 50)).map((hit) => hit.seq);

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
    expect(await ids(phrase(["cafe"]))).toEqual([1, 3]);
    expect(await ids(phrase(["CAFÉ"]))).toEqual([1, 3]);
    expect(await ids(phrase(["naive", "pacing"]))).toEqual([2]);
    expect(await ids(phrase(["NAÏVE"]))).toEqual([2]);
  });

  it("matches word starts in phrase order, the last word as a prefix", async () => {
    await timeline.insertEntries([
      turn("a", 1_000, "Done the long ride, 1 h 40 min.", "Well done"),
      turn("b", 2_000, "The ride was long", "Okay"),
      turn("c", 3_000, "I override the plan", "Noted"),
      turn("d", 4_000, "Question", "A long-ride day on Saturday"),
    ]);
    expect(await ids(phrase(["long", "rid"]))).toEqual([1, 4]);
    expect(await ids(phrase(["ride"]))).toEqual([1, 2, 4]);
    expect(await ids({ terms: ["ride", "long"], mode: "all-terms", engine: "fts" })).toEqual([
      1, 2, 4,
    ]);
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
    expect(await ids(phrase(["tempo"]))).toEqual([1]);
    expect(await ids(phrase(["thursday"]))).toEqual([1]);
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
    expect(await ids(phrase(["sweetspot"]))).toEqual([3]);
    expect(await ids(phrase(["sweetspot"], "like"))).toEqual([3]);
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
    expect(await ids(phrase(["knee"]))).toEqual([2, 3]);
    expect(await search.countHits(phrase(["knee"]))).toBe(2);
    await timeline.transaction(() => timeline.erase(erasure));
    expect(await ids(phrase(["knee"]))).toEqual([2, 3]);
    const everything = await timeline.recordErasure({
      beforeMs: Number.MAX_SAFE_INTEGER,
      scope: "everything",
      erasedAtMs: 11_000,
    });
    await timeline.transaction(() => timeline.erase(everything));
    expect(await ids(phrase(["knee"]))).toEqual([]);
    const indexed = await store.get("SELECT COUNT(*) AS count FROM coach_timeline_fts");
    expect(indexed?.count).toBe(0);
  });

  it("pages hits in display order from either end and counts the hits before one", async () => {
    await timeline.insertEntries([
      turn("a", 1_000, "sore legs", "one"),
      turn("b", 3_000, "sore back", "two"),
      turn("c", 5_000, "fresh", "three"),
      turn("d", 7_000, "sore knee", "four"),
    ]);
    await timeline.insertEntries([turn("migrated", 2_000, "sore arms", "late seq, early time")]);
    const query = phrase(["sore"]);
    const latest = await search.readHits(query, { kind: "latest" }, 2);
    expect(latest.map((hit) => hit.seq)).toEqual([2, 4]);
    expect(await search.countHits(query)).toBe(4);
    expect(await search.countHits(query, latest[0]!)).toBe(2);
    const older = await search.readHits(query, { kind: "before", position: latest[0]! }, 5);
    expect(older.map((hit) => hit.seq)).toEqual([1, 5]);
    const earliest = await search.readHits(query, { kind: "earliest" }, 1);
    expect(earliest.map((hit) => hit.seq)).toEqual([1]);
    const newer = await search.readHits(query, { kind: "after", position: earliest[0]! }, 2);
    expect(newer.map((hit) => hit.seq)).toEqual([5, 2]);
  });

  it("limits hits to a range of local days", async () => {
    await timeline.insertEntries([
      turn("a", 1_000, "threshold test", "one", "1998-01-10"),
      turn("b", 2_000, "threshold again", "two", "1998-02-10"),
      turn("c", 3_000, "threshold third", "three", "1998-03-10"),
    ]);
    const query = { ...phrase(["threshold"]), fromDay: "1998-02-01", toDay: "1998-03-10" };
    expect(await ids(query)).toEqual([2, 3]);
  });

  it("gives the same hits through the LIKE fallback for plain words", async () => {
    await timeline.insertEntries([
      turn("a", 1_000, "Done the long ride today", "Nice"),
      turn("b", 2_000, "Short ride", "Okay"),
      turn("c", 3_000, "rest day", "The LONG RIDE is Saturday"),
    ]);
    for (const query of [
      phrase(["long", "ride"]),
      { terms: ["ride", "long"], mode: "all-terms" as const, engine: "fts" as const },
    ]) {
      expect(await ids({ ...query, engine: "like" })).toEqual(await ids(query));
    }
  });

  it("refuses terms that are not plain letters and digits", async () => {
    await expect(search.countHits(phrase(['ride" OR "x']))).rejects.toThrow(/search_terms/);
    await expect(search.countHits(phrase([]))).rejects.toThrow(/search_terms/);
  });

  it("reports SQLite with FTS5 and contentless delete", async () => {
    const support = await search.readSupport();
    expect(support.fts).toBe(true);
    expect(support.sqliteVersion).toMatch(/^3\.\d+\.\d+$/u);
  });

  it("lists the days of a month that have visible entries and the first day", async () => {
    await timeline.insertEntries([
      turn("a", 1_000, "one", "one", "1998-02-27"),
      turn("b", 2_000, "two", "two", "1998-03-02"),
      turn("c", 3_000, "three", "three", "1998-03-02"),
      { ...turn("boundary", 3_500, "", "", "1998-03-05"), kind: "legacy-boundary" },
      turn("d", 4_000, "four", "four", "1998-03-31"),
    ]);
    expect(await search.readDays("1998-03-01", "1998-04-01")).toEqual(["1998-03-02", "1998-03-31"]);
    expect(await search.readFirstDay()).toBe("1998-02-27");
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
    expect(
      (await search.readHits(phrase(["saddle"]), { kind: "latest" }, 5)).map((hit) => hit.seq),
    ).toEqual([1]);
    await store.close();
  });
});
