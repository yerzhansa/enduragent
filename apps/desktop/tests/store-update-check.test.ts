import { describe, expect, it, vi } from "vitest";
import {
  createFakeRecord,
  HOUR,
  LISTED,
  MINUTE,
  NEWER,
  openStoreApp,
  SECOND,
  settle,
  toAvailable,
  toPermission,
  toReady,
  toSilentDownload,
} from "./helpers/fake-store-updates.js";

describe("when the app asks the Store", () => {
  it("asks 60 seconds after the start, not one second before", async () => {
    const subject = openStoreApp();
    await subject.advance(MINUTE - SECOND);
    expect(subject.fake.names()).toEqual([]);
    await subject.advance(SECOND);
    expect(subject.fake.names()).toEqual(["list"]);
    expect(subject.controller.state()).toEqual({ status: "checking" });
  });

  it("asks nothing by itself before start() was called", async () => {
    const subject = openStoreApp({ start: false });
    await subject.advance(2 * MINUTE);
    expect(subject.fake.names()).toEqual([]);
    void subject.controller.start();
    void subject.controller.start();
    expect(subject.fake.names()).toEqual(["list"]);
  });

  it("asks every 6 hours, not one second before", async () => {
    const subject = openStoreApp();
    await subject.advance(MINUTE);
    await subject.fake.call("list").answer({ kind: "empty" });
    expect(subject.controller.state()).toEqual({ status: "current" });
    await subject.advance(6 * HOUR - SECOND);
    expect(subject.fake.count("list")).toBe(1);
    await subject.advance(SECOND);
    expect(subject.fake.count("list")).toBe(2);
    await subject.fake.call("list").answer({ kind: "empty" });
    await subject.advance(6 * HOUR);
    expect(subject.fake.count("list")).toBe(3);
  });

  it("lets a click check at once, and answers when that check has ended", async () => {
    const subject = openStoreApp();
    const first = subject.controller.check();
    const second = subject.controller.check();
    expect(subject.fake.names()).toEqual(["list"]);
    const ended = vi.fn();
    void first.then(ended);
    await settle();
    expect(ended).not.toHaveBeenCalled();
    await subject.fake.call("list").answer({ kind: "empty" });
    await expect(first).resolves.toEqual({ status: "current" });
    await expect(second).resolves.toEqual({ status: "current" });
  });

  it("does not ask during a download, or while the update is ready", async () => {
    const downloading = openStoreApp();
    const download = await toSilentDownload(downloading);
    const calls = downloading.fake.names().length;
    await downloading.controller.check();
    expect(downloading.fake.names()).toHaveLength(calls);
    await download.answer("done");
    await downloading.controller.check();
    await downloading.advance(12 * HOUR);
    expect(downloading.fake.names()).toHaveLength(calls);
    expect(downloading.controller.state()).toEqual({ status: "downloaded", store: true });
  });

  it("registers for a restart at the start, and goes on when Windows refuses", async () => {
    const subject = openStoreApp({ start: false });
    subject.fake.refuseRegistration();
    await expect(subject.controller.start()).resolves.toBeUndefined();
    expect(subject.fake.registrations()).toBe(1);
    await subject.advance(MINUTE);
    expect(subject.fake.names()).toEqual(["list"]);
  });
});

describe("what the Store answers", () => {
  it.each([
    ["an empty list", { kind: "empty" }, { status: "current" }],
    ["no Store", { kind: "no-store" }, { status: "store-managed" }],
    ["an error", { kind: "failed" }, { status: "failed", stage: "check" }],
  ])("shows %s and asks again after 6 hours", async (_name, answer, state) => {
    const subject = openStoreApp();
    await subject.advance(MINUTE);
    await subject.fake.call("list").answer(answer);
    expect(subject.controller.state()).toEqual(state);
    await subject.advance(6 * HOUR);
    expect(subject.fake.count("list")).toBe(2);
  });

  it("keeps the Store text during a check after no Store", async () => {
    const subject = openStoreApp();
    await subject.advance(MINUTE);
    await subject.fake.call("list").answer({ kind: "no-store" });
    await subject.advance(6 * HOUR);
    expect(subject.controller.state()).toEqual({ status: "store-managed" });
    await subject.fake.call("list").answer({ kind: "empty" });
    expect(subject.controller.state()).toEqual({ status: "current" });
  });

  it("downloads without a click when Windows allows it", async () => {
    const subject = openStoreApp();
    const download = await toSilentDownload(subject);
    expect(download.update).toBe(LISTED);
    expect(subject.controller.state()).toEqual({ status: "downloading" });
  });

  it.each([false, "failed"])("shows the button when silent downloads are %s", async (allowed) => {
    const subject = openStoreApp();
    await subject.advance(MINUTE);
    await subject.fake.call("list").answer(NEWER);
    await subject.fake.call("silent-allowed").answer(allowed);
    expect(subject.controller.state()).toEqual({ status: "available", version: "0.19.0" });
    expect(subject.fake.names()).toEqual(["list", "silent-allowed"]);
  });

  it("goes directly to the ready update when a finished download was kept", async () => {
    const subject = openStoreApp({ disk: createFakeRecord({ downloaded: true }) });
    await subject.advance(MINUTE);
    await subject.fake.call("list").answer(LISTED);
    expect(subject.controller.state()).toEqual({ status: "downloaded", store: true });
    expect(subject.fake.names()).toEqual(["list"]);
  });

  it("keeps a finished download after no Store, and forgets it after an empty list", async () => {
    const subject = openStoreApp({ disk: createFakeRecord({ downloaded: true }) });
    await subject.advance(MINUTE);
    await subject.fake.call("list").answer({ kind: "no-store" });
    expect(subject.disk.kept()).toEqual({ downloaded: true });
    await subject.advance(6 * HOUR);
    await subject.fake.call("list").answer({ kind: "empty" });
    expect(subject.disk.kept()).toEqual({ downloaded: false });
  });
});

describe("a check while Download update shows", () => {
  it.each([
    ["an error", { kind: "failed" }],
    ["no Store", { kind: "no-store" }],
  ])("changes nothing after %s", async (_name, answer) => {
    const subject = openStoreApp();
    await toAvailable(subject);
    const seen = subject.states.length;
    await subject.advance(6 * HOUR);
    await subject.fake.call("list").answer(answer);
    expect(subject.controller.state()).toEqual({ status: "available" });
    expect(subject.states).toHaveLength(seen);
  });

  it("still says that the download failed while the next check has no answer", async () => {
    const subject = openStoreApp();
    await (await toPermission(subject)).answer("failed");
    const failed = { status: "available", notice: "download-failed" };
    expect(subject.controller.state()).toEqual(failed);
    const calls = subject.fake.names().length;
    await subject.advance(6 * HOUR);
    expect(subject.fake.names().slice(calls)).toEqual(["list"]);
    expect(subject.controller.state()).toEqual(failed);
    expect(subject.states.at(-1)).toEqual(failed);
  });

  it("starts the silent download when Windows allows it now", async () => {
    const subject = openStoreApp();
    await toAvailable(subject);
    await subject.advance(6 * HOUR);
    await subject.fake.call("list").answer(LISTED);
    expect(subject.controller.state()).toEqual({ status: "available" });
    await subject.fake.call("silent-allowed").answer(true);
    expect(subject.controller.state()).toEqual({ status: "downloading" });
  });

  it("takes the button away after an empty list", async () => {
    const subject = openStoreApp();
    await toAvailable(subject);
    await subject.advance(6 * HOUR);
    await subject.fake.call("list").answer({ kind: "empty" });
    expect(subject.controller.state()).toEqual({ status: "current" });
  });
});

describe("the limit of a question", () => {
  it("ends the first question after 2 minutes, not one second before", async () => {
    const subject = openStoreApp();
    await subject.advance(MINUTE);
    const list = subject.fake.call("list");
    await subject.advance(2 * MINUTE - SECOND);
    expect(subject.controller.state()).toEqual({ status: "checking" });
    await subject.advance(SECOND);
    expect(list.gaveUp).toEqual(["cancel"]);
    expect(subject.controller.state()).toEqual({ status: "failed", stage: "check" });
  });

  it("ignores a list that comes after the limit", async () => {
    const subject = openStoreApp();
    await subject.advance(MINUTE);
    const late = subject.fake.call("list");
    await subject.advance(2 * MINUTE);
    await late.answer(LISTED);
    expect(subject.controller.state()).toEqual({ status: "failed", stage: "check" });
    void subject.controller.check();
    await late.answer(LISTED);
    expect(subject.controller.state()).toEqual({ status: "checking" });
    expect(subject.fake.names()).toEqual(["list", "list"]);
  });

  it("shows the button when the question for silent downloads takes 2 minutes", async () => {
    const subject = openStoreApp();
    await subject.advance(MINUTE);
    await subject.fake.call("list").answer(LISTED);
    const allowed = subject.fake.call("silent-allowed");
    await subject.advance(2 * MINUTE - SECOND);
    expect(subject.controller.state()).toEqual({ status: "checking" });
    await subject.advance(SECOND);
    expect(allowed.gaveUp).toEqual(["cancel"]);
    expect(subject.controller.state()).toEqual({ status: "available" });
    await allowed.answer(true);
    expect(subject.controller.state()).toEqual({ status: "available" });
  });

  it("keeps the button when a later check takes 2 minutes", async () => {
    const subject = openStoreApp();
    await toAvailable(subject);
    await subject.advance(6 * HOUR);
    await subject.advance(2 * MINUTE);
    expect(subject.controller.state()).toEqual({ status: "available" });
  });
});

describe("errors in the controller and its listeners", () => {
  it.each([
    ["list", { status: "failed", stage: "check" }],
    ["silent-allowed", { status: "failed", stage: "check" }],
  ])("ends a check that throws in %s, and can check again", async (name, state) => {
    const subject = openStoreApp();
    subject.fake.throwIn(name);
    const checked = subject.controller.check();
    if (name !== "list") await subject.fake.call("list").answer(LISTED);
    await expect(checked).resolves.toEqual(state);
    subject.fake.stopThrowing();
    void subject.controller.check();
    expect(subject.controller.state()).toEqual({ status: "checking" });
  });

  it("ends a check whose question is rejected", async () => {
    const subject = openStoreApp();
    void subject.controller.check();
    await subject.fake.call("list").reject();
    expect(subject.controller.state()).toEqual({ status: "failed", stage: "check" });
  });

  it("goes on when a listener throws, and stops telling one that left", async () => {
    const subject = openStoreApp();
    subject.controller.subscribe(() => {
      throw new Error("synthetic listener failure");
    });
    const listener = vi.fn();
    const leave = subject.controller.subscribe(listener);
    void subject.controller.check();
    expect(listener).toHaveBeenCalledExactlyOnceWith({ status: "checking" });
    leave();
    await subject.fake.call("list").answer({ kind: "empty" });
    expect(listener).toHaveBeenCalledOnce();
    expect(subject.controller.state()).toEqual({ status: "current" });
  });
});

describe("closing the app", () => {
  it("cancels a running question, ends the check and leaves no timer", async () => {
    const subject = openStoreApp();
    const checked = subject.controller.check();
    const list = subject.fake.call("list");
    subject.controller.close();
    subject.controller.close();
    await expect(checked).resolves.toEqual({ status: "checking" });
    expect(list.gaveUp).toEqual(["cancel"]);
    expect(subject.waiting()).toBe(0);
    await list.answer(LISTED);
    expect(subject.fake.names()).toEqual(["list"]);
  });

  it("does nothing after it", async () => {
    const subject = openStoreApp();
    await toReady(subject);
    const calls = subject.fake.names().length;
    subject.controller.close();
    subject.restart();
    subject.download();
    await subject.controller.check();
    await subject.controller.start();
    subject.controller.subscribe(() => undefined)();
    expect(subject.fake.names()).toHaveLength(calls);
    expect(subject.controller.isInstallRequested?.()).toBe(false);
  });
});
