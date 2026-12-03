import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createDesktopUsageEvents } from "@enduragent/core";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createDesktopUsagePingController,
  DESKTOP_USAGE_PING_ENDPOINT,
} from "../src/main/desktop-usage-ping.js";

const USAGE_OFF_ENVIRONMENT = {
  ENDURAGENT_TELEMETRY: "0",
  DO_NOT_TRACK: "1",
  CI: "true",
} as const;
const roots: string[] = [];

afterEach(async () => {
  vi.unstubAllEnvs();
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

describe("desktop heartbeat stays independent of usage data", () => {
  it("still sends the daily heartbeat when every usage-data switch is off", async () => {
    for (const [name, value] of Object.entries(USAGE_OFF_ENVIRONMENT)) vi.stubEnv(name, value);
    const request = vi.fn(async (_url: string, _init: RequestInit) => undefined);
    const controller = createDesktopUsagePingController({
      releaseEligible: true,
      version: "0.6.0",
      channel: "macos",
      state: {
        claimAttempt: async () => ({
          status: "claimed",
          instanceId: "10000000-0000-4000-8000-000000000001",
        }),
      },
      request,
      now: () => 12_345,
      setTimeout: () => ({ unref: () => undefined }),
      clearTimeout: () => undefined,
    });
    await controller.start();
    controller.close();
    expect(request).toHaveBeenCalledOnce();
    expect(request.mock.calls[0]?.[0]).toBe(DESKTOP_USAGE_PING_ENDPOINT);
  });

  it("gates the heartbeat only on its own switch", async () => {
    const main = await readFile(resolve(import.meta.dirname, "../src/main/index.ts"), "utf8");
    const release = main.slice(
      main.indexOf("const desktopRelease: DesktopRelease ="),
      main.indexOf("const desktopUsage = createDesktopUsage("),
    );
    const heartbeat = await readFile(
      resolve(import.meta.dirname, "../src/main/desktop-heartbeat.ts"),
      "utf8",
    );
    const ping = await readFile(
      resolve(import.meta.dirname, "../src/main/desktop-usage-ping.ts"),
      "utf8",
    );
    const pingState = await readFile(
      resolve(import.meta.dirname, "../src/main/desktop-usage-ping-state.ts"),
      "utf8",
    );
    expect(release).toContain(
      "const desktopUsagePingController = createDesktopHeartbeat(desktopRelease, desktopPreferencesRoot);",
    );
    for (const source of [release, heartbeat, ping, pingState]) {
      expect(source).not.toMatch(/ENDURAGENT_TELEMETRY|DO_NOT_TRACK|usage-events|UsageEvents/u);
    }
    expect(heartbeat).toContain(
      'releaseEligible: release.official && release.environment.ENDURAGENT_NO_USAGE_PING !== "1"',
    );
  });

  it("keeps usage data on when only the heartbeat is off", async () => {
    const root = await mkdtemp(join(tmpdir(), "desktop-heartbeat-independent-"));
    roots.push(root);
    const sent: string[] = [];
    const events = createDesktopUsageEvents({
      homeRoot: root,
      appVersion: "0.6.0",
      platform: "darwin",
      env: { ENDURAGENT_NO_USAGE_PING: "1" },
      endpoint: "http://127.0.0.1:43210/v1/events",
      request: async (_url, init) => {
        sent.push(String(init.body));
        return { status: 202 };
      },
    });
    events.acknowledgeNotice();
    events.record({ name: "app_opened" });
    await events.settled();
    expect(sent).toHaveLength(1);
  });
});
