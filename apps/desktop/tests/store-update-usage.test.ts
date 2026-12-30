import { describe, expect, it } from "vitest";
import type { DesktopUpdateState } from "../src/main/update-state-machine.js";
import {
  followDesktopUpdateUsage,
  type DesktopUpdateUsageEvent,
} from "../src/main/update-usage.js";
import {
  clickRestart,
  createFakeRecord,
  HOUR,
  LISTED,
  MINUTE,
  NEWER,
  openStoreApp,
  type StoreSubject,
  toAvailable,
  toPermission,
  toReady,
  toSilentDownload,
} from "./helpers/fake-store-updates.js";

const NO_STORE = { kind: "no-store" };
const EMPTY = { kind: "empty" };
const FAILED = { kind: "failed" };

const checked = (result: "available" | "current" | "failed", trigger = "auto") => ({
  name: "update_check_finished",
  properties: { trigger, result },
});
const failed = (stage: "check" | "download") => ({
  name: "update_failed",
  properties: { stage, outcome: "failed" },
});
const DOWNLOADED = { name: "update_downloaded", properties: {} };
const NEWER_DOWNLOADED = { name: "update_downloaded", properties: { to_version: "0.19.0" } };

function follow(subject: StoreSubject) {
  const events: DesktopUpdateUsageEvent[] = [];
  const clicks: string[] = [];
  const followed = followDesktopUpdateUsage({
    controller: subject.controller,
    record: (event) => events.push(event),
    expectUpdate: (toVersion, how) => clicks.push(`${how} ${toVersion}`),
    storeClick: {
      remember: () => clicks.push("remember"),
      forget: () => clicks.push("forget"),
    },
    installsOnQuit: false,
  });
  return {
    clicks,
    controller: followed.controller,
    take: () => events.splice(0) as unknown[],
  };
}

function open(options: Parameters<typeof openStoreApp>[0] = {}) {
  const subject = openStoreApp(options);
  return { subject, usage: follow(subject) };
}

const status = (subject: StoreSubject): DesktopUpdateState["status"] =>
  subject.controller.state().status;

describe("the end of a check of the Store", () => {
  it("found an update that needs a click", async () => {
    const { subject, usage } = open();
    await toAvailable(subject);
    expect(status(subject)).toBe("available");
    expect(usage.take()).toEqual([checked("available")]);
  });

  it("found an update that downloads by itself", async () => {
    const { subject, usage } = open();
    await toSilentDownload(subject);
    expect(status(subject)).toBe("downloading");
    expect(usage.take()).toEqual([checked("available")]);
  });

  it("found the update that was downloaded in an earlier run, which is no new download", async () => {
    const { subject, usage } = open({ disk: createFakeRecord({ downloaded: true }) });
    await subject.advance(MINUTE);
    await subject.fake.call("list").answer(NEWER);
    expect(subject.controller.state()).toEqual({
      status: "downloaded",
      version: "0.19.0",
      store: true,
    });
    expect(usage.take()).toEqual([checked("available")]);
  });

  it("found nothing", async () => {
    const { subject, usage } = open();
    await subject.advance(MINUTE);
    await subject.fake.call("list").answer(EMPTY);
    expect(usage.take()).toEqual([checked("current")]);
  });

  it("failed, with its stage", async () => {
    const { subject, usage } = open();
    await subject.advance(MINUTE);
    await subject.fake.call("list").answer(FAILED);
    expect(usage.take()).toEqual([checked("failed"), failed("check")]);
  });

  it("is manual after a click in Settings, and only then", async () => {
    const { subject, usage } = open();
    const checking = usage.controller.check();
    await subject.fake.call("list").answer(EMPTY);
    await checking;
    await subject.advance(MINUTE);
    await subject.fake.call("list").answer(EMPTY);
    expect(usage.take()).toEqual([checked("current", "manual"), checked("current")]);
  });
});

describe("an install where Store calls cannot run", () => {
  it("sends nothing, also not for the next check with the same answer", async () => {
    const { subject, usage } = open();
    await subject.advance(MINUTE);
    await subject.fake.call("list").answer(NO_STORE);
    expect(status(subject)).toBe("store-managed");
    await subject.advance(6 * HOUR);
    await subject.fake.call("list").answer(NO_STORE);
    expect(status(subject)).toBe("store-managed");
    expect(usage.take()).toEqual([]);
  });

  it.each([
    ["nothing", EMPTY, undefined, false, [checked("current")]],
    ["an error", FAILED, undefined, false, [checked("failed"), failed("check")]],
    ["an update that needs a click", LISTED, false, false, [checked("available")]],
    ["an update that downloads by itself", LISTED, true, false, [checked("available")]],
    ["an update that was downloaded before", LISTED, undefined, true, [checked("available")]],
  ])("sends the end of a later check that finds %s", async (_name, list, silent, kept, events) => {
    const { subject, usage } = open({ disk: createFakeRecord({ downloaded: kept }) });
    await subject.advance(MINUTE);
    await subject.fake.call("list").answer(NO_STORE);
    await subject.advance(6 * HOUR);
    await subject.fake.call("list").answer(list);
    if (silent !== undefined) await subject.fake.call("silent-allowed").answer(silent);
    expect(status(subject)).not.toBe("store-managed");
    expect(usage.take()).toEqual(events);
  });
});

describe("the end of a Store download", () => {
  it("is a download without a version, and the field is absent", async () => {
    const { subject, usage } = open();
    await toReady(subject);
    const events = usage.take();
    expect(events).toEqual([checked("available"), DOWNLOADED]);
    expect(events.at(-1)).toHaveProperty("properties", {});
    expect(Object.keys((events.at(-1) as typeof DOWNLOADED).properties)).toEqual([]);
  });

  it("is a download with the version that the Store gave", async () => {
    const { subject, usage } = open();
    await subject.advance(MINUTE);
    await subject.fake.call("list").answer(NEWER);
    await subject.fake.call("silent-allowed").answer(true);
    await subject.fake.call("download-silent").answer("done");
    expect(usage.take()).toEqual([checked("available"), NEWER_DOWNLOADED]);
  });

  it.each([true, false])("after a click is a download too, with reports: %s", async (reported) => {
    const { subject, usage } = open();
    const download = await toPermission(subject);
    usage.take();
    if (reported) download.report({ step: "downloading" });
    expect(status(subject)).toBe(reported ? "downloading" : "asking-permission");
    await download.answer("done");
    expect(usage.take()).toEqual([DOWNLOADED]);
  });

  it("is a failure when a silent download failed, also over an older text", async () => {
    for (const install of [undefined, "failed"] as const) {
      const { subject, usage } = open({
        disk: createFakeRecord({
          downloaded: false,
          ...(install === undefined ? {} : { install }),
        }),
      });
      const download = await toSilentDownload(subject);
      usage.take();
      await download.answer("failed");
      expect(status(subject)).toBe("available");
      expect(usage.take()).toEqual([failed("download")]);
    }
  });

  it.each([true, false])("after a click can fail, with reports: %s", async (reported) => {
    const { subject, usage } = open();
    const download = await toPermission(subject);
    usage.take();
    if (reported) download.report({ step: "downloading" });
    await download.answer("failed");
    expect(subject.controller.state()).toEqual({ status: "available", notice: "download-failed" });
    expect(usage.take()).toEqual([failed("download")]);
  });

  it.each([true, false])("sends nothing after a no, with reports: %s", async (reported) => {
    const { subject, usage } = open();
    const download = await toPermission(subject);
    usage.take();
    if (reported) download.report({ step: "downloading" });
    await download.answer("declined");
    expect(subject.controller.state()).toEqual({ status: "available" });
    expect(usage.take()).toEqual([]);
  });

  it("sends nothing when nobody answers the permission window", async () => {
    const { subject, usage } = open();
    await toPermission(subject);
    usage.take();
    await subject.advance(HOUR);
    expect(subject.controller.state()).toEqual({ status: "available" });
    expect(usage.take()).toEqual([]);
  });
});

describe("a click that ends without an update", () => {
  it.each([FAILED, NO_STORE])("on Download update sends nothing after %j", async (answer) => {
    const { subject, usage } = open();
    await toAvailable(subject);
    usage.take();
    subject.download();
    await subject.fake.call("list").answer(answer);
    expect(subject.controller.state()).toEqual({ status: "available", notice: "not-started" });
    expect(usage.take()).toEqual([]);
  });

  it.each([FAILED, NO_STORE])("on Restart to update sends nothing after %j", async (answer) => {
    const { subject, usage } = open();
    await toReady(subject);
    usage.take();
    subject.restart();
    await subject.fake.call("list").answer(answer);
    expect(subject.controller.state()).toEqual({
      status: "downloaded",
      notice: "not-started",
      store: true,
    });
    expect(usage.take()).toEqual([]);
    expect(usage.clicks).toEqual([]);
  });

  it("sends no check when the Store has nothing any more", async () => {
    const restart = open();
    await toReady(restart.subject);
    restart.usage.take();
    restart.subject.restart();
    await restart.subject.fake.call("list").answer(EMPTY);
    expect(status(restart.subject)).toBe("current");
    expect(restart.usage.take()).toEqual([]);

    const download = open();
    await toAvailable(download.subject);
    download.usage.take();
    download.subject.download();
    await download.subject.fake.call("list").answer(EMPTY);
    expect(status(download.subject)).toBe("current");
    expect(download.usage.take()).toEqual([]);
  });
});

describe("a check while the button shows", () => {
  it.each([
    ["nothing", EMPTY, undefined, "current"],
    ["an error", FAILED, undefined, "available"],
    ["a new version", NEWER, false, "available"],
    ["an update that may download by itself", LISTED, true, "downloading"],
  ])("sends nothing after %s", async (_name, list, silent, next) => {
    const { subject, usage } = open();
    await toAvailable(subject);
    usage.take();
    await subject.advance(6 * HOUR);
    await subject.fake.call("list").answer(list);
    if (silent !== undefined) await subject.fake.call("silent-allowed").answer(silent);
    expect(status(subject)).toBe(next);
    expect(usage.take()).toEqual([]);
  });
});

describe("a click on Restart to update", () => {
  it("is remembered when the shutdown starts, not before, also without a version", async () => {
    const { subject, usage } = open();
    await toReady(subject);
    usage.take();
    subject.restart();
    await subject.fake.call("list").answer(LISTED);
    expect(usage.clicks).toEqual([]);
    await subject.fake.call("silent-allowed").answer(false);
    expect(status(subject)).toBe("installing");
    expect(usage.clicks).toEqual(["remember"]);
    expect(usage.take()).toEqual([]);
  });

  it("is remembered with the version that the Store gave", async () => {
    const { subject, usage } = open();
    await toReady(subject);
    await clickRestart(subject, false, NEWER);
    expect(usage.clicks).toEqual(["restart-button 0.19.0"]);
  });

  it("can start a download, which then ends as one", async () => {
    const { subject, usage } = open();
    await toReady(subject);
    usage.take();
    await clickRestart(subject, true);
    subject.fake.call("download-silent").report({ step: "downloading" });
    expect(status(subject)).toBe("downloading");
    expect(usage.take()).toEqual([]);
    await subject.fake.call("download-silent").answer("done");
    expect(usage.take()).toEqual([DOWNLOADED]);
    expect(usage.clicks).toEqual([]);
  });

  it.each([LISTED, NEWER])("is forgotten when the app cannot quit: %j", async (list) => {
    const { subject, usage } = open({
      requestQuit() {
        throw new Error("synthetic quit failure");
      },
    });
    await toReady(subject);
    usage.take();
    await clickRestart(subject, false, list);
    expect(subject.controller.state()).toMatchObject({
      status: "downloaded",
      notice: "not-started",
    });
    expect(usage.clicks.at(-1)).toBe("forget");
    expect(usage.clicks).toHaveLength(2);
    expect(usage.take()).toEqual([]);
  });
});

describe("new content under the same status", () => {
  const progress = { percent: 1, transferredBytes: 1, totalBytes: 100, bytesPerSecond: 1 };

  it.each<[DesktopUpdateState, DesktopUpdateState]>([
    [{ status: "downloading" }, { status: "downloading", progress }],
    [{ status: "available" }, { status: "available", notice: "download-failed" }],
    [{ status: "downloaded" }, { status: "downloaded", version: "0.19.0" }],
    [{ status: "downloaded" }, { status: "downloaded", notice: "not-installed" }],
    [
      { status: "failed", stage: "download" },
      { status: "failed", stage: "check" },
    ],
    [
      { status: "installing", installCall: "silent" },
      { status: "installing", installCall: "window" },
    ],
  ])("sends and remembers nothing: %j, then %j", (first, second) => {
    const subject = openStoreApp({ start: false });
    let publish: (state: DesktopUpdateState) => void = () => undefined;
    const usage = follow({
      ...subject,
      controller: {
        ...subject.controller,
        state: () => first,
        subscribe(listener) {
          publish = listener;
          return () => undefined;
        },
      },
    });
    publish(second);
    expect(usage.take()).toEqual([]);
    expect(usage.clicks).toEqual([]);
  });
});
