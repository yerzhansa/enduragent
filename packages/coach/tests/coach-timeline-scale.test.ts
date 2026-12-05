import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { performance } from "node:perf_hooks";
import { describe, expect, it } from "vitest";
import { createCoachTimelineRepository, runMigrations } from "@enduragent/kernel/store";
import { MIGRATIONS } from "@enduragent/kernel/store/migrations";
import { openSqliteStorage } from "@enduragent/kernel-node/sqlite";
import { importCoachTimeline } from "../src/coach-timeline/importer.js";
import { desktopDigest } from "../src/coach-timeline/legacy-files.js";

const TARGET_BYTES = 64 * 1024 * 1024;
const SEGMENT_TURNS = 2_000;
const CURRENT_SEGMENT_TURNS = 400;
const START_MS = Date.parse("1998-01-01T06:00:00.000Z");
const STEP_MS = 60_000;
const FILLER = "Steady endurance ride with two short climbs and a relaxed cooldown. ".repeat(4);

function writeSyntheticHome(home: string): { bytes: number; turns: number } {
  mkdirSync(join(home, "transcripts"), { recursive: true, mode: 0o700 });
  mkdirSync(join(home, "sessions"), { recursive: true, mode: 0o700 });
  const transcript: string[] = [];
  const turns: { athleteText: string; coachText: string; at: string }[] = [];
  let bytes = 0;
  let index = 0;
  while (bytes < TARGET_BYTES) {
    const at = new Date(START_MS + index * STEP_MS).toISOString();
    if (index > 0 && index % SEGMENT_TURNS === 0) {
      const boundary = JSON.stringify({
        version: 1,
        kind: "conversation-boundary",
        chatId: "desktop",
        resetId: index.toString(16).padStart(64, "0"),
        boundaryAt: at,
        reason: "explicit-reset",
      });
      transcript.push(boundary);
      bytes += boundary.length + 1;
      turns.length = 0;
    }
    const athleteText = `Ride ${index}: ${FILLER}`;
    const coachText = `Answer ${index}: ${FILLER}`;
    const line = JSON.stringify({
      version: 1,
      kind: "turn-completed",
      chatId: "desktop",
      turnId: `turn-${index}`,
      completedAt: at,
      athleteText,
      coachText,
    });
    transcript.push(line);
    turns.push({ athleteText, coachText, at });
    bytes += line.length + 1;
    index += 1;
  }
  writeFileSync(
    join(home, "transcripts", `${desktopDigest()}.jsonl`),
    `${transcript.join("\n")}\n`,
    {
      mode: 0o600,
    },
  );
  const session = turns
    .slice(-CURRENT_SEGMENT_TURNS)
    .flatMap((turn) => [
      JSON.stringify({
        role: "user",
        content: `${turn.athleteText}\nCurrent time: x`,
        ts: turn.at,
      }),
      JSON.stringify({ role: "assistant", content: turn.coachText, ts: turn.at }),
    ]);
  writeFileSync(join(home, "sessions", "desktop.jsonl"), `${session.join("\n")}\n`, {
    mode: 0o600,
  });
  return { bytes, turns: index };
}

describe.skipIf(process.env.COACH_TIMELINE_SCALE !== "1")("coach timeline import at scale", () => {
  it("moves a 64 MiB desktop transcript in under 10 seconds", async () => {
    const root = mkdtempSync(join(tmpdir(), "coach-timeline-scale-"));
    const home = join(root, "home");
    const store = openSqliteStorage(join(root, "store.sqlite"));
    try {
      const written = writeSyntheticHome(home);
      await runMigrations(store, MIGRATIONS);
      const repository = createCoachTimelineRepository(store);
      const started = performance.now();
      const state = await importCoachTimeline({
        root: home,
        platform: process.platform,
        repository,
        store,
        timezone: "Europe/Madrid",
        now: () => START_MS,
      });
      const elapsedMs = performance.now() - started;
      const fileBytes = statSync(join(home, "transcripts", `${desktopDigest()}.jsonl`)).size;
      process.stdout.write(
        `${JSON.stringify({
          fileBytes,
          turns: written.turns,
          elapsedMs: Math.round(elapsedMs),
          entries: await repository.countVisibleEntries(),
          uptime: execFileSync("uptime", { encoding: "utf8" }).trim(),
        })}\n`,
      );
      expect(state).toEqual({ status: "done" });
      expect(fileBytes).toBeGreaterThanOrEqual(TARGET_BYTES);
      expect(elapsedMs).toBeLessThan(10_000);
    } finally {
      await store.close();
      rmSync(root, { recursive: true, force: true });
    }
  }, 120_000);
});
