import { defineConfig } from "@playwright/test";

const MACOS_ONLY = /@macos-only/u;

const scope = process.env.ENDURAGENT_E2E_SCOPE;
if (scope !== undefined && scope !== "linux" && scope !== "macos-only") {
  throw new Error(`Unsupported ENDURAGENT_E2E_SCOPE: ${scope}`);
}

export default defineConfig({
  testDir: "./tests/e2e",
  ...(scope === "macos-only" ? { grep: MACOS_ONLY } : {}),
  ...(scope === "linux" ? { grepInvert: MACOS_ONLY } : {}),
  testIgnore: ["**/previews/**", "**/application-ui-states.spec.ts"],
  outputDir: "./test-results/e2e",
  globalSetup: "./tests/e2e/install-electron-before-workers.ts",
  fullyParallel: true,
  workers: process.env.CI ? 3 : 1,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: process.env.CI
    ? [["line"], ["html", { outputFolder: "playwright-report", open: "never" }]]
    : [["line"]],
});
