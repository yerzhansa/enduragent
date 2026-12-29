import { expect, it } from "vitest";
import { selfTestFailureCode } from "../scripts/verify-windows-packaged-self-test.mjs";

it.each([
  ['{"ok":false,"error":{"code":"WORKOUT_STORE_FAILED"}}\n', "WORKOUT_STORE_FAILED"],
  ['{"ok":false,"error":{"code":"C:\\\\Users\\\\someone"}}\n', "unknown"],
  ['{"ok":true}\n', "unknown"],
  ["", "unknown"],
])("names the failed check in %j as %s", (stdout, code) => {
  expect(selfTestFailureCode(stdout)).toBe(code);
});
