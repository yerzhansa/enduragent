import { canonicalJson } from "@enduragent/kernel/archive";
import { createNodeCrypto } from "@enduragent/kernel-node/ingest";
import { createRideStreamCheckRepository } from "@enduragent/kernel/planning";
import { assertNoTpKeysRemain, normalizeStreams } from "@enduragent/kernel/reference/local-bundle";
import {
  createIntervalsSourceRepository,
  H,
  type MigratorStore,
  type SqlStore,
} from "@enduragent/kernel/store";
import { normalizeStreamLanding } from "@enduragent/sync-intervals-icu";
import type { RideFilePort } from "./ride-file-icu.js";
import { saveIfRideInApp } from "./ride-in-app.js";

export const RIDE_FILE_WAIT_MS = 3 * 24 * 60 * 60 * 1_000;

export interface RideStreamsTarget {
  readonly activityId: string;
  readonly providerActivityId: string;
  readonly startS: number;
}

export interface RideFileStreams {
  check(target: RideStreamsTarget): Promise<void>;
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function landingOf(payload: unknown): string | null {
  let landing: Readonly<Record<string, unknown>>;
  try {
    const normalized = normalizeStreams(payload);
    if (!isRecord(normalized)) return null;
    assertNoTpKeysRemain(normalized);
    landing = normalizeStreamLanding(normalized);
  } catch (error) {
    if (error instanceof TypeError) return null;
    throw error;
  }
  const time = landing.time;
  return Array.isArray(time) && time.some((at) => at !== null) ? canonicalJson(landing) : null;
}

export function rideFileStreams(deps: {
  readonly store: SqlStore & Pick<MigratorStore, "transaction">;
  readonly file: Pick<RideFilePort, "streams">;
  readonly now: () => number;
}): RideFileStreams {
  const crypto = createNodeCrypto();
  const checks = createRideStreamCheckRepository(deps.store);
  const sources = createIntervalsSourceRepository(deps.store, ([first, ...rest]) => {
    if (first === undefined) throw new TypeError("empty key tuple");
    return H(crypto, first, ...rest);
  });
  const running = new Map<string, Promise<void>>();

  const landed = async (externalId: string): Promise<boolean> =>
    (await deps.store.get(
      "SELECT 1 AS known FROM source_record WHERE source='intervals-icu' AND external_id=?",
      [externalId],
    )) !== undefined;

  const checkOnce = async (target: RideStreamsTarget): Promise<void> => {
    const externalId = `streams:${target.providerActivityId}`;
    const waits = await saveIfRideInApp(deps.store, target, () =>
      checks.waited(target.activityId, deps.now()),
    );
    if (!waits) return;
    const answer = (await landed(externalId))
      ? null
      : await deps.file.streams(target.providerActivityId, target.startS);
    const landing = answer?.kind === "streams" ? landingOf(answer.payload) : null;
    await saveIfRideInApp(deps.store, target, async () => {
      if (answer?.kind === "streams" && landing !== null && !(await landed(externalId))) {
        const artifact = await sources.recordArtifact({
          source: "intervals-icu",
          lane: "streams",
          externalId,
          artifactKind: "snapshot",
          archiveAddress: answer.archive.address,
          archiveRelPath: answer.archive.relPath,
          archiveEpochSeconds: target.startS,
        });
        await sources.recordGenericLanding({
          externalId,
          artifactKey: artifact.artifactKey,
          archiveAddress: answer.archive.address,
          endpoint: "streams",
          normalizedPayloadJson: landing,
        });
      }
      await checks.answered(target.activityId, deps.now());
    });
  };

  return {
    check(target) {
      const known = running.get(target.activityId);
      if (known !== undefined) return known;
      const started = checkOnce(target).finally(() => {
        running.delete(target.activityId);
      });
      running.set(target.activityId, started);
      return started;
    },
  };
}
