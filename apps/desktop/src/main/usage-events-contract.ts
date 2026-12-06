import {
  UsageEventPropertySchemas,
  type UsageEvent,
  type UsageEventName,
} from "@enduragent/coach-contract";

export const DESKTOP_USAGE_EVENTS_READ_CHANNEL = "desktop:usage-events:read" as const;
export const DESKTOP_USAGE_EVENTS_CHANGE_CHANNEL = "desktop:usage-events:change" as const;
export const DESKTOP_USAGE_EVENTS_RECORD_CHANNEL = "desktop:usage-events:record" as const;

export type UsageEventsLock =
  | { readonly kind: "variable"; readonly variable: string }
  | { readonly kind: "ci"; readonly variable: string };

export interface UsageEventsView {
  readonly canSend: boolean;
  readonly sharing: boolean;
  readonly noticePending: boolean;
  readonly noticeAcknowledged: boolean;
  readonly lock: UsageEventsLock | null;
  readonly checkInOffBy: string | null;
}

export type UsageEventsChange =
  | { readonly kind: "sharing"; readonly sharing: boolean; readonly acknowledge: boolean }
  | { readonly kind: "acknowledge" }
  | { readonly kind: "notice-shown" };

export const RENDERER_USAGE_EVENTS: readonly UsageEventName[] = Object.freeze([
  "page_opened",
  "provider_connected",
  "intervals_connected",
  "message_sent",
  "plan_created",
  "plan_creation_step_reached",
  "plan_creation_week_accepted",
  "change_set_decided",
  "life_happened_applied",
  "life_happened_undone",
  "keep_it_easy_decided",
  "activity_review_opened",
  "telegram_bot_connected",
  "telegram_paired",
  "telegram_disconnected",
]);

const LOCK_VARIABLE_PATTERN = /^[A-Z][A-Z0-9_]{0,63}(?:=[^\s]{1,32})?$/u;

function plainRecord(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function hasExactKeys(record: Record<string, unknown>, keys: readonly string[]): boolean {
  const actual = Object.keys(record).sort();
  const expected = [...keys].sort();
  return actual.length === expected.length && actual.every((key, index) => key === expected[index]);
}

function parseLock(value: unknown): UsageEventsLock | null | undefined {
  if (value === null) return null;
  const record = plainRecord(value);
  if (record === undefined || !hasExactKeys(record, ["kind", "variable"])) return undefined;
  const { kind, variable } = record;
  if (typeof variable !== "string" || !LOCK_VARIABLE_PATTERN.test(variable)) return undefined;
  if (kind === "variable" || kind === "ci") return { kind, variable };
  return undefined;
}

export function parseUsageEventsView(value: unknown): UsageEventsView | undefined {
  const record = plainRecord(value);
  if (
    record === undefined ||
    !hasExactKeys(record, [
      "canSend",
      "sharing",
      "noticePending",
      "noticeAcknowledged",
      "lock",
      "checkInOffBy",
    ])
  ) {
    return undefined;
  }
  const { canSend, sharing, noticePending, noticeAcknowledged, checkInOffBy } = record;
  const lock = parseLock(record.lock);
  if (
    typeof canSend !== "boolean" ||
    typeof sharing !== "boolean" ||
    typeof noticePending !== "boolean" ||
    typeof noticeAcknowledged !== "boolean" ||
    lock === undefined ||
    !(
      checkInOffBy === null ||
      (typeof checkInOffBy === "string" && LOCK_VARIABLE_PATTERN.test(checkInOffBy))
    )
  ) {
    return undefined;
  }
  return { canSend, sharing, noticePending, noticeAcknowledged, lock, checkInOffBy };
}

export function parseUsageEventsChange(value: unknown): UsageEventsChange | undefined {
  const record = plainRecord(value);
  if (record === undefined) return undefined;
  const { kind, sharing, acknowledge } = record;
  if (kind === "sharing") {
    return hasExactKeys(record, ["kind", "sharing", "acknowledge"]) &&
      typeof sharing === "boolean" &&
      typeof acknowledge === "boolean"
      ? { kind, sharing, acknowledge }
      : undefined;
  }
  if (kind === "acknowledge" || kind === "notice-shown") {
    return hasExactKeys(record, ["kind"]) ? { kind } : undefined;
  }
  return undefined;
}

export function parseRendererUsageEvent(value: unknown): UsageEvent | undefined {
  const record = plainRecord(value);
  if (
    record === undefined ||
    !(hasExactKeys(record, ["name"]) || hasExactKeys(record, ["name", "properties"]))
  ) {
    return undefined;
  }
  const { name } = record;
  if (typeof name !== "string" || !RENDERER_USAGE_EVENTS.some((allowed) => allowed === name)) {
    return undefined;
  }
  const eventName = name as UsageEventName;
  const properties = UsageEventPropertySchemas[eventName].safeParse(
    "properties" in record ? record.properties : {},
  );
  if (!properties.success) return undefined;
  return { name: eventName, properties: properties.data } as UsageEvent;
}
