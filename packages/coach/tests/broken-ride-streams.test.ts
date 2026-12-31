import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createManagedActivityReader } from "@enduragent/kernel-node/chat-attachments";
import { createNodeImportRuntime } from "@enduragent/kernel-node/ingest";
import { openSqliteStorage } from "@enduragent/kernel-node/sqlite";
import { decodeStream } from "@enduragent/kernel/ingest";
import { runMigrations } from "@enduragent/kernel/store";
import { MIGRATIONS } from "@enduragent/kernel/store/migrations";
import { fitFile, type FitRide } from "./helpers/fit-file.js";

const START_S = Date.parse("1998-07-06T08:00:00Z") / 1_000;
const DEVELOPER_CHANNEL = "dev:000102030405060708090a0b0c0d0e0f:0";

const roots = new Set<string>();
afterEach(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
  roots.clear();
});

const ride = (change: Partial<FitRide>): Uint8Array<ArrayBuffer> =>
  fitFile({ laps: [{ startS: START_S, elapsedS: 3 }], recordOffsetsS: [0, 1, 2], ...change });

async function imported(bytes: Uint8Array) {
  const root = mkdtempSync(join(tmpdir(), "broken-ride-streams-"));
  roots.add(root);
  const store = openSqliteStorage(join(root, "store.db"));
  try {
    await runMigrations(store, MIGRATIONS);
    const report = await createNodeImportRuntime({
      archiveDir: join(root, "archive"),
      store,
    }).importBatchWithReport({
      files: [{ input_path: "ride.fit", bytes, ext: "fit" }],
      platform_records: [],
    });
    const rows = await store.all("SELECT channel, encoding, n, data FROM stream ORDER BY rowid");
    return {
      refusal: report.files[0]?.quarantine?.code ?? null,
      streams: rows.map((row) => [
        row.channel,
        decodeStream({
          encoding: row.encoding as string,
          n: row.n as number,
          data: row.data as Uint8Array,
          kind: row.channel === "time" ? "time" : "value",
        }),
      ]),
    };
  } finally {
    await store.close();
  }
}

async function attachedInChat(bytes: Uint8Array) {
  const read = await createManagedActivityReader({
    objects: { readObjectBytes: async () => Uint8Array.from(bytes) },
    limits: {
      activityBytes: 104_857_600,
      parserMs: 30_000,
      parserOldGenerationMiB: 256,
      sessions: 256,
    },
  }).read({
    objectId: "object-1",
    relativePath: "chat-attachments/object-1",
    displayName: "ride.fit",
    byteSize: bytes.byteLength,
    sha256: createHash("sha256").update(bytes).digest("hex"),
    extension: "fit",
  });
  if (read.outcome === "quarantined") return { refusal: read.code, streams: [] };
  const concerns = Object.entries(read.prepared.value.candidates[0]?.concerns ?? {});
  return {
    refusal: null,
    streams: concerns
      .filter(([name]) => name.startsWith("stream:"))
      .map(([name, value]) => [
        name.slice("stream:".length),
        (value as { readonly values: readonly (number | null)[] }).values,
      ]),
  };
}

describe("a ride file with a broken stream", () => {
  it.each([
    ["time that stands still", { recordOffsetsS: [0, 1, 1] }, "fit:record_time_nonmonotonic"],
    ["time that goes back", { recordOffsetsS: [0, 2, 1] }, "fit:record_time_nonmonotonic"],
    [
      "a value that is not a number",
      { developerFields: [{ name: "core", valuesByRecord: [1, NaN, 3] }] },
      "fit:developer_identity_invalid",
    ],
    [
      "a value without end",
      { developerFields: [{ name: "core", valuesByRecord: [1, Infinity, 3] }] },
      "fit:developer_identity_invalid",
    ],
  ])("refuses %s in an import and in chat", async (_name, change, refusal) => {
    const bytes = ride(change);
    expect(await imported(bytes)).toEqual({ refusal, streams: [] });
    expect(await attachedInChat(bytes)).toEqual({ refusal, streams: [] });
  });

  it("reads minus zero as zero in an import and in chat", async () => {
    const bytes = ride({ developerFields: [{ name: "core", valuesByRecord: [-0, 1, -0] }] });
    const expected = [`${DEVELOPER_CHANNEL}:0:core`, [0, 1, 0]];
    for (const outcome of [await imported(bytes), await attachedInChat(bytes)]) {
      expect(outcome.refusal).toBeNull();
      expect(outcome.streams).toContainEqual(expected);
    }
  });

  it("puts time first and sorts the other channels in an import and in chat", async () => {
    const bytes = ride({
      developerFields: ["zeta", "alpha"].map((name) => ({ name, valuesByRecord: [1, 2, 3] })),
    });
    const channels = [
      "time",
      `${DEVELOPER_CHANNEL}:0:zeta`,
      `${DEVELOPER_CHANNEL}:1:alpha`,
      "power",
    ];
    expect((await imported(bytes)).streams.map(([channel]) => channel)).toEqual(channels);
    expect((await attachedInChat(bytes)).streams.map(([channel]) => channel)).toEqual(channels);
  });
});
