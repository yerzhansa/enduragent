import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Memory } from "../../core/src/memory/store.js";
import type { TurnContext } from "../src/agent/turn-context.js";
import {
  API_KEY,
  chatThrough,
  CLAUDE_CLI,
  CODEX_API,
  CODEX_APP,
  type ChatRoute,
} from "./helpers/coach-routes.js";
import { FLUSH_ROUTES } from "./helpers/flush-routes.js";
import { HISTORY, MEDICAL, rides, saveBeforeASummary, saveTo } from "./helpers/long-memory.js";
import { linesStoredIn, RepeatingAi } from "./helpers/repeating-ai.js";

vi.mock("../src/agent/codex/responses.js", () => ({ codexResponses: vi.fn() }));

const LIMIT = 60_000;
const BACK = "- Lower back hurts on long climbs";
const LONG = rides(1_400);

let root: string;
let memory: Memory;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "size-limit-"));
  memory = new Memory(root);
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
  vi.restoreAllMocks();
});

function storeALongSection(section: string): void {
  memory.writeSection(section, LONG.join("\n"));
  expect(JSON.stringify(memory.readSection(section)).length).toBeGreaterThan(LIMIT);
}

async function chat(
  route: ChatRoute,
  firstMessages: ConstructorParameters<typeof RepeatingAi>[1]["firstMessages"],
): Promise<{ answers: readonly string[]; turn: TurnContext; instructions: string }> {
  const ai = new RepeatingAi(memory, { saves: [], firstMessages });
  const turns: TurnContext[] = [];
  const watched: ChatRoute = {
    ...route,
    answer: (model, opts, read) => {
      turns.push(opts.context as TurnContext);
      return route.answer(model, opts, read);
    },
  };
  const instructions = await chatThrough(watched, { root, memory }, ai);
  return { answers: ai.answers, turn: turns[0]!, instructions };
}

function expectRefusals(answers: readonly string[], count: number): void {
  expect(answers).toHaveLength(count);
  for (const answer of answers) {
    expect(answer).toMatch(/saved\W+false/u);
    expect(answer).toContain("cannot be shown here in full");
    expect(answer).toContain("Save the new fact with type='daily'");
    expect(answer.length).toBeLessThan(500);
  }
}

describe.each([API_KEY, CODEX_API, CODEX_APP, CLAUDE_CLI])(
  "a save in Chat through $route",
  (route) => {
    it.each([
      { kind: "a section that is never in the instructions", section: HISTORY },
      { kind: "a section that was cut in the instructions", section: MEDICAL },
    ])("to $kind is refused from 60,000 characters on, each time", async ({ section }) => {
      storeALongSection(section);
      const save = [saveTo(section, [BACK])];

      const { answers, turn, instructions } = await chat(route, [save, save]);

      expectRefusals(answers, 2);
      expect(linesStoredIn(memory, section)).toEqual(LONG);
      expect(turn.turnWrites).toEqual({ writesCommitted: 0, notesSaved: 0 });
      expect(instructions).toContain(section);
      expect(instructions).not.toContain("# Sections That Are Only Added To");
    });

    it("never grows a section past 60,000 characters", async () => {
      const stored = rides(1_100);
      memory.writeSection(HISTORY, stored.join("\n"));
      const save = saveTo(HISTORY, rides(300, "- Copy"));

      const { answers, turn } = await chat(route, [[save, save]]);

      expectRefusals(answers.slice(-1), 1);
      expect(linesStoredIn(memory, HISTORY)).toEqual(stored);
      expect(turn.turnWrites).toEqual({ writesCommitted: 0, notesSaved: 0 });
    });

    it("can go to the notes of today instead, and then counts as saved", async () => {
      storeALongSection(HISTORY);
      const daily = { name: "memory_write", input: { type: "daily", content: BACK } };

      const { answers, turn } = await chat(route, [[saveTo(HISTORY, [BACK])], [daily]]);

      expect(answers[1]).toMatch(/saved\W+true/u);
      expect(memory.getContext()).toContain(BACK);
      expect(turn.turnWrites).toMatchObject({ writesCommitted: 1, notesSaved: 1 });
    });
  },
);

describe.each(FLUSH_ROUTES)("the memory save before a summary, through $route", ({ llmFor }) => {
  it("has no size limit: it adds to a section of more than 60,000 characters", async () => {
    storeALongSection(HISTORY);

    const { writes } = await saveBeforeASummary(llmFor, memory, HISTORY, [[...LONG, BACK]]);

    expect(writes).toBe(1);
    expect(linesStoredIn(memory, HISTORY)).toEqual(expect.arrayContaining([...LONG, BACK]));
    expect(JSON.stringify(memory.readSection(HISTORY)).length).toBeGreaterThan(LIMIT);
  });
});
