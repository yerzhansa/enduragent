import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import {
  buildUsageEventBody,
  BuyCreditsPlacementSchema,
  LlmProviderSchema,
  parseUsageEventBody,
  USAGE_EVENT_NAMES,
  USAGE_EVENT_SURFACES,
  USAGE_EVENT_SURFACE_ONLY,
  USAGE_EVENT_SURFACES_WITH_OS,
  USAGE_EVENTS_ENDPOINT,
  type UsageEvent,
  type UsageEventSurface,
} from "@enduragent/coach-contract";
import { describe, expect, it } from "vitest";
import { createUsageEventClient, type UsageEventRequest } from "../src/usage-events/client.js";
import { handleRequest } from "./fixtures/usage-events-worker/worker.mjs";
import {
  LONGEST_CONTROL,
  SAMPLE_FEEDBACK_ID,
  sampleEvents,
} from "./helpers/usage-event-samples.js";

const WORKER_PATH = new URL("./fixtures/usage-events-worker/worker.mjs", import.meta.url);
const LOCKED_WORKER_SHA256 = "2105fd2022fd3a976718a8c977196fd791f00b7bd2b1ecd2dddc9929b8c9395e";
const INSTALL_ID = createHash("sha256").update("usage-contract-fixture").digest("hex");
const EDGE_ADDRESS = "192.0.2.10";
const CAPTURE_KEY = "fixture-capture-key";

interface Outbound {
  readonly url: string;
  readonly body: {
    readonly event: string;
    readonly distinct_id: string;
    readonly properties: Readonly<Record<string, unknown>>;
  };
}

function worker(options: { readonly limiter?: "allow" | "deny" } = {}) {
  const outbound: Outbound[] = [];
  const env = {
    POSTHOG_PROJECT_API_KEY: CAPTURE_KEY,
    USAGE_EVENTS_RATE_LIMITER: {
      limit: async () => ({ success: (options.limiter ?? "allow") === "allow" }),
    },
  };
  const fetchImpl = async (request: Request): Promise<Response> => {
    outbound.push({ url: request.url, body: JSON.parse(await request.text()) as Outbound["body"] });
    return new Response('{"status":1}', { status: 200 });
  };
  const send = (url: string, init: RequestInit): Promise<Response> => {
    const headers = new Headers(init.headers);
    headers.set("cf-connecting-ip", EDGE_ADDRESS);
    return handleRequest(
      new Request(url, { method: init.method, headers, body: init.body }),
      env,
      fetchImpl,
    );
  };
  const request: UsageEventRequest = send;
  const raw = (value: unknown): Promise<Response> =>
    send(USAGE_EVENTS_ENDPOINT, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(value),
    });
  return { outbound, request, raw };
}

function allowedOn(event: UsageEvent, surface: UsageEventSurface): boolean {
  const only = USAGE_EVENT_SURFACE_ONLY[event.name];
  return only === undefined || only.includes(surface);
}

function wireBody(surface: UsageEventSurface, overrides: Record<string, unknown> = {}) {
  return {
    event: "app_opened",
    install_id: INSTALL_ID,
    surface,
    app_version: "0.6.0",
    ...(USAGE_EVENT_SURFACES_WITH_OS.has(surface) ? { os: "macos" } : {}),
    properties: {},
    ...overrides,
  };
}

describe("usage events wire contract against the merged Worker", () => {
  it("runs the byte-identical Worker locked in the decisions file", () => {
    const digest = createHash("sha256").update(readFileSync(WORKER_PATH)).digest("hex");
    expect(digest).toBe(LOCKED_WORKER_SHA256);
  });

  it("covers every event the Worker accepts", () => {
    const covered = new Set<string>(sampleEvents().map((event) => event.name));
    expect([...covered].sort()).toEqual([...USAGE_EVENT_NAMES].sort());
  });

  it("samples every provider and every Buy credits placement", () => {
    const samples = sampleEvents();
    const connected = samples.flatMap((event) =>
      event.name === "provider_connected" ? [event.properties.provider] : [],
    );
    const replied = samples.flatMap((event) =>
      event.name === "coach_reply_finished" ? [event.properties.provider] : [],
    );
    const placements = samples.flatMap((event) =>
      event.name === "buy_credits_clicked" ? [event.properties.placement] : [],
    );
    expect(connected).toEqual(LlmProviderSchema.options);
    expect(replied).toContain("enduragent-free");
    expect(placements).toEqual(BuyCreditsPlacementSchema.options);
  });

  for (const surface of USAGE_EVENT_SURFACES) {
    it(`refuses on ${surface} every sample the catalog keeps off ${surface}`, async () => {
      const refused = sampleEvents().filter((event) => !allowedOn(event, surface));
      for (const event of refused) {
        const vector = wireBody(surface, {
          event: event.name,
          properties: event.properties ?? {},
        });
        expect(parseUsageEventBody(vector), JSON.stringify(vector)).toBeUndefined();
        expect((await worker().raw(vector)).status, JSON.stringify(vector)).toBe(400);
      }
      if (surface !== "desktop") {
        expect(refused.map((event) => event.name)).toEqual(
          expect.arrayContaining([
            "free_credits_low",
            "free_credits_exhausted",
            "free_grants_paused_shown",
            "enduragent_account_erased",
            "buy_credits_clicked",
          ]),
        );
      }
    });
  }

  for (const surface of USAGE_EVENT_SURFACES) {
    it(`gets 202 for every client event on ${surface} and forwards only catalog fields`, async () => {
      const harness = worker();
      const client = createUsageEventClient({
        surface,
        appVersion: "0.6.0",
        ...(USAGE_EVENT_SURFACES_WITH_OS.has(surface) ? { os: "windows" as const } : {}),
        endpoint: USAGE_EVENTS_ENDPOINT,
        installId: () => INSTALL_ID,
        consent: () => "granted",
        request: harness.request,
      });
      const events = sampleEvents().filter((event) => allowedOn(event, surface));
      for (const event of events) {
        client.record(event);
        await client.settled();
      }

      expect(client.stats().outcomes).toEqual({ accepted: events.length });
      expect(harness.outbound).toHaveLength(events.length);
      harness.outbound.forEach((captured, index) => {
        const event = events[index];
        expect(captured.url).toBe("https://us.i.posthog.com/i/v0/e/");
        expect(captured.body.event).toBe(event?.name);
        expect(captured.body.distinct_id).toBe(INSTALL_ID);
        expect(captured.body.properties).toEqual({
          ...event?.properties,
          surface,
          app_version: "0.6.0",
          ...(USAGE_EVENT_SURFACES_WITH_OS.has(surface) ? { os: "windows" } : {}),
          country: "XX",
          $process_person_profile: false,
          $ip: null,
          $geoip_disable: true,
        });
      });
    });
  }

  it("forwards the OS version, chip type and session id, and nothing else new", async () => {
    const harness = worker();
    const sessionId = "0193a7c2-4f10-7b3e-9c55-1d2e3f4a5b6c";
    const client = createUsageEventClient({
      surface: "desktop",
      appVersion: "0.17.0",
      os: "macos",
      osVersion: "26",
      arch: "arm64",
      sessionId: () => sessionId,
      endpoint: USAGE_EVENTS_ENDPOINT,
      installId: () => INSTALL_ID,
      consent: () => "granted",
      request: harness.request,
    });
    client.record({ name: "app_opened", properties: { launch: "login" } });
    await client.settled();

    expect(harness.outbound.map((captured) => captured.body.properties)).toEqual([
      {
        launch: "login",
        surface: "desktop",
        app_version: "0.17.0",
        os: "macos",
        os_version: "26",
        arch: "arm64",
        $session_id: sessionId,
        country: "XX",
        $process_person_profile: false,
        $ip: null,
        $geoip_disable: true,
      },
    ]);
  });

  it("lets a bot send a session id but never an OS version or chip type", async () => {
    const sessionId = "0193a7c2-4f10-7b3e-9c55-1d2e3f4a5b6c";
    for (const surface of ["telegram-desktop", "telegram-self-hosted"] as const) {
      const accepted = wireBody(surface, { session_id: sessionId });
      expect(parseUsageEventBody(accepted)).toBeDefined();
      expect((await worker().raw(accepted)).status).toBe(202);
      for (const extra of [{ os_version: "26" }, { arch: "arm64" }]) {
        const refused = wireBody(surface, extra);
        expect(parseUsageEventBody(refused), JSON.stringify(extra)).toBeUndefined();
        expect((await worker().raw(refused)).status, JSON.stringify(extra)).toBe(400);
      }
    }
  });

  it("refuses the same malformed fields in the app and at the Worker", async () => {
    const refused: Record<string, unknown>[] = [
      { os_version: "26.1" },
      { os_version: "Sequoia" },
      { os_version: 26 },
      { arch: "ia32" },
      { session_id: SAMPLE_FEEDBACK_ID },
      { session_id: "0193A7C2-4F10-7B3E-9C55-1D2E3F4A5B6C" },
      { language: "en" },
      { event: "control_used", properties: { control: "Save" } },
      { event: "control_used", properties: { control: "calendar" } },
      { event: "control_used", properties: { control: "calendar.Tempo ride" } },
      { event: "control_used", properties: { control: "calendar.week.next.a.b.c" } },
      { event: "control_used", properties: { control: `${LONGEST_CONTROL}c` } },
      { event: "control_used", properties: { control: "calendar.week.next", label: "Next" } },
      { event: "app_updated", properties: { from_version: "latest", how: "other" } },
      { event: "app_updated", properties: { from_version: "0.16.2", how: "manual" } },
      { event: "update_downloaded", properties: { to_version: "v0.17.0" } },
      { event: "app_state", properties: { palette: "Sky Blue" } },
      { event: "app_state", properties: { spend_cap: "5" } },
      { event: "app_state", properties: { has_plan: true } },
      { event: "feedback_sent", properties: { page: "chat", feedback_id: "note" } },
      { event: "feedback_sent", properties: { page: "chat" } },
      { event: "error_shown", properties: { where: "calendar" } },
      { event: "setting_changed", properties: { setting: "units" } },
      { event: "setting_changed", properties: { setting: "units", value: "kilometres" } },
      { event: "setting_changed", properties: { setting: "spend-cap", value: "5" } },
      { event: "setting_changed", properties: { setting: "timezone", value: "Asia/Almaty" } },
      { event: "setting_changed", properties: { setting: "palette", value: "Sky Blue" } },
      { event: "plan_goal_chosen", properties: { kind: "focus" } },
      { event: "plan_goal_chosen", properties: { kind: "event-typed", focus: "climbing" } },
      { event: "starter_prompt_used", properties: { starter: "Plan my week" } },
      { event: "coach_reply_finished", properties: { steps: 1001 } },
    ];
    for (const overrides of refused) {
      const vector = wireBody("desktop", overrides);
      expect(parseUsageEventBody(vector), JSON.stringify(overrides)).toBeUndefined();
      expect((await worker().raw(vector)).status, JSON.stringify(overrides)).toBe(400);
    }
  });

  it("keeps every body under the Worker's size limit", () => {
    for (const event of sampleEvents()) {
      const body = buildUsageEventBody(
        {
          installId: INSTALL_ID,
          surface: USAGE_EVENT_SURFACE_ONLY[event.name]?.[0] ?? "desktop",
          appVersion: "2026.12.27-beta.12345",
          os: "windows",
          osVersion: "11",
          arch: "arm64",
          sessionId: "0193a7c2-4f10-7b3e-9c55-1d2e3f4a5b6c",
        },
        event,
      );
      expect(body, event.name).toBeDefined();
    }
  });

  it("never sends what the Worker would refuse", async () => {
    const harness = worker();
    let calls = 0;
    const counting: UsageEventRequest = (url, init) => {
      calls += 1;
      return harness.request(url, init);
    };
    const client = createUsageEventClient({
      surface: "cli",
      appVersion: "0.0.0-dev+local",
      os: "linux",
      endpoint: USAGE_EVENTS_ENDPOINT,
      installId: () => INSTALL_ID,
      consent: () => "granted",
      request: counting,
    });
    client.record({ name: "app_opened" });
    client.record({ name: "page_opened", properties: { page: "chat" } });
    await client.settled();
    expect(calls).toBe(0);
    expect(client.stats().outcomes).toEqual({ "dropped-invalid": 2 });
  });

  it("pauses after the Worker's 429 and honours retry-after", async () => {
    const harness = worker({ limiter: "deny" });
    let now = 1_000;
    let calls = 0;
    const client = createUsageEventClient({
      surface: "telegram-self-hosted",
      appVersion: "0.6.0",
      endpoint: USAGE_EVENTS_ENDPOINT,
      installId: () => INSTALL_ID,
      consent: () => "granted",
      now: () => now,
      request: (url, init) => {
        calls += 1;
        return harness.request(url, init);
      },
    });
    client.record({ name: "message_sent" });
    await client.settled();
    client.record({ name: "message_sent" });
    await client.settled();
    now += 60_000;
    client.record({ name: "message_sent" });
    await client.settled();
    expect(calls).toBe(2);
    expect(client.stats().outcomes).toEqual({ "rate-limited": 2, "dropped-paused": 1 });
  });

  const vectors: ReadonlyArray<readonly [string, unknown]> = [
    ["a minimal desktop event", wireBody("desktop")],
    ["a bot event without os", wireBody("telegram-desktop")],
    ["a pre-release version", wireBody("cli", { app_version: "1.2.3-beta.1" })],
    ["omitted properties", { ...wireBody("cli"), properties: undefined }],
    ["an array body", [wireBody("desktop")]],
    ["a null body", null],
    ["an unknown top-level key", wireBody("desktop", { country: "FR" })],
    ["a timestamp", wireBody("desktop", { timestamp: "1998-08-29T04:00:00.000Z" })],
    ["an unknown event", wireBody("desktop", { event: "chat_text" })],
    ["an uppercase install id", wireBody("desktop", { install_id: INSTALL_ID.toUpperCase() })],
    [
      "a raw uuid install id",
      wireBody("desktop", { install_id: "10000000-0000-4000-8000-000000000001" }),
    ],
    ["an unknown surface", wireBody("desktop", { surface: "web" })],
    ["os on a bot", { ...wireBody("telegram-self-hosted"), os: "linux" }],
    ["no os on desktop", { ...wireBody("cli"), surface: "desktop" }],
    ["an unknown os", wireBody("cli", { os: "android" })],
    ["build metadata", wireBody("desktop", { app_version: "0.0.0-dev+abc" })],
    ["a zero-padded version", wireBody("desktop", { app_version: "2026.05.10" })],
    ["an overlong version", wireBody("desktop", { app_version: `1.2.3-${"a".repeat(30)}` })],
    ["page_opened on cli", wireBody("cli", { event: "page_opened", properties: { page: "chat" } })],
    [
      "an unknown page",
      wireBody("desktop", { event: "page_opened", properties: { page: "plans" } }),
    ],
    ["extra property", wireBody("desktop", { properties: { text: "hello" } })],
    [
      "a secret-shaped model",
      wireBody("desktop", {
        event: "coach_reply_finished",
        properties: {
          provider: "openai",
          model: "sk-fixture",
          input_tokens: 1,
          output_tokens: 1,
          duration_ms: 1,
          outcome: "completed",
        },
      }),
    ],
    [
      "a fractional count",
      wireBody("desktop", {
        event: "change_set_decided",
        properties: { decision: "approved", workout_count: 1.5 },
      }),
    ],
    [
      "a count above the bound",
      wireBody("desktop", {
        event: "change_set_decided",
        properties: { decision: "approved", workout_count: 1001 },
      }),
    ],
    [
      "an unknown provider",
      wireBody("desktop", { event: "provider_connected", properties: { provider: "acme" } }),
    ],
    ["telegram_bot_connected on desktop", wireBody("desktop", { event: "telegram_bot_connected" })],
    [
      "telegram_bot_connected from a bot",
      wireBody("telegram-desktop", { event: "telegram_bot_connected" }),
    ],
    ["telegram_disconnected on cli", wireBody("cli", { event: "telegram_disconnected" })],
    ["telegram_paired on desktop", wireBody("desktop", { event: "telegram_paired" })],
    [
      "telegram_paired from a self-hosted bot",
      wireBody("telegram-self-hosted", { event: "telegram_paired" }),
    ],
    ["telegram_paired on cli", wireBody("cli", { event: "telegram_paired" })],
    [
      "a bot command",
      wireBody("telegram-desktop", {
        event: "telegram_command_used",
        properties: { command: "plan" },
      }),
    ],
    [
      "a bot command from desktop",
      wireBody("desktop", { event: "telegram_command_used", properties: { command: "plan" } }),
    ],
    [
      "a raw unknown command name",
      wireBody("telegram-self-hosted", {
        event: "telegram_command_used",
        properties: { command: "start" },
      }),
    ],
    [
      "a command with its arguments",
      wireBody("telegram-self-hosted", {
        event: "telegram_command_used",
        properties: { command: "review my ride" },
      }),
    ],
    [
      "a command with an extra field",
      wireBody("telegram-self-hosted", {
        event: "telegram_command_used",
        properties: { command: "review", args: "my ride" },
      }),
    ],
    [
      "a command event without its command",
      wireBody("telegram-self-hosted", { event: "telegram_command_used" }),
    ],
    [
      "a Free Coach reply from cli",
      wireBody("cli", {
        event: "coach_reply_finished",
        properties: {
          provider: "enduragent-free",
          model: "custom",
          input_tokens: 1,
          output_tokens: 1,
          duration_ms: 1,
          outcome: "completed",
        },
      }),
    ],
    [
      "a Free Coach connection from a bot",
      wireBody("telegram-desktop", {
        event: "provider_connected",
        properties: { provider: "enduragent-free" },
      }),
    ],
    [
      "a Buy credits click without its placement",
      wireBody("desktop", { event: "buy_credits_clicked" }),
    ],
    [
      "an unknown Buy credits placement",
      wireBody("desktop", { event: "buy_credits_clicked", properties: { placement: "chat" } }),
    ],
    [
      "a Buy credits click with an extra field",
      wireBody("desktop", {
        event: "buy_credits_clicked",
        properties: { placement: "settings", provider: "enduragent-free" },
      }),
    ],
    [
      "a low credits event with a property",
      wireBody("desktop", { event: "free_credits_low", properties: { remaining: 1 } }),
    ],
    [
      "an erased account event with a property",
      wireBody("desktop", {
        event: "enduragent_account_erased",
        properties: { email: "athlete@example.com" },
      }),
    ],
    [
      "a Buy credits click from cli",
      wireBody("cli", { event: "buy_credits_clicked", properties: { placement: "settings" } }),
    ],
  ];

  for (const [label, vector] of vectors) {
    it(`agrees with the Worker on ${label}`, async () => {
      const response = await worker().raw(vector);
      expect(response.status === 202).toBe(parseUsageEventBody(vector) !== undefined);
      expect([202, 400]).toContain(response.status);
    });
  }

  it("fits the largest catalog event under the limit the Worker enforces with 413", async () => {
    const event: UsageEvent = {
      name: "coach_reply_finished",
      properties: {
        provider: "openrouter",
        model: `m${"x".repeat(63)}`,
        input_tokens: 1,
        output_tokens: 1,
        duration_ms: 1,
        outcome: "completed",
      },
    };
    const body = buildUsageEventBody(
      { installId: INSTALL_ID, surface: "desktop", appVersion: "0.6.0", os: "macos" },
      event,
    );
    expect(body).toBeDefined();
    const padded = { ...wireBody("desktop"), properties: { pad: "x".repeat(1100) } };
    const response = await worker().raw(padded);
    expect(response.status).toBe(413);
  });
});
