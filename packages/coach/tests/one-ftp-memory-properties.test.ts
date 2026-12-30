import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Memory } from "@enduragent/core";
import * as fc from "fast-check";
import { afterEach, describe, expect, it } from "vitest";
import { OneFtpMemory } from "../src/one-ftp-coach.js";

const SECTION = "cycling-history";
const SHOWN = "FTP (see intervals.icu)";
const TYPED_BY_COACH = "FTP 411W";
const SEEDS = [585, 4242];
const RUNS = 100;
const TIMEOUT_MS = 60_000;

const IN_PLACE = ["shown", "typed", "retyped"] as const;
const OUT_OF_PLACE = ["changed", "moved", "line-removed", "removed-with-heading"] as const;

type Change = (typeof IN_PLACE)[number] | (typeof OUT_OF_PLACE)[number];

interface StoredFact {
  readonly ftp: string;
  readonly words: string;
  readonly change: Change;
}

interface AddedLine {
  readonly at: number;
  readonly kind: "same-words" | "shown" | "typed" | "plain";
  readonly like: number;
}

interface Save {
  readonly facts: readonly StoredFact[];
  readonly added: readonly AddedLine[];
  readonly isReversed: boolean;
}

interface SavedLine {
  readonly sent: string;
  readonly own: string;
  readonly mustReturn: boolean;
}

const ftp = fc.constantFrom("FTP 282W", "FTP 290W", "FTP: 304 W", "ftp 282", "315W FTP", SHOWN);
const words = fc.constantFrom("", " in Feb", " in a ramp test", ` now, ${SHOWN} in May`);
const added = fc.array(
  fc.record({
    at: fc.nat(8),
    kind: fc.constantFrom("same-words", "shown", "typed", "plain"),
    like: fc.nat(3),
  }),
  { maxLength: 2 },
);

function saves(changes: readonly Change[]): fc.Arbitrary<Save> {
  return fc.record({
    facts: fc.array(fc.record({ ftp, words, change: fc.constantFrom(...changes) }), {
      minLength: 1,
      maxLength: 4,
    }),
    added,
    isReversed: fc.boolean(),
  });
}

const unchanged = (line: string): SavedLine => ({ sent: line, own: line, mustReturn: true });
const lineWith = (value: string, fact: StoredFact): string => `- ${value}${fact.words}`;
const isInPlace = ({ change }: StoredFact): boolean =>
  (IN_PLACE as readonly Change[]).includes(change);

function addedLine({ kind, like }: AddedLine, at: number, facts: readonly StoredFact[]): SavedLine {
  const fact = facts[like % facts.length];
  if (kind === "typed") return unchanged(`- ${TYPED_BY_COACH} in week ${at}`);
  if (kind === "shown") return unchanged(`- ${SHOWN} in week ${at}`);
  const sameWords = facts.filter((other) => other.words === fact?.words);
  if (kind === "plain" || fact === undefined || !sameWords.every(isInPlace))
    return unchanged(`- Knee hurts in week ${at}`);
  return unchanged(lineWith(SHOWN, fact));
}

function linesOf({ facts, added: additions, isReversed }: Save): {
  readonly stored: string;
  readonly saved: readonly SavedLine[];
} {
  const newLines = additions.map((line, at) => ({ ...addedLine(line, at, facts), at: line.at }));
  const keepsEveryLine =
    !isReversed && facts.every(({ change }) => change === "shown" || change === "typed");
  const moved: SavedLine[] = [];
  const blocks = facts.map((fact, at): SavedLine[] => {
    const heading = unchanged(`Week ${at}`);
    const own = lineWith(fact.ftp, fact);
    const sent = lineWith(SHOWN, fact);
    const hasNewTwin = newLines.some((line) => line.sent === sent);
    const isOnlyOne = facts.filter((other) => other.words === fact.words).length === 1;
    const kept = { sent, own, mustReturn: !hasNewTwin && (isOnlyOne || keepsEveryLine) };
    switch (fact.change) {
      case "shown":
        return [heading, kept];
      case "typed":
        return [heading, unchanged(own)];
      case "retyped":
        return [heading, unchanged(lineWith(TYPED_BY_COACH, fact))];
      case "changed":
        return [heading, unchanged(`${sent}, first test`)];
      case "moved":
        moved.push(unchanged(`Moved from week ${at}`), kept);
        return [heading];
      case "line-removed":
        return [heading];
      case "removed-with-heading":
        return [];
    }
  });
  const saved = [...(isReversed ? [...blocks].reverse() : blocks).flat(), ...moved];
  for (const { at, ...line } of newLines) saved.splice(Math.min(at, saved.length), 0, line);
  return {
    stored: facts.flatMap((fact, at) => [`Week ${at}`, lineWith(fact.ftp, fact)]).join("\n"),
    saved,
  };
}

const roots: string[] = [];

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

async function afterAnySave(
  save: fc.Arbitrary<Save>,
  check: (result: readonly string[], saved: readonly SavedLine[]) => void,
): Promise<void> {
  const root = await mkdtemp(join(tmpdir(), "one-ftp-properties-"));
  roots.push(root);
  const written = new Memory(root);
  const desktop = new OneFtpMemory(root);
  const property = fc.property(save, (program) => {
    const { stored, saved } = linesOf(program);
    fc.pre(saved.length > 0);
    written.writeSection(SECTION, stored, "chat-tool");

    desktop.writeSection(SECTION, saved.map(({ sent }) => sent).join("\n"), "chat-tool");

    check(desktop.readSection(SECTION)?.split("\n").slice(-saved.length) ?? [], saved);
  });
  for (const seed of SEEDS) fc.assert(property, { seed, numRuns: RUNS });
}

describe("where a stored FTP number stands after a save", () => {
  it("is its own line or nowhere, whatever the save does", { timeout: TIMEOUT_MS }, async () => {
    await afterAnySave(saves([...IN_PLACE, ...OUT_OF_PLACE]), (result, saved) => {
      const allowed = saved.map(({ sent, own, mustReturn }, at) =>
        result[at] === sent && !mustReturn ? sent : own,
      );
      expect(result).toEqual(allowed);
    });
  });

  it(
    "is its own line when the save keeps every line in order and adds none with the same words",
    { timeout: TIMEOUT_MS },
    async () => {
      const keeping = saves(["shown", "typed"]).map((save) => ({
        ...save,
        isReversed: false,
        added: save.added.filter(({ kind }) => kind !== "same-words"),
      }));
      await afterAnySave(keeping, (result, saved) => {
        expect(result).toEqual(saved.map(({ own }) => own));
      });
    },
  );
});
