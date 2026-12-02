import {
  readActivities,
  readEvents,
  readRideSettings,
  type AthleteSnapshot,
  type SnapshotActivity,
  type SnapshotEvent,
} from "./athlete-snapshot.js";
import { addDays } from "./local-time.js";
import { hasSyntheticExternalId } from "./seed.js";
import type { SeedManifest } from "./seed-manifest.js";
import type { TestAthlete } from "./test-athlete.js";

export interface AthleteItems {
  readonly events: readonly SnapshotEvent[];
  readonly activities: readonly SnapshotActivity[];
}

export interface DeletionPlan {
  readonly events: readonly SnapshotEvent[];
  readonly activities: readonly SnapshotActivity[];
  readonly orphanEvents: readonly SnapshotEvent[];
  readonly orphanActivities: readonly SnapshotActivity[];
}

export function planDeletion(input: {
  readonly snapshot: Pick<AthleteSnapshot, "events" | "activities">;
  readonly manifest: Pick<SeedManifest, "events" | "activities"> | null;
  readonly current: AthleteItems;
  readonly includeOrphans: boolean;
}): DeletionPlan {
  const protectedEvents = new Set(input.snapshot.events.map((event) => event.id));
  const protectedActivities = new Set(input.snapshot.activities.map((activity) => activity.id));
  const listedEvents = new Set((input.manifest?.events ?? []).map((event) => event.id));
  const listedActivities = new Set(
    (input.manifest?.activities ?? []).map((activity) => activity.id),
  );
  const candidateEvents = input.current.events.filter(
    (event) => hasSyntheticExternalId(event.external_id) && !protectedEvents.has(event.id),
  );
  const candidateActivities = input.current.activities.filter(
    (activity) =>
      hasSyntheticExternalId(activity.external_id) && !protectedActivities.has(activity.id),
  );
  const orphanEvents = candidateEvents.filter((event) => !listedEvents.has(event.id));
  const orphanActivities = candidateActivities.filter(
    (activity) => !listedActivities.has(activity.id),
  );
  return {
    events: candidateEvents.filter((event) => listedEvents.has(event.id) || input.includeOrphans),
    activities: candidateActivities.filter(
      (activity) => listedActivities.has(activity.id) || input.includeOrphans,
    ),
    orphanEvents,
    orphanActivities,
  };
}

export async function readCurrentItems(
  athlete: TestAthlete,
  snapshot: AthleteSnapshot,
  manifest: SeedManifest | null,
): Promise<AthleteItems> {
  const dates = [
    snapshot.window.oldest,
    snapshot.window.newest,
    ...(manifest?.events ?? []).map((event) => event.date),
    ...(manifest?.activities ?? []).map((activity) => activity.date),
  ].sort();
  const oldest = dates[0] ?? snapshot.window.oldest;
  const newest = dates.at(-1) ?? snapshot.window.newest;
  return {
    events: await readEvents(athlete, oldest, newest),
    activities: await readActivities(athlete, oldest, addDays(newest, 1)),
  };
}

export interface VerificationReport {
  readonly ok: boolean;
  readonly lines: readonly string[];
}

export async function verifyAgainstSnapshot(
  athlete: TestAthlete,
  snapshot: AthleteSnapshot,
  manifest: SeedManifest | null,
): Promise<VerificationReport> {
  const current = await readCurrentItems(athlete, snapshot, manifest);
  const settings = await readRideSettings(athlete);
  const eventIds = new Set(current.events.map((event) => event.id));
  const activityIds = new Set(current.activities.map((activity) => activity.id));
  const missingEvents = snapshot.events.filter((event) => !eventIds.has(event.id));
  const missingActivities = snapshot.activities.filter((activity) => !activityIds.has(activity.id));
  const leftovers = [
    ...current.events.filter((event) => hasSyntheticExternalId(event.external_id)),
    ...current.activities.filter((activity) => hasSyntheticExternalId(activity.external_id)),
  ];
  const snapshotEventIds = new Set(snapshot.events.map((event) => event.id));
  const snapshotActivityIds = new Set(snapshot.activities.map((activity) => activity.id));
  const strangers =
    current.events.filter(
      (event) => !snapshotEventIds.has(event.id) && !hasSyntheticExternalId(event.external_id),
    ).length +
    current.activities.filter(
      (activity) =>
        !snapshotActivityIds.has(activity.id) && !hasSyntheticExternalId(activity.external_id),
    ).length;
  const ftpMatches =
    settings.ftp === snapshot.rideSettings.ftp &&
    settings.indoor_ftp === snapshot.rideSettings.indoor_ftp;
  const lines = [
    `snapshot events still present: ${snapshot.events.length - missingEvents.length}/${snapshot.events.length}`,
    `snapshot activities still present: ${snapshot.activities.length - missingActivities.length}/${snapshot.activities.length}`,
    `synthetic items left: ${leftovers.length}`,
    `items added by someone else since the snapshot (untouched): ${strangers}`,
    `Ride FTP ${String(settings.ftp)} W, indoor ${String(settings.indoor_ftp)}; snapshot ${String(snapshot.rideSettings.ftp)} W, indoor ${String(snapshot.rideSettings.indoor_ftp)}`,
  ];
  return {
    ok:
      missingEvents.length === 0 &&
      missingActivities.length === 0 &&
      leftovers.length === 0 &&
      ftpMatches,
    lines,
  };
}

export async function restoreFtp(athlete: TestAthlete, snapshot: AthleteSnapshot): Promise<string> {
  const settings = await readRideSettings(athlete);
  const wanted = { ftp: snapshot.rideSettings.ftp, indoor_ftp: snapshot.rideSettings.indoor_ftp };
  if (settings.ftp === wanted.ftp && settings.indoor_ftp === wanted.indoor_ftp) {
    return `Ride FTP already ${String(wanted.ftp)} W; sport settings left untouched`;
  }
  await athlete.requireOk("PUT", `/athlete/{id}/sport-settings/${String(settings.id)}`, {
    query: { recalcHrZones: false },
    json: wanted,
  });
  return `Ride FTP restored from ${String(settings.ftp)} W to ${String(wanted.ftp)} W`;
}

export async function deletePlanned(
  athlete: TestAthlete,
  plan: DeletionPlan,
  progress: (line: string) => void,
): Promise<void> {
  for (const activity of plan.activities) {
    await athlete.requireOk("DELETE", `/activity/${encodeURIComponent(activity.id)}`);
    progress(`deleted activity ${activity.start_date_local.slice(0, 10)} ${activity.name ?? ""}`);
  }
  for (const event of plan.events) {
    await athlete.requireOk("DELETE", `/athlete/{id}/events/${String(event.id)}`);
    progress(`deleted event    ${event.start_date_local.slice(0, 10)} ${event.name ?? ""}`);
  }
}
