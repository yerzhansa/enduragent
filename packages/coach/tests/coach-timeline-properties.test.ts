import * as fc from "fast-check";
import { afterEach, describe, expect, it } from "vitest";
import {
  GetTimelinePageRpcResultSchema,
  MAX_TIMELINE_PAGE_RESPONSE_BYTES,
} from "@enduragent/coach-contract";
import {
  createCoachTimelineRepository,
  runMigrations,
  type CoachTimelineEntryDraft,
  type CoachTimelineRepository,
} from "@enduragent/kernel/store";
import { MIGRATIONS } from "@enduragent/kernel/store/migrations";
import { openSqliteStorage } from "@enduragent/kernel-node/sqlite";
import { canonicalJson } from "../src/coach-timeline/canonical-json.js";
import { readTimelinePage } from "../src/coach-timeline/timeline-page.js";

const ENCODER = new TextEncoder();
const stores: ReturnType<typeof openSqliteStorage>[] = [];

afterEach(async () => {
  for (const store of stores.splice(0)) await store.close();
});

function makeTurn(index: number, day: string, coachText: string): CoachTimelineEntryDraft {
  const hour = String(Math.floor(index / 60) % 24).padStart(2, "0");
  const minute = String(index % 60).padStart(2, "0");
  const completedAt = `${day}T${hour}:${minute}:00.000Z`;
  return {
    id: `prop-turn-${index}`,
    kind: "turn",
    occurredAtMs: Date.parse(completedAt),
    localDay: day,
    displayJson: JSON.stringify({
      version: 1,
      kind: "turn-completed",
      chatId: "desktop",
      turnId: `prop-turn-${index}`,
      completedAt,
      athleteText: `Prompt ${index}`,
      coachText,
    }),
    modelJson: null,
    modelTokens: 0,
    source: "live",
  };
}

async function openRepoWith(drafts: CoachTimelineEntryDraft[]): Promise<CoachTimelineRepository> {
  const store = openSqliteStorage(":memory:");
  stores.push(store);
  await runMigrations(store, MIGRATIONS);
  const repository = createCoachTimelineRepository(store);
  if (drafts.length > 0) await repository.insertEntries(drafts);
  return repository;
}

describe("packages/coach fast-check properties", () => {
  it("canonicalJson is invariant under object key permutation and idempotent on JSON values", () => {
    const entryArb = fc.uniqueArray(
      fc.tuple(
        fc.string({ minLength: 1, maxLength: 10 }),
        fc.oneof(fc.integer(), fc.string({ maxLength: 20 }), fc.boolean(), fc.constant(null)),
      ),
      { selector: ([k]) => k, minLength: 0, maxLength: 8 },
    );

    fc.assert(
      fc.property(entryArb, (entries) => {
        const forward = Object.fromEntries(entries);
        const reversed = Object.fromEntries([...entries].reverse());
        const nestedA = { z: forward, a: [reversed, forward] };
        const nestedB = { a: [forward, reversed], z: reversed };

        const jsonA = canonicalJson(nestedA);
        const jsonB = canonicalJson(nestedB);
        expect(jsonA).toBe(jsonB);
        expect(canonicalJson(JSON.parse(jsonA))).toBe(jsonA);
      }),
      { numRuns: 200 },
    );
  });

  it("readTimelinePage preserves order, byte budget, end flags, and exact traversal completeness", async () => {
    const timelineArb = fc.record({
      count: fc.integer({ min: 0, max: 18 }),
      limit: fc.integer({ min: 1, max: 6 }),
      payloadLen: fc.integer({ min: 10, max: 600 }),
    });

    await fc.assert(
      fc.asyncProperty(timelineArb, async ({ count, limit, payloadLen }) => {
        const drafts: CoachTimelineEntryDraft[] = [];
        for (let i = 0; i < count; i += 1) {
          const day = `1998-03-${String(1 + Math.floor(i / 4)).padStart(2, "0")}`;
          drafts.push(makeTurn(i, day, `R${i}:${"x".repeat(payloadLen)}`));
        }
        const repository = await openRepoWith(drafts);

        const visitedBackward: number[] = [];
        let cursor: number | null = null;
        let guard = 0;
        while (guard < count + 2) {
          guard += 1;
          const page = await readTimelinePage(repository, {
            anchor: cursor === null ? { kind: "latest" } : { kind: "before", seq: cursor },
            limit,
          });
          expect(GetTimelinePageRpcResultSchema.safeParse(page).success).toBe(true);
          expect(page.status).toBe("page");
          if (page.status !== "page") break;

          expect(ENCODER.encode(JSON.stringify(page)).byteLength).toBeLessThanOrEqual(
            MAX_TIMELINE_PAGE_RESPONSE_BYTES,
          );
          const seqs = page.items.map((item) => item.seq);
          for (let i = 1; i < seqs.length; i += 1) {
            expect(seqs[i]).toBeGreaterThan(seqs[i - 1]!);
          }
          visitedBackward.unshift(...seqs);
          if (page.reachedStart || seqs.length === 0) {
            expect(page.reachedStart).toBe(true);
            break;
          }
          cursor = seqs[0]!;
        }

        expect(visitedBackward.length).toBe(count);
        expect(new Set(visitedBackward).size).toBe(count);

        if (count > 0) {
          const midSeq = visitedBackward[Math.floor(count / 2)]!;
          const around = await readTimelinePage(repository, {
            anchor: { kind: "around", seq: midSeq },
            limit,
          });
          expect(around.status).toBe("page");
          if (around.status === "page") {
            const aroundSeqs = around.items.map((item) => item.seq);
            expect(aroundSeqs).toContain(midSeq);
            for (let i = 1; i < aroundSeqs.length; i += 1) {
              expect(aroundSeqs[i]).toBeGreaterThan(aroundSeqs[i - 1]!);
            }
          }
        }
      }),
      { numRuns: 30 },
    );
  });
});
