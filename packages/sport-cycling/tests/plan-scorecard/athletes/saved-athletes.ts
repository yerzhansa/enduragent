import { createHash } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { CreationBuildInput } from "../../../src/creation-build-input.js";
import type { UnexplainedFailure } from "./athlete-run.js";

export interface SavedAthlete {
  readonly brokenChecks: readonly string[];
  readonly input: CreationBuildInput;
}

export const SAVED_ATHLETES_FOLDER = fileURLToPath(new URL("saved", import.meta.url));

export function savedAthletes(
  folder = SAVED_ATHLETES_FOLDER,
): { readonly file: string; readonly saved: SavedAthlete }[] {
  return readdirSync(folder)
    .filter((file) => file.endsWith(".json"))
    .sort()
    .map((file) => ({ file, saved: JSON.parse(readFileSync(join(folder, file), "utf8")) }));
}

export function saveAthletes(
  failures: readonly UnexplainedFailure[],
  folder = SAVED_ATHLETES_FOLDER,
): string[] {
  const byInput = new Map<string, SavedAthlete>();
  for (const { checkId, input } of failures) {
    const key = createHash("sha256").update(JSON.stringify(input)).digest("hex").slice(0, 12);
    const checks = new Set([...(byInput.get(key)?.brokenChecks ?? []), checkId]);
    byInput.set(key, { brokenChecks: [...checks].sort(), input });
  }
  mkdirSync(folder, { recursive: true });
  return [...byInput].map(([key, saved]) => {
    const file = join(folder, `${saved.brokenChecks[0]}-${key}.json`);
    writeFileSync(file, `${JSON.stringify(saved, null, 2)}\n`);
    return file;
  });
}
