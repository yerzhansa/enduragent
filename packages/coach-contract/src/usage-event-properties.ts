import { z } from "zod";
import { BuyCreditsPlacementSchema } from "./free-coach.js";
import { LanguageTagSchema } from "./language.js";
import { LifeHappenedOptionSchema } from "./life-happened.js";
import { LlmProviderSchema } from "./llm-provider.js";
import { TurnFailureKindSchema } from "./turn-event.js";
import {
  TelegramCommandSchema,
  USAGE_EVENT_AI_LANES,
  USAGE_EVENT_EXTERNAL_LINKS,
  USAGE_EVENT_FEEDBACK_ID_PATTERN,
  USAGE_EVENT_SETTINGS,
  USAGE_EVENT_SETTING_VALUES,
  UsageEventAiLaneSchema,
  UsageEventErrorPlaceSchema,
  UsageEventPageSchema,
  type UsageEventSetting,
  UsageEventSignInServiceSchema,
  isSendableAppVersion,
  isSendableUsageControl,
  isSendableUsageEventModel,
  isSendableUsagePalette,
} from "./usage-event-values.js";

function boundedCount(max: number) {
  return z.number().refine((value) => Number.isSafeInteger(value) && value >= 0 && value <= max);
}

const UsageEventModelSchema = z.string().refine(isSendableUsageEventModel);
const NoProperties = z.strictObject({});
const YesNo = z.enum(["yes", "no"]);
const OnOff = z.enum(["on", "off"]);
const Version = z.string().refine((value) => isSendableAppVersion(value));
const Palette = z.string().refine(isSendableUsagePalette);
const CoachCard = z.enum([
  "ride-debrief",
  "morning-check",
  "missed-workout",
  "week-review",
  "sync-problem",
  "workout",
]);

function settingValueAllowed(setting: UsageEventSetting, value: string | undefined): boolean {
  const allowed = USAGE_EVENT_SETTING_VALUES[setting];
  if (allowed === null) return value === undefined;
  if (value === undefined) return false;
  return allowed === "palette" ? isSendableUsagePalette(value) : allowed.includes(value);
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
