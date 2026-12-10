import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createUsageEventClient, type UsageEventRequest } from "../src/usage-events/client.js";
import {
  createDesktopHostedBotUsage,
  createDesktopUsageEvents,
} from "../src/usage-events/desktop.js";
import {
  DESKTOP_USAGE_EVENTS_STATE_FILE,
  readDesktopUsageEventsState,
  writeDesktopUsageEventsState,
} from "../src/usage-events/desktop-state.js";
import { resolveUsageEventsEndpoint } from "../src/usage-events/gate.js";
import { USAGE_INSTALL_ID_FILE } from "../src/usage-events/install-id.js";

const LOOPBACK = "http://127.0.0.1:43210/v1/events";
const roots: string[] = [];
const servers: Server[] = [];

afterEach(async () => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
  await Promise.all(
    servers.splice(0).map(
      (server) =>
        new Promise<void>((resolve) => {
          server.closeAllConnections();
          server.close(() => resolve());
        }),
    ),
  );
});

function home(): string {
  const root = mkdtempSync(join(tmpdir(), "usage-desktop-"));
  roots.push(root);
  return root;
}

function recorder() {
  const sent: Array<Record<string, unknown>> = [];
  const request: UsageEventRequest = async (_url, init) => {
    sent.push(JSON.parse(String(init.body)) as Record<string, unknown>);
    return { status: 202 };
  };
  return { sent, request };
}

function desktop(homeRoot: string, env: Record<string, string> = {}) {
  const wire = recorder();
  const events = createDesktopUsageEvents({
    homeRoot,
    appVersion: "0.6.0",
    platform: "win32",
    env,
    endpoint: LOOPBACK,
    request: wire.request,
  });
  return { events, sent: wire.sent };
}

describe("desktop usage events", () => {
  it("sends events from first launch without any notice acknowledgement", async () => {
    const root = home();
    const { events, sent } = desktop(root);
    expect(events.status()).toMatchObject({ consent: "granted", sharing: true, persisted: true });
    events.record({ name: "app_opened" });
    events.record({ name: "page_opened", properties: { page: "calendar" } });
    await events.settled();
    expect(sent.map((body) => body.event)).toEqual(["app_opened", "page_opened"]);
    expect(sent[0]).toMatchObject({ surface: "desktop", os: "windows", app_version: "0.6.0" });
    expect(readDesktopUsageEventsState(root)).toEqual({
      kind: "missing",
      state: { sharing: true },
    });
  });

  it("reads existing v1 usage-events.json with noticeAcknowledged: false and sharing: true and sends immediately", async () => {
    const root = home();
    writeFileSync(
      join(root, DESKTOP_USAGE_EVENTS_STATE_FILE),
      '{"schemaVersion":1,"sharing":true,"noticeAcknowledged":false}\n',
    );
    expect(readDesktopUsageEventsState(root)).toEqual({
      kind: "stored",
      state: { sharing: true },
    });
    const { events, sent } = desktop(root);
    expect(events.status()).toMatchObject({ sharing: true, consent: "granted" });
    events.record({ name: "app_opened" });
    await events.settled();
    expect(sent.map((body) => body.event)).toEqual(["app_opened"]);
  });

  it("reads existing v1 usage-events.json with noticeAcknowledged: false and sharing: false and sends nothing", async () => {
    const root = home();
    writeFileSync(
      join(root, DESKTOP_USAGE_EVENTS_STATE_FILE),
      '{"schemaVersion":1,"sharing":false,"noticeAcknowledged":false}\n',
    );
    expect(readDesktopUsageEventsState(root)).toEqual({
      kind: "stored",
      state: { sharing: false },
    });
    const { events, sent } = desktop(root);
    expect(events.status()).toMatchObject({ sharing: false, consent: "denied" });
    events.record({ name: "app_opened" });
    await events.settled();
    expect(sent).toEqual([]);
  });

  it("reads v1 usage-events.json without noticeAcknowledged and writes noticeAcknowledged: true for older readers", () => {
    const root = home();
    writeFileSync(
      join(root, DESKTOP_USAGE_EVENTS_STATE_FILE),
      '{"schemaVersion":1,"sharing":true}\n',
    );
    expect(readDesktopUsageEventsState(root)).toEqual({
      kind: "stored",
      state: { sharing: true },
    });

    writeDesktopUsageEventsState(root, { sharing: false });
    expect(readFileSync(join(root, DESKTOP_USAGE_EVENTS_STATE_FILE), "utf8")).toBe(
      '{"schemaVersion":1,"sharing":false,"noticeAcknowledged":true}\n',
    );
    writeDesktopUsageEventsState(root, { sharing: true });
    expect(readFileSync(join(root, DESKTOP_USAGE_EVENTS_STATE_FILE), "utf8")).toBe(
      '{"schemaVersion":1,"sharing":true,"noticeAcknowledged":true}\n',
    );
  });

  it("persists turning sharing off and resumes when turned back on", async () => {
    const root = home();
    const { events, sent } = desktop(root);
    expect(events.setSharing(false)).toMatchObject({
      sharing: false,
      consent: "denied",
      persisted: true,
    });
    events.record({ name: "message_sent" });
    await events.settled();
    expect(sent).toEqual([]);

    const reopened = desktop(root);
    reopened.events.record({ name: "app_opened" });
    await reopened.events.settled();
    expect(reopened.sent).toEqual([]);
    expect(reopened.events.status()).toMatchObject({ sharing: false, consent: "denied" });

    expect(reopened.events.setSharing(true)).toMatchObject({
      sharing: true,
      consent: "granted",
      persisted: true,
    });
    reopened.events.record({ name: "plan_created" });
    await reopened.events.settled();
    expect(reopened.sent.map((body) => body.event)).toEqual(["plan_created"]);
  });

  it("drops every unsent event the moment sharing is turned off and resumes when turned back on", async () => {
    const { events, sent } = desktop(home());
    events.record({ name: "conversation_started" });
    events.setSharing(false);
    events.record({ name: "message_sent" });
    events.setSharing(true);
    events.record({ name: "plan_created" });
    await events.settled();
    expect(sent.map((body) => body.event)).toEqual(["plan_created"]);
  });

  it("drops queued events immediately when sharing is turned off", async () => {
    const { events, sent } = desktop(home());
    for (let index = 0; index < 5; index += 1) events.record({ name: "message_sent" });
    expect(events.setSharing(false).consent).toBe("denied");
    await events.settled();
    expect(sent).toEqual([]);
    expect(events.stats().outcomes).toEqual({ "dropped-denied": 5 });
  });

  it.each([
    "{not json",
    "null",
    "[]",
    '{"schemaVersion":2,"sharing":true}',
    '{"schemaVersion":1,"sharing":"yes"}',
    '{"schemaVersion":1,"sharing":true,"noticeAcknowledged":"no"}',
    '{"schemaVersion":1,"sharing":true,"extra":1}',
    '{"schemaVersion":1,"sharing":true,"noticeAcknowledged":true,"extra":1}',
  ])("fails closed on malformed or invalid state file %s", async (contents) => {
    const root = home();
    writeFileSync(join(root, DESKTOP_USAGE_EVENTS_STATE_FILE), contents);
    expect(readDesktopUsageEventsState(root)).toEqual({
      kind: "unreadable",
      state: { sharing: false },
    });
    const { events, sent } = desktop(root);
    events.record({ name: "app_opened" });
    await events.settled();
    expect(sent).toEqual([]);
    expect(events.status()).toMatchObject({ sharing: false, consent: "denied" });
  });

  it.each([[{ CI: "true" }], [{ ENDURAGENT_TELEMETRY: "0" }], [{ DO_NOT_TRACK: "1" }]])(
    "sends nothing when %o",
    async (env) => {
      const { events, sent } = desktop(home(), env);
      events.record({ name: "app_opened" });
      await events.settled();
      expect(sent).toEqual([]);
      expect(events.status().consent).toBe("denied");
    },
  );

  it("keeps the athlete's choice in memory when it cannot be saved", async () => {
    const wire = recorder();
    const events = createDesktopUsageEvents({
      homeRoot: home(),
      appVersion: "0.6.0",
      platform: "darwin",
      env: {},
      endpoint: LOOPBACK,
      request: wire.request,
      writeState: () => {
        throw new Error("disk full");
      },
    });
    expect(events.setSharing(false)).toMatchObject({ sharing: false, persisted: false });
    events.record({ name: "app_opened" });
    await events.settled();
    expect(wire.sent).toEqual([]);
  });

  it("sends nothing without an endpoint", async () => {
    const events = createDesktopUsageEvents({
      homeRoot: home(),
      appVersion: "0.6.0",
      platform: "darwin",
      env: {},
      endpoint: undefined,
    });
    events.record({ name: "app_opened" });
    await events.settled();
    expect(events.stats()).toEqual({ queued: 0, outcomes: {} });
  });
});

describe("desktop-hosted bot usage", () => {
  function bot(homeRoot: string, env: Record<string, string> = {}) {
    const wire = recorder();
    const usage = createDesktopHostedBotUsage({
      homeRoot,
      appVersion: "0.6.0",
      env: { ENDURAGENT_USAGE_EVENTS_ENDPOINT: LOOPBACK, ...env },
      request: wire.request,
    });
    return { usage, sent: wire.sent };
  }

  it("sends immediately on first launch and follows the Desktop switch from the shared state file", async () => {
    const root = home();
    const { usage, sent } = bot(root);
    expect(usage.sharing()).toBe(true);
    usage.recorder.record({ name: "conversation_started" });
    await usage.settled();
    expect(sent.map((body) => body.event)).toEqual(["conversation_started"]);
    expect(sent[0]).toMatchObject({ surface: "telegram-desktop" });
    expect(sent[0]).not.toHaveProperty("os");

    writeDesktopUsageEventsState(root, { sharing: false });
    usage.recorder.record({ name: "message_sent" });
    await usage.settled();
    expect(sent).toHaveLength(1);
    expect(usage.sharing()).toBe(false);
    usage.close();
  });

  it("drops an event already queued when the Desktop switch turns off before it is sent", async () => {
    const root = home();
    writeDesktopUsageEventsState(root, { sharing: true });
    const { usage, sent } = bot(root);
    usage.recorder.record({ name: "message_sent" });
    writeDesktopUsageEventsState(root, { sharing: false });
    await usage.settled();
    expect(sent).toEqual([]);
    usage.close();
  });

  it("shares the desktop install id", async () => {
    const root = home();
    const hosted = bot(root);
    const app = desktop(root);
    hosted.usage.recorder.record({ name: "message_sent" });
    app.events.record({ name: "app_opened" });
    await Promise.all([hosted.usage.settled(), app.events.settled()]);
    expect(hosted.sent[0]?.install_id).toBe(app.sent[0]?.install_id);
  });

  it("sends nothing unless the loopback or official endpoint is set", async () => {
    const root = home();
    writeDesktopUsageEventsState(root, { sharing: true });
    const usage = createDesktopHostedBotUsage({ homeRoot: root, appVersion: "0.6.0", env: {} });
    usage.recorder.record({ name: "message_sent" });
    await usage.settled();
    expect(usage.sharing()).toBe(false);
    expect(usage.usageLine()).toBeUndefined();
    expect(() => readFileSync(join(root, USAGE_INSTALL_ID_FILE))).toThrow();
  });

  it("writes the same usage line the self-hosted bot prints", async () => {
    const root = home();
    expect(bot(root).usage.usageLine()).toMatchObject({ key: "telegram.usage.on" });
    writeDesktopUsageEventsState(root, { sharing: false });
    expect(bot(root).usage.usageLine()).toMatchObject({
      key: "telegram.usage.off",
      vars: { variable: "Settings › Privacy" },
    });
    expect(bot(root, { ENDURAGENT_NO_USAGE_PING: "1" }).usage.usageLine()).toMatchObject({
      key: "telegram.usage.offNoCheck",
      vars: { variable: "Settings › Privacy", checkVariable: "ENDURAGENT_NO_USAGE_PING=1" },
    });
    expect(bot(root, { CI: "true" }).usage.usageLine()).toMatchObject({ key: "telegram.usage.ci" });
  });
});

describe("usage event transport", () => {
  async function fixtureServer(
    respond: (
      request: IncomingMessage,
      body: string,
    ) => { status: number; headers?: Record<string, string> } | "hang",
  ) {
    const received: Array<{ method?: string; url?: string; type?: string; body: string }> = [];
    const server = createServer((request, response) => {
      let body = "";
      request.setEncoding("utf8");
      request.on("data", (chunk: string) => {
        body += chunk;
      });
      request.on("end", () => {
        received.push({
          method: request.method,
          url: request.url,
          type: request.headers["content-type"],
          body,
        });
        const reply = respond(request, body);
        if (reply === "hang") return;
        response.writeHead(reply.status, reply.headers);
        response.end("ignored body");
      });
    });
    servers.push(server);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address() as AddressInfo;
    return { received, endpoint: `http://127.0.0.1:${port}/v1/events` };
  }

  it("posts one JSON event to a local fixture endpoint with real fetch", async () => {
    const fixture = await fixtureServer(() => ({ status: 202 }));
    const endpoint = resolveUsageEventsEndpoint({
      official: false,
      env: { ENDURAGENT_USAGE_EVENTS_ENDPOINT: fixture.endpoint },
    });
    const client = createUsageEventClient({
      surface: "cli",
      appVersion: "2026.5.10",
      os: "macos",
      endpoint,
      installId: () => "a".repeat(64),
      consent: () => "granted",
    });
    client.record({
      name: "change_set_decided",
      properties: { decision: "rejected", workout_count: 3 },
    });
    await client.settled();
    expect(client.stats().outcomes).toEqual({ accepted: 1 });
    expect(fixture.received).toEqual([
      {
        method: "POST",
        url: "/v1/events",
        type: "application/json",
        body: JSON.stringify({
          event: "change_set_decided",
          install_id: "a".repeat(64),
          surface: "cli",
          app_version: "2026.5.10",
          os: "macos",
          properties: { decision: "rejected", workout_count: 3 },
        }),
      },
    ]);
  });

  it("gives up on a hung endpoint after the timeout without retrying", async () => {
    const fixture = await fixtureServer(() => "hang");
    const client = createUsageEventClient({
      surface: "telegram-self-hosted",
      appVersion: "2026.5.10",
      endpoint: fixture.endpoint,
      installId: () => "b".repeat(64),
      consent: () => "granted",
      timeoutMs: 50,
    });
    client.record({ name: "message_sent" });
    await client.settled();
    expect(client.stats().outcomes).toEqual({ failed: 1 });
    expect(fixture.received).toHaveLength(1);
  });

  it("counts a rejected event and an unreachable endpoint without throwing", async () => {
    const fixture = await fixtureServer(() => ({ status: 400 }));
    const rejected = createUsageEventClient({
      surface: "telegram-self-hosted",
      appVersion: "2026.5.10",
      endpoint: fixture.endpoint,
      installId: () => "c".repeat(64),
      consent: () => "granted",
    });
    rejected.record({ name: "message_sent" });
    await rejected.settled();
    expect(rejected.stats().outcomes).toEqual({ rejected: 1 });

    const unreachable = createUsageEventClient({
      surface: "telegram-self-hosted",
      appVersion: "2026.5.10",
      endpoint: "http://127.0.0.1:9/v1/events",
      installId: () => "c".repeat(64),
      consent: () => "granted",
    });
    unreachable.record({ name: "message_sent" });
    await unreachable.settled();
    expect(unreachable.stats().outcomes).toEqual({ failed: 1 });
  });

  it("caps the send queue and stops after close", async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let calls = 0;
    const client = createUsageEventClient({
      surface: "telegram-self-hosted",
      appVersion: "2026.5.10",
      endpoint: LOOPBACK,
      installId: () => "d".repeat(64),
      consent: () => "granted",
      maxQueued: 2,
      request: async () => {
        calls += 1;
        await gate;
        return { status: 202 };
      },
    });
    for (let index = 0; index < 4; index += 1) client.record({ name: "message_sent" });
    expect(client.stats()).toMatchObject({ queued: 2, outcomes: { "dropped-full": 2 } });
    release();
    await client.settled();
    client.close();
    client.record({ name: "message_sent" });
    await client.settled();
    expect(calls).toBe(2);
  });
});

describe("turning sharing off mid-send", () => {
  it("aborts a request that is still in flight", async () => {
    const signals: AbortSignal[] = [];
    let release: () => void = () => undefined;
    const pending = new Promise<void>((resolve) => {
      release = resolve;
    });
    const events = createDesktopUsageEvents({
      homeRoot: home(),
      appVersion: "0.6.0",
      platform: "darwin",
      env: {},
      endpoint: LOOPBACK,
      request: async (_url, init) => {
        if (init.signal) signals.push(init.signal);
        await pending;
        return { status: 202 };
      },
    });
    events.record({ name: "message_sent" });
    await new Promise((resolve) => setImmediate(resolve));
    events.setSharing(false);
    release();
    await events.settled();
    expect(signals).toHaveLength(1);
    expect(signals[0]?.aborted).toBe(true);
  });
});
