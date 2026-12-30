import { makeChatClient, type AthleteDataReader, type IntervalsClient } from "@enduragent/core";
import { createArchiveManager } from "@enduragent/kernel-node/archive";
import { nodeFileSystem } from "@enduragent/kernel-node/filesystem";
import { createNodeCrypto } from "@enduragent/kernel-node/ingest";
import { createIcuRideFilePort, createIcuRideIntervalsPort } from "./ride-file-icu.js";
import { withRideRows } from "./ride-rows-coach.js";
import { createRideRows, type RideRows, type RideRowsDeps } from "./ride-rows.js";

export function chatClientFor(intervals: {
  readonly apiKey: string;
  readonly athleteId: string;
}): IntervalsClient | null {
  return intervals.apiKey.length === 0
    ? null
    : makeChatClient({ apiKey: intervals.apiKey, athleteId: intervals.athleteId });
}

export function rideRowsFor(input: {
  readonly archiveDir: string;
  readonly store: RideRowsDeps["store"];
  readonly client: () => IntervalsClient | null;
  readonly now: () => number;
  readonly logger: { warn(event: string): void };
}): RideRows & { wrap(reader: AthleteDataReader): AthleteDataReader } {
  const archive = createArchiveManager({
    archiveRoot: input.archiveDir,
    crypto: createNodeCrypto(),
    fs: nodeFileSystem(),
  });
  const rows = createRideRows({
    store: input.store,
    file: createIcuRideFilePort(input.client, archive),
    intervals: createIcuRideIntervalsPort(input.client),
    archive,
    now: input.now,
    logger: input.logger,
  });
  return {
    read: (activityId, mode) => rows.read(activityId, mode),
    wrap: (reader) => withRideRows(reader, rows, input.logger),
  };
}
