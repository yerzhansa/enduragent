import { OPENROUTER_FREE_ROUTER_ID, isOpenRouterFreeModelId } from "@enduragent/coach-contract";
import type { CatalogPricing } from "@enduragent/coach-contract/model-catalog";
import type { FailureReason } from "./agent/token-utils.js";
import type { OpenRouterCreditStatus } from "./auth/openrouter-oauth.js";

export { OPENROUTER_FREE_ROUTER_ID, isOpenRouterFreeModelId };

export interface OpenRouterFreeRoute {
  readonly model: string;
  readonly fallbackModels: readonly string[];
  readonly pricing: Extract<CatalogPricing, { kind: "token-rates" }>;
}

export const OPENROUTER_FREE_ROUTE: OpenRouterFreeRoute = Object.freeze({
  model: OPENROUTER_FREE_ROUTER_ID,
  fallbackModels: Object.freeze([
    "google/gemma-4-31b-it:free",
    "nvidia/nemotron-3-ultra-550b-a55b:free",
  ]),
  pricing: Object.freeze({
    kind: "token-rates",
    inputUsdPerMillion: 0,
    outputUsdPerMillion: 0,
    cacheReadUsdPerMillion: 0,
    cacheWriteUsdPerMillion: 0,
  }),
});

export function isOpenRouterFreeRoute(provider: string, model: string): boolean {
  return provider === "openrouter" && isOpenRouterFreeModelId(model);
}

interface RoutedLlm {
  readonly provider: string;
  readonly model: string;
  readonly compactModel?: string;
  readonly flushModel?: string;
  readonly fallbackModels?: readonly string[];
}

export function withOpenRouterFreeRoute<Llm extends RoutedLlm>(llm: Llm): Llm {
  if (!isOpenRouterFreeRoute(llm.provider, llm.model)) return llm;
  return {
    ...llm,
    compactModel: llm.model,
    flushModel: llm.model,
    fallbackModels: OPENROUTER_FREE_ROUTE.fallbackModels.filter((model) => model !== llm.model),
  };
}

export type FreeModelOfferReason = "never-paid" | "payment-required";

export interface OpenRouterFreeConsent {
  readonly acceptedWhile: OpenRouterCreditStatus;
}

export type OpenRouterFreeRouteDecision =
  | { readonly kind: "use-paid" }
  | {
      readonly kind: "offer-free";
      readonly reason: FreeModelOfferReason;
      readonly route: OpenRouterFreeRoute;
    }
  | { readonly kind: "use-free"; readonly route: OpenRouterFreeRoute };

const USE_PAID: OpenRouterFreeRouteDecision = Object.freeze({ kind: "use-paid" });

function creditsArrivedSince(
  consent: OpenRouterFreeConsent,
  creditStatus: OpenRouterCreditStatus,
): boolean {
  return consent.acceptedWhile === "never-paid" && creditStatus === "paid";
}

export function decideOpenRouterFreeRoute(input: {
  readonly creditStatus: OpenRouterCreditStatus;
  readonly consent: OpenRouterFreeConsent | null;
  readonly failure?: FailureReason;
}): OpenRouterFreeRouteDecision {
  const { creditStatus, consent } = input;
  if (consent !== null && !creditsArrivedSince(consent, creditStatus)) {
    return { kind: "use-free", route: OPENROUTER_FREE_ROUTE };
  }
  if (creditStatus === "never-paid") {
    return { kind: "offer-free", reason: "never-paid", route: OPENROUTER_FREE_ROUTE };
  }
  if (creditStatus === "paid" && input.failure === "payment_required") {
    return { kind: "offer-free", reason: "payment-required", route: OPENROUTER_FREE_ROUTE };
  }
  return USE_PAID;
}

export function withAcceptedOpenRouterFreeRoute<Llm extends RoutedLlm>(llm: Llm): Llm {
  if (llm.provider !== "openrouter") return llm;
  return withOpenRouterFreeRoute({ ...llm, model: OPENROUTER_FREE_ROUTE.model });
}
