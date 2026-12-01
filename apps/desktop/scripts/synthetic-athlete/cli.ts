import { existsSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import {
  readSnapshot,
  SNAPSHOT_FILE_NAME,
  takeSnapshot,
  writeSnapshotOnce,
} from "./athlete-snapshot.js";
import {
  deletePlanned,
  planDeletion,
  readCurrentItems,
  restoreFtp,
  verifyAgainstSnapshot,
} from "./cleanup.js";
import { SCENARIO_DAYS } from "./scenario.js";
import { seedScenario } from "./seed.js";
import {
  MANIFEST_FILE_NAME,
  readManifest,
  retireManifest,
  writeManifest,
} from "./seed-manifest.js";
import { openTestAthlete, type TestAthlete } from "./test-athlete.js";

const scriptDirectory = import.meta.dirname;

const USAGE = `Synthetic athlete tools (intervals.icu TEST athlete only)

  snapshot   save events, Ride sport settings and activities once, before seeding
  seed       upload the synthetic rides and calendar events, write the seed manifest (resumable)
  status     compare the athlete with the snapshot and the manifest; changes nothing
  cleanup    delete exactly what the manifest lists, restore FTP if it changed, verify against the snapshot

Options:
  --env-file <path>     .env with INTERVALS_ATHLETE_ID_2 and INTERVALS_API_KEY_2 (default: nearest .env above)
  --out <dir>           snapshot and manifest folder (default: <folder of .env>/.audit/synthetic)
  --only <keys>         seed: only scenario days whose event or ride key is listed (comma separated)
                        cleanup: delete only the manifest items with these keys and keep the rest seeded
  --include-orphans     cleanup: also delete enduragent-synth-* items the manifest does not list`;

function write(line: string): void {
  process.stdout.write(`${line}\n`);
}

async function snapshotCommand(athlete: TestAthlete, out: string): Promise<void> {
  const snapshot = await takeSnapshot(athlete, Date.now());
  const path = join(out, SNAPSHOT_FILE_NAME);
  await writeSnapshotOnce(path, snapshot);
  write(
    `snapshot ${path}: ${snapshot.events.length} events, ${snapshot.activities.length} activities, Ride FTP ${String(snapshot.rideSettings.ftp)} W`,
  );
}

function requireSnapshot(out: string): string {
  const path = join(out, SNAPSHOT_FILE_NAME);
  if (!existsSync(path)) throw new Error(`no ${path}; run the snapshot command first`);
  return path;
}

async function seedCommand(
  athlete: TestAthlete,
  out: string,
  only: string | undefined,
): Promise<void> {
  const snapshot = await readSnapshot(requireSnapshot(out));
  const manifestPath = join(out, MANIFEST_FILE_NAME);
  const keys = only === undefined ? null : keyList(only);
  const days =
    keys === null
      ? SCENARIO_DAYS
      : SCENARIO_DAYS.filter(
          (day) => keys.has(day.event?.key ?? "") || keys.has(day.ride?.key ?? ""),
        );
  const manifest = await seedScenario({
    athlete,
    snapshot,
    days,
    manifest: await readManifest(manifestPath),
    manifestPath,
    nowMs: Date.now(),
    progress: write,
  });
  write(
    `manifest ${manifestPath}: ${manifest.events.length} events, ${manifest.activities.length} activities, anchored on ${manifest.anchorDate}`,
  );
}

async function statusCommand(athlete: TestAthlete, out: string): Promise<void> {
  const snapshot = await readSnapshot(requireSnapshot(out));
  const manifest = await readManifest(join(out, MANIFEST_FILE_NAME));
  const current = await readCurrentItems(athlete, snapshot, manifest);
  const plan = planDeletion({ snapshot, manifest, current, includeOrphans: false });
  write(
    `manifest: ${manifest === null ? "none" : `${manifest.events.length} events, ${manifest.activities.length} activities`}`,
  );
  write(
    `on intervals.icu now: ${plan.events.length} manifest events, ${plan.activities.length} manifest activities`,
  );
  write(
    `orphans (synthetic, not in the manifest): ${plan.orphanEvents.length + plan.orphanActivities.length}`,
  );
  for (const line of (await verifyAgainstSnapshot(athlete, snapshot, manifest)).lines) write(line);
}

function keyList(only: string): ReadonlySet<string> {
  return new Set(only.split(",").map((key) => key.trim()));
}

async function partialCleanupCommand(
  athlete: TestAthlete,
  out: string,
  only: string,
): Promise<void> {
  const snapshot = await readSnapshot(requireSnapshot(out));
  const manifestPath = join(out, MANIFEST_FILE_NAME);
  const manifest = await readManifest(manifestPath);
  if (manifest === null) throw new Error(`no ${manifestPath}; nothing to clean up`);
  const keys = keyList(only);
  const selected = {
    events: manifest.events.filter((event) => keys.has(event.key)),
    activities: manifest.activities.filter((activity) => keys.has(activity.key)),
  };
  if (selected.events.length + selected.activities.length === 0) {
    throw new Error(`the manifest lists no item with key ${[...keys].join(", ")}`);
  }
  const current = await readCurrentItems(athlete, snapshot, manifest);
  await deletePlanned(
    athlete,
    planDeletion({ snapshot, manifest: selected, current, includeOrphans: false }),
    write,
  );
  await writeManifest(manifestPath, {
    ...manifest,
    events: manifest.events.filter((event) => !keys.has(event.key)),
    activities: manifest.activities.filter((activity) => !keys.has(activity.key)),
  });
  write(
    `removed ${selected.events.length + selected.activities.length} items from ${manifestPath}; the rest stay seeded`,
  );
}

async function cleanupCommand(
  athlete: TestAthlete,
  out: string,
  includeOrphans: boolean,
): Promise<boolean> {
  const snapshot = await readSnapshot(requireSnapshot(out));
  const manifestPath = join(out, MANIFEST_FILE_NAME);
  const manifest = await readManifest(manifestPath);
  const current = await readCurrentItems(athlete, snapshot, manifest);
  const plan = planDeletion({ snapshot, manifest, current, includeOrphans });
  const skipped = plan.orphanEvents.length + plan.orphanActivities.length;
  if (skipped > 0 && !includeOrphans) {
    write(
      `${skipped} synthetic items are not in the manifest and were left; pass --include-orphans to delete them`,
    );
  }
  await deletePlanned(athlete, plan, write);
  write(await restoreFtp(athlete, snapshot));
  const report = await verifyAgainstSnapshot(athlete, snapshot, manifest);
  for (const line of report.lines) write(line);
  if (report.ok && manifest !== null)
    write(`manifest retired to ${await retireManifest(manifestPath, Date.now())}`);
  write(report.ok ? "CLEANUP VERIFIED" : "CLEANUP NOT VERIFIED");
  return report.ok;
}

async function main(): Promise<void> {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: {
      "env-file": { type: "string" },
      out: { type: "string" },
      only: { type: "string" },
      "include-orphans": { type: "boolean" },
      help: { type: "boolean" },
    },
  });
  const command = positionals[0];
  if (values.help === true || command === undefined) {
    write(USAGE);
    return;
  }
  const athlete = await openTestAthlete({ scriptDirectory, envFile: values["env-file"] });
  const out = values.out ?? athlete.auditRoot;
  if (command === "snapshot") await snapshotCommand(athlete, out);
  else if (command === "seed") await seedCommand(athlete, out, values.only);
  else if (command === "status") await statusCommand(athlete, out);
  else if (command === "cleanup" && values.only !== undefined)
    await partialCleanupCommand(athlete, out, values.only);
  else if (command === "cleanup") {
    if (!(await cleanupCommand(athlete, out, values["include-orphans"] === true)))
      process.exitCode = 1;
  } else throw new TypeError(`unknown command ${command}\n\n${USAGE}`);
}

await main();
