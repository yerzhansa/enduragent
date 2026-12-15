import { canonicalJson } from "../archive/canonical.js";
import type { Row } from "./ports.js";

const HEX = /^[0-9a-f]{64}$/;
const SNAPSHOT_PATH = /^[0-9]{4}\/[0-9]{2}\/[0-9a-f]{64}\.json\.gz$/;

export function nonempty(value: unknown, name: string): asserts value is string {
  if (typeof value !== "string" || value.length === 0) throw new TypeError(`${name} is invalid`);
}

export function address(value: unknown, name: string): asserts value is string {
  if (typeof value !== "string" || !HEX.test(value)) throw new TypeError(`${name} is invalid`);
}

export function snapshotPath(
  value: unknown,
  expectedAddress: string,
  name: string,
): asserts value is string {
  if (
    typeof value !== "string" ||
    !SNAPSHOT_PATH.test(value) ||
    value.split("/").at(-1) !== `${expectedAddress}.json.gz`
  )
    throw new TypeError(`${name} is invalid`);
}

export function epoch(value: unknown, name: string): asserts value is number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0)
    throw new TypeError(`${name} is invalid`);
}

export function assertCanonicalJson(value: string, name: string): unknown {
  nonempty(value, name);
  let parsed: unknown;
  try {
    parsed = JSON.parse(value);
  } catch {
    throw new TypeError(`${name} is invalid`);
  }
  if (canonicalJson(parsed) !== value) throw new TypeError(`${name} is not canonical`);
  return parsed;
}

export function exactRow(
  selected: Row | undefined,
  expected: object,
  message: string,
): asserts selected is Row {
  if (
    selected === undefined ||
    Object.entries(expected).some(([key, value]) => selected[key] !== value)
  ) {
    throw new Error(message);
  }
}
