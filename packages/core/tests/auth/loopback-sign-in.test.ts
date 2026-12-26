import { describe, expect, it } from "vitest";
import {
  LOOPBACK_INACTIVE_PAGE,
  LOOPBACK_LISTEN_HOST,
  runLoopbackSignIn,
  type LoopbackSignInFlow,
} from "../../src/auth/loopback-sign-in.js";

interface Exchanged {
  readonly code: string;
  readonly verifier: string;
  readonly redirectUri: string | undefined;
}

function flow(
  opened: (authorizeUrl: string) => Promise<void>,
  redirectHost: string = LOOPBACK_LISTEN_HOST,
) {
  const redirects: string[] = [];
  const subject: LoopbackSignInFlow<"denied", Exchanged> = {
    hooks: { openExternal: opened },
    authorizationTimeoutMs: 1_000,
    redirectHost,
    callbackPath: "/fixture/callback",
    readCallback: (url, state) => {
      if (url.searchParams.get("state") !== state) return null;
      const code = url.searchParams.get("code");
      return code === null ? { refused: "denied" } : { code };
    },
    pages: { received: "received", inactive: LOOPBACK_INACTIVE_PAGE, refused: { denied: "no" } },
    authorizeUrl: ({ redirectUri, state, challenge }) => {
      redirects.push(redirectUri);
      const url = new URL("https://auth.example.com/authorize");
      url.searchParams.set("redirect_uri", redirectUri);
      url.searchParams.set("state", state);
      url.searchParams.set("code_challenge", challenge);
      return url.toString();
    },
    exchange: async (code, verifier, redirectUri) => ({ code, verifier, redirectUri }),
    fail: (reason) => new Error(reason),
  };
  return { subject, redirects };
}

async function followRedirect(authorizeUrl: string, address?: string): Promise<void> {
  const url = new URL(authorizeUrl);
  const callback = new URL(url.searchParams.get("redirect_uri") ?? "");
  if (address !== undefined) callback.hostname = address;
  callback.searchParams.set("code", "fixture-code");
  callback.searchParams.set("state", url.searchParams.get("state") ?? "");
  await fetch(callback);
}

describe("loopback sign-in", () => {
  it("passes exchange the same redirect URI that the authorize URL got", async () => {
    const { subject, redirects } = flow(followRedirect);

    const exchanged = await runLoopbackSignIn(subject);

    expect(exchanged.code).toBe("fixture-code");
    expect(exchanged.verifier).toMatch(/^[A-Za-z0-9_-]{43}$/u);
    expect(redirects).toHaveLength(1);
    expect(exchanged.redirectUri).toBe(redirects[0]);
    expect(exchanged.redirectUri).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/fixture\/callback$/u);
  });

  it.each(["[::1]", "127.0.0.1"])(
    "answers a localhost redirect that the browser resolves to %s",
    async (address) => {
      const { subject, redirects } = flow((url) => followRedirect(url, address), "localhost");

      const exchanged = await runLoopbackSignIn(subject);

      expect(exchanged.code).toBe("fixture-code");
      expect(redirects[0]).toMatch(/^http:\/\/localhost:\d+\/fixture\/callback$/u);
    },
  );

  it("keeps a 127.0.0.1 redirect off the IPv6 loopback address", async () => {
    const { subject } = flow((url) => followRedirect(url, "[::1]"));

    await expect(runLoopbackSignIn(subject)).rejects.toThrow("timed-out");
  });
});
