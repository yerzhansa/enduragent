import type { ToolExecutionOptions } from "ai";
import type { MemoryStorePort } from "../host-ports.js";
import {
  keepsEveryLineInPlace,
  linesIn,
  withoutStamp,
  withStoredHeadings,
  wordsOfLine,
} from "./lines-in-place.js";

export { wordsOfLine };

export type MemoryToolName = "memory_read" | "memory_write";

export type ToolCall = Partial<ToolExecutionOptions> & {
  readonly answerFits?: (answer: unknown) => boolean;
};

export interface SectionsNotShown {
  readonly cut: ReadonlySet<string>;
  readonly onlyAddedTo: ReadonlySet<string>;
}

interface ShownText {
  readonly body: string;
  readonly toolName: MemoryToolName;
  readonly toolCallId: string | undefined;
}

const SHOWN_TEXT_MAX_SERIALIZED_CHARS = 60_000;

const SECTION_START = /(?=^## )/mu;

const shownInReply = new WeakMap<object, Map<string, ShownText>>();
const refusedInReply = new WeakMap<object, Set<string>>();
const sectionsOfReply = new WeakMap<object, SectionsNotShown>();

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

export function recordNotShown(reply: object, sections: SectionsNotShown): void {
  sectionsOfReply.set(reply, sections);
}

export function recordRefused(section: string, call: ToolCall): void {
  const reply = replyOf(call);
  if (reply === undefined) return;
  refusedInReply.set(reply, new Set(refusedInReply.get(reply)).add(section));
}

export function wasRefusedInReply(section: string, call: ToolCall): boolean {
  const reply = replyOf(call);
  return reply !== undefined && refusedInReply.get(reply)?.has(section) === true;
}

export function isCutInInstructions(section: string, call: ToolCall): boolean {
  const reply = replyOf(call);
  return reply !== undefined && sectionsOfReply.get(reply)?.cut.has(section) === true;
}

export function isOnlyAddedTo(section: string, call: ToolCall): boolean {
  const reply = replyOf(call);
  return reply !== undefined && sectionsOfReply.get(reply)?.onlyAddedTo.has(section) === true;
}

export function refusalToReplace(section: string, currentContent: string | undefined) {
  return {
    saved: false,
    reason:
      `Nothing was replaced: "${section}" holds facts that you had not seen when you wrote this save. ` +
      "Save again with the facts that still hold.",
    currentContent,
  };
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

export function forgetTextWithoutItsAnswer(
  memory: MemoryStorePort,
  section: string,
  call: ToolCall,
): void {
  const texts = shownTexts(memory, call);
  const shown = texts.get(section);
  if (shown !== undefined && !modelHasAnswer(section, shown, call)) texts.delete(section);
}

export function recordGrown(
  memory: MemoryStorePort,
  section: string,
  before: string,
  call: ToolCall,
): void {
  const texts = shownTexts(memory, call);
  const shown = texts.get(section);
  const body = memory.readSection(section)?.trim();
  if (replyOf(call) === undefined || body === undefined || shown?.body !== before.trim()) return;
  texts.set(section, { ...shown, body });
}

function linesOf(text: string): string[] {
  return withoutStamp(text)
    .split("\n")
    .map(wordsOfLine)
    .filter((words) => words !== "");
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

export function dropsUnseenText(
  memory: MemoryStorePort,
  section: string,
  content: string,
  call: ToolCall,
): boolean {
  const body = memory.readSection(section)?.trim() ?? "";
  const stored = linesIn(body, textForCoach(memory, section) ?? "");
  if (keepsEveryLineInPlace(stored, linesIn(withStoredHeadings(content)))) return false;
  const shown = shownTexts(memory, call).get(section);
  return shown === undefined || shown.body !== body || !modelHasAnswer(section, shown, call);
}
