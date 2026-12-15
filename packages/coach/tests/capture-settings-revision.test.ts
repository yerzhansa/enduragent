import { mkdtemp, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openSqliteStorage } from "@enduragent/kernel-node/sqlite";
import { describe, expect, it } from "vitest";
import { runReferenceCapture } from "../src/capture.js";
import { createLocalBundleProducer } from "../src/local-bundle-producer.js";
import { readIcuFtpVersions } from "../src/one-ftp-store.js";

const NOW = new Date("1998-07-18T12:00:00.000Z");
const UPDATED = "1998-07-01T08:12:34.567+00:00";
const FIRST = "12345678-1234-4123-8123-123456789abc";
const SECOND = "87654321-4321-4321-8321-cba987654321";

const setting = {
  id: 7,
  athlete_id: "synthetic-athlete",
  types: ["Ride", "VirtualRide"],
  updated: UPDATED,
  ftp: 250,
  indoor_ftp: 240,
  lthr: 165,
  power_zones: [0, 125, 200, 250],
  mmp_model: {
    criticalPower: 240,
    ftp: 250,
    pMax: 900,
    wPrime: 18_000,
    inputPointIndexes: [1, 5, 20],
  },
};
const changedWithoutNewUpdateTime = {
  ...setting,
  indoor_ftp: 244,
  mmp_model: {
    criticalPower: 244,
    ftp: 252,
    pMax: 910,
    wPrime: 17_600,
    inputPointIndexes: [1, 6, 21],
  },
  sft_prompt_tte: false,
};

function json(value: unknown): Response {
  return new Response(JSON.stringify(value), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}

describe("capture when intervals.icu changes sport settings in place", () => {
  it("lands the changed settings, commits new wellness, and keeps both captures replayable", async () => {
    const root = await mkdtemp(join(tmpdir(), "capture-settings-revision-"));
    let sportSettings: readonly object[] = [setting];
    let restingHR = 50;
    let watts = [200, 210];
    const baseFetch: typeof globalThis.fetch = async (input) => {
      const url = String(input);
      if (url.includes("/streams.json")) return json({ time: [0, 1], watts });
      if (url.includes("/activities?")) {
        return json([
          {
            id: 42,
            type: "Ride",
            start_date: "1998-07-17T10:00:00.000Z",
            start_date_local: "1998-07-17T12:00:00",
            moving_time: 3600,
            elapsed_time: 3700,
            distance: 40_000,
          },
        ]);
      }
      if (url.includes("/wellness?")) return json([{ id: "1998-07-17", restingHR }]);
      return json({ sportSettings });
    };
    let monotonic = 0;
    const options = {
      env: { ENDURAGENT_HOME: root },
      apiKey: "synthetic-key",
      athleteId: "synthetic-athlete",
      calendarTimeZone: "UTC",
      reviewedOn: "1998-07-18",
      baseFetch,
    };
    const dependencies = {
      wallClock: () => NOW,
      monotonicNow: () => (monotonic += 250),
      sleep: async () => {},
    };
    const storePath = join(root, "store", "store.db");

    const first = await runReferenceCapture(
      { ...options, reason: "initial" },
      { ...dependencies, uuid: () => FIRST },
    );
    sportSettings = [changedWithoutNewUpdateTime];
    restingHR = 47;
    watts = [201, 212];
    const second = await runReferenceCapture(
      { ...options, reason: "provider-refresh", replacesCaptureId: FIRST },
      { ...dependencies, uuid: () => SECOND },
    );

    const firstSettings = first.manifest.records.settings[0]!;
    const secondSettings = second.manifest.records.settings[0]!;
    expect(secondSettings.external_id).toBe(firstSettings.external_id);
    expect(secondSettings.store_evidence.current_revision?.source_record_id).toBe(
      firstSettings.store_evidence.current_revision?.source_record_id,
    );
    expect(secondSettings.store_evidence.current_revision?.revision_id).not.toBe(
      firstSettings.store_evidence.current_revision?.revision_id,
    );
    expect(
      second.manifest.records.streams[0]!.store_evidence.current_revision?.revision_id,
    ).not.toBe(first.manifest.records.streams[0]!.store_evidence.current_revision?.revision_id);
    expect((await readdir(join(root, "captures", SECOND))).sort()).toEqual(
      expect.arrayContaining(["manifest.json", "review.json"]),
    );

    const store = openSqliteStorage(storePath);
    try {
      expect(await store.get("SELECT resting_hr FROM wellness WHERE date_key = 19980717")).toEqual({
        resting_hr: 47,
      });
      expect(await readIcuFtpVersions(store, "synthetic-athlete")).toEqual([
        { updatedMs: Date.parse(UPDATED), ftpWatts: 250, indoorFtpWatts: 244 },
      ]);
    } finally {
      await store.close();
    }
    const produced = await createLocalBundleProducer({
      storePath,
      archiveRoot: join(root, "archive"),
    }).produce(second.manifest);
    expect(produced.bundle.athlete?.sportSettings).toEqual([
      expect.objectContaining({
        indoor_ftp: 244,
        sft_prompt_tte: false,
        mmp_model: changedWithoutNewUpdateTime.mmp_model,
      }),
    ]);

    for (const replaced of [FIRST, SECOND]) {
      await expect(
        runReferenceCapture(
          { ...options, reason: "provider-refresh", replacesCaptureId: replaced },
          {
            ...dependencies,
            uuid: () => `${replaced.slice(0, -1)}${replaced === FIRST ? "d" : "e"}`,
          },
        ),
      ).resolves.toMatchObject({ manifest: { records: { settings: [secondSettings] } } });
    }
  });
});
