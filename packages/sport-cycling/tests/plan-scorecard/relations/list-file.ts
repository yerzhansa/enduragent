import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { differences } from "../athletes/merge-list.js";

const HEADING = "# ";

export interface ListFile {
  readonly name: string;
  readonly headings: readonly string[];
  readonly nameless: string;
  readonly howToName: string;
}

export interface ListToWrite {
  readonly file: ListFile;
  readonly today: readonly string[];
  readonly listed: readonly string[];
}

const pathOf = ({ name }: ListFile) => fileURLToPath(new URL(name, import.meta.url));

export function listedIn(file: ListFile): string[] {
  return readFileSync(pathOf(file), "utf8")
    .split("\n")
    .filter((line) => line !== "" && !line.startsWith(HEADING));
}

export function writeListFile(file: ListFile, lines: readonly string[]): void {
  const headings = file.headings.map((heading) => `${HEADING}${heading}`);
  writeFileSync(pathOf(file), `${[...headings, ...lines].join("\n")}\n`);
}

export function rewritten(
  lists: readonly ListToWrite[],
  write: (file: ListFile, lines: readonly string[]) => void = writeListFile,
): { readonly isRefused: boolean; readonly report: readonly string[] } {
  const report = lists.flatMap(({ file, today, listed }) => {
    const changes = differences(today, listed);
    return changes.length === 0
      ? [`${file.name} is up to date.`]
      : [`${file.name} changes:`, ...changes];
  });
  const refused = lists.flatMap(({ file, today }) => {
    const { length } = today.filter((line) => line.endsWith(file.nameless));
    return length === 0
      ? []
      : [`${file.name} has ${length} lines with ${file.nameless}. ${file.howToName}`];
  });
  if (refused.length > 0)
    return { isRefused: true, report: [...report, ...refused, "Nothing was written."] };
  for (const { file, today } of lists) write(file, today);
  return {
    isRefused: false,
    report: [...report, "Explain every change above in the pull request."],
  };
}
