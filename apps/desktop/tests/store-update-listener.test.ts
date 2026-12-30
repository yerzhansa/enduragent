import { describe, expect, it } from "vitest";
import {
  clickRestart,
  createFakeRecord,
  LISTED,
  MINUTE,
  NEWER,
  openStoreApp,
  type StoreSubject,
  toPermission,
  toReady,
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
    expectListenerGets(subject, { status: "downloaded", notice: "not-started" });
  });

  it.each([
    [true, "downloaded"],
    [false, "available"],
  ])(
    "says that the update was not installed, with a kept download: %s",
    async (downloaded, status) => {
      const subject = openStoreApp({
        disk: createFakeRecord({ downloaded, install: "failed" }),
      });
      await subject.advance(MINUTE);
      await subject.fake.call("list").answer(NEWER);
      if (!downloaded) await subject.fake.call("silent-allowed").answer(false);
      expectListenerGets(subject, { status, version: "0.19.0", notice: "not-installed" });
    },
  );

  it("says that Windows may ask, only when the install shows a window", async () => {
    const window = openStoreApp();
    await toReady(window);
    await clickRestart(window, false);
    expectListenerGets(window, { status: "installing", mayAsk: true });

    const silent = openStoreApp();
    await toReady(silent);
    await clickRestart(silent, true, LISTED);
    await silent.fake.call("download-silent").answer("done");
    expectListenerGets(silent, { status: "installing" });
  });
});
