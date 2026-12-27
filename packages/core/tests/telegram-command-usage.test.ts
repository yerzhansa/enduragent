import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Message } from "@enduragent/i18n";
import type { Context } from "grammy";
import { afterEach, describe, expect, it } from "vitest";
import {
  countTelegramCommands,
  telegramUsageCommand,
} from "../src/channels/telegram-command-usage.js";
import { createBinaryUsageEvents, recordSelfHostedPairing } from "../src/usage-events/binary.js";
import type { UsageEventRequest } from "../src/usage-events/client.js";
import { createDesktopHostedBotUsage } from "../src/usage-events/desktop.js";
import { writeDesktopUsageEventsState } from "../src/usage-events/desktop-state.js";
import { USAGE_NOTICE_MARKER_FILE } from "../src/usage-events/notices.js";
import { cyclingBinary } from "./helpers/cycling-binary-fixture.js";

const LOOPBACK = "http://127.0.0.1:43210/v1/events";
const OPT_OUTS = [{ ENDURAGENT_TELEMETRY: "0" }, { DO_NOT_TRACK: "1" }, { CI: "true" }] as const;
const roots: string[] = [];

function tempDir(): string {
  const root = mkdtempSync(join(tmpdir(), "telegram-command-usage-"));
  roots.push(root);
  return root;
}

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function capture() {
  const bodies: string[] = [];
  const request: UsageEventRequest = async (_url, init) => {
    bodies.push(String(init.body));
    return new Response(null, { status: 202 });
  };
  return { bodies, request, sent: () => bodies.map((body) => JSON.parse(body) as unknown) };
}

function selfHostedBot(env: Record<string, string>, request: UsageEventRequest) {
  return createBinaryUsageEvents({
    binary: cyclingBinary,
    dataDir: tempDir(),
    mode: "telegram",
    appVersion: "0.6.0",
    env: { ENDURAGENT_USAGE_EVENTS_ENDPOINT: LOOPBACK, ...env },
    platform: "linux",
    official: false,
    request,
  });
}

async function send(
  middleware: ReturnType<typeof countTelegramCommands>,
  text: string | undefined,
): Promise<boolean> {
  let reachedNext = false;
  const ctx = { message: text === undefined ? undefined : { text } } as unknown as Context;
  await middleware(ctx, async () => {
    reachedNext = true;
  });
  return reachedNext;
}

describe("telegram command usage", () => {
  it.each([
    ["/status", "status"],
    ["/workout", "workout"],
    ["/plan", "plan"],
    ["/review", "review"],
    ["/sync", "sync"],
    ["/feedback the plan screen is hard to read", "feedback"],
    ["/plan@CyclingCoachBot next week", "plan"],
    ["/review my secret ride notes", "review"],
    ["/start", "start"],
    ["/language", "language"],
    ["/version", "version"],
    ["/whatsnew", "whatsnew"],
    ["/update", "update"],
    ["/snapshot raw athlete", "other"],
    ["/my_private_project", "other"],
    ["/Plan", "other"],
    ["/plans", "other"],
    ["/", "other"],
    ["/ hello", "other"],
  ])("maps %j to %s", (text, command) => {
    expect(telegramUsageCommand(text)).toBe(command);
  });

  it.each(["how was my ride?", "", " /plan", "hello /plan"])(
    "ignores %j, which is not a command",
    (text) => {
      expect(telegramUsageCommand(text)).toBeUndefined();
    },
  );

  it("sends only the command name, never its arguments or an unknown command's name", async () => {
    const { request, bodies, sent } = capture();
    const usage = selfHostedBot({}, request);
    const middleware = countTelegramCommands(usage.telegram);

    expect(await send(middleware, "/review my secret ride notes")).toBe(true);
    expect(await send(middleware, "/my_private_project bar")).toBe(true);
    expect(await send(middleware, "how was my ride?")).toBe(true);
    expect(await send(middleware, undefined)).toBe(true);
    await usage.client.settled();

    expect(sent()).toEqual([
      expect.objectContaining({
        event: "telegram_command_used",
        surface: "telegram-self-hosted",
        properties: { command: "review" },
      }),
      expect.objectContaining({
        event: "telegram_command_used",
        surface: "telegram-self-hosted",
        properties: { command: "other" },
      }),
    ]);
    for (const leak of ["secret", "ride", "notes", "my_private_project", "bar"]) {
      expect(bodies.join("\n")).not.toContain(leak);
    }
    expect(sent()[0]).not.toHaveProperty("os");
  });

  it.each(OPT_OUTS)("sends nothing with %o", async (optOut) => {
    const { request, bodies } = capture();
    const usage = selfHostedBot(optOut, request);
    const middleware = countTelegramCommands(usage.telegram);
    expect(await send(middleware, "/plan")).toBe(true);
    await usage.client.settled();
    expect(bodies).toEqual([]);
  });

  it("still passes messages on when nobody counts them", async () => {
    expect(await send(countTelegramCommands(undefined), "/plan")).toBe(true);
  });

  it("counts the Desktop bot's commands only while Settings › Privacy shares usage data", async () => {
    const homeRoot = tempDir();
    const sharing = capture();
    writeDesktopUsageEventsState(homeRoot, { sharing: true });
    const on = createDesktopHostedBotUsage({
      homeRoot,
      appVersion: "0.6.0",
      env: { ENDURAGENT_USAGE_EVENTS_ENDPOINT: LOOPBACK },
      request: sharing.request,
    });
    await send(countTelegramCommands(on), "/workout tomorrow");
    await on.settled();
    expect(sharing.sent()).toEqual([
      expect.objectContaining({
        event: "telegram_command_used",
        surface: "telegram-desktop",
        properties: { command: "workout" },
      }),
    ]);
    expect(sharing.bodies.join("\n")).not.toContain("tomorrow");

    const off = capture();
    writeDesktopUsageEventsState(homeRoot, { sharing: false });
    const offUsage = createDesktopHostedBotUsage({
      homeRoot,
      appVersion: "0.6.0",
      env: { ENDURAGENT_USAGE_EVENTS_ENDPOINT: LOOPBACK },
      request: off.request,
    });
    await send(countTelegramCommands(offUsage), "/workout");
    await offUsage.settled();
    expect(off.bodies).toEqual([]);
  });
});

describe("self-hosted Telegram pairing", () => {
  function pair(dataDir: string, env: Record<string, string>, request: UsageEventRequest) {
    const notices: Message[] = [];
    const done = recordSelfHostedPairing({
      binary: cyclingBinary,
      dataDir,
      appVersion: "0.6.0",
      env: { ENDURAGENT_USAGE_EVENTS_ENDPOINT: LOOPBACK, ...env },
      official: false,
      write: (notice) => notices.push(notice),
      request,
    });
    return { done, notices };
  }

  it("tells the operator once, then sends one telegram_paired from the bot surface", async () => {
    const dataDir = tempDir();
    const { request, sent } = capture();
    const first = pair(dataDir, {}, request);
    await first.done;
    const second = pair(dataDir, {}, request);
    await second.done;

    expect(first.notices.map((notice) => notice.key)).toEqual(["cli.startup.usageNotice"]);
    expect(second.notices).toEqual([]);
    expect(existsSync(join(dataDir, USAGE_NOTICE_MARKER_FILE))).toBe(true);
    expect(sent()).toEqual([
      expect.objectContaining({
        event: "telegram_paired",
        surface: "telegram-self-hosted",
        properties: {},
      }),
      expect.objectContaining({ event: "telegram_paired", surface: "telegram-self-hosted" }),
    ]);
  });

  it.each(OPT_OUTS)("sends nothing and shows no notice with %o", async (optOut) => {
    const dataDir = tempDir();
    const { request, bodies } = capture();
    const { done, notices } = pair(dataDir, optOut, request);
    await done;
    expect(bodies).toEqual([]);
    expect(notices).toEqual([]);
    expect(existsSync(join(dataDir, USAGE_NOTICE_MARKER_FILE))).toBe(false);
  });

  it("sends nothing from a build with no events endpoint", async () => {
    const dataDir = tempDir();
    const { request, bodies } = capture();
    const notices: Message[] = [];
    await recordSelfHostedPairing({
      binary: cyclingBinary,
      dataDir,
      appVersion: "0.6.0",
      env: {},
      official: false,
      write: (notice) => notices.push(notice),
      request,
    });
    expect(bodies).toEqual([]);
    expect(notices).toEqual([]);
  });
});
