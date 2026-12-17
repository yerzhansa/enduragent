import { FREE_COACH_PROVIDER, type ConfigureRuntimeRpcParams } from "@enduragent/coach-contract";
import type { OnboardingLlmSelection } from "../llm-selection.js";
import type { FreeCoachEndpoints } from "./endpoints.js";

export function freeCoachKeyRequest(key: string, model?: string): ConfigureRuntimeRpcParams {
  return {
    llm: {
      provider: FREE_COACH_PROVIDER,
      ...(model === undefined ? {} : { model }),
      api_key: key,
    },
  };
}

export function freeCoachModelRequest(model: string): ConfigureRuntimeRpcParams {
  return { llm: { provider: FREE_COACH_PROVIDER, model } };
}

export function freeCoachModelUpdate(model: string): ConfigureRuntimeRpcParams {
  return { llm: { model } };
}

export function freeCoachVaultSelection(model: string): OnboardingLlmSelection {
  return {
    catalogRevision: 1,
    provider: FREE_COACH_PROVIDER,
    model,
    endpoint: { mode: "automatic" },
  };
}

export function routeFreeCoachEndpoint(
  endpoints: Pick<FreeCoachEndpoints, "openRouterBaseUrl">,
): (request: ConfigureRuntimeRpcParams) => ConfigureRuntimeRpcParams {
  return (request) => {
    const llm = request.llm;
    if (llm?.provider !== FREE_COACH_PROVIDER || llm.clear_credential === true) return request;
    return { ...request, llm: { ...llm, base_url: endpoints.openRouterBaseUrl } };
  };
}
