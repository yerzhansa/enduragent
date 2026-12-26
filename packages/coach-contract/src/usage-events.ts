import { z } from "zod";
import { BuyCreditsPlacementSchema } from "./free-coach.js";
import { LifeHappenedOptionSchema } from "./life-happened.js";
import { LlmProviderSchema } from "./llm-provider.js";
import { TurnFailureKindSchema } from "./turn-event.js";

export const USAGE_EVENTS_ENDPOINT = "https://events.enduragent.icu/v1/events" as const;
export const USAGE_EVENT_MAX_BODY_BYTES = 1024;

export const USAGE_EVENT_SURFACES = [
  "desktop",
  "cli",
  "telegram-self-hosted",
  "telegram-desktop",
] as const;
export const UsageEventSurfaceSchema = z.enum(USAGE_EVENT_SURFACES);
export type UsageEventSurface = z.infer<typeof UsageEventSurfaceSchema>;

export const USAGE_EVENT_SURFACES_WITH_OS: ReadonlySet<UsageEventSurface> = new Set([
  "desktop",
  "cli",
]);

export const UsageEventOsSchema = z.enum(["macos", "windows", "linux"]);
export type UsageEventOs = z.infer<typeof UsageEventOsSchema>;

export const USAGE_EVENT_PAGES = ["chat", "calendar", "activity-review", "settings"] as const;
export const UsageEventPageSchema = z.enum(USAGE_EVENT_PAGES);
export type UsageEventPage = z.infer<typeof UsageEventPageSchema>;

export const TELEGRAM_COMMANDS = [
  "status",
  "workout",
  "plan",
  "review",
  "sync",
  "feedback",
  "other",
] as const;
export const TelegramCommandSchema = z.enum(TELEGRAM_COMMANDS);
export type TelegramCommand = z.infer<typeof TelegramCommandSchema>;

export const USAGE_EVENT_SIGN_IN_SERVICES = [
  "google",
  "openrouter",
  "chatgpt",
  "intervals",
] as const;
export const UsageEventSignInServiceSchema = z.enum(USAGE_EVENT_SIGN_IN_SERVICES);
export type UsageEventSignInService = z.infer<typeof UsageEventSignInServiceSchema>;

export const USAGE_EVENT_INSTALL_ID_PATTERN = /^[0-9a-f]{64}$/u;
export const USAGE_EVENT_APP_VERSION_PATTERN =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z]+(?:\.[0-9A-Za-z]+)*)?$/u;
export const USAGE_EVENT_APP_VERSION_MAX_LENGTH = 32;
export const USAGE_EVENT_CUSTOM_MODEL = "custom" as const;

const MODEL_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,63}$/u;
const KEY_SHAPED_MODEL_PATTERN = /^(?:sk-|sk_|phc_|phx_|gh[pousr]_|github_pat_|xox[abprs]-|AKIA)/u;

function boundedCount(max: number) {
  return z.number().refine((value) => Number.isSafeInteger(value) && value >= 0 && value <= max);
}

export function isSendableUsageEventModel(model: string): boolean {
  return MODEL_PATTERN.test(model) && !KEY_SHAPED_MODEL_PATTERN.test(model);
}

const UsageEventModelSchema = z.string().refine(isSendableUsageEventModel);
const NoProperties = z.strictObject({});

export const UsageEventPropertySchemas = {
  app_opened: NoProperties,
  page_opened: z.strictObject({ page: UsageEventPageSchema }),
  provider_connected: z.strictObject({ provider: LlmProviderSchema }),
  intervals_connected: NoProperties,
  conversation_started: NoProperties,
  message_sent: NoProperties,
  coach_reply_finished: z
    .strictObject({
      provider: LlmProviderSchema,
      model: UsageEventModelSchema,
      input_tokens: boundedCount(100_000_000),
      output_tokens: boundedCount(100_000_000),
      duration_ms: boundedCount(86_400_000),
      outcome: z.enum(["completed", "stopped", "failed"]),
      error_kind: TurnFailureKindSchema.optional(),
    })
    .refine((value) => value.error_kind === undefined || value.outcome === "failed", {
      path: ["error_kind"],
      message: "error_kind belongs only to a failed reply",
    }),
  plan_created: NoProperties,
  plan_creation_step_reached: z.strictObject({
    step: z.enum(["goal", "week", "limits", "draft"]),
  }),
  plan_creation_week_accepted: z.strictObject({
    source: z.enum(["history", "preference", "preset", "athlete"]),
  }),
  plan_creation_discarded: z.strictObject({
    step: z.enum(["goal", "week", "limits", "draft"]),
  }),
  plan_activate_pressed: NoProperties,
  plan_activate_finished: z
    .strictObject({
      outcome: z.enum(["activated", "refused", "unconfirmed"]),
      reason: z.enum(["plan-unread", "draft-changed", "plan-changed", "not-saved"]).optional(),
    })
    .refine((value) => (value.reason !== undefined) === (value.outcome === "refused"), {
      path: ["reason"],
      message: "reason belongs to a refused activation, and only to one",
    }),
  change_set_decided: z.strictObject({
    decision: z.enum(["approved", "rejected"]),
    workout_count: boundedCount(1000),
  }),
  workout_review_shown: z.strictObject({ workout_count: boundedCount(1000) }),
  workout_review_sent: z.strictObject({ workout_count: boundedCount(1000) }),
  workout_review_canceled: NoProperties,
  workout_review_failed: z.strictObject({ kind: z.enum(["partial", "uncertain", "blocked"]) }),
  life_happened_applied: z.strictObject({ option: LifeHappenedOptionSchema }),
  life_happened_undone: NoProperties,
  keep_it_easy_decided: z.strictObject({ decision: z.enum(["started", "ended-early"]) }),
  activity_review_opened: NoProperties,
  calendar_custom_opened: NoProperties,
  calendar_custom_removed: NoProperties,
  free_model_offered: NoProperties,
  free_model_used: NoProperties,
  telegram_bot_connected: NoProperties,
  telegram_paired: NoProperties,
  telegram_disconnected: NoProperties,
  telegram_command_used: z.strictObject({ command: TelegramCommandSchema }),
  free_credits_low: NoProperties,
  free_credits_exhausted: NoProperties,
  free_grants_paused_shown: NoProperties,
  enduragent_account_erased: NoProperties,
  buy_credits_clicked: z.strictObject({ placement: BuyCreditsPlacementSchema }),
  setup_shown: NoProperties,
  sign_in_started: z.strictObject({ service: UsageEventSignInServiceSchema }),
} as const;

export type UsageEventName = keyof typeof UsageEventPropertySchemas;
export const USAGE_EVENT_NAMES = Object.freeze(
  Object.keys(UsageEventPropertySchemas) as UsageEventName[],
);

export const USAGE_EVENT_SURFACE_ONLY: Readonly<
  Partial<Record<UsageEventName, readonly UsageEventSurface[]>>
> = Object.freeze({
  page_opened: ["desktop"],
  plan_creation_step_reached: ["desktop"],
  plan_creation_week_accepted: ["desktop"],
  plan_creation_discarded: ["desktop"],
  plan_activate_pressed: ["desktop"],
  plan_activate_finished: ["desktop"],
  workout_review_shown: ["desktop"],
  workout_review_sent: ["desktop"],
  workout_review_canceled: ["desktop"],
  workout_review_failed: ["desktop"],
  life_happened_applied: ["desktop"],
  life_happened_undone: ["desktop"],
  keep_it_easy_decided: ["desktop"],
  calendar_custom_opened: ["desktop"],
  calendar_custom_removed: ["desktop"],
  telegram_bot_connected: ["desktop"],
  telegram_paired: ["desktop", "telegram-desktop", "telegram-self-hosted"],
  telegram_disconnected: ["desktop"],
  telegram_command_used: ["telegram-desktop", "telegram-self-hosted"],
  free_credits_low: ["desktop"],
  free_credits_exhausted: ["desktop"],
  free_grants_paused_shown: ["desktop"],
  enduragent_account_erased: ["desktop"],
  buy_credits_clicked: ["desktop"],
  setup_shown: ["desktop"],
  sign_in_started: ["desktop"],
});

export type UsageEventProperties<Name extends UsageEventName> = z.infer<
  (typeof UsageEventPropertySchemas)[Name]
>;

export type UsageEvent = {
  [Name in UsageEventName]: Record<never, never> extends UsageEventProperties<Name>
    ? { readonly name: Name; readonly properties?: UsageEventProperties<Name> }
    : { readonly name: Name; readonly properties: UsageEventProperties<Name> };
}[UsageEventName];

export interface UsageEventPageCatalogEntry {
  readonly events: readonly UsageEventName[];
}

export const USAGE_EVENT_PAGE_CATALOG: Readonly<
  Record<UsageEventPage, UsageEventPageCatalogEntry>
> = Object.freeze({
  chat: {
    events: [
      "page_opened",
      "message_sent",
      "coach_reply_finished",
      "plan_created",
      "plan_creation_step_reached",
      "plan_creation_week_accepted",
      "plan_creation_discarded",
      "plan_activate_pressed",
      "plan_activate_finished",
      "change_set_decided",
      "workout_review_shown",
      "workout_review_sent",
      "workout_review_canceled",
      "workout_review_failed",
      "free_model_offered",
      "free_model_used",
      "buy_credits_clicked",
      "free_grants_paused_shown",
      "enduragent_account_erased",
      "setup_shown",
      "sign_in_started",
    ],
  },
  calendar: {
    events: [
      "page_opened",
      "plan_created",
      "change_set_decided",
      "life_happened_applied",
      "life_happened_undone",
      "keep_it_easy_decided",
      "calendar_custom_opened",
      "calendar_custom_removed",
    ],
  },
  "activity-review": { events: ["page_opened", "activity_review_opened"] },
  settings: {
    events: [
      "page_opened",
      "provider_connected",
      "intervals_connected",
      "telegram_bot_connected",
      "telegram_paired",
      "telegram_disconnected",
      "buy_credits_clicked",
      "free_grants_paused_shown",
      "enduragent_account_erased",
      "sign_in_started",
    ],
  },
});

export const USAGE_EVENT_APP_EVENTS: readonly UsageEventName[] = Object.freeze([
  "app_opened",
  "provider_connected",
  "intervals_connected",
  "free_credits_low",
  "free_credits_exhausted",
]);

export interface UsageEventIdentity {
  readonly installId: string;
  readonly surface: UsageEventSurface;
  readonly appVersion: string;
  readonly os?: UsageEventOs;
}

export interface UsageEventBody {
  readonly event: UsageEventName;
  readonly install_id: string;
  readonly surface: UsageEventSurface;
  readonly app_version: string;
  readonly os?: UsageEventOs;
  readonly properties: Readonly<Record<string, string | number>>;
}

const BASE_KEYS: ReadonlySet<string> = new Set([
  "event",
  "install_id",
  "surface",
  "app_version",
  "os",
  "properties",
]);

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isUsageEventName(value: unknown): value is UsageEventName {
  return typeof value === "string" && Object.hasOwn(UsageEventPropertySchemas, value);
}

export function isSendableAppVersion(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length <= USAGE_EVENT_APP_VERSION_MAX_LENGTH &&
    USAGE_EVENT_APP_VERSION_PATTERN.test(value)
  );
}

function surfaceAllowed(name: UsageEventName, surface: UsageEventSurface): boolean {
  const only = USAGE_EVENT_SURFACE_ONLY[name];
  return only === undefined || only.includes(surface);
}

export function parseUsageEventBody(value: unknown): UsageEventBody | undefined {
  if (!isPlainObject(value)) return undefined;
  if (!Object.keys(value).every((key) => BASE_KEYS.has(key))) return undefined;
  const { event, install_id, surface, app_version } = value;
  if (!isUsageEventName(event)) return undefined;
  const parsedSurface = UsageEventSurfaceSchema.safeParse(surface);
  if (
    typeof install_id !== "string" ||
    !USAGE_EVENT_INSTALL_ID_PATTERN.test(install_id) ||
    !parsedSurface.success ||
    !surfaceAllowed(event, parsedSurface.data) ||
    !isSendableAppVersion(app_version)
  ) {
    return undefined;
  }
  const hasOs = Object.hasOwn(value, "os");
  const parsedOs = UsageEventOsSchema.safeParse(value.os);
  const osRequired = USAGE_EVENT_SURFACES_WITH_OS.has(parsedSurface.data);
  if (osRequired ? !hasOs || !parsedOs.success : hasOs) return undefined;
  const rawProperties = value.properties === undefined ? {} : value.properties;
  if (!isPlainObject(rawProperties)) return undefined;
  const properties = UsageEventPropertySchemas[event].safeParse(rawProperties);
  if (!properties.success) return undefined;
  return {
    event,
    install_id,
    surface: parsedSurface.data,
    app_version,
    ...(osRequired && parsedOs.success ? { os: parsedOs.data } : {}),
    properties: properties.data as Readonly<Record<string, string | number>>,
  };
}

export function buildUsageEventBody(
  identity: UsageEventIdentity,
  event: UsageEvent,
): UsageEventBody | undefined {
  const body = parseUsageEventBody({
    event: event.name,
    install_id: identity.installId,
    surface: identity.surface,
    app_version: identity.appVersion,
    ...(USAGE_EVENT_SURFACES_WITH_OS.has(identity.surface) ? { os: identity.os } : {}),
    properties: event.properties ?? {},
  });
  if (body === undefined) return undefined;
  return new TextEncoder().encode(JSON.stringify(body)).byteLength <= USAGE_EVENT_MAX_BODY_BYTES
    ? body
    : undefined;
}

export function usageEventOsForPlatform(platform: string): UsageEventOs | undefined {
  if (platform === "darwin") return "macos";
  if (platform === "win32") return "windows";
  if (platform === "linux") return "linux";
  return undefined;
}

export function usageEventModel(model: string, inCatalog: boolean): string {
  return inCatalog && isSendableUsageEventModel(model) ? model : USAGE_EVENT_CUSTOM_MODEL;
}
