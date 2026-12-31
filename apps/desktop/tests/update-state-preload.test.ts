import { describe, expect, expectTypeOf, it } from "vitest";
import type { DesktopUpdateState as WindowUpdateState } from "../../desktop-renderer/src/update/controller.js";
import { copyDesktopUpdateState } from "../src/main/update-state-machine.js";
import type { DesktopUpdateState } from "../src/main/update-state-machine.js";
import { parseUpdateState, type PreloadUpdateState } from "../src/preload/update-state.js";

const PROGRESS = { percent: 40, transferredBytes: 40, totalBytes: 100, bytesPerSecond: 7 };
const VERSION = { version: "0.19.0" };

const plain = ["disabled", "store-managed", "idle", "checking", "current"] as const;
const asking = ["asking-store", "asking-permission", "asking-restart"] as const;

const MAC: readonly DesktopUpdateState[] = [
  ...plain.map((status) => ({ status })),
  { status: "downloading", ...VERSION },
  { status: "downloading", ...VERSION, progress: PROGRESS },
  { status: "preparing", ...VERSION },
  { status: "downloaded", ...VERSION },
  { status: "installing", ...VERSION },
  { status: "restart-required", stage: "check" },
  { status: "restart-required", stage: "download" },
  { status: "failed", stage: "check" },
  { status: "failed", stage: "download" },
];

const STORE: readonly DesktopUpdateState[] = [{}, VERSION].flatMap((version) => [
  { status: "available", ...version },
  { status: "available", ...version, notice: "not-started" },
  { status: "available", ...version, notice: "download-failed" },
  { status: "available", ...version, notice: "not-installed" },
  ...asking.map((status) => ({ status, ...version })),
  { status: "downloading", ...version },
  { status: "downloading", ...version, progress: PROGRESS },
  { status: "downloading", ...version, afterClick: true },
  { status: "downloading", ...version, progress: PROGRESS, afterClick: true },
  { status: "downloaded", ...version, store: true },
  { status: "downloaded", ...version, notice: "not-started", store: true },
  { status: "downloaded", ...version, notice: "not-installed", store: true },
  { status: "installing", ...version, installCall: "silent" },
  { status: "installing", ...version, installCall: "window" },
  { status: "failed", stage: "install" },
]);

describe("an update state in the preload", () => {
  it.each([...MAC, ...STORE])("is read and copied: %j", (state) => {
    const read = parseUpdateState(structuredClone(copyDesktopUpdateState(state)));
    expect(read).toStrictEqual(state);
    expect(parseUpdateState(read)).toStrictEqual(state);
  });

  it("does not share its progress with the message", () => {
    const message = { status: "downloading", progress: { ...PROGRESS } };
    const read = parseUpdateState(message);
    message.progress.percent = 99;
    expect(read).toStrictEqual({ status: "downloading", progress: PROGRESS });
  });

  it("is a state that the window knows", () => {
    expectTypeOf<PreloadUpdateState>().toExtend<WindowUpdateState>();
  });
});

const everyVersioned = [
  { status: "available" },
  ...asking.map((status) => ({ status })),
  { status: "downloading" },
  { status: "preparing" },
  { status: "downloaded" },
  { status: "installing", installCall: "window" },
];

describe("a message that is no update state", () => {
  it.each([
    ["nothing", undefined],
    ["null", null],
    ["a text", "downloaded"],
    ["a list", [{ status: "idle" }]],
    ["no status", { version: "0.19.0" }],
    ["an unknown status", { status: "ready" }],
    ["a status of an object", { status: "constructor" }],
    ["preparing without a version", { status: "preparing" }],
    ["installing without a version and without its call", { status: "installing" }],
    ["an unknown call", { status: "installing", installCall: "loud" }],
    ["the old flag", { status: "installing", mayAsk: true }],
    ["a call that is there without a value", { status: "installing", installCall: undefined }],
    ["an unknown notice", { status: "available", notice: "declined" }],
    ["a notice without a value", { status: "available", notice: undefined }],
    [
      "a failed download on a finished one",
      { status: "downloaded", ...VERSION, notice: "download-failed" },
    ],
    ["a click that is false", { status: "downloading", afterClick: false }],
    ["a Store that is false", { status: "downloaded", ...VERSION, store: false }],
    ["a Store without a value", { status: "downloaded", ...VERSION, store: undefined }],
    ["a damaged progress", { status: "downloading", progress: { percent: 1 } }],
    ["a progress without a value", { status: "downloading", ...VERSION, progress: undefined }],
    ["an unknown stage", { status: "failed", stage: "shutdown" }],
    ["no stage", { status: "failed" }],
    ["an install that needs a restart", { status: "restart-required", stage: "install" }],
    ["a failure with a version", { status: "failed", stage: "install", ...VERSION }],
  ])("is refused: %s", (_name, message) => {
    expect(() => parseUpdateState(message)).toThrow(TypeError);
  });

  it.each(everyVersioned)("is refused with a wrong version: %j", (state) => {
    for (const version of [undefined, null, "", 19, "0.19", "0.19.0.0", "v0.19.0", " 0.19.0"]) {
      expect(() => parseUpdateState({ ...state, version })).toThrow(TypeError);
    }
  });

  it.each([...MAC, ...STORE])("is refused with a field too many: %j", (state) => {
    for (const extra of [
      { file: "/private/update.zip" },
      ...("notice" in state || state.status === "available" || state.status === "downloaded"
        ? []
        : [{ notice: "not-started" }]),
      ...(state.status === "downloading" ? [] : [{ afterClick: true }, { progress: PROGRESS }]),
      ...(state.status === "installing" ? [] : [{ installCall: "silent" }]),
      ...(state.status === "downloaded" ? [] : [{ store: true }]),
      ...("stage" in state ? [] : [{ stage: "install" }]),
    ]) {
      expect(() => parseUpdateState({ ...state, ...extra })).toThrow(TypeError);
    }
  });
});
