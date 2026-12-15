import { join } from "node:path";
import type { App } from "electron";
import { openModelCatalog, type ModelCatalog } from "@enduragent/core";

export function acceptanceModelCatalogEndpoint(input: {
  readonly isPackaged: boolean;
  readonly environment: Readonly<Record<string, string | undefined>>;
}): string | undefined {
  if (input.isPackaged) return undefined;
  const endpoint = input.environment.ENDURAGENT_ACCEPTANCE_MODEL_CATALOG_ENDPOINT;
  return endpoint === "" ? undefined : endpoint;
}

export function openDesktopModelCatalog(
  app: Pick<App, "getPath" | "isPackaged">,
  environment: Readonly<Record<string, string | undefined>>,
  installationRoot: string,
): ModelCatalog {
  return openModelCatalog({
    installationRoot,
    cacheDirectory: join(app.getPath("userData"), "model-catalog", "desktop-main"),
    endpoint: acceptanceModelCatalogEndpoint({ isPackaged: app.isPackaged, environment }),
  });
}
