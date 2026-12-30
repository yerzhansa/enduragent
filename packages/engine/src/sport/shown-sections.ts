import type { ToolExecutionOptions } from "ai";
import { sanitizeUntrustedText } from "../agent/prompt-fence.js";
import type { MemoryStorePort } from "../host-ports.js";
import {
  keepsEveryLineInPlace,
  linesIn,
  textOf,
  withLinesUnderTheirParents,
  withoutStamp,
  withStoredHeadings,
  wordsOfLine,
  type PlacedLine,
} from "./lines-in-place.js";

export { wordsOfLine };

export type MemoryToolName = "memory_read" | "memory_write";

export type ToolCall = Partial<ToolExecutionOptions> & {
  readonly answerFits?: (answer: unknown) => boolean;
};

interface ShownText {
  readonly body: string;
  readonly toolName: MemoryToolName;
  readonly toolCallId: string | undefined;
}

const SHOWN_TEXT_MAX_SERIALIZED_CHARS = 60_000;

const SECTION_START = /(?=^## )/mu;

const shownInReply = new WeakMap<object, Map<string, ShownText>>();
const cutInInstructions = new WeakMap<object, ReadonlySet<string>>();

export function fitsInToolAnswer(text: string): boolean {
  return JSON.stringify(text).length <= SHOWN_TEXT_MAX_SERIALIZED_CHARS;
}

export function holdsText(body: string | null): boolean {
  return body !== null && withoutStamp(body).trim() !== "";
}

export function sectionIn(context: string, section: string): string | undefined {
  const heading = `## ${section}\n`;
  const block = context.split(SECTION_START).find((part) => part.startsWith(heading));
  return block?.slice(heading.length).trim();
}

export function textForCoach(memory: MemoryStorePort, section: string): string | undefined {
  return sectionIn(memory.getContext(), section);
}

function replyOf(call: ToolCall): object | undefined {
  const context = call.experimental_context;
  return typeof context === "object" && context !== null ? context : undefined;
}

function shownTexts(memory: MemoryStorePort, call: ToolCall): Map<string, ShownText> {
  const scope = replyOf(call) ?? memory;
  const known = shownInReply.get(scope);
  if (known !== undefined) return known;
  const texts = new Map<string, ShownText>();
  shownInReply.set(scope, texts);
  return texts;
}

export function recordCutSections(reply: object, sections: ReadonlySet<string>): void {
  cutInInstructions.set(reply, sections);
}

export function isCutInInstructions(section: string, call: ToolCall): boolean {
  const reply = replyOf(call);
  return reply !== undefined && cutInInstructions.get(reply)?.has(section) === true;
}

function savesTo(section: string, input: unknown): boolean {
  const { type, section: named } = (input ?? {}) as { type?: unknown; section?: unknown };
  return type === "memory" && named === section;
}

function modelHasAnswer(
  section: string,
  { toolName, toolCallId }: ShownText,
  { messages }: ToolCall,
): boolean {
  if (messages === undefined) return true;
  const isSameCall = (part: { toolCallId: string; toolName: string }): boolean =>
    part.toolCallId === toolCallId && part.toolName === toolName;
  const isAnswered = messages.some(
    ({ role, content }) =>
      role === "tool" && content.some((part) => part.type === "tool-result" && isSameCall(part)),
  );
  if (!isAnswered || toolName === "memory_read") return isAnswered;
  const calls = messages.flatMap(({ role, content }) =>
    role === "assistant" && typeof content !== "string"
      ? content.filter((part) => part.type === "tool-call").filter(isSameCall)
      : [],
  );
  return calls.length === 0 || calls.some(({ input }) => savesTo(section, input));
}

export function recordShown(
  memory: MemoryStorePort,
  sections: readonly string[],
  toolName: MemoryToolName,
  call: ToolCall,
): void {
  const texts = shownTexts(memory, call);
  for (const section of sections) {
    const body = memory.readSection(section)?.trim();
    if (body !== undefined) texts.set(section, { body, toolName, toolCallId: call.toolCallId });
  }
}

export function recordSaved(memory: MemoryStorePort, section: string, call: ToolCall): void {
  if (replyOf(call) === undefined) shownTexts(memory, call).delete(section);
  else recordShown(memory, [section], "memory_write", call);
}

function linesOf(text: string): string[] {
  return withoutStamp(text)
    .split("\n")
    .map(wordsOfLine)
    .filter((words) => words !== "");
}

export function storedLines(memory: MemoryStorePort, section: string): PlacedLine[] {
  return linesIn(memory.readSection(section) ?? "", textForCoach(memory, section) ?? "");
}

export function keepsEveryLine(stored: string, shown: string, content: string): boolean {
  const storedLines = linesOf(stored);
  const shownLines = linesOf(shown);
  const sameLines = shownLines.length === storedLines.length;
  const lines = linesOf(content);
  let next = 0;
  return storedLines.every((line, index) => {
    const shownLine = sameLines ? shownLines[index] : line;
    const found = lines.findIndex(
      (kept, at) => at >= next && (kept === line || kept === shownLine),
    );
    next = found + 1;
    return found >= 0;
  });
}

export function linesOfSave(content: string): PlacedLine[] {
  return linesIn(withStoredHeadings(content));
}

export interface GrownSection {
  readonly text: string;
  readonly hasNewLines: boolean;
  readonly notAdded: readonly string[];
}

export function sectionWithNewLines(
  memory: MemoryStorePort,
  section: string,
  content: string,
): GrownSection {
  const sent = linesOfSave(content);
  const { lines, added, known } = withLinesUnderTheirParents(storedLines(memory, section), sent);
  return {
    text: textOf(lines),
    hasNewLines: added.size > 0,
    notAdded: known.map(({ text }) => text.trim()),
  };
}

export function dropsUnseenText(
  memory: MemoryStorePort,
  section: string,
  content: string,
  call: ToolCall,
): boolean {
  const body = memory.readSection(section)?.trim() ?? "";
  const inChat = textForCoach(memory, section) ?? "";
  const stored = linesIn(body, inChat, sanitizeUntrustedText(inChat));
  if (keepsEveryLineInPlace(stored, linesOfSave(content))) return false;
  const shown = shownTexts(memory, call).get(section);
  return shown === undefined || shown.body !== body || !modelHasAnswer(section, shown, call);
}
