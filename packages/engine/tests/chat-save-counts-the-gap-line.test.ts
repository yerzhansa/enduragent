import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Memory } from "../../core/src/memory/store.js";
import { API_KEY, chatThrough, CLAUDE_CLI, CODEX_API, CODEX_APP } from "./helpers/coach-routes.js";
import { HISTORY, saveTo } from "./helpers/long-memory.js";
import { linesStoredIn, RepeatingAi } from "./helpers/repeating-ai.js";

vi.mock("../src/agent/codex/responses.js", () => ({ codexResponses: vi.fn() }));

const GAP = "Some lines are left out here, so the name above may not fit the lines below.";
const NEW = "Low iron";
const NAME = "Must not take:";
const MEDICINES = ["Ramipril", "Cetirizine", "Omeprazole"];
const STORED = [NAME, GAP, ...MEDICINES];

let root: string;
let memory: Memory;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "chat-gap-line-"));
  memory = new Memory(root);
  vi.spyOn(console, "warn").mockImplementation(() => {});
  memory.writeSection(HISTORY, STORED.join("\n"));
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
  vi.restoreAllMocks();
});

describe.each([API_KEY, CODEX_API, CODEX_APP, CLAUDE_CLI])(
  "a save in Chat that repeats stored notes which it did not read, through $route",
  (route) => {
    async function saveWithoutReading(lines: readonly string[]): Promise<string> {
      const ai = new RepeatingAi(memory, {
        saves: [],
        firstMessages: [[saveTo(HISTORY, lines)]],
      });
      await chatThrough(route, { root, memory }, ai);
      return ai.answers.join("\n");
    }

    it("replaces them when the line about left out lines is repeated too", async () => {
      const sent = [...STORED, NEW];

      expect(await saveWithoutReading(sent)).toMatch(/saved\W+true/u);

      expect(linesStoredIn(memory, HISTORY)).toEqual(sent);
    });

    it("is refused when only the line about left out lines is missing", async () => {
      expect(await saveWithoutReading([NAME, ...MEDICINES, NEW])).toMatch(/saved\W+false/u);

      expect(linesStoredIn(memory, HISTORY)).toEqual(STORED);
    });
  },
);
