const KEY_READ_LIMIT_MS = 10_000;
const MAX_KEY_ANSWER_CHARS = 65_536;

export type FreeCoachKeyRead =
  | { readonly kind: "balance"; readonly usd: number }
  | { readonly kind: "refused" }
  | { readonly kind: "failed" };

export interface ReadFreeCoachKeyInput {
  readonly key: string;
  readonly baseUrl: string;
  readonly fetch?: typeof globalThis.fetch;
  readonly signal?: AbortSignal;
}

function keyUrl(baseUrl: string): URL {
  return new URL("key", baseUrl.endsWith("/") ? baseUrl : `${baseUrl}/`);
}

function remaining(body: string): number | undefined {
  try {
    const parsed = JSON.parse(body) as { data?: { limit_remaining?: unknown } } | null;
    const value = parsed?.data?.limit_remaining;
    return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : undefined;
  } catch {
    return undefined;
  }
}

export async function readFreeCoachKey(input: ReadFreeCoachKeyInput): Promise<FreeCoachKeyRead> {
  const limit = AbortSignal.timeout(KEY_READ_LIMIT_MS);
  const signal = input.signal === undefined ? limit : AbortSignal.any([limit, input.signal]);
  try {
    const response = await (input.fetch ?? globalThis.fetch)(keyUrl(input.baseUrl), {
      method: "GET",
      headers: { accept: "application/json", authorization: `Bearer ${input.key}` },
      signal,
    });
    if (response.status === 401) return { kind: "refused" };
    if (!response.ok) return { kind: "failed" };
    const body = await response.text();
    if (body.length > MAX_KEY_ANSWER_CHARS) return { kind: "failed" };
    const usd = remaining(body);
    return usd === undefined ? { kind: "failed" } : { kind: "balance", usd };
  } catch {
    return { kind: "failed" };
  }
}
