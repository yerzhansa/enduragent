import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LARGE_JUMPS } from "./jump-list.js";
import { listedIn, rewritten, type ListFile, type ListToWrite } from "./list-file.js";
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
    expect(report.slice(0, 3)).toEqual([
      "pair-failures.txt changes:",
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
    expect(LARGE_JUMPS.headings.join(" ")).toContain("nine athletes only");
    expect(LARGE_JUMPS.headings.join(" ")).toContain("348 of 6,116 jumps (5.7%) had no name");
    for (const file of [LARGE_JUMPS, MEASURED_PAIRS, PAIR_FAILURES]) {
      const lines = listedIn(file);
      expect(lines.length).toBeGreaterThan(0);
      expect(lines.filter((line) => line.startsWith("#"))).toEqual([]);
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
