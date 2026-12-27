import { z } from "zod";
import { LanguageTagSchema } from "./language.js";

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

export function isSendableUsageEventModel(model: string): boolean {
  return MODEL_PATTERN.test(model) && !KEY_SHAPED_MODEL_PATTERN.test(model);
}

export function isSendableUsageControl(control: string): boolean {
  return (
    control.length <= USAGE_EVENT_CONTROL_MAX_LENGTH && USAGE_EVENT_CONTROL_PATTERN.test(control)
  );
}

export function isSendableUsagePalette(palette: string): boolean {
  return (
    palette.length <= USAGE_EVENT_PALETTE_MAX_LENGTH && USAGE_EVENT_PALETTE_PATTERN.test(palette)
  );
}

export function isSendableAppVersion(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length <= USAGE_EVENT_APP_VERSION_MAX_LENGTH &&
    USAGE_EVENT_APP_VERSION_PATTERN.test(value)
  );
}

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
