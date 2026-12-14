import { describe, expect, it } from "vitest";
import { acceptanceModelCatalogEndpoint } from "../src/main/desktop-model-catalog.js";

const endpoint = "http://127.0.0.1:9/models/v1/catalog.json";

describe("acceptance model catalog endpoint", () => {
  it("lets an unpackaged test run point the catalog at a local address", () => {
    expect(
      acceptanceModelCatalogEndpoint({
        isPackaged: false,
        environment: { ENDURAGENT_ACCEPTANCE_MODEL_CATALOG_ENDPOINT: endpoint },
      }),
    ).toBe(endpoint);
  });

  it("keeps the published catalog in a packaged app and when no endpoint is set", () => {
    expect(
      acceptanceModelCatalogEndpoint({
        isPackaged: true,
        environment: { ENDURAGENT_ACCEPTANCE_MODEL_CATALOG_ENDPOINT: endpoint },
      }),
    ).toBeUndefined();
    expect(acceptanceModelCatalogEndpoint({ isPackaged: false, environment: {} })).toBeUndefined();
  });
});
