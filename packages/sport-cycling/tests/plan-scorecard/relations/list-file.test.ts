import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { differences } from "../athletes/merge-list.js";
import { LARGE_JUMPS } from "./jump-list.js";
import {
  linesIn,
  readableChanges,
  rewritten,
  type ListFile,
  type ListToWrite,
} from "./list-file.js";
import { MEASURED_PAIRS, PAIR_FAILURES } from "./pair-list.js";

const listOf = (
  file: ListFile,
  today: readonly string[],
  listed: readonly string[] = today,
): ListToWrite => ({ file, today, listed });

const KNOWN = "random 1 | an edit | a rule | 1 | a-finding";
const NEW = "random 2 | an edit | a rule | 1 | a-finding";
const write = vi.fn();

beforeEach(() => write.mockClear());

describe("the lists that the command writes", () => {
  it("are all written when each line has a name, and each change is shown", () => {
    const jumps = listOf(LARGE_JUMPS, ["a jump | x | y | 1 | a-switch"]);
    const { isRefused, report } = rewritten(
      [listOf(PAIR_FAILURES, [KNOWN, NEW], [KNOWN]), jumps],
      write,
    );
    expect(isRefused).toBe(false);
    expect(report.slice(0, 4)).toEqual([
      "pair-failures.txt changes:",
      "an edit: 1 NEW",
      `NEW ${NEW}`,
      "large-jumps.txt is up to date.",
    ]);
    expect(write.mock.calls).toEqual([
      [PAIR_FAILURES, [KNOWN, NEW]],
      [LARGE_JUMPS, jumps.today],
    ]);
  });

  it.each([
    {
      file: PAIR_FAILURES,
      nameless: "NO FINDING",
      helps: ["relation-findings.ts", "finding-examples.ts"],
    },
    { file: LARGE_JUMPS, nameless: "NO SWITCH POINT", helps: ["switch-points.ts"] },
  ])("are not written while a line of $file.name has no name", ({ file, nameless, helps }) => {
    const lists = [listOf(MEASURED_PAIRS, [KNOWN]), listOf(file, [`a | b | c | 1 | ${nameless}`])];
    const { isRefused, report } = rewritten(lists, write);
    expect(isRefused).toBe(true);
    expect(write).not.toHaveBeenCalled();
    for (const help of helps) expect(report.join("\n")).toContain(help);
  });

  it("skip the headings, which say what the list covers", () => {
    expect(LARGE_JUMPS.headings.join(" ")).toContain("ten athletes only");
    expect(LARGE_JUMPS.headings.join(" ")).toContain("348 of 6,116 jumps (5.7%) had no name");
    expect(LARGE_JUMPS.headings.join(" ")).toContain("or to a combination of answers");
    expect(linesIn(`# What the list covers\n# Columns\n${KNOWN}\n${NEW}\n`)).toEqual([KNOWN, NEW]);
    expect(linesIn("# An empty list\n")).toEqual([]);
  });

  it.each([PAIR_FAILURES, MEASURED_PAIRS, LARGE_JUMPS])(
    "say in $name what it holds, whether it blocks, and its columns",
    ({ headings }) => {
      expect(headings.join(" ")).toMatch(/block/u);
      expect(headings.at(-1)).toContain(" | ");
    },
  );

  it("ask for an explanation only when something changed", () => {
    const explain = "Explain every change above in the pull request.";
    expect(rewritten([listOf(PAIR_FAILURES, [KNOWN])], write).report).not.toContain(explain);
    expect(rewritten([listOf(PAIR_FAILURES, [NEW], [KNOWN])], write).report).toContain(explain);
  });
});

describe("the changes of a list", () => {
  const jump = (input: string, step: string, size: number) =>
    `${input} | a rider | ${step}, load-shape | ${size} | a-switch`;
  const listed = [
    jump("hours", "1 to 2", 0.3),
    jump("hours", "2 to 3", 0.3),
    jump("weeks", "4 to 5", 0.3),
    jump("weeks", "5 to 6", 0.3),
  ];
  const today = [
    jump("hours", "1 to 2", 0.31),
    jump("hours", "2 to 3", 0.6),
    jump("weeks", "4 to 5", 0.4),
    jump("weeks", "6 to 7", 0.5),
  ];

  it("come as counts for each input, then new and gone lines, then the largest changes first", () => {
    expect(readableChanges(listOf(LARGE_JUMPS, today, listed))).toEqual([
      "hours: 2 CHANGED",
      "weeks: 1 NEW, 1 GONE, 1 CHANGED",
      `NEW ${today[3]}`,
      `GONE ${listed[3]}`,
      `CHANGED ${today[1]}\n  listed as ${listed[1]}`,
      `CHANGED ${today[2]}\n  listed as ${listed[2]}`,
      `CHANGED ${today[0]}\n  listed as ${listed[0]}`,
    ]);
    expect(readableChanges(listOf(LARGE_JUMPS, listed))).toEqual([]);
  });

  it("name the input of a failure and of a measured group too", () => {
    const failure = "random 1 | hours: twice the hours | a rule | 1 | a-finding";
    const group = "hours: twice the hours | a rule | fixed, regular | 1 fail, 2 pass | 7";
    const more = "hours: twice the hours | a rule | fixed, regular | 3 fail, 0 pass | 7 8 9";
    expect(readableChanges(listOf(PAIR_FAILURES, [failure], []))[0]).toBe("hours: 1 NEW");
    expect(readableChanges(listOf(MEASURED_PAIRS, [more], [group]))[0]).toBe("hours: 1 CHANGED");
  });

  it("count a doubled line as one more line", () => {
    for (const lines of [listed, [KNOWN]]) {
      const [line] = lines;
      expect(differences([...lines, line], lines)).toEqual([`NEW ${line}`]);
      expect(differences(lines, [...lines, line])).toEqual([`GONE ${line}`]);
    }
  });
});

describe("the exit code of the list command", () => {
  const { exitCode } = process;

  beforeEach(() => {
    vi.resetModules();
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    process.exitCode = undefined;
  });

  afterEach(() => {
    vi.doUnmock("./list-file.js");
    vi.doUnmock("./pair-list.js");
    vi.doUnmock("./jump-list.js");
    vi.restoreAllMocks();
    process.exitCode = exitCode;
  });

  it.each([
    [true, 1],
    [false, undefined],
  ])("when the writing is refused: %s", async (isRefused, code) => {
    const lists = vi.fn(() => ({ isRefused, report: [] }));
    vi.doMock("./list-file.js", () => ({ rewritten: lists, listedIn: () => [] }));
    vi.doMock("./pair-list.js", () => ({
      PAIR_FAILURES,
      MEASURED_PAIRS,
      mergePairs: () => [],
      pairLines: () => [],
      measuredLines: () => [],
    }));
    vi.doMock("./jump-list.js", () => ({
      LARGE_JUMPS,
      sweptSteps: () => [],
      jumpLines: () => [],
    }));
    await import("./pair-list-command.js");
    expect(process.exitCode).toBe(code);
    expect(lists).toHaveBeenCalledWith(
      [PAIR_FAILURES, MEASURED_PAIRS, LARGE_JUMPS].map((file) => expect.objectContaining({ file })),
    );
  });
});
