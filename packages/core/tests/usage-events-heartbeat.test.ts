import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  __resetVersionCheckStateForTesting,
  checkForUpdateWithDailyTelemetry,
} from "../src/updater.js";
import { createBinaryUsageEvents, dailyVersionCheckOffBy } from "../src/usage-events/binary.js";
import { USAGE_INSTALL_ID_FILE } from "../src/usage-events/install-id.js";
import { cyclingBinary } from "./helpers/cycling-binary-fixture.js";

const USAGE_OFF_ENVIRONMENT = {
  ENDURAGENT_TELEMETRY: "0",
  DO_NOT_TRACK: "1",
  CI: "true",
} as const;

describe("bot heartbeat stays independent of usage data", () => {
  let base: string;

  beforeEach(() => {
    base = mkdtempSync(join(tmpdir(), "usage-heartbeat-"));
    vi.stubEnv("NODE_ENV", "production");
    vi.useFakeTimers();
    vi.setSystemTime(new Date("1998-08-29T04:00:00.000Z"));
  });

  afterEach(() => {
    __resetVersionCheckStateForTesting();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    vi.useRealTimers();
    rmSync(base, { recursive: true, force: true });
  });

  it("still sends the daily version check when every usage-data switch is off", async () => {
    for (const [name, value] of Object.entries(USAGE_OFF_ENVIRONMENT)) vi.stubEnv(name, value);
    const urls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        urls.push(input);
        return { ok: true, json: async () => ({ version: "2026.5.10" }) };
      }),
    );
    expect(dailyVersionCheckOffBy(cyclingBinary.binaryName, process.env)).toBeUndefined();
    await checkForUpdateWithDailyTelemetry(cyclingBinary.binaryName, join(base, "data"));
    expect(urls).toHaveLength(1);
    expect(urls[0]).toContain("ping.enduragent.icu");
    expect(existsSync(join(base, "data", "instance-id"))).toBe(true);
    expect(existsSync(join(base, "data", USAGE_INSTALL_ID_FILE))).toBe(false);
  });

  it("stops the daily version check only with the binary's own switch", () => {
    expect(
      dailyVersionCheckOffBy(cyclingBinary.binaryName, {
        ...USAGE_OFF_ENVIRONMENT,
        CYCLING_COACH_NO_UPDATE_CHECK: "1",
      }),
    ).toBe("CYCLING_COACH_NO_UPDATE_CHECK=1");
  });

  it("keeps usage data on when only the version check is off", async () => {
    const sent: string[] = [];
    const events = createBinaryUsageEvents({
      binary: cyclingBinary,
      dataDir: join(base, "bot"),
      mode: "telegram",
      appVersion: "2026.5.10",
      env: {
        CYCLING_COACH_NO_UPDATE_CHECK: "1",
        ENDURAGENT_USAGE_EVENTS_ENDPOINT: "http://127.0.0.1:43210/v1/events",
      },
      platform: "linux",
      official: false,
      request: async (_url, init) => {
        sent.push(String(init.body));
        return { status: 202 };
      },
    });
    events.client.record({ name: "message_sent" });
    await vi.waitFor(async () => {
      await events.client.settled();
      expect(sent).toHaveLength(1);
    });
  });
});
