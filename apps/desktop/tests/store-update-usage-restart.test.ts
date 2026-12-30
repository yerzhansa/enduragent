import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { IpcMain, IpcMainInvokeEvent } from "electron";
import {
  createDesktopUsageEvents,
  USAGE_EVENTS_ENDPOINT_VARIABLE,
  type DesktopUsageEvents,
} from "@enduragent/core";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createDesktopUsage } from "../src/main/desktop-usage.js";
import { followDesktopUsage } from "../src/main/desktop-usage-follow.js";
import { DESKTOP_USAGE_EVENTS_READ_CHANNEL } from "../src/main/usage-events-contract.js";
import {
  clickRestart,
  createFakeRecord,
  type FakeRecord,
  LISTED,
  MINUTE,
  NEWER,
  openStoreApp,
  toReady,
} from "./helpers/fake-store-updates.js";

const INSTALL_FAILED = ["update_failed", { stage: "install", outcome: "failed" }];
const updated = (how: string) => ["app_updated", { from_version: "0.18.0", how }];

let homeRoot: string;

beforeEach(() => {
  homeRoot = mkdtempSync(join(tmpdir(), "store-update-usage-"));
});

afterEach(() => {
  rmSync(homeRoot, { recursive: true, force: true });
});

async function startApp(
  appVersion: string,
  disk: FakeRecord,
  options: Parameters<typeof openStoreApp>[0] = {},
) {
  const sent: { readonly event: string; readonly properties: unknown }[] = [];
  let events: DesktopUsageEvents | undefined;
  const usage = createDesktopUsage(
    {
      official: false,
      environment: { [USAGE_EVENTS_ENDPOINT_VARIABLE]: "http://127.0.0.1:43219/v1/events" },
      platform: "win32",
      appVersion,
      request: async (_url, init) => {
        sent.push(JSON.parse(String(init.body)) as (typeof sent)[number]);
        return new Response(null, { status: 202 });
      },
    },
    {
      homeRoot,
      processEnvironment: {},
      storeInstall: true,
      isTrusted: () => true,
      createEvents: (input) => {
        events = createDesktopUsageEvents(input);
        return events;
      },
    },
  );
  const subject = openStoreApp({ ...options, disk });
  const follow = followDesktopUsage(usage, subject.controller, "win32");
  const handlers = new Map<string, Parameters<IpcMain["handle"]>[1]>();
  usage.installIpc(
    {
      handle: (channel, handler) => void handlers.set(channel, handler),
      removeHandler: (channel) => void handlers.delete(channel),
    },
    () => null,
  );
  handlers.get(DESKTOP_USAGE_EVENTS_READ_CHANNEL)?.({} as unknown as IpcMainInvokeEvent);
  await events?.settled();
  const atStart = sent.splice(0).map(({ event, properties }) => [event, properties]);
  expect(atStart.shift()).toEqual(["app_opened", {}]);
  return { subject, follow, atStart };
}

type App = Awaited<ReturnType<typeof startApp>>;

async function install(app: App, list = LISTED): Promise<void> {
  await toReady(app.subject);
  await clickRestart(app.subject, false, list);
  await app.follow.close();
  app.subject.controller.close();
  app.subject.controller.completeInstallAfterDrain(() => undefined);
}

describe.each([
  ["without a version", LISTED],
  ["with a version", NEWER],
])("the start after an install that a click asked for, %s", (_name, list) => {
  it("says restart-button when the new version runs", async () => {
    const disk = createFakeRecord();
    await install(await startApp("0.18.0", disk), list);
    expect((await startApp("0.19.0", createFakeRecord())).atStart).toEqual([
      updated("restart-button"),
    ]);
  });

  it("sends nothing after a no, and a later update came from the Store", async () => {
    const disk = createFakeRecord();
    const app = await startApp("0.18.0", disk);
    await install(app, list);
    await app.subject.fake.call("install-window").answer("declined");
    expect(disk.kept()).toEqual({ downloaded: true, install: "declined" });
    expect((await startApp("0.18.0", disk)).atStart).toEqual([]);
    expect((await startApp("0.19.0", createFakeRecord())).atStart).toEqual([updated("store")]);
  });

  it.each(["failed", "limit", "started"])(
    "sends a failed install, and a late install came from the Store: %s",
    async (end) => {
      const disk = createFakeRecord();
      const app = await startApp("0.18.0", disk);
      await install(app, list);
      if (end === "failed") await app.subject.fake.call("install-window").answer("failed");
      if (end === "limit") await app.subject.advance(10 * MINUTE);
      expect(disk.kept()).toMatchObject({ install: end });
      expect((await startApp("0.18.0", disk)).atStart).toEqual([INSTALL_FAILED]);
      expect((await startApp("0.18.0", disk)).atStart).toEqual([]);
      expect((await startApp("0.19.0", createFakeRecord())).atStart).toEqual([updated("store")]);
    },
  );

  it("sends nothing when the app could not quit", async () => {
    const disk = createFakeRecord();
    const app = await startApp("0.18.0", disk, {
      requestQuit() {
        throw new Error("synthetic quit failure");
      },
    });
    await toReady(app.subject);
    await clickRestart(app.subject, false, list);
    expect(app.subject.controller.state()).toMatchObject({ notice: "not-started" });
    await app.follow.close();
    expect((await startApp("0.18.0", disk)).atStart).toEqual([]);
  });
});

it("still sends a failed install of a click after an older no", async () => {
  const disk = createFakeRecord({ downloaded: false, install: "declined" });
  const app = await startApp("0.18.0", disk);
  await install(app);
  await app.subject.fake.call("install-window").answer("failed");
  expect((await startApp("0.18.0", disk)).atStart).toEqual([INSTALL_FAILED]);
});
