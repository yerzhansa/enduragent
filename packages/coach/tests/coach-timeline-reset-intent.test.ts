import { createHash } from "node:crypto";
import { appendFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createConversationStore } from "@enduragent/core";
import { createCoachTimelineRepository, runMigrations } from "@enduragent/kernel/store";
import { MIGRATIONS } from "@enduragent/kernel/store/migrations";
import { openSqliteStorage } from "@enduragent/kernel-node/sqlite";
import { importCoachTimeline } from "../src/coach-timeline/importer.js";
import { copyFixtureHome, fixtureRunsHere } from "./helpers/coach-timeline-homes.js";

const NOW = Date.parse("1998-04-01T07:00:00.000Z");
const DIGEST = createHash("sha256").update("desktop").digest("hex");
const RESET = {
  resetId: createHash("sha256").update("reset-left-pending").digest("hex"),
  chatId: "desktop",
  boundaryAt: "1998-03-15T04:00:00.000Z",
  reason: "stale-reset",
} as const;
const roots: string[] = [];
const stores: ReturnType<typeof openSqliteStorage>[] = [];

afterEach(async () => {
  for (const store of stores.splice(0)) await store.close();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function flushPendingMarkers(home: string): string[] {
  return readdirSync(join(home, "sessions")).filter((name) => name.includes(".flush-pending."));
}

function leaveResetPendingAfterItsBoundary(home: string): void {
  for (const marker of flushPendingMarkers(home)) rmSync(join(home, "sessions", marker));
  const transcripts = join(home, "transcripts");
  writeFileSync(
    join(transcripts, `${DIGEST}.reset-intent.json`),
    `${JSON.stringify({ version: 1, kind: "conversation-reset-intent", ...RESET })}\n`,
    { mode: 0o600 },
  );
  appendFileSync(
    join(transcripts, `${DIGEST}.jsonl`),
    `${JSON.stringify({
      version: 1,
      kind: "conversation-boundary",
      resetId: RESET.resetId,
      chatId: RESET.chatId,
      boundaryAt: RESET.boundaryAt,
      reason: RESET.reason,
    })}\n`,
  );
}

describe.runIf(fixtureRunsHere("three-conversations"))(
  "a home an older version left in the middle of a reset",
  () => {
    it("finishes the reset, then moves every turn and leaves the reset conversation to be flushed", async () => {
      const fixture = copyFixtureHome("three-conversations");
      roots.push(fixture.root);
      leaveResetPendingAfterItsBoundary(fixture.home);

      createConversationStore(fixture.home, 0, { platform: fixture.seed.platform });

      expect(
        readdirSync(join(fixture.home, "transcripts")).filter((name) =>
          name.endsWith(".reset-intent.json"),
        ),
      ).toEqual([]);
      expect(readdirSync(join(fixture.home, "sessions"))).not.toContain("desktop.jsonl");
      expect(flushPendingMarkers(fixture.home)).toEqual([
        `desktop.jsonl.flush-pending.${RESET.boundaryAt.replace(/:/g, "-")}.${RESET.resetId}`,
      ]);

      const store = openSqliteStorage(":memory:");
      stores.push(store);
      await runMigrations(store, MIGRATIONS);
      const repository = createCoachTimelineRepository(store);
      expect(
        await importCoachTimeline({
          root: fixture.home,
          platform: fixture.seed.platform,
          repository,
          store,
          timezone: fixture.seed.timezone,
          now: () => NOW,
        }),
      ).toEqual({ status: "done" });

      const turns = await repository.readEntriesFrom(1, ["turn", "turn-interrupted"]);
      expect(turns.map((turn) => turn.id).sort()).toEqual(
        [...fixture.golden.turns, ...fixture.golden.hiddenTurns].map((turn) => turn.id).sort(),
      );
      const firstOfResetConversation = await repository.readEntry("turn-c01");
      expect((await repository.readContextState())?.flushedThroughSeq).toBeLessThan(
        firstOfResetConversation?.seq ?? 0,
      );
    });
  },
);
