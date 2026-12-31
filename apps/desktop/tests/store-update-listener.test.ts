import { describe, expect, it } from "vitest";
import {
  clickRestart,
  createFakeRecord,
  HOUR,
  LISTED,
  MINUTE,
  NEWER,
  openStoreApp,
  SECOND,
  type StoreSubject,
  toAvailable,
  toPermission,
  toReady,
  toSilentDownload,
} from "./helpers/fake-store-updates.js";

function expectListenerGets(subject: StoreSubject, state: object): void {
  expect(subject.states.at(-1)).toEqual(state);
  expect(subject.controller.state()).toEqual(state);
}

describe("the state that a listener gets", () => {
  it("says that the download failed", async () => {
    const subject = openStoreApp();
    await (await toPermission(subject)).answer("failed");
    expectListenerGets(subject, { status: "available", notice: "download-failed" });
  });

  it("says that the update did not start", async () => {
    const subject = openStoreApp();
    await toReady(subject);
    subject.restart();
    await subject.fake.call("list").answer({ kind: "failed" });
    expectListenerGets(subject, { status: "downloaded", notice: "not-started", store: true });
  });

  it.each([
    [true, { status: "downloaded", store: true }],
    [false, { status: "available" }],
  ])(
    "says that the update was not installed, with a kept download: %s",
    async (downloaded, shown) => {
      const subject = openStoreApp({
        disk: createFakeRecord({ downloaded, install: "failed" }),
      });
      await subject.advance(MINUTE);
      await subject.fake.call("list").answer(NEWER);
      if (!downloaded) await subject.fake.call("silent-allowed").answer(false);
      expectListenerGets(subject, { ...shown, version: "0.19.0", notice: "not-installed" });
    },
  );

  it("says which install call runs", async () => {
    const window = openStoreApp();
    await toReady(window);
    await clickRestart(window, false);
    expectListenerGets(window, { status: "installing", installCall: "window" });

    const silent = openStoreApp();
    await toReady(silent);
    await clickRestart(silent, true, LISTED);
    await silent.fake.call("download-silent").answer("done");
    expectListenerGets(silent, { status: "installing", installCall: "silent" });
  });

  it.each([
    ["another version", { ...NEWER, version: "0.20.0" }, { version: "0.20.0" }],
    ["no version", LISTED, {}],
  ])("has %s as soon as the list after a click says so", async (_name, list, version) => {
    const subject = openStoreApp({ disk: createFakeRecord({ downloaded: true }) });
    await subject.advance(MINUTE);
    await subject.fake.call("list").answer(NEWER);
    subject.restart();
    expectListenerGets(subject, { status: "asking-restart", version: "0.19.0" });
    await subject.fake.call("list").answer(list);
    expect(subject.fake.call("silent-allowed").gaveUp).toEqual([]);
    expectListenerGets(subject, { status: "asking-restart", ...version });
  });

  it("has each new progress of a download", async () => {
    const subject = openStoreApp();
    const download = await toSilentDownload(subject);
    const heard = subject.states.length;
    for (const downloadedBytes of [100, 200, 300]) {
      await subject.advance(SECOND);
      download.report({ step: "downloading", downloadedBytes, packageBytes: 1_000 });
    }
    expect(subject.states.slice(heard)).toMatchObject([
      { status: "downloading", progress: { percent: 10, transferredBytes: 100 } },
      { status: "downloading", progress: { percent: 20, transferredBytes: 200 } },
      { status: "downloading", progress: { percent: 30, transferredBytes: 300 } },
    ]);
    expect(subject.states.at(-1)).toEqual(subject.controller.state());
  });

  it("has a new version although the status stays the same", async () => {
    const subject = openStoreApp();
    await toAvailable(subject);
    expectListenerGets(subject, { status: "available" });
    await subject.advance(6 * HOUR);
    await subject.fake.call("list").answer(NEWER);
    await subject.fake.call("silent-allowed").answer(false);
    expectListenerGets(subject, { status: "available", version: "0.19.0" });
  });
});
