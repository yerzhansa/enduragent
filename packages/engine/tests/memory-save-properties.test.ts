import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as fc from "fast-check";
import { describe, expect, it, vi } from "vitest";
import { Memory } from "../../core/src/memory/store.js";
import { FLUSH_ROUTES } from "./helpers/flush-routes.js";
import {
  cutTheShownTextAt,
  FILLER,
  HISTORY,
  MEDICAL,
  saveBeforeASummary,
  saveTo,
  replyThrough,
} from "./helpers/long-memory.js";
import { replyThroughCodexApp } from "./helpers/scripted-cli-programs.js";

vi.mock("../src/agent/codex/responses.js", () => ({ codexResponses: vi.fn() }));

const SEEDS = [586, 604];
const RUNS = 60;
const TIMEOUT_MS = 60_000;
const NAMES = ["Left knee", "Right knee", "Now", "Healed"] as const;
const FACTS = ["hurts", "fine", "swollen", "scan ok", "pills"] as const;
const MARKER_OF_TODAY = /^### Added \d{4}-\d{2}-\d{2}\n/u;
const MARKER = /^### (?:Added \d{4}-\d{2}-\d{2}|Earlier notes)$/u;
const rides = (count: number): string =>
  [
    "### Rides",
    ...Array.from({ length: count }, (_, ride) => `- ${ride}: steady legs all the way`),
  ].join("\n");
const STORED_RIDES = rides(400);
const COPIED_RIDES = rides(40);

const group = fc.record({
  name: fc.constantFrom(...NAMES),
  style: fc.constantFrom("heading", "label", "bold", "item"),
  facts: fc.array(fc.constantFrom(...FACTS), { minLength: 1, maxLength: 3 }),
  isList: fc.boolean(),
});
const topFacts = fc.array(fc.constantFrom(...FACTS), { maxLength: 2 });
const notes = fc
  .record({ top: topFacts, groups: fc.array(group, { minLength: 1, maxLength: 3 }) })
  .map(({ top, groups }) =>
    [
      ...top.map((fact) => `- ${fact}`),
      ...groups.flatMap(({ name, style, facts, isList }) => [
        { heading: `### ${name}`, label: `${name}:`, bold: `**${name}**`, item: `- ${name}` }[
          style
        ],
        ...facts.map((fact) => (isList ? `- ${fact}` : fact)),
      ]),
    ].join("\n"),
  );

function factsWithTheirNames(text: string): string[] {
  let name = "";
  return text.split("\n").flatMap((line) => {
    const words = line.replace(/^(?:### |- )|\*\*|:$/gu, "").trim();
    if (MARKER.test(line)) name = "";
    else if ((NAMES as readonly string[]).includes(words)) name = words;
    else if ((FACTS as readonly string[]).includes(words)) return [`${name}: ${words}`];
    return [];
  });
}

const bodyOf = (memory: Memory, section: string): string =>
  (memory.readSection(section) ?? "").replace(/^_updated: .*\n/u, "").trimEnd();

async function inAMemory(run: (memory: Memory) => Promise<void>): Promise<void> {
  const root = mkdtempSync(join(tmpdir(), "save-properties-"));
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  try {
    await run(new Memory(root));
  } finally {
    warn.mockRestore();
    rmSync(root, { recursive: true, force: true });
  }
}

const throughTheCodexApp = {
  run: (reply: Parameters<typeof replyThroughCodexApp>[0]) =>
    replyThroughCodexApp(reply, "0.146.0", 12_000),
};

describe("a save to a section that is too long to show in Chat", () => {
  it(
    "keeps the stored text byte for byte, and each new fact under its name",
    async () => {
      const saves = fc.array(fc.record({ text: notes, isLong: fc.boolean() }), {
        minLength: 2,
        maxLength: 2,
      });
      const property = fc.asyncProperty(notes, saves, async (stored, sentInOrder) => {
        await inAMemory(async (memory) => {
          memory.writeSection(HISTORY, `${stored}\n${STORED_RIDES}`);
          for (const { text, isLong } of sentInOrder) {
            const sent = isLong ? `${text}\n${COPIED_RIDES}` : text;
            const before = bodyOf(memory, HISTORY);
            const old = MARKER.test(before.split("\n")[0] ?? "")
              ? before
              : `### Earlier notes\n${before}`;
            const isRetry = old.replace(MARKER_OF_TODAY, "").startsWith(`${sent}\n### `);

            await replyThrough(throughTheCodexApp, memory, [[saveTo(HISTORY, [sent])]]);

            const after = bodyOf(memory, HISTORY);
            expect(after.replace(MARKER_OF_TODAY, "")).toBe(
              isRetry ? old.replace(MARKER_OF_TODAY, "") : `${sent}\n${old}`,
            );
            expect(factsWithTheirNames(after)).toEqual(
              expect.arrayContaining(factsWithTheirNames(sent)),
            );
          }
        });
      });
      for (const seed of SEEDS) await fc.assert(property, { seed, numRuns: RUNS });
    },
    TIMEOUT_MS,
  );
});

describe.each(FLUSH_ROUTES)("the memory save before a summary, through $route", ({ llmFor }) => {
  it(
    "ends each save of a cut section with the same part, and keeps each fact that it did not show",
    async () => {
      const property = fc.asyncProperty(notes, notes, notes, async (hidden, first, second) => {
        await inAMemory(async (memory) => {
          const shown = "### Shown\n- Two knees";
          const store = (): void => {
            memory.writeSection(FILLER, "");
            memory.writeSection(MEDICAL, `${shown}\n### Cut\n${hidden}`);
            cutTheShownTextAt(memory, "### Cut");
          };
          const kept = `### Earlier notes\n### Cut\n${hidden}`;

          for (const saves of [[[first]], [[first], [second]]]) {
            store();
            await saveBeforeASummary(llmFor, memory, MEDICAL, saves);

            const after = bodyOf(memory, MEDICAL);
            const last = saves.at(-1)?.[0] ?? "";
            expect(after).toBe(`${last}\n${kept}`);
            expect(factsWithTheirNames(after)).toEqual(
              expect.arrayContaining([
                ...factsWithTheirNames(hidden),
                ...factsWithTheirNames(last),
              ]),
            );
          }
        });
      });
      for (const seed of SEEDS) await fc.assert(property, { seed, numRuns: RUNS / 2 });
    },
    TIMEOUT_MS,
  );
});
