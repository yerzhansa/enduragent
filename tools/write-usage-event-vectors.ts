import { writeFileSync } from "node:fs";
import {
  parseUsageEventBody,
  USAGE_EVENT_SURFACES,
  type UsageEventSurface,
} from "@enduragent/coach-contract";
import { sampleEvents } from "../packages/core/tests/helpers/usage-event-samples.js";
import { runGateCli } from "./lint-fs.js";

const USAGE = "Usage: pnpm exec tsx tools/write-usage-event-vectors.ts <output file>";

export interface UsageEventVector {
  readonly surface: UsageEventSurface;
  readonly event: string;
  readonly properties: object;
  readonly accepted: boolean;
}

export function usageEventVectors(): UsageEventVector[] {
  return USAGE_EVENT_SURFACES.flatMap((surface) =>
    sampleEvents().map(({ name: event, properties = {} }) => {
      const body = {
        event,
        install_id: "a".repeat(64),
        surface,
        app_version: "0.17.0",
        os: "macos",
        properties,
      };
      return { surface, event, properties, accepted: parseUsageEventBody(body) !== undefined };
    }),
  );
}

runGateCli(import.meta.url, ([output, ...rest]) => {
  if (output === undefined || rest.length > 0) {
    console.error(USAGE);
    return 1;
  }
  const vectors = usageEventVectors();
  writeFileSync(output, `${JSON.stringify(vectors)}\n`);
  const accepted = vectors.filter((vector) => vector.accepted).length;
  console.log(`${vectors.length} vectors, ${accepted} accepted`);
  return 0;
});
