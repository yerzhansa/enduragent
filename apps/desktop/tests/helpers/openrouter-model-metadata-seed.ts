import { writeFile } from "node:fs/promises";
import { join } from "node:path";

/**
 * The coach reads an OpenRouter model's input types from openrouter.ai unless its cache is fresh.
 * A fresh text-only entry keeps that lookup on disk.
 */
export async function seedOpenRouterModelMetadata(
  configDir: string,
  modelIds: readonly string[],
): Promise<void> {
  const fetchedAtMs = Date.now();
  const models = Object.fromEntries(
    modelIds.map((modelId) => [modelId, { modelId, inputModalities: ["text"], fetchedAtMs }]),
  );
  await writeFile(
    join(configDir, "openrouter-model-capabilities.json"),
    `${JSON.stringify({ version: 1, models })}\n`,
    { mode: 0o600 },
  );
}
