import { afterEach, describe, expect, it } from "vitest";
import {
  crashReportPreview,
  errorCrashReport,
  nativeCrashReport,
  type CrashReport,
} from "../src/main/crash-report.js";
import {
  createCrashReportSender,
  resolveCrashReportDsn,
  type CrashReportFetch,
} from "../src/main/crash-report-sender.js";
import {
  previewFromSentryEvent,
  sentryFixtureEvent,
  startSentryFixture,
  type SentryFixture,
} from "./helpers/sentry-fixture.js";

const KEY = "0123456789abcdef0123456789abcdef";
const STACK = [
  "    at renderWeekRow (enduragent://app/assets/calendar-3f2a.js:212:18)",
  "    at renderWithHooks (enduragent://app/assets/vendor-91bc.js:1:41022)",
  "    at readPlan (/Users/someone/Applications/Enduragent.app/Contents/Resources/app.asar/out/main/index.js:88:11)",
].join("\n");

const fetchPort: CrashReportFetch = async (url, init) => {
  const response = await fetch(url, {
    method: init.method,
    headers: init.headers,
    body: init.body,
    credentials: init.credentials,
    signal: init.signal,
  });
  return { status: response.status, headers: response.headers };
};

function errorReport(): CrashReport {
  return errorCrashReport({
    errorType: "TypeError",
    stack: STACK,
    appVersion: "0.9.1",
    os: { name: "macOS", version: "15" },
    occurredAt: Date.parse("1998-08-26T10:42:37.512Z"),
  });
}

let fixture: SentryFixture | undefined;

afterEach(async () => {
  await fixture?.close();
  fixture = undefined;
});

describe("crash report sender", () => {
  it("makes no request and no Sentry client until a report is sent", async () => {
    fixture = await startSentryFixture();
    const sender = createCrashReportSender({ dsn: fixture.dsn(KEY), fetch: fetchPort });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(sender.configured).toBe(true);
    expect(fixture.requests).toEqual([]);
    expect((globalThis as { __SENTRY__?: unknown }).__SENTRY__).toBeUndefined();
  });

  it("sends exactly the preview and nothing else after the click", async () => {
    fixture = await startSentryFixture();
    const report = errorReport();
    const sender = createCrashReportSender({ dsn: fixture.dsn(KEY), fetch: fetchPort });

    await expect(sender.send([report])).resolves.toBe("sent");

    expect(fixture.requests).toHaveLength(1);
    const request = fixture.requests[0]!;
    expect(request.path).toBe("/api/7/envelope/");
    expect(request.headers["user-agent"]).toMatch(/^sentry\.javascript\.core\/\d+\.\d+\.\d+$/u);
    expect(request.headers.cookie).toBeUndefined();
    expect(request.headers["accept-language"]).toBe("*");
    const { header, items } = request.envelope;
    expect(Object.keys(header).sort()).toEqual(["event_id", "sent_at"]);
    expect(items).toHaveLength(1);
    expect(items[0]!.header).toEqual({ type: "event" });
    const event = sentryFixtureEvent(request);
    expect(event).toEqual({
      event_id: header.event_id,
      platform: "node",
      level: "fatal",
      release: "0.9.1",
      timestamp: Date.parse("1998-08-26T10:42:00.000Z") / 1_000,
      exception: {
        values: [
          {
            type: "TypeError",
            stacktrace: {
              frames: [
                { function: "readPlan", filename: "app:///main/index.js", lineno: 88, colno: 11 },
                {
                  function: "renderWithHooks",
                  filename: "app:///renderer/assets/vendor-91bc.js",
                  lineno: 1,
                  colno: 41022,
                },
                {
                  function: "renderWeekRow",
                  filename: "app:///renderer/assets/calendar-3f2a.js",
                  lineno: 212,
                  colno: 18,
                },
              ],
            },
          },
        ],
      },
      contexts: { os: { name: "macOS", version: "15" }, app: { app_version: "0.9.1" } },
      sdk: {
        name: "sentry.javascript.core",
        version: expect.stringMatching(/^\d+\.\d+\.\d+$/u),
        settings: { infer_ip: "never" },
      },
    });
    expect(previewFromSentryEvent(event)).toEqual(crashReportPreview(report));
    expect(request.body).not.toMatch(/someone|Users|Applications|enduragent:\/\//u);
  });

  it("sends a native crash with only its type, the app version and the OS", async () => {
    fixture = await startSentryFixture();
    const report = nativeCrashReport({
      appVersion: "0.9.1",
      os: { name: "Windows", version: "11" },
    });
    const sender = createCrashReportSender({ dsn: fixture.dsn(KEY), fetch: fetchPort });

    await expect(sender.send([report, report])).resolves.toBe("sent");

    expect(fixture.requests).toHaveLength(2);
    for (const request of fixture.requests) {
      const event = sentryFixtureEvent(request);
      expect(Object.keys(event).sort()).toEqual([
        "contexts",
        "event_id",
        "exception",
        "level",
        "platform",
        "release",
        "sdk",
      ]);
      expect(event.exception).toEqual({ values: [{ type: "Native crash" }] });
      expect(previewFromSentryEvent(event)).toEqual(crashReportPreview(report));
    }
  });

  it("answers failed when Sentry refuses the report or cannot be reached", async () => {
    fixture = await startSentryFixture({ status: 500 });
    const failing = createCrashReportSender({ dsn: fixture.dsn(KEY), fetch: fetchPort });
    await expect(failing.send([errorReport()])).resolves.toBe("failed");
    const port = fixture.port;
    await fixture.close();
    fixture = undefined;
    const unreachable = createCrashReportSender({
      dsn: `http://${KEY}@127.0.0.1:${port}/7`,
      fetch: fetchPort,
      timeoutMs: 2_000,
    });
    await expect(unreachable.send([errorReport()])).resolves.toBe("failed");
  });

  it("is a safe no-op without a DSN", async () => {
    fixture = await startSentryFixture();
    const sender = createCrashReportSender({ dsn: undefined, fetch: fetchPort });
    expect(sender.configured).toBe(false);
    await expect(sender.send([errorReport()])).resolves.toBe("failed");
    expect(fixture.requests).toEqual([]);
  });
});

describe("crash report DSN", () => {
  const releaseDsn = `https://${KEY}@o123.ingest.us.sentry.io/456`;

  it("uses only a US-region Sentry DSN from the build", () => {
    const base = { app: { isPackaged: true }, hidden: false, environment: {} };
    expect(resolveCrashReportDsn({ ...base, buildDsn: releaseDsn })).toBe(releaseDsn);
    expect(resolveCrashReportDsn({ ...base, buildDsn: "" })).toBeUndefined();
    expect(
      resolveCrashReportDsn({ ...base, buildDsn: `https://${KEY}@o123.ingest.de.sentry.io/456` }),
    ).toBeUndefined();
    expect(
      resolveCrashReportDsn({ ...base, buildDsn: `http://${KEY}@o1.ingest.us.sentry.io/4` }),
    ).toBeUndefined();
  });

  it("lets only hidden unpackaged acceptance runs point at a loopback fixture", () => {
    const fixtureDsn = `http://${KEY}@127.0.0.1:4567/7`;
    const environment = { ENDURAGENT_ACCEPTANCE_SENTRY_DSN: fixtureDsn };
    expect(
      resolveCrashReportDsn({
        app: { isPackaged: false },
        hidden: true,
        environment,
        buildDsn: "",
      }),
    ).toBe(fixtureDsn);
    expect(
      resolveCrashReportDsn({ app: { isPackaged: true }, hidden: true, environment, buildDsn: "" }),
    ).toBeUndefined();
    expect(
      resolveCrashReportDsn({
        app: { isPackaged: false },
        hidden: false,
        environment,
        buildDsn: "",
      }),
    ).toBeUndefined();
    expect(
      resolveCrashReportDsn({
        app: { isPackaged: false },
        hidden: true,
        environment: { ENDURAGENT_ACCEPTANCE_SENTRY_DSN: `http://${KEY}@example.com:4567/7` },
        buildDsn: "",
      }),
    ).toBeUndefined();
  });
});
