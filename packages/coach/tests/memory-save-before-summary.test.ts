import { join } from "node:path";
import { Memory } from "@enduragent/core";
import type { ModelTransportRequest } from "@enduragent/engine";
import type { GenerateResult } from "@enduragent/engine/sport";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  claudeProgram,
  codexProgram,
  type OfferedToolsProgram,
  type ProgramModel,
  type WantedCall,
} from "../../engine/tests/helpers/offered-tools-programs.js";
import {
  episodes,
  FIRST_DAY_MS,
  FIVE_HEADINGS,
  openContinuousCoach,
  seedTurns,
  StubProvider,
  syntheticTurns,
  tempRoot,
  type Clock,
  type ContinuousCoach,
} from "./helpers/continuous-coach.js";

const SECTION = "medical-history";
const FACT = "- Allergic to ibuprofen (athlete, 1998-03-02)";
const ATHLETE_SAYS = "By the way, I am allergic to ibuprofen.";
const LATER_QUESTION = "My knee is sore. What can I take?";

const SAVE_REQUEST = "You are reviewing a conversation";
const SUMMARY_REQUEST = "durable record of one stretch";
const SUMMARY_WITHOUT_MEMORY_FACTS = FIVE_HEADINGS.map((heading) => `${heading}\nNone.`).join("\n");

const cleanups: (() => void | Promise<void>)[] = [];

beforeEach(() => {
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});

afterEach(async () => {
  vi.restoreAllMocks();
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

class ProgramProvider extends StubProvider {
  constructor(private readonly program: OfferedToolsProgram) {
    super();
  }

  override async generate(request: ModelTransportRequest): Promise<GenerateResult> {
    this.requests.push(request);
    return this.program.transport.generate(request);
  }
}

function coachThatSavesOnlyWhenAsked(searches: readonly WantedCall[] = []): ProgramModel {
  return ({ instructions, prompt }) => {
    if (instructions.includes(SAVE_REQUEST)) {
      const calls = prompt.includes(ATHLETE_SAYS)
        ? [{ name: "memory_write", input: { section: SECTION, content: FACT } }]
        : [];
      return { calls, text: "Saved." };
    }
    if (instructions.includes(SUMMARY_REQUEST)) return { text: SUMMARY_WITHOUT_MEMORY_FACTS };
    return prompt.includes(LATER_QUESTION)
      ? { calls: searches, text: "Rest it first." }
      : { text: "Good to know, I will keep that in mind." };
  };
}

interface ShortenedChat {
  readonly coach: ContinuousCoach;
  readonly program: OfferedToolsProgram;
  readonly factSeq: number;
  savedText(): string;
}

async function chatIsShortened(program: OfferedToolsProgram): Promise<ShortenedChat> {
  const root = tempRoot(cleanups);
  const clock: Clock = { ms: FIRST_DAY_MS };
  const coach = await openContinuousCoach({
    root,
    storePath: join(root, "store.sqlite"),
    clock,
    provider: new ProgramProvider(program),
  });
  cleanups.push(() => coach.close());
  await coach.engine.chat({ chatId: "desktop", message: ATHLETE_SAYS });
  const factSeq = (await coach.repository.readNewestModelEntryOfKind("turn", 1))?.seq ?? 0;
  clock.ms += 60_000;
  await seedTurns(coach, clock, syntheticTurns(80, "later"), "later");
  coach.timeline.compaction.request();
  await vi.waitFor(async () => expect(await episodes(coach.repository)).not.toHaveLength(0));
  await coach.timeline.compaction.settled();
  return {
    coach,
    program,
    factSeq,
    savedText: () => new Memory(root).readSection(SECTION) ?? "",
  };
}

const PROGRAMS: readonly {
  readonly program: string;
  readonly start: (model: ProgramModel) => OfferedToolsProgram;
}[] = [
  { program: "Claude Code", start: (model) => claudeProgram(model) },
  { program: "the Codex app", start: codexProgram },
];

describe.each(PROGRAMS)("a long desktop chat through $program is shortened", ({ start }) => {
  it("and a fact that the coach did not save during the chat is in memory afterwards", async () => {
    const chat = await chatIsShortened(start(coachThatSavesOnlyWhenAsked()));

    const [episode] = await episodes(chat.coach.repository);
    expect(episode?.lastSeq).toBeGreaterThanOrEqual(chat.factSeq);
    expect(chat.savedText()).toContain(FACT);
  });

  it("and the save counts as done only when the fact is in memory", async () => {
    const chat = await chatIsShortened(start(coachThatSavesOnlyWhenAsked()));

    const state = await chat.coach.repository.readContextState();
    const countsAsDone = (state?.flushedThroughSeq ?? 0) >= chat.factSeq;
    const factIsInMemory = chat.savedText().includes(FACT);
    expect(
      countsAsDone && !factIsInMemory,
      "the save counts as done, but the fact is not in memory",
    ).toBe(false);
  });

  it("and the coach still sees the fact when it answers the next question", async () => {
    const chat = await chatIsShortened(start(coachThatSavesOnlyWhenAsked()));

    await chat.coach.engine.chat({ chatId: "desktop", message: LATER_QUESTION });

    const reply = chat.program.runs.filter(({ caller }) => caller === "chat").at(-1);
    expect(reply?.prompt).toContain(LATER_QUESTION);
    const seen = `${reply?.instructions}\n${reply?.prompt}`;
    expect(seen.includes("ibuprofen"), "the coach sees the allergy").toBe(true);
  });

  it("and the coach finds the athlete's own words when it searches the conversation", async () => {
    const search = { name: "conversation_search", input: { query: "ibuprofen" } };
    const chat = await chatIsShortened(start(coachThatSavesOnlyWhenAsked([search])));

    await chat.coach.engine.chat({ chatId: "desktop", message: LATER_QUESTION });

    const reply = chat.program.runs.filter(({ caller }) => caller === "chat").at(-1);
    expect(reply?.called).toEqual([
      { name: "conversation_search", answer: expect.stringContaining(ATHLETE_SAYS) },
    ]);
  });
});

describe("a long desktop chat, when Claude Code stops after its first save", () => {
  it("keeps that fact, and does not try the rest of these messages again", async () => {
    const replies = coachThatSavesOnlyWhenAsked();
    const program = claudeProgram((request) => ({
      ...replies(request),
      diesAfterItsCalls:
        request.instructions.includes(SAVE_REQUEST) && request.prompt.includes(ATHLETE_SAYS),
    }));

    const chat = await chatIsShortened(program);

    expect(chat.savedText()).toContain(FACT);
    const saves = program.runs.filter(({ prompt, caller }) => {
      return caller === "flush" && prompt.includes(ATHLETE_SAYS);
    });
    expect(saves).toHaveLength(1);
    const state = await chat.coach.repository.readContextState();
    expect(state?.flushedThroughSeq).toBeGreaterThanOrEqual(chat.factSeq);
  });
});
