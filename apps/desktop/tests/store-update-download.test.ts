import { describe, expect, it } from "vitest";
import {
  type FakeStoreCall,
  HOUR,
  LISTED,
  MINUTE,
  NEWER,
  openStoreApp,
  SECOND,
  type StoreSubject,
  toAvailable,
  toPermission,
  toSilentDownload,
} from "./helpers/fake-store-updates.js";

const MB = 1_048_576;

describe("a click on Download update", () => {
  it("asks for a new list, then for the permission, and downloads", async () => {
    const subject = openStoreApp();
    await toAvailable(subject);
    expect(subject.download()).toEqual({ status: "asking-store" });
    await subject.fake.call("list").answer(NEWER);
    expect(subject.controller.state()).toEqual({ status: "asking-permission", version: "0.19.0" });
    const download = subject.fake.call("download-window");
    expect(download.update).toBe(NEWER);
    download.report({ step: "downloading" });
    expect(subject.controller.state()).toEqual({
      status: "downloading",
      version: "0.19.0",
      afterClick: true,
    });
    await download.answer("done");
    expect(subject.controller.state()).toEqual({
      status: "downloaded",
      version: "0.19.0",
      store: true,
    });
    expect(subject.disk.kept()).toEqual({ downloaded: true });
    expect(subject.steps).toEqual([]);
  });

  it.each([
    ["an empty list", { kind: "empty" }, { status: "current" }],
    ["no Store", { kind: "no-store" }, { status: "available", notice: "not-started" }],
    ["an error", { kind: "failed" }, { status: "available", notice: "not-started" }],
  ])("ends after %s", async (_name, answer, state) => {
    const subject = openStoreApp();
    await toAvailable(subject);
    subject.download();
    await subject.fake.call("list").answer(answer);
    expect(subject.controller.state()).toEqual(state);
  });

  it("does nothing while there is no such button", async () => {
    const subject = openStoreApp();
    expect(subject.download()).toEqual({ status: "idle" });
    await toSilentDownload(subject);
    const calls = subject.fake.names().length;
    expect(subject.download()).toEqual({ status: "downloading" });
    expect(subject.restart()).toEqual({ status: "downloading" });
    expect(subject.fake.names()).toHaveLength(calls);
  });

  it("takes over the running question of a check, and its limit", async () => {
    const subject = openStoreApp();
    await toAvailable(subject);
    await subject.advance(6 * HOUR);
    const list = subject.fake.call("list");
    await subject.advance(MINUTE);
    expect(subject.download()).toEqual({ status: "asking-store" });
    expect(subject.fake.count("list")).toBe(2);
    await subject.advance(MINUTE - SECOND);
    expect(subject.controller.state()).toEqual({ status: "asking-store" });
    await subject.advance(SECOND);
    expect(list.gaveUp).toEqual(["cancel"]);
    expect(subject.controller.state()).toEqual({ status: "available", notice: "not-started" });
  });

  it("uses the list that a check already has, and no silent download starts over it", async () => {
    const subject = openStoreApp();
    await toAvailable(subject);
    await subject.advance(6 * HOUR);
    await subject.fake.call("list").answer(NEWER);
    const allowed = subject.fake.call("silent-allowed");
    expect(subject.download()).toEqual({ status: "asking-permission", version: "0.19.0" });
    expect(allowed.gaveUp).toEqual(["cancel"]);
    expect(subject.fake.count("list")).toBe(2);
    expect(subject.fake.call("download-window").update).toBe(NEWER);
    await allowed.answer(true);
    expect(subject.controller.state()).toEqual({ status: "asking-permission", version: "0.19.0" });
    expect(subject.fake.count("download-silent")).toBe(0);
  });

  it("takes over a list whose answer is on its way", async () => {
    const subject = openStoreApp();
    await toAvailable(subject);
    await subject.advance(6 * HOUR);
    const answered = subject.fake.call("list").answer(NEWER);
    subject.download();
    await answered;
    expect(subject.controller.state()).toEqual({ status: "asking-permission", version: "0.19.0" });
    expect(subject.fake.count("silent-allowed")).toBe(1);
  });
});

describe("the end of a download", () => {
  it("is ready without any progress report when Windows already has the update", async () => {
    const subject = openStoreApp();
    const download = await toPermission(subject);
    await download.answer("done");
    expect(subject.controller.state()).toEqual({ status: "downloaded", store: true });
    expect(subject.disk.kept()).toEqual({ downloaded: true });
  });

  it("shows only the button again after a no", async () => {
    const subject = openStoreApp();
    const download = await toPermission(subject);
    await download.answer("declined");
    expect(subject.controller.state()).toEqual({ status: "available" });
    expect(subject.disk.kept()).toEqual({ downloaded: false });
  });

  it.each([true, false])("says that it failed after a click, reports: %s", async (reported) => {
    const subject = openStoreApp();
    const download = await toPermission(subject);
    if (reported) download.report({ step: "downloading" });
    await download.answer("failed");
    expect(subject.controller.state()).toEqual({ status: "available", notice: "download-failed" });
    expect(subject.disk.kept()).toEqual({ downloaded: false });
    expect(subject.download()).toEqual({ status: "asking-store" });
  });

  it("says nothing when a silent download failed", async () => {
    const subject = openStoreApp();
    const download = await toSilentDownload(subject);
    await download.answer("failed");
    expect(subject.controller.state()).toEqual({ status: "available" });
    expect(subject.disk.kept()).toEqual({ downloaded: false });
  });

  it("clears the text of a failed download when a silent one starts", async () => {
    const subject = openStoreApp();
    const download = await toPermission(subject);
    await download.answer("failed");
    await subject.advance(6 * HOUR);
    await subject.fake.call("list").answer(LISTED);
    await subject.fake.call("silent-allowed").answer(true);
    await subject.fake.call("download-silent").answer("failed");
    expect(subject.controller.state()).toEqual({ status: "available" });
  });
});

describe("the memory of a silent download that failed", () => {
  async function afterFailedSilentDownload(): Promise<StoreSubject> {
    const subject = openStoreApp();
    const download = await toSilentDownload(subject);
    await download.answer("failed");
    return subject;
  }

  async function nextCheck(subject: StoreSubject): Promise<FakeStoreCall> {
    const asked = subject.fake.count("list");
    for (let minute = 0; minute < 360 && subject.fake.count("list") === asked; minute += 1) {
      await subject.advance(MINUTE);
    }
    expect(subject.fake.count("list")).toBe(asked + 1);
    return subject.fake.call("list");
  }

  async function expectNoSilentDownload(subject: StoreSubject): Promise<void> {
    const list = await nextCheck(subject);
    await list.answer(LISTED);
    expect(subject.controller.state().status).toBe("available");
    expect(subject.fake.count("download-silent")).toBe(1);
    expect(subject.fake.count("silent-allowed")).toBe(1);
  }

  it("stops the next silent download", async () => {
    await expectNoSilentDownload(await afterFailedSilentDownload());
  });

  it.each([
    ["2 minutes without a report", 2 * MINUTE, undefined],
    ["60 minutes in total", HOUR, { step: "deploying" }],
  ] as const)("is made by %s too", async (_name, limit, report) => {
    const subject = openStoreApp();
    const download = await toSilentDownload(subject);
    if (report !== undefined) download.report(report);
    await subject.advance(limit);
    expect(download.gaveUp).toEqual(["cancel"]);
    await expectNoSilentDownload(subject);
  });

  it.each([
    ["a failed check", { kind: "failed" }],
    ["no Store", { kind: "no-store" }],
  ])("stays after %s", async (_name, answer) => {
    const subject = await afterFailedSilentDownload();
    const list = await nextCheck(subject);
    await list.answer(answer);
    await expectNoSilentDownload(subject);
  });

  it.each(["declined", "failed"])("stays after a permission download that %s", async (outcome) => {
    const subject = await afterFailedSilentDownload();
    subject.download();
    await subject.fake.call("list").answer(LISTED);
    const download = subject.fake.call("download-window");
    if (outcome === "failed") download.report({ step: "downloading" });
    await download.answer(outcome);
    await expectNoSilentDownload(subject);
  });

  it("stays after a permission window of 60 minutes", async () => {
    const subject = await afterFailedSilentDownload();
    subject.download();
    await subject.fake.call("list").answer(LISTED);
    await subject.advance(HOUR);
    await expectNoSilentDownload(subject);
  });

  it("goes after an empty list", async () => {
    const subject = await afterFailedSilentDownload();
    const list = await nextCheck(subject);
    await list.answer({ kind: "empty" });
    await (await nextCheck(subject)).answer(LISTED);
    await subject.fake.call("silent-allowed").answer(false);
    await (await nextCheck(subject)).answer(LISTED);
    await subject.fake.call("silent-allowed").answer(true);
    expect(subject.fake.count("download-silent")).toBe(2);
  });

  it("is not made by a permission download that failed", async () => {
    const subject = openStoreApp();
    const download = await toPermission(subject);
    await download.answer("failed");
    const list = await nextCheck(subject);
    await list.answer(LISTED);
    await subject.fake.call("silent-allowed").answer(true);
    expect(subject.fake.count("download-silent")).toBe(1);
  });
});

describe("the progress of a download", () => {
  it("shows percent, bytes and speed, at most four times in a second", async () => {
    const subject = openStoreApp();
    const download = await toSilentDownload(subject);
    download.report({ step: "downloading", downloadedBytes: 0, packageBytes: 100 * MB });
    expect(subject.controller.state()).toEqual({ status: "downloading" });
    await subject.advance(SECOND);
    download.report({ step: "downloading", downloadedBytes: 10 * MB, packageBytes: 100 * MB });
    const first = {
      status: "downloading",
      progress: {
        percent: 10,
        transferredBytes: 10 * MB,
        totalBytes: 100 * MB,
        bytesPerSecond: 10 * MB,
      },
    };
    expect(subject.controller.state()).toEqual(first);
    await subject.advance(100);
    download.report({ step: "downloading", downloadedBytes: 11 * MB, packageBytes: 100 * MB });
    expect(subject.controller.state()).toEqual(first);
    await subject.advance(900);
    download.report({ step: "downloading", downloadedBytes: 30 * MB, packageBytes: 100 * MB });
    expect(subject.controller.state()).toEqual({
      status: "downloading",
      progress: {
        percent: 30,
        transferredBytes: 30 * MB,
        totalBytes: 100 * MB,
        bytesPerSecond: 15 * MB,
      },
    });
  });

  it.each([
    ["less than half a byte", { downloadedBytes: 0.1, packageBytes: 0.2 }],
    ["more bytes than a number can count", { downloadedBytes: 100, packageBytes: 2 ** 53 }],
  ])("keeps its last number when Windows reports a size of %s", async (_name, impossible) => {
    const subject = openStoreApp();
    const download = await toSilentDownload(subject);
    download.report({ step: "downloading", downloadedBytes: 150, packageBytes: 300 });
    const shown = subject.controller.state();
    expect(shown).toMatchObject({ progress: { percent: 50, totalBytes: 300 } });
    await subject.advance(SECOND);
    download.report({ step: "downloading", ...impossible });
    expect(subject.controller.state()).toEqual(shown);
    expect(subject.states.at(-1)).toEqual(shown);
    await subject.advance(SECOND);
    download.report({ step: "downloading", downloadedBytes: 180, packageBytes: 300 });
    expect(subject.states.at(-1)).toMatchObject({ progress: { percent: 60, totalBytes: 300 } });
  });

  it("shows no number while the size is only the bytes plus 1", async () => {
    const subject = openStoreApp();
    const download = await toSilentDownload(subject);
    download.report({ step: "downloading", downloadedBytes: 199_680, packageBytes: 199_681 });
    expect(subject.controller.state()).toEqual({ status: "downloading" });
  });
});
