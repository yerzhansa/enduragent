import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ModelCatalogSnapshot } from "@enduragent/coach-contract/model-catalog";
import { afterEach, describe, expect, it } from "vitest";
import type { Config } from "../src/config.js";
import {
  OPENROUTER_FREE_ROUTE,
  OPENROUTER_FREE_ROUTER_ID,
  acceptModelCatalogSnapshot,
  decideOpenRouterFreeRoute,
  engineConfigFromConfig,
  isOpenRouterFreeModelId,
  modelCatalogSelectorConfiguration,
  persistResolvedModelProfiles,
  withAcceptedOpenRouterFreeRoute,
  type FreeModelOfferReason,
  type OpenRouterCreditStatus,
  type OpenRouterFreeRouteDecision,
} from "../src/index.js";
import { BUNDLED_MODEL_CATALOG } from "../src/model-catalog-seed.js";

const GEMMA_FREE = "google/gemma-4-31b-it:free";
const ZERO_RATES = {
  kind: "token-rates",
  inputUsdPerMillion: 0,
  outputUsdPerMillion: 0,
  cacheReadUsdPerMillion: 0,
  cacheWriteUsdPerMillion: 0,
};

const directories: string[] = [];

afterEach(() => {
  for (const directory of directories.splice(0))
    rmSync(directory, { recursive: true, force: true });
});

function temporaryDirectory(): string {
  const directory = mkdtempSync(join(tmpdir(), "openrouter-free-route-"));
  directories.push(directory);
  return directory;
}

function openRouterConfig(dataDir: string, llm: Partial<Config["llm"]>): Config {
  return {
    dataSource: "platform",
    llm: { provider: "openrouter", model: OPENROUTER_FREE_ROUTER_ID, apiKey: "synthetic", ...llm },
    intervals: { apiKey: "", athleteId: "0" },
    telegram: { botToken: "" },
    session: {
      historyTokenBudgetRatio: 0.3,
      idleMinutes: 0,
      dailyResetHour: 4,
      resetArchiveRetentionDays: 0,
      timezone: "UTC",
    },
    contextWindowTokens: 200_000,
    dataDir,
  };
}

function hostedCatalogListingAPricedFreeModel(): ModelCatalogSnapshot {
  const snapshot = structuredClone(BUNDLED_MODEL_CATALOG);
  snapshot.revision = 9;
  snapshot.provenance = { kind: "published", publishedAt: "1998-01-01T00:00:00.000Z" };
  const openrouter = snapshot.providers.find((provider) => provider.providerId === "openrouter");
  if (openrouter === undefined) throw new Error("OpenRouter provider is missing");
  openrouter.models.push({
    modelId: GEMMA_FREE,
    label: "Gemma 4 31B (free)",
    order: 50,
    compatibilityProfile: "openrouter-ai-sdk-v1",
    contextWindow: { kind: "known", tokens: 128_000 },
    imageInput: "supported",
    pricing: {
      kind: "token-rates",
      inputUsdPerMillion: 0.09,
      outputUsdPerMillion: 0.18,
      cacheReadUsdPerMillion: 0,
      cacheWriteUsdPerMillion: 0,
    },
  });
  return snapshot;
}

function acceptedHostedCatalog() {
  const record = acceptModelCatalogSnapshot(hostedCatalogListingAPricedFreeModel());
  if (record === undefined) throw new Error("Synthetic catalog was not accepted");
  return record;
}

describe("OpenRouter free route registry", () => {
  it("recognizes the free router and the :free variants only", () => {
    expect(isOpenRouterFreeModelId("openrouter/free")).toBe(true);
    expect(isOpenRouterFreeModelId(GEMMA_FREE)).toBe(true);
    expect(isOpenRouterFreeModelId("google/gemma-4-31b-it")).toBe(false);
    expect(isOpenRouterFreeModelId("openrouter/auto")).toBe(false);
    expect(isOpenRouterFreeModelId(":free")).toBe(false);
    expect(isOpenRouterFreeModelId("vendor/free-model")).toBe(false);
  });

  it("routes through openrouter/free with tool-capable free fallbacks at zero token rates", () => {
    expect(OPENROUTER_FREE_ROUTE.model).toBe("openrouter/free");
    expect(OPENROUTER_FREE_ROUTE.fallbackModels).toEqual([
      GEMMA_FREE,
      "nvidia/nemotron-3-ultra-550b-a55b:free",
    ]);
    expect(OPENROUTER_FREE_ROUTE.fallbackModels.every(isOpenRouterFreeModelId)).toBe(true);
    expect(OPENROUTER_FREE_ROUTE.pricing).toEqual(ZERO_RATES);
    expect(Object.isFrozen(OPENROUTER_FREE_ROUTE)).toBe(true);
    expect(Object.isFrozen(OPENROUTER_FREE_ROUTE.fallbackModels)).toBe(true);
  });
});

describe("OpenRouter free route policy", () => {
  interface PolicyCase {
    readonly creditStatus: OpenRouterCreditStatus;
    readonly acceptedWhile: OpenRouterCreditStatus | null;
    readonly failure?: "payment_required";
    readonly kind: OpenRouterFreeRouteDecision["kind"];
    readonly reason?: FreeModelOfferReason;
  }

  const cases: readonly PolicyCase[] = [
    { creditStatus: "never-paid", acceptedWhile: null, kind: "offer-free", reason: "never-paid" },
    {
      creditStatus: "never-paid",
      acceptedWhile: null,
      failure: "payment_required",
      kind: "offer-free",
      reason: "never-paid",
    },
    { creditStatus: "never-paid", acceptedWhile: "never-paid", kind: "use-free" },
    {
      creditStatus: "never-paid",
      acceptedWhile: "never-paid",
      failure: "payment_required",
      kind: "use-free",
    },
    { creditStatus: "paid", acceptedWhile: null, kind: "use-paid" },
    {
      creditStatus: "paid",
      acceptedWhile: null,
      failure: "payment_required",
      kind: "offer-free",
      reason: "payment-required",
    },
    { creditStatus: "paid", acceptedWhile: "paid", kind: "use-free" },
    { creditStatus: "paid", acceptedWhile: "unknown", kind: "use-paid" },
    { creditStatus: "paid", acceptedWhile: "never-paid", kind: "use-paid" },
    {
      creditStatus: "paid",
      acceptedWhile: "never-paid",
      failure: "payment_required",
      kind: "offer-free",
      reason: "payment-required",
    },
    { creditStatus: "unknown", acceptedWhile: "never-paid", kind: "use-free" },
    { creditStatus: "unknown", acceptedWhile: null, kind: "use-paid" },
    { creditStatus: "unknown", acceptedWhile: null, failure: "payment_required", kind: "use-paid" },
  ];

  it.each(cases)(
    "credit status $creditStatus, accepted while $acceptedWhile, failure $failure gives $kind",
    ({ creditStatus, acceptedWhile, failure, kind, reason }) => {
      const decision = decideOpenRouterFreeRoute({
        creditStatus,
        consent: acceptedWhile === null ? null : { acceptedWhile },
        ...(failure === undefined ? {} : { failure }),
      });
      expect(decision.kind).toBe(kind);
      if (decision.kind === "offer-free") expect(decision.reason).toBe(reason);
      if (decision.kind !== "use-paid") expect(decision.route).toBe(OPENROUTER_FREE_ROUTE);
    },
  );

  it("keeps a paid account that ran out on the free model until it signs in again", () => {
    const consent = { acceptedWhile: "paid" } as const;
    const steps = [
      decideOpenRouterFreeRoute({
        creditStatus: "paid",
        consent: null,
        failure: "payment_required",
      }),
      decideOpenRouterFreeRoute({ creditStatus: "paid", consent }),
      decideOpenRouterFreeRoute({ creditStatus: "paid", consent: null }),
    ];
    expect(steps.map((step) => step.kind)).toEqual(["offer-free", "use-free", "use-paid"]);
  });

  it("moves a never-paid account back to paid replies once it buys credits", () => {
    const consent = { acceptedWhile: "never-paid" } as const;
    const before = decideOpenRouterFreeRoute({ creditStatus: "never-paid", consent });
    const after = decideOpenRouterFreeRoute({ creditStatus: "paid", consent });
    expect([before.kind, after.kind]).toEqual(["use-free", "use-paid"]);
  });

  it("routes an accepted OpenRouter account through the free router and leaves others alone", () => {
    const routed = withAcceptedOpenRouterFreeRoute({
      provider: "openrouter",
      model: "deepseek/deepseek-v4.1-flash-1017",
      compactModel: "deepseek/deepseek-v4.1-flash-1017",
    });
    expect(routed).toMatchObject({
      model: OPENROUTER_FREE_ROUTER_ID,
      compactModel: OPENROUTER_FREE_ROUTER_ID,
      flushModel: OPENROUTER_FREE_ROUTER_ID,
      fallbackModels: OPENROUTER_FREE_ROUTE.fallbackModels,
    });
    const openai = { provider: "openai", model: "gpt-6.2-sol" };
    expect(withAcceptedOpenRouterFreeRoute(openai)).toBe(openai);
  });
});

describe("free route runtime resolution", () => {
  it("prices the free router at zero instead of an unknown custom profile", () => {
    const dataDir = temporaryDirectory();
    const projected = engineConfigFromConfig(openRouterConfig(dataDir, {}), {
      catalog: acceptedHostedCatalog(),
      profileStorageDirectory: join(dataDir, "profiles"),
    });

    expect(projected.models.chat).toMatchObject({
      kind: "catalog",
      provider: "openrouter",
      model: "openrouter/free",
      compatibilityProfile: "openrouter-ai-sdk-v1",
      pricing: ZERO_RATES,
    });
  });

  it("keeps a free variant at zero even when a hosted catalog prices it", () => {
    const dataDir = temporaryDirectory();
    const profileStorageDirectory = join(dataDir, "profiles");
    const config = openRouterConfig(dataDir, { model: GEMMA_FREE });
    const first = engineConfigFromConfig(config, {
      catalog: acceptedHostedCatalog(),
      profileStorageDirectory,
    });
    persistResolvedModelProfiles(profileStorageDirectory, first.models);
    const reloaded = engineConfigFromConfig(config, {
      catalog: acceptedHostedCatalog(),
      profileStorageDirectory,
    });

    for (const projected of [first, reloaded]) {
      expect(projected.models.chat).toMatchObject({ kind: "catalog", pricing: ZERO_RATES });
    }
  });

  it("sends a free primary only to free fallbacks and keeps compaction and flush on it", () => {
    const dataDir = temporaryDirectory();
    const projected = engineConfigFromConfig(
      openRouterConfig(dataDir, {
        fallbackModels: ["anthropic/claude-sonnet-5.5"],
        compactModel: "deepseek/deepseek-v4.1-flash-1017",
        flushModel: "anthropic/claude-sonnet-5.5",
      }),
      { catalog: acceptedHostedCatalog(), profileStorageDirectory: join(dataDir, "profiles") },
    );

    expect(projected.llm.fallbackModels).toEqual(OPENROUTER_FREE_ROUTE.fallbackModels);
    expect(projected.models.compact).toMatchObject({
      model: "openrouter/free",
      pricing: ZERO_RATES,
    });
    expect(projected.models.flush).toMatchObject({ model: "openrouter/free", pricing: ZERO_RATES });
  });

  it("leaves a paid OpenRouter selection and its fallbacks alone", () => {
    const dataDir = temporaryDirectory();
    const projected = engineConfigFromConfig(
      openRouterConfig(dataDir, {
        model: "deepseek/deepseek-v4.1-flash-1017",
        fallbackModels: ["anthropic/claude-sonnet-5.5"],
      }),
      { catalog: acceptedHostedCatalog(), profileStorageDirectory: join(dataDir, "profiles") },
    );

    expect(projected.llm.fallbackModels).toEqual(["anthropic/claude-sonnet-5.5"]);
    expect(projected.models.chat.pricing).toMatchObject({ inputUsdPerMillion: 0.15 });
  });

  it("keeps free models out of the visible model selector", () => {
    const selector = modelCatalogSelectorConfiguration(acceptedHostedCatalog());
    const openrouter = selector.providers.find((provider) => provider.provider === "openrouter");

    expect(openrouter?.models.map((model) => model.value)).not.toContain(GEMMA_FREE);
    expect(openrouter?.models.length).toBeGreaterThan(0);
  });
});
