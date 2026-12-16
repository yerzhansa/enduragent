import type { FreeCoachGoogleCode } from "@enduragent/core";
import { describe, expect, it, vi } from "vitest";
import { GOOGLE_AUTHORIZE_URL, signInWithGoogle } from "../src/main/free-coach/google-sign-in.js";

const CLIENT_ID = "synthetic-client.apps.example.com";

async function visitCallback(authorizeUrl: string, answer: Record<string, string>): Promise<void> {
  const url = new URL(authorizeUrl);
  const callback = new URL(url.searchParams.get("redirect_uri") ?? "");
  callback.searchParams.set("state", url.searchParams.get("state") ?? "");
  for (const [name, value] of Object.entries(answer)) callback.searchParams.set(name, value);
  await fetch(callback);
}

describe("Free Coach Google sign-in", () => {
  it("asks Google for openid email with PKCE and a 127.0.0.1 redirect, then exchanges the code", async () => {
    const opened: string[] = [];
    const exchange = vi.fn(async (google: FreeCoachGoogleCode) => google);

    const result = await signInWithGoogle({
      clientId: CLIENT_ID,
      openExternal: async (url) => {
        opened.push(url);
        await visitCallback(url, { code: "fixture-code" });
      },
      signal: new AbortController().signal,
      exchange,
    });

    expect(opened).toHaveLength(1);
    const url = new URL(opened[0] ?? "");
    expect(`${url.origin}${url.pathname}`).toBe(GOOGLE_AUTHORIZE_URL);
    expect(url.hostname).toBe("accounts.google.com");
    expect(url.searchParams.get("client_id")).toBe(CLIENT_ID);
    expect(url.searchParams.get("scope")).toBe("openid email");
    expect(url.searchParams.get("response_type")).toBe("code");
    expect(url.searchParams.get("code_challenge_method")).toBe("S256");
    expect(url.searchParams.get("code_challenge")).toMatch(/^[A-Za-z0-9_-]{43}$/u);
    expect(url.searchParams.has("access_type")).toBe(false);
    const redirectUri = url.searchParams.get("redirect_uri") ?? "";
    expect(redirectUri).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/free-coach\/callback$/u);
    expect(exchange).toHaveBeenCalledOnce();
    expect(result).toEqual({
      kind: "exchanged",
      value: {
        code: "fixture-code",
        codeVerifier: expect.stringMatching(/^[A-Za-z0-9_-]{43}$/u),
        redirectUri,
      },
    });
  });

  it("ends as canceled with no error when Desktop cancels", async () => {
    const cancel = new AbortController();
    const exchange = vi.fn();

    const result = await signInWithGoogle({
      clientId: CLIENT_ID,
      openExternal: async () => cancel.abort(),
      signal: cancel.signal,
      exchange,
    });

    expect(result).toEqual({ kind: "canceled" });
    expect(exchange).not.toHaveBeenCalled();
  });

  it("ends as not finished when Google answers access_denied", async () => {
    const exchange = vi.fn();
    const result = await signInWithGoogle({
      clientId: CLIENT_ID,
      openExternal: (url) => visitCallback(url, { error: "access_denied" }),
      signal: new AbortController().signal,
      exchange,
    });

    expect(result).toEqual({ kind: "not-finished" });
    expect(exchange).not.toHaveBeenCalled();
  });

  it("ends as not finished when the browser never comes back", async () => {
    const result = await signInWithGoogle({
      clientId: CLIENT_ID,
      openExternal: async () => undefined,
      signal: new AbortController().signal,
      timeoutMs: 50,
      exchange: vi.fn(),
    });

    expect(result).toEqual({ kind: "not-finished" });
  });

  it("ends as not finished when the browser does not open", async () => {
    const onAuthorizeUrl = vi.fn();
    const result = await signInWithGoogle({
      clientId: CLIENT_ID,
      openExternal: async () => {
        throw new Error("no browser");
      },
      onAuthorizeUrl,
      signal: new AbortController().signal,
      exchange: vi.fn(),
    });

    expect(result).toEqual({ kind: "not-finished" });
    expect(onAuthorizeUrl).toHaveBeenCalledOnce();
  });
});
