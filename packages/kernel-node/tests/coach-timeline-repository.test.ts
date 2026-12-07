import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  createCoachTimelineRepository,
  runMigrations,
  type CoachTimelineEntryDraft,
  type CoachTimelineRepository,
} from "@enduragent/kernel/store";
import { MIGRATIONS } from "@enduragent/kernel/store/migrations";
import { openSqliteStorage } from "../src/sqlite/index.js";

type Storage = ReturnType<typeof openSqliteStorage>;

function draft(id: string, occurredAtMs: number, overrides: Partial<CoachTimelineEntryDraft> = {}) {
  return {
    id,
    kind: "turn",
    occurredAtMs,
    localDay: "1998-03-02",
    displayJson: JSON.stringify({ turnId: id }),
    modelJson: JSON.stringify([{ role: "user", content: id }]),
    modelTokens: 3,
    source: "live",
    ...overrides,
  } satisfies CoachTimelineEntryDraft;
}

describe("coach timeline repository", () => {
  let store: Storage;
  let repository: CoachTimelineRepository;

  beforeEach(async () => {
    store = openSqliteStorage(":memory:");
    await runMigrations(store, MIGRATIONS);
    repository = createCoachTimelineRepository(store);
  });

  afterEach(async () => {
    await store.close();
  });

  it("inserts entries in batches and returns their seqs in order", async () => {
    const drafts = Array.from({ length: 130 }, (_, index) => draft(`turn-${index}`, 1_000 + index));
    const seqs = await repository.transaction(() => repository.insertEntries(drafts));
    expect(seqs).toEqual(Array.from({ length: 130 }, (_, index) => index + 1));
    expect((await repository.readEntry("turn-129"))?.seq).toBe(130);
    expect(
      (await repository.readEntriesById(["turn-3", "turn-1"])).map((entry) => entry.id),
    ).toEqual(["turn-1", "turn-3"]);
  });

  it("pages visible entries in display order and hides legacy boundaries", async () => {
    await repository.insertEntries([
      draft("late-seq-early-time", 500, { source: "migrated", modelJson: null, modelTokens: 0 }),
      draft("boundary", 600, { kind: "legacy-boundary", modelJson: null, modelTokens: 0 }),
      draft("a", 700),
      draft("b", 700),
      draft("c", 900, { localDay: "1998-03-03" }),
    ]);
    await repository.insertEntries([
      draft("migrated-late", 650, { source: "migrated", modelJson: null, modelTokens: 0 }),
    ]);
    expect(await repository.countVisibleEntries()).toBe(5);
    const latest = await repository.readVisibleBefore(null, 3);
    expect(latest.map((entry) => entry.id)).toEqual(["a", "b", "c"]);
    const older = await repository.readVisibleBefore(latest[0]!, 10);
    expect(older.map((entry) => entry.id)).toEqual(["late-seq-early-time", "migrated-late"]);
    const newer = await repository.readVisibleAfter(older[1]!, 2);
    expect(newer.map((entry) => entry.id)).toEqual(["a", "b"]);
    const day = await repository.readFirstVisibleOnOrAfterDay("1998-03-03");
    expect(day?.seq).toBe(5);
    expect((await repository.readVisibleAfter(day!, 5, true)).map((entry) => entry.id)).toEqual([
      "c",
    ]);
    expect(await repository.readFirstVisibleOnOrAfterDay("1998-03-04")).toBeUndefined();
  });

  it("counts the messages the athlete sees and the first day they were sent", async () => {
    expect(await repository.readHistorySummary()).toEqual({ messages: 0, firstLocalDay: null });
    const turn = (athleteText: string, coachText: string, extra: object = {}) =>
      JSON.stringify({ kind: "turn-completed", athleteText, coachText, ...extra });
    await repository.insertEntries([
      draft("both", 700, { localDay: "1998-03-03", displayJson: turn("Hi", "Hello") }),
      draft("coach-only", 800, { displayJson: turn("", "Morning check") }),
      draft("attachment-only", 900, {
        kind: "turn-interrupted",
        displayJson: turn(" ", "", { attachments: [{ attachmentId: "a" }] }),
      }),
      draft("asked", 950, {
        kind: "decision-requested",
        displayJson: JSON.stringify({ athleteText: "Which?" }),
      }),
      draft("answered", 960, {
        kind: "decision-answered",
        displayJson: JSON.stringify({ decisionId: "d" }),
      }),
      draft("continued", 970, {
        kind: "decision-continuation-completed",
        displayJson: JSON.stringify({ coachText: "Done" }),
      }),
      draft("boundary", 100, {
        kind: "legacy-boundary",
        localDay: "1998-01-01",
        displayJson: turn("x", "y"),
      }),
      draft("earliest", 500, { localDay: "1998-03-01", displayJson: turn("", " ") }),
    ]);
    expect(await repository.readHistorySummary()).toEqual({
      messages: 6,
      firstLocalDay: "1998-03-01",
    });
  });

  it("reads the model scope, terminal turn ids and newest decision", async () => {
    await repository.insertEntries([
      draft("old", 100, { modelJson: null, modelTokens: 0 }),
      draft("decision-1:requested", 200, {
        kind: "decision-requested",
        displayJson: JSON.stringify({ decisionId: "decision-1", turnId: "turn-asking" }),
      }),
      draft("new", 300),
      draft("decision-0:requested", 50, {
        kind: "decision-requested",
        displayJson: JSON.stringify({ decisionId: "decision-0", turnId: "turn-moved-later" }),
        modelJson: null,
        modelTokens: 0,
        source: "migrated",
      }),
    ]);
    expect((await repository.readModelEntries(0)).map((entry) => entry.id)).toEqual([
      "decision-1:requested",
      "new",
    ]);
    expect((await repository.readModelEntries(2)).map((entry) => entry.id)).toEqual(["new"]);
    expect((await repository.readTerminalTurnIds()).sort()).toEqual([
      "new",
      "old",
      "turn-asking",
      "turn-moved-later",
    ]);
    expect((await repository.readNewestModelEntryOfKind("decision-requested", 1))?.id).toBe(
      "decision-1:requested",
    );
    expect(await repository.readNewestModelEntryOfKind("decision-requested", 3)).toBeUndefined();
  });

  it("reads the newest entry of a kind whose id starts with a prefix", async () => {
    const card = (id: string, kind: "card" | "card-resolved" = "card") =>
      draft(id, 1_000, { kind, displayJson: "{}", modelJson: null, modelTokens: 0 });
    await repository.insertEntries([
      card("card:sync-problem:100"),
      card("card:sync-problem:100:resolved", "card-resolved"),
      card("card:sync-problem:200"),
      card("card:sync-problemx:300"),
      card("card:sync-problem;400"),
    ]);
    expect((await repository.readNewestWithIdPrefix("card", "card:sync-problem:"))?.id).toBe(
      "card:sync-problem:200",
    );
    expect(
      (await repository.readNewestWithIdPrefix("card-resolved", "card:sync-problem:"))?.id,
    ).toBe("card:sync-problem:100:resolved");
    expect(await repository.readNewestWithIdPrefix("card", "card:week-review:")).toBeUndefined();
    await expect(repository.readNewestWithIdPrefix("card", "")).rejects.toThrow("id_prefix");
  });

  it("refuses an entry whose model tokens have no model content", async () => {
    await expect(
      repository.insertEntries([draft("bad", 1, { modelJson: null, modelTokens: 4 })]),
    ).rejects.toThrow(/entry_model_tokens/);
  });

  it("erases a range, drops overlapping episodes and moves the context state", async () => {
    await repository.insertEntries([
      draft("e1", 100),
      draft("e2", 200),
      draft("e3", 300),
      draft("e4", 400),
    ]);
    await repository.writeContextState({ originSeq: 1, flushedThroughSeq: 0, updatedAtMs: 1 });
    await repository.insertEpisode({
      firstSeq: 1,
      lastSeq: 3,
      firstDay: "1998-03-02",
      lastDay: "1998-03-02",
      kind: "carried",
      text: "Earlier talk.",
      textTokens: 4,
      tokensBefore: 30,
      model: null,
      promptVersion: 1,
      createdAtMs: 1,
    });
    const erasure = await repository.recordErasure({
      beforeMs: 250,
      scope: "older-than-90-days",
      erasedAtMs: 9,
    });
    expect(erasure).toEqual({
      id: 1,
      beforeMs: 250,
      throughSeq: 4,
      scope: "older-than-90-days",
      erasedAtMs: 9,
    });
    expect(await repository.readPendingErasure()).toEqual(erasure);
    expect((await repository.readErasedEntries(erasure)).map((entry) => entry.id)).toEqual([
      "e1",
      "e2",
    ]);
    const result = await repository.transaction(() => repository.erase(erasure));
    expect(result).toEqual({
      deletedEntries: 2,
      deletedEpisodes: 1,
      state: { originSeq: 3, flushedThroughSeq: 2, updatedAtMs: 9 },
    });
    expect(await repository.readNewestEpisode()).toBeUndefined();
    expect((await repository.readModelEntries(0)).map((entry) => entry.id)).toEqual(["e3", "e4"]);
    expect(await repository.readPendingErasure()).toBeUndefined();
  });

  it("never erases an entry written after the erasure row", async () => {
    await repository.insertEntries([draft("e1", 100)]);
    const erasure = await repository.recordErasure({
      beforeMs: 10_000,
      scope: "everything",
      erasedAtMs: 9,
    });
    await repository.insertEntries([draft("late", 50)]);
    const result = await repository.transaction(() => repository.erase(erasure));
    expect(result.deletedEntries).toBe(1);
    expect((await repository.readModelEntries(0)).map((entry) => entry.id)).toEqual(["late"]);
    expect(await repository.readPendingErasure()).toBeUndefined();
  });

  it("moves the origin past every assigned seq when everything is erased", async () => {
    await repository.insertEntries([draft("e1", 100), draft("e2", 200)]);
    await repository.writeContextState({ originSeq: 1, flushedThroughSeq: 0, updatedAtMs: 1 });
    const erasure = await repository.recordErasure({
      beforeMs: 1_000,
      scope: "everything",
      erasedAtMs: 9,
    });
    const result = await repository.transaction(() => repository.erase(erasure));
    expect(result.state).toEqual({ originSeq: 3, flushedThroughSeq: 2, updatedAtMs: 9 });
    expect(await repository.countVisibleEntries()).toBe(0);
    const [seq] = await repository.insertEntries([draft("e3", 2_000)]);
    expect(seq).toBe(3);
  });

  function episode(firstSeq: number, lastSeq: number) {
    return {
      firstSeq,
      lastSeq,
      firstDay: "1998-03-02",
      lastDay: "1998-03-02",
      kind: "summary" as const,
      text: `Episode ${firstSeq}-${lastSeq}.`,
      textTokens: 5,
      tokensBefore: 40,
      model: "stub-model",
      promptVersion: 1,
      createdAtMs: 7,
    };
  }

  it("restarts the episode chain at the new origin when an erase cuts through an episode", async () => {
    await repository.insertEntries(
      Array.from({ length: 9 }, (_, index) => draft(`e${index + 1}`, 100 * (index + 1))),
    );
    await repository.writeContextState({ originSeq: 1, flushedThroughSeq: 8, updatedAtMs: 1 });
    expect(await repository.commitEpisode(episode(1, 3), 3)).toBe("committed");
    expect(await repository.commitEpisode(episode(4, 6), 3)).toBe("committed");
    expect(await repository.commitEpisode(episode(7, 8), 2)).toBe("committed");
    const erasure = await repository.recordErasure({
      beforeMs: 450,
      scope: "older-than-90-days",
      erasedAtMs: 9,
    });

    const result = await repository.transaction(() => repository.erase(erasure));

    expect(result).toMatchObject({ deletedEntries: 4, deletedEpisodes: 3 });
    expect(result.state?.originSeq).toBe(5);
    expect(await repository.readNewestEpisodes(5)).toEqual([]);
    expect(await repository.commitEpisode(episode(5, 6), 2)).toBe("committed");
  });

  it("keeps the episodes after an erase that ends exactly where one starts", async () => {
    await repository.insertEntries(
      Array.from({ length: 6 }, (_, index) => draft(`e${index + 1}`, 100 * (index + 1))),
    );
    await repository.writeContextState({ originSeq: 1, flushedThroughSeq: 6, updatedAtMs: 1 });
    expect(await repository.commitEpisode(episode(1, 3), 3)).toBe("committed");
    expect(await repository.commitEpisode(episode(4, 5), 2)).toBe("committed");
    const erasure = await repository.recordErasure({
      beforeMs: 350,
      scope: "older-than-90-days",
      erasedAtMs: 9,
    });

    const result = await repository.transaction(() => repository.erase(erasure));

    expect(result).toMatchObject({ deletedEntries: 3, deletedEpisodes: 1 });
    expect((await repository.readNewestEpisodes(5)).map((row) => row.firstSeq)).toEqual([4]);
  });

  it("commits contiguous episodes once and refuses a gap, a repeat or a changed range", async () => {
    await repository.insertEntries([
      draft("e1", 100),
      draft("e2", 200, { modelJson: null, modelTokens: 0 }),
      draft("e3", 300),
      draft("e4", 400),
      draft("e5", 500),
    ]);
    await repository.writeContextState({ originSeq: 1, flushedThroughSeq: 0, updatedAtMs: 1 });
    expect(await repository.commitEpisode(episode(2, 3), 1)).toBe("stale");
    expect(await repository.commitEpisode(episode(1, 3), 3)).toBe("stale");
    expect(await repository.commitEpisode(episode(1, 3), 2)).toBe("committed");
    expect(await repository.commitEpisode(episode(1, 3), 2)).toBe("stale");
    expect(await repository.commitEpisode(episode(5, 5), 1)).toBe("stale");
    expect(await repository.commitEpisode(episode(4, 5), 2)).toBe("committed");
    expect((await repository.readNewestEpisodes(5)).map((row) => row.firstSeq)).toEqual([4, 1]);
    expect((await repository.readNewestEpisodes(1)).map((row) => row.firstSeq)).toEqual([4]);
  });

  it("reads every entry kind in a seq range", async () => {
    await repository.insertEntries([
      draft("e1", 100),
      draft("b", 150, { kind: "legacy-boundary", modelJson: null, modelTokens: 0 }),
      draft("e2", 200, { source: "migrated", modelJson: null, modelTokens: 0 }),
      draft("e3", 300),
    ]);
    expect((await repository.readEntriesInRange(2, 3)).map((entry) => entry.id)).toEqual([
      "b",
      "e2",
    ]);
  });

  it("reads the newest migrated legacy boundary above the first live entry", async () => {
    const migrated = { source: "migrated", modelJson: null, modelTokens: 0 } as const;
    const boundary = { ...migrated, kind: "legacy-boundary" } as const;
    expect(await repository.readLegacyFlushedThroughSeq()).toBe(0);
    await repository.insertEntries([
      draft("first-old", 100, migrated),
      draft("first-reset", 150, boundary),
      draft("first-current", 200, { source: "migrated" }),
    ]);
    expect(await repository.readLegacyFlushedThroughSeq()).toBe(0);
    await repository.insertEntries([draft("first-live", 800)]);
    expect(await repository.readLegacyFlushedThroughSeq()).toBe(0);
    await repository.insertEntries([
      draft("stopped", 900, { kind: "turn-interrupted", modelJson: null, modelTokens: 0 }),
      draft("retry-old", 300, migrated),
      draft("retry-reset", 350, boundary),
      draft("retry-current", 400, migrated),
      draft("retry-later-reset", 450, boundary),
      draft("live-after", 950),
    ]);
    expect(await repository.readLegacyFlushedThroughSeq()).toBe(9);
  });

  it("keeps the watermark below a kept entry a flush still has to read", async () => {
    await repository.insertEntries([
      draft("stopped", 900, { kind: "turn-interrupted", modelJson: null, modelTokens: 0 }),
      draft("old", 300, { source: "migrated", modelJson: null, modelTokens: 0 }),
      draft("reset", 350, {
        kind: "legacy-boundary",
        source: "migrated",
        modelJson: null,
        modelTokens: 0,
      }),
      draft("current", 400, { source: "migrated", modelJson: null, modelTokens: 0 }),
      draft("live", 950),
    ]);
    await repository.writeContextState({ originSeq: 1, flushedThroughSeq: 0, updatedAtMs: 1 });
    const erasure = await repository.recordErasure({
      beforeMs: 100,
      scope: "older-than-1-year",
      erasedAtMs: 9,
    });

    const result = await repository.transaction(() => repository.erase(erasure));

    expect(result).toMatchObject({
      deletedEntries: 0,
      state: { originSeq: 5, flushedThroughSeq: 0 },
    });
  });

  it("only ever moves the flush watermark forward", async () => {
    await repository.writeContextState({ originSeq: 4, flushedThroughSeq: 3, updatedAtMs: 1 });
    await repository.advanceFlushWatermark(9, 20);
    await repository.advanceFlushWatermark(6, 30);
    expect(await repository.readContextState()).toEqual({
      originSeq: 4,
      flushedThroughSeq: 9,
      updatedAtMs: 20,
    });
  });

  it("records migration attempts without content", async () => {
    await repository.recordMigration({
      status: "failed",
      sourceSha256: null,
      sourceBytes: 10,
      turnsInSource: 2,
      entriesWritten: 0,
      failureCode: "turn_hash_mismatch",
      attemptedAtMs: 5,
    });
    expect(await repository.readMigrations()).toEqual([
      {
        status: "failed",
        sourceSha256: null,
        sourceBytes: 10,
        turnsInSource: 2,
        entriesWritten: 0,
        failureCode: "turn_hash_mismatch",
        attemptedAtMs: 5,
      },
    ]);
  });
});
