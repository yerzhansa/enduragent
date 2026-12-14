import { mkdir } from "node:fs/promises";
import { test as base } from "@playwright/test";
import { startNetworkGuard, type NetworkGuard } from "./network-guard.js";

/** Fails the test after its fixtures close when the app reached for a non-local host. */
export const test = base.extend<{ networkGuard: NetworkGuard }>({
  // oxlint-disable-next-line no-empty-pattern
  networkGuard: async ({}, use, testInfo) => {
    const directory = testInfo.outputPath("network-guard");
    await mkdir(directory, { recursive: true });
    const guard = await startNetworkGuard(directory);
    try {
      await use(guard);
    } finally {
      await guard.close();
    }
    await guard.verify();
  },
});
