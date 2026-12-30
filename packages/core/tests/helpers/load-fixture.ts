import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { type ZodTypeAny, type z } from "zod";

import { FixtureSchema } from "../../src/reference/schemas/inputs.js";

export const GoldenFixtureSchema = FixtureSchema;

const DEFAULT_FIXTURES_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "fixtures");

export interface LoadFixtureOptions {
  rootDir?: string;
}

export function loadFixture<S extends ZodTypeAny>(
  name: string,
  schema: S,
  opts?: LoadFixtureOptions,
): z.infer<S> {
  const root = opts?.rootDir ?? DEFAULT_FIXTURES_ROOT;
  const path = resolve(root, `${name}.json`);
  const raw = readFileSync(path, "utf-8");
  const parsed = JSON.parse(raw);
  const result = schema.safeParse(parsed);
  if (!result.success) {
    throw new Error(`loadFixture: ${path} failed schema parse:\n${result.error.message}`);
  }
  return result.data;
}
