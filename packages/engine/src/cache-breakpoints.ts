import { servedByOpenRouter } from "./provider-cost.js";

const OPENROUTER_BREAKPOINT_FAMILIES = ["qwen/", "anthropic/"] as const;

export function sendsCacheBreakpoints(provider: string, model: string): boolean {
  return (
    provider === "anthropic" ||
    (servedByOpenRouter(provider) &&
      OPENROUTER_BREAKPOINT_FAMILIES.some((family) => model.startsWith(family)))
  );
}
