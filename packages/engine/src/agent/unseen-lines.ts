import type { MemoryStorePort } from "../host-ports.js";
import {
  linesIn,
  linesWithoutTwin,
  textOf,
  withLinesUnderTheirParents,
  type PlacedLine,
} from "../sport/lines-in-place.js";
import { linesOfSave, sectionIn, storedLines } from "../sport/shown-sections.js";
import { truncateUtf16Safe } from "../text-truncate.js";
import { sanitizeUntrustedText } from "./prompt-fence.js";

export function linesShownInFull({ text, maxChars }: { text: string; maxChars: number }): string {
  const shownChars = truncateUtf16Safe(sanitizeUntrustedText(text), maxChars).length;
  let end = -1;
  const isShownInFull = (line: string): boolean => {
    end += 1 + sanitizeUntrustedText(line).length;
    return end <= shownChars;
  };
  return text.replaceAll("\r\n", "\n").split("\n").filter(isShownInFull).join("\n");
}

export function keepingUnseenLines(
  memory: MemoryStorePort,
  shownText: string,
): Pick<MemoryStorePort, "writeSection"> {
  const seenBySection = new Map<string, readonly PlacedLine[]>();

  const seenLinesOf = (section: string): readonly PlacedLine[] =>
    seenBySection.get(section) ?? linesIn(sectionIn(shownText, section) ?? "");

  return {
    writeSection(section, content, source, provenance) {
      const stored = storedLines(memory, section);
      const unseen = new Set(linesWithoutTwin(stored, seenLinesOf(section)));
      const isUnseen = (line: PlacedLine): boolean => unseen.has(line);
      const { lines, added } = withLinesUnderTheirParents(linesOfSave(content), stored, isUnseen);
      const text = textOf(lines);
      memory.writeSection(section, added.size === 0 ? content : text, source, provenance);
      const isFromTheAi = (_: PlacedLine, at: number): boolean => {
        const line = lines[at];
        return line !== undefined && !added.has(line);
      };
      seenBySection.set(section, linesIn(text).filter(isFromTheAi));
    },
  };
}
