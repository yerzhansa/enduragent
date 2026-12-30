import { describe, expect, it } from "vitest";
import type { StoreUpdateRecord } from "../src/main/store-update-record.js";
import {
  clickRestart,
  createFakeRecord,
  type FakeStoreCall,
  HOUR,
  LISTED,
  MINUTE,
  NEWER,
  openStoreApp,
  SECOND,
  type StoreSubject,
  toReady,
} from "./helpers/fake-store-updates.js";

const NOT_STARTED = { status: "downloaded", notice: "not-started", store: true };

async function toStepOne(update = LISTED): Promise<[StoreSubject, FakeStoreCall]> {
  const subject = openStoreApp();
  await toReady(subject);
  await clickRestart(subject, true, update);
  return [subject, subject.fake.call("download-silent")];
}

describe("a click on Restart to update", () => {
  it("asks for a new list first, and a normal quit then installs nothing", async () => {
    const subject = openStoreApp();
    await toReady(subject);
    expect(subject.restart()).toEqual({ status: "asking-restart" });
    expect(subject.fake.call("list").gaveUp).toEqual([]);
    expect(subject.controller.isInstallRequested?.()).toBe(false);
    expect(
      subject.controller.completeInstallAfterDrain(() => {
        throw new Error("the Store install must not accept a quit");
      }),
    ).toBe("not-requested");
    expect(subject.steps).toEqual([]);
  });

  it.each([
    ["an empty list", { kind: "empty" }, { status: "current" }, false],
    ["no Store", { kind: "no-store" }, NOT_STARTED, true],
    ["an error", { kind: "failed" }, NOT_STARTED, true],
  ])("ends after %s", async (_name, answer, state, downloaded) => {
    const subject = openStoreApp();
    await toReady(subject);
    subject.restart();
    await subject.fake.call("list").answer(answer);
    expect(subject.controller.state()).toEqual(state);
    expect(subject.disk.kept()).toEqual({ downloaded });
    expect(subject.steps).toEqual([]);
  });

  it("ends after 2 minutes without a list, not one second before", async () => {
    const subject = openStoreApp();
    await toReady(subject);
    subject.restart();
    const list = subject.fake.call("list");
    await subject.advance(2 * MINUTE - SECOND);
    expect(subject.controller.state()).toEqual({ status: "asking-restart" });
    await subject.advance(SECOND);
    expect(list.gaveUp).toEqual(["cancel"]);
    expect(subject.controller.state()).toEqual(NOT_STARTED);
    await list.answer(LISTED);
    expect(subject.controller.state()).toEqual(NOT_STARTED);
    expect(subject.fake.count("silent-allowed")).toBe(1);
  });

  it("installs with a Windows window when silent downloads are not allowed", async () => {
    const subject = openStoreApp();
    await toReady(subject);
    await clickRestart(subject, false, NEWER);
    expect(subject.fake.count("download-silent")).toBe(1);
    expect(subject.controller.state()).toEqual({
      status: "installing",
      version: "0.19.0",
      installCall: "window",
    });
    expect(subject.steps).toEqual(["show installing started", "quit installing started"]);
  });

  it("takes no answer in 2 minutes about silent downloads as not allowed", async () => {
    const subject = openStoreApp();
    await toReady(subject);
    subject.restart();
    await subject.fake.call("list").answer(LISTED);
    const allowed = subject.fake.call("silent-allowed");
    await subject.advance(2 * MINUTE);
    expect(allowed.gaveUp).toEqual(["cancel"]);
    expect(subject.controller.state()).toEqual({ status: "installing", installCall: "window" });
  });
});

describe("the second silent download", () => {
  it("goes on to the install when nothing must download", async () => {
    const [subject, stepOne] = await toStepOne();
    expect(subject.controller.state()).toEqual({ status: "asking-restart" });
    stepOne.report({ step: "waiting", state: "pending" });
    stepOne.report({ step: "waiting", state: "completed", downloadedBytes: 9, packageBytes: 9 });
    expect(subject.controller.state()).toEqual({ status: "asking-restart" });
    await stepOne.answer("done");
    expect(subject.controller.state()).toEqual({ status: "installing", installCall: "silent" });
    expect(subject.steps).toEqual(["show installing started", "quit installing started"]);
  });

  it("is no download when Windows only reports Deploying", async () => {
    const [subject, stepOne] = await toStepOne();
    stepOne.report({ step: "deploying", downloadedBytes: 300, packageBytes: 300 });
    expect(subject.controller.state()).toEqual({ status: "asking-restart" });
    expect(subject.disk.kept()).toEqual({ downloaded: true });
    await stepOne.answer("done");
    expect(subject.controller.state()).toEqual({ status: "installing", installCall: "silent" });
  });

  it("becomes a download, then waits for a new click that leaves it out", async () => {
    const [subject, stepOne] = await toStepOne(NEWER);
    stepOne.report({ step: "downloading", downloadedBytes: 1, packageBytes: 300 });
    expect(subject.disk.kept()).toEqual({ downloaded: false });
    expect(subject.controller.state()).toMatchObject({ status: "downloading", afterClick: true });
    await stepOne.answer("done");
    expect(subject.controller.state()).toEqual({
      status: "downloaded",
      version: "0.19.0",
      store: true,
    });
    expect(subject.disk.kept()).toEqual({ downloaded: true });
    expect(subject.steps).toEqual([]);
    await clickRestart(subject, true, NEWER);
    expect(subject.fake.count("download-silent")).toBe(2);
    expect(subject.controller.state()).toEqual({
      status: "installing",
      version: "0.19.0",
      installCall: "silent",
    });
  });

  it("shows Download update when its download fails, and stops silent downloads", async () => {
    const [subject, stepOne] = await toStepOne();
    stepOne.report({ step: "downloading" });
    await stepOne.answer("failed");
    expect(subject.controller.state()).toEqual({ status: "available", notice: "download-failed" });
    await subject.advance(6 * HOUR);
    await subject.fake.call("list").answer(LISTED);
    expect(subject.controller.state()).toEqual({ status: "available", notice: "download-failed" });
    expect(subject.fake.names().at(-1)).toBe("list");
  });

  it("stays left out after its download failed and the update was downloaded again", async () => {
    const [subject, stepOne] = await toStepOne();
    stepOne.report({ step: "downloading" });
    await stepOne.answer("failed");
    subject.download();
    await subject.fake.call("list").answer(LISTED);
    await subject.fake.call("download-window").answer("done");
    await clickRestart(subject, true);
    expect(subject.fake.count("download-silent")).toBe(2);
    expect(subject.controller.state()).toEqual({ status: "installing", installCall: "silent" });
  });

  it("is left out at the next click after an error", async () => {
    const [subject, stepOne] = await toStepOne();
    await stepOne.answer("failed");
    expect(subject.controller.state()).toEqual(NOT_STARTED);
    expect(subject.disk.kept()).toEqual({ downloaded: true });
    await clickRestart(subject, true);
    expect(subject.fake.count("download-silent")).toBe(2);
    expect(subject.controller.state()).toEqual({ status: "installing", installCall: "silent" });
  });

  it("ends after 2 minutes without a report, and is left out at the next click", async () => {
    const [subject, stepOne] = await toStepOne();
    await subject.advance(2 * MINUTE - SECOND);
    expect(subject.controller.state()).toEqual({ status: "asking-restart" });
    await subject.advance(SECOND);
    expect(stepOne.gaveUp).toEqual(["cancel"]);
    expect(subject.controller.state()).toEqual(NOT_STARTED);
    await stepOne.answer("done");
    expect(subject.steps).toEqual([]);
    await clickRestart(subject, true);
    expect(subject.fake.count("download-silent")).toBe(2);
  });

  it("runs again after an empty list made the app forget", async () => {
    const [subject, stepOne] = await toStepOne();
    await stepOne.answer("failed");
    subject.restart();
    await subject.fake.call("list").answer({ kind: "empty" });
    void subject.controller.check();
    await subject.fake.call("list").answer(LISTED);
    await subject.fake.call("silent-allowed").answer(true);
    await subject.fake.call("download-silent").answer("done");
    await clickRestart(subject, true);
    expect(subject.fake.count("download-silent")).toBe(4);
  });
});

describe("the 10 minutes of the second silent download", () => {
  const STILL_RESTARTING = { status: "asking-restart" };

  it("end it after Deploying that never ends, not one second before", async () => {
    const [subject, stepOne] = await toStepOne();
    await subject.advance(MINUTE);
    stepOne.report({ step: "deploying" });
    await subject.advance(9 * MINUTE - SECOND);
    expect(stepOne.gaveUp).toEqual([]);
    expect(subject.controller.state()).toEqual(STILL_RESTARTING);
    await subject.advance(SECOND);
    expect(stepOne.gaveUp).toEqual(["cancel"]);
    expect(subject.controller.state()).toEqual(NOT_STARTED);
    expect(subject.disk.kept()).toEqual({ downloaded: true });
  });

  it("end it although Windows sends a new report each minute", async () => {
    const [subject, stepOne] = await toStepOne();
    for (let minute = 1; minute < 10; minute += 1) {
      await subject.advance(MINUTE);
      stepOne.report({ step: "waiting", state: "pending", totalProgress: minute / 100 });
    }
    await subject.advance(MINUTE - SECOND);
    expect(subject.controller.state()).toEqual(STILL_RESTARTING);
    await subject.advance(SECOND);
    expect(stepOne.gaveUp).toEqual(["cancel"]);
    expect(subject.controller.state()).toEqual(NOT_STARTED);
  });

  it("leave nothing that a later answer can close the app with", async () => {
    const [subject, stepOne] = await toStepOne();
    stepOne.report({ step: "deploying" });
    await subject.advance(10 * MINUTE);
    stepOne.report({ step: "downloading", downloadedBytes: 1, packageBytes: 300 });
    await stepOne.answer("done");
    expect(subject.controller.state()).toEqual(NOT_STARTED);
    expect(subject.disk.kept()).toEqual({ downloaded: true });
    expect(subject.controller.isInstallRequested?.()).toBe(false);
    expect(subject.steps).toEqual([]);
  });

  it("leave it out at the next click", async () => {
    const [subject, stepOne] = await toStepOne();
    stepOne.report({ step: "deploying" });
    await subject.advance(10 * MINUTE);
    await clickRestart(subject, true);
    expect(subject.fake.count("download-silent")).toBe(2);
    expect(subject.controller.state()).toEqual({ status: "installing", installCall: "silent" });
  });

  it("do not end a download that starts in them, only its 60 minutes do", async () => {
    const [subject, stepOne] = await toStepOne();
    stepOne.report({ step: "deploying" });
    await subject.advance(9 * MINUTE);
    for (let minute = 9; minute < 60; minute += 1) {
      stepOne.report({ step: "downloading", downloadedBytes: minute, packageBytes: 300 });
      expect(subject.controller.state()).toMatchObject({ status: "downloading", afterClick: true });
      await subject.advance(minute === 59 ? MINUTE - SECOND : MINUTE);
    }
    expect(stepOne.gaveUp).toEqual([]);
    expect(subject.controller.state()).toMatchObject({ status: "downloading", afterClick: true });
    await subject.advance(SECOND);
    expect(stepOne.gaveUp).toEqual(["cancel"]);
    expect(subject.controller.state()).toEqual({ status: "available", notice: "download-failed" });
  });

  it("do not come back when a real download is quiet after Deploying", async () => {
    const [subject, stepOne] = await toStepOne();
    await subject.advance(MINUTE);
    stepOne.report({ step: "downloading", downloadedBytes: 1, packageBytes: 300 });
    stepOne.report({ step: "deploying", downloadedBytes: 300, packageBytes: 300 });
    await subject.advance(59 * MINUTE - SECOND);
    expect(stepOne.gaveUp).toEqual([]);
    expect(subject.controller.state()).toMatchObject({ status: "downloading", afterClick: true });
    await subject.advance(SECOND);
    expect(stepOne.gaveUp).toEqual(["cancel"]);
    expect(subject.controller.state()).toEqual({ status: "available", notice: "download-failed" });
  });
});

describe("the wait before the shutdown", () => {
  async function clickInTheFirstMinute(): Promise<StoreSubject> {
    const subject = openStoreApp({ disk: createFakeRecord({ downloaded: true }) });
    await subject.advance(10 * SECOND);
    void subject.controller.check();
    await subject.fake.call("list").answer(LISTED);
    await clickRestart(subject);
    return subject;
  }

  it("lasts until the app ran for 60 seconds, not one second less", async () => {
    const subject = await clickInTheFirstMinute();
    await subject.advance(49 * SECOND);
    expect(subject.controller.state()).toEqual({ status: "asking-restart" });
    expect(subject.controller.isInstallRequested?.()).toBe(false);
    expect(subject.steps).toEqual([]);
    await subject.advance(SECOND);
    expect(subject.controller.state()).toEqual({ status: "installing", installCall: "window" });
    expect(subject.steps).toEqual(["show installing started", "quit installing started"]);
    expect(subject.fake.count("list")).toBe(2);
  });

  it("writes nothing when the athlete quits in it", async () => {
    const subject = await clickInTheFirstMinute();
    subject.controller.close();
    await subject.advance(MINUTE);
    expect(subject.disk.kept()).toEqual({ downloaded: true });
    expect(subject.controller.isInstallRequested?.()).toBe(false);
    expect(subject.steps).toEqual([]);
  });
});

describe("an error directly before the shutdown", () => {
  it("keeps the app open when Windows refuses the restart registration", async () => {
    const subject = openStoreApp();
    await toReady(subject);
    subject.fake.refuseRegistration();
    await clickRestart(subject);
    expect(subject.fake.registrations()).toBe(2);
    expect(subject.controller.state()).toEqual(NOT_STARTED);
    expect(subject.disk.kept()).toEqual({ downloaded: true });
    expect(subject.steps).toEqual([]);
  });

  it("keeps the app open when the start of the install cannot be written", async () => {
    const subject = openStoreApp();
    await toReady(subject);
    subject.disk.breakWrites();
    await clickRestart(subject);
    expect(subject.controller.state()).toEqual(NOT_STARTED);
    expect(subject.controller.isInstallRequested?.()).toBe(false);
    expect(subject.steps).toEqual([]);
  });

  it("leaves no started install when the write lands but reports a failure", async () => {
    const disk = createFakeRecord();
    const write = disk.record.write;
    const landsButFails: StoreUpdateRecord = {
      ...disk.record,
      write: (memory) => write(memory) && memory.install !== "started",
    };
    const subject = openStoreApp({ disk: { ...disk, record: landsButFails } });
    await toReady(subject);
    await clickRestart(subject);
    expect(subject.controller.state()).toEqual(NOT_STARTED);
    expect(subject.steps).toEqual([]);
    expect(disk.kept()).toEqual({ downloaded: true });
  });

  it("keeps the app open when it cannot quit, and leaves no started install", async () => {
    const subject = openStoreApp({
      requestQuit() {
        throw new Error("synthetic quit failure");
      },
    });
    await toReady(subject);
    await clickRestart(subject);
    expect(subject.controller.state()).toEqual(NOT_STARTED);
    expect(subject.disk.kept()).toEqual({ downloaded: true });
    expect(subject.controller.isInstallRequested?.()).toBe(false);
  });

  it("goes on when the window cannot be shown", async () => {
    const subject = openStoreApp({
      showWindow() {
        throw new Error("synthetic window failure");
      },
    });
    await toReady(subject);
    await clickRestart(subject);
    expect(subject.controller.state()).toEqual({ status: "installing", installCall: "window" });
    expect(subject.steps).toEqual(["show installing started", "quit installing started"]);
  });

  it.each(["list", "silent-allowed", "download-silent"])(
    "keeps the button when %s throws",
    async (name) => {
      const subject = openStoreApp();
      await toReady(subject);
      subject.fake.throwIn(name);
      subject.restart();
      if (name !== "list") await subject.fake.call("list").answer(LISTED);
      if (name === "download-silent") await subject.fake.call("silent-allowed").answer(true);
      expect(subject.controller.state()).toEqual(NOT_STARTED);
      subject.fake.stopThrowing();
      expect(subject.restart()).toEqual({ status: "asking-restart" });
    },
  );
});
