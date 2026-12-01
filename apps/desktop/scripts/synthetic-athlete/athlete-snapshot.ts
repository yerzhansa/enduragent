import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { addDays, localDateOf } from "./local-time.js";
import type { TestAthlete } from "./test-athlete.js";

export const SNAPSHOT_FILE_NAME = "athlete2-snapshot-before.json";
const SNAPSHOT_YEARS_EACH_WAY = 3;

export interface SnapshotEvent {
  readonly id: number;
  readonly start_date_local: string;
  readonly category: string | null;
  readonly type: string | null;
  readonly name: string | null;
  readonly external_id: string | null;
}

export interface SnapshotActivity {
  readonly id: string;
  readonly start_date_local: string;
  readonly type: string | null;
  readonly name: string | null;
  readonly external_id: string | null;
}

export interface AthleteSnapshot {
  readonly schemaVersion: 1;
  readonly takenAt: string;
  readonly timezone: string;
  readonly window: { readonly oldest: string; readonly newest: string };
  readonly rideSettings: Readonly<Record<string, unknown>>;
  readonly events: readonly SnapshotEvent[];
  readonly activities: readonly SnapshotActivity[];
}

function record(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function text(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

function rows(value: unknown, label: string): Record<string, unknown>[] {
  if (!Array.isArray(value)) throw new TypeError(`${label} response is not a list`);
  return value.map(record);
}

export async function athleteTimezone(athlete: TestAthlete): Promise<string> {
  const profile = record(await athlete.requireOk("GET", "/athlete/{id}"));
  const timezone = text(profile.timezone);
  if (timezone === null) throw new TypeError("the test athlete has no timezone");
  return timezone;
}

export async function readEvents(
  athlete: TestAthlete,
  oldest: string,
  newest: string,
): Promise<SnapshotEvent[]> {
  const value = await athlete.requireOk("GET", "/athlete/{id}/events", { query: { oldest, newest } });
  return rows(value, "events").map((event) => ({
    id: Number(event.id),
    start_date_local: String(event.start_date_local),
    category: text(event.category),
    type: text(event.type),
    name: text(event.name),
    external_id: text(event.external_id),
  }));
}

export async function readActivities(
  athlete: TestAthlete,
  oldest: string,
  newest: string,
): Promise<SnapshotActivity[]> {
  const value = await athlete.requireOk("GET", "/athlete/{id}/activities", {
    query: { oldest, newest },
  });
  return rows(value, "activities").map((activity) => ({
    id: String(activity.id),
    start_date_local: String(activity.start_date_local),
    type: text(activity.type),
    name: text(activity.name),
    external_id: text(activity.external_id),
  }));
}

export async function readRideSettings(athlete: TestAthlete): Promise<Record<string, unknown>> {
  return record(await athlete.requireOk("GET", "/athlete/{id}/sport-settings/Ride"));
}

export async function takeSnapshot(athlete: TestAthlete, nowMs: number): Promise<AthleteSnapshot> {
  const timezone = await athleteTimezone(athlete);
  const today = localDateOf(nowMs, timezone);
  const oldest = addDays(today, -365 * SNAPSHOT_YEARS_EACH_WAY);
  const newest = addDays(today, 365 * SNAPSHOT_YEARS_EACH_WAY);
  return {
    schemaVersion: 1,
    takenAt: new Date(nowMs).toISOString(),
    timezone,
    window: { oldest, newest },
    rideSettings: await readRideSettings(athlete),
    events: await readEvents(athlete, oldest, newest),
    activities: await readActivities(athlete, oldest, addDays(today, 1)),
  };
}

export async function writeSnapshotOnce(path: string, snapshot: AthleteSnapshot): Promise<void> {
  if (existsSync(path)) {
    throw new Error(`${path} already exists; the before-snapshot is written once and never replaced`);
  }
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  await writeFile(path, `${JSON.stringify(snapshot, null, 2)}\n`, { flag: "wx", mode: 0o600 });
}

export async function readSnapshot(path: string): Promise<AthleteSnapshot> {
  const parsed = record(JSON.parse(await readFile(path, "utf8")) as unknown);
  const window = record(parsed.window);
  if (
    parsed.schemaVersion !== 1 ||
    typeof parsed.takenAt !== "string" ||
    typeof parsed.timezone !== "string" ||
    typeof window.oldest !== "string" ||
    typeof window.newest !== "string"
  ) {
    throw new TypeError(`${path} is not a synthetic-athlete snapshot`);
  }
  return {
    schemaVersion: 1,
    takenAt: parsed.takenAt,
    timezone: parsed.timezone,
    window: { oldest: window.oldest, newest: window.newest },
    rideSettings: record(parsed.rideSettings),
    events: rows(parsed.events, "snapshot events").map((event) => ({
      id: Number(event.id),
      start_date_local: String(event.start_date_local),
      category: text(event.category),
      type: text(event.type),
      name: text(event.name),
      external_id: text(event.external_id),
    })),
    activities: rows(parsed.activities, "snapshot activities").map((activity) => ({
      id: String(activity.id),
      start_date_local: String(activity.start_date_local),
      type: text(activity.type),
      name: text(activity.name),
      external_id: text(activity.external_id),
    })),
  };
}
