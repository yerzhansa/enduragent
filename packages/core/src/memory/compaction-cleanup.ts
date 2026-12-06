import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { atomicWriteFileSync } from "../io/atomic-write-file-sync.js";
import { UNKNOWN_PROVENANCE, type SourceProvenance } from "../provenance.js";
import { COMPACTION_SUMMARY_END_MARKER, COMPACTION_SUMMARY_MARKER } from "./compaction-note.js";
import { ProvenanceMetadata } from "./provenance-metadata.js";

const DAILY_NOTE = /^(\d{4}-\d{2}-\d{2})\.md$/u;

export interface CompactionCleanupOptions {
  readonly platform?: NodeJS.Platform;
  readonly includeDate: (date: string) => boolean;
}

function keptLineIndexes(lines: readonly string[]): number[] {
  const kept: number[] = [];
  let inSummary = false;
  lines.forEach((line, index) => {
    const trimmed = line.trimEnd();
    if (trimmed === COMPACTION_SUMMARY_MARKER) {
      inSummary = true;
      return;
    }
    if (inSummary && trimmed === COMPACTION_SUMMARY_END_MARKER) {
      inSummary = false;
      return;
    }
    if (inSummary && /^#{1,3} /u.test(line)) inSummary = false;
    if (!inSummary) kept.push(index);
  });
  return kept;
}

export function removeCompactionSummaries(
  dataDir: string,
  options: CompactionCleanupOptions,
): number {
  const memoryDir = join(dataDir, "memory");
  if (!existsSync(memoryDir)) return 0;
  const platform = options.platform ?? process.platform;
  const provenance = new ProvenanceMetadata(memoryDir, { platform });
  let rewritten = 0;
  for (const name of readdirSync(memoryDir).sort()) {
    const date = DAILY_NOTE.exec(name)?.[1];
    if (date === undefined || !options.includeDate(date)) continue;
    const path = join(memoryDir, name);
    const text = readFileSync(path, "utf8");
    const lines = text.split("\n");
    const kept = keptLineIndexes(lines);
    if (kept.length === lines.length) continue;
    const keptLines = kept.map((index) => lines[index] ?? "");
    const next = keptLines.join("\n");
    const fileMatches = provenance.matches(`daily:${date}`, text);
    const writes: { key: string; content: string; provenance: SourceProvenance }[] = [
      { key: `daily:${date}`, content: next, provenance: provenance.read(`daily:${date}`, text) },
      ...kept.map((oldIndex, newIndex) => ({
        key: `daily-line:${date}:${newIndex}`,
        content: lines[oldIndex] ?? "",
        provenance: fileMatches
          ? provenance.read(`daily-line:${date}:${oldIndex}`, lines[oldIndex] ?? "")
          : UNKNOWN_PROVENANCE,
      })),
    ];
    const removedKeys = lines
      .slice(keptLines.length)
      .map((_, offset) => `daily-line:${date}:${keptLines.length + offset}`);
    provenance.replaceMany(writes, removedKeys);
    atomicWriteFileSync(path, next, { platform });
    rewritten += 1;
  }
  return rewritten;
}
