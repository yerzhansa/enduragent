import { describe, expect, it } from "vitest";
import {
  type FakeStoreCall,
  HOUR,
  LISTED,
  MINUTE,
  openStoreApp,
  SECOND,
  type StoreSubject,
  toPermission,
  toSilentDownload,
} from "./helpers/fake-store-updates.js";

const FAILED = { status: "available", notice: "download-failed" };

async function expectLimit(
  subject: StoreSubject,
  call: FakeStoreCall,
  delayMs: number,
  state: object,
): Promise<void> {
  const before = subject.controller.state().status;
  await subject.advance(delayMs - SECOND);
  expect(call.gaveUp).toEqual([]);
  expect(subject.controller.state().status).toBe(before);
  await subject.advance(SECOND);
  expect(call.gaveUp).toEqual(["cancel"]);
  expect(subject.controller.state()).toEqual(state);
}

describe("2 minutes without progress", () => {
  it("count from the call of a silent download", async () => {
    const subject = openStoreApp();
    const download = await toSilentDownload(subject);
    await expectLimit(subject, download, 2 * MINUTE, { status: "available" });
  });

  it("start again with each new number and each new state", async () => {
    const subject = openStoreApp();
    const download = await toSilentDownload(subject);
    const reports = [
      { step: "waiting", state: "pending" },
      { step: "waiting", state: "wifi-required" },
      { step: "downloading", downloadedBytes: 0, packageBytes: 300 },
      { step: "downloading", downloadedBytes: 100, packageBytes: 300 },
      { step: "downloading", downloadedBytes: 100, packageBytes: 300, packageProgress: 0.5 },
      { step: "downloading", downloadedBytes: 100, packageBytes: 300, totalProgress: 0.5 },
    ] as const;
    for (const report of reports) {
      await subject.advance(2 * MINUTE - SECOND);
      download.report(report);
    }
    await expectLimit(subject, download, 2 * MINUTE, { status: "available" });
  });

  it("do not start again with the same report", async () => {
    const subject = openStoreApp();
    const download = await toSilentDownload(subject);
    download.report({ step: "downloading", downloadedBytes: 100, packageBytes: 300 });
    await subject.advance(MINUTE);
    download.report({ step: "downloading", downloadedBytes: 100, packageBytes: 300 });
    await expectLimit(subject, download, MINUTE, { status: "available" });
  });

  it.each([
    ["the last byte", { step: "downloading", downloadedBytes: 300, packageBytes: 300 }],
    ["Deploying", { step: "deploying", downloadedBytes: 199_680, packageBytes: 199_681 }],
  ] as const)("do not count after %s, only the 60 minutes", async (_name, report) => {
    const subject = openStoreApp();
    const download = await toSilentDownload(subject);
    await subject.advance(MINUTE);
    download.report(report);
    await expectLimit(subject, download, 59 * MINUTE, { status: "available" });
  });

  it.each([
    ["the bytes plus 1", { downloadedBytes: 199_680, packageBytes: 199_681 }],
    ["zero", { downloadedBytes: 0, packageBytes: 0 }],
    ["less than half a byte", { downloadedBytes: 0.2, packageBytes: 0.2 }],
    ["more than a number can count", { downloadedBytes: 2 ** 53, packageBytes: 2 ** 53 }],
  ])("count when the size is %s, so it is not known", async (_name, bytes) => {
    const subject = openStoreApp();
    const download = await toSilentDownload(subject);
    download.report({ step: "downloading", ...bytes });
    await expectLimit(subject, download, 2 * MINUTE, { status: "available" });
  });

  it("count again when a later report has missing bytes", async () => {
    const subject = openStoreApp();
    const download = await toSilentDownload(subject);
    download.report({ step: "downloading", downloadedBytes: 300, packageBytes: 300 });
    await subject.advance(10 * MINUTE);
    download.report({ step: "downloading", downloadedBytes: 400, packageBytes: 900 });
    await expectLimit(subject, download, 2 * MINUTE, { status: "available" });
  });

  it("stay on when a finished package repeats its last report", async () => {
    const subject = openStoreApp();
    const download = await toSilentDownload(subject);
    const finished = { packageName: "Synthetic.Runtime", downloadedBytes: 9, packageBytes: 9 };
    download.report({ step: "downloading", ...finished });
    download.report({ step: "downloading", downloadedBytes: 100, packageBytes: 300 });
    await subject.advance(MINUTE);
    download.report({ step: "downloading", ...finished });
    await expectLimit(subject, download, MINUTE, { status: "available" });
  });
});

describe("60 minutes for a download", () => {
  it("end it although there is progress", async () => {
    const subject = openStoreApp();
    const download = await toSilentDownload(subject);
    for (let minute = 1; minute < 60; minute += 1) {
      await subject.advance(MINUTE);
      download.report({ step: "downloading", downloadedBytes: minute, packageBytes: 300 });
    }
    await expectLimit(subject, download, MINUTE, { status: "available" });
  });

  it.each([
    ["Downloading", { step: "downloading" }],
    ["bytes", { step: "downloading", state: "pending", downloadedBytes: 1, packageBytes: 300 }],
  ] as const)("start with the first report of %s after a click", async (_name, report) => {
    const subject = openStoreApp();
    const download = await toPermission(subject);
    await subject.advance(50 * MINUTE);
    download.report({ step: "waiting", state: "pending" });
    expect(subject.controller.state()).toEqual({ status: "asking-permission" });
    download.report(report);
    download.report({ step: "deploying" });
    await expectLimit(subject, download, 60 * MINUTE, FAILED);
  });

  it("have 2 minutes without progress after a click too", async () => {
    const subject = openStoreApp();
    const download = await toPermission(subject);
    await subject.advance(30 * MINUTE);
    download.report({ step: "downloading" });
    await expectLimit(subject, download, 2 * MINUTE, FAILED);
  });

  it("ignore an answer after the limit", async () => {
    const subject = openStoreApp();
    const download = await toSilentDownload(subject);
    await subject.advance(2 * MINUTE);
    download.report({ step: "downloading", downloadedBytes: 1, packageBytes: 300 });
    await download.answer("done");
    expect(subject.controller.state()).toEqual({ status: "available" });
    expect(subject.disk.kept()).toEqual({ downloaded: false });
  });
});

describe("the permission window", () => {
  it("is left alone after 60 minutes, not one second before", async () => {
    const subject = openStoreApp();
    const download = await toPermission(subject);
    await subject.advance(HOUR - SECOND);
    expect(subject.controller.state()).toEqual({ status: "asking-permission" });
    await subject.advance(SECOND);
    expect(download.gaveUp).toEqual(["leave"]);
    expect(subject.controller.state()).toEqual({ status: "available" });
  });

  it("does not get its 60 minutes again from a report that only waits", async () => {
    const subject = openStoreApp();
    const download = await toPermission(subject);
    await subject.advance(50 * MINUTE);
    download.report({ step: "waiting", state: "pending" });
    await subject.advance(10 * MINUTE - SECOND);
    expect(subject.controller.state()).toEqual({ status: "asking-permission" });
    await subject.advance(SECOND);
    expect(download.gaveUp).toEqual(["leave"]);
    expect(subject.controller.state()).toEqual({ status: "available" });
  });

  it("is not ended by the 6-hour check", async () => {
    const subject = openStoreApp();
    await subject.advance(MINUTE);
    await subject.fake.call("list").answer(LISTED);
    await subject.fake.call("silent-allowed").answer(false);
    await subject.advance(6 * HOUR - SECOND);
    subject.download();
    await subject.fake.call("list").answer(LISTED);
    const download = subject.fake.call("download-window");
    await subject.advance(MINUTE);
    expect(download.gaveUp).toEqual([]);
    expect(subject.controller.state()).toEqual({ status: "asking-permission" });
  });

  it("only downloads after a late yes", async () => {
    const subject = openStoreApp();
    const download = await toPermission(subject);
    await subject.advance(HOUR);
    download.report({ step: "downloading", downloadedBytes: 1, packageBytes: 300 });
    await download.answer("done");
    expect(subject.controller.state()).toEqual({ status: "available" });
    expect(subject.steps).toEqual([]);
  });

  it("is left alone when the app closes", async () => {
    const subject = openStoreApp();
    const download = await toPermission(subject);
    subject.controller.close();
    expect(download.gaveUp).toEqual(["leave"]);
  });
});

describe("errors in a callback of a download", () => {
  const unreadable = { packageName: 1n as never };

  it("end a silent download, and the button works", async () => {
    const subject = openStoreApp();
    const download = await toSilentDownload(subject);
    expect(() => download.report(unreadable)).not.toThrow();
    expect(download.gaveUp).toEqual(["cancel"]);
    expect(subject.logs).toEqual(["desktop-store-update controller-error"]);
    expect(subject.controller.state()).toEqual({ status: "available" });
    expect(subject.download()).toEqual({ status: "asking-store" });
  });

  it("end a permission download with its failure text", async () => {
    const subject = openStoreApp();
    const download = await toPermission(subject);
    download.report({ step: "downloading" });
    expect(() => download.report(unreadable)).not.toThrow();
    expect(subject.controller.state()).toEqual(FAILED);
  });

  it("end a download that Windows rejects or that cannot start", async () => {
    const rejected = openStoreApp();
    await (await toPermission(rejected)).reject();
    expect(rejected.controller.state()).toEqual(FAILED);

    const thrown = openStoreApp();
    thrown.fake.throwIn("download-silent");
    await thrown.advance(MINUTE);
    await thrown.fake.call("list").answer(LISTED);
    await thrown.fake.call("silent-allowed").answer(true);
    expect(thrown.controller.state()).toEqual({ status: "available" });
  });
});
