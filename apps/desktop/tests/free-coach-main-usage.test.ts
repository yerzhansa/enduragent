import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createDesktopUsageEvents,
  USAGE_EVENTS_ENDPOINT_VARIABLE,
  type DesktopUsageEvents,
} from "@enduragent/core";
import { afterEach, describe, expect, it } from "vitest";
import type { DesktopRelease } from "../src/main/desktop-heartbeat.js";
import { createDesktopUsage } from "../src/main/desktop-usage.js";

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function usageHarness() {
  const homeRoot = mkdtempSync(join(tmpdir(), "free-coach-main-usage-"));
  roots.push(homeRoot);
  const sent: Array<Record<string, unknown>> = [];
  const release: DesktopRelease = {
    official: false,
    environment: { [USAGE_EVENTS_ENDPOINT_VARIABLE]: "http://127.0.0.1:43219/v1/events" },
    platform: "darwin",
    appVersion: "0.6.0",
    request: async (_url, init) => {
      sent.push(JSON.parse(String(init.body)) as Record<string, unknown>);
      return new Response(null, { status: 202 });
    },
  };
  let events: DesktopUsageEvents | undefined;
  const usage = createDesktopUsage(release, {
    homeRoot,
    processEnvironment: {},
    createEvents: (input) => {
      events = createDesktopUsageEvents(input);
      return events;
    },
  });
  return { usage, sent, settled: async () => events?.settled() };
}

describe("Free Coach usage events from the main process", () => {
  it("records the main events, and the paused notice once per launch", async () => {
    const test = usageHarness();

    test.usage.record({ name: "provider_connected", properties: { provider: "enduragent-free" } });
    test.usage.record({ name: "free_grants_paused_shown" });
    test.usage.record({ name: "free_grants_paused_shown" });
    test.usage.record({ name: "enduragent_account_erased" });
    await test.settled();

    expect(test.sent.map((body) => [body.event, body.properties])).toEqual([
      ["provider_connected", { provider: "enduragent-free" }],
      ["free_grants_paused_shown", {}],
      ["enduragent_account_erased", {}],
    ]);
  });

  it("records nothing after it closes", async () => {
    const test = usageHarness();
    test.usage.close();

    test.usage.record({ name: "enduragent_account_erased" });

    expect(test.sent).toEqual([]);
  });
});
