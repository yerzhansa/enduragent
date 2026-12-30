import type { ZodType } from "zod";

export const RUNTIME_STATES = new Set([
  "active",
  "waiting",
  "stored-inactive",
  "failed",
  "retired",
]);
export const SLOTS: ReadonlySet<string> = new Set([
  "anthropic",
  "openrouter",
  "openai",
  "google",
  "deepseek",
  "qwen",
  "minimax",
  "kimi",
  "zai",
  "intervals-icu",
  "enduragent-free",
]);
export const CREDENTIALS: ReadonlySet<string> = new Set([...SLOTS, "openai-codex"]);

export function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function exactKeys(value: Record<string, unknown>, keys: readonly string[]): boolean {
  return JSON.stringify(Object.keys(value).sort()) === JSON.stringify([...keys].sort());
}

export function safeString(value: unknown, maximumLength: number): value is string {
  if (
    typeof value !== "string" ||
    value.length === 0 ||
    value.length > maximumLength ||
    value.trim() !== value
  ) {
    return false;
  }
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code <= 0x1f || code === 0x7f) return false;
  }
  return true;
}

export function parsedResult<T>(schema: ZodType<T>, value: unknown): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new TypeError();
  return parsed.data;
}

export function requireZeroArguments(args: readonly unknown[]): void {
  if (args.length !== 0) throw new TypeError();
}
