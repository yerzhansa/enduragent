import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { BUNDLED_MODEL_CATALOG } from "../packages/core/src/model-catalog-seed.js";
import { DEFAULT_MODELS, PROVIDER_BASE_URLS } from "../packages/core/src/runtime-config.js";

const GATE = "check-network-addresses";
const REPO_ROOT = resolve(import.meta.dirname, "..");
const TIMEOUT_MS = 25_000;
const CHAT_BODY = JSON.stringify({ model: "probe", messages: [{ role: "user", content: "hi" }] });

export interface AddressProbe {
  readonly address: string;
  readonly source: string;
  readonly literal: string;
  readonly method: "GET" | "POST" | "DELETE";
  readonly body?: string;
  readonly live: readonly number[];
}

export interface ProbeResult {
  readonly probe: AddressProbe;
  readonly status: number | "unreachable";
  readonly verdict: "live" | "dead" | "moved";
}

const PROVIDER_BASE_URL_SOURCE = "packages/core/src/provider-base-urls.ts";
const AI_SDK_MODEL = "packages/engine/src/ai-sdk-model.ts";
const OPENROUTER_OAUTH = "packages/core/src/auth/openrouter-oauth.ts";
const INTERVALS_OAUTH = "packages/core/src/auth/intervals-oauth.ts";
const CODEX_OAUTH = "packages/core/src/agent/codex/oauth.ts";
const CREDITS = "packages/core/src/free-coach/build-settings.ts";
const UPDATER = "packages/core/src/updater.ts";
const RELEASE_NOTES = "packages/core/src/release-notes.ts";

function chat(provider: keyof typeof PROVIDER_BASE_URLS, source: string): AddressProbe {
  const base = PROVIDER_BASE_URLS[provider];
  return {
    address: `${base}/chat/completions`,
    source,
    literal: base,
    method: "POST",
    body: CHAT_BODY,
    live: [401],
  };
}

function get(
  address: string,
  source: string,
  literal: string,
  live: readonly number[],
): AddressProbe {
  return { address, source, literal, method: "GET", live };
}

function post(
  address: string,
  source: string,
  literal: string,
  live: readonly number[],
): AddressProbe {
  return { address, source, literal, method: "POST", body: "{}", live };
}

const PAGE = [200, 301, 302, 307, 308];

export const ADDRESS_PROBES: readonly AddressProbe[] = [
  chat("deepseek", PROVIDER_BASE_URL_SOURCE),
  chat("qwen", PROVIDER_BASE_URL_SOURCE),
  chat("minimax", PROVIDER_BASE_URL_SOURCE),
  chat("kimi", PROVIDER_BASE_URL_SOURCE),
  chat("zai", PROVIDER_BASE_URL_SOURCE),
  chat("openrouter", PROVIDER_BASE_URL_SOURCE),
  chat("minimax", AI_SDK_MODEL),
  chat("kimi", AI_SDK_MODEL),
  chat("zai", AI_SDK_MODEL),
  {
    address: "https://api.anthropic.com/v1/messages",
    source: AI_SDK_MODEL,
    literal: "createAnthropic({ apiKey",
    method: "POST",
    body: CHAT_BODY,
    live: [401],
  },
  {
    address: "https://api.openai.com/v1/responses",
    source: AI_SDK_MODEL,
    literal: "createOpenAI({ apiKey",
    method: "POST",
    body: "{}",
    live: [401],
  },
  {
    address: `https://generativelanguage.googleapis.com/v1beta/models/${DEFAULT_MODELS.google}:generateContent`,
    source: AI_SDK_MODEL,
    literal: "createGoogleGenerativeAI({ apiKey",
    method: "POST",
    body: "{}",
    live: [400, 401, 403],
  },
  post(
    "https://chatgpt.com/backend-api/codex/responses",
    "packages/engine/src/agent/codex/responses.ts",
    "https://chatgpt.com/backend-api",
    [401],
  ),
  get(
    "https://auth.openai.com/oauth/authorize",
    CODEX_OAUTH,
    "https://auth.openai.com/oauth/authorize",
    [400],
  ),
  post(
    "https://auth.openai.com/oauth/token",
    CODEX_OAUTH,
    "https://auth.openai.com/oauth/token",
    [400],
  ),
  get("https://openrouter.ai/auth", OPENROUTER_OAUTH, "https://openrouter.ai/auth", PAGE),
  post(
    "https://openrouter.ai/api/v1/auth/keys",
    OPENROUTER_OAUTH,
    "https://openrouter.ai/api/v1/auth/keys",
    [400],
  ),
  get(
    "https://openrouter.ai/api/v1/key",
    OPENROUTER_OAUTH,
    "https://openrouter.ai/api/v1/key",
    [401],
  ),
  get(
    "https://openrouter.ai/settings/credits",
    OPENROUTER_OAUTH,
    "https://openrouter.ai/settings/credits",
    PAGE,
  ),
  get(
    "https://openrouter.ai/settings/keys",
    OPENROUTER_OAUTH,
    "https://openrouter.ai/settings/keys",
    PAGE,
  ),
  get(
    "https://openrouter.ai/settings/privacy",
    OPENROUTER_OAUTH,
    "https://openrouter.ai/settings/privacy",
    PAGE,
  ),
  get(
    `https://openrouter.ai/api/v1/model/${DEFAULT_MODELS.openrouter}`,
    "packages/engine/src/openrouter-model-metadata.ts",
    "https://openrouter.ai/api/v1/",
    [200],
  ),
  get(
    "https://intervals.icu/oauth/authorize",
    INTERVALS_OAUTH,
    "https://intervals.icu/oauth/authorize",
    PAGE,
  ),
  post(
    "https://intervals.icu/api/oauth/token",
    INTERVALS_OAUTH,
    "https://intervals.icu/api/oauth/token",
    [400, 422],
  ),
  {
    address: "https://intervals.icu/api/v1/disconnect-app",
    source: INTERVALS_OAUTH,
    literal: "https://intervals.icu/api/v1/disconnect-app",
    method: "DELETE",
    live: [401],
  },
  get(
    "https://intervals.icu/api/v1/athlete/0",
    "packages/core/src/intervals-credential-health.ts",
    "https://intervals.icu/api/v1/athlete/0",
    [401],
  ),
  get(
    "https://intervals.icu/api/v1/athlete/0/activities",
    "packages/sync-intervals-icu/src/source-requests.ts",
    "https://intervals.icu",
    [401, 422],
  ),
  get(
    "https://accounts.google.com/o/oauth2/v2/auth",
    "apps/desktop/src/main/free-coach/google-sign-in.ts",
    "https://accounts.google.com/o/oauth2/v2/auth",
    [...PAGE, 400],
  ),
  get(
    "https://credits.enduragent.icu/desktop/catalog",
    CREDITS,
    "https://credits.enduragent.icu",
    [200],
  ),
  post(
    "https://credits.enduragent.icu/desktop/google-grant",
    CREDITS,
    "https://credits.enduragent.icu",
    [400],
  ),
  post(
    "https://credits.enduragent.icu/desktop/erase",
    CREDITS,
    "https://credits.enduragent.icu",
    [400],
  ),
  get(
    "https://api.enduragent.icu/models/v1/catalog.json",
    "packages/core/src/model-catalog-http.ts",
    "https://api.enduragent.icu/models/v1/catalog.json",
    [200],
  ),
  post(
    "https://events.enduragent.icu/v1/events",
    "packages/coach-contract/src/usage-events.ts",
    "https://events.enduragent.icu/v1/events",
    [400],
  ),
  post(
    "https://feedback.enduragent.icu/v1/feedback",
    "packages/coach-contract/src/athlete-feedback.ts",
    "https://feedback.enduragent.icu/v1/feedback",
    [400],
  ),
  post(
    "https://ping.enduragent.icu/v1/ping",
    "apps/desktop/src/main/desktop-usage-ping.ts",
    "https://ping.enduragent.icu/v1/ping",
    [400],
  ),
  get(
    "https://ping.enduragent.icu/v1/check",
    UPDATER,
    "https://ping.enduragent.icu/v1/check",
    [400],
  ),
  get(
    "https://updates.enduragent.icu/latest-mac.yml",
    ".github/workflows/desktop-release.yml",
    "https://updates.enduragent.icu/",
    [200],
  ),
  get(
    "https://registry.npmjs.org/cycling-coach/latest",
    UPDATER,
    "https://registry.npmjs.org",
    [200],
  ),
  get(
    "https://registry.npmjs.org/cycling-coach/latest",
    RELEASE_NOTES,
    "https://registry.npmjs.org",
    [200],
  ),
  get(
    "https://api.github.com/repos/yerzhansa/enduragent/releases/latest",
    RELEASE_NOTES,
    "https://api.github.com",
    [200, 403, 429],
  ),
  get(
    "https://api.telegram.org/bot1:probe/getMe",
    "packages/coach/src/store-gate-command.ts",
    "https://api.telegram.org/bot",
    [401],
  ),
  get(
    "https://enduragent.icu/privacy.html",
    "packages/core/src/usage-events/notices.ts",
    "https://enduragent.icu/privacy.html",
    PAGE,
  ),
  get(
    "https://enduragent.icu/help/strava",
    "apps/desktop-renderer/src/ui/settings/restriction-focus.ts",
    "https://enduragent.icu/help/strava",
    PAGE,
  ),
  get(
    "https://platform.openai.com/settings/organization/billing/overview",
    "apps/desktop-renderer/src/ui/coach-chat/notice-view.ts",
    "https://platform.openai.com/settings/organization/billing/overview",
    PAGE,
  ),
  get(
    "https://console.anthropic.com/settings/billing",
    "apps/desktop-renderer/src/ui/coach-chat/notice-view.ts",
    "https://console.anthropic.com/settings/billing",
    PAGE,
  ),
  get(
    "https://t.me/BotFather",
    "apps/desktop-renderer/src/ui/settings/TelegramSection.tsx",
    "https://t.me/BotFather",
    PAGE,
  ),
];

export function verdictFor(
  probe: AddressProbe,
  status: number | "unreachable",
  sourceText: string,
): ProbeResult["verdict"] {
  if (!sourceText.includes(probe.literal)) return "moved";
  return status !== "unreachable" && probe.live.includes(status) ? "live" : "dead";
}

export function missingOpenRouterModels(listed: ReadonlySet<string>): string[] {
  const bundled =
    BUNDLED_MODEL_CATALOG.providers
      .find((provider) => provider.providerId === "openrouter")
      ?.models.map((model) => model.modelId) ?? [];
  const wanted = new Set([
    ...bundled,
    DEFAULT_MODELS.openrouter,
    DEFAULT_MODELS["enduragent-free"],
  ]);
  return [...wanted].filter((id) => !listed.has(id)).sort();
}

async function statusOf(
  probe: AddressProbe,
  fetcher: typeof fetch,
): Promise<number | "unreachable"> {
  try {
    const response = await fetcher(probe.address, {
      method: probe.method,
      redirect: "manual",
      headers: probe.body === undefined ? {} : { "content-type": "application/json" },
      body: probe.body,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    await response.body?.cancel();
    return response.status;
  } catch {
    return "unreachable";
  }
}

export async function runProbes(
  probes: readonly AddressProbe[],
  fetcher: typeof fetch,
  readSource: (path: string) => string,
): Promise<ProbeResult[]> {
  const results: ProbeResult[] = [];
  for (const probe of probes) {
    const status = await statusOf(probe, fetcher);
    results.push({ probe, status, verdict: verdictFor(probe, status, readSource(probe.source)) });
  }
  return results;
}

async function listedOpenRouterModels(fetcher: typeof fetch): Promise<Set<string>> {
  const response = await fetcher("https://openrouter.ai/api/v1/models", {
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const parsed = (await response.json()) as { data?: readonly { id?: unknown }[] };
  return new Set(
    (parsed.data ?? []).flatMap((model) => (typeof model.id === "string" ? [model.id] : [])),
  );
}

export async function main(): Promise<number> {
  const results = await runProbes(ADDRESS_PROBES, fetch, (path) =>
    readFileSync(resolve(REPO_ROOT, path), "utf8"),
  );
  for (const { probe, status, verdict } of results) {
    console.log(
      `${verdict.padEnd(5)} ${String(status).padEnd(11)} ${probe.method} ${probe.address}`,
    );
  }
  const failures = results.filter((result) => result.verdict !== "live");
  for (const { probe, status, verdict } of failures) {
    console.error(
      verdict === "moved"
        ? `${GATE}: ${probe.source} no longer contains ${probe.literal}; update this probe.`
        : `${GATE}: ${probe.address} (${probe.source}) answered ${status}, expected ${probe.live.join(" or ")}.`,
    );
  }
  const missing = missingOpenRouterModels(await listedOpenRouterModels(fetch));
  for (const id of missing) {
    console.error(`${GATE}: OpenRouter does not list the bundled model ${id}.`);
  }
  if (failures.length > 0 || missing.length > 0) return 1;
  console.log(`${GATE}: clean (${results.length} addresses live, OpenRouter models listed).`);
  return 0;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  process.exit(await main());
}
