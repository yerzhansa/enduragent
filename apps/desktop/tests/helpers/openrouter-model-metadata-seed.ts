import { writeFile } from "node:fs/promises";
import { join } from "node:path";

export interface SeededOpenRouterModel {
  readonly modelId: string;
  /** USD per token, as OpenRouter's model data writes it. */
  readonly pricing?: { readonly prompt: string; readonly completion: string };
}

/**
 * The coach reads an OpenRouter model's input types from openrouter.ai unless its cache is fresh.
 * A fresh text-only entry keeps that lookup on disk.
 */
export async function seedOpenRouterModelMetadata(
  configDir: string,
  models: readonly (string | SeededOpenRouterModel)[],
): Promise<void> {
  const fetchedAtMs = Date.now();
  const entries = models.map((model) => {
    const { modelId, pricing } = typeof model === "string" ? { modelId: model } : model;
    return [
      modelId,
      {
        modelId,
        inputModalities: ["text"],
        fetchedAtMs,
        ...(pricing === undefined ? {} : { pricing }),
      },
    ] as const;
  });
  await writeFile(
    join(configDir, "openrouter-model-capabilities.json"),
    `${JSON.stringify({ version: 1, models: Object.fromEntries(entries) })}\n`,
    { mode: 0o600 },
  );
}
