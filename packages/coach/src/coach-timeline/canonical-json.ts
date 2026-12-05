import { sortKeys } from "@enduragent/kernel/store";

export function canonicalJson(value: unknown): string {
  return JSON.stringify(sortKeys(value));
}
