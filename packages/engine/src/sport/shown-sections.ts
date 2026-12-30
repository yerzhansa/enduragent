import type { ToolExecutionOptions } from "ai";
import type { MemoryStorePort } from "../host-ports.js";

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

const UPDATED_STAMP_LINE = /^_updated: .*(?:\n|$)/u;
const SECTION_START = /(?=^## )/mu;
const LIST_MARK = /^[-*•] /u;

const shownInReply = new WeakMap<object, Map<string, ShownText>>();
const cutInInstructions = new WeakMap<object, ReadonlySet<string>>();

export function fitsInToolAnswer(text: string): boolean {
  return JSON.stringify(text).length <= SHOWN_TEXT_MAX_SERIALIZED_CHARS;
}

export function holdsText(body: string | null): boolean {
  return body !== null && body.replace(UPDATED_STAMP_LINE, "").trim() !== "";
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

export function wordsOfLine(line: string): string {
  return line.normalize("NFC").trim().replace(/\s+/gu, " ").replace(LIST_MARK, "");
}

export function factLinesOf(body: string): string[] {
  return body
    .replace(UPDATED_STAMP_LINE, "")
    .split("\n")
    .filter((line) => wordsOfLine(line) !== "");
}

function linesOf(text: string): string[] {
  return factLinesOf(text).map(wordsOfLine);
}

export interface StoredLine {
  readonly text: string;
  readonly shownText: string;
}

export function storedLines(memory: MemoryStorePort, section: string): StoredLine[] {
  const stored = factLinesOf(memory.readSection(section) ?? "");
  const shown = factLinesOf(textForCoach(memory, section) ?? "");
  const isPaired = shown.length === stored.length;
  return stored.map((text, at) => ({ text, shownText: (isPaired ? shown[at] : text) ?? text }));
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

export function linesNotStoredYet(
  memory: MemoryStorePort,
  section: string,
  content: string,
): string[] {
  const stored = storedLines(memory, section).map(({ text, shownText }) =>
    [text, shownText].map(wordsOfLine),
  );
  return factLinesOf(content).filter((line) => {
    const words = wordsOfLine(line);
    const at = stored.findIndex((forms) => forms.includes(words));
    if (at >= 0) stored.splice(at, 1);
    return at < 0;
  });
}

export function dropsUnseenText(
  memory: MemoryStorePort,
  section: string,
  content: string,
  call: ToolCall,
): boolean {
  const body = memory.readSection(section)?.trim() ?? "";
  if (keepsEveryLine(body, textForCoach(memory, section) ?? "", content)) return false;
  const shown = shownTexts(memory, call).get(section);
  return shown === undefined || shown.body !== body || !modelHasAnswer(section, shown, call);
}
