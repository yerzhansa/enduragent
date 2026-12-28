import { createHash } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { CreationBuildInput } from "../../../src/creation-build-input.js";
import type { Failure } from "./athlete-run.js";

export const SAVED_ATHLETES_FOLDER = fileURLToPath(new URL("saved", import.meta.url));

export function savedAthletes(
  folder = SAVED_ATHLETES_FOLDER,
): { readonly file: string; readonly input: CreationBuildInput }[] {
  return readdirSync(folder)
    .filter((file) => file.endsWith(".json"))
    .sort()
    .map((file) => ({ file, input: JSON.parse(readFileSync(join(folder, file), "utf8")) }));
}

export function saveAthletes(
  failures: readonly Pick<Failure, "checkId" | "input">[],
  folder = SAVED_ATHLETES_FOLDER,
): string[] {
  const firstByInput = new Map<string, (typeof failures)[number]>();
  for (const failure of failures) {
    const text = JSON.stringify(failure.input);
    const key = createHash("sha256").update(text).digest("hex").slice(0, 12);
    if (!firstByInput.has(key)) firstByInput.set(key, failure);
  }
  mkdirSync(folder, { recursive: true });
  return [...firstByInput].map(([key, { checkId, input }]) => {
    const file = join(folder, `${checkId}-${key}.json`);
    writeFileSync(file, `${JSON.stringify(input, null, 2)}\n`);
    return file;
  });
}
