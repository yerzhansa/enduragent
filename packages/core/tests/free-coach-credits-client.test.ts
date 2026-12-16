import { describe, expect, it } from "vitest";
import {
  createFreeCoachCreditsClient,
  FREE_COACH_CREDITS_ORIGIN,
  type FreeCoachCreditsClient,
} from "../src/index.js";

const ORIGIN = "http://127.0.0.1:43123";
const KEY = `sk-or-v1-${"0".repeat(64)}`;
const VERIFIER = "v".repeat(43);
const REDIRECT = "http://127.0.0.1:51234/free-coach/callback";
const GOOGLE = { code: "fixture-code", codeVerifier: VERIFIER, redirectUri: REDIRECT } as const;

interface Sent {
  readonly url: string;
  readonly method: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: unknown;
  readonly redirect: RequestRedirect | undefined;
}

type Script = (sent: Sent) => Response | Promise<Response>;

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function fakeCredits(script: Script) {
  const sent: Sent[] = [];
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const request: Sent = {
      url: String(input),
      method: init?.method ?? "GET",
      headers: Object.fromEntries(new Headers(init?.headers).entries()),
      body: typeof init?.body === "string" ? (JSON.parse(init.body) as unknown) : undefined,
      redirect: init?.redirect,
    };
    sent.push(request);
    return script(request);
  };
  return { sent, client: createFreeCoachCreditsClient({ origin: ORIGIN, fetch }) };
}

const ERRORS = [
  [400, "invalid_request"],
  [401, "google_auth_failed"],
  [401, "unauthorized"],
  [429, "rate_limited"],
  [503, "grants_paused"],
  [503, "unavailable"],
] as const;

type Call = (client: FreeCoachCreditsClient) => Promise<unknown>;

const CALLS: readonly (readonly [string, Call])[] = [
  ["catalog", (client) => client.readCatalog()],
  ["grant", (client) => client.grant(GOOGLE)],
  ["erase with the key", (client) => client.erase({ key: KEY })],
  ["erase with a Google code", (client) => client.erase(GOOGLE)],
];

describe("the Credits client reads every answer of the three routes", () => {
  it("reads the catalog, open or paused", async () => {
    for (const freeGrants of ["open", "paused"] as const) {
      const answer = { model: "vendor/model-a", creditsPerUsd: 7, starterCredits: 3, freeGrants };
      const { client, sent } = fakeCredits(() => json(200, answer));
      await expect(client.readCatalog()).resolves.toEqual({ ok: true, answer });
      expect(sent).toEqual([
        {
          url: `${ORIGIN}/desktop/catalog`,
          method: "GET",
          headers: { accept: "application/json" },
          body: undefined,
          redirect: "error",
        },
      ]);
    }
  });

  it("reads a new or a moved key with its balance", async () => {
    for (const status of ["granted", "rotated"] as const) {
      const answer = {
        status,
        key: KEY,
        model: "vendor/model-a",
        creditsPerUsd: 7,
        remainingCredits: 4,
      };
      const { client } = fakeCredits(() => json(200, answer));
      await expect(client.grant(GOOGLE)).resolves.toEqual({ ok: true, answer });
    }
  });

  it("reads an answer with no credits and never keeps a key from it", async () => {
    const { client } = fakeCredits(() =>
      json(200, { status: "noCredits", model: "vendor/model-a", remainingCredits: 0, key: KEY }),
    );
    await expect(client.grant(GOOGLE)).resolves.toEqual({
      ok: true,
      answer: { status: "noCredits", model: "vendor/model-a", remainingCredits: 0 },
    });
  });

  it("reads an erase, with the key or with a Google code", async () => {
    for (const input of [{ key: KEY }, GOOGLE]) {
      const { client } = fakeCredits(() => json(200, { status: "erased" }));
      await expect(client.erase(input)).resolves.toEqual({
        ok: true,
        answer: { status: "erased" },
      });
    }
  });

  it("reads every error answer of the contract on every route", async () => {
    for (const [status, code] of ERRORS) {
      for (const [label, call] of CALLS) {
        const { client } = fakeCredits(() => json(status, { error: code }));
        await expect(call(client), `${label}: ${status}`).resolves.toEqual({
          ok: false,
          failure: { kind: "error", code },
        });
      }
    }
  });

  it("treats an error code with the wrong status, or an unknown answer, as malformed", async () => {
    for (const response of [
      () => json(400, { error: "google_auth_failed" }),
      () => json(418, { error: "teapot" }),
      () => json(200, { status: "granted", model: "vendor/model-a" }),
      () =>
        json(200, {
          status: "granted",
          key: "",
          model: "m",
          creditsPerUsd: 7,
          remainingCredits: 1,
        }),
      () =>
        json(200, {
          status: "rotated",
          key: KEY,
          model: "m",
          creditsPerUsd: 0,
          remainingCredits: 1,
        }),
      () =>
        json(200, {
          status: "granted",
          key: KEY,
          model: "m",
          creditsPerUsd: 7,
          remainingCredits: 1.5,
        }),
      () => new Response("not json", { status: 200 }),
    ]) {
      const { client } = fakeCredits(response);
      await expect(client.grant(GOOGLE)).resolves.toEqual({
        ok: false,
        failure: { kind: "malformed" },
      });
    }
    const { client } = fakeCredits(() =>
      json(200, { model: "m", creditsPerUsd: 7, freeGrants: "open" }),
    );
    await expect(client.readCatalog()).resolves.toEqual({
      ok: false,
      failure: { kind: "malformed" },
    });
  });

  it("treats no answer, a server page with no code or a redirect as unreachable", async () => {
    for (const script of [
      () => Promise.reject(new TypeError("fetch failed")),
      () => new Response("<html>bad gateway</html>", { status: 502 }),
      () => json(500, { error: "internal" }),
    ]) {
      for (const [label, call] of CALLS) {
        const { client } = fakeCredits(script);
        await expect(call(client), label).resolves.toEqual({
          ok: false,
          failure: { kind: "unreachable" },
        });
      }
    }
  });

  it("reports a call the athlete canceled as canceled", async () => {
    const controller = new AbortController();
    const { client } = fakeCredits(() => {
      controller.abort();
      return Promise.reject(new DOMException("aborted", "AbortError"));
    });
    await expect(client.grant(GOOGLE, controller.signal)).resolves.toEqual({
      ok: false,
      failure: { kind: "canceled" },
    });
  });
});

describe("what the Credits client sends", () => {
  it("sends the grant exactly the code, the verifier and the redirect URI", async () => {
    const { client, sent } = fakeCredits(() => json(503, { error: "unavailable" }));
    await client.grant(GOOGLE);
    expect(sent).toEqual([
      {
        url: `${ORIGIN}/desktop/google-grant`,
        method: "POST",
        headers: { accept: "application/json", "content-type": "application/json" },
        body: { code: "fixture-code", codeVerifier: VERIFIER, redirectUri: REDIRECT },
        redirect: "error",
      },
    ]);
  });

  it("sends the erase only the key, or only the Google code", async () => {
    const { client, sent } = fakeCredits(() => json(200, { status: "erased" }));
    await client.erase({ key: KEY });
    await client.erase(GOOGLE);
    expect(sent.map(({ url, method, body }) => ({ url, method, body }))).toEqual([
      { url: `${ORIGIN}/desktop/erase`, method: "POST", body: { key: KEY } },
      {
        url: `${ORIGIN}/desktop/erase`,
        method: "POST",
        body: { code: "fixture-code", codeVerifier: VERIFIER, redirectUri: REDIRECT },
      },
    ]);
  });

  it("drops anything else the caller passes", async () => {
    const { client, sent } = fakeCredits(() => json(200, { status: "erased" }));
    const extra = {
      ...GOOGLE,
      installId: "a".repeat(64),
      event: "app_opened",
      text: "Ride today?",
    };
    await client.grant(extra);
    await client.erase({ key: KEY, text: "Ride today?" } as { key: string });
    for (const request of sent) {
      expect(Object.keys(request.headers).sort()).toEqual(["accept", "content-type"]);
      expect(JSON.stringify(request)).not.toMatch(/installId|install_id|app_opened|Ride today/u);
      expect(new URL(request.url).search).toBe("");
    }
  });

  it.each([
    "https://127.0.0.1:51234/free-coach/callback",
    "http://localhost:51234/free-coach/callback",
    "http://127.0.0.2:51234/free-coach/callback",
    "http://127.0.0.1/free-coach/callback",
    "http://127.0.0.1:0/free-coach/callback",
    "http://127.0.0.1:65536/free-coach/callback",
    "http://127.0.0.1:51234",
    "http://127.0.0.1:51234/",
    "http://127.0.0.1:51234/free-coach/callback?state=1",
    "http://127.0.0.1:51234/free-coach/callback#x",
    "http://user@127.0.0.1:51234/free-coach/callback",
    "urn:ietf:wg:oauth:2.0:oob",
  ])("refuses the redirect URI %s before any request", async (redirectUri) => {
    const { client, sent } = fakeCredits(() => json(200, { status: "erased" }));
    await expect(client.grant({ ...GOOGLE, redirectUri })).resolves.toEqual({
      ok: false,
      failure: { kind: "invalid-input" },
    });
    await expect(client.erase({ ...GOOGLE, redirectUri })).resolves.toEqual({
      ok: false,
      failure: { kind: "invalid-input" },
    });
    expect(sent).toEqual([]);
  });

  it("refuses an empty code, verifier or key before any request", async () => {
    const { client, sent } = fakeCredits(() => json(200, { status: "erased" }));
    for (const call of [
      () => client.grant({ ...GOOGLE, code: "" }),
      () => client.grant({ ...GOOGLE, codeVerifier: "" }),
      () => client.erase({ key: "" }),
      () => client.erase({ key: "sk-or-v1-with space" }),
    ]) {
      await expect(call()).resolves.toEqual({ ok: false, failure: { kind: "invalid-input" } });
    }
    expect(sent).toEqual([]);
  });

  it("has only the three routes", () => {
    const { client } = fakeCredits(() => json(200, {}));
    expect(Object.keys(client).sort()).toEqual(["erase", "grant", "readCatalog"]);
  });
});

describe("where the Credits client sends", () => {
  it("defaults to the Credits service", async () => {
    expect(FREE_COACH_CREDITS_ORIGIN).toBe("https://credits.enduragent.icu");
    const urls: string[] = [];
    const client = createFreeCoachCreditsClient({
      fetch: async (input) => {
        urls.push(String(input));
        return json(503, { error: "unavailable" });
      },
    });
    await client.readCatalog();
    expect(urls).toEqual(["https://credits.enduragent.icu/desktop/catalog"]);
  });

  it("accepts only the Credits service or a loopback fake", () => {
    for (const origin of [FREE_COACH_CREDITS_ORIGIN, ORIGIN]) {
      expect(() => createFreeCoachCreditsClient({ origin })).not.toThrow();
    }
    for (const origin of [
      "https://example.com",
      "http://credits.enduragent.icu",
      "https://credits.enduragent.icu/",
      "http://127.0.0.1:43123/desktop",
      "http://localhost:43123",
    ]) {
      expect(() => createFreeCoachCreditsClient({ origin }), origin).toThrow(TypeError);
    }
  });
});
