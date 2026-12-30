const POSTHOG_CAPTURE_URL = "https://us.i.posthog.com/i/v0/e/";
const MAX_EVENT_BODY_BYTES = 1024;
const RETRY_AFTER_SECONDS = "60";
const UNKNOWN_COUNTRY = "XX";

const INSTALL_ID_PATTERN = /^[0-9a-f]{64}$/u;
const APP_VERSION_PATTERN =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z]+(?:\.[0-9A-Za-z]+)*)?$/u;
const MAX_APP_VERSION_LENGTH = 32;
const COUNTRY_PATTERN = /^[A-Z]{2}$/u;
const MODEL_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,63}$/u;
const SECRET_SHAPED_MODEL_PATTERN = /^(?:sk-|sk_|phc_|phx_|gh[pousr]_|github_pat_|xox[abprs]-|AKIA)/u;
// The major OS version only: 26 for macOS 26, 11 for Windows 11.
const OS_VERSION_PATTERN = /^(?:0|[1-9]\d{0,2})$/u;
// A random UUIDv7 the app makes when a stretch of use starts. PostHog groups events by it.
const SESSION_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
// The random UUIDv4 the Desktop feedback form already sends with a note.
const FEEDBACK_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
// A control id is a fixed name from the desktop's code, such as calendar.week.next.
// The desktop holds the exact list. Here only the shape is checked, so a label or typed text cannot pass.
const CONTROL_PATTERN = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*(?:\.[a-z0-9]+(?:-[a-z0-9]+)*){1,4}$/u;
const MAX_CONTROL_LENGTH = 64;
// A fixed lowercase name from the desktop's code, such as a palette id.
const SLUG_PATTERN = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/u;
const MAX_SLUG_LENGTH = 32;

const SURFACES_WITH_OS = new Set(["desktop", "cli"]);
const SURFACES = new Set([...SURFACES_WITH_OS, "telegram-self-hosted", "telegram-desktop"]);
const OPERATING_SYSTEMS = new Set(["macos", "windows", "linux"]);
const ARCHS = new Set(["arm64", "x64"]);
// LanguageTagSchema in the desktop's packages/coach-contract/src/language.ts.
const LANGUAGES = new Set([
  "en",
  "es",
  "fr",
  "it",
  "de",
  "nl",
  "da",
  "sv",
  "nb",
  "fi",
  "pt-PT",
  "pt-BR",
  "pl",
  "ko",
  "ja",
  "zh-Hans",
  "zh-Hant",
]);
// Page ids from the desktop's apps/desktop-renderer/src/app/views.ts.
const DESKTOP_PAGES = new Set(["chat", "archive", "calendar", "activity-review", "settings"]);
// LlmProviderSchema in the desktop's packages/coach-contract/src/llm-provider.ts.
const PROVIDERS = new Set([
  "anthropic",
  "openai",
  "google",
  "openai-codex",
  "claude-cli",
  "codex-agent",
  "deepseek",
  "qwen",
  "minimax",
  "kimi",
  "zai",
  "openrouter",
  // The free starter Credits provider from the desktop's ADR-0098.
  "enduragent-free",
]);
const REPLY_OUTCOMES = new Set(["completed", "stopped", "failed"]);
// Failed reply kinds from the desktop's ADR-0095.
const REPLY_ERROR_KINDS = new Set(["auth", "billing", "model", "rate", "network", "timeout", "data_policy", "other"]);
const CHANGE_SET_DECISIONS = new Set(["approved", "rejected"]);
// Workout review values from the desktop's packages/coach-contract/src/usage-events.ts.
const WORKOUT_REVIEW_FAILURE_KINDS = new Set(["partial", "uncertain", "blocked"]);
// Plan creation and Life happened values from the desktop's ADR-0094.
const PLAN_CREATION_STEPS = new Set(["goal", "week", "limits", "draft"]);
const PLAN_ACTIVATE_OUTCOMES = new Set(["activated", "refused", "unconfirmed"]);
const PLAN_ACTIVATE_REFUSALS = new Set(["plan-unread", "draft-changed", "plan-changed", "not-saved"]);
const USUAL_WEEK_SOURCES = new Set(["history", "preference", "preset", "athlete"]);
const LIFE_HAPPENED_OPTIONS = new Set(["only-45-min", "cant-ride", "tired-or-sick"]);
const KEEP_IT_EASY_DECISIONS = new Set(["started", "ended-early"]);
// Bot commands from the desktop's packages/core/src/channels/telegram-command-menu.ts.
// Any other command counts as "other".
const TELEGRAM_COMMANDS = new Set([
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
]);
const TELEGRAM_BOT_SURFACES = new Set(["telegram-desktop", "telegram-self-hosted"]);
const DESKTOP_ONLY = new Set(["desktop"]);
// Buy Credits button places from the desktop's ADR-0098.
const BUY_CREDITS_PLACEMENTS = new Set(["settings", "low_credits_notice", "exhausted_card"]);
const SIGN_IN_SERVICES = new Set(["google", "openrouter", "chatgpt", "intervals"]);
// Everything from here to BASE_KEYS is from the desktop's packages/coach-contract/src/usage-events.ts.
const YES_NO = new Set(["yes", "no"]);
const ON_OFF = new Set(["on", "off"]);
const AI_LANES = new Set(["claude-cli", "openai-codex", "openrouter", "api-key", "free-coach"]);
const UNITS = new Set(["metric", "imperial"]);
const APPEARANCES = new Set(["system", "light", "dark"]);
const WEEK_DELIVERIES = new Set(["approve-each-week", "send-each-week"]);
const SPEND_CAP_MODES = new Set(["warn", "enforce"]);
const COACH_CARDS = new Set([
  "ride-debrief",
  "morning-check",
  "missed-workout",
  "week-review",
  "sync-problem",
  "workout",
]);
const COACH_CARD_ANSWERS = new Set([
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
]);
const STARTER_PROMPTS = new Set(["review-latest-ride", "build-plan", "form-this-week", "ride-today", "find-ftp"]);
const CHAT_NOTICES = new Set([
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
]);
// The fixed places in the app where an error state can show.
const ERROR_PLACES = new Set([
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
]);
const STARTUP_ERROR_CAUSES = new Set([
  "not-configured",
  "unreadable",
  "malformed",
  "contention",
  "version-mismatch",
  "unavailable",
  "service-stopped",
  "unexpected",
]);
const EXTERNAL_LINKS = new Set([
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
]);
// What each setting may report. null means the event names the setting and never its value.
const SETTING_VALUES = new Map([
  ["language", new Set(["automatic", ...LANGUAGES])],
  ["units", UNITS],
  ["appearance", APPEARANCES],
  ["palette", "slug"],
  ["week-delivery", WEEK_DELIVERIES],
  ["start-at-login", ON_OFF],
  ["spend-cap-mode", SPEND_CAP_MODES],
  ["spend-cap", null],
  ["timezone", null],
]);

const BASE_KEYS = new Set([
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

const oneOf = (allowed) => (value) => typeof value === "string" && allowed.has(value);
const countUpTo = (max) => (value) => Number.isSafeInteger(value) && value >= 0 && value <= max;
const matches = (pattern, maxLength) => (value) =>
  typeof value === "string" && value.length <= maxLength && pattern.test(value);
const catalogModel = (value) =>
  typeof value === "string" && MODEL_PATTERN.test(value) && !SECRET_SHAPED_MODEL_PATTERN.test(value);
const appVersion = matches(APP_VERSION_PATTERN, MAX_APP_VERSION_LENGTH);
const slug = matches(SLUG_PATTERN, MAX_SLUG_LENGTH);
const controlId = matches(CONTROL_PATTERN, MAX_CONTROL_LENGTH);
const feedbackId = matches(FEEDBACK_ID_PATTERN, 36);

function settingValueAllowed({ setting, value }) {
  const allowed = SETTING_VALUES.get(setting);
  if (allowed === null) return value === undefined;
  if (value === undefined) return false;
  return allowed === "slug" ? slug(value) : allowed.has(value);
}

// Sent with any event, and left out by older clients.
const OPTIONAL_BASE_FIELDS = {
  os_version: matches(OS_VERSION_PATTERN, 3),
  arch: oneOf(ARCHS),
  session_id: matches(SESSION_ID_PATTERN, 36),
};
// Only the surfaces that report an OS may add its version and the chip type.
const OS_ONLY_BASE_FIELDS = new Set(["os_version", "arch"]);

// Every property an event may carry. `properties` are required, `optional` may be left out,
// and `check` tests the parsed properties together. Anything else is refused.
const EVENTS = new Map([
  // launch: the athlete opened the app, or it started in the background at login.
  ["app_opened", { properties: {}, optional: { launch: oneOf(new Set(["user", "login"])) } }],
  // The app runs a newer version than last time. Desktop also says how the update was installed.
  [
    "app_updated",
    {
      properties: {
        from_version: appVersion,
        how: oneOf(new Set(["restart-button", "on-quit", "store", "other"])),
      },
    },
  ],
  // Once a day: how this install is set up. Never an amount, a name or a key.
  [
    "app_state",
    {
      surfaces: DESKTOP_ONLY,
      properties: {},
      optional: {
        ai_lane: oneOf(new Set(["none", ...AI_LANES])),
        provider: oneOf(PROVIDERS),
        model: catalogModel,
        intervals: oneOf(new Set(["connected", "not-connected"])),
        has_plan: oneOf(YES_NO),
        has_rides: oneOf(YES_NO),
        telegram: oneOf(ON_OFF),
        language: oneOf(LANGUAGES),
        units: oneOf(UNITS),
        appearance: oneOf(APPEARANCES),
        palette: slug,
        week_delivery: oneOf(WEEK_DELIVERIES),
        start_at_login: oneOf(YES_NO),
        spend_cap: oneOf(SPEND_CAP_MODES),
        updates: oneOf(ON_OFF),
      },
    },
  ],
  [
    "update_check_finished",
    {
      surfaces: DESKTOP_ONLY,
      properties: {
        trigger: oneOf(new Set(["auto", "manual"])),
        result: oneOf(new Set(["current", "available", "failed"])),
      },
    },
  ],
  // A Microsoft Store update has no version number, so to_version may be left out.
  ["update_downloaded", { surfaces: DESKTOP_ONLY, properties: {}, optional: { to_version: appVersion } }],
  [
    "update_restart_pressed",
    {
      surfaces: DESKTOP_ONLY,
      properties: { placement: oneOf(new Set(["sidebar", "settings"])) },
      optional: { to_version: appVersion },
    },
  ],
  [
    "update_failed",
    {
      surfaces: DESKTOP_ONLY,
      properties: {
        stage: oneOf(new Set(["check", "download", "install"])),
        outcome: oneOf(new Set(["failed", "restart-required"])),
      },
    },
  ],
  // A button, switch, tab or link was used. The id names the control, never its label.
  ["control_used", { surfaces: DESKTOP_ONLY, properties: { control: controlId } }],
  ["error_shown", { surfaces: DESKTOP_ONLY, properties: { where: oneOf(ERROR_PLACES) } }],
  ["startup_error_shown", { surfaces: DESKTOP_ONLY, properties: { cause: oneOf(STARTUP_ERROR_CAUSES) } }],
  ["page_opened", { surfaces: DESKTOP_ONLY, properties: { page: oneOf(DESKTOP_PAGES) } }],
  ["provider_connected", { properties: { provider: oneOf(PROVIDERS) } }],
  ["intervals_connected", { properties: {} }],
  ["conversation_started", { properties: {} }],
  ["message_sent", { properties: {} }],
  [
    "coach_reply_finished",
    {
      properties: {
        provider: oneOf(PROVIDERS),
        model: catalogModel,
        input_tokens: countUpTo(100_000_000),
        output_tokens: countUpTo(100_000_000),
        duration_ms: countUpTo(86_400_000),
        outcome: oneOf(REPLY_OUTCOMES),
      },
      // Older clients send no error_kind, even when the reply failed, and none of the counts after it.
      optional: {
        error_kind: oneOf(REPLY_ERROR_KINDS),
        steps: countUpTo(1000),
        cache_read_tokens: countUpTo(100_000_000),
        cache_write_tokens: countUpTo(100_000_000),
      },
      check: (properties) => !Object.hasOwn(properties, "error_kind") || properties.outcome === "failed",
    },
  ],
  ["plan_created", { properties: {} }],
  [
    "change_set_decided",
    {
      properties: { decision: oneOf(CHANGE_SET_DECISIONS), workout_count: countUpTo(1000) },
      optional: {
        kind: oneOf(new Set(["plan", "one-workout", "today-choice"])),
        kept_edits: oneOf(YES_NO),
      },
    },
  ],
  ["workout_review_shown", { surfaces: DESKTOP_ONLY, properties: { workout_count: countUpTo(1000) } }],
  ["workout_review_sent", { surfaces: DESKTOP_ONLY, properties: { workout_count: countUpTo(1000) } }],
  ["workout_review_canceled", { surfaces: DESKTOP_ONLY, properties: {} }],
  ["workout_review_failed", { surfaces: DESKTOP_ONLY, properties: { kind: oneOf(WORKOUT_REVIEW_FAILURE_KINDS) } }],
  ["activity_review_opened", { properties: {} }],
  ["plan_creation_step_reached", { surfaces: DESKTOP_ONLY, properties: { step: oneOf(PLAN_CREATION_STEPS) } }],
  ["plan_creation_week_accepted", { surfaces: DESKTOP_ONLY, properties: { source: oneOf(USUAL_WEEK_SOURCES) } }],
  ["plan_creation_discarded", { surfaces: DESKTOP_ONLY, properties: { step: oneOf(PLAN_CREATION_STEPS) } }],
  ["plan_activate_pressed", { surfaces: DESKTOP_ONLY, properties: {} }],
  [
    "plan_activate_finished",
    {
      surfaces: DESKTOP_ONLY,
      properties: { outcome: oneOf(PLAN_ACTIVATE_OUTCOMES) },
      optional: { reason: oneOf(PLAN_ACTIVATE_REFUSALS) },
      check: (properties) => Object.hasOwn(properties, "reason") === (properties.outcome === "refused"),
    },
  ],
  ["life_happened_applied", { surfaces: DESKTOP_ONLY, properties: { option: oneOf(LIFE_HAPPENED_OPTIONS) } }],
  ["life_happened_undone", { surfaces: DESKTOP_ONLY, properties: {} }],
  ["keep_it_easy_decided", { surfaces: DESKTOP_ONLY, properties: { decision: oneOf(KEEP_IT_EASY_DECISIONS) } }],
  // Custom workout Calendar events from the desktop's ADR-0097.
  ["calendar_custom_opened", { surfaces: DESKTOP_ONLY, properties: {} }],
  ["calendar_custom_removed", { surfaces: DESKTOP_ONLY, properties: {} }],
  ["free_model_offered", { properties: {} }],
  ["free_model_used", { properties: {} }],
  ["telegram_bot_connected", { surfaces: DESKTOP_ONLY, properties: {} }],
  ["telegram_paired", { surfaces: new Set(["desktop", ...TELEGRAM_BOT_SURFACES]), properties: {} }],
  ["telegram_disconnected", { surfaces: DESKTOP_ONLY, properties: {} }],
  [
    "telegram_command_used",
    { surfaces: TELEGRAM_BOT_SURFACES, properties: { command: oneOf(TELEGRAM_COMMANDS) } },
  ],
  // Free Credits and Buy Credits events from the desktop's ADR-0098.
  ["free_credits_low", { surfaces: DESKTOP_ONLY, properties: {} }],
  ["free_credits_exhausted", { surfaces: DESKTOP_ONLY, properties: {} }],
  ["free_grants_paused_shown", { surfaces: DESKTOP_ONLY, properties: {} }],
  ["enduragent_account_erased", { surfaces: DESKTOP_ONLY, properties: {} }],
  ["buy_credits_clicked", { surfaces: DESKTOP_ONLY, properties: { placement: oneOf(BUY_CREDITS_PLACEMENTS) } }],
  // First-run funnel events: the Setup card was shown, and a browser sign-in was started.
  ["setup_shown", { surfaces: DESKTOP_ONLY, properties: {} }],
  ["sign_in_started", { surfaces: DESKTOP_ONLY, properties: { service: oneOf(SIGN_IN_SERVICES) } }],
  // Outcome events: what happened after a button was used. Never the content it acted on.
  [
    "sign_in_finished",
    {
      surfaces: DESKTOP_ONLY,
      properties: {
        service: oneOf(SIGN_IN_SERVICES),
        result: oneOf(new Set(["connected", "canceled", "failed", "no-credits", "paused"])),
      },
    },
  ],
  [
    "ai_lane_chosen",
    {
      surfaces: DESKTOP_ONLY,
      properties: { lane: oneOf(AI_LANES), from: oneOf(new Set(["setup-card", "settings", "notice"])) },
    },
  ],
  [
    "model_changed",
    {
      surfaces: DESKTOP_ONLY,
      properties: { provider: oneOf(PROVIDERS), model: catalogModel },
    },
  ],
  [
    "attachment_added",
    {
      surfaces: DESKTOP_ONLY,
      properties: {
        how: oneOf(new Set(["choose", "paste", "drop"])),
        kind: oneOf(new Set(["image", "document", "activity", "workout"])),
      },
    },
  ],
  [
    "attachment_failed",
    {
      surfaces: DESKTOP_ONLY,
      properties: { reason: oneOf(new Set(["limit", "rejected", "storage", "password"])) },
    },
  ],
  ["starter_prompt_used", { surfaces: DESKTOP_ONLY, properties: { starter: oneOf(STARTER_PROMPTS) } }],
  [
    "question_answered",
    {
      surfaces: DESKTOP_ONLY,
      properties: { decision: oneOf(new Set(["answered", "skipped"])), by: oneOf(new Set(["click", "key"])) },
    },
  ],
  ["chat_notice_shown", { surfaces: DESKTOP_ONLY, properties: { kind: oneOf(CHAT_NOTICES) } }],
  [
    "reply_retry_decided",
    {
      surfaces: DESKTOP_ONLY,
      properties: { decision: oneOf(new Set(["retry", "discard"])) },
    },
  ],
  ["coach_card_shown", { surfaces: DESKTOP_ONLY, properties: { card: oneOf(COACH_CARDS) } }],
  [
    "coach_card_answered",
    {
      surfaces: DESKTOP_ONLY,
      properties: { card: oneOf(COACH_CARDS), answer: oneOf(COACH_CARD_ANSWERS) },
    },
  ],
  [
    "plan_goal_chosen",
    {
      surfaces: DESKTOP_ONLY,
      properties: { kind: oneOf(new Set(["event-from-calendar", "event-typed", "focus"])) },
      optional: { focus: oneOf(new Set(["raise-ftp", "endurance", "climbing", "general"])) },
      check: (properties) => Object.hasOwn(properties, "focus") === (properties.kind === "focus"),
    },
  ],
  [
    "plan_draft_edited",
    {
      surfaces: DESKTOP_ONLY,
      properties: {
        field: oneOf(new Set(["goal", "week", "limits", "start", "hours", "days", "longest", "ftp"])),
      },
    },
  ],
  [
    "plan_quick_change_used",
    {
      surfaces: DESKTOP_ONLY,
      properties: {
        change: oneOf(new Set(["one-less-hard-day", "longer-weekend-ride", "start-a-week-later"])),
      },
    },
  ],
  ["plan_change_undone", { surfaces: DESKTOP_ONLY, properties: {} }],
  [
    "ask_coach_opened",
    {
      surfaces: DESKTOP_ONLY,
      properties: {
        from: oneOf(new Set(["workout", "custom-workout", "ride", "next-card", "ftp-test", "coach-card"])),
      },
    },
  ],
  [
    "ride_files_imported",
    {
      surfaces: DESKTOP_ONLY,
      properties: {
        how: oneOf(new Set(["button", "drop"])),
        result: oneOf(new Set(["imported", "failed", "canceled"])),
      },
    },
  ],
  // feedback_id is the random id the feedback note already carries. It links a note to the
  // anonymous events sent before it, and only while usage sharing is on.
  ["feedback_opened", { surfaces: DESKTOP_ONLY, properties: { page: oneOf(DESKTOP_PAGES) } }],
  [
    "feedback_sent",
    {
      surfaces: DESKTOP_ONLY,
      properties: { page: oneOf(DESKTOP_PAGES), feedback_id: feedbackId },
    },
  ],
  [
    "workout_opened",
    {
      surfaces: DESKTOP_ONLY,
      properties: { kind: oneOf(new Set(["planned", "changed", "activity"])) },
    },
  ],
  [
    "workout_moved",
    {
      surfaces: DESKTOP_ONLY,
      properties: {
        how: oneOf(new Set(["drag", "button"])),
        swap: oneOf(YES_NO),
        result: oneOf(new Set(["moved", "failed", "canceled"])),
      },
    },
  ],
  [
    "intervals_change_resolved",
    {
      surfaces: DESKTOP_ONLY,
      properties: {
        change: oneOf(new Set(["deleted", "moved", "edited"])),
        choice: oneOf(new Set(["keep", "put-back"])),
      },
    },
  ],
  [
    "weeks_review_opened",
    {
      surfaces: DESKTOP_ONLY,
      properties: {
        scope: oneOf(new Set(["first-weeks", "week", "replacement"])),
        trigger: oneOf(new Set(["button", "auto"])),
      },
    },
  ],
  [
    "weeks_review_finished",
    {
      surfaces: DESKTOP_ONLY,
      properties: {
        result: oneOf(new Set(["approved", "not-now", "failed"])),
        workout_count: countUpTo(1000),
        ftp: oneOf(new Set(["set", "skipped", "none"])),
      },
    },
  ],
  ["plan_details_opened", { surfaces: DESKTOP_ONLY, properties: {} }],
  ["plan_replace_started", { surfaces: DESKTOP_ONLY, properties: {} }],
  ["plan_ended", { surfaces: DESKTOP_ONLY, properties: { removed_changes: oneOf(YES_NO) } }],
  [
    "workouts_exported",
    {
      surfaces: DESKTOP_ONLY,
      properties: {
        format: oneOf(new Set(["zwo", "mrc", "erg", "fit"])),
        result: oneOf(new Set(["saved", "canceled", "failed"])),
      },
    },
  ],
  ["note_saved", { surfaces: DESKTOP_ONLY, properties: { on: oneOf(new Set(["workout", "ride"])) } }],
  [
    "custom_workout_decided",
    {
      surfaces: DESKTOP_ONLY,
      properties: { decision: oneOf(new Set(["keep", "restore"])) },
    },
  ],
  [
    "ride_match_decided",
    {
      surfaces: DESKTOP_ONLY,
      properties: { decision: oneOf(new Set(["confirm", "extra", "rematch"])) },
    },
  ],
  ["verdict_rewrite_requested", { surfaces: DESKTOP_ONLY, properties: {} }],
  [
    "ftp_sheet_opened",
    {
      surfaces: DESKTOP_ONLY,
      properties: { from: oneOf(new Set(["workout", "ride", "next-card"])) },
    },
  ],
  [
    "ftp_proposal_answered",
    {
      surfaces: DESKTOP_ONLY,
      properties: { answer: oneOf(new Set(["keep", "use", "confirm", "cancel"])) },
    },
  ],
  [
    "sync_finished",
    {
      surfaces: DESKTOP_ONLY,
      properties: {
        trigger: oneOf(new Set(["auto", "sidebar", "coach-card", "activity-review"])),
        result: oneOf(new Set(["synced", "failed", "sign-in-needed"])),
      },
    },
  ],
  // value is one of the setting's own fixed choices. A spend cap amount or a time zone is never sent.
  [
    "setting_changed",
    {
      surfaces: DESKTOP_ONLY,
      properties: { setting: (value) => typeof value === "string" && SETTING_VALUES.has(value) },
      optional: { value: (value) => typeof value === "string" },
      check: settingValueAllowed,
    },
  ],
  ["usage_sharing_turned_on", { surfaces: DESKTOP_ONLY, properties: {} }],
  [
    "credential_removed",
    {
      surfaces: DESKTOP_ONLY,
      properties: { credential: oneOf(new Set(["ai-key", "chatgpt", "intervals", "all"])) },
    },
  ],
  [
    "history_deleted",
    {
      surfaces: DESKTOP_ONLY,
      properties: { scope: oneOf(new Set(["90-days", "1-year", "everything"])) },
    },
  ],
  ["telegram_switched", { surfaces: DESKTOP_ONLY, properties: { state: oneOf(ON_OFF) } }],
  ["telegram_pairing_started", { surfaces: DESKTOP_ONLY, properties: {} }],
  [
    "telegram_user_changed",
    {
      surfaces: DESKTOP_ONLY,
      properties: { change: oneOf(new Set(["added", "removed"])) },
    },
  ],
  ["free_coach_signed_out", { surfaces: DESKTOP_ONLY, properties: {} }],
  [
    "account_delete_started",
    {
      surfaces: DESKTOP_ONLY,
      properties: { from: oneOf(new Set(["setup", "privacy"])) },
    },
  ],
  ["external_link_opened", { surfaces: DESKTOP_ONLY, properties: { target: oneOf(EXTERNAL_LINKS) } }],
  [
    "tray_item_used",
    {
      surfaces: DESKTOP_ONLY,
      properties: { item: oneOf(new Set(["open", "settings", "start-at-login", "quit"])) },
    },
  ],
]);

function textResponse(body, status, headers = {}) {
  return new Response(body, {
    status,
    headers: {
      "cache-control": "no-store",
      "content-type": "text/plain; charset=utf-8",
      ...headers,
    },
  });
}

async function readBoundedBody(request) {
  const declaredLength = request.headers.get("content-length");
  if (declaredLength !== null) {
    const parsedLength = Number(declaredLength);
    if (!Number.isSafeInteger(parsedLength) || parsedLength < 0) return { error: "invalid body" };
    if (parsedLength > MAX_EVENT_BODY_BYTES) return { error: "body too large", status: 413 };
  }

  if (request.body === null) return { text: "" };

  const reader = request.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let size = 0;
  let text = "";

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_EVENT_BODY_BYTES) {
        await reader.cancel();
        return { error: "body too large", status: 413 };
      }
      text += decoder.decode(value, { stream: true });
    }
    text += decoder.decode();
    return { text };
  } catch {
    return { error: "invalid body" };
  } finally {
    reader.releaseLock();
  }
}

const isPlainObject = (value) =>
  value !== null && typeof value === "object" && !Array.isArray(value);

function parseProperties(value, { properties: required, optional = {}, check }) {
  const properties = value === undefined ? {} : value;
  if (!isPlainObject(properties)) return null;

  const known = (key) => Object.hasOwn(required, key) || Object.hasOwn(optional, key);
  if (!Object.keys(properties).every(known)) return null;

  const parsed = {};
  for (const [key, valid] of Object.entries(required)) {
    if (!Object.hasOwn(properties, key) || !valid(properties[key])) return null;
    parsed[key] = properties[key];
  }
  for (const [key, valid] of Object.entries(optional)) {
    if (!Object.hasOwn(properties, key)) continue;
    if (!valid(properties[key])) return null;
    parsed[key] = properties[key];
  }
  return check === undefined || check(parsed) ? parsed : null;
}

function parseUsageEvent(value) {
  if (!isPlainObject(value)) return null;
  if (!Object.keys(value).every((key) => BASE_KEYS.has(key))) return null;

  const { event, install_id, surface, app_version } = value;
  const definition = typeof event === "string" ? EVENTS.get(event) : undefined;
  if (
    definition === undefined ||
    typeof install_id !== "string" ||
    !INSTALL_ID_PATTERN.test(install_id) ||
    !oneOf(SURFACES)(surface) ||
    (definition.surfaces !== undefined && !definition.surfaces.has(surface)) ||
    typeof app_version !== "string" ||
    app_version.length > MAX_APP_VERSION_LENGTH ||
    !APP_VERSION_PATTERN.test(app_version)
  ) {
    return null;
  }

  const hasOs = Object.hasOwn(value, "os");
  if (SURFACES_WITH_OS.has(surface) ? !hasOs || !oneOf(OPERATING_SYSTEMS)(value.os) : hasOs) {
    return null;
  }

  const base = {};
  for (const [key, valid] of Object.entries(OPTIONAL_BASE_FIELDS)) {
    if (!Object.hasOwn(value, key)) continue;
    if (!valid(value[key])) return null;
    if (OS_ONLY_BASE_FIELDS.has(key) && !SURFACES_WITH_OS.has(surface)) return null;
    base[key] = value[key];
  }

  const properties = parseProperties(value.properties, definition);
  if (properties === null) return null;

  return { event, install_id, surface, app_version, os: hasOs ? value.os : undefined, base, properties };
}

function cloudflareCountry(request) {
  const country = request.cf?.country;
  return typeof country === "string" && COUNTRY_PATTERN.test(country) ? country : UNKNOWN_COUNTRY;
}

function posthogKey(env) {
  const key = env?.POSTHOG_PROJECT_API_KEY;
  return typeof key === "string" && key.length > 0 ? key : null;
}

function rateLimiterBinding(env) {
  const binding = env?.USAGE_EVENTS_RATE_LIMITER;
  return binding !== null && typeof binding === "object" && typeof binding.limit === "function"
    ? binding
    : null;
}

async function usageEventRateLimit(request, env) {
  const clientAddress = request.headers.get("cf-connecting-ip");
  const rateLimiter = rateLimiterBinding(env);
  if (clientAddress === null || clientAddress.length === 0 || rateLimiter === null) {
    return "unavailable";
  }

  try {
    const result = await rateLimiter.limit({ key: clientAddress });
    if (result?.success === true) return "allowed";
    if (result?.success === false) return "limited";
    return "unavailable";
  } catch {
    return "unavailable";
  }
}

// Built only from validated fields. No client header, address or unknown key reaches PostHog.
function posthogCapture(usageEvent, country, apiKey) {
  return new Request(POSTHOG_CAPTURE_URL, {
    method: "POST",
    redirect: "manual",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      api_key: apiKey,
      event: usageEvent.event,
      distinct_id: usageEvent.install_id,
      properties: {
        ...usageEvent.properties,
        surface: usageEvent.surface,
        app_version: usageEvent.app_version,
        ...(usageEvent.os === undefined ? {} : { os: usageEvent.os }),
        ...(usageEvent.base.os_version === undefined ? {} : { os_version: usageEvent.base.os_version }),
        ...(usageEvent.base.arch === undefined ? {} : { arch: usageEvent.base.arch }),
        // PostHog groups events into sessions by this property name.
        ...(usageEvent.base.session_id === undefined ? {} : { $session_id: usageEvent.base.session_id }),
        country,
        $process_person_profile: false,
        $ip: null,
        $geoip_disable: true,
      },
    }),
  });
}

async function handleUsageEvent(request, env, fetchImpl) {
  if (request.method !== "POST") {
    return textResponse("method not allowed", 405, { allow: "POST" });
  }

  const contentType = request.headers.get("content-type") ?? "";
  if (contentType.split(";", 1)[0].trim().toLowerCase() !== "application/json") {
    return textResponse("unsupported media type", 415);
  }

  const body = await readBoundedBody(request);
  if ("error" in body) return textResponse(body.error, body.status ?? 400);

  let parsed;
  try {
    parsed = JSON.parse(body.text);
  } catch {
    return textResponse("invalid body", 400);
  }

  const usageEvent = parseUsageEvent(parsed);
  if (usageEvent === null) return textResponse("invalid event", 400);

  const apiKey = posthogKey(env);
  if (apiKey === null) return textResponse("service unavailable", 503);

  const rateLimit = await usageEventRateLimit(request, env);
  if (rateLimit === "unavailable") return textResponse("service unavailable", 503);
  if (rateLimit === "limited") {
    return textResponse("rate limit exceeded", 429, { "retry-after": RETRY_AFTER_SECONDS });
  }

  try {
    const response = await fetchImpl(posthogCapture(usageEvent, cloudflareCountry(request), apiKey));
    await response.body?.cancel();
    if (response.status < 200 || response.status > 299) return textResponse("upstream error", 502);
  } catch {
    return textResponse("upstream error", 502);
  }

  return new Response(null, { status: 202, headers: { "cache-control": "no-store" } });
}

export async function handleRequest(request, env, fetchImpl = fetch) {
  const { pathname } = new URL(request.url);
  if (pathname === "/v1/events") return handleUsageEvent(request, env, fetchImpl);
  return textResponse("not found", 404);
}

export default {
  fetch(request, env) {
    return handleRequest(request, env);
  },
};
