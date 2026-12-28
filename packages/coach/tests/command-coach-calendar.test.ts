import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  CoachAgent,
  bundledAcceptedCatalog,
  createCoachEngine,
  type Config,
} from "@enduragent/core";
import { cyclingSport } from "@enduragent/sport-cycling";

const CALENDAR_WRITES = cyclingSport.workoutPreparation?.replacesTools ?? [];
const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function config(dataSource: Config["dataSource"], apiKey: string): Config {
  const dataDir = mkdtempSync(join(tmpdir(), "command-coach-"));
  roots.push(dataDir);
  return {
    dataSource,
    telegram: { botToken: "" },
    dataDir,
    llm: { provider: "anthropic", model: "synthetic-model", apiKey: "sk-synthetic" },
    intervals: { apiKey, athleteId: "0" },
    session: {
      historyTokenBudgetRatio: 0.5,
      idleMinutes: 0,
      dailyResetHour: 0,
      resetArchiveRetentionDays: 0,
      timezone: "UTC",
    },
    contextWindowTokens: 100_000,
  };
}

const unusedReader = async () => {
  throw new Error("This test reads no training data.");
};

describe("a Coach that a command starts", () => {
  it.each([
    {
      command: "tools/seed-usage-ledger.ts, with a real intervals.icu key",
      start: (onToolsAssembled: (names: readonly string[]) => void) =>
        new CoachAgent(cyclingSport, config("platform", "made-up-key"), {
          catalog: bundledAcceptedCatalog(),
          onToolsAssembled,
        }),
    },
    {
      command: "the season review, with stored data",
      start: (onToolsAssembled: (names: readonly string[]) => void) =>
        createCoachEngine(cyclingSport, config("store", ""), {
          athleteData: {
            getAthlete: unusedReader,
            listWellness: unusedReader,
            listActivities: unusedReader,
            getActivity: unusedReader,
            getStreams: unusedReader,
            listCalendar: unusedReader,
            freshness: () => undefined,
          },
          catalog: bundledAcceptedCatalog(),
          onToolsAssembled,
        }),
    },
  ])("reads training data and cannot write to the calendar: $command", ({ start }) => {
    let names: readonly string[] = [];
    start((assembled) => {
      names = assembled;
    });

    expect(names).toContain("intervals_fetch_activities");
    expect(CALENDAR_WRITES).toHaveLength(4);
    expect(names.filter((name) => CALENDAR_WRITES.includes(name))).toEqual([]);
  });
});
