import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { USAGE_EVENTS_ENDPOINT } from "@enduragent/coach-contract";
import { afterEach, describe, expect, it } from "vitest";
import {
  CONTINUOUS_INTEGRATION_VARIABLES,
  resolveUsageEventsEndpoint,
  resolveUsageEventsGate,
} from "../src/usage-events/gate.js";
import {
  hashUsageInstallId,
  readOrCreateUsageInstallId,
  USAGE_INSTALL_ID_FILE,
} from "../src/usage-events/install-id.js";

const FIXTURE_UUID = "10000000-0000-4000-8000-000000000001";
const LOOPBACK = "http://127.0.0.1:43210/v1/events";
const roots: string[] = [];

function tempDir(): string {
  const root = mkdtempSync(join(tmpdir(), "usage-events-gate-"));
  roots.push(root);
  return root;
}

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe("usage events gate", () => {
  it("is on with a clean environment", () => {
    expect(resolveUsageEventsGate({})).toEqual({ kind: "on" });
  });

  it.each(["0", "false", "off", "no", " OFF "])(
    "turns off with ENDURAGENT_TELEMETRY=%s",
    (value) => {
      expect(resolveUsageEventsGate({ ENDURAGENT_TELEMETRY: value })).toEqual({
        kind: "off",
        reason: "variable",
        variable: `ENDURAGENT_TELEMETRY=${value.trim()}`,
      });
    },
  );

  it.each(["1", "true", "yes"])("turns off with DO_NOT_TRACK=%s", (value) => {
    expect(resolveUsageEventsGate({ DO_NOT_TRACK: value })).toEqual({
      kind: "off",
      reason: "variable",
      variable: `DO_NOT_TRACK=${value}`,
    });
  });

  it.each(CONTINUOUS_INTEGRATION_VARIABLES.map((name) => [name]))(
    "turns off on CI via %s",
    (name) => {
      expect(resolveUsageEventsGate({ [name]: "true" })).toEqual({ kind: "off", reason: "ci" });
    },
  );

  it("stays on when the variables say on", () => {
    expect(
      resolveUsageEventsGate({ ENDURAGENT_TELEMETRY: "1", DO_NOT_TRACK: "0", CI: "false" }),
    ).toEqual({ kind: "on" });
    expect(resolveUsageEventsGate({ CI: "" })).toEqual({ kind: "on" });
    expect(resolveUsageEventsGate({ CI: "0" })).toEqual({ kind: "on" });
  });

  it("names the athlete's own variable before CI", () => {
    expect(resolveUsageEventsGate({ CI: "1", DO_NOT_TRACK: "1" })).toMatchObject({
      variable: "DO_NOT_TRACK=1",
    });
    expect(
      resolveUsageEventsGate({ CI: "1", DO_NOT_TRACK: "1", ENDURAGENT_TELEMETRY: "0" }),
    ).toMatchObject({ variable: "ENDURAGENT_TELEMETRY=0" });
  });
});

describe("usage events endpoint", () => {
  it("sends nowhere from a source or dev build", () => {
    expect(resolveUsageEventsEndpoint({ official: false, env: {} })).toBeUndefined();
  });

  it("uses the official endpoint for an official build", () => {
    expect(resolveUsageEventsEndpoint({ official: true, env: {} })).toBe(USAGE_EVENTS_ENDPOINT);
  });

  it.each([LOOPBACK, "http://localhost:8080/v1/events", "http://[::1]:8080/v1/events"])(
    "accepts the loopback fixture endpoint %s",
    (endpoint) => {
      expect(
        resolveUsageEventsEndpoint({
          official: false,
          env: { ENDURAGENT_USAGE_EVENTS_ENDPOINT: endpoint },
        }),
      ).toBe(endpoint);
    },
  );

  it.each([[{ NODE_ENV: "test" }], [{ NODE_ENV: "development" }], [{ VITEST: "true" }]])(
    "never uses the official endpoint under %o, even from an official build",
    (env) => {
      expect(resolveUsageEventsEndpoint({ official: true, env })).toBeUndefined();
      expect(
        resolveUsageEventsEndpoint({
          official: true,
          env: { ...env, ENDURAGENT_USAGE_EVENTS_ENDPOINT: USAGE_EVENTS_ENDPOINT },
        }),
      ).toBeUndefined();
      expect(
        resolveUsageEventsEndpoint({
          official: false,
          env: { ...env, ENDURAGENT_USAGE_EVENTS_ENDPOINT: LOOPBACK },
        }),
      ).toBe(LOOPBACK);
    },
  );

  it.each([
    "https://collector.example/v1/events",
    "http://192.0.2.10/v1/events",
    "https://127.0.0.1/v1/events",
    "http://127.0.0.1:43210/v1/other",
    "http://127.0.0.1:43210/v1/events?install=1",
    "http://user:pass@127.0.0.1:43210/v1/events",
    "http://127.0.0.1:43210/v1/events#x",
    "not a url",
  ])("refuses the override %s, even on an official build", (endpoint) => {
    const env = { ENDURAGENT_USAGE_EVENTS_ENDPOINT: endpoint };
    expect(resolveUsageEventsEndpoint({ official: false, env })).toBeUndefined();
    expect(resolveUsageEventsEndpoint({ official: true, env })).toBeUndefined();
  });
});

describe("usage install id", () => {
  it("creates a private random id once and sends only its hash", () => {
    const dir = tempDir();
    const first = readOrCreateUsageInstallId(dir, { createId: () => FIXTURE_UUID });
    const second = readOrCreateUsageInstallId(dir, { createId: () => "unused" });
    expect(first).toBe(hashUsageInstallId(FIXTURE_UUID));
    expect(first).toMatch(/^[0-9a-f]{64}$/u);
    expect(second).toBe(first);
    expect(readFileSync(join(dir, USAGE_INSTALL_ID_FILE), "utf8")).toBe(`${FIXTURE_UUID}\n`);
    if (process.platform !== "win32") {
      expect(statSync(join(dir, USAGE_INSTALL_ID_FILE)).mode & 0o777).toBe(0o600);
    }
  });

  it("replaces a damaged id file", () => {
    const dir = tempDir();
    writeFileSync(join(dir, USAGE_INSTALL_ID_FILE), "not-an-id\n");
    expect(readOrCreateUsageInstallId(dir, { createId: () => FIXTURE_UUID })).toBe(
      hashUsageInstallId(FIXTURE_UUID),
    );
  });

  it("is separate from the heartbeat instance id", () => {
    const dir = tempDir();
    writeFileSync(join(dir, "instance-id"), FIXTURE_UUID);
    readOrCreateUsageInstallId(dir, { createId: () => "20000000-0000-4000-8000-000000000002" });
    expect(readFileSync(join(dir, USAGE_INSTALL_ID_FILE), "utf8")).not.toContain(FIXTURE_UUID);
    expect(readFileSync(join(dir, "instance-id"), "utf8")).toBe(FIXTURE_UUID);
  });
});
