import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cyclingSport } from "@enduragent/sport-cycling";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Memory } from "../../core/src/memory/store.js";
import { CoachAgent } from "../src/agent/coach-agent.js";
import type { GenerateOpts, GenerateResult } from "../src/llm-types.js";
import { baseAgentConfig } from "./helpers/base-agent-config.js";
import { FLUSH_ROUTES } from "./helpers/flush-routes.js";
import {
  cutTheShownTextAt,
  FILLER,
  MEDICAL,
  PROGRAMS,
  replyThrough,
  rides,
  saveBeforeASummary,
  saveTo,
} from "./helpers/long-memory.js";
import { RepeatingAi } from "./helpers/repeating-ai.js";
import {
  replyThroughClaudeCli,
  replyThroughCodexApp,
  type ScriptedReply,
} from "./helpers/scripted-cli-programs.js";

vi.mock("../src/agent/codex/responses.js", () => ({ codexResponses: vi.fn() }));

const OLD = "- Weight 70 kg";
const NEW = "- Weight 71 kg";
const [CODEX_APP] = PROGRAMS;
const THE_LATER_DATE_COUNTS = /the one with the later date is right, wherever it stands/u;
const THE_UPPER_NOTE_IS_NEWER = /with equal dates or no dates the upper note is newer/u;
const UPDATED_DATES_NO_NOTE = /"_updated:" .*says nothing about the age of a note/u;

let root: string;
let memory: Memory;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "new-from-old-"));
  memory = new Memory(root);
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("1998-06-08T12:00:00Z") });
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const onDay = (day: string): void => void vi.setSystemTime(new Date(`${day}T12:00:00Z`));

async function saveInChat(line: string): Promise<void> {
  const [answer] = await replyThrough(CODEX_APP!, memory, [[saveTo(MEDICAL, [line])]]);
  expect(answer).toContain('"saved":true');
}

type Answer = (opts: GenerateOpts, read: (instructions: string) => void) => Promise<GenerateResult>;

const throughAProgram =
  (run: (reply: ScriptedReply) => Promise<string>): Answer =>
  async ({ system, tools = {}, messages = [], context = {} }, readInstructions) => {
    const model = new RepeatingAi(memory, { saves: [] });
    const scripted = { model, tools, messages, context: context as object, system };
    const text = await run({ ...scripted, readInstructions });
    const usage = { inputTokens: 1, outputTokens: 1, totalTokens: 2 };
    return {
      text,
      toolCalls: [],
      finishReason: "stop",
      usage,
      steps: 1,
    } as unknown as GenerateResult;
  };

const throughAKey =
  ({ llmFor }: (typeof FLUSH_ROUTES)[number]): Answer =>
  (opts, readInstructions) => {
    readInstructions(String(opts.system));
    return llmFor(new RepeatingAi(memory, { saves: [] })).generate(opts);
  };

const ROUTES: readonly { readonly route: string; readonly answer: Answer }[] = [
  { route: "an API key", answer: throughAKey(FLUSH_ROUTES[0]) },
  { route: "the Codex API", answer: throughAKey(FLUSH_ROUTES[1]) },
  { route: "the Codex app", answer: throughAProgram((reply) => replyThroughCodexApp(reply)) },
  { route: "the Claude CLI", answer: throughAProgram((reply) => replyThroughClaudeCli(reply)) },
];

async function instructionsOf(answer: Answer): Promise<string> {
  let instructions = "";
  const agent = new CoachAgent(cyclingSport, {
    ...baseAgentConfig(root),
    memory,
    modelTransportDecorator: () => ({
      generate: ({ options }) => answer(options, (text) => void (instructions = text)),
    }),
  });
  await agent.chat("chat-1", "How much do I weigh?");
  return instructions;
}

const linesOf = (text: string): string[] =>
  text.split("\n").filter((line) => line.trim() !== "" && !line.startsWith("_updated: "));

const datesAndWeights = (text: string): string[] =>
  linesOf(text).filter((line) => /^- Weight|^### (?:Added|Earlier)/u.test(line));

const stored = (): string => memory.readSection(MEDICAL) ?? "";

describe.each(ROUTES)("the coach's instructions, through $route", ({ answer }) => {
  beforeEach(() => {
    memory.writeSection(MEDICAL, [OLD, ...rides(500)].join("\n"));
    expect(stored().length).toBeGreaterThan(20_000);
  });

  it("show a correction with its date, before the old fact", async () => {
    onDay("1998-06-10");
    await saveInChat(NEW);

    const instructions = await instructionsOf(answer);

    expect(datesAndWeights(instructions)).toEqual([
      "### Added 1998-06-10",
      NEW,
      "### Earlier notes",
      OLD,
    ]);
    expect(instructions).toMatch(THE_LATER_DATE_COUNTS);
  });

  it("show a value that came back as the newest one", async () => {
    onDay("1998-06-10");
    await saveInChat(NEW);
    onDay("1998-06-20");
    await saveInChat(OLD);

    const instructions = await instructionsOf(answer);

    expect(datesAndWeights(instructions)).toEqual([
      "### Added 1998-06-20",
      OLD,
      "### Added 1998-06-10",
      NEW,
      "### Earlier notes",
      OLD,
    ]);
  });

  it("show a value that came back on the same day as the newest one", async () => {
    await saveInChat(NEW);
    await saveInChat(OLD);

    const instructions = await instructionsOf(answer);

    expect(datesAndWeights(instructions).slice(0, 4)).toEqual([
      "### Added 1998-06-08",
      OLD,
      "### Added 1998-06-08",
      NEW,
    ]);
    expect(instructions).toMatch(THE_UPPER_NOTE_IS_NEWER);
  });

  it("say that the day of the last save dates no note", async () => {
    onDay("1998-06-10");
    await saveInChat(NEW);
    onDay("1998-06-30");
    memory.writeSection(MEDICAL, stored());

    const instructions = await instructionsOf(answer);

    expect(instructions).toContain("_updated: 1998-06-30");
    expect(datesAndWeights(instructions)).toContain("### Added 1998-06-10");
    expect(instructions).toMatch(UPDATED_DATES_NO_NOTE);
  });
});

describe.each(FLUSH_ROUTES)("after a memory save before a summary, through $route", (path) => {
  const dated = ["### Added 1998-06-05", NEW];

  beforeEach(() => {
    memory.writeSection(FILLER, "");
    memory.writeSection(MEDICAL, [OLD, ...dated].join("\n"));
    cutTheShownTextAt(memory, NEW);
  });

  it("the note that it did not show keeps its date, below the older value", async () => {
    await saveBeforeASummary(path.llmFor, memory, MEDICAL, [[OLD]]);

    expect(linesOf(stored())).toEqual([OLD, ...dated]);
  });

  it("the coach reads which of the two counts, also when the old value stands on top", async () => {
    await saveBeforeASummary(path.llmFor, memory, MEDICAL, [[OLD]]);
    memory.writeSection(FILLER, "");

    const instructions = await instructionsOf(throughAKey(path));

    expect(datesAndWeights(instructions)).toEqual([OLD, ...dated]);
    expect(instructions).toMatch(THE_LATER_DATE_COUNTS);
  });

  it("the prompt of the save tells the AI which note counts", async () => {
    const { prompt } = await saveBeforeASummary(path.llmFor, memory, MEDICAL, [[OLD]]);

    expect(prompt).toMatch(THE_LATER_DATE_COUNTS);
    expect(prompt).toMatch(UPDATED_DATES_NO_NOTE);
  });
});
