import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Memory } from "../../core/src/memory/store.js";
import {
  API_KEY,
  chatThrough,
  CLAUDE_CLI,
  CODEX_API,
  CODEX_APP,
  type ChatRoute,
} from "./helpers/coach-routes.js";
import { FLUSH_ROUTES } from "./helpers/flush-routes.js";
import {
  cutTheShownTextAt,
  FILLER,
  flushThrough,
  HISTORY,
  linesShownOf,
  MEDICAL,
  rides,
  saveBeforeASummary,
  saveTo,
} from "./helpers/long-memory.js";
import { linesStoredIn, RepeatingAi, type ScriptOfTheAi } from "./helpers/repeating-ai.js";

vi.mock("../src/agent/codex/responses.js", () => ({ codexResponses: vi.fn() }));

const GOALS = "goals";
const ASTHMA = "- Asthma, uses an inhaler before hard rides";
const BACK = "- Lower back hurts on long climbs";
const SEND_ONLY_WHAT_IS_NEW =
  "send only what is new or changed, and do not copy or re-word stored notes";
const INCLUDE_ALL_FACTS = "include ALL current facts";

let root: string;
let memory: Memory;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "added-saves-"));
  memory = new Memory(root);
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
  vi.restoreAllMocks();
});

const chat = (route: ChatRoute, script: ScriptOfTheAi = { saves: [] }): Promise<string> =>
  chatThrough(
    route,
    { root, memory },
    new RepeatingAi(memory, { ...script, saveInput: { type: "memory" } }),
  );

function sectionsNamedAsAdded(instructions: string): string[] {
  const names = /^A save to one of these sections is added .*: (.+)\.$/mu.exec(instructions)?.[1];
  return names?.split(", ") ?? [];
}

describe.each([
  { ...CODEX_APP, count: 500 },
  { ...CLAUDE_CLI, count: 900 },
])("the instructions of a reply through $route", ({ count, ...route }) => {
  it("name the sections whose save is added, and not the section that they show in full", async () => {
    memory.writeSection(MEDICAL, ASTHMA);
    memory.writeSection(HISTORY, rides(count).join("\n"));
    memory.writeSection(GOALS, rides(count).join("\n"));

    const instructions = await chat(route);

    expect(instructions).toContain(ASTHMA);
    expect(sectionsNamedAsAdded(instructions).sort()).toEqual([HISTORY, GOALS].sort());
    expect(instructions).toContain(SEND_ONLY_WHAT_IS_NEW);
  });

  it("name no section when a short memory is shown in full", async () => {
    memory.writeSection(MEDICAL, ASTHMA);
    memory.writeSection(HISTORY, BACK);

    const instructions = await chat(route);

    expect(sectionsNamedAsAdded(instructions)).toEqual([]);
    expect(instructions).not.toContain(SEND_ONLY_WHAT_IS_NEW);
  });
});

describe.each([
  { ...CODEX_APP, counts: [215, 220, 225, 230, 235, 240, 245, 250] },
  { ...CLAUDE_CLI, counts: [780, 800, 820, 840, 1_120] },
])("a save through $route that holds only a new fact", ({ counts, ...route }) => {
  it("takes no line out of a section that the instructions named, at each size near the limit", async () => {
    const seen = new Set<string>();
    for (const count of counts) {
      const lines = rides(count);
      memory.writeSection(HISTORY, lines.join("\n"));
      const save = { section: HISTORY, fact: BACK, dropsWhatItSaw: true };
      const ai = new RepeatingAi(memory, {
        firstMessages: [[{ name: "memory_read", input: {} }]],
        saves: [save],
        saveInput: { type: "memory" },
      });

      const instructions = await chatThrough(route, { root, memory }, ai);

      const isNamed = sectionsNamedAsAdded(instructions).includes(HISTORY);
      const isReadInFull = lines.every((line) => ai.answers[0]?.includes(line));
      seen.add(`${isNamed ? "named" : "not named"}, ${isReadInFull ? "read in full" : "cut"}`);
      if (isNamed) {
        expect(linesStoredIn(memory, HISTORY)).toEqual(expect.arrayContaining([...lines, BACK]));
      }
    }
    expect([...seen]).toEqual(expect.arrayContaining(["not named, read in full", "named, cut"]));
    expect([...seen]).toContain("named, read in full");
  });
});

it.each([API_KEY, CODEX_API])(
  "the instructions through $route name no section, because a cut section can be shown and replaced",
  async (route) => {
    memory.writeSection(HISTORY, rides(300).join("\n"));
    memory.writeSection(GOALS, rides(600).join("\n"));

    const instructions = await chat(route);

    expect(sectionsNamedAsAdded(instructions)).toEqual([]);
    expect(instructions).not.toContain(SEND_ONLY_WHAT_IS_NEW);
  },
);

describe.each(FLUSH_ROUTES)("the request of a save before a summary, through $route", (path) => {
  const request = async (): Promise<string> =>
    (await saveBeforeASummary(path.llmFor, memory, HISTORY, [[BACK]])).prompt;
  const lineAbout = (prompt: string, start: string): string =>
    prompt.split("\n").find((line) => line.startsWith(start)) ?? "";

  it("tells apart a section that it shows in full, one that was cut and one that it does not show", async () => {
    memory.writeSection(MEDICAL, ASTHMA);
    memory.writeSection(FILLER, "");
    memory.writeSection(HISTORY, ["- Two knees", ...rides(5)].join("\n"));
    memory.writeSection(GOALS, "- Ride 200 km");
    cutTheShownTextAt(memory, "- 3: ");

    const prompt = await request();

    const cut = lineAbout(prompt, `- Only the start is shown: ${HISTORY}. `);
    const added = lineAbout(prompt, `- Not shown at all: ${GOALS}. `);
    expect(prompt).toContain(ASTHMA);
    expect(prompt).toContain(INCLUDE_ALL_FACTS);
    expect(cut).toContain("ALL facts that you see there and that still hold");
    expect(cut).not.toContain(SEND_ONLY_WHAT_IS_NEW);
    expect(added).toContain(SEND_ONLY_WHAT_IS_NEW);
  });

  it("loses no fact of the three kinds when the AI sends exactly what the text asks for", async () => {
    const history = ["- Two knees", ...rides(5)];
    memory.writeSection(MEDICAL, ASTHMA);
    memory.writeSection(FILLER, "");
    memory.writeSection(HISTORY, history.join("\n"));
    memory.writeSection(GOALS, "- Ride 200 km");
    cutTheShownTextAt(memory, "- 3: ");
    let prompt = "";
    const whatTheTextAsksFor = (section: string, newFact: string): string[] => {
      const exception = prompt.split("\n").find((line) => line.includes(`: ${section}. A save`));
      const asksForNewOnly = exception?.includes(SEND_ONLY_WHAT_IS_NEW) === true;
      return asksForNewOnly ? [newFact] : [...linesShownOf(section, prompt), newFact];
    };
    const news = [
      [MEDICAL, "- Low iron"],
      [HISTORY, BACK],
      [GOALS, "- Ride up a mountain"],
    ] as const;
    let isSaved = false;
    const obedientAi = {
      sessionIsShortened: () => false,
      read: () => undefined,
      write: () => {
        if (isSaved) return [];
        isSaved = true;
        return news.map(([section, fact]) => saveTo(section, whatTheTextAsksFor(section, fact)));
      },
    };

    const { writes } = await flushThrough(path.llmFor(obedientAi), memory, (text) => {
      prompt = text;
    });

    expect(writes).toBe(3);
    expect(linesShownOf(MEDICAL, prompt)).toEqual([ASTHMA]);
    expect(linesShownOf(HISTORY, prompt)).toEqual(history.slice(0, 3));
    expect(linesShownOf(GOALS, prompt)).toEqual([]);
    expect(linesStoredIn(memory, MEDICAL)).toEqual([ASTHMA, "- Low iron"]);
    expect(linesStoredIn(memory, HISTORY)).toEqual(expect.arrayContaining([...history, BACK]));
    expect(linesStoredIn(memory, GOALS)).toEqual(
      expect.arrayContaining(["- Ride 200 km", "- Ride up a mountain"]),
    );
  });

  it("asks for all facts of each section when the whole memory is shown", async () => {
    memory.writeSection(MEDICAL, ASTHMA);

    const prompt = await request();

    expect(prompt).toContain(INCLUDE_ALL_FACTS);
    expect(prompt).not.toContain("Only the start is shown");
    expect(prompt).not.toContain("Not shown at all");
  });
});
