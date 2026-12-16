export function servedByOpenRouter(provider: string): boolean {
  return provider === "openrouter" || provider === "enduragent-free";
}

export function reportsProviderCost(provider: string): boolean {
  return servedByOpenRouter(provider);
}
