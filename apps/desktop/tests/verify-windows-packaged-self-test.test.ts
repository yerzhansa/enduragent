import { expect, it } from "vitest";
import {
  parseStoreBindingReport,
  selfTestFailureCode,
  validateStoreBindingReport,
} from "../scripts/verify-windows-packaged-self-test.mjs";

it.each([
  ['{"ok":false,"error":{"code":"WORKOUT_STORE_FAILED"}}\n', "WORKOUT_STORE_FAILED"],
  ['{"ok":false,"error":{"code":"C:\\\\Users\\\\someone"}}\n', "unknown"],
  ['{"ok":true}\n', "unknown"],
  ["", "unknown"],
])("names the failed check in %j as %s", (stdout, code) => {
  expect(selfTestFailureCode(stdout)).toBe(code);
});

const storeReport = {
  binding: "available",
  packageIdentity: true,
  canSilentlyDownload: { status: "completed", value: false, startMs: 3 },
  updates: { status: "completed", value: 0, startMs: 3 },
  canceledUpdates: { status: "canceled", startMs: 3 },
  registerRestart: { status: "completed", value: null },
  unregisterRestart: { status: "completed", value: null },
};
const storeIdentity = "Synthetic.Enduragent";

it("reads the one Store module report and names a crash", () => {
  const line = `ENDURAGENT_WINDOWS_STORE_BINDING_PROBE ${JSON.stringify(storeReport)}\r\n`;
  const ended = { code: 0, signal: null, stdout: `other output\r\n${line}`, stderr: "" };
  expect(parseStoreBindingReport(ended)).toEqual(storeReport);
  expect(() => parseStoreBindingReport({ ...ended, stdout: "" })).toThrow("no single report");
  expect(() => parseStoreBindingReport({ ...ended, code: 3221225477 })).toThrow("code=3221225477");
});

it("accepts any answer that Windows gave through the installed module", () => {
  for (const report of [
    storeReport,
    { ...storeReport, updates: { status: "failed", hresult: "0x80070525" } },
    { ...storeReport, canceledUpdates: { status: "completed", value: 1 } },
  ]) {
    expect(validateStoreBindingReport(report, storeIdentity)).toBe(report);
  }
});

it.each([
  ["missing", { binding: "not-available", reason: "missing", packageIdentity: true }, "not load"],
  [
    "broken",
    { binding: "not-available", reason: "load-failed", packageIdentity: true },
    "not load",
  ],
  ["without identity", { ...storeReport, packageIdentity: false }, "without the package identity"],
  ["silent", { ...storeReport, updates: { status: "timed-out" } }, "no answer in time"],
  ["stuck after a cancel", { ...storeReport, canceledUpdates: { status: "timed-out" } }, "end a"],
  [
    "refused as a restart",
    { ...storeReport, registerRestart: { status: "failed", hresult: "0x80004005" } },
    "restart registration",
  ],
])("rejects a Store module that is %s", (_label, report, message) => {
  expect(() => validateStoreBindingReport(report, storeIdentity)).toThrow(message);
});
