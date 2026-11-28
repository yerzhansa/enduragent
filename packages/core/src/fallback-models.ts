export function resolveFallbackModels(
  patch: { readonly fallbackModels?: readonly string[] | null },
  provider: string,
  kept: readonly string[] | undefined,
  normalize: (model: string) => string,
): readonly string[] | undefined {
  const value: unknown = patch.fallbackModels;
  if (value === undefined) return provider === "openrouter" ? kept : undefined;
  if (value === null) return undefined;
  if (provider !== "openrouter") {
    throw new TypeError("llm.fallbackModels must be absent unless the provider is openrouter.");
  }
  if (!Array.isArray(value) || !value.every((model) => typeof model === "string" && model !== "")) {
    throw new TypeError("llm.fallbackModels must be a list of non-empty model ids.");
  }
  return value.length === 0 ? undefined : value.map((model: string) => normalize(model));
}
