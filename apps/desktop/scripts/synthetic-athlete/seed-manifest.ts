import { existsSync } from "node:fs";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

export const MANIFEST_FILE_NAME = "seed-manifest.json";

export interface ManifestEvent {
  readonly key: string;
  readonly id: number;
  readonly externalId: string;
  readonly date: string;
  readonly category: string;
  readonly name: string;
  readonly purpose: string;
}

export interface ManifestActivity {
  readonly key: string;
  readonly id: string;
  readonly externalId: string;
  readonly date: string;
  readonly name: string;
  readonly source: "fit-upload" | "manual";
  readonly pairedEventKey: string | null;
  readonly purpose: string;
}

export interface SeedManifest {
  readonly schemaVersion: 1;
  readonly anchorDate: string;
  readonly timezone: string;
  readonly ftpWatts: number;
  readonly startedAt: string;
  events: ManifestEvent[];
  activities: ManifestActivity[];
}

function record(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function list(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value) ? value.map(record) : [];
}

export async function readManifest(path: string): Promise<SeedManifest | null> {
  if (!existsSync(path)) return null;
  const parsed = record(JSON.parse(await readFile(path, "utf8")) as unknown);
  if (
    parsed.schemaVersion !== 1 ||
    typeof parsed.anchorDate !== "string" ||
    typeof parsed.timezone !== "string" ||
    typeof parsed.ftpWatts !== "number" ||
    typeof parsed.startedAt !== "string"
  ) {
    throw new TypeError(`${path} is not a synthetic-athlete seed manifest`);
  }
  return {
    schemaVersion: 1,
    anchorDate: parsed.anchorDate,
    timezone: parsed.timezone,
    ftpWatts: parsed.ftpWatts,
    startedAt: parsed.startedAt,
    events: list(parsed.events).map((event) => ({
      key: String(event.key),
      id: Number(event.id),
      externalId: String(event.externalId),
      date: String(event.date),
      category: String(event.category),
      name: String(event.name),
      purpose: String(event.purpose),
    })),
    activities: list(parsed.activities).map((activity) => ({
      key: String(activity.key),
      id: String(activity.id),
      externalId: String(activity.externalId),
      date: String(activity.date),
      name: String(activity.name),
      source: activity.source === "manual" ? "manual" : "fit-upload",
      pairedEventKey: typeof activity.pairedEventKey === "string" ? activity.pairedEventKey : null,
      purpose: String(activity.purpose),
    })),
  };
}

export async function writeManifest(path: string, manifest: SeedManifest): Promise<void> {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  const partial = `${path}.partial`;
  await writeFile(partial, `${JSON.stringify(manifest, null, 2)}\n`, { mode: 0o600 });
  await rename(partial, path);
}

export async function retireManifest(path: string, nowMs: number): Promise<string> {
  const stamp = new Date(nowMs).toISOString().replaceAll(":", "").replace(/\.\d+Z$/u, "Z");
  const retired = path.replace(/\.json$/u, `.cleaned-${stamp}.json`);
  await rename(path, retired);
  return retired;
}
