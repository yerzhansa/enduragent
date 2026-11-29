import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { ReferenceStateSnapshot } from "@enduragent/engine";
import { ErrorStateSchema, LatestJsonSchema } from "@enduragent/kernel/reference/schemas";

export function readReferenceState(dataDir: string): ReferenceStateSnapshot {
  const referenceDir = join(dataDir, "data");
  const read = <T>(
    path: string,
    parse: (value: unknown) => { success: boolean; data?: T },
  ): T | null => {
    try {
      const result = parse(JSON.parse(readFileSync(path, "utf8")));
      return result.success ? (result.data ?? null) : null;
    } catch {
      return null;
    }
  };
  return {
    errorState: read(join(referenceDir, "error_state.json"), (value) =>
      ErrorStateSchema.safeParse(value),
    ),
    latest: read(join(referenceDir, "latest.json"), (value) => LatestJsonSchema.safeParse(value)),
  };
}

export function readLatestReference(dataDir: string) {
  try {
    const value = JSON.parse(readFileSync(join(dataDir, "data", "latest.json"), "utf8"));
    const result = LatestJsonSchema.safeParse(value);
    return result.success ? result.data : null;
  } catch {
    return null;
  }
}
