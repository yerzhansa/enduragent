import { describe, expect, it } from "vitest";
import {
  ADDRESS_PROBES,
  missingOpenRouterModels,
  runProbes,
  verdictFor,
  type AddressProbe,
} from "./check-network-addresses.js";

const zai = ADDRESS_PROBES.find((probe) => probe.address.startsWith("https://api.z.ai/"));

function probe(overrides: Partial<AddressProbe> = {}): AddressProbe {
  return {
    address: "https://api.invalid.test/v1/chat/completions",
    source: "packages/core/src/provider-base-urls.ts",
    literal: "https://api.invalid.test/v1",
    method: "POST",
    body: "{}",
    live: [401],
    ...overrides,
  };
}

describe("check-network-addresses", () => {
  it("probes the documented Z.AI chat address", () => {
    expect(zai?.address).toBe("https://api.z.ai/api/paas/v4/chat/completions");
  });

  it("calls an address dead when it answers 200 to a request with no key", () => {
    const source = "const base = 'https://api.invalid.test/v1';";
    expect(verdictFor(probe(), 200, source)).toBe("dead");
    expect(verdictFor(probe(), 404, source)).toBe("dead");
    expect(verdictFor(probe(), "unreachable", source)).toBe("dead");
    expect(verdictFor(probe(), 401, source)).toBe("live");
  });

  it("reports a probe whose address left the source file", () => {
    expect(verdictFor(probe(), 401, "const base = 'https://elsewhere.invalid.test';")).toBe(
      "moved",
    );
  });

  it("sends no credentials and treats a network failure as dead", async () => {
    const seen: RequestInit[] = [];
    const fetcher = ((_input: RequestInfo | URL, init?: RequestInit) => {
      seen.push(init ?? {});
      return seen.length === 1
        ? Promise.resolve(new Response("{}", { status: 401 }))
        : Promise.reject(new TypeError("fetch failed"));
    }) as typeof fetch;

    const results = await runProbes(
      [probe(), probe()],
      fetcher,
      () => "https://api.invalid.test/v1",
    );

    expect(results.map((result) => result.verdict)).toEqual(["live", "dead"]);
    expect(seen.map((init) => Object.keys(init.headers ?? {}))).toEqual([
      ["content-type"],
      ["content-type"],
    ]);
  });

  it("names bundled OpenRouter models the provider no longer lists", () => {
    expect(missingOpenRouterModels(new Set())).toContain("deepseek/deepseek-v4.1-flash-1017");
    const everything = new Set(missingOpenRouterModels(new Set()));
    expect(missingOpenRouterModels(everything)).toEqual([]);
  });
});
