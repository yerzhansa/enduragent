import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { afterEach, describe, expect, it } from "vitest";

import { createFakeCodex, type FakeCodex } from "./helpers/fake-codex.js";

const execFileAsync = promisify(execFile);

let fake: FakeCodex | null = null;

afterEach(async () => {
  await fake?.cleanup();
  fake = null;
});

describe("createFakeCodex", () => {
  it("tracks concurrent spawns without NaN polls or argv index collisions", async () => {
    const staged = await createFakeCodex();
    fake = staged;

    expect(await staged.spawnCount()).toBe(0);

    const totalSpawns = 12;
    let running = true;
    const polledCounts: number[] = [];

    const poller = (async () => {
      while (running) {
        polledCounts.push(await staged.spawnCount());
      }
    })();

    try {
      await Promise.all(
        Array.from({ length: totalSpawns }, (_, run) =>
          execFileAsync(staged.binaryPath, ["--version", `run-${run}`]),
        ),
      );
    } finally {
      running = false;
      await poller;
    }

    expect(polledCounts.length).toBeGreaterThan(0);
    for (const count of polledCounts) {
      expect(Number.isInteger(count)).toBe(true);
      expect(count).toBeGreaterThanOrEqual(0);
      expect(count).toBeLessThanOrEqual(totalSpawns);
    }

    expect(await staged.spawnCount()).toBe(totalSpawns);

    const recordedRuns: string[] = [];
    for (let index = 0; index < totalSpawns; index += 1) {
      const argv = await staged.readArgv(index);
      expect(argv).toHaveLength(2);
      expect(argv[0]).toBe("--version");
      recordedRuns.push(argv[1] ?? "");
    }

    const expectedRuns = Array.from({ length: totalSpawns }, (_, run) => `run-${run}`).sort();
    expect(recordedRuns.sort()).toEqual(expectedRuns);
  });
});
