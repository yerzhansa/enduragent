import { createHash } from "node:crypto";
import { rmSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import {
  createCoachTimelineRepository,
  runMigrations,
  type CoachTimelineEntry,
  type CoachTimelineRepository,
} from "@enduragent/kernel/store";
import { MIGRATIONS } from "@enduragent/kernel/store/migrations";
import { openSqliteStorage } from "@enduragent/kernel-node/sqlite";
import { listHomeFiles } from "../../../tools/build-coach-timeline-fixtures.js";
import { canonicalJson } from "../src/coach-timeline/canonical-json.js";
import { importCoachTimeline, removeExpiredLegacyFiles } from "../src/coach-timeline/importer.js";
import { LEGACY_RETENTION_MS, listLegacyDesktopFiles } from "../src/coach-timeline/legacy-files.js";
import { pageTurnOf } from "../src/coach-timeline/records.js";
import { SqliteConversationStore } from "../src/coach-timeline/sqlite-conversation-store.js";
import { ConversationCompactionScheduler } from "@enduragent/engine";
import {
  COACH_TIMELINE_FIXTURE_NAMES,
  copyFixtureHome,
  type CoachTimelineFixtureName,
  type CopiedFixtureHome,
} from "./helpers/coach-timeline-homes.js";

const NOW = Date.parse("1998-06-01T00:00:00.000Z");
const roots: string[] = [];
const stores: ReturnType<typeof openSqliteStorage>[] = [];

afterEach(async () => {
  for (const store of stores.splice(0)) await store.close();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function sha256(value: string | Buffer): string {
  return createHash("sha256").update(value).digest("hex");
}

function fileHashes(home: string): Map<string, string> {
  return new Map([...listHomeFiles(home)].map(([path, bytes]) => [path, sha256(bytes)]));
}

async function prepare(name: CoachTimelineFixtureName) {
  const fixture = copyFixtureHome(name);
  roots.push(fixture.root);
  const store = openSqliteStorage(":memory:");
  stores.push(store);
  await runMigrations(store, MIGRATIONS);
  await store.exec("PRAGMA foreign_keys = OFF");
  for (const [ordinal, attachment] of fixture.seed.attachments.entries()) {
    await store.run(
      "INSERT INTO chat_message_attachment (message_id, conversation_id, attachment_id, ordinal, created_at_ms) VALUES (?, 'desktop', ?, ?, ?)",
      [
        attachment.messageId,
        attachment.attachmentId,
        ordinal % 5,
        Date.parse(attachment.createdAt),
      ],
    );
  }
  const repository = createCoachTimelineRepository(store);
  return { fixture, store, repository };
}

function importInput(
  fixture: CopiedFixtureHome,
  store: ReturnType<typeof openSqliteStorage>,
  repository: CoachTimelineRepository,
) {
  return {
    root: fixture.home,
    platform: fixture.seed.platform,
    repository,
    store,
    timezone: fixture.seed.timezone,
    now: () => NOW,
  };
}

async function allEntries(repository: CoachTimelineRepository): Promise<CoachTimelineEntry[]> {
  return repository.readEntriesFrom(1, [
    "turn",
    "turn-interrupted",
    "decision-requested",
    "decision-answered",
    "decision-skipped",
    "decision-abandoned",
    "decision-continuation-completed",
    "legacy-boundary",
  ]);
}

describe("coach timeline importer", () => {
  it.each(COACH_TIMELINE_FIXTURE_NAMES)(
    "%s moves every reader-visible and hidden turn once with equal hashes",
    async (name) => {
      const { fixture, store, repository } = await prepare(name);
      const before = fileHashes(fixture.home);

      expect(await importCoachTimeline(importInput(fixture, store, repository))).toEqual({
        status: "done",
      });

      expect(fileHashes(fixture.home)).toEqual(before);
      const entries = await allEntries(repository);
      const turns = entries.filter(
        (entry) => entry.kind === "turn" || entry.kind === "turn-interrupted",
      );
      const expected = [...fixture.golden.turns, ...fixture.golden.hiddenTurns];
      expect(turns).toHaveLength(expected.length);
      for (const golden of expected) {
        const matching = turns.filter((entry) => entry.id === golden.id);
        expect(matching, golden.id).toHaveLength(1);
        const entry = matching[0]!;
        expect(entry.kind).toBe(golden.kind);
        expect(sha256(canonicalJson(pageTurnOf(JSON.parse(entry.displayJson)))), golden.id).toBe(
          golden.sha256,
        );
        expect(entry.source).toBe("migrated");
      }
      const migrations = await repository.readMigrations();
      expect(migrations).toHaveLength(1);
      expect(migrations[0]).toMatchObject({
        status: "done",
        entriesWritten: entries.length,
        failureCode: null,
      });
      expect(await importCoachTimeline(importInput(fixture, store, repository))).toEqual({
        status: "done",
      });
      expect(await allEntries(repository)).toHaveLength(entries.length);
    },
  );

  it("sets the origin, the flush watermark, the carried episode and the model scope", async () => {
    const { fixture, store, repository } = await prepare("three-conversations");
    await importCoachTimeline(importInput(fixture, store, repository));

    expect(await repository.readContextState()).toEqual({
      originSeq: 14,
      flushedThroughSeq: 8,
      updatedAtMs: NOW,
    });
    const [episode] = await repository.readNewestEpisodes(1);
    expect(episode).toMatchObject({ firstSeq: 14, lastSeq: 15, kind: "carried", model: null });
    expect(episode?.text).toMatch(/^The athlete slept badly/u);
    const entries = await allEntries(repository);
    expect(entries.map((entry) => entry.seq)).toEqual(
      Array.from({ length: 22 }, (_, index) => index + 1),
    );
    for (const entry of entries) {
      const inScope = entry.seq >= 14 && entry.kind !== "decision-answered";
      expect(entry.modelJson !== null, `${entry.seq} ${entry.id}`).toBe(inScope);
    }
    expect(
      entries.filter((entry) => entry.kind === "legacy-boundary").map((entry) => entry.id),
    ).toEqual([expect.stringMatching(/^ce16a2d6/u), expect.stringMatching(/^d620ac87/u)]);
    expect(await repository.countVisibleEntries()).toBe(20);
    expect((await repository.readMigrations())[0]).toMatchObject({
      turnsInSource: 11,
      entriesWritten: 22,
    });
  });

  it("gives the coach only the current segment after the carried summary", async () => {
    const { fixture, store, repository } = await prepare("three-conversations");
    await importCoachTimeline(importInput(fixture, store, repository));
    const conversation = await SqliteConversationStore.open({
      repository,
      compaction: new ConversationCompactionScheduler({
        localDay: () => "1998-06-01",
        onError: () => undefined,
      }),
      timezone: () => fixture.seed.timezone,
      now: () => NOW,
    });

    const { messages } = await conversation.load();

    const text = JSON.stringify(messages);
    expect(messages[0]).toMatchObject({ role: "system" });
    expect(String(messages[0]?.content)).toMatch(
      /^\[Earlier in this conversation\]\n\n\[[^\]]+\]\nThe athlete/u,
    );
    expect(messages.map((message) => message.role)).toEqual([
      "system",
      "user",
      "assistant",
      "user",
      "assistant",
      "user",
      "assistant",
      "user",
      "assistant",
      "tool",
      "assistant",
      "user",
      "assistant",
    ]);
    expect(text).toContain("Feeling fresher today.");
    expect(text).toContain("The upload failed halfway");
    expect(text).not.toContain("Morning, slept badly.");
    expect(text).not.toContain("Back from the training ca");
    expect(text).not.toContain("Here are my notes");
    expect(conversation.hasSession()).toBe(true);
    expect(conversation.terminalTurnIdSet().has("turn-c08")).toBe(true);
  });

  it("rolls back a mismatched import, records the failure without content and retries", async () => {
    const { fixture, store, repository } = await prepare("three-conversations");
    const before = fileHashes(fixture.home);

    const failed = await importCoachTimeline({
      ...importInput(fixture, store, repository),
      tamper: (drafts) =>
        drafts.map((draft) =>
          draft.id === "turn-c03"
            ? { ...draft, displayJson: draft.displayJson.replace("fresher", "tired") }
            : draft,
        ),
    });

    expect(failed).toEqual({ status: "failed", failureCode: "turn_hash_mismatch" });
    expect(await allEntries(repository)).toEqual([]);
    expect(await repository.readContextState()).toBeUndefined();
    expect(await repository.readNewestEpisodes(1)).toEqual([]);
    const [row] = await repository.readMigrations();
    expect(row).toMatchObject({ status: "failed", entriesWritten: 0, turnsInSource: 11 });
    expect(JSON.stringify(row)).not.toContain("fresher");
    expect(fileHashes(fixture.home)).toEqual(before);

    expect(await importCoachTimeline(importInput(fixture, store, repository))).toEqual({
      status: "done",
    });
    expect((await allEntries(repository)).length).toBe(22);
  });

  it("refuses an import that would orphan an attachment or drop a planning boundary", async () => {
    const { fixture, store, repository } = await prepare("never-reset");
    await store.run(
      "INSERT INTO chat_message_attachment (message_id, conversation_id, attachment_id, ordinal, created_at_ms) VALUES ('turn-n02', 'desktop', 'att-extra', 0, 1)",
    );

    const failed = await importCoachTimeline({
      ...importInput(fixture, store, repository),
      tamper: (drafts) => drafts.filter((draft) => draft.id !== "turn-n02"),
    });

    expect(failed).toEqual({ status: "failed", failureCode: "attachment_orphaned" });
    expect(await allEntries(repository)).toEqual([]);
  });

  it("refuses an import that leaves a planning request boundary unresolved", async () => {
    const { fixture, store, repository } = await prepare("three-conversations");
    const boundary = "d620ac87e735ddc2abd4dfaca666cb1e2ed0aa03ef6f307a7690a9b84c123bac";
    await store.run(
      "INSERT INTO plan_source_request (id, conversation_id, source_chat_id, source_boundary_ref, source_message_id, request_json, created_at_ms, updated_at_ms, device_id, hlc_physical_ms, hlc_counter) VALUES ('01ARZ3NDEKTSV4RRFFQ69G5FAV', 'plan-1', 'desktop', ?, 'turn-b01', '{}', 1, 1, 'device-1', 1, 0)",
      [boundary],
    );

    expect(await importCoachTimeline(importInput(fixture, store, repository))).toEqual({
      status: "done",
    });
    const fresh = await prepare("three-conversations");
    await fresh.store.run(
      "INSERT INTO plan_source_request (id, conversation_id, source_chat_id, source_boundary_ref, source_message_id, request_json, created_at_ms, updated_at_ms, device_id, hlc_physical_ms, hlc_counter) VALUES ('01ARZ3NDEKTSV4RRFFQ69G5FAV', 'plan-1', 'desktop', ?, 'turn-b01', '{}', 1, 1, 'device-1', 1, 0)",
      [boundary],
    );
    const failed = await importCoachTimeline({
      ...importInput(fresh.fixture, fresh.store, fresh.repository),
      tamper: (drafts) => drafts.filter((draft) => draft.id !== boundary),
    });
    expect(failed).toEqual({ status: "failed", failureCode: "boundary_unresolved" });
  });

  it("writes live-only model scope when live entries exist before the move", async () => {
    const { fixture, store, repository } = await prepare("never-reset");
    const conversation = await SqliteConversationStore.open({
      repository,
      compaction: new ConversationCompactionScheduler({
        localDay: () => "1998-06-01",
        onError: () => undefined,
      }),
      timezone: () => fixture.seed.timezone,
      now: () => NOW,
    });
    conversation.appendTurn("Live question", "Live answer", lineage(), "turn-live");
    await conversation.appendTurnRecord("turn-completed", {
      chatId: "desktop",
      turnId: "turn-live",
      completedAt: "1998-06-01T00:00:00.000Z",
      athleteText: "Live question",
      coachText: "Live answer",
    });

    expect(await importCoachTimeline(importInput(fixture, store, repository))).toEqual({
      status: "done",
    });

    expect(await repository.readContextState()).toMatchObject({ originSeq: 1 });
    const migrated = (await allEntries(repository)).filter((entry) => entry.source === "migrated");
    expect(migrated.map((entry) => entry.modelJson)).toEqual([null, null]);
    const { messages } = await conversation.load();
    expect(JSON.stringify(messages)).not.toContain("Hello coach.");
  });

  it("writes an empty row when there is no transcript", async () => {
    const { fixture, store, repository } = await prepare("never-reset");
    rmSync(`${fixture.home}/transcripts`, { recursive: true, force: true });

    expect(await importCoachTimeline(importInput(fixture, store, repository))).toEqual({
      status: "empty",
    });
    expect(await repository.readMigrations()).toMatchObject([{ status: "empty" }]);
  });

  it("deletes the legacy desktop files 30 days after a verified move and not before", async () => {
    const { fixture, store, repository } = await prepare("three-conversations");
    await importCoachTimeline(importInput(fixture, store, repository));
    const files = listLegacyDesktopFiles(fixture.home, fixture.seed.platform).all;
    const expire = (now: number) =>
      removeExpiredLegacyFiles({
        root: fixture.home,
        platform: fixture.seed.platform,
        repository,
        now: () => now,
      });

    expect(await expire(NOW + LEGACY_RETENTION_MS - 1)).toBe(0);
    expect(listLegacyDesktopFiles(fixture.home, fixture.seed.platform).all).toEqual(files);
    expect(await expire(NOW + LEGACY_RETENTION_MS)).toBe(files.length);
    expect(files.length).toBe(6);
    expect(listLegacyDesktopFiles(fixture.home, fixture.seed.platform).all).toEqual([]);
  });
});

function lineage() {
  return {
    templateHash: "template",
    assembledHash: "assembled",
    provider: "stub",
    model: "stub-model",
    lineageVersion: "1",
  };
}
