import { msg, type Message } from "@enduragent/i18n";

export interface SlashCommand {
  readonly command: string;
  readonly description: Message;
  readonly withoutIntervals?: Message;
}

export interface SlashCommandContext {
  readonly intervalsConnected: boolean;
}

export interface SlashMatch {
  readonly command: string;
  readonly detail: Message;
  readonly disabled: boolean;
}

export const SLASH_COMMANDS: readonly SlashCommand[] = Object.freeze([
  Object.freeze({ command: "/plan", description: msg("chat.commands.plan") }),
  Object.freeze({ command: "/workout", description: msg("chat.commands.workout") }),
  Object.freeze({ command: "/status", description: msg("chat.commands.status") }),
  Object.freeze({ command: "/feedback", description: msg("chat.commands.feedback") }),
  Object.freeze({
    command: "/sync",
    description: msg("chat.commands.sync", { intervals: "intervals.icu" }),
    withoutIntervals: msg("chat.commands.syncNeedsConnection", { intervals: "intervals.icu" }),
  }),
  Object.freeze({ command: "/version", description: msg("chat.commands.version") }),
  Object.freeze({
    command: "/whatsnew",
    description: msg("chat.commands.whatsnew"),
  }),
  Object.freeze({ command: "/update", description: msg("chat.commands.update") }),
]);

export function filterSlashCommands(
  draft: string,
  context: SlashCommandContext,
): readonly SlashMatch[] {
  if (!draft.startsWith("/") || /\s/u.test(draft)) return [];
  const needle = draft.toLowerCase();
  return SLASH_COMMANDS.filter((entry) => entry.command.startsWith(needle)).map((entry) =>
    entry.withoutIntervals !== undefined && !context.intervalsConnected
      ? { command: entry.command, detail: entry.withoutIntervals, disabled: true }
      : { command: entry.command, detail: entry.description, disabled: false },
  );
}

export function selectableSlashMatch(
  matches: readonly SlashMatch[],
  from: number,
  step: 1 | -1,
): number | null {
  const count = matches.length;
  for (let moved = 0; moved < count; moved += 1) {
    const index = (((from + step * moved) % count) + count) % count;
    if (matches[index]?.disabled === false) return index;
  }
  return null;
}

export function isSlashCommandText(text: string): boolean {
  const head = text.trim().split(/\s/u, 1)[0] ?? "";
  return SLASH_COMMANDS.some((entry) => entry.command === head.toLowerCase());
}
