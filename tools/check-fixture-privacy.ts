import { isUtf8 } from "node:buffer";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, lstatSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { nonFlagArgs, runGateCli } from "./lint-fs.js";

const GATE = "check-fixture-privacy";
const GIT_OUTPUT_LIMIT = 64 * 1024 * 1024;

const ATHLETE_ID = /(?:\b|(?<=\\[bfnrtv0]))i\d{8,9}\b/gu;
const SYNTHETIC_IDS: ReadonlySet<string> = new Set(["i12345678", "i12345679"]);

const RIDE_MANIFEST = "packages/kernel-node/tests/fixtures/ingest/manifest.json";
const RIDE_FILE = /\.(?:fit|tcx|gpx)$/iu;
const RIDE_TEXT_FILE = /\.(?:tcx|gpx)$/iu;
const SYNTHETIC_AREA = [
  {
    min: -48,
    max: -44,
    degrees:
      /\b(?:min|max)?lat\s*=\s*["']?([^"'>]*)|<(?:[\w.-]+:)?LatitudeDegrees\b[^>]*>([^<]*)/giu,
  },
  {
    min: -130,
    max: -124,
    degrees:
      /\b(?:min|max)?lon\s*=\s*["']?([^"'>]*)|<(?:[\w.-]+:)?LongitudeDegrees\b[^>]*>([^<]*)/giu,
  },
];

const DATE = /(\d{4})-\d{2}-\d{2}/gu;
const TIME_WITHOUT_DATE =
  /(?:<(?:[\w.-]+:)?time(?=[\s/>])[^>]*>|\bStartTime\s*=\s*["'])(?!\s*\d{4}-\d{2}-\d{2})/giu;
const FIRST_FORBIDDEN_YEAR = 2015;
const GOLDEN_FOLDER = "packages/core/tests/fixtures/golden/";
const SYNTHETIC_GOLDEN_FILES: ReadonlySet<string> = new Set([
  "new-athlete-empty.json",
  "data-gap-mid-history.json",
  "boundary-monotony.json",
  "boundary-sum-strain.json",
  "boundary-zone-total-secs.json",
  "multisport-tie.json",
  "multisport-thin-primary.json",
  "populated-benchmark-and-consistency.json",
  "rest-week-with-baseline.json",
  "dfa-equipped.json",
  "running-only.json",
  "post-break-resume.json",
  "zero-activities.json",
]);

const RideManifestSchema = z.object({
  files: z.array(z.object({ path: z.string(), bytes: z.number(), sha256: z.string() })),
});

interface PrivacyProblem {
  readonly place: string;
  readonly problem: string;
}

function repositoryFiles(root: string): ReadonlySet<string> {
  const output = execFileSync(
    "git",
    ["ls-files", "-z", "--cached", "--others", "--exclude-standard"],
    { cwd: root, encoding: "utf8", maxBuffer: GIT_OUTPUT_LIMIT },
  );
  const isRegularFile = (file: string): boolean => {
    const path = join(root, file);
    return existsSync(path) && lstatSync(path).isFile();
  };
  return new Set(output.split("\0").filter((file) => file !== "" && isRegularFile(file)));
}

function problemAt(
  file: string,
  text: string,
  match: RegExpExecArray | undefined,
  problem: string,
): PrivacyProblem[] {
  if (match === undefined) return [];
  const line = text.slice(0, match.index).split("\n").length;
  return [{ place: `${file}:${line}`, problem }];
}

function athleteIdProblems(file: string, text: string): PrivacyProblem[] {
  const problem = `looks like a real athlete ID; use ${[...SYNTHETIC_IDS].join(" or ")}`;
  return [...text.matchAll(ATHLETE_ID)]
    .filter((match) => !SYNTHETIC_IDS.has(match[0]))
    .flatMap((match) => problemAt(file, text, match, problem));
}

function dateProblems(file: string, text: string): PrivacyProblem[] {
  const date = [...text.matchAll(DATE)].find((match) => Number(match[1]) >= FIRST_FORBIDDEN_YEAR);
  const problem = `has a date from ${FIRST_FORBIDDEN_YEAR} or later; shift it to the 1990s`;
  return problemAt(file, text, date, problem);
}

function unreadableTimeProblems(file: string, text: string): PrivacyProblem[] {
  const [time] = text.matchAll(TIME_WITHOUT_DATE);
  return problemAt(file, text, time, "has a time that does not start with a date as YYYY-MM-DD");
}

function positionProblems(file: string, text: string): PrivacyProblem[] {
  const [position] = SYNTHETIC_AREA.flatMap(({ min, max, degrees }) =>
    [...text.matchAll(degrees)].filter((match) => {
      const value = Number(match[1] ?? match[2]);
      return !(value >= min && value <= max);
    }),
  );
  return problemAt(file, text, position, "has a position outside the synthetic area");
}

function rideTextProblems(file: string, bytes: Buffer): PrivacyProblem[] {
  if (!isUtf8(bytes) || bytes.includes(0)) {
    return [
      { place: file, problem: "is not UTF-8 text, so its positions and dates cannot be checked" },
    ];
  }
  const text = bytes.toString("utf8");
  return [
    ...positionProblems(file, text),
    ...dateProblems(file, text),
    ...unreadableTimeProblems(file, text),
  ];
}

function rideManifestProblems(root: string, files: ReadonlySet<string>): PrivacyProblem[] {
  const manifest = RideManifestSchema.parse(
    JSON.parse(readFileSync(join(root, RIDE_MANIFEST), "utf8")),
  );
  const listed = new Set(manifest.files.map((ride) => ride.path));
  const unlisted = [...files]
    .filter((file) => RIDE_FILE.test(file) && !listed.has(file))
    .map((file) => ({
      place: file,
      problem: `is a ride file that is not listed in ${RIDE_MANIFEST}; never add a real ride`,
    }));
  const changed = manifest.files.flatMap((ride) => {
    if (!files.has(ride.path)) {
      return [{ place: ride.path, problem: `is listed in ${RIDE_MANIFEST}, but does not exist` }];
    }
    const bytes = readFileSync(join(root, ride.path));
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    if (bytes.length === ride.bytes && sha256 === ride.sha256) return [];
    return [{ place: ride.path, problem: `has another size or SHA-256 than in ${RIDE_MANIFEST}` }];
  });
  return [...unlisted, ...changed];
}

function mustHaveShiftedDates(file: string): boolean {
  return (
    file.startsWith(GOLDEN_FOLDER) && !SYNTHETIC_GOLDEN_FILES.has(file.slice(GOLDEN_FOLDER.length))
  );
}

function findPrivacyProblems(root: string, files: ReadonlySet<string>): PrivacyProblem[] {
  const contentProblems = [...files].flatMap((file) => {
    const bytes = readFileSync(join(root, file));
    const text = bytes.toString("utf8");
    return [
      ...athleteIdProblems(file, text),
      ...(RIDE_TEXT_FILE.test(file) ? rideTextProblems(file, bytes) : []),
      ...(mustHaveShiftedDates(file) ? dateProblems(file, text) : []),
    ];
  });
  return [...rideManifestProblems(root, files), ...contentProblems];
}

export function main(argv: readonly string[]): number {
  const root = nonFlagArgs(argv)[0] ?? ".";
  const files = repositoryFiles(root);
  const problems = findPrivacyProblems(root, files);
  if (problems.length === 0) {
    console.log(`${GATE}: ${files.size} file(s) clean.`);
    return 0;
  }
  console.error(`${GATE}: ${problems.length} problem(s) found:`);
  for (const { place, problem } of problems) console.error(`  ${place}  ${problem}`);
  return 1;
}

runGateCli(import.meta.url, main);
