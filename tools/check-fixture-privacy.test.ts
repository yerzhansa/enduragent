import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { main } from "./check-fixture-privacy.js";

const INGEST = "packages/kernel-node/tests/fixtures/ingest";
const GOLDEN = "packages/core/tests/fixtures/golden";
const FIT = `${INGEST}/ride.fit`;
const GPX = `${INGEST}/ride.gpx`;
const TCX = `${INGEST}/ride.tcx`;
const UNKNOWN_ID = ["i", "87654321"].join("");
const LONG_UNKNOWN_ID = ["i", "987654321"].join("");

let root: string;
let rides: Map<string, string | Buffer>;

function git(...args: string[]): void {
  execFileSync("git", args, { cwd: root, stdio: "ignore" });
}

function write(path: string, contents: string | Buffer): void {
  const full = join(root, path);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, contents);
}

function track(path: string, contents: string | Buffer): void {
  write(path, contents);
  git("add", "--", path);
}

function trackManifest(): void {
  const files = [...rides].map(([path, contents]) => ({
    path,
    sha256: createHash("sha256").update(contents).digest("hex"),
    bytes: Buffer.byteLength(contents),
    kind: "ride",
  }));
  track(`${INGEST}/manifest.json`, JSON.stringify({ schema_version: 1, files }));
}

function trackListedRide(path: string, contents: string | Buffer): void {
  rides.set(path, contents);
  track(path, contents);
  trackManifest();
}

function gpx(point: string, time = "1998-07-04T12:00:00Z"): string {
  return `<gpx version="1.1">\n<trkpt ${point}><time>${time}</time></trkpt>\n</gpx>\n`;
}

function tcx(latitude: string, longitude: string, time = "1998-07-04T12:00:00Z"): string {
  return [
    "<TrainingCenterDatabase>",
    `<Time>${time}</Time>`,
    `<Position>${latitude}${longitude}</Position>`,
    "</TrainingCenterDatabase>",
  ].join("\n");
}

function runCheck(): { readonly code: number; readonly output: string } {
  const lines: string[] = [];
  const record = (line: string): void => {
    lines.push(line);
  };
  const log = vi.spyOn(console, "log").mockImplementation(record);
  const error = vi.spyOn(console, "error").mockImplementation(record);
  try {
    return { code: main([root]), output: lines.join("\n") };
  } finally {
    log.mockRestore();
    error.mockRestore();
  }
}

function expectOneProblem(place: string, problem: RegExp): string {
  const { code, output } = runCheck();
  const [summary, ...problems] = output.split("\n");
  expect(summary).toContain("1 problem(s)");
  expect(problems).toHaveLength(1);
  expect(problems[0]).toContain(`  ${place}  `);
  expect(problems[0]).toMatch(problem);
  expect(code).toBe(1);
  return output;
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "fixture-privacy-"));
  git("init", "-q");
  rides = new Map<string, string | Buffer>([
    [FIT, Buffer.from([0x0e, 0x10, 0x00, 0xff])],
    [GPX, gpx('lat="-46.0" lon="-127.0"')],
    [
      TCX,
      tcx(
        "<LatitudeDegrees>-46.0</LatitudeDegrees>",
        "<LongitudeDegrees>-127.0</LongitudeDegrees>",
      ),
    ],
  ]);
  for (const [path, contents] of rides) track(path, contents);
  trackManifest();
  track(`${GOLDEN}/realistic-athlete.json`, '{ "1998-05-09": "1998-05-09T08:00:00" }');
  track(`${GOLDEN}/running-only.json`, '{ "start": "2026-05-09T08:00:00" }');
  track("tools/ids.ts", 'export const ids = ["i12345678", "i12345679", "i1234567"];\n');
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

describe("check-fixture-privacy", () => {
  it("passes a repository with synthetic IDs, listed rides and shifted dates", () => {
    expect(runCheck()).toEqual({ code: 0, output: "check-fixture-privacy: 7 file(s) clean." });
  });

  it("passes links and tracked files that are deleted on disk", () => {
    mkdirSync(join(root, "elsewhere"));
    symlinkSync("elsewhere", join(root, "node_modules"));
    symlinkSync("nowhere.fit", join(root, "broken.fit"));
    track("deleted.json", UNKNOWN_ID);
    rmSync(join(root, "deleted.json"));
    track("folder/deleted.json", UNKNOWN_ID);
    rmSync(join(root, "folder"), { recursive: true });
    write("folder", "a file now has the name of the folder");
    expect(runCheck().code).toBe(0);
  });

  it("passes a file that git ignores", () => {
    track(".gitignore", "private/\n");
    write("private/ride.fit", "a ride");
    write("private/notes.md", UNKNOWN_ID);
    expect(runCheck().code).toBe(0);
  });
});

describe("athlete IDs", () => {
  it.each([
    ["JSON", "data.json", `{\n  "id": "${UNKNOWN_ID}"\n}`, 2],
    ["a comment", "source.ts", `// ${LONG_UNKNOWN_ID}\n`, 1],
    ["a string after an escaped line break", "source.ts", `const csv = "id\\n${UNKNOWN_ID}";`, 1],
    ["any other text file", "notes/log.txt", `a\nb\n${UNKNOWN_ID}`, 3],
    ["a file with a zero byte", "store.db", `\0\n${UNKNOWN_ID}`, 2],
  ])("reports file and line, but never the ID, for an ID in %s", (_place, file, text, line) => {
    track(file, text);
    const output = expectOneProblem(`${file}:${line}`, /athlete ID/u);
    expect(output).not.toMatch(/i(?:87654321|987654321)/u);
  });

  it("reports an ID in a file that was never added to git", () => {
    write("notes.md", UNKNOWN_ID);
    expectOneProblem("notes.md:1", /athlete ID/u);
  });
});

describe("ride files", () => {
  it.each(["docs-of-mine/morning.fit", "tools/RIDE.FIT", "ride.Tcx", `${INGEST}/new.gpx`])(
    "reports %s when the manifest does not list it",
    (file) => {
      track(file, "a ride");
      expectOneProblem(file, /not listed/u);
    },
  );

  it("reports a ride that was never added to git", () => {
    write("apps/desktop/ride.fit", "a ride");
    expectOneProblem("apps/desktop/ride.fit", /not listed/u);
  });

  it.each([
    ["the same size", Buffer.from([0x0e, 0x10, 0x00, 0xfe])],
    ["another size", Buffer.from([0x0e, 0x10, 0x00, 0xff, 0x00])],
  ])("reports a listed ride with other bytes of %s", (_size, bytes) => {
    track(FIT, bytes);
    expectOneProblem(FIT, /size or SHA-256/u);
  });

  it("reports a listed ride that does not exist", () => {
    rmSync(join(root, FIT));
    expectOneProblem(FIT, /does not exist/u);
  });
});

describe("positions", () => {
  it.each([
    ["latitude", 'lat="52.1" lon="-127.0"'],
    ["longitude", 'lat="-46.0" lon="5.1"'],
    ["longitude before latitude", 'lon="5.1" lat="-46.0"'],
    ["single quotes and a line break", "lat\n=\n'52.1' lon='-127.0'"],
    ["a value that is not a number", 'lat="&north;" lon="-127.0"'],
    ["an empty value", 'lat="" lon="-127.0"'],
  ])("reports a listed GPX file with a position outside the synthetic area: %s", (_case, point) => {
    trackListedRide(GPX, gpx(point));
    const output = expectOneProblem(`${GPX}:2`, /position/u);
    expect(output).not.toMatch(/52\.1|5\.1/u);
  });

  it("reports the bounds of a listed GPX file", () => {
    trackListedRide(GPX, '<bounds minlat="-46" minlon="-127" maxlat="52.1" maxlon="-127"/>');
    expectOneProblem(`${GPX}:1`, /position/u);
  });

  it.each([
    [
      "latitude",
      "<LatitudeDegrees>52.1</LatitudeDegrees>",
      "<LongitudeDegrees>-127.0</LongitudeDegrees>",
    ],
    [
      "longitude",
      "<LatitudeDegrees>-46.0</LatitudeDegrees>",
      "<LongitudeDegrees>5.1</LongitudeDegrees>",
    ],
    [
      "a name with a prefix",
      "<t:LatitudeDegrees> 52.1 </t:LatitudeDegrees>",
      "<t:LongitudeDegrees>-127.0</t:LongitudeDegrees>",
    ],
  ])("reports a listed TCX file with a position outside the area: %s", (_case, lat, lon) => {
    trackListedRide(TCX, tcx(lat, lon));
    expectOneProblem(`${TCX}:3`, /position/u);
  });

  it("reports a listed ride whose text cannot be read", () => {
    trackListedRide(GPX, Buffer.from(gpx('lat="52.1" lon="5.1"'), "utf16le"));
    expectOneProblem(GPX, /UTF-8/u);
  });
});

describe("dates", () => {
  it("reports a listed GPX file with a date from 2015 on", () => {
    trackListedRide(GPX, gpx('lat="-46.0" lon="-127.0"', "2015-01-01T08:00:00Z"));
    const output = expectOneProblem(`${GPX}:2`, /date/u);
    expect(output).not.toContain("2015-01-01");
  });

  it.each(["20240509T080000Z", "1715241600", "", "&start;"])(
    "reports a listed GPX file with a time that is not written as YYYY-MM-DD: '%s'",
    (time) => {
      trackListedRide(GPX, gpx('lat="-46.0" lon="-127.0"', time));
      expectOneProblem(`${GPX}:2`, /time/u);
    },
  );

  it("reports a listed TCX file with a lap start that is not written as YYYY-MM-DD", () => {
    trackListedRide(TCX, '<Lap StartTime="20240509T080000Z"/>');
    expectOneProblem(`${TCX}:1`, /time/u);
  });

  it("reports a listed TCX file with a date from 2015 on", () => {
    trackListedRide(
      TCX,
      tcx(
        "<LatitudeDegrees>-46.0</LatitudeDegrees>",
        "<LongitudeDegrees>-127.0</LongitudeDegrees>",
        "2024-05-09T08:00:00Z",
      ),
    );
    expectOneProblem(`${TCX}:2`, /date/u);
  });

  it.each([
    ["a value", '{\n"start": "2024-05-09T08:00:00"\n}'],
    ["a key", '{\n"2024-05-09": 1\n}'],
  ])("reports a golden file with a date from 2015 on as %s", (_case, text) => {
    track(`${GOLDEN}/realistic-athlete.json`, text);
    expectOneProblem(`${GOLDEN}/realistic-athlete.json:2`, /date/u);
  });

  it("allows a recent date outside the ride files and the golden folder", () => {
    track("packages/core/tests/plan.test.ts", 'const day = "2026-05-09";');
    expect(runCheck().code).toBe(0);
  });
});
