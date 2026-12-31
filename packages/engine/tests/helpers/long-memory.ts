import type { ToolSet } from "ai";
import { expect } from "vitest";
import type { Memory } from "../../../core/src/memory/store.js";
import { runMemoryFlush } from "../../src/agent/memory-flush.js";
import { markUntrustedResult } from "../../src/agent/prompt-fence.js";
import {
  ATHLETE_CONTEXT_MAX_CHARS,
  sectionsCutInInstructions,
} from "../../src/agent/system-prompt.js";
import type { LLM } from "../../src/llm.js";
import type { GenerateOpts } from "../../src/llm-types.js";
import type { MemorySectionSpec } from "../../src/sport.js";
import { createMemoryTools } from "../../src/sport/memory-tools.js";
import { recordNotShown } from "../../src/sport/shown-sections.js";
import { linesStoredIn, RepeatingAi } from "./repeating-ai.js";
import {
  replyThroughClaudeCli,
  replyThroughCodexApp,
  type ScriptedCall,
  type ScriptedReply,
} from "./scripted-cli-programs.js";

export const HISTORY = "cycling-history";
export const MEDICAL = "medical-history";
export const FILLER = "notes";
const RIDE = "steady legs and a light wind all the way";

export interface Program {
  readonly program: string;
  readonly rides: number;
  readonly run: (reply: ScriptedReply) => Promise<string>;
}

export const PROGRAMS: readonly Program[] = [
  {
    program: "the Codex app with a model that it does not know",
    rides: 300,
    run: (reply) => replyThroughCodexApp(reply, "0.146.0", 12_000),
  },
  {
    program: "the Codex app with a model of its list",
    rides: 300,
    run: (reply) => replyThroughCodexApp(reply, "0.146.0", 48_000),
  },
  { program: "the Claude CLI", rides: 900, run: (reply) => replyThroughClaudeCli(reply) },
];

export const rides = (count: number, mark = "-"): string[] =>
  Array.from({ length: count }, (_, ride) => `${mark} ${ride + 1}: ${RIDE}`);

export const withoutRides = (lines: readonly string[]): string[] =>
  lines.filter((line) => !line.includes(RIDE));

const SECTIONS: readonly MemorySectionSpec[] = [
  { name: FILLER, description: "Anything else", inject: false },
  { name: HISTORY, description: "Cycling injuries", inject: false },
  { name: MEDICAL, description: "Chronic conditions", inject: true },
  { name: "goals", description: "Goals", inject: true },
];

export async function replyThrough(
  { run }: Pick<Program, "run">,
  memory: Memory,
  messagesOfTheAi: readonly (readonly ScriptedCall[])[],
): Promise<string[]> {
  const { memory_read, memory_write } = createMemoryTools(memory, SECTIONS);
  const tools = {
    memory_read: markUntrustedResult(memory_read),
    memory_write: markUntrustedResult(memory_write),
  } as ToolSet;
  const left = [...messagesOfTheAi];
  const answers: string[] = [];
  const context = {};
  const cut = sectionsCutInInstructions(memory.getContext());
  recordNotShown(context, { cut, onlyAddedTo: new Set() });
  await run({
    tools,
    messages: [{ role: "user", content: "Something new happened on the ride." }],
    context,
    model: {
      sessionIsShortened: () => false,
      write: () => left.shift() ?? [],
      read: (_call, answer) => void answers.push(answer),
    },
  });
  return answers;
}

export const saveTo = (section: string, lines: readonly string[]): ScriptedCall => ({
  name: "memory_write",
  input: { type: "memory", section, content: lines.join("\n") },
});

export function cutTheShownTextAt(memory: Memory, text: string): void {
  memory.writeSection(FILLER, "- x");
  const missing = ATHLETE_CONTEXT_MAX_CHARS - memory.getContext().indexOf(text);
  memory.writeSection(FILLER, `- ${"x".repeat(missing + 1)}`);
  expect(memory.getContext().indexOf(text)).toBe(ATHLETE_CONTEXT_MAX_CHARS);
}

export async function flushThrough(
  llm: LLM,
  memory: Memory,
  readPrompt: (prompt: string) => void = () => undefined,
): Promise<{ prompt: string; writes: number }> {
  let prompt = "";
  const { writes } = await runMemoryFlush({
    llm: {
      generate: (opts: GenerateOpts) => {
        prompt = String(opts.messages?.at(-1)?.content);
        readPrompt(prompt);
        return llm.generate(opts);
      },
    } as LLM,
    messages: [{ role: "user", content: "Something new happened on the ride." }],
    memory,
    memorySections: SECTIONS,
  });
  return { prompt, writes };
}

export const saveBeforeASummary = (
  llmFor: (model: RepeatingAi) => LLM,
  memory: Memory,
  section: string,
  saves: readonly (readonly string[])[],
): Promise<{ prompt: string; writes: number }> =>
  flushThrough(
    llmFor(
      new RepeatingAi(memory, {
        saves: saves.map((lines) => ({ section, fact: lines.join("\n"), dropsWhatItSaw: true })),
      }),
    ),
    memory,
  );

export function linesShownOf(section: string, shownText: string): string[] {
  const rows = shownText.split("\n");
  const start = rows.indexOf(`## ${section}`);
  if (start < 0) return [];
  const body = rows.slice(start + 1);
  const next = body.findIndex((row) => row.startsWith("## ") || row.startsWith("[athlete context"));
  return (next < 0 ? body : body.slice(0, next)).filter(
    (row) => row.trim() !== "" && !row.startsWith("_updated: "),
  );
}

const isHeadingOrLabel = (line: string): boolean => /^#|:$/u.test(line);

export function labelsAbove(memory: Memory, section: string, fact: string): string[] {
  const lines = linesStoredIn(memory, section);
  return lines.flatMap((line, at) =>
    line === fact ? [lines.slice(0, at).filter(isHeadingOrLabel).at(-1) ?? ""] : [],
  );
}

export function linesRightAbove(memory: Memory, section: string, fact: string): string[] {
  const lines = linesStoredIn(memory, section);
  return lines.flatMap((line, at) => (line === fact ? [lines[at - 1] ?? ""] : []));
}
