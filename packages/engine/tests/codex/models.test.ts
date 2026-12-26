import { afterEach, describe, expect, it, vi } from "vitest";
import { offeredCodexModels } from "../../src/agent/codex/models.js";

function tokenFor(accountId: string | undefined): string {
  const payload = accountId
    ? { "https://api.openai.com/auth": { chatgpt_account_id: accountId } }
    : {};
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${encode({ alg: "none" })}.${encode(payload)}.signature`;
}

function catalogResponse(models: unknown, status = 200): Response {
  return new Response(JSON.stringify({ models }), {
    status,
    headers: { "content-type": "application/json" },
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("offeredCodexModels", () => {
  it("returns the models the account lists, best first, and skips hidden ones", async () => {
    const fetchMock = vi.fn(async () =>
      catalogResponse([
        { slug: "gpt-reserve", visibility: "hide", priority: 1 },
        { slug: "gpt-5.6-luna", visibility: "list", priority: 4 },
        { slug: "gpt-6-luna", visibility: "list", priority: 2 },
        { slug: "codex-auto-review", visibility: "hide", priority: 5 },
      ]),
    );
    vi.stubGlobal("fetch", fetchMock);

    const offered = await offeredCodexModels({ accessToken: tokenFor("acct-1") });

    expect(offered).toEqual(["gpt-6-luna", "gpt-5.6-luna"]);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toMatch(/^https:\/\/chatgpt\.com\/backend-api\/codex\/models\?client_version=/);
    expect(init.method).toBe("GET");
    const headers = new Headers(init.headers);
    expect(headers.get("chatgpt-account-id")).toBe("acct-1");
    expect(headers.get("authorization")).toMatch(/^Bearer /);
  });

  it("drops entries whose id is not a plain model id", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        catalogResponse([
          { slug: "gpt 6\nluna", visibility: "list", priority: 1 },
          { slug: 42, visibility: "list", priority: 2 },
          { visibility: "list", priority: 3 },
          { slug: "gpt-6-luna", visibility: "list" },
        ]),
      ),
    );

    expect(await offeredCodexModels({ accessToken: tokenFor("acct-1") })).toEqual(["gpt-6-luna"]);
  });

  it.each([
    ["a refused request", () => catalogResponse([], 403)],
    ["a body that is not a model list", () => new Response("<html>", { status: 200 })],
    ["a list in an unknown shape", () => catalogResponse({ slug: "gpt-6-luna" })],
  ])("returns nothing for %s", async (_name, respond) => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => respond()),
    );
    expect(await offeredCodexModels({ accessToken: tokenFor("acct-1") })).toEqual([]);
  });

  it("returns nothing when the request fails", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new TypeError("fetch failed");
      }),
    );
    expect(await offeredCodexModels({ accessToken: tokenFor("acct-1") })).toEqual([]);
  });

  it("does not call ChatGPT when the sign-in has no account id", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    expect(await offeredCodexModels({ accessToken: tokenFor(undefined) })).toEqual([]);
    expect(await offeredCodexModels({ accessToken: "not-a-jwt" })).toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rethrows when the turn is cancelled", async () => {
    const controller = new AbortController();
    controller.abort();
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new DOMException("aborted", "AbortError");
      }),
    );
    await expect(
      offeredCodexModels({ accessToken: tokenFor("acct-1"), signal: controller.signal }),
    ).rejects.toThrow();
  });
});
