import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createCoachEngine } from "../src/agent/coach-engine.js";
import { bundledAcceptedCatalog } from "../src/model-catalog.js";
import { baseAgentConfig } from "../../engine/tests/helpers/base-agent-config.js";

const sport = {
  id: "cycling",
  soul: "",
  skills: {},
  sessionClusterGapMinutes: 30,
  memorySections: [],
  mustPreserveTokens: [],
  intervalsActivityTypes: [],
  athleteProfileSchema: {},
  tools: () => [],
} as never;

describe("createCoachEngine data source", () => {
  it("fails store mode before engine startup when no reader was prepared", () => {
    const dataDir = mkdtempSync(join(tmpdir(), "coach-engine-data-source-"));
    try {
      const config = { ...baseAgentConfig(dataDir), dataSource: "store" as const };
      expect(() =>
        createCoachEngine(sport, config, { catalog: bundledAcceptedCatalog() }),
      ).toThrow(
        "Store data source requires an athlete data reader.",
      );
    } finally {
      rmSync(dataDir, { recursive: true, force: true });
    }
  });
});
