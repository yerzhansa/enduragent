import { readImportArtifact } from "./import-report.js";
import { assertValidAddress } from "../archive/paths.js";
import { sortKeys } from "../store/canonical-json.js";
import { createDedupConfirmationRepository } from "../store/dedup-confirmation-repository.js";
import { deleteAllDerivedRowsInTransaction } from "./rebuild.js";
import {
  createIntervalsSourceRepository,
  createRawFileRepository,
  createSourceRecordRepository,
} from "../store/source-repository.js";
import type { DedupConfirmationRow, RawFileRow } from "../store/ports.js";
import type { Candidate } from "./canonical-pick.js";
import {
  DEFAULT_TRANSITION_WINDOW_S,
  planBrickAdjacency,
  type SportSettingInput,
} from "./brick-adjacency.js";
import {
  DEFAULT_TIER3_THRESHOLDS,
  planDedup,
  type DedupCandidateSummary,
  type DedupPlan,
} from "./dedup.js";
import {
  buildPlatformPresentation,
  parseEnvelope,
  replayPlatformPresentation,
  type PlatformPresentation,
} from "./source-ledger.js";
import { FIT_INGEST_VERSION } from "./types.js";
import { REPAIR_FIXERS, normalizeRepairFixerSettings, type RepairFixer } from "./repair/types.js";
import type {
  ClusterReport,
  FileReport,
  ImportBatch,
  ImportReport,
  ImportReportDeps,
  OrphanReport,
  PlannedCluster,
  PlannedLogicalSession,
  PreparedFile,
  PreparedRepairEvent,
} from "./import-report.js";
import {
  buildIncrementalClusterTopologies,
  candidateStart,
  writeIncrementalCachesInTransaction,
  type IncrementalClusterTopology,
} from "./incremental-cache.js";
import { orphanReports } from "./orphan-reports.js";
import {
  rawRow,
  readRepairFixerSettingsSnapshot,
  readSelectedSourceRows,
  readSourceRevisionState,
  sourcePresentationRow,
} from "./source-rows.js";

export {
  buildIncrementalClusterShapes,
  buildIncrementalClusterTopologies,
  incrementalCandidateCacheRow,
  incrementalSessionCacheRows,
  writeIncrementalCachesInTransaction,
  type IncrementalCandidateCacheRow,
  type IncrementalClusterShape,
  type IncrementalClusterTopology,
  type IncrementalSessionCacheRow,
} from "./incremental-cache.js";
export { createMaterializeClusterInTransaction } from "./materialize-cluster.js";
export { orphanReports } from "./orphan-reports.js";
export {
  readRepairFixerSettings,
  readSelectedGenericRows,
  readSelectedSourceRows,
  readSourceArtifactRows,
  readSourceRevisionState,
  sourcePresentationRow,
  type SelectedGenericRow,
  type SelectedSourceRow,
  type SourceArtifactRow,
} from "./source-rows.js";

function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function present<T>(value: T | null | undefined, what: string): T {
  if (value === null || value === undefined) throw new Error(`${what} is absent`);
  return value;
}
function canonical(value: unknown): string {
  return JSON.stringify(sortKeys(value));
}

function integer(value: unknown, name: string): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0)
    throw new TypeError(`invalid ${name}`);
  return value;
}

function string(value: unknown, name: string): string {
  if (typeof value !== "string" || value.length === 0) throw new TypeError(`invalid ${name}`);
  return value;
}

function sameEnvelopeSemantics(left: string, right: string): boolean {
  const a = parseEnvelope(left),
    b = parseEnvelope(right);
  return (
    canonical({ activity: a.activity, concerns: a.concerns, dedup: a.dedup }) ===
    canonical({ activity: b.activity, concerns: b.concerns, dedup: b.dedup })
  );
}

export interface RepairFixerSettingChange {
  readonly fixer: RepairFixer;
  readonly enabled: boolean;
}

export interface RepairFixerSettingChangeResult {
  readonly changed: boolean;
  readonly rebuilt: boolean;
  readonly from: boolean;
  readonly to: boolean;
  readonly ingest_version: typeof FIT_INGEST_VERSION;
}

type GlobalReplanRequest =
  | { readonly kind: "import"; readonly batch: ImportBatch }
  | { readonly kind: "repair-fixer-setting"; readonly change: RepairFixerSettingChange };

type GlobalReplanResult =
  | { readonly kind: "import"; readonly report: ImportReport }
  | { readonly kind: "repair-fixer-setting"; readonly result: RepairFixerSettingChangeResult };

function exactPrepared(left: PreparedFile, right: PreparedFile): boolean {
  return (
    canonical({ ...left, archive_instant: left.archive_instant }) ===
    canonical({ ...right, archive_instant: right.archive_instant })
  );
}

interface PreparedAddress {
  readonly prepared: PreparedFile;
  readonly row: RawFileRow;
}

interface FileWork {
  readonly report: FileReport;
  readonly address: string;
}

function repairEventsForSession(
  pick: ReturnType<ImportReportDeps["canonicalPick"]>,
  eventsByCandidate: ReadonlyMap<string, readonly PreparedRepairEvent[]>,
): PreparedRepairEvent[] {
  const result: PreparedRepairEvent[] = [];
  for (const winner of pick.winners) {
    if (!winner.concern.startsWith("stream:")) continue;
    const channel = winner.concern.slice(7);
    for (const event of eventsByCandidate.get(winner.candidateId) ?? [])
      if (event.channel === channel) result.push(event);
  }
  return result.sort((a, b) => compareText(a.channel, b.channel) || compareText(a.fixer, b.fixer));
}

export interface ClusterPlanningResult {
  readonly dedup: DedupPlan;
  readonly bricks: ReturnType<typeof planBrickAdjacency>;
  readonly planned: readonly PlannedCluster[];
  readonly clusterReports: readonly ClusterReport[];
  readonly finalKeyByCandidate: ReadonlyMap<
    string,
    { readonly workout: string; readonly session: string }
  >;
  readonly incrementalClusters: readonly IncrementalClusterTopology[];
}

export async function planClusters(
  input: {
    readonly candidates: readonly Candidate[];
    readonly summaries: readonly DedupCandidateSummary[];
    readonly confirmations: readonly DedupConfirmationRow[];
    readonly settings: readonly SportSettingInput[];
    readonly eventsByCandidate: ReadonlyMap<string, readonly PreparedRepairEvent[]>;
    readonly materializeClusterIds?: ReadonlySet<string>;
    readonly dedup?: DedupPlan;
  },
  deps: Pick<ImportReportDeps, "hashKey" | "canonicalPick">,
): Promise<ClusterPlanningResult> {
  const dedup = input.dedup ?? planDedup(input.candidates, input.summaries, input.confirmations);
  const bricks = planBrickAdjacency(dedup, input.settings);
  const sessionById = new Map(dedup.sessions.map((session) => [session.group.id, session]));
  const planned: PlannedCluster[] = [];
  const clusterReports: ClusterReport[] = [];
  const finalKeyByCandidate = new Map<string, { workout: string; session: string }>();
  for (const workout of bricks.workouts) {
    const sessions = workout.session_group_ids
      .map((id) => present(sessionById.get(id), "dedup session"))
      .sort((left, right) => {
        const [aStart, aId] = candidateStart(left),
          [bStart, bId] = candidateStart(right);
        return aStart - bStart || compareText(aId, bId);
      });
    const clusterId = present(workout.members[0], "cluster member");
    if (input.materializeClusterIds !== undefined && !input.materializeClusterIds.has(clusterId))
      continue;
    const workoutKey = await deps.hashKey(["workout", clusterId]);
    const plannedSessions: PlannedLogicalSession[] = [];
    const canonicalSources: ClusterReport["canonical_sources"][number][] = [];
    for (let index = 0; index < sessions.length; index += 1) {
      const session = present(sessions[index], "planned session"),
        pick = deps.canonicalPick(session.group);
      if (pick.materialization.status !== "ready")
        throw new Error("logical session is not materializable");
      const sessionKey = await deps.hashKey(["session", workoutKey, index]);
      for (const candidate of session.group.candidates)
        finalKeyByCandidate.set(candidate.id, { workout: workoutKey, session: sessionKey });
      for (const winner of pick.winners)
        canonicalSources.push({
          concern: `${index}:${winner.concern}`,
          candidate_id: winner.candidateId,
          rank: winner.rank,
        });
      plannedSessions.push({
        session_seq: index,
        group: session.group,
        pick,
        repair_events: repairEventsForSession(pick, input.eventsByCandidate),
      });
    }
    planned.push({ cluster_id: clusterId, workout_key: workoutKey, sessions: plannedSessions });
    clusterReports.push({
      cluster_id: clusterId,
      workout_key: workoutKey,
      members: workout.members,
      edge_tiers: workout.edge_tiers,
      canonical_sources: canonicalSources.sort(
        (a, b) => compareText(a.concern, b.concern) || compareText(a.candidate_id, b.candidate_id),
      ),
    });
  }
  planned.sort((a, b) => compareText(a.cluster_id, b.cluster_id));
  clusterReports.sort((a, b) => compareText(a.cluster_id, b.cluster_id));
  return {
    dedup,
    bricks,
    planned,
    clusterReports,
    finalKeyByCandidate,
    incrementalClusters: buildIncrementalClusterTopologies(dedup, bricks, clusterReports),
  };
}

async function runGlobalReplan(
  request: GlobalReplanRequest,
  deps: ImportReportDeps,
): Promise<GlobalReplanResult> {
  const measure = <T>(
    phase: "archive-decode" | "topology" | "sqlite",
    work: () => Promise<T>,
  ): Promise<T> => (deps.measurePhase === undefined ? work() : deps.measurePhase(phase, work));
  if (deps.ingestVersion !== FIT_INGEST_VERSION)
    throw new Error("ingest dependency version mismatch");
  const metadata = await deps.store.all(
    "SELECT ingest_version FROM ingest_metadata WHERE singleton=1",
  );
  if (metadata.length !== 1) throw new Error("ingest metadata invariant mismatch");
  const storedVersion = integer(metadata[0]?.ingest_version, "ingest version");
  if (storedVersion > deps.ingestVersion) throw new Error("store uses newer ingest semantics");
  const repairSnapshot = await readRepairFixerSettingsSnapshot(deps.store);
  let targetSettings = repairSnapshot.settings;
  let settingFrom: boolean | undefined;
  let settingChanged = false;
  if (request.kind === "repair-fixer-setting") {
    if (!REPAIR_FIXERS.includes(request.change.fixer)) throw new TypeError("invalid repair fixer");
    if (typeof request.change.enabled !== "boolean") {
      throw new TypeError("repair fixer enabled must be boolean");
    }
    settingFrom = repairSnapshot.settings[request.change.fixer];
    settingChanged = settingFrom !== request.change.enabled;
    targetSettings = normalizeRepairFixerSettings({
      ...repairSnapshot.settings,
      [request.change.fixer]: request.change.enabled,
    });
    if (!settingChanged && storedVersion === FIT_INGEST_VERSION) {
      return {
        kind: "repair-fixer-setting",
        result: {
          changed: false,
          rebuilt: false,
          from: settingFrom,
          to: settingFrom,
          ingest_version: FIT_INGEST_VERSION,
        },
      };
    }
  }
  const batch: ImportBatch =
    request.kind === "import" ? request.batch : { files: [], platform_records: [] };
  const inputPaths = new Set<string>();
  for (const file of batch.files) {
    if (
      typeof file.input_path !== "string" ||
      file.input_path.length === 0 ||
      inputPaths.has(file.input_path)
    )
      throw new TypeError("duplicate or invalid input path");
    inputPaths.add(file.input_path);
    if (file.ext !== "fit" && file.ext !== "tcx" && file.ext !== "gpx")
      throw new TypeError("unsupported input extension");
  }

  const incomingPlatforms = new Map<string, PlatformPresentation>();
  const evidenceCount = batch.platform_records.filter(
    (platform) => platform.sourceEvidence !== undefined,
  ).length;
  const evidenceMode = evidenceCount > 0;
  if (evidenceMode && evidenceCount !== batch.platform_records.length) {
    throw new TypeError("mixed platform source evidence batch");
  }
  for (const platform of batch.platform_records) {
    const presentation = await buildPlatformPresentation(platform, deps.hashKey);
    if (platform.raw_snapshot_address !== null) {
      assertValidAddress(platform.raw_snapshot_address);
      if (
        !(await deps.archive.has(present(platform.raw_snapshot_rel_path, "platform snapshot path")))
      )
        throw new Error("platform snapshot is absent");
    }
    const prior = incomingPlatforms.get(presentation.row.id);
    if (prior && canonical(prior.row) !== canonical(presentation.row))
      throw new Error("platform source conflict");
    incomingPlatforms.set(presentation.row.id, presentation);
  }

  const files = [...batch.files].sort((a, b) => compareText(a.input_path, b.input_path));
  const fileWork: FileWork[] = [];
  const incomingAddresses = new Map<string, PreparedAddress>();
  for (const input of files) {
    const file = await readImportArtifact(input);
    const result = await measure("archive-decode", () => deps.prepareFile(file, targetSettings));
    if (result.outcome === "quarantined") {
      const archived = await measure("archive-decode", () =>
        deps.archive.quarantine(file.bytes, file.ext, `${canonical(result.quarantine)}\n`),
      );
      assertValidAddress(archived.address);
      fileWork.push({
        address: archived.address,
        report: {
          input_path: file.input_path,
          address: archived.address,
          ext: file.ext,
          archive_deduped: archived.deduped,
          raw_file_inserted: false,
          outcome: "quarantined",
          quarantine: result.quarantine,
        },
      });
      continue;
    }
    const prepared = result.value;
    assertValidAddress(prepared.expected_address);
    const archived = await measure("archive-decode", () =>
      deps.archive.writeArtifact(file.bytes, file.ext, prepared.archive_instant),
    );
    if (archived.address !== prepared.expected_address) throw new Error("archive address mismatch");
    assertValidAddress(archived.address);
    const row: RawFileRow = { ...prepared.raw_file, path: archived.relPath };
    const prior = incomingAddresses.get(archived.address);
    if (
      prior &&
      (!exactPrepared(prior.prepared, prepared) || canonical(prior.row) !== canonical(row))
    )
      throw new Error("same-address preparation conflict");
    incomingAddresses.set(archived.address, prior ?? { prepared, row });
    fileWork.push({
      address: archived.address,
      report: {
        input_path: file.input_path,
        address: archived.address,
        ext: file.ext,
        archive_deduped: archived.deduped,
        raw_file_inserted: false,
        outcome: "imported",
        quarantine: null,
      },
    });
  }

  const persistedRawRows = (
    await deps.store.all(`SELECT sha256, path, ext, bytes, file_id_serial,
       file_id_time_created_utc, manufacturer, product
FROM raw_file
ORDER BY sha256 COLLATE BINARY ASC`)
  ).map(rawRow);
  const allAddresses = new Map<string, PreparedAddress>();
  for (const row of persistedRawRows) {
    const path = present(row.path, "raw path");
    const bytes = await measure("archive-decode", () => deps.archive.readArtifact(path));
    if (bytes.byteLength !== row.bytes) throw new Error("persisted raw byte count mismatch");
    const result = await measure("archive-decode", () =>
      deps.prepareFile(
        { input_path: path, bytes, ext: row.ext as "fit" | "tcx" | "gpx" },
        targetSettings,
      ),
    );
    if (result.outcome !== "prepared") throw new Error("persisted raw artifact is quarantined");
    if (
      result.value.expected_address !== row.sha256 ||
      canonical({ ...result.value.raw_file, path: row.path }) !== canonical(row)
    ) {
      throw new Error("persisted raw artifact invariant mismatch");
    }
    allAddresses.set(row.sha256, { prepared: result.value, row });
  }
  for (const [address, incoming] of incomingAddresses) {
    const prior = allAddresses.get(address);
    if (
      prior &&
      (!exactPrepared(prior.prepared, incoming.prepared) ||
        canonical(prior.row) !== canonical(incoming.row))
    ) {
      throw new Error("incoming raw artifact conflicts with persisted source");
    }
    allAddresses.set(address, incoming);
  }

  const persistedSourceRows = await readSelectedSourceRows(deps.store);
  const revisionState = await readSourceRevisionState(deps.store);
  for (const incoming of incomingPlatforms.values()) {
    const collision = revisionState.find(
      (row) =>
        row.id === incoming.row.id &&
        (row.artifact_lane === "streams" || row.artifact_lane === "settings"),
    );
    if (collision !== undefined) throw new Error("generic landing external-id collision");
  }
  const allPlatforms = new Map<string, PlatformPresentation>();
  for (const row of persistedSourceRows)
    allPlatforms.set(
      row.id,
      await measure("archive-decode", () =>
        replayPlatformPresentation(sourcePresentationRow(row), deps.hashKey, {
          archiveRelPath: row.archive_rel_path,
          archiveEpochSeconds: row.archive_epoch_s,
        }),
      ),
    );
  for (const [id, incoming] of incomingPlatforms) {
    const prior = allPlatforms.get(id);
    if (prior && evidenceMode) {
      if (prior.row.raw_sha256 === incoming.row.raw_sha256) {
        if (
          prior.row.quality_rank !== incoming.row.quality_rank ||
          !sameEnvelopeSemantics(prior.row.payload_json, incoming.row.payload_json)
        ) {
          throw new Error("activity landing disagrees with payload hash");
        }
        const priorEnvelope = parseEnvelope(prior.row.payload_json);
        const selected = present(
          persistedSourceRows.find((row) => row.id === id),
          "selected source row",
        );
        if (
          priorEnvelope.version === 1 &&
          selected.artifact_key !== null &&
          prior.row.payload_json !== incoming.row.payload_json
        ) {
          throw new Error("activity landing disagrees with payload hash");
        }
      }
      allPlatforms.set(id, incoming);
    } else if (
      prior &&
      canonical({ ...prior.row, workout_key: null, session_key: null }) !== canonical(incoming.row)
    ) {
      throw new Error("incoming platform source conflicts with persisted source");
    } else {
      allPlatforms.set(id, prior ?? incoming);
    }
  }

  const candidates: Candidate[] = [];
  const summaries: DedupCandidateSummary[] = [];
  const eventsByCandidate = new Map<string, readonly PreparedRepairEvent[]>();
  for (const { prepared } of [...allAddresses.values()].sort((a, b) =>
    compareText(a.row.sha256, b.row.sha256),
  )) {
    candidates.push(...prepared.candidates);
    summaries.push(...prepared.summaries);
    for (const candidate of prepared.candidates)
      eventsByCandidate.set(
        candidate.id,
        prepared.repair_events.filter((event) => event.candidate_id === candidate.id),
      );
  }
  for (const presentation of [...allPlatforms.values()].sort((a, b) =>
    compareText(a.row.id, b.row.id),
  )) {
    candidates.push(presentation.candidate);
    summaries.push(presentation.summary);
  }
  const confirmations = await createDedupConfirmationRepository(deps.store).readAll();
  const settingRows = (
    await deps.store.all(
      "SELECT sport, session_cluster_conventions_json FROM sport_settings ORDER BY sport COLLATE BINARY ASC",
    )
  ).map((row): SportSettingInput => ({
    sport: string(row.sport, "setting sport"),
    session_cluster_conventions_json:
      row.session_cluster_conventions_json === null
        ? null
        : string(row.session_cluster_conventions_json, "setting conventions"),
  }));
  const plannedRawState = canonical(persistedRawRows);
  const plannedSourceState = canonical({ selected: persistedSourceRows, revisions: revisionState });
  const plannedConfirmationState = canonical(confirmations);
  const plannedSettingState = canonical(settingRows);
  const plannedRepairSettingState = repairSnapshot.canonicalRows;
  const clusterPlan = await measure("topology", () =>
    planClusters(
      { candidates, summaries, confirmations, settings: settingRows, eventsByCandidate },
      deps,
    ),
  );
  const { dedup, bricks, planned, clusterReports, finalKeyByCandidate, incrementalClusters } =
    clusterPlan;
  const members = new Set(summaries.map((summary) => summary.member_id));
  const incomingRows = [...incomingAddresses.values()].sort((a, b) =>
    compareText(a.row.sha256, b.row.sha256),
  );
  const incomingSourceRows = [...incomingPlatforms.values()].sort((a, b) =>
    compareText(a.row.id, b.row.id),
  );
  const insertedRaw = new Map<string, boolean>(),
    insertedSource = new Map<string, boolean>();
  let relinked = 0,
    sourceUpdates = 0,
    sourceArtifactInserted = 0;
  let orphans: OrphanReport[] = [];
  await measure("sqlite", () =>
    deps.store.transaction(async () => {
      const current = await deps.store.all(
        "SELECT ingest_version FROM ingest_metadata WHERE singleton=1",
      );
      const currentRawRows = (
        await deps.store.all(`SELECT sha256, path, ext, bytes, file_id_serial,
       file_id_time_created_utc, manufacturer, product
FROM raw_file
ORDER BY sha256 COLLATE BINARY ASC`)
      ).map(rawRow);
      const currentSourceRows = await readSelectedSourceRows(deps.store);
      const currentRevisionState = await readSourceRevisionState(deps.store);
      const currentConfirmations = await createDedupConfirmationRepository(deps.store).readAll();
      const currentSettings = (
        await deps.store.all(
          "SELECT sport, session_cluster_conventions_json FROM sport_settings ORDER BY sport COLLATE BINARY ASC",
        )
      ).map((row): SportSettingInput => ({
        sport: string(row.sport, "setting sport"),
        session_cluster_conventions_json:
          row.session_cluster_conventions_json === null
            ? null
            : string(row.session_cluster_conventions_json, "setting conventions"),
      }));
      const currentRepairSettings = await readRepairFixerSettingsSnapshot(deps.store);
      if (
        current.length !== 1 ||
        current[0]?.ingest_version !== storedVersion ||
        canonical(currentRawRows) !== plannedRawState ||
        canonical({ selected: currentSourceRows, revisions: currentRevisionState }) !==
          plannedSourceState ||
        canonical(currentConfirmations) !== plannedConfirmationState ||
        canonical(currentSettings) !== plannedSettingState ||
        currentRepairSettings.canonicalRows !== plannedRepairSettingState
      ) {
        throw new Error("ingest inputs changed during planning");
      }
      if (request.kind === "repair-fixer-setting" && settingChanged) {
        if (request.change.enabled) {
          await deps.store.run(
            "INSERT INTO repair_fixer_settings (fixer, enabled) VALUES (?, 1) ON CONFLICT(fixer) DO NOTHING",
            [request.change.fixer],
          );
        } else {
          await deps.store.run("DELETE FROM repair_fixer_settings WHERE fixer = ?", [
            request.change.fixer,
          ]);
        }
        const updatedRepairSettings = await readRepairFixerSettingsSnapshot(deps.store);
        if (canonical(updatedRepairSettings.settings) !== canonical(targetSettings)) {
          throw new Error("repair fixer settings update mismatch");
        }
      }
      const rawRepository = createRawFileRepository(deps.store),
        sourceRepository = createSourceRecordRepository(deps.store);
      const intervalsRepository = createIntervalsSourceRepository(deps.store, deps.hashKey);
      for (const file of batch.files)
        if (file.source_evidence !== undefined) {
          const evidence = file.source_evidence;
          const work = fileWork.find((entry) => entry.report.input_path === file.input_path);
          if (work === undefined || evidence.entry.archiveAddress !== work.address)
            throw new Error("bulk FIT source evidence mismatch");
          for (const draft of evidence.container === null
            ? [evidence.entry]
            : [evidence.container, evidence.entry]) {
            if (
              draft.source !== "intervals-icu" ||
              draft.lane !== "bulk-fit" ||
              draft.artifactKind !== "raw_file"
            ) {
              throw new TypeError("invalid bulk FIT source evidence");
            }
            const recorded = await intervalsRepository.recordArtifact(draft);
            if (recorded.inserted) sourceArtifactInserted += 1;
          }
        }
      for (const entry of incomingRows) {
        insertedRaw.set(entry.row.sha256, await rawRepository.upsert(entry.row));
      }
      for (const entry of incomingSourceRows) {
        const platform = batch.platform_records.find(
          (value) => String(value.activity_id) === entry.row.external_id,
        );
        if (evidenceMode) {
          const evidence = platform?.sourceEvidence;
          if (evidence === undefined) throw new TypeError("platform source evidence is missing");
          const recorded = await intervalsRepository.recordArtifact({
            source: "intervals-icu",
            lane: "activities",
            externalId: evidence.externalId,
            artifactKind: "snapshot",
            archiveAddress: evidence.archive.address,
            archiveRelPath: evidence.archive.relPath,
            archiveEpochSeconds: evidence.archiveInstant.epochSeconds,
          });
          if (recorded.inserted) sourceArtifactInserted += 1;
          const revision = await intervalsRepository.applyActivityRevision({
            sourceRow: entry.row,
            artifactKey: recorded.artifactKey,
          });
          insertedSource.set(entry.row.id, revision.kind === "inserted-current");
          if (revision.selectorChanged && revision.kind !== "inserted-current") sourceUpdates += 1;
        } else {
          insertedSource.set(entry.row.id, await sourceRepository.upsert(entry.row));
        }
      }
      await deleteAllDerivedRowsInTransaction(deps.store);
      for (const cluster of planned)
        await deps.materializeClusterInTransaction(deps.store, cluster);
      for (const presentation of [...allPlatforms.values()].sort((a, b) =>
        compareText(a.row.id, b.row.id),
      )) {
        const keys = finalKeyByCandidate.get(presentation.candidate.id);
        if (!keys) throw new Error("source candidate attachment is missing");
        const before = persistedSourceRows.find((row) => row.id === presentation.row.id);
        await deps.store.run(
          "UPDATE source_record SET workout_key=?, session_key=? WHERE id=? AND (workout_key IS NOT ? OR session_key IS NOT ?)",
          [keys.workout, keys.session, presentation.row.id, keys.workout, keys.session],
        );
        if (!before || before.workout_key !== keys.workout || before.session_key !== keys.session)
          relinked += 1;
      }
      await deps.store.run("UPDATE ingest_metadata SET ingest_version=? WHERE singleton=1", [
        deps.ingestVersion,
      ]);
      await writeIncrementalCachesInTransaction(deps.store, {
        candidates,
        summaries,
        dedup,
        clusters: incrementalClusters,
      });
      await deps.store.run("UPDATE ingest_incremental_state SET initialized=1 WHERE singleton=1");
      const final = await deps.store.all(
        "SELECT singleton, ingest_version FROM ingest_metadata WHERE singleton=1",
      );
      if (
        final.length !== 1 ||
        final[0]?.singleton !== 1 ||
        final[0]?.ingest_version !== deps.ingestVersion
      )
        throw new Error("ingest metadata update failed");
      orphans = await orphanReports(deps.store, members);
      await deps.finalizeBatchInTransaction?.(deps.store, {
        source_artifact_inserted: sourceArtifactInserted,
        raw_file_inserted: [...insertedRaw.values()].filter(Boolean).length,
        source_record_inserted: [...insertedSource.values()].filter(Boolean).length,
        source_record_updated: sourceUpdates,
        relinked_source_records: relinked,
      });
    }),
  );

  if (request.kind === "repair-fixer-setting") {
    return {
      kind: "repair-fixer-setting",
      result: {
        changed: settingChanged,
        rebuilt: true,
        from: present(settingFrom, "repair fixer setting"),
        to: request.change.enabled,
        ingest_version: FIT_INGEST_VERSION,
      },
    };
  }

  const ownerByAddress = new Map<string, string>();
  for (const work of fileWork.filter((entry) => entry.report.outcome === "imported")) {
    const owner = ownerByAddress.get(work.address);
    if (owner === undefined || work.report.input_path < owner)
      ownerByAddress.set(work.address, work.report.input_path);
  }
  const reports = fileWork
    .map(({ report, address }) => ({
      ...report,
      raw_file_inserted:
        report.outcome === "imported" &&
        ownerByAddress.get(address) === report.input_path &&
        insertedRaw.get(address) === true,
    }))
    .sort((a, b) => compareText(a.address, b.address) || compareText(a.input_path, b.input_path));
  return {
    kind: "import",
    report: {
      schema_version: 1,
      ingest_version: deps.ingestVersion,
      effective: {
        tier3: DEFAULT_TIER3_THRESHOLDS,
        transition_window_s: DEFAULT_TRANSITION_WINDOW_S,
      },
      files: reports,
      inserts: {
        raw_file: [...insertedRaw.values()].filter(Boolean).length,
        source_record: [...insertedSource.values()].filter(Boolean).length,
      },
      updates: { source_record: sourceUpdates, relinked_source_records: relinked },
      clusters: clusterReports,
      threshold_near_misses: dedup.threshold_near_misses,
      overlap_watchlist: dedup.overlap_watchlist,
      confirm_queue: dedup.confirm_queue,
      applied_confirmations: dedup.applied_confirmations,
      brick_groups: bricks.brick_groups,
      orphaned_overlays: orphans,
    },
  };
}

export async function importArtifactsWithReport(
  batch: ImportBatch,
  deps: ImportReportDeps,
): Promise<ImportReport> {
  if (batch.files.length + batch.platform_records.length === 0)
    throw new TypeError("import batch is empty");
  const result = await runGlobalReplan({ kind: "import", batch }, deps);
  if (result.kind !== "import") throw new Error("global replan result invariant mismatch");
  return result.report;
}

export async function applyRepairFixerSettingWithRebuild(
  change: RepairFixerSettingChange,
  deps: ImportReportDeps,
): Promise<RepairFixerSettingChangeResult> {
  const result = await runGlobalReplan({ kind: "repair-fixer-setting", change }, deps);
  if (result.kind !== "repair-fixer-setting")
    throw new Error("global replan result invariant mismatch");
  return result.result;
}
