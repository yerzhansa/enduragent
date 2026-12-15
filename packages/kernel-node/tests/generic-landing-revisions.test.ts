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
const UPDATED = "1998-07-01T08:12:34.567+00:00";
const SETTINGS_ID = `settings:${canonicalJson([7, "synthetic-athlete", ["Ride"], UPDATED])}`;
const STREAMS_ID = "streams:synthetic-42";

type Endpoint = "settings" | "streams";
interface Landing {
  readonly endpoint: Endpoint;
  readonly externalId: string;
  readonly landing: Readonly<Record<string, unknown>>;
  readonly epochSeconds: number;
}

function address(value: unknown): string {
  return createHash("sha256").update(canonicalJson(value)).digest("hex");
}

function relPath(value: unknown): string {
  return `1998/07/${address(value)}.json.gz`;
}

const baseSetting = {
  id: 7,
  athlete_id: "synthetic-athlete",
  types: ["Ride"],
  updated: UPDATED,
  ftp: 250,
  mmp_model: {
    criticalPower: 240,
    ftp: 250,
    pMax: 900,
    wPrime: 18_000,
    inputPointIndexes: [1, 5, 20],
  },
};
const mutatedSetting = {
  ...baseSetting,
  mmp_model: {
    criticalPower: 244,
    ftp: 252,
    pMax: 910,
    wPrime: 17_600,
    inputPointIndexes: [1, 6, 21],
  },
  sft_prompt_tte: false,
};
const settings = (landing: Readonly<Record<string, unknown>>): Landing => ({
  endpoint: "settings",
  externalId: SETTINGS_ID,
  landing,
  epochSeconds: 0,
});
const streams = (watts: readonly number[]): Landing => ({
  endpoint: "streams",
  externalId: STREAMS_ID,
  landing: { time: [0, 1], watts },
  epochSeconds: 899_200_000,
});

describe("generic landing revisions", () => {
  let root: string;
  let store: SqlStore & MigratorStore;
  let repository: IntervalsSourceRepository;

  beforeEach(async () => {
    root = mkdtempSync(join(tmpdir(), "generic-landing-revisions-"));
    store = openSqliteStorage(join(root, "store.db"));
    await runMigrations(store, MIGRATIONS);
    repository = createIntervalsSourceRepository(store, hashKey);
  });
  afterEach(async () => {
    await store.close();
    rmSync(root, { recursive: true, force: true });
  });

  async function land(
    value: Landing,
  ): Promise<{ readonly artifactKey: string; readonly landed: boolean }> {
    const archiveAddress = address(value.landing);
    const artifact = await repository.recordArtifact({
      source: "intervals-icu",
      lane: value.endpoint,
      externalId: value.externalId,
      artifactKind: "snapshot",
      archiveAddress,
      archiveRelPath: relPath(value.landing),
      archiveEpochSeconds: value.epochSeconds,
    });
    const landed = await repository.recordGenericLanding({
      externalId: value.externalId,
      artifactKey: artifact.artifactKey,
      archiveAddress,
      endpoint: value.endpoint,
      normalizedPayloadJson: canonicalJson(value.landing),
    });
    return { artifactKey: artifact.artifactKey, landed };
  }

  async function insertWithOriginMainSql(
    value: Landing,
  ): Promise<{ readonly sourceRecordId: string; readonly artifactKey: string }> {
    const archiveAddress = address(value.landing);
    const artifactKey = await hashKey([
      "source_artifact",
      "intervals-icu",
      value.endpoint,
      value.externalId,
      archiveAddress,
      relPath(value.landing),
      value.epochSeconds,
    ]);
    await store.run(
      `INSERT INTO source_artifact (
  artifact_key, source, lane, external_id, artifact_kind,
  archive_address, archive_rel_path, archive_epoch_s
) VALUES (?, 'intervals-icu', ?, ?, 'snapshot', ?, ?, ?)`,
      [
        artifactKey,
        value.endpoint,
        value.externalId,
        archiveAddress,
        relPath(value.landing),
        value.epochSeconds,
      ],
    );
    const sourceRecordId = await hashKey(["source_record", "intervals-icu", value.externalId]);
    await store.run(
      `INSERT INTO source_record (
  id, workout_key, session_key, source, external_id,
  raw_sha256, quality_rank, payload_json, artifact_key
) VALUES (?, NULL, NULL, 'intervals-icu', ?, ?, ?, ?, ?)`,
      [
        sourceRecordId,
        value.externalId,
        archiveAddress,
        PLATFORM_API,
        canonicalJson({ endpoint: value.endpoint, landing: value.landing, schema_version: 1 }),
        artifactKey,
      ],
    );
    return { sourceRecordId, artifactKey };
  }

  async function revisions(sourceRecordId: string): Promise<readonly string[]> {
    return (
      await store.all(
        "SELECT revision_id FROM source_record_revision WHERE source_record_id = ? ORDER BY revision_id",
        [sourceRecordId],
      )
    ).map((row) => String(row.revision_id));
  }

  async function current(
    endpoint: Endpoint,
  ): Promise<{ readonly revisionId: string; readonly landing: unknown }> {
    const rows = await readSelectedGenericRows(store, { source: "intervals-icu", lane: endpoint });
    expect(rows).toHaveLength(1);
    return { revisionId: rows[0]!.revision_id, landing: JSON.parse(rows[0]!.payload_json).landing };
  }

  function pin(
    endpoint: Endpoint,
    value: Landing,
    artifactKey: string,
    sourceRecordId: string,
    revisionId: string,
  ) {
    return repository.assertPinnedCaptureEvidence({
      lane: endpoint,
      externalId: value.externalId,
      artifactKey,
      archiveAddress: address(value.landing),
      archiveRelPath: relPath(value.landing),
      currentRevision: { sourceRecordId, revisionId },
    });
  }

  it("keeps an origin/main settings row readable before it re-syncs, and its selector cannot be removed", async () => {
    const legacy = await insertWithOriginMainSql(settings(baseSetting));

    expect(await revisions(legacy.sourceRecordId)).toEqual([legacy.sourceRecordId]);
    expect(
      await store.get("SELECT revision_id FROM source_record_current WHERE source_record_id = ?", [
        legacy.sourceRecordId,
      ]),
    ).toEqual({ revision_id: legacy.sourceRecordId });
    await expect(
      store.run("DELETE FROM source_record_current WHERE source_record_id = ?", [
        legacy.sourceRecordId,
      ]),
    ).rejects.toThrow(/cannot be deleted/);
    await expect(
      store.run("DELETE FROM source_record_revision WHERE source_record_id = ?", [
        legacy.sourceRecordId,
      ]),
    ).rejects.toThrow(/append-only/);

    expect(await current("settings")).toEqual({
      revisionId: legacy.sourceRecordId,
      landing: baseSetting,
    });
    expect(await repository.readCurrentCaptureEvidence("settings", SETTINGS_ID)).toMatchObject({
      artifactKey: legacy.artifactKey,
      sourceRecordId: legacy.sourceRecordId,
      revisionId: legacy.sourceRecordId,
    });
    await pin(
      "settings",
      settings(baseSetting),
      legacy.artifactKey,
      legacy.sourceRecordId,
      legacy.sourceRecordId,
    );
  });

  it("appends and selects a revision when intervals.icu changes a stored setting without a new update time", async () => {
    const legacy = await insertWithOriginMainSql(settings(baseSetting));
    const legacyRow = await store.get("SELECT * FROM source_record WHERE id = ?", [
      legacy.sourceRecordId,
    ]);

    const mutated = await land(settings(mutatedSetting));

    expect(mutated.landed).toBe(true);
    const ids = await revisions(legacy.sourceRecordId);
    expect(ids).toHaveLength(2);
    const selected = await current("settings");
    expect(selected.landing).toEqual(mutatedSetting);
    expect(selected.revisionId).not.toBe(legacy.sourceRecordId);
    expect(await repository.readCurrentCaptureEvidence("settings", SETTINGS_ID)).toMatchObject({
      artifactKey: mutated.artifactKey,
      sourceRecordId: legacy.sourceRecordId,
      revisionId: selected.revisionId,
    });
    expect(
      await store.get("SELECT * FROM source_record WHERE id = ?", [legacy.sourceRecordId]),
    ).toEqual(legacyRow);
    await pin(
      "settings",
      settings(baseSetting),
      legacy.artifactKey,
      legacy.sourceRecordId,
      legacy.sourceRecordId,
    );
    await pin(
      "settings",
      settings(mutatedSetting),
      mutated.artifactKey,
      legacy.sourceRecordId,
      selected.revisionId,
    );
    await expect(
      pin(
        "settings",
        settings(baseSetting),
        legacy.artifactKey,
        legacy.sourceRecordId,
        selected.revisionId,
      ),
    ).rejects.toThrow("pinned capture revision mismatch");
  });

  it("treats an unchanged re-sync as a no-op and re-selects the earlier revision when a setting reverts", async () => {
    const legacy = await insertWithOriginMainSql(settings(baseSetting));
    const unchanged = await dumpStore(store);
    expect((await land(settings(baseSetting))).landed).toBe(false);
    expect(await dumpStore(store)).toBe(unchanged);

    await land(settings(mutatedSetting));
    const mutatedRevision = (await current("settings")).revisionId;
    const afterMutation = await dumpStore(store);
    expect((await land(settings(mutatedSetting))).landed).toBe(false);
    expect(await dumpStore(store)).toBe(afterMutation);

    expect((await land(settings(baseSetting))).landed).toBe(true);
    expect(await current("settings")).toEqual({
      revisionId: legacy.sourceRecordId,
      landing: baseSetting,
    });
    expect(await land(settings(mutatedSetting))).toMatchObject({ landed: true });
    expect((await current("settings")).revisionId).toBe(mutatedRevision);
    expect(await revisions(legacy.sourceRecordId)).toHaveLength(2);
  });

  it("appends a revision when the streams of a stored activity change", async () => {
    const legacy = await insertWithOriginMainSql(streams([200, 210]));

    const changed = await land(streams([201, 212]));

    expect(changed.landed).toBe(true);
    const selected = await current("streams");
    expect(selected.landing).toEqual({ time: [0, 1], watts: [201, 212] });
    expect(await revisions(legacy.sourceRecordId)).toHaveLength(2);
    await pin(
      "streams",
      streams([200, 210]),
      legacy.artifactKey,
      legacy.sourceRecordId,
      legacy.sourceRecordId,
    );
    await pin(
      "streams",
      streams([201, 212]),
      changed.artifactKey,
      legacy.sourceRecordId,
      selected.revisionId,
    );
    expect((await land(streams([200, 210]))).landed).toBe(true);
    expect((await current("streams")).revisionId).toBe(legacy.sourceRecordId);
  });
});
