const OPENROUTER_BREAKPOINT_FAMILIES = ["qwen/", "anthropic/"] as const;

export function sendsCacheBreakpoints(provider: string, model: string): boolean {
  return (
    provider === "anthropic" ||
    (provider === "openrouter" &&
      OPENROUTER_BREAKPOINT_FAMILIES.some((family) => model.startsWith(family)))
  );
}
