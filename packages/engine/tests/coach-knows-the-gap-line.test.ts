import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Memory } from "../../core/src/memory/store.js";
import { morningCheckPrompt } from "../src/morning-check-prompt.js";
import { weekReviewPrompt } from "../src/week-review-prompt.js";
import { API_KEY, chatThrough, CLAUDE_CLI, CODEX_API, CODEX_APP } from "./helpers/coach-routes.js";
import { FLUSH_ROUTES } from "./helpers/flush-routes.js";
import { cutTheShownTextAt, FILLER, MEDICAL, saveBeforeASummary } from "./helpers/long-memory.js";
import { linesStoredIn, RepeatingAi } from "./helpers/repeating-ai.js";

vi.mock("../src/agent/codex/responses.js", () => ({ codexResponses: vi.fn() }));

const ALLERGY = "Must not take:";
const TAKES_NOW = Array.from(
  { length: 8 },
  (_, at) => `Medicine ${at + 1}, one in the morning and one in the evening`,
);

let root: string;
let memory: Memory;
let gapLine: string;

async function saveWithTheCutAt(
  text: string,
  flushRoute: (typeof FLUSH_ROUTES)[number] = FLUSH_ROUTES[0],
): Promise<string> {
  cutTheShownTextAt(memory, text);
  const { prompt } = await saveBeforeASummary(flushRoute.llmFor, memory, MEDICAL, [["Low iron"]]);
  return prompt;
}

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), "knows-the-gap-line-"));
  memory = new Memory(root);
  vi.spyOn(console, "warn").mockImplementation(() => {});
  memory.writeSection(FILLER, "");
  memory.writeSection(MEDICAL, [ALLERGY, "Aspirin", "Takes now", ...TAKES_NOW].join("\n"));
  await saveWithTheCutAt(TAKES_NOW[7] ?? "");
  const lines = linesStoredIn(memory, MEDICAL);
  gapLine = lines[lines.indexOf(ALLERGY) + 1] ?? "";
  memory.writeSection(FILLER, "");
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
  vi.restoreAllMocks();
});

function expectToSayWhatTheGapLineMeans(request: string): void {
  const sentence = request.split("\n").find((line) => line.includes(`The line "${gapLine}"`));
  expect(sentence).toContain("the name above it may not belong to the notes below it");
  expect(sentence).toContain("do not assume that it does");
  expect(sentence).toContain("keep the line when you copy these notes");
  expect(sentence).toMatch(/does harm, as with medicines or injuries, ask the athlete before/u);
}

describe.each([API_KEY, CODEX_API, CODEX_APP, CLAUDE_CLI])(
  "a request that shows the notes, through $route",
  (route) => {
    it.each([
      { chat: "the coach's chat", chatId: "chat-1" },
      { chat: "the chat about a new Plan", chatId: "plan:1" },
    ])("says what the gap line means, in $chat", async ({ chatId }) => {
      const ai = new RepeatingAi(memory, { saves: [] });

      const instructions = await chatThrough(route, { root, memory }, ai, chatId);

      expect(instructions).toContain(`${ALLERGY}\n${gapLine}\n`);
      expectToSayWhatTheGapLineMeans(instructions);
    });
  },
);

it.each(FLUSH_ROUTES)(
  "the request of the save before a summary says what the gap line means, through $route",
  async (route) => {
    const prompt = await saveWithTheCutAt(TAKES_NOW[7] ?? "", route);

    expect(prompt).toContain(`${ALLERGY}\n${gapLine}\n`);
    expectToSayWhatTheGapLineMeans(prompt);
  },
);

const NOT_KNOWN = { today: null, usual: null };
const ENGLISH = { language: "en", source: "preference", locale: "en-US" } as const;

it.each([
  {
    card: "Morning check",
    write: (notes: string) =>
      morningCheckPrompt(
        {
          today: "1998-07-02",
          workout: { name: "Easy ride", durationS: 3_600 },
          facts: {
            hrvMs: NOT_KNOWN,
            sleepS: NOT_KNOWN,
            form: NOT_KNOWN,
            restingHeartRateBpm: NOT_KNOWN,
          },
          recentLoad: [],
        },
        notes,
        ENGLISH,
      ),
  },
  {
    card: "Week review",
    write: (notes: string) =>
      weekReviewPrompt(
        {
          week: 1,
          startDate: "1998-06-29",
          endDate: "1998-07-05",
          facts: {
            workoutsDone: 0,
            workoutsCounted: 0,
            riddenS: 0,
            plannedS: 0,
            load: null,
            formFirstDay: null,
            formLastDay: null,
          },
          workouts: [],
          nextWeek: [],
        },
        notes,
        ENGLISH,
      ),
  },
])("the request for the $card says what the gap line means", ({ write }) => {
  const { system, prompt } = write(memory.getContext());

  expect(prompt).toContain(gapLine);
  expectToSayWhatTheGapLineMeans(system);
});
