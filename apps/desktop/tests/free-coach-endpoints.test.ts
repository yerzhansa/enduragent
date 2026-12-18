import { readdir, readFile } from "node:fs/promises";
import { join, relative } from "node:path";
import { FREE_COACH_CREDITS_ORIGIN, GOOGLE_DESKTOP_CLIENT_ID } from "@enduragent/core";
import { describe, expect, it } from "vitest";
import { freeCoachOffered, resolveFreeCoachEndpoints } from "../src/main/free-coach/endpoints.js";
import {
  freeCoachKeyRequest,
  freeCoachModelRequest,
  routeFreeCoachEndpoint,
} from "../src/main/free-coach/runtime-request.js";
import { runtimeConfigurationForCredential } from "../src/main/onboarding-ipc.js";

const REPOSITORY = join(import.meta.dirname, "../../..");
const KEY = `sk-or-v1-${"0".repeat(64)}`;
const ACCEPTANCE = {
  ENDURAGENT_ACCEPTANCE_CREDITS_ENDPOINT: "http://127.0.0.1:41001",
  ENDURAGENT_ACCEPTANCE_GOOGLE_CLIENT_ID: "synthetic-client.apps.example.com",
  ENDURAGENT_ACCEPTANCE_GOOGLE_AUTHORIZE_LOG: "/synthetic/authorize.log",
  ENDURAGENT_ACCEPTANCE_FREE_COACH_OPENROUTER: "http://127.0.0.1:41002/api/v1",
};
const PRODUCTION = {
  googleClientId: null,
  creditsOrigin: FREE_COACH_CREDITS_ORIGIN,
  catalogCreditsOrigin: null,
  openRouterBaseUrl: null,
  authorizeLog: null,
};

function resolve(isPackaged: boolean, hidden: boolean, clientId: string | null = null) {
  return resolveFreeCoachEndpoints({
    app: { isPackaged },
    hidden,
    environment: ACCEPTANCE,
    clientId,
  });
}

async function sourceFiles(directory: string): Promise<string[]> {
  const found: string[] = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) found.push(...(await sourceFiles(path)));
    else if (/\.[cm]?[jt]sx?$/u.test(entry.name)) found.push(path);
  }
  return found;
}

describe("Free Coach endpoints", () => {
  it("honors the acceptance settings only in an unpackaged hidden app", () => {
    expect(resolve(false, true)).toEqual({
      googleClientId: "synthetic-client.apps.example.com",
      creditsOrigin: "http://127.0.0.1:41001",
      catalogCreditsOrigin: "http://127.0.0.1:41001",
      openRouterBaseUrl: "http://127.0.0.1:41002/api/v1",
      authorizeLog: "/synthetic/authorize.log",
    });
    expect(resolve(true, true)).toEqual(PRODUCTION);
    expect(resolve(false, false)).toEqual(PRODUCTION);
    expect(resolve(true, false)).toEqual(PRODUCTION);
  });

  it("ignores acceptance values that are not loopback or not absolute", () => {
    const endpoints = resolveFreeCoachEndpoints({
      app: { isPackaged: false },
      hidden: true,
      clientId: null,
      environment: {
        ENDURAGENT_ACCEPTANCE_CREDITS_ENDPOINT: "https://credits.example.com",
        ENDURAGENT_ACCEPTANCE_GOOGLE_AUTHORIZE_LOG: "relative/authorize.log",
        ENDURAGENT_ACCEPTANCE_FREE_COACH_OPENROUTER: "https://openrouter.example.com/api/v1",
      },
    });

    expect(endpoints).toEqual(PRODUCTION);
  });

  it("offers Free Coach only with a client ID, and acceptance runs use the synthetic one", () => {
    expect(freeCoachOffered(resolve(true, true))).toBe(false);
    expect(freeCoachOffered(resolve(false, false))).toBe(false);
    expect(freeCoachOffered(resolve(false, true))).toBe(true);
    expect(freeCoachOffered(resolve(true, false, "public-desktop.apps.example.com"))).toBe(true);
    expect(resolve(false, true, "public-desktop.apps.example.com").googleClientId).toBe(
      "synthetic-client.apps.example.com",
    );
  });

  it("gives a packaged app the built Google client ID, even with the test settings present", () => {
    for (const hidden of [false, true]) {
      for (const environment of [{}, ACCEPTANCE]) {
        const endpoints = resolveFreeCoachEndpoints({
          app: { isPackaged: true },
          hidden,
          environment,
        });

        expect(endpoints.googleClientId).toBe(GOOGLE_DESKTOP_CLIENT_ID);
        expect(endpoints.creditsOrigin).toBe(FREE_COACH_CREDITS_ORIGIN);
        expect(freeCoachOffered(endpoints)).toBe(GOOGLE_DESKTOP_CLIENT_ID !== null);
      }
    }
  });

  it("keeps a hidden test launch on the synthetic client ID only, never the built one", () => {
    const endpoints = resolveFreeCoachEndpoints({
      app: { isPackaged: false },
      hidden: true,
      clientId: "public-desktop.apps.example.com",
      environment: {},
    });

    expect(endpoints.googleClientId).toBeNull();
    expect(freeCoachOffered(endpoints)).toBe(false);
    expect(
      resolveFreeCoachEndpoints({
        app: { isPackaged: false },
        hidden: false,
        clientId: "public-desktop.apps.example.com",
        environment: {},
      }).googleClientId,
    ).toBe("public-desktop.apps.example.com");
  });

  it("sends the fake OpenRouter as the base URL of every Free Coach request in acceptance mode", () => {
    const acceptance = routeFreeCoachEndpoint(resolve(false, true));
    const production = routeFreeCoachEndpoint(resolve(true, true));
    const requests = [
      freeCoachKeyRequest(KEY, "synthetic/free-model"),
      freeCoachKeyRequest(KEY),
      freeCoachModelRequest("synthetic/free-model"),
      runtimeConfigurationForCredential("enduragent-free", KEY),
    ];

    for (const request of requests) {
      expect(acceptance(request).llm?.base_url).toBe("http://127.0.0.1:41002/api/v1");
      expect(production(request).llm?.base_url).toBeNull();
      expect(production(request).llm?.provider).toBe("enduragent-free");
    }
    expect(freeCoachModelRequest("synthetic/free-model").llm).not.toHaveProperty("api_key");
    expect(freeCoachKeyRequest(KEY, "synthetic/free-model").llm).toMatchObject({
      api_key: KEY,
      model: "synthetic/free-model",
    });
  });

  it("leaves a credential clear and every other lane's request unchanged", () => {
    const route = routeFreeCoachEndpoint(resolve(false, true));
    const untouched = [
      { llm: { provider: "enduragent-free" as const, clear_credential: true as const } },
      { llm: { provider: "openrouter" as const, api_key: KEY } },
      { llm: { model: "synthetic/other-model" } },
      { intervals: { athlete_id: "i1998" } },
    ];

    for (const request of untouched) expect(route(request)).toEqual(request);
  });

  it("keeps every acceptance variable out of the packages that also run in the coach process", async () => {
    const offenders: string[] = [];
    for (const pkg of await readdir(join(REPOSITORY, "packages"), { withFileTypes: true })) {
      if (!pkg.isDirectory()) continue;
      const src = join(REPOSITORY, "packages", pkg.name, "src");
      const files = await sourceFiles(src).catch(() => []);
      for (const file of files) {
        if ((await readFile(file, "utf8")).includes("ENDURAGENT_ACCEPTANCE_")) {
          offenders.push(relative(REPOSITORY, file));
        }
      }
    }

    expect(offenders).toEqual([]);
  });
});
