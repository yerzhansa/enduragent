import { getAccountId } from "./jwt.js";

const CODEX_MODELS_URL = "https://chatgpt.com/backend-api/codex/models";
const CATALOG_CLIENT_VERSION = "1.0.0";
const CATALOG_TIMEOUT_MS = 10_000;
const LISTED = "list";
const MODEL_ID_PATTERN = /^[a-z0-9][a-z0-9._-]{0,63}$/i;

export interface OfferedCodexModelsParams {
  accessToken: string;
  signal?: AbortSignal;
}

interface ListedModel {
  slug: string;
  priority: number;
}

function listedModel(entry: unknown): ListedModel | null {
  if (typeof entry !== "object" || entry === null) return null;
  const { slug, visibility, priority } = entry as Record<string, unknown>;
  if (typeof slug !== "string" || !MODEL_ID_PATTERN.test(slug) || visibility !== LISTED) {
    return null;
  }
  return { slug, priority: typeof priority === "number" ? priority : Number.MAX_SAFE_INTEGER };
}

function listedModels(body: unknown): string[] {
  if (typeof body !== "object" || body === null) return [];
  const { models } = body as Record<string, unknown>;
  if (!Array.isArray(models)) return [];
  return models
    .map(listedModel)
    .filter((model): model is ListedModel => model !== null)
    .sort((a, b) => a.priority - b.priority)
    .map((model) => model.slug);
}

export async function offeredCodexModels(params: OfferedCodexModelsParams): Promise<string[]> {
  const accountId = getAccountId(params.accessToken);
  if (!accountId) return [];
  const timeout = AbortSignal.timeout(CATALOG_TIMEOUT_MS);
  const signal = params.signal ? AbortSignal.any([params.signal, timeout]) : timeout;
  try {
    const response = await fetch(`${CODEX_MODELS_URL}?client_version=${CATALOG_CLIENT_VERSION}`, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${params.accessToken}`,
        "chatgpt-account-id": accountId,
        originator: "codex",
        accept: "application/json",
      },
      signal,
    });
    if (!response.ok) return [];
    return listedModels(await response.json());
  } catch (err) {
    if (params.signal?.aborted) throw err;
    return [];
  }
}
