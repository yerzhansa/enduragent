import { randomInt } from "node:crypto";
import { readActivities, readEvents, readRideSettings, type AthleteSnapshot } from "./athlete-snapshot.js";
import { encodeFitActivity } from "./fit-writer.js";
import { addDays, localDateOf, localDateTimeText, localTimeToEpochSeconds } from "./local-time.js";
import { rideTrace, workoutDescription, workoutSeconds } from "./ride-profiles.js";
import type { ScenarioDay, ScenarioEvent, ScenarioFileRide, ScenarioManualRide } from "./scenario.js";
import { writeManifest, type SeedManifest } from "./seed-manifest.js";
import { SYNTHETIC_EXTERNAL_ID_PREFIX, type TestAthlete } from "./test-athlete.js";

const PLACEMENT_SEARCH_DAYS = 10;

function record(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

export function placeScenarioDays(
  days: readonly ScenarioDay[],
  anchorDate: string,
  occupied: ReadonlySet<string>,
): ReadonlyMap<ScenarioDay, string> {
  const taken = new Set(occupied);
  const placed = new Map<ScenarioDay, string>();
  for (const day of days) {
    const direction = day.offset < 0 ? -1 : 1;
    let found: string | undefined;
    for (let step = 0; step <= PLACEMENT_SEARCH_DAYS && found === undefined; step += 1) {
      const candidate = addDays(anchorDate, day.offset + direction * step);
      if (!taken.has(candidate)) found = candidate;
    }
    if (found === undefined) {
      throw new Error(`no free day near offset ${day.offset}; the calendar is too full to seed`);
    }
    taken.add(found);
    placed.set(day, found);
  }
  return placed;
}

export function syntheticExternalId(key: string): string {
  return `${SYNTHETIC_EXTERNAL_ID_PREFIX}${key}`;
}

export function hasSyntheticExternalId(value: string | null | undefined): boolean {
  return typeof value === "string" && value.startsWith(SYNTHETIC_EXTERNAL_ID_PREFIX);
}

function eventBody(event: ScenarioEvent, date: string): Record<string, unknown> {
  const blocks = event.blocks;
  return {
    category: event.category,
    type: "Ride",
    start_date_local: `${date}T00:00:00`,
    name: event.name,
    external_id: syntheticExternalId(event.key),
    ...(blocks === undefined
      ? { description: event.description ?? "", moving_time: event.movingS ?? 0 }
      : { description: workoutDescription(blocks), moving_time: workoutSeconds(blocks) }),
  };
}

function fitBytes(
  ride: ScenarioFileRide,
  date: string,
  timezone: string,
  ftpWatts: number,
  nowMs: number,
): Uint8Array<ArrayBuffer> {
  const startEpochS = localTimeToEpochSeconds(date, ride.startMinute, timezone);
  const trace = rideTrace({
    blocks: ride.blocks,
    ftpWatts,
    variant: ride.variant,
    power: ride.sensors === "power-and-heart-rate",
    outdoor: ride.setting === "outdoor",
    seed: startEpochS,
  });
  const localEpochS = Date.parse(`${localDateTimeText(date, ride.startMinute)}Z`) / 1_000;
  return encodeFitActivity({
    startEpochS,
    createdEpochS: Math.floor(nowMs / 1_000),
    serialNumber: randomInt(1_000_000, 2_000_000_000),
    timezoneOffsetS: localEpochS - startEpochS,
    subSport: ride.setting === "outdoor" ? "road" : "indoor",
    samples: trace.samples,
    laps: trace.laps,
  });
}

async function uploadRide(
  athlete: TestAthlete,
  ride: ScenarioFileRide,
  bytes: Uint8Array<ArrayBuffer>,
  pairedEventId: number | null,
): Promise<string> {
  const form = new FormData();
  form.append("file", new Blob([bytes], { type: "application/octet-stream" }), `${ride.key}.fit`);
  const response = await athlete.request("POST", "/athlete/{id}/activities", {
    form,
    query: {
      name: ride.name,
      external_id: syntheticExternalId(ride.key),
      device_name: "Synthetic head unit",
      ...(pairedEventId === null ? {} : { paired_event_id: pairedEventId }),
    },
  });
  const ids = Array.isArray(record(response.json).activities)
    ? (record(response.json).activities as unknown[]).map((entry) => String(record(entry).id))
    : [];
  if (response.status !== 201 || ids.length !== 1 || ids[0] === undefined) {
    throw new Error(
      `upload of ${ride.key} answered ${response.status} with ${ids.length} new activities; a duplicate file is never recorded`,
    );
  }
  return ids[0];
}

async function createManual(
  athlete: TestAthlete,
  ride: ScenarioManualRide,
  date: string,
): Promise<string> {
  const created = record(
    await athlete.requireOk("POST", "/athlete/{id}/activities/manual", {
      json: {
        type: "Ride",
        name: ride.name,
        start_date_local: localDateTimeText(date, ride.startMinute),
        moving_time: ride.movingS,
        elapsed_time: ride.movingS,
        distance: ride.distanceM,
        external_id: syntheticExternalId(ride.key),
      },
    }),
  );
  if (created.id === undefined) throw new Error(`manual activity ${ride.key} returned no id`);
  return String(created.id);
}

export interface SeedProgress {
  (line: string): void;
}

export async function seedScenario(input: {
  readonly athlete: TestAthlete;
  readonly snapshot: AthleteSnapshot;
  readonly days: readonly ScenarioDay[];
  readonly manifest: SeedManifest | null;
  readonly manifestPath: string;
  readonly nowMs: number;
  readonly progress: SeedProgress;
}): Promise<SeedManifest> {
  const { athlete, snapshot, progress } = input;
  const timezone = snapshot.timezone;
  const settings = await readRideSettings(athlete);
  if (typeof settings.ftp !== "number") throw new Error("the test athlete has no Ride FTP");
  const manifest: SeedManifest = input.manifest ?? {
    schemaVersion: 1,
    anchorDate: localDateOf(input.nowMs, timezone),
    timezone,
    ftpWatts: settings.ftp,
    startedAt: new Date(input.nowMs).toISOString(),
    events: [],
    activities: [],
  };
  const known = new Set([
    ...manifest.events.map((event) => event.id.toString()),
    ...manifest.activities.map((activity) => activity.id),
  ]);
  const oldest = addDays(manifest.anchorDate, -60);
  const newest = addDays(manifest.anchorDate, 120);
  const events = await readEvents(athlete, oldest, newest);
  const activities = await readActivities(athlete, oldest, addDays(manifest.anchorDate, 1));
  const strangers = [
    ...events.filter((event) => hasSyntheticExternalId(event.external_id) && !known.has(String(event.id))),
    ...activities.filter((activity) => hasSyntheticExternalId(activity.external_id) && !known.has(activity.id)),
  ];
  if (strangers.length > 0) {
    throw new Error(
      `${strangers.length} ${SYNTHETIC_EXTERNAL_ID_PREFIX}* items exist that the manifest does not list; run cleanup --include-orphans first`,
    );
  }
  const ours = new Set([...manifest.events.map((event) => event.date), ...manifest.activities.map((activity) => activity.date)]);
  const occupied = new Set(
    [...events.map((event) => event.start_date_local), ...activities.map((activity) => activity.start_date_local)]
      .map((value) => value.slice(0, 10))
      .filter((date) => !ours.has(date)),
  );
  const placed = placeScenarioDays(input.days, manifest.anchorDate, occupied);
  for (const day of input.days) {
    const date = placed.get(day);
    if (date === undefined) continue;
    let eventId: number | null = null;
    if (day.event !== undefined) {
      const done = manifest.events.find((entry) => entry.key === day.event?.key);
      if (done === undefined) {
        const created = record(
          await athlete.requireOk("POST", "/athlete/{id}/events", {
            query: { upsertOnUid: false },
            json: eventBody(day.event, date),
          }),
        );
        eventId = Number(created.id);
        if (!Number.isSafeInteger(eventId)) throw new Error(`event ${day.event.key} returned no id`);
        manifest.events.push({
          key: day.event.key,
          id: eventId,
          externalId: syntheticExternalId(day.event.key),
          date,
          category: day.event.category,
          name: day.event.name,
          purpose: day.purpose,
        });
        await writeManifest(input.manifestPath, manifest);
        progress(`event  ${date} ${day.event.category.padEnd(7)} ${day.event.name}`);
      } else {
        eventId = done.id;
      }
    }
    const ride = day.ride;
    if (ride === undefined || manifest.activities.some((entry) => entry.key === ride.key)) continue;
    const id =
      ride.kind === "file"
        ? await uploadRide(athlete, ride, fitBytes(ride, date, timezone, manifest.ftpWatts, input.nowMs), eventId)
        : await createManual(athlete, ride, date);
    manifest.activities.push({
      key: ride.key,
      id,
      externalId: syntheticExternalId(ride.key),
      date,
      name: ride.name,
      source: ride.kind === "file" ? "fit-upload" : "manual",
      pairedEventKey: ride.kind === "file" ? (day.event?.key ?? null) : null,
      purpose: day.purpose,
    });
    await writeManifest(input.manifestPath, manifest);
    progress(`ride   ${date} ${ride.kind === "file" ? "fit   " : "manual"}  ${ride.name}`);
  }
  return manifest;
}

export function fitForPreview(
  ride: ScenarioFileRide,
  date: string,
  timezone: string,
  ftpWatts: number,
  nowMs: number,
): Uint8Array<ArrayBuffer> {
  return fitBytes(ride, date, timezone, ftpWatts, nowMs);
}
