import {
  BuyCreditsPlacementSchema,
  LlmProviderSchema,
  TELEGRAM_COMMANDS,
  TurnFailureKindSchema,
  USAGE_EVENT_PAGES,
  USAGE_EVENT_SETTING_VALUES,
  USAGE_EVENT_SETTINGS,
  USAGE_EVENT_SIGN_IN_SERVICES,
  UsageEventPropertySchemas,
  type UsageEvent,
  type UsageEventName,
} from "@enduragent/coach-contract";
import { z } from "zod";

export const SAMPLE_FEEDBACK_ID = "3f2b8c1e-9a47-4d05-b6e2-7c1f0a9d4e58";
export const SAMPLE_PALETTE = "sky-blue";
export const LONGEST_CONTROL = `settings.telegram.${"a".repeat(24)}.${"b".repeat(21)}`;

function choices(schema: unknown): readonly string[] | undefined {
  const inner = schema instanceof z.ZodOptional ? schema.unwrap() : schema;
  return inner instanceof z.ZodEnum ? (inner.options as readonly string[]) : undefined;
}

export function everyChoice(
  name: UsageEventName,
  fixed: Readonly<Record<string, string | number>> = {},
): UsageEvent[] {
  const shape = UsageEventPropertySchemas[name].shape as Readonly<Record<string, unknown>>;
  const base: Record<string, string | number> = { ...fixed };
  for (const [key, schema] of Object.entries(shape)) {
    const first = choices(schema)?.[0];
    if (!(schema instanceof z.ZodOptional) && first !== undefined && !(key in base)) {
      base[key] = first;
    }
  }
  const events = [{ name, properties: base }];
  for (const [key, schema] of Object.entries(shape)) {
    if (key in fixed) continue;
    for (const choice of choices(schema) ?? []) {
      if (base[key] !== choice) events.push({ name, properties: { ...base, [key]: choice } });
    }
  }
  return events as UsageEvent[];
}

function settingSamples(): UsageEvent[] {
  return USAGE_EVENT_SETTINGS.flatMap((setting): UsageEvent[] => {
    const allowed = USAGE_EVENT_SETTING_VALUES[setting];
    if (allowed === null) return [{ name: "setting_changed", properties: { setting } }];
    const values = allowed === "palette" ? [SAMPLE_PALETTE] : allowed;
    return values.map((value) => ({ name: "setting_changed", properties: { setting, value } }));
  });
}

export function sampleEvents(): UsageEvent[] {
  return [
    { name: "app_opened" },
    { name: "app_opened", properties: { launch: "user" } },
    { name: "app_opened", properties: { launch: "login" } },
    ...USAGE_EVENT_PAGES.map((page): UsageEvent => ({ name: "page_opened", properties: { page } })),
    ...LlmProviderSchema.options.map((provider): UsageEvent => ({
      name: "provider_connected",
      properties: { provider },
    })),
    { name: "intervals_connected" },
    { name: "conversation_started" },
    { name: "message_sent" },
    {
      name: "coach_reply_finished",
      properties: {
        provider: "anthropic",
        model: "claude-sonnet-4-5",
        input_tokens: 100_000_000,
        output_tokens: 0,
        duration_ms: 86_400_000,
        outcome: "completed",
      },
    },
    {
      name: "coach_reply_finished",
      properties: {
        provider: "openrouter",
        model: "custom",
        input_tokens: 12,
        output_tokens: 34,
        duration_ms: 5_600,
        outcome: "stopped",
      },
    },
    {
      name: "coach_reply_finished",
      properties: {
        provider: "enduragent-free",
        model: "custom",
        input_tokens: 2_000,
        output_tokens: 300,
        duration_ms: 4_200,
        outcome: "completed",
      },
    },
    {
      name: "coach_reply_finished",
      properties: {
        provider: "anthropic",
        model: "claude-sonnet-4-5",
        input_tokens: 4_000,
        output_tokens: 600,
        duration_ms: 9_000,
        outcome: "completed",
        steps: 1000,
        cache_read_tokens: 100_000_000,
        cache_write_tokens: 0,
      },
    },
    ...TurnFailureKindSchema.extract(["auth", "data_policy"]).options.map(
      (error_kind): UsageEvent => ({
        name: "coach_reply_finished",
        properties: {
          provider: "openai",
          model: "custom",
          input_tokens: 0,
          output_tokens: 0,
          duration_ms: 900,
          outcome: "failed",
          error_kind,
        },
      }),
    ),
    { name: "plan_created" },
    ...(["goal", "week", "limits", "draft"] as const).map((step): UsageEvent => ({
      name: "plan_creation_step_reached",
      properties: { step },
    })),
    ...(["history", "preference", "preset", "athlete"] as const).map((source): UsageEvent => ({
      name: "plan_creation_week_accepted",
      properties: { source },
    })),
    ...(["goal", "week", "limits", "draft"] as const).map((step): UsageEvent => ({
      name: "plan_creation_discarded",
      properties: { step },
    })),
    { name: "plan_activate_pressed" },
    { name: "plan_activate_finished", properties: { outcome: "activated" } },
    { name: "plan_activate_finished", properties: { outcome: "unconfirmed" } },
    ...(["plan-unread", "draft-changed", "plan-changed", "not-saved"] as const).map(
      (reason): UsageEvent => ({
        name: "plan_activate_finished",
        properties: { outcome: "refused", reason },
      }),
    ),
    { name: "change_set_decided", properties: { decision: "approved", workout_count: 1000 } },
    { name: "change_set_decided", properties: { decision: "rejected", workout_count: 0 } },
    ...everyChoice("change_set_decided", { workout_count: 3 }),
    { name: "workout_review_shown", properties: { workout_count: 1 } },
    { name: "workout_review_sent", properties: { workout_count: 1000 } },
    { name: "workout_review_canceled" },
    ...(["partial", "uncertain", "blocked"] as const).map((kind): UsageEvent => ({
      name: "workout_review_failed",
      properties: { kind },
    })),
    { name: "activity_review_opened" },
    { name: "life_happened_applied", properties: { option: "only-45-min" } },
    { name: "life_happened_applied", properties: { option: "cant-ride" } },
    { name: "life_happened_applied", properties: { option: "tired-or-sick" } },
    { name: "life_happened_undone" },
    { name: "keep_it_easy_decided", properties: { decision: "started" } },
    { name: "keep_it_easy_decided", properties: { decision: "ended-early" } },
    { name: "calendar_custom_opened" },
    { name: "calendar_custom_removed" },
    { name: "free_model_offered" },
    { name: "free_model_used" },
    { name: "telegram_bot_connected" },
    { name: "telegram_paired" },
    { name: "telegram_disconnected" },
    ...TELEGRAM_COMMANDS.map((command): UsageEvent => ({
      name: "telegram_command_used",
      properties: { command },
    })),
    { name: "free_credits_low" },
    { name: "free_credits_exhausted" },
    { name: "free_grants_paused_shown" },
    { name: "enduragent_account_erased" },
    ...BuyCreditsPlacementSchema.options.map((placement): UsageEvent => ({
      name: "buy_credits_clicked",
      properties: { placement },
    })),
    { name: "setup_shown" },
    ...USAGE_EVENT_SIGN_IN_SERVICES.map((service): UsageEvent => ({
      name: "sign_in_started",
      properties: { service },
    })),
    ...everyChoice("app_updated", { from_version: "0.16.2" }),
    { name: "app_state" },
    ...everyChoice("app_state", { model: "claude-sonnet-4-5", palette: SAMPLE_PALETTE }),
    ...everyChoice("update_check_finished"),
    { name: "update_downloaded", properties: { to_version: "0.17.0" } },
    ...everyChoice("update_restart_pressed", { to_version: "0.17.0" }),
    ...everyChoice("update_failed"),
    { name: "control_used", properties: { control: "calendar.week.next" } },
    { name: "control_used", properties: { control: LONGEST_CONTROL } },
    ...everyChoice("error_shown"),
    ...everyChoice("startup_error_shown"),
    ...everyChoice("sign_in_finished"),
    ...everyChoice("ai_lane_chosen"),
    { name: "model_changed", properties: { provider: "openai", model: "gpt-5" } },
    { name: "model_changed", properties: { provider: "openrouter", model: "custom" } },
    ...everyChoice("attachment_added"),
    ...everyChoice("attachment_failed"),
    { name: "starter_prompt_used", properties: { starter: "plan-my-week" } },
    ...everyChoice("question_answered"),
    ...everyChoice("chat_notice_shown"),
    ...everyChoice("reply_retry_decided"),
    ...everyChoice("coach_card_shown"),
    ...everyChoice("coach_card_answered"),
    { name: "plan_goal_chosen", properties: { kind: "event-from-calendar" } },
    { name: "plan_goal_chosen", properties: { kind: "event-typed" } },
    ...(["raise-ftp", "endurance", "climbing", "general"] as const).map((focus): UsageEvent => ({
      name: "plan_goal_chosen",
      properties: { kind: "focus", focus },
    })),
    ...everyChoice("plan_draft_edited"),
    ...everyChoice("plan_quick_change_used"),
    { name: "plan_change_undone" },
    ...everyChoice("ask_coach_opened"),
    ...everyChoice("ride_files_imported"),
    ...everyChoice("feedback_opened"),
    ...everyChoice("feedback_sent", { feedback_id: SAMPLE_FEEDBACK_ID }),
    ...everyChoice("workout_opened"),
    ...everyChoice("workout_moved"),
    ...everyChoice("intervals_change_resolved"),
    ...everyChoice("weeks_review_opened"),
    ...everyChoice("weeks_review_finished", { workout_count: 1000 }),
    { name: "plan_details_opened" },
    { name: "plan_replace_started" },
    ...everyChoice("plan_ended"),
    ...everyChoice("workouts_exported"),
    ...everyChoice("note_saved"),
    ...everyChoice("custom_workout_decided"),
    ...everyChoice("ride_match_decided"),
    { name: "verdict_rewrite_requested" },
    ...everyChoice("ftp_sheet_opened"),
    ...everyChoice("ftp_proposal_answered"),
    { name: "ftp_test_planned" },
    ...everyChoice("sync_finished"),
    ...settingSamples(),
    { name: "usage_sharing_turned_on" },
    ...everyChoice("credential_removed"),
    ...everyChoice("history_deleted"),
    ...everyChoice("telegram_switched"),
    { name: "telegram_pairing_started" },
    ...everyChoice("telegram_user_changed"),
    { name: "free_coach_signed_out" },
    ...everyChoice("account_delete_started"),
    ...everyChoice("external_link_opened"),
    ...everyChoice("tray_item_used"),
  ];
}

export function sampleProperties(name: UsageEventName): Record<string, string | number> {
  const sample = sampleEvents().find(
    (event) => event.name === name && Object.keys(event.properties ?? {}).length > 0,
  );
  return { ...sample?.properties };
}
