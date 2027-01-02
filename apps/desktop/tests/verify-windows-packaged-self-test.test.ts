import { expect, it } from "vitest";
import {
  selfTestFailureCode,
  validateSelfTestTerminal,
} from "../scripts/verify-windows-packaged-self-test.mjs";

const terminal = {
  schemaVersion: 2,
  type: "self-test-terminal",
  ok: true,
  runtime: { node: "24.18.0", electron: "44.9.1", v8: "15.0" },
  suites: { reply: { cases: 1, passed: 1 } },
};

it.each([
  ['{"ok":false,"error":{"code":"WORKOUT_STORE_FAILED"}}\n', "WORKOUT_STORE_FAILED"],
  ['{"ok":false,"error":{"code":"C:\\\\Users\\\\someone"}}\n', "unknown"],
  ['{"ok":true}\n', "unknown"],
  ["", "unknown"],
])("names the failed check in %j as %s", (stdout, code) => {
  expect(selfTestFailureCode(stdout)).toBe(code);
});

it("accepts the one reply check", () => {
  expect(validateSelfTestTerminal(terminal)).toBe(terminal);
});

it.each([
  ["a failed reply", { ...terminal, suites: { reply: { cases: 1, passed: 0 } } }],
  ["more than one case", { ...terminal, suites: { reply: { cases: 2, passed: 2 } } }],
  [
    "an extra suite",
    { ...terminal, suites: { ...terminal.suites, differential: { cases: 1, passed: 1 } } },
  ],
  ["no suites", { ...terminal, suites: {} }],
  ["a failure", { ...terminal, ok: false }],
])("refuses %s", (_name, value) => {
  expect(() => validateSelfTestTerminal(value)).toThrow();
});
