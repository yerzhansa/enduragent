import { mkdir, rm } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  buildKeychainBinding,
  copyKeychainBindingToAsarStaging,
} from "./build-keychain-binding.mjs";
import {
  buildWindowsStoreBinding,
  copyWindowsStoreBindingToAsarStaging,
} from "./build-windows-store-binding.js";

const scriptDirectory = dirname(fileURLToPath(import.meta.url));
const desktopRoot = resolve(scriptDirectory, "..");
const outputRoot = join(desktopRoot, "dist");
const asarOutput = join(outputRoot, "self-test-asar");

async function main(): Promise<void> {
  if (process.argv.length !== 2) throw new Error("arguments are not supported");
  await rm(asarOutput, { recursive: true, force: true });
  await mkdir(asarOutput, { recursive: true });
  try {
    await buildKeychainBinding(desktopRoot);
    await copyKeychainBindingToAsarStaging(desktopRoot, asarOutput);
    await buildWindowsStoreBinding(desktopRoot);
    await copyWindowsStoreBindingToAsarStaging(desktopRoot, asarOutput);
  } catch (error) {
    await rm(asarOutput, { recursive: true, force: true });
    throw error;
  }
}

await main();
