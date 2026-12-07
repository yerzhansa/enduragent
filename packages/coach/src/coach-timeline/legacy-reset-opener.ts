import { LanguageTagSchema } from "@enduragent/coach-contract";
import { createPhrasebook } from "@enduragent/i18n/messages";

let openers: Promise<readonly string[]> | undefined;

export function legacyResetOpeners(): Promise<readonly string[]> {
  openers ??= Promise.all(
    LanguageTagSchema.options.map(async (tag) => {
      const book = await createPhrasebook({ tag, locale: tag });
      return `${book.say("coach.history.reset")}\n\n`;
    }),
  ).catch(() => {
    openers = undefined;
    return [];
  });
  return openers;
}

export function withoutLegacyResetOpener(text: string, opened: readonly string[]): string {
  const opener = opened.find((candidate) => text.startsWith(candidate));
  const rest = opener === undefined ? text : text.slice(opener.length);
  return rest.trim() === "" ? text : rest;
}
