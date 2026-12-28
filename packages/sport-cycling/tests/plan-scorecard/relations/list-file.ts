import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { differences } from "../athletes/merge-list.js";

const HEADING = "# ";
const COLUMN = " | ";
const COLUMN_WITH_THE_SIZE = 3;
const CHANGES = ["NEW", "GONE", "CHANGED"] as const;

export interface ListFile {
  readonly name: string;
  readonly headings: readonly string[];
  readonly inputColumn: number;
}

export interface ListWithNames extends ListFile {
  readonly nameless: string;
  readonly howToName: string;
}

export interface ListToWrite {
  readonly file: ListFile | ListWithNames;
  readonly today: readonly string[];
  readonly listed: readonly string[];
}

const pathOf = ({ name }: ListFile) => fileURLToPath(new URL(name, import.meta.url));

export const linesIn = (text: string): string[] =>
  text.split("\n").filter((line) => line !== "" && !line.startsWith(HEADING));

export const listedIn = (file: ListFile): string[] => linesIn(readFileSync(pathOf(file), "utf8"));

export function writeListFile(file: ListFile, lines: readonly string[]): void {
  const headings = file.headings.map((heading) => `${HEADING}${heading}`);
  writeFileSync(pathOf(file), `${[...headings, ...lines].join("\n")}\n`);
}

export const withoutChangeWord = (line: string) =>
  line.replace(new RegExp(`^(?:${CHANGES.join("|")}) `, "u"), "");

function inputOf(change: string, { inputColumn }: ListFile): string {
  const column = withoutChangeWord(change).split(COLUMN)[inputColumn] ?? "";
  return column.split(": ")[0];
}

function sizeOf(change: string): number {
  const [now, listed] = change
    .split("\n")
    .map((line) => line.split(COLUMN)[COLUMN_WITH_THE_SIZE]?.match(/\d+(?:\.\d+)?/gu) ?? []);
  return now.reduce((sum, value, index) => sum + Math.abs(+value - +(listed[index] ?? 0)), 0);
}

export function readableChanges({ file, today, listed }: ListToWrite): string[] {
  const changes = differences(today, listed);
  const by = (word: string, among: readonly string[] = changes) =>
    among.filter((change) => change.startsWith(`${word} `));
  const inputs = [...new Set(changes.map((change) => inputOf(change, file)))];
  const counts = inputs.map((input) => {
    const among = changes.filter((change) => inputOf(change, file) === input);
    const parts = CHANGES.flatMap((word) => {
      const { length } = by(word, among);
      return length === 0 ? [] : [`${length} ${word}`];
    });
    return `${input}: ${parts.join(", ")}`;
  });
  const changed = by("CHANGED").sort((one, other) => sizeOf(other) - sizeOf(one));
  return [...counts, ...by("NEW"), ...by("GONE"), ...changed];
}

export function rewritten(
  lists: readonly ListToWrite[],
  write: (file: ListFile, lines: readonly string[]) => void = writeListFile,
): { readonly isRefused: boolean; readonly report: readonly string[] } {
  const changes = lists.map(readableChanges);
  const report = lists.flatMap(({ file }, index) =>
    changes[index].length === 0
      ? [`${file.name} is up to date.`]
      : [`${file.name} changes:`, ...changes[index]],
  );
  const refused = lists.flatMap(({ file, today }) => {
    if (!("nameless" in file)) return [];
    const { length } = today.filter((line) => line.endsWith(file.nameless));
    return length === 0
      ? []
      : [`${file.name} has ${length} lines with ${file.nameless}. ${file.howToName}`];
  });
  if (refused.length > 0)
    return { isRefused: true, report: [...report, ...refused, "Nothing was written."] };
  for (const { file, today } of lists) write(file, today);
  const hasChanges = changes.some(({ length }) => length > 0);
  return {
    isRefused: false,
    report: hasChanges ? [...report, "Explain every change above in the pull request."] : report,
  };
}
