import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  buildFixture,
  COACH_TIMELINE_FIXTURE_DIR,
  listHomeFiles,
  MAX_FIXTURE_PATH_LENGTH,
  readHiddenTurns,
} from "../../../tools/build-coach-timeline-fixtures.js";
import {
  COACH_TIMELINE_FIXTURE_NAMES,
  copyFixtureHome,
  fixtureRunsHere,
} from "./helpers/coach-timeline-homes.js";

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe("coach timeline fixture homes", () => {
  it.each(COACH_TIMELINE_FIXTURE_NAMES.filter(fixtureRunsHere))(
    "%s is exactly what the committed builder writes",
    (name) => {
      const out = mkdtempSync(join(tmpdir(), "coach-timeline-build-"));
      roots.push(out);
      buildFixture(name, join(out, name));
      const built = listHomeFiles(join(out, name));
      const committed = listHomeFiles(join(COACH_TIMELINE_FIXTURE_DIR, name));
      committed.delete("golden.json");
      expect([...built.keys()].sort()).toEqual([...committed.keys()].sort());
      for (const [path, bytes] of built)
        expect(committed.get(path)?.equals(bytes), path).toBe(true);
    },
  );

  it.each(COACH_TIMELINE_FIXTURE_NAMES)(
    "%s golden lists every transcript turn once, visible or hidden",
    (name) => {
      const fixture = copyFixtureHome(name);
      roots.push(fixture.root);
      const turns = fixture.golden.turns;
      expect(readHiddenTurns(fixture.home, turns)).toEqual(fixture.golden.hiddenTurns);
      expect(new Set(turns.map((turn) => turn.id)).size).toBe(turns.length);
    },
  );

  it("keeps every committed fixture path short enough for a Windows checkout", () => {
    const repoRoot = resolve(import.meta.dirname, "../../..");
    const fixtures = resolve(import.meta.dirname, "fixtures");
    const tooLong = readdirSync(fixtures, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => relative(repoRoot, join(entry.parentPath, entry.name)).replaceAll("\\", "/"))
      .filter((path) => path.length > MAX_FIXTURE_PATH_LENGTH);
    expect(tooLong).toEqual([]);
  });

  it("covers the shapes the importer has to move", () => {
    const three = copyFixtureHome("three-conversations");
    const windows = copyFixtureHome("deleted-past-chat-windows");
    roots.push(three.root, windows.root);
    const files = [...listHomeFiles(three.home).keys()];
    expect(files.some((path) => path.includes(".flush-pending."))).toBe(true);
    expect(files.some((path) => path.includes(".precompact."))).toBe(true);
    expect(files.filter((path) => path.includes(".reset."))).toHaveLength(2);
    expect(three.golden.turns.some((turn) => turn.kind === "turn-interrupted")).toBe(true);
    expect(three.golden.hiddenTurns.length).toBeGreaterThan(0);
    expect(three.seed.attachments.length).toBeGreaterThan(0);
    expect(windows.seed.platform).toBe("win32");
    expect([...listHomeFiles(windows.home).keys()]).toContain(
      "sessions/68693d02ab4fbb2331b8cc39915322e48e61f06d4d1b31e7d19913202857bc8a.jsonl",
    );
  });
});
