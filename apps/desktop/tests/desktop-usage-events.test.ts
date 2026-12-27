import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { IpcMain, IpcMainInvokeEvent } from "electron";
import { USAGE_EVENT_NAMES, USAGE_EVENT_RENDERER_EVENTS } from "@enduragent/coach-contract";
import {
  createDesktopUsageEvents,
  readDesktopUsageEventsState,
  USAGE_EVENTS_ENDPOINT_VARIABLE,
  type DesktopUsageEvents,
} from "@enduragent/core";
import { afterEach, describe, expect, expectTypeOf, it, vi } from "vitest";
import type * as RendererTypes from "../../desktop-renderer/src/usage-events/types.js";
import type { DesktopRelease } from "../src/main/desktop-heartbeat.js";
import { createDesktopUsage, publishUsageEventsEndpoint } from "../src/main/desktop-usage.js";
import {
  DESKTOP_USAGE_EVENTS_CHANGE_CHANNEL,
  DESKTOP_USAGE_EVENTS_READ_CHANNEL,
  DESKTOP_USAGE_EVENTS_RECORD_CHANNEL,
  parseRendererUsageEvent,
  parseUsageEventsChange,
  parseUsageEventsView,
  RENDERER_USAGE_EVENTS,
  type UsageEventsChange,
  type UsageEventsLock,
  type UsageEventsView,
} from "../src/main/usage-events-contract.js";
import { createUsageEventsBridge } from "../src/preload/usage-events-bridge.js";

type Handler = Parameters<IpcMain["handle"]>[1];

const LOOPBACK = "http://127.0.0.1:43219/v1/events";
const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function harness(
  options: {
    readonly environment?: Readonly<Record<string, string | undefined>>;
    readonly trusted?: boolean;
  } = {},
) {
  const homeRoot = mkdtempSync(join(tmpdir(), "desktop-usage-events-"));
  roots.push(homeRoot);
  const sent: Array<Record<string, unknown>> = [];
  const release: DesktopRelease = {
    official: false,
    environment: options.environment ?? { [USAGE_EVENTS_ENDPOINT_VARIABLE]: LOOPBACK },
    platform: "darwin",
    appVersion: "0.6.0",
    request: async (_url, init) => {
      sent.push(JSON.parse(String(init.body)) as Record<string, unknown>);
      return new Response(null, { status: 202 });
    },
  };
  const processEnvironment: NodeJS.ProcessEnv = {};
  let events: DesktopUsageEvents | undefined;
  const usage = createDesktopUsage(release, {
    homeRoot,
    processEnvironment,
    createEvents: (input) => {
      events = createDesktopUsageEvents(input);
      return events;
    },
    isTrusted: () => options.trusted ?? true,
  });
  const handlers = new Map<string, Handler>();
  usage.installIpc(
    {
      handle: (channel: string, handler: Handler) => {
        handlers.set(channel, handler);
      },
      removeHandler: (channel: string) => {
        handlers.delete(channel);
      },
    },
    () => null,
  );
  const call = (channel: string, ...args: unknown[]): unknown => {
    const handler = handlers.get(channel);
    if (handler === undefined) throw new Error("no handler");
    return handler({} as unknown as IpcMainInvokeEvent, ...args);
  };
  return {
    homeRoot,
    sent,
    usage,
    handlers,
    processEnvironment,
    call,
    settled: async () => {
      await events?.settled();
    },
    stats: () => events?.stats(),
  };
}

describe("desktop usage events endpoint", () => {
  it("passes the resolved endpoint to the coach process and clears a stale one", () => {
    const target: NodeJS.ProcessEnv = { [USAGE_EVENTS_ENDPOINT_VARIABLE]: "stale" };
    publishUsageEventsEndpoint(target, undefined);
    expect(target).toEqual({});
    publishUsageEventsEndpoint(target, LOOPBACK);
    expect(target).toEqual({ [USAGE_EVENTS_ENDPOINT_VARIABLE]: LOOPBACK });

    expect(harness().processEnvironment).toEqual({ [USAGE_EVENTS_ENDPOINT_VARIABLE]: LOOPBACK });
    const unofficial = harness({ environment: {} });
    expect(unofficial.processEnvironment).toEqual({});
    expect(unofficial.usage.view()).toMatchObject({ canSend: false, sharing: true });
  });
});

describe("desktop usage events first launch and switch", () => {
  it("records app_opened once on read and sends events immediately without any notice acknowledgement", async () => {
    const test = harness();
    expect(test.call(DESKTOP_USAGE_EVENTS_READ_CHANNEL)).toEqual({
      canSend: true,
      sharing: true,
      lock: null,
      checkInOffBy: null,
    });
    test.call(DESKTOP_USAGE_EVENTS_READ_CHANNEL);
    test.call(DESKTOP_USAGE_EVENTS_RECORD_CHANNEL, {
      name: "page_opened",
      properties: { page: "chat" },
    });
    test.call(DESKTOP_USAGE_EVENTS_RECORD_CHANNEL, { name: "message_sent" });
    await test.settled();
    expect(test.sent.map((body) => body.event)).toEqual([
      "app_opened",
      "page_opened",
      "message_sent",
    ]);
    for (const body of test.sent) {
      expect(body).toMatchObject({ surface: "desktop", os: "macos", app_version: "0.6.0" });
      expect(body.install_id).toMatch(/^[0-9a-f]{64}$/u);
    }
    test.usage.close();
    expect(test.handlers.size).toBe(0);
  });

  it("stops sending and persists sharing: false when turned off", async () => {
    const test = harness();
    test.call(DESKTOP_USAGE_EVENTS_READ_CHANNEL);
    await test.settled();
    const sentBeforeOff = test.sent.length;
    expect(
      test.call(DESKTOP_USAGE_EVENTS_CHANGE_CHANNEL, {
        kind: "sharing",
        sharing: false,
      }),
    ).toMatchObject({ sharing: false, canSend: true, lock: null });
    test.call(DESKTOP_USAGE_EVENTS_RECORD_CHANNEL, { name: "plan_created" });
    await test.settled();
    expect(test.sent).toHaveLength(sentBeforeOff);
    expect(readDesktopUsageEventsState(test.homeRoot)).toEqual({
      kind: "stored",
      state: { sharing: false },
    });
    test.usage.close();
  });
});

describe("desktop usage events locked off", () => {
  it("names the variable or CI service, refuses state writes, and sends nothing", async () => {
    for (const [environment, lock] of [
      [{ DO_NOT_TRACK: "1" }, { kind: "variable", variable: "DO_NOT_TRACK=1" }],
      [{ ENDURAGENT_TELEMETRY: "0" }, { kind: "variable", variable: "ENDURAGENT_TELEMETRY=0" }],
      [
        { CI: "", GITHUB_ACTIONS: "true" },
        { kind: "ci", variable: "GITHUB_ACTIONS" },
      ],
    ] as const) {
      const test = harness({
        environment: { [USAGE_EVENTS_ENDPOINT_VARIABLE]: LOOPBACK, ...environment },
      });
      expect(test.call(DESKTOP_USAGE_EVENTS_READ_CHANNEL)).toEqual({
        canSend: true,
        sharing: true,
        lock,
        checkInOffBy: null,
      });
      expect(
        test.call(DESKTOP_USAGE_EVENTS_CHANGE_CHANNEL, { kind: "sharing", sharing: false }),
      ).toEqual({
        canSend: true,
        sharing: true,
        lock,
        checkInOffBy: null,
      });
      expect(readDesktopUsageEventsState(test.homeRoot).kind).toBe("missing");
      test.call(DESKTOP_USAGE_EVENTS_RECORD_CHANNEL, { name: "message_sent" });
      await test.settled();
      expect(test.sent).toEqual([]);
      test.usage.close();
    }
  });
});

describe("desktop usage events with the daily check-in off", () => {
  it("names ENDURAGENT_NO_USAGE_PING=1 only when it turns the check-in off", () => {
    const off = harness({
      environment: { [USAGE_EVENTS_ENDPOINT_VARIABLE]: LOOPBACK, ENDURAGENT_NO_USAGE_PING: "1" },
    });
    expect(off.call(DESKTOP_USAGE_EVENTS_READ_CHANNEL)).toMatchObject({
      checkInOffBy: "ENDURAGENT_NO_USAGE_PING=1",
    });
    off.usage.close();
    for (const value of ["0", "", "true"]) {
      const on = harness({
        environment: {
          [USAGE_EVENTS_ENDPOINT_VARIABLE]: LOOPBACK,
          ENDURAGENT_NO_USAGE_PING: value,
        },
      });
      expect(on.call(DESKTOP_USAGE_EVENTS_READ_CHANNEL)).toMatchObject({ checkInOffBy: null });
      on.usage.close();
    }
  });
});

describe("desktop usage events bridge requests", () => {
  it("refuses other senders, extra arguments and events the renderer may not send", () => {
    const untrusted = harness({ trusted: false });
    expect(() => untrusted.call(DESKTOP_USAGE_EVENTS_READ_CHANNEL)).toThrow("untrusted");
    expect(() =>
      untrusted.call(DESKTOP_USAGE_EVENTS_RECORD_CHANNEL, { name: "message_sent" }),
    ).toThrow("untrusted");
    untrusted.usage.close();

    const test = harness();
    expect(() => test.call(DESKTOP_USAGE_EVENTS_READ_CHANNEL, "extra")).toThrow(TypeError);
    expect(() => test.call(DESKTOP_USAGE_EVENTS_CHANGE_CHANNEL, { kind: "forget" })).toThrow(
      TypeError,
    );
    for (const event of [
      { name: "app_opened" },
      { name: "coach_reply_finished", properties: {} },
      { name: "page_opened", properties: { page: "chat", text: "synthetic message" } },
      { name: "page_opened", properties: { page: "nowhere" } },
      { name: "message_sent", extra: true },
    ]) {
      expect(() => test.call(DESKTOP_USAGE_EVENTS_RECORD_CHANNEL, event)).toThrow(TypeError);
    }
    expect(test.stats()?.queued).toBe(0);
    test.usage.close();
  });
});

describe("desktop usage events contract", () => {
  it("keeps the renderer's copy of the bridge types the same as main's", () => {
    expectTypeOf<RendererTypes.UsageEventsView>().toEqualTypeOf<UsageEventsView>();
    expectTypeOf<RendererTypes.UsageEventsChange>().toEqualTypeOf<UsageEventsChange>();
    expectTypeOf<RendererTypes.UsageEventsLock>().toEqualTypeOf<UsageEventsLock>();
    expectTypeOf<RendererTypes.RendererUsageEvent["name"]>().toEqualTypeOf<
      (typeof USAGE_EVENT_RENDERER_EVENTS)[number]
    >();
    expect(RENDERER_USAGE_EVENTS).toBe(USAGE_EVENT_RENDERER_EVENTS);
    const neverFromTheWindow = USAGE_EVENT_NAMES.filter(
      (name) => !RENDERER_USAGE_EVENTS.includes(name),
    );
    expect(neverFromTheWindow.sort()).toEqual([
      "app_opened",
      "app_updated",
      "calendar_custom_opened",
      "calendar_custom_removed",
      "coach_reply_finished",
      "conversation_started",
      "enduragent_account_erased",
      "feedback_sent",
      "free_credits_exhausted",
      "free_credits_low",
      "free_grants_paused_shown",
      "startup_error_shown",
      "telegram_command_used",
      "tray_item_used",
      "update_check_finished",
      "update_downloaded",
      "update_failed",
      "workout_review_canceled",
      "workout_review_failed",
      "workout_review_sent",
      "workout_review_shown",
    ]);
  });

  it("parses views, changes and renderer events strictly", () => {
    const view = {
      canSend: true,
      sharing: false,
      lock: { kind: "variable", variable: "DO_NOT_TRACK=1" },
      checkInOffBy: "ENDURAGENT_NO_USAGE_PING=1",
    };
    expect(parseUsageEventsView(view)).toEqual(view);
    expect(parseUsageEventsView({ ...view, checkInOffBy: null })).toEqual({
      ...view,
      checkInOffBy: null,
    });
    expect(parseUsageEventsView({ ...view, checkInOffBy: "no ping please" })).toBeUndefined();
    const { checkInOffBy: _checkInOffBy, ...withoutCheckIn } = view;
    expect(parseUsageEventsView(withoutCheckIn)).toBeUndefined();
    expect(parseUsageEventsView({ ...view, extra: 1 })).toBeUndefined();
    expect(
      parseUsageEventsView({ ...view, noticePending: false, noticeAcknowledged: true }),
    ).toBeUndefined();
    expect(
      parseUsageEventsView({ ...view, lock: { kind: "variable", variable: "do not track" } }),
    ).toBeUndefined();

    expect(parseUsageEventsChange({ kind: "sharing", sharing: true })).toEqual({
      kind: "sharing",
      sharing: true,
    });
    expect(parseUsageEventsChange({ kind: "sharing", sharing: false })).toEqual({
      kind: "sharing",
      sharing: false,
    });
    expect(
      parseUsageEventsChange({ kind: "sharing", sharing: true, acknowledge: true }),
    ).toBeUndefined();
    expect(parseUsageEventsChange({ kind: "acknowledge" })).toBeUndefined();
    expect(parseUsageEventsChange({ kind: "notice-shown" })).toBeUndefined();

    expect(parseRendererUsageEvent({ name: "intervals_connected" })).toEqual({
      name: "intervals_connected",
      properties: {},
    });
    expect(
      parseRendererUsageEvent({ name: "change_set_decided", properties: { decision: "approved" } }),
    ).toBeUndefined();

    for (const name of ["telegram_bot_connected", "telegram_paired", "telegram_disconnected"]) {
      expect(parseRendererUsageEvent({ name })).toEqual({ name, properties: {} });
      expect(parseRendererUsageEvent({ name, properties: { username: "bot" } })).toBeUndefined();
    }
    expect(
      parseRendererUsageEvent({ name: "telegram_command_used", properties: { command: "plan" } }),
    ).toBeUndefined();
  });
});

describe("desktop usage events preload bridge", () => {
  it("checks what crosses the bridge in both directions", async () => {
    const view = {
      canSend: true,
      sharing: true,
      lock: null,
      checkInOffBy: null,
    };
    const invoke = vi.fn(async (channel: string) =>
      channel === DESKTOP_USAGE_EVENTS_RECORD_CHANNEL ? undefined : view,
    );
    const bridge = createUsageEventsBridge({ invoke });
    await expect(bridge.readUsageEvents()).resolves.toEqual(view);
    await expect(bridge.changeUsageEvents({ kind: "sharing", sharing: false })).resolves.toEqual(
      view,
    );
    await expect(bridge.recordUsageEvent({ name: "message_sent" })).resolves.toBeUndefined();
    expect(invoke.mock.calls).toEqual([
      [DESKTOP_USAGE_EVENTS_READ_CHANNEL],
      [DESKTOP_USAGE_EVENTS_CHANGE_CHANNEL, { kind: "sharing", sharing: false }],
      [DESKTOP_USAGE_EVENTS_RECORD_CHANNEL, { name: "message_sent", properties: {} }],
    ]);

    await expect(bridge.readUsageEvents("extra")).rejects.toThrow(TypeError);
    await expect(bridge.changeUsageEvents({ kind: "forget" })).rejects.toThrow(TypeError);
    await expect(bridge.recordUsageEvent({ name: "app_opened" })).rejects.toThrow(TypeError);
    await expect(bridge.recordUsageEvent({ name: "message_sent" }, 1)).rejects.toThrow(TypeError);
    expect(invoke).toHaveBeenCalledTimes(3);

    invoke.mockResolvedValueOnce({ ...view, sharing: "yes" } as never);
    await expect(bridge.readUsageEvents()).rejects.toThrow(TypeError);
  });
});
