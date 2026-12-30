import type { ArchiveManager } from "@enduragent/kernel/archive";
import {
  createRideFileLapRepository,
  createRideIntervalRepository,
  rideFileFieldsKept,
  RideRowFieldsSchema,
  type RideFileRead,
  type RideRowFields,
} from "@enduragent/kernel/planning";
import {
  CanonicalActivityReadError,
  createCanonicalActivityReader,
  type MigratorStore,
  type SqlStore,
} from "@enduragent/kernel/store";
import { intervalsRecords, readRideData } from "./plan-calendar-ride-data.js";
import type { RideFilePort, RideIntervalsPort } from "./ride-file-icu.js";
import { lapsOffThread, type RideFileParseLimits } from "./ride-file-thread.js";
import { saveIfRideInApp } from "./ride-in-app.js";
import {
  CALCULATED_LAP_FIELDS,
  lapNumbersFromSamples,
  type CalculatedLapField,
} from "./ride-row-formulas.js";

export type RideRowsVocabulary = "fit" | "intervals-icu";

export type RideLapsSource = "original-file" | "imported-file" | "times-only";
export type RideIntervalsSource = "intervals-icu" | "intervals-icu-file";

export type RideRowsPart<Source extends string> =
  | {
      readonly kind: "rows";
      readonly source: Source;
      readonly vocabulary: RideRowsVocabulary;
      readonly readAtMs: number | null;
      readonly rows: readonly RideRowFields[];
      readonly calculated?: readonly (readonly CalculatedLapField[])[];
    }
  | { readonly kind: "none"; readonly reason: "not-recorded" | "no-file" | "not-read" };

export interface RideRowsRead {
  readonly rideStartS: number;
  readonly laps: RideRowsPart<RideLapsSource>;
  readonly intervals: RideRowsPart<RideIntervalsSource>;
}

export interface RideRows {
  read(activityId: string, mode: { readonly fetch: boolean }): Promise<RideRowsRead | undefined>;
}

export interface RideRowsDeps {
  readonly store: SqlStore & Pick<MigratorStore, "transaction">;
  readonly file: Pick<RideFilePort, "read">;
  readonly intervals: RideIntervalsPort;
  readonly archive: Pick<ArchiveManager, "readArtifact">;
  readonly now: () => number;
  readonly logger?: { warn(event: string): void };
  readonly fetchWaitMs?: number;
  readonly intervalsFreshMs?: number;
  readonly parseLimits?: RideFileParseLimits;
}

const FETCH_WAIT_MS = 8_000;
const INTERVALS_FRESH_MS = 900_000;
const MAX_ROWS = 2_000;
const MAX_FIELDS = 256;
const NOT_RECORDED = { kind: "none", reason: "not-recorded" } as const;
const NO_FILE = { kind: "none", reason: "no-file" } as const;
const NOT_READ = { kind: "none", reason: "not-read" } as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function rowOf(value: unknown): RideRowFields | null {
  if (!isRecord(value)) return null;
  const kept: Record<string, RideRowFields[string]> = {};
  let count = 0;
  for (const [name, entry] of Object.entries(value)) {
    if (count >= MAX_FIELDS) break;
    const parsed = RideRowFieldsSchema.safeParse({ [name]: entry });
    if (!parsed.success) continue;
    kept[name] = parsed.data[name] as RideRowFields[string];
    count += 1;
  }
  return kept;
}

export function intervalRowsOf(payload: unknown): readonly RideRowFields[] | null {
  if (!isRecord(payload) || !Array.isArray(payload.icu_intervals)) return null;
  const listed: unknown[] = payload.icu_intervals;
  if (listed.length > MAX_ROWS) return null;
  const rows: RideRowFields[] = [];
  for (const entry of listed) {
    const row = rowOf(entry);
    if (row === null) return null;
    rows.push(row);
  }
  return rows;
}

function fileRows(read: Extract<RideFileRead, { kind: "file" }>): readonly RideRowFields[] {
  return read.laps.map((lap) => ({
    ...lap.fields,
    start_time: lap.startUtc,
    total_elapsed_time: lap.elapsedS,
    total_timer_time: lap.timerS,
  }));
}

async function within<T>(work: Promise<T>, ms: number): Promise<T | undefined> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<undefined>((resolve) => {
    timer = setTimeout(() => resolve(undefined), ms);
    timer.unref?.();
  });
  try {
    return await Promise.race([work, late]);
  } finally {
    clearTimeout(timer);
  }
}

export function createRideRows(deps: RideRowsDeps): RideRows {
  const lapRepository = createRideFileLapRepository(deps.store);
  const intervalRepository = createRideIntervalRepository(deps.store);
  const running = new Map<string, Promise<void>>();
  const fetchWaitMs = deps.fetchWaitMs ?? FETCH_WAIT_MS;
  const intervalsFreshMs = deps.intervalsFreshMs ?? INTERVALS_FRESH_MS;

  const once = async (key: string, event: string, work: () => Promise<void>): Promise<void> => {
    let started = running.get(key);
    if (started === undefined) {
      started = work()
        .catch(() => deps.logger?.warn(event))
        .finally(() => running.delete(key));
      running.set(key, started);
    }
    await within(started, fetchWaitMs);
  };

  const parsed = async (bytes: Uint8Array, rideStartS: number): Promise<RideFileRead | null> => {
    const found = await lapsOffThread(bytes, rideStartS, deps.parseLimits);
    if (found.kind === "not-a-ride-file") return null;
    return {
      kind: "file",
      laps: found.kind === "unreadable" ? [] : found.laps,
      readAtMs: deps.now(),
    };
  };

  const downloadFile = async (
    activityId: string,
    providerActivityId: string,
    rideStartS: number,
  ): Promise<void> => {
    const answer = await deps.file.read(providerActivityId);
    const read: RideFileRead | null =
      answer.kind === "none"
        ? { kind: "no-file", readAtMs: deps.now() }
        : answer.kind === "too-large"
          ? { kind: "file", laps: [], readAtMs: deps.now() }
          : await parsed(answer.bytes, rideStartS);
    if (read === null) throw new Error("The answer is not a ride file.");
    await saveIfRideInApp(deps.store, { activityId, providerActivityId }, () =>
      lapRepository.replace(activityId, read),
    );
  };

  const downloadIntervals = async (
    activityId: string,
    providerActivityId: string,
  ): Promise<void> => {
    const answer = await deps.intervals.intervals(providerActivityId);
    const intervals = answer.kind === "none" ? [] : intervalRowsOf(answer.payload);
    if (intervals === null) throw new Error("The answer is not a list of intervals.");
    await saveIfRideInApp(deps.store, { activityId, providerActivityId }, () =>
      intervalRepository.save(activityId, { readAtMs: deps.now(), intervals }),
    );
  };

  const artifactRows = async (
    relPath: string,
    rideStartS: number,
  ): Promise<readonly RideRowFields[] | null> => {
    try {
      const read = await parsed(await deps.archive.readArtifact(relPath), rideStartS);
      return read?.kind === "file" && read.laps.length > 0 ? fileRows(read) : null;
    } catch {
      deps.logger?.warn("ride_rows_archived_file_not_read");
      return null;
    }
  };

  const importedFile = async (activityId: string): Promise<string | null> => {
    const row = await deps.store.get(
      `SELECT a.archive_rel_path AS rel_path
FROM session s
JOIN ingest_cluster_state c ON c.workout_key = s.workout_key
JOIN json_each(c.cluster_report_json, '$.canonical_sources') AS source
JOIN source_artifact a
  ON a.archive_address = substr(json_extract(source.value, '$.candidate_id'), 5, 64)
WHERE s.session_key = ?
  AND json_extract(source.value, '$.concern') = s.session_seq || ':lap[]'
  AND json_extract(source.value, '$.rank') = 400
  AND json_extract(source.value, '$.candidate_id') GLOB 'fit:*'
  AND NOT (a.source = 'intervals-icu' AND a.lane = 'bulk-fit')
LIMIT 1`,
      [activityId],
    );
    return typeof row?.rel_path === "string" ? row.rel_path : null;
  };

  const generatedFile = async (providerActivityId: string): Promise<string | null> => {
    const row = await deps.store.get(
      `SELECT archive_rel_path AS rel_path FROM source_artifact
WHERE source = 'intervals-icu' AND lane = 'bulk-fit' AND external_id = ?
ORDER BY archive_epoch_s DESC LIMIT 1`,
      [providerActivityId],
    );
    return typeof row?.rel_path === "string" ? row.rel_path : null;
  };

  const lapsOf = async (
    activityId: string,
    rideStartS: number,
    providerActivityId: string | null,
    canonicalLaps: readonly RideRowFields[],
    fetch: boolean,
  ): Promise<RideRowsPart<RideLapsSource>> => {
    const imported = await importedFile(activityId);
    if (imported !== null) {
      const rows = await artifactRows(imported, rideStartS);
      if (rows !== null) {
        return { kind: "rows", source: "imported-file", vocabulary: "fit", readAtMs: null, rows };
      }
    }
    if (imported !== null || providerActivityId === null) {
      if (canonicalLaps.length === 0) return imported === null ? NO_FILE : NOT_RECORDED;
      return {
        kind: "rows",
        source: "times-only",
        vocabulary: "fit",
        readAtMs: null,
        rows: canonicalLaps,
      };
    }
    let stored = await lapRepository.read(activityId);
    if (fetch && (stored === undefined || !rideFileFieldsKept(stored))) {
      await once(`file:${activityId}`, "ride_rows_file_not_read", () =>
        downloadFile(activityId, providerActivityId, rideStartS),
      );
      stored = await lapRepository.read(activityId);
    }
    if (stored === undefined) return NOT_READ;
    if (stored.kind === "no-file") return NO_FILE;
    if (stored.laps.length === 0) return NOT_RECORDED;
    return {
      kind: "rows",
      source: rideFileFieldsKept(stored) ? "original-file" : "times-only",
      vocabulary: "fit",
      readAtMs: stored.readAtMs,
      rows: fileRows(stored),
    };
  };

  const intervalsOf = async (
    activityId: string,
    rideStartS: number,
    providerActivityId: string | null,
    fetch: boolean,
  ): Promise<RideRowsPart<RideIntervalsSource>> => {
    if (providerActivityId === null) return NOT_RECORDED;
    let stored = await intervalRepository.read(activityId);
    if (fetch && (stored === undefined || deps.now() - stored.readAtMs >= intervalsFreshMs)) {
      await once(`intervals:${activityId}`, "ride_rows_intervals_not_read", () =>
        downloadIntervals(activityId, providerActivityId),
      );
      stored = await intervalRepository.read(activityId);
    }
    if (stored !== undefined) {
      return stored.intervals.length === 0
        ? NOT_RECORDED
        : {
            kind: "rows",
            source: "intervals-icu",
            vocabulary: "intervals-icu",
            readAtMs: stored.readAtMs,
            rows: stored.intervals,
          };
    }
    const generated = await generatedFile(providerActivityId);
    const rows = generated === null ? null : await artifactRows(generated, rideStartS);
    return rows === null
      ? NOT_READ
      : { kind: "rows", source: "intervals-icu-file", vocabulary: "fit", readAtMs: null, rows };
  };

  const withCalculated = async (
    activityId: string,
    rideStartS: number,
    laps: RideRowsPart<RideLapsSource>,
  ): Promise<RideRowsPart<RideLapsSource>> => {
    if (laps.kind === "none") return laps;
    const missing = (row: RideRowFields): CalculatedLapField[] =>
      CALCULATED_LAP_FIELDS.filter((name) => typeof row[name] !== "number");
    if (laps.rows.every((row) => missing(row).length === 0)) return laps;
    const samples = (await readRideData(deps.store, activityId, null)).samples(rideStartS);
    if (samples === null) return laps;
    const calculated: CalculatedLapField[][] = [];
    const rows = laps.rows.map((row) => {
      const start = row.start_time;
      const elapsed = row.total_elapsed_time;
      if (typeof start !== "number" || typeof elapsed !== "number") {
        calculated.push([]);
        return row;
      }
      const numbers = lapNumbersFromSamples(
        samples,
        start - rideStartS,
        start - rideStartS + elapsed,
      );
      const added = missing(row).filter((name) => numbers[name] !== undefined);
      calculated.push(added);
      return added.length === 0
        ? row
        : { ...row, ...Object.fromEntries(added.map((name) => [name, numbers[name] as number])) };
    });
    return calculated.every((added) => added.length === 0) ? laps : { ...laps, rows, calculated };
  };

  return {
    async read(activityId, mode) {
      let activity;
      try {
        activity = await createCanonicalActivityReader(deps.store).getActivity({ id: activityId });
      } catch (error) {
        if (error instanceof CanonicalActivityReadError) return undefined;
        throw error;
      }
      if (activity === undefined) return undefined;
      const rideStartS = activity.startEpochSeconds;
      const records = await intervalsRecords(deps.store, activityId, null);
      const sent = records.find((record) => !record.typedIn)?.id ?? null;
      const canonicalLaps = activity.laps.flatMap((lap): RideRowFields[] =>
        lap.startEpochSeconds === null || lap.elapsedSeconds === null
          ? []
          : [
              {
                start_time: lap.startEpochSeconds,
                total_elapsed_time: lap.elapsedSeconds,
                total_timer_time: lap.timerSeconds ?? lap.elapsedSeconds,
                ...(lap.distanceMeters === null ? {} : { total_distance: lap.distanceMeters }),
              },
            ],
      );
      const [laps, intervals] = await Promise.all([
        lapsOf(activityId, rideStartS, sent, canonicalLaps, mode.fetch).then((read) =>
          withCalculated(activityId, rideStartS, read),
        ),
        intervalsOf(activityId, rideStartS, sent, mode.fetch),
      ]);
      return { rideStartS, laps, intervals };
    },
  };
}
