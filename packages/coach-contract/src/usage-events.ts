import { z } from "zod";
import { BuyCreditsPlacementSchema } from "./free-coach.js";
import { LanguageTagSchema } from "./language.js";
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
  "start",
  "language",
  "version",
  "whatsnew",
  "update",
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

export const USAGE_EVENT_ARCHS = ["arm64", "x64"] as const;
export const UsageEventArchSchema = z.enum(USAGE_EVENT_ARCHS);
export type UsageEventArch = z.infer<typeof UsageEventArchSchema>;

export const USAGE_EVENT_AI_LANES = [
  "claude-cli",
  "openai-codex",
  "openrouter",
  "api-key",
  "free-coach",
] as const;
export const UsageEventAiLaneSchema = z.enum(USAGE_EVENT_AI_LANES);
export type UsageEventAiLane = z.infer<typeof UsageEventAiLaneSchema>;

export const USAGE_EVENT_ERROR_PLACES = [
  "chat.open-failed",
  "chat.history-failed",
  "chat.messages-not-moved",
  "chat.send-failed",
  "calendar.unavailable",
  "calendar.refresh-failed",
  "calendar.custom-workouts-failed",
  "calendar.move-failed",
  "calendar.approve-failed",
  "calendar.end-plan-failed",
  "calendar.note-failed",
  "calendar.change-failed",
  "calendar.plan-details-failed",
  "calendar.custom-action-failed",
  "calendar.today-failed",
  "calendar.cleanup-failed",
  "review.unavailable",
  "review.refresh-failed",
  "review.sync-failed",
  "review.verdict-failed",
  "review.note-failed",
  "review.match-failed",
  "review.ftp-failed",
  "settings.coach-failed",
  "settings.conversation-failed",
  "settings.spend-failed",
  "settings.credentials-failed",
  "settings.telegram-attention",
  "settings.preferences-failed",
  "setup.status-failed",
  "setup.sign-in-failed",
  "setup.save-failed",
  "plan-creation.failed",
  "plan-change.failed",
  "free-coach.failed",
  "feedback.send-failed",
  "export.failed",
] as const;
export const UsageEventErrorPlaceSchema = z.enum(USAGE_EVENT_ERROR_PLACES);
export type UsageEventErrorPlace = z.infer<typeof UsageEventErrorPlaceSchema>;

export const USAGE_EVENT_EXTERNAL_LINKS = [
  "privacy-page",
  "strava-help",
  "intervals-calendar",
  "intervals-activity",
  "botfather",
  "openrouter-credits",
  "openrouter-privacy",
  "openrouter-keys",
  "provider-billing",
  "coach-reply",
] as const;

export const USAGE_EVENT_SETTINGS = [
  "language",
  "units",
  "appearance",
  "palette",
  "week-delivery",
  "start-at-login",
  "spend-cap-mode",
  "spend-cap",
  "timezone",
] as const;
export type UsageEventSetting = (typeof USAGE_EVENT_SETTINGS)[number];

export const USAGE_EVENT_INSTALL_ID_PATTERN = /^[0-9a-f]{64}$/u;
export const USAGE_EVENT_OS_VERSION_PATTERN = /^(?:0|[1-9]\d{0,2})$/u;
export const USAGE_EVENT_SESSION_ID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
export const USAGE_EVENT_FEEDBACK_ID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
export const USAGE_EVENT_CONTROL_MAX_LENGTH = 64;
export const USAGE_EVENT_CONTROL_PATTERN =
  /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*(?:\.[a-z0-9]+(?:-[a-z0-9]+)*){1,4}$/u;
export const USAGE_EVENT_PALETTE_PATTERN = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/u;
export const USAGE_EVENT_PALETTE_MAX_LENGTH = 32;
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

export function isSendableUsageControl(control: string): boolean {
  return (
    control.length <= USAGE_EVENT_CONTROL_MAX_LENGTH && USAGE_EVENT_CONTROL_PATTERN.test(control)
  );
}

function isSendablePalette(palette: string): boolean {
  return (
    palette.length <= USAGE_EVENT_PALETTE_MAX_LENGTH && USAGE_EVENT_PALETTE_PATTERN.test(palette)
  );
}

const UsageEventModelSchema = z.string().refine(isSendableUsageEventModel);
const NoProperties = z.strictObject({});
const YesNo = z.enum(["yes", "no"]);
const OnOff = z.enum(["on", "off"]);
const Version = z.string().refine((value) => isSendableAppVersion(value));
const Palette = z.string().refine(isSendablePalette);
const CoachCard = z.enum([
  "ride-debrief",
  "morning-check",
  "missed-workout",
  "week-review",
  "sync-problem",
  "workout",
]);

export const USAGE_EVENT_SETTING_VALUES: Readonly<
  Record<UsageEventSetting, readonly string[] | "palette" | null>
> = {
  language: ["automatic", ...LanguageTagSchema.options],
  units: ["metric", "imperial"],
  appearance: ["system", "light", "dark"],
  palette: "palette",
  "week-delivery": ["approve-each-week", "send-each-week"],
  "start-at-login": ["on", "off"],
  "spend-cap-mode": ["warn", "enforce"],
  "spend-cap": null,
  timezone: null,
};

function settingValueAllowed(setting: UsageEventSetting, value: string | undefined): boolean {
  const allowed = USAGE_EVENT_SETTING_VALUES[setting];
  if (allowed === null) return value === undefined;
  if (value === undefined) return false;
  return allowed === "palette" ? isSendablePalette(value) : allowed.includes(value);
}

export const UsageEventPropertySchemas = {
  app_opened: z.strictObject({ launch: z.enum(["user", "login"]).optional() }),
  app_updated: z.strictObject({
    from_version: Version,
    how: z.enum(["restart-button", "on-quit", "store", "other"]),
  }),
  app_state: z.strictObject({
    ai_lane: z.enum(["none", ...USAGE_EVENT_AI_LANES]).optional(),
    provider: LlmProviderSchema.optional(),
    model: UsageEventModelSchema.optional(),
    intervals: z.enum(["connected", "not-connected"]).optional(),
    has_plan: YesNo.optional(),
    has_rides: YesNo.optional(),
    telegram: OnOff.optional(),
    language: LanguageTagSchema.optional(),
    units: z.enum(["metric", "imperial"]).optional(),
    appearance: z.enum(["system", "light", "dark"]).optional(),
    palette: Palette.optional(),
    week_delivery: z.enum(["approve-each-week", "send-each-week"]).optional(),
    start_at_login: YesNo.optional(),
    spend_cap: z.enum(["warn", "enforce"]).optional(),
    updates: OnOff.optional(),
  }),
  update_check_finished: z.strictObject({
    trigger: z.enum(["auto", "manual"]),
    result: z.enum(["current", "available", "failed"]),
  }),
  update_downloaded: z.strictObject({ to_version: Version }),
  update_restart_pressed: z.strictObject({
    placement: z.enum(["sidebar", "settings"]),
    to_version: Version,
  }),
  update_failed: z.strictObject({
    stage: z.enum(["check", "download", "install"]),
    outcome: z.enum(["failed", "restart-required"]),
  }),
  control_used: z.strictObject({ control: z.string().refine(isSendableUsageControl) }),
  error_shown: z.strictObject({ where: UsageEventErrorPlaceSchema }),
  startup_error_shown: z.strictObject({
    cause: z.enum([
      "not-configured",
      "unreadable",
      "malformed",
      "contention",
      "version-mismatch",
      "unavailable",
      "service-stopped",
      "unexpected",
    ]),
  }),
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
      steps: boundedCount(1000).optional(),
      cache_read_tokens: boundedCount(100_000_000).optional(),
      cache_write_tokens: boundedCount(100_000_000).optional(),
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
    kind: z.enum(["plan", "one-workout", "today-choice"]).optional(),
    kept_edits: YesNo.optional(),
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
  sign_in_finished: z.strictObject({
    service: UsageEventSignInServiceSchema,
    result: z.enum(["connected", "canceled", "failed", "no-credits", "paused"]),
  }),
  ai_lane_chosen: z.strictObject({
    lane: UsageEventAiLaneSchema,
    from: z.enum(["setup-card", "settings", "notice"]),
  }),
  model_changed: z.strictObject({ provider: LlmProviderSchema, model: UsageEventModelSchema }),
  attachment_added: z.strictObject({
    how: z.enum(["choose", "paste", "drop"]),
    kind: z.enum(["image", "document", "activity", "workout"]),
  }),
  attachment_failed: z.strictObject({
    reason: z.enum(["limit", "rejected", "storage", "password"]),
  }),
  starter_prompt_used: z.strictObject({
    starter: z.enum([
      "review-latest-ride",
      "build-plan",
      "form-this-week",
      "ride-today",
      "find-ftp",
    ]),
  }),
  question_answered: z.strictObject({
    decision: z.enum(["answered", "skipped"]),
    by: z.enum(["click", "key"]),
  }),
  chat_notice_shown: z.strictObject({
    kind: z.enum([
      "free-coach-out",
      "free-coach-other-device",
      "free-coach-held",
      "free-coach-low",
      "key",
      "spend-cap",
      "stopped",
      "free-model",
      "ai-check",
      "connecting",
    ]),
  }),
  reply_retry_decided: z.strictObject({ decision: z.enum(["retry", "discard"]) }),
  coach_card_shown: z.strictObject({ card: CoachCard }),
  coach_card_answered: z.strictObject({
    card: CoachCard,
    answer: z.enum([
      "open-activity-review",
      "ride-as-planned",
      "make-it-easier",
      "move-it",
      "drop-it",
      "swap-it",
      "open-calendar",
      "ask-about-next-week",
      "sync-again",
      "sign-in",
    ]),
  }),
  plan_goal_chosen: z
    .strictObject({
      kind: z.enum(["event-from-calendar", "event-typed", "focus"]),
      focus: z.enum(["raise-ftp", "endurance", "climbing", "general"]).optional(),
    })
    .refine((value) => (value.focus !== undefined) === (value.kind === "focus"), {
      path: ["focus"],
      message: "focus belongs to a focus goal, and only to one",
    }),
  plan_draft_edited: z.strictObject({
    field: z.enum(["goal", "week", "limits", "start", "hours", "days", "longest", "ftp"]),
  }),
  plan_quick_change_used: z.strictObject({
    change: z.enum(["one-less-hard-day", "longer-weekend-ride", "start-a-week-later"]),
  }),
  plan_change_undone: NoProperties,
  ask_coach_opened: z.strictObject({
    from: z.enum(["workout", "custom-workout", "ride", "next-card", "ftp-test", "coach-card"]),
  }),
  ride_files_imported: z.strictObject({
    how: z.enum(["button", "drop"]),
    result: z.enum(["imported", "failed", "canceled"]),
  }),
  feedback_opened: z.strictObject({ page: UsageEventPageSchema }),
  feedback_sent: z.strictObject({
    page: UsageEventPageSchema,
    feedback_id: z.string().regex(USAGE_EVENT_FEEDBACK_ID_PATTERN),
  }),
  workout_opened: z.strictObject({ kind: z.enum(["planned", "changed", "activity"]) }),
  workout_moved: z.strictObject({
    how: z.enum(["drag", "button"]),
    swap: YesNo,
    result: z.enum(["moved", "failed", "canceled"]),
  }),
  intervals_change_resolved: z.strictObject({
    change: z.enum(["deleted", "moved", "edited"]),
    choice: z.enum(["keep", "put-back"]),
  }),
  weeks_review_opened: z.strictObject({
    scope: z.enum(["first-weeks", "week", "replacement"]),
    trigger: z.enum(["button", "auto"]),
  }),
  weeks_review_finished: z.strictObject({
    result: z.enum(["approved", "not-now", "failed"]),
    workout_count: boundedCount(1000),
    ftp: z.enum(["set", "skipped", "none"]),
  }),
  plan_details_opened: NoProperties,
  plan_replace_started: NoProperties,
  plan_ended: z.strictObject({ removed_changes: YesNo }),
  workouts_exported: z.strictObject({
    format: z.enum(["zwo", "mrc", "erg", "fit"]),
    result: z.enum(["saved", "canceled", "failed"]),
  }),
  note_saved: z.strictObject({ on: z.enum(["workout", "ride"]) }),
  custom_workout_decided: z.strictObject({ decision: z.enum(["keep", "restore"]) }),
  ride_match_decided: z.strictObject({ decision: z.enum(["confirm", "extra", "rematch"]) }),
  verdict_rewrite_requested: NoProperties,
  ftp_sheet_opened: z.strictObject({ from: z.enum(["workout", "ride", "next-card"]) }),
  ftp_proposal_answered: z.strictObject({ answer: z.enum(["keep", "use", "confirm", "cancel"]) }),
  ftp_test_planned: NoProperties,
  sync_finished: z.strictObject({
    trigger: z.enum(["auto", "sidebar", "coach-card", "activity-review"]),
    result: z.enum(["synced", "failed", "sign-in-needed"]),
  }),
  setting_changed: z
    .strictObject({ setting: z.enum(USAGE_EVENT_SETTINGS), value: z.string().optional() })
    .refine((value) => settingValueAllowed(value.setting, value.value), {
      path: ["value"],
      message: "value must be one this setting can take",
    }),
  usage_sharing_turned_on: NoProperties,
  credential_removed: z.strictObject({
    credential: z.enum(["ai-key", "chatgpt", "intervals", "all"]),
  }),
  history_deleted: z.strictObject({ scope: z.enum(["90-days", "1-year", "everything"]) }),
  telegram_switched: z.strictObject({ state: OnOff }),
  telegram_pairing_started: NoProperties,
  telegram_user_changed: z.strictObject({ change: z.enum(["added", "removed"]) }),
  free_coach_signed_out: NoProperties,
  account_delete_started: z.strictObject({ from: z.enum(["setup", "privacy"]) }),
  external_link_opened: z.strictObject({ target: z.enum(USAGE_EVENT_EXTERNAL_LINKS) }),
  tray_item_used: z.strictObject({
    item: z.enum(["open", "settings", "start-at-login", "quit"]),
  }),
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
  ftp_test_planned: ["desktop"],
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
  "ftp_test_planned",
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
      "ftp_test_planned",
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
