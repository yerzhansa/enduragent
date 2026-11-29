import { parseGenericLandingEnvelope, type SqlStore } from "@enduragent/kernel/store";
import { z } from "zod";

const ChannelSchema = z.array(z.number().nullable());
const IcuStreamsSchema = z
  .object({
    time: ChannelSchema,
    watts: ChannelSchema.optional(),
    heartrate: ChannelSchema.optional(),
  })
  .passthrough();
export type IcuStreams = z.infer<typeof IcuStreamsSchema>;

export async function readIcuStreams(
  store: SqlStore,
  providerActivityIds: ReadonlySet<string>,
): Promise<ReadonlyMap<string, IcuStreams>> {
  const found = new Map<string, IcuStreams>();
  const externalIds = [...providerActivityIds].map((id) => `streams:${id}`);
  if (externalIds.length === 0) return found;
  const rows = await store.all(
    `SELECT sr.external_id, r.payload_json
FROM source_record AS sr
JOIN source_record_current AS c ON c.source_record_id = sr.id
JOIN source_record_revision AS r
  ON r.source_record_id = c.source_record_id AND r.revision_id = c.revision_id
JOIN source_artifact AS a ON a.artifact_key = r.artifact_key
WHERE sr.source = 'intervals-icu' AND a.lane = 'streams'
  AND sr.external_id IN (${externalIds.map(() => "?").join(",")})`,
    externalIds,
  );
  for (const row of rows) {
    if (typeof row.external_id !== "string" || typeof row.payload_json !== "string") continue;
    const streams = IcuStreamsSchema.safeParse(
      parseGenericLandingEnvelope(row.payload_json, "streams").landing,
    );
    if (streams.success) found.set(row.external_id.replace(/^streams:/u, ""), streams.data);
  }
  return found;
}
