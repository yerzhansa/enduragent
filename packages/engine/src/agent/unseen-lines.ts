import type { MemoryStorePort } from "../host-ports.js";
import { factLinesOf, sectionIn, storedLines, wordsOfLine } from "../sport/shown-sections.js";
import { truncateUtf16Safe } from "../text-truncate.js";
import { sanitizeUntrustedText } from "./prompt-fence.js";

interface LineInMemory {
  readonly text: string;
  readonly words: string;
  readonly wordsInChat: string;
}

const shownWords = (line: string): string => wordsOfLine(sanitizeUntrustedText(line));

function takeOne(lines: string[], ...wanted: readonly string[]): boolean {
  const at = lines.findIndex((line) => wanted.includes(line));
  if (at >= 0) lines.splice(at, 1);
  return at >= 0;
}

export function linesShownInFull({ text, maxChars }: { text: string; maxChars: number }): string {
  const sanitized = sanitizeUntrustedText(text);
  const shown = truncateUtf16Safe(sanitized, maxChars);
  const isLastLineWhole = shown.length === sanitized.length || sanitized[shown.length] === "\n";
  return isLastLineWhole ? shown : shown.slice(0, shown.lastIndexOf("\n") + 1);
}

export function keepingUnseenLines(
  memory: MemoryStorePort,
  shownText: string,
): Pick<MemoryStorePort, "writeSection"> {
  const seenBySection = new Map<string, readonly string[]>();

  const seenLinesOf = (section: string): readonly string[] =>
    seenBySection.get(section) ?? factLinesOf(sectionIn(shownText, section) ?? "").map(wordsOfLine);

  const linesInMemory = (section: string): LineInMemory[] =>
    storedLines(memory, section).map(({ text, shownText: textInChat }) => ({
      text,
      words: shownWords(text),
      wordsInChat: shownWords(textInChat),
    }));

  function unseenLinesMissingIn(content: string, section: string): LineInMemory[] {
    const seen = [...seenLinesOf(section)];
    const sent = factLinesOf(content).map(shownWords);
    const isSent = ({ words, wordsInChat }: LineInMemory): boolean =>
      takeOne(sent, words, wordsInChat);
    const unseen = linesInMemory(section).filter((line) => {
      const isSeen = takeOne(seen, line.words);
      if (isSeen) isSent(line);
      return !isSeen;
    });
    return unseen.filter((line) => !isSent(line));
  }

  return {
    writeSection(section, content, source, provenance) {
      const missing = unseenLinesMissingIn(content, section);
      const missingText = missing.map(({ text }) => text);
      const kept = missing.length === 0 ? content : [content.trimEnd(), ...missingText].join("\n");
      memory.writeSection(section, kept, source, provenance);
      const seen = linesInMemory(section).map(({ words }) => words);
      for (const { words } of missing) takeOne(seen, words);
      seenBySection.set(section, seen);
    },
  };
}
