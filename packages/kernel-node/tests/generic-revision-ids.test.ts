import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { canonicalJson } from "@enduragent/kernel/archive";
import {
  createIntervalsSourceRepository,
  H,
  runMigrations,
  type IntervalsSourceRepository,
  type MigratorStore,
  type SqlStore,
} from "@enduragent/kernel/store";
import { MIGRATIONS } from "@enduragent/kernel/store/migrations";
import { createNodeCrypto } from "../src/ingest/import-files.js";
import { openSqliteStorage } from "../src/sqlite/index.js";

const UPDATED = "1998-07-01T08:12:34.567+00:00";
const SETTINGS_ID = `settings:${canonicalJson([7, "synthetic-athlete", ["Ride"], UPDATED])}`;
const STREAMS_ID = "streams:synthetic-42";
const SETTINGS_EPOCH = Date.parse("1998-07-01T08:12:34Z") / 1_000;
const START = Date.parse("1998-06-30T22:00:00Z") / 1_000;
const MOVED = Date.parse("1998-07-01T00:30:00Z") / 1_000;

const setting = (ftp: number) => ({
  id: 7,
  athlete_id: "synthetic-athlete",
  types: ["Ride"],
  updated: UPDATED,
  ftp,
});
const streams = (watts: readonly number[]) => ({ time: [0, 1], watts });

interface Landing {
  readonly endpoint: "settings" | "streams";
  readonly externalId: string;
  readonly landing: Readonly<Record<string, unknown>>;
  readonly epochSeconds: number;
}

describe("generic revision ids", () => {
  let root: string;
  let store: SqlStore & MigratorStore;
  let repository: IntervalsSourceRepository;
  const crypto = createNodeCrypto();
  const hashKey = (fields: readonly (string | number)[]) => {
    const [first, ...rest] = fields;
    if (first === undefined) throw new TypeError("empty key tuple");
    return H(crypto, first, ...rest);
  };

  beforeEach(async () => {
    root = mkdtempSync(join(tmpdir(), "generic-revision-ids-"));
    store = openSqliteStorage(join(root, "store.db"));
    await runMigrations(store, MIGRATIONS);
    repository = createIntervalsSourceRepository(store, hashKey);
  });
  afterEach(async () => {
    await store.close();
    rmSync(root, { recursive: true, force: true });
  });

  async function land(value: Landing): Promise<string> {
    const archiveAddress = await hashKey(["synthetic-archive", canonicalJson(value.landing)]);
    const month = String(new Date(value.epochSeconds * 1_000).getUTCMonth() + 1).padStart(2, "0");
    await store.transaction(async () => {
      const artifact = await repository.recordArtifact({
        source: "intervals-icu",
        lane: value.endpoint,
        externalId: value.externalId,
        artifactKind: "snapshot",
        archiveAddress,
        archiveRelPath: `1998/${month}/${archiveAddress}.json.gz`,
        archiveEpochSeconds: value.epochSeconds,
      });
      await repository.recordGenericLanding({
        externalId: value.externalId,
        artifactKey: artifact.artifactKey,
        archiveAddress,
        endpoint: value.endpoint,
        normalizedPayloadJson: canonicalJson(value.landing),
      });
    });
    return (await repository.readCurrentCaptureEvidence(value.endpoint, value.externalId))
      .revisionId;
  }

  const settingsAt = (ftp: number): Landing => ({
    endpoint: "settings",
    externalId: SETTINGS_ID,
    landing: setting(ftp),
    epochSeconds: SETTINGS_EPOCH,
  });
  const streamsAt = (watts: readonly number[], epochSeconds: number): Landing => ({
    endpoint: "streams",
    externalId: STREAMS_ID,
    landing: streams(watts),
    epochSeconds,
  });

  it("gives landings without an archive-instant change the same ids as e7a644f35", async () => {
    const ids = [
      await land(settingsAt(250)),
      await land(settingsAt(252)),
      await land(settingsAt(250)),
      await land(settingsAt(252)),
      await land(streamsAt([200, 210], START)),
      await land(streamsAt([201, 212], START)),
      await land(streamsAt([200, 210], START)),
      await land(streamsAt([201, 212], START)),
    ];
    const stored = await store.all(
      "SELECT revision_id FROM source_record_revision ORDER BY revision_id",
    );

    expect(ids).toEqual(GOLDEN_CURRENT_IDS);
    expect(stored.map((row) => row.revision_id)).toEqual(GOLDEN_STORED_IDS);
  });

  it("keeps ids apart and selects correctly through start edit, content change, start edit back", async () => {
    const original = await land(streamsAt([200, 210], START));
    const moved = await land(streamsAt([200, 210], MOVED));
    const changedAtMoved = await land(streamsAt([201, 212], MOVED));
    const changedAtStart = await land(streamsAt([201, 212], START));
    const ids = [original, moved, changedAtMoved, changedAtStart];
    expect(new Set(ids).size).toBe(4);

    expect(await land(streamsAt([200, 210], START))).toBe(original);
    expect(await land(streamsAt([200, 210], MOVED))).toBe(moved);
    expect(await land(streamsAt([201, 212], MOVED))).toBe(changedAtMoved);
    expect(await land(streamsAt([201, 212], START))).toBe(changedAtStart);
    expect(await land(streamsAt([201, 212], START))).toBe(changedAtStart);
    const count = await store.get("SELECT COUNT(*) AS n FROM source_record_revision");
    expect(count?.n).toBe(4);
  });
});

const GOLDEN_CURRENT_IDS: readonly string[] = [
  "43ad62bad04f33ac7883f2da65a8e2fd39898bea072824eb7b49c40433ea9eaf",
  "2ee1fbf1cf2373488bdd4acf8a7b3ca867cdd78f7e0b3736b72d6678bdab86c3",
  "43ad62bad04f33ac7883f2da65a8e2fd39898bea072824eb7b49c40433ea9eaf",
  "2ee1fbf1cf2373488bdd4acf8a7b3ca867cdd78f7e0b3736b72d6678bdab86c3",
  "bb970c181cedbfda2cac8893f91a7ad26e598a571b797b7239ad5f6f838859d8",
  "a831d98d43ea69df16a0c21119e5c30c3db07f29afa3ec44c0b05e736dcc82d1",
  "bb970c181cedbfda2cac8893f91a7ad26e598a571b797b7239ad5f6f838859d8",
  "a831d98d43ea69df16a0c21119e5c30c3db07f29afa3ec44c0b05e736dcc82d1",
];
const GOLDEN_STORED_IDS: readonly string[] = [
  "2ee1fbf1cf2373488bdd4acf8a7b3ca867cdd78f7e0b3736b72d6678bdab86c3",
  "43ad62bad04f33ac7883f2da65a8e2fd39898bea072824eb7b49c40433ea9eaf",
  "a831d98d43ea69df16a0c21119e5c30c3db07f29afa3ec44c0b05e736dcc82d1",
  "bb970c181cedbfda2cac8893f91a7ad26e598a571b797b7239ad5f6f838859d8",
];
