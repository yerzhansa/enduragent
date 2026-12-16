import {
  FREE_COACH_MAX_OUTPUT_TOKENS,
  MAX_EFFECTIVE_WINDOW_ESTIMATOR_TOKENS,
} from "@enduragent/engine";

export const LEAST_OUT_OF_CREDITS_LINE = 2;

export interface FreeCoachPrices {
  readonly promptUsdPerToken: number;
  readonly completionUsdPerToken: number;
}

export interface ThresholdInput {
  readonly creditsPerUsd: number | null;
  readonly prices: FreeCoachPrices | null;
  readonly promptTokens: number | null;
}

const known = (value: number): boolean => Number.isFinite(value) && value >= 0;

function promptSize(tokens: number | null): number {
  if (tokens === null || !known(tokens)) return MAX_EFFECTIVE_WINDOW_ESTIMATOR_TOKENS;
  return Math.min(tokens, MAX_EFFECTIVE_WINDOW_ESTIMATOR_TOKENS);
}

export function outOfCreditsThreshold(input: ThresholdInput): number {
  const { creditsPerUsd, prices } = input;
  if (creditsPerUsd === null || !known(creditsPerUsd) || prices === null) {
    return LEAST_OUT_OF_CREDITS_LINE;
  }
  if (!known(prices.promptUsdPerToken) || !known(prices.completionUsdPerToken)) {
    return LEAST_OUT_OF_CREDITS_LINE;
  }
  const usd =
    promptSize(input.promptTokens) * prices.promptUsdPerToken +
    FREE_COACH_MAX_OUTPUT_TOKENS * prices.completionUsdPerToken;
  const credits = Math.ceil(Math.round(usd * creditsPerUsd * 1e6) / 1e6);
  return Math.min(Math.max(LEAST_OUT_OF_CREDITS_LINE, credits), Number.MAX_SAFE_INTEGER);
}
