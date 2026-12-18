import { bundledAcceptedCatalog } from "@enduragent/core";
import { createPersistentOpenRouterModelMetadataCache } from "../openrouter-model-metadata-cache.js";
import type { FreeCoachPrices } from "./threshold.js";

function fromStrings(prompt: string, completion: string): FreeCoachPrices | null {
  const promptUsdPerToken = Number(prompt);
  const completionUsdPerToken = Number(completion);
  return Number.isFinite(promptUsdPerToken) && Number.isFinite(completionUsdPerToken)
    ? { promptUsdPerToken, completionUsdPerToken }
    : null;
}

function catalogPrices(model: string): FreeCoachPrices | null {
  const openRouter = bundledAcceptedCatalog().snapshot.providers.find(
    ({ providerId }) => providerId === "openrouter",
  );
  const pricing = openRouter?.models.find(({ modelId }) => modelId === model)?.pricing;
  if (pricing?.kind !== "token-rates") return null;
  return {
    promptUsdPerToken: pricing.inputUsdPerMillion / 1_000_000,
    completionUsdPerToken: pricing.outputUsdPerMillion / 1_000_000,
  };
}

export async function freeCoachPrices(
  configDir: string,
  model: string | null,
): Promise<FreeCoachPrices | null> {
  if (model === null) return null;
  const snapshot = await createPersistentOpenRouterModelMetadataCache(configDir).read(model);
  const known = snapshot?.pricing;
  return (
    (known === undefined ? null : fromStrings(known.prompt, known.completion)) ??
    catalogPrices(model)
  );
}
