import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, onTestFinished } from "vitest";
import { IntervalsClient } from "intervals-icu-api";
import { canonicalJson } from "@enduragent/kernel/archive";
import { createArchiveManager } from "@enduragent/kernel-node/archive";
import { nodeFileSystem } from "@enduragent/kernel-node/filesystem";
import { createNodeCrypto } from "@enduragent/kernel-node/ingest";
import { openSqliteStorage } from "@enduragent/kernel-node/sqlite";
import { normalizeStreams } from "@enduragent/kernel/reference/local-bundle";
import { createIntervalsSourceRepository, H, runMigrations } from "@enduragent/kernel/store";
import { MIGRATIONS } from "@enduragent/kernel/store/migrations";
import { normalizeStreamLanding } from "@enduragent/sync-intervals-icu";
import { MAX_JSON_BYTES } from "@enduragent/sync-intervals-icu";
import { createIcuRideFilePort } from "../src/ride-file-icu.js";
import { rideFileStreams } from "../src/ride-file-streams.js";
import { seedIntervalsActivity } from "./helpers/intervals-activity-record.js";

const RIDE = "c".repeat(64);
const PROVIDER_ID = "i199803";
const START_S = Date.parse("1998-01-14T06:40:00Z") / 1_000;
const NOW_MS = 884_764_800_000;

const ANSWER = [
  { type: "time", data: [0, 1, 2, 3] },
  { type: "watts", data: [150, 152, null, 151] },
  { type: "heartrate", data: [120, 121, 122, 123] },
];

async function harness(answer: () => Response) {
  const root = await mkdtemp(join(tmpdir(), "ride-file-streams-"));
  const archiveRoot = join(root, "archive");
  await mkdir(archiveRoot, { mode: 0o700 });
  const store = openSqliteStorage(":memory:");
  await runMigrations(store, MIGRATIONS);
  await seedIntervalsActivity(store, {
    sessionKey: RIDE,
    externalId: PROVIDER_ID,
    startS: START_S,
    activity: {},
  });
  onTestFinished(async () => {
    await store.close();
    await rm(root, { recursive: true, force: true });
  });
  const crypto = createNodeCrypto();
  const archive = createArchiveManager({ archiveRoot, crypto, fs: nodeFileSystem() });
  const requests: string[] = [];
  const client = new IntervalsClient({
    apiKey: "synthetic-key",
    athleteId: "i1998",
    retry: { maxAttempts: 1 },
    fetch: async (input, init) => {
      const request = new Request(input, init);
      const url = new URL(request.url);
      requests.push(`${request.method} ${url.pathname}${url.search}`);
      return answer();
    },
  });
  const port = createIcuRideFilePort(() => client, archive);
  const streams = rideFileStreams({ store, file: port, now: () => NOW_MS });
  const sources = createIntervalsSourceRepository(store, ([first, ...rest]) => {
    if (first === undefined) throw new TypeError("empty key tuple");
    return H(crypto, first, ...rest);
  });
  const check = () =>
    streams.check({ activityId: RIDE, providerActivityId: PROVIDER_ID, startS: START_S });
  const landed = () =>
    store.all(
      `SELECT sr.external_id, sr.payload_json, a.archive_epoch_s
FROM source_record sr JOIN source_artifact a ON a.artifact_key = sr.artifact_key
WHERE sr.external_id = ?`,
      [`streams:${PROVIDER_ID}`],
    );
  const checkRow = () => store.all("SELECT * FROM ride_stream_check");
  const captureLanding = async (payload: unknown) => {
    const written = await archive.writeSnapshot(payload, { epochSeconds: START_S });
    const externalId = `streams:${PROVIDER_ID}`;
    const artifact = await sources.recordArtifact({
      source: "intervals-icu",
      lane: "streams",
      externalId,
      artifactKind: "snapshot",
      archiveAddress: written.address,
      archiveRelPath: written.relPath,
      archiveEpochSeconds: START_S,
    });
    const normalized = normalizeStreams(structuredClone(payload));
    if (normalized === null || typeof normalized !== "object" || Array.isArray(normalized)) {
      throw new TypeError("synthetic answer is not a stream object");
    }
    await sources.recordGenericLanding({
      externalId,
      artifactKey: artifact.artifactKey,
      archiveAddress: written.address,
      endpoint: "streams",
      normalizedPayloadJson: canonicalJson(normalizeStreamLanding({ ...normalized })),
    });
  };
  return { store, requests, check, landed, checkRow, captureLanding };
}

function json(value: unknown): Response {
  return new Response(JSON.stringify(value), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}

function endless(status: number, limit: number) {
  const chunk = new Uint8Array(1_048_576).fill(0x20);
  const sent = { bytes: 0, cancelled: false };
  const response = () =>
    new Response(
      new ReadableStream<Uint8Array>({
        pull(controller) {
          if (sent.bytes >= limit) {
            controller.close();
            return;
          }
          sent.bytes += chunk.byteLength;
          controller.enqueue(chunk);
        },
        cancel() {
          sent.cancelled = true;
        },
      }),
      { status },
    );
  return { sent, response, chunk };
}

describe("reading one ride's file data straight from intervals.icu", () => {
  it("asks for the streams the sync asks for, and stores them as the sync does", async () => {
    const test = await harness(() => json(ANSWER));

    await test.check();

    expect(test.requests).toEqual([
      `GET /api/v1/activity/${PROVIDER_ID}/streams.json?types=time&types=watts&types=heartrate&types=dfa_a1&types=artifacts&includeDefaults=false`,
    ]);
    expect(await test.landed()).toEqual([
      {
        external_id: `streams:${PROVIDER_ID}`,
        payload_json: canonicalJson({
          endpoint: "streams",
          landing: {
            heartrate: [120, 121, 122, 123],
            time: [0, 1, 2, 3],
            watts: [150, 152, null, 151],
          },
          schema_version: 1,
        }),
        archive_epoch_s: START_S,
      },
    ]);
    expect(await test.checkRow()).toEqual([
      { activity_id: RIDE, waited_at_ms: NOW_MS, answered_at_ms: NOW_MS },
    ]);
    await expect(test.captureLanding(ANSWER)).resolves.toBeUndefined();
  });

  it("asks once while a check of the same ride is running, and not at all once the streams are stored", async () => {
    const test = await harness(() => json(ANSWER));

    await Promise.all([test.check(), test.check()]);
    await test.check();

    expect(test.requests).toHaveLength(1);
  });

  it("stores nothing when the answer has no time data, and records that it was checked", async () => {
    for (const answer of [[], [{ type: "time", data: [] }], [{ type: "time", data: [null] }]]) {
      const test = await harness(() => json(answer));

      await test.check();

      expect(await test.landed()).toEqual([]);
      expect(await test.checkRow()).toEqual([
        { activity_id: RIDE, waited_at_ms: NOW_MS, answered_at_ms: NOW_MS },
      ]);
    }
  });

  it("records a 404 as an answer with nothing in it", async () => {
    const test = await harness(() => new Response("", { status: 404 }));

    await test.check();

    expect(await test.landed()).toEqual([]);
    expect(await test.checkRow()).toEqual([
      { activity_id: RIDE, waited_at_ms: NOW_MS, answered_at_ms: NOW_MS },
    ]);
  });

  it("stops reading a failed answer at once, and keeps no answer for it", async () => {
    const body = endless(503, 256 * 1_048_576);
    const test = await harness(body.response);

    await expect(test.check()).rejects.toThrow("Intervals activity streams request failed.");

    expect(body.sent.cancelled).toBe(true);
    expect(body.sent.bytes).toBeLessThanOrEqual(4 * body.chunk.byteLength);
    expect(await test.checkRow()).toEqual([
      { activity_id: RIDE, waited_at_ms: NOW_MS, answered_at_ms: null },
    ]);
  });

  it("stops reading an answer past the sync's size limit, and keeps no answer for it", async () => {
    const body = endless(200, MAX_JSON_BYTES + 8 * 1_048_576);
    const test = await harness(body.response);

    await expect(test.check()).rejects.toThrow("Intervals activity streams are too large.");

    expect(body.sent.cancelled).toBe(true);
    expect(body.sent.bytes).toBeLessThanOrEqual(MAX_JSON_BYTES + 4 * body.chunk.byteLength);
    expect(await test.landed()).toEqual([]);
    expect(await test.checkRow()).toEqual([
      { activity_id: RIDE, waited_at_ms: NOW_MS, answered_at_ms: null },
    ]);
  });
});
