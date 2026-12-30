import type { ToolExecutionOptions } from "ai";
import type { MemoryStorePort } from "../host-ports.js";

export type MemoryToolName = "memory_read" | "memory_write";

export type ToolCall = Partial<ToolExecutionOptions>;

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

export function fitsInToolAnswer(text: string): boolean {
  return JSON.stringify(text).length <= SHOWN_TEXT_MAX_SERIALIZED_CHARS;
}

export function holdsText(body: string | null): boolean {
  return body !== null && body.replace(UPDATED_STAMP_LINE, "").trim() !== "";
}

export function textForCoach(memory: MemoryStorePort, section: string): string | undefined {
  const heading = `## ${section}\n`;
  const block = memory
    .getContext()
    .split(SECTION_START)
    .find((part) => part.startsWith(heading));
  return block?.slice(heading.length).trim();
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

function modelHasAnswer({ toolName, toolCallId }: ShownText, { messages }: ToolCall): boolean {
  if (messages === undefined) return true;
  return messages.some(
    (message) =>
      message.role === "tool" &&
      message.content.some(
        (part) =>
          part.type === "tool-result" &&
          part.toolCallId === toolCallId &&
          part.toolName === toolName,
      ),
  );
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
  return text
    .replace(UPDATED_STAMP_LINE, "")
    .split("\n")
    .map((line) => line.trim().replace(/\s+/gu, " ").replace(LIST_MARK, ""))
    .filter((line) => line !== "");
}

function keepsEveryLine(stored: string, shown: string, content: string): boolean {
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
  if (keepsEveryLine(body, textForCoach(memory, section) ?? "", content)) return false;
  const shown = shownTexts(memory, call).get(section);
  return shown === undefined || shown.body !== body || !modelHasAnswer(shown, call);
}
