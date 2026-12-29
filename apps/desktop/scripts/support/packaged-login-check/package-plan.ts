import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { Configuration } from "electron-builder";
import { createPackagePlan } from "../../package-plan.mjs";

export const LOGIN_CHECK_APP_ID = "icu.enduragent.desktop.login-check";
export const LOGIN_CHECK_PACKAGE_NAME = "enduragent-desktop-login-check";
export const LOGIN_CHECK_PRODUCT_NAME = "Enduragent Login Check";
export const LOGIN_CHECK_MARKER = "enduragentDesktopLoginCheck";
export const LOGIN_CHECK_MAIN = "out/login-check/main.js";

const ENTRY_DIRECTORY = "dist/login-check/entry";
const OUTPUT_DIRECTORY = "dist/login-check/package";
const desktopRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");

function record(value: unknown, description: string): Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new TypeError(`${description} is invalid`);
  }
  return Object.fromEntries(Object.entries(value));
}

export function createLoginCheckPackagePlan() {
  const plan = createPackagePlan<Configuration>({
    desktopRoot,
    outputDirectory: OUTPUT_DIRECTORY,
    applicationRelativePath: join("mac-arm64", `${LOGIN_CHECK_PRODUCT_NAME}.app`),
    executableRelativePath: join("Contents", "MacOS", LOGIN_CHECK_PRODUCT_NAME),
    builderConfig: {
      extends: join(desktopRoot, "electron-builder.yml"),
      appId: LOGIN_CHECK_APP_ID,
      productName: LOGIN_CHECK_PRODUCT_NAME,
      directories: { output: OUTPUT_DIRECTORY },
      forceCodeSigning: false,
      extraMetadata: {
        name: LOGIN_CHECK_PACKAGE_NAME,
        productName: LOGIN_CHECK_PRODUCT_NAME,
        main: LOGIN_CHECK_MAIN,
        [LOGIN_CHECK_MARKER]: true,
      },
      files: [{ from: ENTRY_DIRECTORY, to: dirname(LOGIN_CHECK_MAIN) }],
      mac: {
        identity: "-",
        hardenedRuntime: false,
        target: [{ target: "dir", arch: ["arm64"] }],
      },
    },
  });
  return { ...plan, desktopRoot, entryFile: join(desktopRoot, ENTRY_DIRECTORY, "main.js") };
}

function requireValues(
  actual: Readonly<Record<string, unknown>>,
  expected: Readonly<Record<string, unknown>>,
  description: string,
): void {
  for (const [name, value] of Object.entries(expected)) {
    if (actual[name] !== value) throw new TypeError(`${description} has an unexpected ${name}`);
  }
}

export function verifyLoginCheckIdentity(input: {
  readonly infoPlist: unknown;
  readonly manifest: unknown;
  readonly signature: string;
}): void {
  requireValues(
    record(input.infoPlist, "login check Info.plist"),
    {
      CFBundleIdentifier: LOGIN_CHECK_APP_ID,
      CFBundleName: LOGIN_CHECK_PRODUCT_NAME,
      CFBundleExecutable: LOGIN_CHECK_PRODUCT_NAME,
    },
    "login check Info.plist",
  );
  requireValues(
    record(input.manifest, "login check manifest"),
    {
      name: LOGIN_CHECK_PACKAGE_NAME,
      productName: LOGIN_CHECK_PRODUCT_NAME,
      main: LOGIN_CHECK_MAIN,
      [LOGIN_CHECK_MARKER]: true,
      enduragentDesktopRelease: undefined,
    },
    "login check manifest",
  );
  const lines = input.signature.split(/\r?\n/u);
  for (const line of [
    `Identifier=${LOGIN_CHECK_APP_ID}`,
    "Signature=adhoc",
    "TeamIdentifier=not set",
  ]) {
    if (!lines.includes(line)) throw new TypeError(`login check signature lacks ${line}`);
  }
}
