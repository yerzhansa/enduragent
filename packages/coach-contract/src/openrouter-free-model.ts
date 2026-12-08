export const OPENROUTER_FREE_ROUTER_ID = "openrouter/free";

const FREE_VARIANT_SUFFIX = ":free";

export function isOpenRouterFreeModelId(model: string): boolean {
  return (
    model === OPENROUTER_FREE_ROUTER_ID ||
    (model.length > FREE_VARIANT_SUFFIX.length && model.endsWith(FREE_VARIANT_SUFFIX))
  );
}
