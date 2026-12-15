import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { canonicalJson } from "@enduragent/kernel/archive";
import { readSelectedGenericRows } from "@enduragent/kernel/ingest";
import {
  createIntervalsSourceRepository,
  dumpStore,
  runMigrations,
  type IntervalsSourceRepository,
  type MigratorStore,
  type SqlStore,
} from "@enduragent/kernel/store";
import { MIGRATIONS } from "@enduragent/kernel/store/migrations";
import { openSqliteStorage } from "../src/sqlite/index.js";

const hashKey = async (fields: readonly (string | number)[]) =>
  createHash("sha256").update(fields.join("\u001f")).digest("hex");
const PLATFORM_API = 300;
const STREAMS_ID = "streams:synthetic-42";
const JULY_START = Date.parse("1998-07-17T10:00:00Z") / 1_000;
const JULY_EDITED = Date.parse("1998-07-17T11:30:00Z") / 1_000;
const JUNE_START = Date.parse("1998-06-30T23:30:00Z") / 1_000;

interface Stored {
  readonly watts: readonly number[];
  readonly epochSeconds: number;
}

function landing(watts: readonly number[]) {
  return { time: [0, 1], watts };
}

function address(watts: readonly number[]): string {
  return createHash("sha256")
    .update(canonicalJson(landing(watts)))
    .digest("hex");
}

function relPath(value: Stored): string {
  const month = String(new Date(value.epochSeconds * 1_000).getUTCMonth() + 1).padStart(2, "0");
  return `1998/${month}/${address(value.watts)}.json.gz`;
}

describe("streams landed again after the activity start moved upstream", () => {
  let root: string;
  let store: SqlStore & MigratorStore;
  let repository: IntervalsSourceRepository;

  beforeEach(async () => {
    root = mkdtempSync(join(tmpdir(), "streams-epoch-drift-"));
    store = openSqliteStorage(join(root, "store.db"));
    await runMigrations(store, MIGRATIONS);
    repository = createIntervalsSourceRepository(store, hashKey);
  });
  afterEach(async () => {
    await store.close();
    rmSync(root, { recursive: true, force: true });
  });

  async function land(value: Stored): Promise<{ artifactKey: string; landed: boolean }> {
    let result: { artifactKey: string; landed: boolean } | undefined;
    await store.transaction(async () => {
      const artifact = await repository.recordArtifact({
        source: "intervals-icu",
        lane: "streams",
        externalId: STREAMS_ID,
        artifactKind: "snapshot",
        archiveAddress: address(value.watts),
        archiveRelPath: relPath(value),
        archiveEpochSeconds: value.epochSeconds,
      });
      const landed = await repository.recordGenericLanding({
        externalId: STREAMS_ID,
        artifactKey: artifact.artifactKey,
        archiveAddress: address(value.watts),
        endpoint: "streams",
        normalizedPayloadJson: canonicalJson(landing(value.watts)),
      });
      result = { artifactKey: artifact.artifactKey, landed };
    });
    return result!;
  }

  async function insertWithOriginMainSql(
    value: Stored,
  ): Promise<{ sourceRecordId: string; artifactKey: string }> {
    const archiveAddress = address(value.watts);
    const artifactKey = await hashKey([
      "source_artifact",
      "intervals-icu",
      "streams",
      STREAMS_ID,
      archiveAddress,
      relPath(value),
      value.epochSeconds,
    ]);
    await store.run(
      `INSERT INTO source_artifact (
  artifact_key, source, lane, external_id, artifact_kind,
  archive_address, archive_rel_path, archive_epoch_s
) VALUES (?, 'intervals-icu', 'streams', ?, 'snapshot', ?, ?, ?)`,
      [artifactKey, STREAMS_ID, archiveAddress, relPath(value), value.epochSeconds],
    );
    const sourceRecordId = await hashKey(["source_record", "intervals-icu", STREAMS_ID]);
    await store.run(
      `INSERT INTO source_record (
  id, workout_key, session_key, source, external_id,
  raw_sha256, quality_rank, payload_json, artifact_key
) VALUES (?, NULL, NULL, 'intervals-icu', ?, ?, ?, ?, ?)`,
      [
        sourceRecordId,
        STREAMS_ID,
        archiveAddress,
        PLATFORM_API,
        canonicalJson({ endpoint: "streams", landing: landing(value.watts), schema_version: 1 }),
        artifactKey,
      ],
    );
    return { sourceRecordId, artifactKey };
  }

  async function revisionCount(sourceRecordId: string): Promise<number> {
    const row = await store.get(
      "SELECT COUNT(*) AS n FROM source_record_revision WHERE source_record_id = ?",
      [sourceRecordId],
    );
    return Number(row?.n);
  }

  async function pinCurrent(value: Stored) {
    const evidence = await repository.readCurrentCaptureEvidence("streams", STREAMS_ID);
    expect(evidence).toMatchObject({
      archiveAddress: address(value.watts),
      archiveRelPath: relPath(value),
    });
    return evidence;
  }

  function assertPin(value: Stored, pin: Awaited<ReturnType<typeof pinCurrent>>) {
    return repository.assertPinnedCaptureEvidence({
      lane: "streams",
      externalId: STREAMS_ID,
      artifactKey: pin.artifactKey,
      archiveAddress: address(value.watts),
      archiveRelPath: relPath(value),
      currentRevision: { sourceRecordId: pin.sourceRecordId, revisionId: pin.revisionId },
    });
  }

  it.each([
    { name: "within the same month", moved: JULY_EDITED },
    { name: "across a month boundary", moved: Date.parse("1998-08-01T00:30:00Z") / 1_000 },
  ])(
    "selects the identical streams at their new archive instant $name, and keeps the old pin valid",
    async ({ moved }) => {
      const before: Stored = { watts: [200, 210], epochSeconds: JULY_START };
      const after: Stored = { watts: [200, 210], epochSeconds: moved };
      const legacy = await insertWithOriginMainSql(before);
      const oldPin = await pinCurrent(before);
      expect(oldPin.revisionId).toBe(legacy.sourceRecordId);

      const relanded = await land(after);

      expect(relanded.landed).toBe(true);
      expect(relanded.artifactKey).not.toBe(legacy.artifactKey);
      const newPin = await pinCurrent(after);
      expect(newPin.artifactKey).toBe(relanded.artifactKey);
      expect(newPin.revisionId).not.toBe(oldPin.revisionId);
      await assertPin(before, oldPin);
      await assertPin(after, newPin);
      const rows = await readSelectedGenericRows(store, {
        source: "intervals-icu",
        lane: "streams",
      });
      expect(rows.map((row) => JSON.parse(row.payload_json).landing)).toEqual([
        landing([200, 210]),
      ]);

      const settled = await dumpStore(store);
      expect((await land(after)).landed).toBe(false);
      expect(await dumpStore(store)).toBe(settled);
      expect(await revisionCount(legacy.sourceRecordId)).toBe(2);
      expect((await pinCurrent(after)).revisionId).toBe(newPin.revisionId);

      expect((await land(before)).landed).toBe(true);
      expect((await pinCurrent(before)).revisionId).toBe(legacy.sourceRecordId);
      expect((await land(after)).landed).toBe(true);
      expect((await pinCurrent(after)).revisionId).toBe(newPin.revisionId);
      expect(await revisionCount(legacy.sourceRecordId)).toBe(2);
    },
  );

  it("recovers a record whose current revision was appended, and re-selects on a move back", async () => {
    const first: Stored = { watts: [200, 210], epochSeconds: JUNE_START };
    const changed: Stored = { watts: [201, 212], epochSeconds: JUNE_START };
    const changedMoved: Stored = { watts: [201, 212], epochSeconds: JULY_START };
    const legacy = await insertWithOriginMainSql(first);
    expect((await land(changed)).landed).toBe(true);
    const appendedPin = await pinCurrent(changed);

    expect((await land(changedMoved)).landed).toBe(true);
    const movedPin = await pinCurrent(changedMoved);
    expect(movedPin.revisionId).not.toBe(appendedPin.revisionId);
    expect(await revisionCount(legacy.sourceRecordId)).toBe(3);

    expect((await land(changed)).landed).toBe(true);
    expect((await pinCurrent(changed)).revisionId).toBe(appendedPin.revisionId);
    expect((await land(first)).landed).toBe(true);
    expect((await pinCurrent(first)).revisionId).toBe(legacy.sourceRecordId);
    expect((await land(changedMoved)).landed).toBe(true);
    expect((await pinCurrent(changedMoved)).revisionId).toBe(movedPin.revisionId);
    expect(await revisionCount(legacy.sourceRecordId)).toBe(3);
    await assertPin(changed, appendedPin);
    await assertPin(changedMoved, movedPin);
  });

  it("keeps the revision id of new content independent of its archive instant", async () => {
    const legacy = await insertWithOriginMainSql({ watts: [200, 210], epochSeconds: JULY_START });
    await land({ watts: [201, 212], epochSeconds: JULY_EDITED });
    const expected = await hashKey([
      "source_record_revision",
      legacy.sourceRecordId,
      address([201, 212]),
      PLATFORM_API,
      canonicalJson({ endpoint: "streams", landing: landing([201, 212]), schema_version: 1 }),
    ]);
    expect((await repository.readCurrentCaptureEvidence("streams", STREAMS_ID)).revisionId).toBe(
      expected,
    );
  });
});
