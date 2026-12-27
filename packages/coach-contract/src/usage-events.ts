import { z } from "zod";
import { type UsageEventName, UsageEventPropertySchemas } from "./usage-event-properties.js";
import {
  USAGE_EVENT_CUSTOM_MODEL,
  USAGE_EVENT_INSTALL_ID_PATTERN,
  USAGE_EVENT_MAX_BODY_BYTES,
  USAGE_EVENT_OS_VERSION_PATTERN,
  USAGE_EVENT_SESSION_ID_PATTERN,
  USAGE_EVENT_SURFACES_WITH_OS,
  type UsageEventArch,
  UsageEventArchSchema,
  type UsageEventOs,
  UsageEventOsSchema,
  type UsageEventPage,
  type UsageEventSurface,
  UsageEventSurfaceSchema,
  isSendableAppVersion,
  isSendableUsageEventModel,
} from "./usage-event-values.js";

export * from "./usage-event-properties.js";
export * from "./usage-event-values.js";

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
  app_state: ["desktop"],
  update_check_finished: ["desktop"],
  update_downloaded: ["desktop"],
  update_restart_pressed: ["desktop"],
  update_failed: ["desktop"],
  control_used: ["desktop"],
  error_shown: ["desktop"],
  startup_error_shown: ["desktop"],
  sign_in_finished: ["desktop"],
  ai_lane_chosen: ["desktop"],
  model_changed: ["desktop"],
  attachment_added: ["desktop"],
  attachment_failed: ["desktop"],
  starter_prompt_used: ["desktop"],
  question_answered: ["desktop"],
  chat_notice_shown: ["desktop"],
  reply_retry_decided: ["desktop"],
  coach_card_shown: ["desktop"],
  coach_card_answered: ["desktop"],
  plan_goal_chosen: ["desktop"],
  plan_draft_edited: ["desktop"],
  plan_quick_change_used: ["desktop"],
  plan_change_undone: ["desktop"],
  ask_coach_opened: ["desktop"],
  ride_files_imported: ["desktop"],
  feedback_opened: ["desktop"],
  feedback_sent: ["desktop"],
  workout_opened: ["desktop"],
  workout_moved: ["desktop"],
  intervals_change_resolved: ["desktop"],
  weeks_review_opened: ["desktop"],
  weeks_review_finished: ["desktop"],
  plan_details_opened: ["desktop"],
  plan_replace_started: ["desktop"],
  plan_ended: ["desktop"],
  workouts_exported: ["desktop"],
  note_saved: ["desktop"],
  custom_workout_decided: ["desktop"],
  ride_match_decided: ["desktop"],
  verdict_rewrite_requested: ["desktop"],
  ftp_sheet_opened: ["desktop"],
  ftp_proposal_answered: ["desktop"],
  sync_finished: ["desktop"],
  setting_changed: ["desktop"],
  usage_sharing_turned_on: ["desktop"],
  credential_removed: ["desktop"],
  history_deleted: ["desktop"],
  telegram_switched: ["desktop"],
  telegram_pairing_started: ["desktop"],
  telegram_user_changed: ["desktop"],
  free_coach_signed_out: ["desktop"],
  account_delete_started: ["desktop"],
  external_link_opened: ["desktop"],
  tray_item_used: ["desktop"],
});

export const USAGE_EVENT_RENDERER_EVENTS = Object.freeze([
  "app_state",
  "update_restart_pressed",
  "control_used",
  "error_shown",
  "page_opened",
  "provider_connected",
  "intervals_connected",
  "message_sent",
  "plan_created",
  "plan_creation_step_reached",
  "plan_creation_week_accepted",
  "plan_creation_discarded",
  "plan_activate_pressed",
  "plan_activate_finished",
  "change_set_decided",
  "life_happened_applied",
  "life_happened_undone",
  "keep_it_easy_decided",
  "activity_review_opened",
  "free_model_offered",
  "free_model_used",
  "telegram_bot_connected",
  "telegram_paired",
  "telegram_disconnected",
  "buy_credits_clicked",
  "setup_shown",
  "sign_in_started",
  "sign_in_finished",
  "ai_lane_chosen",
  "model_changed",
  "attachment_added",
  "attachment_failed",
  "starter_prompt_used",
  "question_answered",
  "chat_notice_shown",
  "reply_retry_decided",
  "coach_card_shown",
  "coach_card_answered",
  "plan_goal_chosen",
  "plan_draft_edited",
  "plan_quick_change_used",
  "plan_change_undone",
  "ask_coach_opened",
  "ride_files_imported",
  "feedback_opened",
  "workout_opened",
  "workout_moved",
  "intervals_change_resolved",
  "weeks_review_opened",
  "weeks_review_finished",
  "plan_details_opened",
  "plan_replace_started",
  "plan_ended",
  "workouts_exported",
  "note_saved",
  "custom_workout_decided",
  "ride_match_decided",
  "verdict_rewrite_requested",
  "ftp_sheet_opened",
  "ftp_proposal_answered",
  "sync_finished",
  "setting_changed",
  "usage_sharing_turned_on",
  "credential_removed",
  "history_deleted",
  "telegram_switched",
  "telegram_pairing_started",
  "telegram_user_changed",
  "free_coach_signed_out",
  "account_delete_started",
  "external_link_opened",
] as const satisfies readonly UsageEventName[]);
export type RendererUsageEventName = (typeof USAGE_EVENT_RENDERER_EVENTS)[number];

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
      "sign_in_finished",
      "ai_lane_chosen",
      "attachment_added",
      "attachment_failed",
      "starter_prompt_used",
      "question_answered",
      "chat_notice_shown",
      "reply_retry_decided",
      "coach_card_shown",
      "coach_card_answered",
      "plan_goal_chosen",
      "plan_draft_edited",
      "plan_quick_change_used",
      "plan_change_undone",
      "ask_coach_opened",
      "external_link_opened",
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
      "workout_opened",
      "workout_moved",
      "intervals_change_resolved",
      "weeks_review_opened",
      "weeks_review_finished",
      "plan_details_opened",
      "plan_replace_started",
      "plan_ended",
      "workouts_exported",
      "note_saved",
      "custom_workout_decided",
      "ftp_sheet_opened",
      "ftp_proposal_answered",
      "ask_coach_opened",
      "external_link_opened",
    ],
  },
  "activity-review": {
    events: [
      "page_opened",
      "activity_review_opened",
      "ride_match_decided",
      "verdict_rewrite_requested",
      "ride_files_imported",
      "note_saved",
      "ftp_sheet_opened",
      "ftp_proposal_answered",
      "ask_coach_opened",
      "sync_finished",
      "external_link_opened",
    ],
  },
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
      "sign_in_finished",
      "ai_lane_chosen",
      "model_changed",
      "setting_changed",
      "usage_sharing_turned_on",
      "credential_removed",
      "history_deleted",
      "telegram_switched",
      "telegram_pairing_started",
      "telegram_user_changed",
      "free_coach_signed_out",
      "account_delete_started",
      "update_check_finished",
      "update_restart_pressed",
      "external_link_opened",
    ],
  },
});

export const USAGE_EVENT_APP_EVENTS: readonly UsageEventName[] = Object.freeze([
  "app_opened",
  "provider_connected",
  "intervals_connected",
  "free_credits_low",
  "free_credits_exhausted",
  "app_updated",
  "app_state",
  "update_check_finished",
  "update_downloaded",
  "update_restart_pressed",
  "update_failed",
  "control_used",
  "error_shown",
  "startup_error_shown",
  "feedback_opened",
  "feedback_sent",
  "sync_finished",
  "tray_item_used",
]);

export interface UsageEventIdentity {
  readonly installId: string;
  readonly surface: UsageEventSurface;
  readonly appVersion: string;
  readonly os?: UsageEventOs;
  readonly osVersion?: string;
  readonly arch?: UsageEventArch;
  readonly sessionId?: string;
}

export interface UsageEventBody {
  readonly event: UsageEventName;
  readonly install_id: string;
  readonly surface: UsageEventSurface;
  readonly app_version: string;
  readonly os?: UsageEventOs;
  readonly os_version?: string;
  readonly arch?: UsageEventArch;
  readonly session_id?: string;
  readonly properties: Readonly<Record<string, string | number>>;
}

const BASE_KEYS: ReadonlySet<string> = new Set([
  "event",
  "install_id",
  "surface",
  "app_version",
  "os",
  "os_version",
  "arch",
  "session_id",
  "properties",
]);

const OPTIONAL_BASE_FIELDS = {
  os_version: z.string().regex(USAGE_EVENT_OS_VERSION_PATTERN),
  arch: UsageEventArchSchema,
  session_id: z.string().regex(USAGE_EVENT_SESSION_ID_PATTERN),
} as const;

type OptionalBaseFields = {
  -readonly [Key in keyof typeof OPTIONAL_BASE_FIELDS]?: z.infer<
    (typeof OPTIONAL_BASE_FIELDS)[Key]
  >;
};

function parseOptionalBaseFields(value: Record<string, unknown>): OptionalBaseFields | undefined {
  const fields: Record<string, unknown> = {};
  for (const [key, schema] of Object.entries(OPTIONAL_BASE_FIELDS)) {
    if (!Object.hasOwn(value, key)) continue;
    const parsed = schema.safeParse(value[key]);
    if (!parsed.success) return undefined;
    fields[key] = parsed.data;
  }
  return fields as OptionalBaseFields;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isUsageEventName(value: unknown): value is UsageEventName {
  return typeof value === "string" && Object.hasOwn(UsageEventPropertySchemas, value);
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
  if (!osRequired && (Object.hasOwn(value, "os_version") || Object.hasOwn(value, "arch"))) {
    return undefined;
  }
  const optionalFields = parseOptionalBaseFields(value);
  if (optionalFields === undefined) return undefined;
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
    ...optionalFields,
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
    ...(USAGE_EVENT_SURFACES_WITH_OS.has(identity.surface)
      ? {
          os: identity.os,
          ...(identity.osVersion === undefined ? {} : { os_version: identity.osVersion }),
          ...(identity.arch === undefined ? {} : { arch: identity.arch }),
        }
      : {}),
    ...(identity.sessionId === undefined ? {} : { session_id: identity.sessionId }),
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

export function usageEventArch(arch: string): UsageEventArch | undefined {
  return UsageEventArchSchema.safeParse(arch).data;
}

const WINDOWS_11_FIRST_BUILD = 22_000;

export function usageEventOsVersion(
  os: UsageEventOs | undefined,
  systemVersion: string,
): string | undefined {
  const [major, , build] = systemVersion.split(".").map((part) => Number.parseInt(part, 10));
  if (major === undefined || !Number.isSafeInteger(major) || major < 0) return undefined;
  if (os === "macos")
    return USAGE_EVENT_OS_VERSION_PATTERN.test(String(major)) ? `${major}` : undefined;
  if (os !== "windows" || major !== 10) return undefined;
  return build !== undefined && build >= WINDOWS_11_FIRST_BUILD ? "11" : "10";
}

export function usageEventModel(model: string, inCatalog: boolean): string {
  return inCatalog && isSendableUsageEventModel(model) ? model : USAGE_EVENT_CUSTOM_MODEL;
}
