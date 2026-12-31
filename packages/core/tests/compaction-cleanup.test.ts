import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { removeCompactionSummaries } from "../src/memory/compaction-cleanup.js";
import { formatCompactionNote } from "../src/memory/compaction-note.js";
import { ProvenanceMetadata } from "../src/memory/provenance-metadata.js";
import { Memory } from "../src/memory/store.js";
import { UNKNOWN_PROVENANCE } from "../src/provenance.js";

const TODAY = "1998-09-08";
const OLD = "1998-05-01";
const GARMIN = { garmin: true, nonGarmin: false, unknown: false };

describe("removeCompactionSummaries", () => {
  let dataDir: string;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(`${TODAY}T12:00:00Z`));
    dataDir = mkdtempSync(join(tmpdir(), "compaction-cleanup-"));
  });

  afterEach(() => {
    vi.useRealTimers();
    rmSync(dataDir, { recursive: true, force: true });
  });

  it("removes summary blocks in chosen notes and keeps the provenance of the lines left", () => {
    const memory = new Memory(dataDir);
    memory.appendDailyNote("Felt rested.", TODAY, GARMIN);
    memory.appendDailyNote(formatCompactionNote("## Status\nOld talk."), TODAY, UNKNOWN_PROVENANCE);
    memory.appendDailyNote("Knee felt fine.", TODAY, GARMIN);
    memory.appendDailyNote(formatCompactionNote("Older talk."), OLD, UNKNOWN_PROVENANCE);
    memory.appendDailyNote("Long ride.", OLD, GARMIN);

    expect(removeCompactionSummaries(dataDir, { includeDate: (date) => date === TODAY })).toBe(1);

    const fresh = new Memory(dataDir);
    expect(readFileSync(join(dataDir, "memory", `${TODAY}.md`), "utf8")).toBe(
      "Felt rested.\nKnee felt fine.",
    );
    expect(fresh.getContextWithProvenance()).toEqual({
      text: "## Today's Notes\nFelt rested.\nKnee felt fine.",
      provenance: GARMIN,
    });
    expect(fresh.readDailyNotes(OLD)).toContain("### Compaction summary");

    expect(removeCompactionSummaries(dataDir, { includeDate: () => true })).toBe(1);
    expect(fresh.readDailyNotes(OLD)).toBe("Long ride.");
    expect(removeCompactionSummaries(dataDir, { includeDate: () => true })).toBe(0);
  });

  it("forgets the source of a line number that the shorter note no longer has", () => {
    const memory = new Memory(dataDir);
    memory.appendDailyNote(formatCompactionNote("Old talk."), TODAY, UNKNOWN_PROVENANCE);
    memory.appendDailyNote("Knee felt fine.", TODAY, GARMIN);
    const lastLine = memory.readDailyNotes(TODAY).split("\n").length - 1;
    const knowsLine = (index: number) =>
      new ProvenanceMetadata(join(dataDir, "memory")).matches(
        `daily-line:${TODAY}:${index}`,
        "Knee felt fine.",
      );
    expect([knowsLine(0), knowsLine(lastLine)]).toEqual([false, true]);

    expect(removeCompactionSummaries(dataDir, { includeDate: () => true })).toBe(1);

    expect([knowsLine(0), knowsLine(lastLine)]).toEqual([true, false]);
  });

  it("returns zero when the memory folder does not exist", () => {
    expect(removeCompactionSummaries(join(dataDir, "missing"), { includeDate: () => true })).toBe(
      0,
    );
  });
});
