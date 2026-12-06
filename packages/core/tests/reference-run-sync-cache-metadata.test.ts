import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AsyncMutex } from "../src/concurrency/mutex.js";
import { Cooldown } from "../src/concurrency/cooldown.js";
import { HISTORY_SCHEMA_VERSION } from "../src/reference/schemas/history.js";
import { createRunSync } from "../src/reference/sync/run-sync.js";
import type { gateLatestJson } from "../src/reference/validation/sync-gate.js";
import { emptyFetched } from "./helpers/reference-fixtures.js";

type Freshness = "fresh" | "flag" | "stale" | "critical";

let dataDir: string;

beforeEach(() => {
  dataDir = mkdtempSync(join(tmpdir(), "reference-run-sync-metadata-"));
});

afterEach(() => {
  rmSync(dataDir, { recursive: true, force: true });
});

function gateWithFreshness(freshness: Freshness): typeof gateLatestJson {
  return vi.fn(() => ({ ok: true, failures: [], warnings: [], freshness }));
}

function runSyncAt(now: string, gate: typeof gateLatestJson) {
  return createRunSync({
    dataDir,
    mutex: new AsyncMutex(),
    cooldown: new Cooldown(),
    cooldownWindowMs: 30_000,
    fetchReferenceData: vi.fn().mockResolvedValue(emptyFetched),
    gate,
    syncHistory: vi.fn(),
    clearError: vi.fn(async () => undefined),
    now: () => new Date(now),
  });
}

function readCache(file: string): { metadata: Record<string, unknown> } {
  return JSON.parse(readFileSync(join(dataDir, `${file}.json`), "utf8"));
}

describe("createRunSync cache metadata", () => {
  it("rewrites latest.json when only the freshness band changed", async () => {
    await runSyncAt(
      "1998-09-02T12:00:00.000Z",
      gateWithFreshness("fresh"),
    )({ caller: "scheduled" });

    const second = await runSyncAt(
      "1998-09-03T12:00:00.000Z",
      gateWithFreshness("stale"),
    )({ caller: "scheduled" });

    expect(second).toMatchObject({ kind: "ran", refreshed: ["latest"] });
    expect(readCache("latest").metadata).toMatchObject({
      freshness: "stale",
      last_updated: "1998-09-03T12:00:00.000Z",
    });
  });

  it("rewrites a cache file written under an older schema version", async () => {
    writeFileSync(
      join(dataDir, "history.json"),
      JSON.stringify({
        metadata: { schema_version: "0.0.1", last_updated: "1998-09-01T12:00:00.000Z" },
        ...emptyFetched.history,
      }),
    );

    const result = await runSyncAt(
      "1998-09-02T12:00:00.000Z",
      gateWithFreshness("fresh"),
    )({ caller: "scheduled" });

    expect(result.kind === "ran" && result.refreshed).toContain("history");
    expect(readCache("history").metadata.schema_version).toBe(HISTORY_SCHEMA_VERSION);
  });

  it("keeps the prior file when neither payload nor metadata changed", async () => {
    await runSyncAt("1998-09-02T12:00:00.000Z", gateWithFreshness("flag"))({ caller: "scheduled" });

    const second = await runSyncAt(
      "1998-09-03T12:00:00.000Z",
      gateWithFreshness("flag"),
    )({ caller: "scheduled" });

    expect(second).toMatchObject({ kind: "ran", refreshed: [] });
    expect(readCache("latest").metadata.last_updated).toBe("1998-09-02T12:00:00.000Z");
  });
});
