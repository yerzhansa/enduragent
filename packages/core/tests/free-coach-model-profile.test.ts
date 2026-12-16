import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { acceptModelCatalogSnapshot } from "../src/model-catalog.js";
import { BUNDLED_MODEL_CATALOG } from "../src/model-catalog-seed.js";
import {
  CONSERVATIVE_MODEL_CONTEXT_WINDOW_TOKENS,
  resolveModelRuntimeGeneration,
} from "../src/model-runtime-generation.js";
import { OPENROUTER_FREE_ROUTE } from "../src/openrouter-free-route.js";

const directories: string[] = [];

afterEach(() => {
  for (const directory of directories.splice(0))
    rmSync(directory, { recursive: true, force: true });
});

function freeCoachProfile(model: string) {
  const directory = mkdtempSync(join(tmpdir(), "free-coach-model-profile-"));
  directories.push(directory);
  const snapshot = structuredClone(BUNDLED_MODEL_CATALOG);
  snapshot.provenance = { kind: "published", publishedAt: "1998-01-01T00:00:00.000Z" };
  const catalog = acceptModelCatalogSnapshot(snapshot);
  if (catalog === undefined) throw new Error("the bundled catalog was not accepted");
  return resolveModelRuntimeGeneration({
    catalog,
    provider: "enduragent-free",
    chatModel: model,
    compactModel: model,
    flushModel: model,
    profileStorageDirectory: directory,
  }).chat;
}

describe("the Free Coach model profile", () => {
  it("takes the context window, image input and prices of the same model under OpenRouter", () => {
    const openRouter = BUNDLED_MODEL_CATALOG.providers.find(
      ({ providerId }) => providerId === "openrouter",
    );
    const listed = openRouter?.models[0];
    if (listed === undefined) throw new Error("the bundled catalog lists no OpenRouter model");
    const profile = freeCoachProfile(listed.modelId);
    expect(profile).toMatchObject({
      kind: "catalog",
      provider: "enduragent-free",
      model: listed.modelId,
      imageInput: listed.imageInput,
      pricing: listed.pricing,
    });
    expect(profile.contextWindowTokens).toBe(
      listed.contextWindow.kind === "known"
        ? listed.contextWindow.tokens
        : CONSERVATIVE_MODEL_CONTEXT_WINDOW_TOKENS,
    );
  });

  it("uses the conservative window for a model the catalog does not list", () => {
    expect(freeCoachProfile("vendor/unlisted-model")).toMatchObject({
      kind: "custom",
      provider: "enduragent-free",
      contextWindowTokens: CONSERVATIVE_MODEL_CONTEXT_WINDOW_TOKENS,
      pricing: { kind: "unknown" },
    });
  });

  it("never takes the free-route profile", () => {
    const profile = freeCoachProfile(OPENROUTER_FREE_ROUTE.model);
    expect(profile.provider).toBe("enduragent-free");
    expect(profile.pricing).not.toEqual(OPENROUTER_FREE_ROUTE.pricing);
  });
});
