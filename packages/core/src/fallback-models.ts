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
  const list: readonly unknown[] = Array.isArray(value) ? value : [undefined];
  const ids = list.filter((model): model is string => typeof model === "string" && model !== "");
  if (!Array.isArray(value) || ids.length !== list.length) {
    throw new TypeError("llm.fallbackModels must be a list of non-empty model ids.");
  }
  return ids.length === 0 ? undefined : ids.map((model) => normalize(model));
}
