import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createPlanWorkoutMatchRepository } from "@enduragent/kernel/planning";
import { openSqliteStorage } from "@enduragent/kernel-node/sqlite";
import { describe, expect, it } from "vitest";
import { runReferenceCapture } from "../src/capture.js";

const profile = {
  sportSettings: [
    {
      id: 7,
      athlete_id: "synthetic-athlete",
      types: ["Ride"],
      updated: "1998-07-01T00:00:00.000Z",
      ftp: 250,
      lthr: 165,
      power_zones: [0, 125, 200, 250],
    },
  ],
};
const lastRide = {
  id: 42,
  type: "Ride",
  start_date: "1998-07-17T10:00:00.000Z",
  start_date_local: "1998-07-17T12:00:00",
  moving_time: 3_600,
  elapsed_time: 3_700,
  distance: 40_000,
};
const streams = { time: [0, 1], watts: [200, 210], heartrate: [140, 145] };

function json(value: unknown): Response {
  return new Response(JSON.stringify(value), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}

const baseFetch: typeof globalThis.fetch = async (input) => {
  const url = String(input);
  if (url.includes("/streams.json")) return json(streams);
  if (url.includes("/activities?")) return json([lastRide]);
  if (url.includes("/wellness?")) return json([]);
  return json(profile);
};

async function capture(root: string, captureId: string, at: Date): Promise<void> {
  let monotonic = 0;
  await runReferenceCapture(
    {
      env: { ENDURAGENT_HOME: root },
      apiKey: "synthetic-key",
      athleteId: "synthetic-athlete",
      calendarTimeZone: "UTC",
      reviewedOn: at.toISOString().slice(0, 10),
      reason: "initial",
      baseFetch,
    },
    {
      wallClock: () => at,
      uuid: () => captureId,
      monotonicNow: () => (monotonic += 250),
      sleep: async () => {},
    },
  );
}

describe("the last successful sync after a reference capture", () => {
  it("is the start of the latest capture, though it lands no newer ride", async () => {
    const root = await mkdtemp(join(tmpdir(), "reference-capture-sync-status-"));
    await capture(root, "12345678-1234-4123-8123-123456789abc", new Date("1998-07-18T12:00:00Z"));
    const synced = new Date("1998-07-21T06:00:00Z");
    await capture(root, "12345678-1234-4123-8123-123456789abd", synced);

    const store = openSqliteStorage(join(root, "store", "store.db"));
    try {
      expect(await createPlanWorkoutMatchRepository(store).readSyncStatus()).toEqual({
        lastSuccessfulSyncAtMs: synced.getTime(),
        awaitingSync: false,
      });
    } finally {
      await store.close();
    }
  });
});
