import type { ArchiveWriteResult } from "@enduragent/kernel/archive";
import type { HttpResponse } from "@enduragent/kernel/ports";
import { canonicalJson, type ArchiveInstant } from "@enduragent/kernel/archive";
import {
  assertProjectionEvidenceEqual,
  parseCanonicalProjectionValue,
} from "@enduragent/kernel/reference/local-bundle";
import type { SourceWatermark, SyncBudget } from "@enduragent/kernel/store";
import {
  landWellnessRow,
  mapActivityLanding,
  mapSettingsLanding,
  normalizeStreamLanding,
  type WellnessLanding,
} from "./landing.js";
import {
  civilDateEpochSeconds,
  compareBinary,
  parseCivilDate,
  parseCursor,
  type CursorRange,
  type RangeCursor,
} from "./cursor.js";
import { createRequester, IntervalsHttpError, MIN_CONFIGURED_INTERVAL_MS } from "./http.js";
import { createActivityPresenceCheck } from "./activity-presence.js";
import { createReferenceCapture } from "./reference-capture-source.js";
import {
  activityIndex,
  baseContentType,
  bulkUrl,
  checkpoint,
  endpointUrl,
  fetchJson,
  fitUrl,
  hasNoFile,
  nextCursor,
  nonempty,
  objectRow,
  rangeUrl,
  rowInstant,
  settingEpoch,
  settingsIdentity,
  streamUrl,
  ZIP_TYPE,
} from "./source-requests.js";
import {
  BULK_FIT_BATCH_SIZE,
  BULK_SAFE_ACTIVITY_ID,
  MAX_FIT_BYTES,
  MAX_ZIP_BYTES,
  extractBulkFitZip,
} from "./zip.js";
import {
  INTERVALS_ICU_CAPABILITIES,
  INTERVALS_ICU_SOURCE_ID,
  ZERO_DROPPED_ACTIVITY_ROWS,
  type DroppedActivityRowEvidence,
  type IntervalsIcuArtifact,
  type IntervalsIcuCaptureSource,
  type IntervalsIcuSourceOptions,
} from "./types.js";

interface FitReady {
  readonly activityId: string;
  readonly startUtc: number;
  readonly bytes: Uint8Array;
  readonly archive: ArchiveWriteResult;
}

export function createIntervalsIcuSource(
  options: IntervalsIcuSourceOptions,
): IntervalsIcuCaptureSource {
  const athleteId = nonempty(options.athleteId, "athlete id");
  const range: CursorRange = {
    oldest: parseCivilDate(options.historyOldestDate ?? "1900-01-01"),
    newest: parseCivilDate(options.historyNewestDate),
  };
  if (compareBinary(range.oldest, range.newest) > 0)
    throw new TypeError("history range is invalid");
  if (
    !Number.isSafeInteger(options.minRequestIntervalMs) ||
    options.minRequestIntervalMs < MIN_CONFIGURED_INTERVAL_MS
  ) {
    throw new TypeError("minimum request interval is invalid");
  }

  async function* pull(
    watermark: SourceWatermark,
    budget: SyncBudget,
  ): AsyncGenerator<IntervalsIcuArtifact> {
    if (watermark.source !== "intervals-icu")
      throw new TypeError("source watermark does not belong to intervals.icu");
    if (!["activities", "streams", "wellness", "settings", "bulk-fit"].includes(watermark.lane)) {
      throw new TypeError("source lane is unsupported");
    }
    const lane = watermark.lane as "activities" | "streams" | "wellness" | "settings" | "bulk-fit";
    const cursor = parseCursor(watermark.value, lane, range);
    const requester = createRequester({
      http: options.httpFactory({
        outer: budget.signal,
        perRequestTimeoutMs: budget.perRequestTimeoutMs,
      }),
      budget,
      minRequestIntervalMs: options.minRequestIntervalMs,
      wallClock: options.wallClock,
      sleep: options.sleep,
      attemptLedger: options.attemptLedger,
    });
    let yielded = 0;
    const beforeYield = (): void => {
      requester.assertActive();
      if (yielded >= budget.maxArtifacts)
        throw new Error("artifact yield exceeds validated budget");
      yielded += 1;
    };
    const yieldCheckpoint = async function* (
      value: RangeCursor,
      dropped: DroppedActivityRowEvidence = ZERO_DROPPED_ACTIVITY_ROWS,
    ): AsyncGenerator<IntervalsIcuArtifact> {
      requester.assertActive();
      yield checkpoint(lane, value, dropped);
    };

    if (lane === "bulk-fit" && cursor.complete) {
      yield* yieldCheckpoint(cursor);
      return;
    }
    if (!requester.canRequest()) {
      yield* yieldCheckpoint(cursor);
      return;
    }

    if (lane === "wellness") {
      const transport = await fetchJson(requester, "wellness", {
        method: "GET",
        url: rangeUrl(athleteId, "wellness", cursor),
      });
      await options.archive.writeSnapshot(
        transport,
        rowInstant(civilDateEpochSeconds(cursor.requestStart ?? cursor.window_start)),
      );
      if (!Array.isArray(transport)) throw new TypeError("wellness response is invalid");
      const landings: WellnessLanding[] = [];
      for (const entry of transport) landings.push(await landWellnessRow(entry));
      landings.sort((a, b) => compareBinary(a.cursorKey, b.cursorKey));
      const remaining = landings.filter(
        (landing) =>
          cursor.last_key === null || compareBinary(landing.cursorKey, cursor.last_key) > 0,
      );
      let processedKey = cursor.last_key;
      let processed = 0;
      for (const landing of remaining) {
        if (yielded >= budget.maxArtifacts) break;
        const archive = await options.archive.writeSnapshot(landing.wire, landing.instant);
        beforeYield();
        yield {
          kind: "snapshot",
          source: "intervals-icu",
          lane: "wellness",
          externalId: landing.externalId,
          archiveInstant: landing.instant,
          archive,
          payload: landing.wire,
          landing: { kind: "wellness", row: landing.row },
        };
        processed += 1;
        processedKey = landing.cursorKey;
      }
      yield* yieldCheckpoint(nextCursor(cursor, range, remaining.length - processed, processedKey));
      return;
    }

    if (lane === "activities") {
      const transport = await fetchJson(requester, "activities", {
        method: "GET",
        url: rangeUrl(athleteId, "activities", cursor),
      });
      await options.archive.writeSnapshot(
        transport,
        rowInstant(civilDateEpochSeconds(cursor.requestStart ?? cursor.window_start)),
      );
      const scan = activityIndex(transport);
      const droppedRows = cursor.last_key !== null ? ZERO_DROPPED_ACTIVITY_ROWS : scan.dropped;
      const remaining = scan.rows.filter(
        (entry) => cursor.last_key === null || compareBinary(entry.key, cursor.last_key) > 0,
      );
      let processedKey = cursor.last_key;
      let processed = 0;
      for (const entry of remaining) {
        if (yielded >= budget.maxArtifacts) break;
        const instant = rowInstant(entry.startUtc);
        const archive = await options.archive.writeSnapshot(entry.row, instant);
        const normalized = options.acl.activity(structuredClone(entry.row));
        options.acl.assertClean(normalized);
        const platform = await mapActivityLanding({ normalized, archiveInstant: instant, archive });
        beforeYield();
        yield {
          kind: "snapshot",
          source: "intervals-icu",
          lane: "activities",
          externalId: entry.externalId,
          archiveInstant: instant,
          archive,
          payload: entry.row,
          landing: { kind: "activity", platform },
        };
        processed += 1;
        processedKey = entry.key;
      }
      yield* yieldCheckpoint(
        nextCursor(cursor, range, remaining.length - processed, processedKey),
        droppedRows,
      );
      return;
    }

    if (lane === "settings") {
      const transport = await fetchJson(requester, "settings", {
        method: "GET",
        url: endpointUrl(`/api/v1/athlete/${encodeURIComponent(athleteId)}`),
      });
      await options.archive.writeSnapshot(
        transport,
        rowInstant(civilDateEpochSeconds(range.newest)),
      );
      const profile = objectRow(transport, "athlete settings");
      const sourceSettings = profile.sportSettings === undefined ? [] : profile.sportSettings;
      if (!Array.isArray(sourceSettings)) throw new TypeError("sport settings response is invalid");
      const indexed = sourceSettings
        .map((entry) => {
          const row = objectRow(entry, "sport setting");
          const externalId = settingsIdentity(row);
          return { row, externalId, key: externalId };
        })
        .sort((a, b) => compareBinary(a.key, b.key));
      const remaining = indexed.filter(
        (entry) => cursor.last_key === null || compareBinary(entry.key, cursor.last_key) > 0,
      );
      let processedKey = cursor.last_key,
        processed = 0;
      for (const entry of remaining) {
        if (yielded >= budget.maxArtifacts) break;
        const instant = rowInstant(settingEpoch(entry.row));
        const archive = await options.archive.writeSnapshot(entry.row, instant);
        const normalizedSetting = structuredClone(entry.row);
        options.acl.assertClean(normalizedSetting);
        const mappedSetting = await mapSettingsLanding(normalizedSetting);
        assertProjectionEvidenceEqual(
          parseCanonicalProjectionValue(mappedSetting.normalizedPayloadJson, "settings"),
          normalizedSetting,
          "settings",
        );
        if (mappedSetting.externalId !== entry.externalId)
          throw new TypeError("sport setting identity changed during normalization");
        beforeYield();
        yield {
          kind: "snapshot",
          source: "intervals-icu",
          lane: "settings",
          externalId: mappedSetting.sourceRecordExternalId,
          archiveInstant: instant,
          archive,
          payload: entry.row,
          landing: {
            kind: "settings",
            sourceRecordExternalId: mappedSetting.sourceRecordExternalId,
            normalizedPayloadJson: mappedSetting.normalizedPayloadJson,
            anchors: mappedSetting.anchors,
            zones: mappedSetting.zones,
          },
        };
        processed += 1;
        processedKey = entry.key;
      }
      const next =
        remaining.length === processed
          ? { ...cursor, last_key: null, complete: true }
          : { ...cursor, last_key: processedKey };
      yield* yieldCheckpoint(next);
      return;
    }

    const activityTransport = await fetchJson(requester, "activities", {
      method: "GET",
      url: rangeUrl(athleteId, "activities", cursor),
    });
    await options.archive.writeSnapshot(
      activityTransport,
      rowInstant(civilDateEpochSeconds(cursor.requestStart ?? cursor.window_start)),
    );
    const activityScan = activityIndex(activityTransport);
    const droppedRows =
      cursor.last_key === null ? activityScan.dropped : ZERO_DROPPED_ACTIVITY_ROWS;
    const remaining = activityScan.rows.filter(
      (entry) => cursor.last_key === null || compareBinary(entry.key, cursor.last_key) > 0,
    );
    let processedKey = cursor.last_key,
      processed = 0;

    if (lane === "streams") {
      for (const activity of remaining) {
        if (yielded >= budget.maxArtifacts || !requester.canRequest()) break;
        let transport: unknown;
        try {
          transport = await fetchJson(requester, "streams", {
            method: "GET",
            url: streamUrl(activity.externalId),
          });
        } catch (error) {
          if (error instanceof IntervalsHttpError && error.status === 404) {
            processed += 1;
            processedKey = activity.key;
            continue;
          }
          throw error;
        }
        const instant = rowInstant(activity.startUtc);
        const archive = await options.archive.writeSnapshot(transport, instant);
        const landingCopy = structuredClone(transport);
        const normalized = options.acl.streams(landingCopy);
        options.acl.assertClean(normalized);
        const streamLanding = normalizeStreamLanding(normalized);
        const normalizedPayloadJson = canonicalJson(streamLanding);
        assertProjectionEvidenceEqual(
          parseCanonicalProjectionValue(normalizedPayloadJson, "streams"),
          streamLanding,
          "streams",
        );
        const externalId = `streams:${activity.externalId}`;
        beforeYield();
        yield {
          kind: "snapshot",
          source: "intervals-icu",
          lane: "streams",
          externalId,
          archiveInstant: instant,
          archive,
          payload: transport,
          landing: { kind: "streams", sourceRecordExternalId: externalId, normalizedPayloadJson },
        };
        processed += 1;
        processedKey = activity.key;
      }
      yield* yieldCheckpoint(
        nextCursor(cursor, range, remaining.length - processed, processedKey),
        droppedRows,
      );
      return;
    }

    const withFile = remaining.filter((entry) => !hasNoFile(entry.row));
    const fitFile = async (id: string): Promise<Uint8Array | null> => {
      let response: HttpResponse;
      try {
        response = await requester.request("fit-file", { method: "GET", url: fitUrl(id) });
      } catch (error) {
        if (error instanceof IntervalsHttpError && error.status === 404) return null;
        throw error;
      }
      if (
        response.status !== 200 ||
        response.body.byteLength === 0 ||
        response.body.byteLength > MAX_FIT_BYTES
      ) {
        throw new TypeError("fallback FIT response is invalid");
      }
      return new Uint8Array(response.body);
    };
    let offset = 0;
    bulkLoop: while (offset < withFile.length) {
      const first = withFile[offset];
      const safe = BULK_SAFE_ACTIVITY_ID.test(first.externalId);
      const group = safe
        ? withFile
            .slice(offset, offset + BULK_FIT_BATCH_SIZE)
            .filter(
              (entry, index, values) =>
                index === 0 ||
                values
                  .slice(0, index)
                  .every((prior) => BULK_SAFE_ACTIVITY_ID.test(prior.externalId)),
            )
            .filter((entry) => BULK_SAFE_ACTIVITY_ID.test(entry.externalId))
        : [first];
      if (yielded + group.length > budget.maxArtifacts) break;
      if (!requester.canRequest()) break;
      const starts = new Map(group.map((entry) => [entry.externalId, entry.startUtc]));
      const requestedIds = group.map((entry) => entry.externalId).sort(compareBinary);
      let container: {
        readonly externalId: string;
        readonly archiveInstant: ArchiveInstant;
        readonly archive: ArchiveWriteResult;
      } | null = null;
      let bytesById: ReadonlyMap<string, Uint8Array>;
      if (safe) {
        try {
          const response = await requester.request("bulk-fit", {
            method: "POST",
            url: bulkUrl(athleteId, requestedIds),
          });
          if (
            response.status !== 200 ||
            baseContentType(response) !== ZIP_TYPE ||
            response.body.byteLength === 0 ||
            response.body.byteLength > MAX_ZIP_BYTES
          )
            throw new TypeError("bulk FIT ZIP response is invalid");
          const archiveInstant = rowInstant(Math.min(...group.map((entry) => entry.startUtc)));
          const archive = await options.archive.writeArtifact(response.body, "zip", archiveInstant);
          container = {
            externalId: `batch:${canonicalJson(requestedIds)}`,
            archiveInstant,
            archive,
          };
          const entries = extractBulkFitZip(response.body, requestedIds);
          bytesById = new Map(entries.map((entry) => [entry.activityId, entry.bytes]));
        } catch (error) {
          if (
            !(error instanceof IntervalsHttpError) ||
            (error.status !== 404 && error.status !== 405)
          )
            throw error;
          if (!requester.canRequest(requestedIds.length)) break bulkLoop;
          const fallback = new Map<string, Uint8Array>();
          for (const id of requestedIds) {
            const bytes = await fitFile(id);
            if (bytes !== null) fallback.set(id, bytes);
          }
          bytesById = fallback;
        }
      } else {
        const bytes = await fitFile(first.externalId);
        bytesById = new Map(bytes === null ? [] : [[first.externalId, bytes]]);
      }
      const ready: FitReady[] = [];
      for (const id of requestedIds) {
        const bytes = bytesById.get(id);
        if (bytes === undefined) continue;
        const startUtc = starts.get(id);
        if (startUtc === undefined) throw new Error("complete FIT batch attribution is invalid");
        const archive = await options.archive.writeArtifact(bytes, "fit", rowInstant(startUtc));
        ready.push({ activityId: id, startUtc, bytes, archive });
      }
      for (const entry of ready) {
        beforeYield();
        yield {
          kind: "raw-file",
          source: "intervals-icu",
          lane: "bulk-fit",
          externalId: entry.activityId,
          archiveInstant: rowInstant(entry.startUtc),
          archive: entry.archive,
          file: {
            input_path: `intervals-icu/${encodeURIComponent(entry.activityId)}.fit`,
            ext: "fit",
            bytes: entry.bytes,
          },
          container,
        };
      }
      processed += group.length;
      processedKey = group[group.length - 1].key;
      offset += group.length;
    }
    yield* yieldCheckpoint(
      nextCursor(cursor, range, withFile.length - processed, processedKey),
      droppedRows,
    );
  }

  return Object.freeze({
    id: INTERVALS_ICU_SOURCE_ID,
    capabilities: INTERVALS_ICU_CAPABILITIES,
    pull,
    ...createReferenceCapture(options, athleteId),
    ...createActivityPresenceCheck(options),
  });
}
