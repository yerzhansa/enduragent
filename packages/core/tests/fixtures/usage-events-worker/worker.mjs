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

const SURFACES_WITH_OS = new Set(["desktop", "cli"]);
const SURFACES = new Set([...SURFACES_WITH_OS, "telegram-self-hosted", "telegram-desktop"]);
const OPERATING_SYSTEMS = new Set(["macos", "windows", "linux"]);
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
const REPLY_ERROR_KINDS = new Set(["auth", "billing", "model", "rate", "network", "data_policy", "other"]);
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
const TELEGRAM_COMMANDS = new Set(["status", "workout", "plan", "review", "sync", "feedback", "other"]);
const TELEGRAM_BOT_SURFACES = new Set(["telegram-desktop", "telegram-self-hosted"]);
const DESKTOP_ONLY = new Set(["desktop"]);
// Buy Credits button places from the desktop's ADR-0098.
const BUY_CREDITS_PLACEMENTS = new Set(["settings", "low_credits_notice", "exhausted_card"]);
const SIGN_IN_SERVICES = new Set(["google", "openrouter", "chatgpt", "intervals"]);

const BASE_KEYS = new Set(["event", "install_id", "surface", "app_version", "os", "properties"]);

const oneOf = (allowed) => (value) => typeof value === "string" && allowed.has(value);
const countUpTo = (max) => (value) => Number.isSafeInteger(value) && value >= 0 && value <= max;
const catalogModel = (value) =>
  typeof value === "string" && MODEL_PATTERN.test(value) && !SECRET_SHAPED_MODEL_PATTERN.test(value);

// Every property an event may carry. `properties` are required, `optional` may be left out,
// and `check` tests the parsed properties together. Anything else is refused.
const EVENTS = new Map([
  ["app_opened", { properties: {} }],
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
      // Older clients send no error_kind, even when the reply failed.
      optional: { error_kind: oneOf(REPLY_ERROR_KINDS) },
      check: (properties) => !Object.hasOwn(properties, "error_kind") || properties.outcome === "failed",
    },
  ],
  ["plan_created", { properties: {} }],
  [
    "change_set_decided",
    { properties: { decision: oneOf(CHANGE_SET_DECISIONS), workout_count: countUpTo(1000) } },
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

  const properties = parseProperties(value.properties, definition);
  if (properties === null) return null;

  return { event, install_id, surface, app_version, os: hasOs ? value.os : undefined, properties };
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
