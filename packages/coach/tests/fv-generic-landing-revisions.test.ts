import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { canonicalJson } from "@enduragent/kernel/archive";
import { readSelectedGenericRows } from "@enduragent/kernel/ingest";
import {
  createIntervalsSourceRepository,
  dumpStore,
  runMigrations,
} from "@enduragent/kernel/store";
import { MIGRATIONS } from "@enduragent/kernel/store/migrations";
import { openSqliteStorage } from "@enduragent/kernel-node/sqlite";

const RUNS = Number(process.env.FV_RUNS ?? 100);
const SEED = Number(process.env.FV_SEED ?? 19_980_701);
const PLATFORM_API = 300;
const UPDATED = "1998-07-01T08:12:34.567+00:00";
const hashKey = async (fields: readonly (string | number)[]) =>
  createHash("sha256").update(fields.join("\u001f")).digest("hex");
const sha = (value: unknown) => createHash("sha256").update(canonicalJson(value)).digest("hex");

type Endpoint = "settings" | "streams";
const IDS = [
  {
    endpoint: "settings" as Endpoint,
    externalId: `settings:${canonicalJson([7, "synthetic-athlete", ["Ride"], UPDATED])}`,
  },
  {
    endpoint: "settings" as Endpoint,
    externalId: `settings:${canonicalJson([8, "synthetic-athlete", ["Run"], UPDATED])}`,
  },
  { endpoint: "streams" as Endpoint, externalId: "streams:synthetic-42" },
] as const;
const STREAMS_IDX = 2;
const SETTINGS_EPOCH = Date.parse("1998-07-01T08:12:00Z") / 1_000;
const STREAM_EPOCHS = [
  Date.parse("1998-06-30T22:00:00Z") / 1_000,
  Date.parse("1998-06-30T23:30:00Z") / 1_000,
  Date.parse("1998-07-01T00:30:00Z") / 1_000,
] as const;

interface Landing {
  readonly p: number;
  readonly r: number;
  readonly e: number;
}
const key = (l: Landing) => `${l.p}/${l.r}/${l.e}`;
const parse = (k: string): Landing => {
  const [p, r, e] = k.split("/").map(Number) as [number, number, number];
  return { p, r, e };
};

function evidence(idx: number, l: Landing) {
  const landing =
    IDS[idx]!.endpoint === "settings"
      ? {
          id: 7 + idx,
          athlete_id: "synthetic-athlete",
          updated: UPDATED,
          mmp_model: { criticalPower: 240 + l.p, ftp: 250 + l.p },
          ...(l.p === 2 ? { sft_prompt_tte: false } : {}),
        }
      : { time: [0, 1], watts: [200 + l.p, 210 + l.p] };
  const archiveAddress = sha({ raw: l.r, landing });
  const epoch = IDS[idx]!.endpoint === "settings" ? SETTINGS_EPOCH : STREAM_EPOCHS[l.e]!;
  const month = String(new Date(epoch * 1_000).getUTCMonth() + 1).padStart(2, "0");
  return { landing, archiveAddress, epoch, relPath: `1998/${month}/${archiveAddress}.json.gz` };
}
const payloadJson = (endpoint: Endpoint, landing: unknown) =>
  canonicalJson({ endpoint, landing, schema_version: 1 });

interface Pin {
  readonly idx: number;
  readonly artifactKey: string;
  readonly archiveAddress: string;
  readonly relPath: string;
  readonly sourceRecordId: string;
  readonly revisionId: string;
}
interface RecordModel {
  readonly first: string;
  current: string;
  readonly keys: Set<string>;
}
interface Model {
  readonly recs: Map<number, RecordModel>;
  readonly pins: Pin[];
}
interface Real {
  readonly store: ReturnType<typeof openSqliteStorage>;
  readonly repo: ReturnType<typeof createIntervalsSourceRepository>;
  readonly presentation: Map<string, string>;
  revisionRows: Map<string, string>;
}

const srid = (idx: number) => hashKey(["source_record", "intervals-icu", IDS[idx]!.externalId]);

async function landTx(real: Real, idx: number, l: Landing, throwAfter = false) {
  const id = IDS[idx]!;
  const ev = evidence(idx, l);
  let landed: boolean | undefined;
  await real.store.transaction(async () => {
    const artifact = await real.repo.recordArtifact({
      source: "intervals-icu",
      lane: id.endpoint,
      externalId: id.externalId,
      artifactKind: "snapshot",
      archiveAddress: ev.archiveAddress,
      archiveRelPath: ev.relPath,
      archiveEpochSeconds: ev.epoch,
    });
    landed = await real.repo.recordGenericLanding({
      externalId: id.externalId,
      artifactKey: artifact.artifactKey,
      archiveAddress: ev.archiveAddress,
      endpoint: id.endpoint,
      normalizedPayloadJson: canonicalJson(ev.landing),
    });
    if (throwAfter) throw new Error("planned rollback");
  });
  return landed!;
}

async function seedWithOriginMainSql(real: Real, idx: number, l: Landing) {
  const id = IDS[idx]!;
  const ev = evidence(idx, l);
  const artifactKey = await hashKey([
    "source_artifact",
    "intervals-icu",
    id.endpoint,
    id.externalId,
    ev.archiveAddress,
    ev.relPath,
    ev.epoch,
  ]);
  await real.store.transaction(async () => {
    await real.store.run(
      `INSERT INTO source_artifact (
  artifact_key, source, lane, external_id, artifact_kind,
  archive_address, archive_rel_path, archive_epoch_s
) VALUES (?, 'intervals-icu', ?, ?, 'snapshot', ?, ?, ?)
ON CONFLICT DO NOTHING`,
      [artifactKey, id.endpoint, id.externalId, ev.archiveAddress, ev.relPath, ev.epoch],
    );
    await real.store.run(
      `INSERT INTO source_record (
  id, workout_key, session_key, source, external_id,
  raw_sha256, quality_rank, payload_json, artifact_key
) VALUES (?, NULL, NULL, 'intervals-icu', ?, ?, ?, ?, ?)`,
      [
        await srid(idx),
        id.externalId,
        ev.archiveAddress,
        PLATFORM_API,
        payloadJson(id.endpoint, ev.landing),
        artifactKey,
      ],
    );
  });
}

async function checkInvariants(m: Model, real: Real) {
  const { store } = real;
  const selectors = await store.all(`SELECT sr.id, COUNT(c.source_record_id) AS n,
  SUM(CASE WHEN r.source_record_id = sr.id THEN 1 ELSE 0 END) AS own
FROM source_record sr LEFT JOIN source_record_current c ON c.source_record_id = sr.id
LEFT JOIN source_record_revision r ON r.revision_id = c.revision_id GROUP BY sr.id`);
  expect(selectors.length, "I1 record count").toBe(m.recs.size);
  for (const row of selectors) {
    expect(row.n, "I1 one selector").toBe(1);
    expect(row.own, "I1 selector owns its revision").toBe(1);
  }
  const revisions = await store.all("SELECT * FROM source_record_revision ORDER BY revision_id");
  const now = new Map(revisions.map((r) => [String(r.revision_id), canonicalJson(r)]));
  for (const [id, json] of real.revisionRows) expect(now.get(id), `I2 ${id}`).toBe(json);
  real.revisionRows = now;
  for (const row of await store.all("SELECT * FROM source_record")) {
    const id = String(row.id);
    if (!real.presentation.has(id)) real.presentation.set(id, canonicalJson(row));
    expect(canonicalJson(row), "I3 presentation").toBe(real.presentation.get(id));
  }
  const duplicates = await store.all(`SELECT COUNT(*) AS n FROM source_record_revision
GROUP BY source_record_id, artifact_key, raw_sha256, payload_json HAVING n > 1`);
  expect(duplicates, "I4 duplicate (content, artifact) revision").toEqual([]);
  for (const [idx, rec] of m.recs) {
    const count = await store.get(
      "SELECT COUNT(*) AS n FROM source_record_revision WHERE source_record_id = ?",
      [await srid(idx)],
    );
    expect(count?.n, `I4 revision count id${idx}`).toBe(rec.keys.size);
  }
  for (const lane of ["settings", "streams"] as const) {
    const rows = await readSelectedGenericRows(store, { source: "intervals-icu", lane });
    const expected = [...m.recs].filter(([idx]) => IDS[idx]!.endpoint === lane);
    expect(rows.length, `I5 ${lane} rows`).toBe(expected.length);
    for (const [idx, rec] of expected) {
      const row = rows.find((r) => r.external_id === IDS[idx]!.externalId);
      const ev = evidence(idx, parse(rec.current));
      expect(row && JSON.parse(row.payload_json).landing, `I5 payload id${idx}`).toEqual(
        ev.landing,
      );
      expect(row?.archive_address, `I5 address id${idx}`).toBe(ev.archiveAddress);
      const current = await real.repo.readCurrentCaptureEvidence(lane, IDS[idx]!.externalId);
      expect(current.archiveAddress, `I6 address id${idx}`).toBe(ev.archiveAddress);
      expect(current.archiveRelPath, `I6 path id${idx}`).toBe(ev.relPath);
      expect(current.revisionId === (await srid(idx)), `I6 first revision id${idx}`).toBe(
        rec.current === rec.first,
      );
    }
  }
  for (const pin of m.pins) {
    const id = IDS[pin.idx]!;
    const input = {
      lane: id.endpoint,
      externalId: id.externalId,
      artifactKey: pin.artifactKey,
      archiveAddress: pin.archiveAddress,
      archiveRelPath: pin.relPath,
    };
    await real.repo.assertPinnedCaptureEvidence({
      ...input,
      currentRevision: { sourceRecordId: pin.sourceRecordId, revisionId: pin.revisionId },
    });
    const other = await store.get(
      "SELECT revision_id FROM source_record_revision WHERE source_record_id = ? AND revision_id != ? LIMIT 1",
      [pin.sourceRecordId, pin.revisionId],
    );
    if (other !== undefined) {
      await expect(
        real.repo.assertPinnedCaptureEvidence({
          ...input,
          currentRevision: {
            sourceRecordId: pin.sourceRecordId,
            revisionId: String(other.revision_id),
          },
        }),
        "I7 pin rejects another revision",
      ).rejects.toThrow(/pinned capture revision mismatch/);
    }
  }
}

async function landAndModel(m: Model, real: Real, idx: number, l: Landing) {
  const k = key(l);
  const rec = m.recs.get(idx);
  const newContent =
    rec !== undefined && ![...rec.keys].some((s) => s.startsWith(`${l.p}/${l.r}/`));
  const landed = await landTx(real, idx, l);
  if (rec === undefined) {
    m.recs.set(idx, { first: k, current: k, keys: new Set([k]) });
    expect(landed, "I9 a new record lands").toBe(true);
  } else {
    expect(landed, "I9 landed iff current changed").toBe(rec.current !== k);
    rec.current = k;
    rec.keys.add(k);
  }
  if (newContent) {
    const ev = evidence(idx, l);
    const contentId = await hashKey([
      "source_record_revision",
      await srid(idx),
      ev.archiveAddress,
      PLATFORM_API,
      payloadJson(IDS[idx]!.endpoint, ev.landing),
    ]);
    const current = await real.repo.readCurrentCaptureEvidence(
      IDS[idx]!.endpoint,
      IDS[idx]!.externalId,
    );
    expect(current.revisionId, "I10 new content keeps the content-only id").toBe(contentId);
  }
  await checkInvariants(m, real);
}

class Land implements fc.AsyncCommand<Model, Real> {
  constructor(
    readonly idx: number,
    readonly l: Landing,
  ) {}
  check() {
    return true;
  }
  run(m: Model, real: Real) {
    const l = IDS[this.idx]!.endpoint === "streams" ? this.l : { ...this.l, e: 0 };
    return landAndModel(m, real, this.idx, l);
  }
  toString() {
    return `Land(id${this.idx}, p${this.l.p}, r${this.l.r}, e${this.l.e})`;
  }
}

class LandEpochDrift implements fc.AsyncCommand<Model, Real> {
  constructor(
    readonly pick: number,
    readonly e: number,
  ) {}
  check(m: Readonly<Model>) {
    return m.recs.has(STREAMS_IDX);
  }
  run(m: Model, real: Real) {
    const stored = [...m.recs.get(STREAMS_IDX)!.keys];
    const { p, r } = parse(stored[this.pick % stored.length]!);
    return landAndModel(m, real, STREAMS_IDX, { p, r, e: this.e });
  }
  toString() {
    return `LandEpochDrift(pick${this.pick}, e${this.e})`;
  }
}

class LegacySeed implements fc.AsyncCommand<Model, Real> {
  constructor(
    readonly idx: number,
    readonly l: Landing,
  ) {}
  check(m: Readonly<Model>) {
    return !m.recs.has(this.idx);
  }
  async run(m: Model, real: Real) {
    const l = IDS[this.idx]!.endpoint === "streams" ? this.l : { ...this.l, e: 0 };
    await seedWithOriginMainSql(real, this.idx, l);
    m.recs.set(this.idx, { first: key(l), current: key(l), keys: new Set([key(l)]) });
    await checkInvariants(m, real);
  }
  toString() {
    return `LegacySeed(id${this.idx}, p${this.l.p}, r${this.l.r}, e${this.l.e})`;
  }
}

class LandThenThrow implements fc.AsyncCommand<Model, Real> {
  constructor(
    readonly idx: number,
    readonly l: Landing,
  ) {}
  check() {
    return true;
  }
  async run(m: Model, real: Real) {
    const l = IDS[this.idx]!.endpoint === "streams" ? this.l : { ...this.l, e: 0 };
    const before = await dumpStore(real.store);
    await expect(landTx(real, this.idx, l, true)).rejects.toThrow("planned rollback");
    expect(await dumpStore(real.store), "I8 rollback").toBe(before);
    await checkInvariants(m, real);
  }
  toString() {
    return `LandThenThrow(id${this.idx}, p${this.l.p}, r${this.l.r}, e${this.l.e})`;
  }
}

class PinCurrent implements fc.AsyncCommand<Model, Real> {
  constructor(readonly idx: number) {}
  check(m: Readonly<Model>) {
    return m.recs.has(this.idx);
  }
  async run(m: Model, real: Real) {
    const id = IDS[this.idx]!;
    const current = await real.repo.readCurrentCaptureEvidence(id.endpoint, id.externalId);
    m.pins.push({
      idx: this.idx,
      artifactKey: current.artifactKey,
      archiveAddress: current.archiveAddress,
      relPath: current.archiveRelPath,
      sourceRecordId: current.sourceRecordId,
      revisionId: current.revisionId,
    });
    await checkInvariants(m, real);
  }
  toString() {
    return `Pin(id${this.idx})`;
  }
}

const idx = fc.nat(IDS.length - 1);
const landing = fc.record({ p: fc.nat(2), r: fc.nat(1), e: fc.nat(STREAM_EPOCHS.length - 1) });
const commands = fc.commands(
  [
    fc.tuple(idx, landing).map(([i, l]) => new Land(i, l)),
    fc.tuple(idx, landing).map(([i, l]) => new Land(i, l)),
    fc.tuple(idx, landing).map(([i, l]) => new LegacySeed(i, l)),
    fc.tuple(idx, landing).map(([i, l]) => new LandThenThrow(i, l)),
    idx.map((i) => new PinCurrent(i)),
    fc
      .tuple(fc.nat(8), fc.nat(STREAM_EPOCHS.length - 1))
      .map(([pick, e]) => new LandEpochDrift(pick, e)),
    fc
      .tuple(fc.nat(8), fc.nat(STREAM_EPOCHS.length - 1))
      .map(([pick, e]) => new LandEpochDrift(pick, e)),
  ],
  { maxCommands: 30 },
);

describe("fv: generic landing revisions", () => {
  it("holds I1-I10 for every landing, epoch drift, legacy seed, pin and rollback sequence", async () => {
    await fc.assert(
      fc.asyncProperty(commands, async (cmds) => {
        const root = mkdtempSync(join(tmpdir(), "fv-generic-landing-"));
        const store = openSqliteStorage(join(root, "store.db"));
        try {
          await runMigrations(store, MIGRATIONS);
          const real: Real = {
            store,
            repo: createIntervalsSourceRepository(store, hashKey),
            presentation: new Map(),
            revisionRows: new Map(),
          };
          await fc.asyncModelRun(() => ({ model: { recs: new Map(), pins: [] }, real }), cmds);
        } finally {
          await store.close();
          rmSync(root, { recursive: true, force: true });
        }
      }),
      { numRuns: RUNS, seed: SEED },
    );
  }, 600_000);
});
