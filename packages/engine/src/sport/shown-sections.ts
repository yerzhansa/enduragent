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
  if (messages === undefined || messages.length === 0) return true;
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

export function hidesUnseenText(memory: MemoryStorePort, section: string, call: ToolCall): boolean {
  const body = memory.readSection(section)?.trim() ?? "";
  if (!holdsText(body)) return false;
  const shown = shownTexts(memory, call).get(section);
  return shown === undefined || shown.body !== body || !modelHasAnswer(shown, call);
}
