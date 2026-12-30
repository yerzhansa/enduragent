import { describe, expect, it, vi } from "vitest";
import { createDesktopQuitCoordinator } from "../src/main/quit-coordinator.js";
import type { StoreUpdateMemory } from "../src/main/store-update-record.js";
import {
  clickRestart,
  createFakeRecord,
  type FakeStoreCall,
  HOUR,
  LISTED,
  MINUTE,
  openStoreApp,
  SECOND,
  settle,
  type StoreSubject,
  toPermission,
  toReady,
} from "./helpers/fake-store-updates.js";

function openWithCoordinator(
  options: { readonly drain?: () => Promise<void>; readonly quitThrows?: boolean } = {},
) {
  const exits: number[] = [];
  const relaunch = vi.fn();
  const refused = vi.fn();
  const handoffTimers = new Set<object>();
  const quit = (): string => coordinator.beforeQuit({ preventDefault: refused });
  const subject: StoreSubject = openStoreApp({
    requestQuit() {
      quit();
      if (options.quitThrows === true) throw new Error("synthetic quit failure");
    },
  });
  const coordinator = createDesktopQuitCoordinator({
    async drain() {
      subject.controller.close();
      await options.drain?.();
    },
    updateController: subject.controller,
    exit: (code) => exits.push(code),
    relaunch,
    setTimeout() {
      const handle = { unref: () => undefined };
      handoffTimers.add(handle);
      return handle;
    },
    clearTimeout: (handle) => void handoffTimers.delete(handle),
  });
  return { subject, quit, exits, relaunch, refused, handoffTimers };
}

type App = ReturnType<typeof openWithCoordinator>;

async function toInstall(app: App, allowed = false): Promise<FakeStoreCall> {
  await toReady(app.subject);
  await clickRestart(app.subject, allowed);
  if (allowed) await app.subject.fake.call("download-silent").answer("done");
  await settle();
  return app.subject.fake.call(allowed ? "install-silent" : "install-window");
}

function expectStillWaiting(app: App): void {
  expect(app.relaunch).not.toHaveBeenCalled();
  expect(app.exits).toEqual([]);
}

function expectReopenedOnce(app: App): void {
  expect(app.relaunch).toHaveBeenCalledOnce();
  expect(app.exits).toEqual([1]);
}

describe("the install after the shutdown", () => {
  it.each([true, false])("starts only when the shutdown is done, silent: %s", async (silent) => {
    let finish: () => void = () => undefined;
    const app = openWithCoordinator({ drain: () => new Promise((resolve) => (finish = resolve)) });
    await toReady(app.subject);
    await clickRestart(app.subject, silent);
    if (silent) await app.subject.fake.call("download-silent").answer("done");
    expect(app.subject.controller.isInstallRequested?.()).toBe(true);
    const names = app.subject.fake.names();
    finish();
    await settle();
    expect(app.subject.fake.names()).toEqual([
      ...names,
      silent ? "install-silent" : "install-window",
    ]);
    expect(app.subject.disk.kept()).toEqual({ downloaded: true, install: "started" });
  });

  it("is kept when the shutdown closes the controller, and refuses each quit", async () => {
    const app = openWithCoordinator();
    await toInstall(app);
    expect(app.subject.controller.isInstallRequested?.()).toBe(true);
    expect(app.quit()).toBe("draining");
    expect(app.quit()).toBe("draining");
    expect(app.refused).toHaveBeenCalledTimes(3);
    expect(app.handoffTimers.size).toBe(0);
    expectStillWaiting(app);
  });

  it("starts once, and never accepts a final quit", async () => {
    const subject = openStoreApp();
    await toReady(subject);
    await clickRestart(subject);
    subject.controller.close();
    const allowFinalQuit = vi.fn();
    expect(subject.controller.completeInstallAfterDrain(allowFinalQuit)).toBe("started");
    expect(subject.controller.completeInstallAfterDrain(allowFinalQuit)).toBe("started");
    expect(subject.fake.count("install-window")).toBe(1);
    await subject.fake.call("install-window").answer("done");
    expect(allowFinalQuit).not.toHaveBeenCalled();
  });

  it("reports a failure once, although Windows answers again", async () => {
    const subject = openStoreApp();
    await toReady(subject);
    await clickRestart(subject);
    const onInstallError = vi.fn(() => {
      throw new Error("synthetic reopening failure");
    });
    subject.controller.completeInstallAfterDrain(() => undefined, onInstallError);
    const call = subject.fake.call("install-window");
    await call.answer("failed");
    await call.answer("failed");
    await subject.advance(HOUR);
    expect(onInstallError).toHaveBeenCalledOnce();
    expect(subject.disk.kept()).toEqual({ downloaded: true, install: "failed" });
  });

  it("does not run when the shutdown failed, and the app opens again", async () => {
    const app = openWithCoordinator({
      drain: () => Promise.reject(new Error("synthetic drain failure")),
    });
    await toReady(app.subject);
    await clickRestart(app.subject);
    await settle();
    expectReopenedOnce(app);
    expect(app.subject.fake.count("install-window")).toBe(0);
    expect(app.subject.disk.kept()).toEqual({ downloaded: true, install: "started" });
  });
});

describe("an install without a click", () => {
  it.each([undefined, "failed", "limit", "started", "declined"] as const)(
    "never starts, not after a finished download and not every 6 hours, last install: %s",
    async (install) => {
      const subject = openStoreApp({
        disk: createFakeRecord({
          downloaded: false,
          ...(install === undefined ? {} : { install }),
        }),
      });
      await toReady(subject);
      expect(subject.controller.state()).toMatchObject({ status: "downloaded" });
      expect(subject.steps).toEqual([]);
      await subject.advance(18 * HOUR);
      expect(subject.controller.state()).toMatchObject({ status: "downloaded" });
      expect(subject.controller.isInstallRequested?.()).toBe(false);
      expect(subject.steps).toEqual([]);
    },
  );
});

describe("the install call when the second silent download is left out", () => {
  it.each([
    [false, "window"],
    [true, "silent"],
  ])("follows the answer of this click, silent allowed: %s", async (allowed, installCall) => {
    const app = openWithCoordinator();
    await toReady(app.subject);
    await clickRestart(app.subject, true);
    await app.subject.fake.call("download-silent").answer("failed");
    await clickRestart(app.subject, allowed);
    await settle();
    expect(app.subject.fake.count("download-silent")).toBe(2);
    expect(app.subject.controller.state()).toEqual({ status: "installing", installCall });
    expect(app.subject.fake.names().at(-1)).toBe(`install-${installCall}`);
  });
});

describe("a quit that throws after the shutdown began", () => {
  it("goes on to the install, and never ends the app for good", async () => {
    const app = openWithCoordinator({ quitThrows: true });
    await toReady(app.subject);
    await clickRestart(app.subject);
    await settle();
    expectStillWaiting(app);
    const call = app.subject.fake.call("install-window");
    expect(app.subject.logs).toEqual(["desktop-store-update quit-failed"]);
    expect(app.quit()).toBe("draining");
    expect(app.subject.disk.kept()).toEqual({ downloaded: true, install: "started" });
    await call.answer("failed");
    expectReopenedOnce(app);
    expect(app.subject.disk.kept()).toEqual({ downloaded: true, install: "failed" });
  });

  it("opens the app again when the shutdown fails too", async () => {
    const app = openWithCoordinator({
      quitThrows: true,
      drain: () => Promise.reject(new Error("synthetic drain failure")),
    });
    await toReady(app.subject);
    await clickRestart(app.subject);
    await settle();
    expectReopenedOnce(app);
    expect(app.subject.fake.count("install-window")).toBe(0);
    expect(app.subject.disk.kept()).toEqual({ downloaded: true, install: "started" });
  });
});

describe("the end of the install", () => {
  it.each([
    ["failed", "failed"],
    ["declined", "declined"],
  ])("opens the app exactly once after %s", async (outcome, install) => {
    const app = openWithCoordinator();
    const call = await toInstall(app);
    await call.answer(outcome);
    expectReopenedOnce(app);
    expect(app.subject.disk.kept()).toEqual({ downloaded: true, install });
    await app.subject.advance(HOUR);
    expectReopenedOnce(app);
    expect(app.quit()).toBe("allowed");
  });

  it("opens the app once when the install call throws or is rejected", async () => {
    const thrown = openWithCoordinator();
    await toReady(thrown.subject);
    thrown.subject.fake.throwIn("install-window");
    await clickRestart(thrown.subject);
    await settle();
    expectReopenedOnce(thrown);
    expect(thrown.subject.disk.kept()).toEqual({ downloaded: true, install: "failed" });

    const rejected = openWithCoordinator();
    await (await toInstall(rejected)).reject();
    expectReopenedOnce(rejected);
    expect(rejected.subject.disk.kept()).toEqual({ downloaded: true, install: "failed" });
  });

  it("waits for Windows after installed, and is not a failure before 10 minutes", async () => {
    const app = openWithCoordinator();
    const call = await toInstall(app, true);
    await app.subject.advance(MINUTE);
    await call.answer("done");
    expectStillWaiting(app);
    expect(app.subject.disk.kept()).toEqual({ downloaded: true, install: "started" });
    expect(app.quit()).toBe("draining");
    await app.subject.advance(9 * MINUTE - SECOND);
    expectStillWaiting(app);
    await app.subject.advance(SECOND);
    expectReopenedOnce(app);
    expect(app.subject.disk.kept()).toEqual({ downloaded: false, install: "limit" });
  });

  it("cancels after 10 minutes, not one second before, and ignores a later answer", async () => {
    const app = openWithCoordinator();
    const call = await toInstall(app);
    await app.subject.advance(10 * MINUTE - SECOND);
    expectStillWaiting(app);
    expect(call.gaveUp).toEqual([]);
    await app.subject.advance(SECOND);
    expect(call.gaveUp).toEqual(["cancel"]);
    expectReopenedOnce(app);
    expect(app.subject.disk.kept()).toEqual({ downloaded: false, install: "limit" });
    await call.answer("declined");
    expectReopenedOnce(app);
    expect(app.subject.disk.kept()).toEqual({ downloaded: false, install: "limit" });
  });
});

describe("the next start of the old version", () => {
  function openWith(memory: StoreUpdateMemory): StoreSubject {
    return openStoreApp({ disk: createFakeRecord(memory) });
  }

  it.each(["started", "failed", "limit"] as const)(
    "says that the update was not installed after %s, also after a check",
    async (install) => {
      const subject = openWith({ downloaded: true, install });
      expect(subject.controller.state()).toEqual({ status: "failed", stage: "install" });
      await subject.advance(MINUTE);
      expect(subject.controller.state()).toEqual({ status: "checking" });
      await subject.fake.call("list").answer({ kind: "failed" });
      expect(subject.controller.state()).toEqual({ status: "failed", stage: "check" });
      await subject.advance(6 * HOUR);
      await subject.fake.call("list").answer(LISTED);
      expect(subject.controller.state()).toEqual({
        status: "downloaded",
        notice: "not-installed",
        store: true,
      });
      expect(subject.disk.kept()).toEqual({ downloaded: true, install });
    },
  );

  it("says nothing after a no", async () => {
    const subject = openWith({ downloaded: true, install: "declined" });
    expect(subject.controller.state()).toEqual({ status: "idle" });
    await subject.advance(MINUTE);
    await subject.fake.call("list").answer(LISTED);
    expect(subject.controller.state()).toEqual({ status: "downloaded", store: true });
  });

  it("keeps the text over a silent download, until a click", async () => {
    const subject = openWith({ downloaded: false, install: "limit" });
    await subject.advance(MINUTE);
    await subject.fake.call("list").answer(LISTED);
    await subject.fake.call("silent-allowed").answer(true);
    await subject.fake.call("download-silent").answer("failed");
    expect(subject.controller.state()).toEqual({ status: "available", notice: "not-installed" });
    subject.download();
    expect(subject.controller.state()).toEqual({ status: "asking-store" });
    expect(subject.disk.kept()).toEqual({ downloaded: false });
  });

  it("forgets the failed install after a click on Restart to update", async () => {
    const subject = openWith({ downloaded: true, install: "failed" });
    await subject.advance(MINUTE);
    await subject.fake.call("list").answer(LISTED);
    subject.restart();
    expect(subject.disk.kept()).toEqual({ downloaded: true });
  });

  it("forgets everything after an empty list", async () => {
    const subject = openWith({ downloaded: true, install: "failed" });
    await subject.advance(MINUTE);
    await subject.fake.call("list").answer({ kind: "empty" });
    expect(subject.controller.state()).toEqual({ status: "current" });
    expect(subject.disk.kept()).toEqual({ downloaded: false });
  });

  it("forgets the texts that are not on disk", async () => {
    const subject = openStoreApp();
    await (await toPermission(subject)).answer("failed");
    const next = openStoreApp({ disk: subject.disk });
    expect(next.controller.state()).toEqual({ status: "idle" });
  });
});
