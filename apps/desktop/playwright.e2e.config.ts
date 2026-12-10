import { defineConfig } from "@playwright/test";

const MACOS_ONLY_E2E_SPECS = [
  "**/activity-review-planned-done-layout.spec.ts",
  "**/coach-search.spec.ts",
  "**/crashed-window-reopen.spec.ts",
  "**/credential-repair-retries-itself.spec.ts",
  "**/desktop-launch.spec.ts",
  "**/desktop-stdio-epipe-and-fixture-cleanup.spec.ts",
  "**/repro-llm-picker-keychain-unlock-setup-save.spec.ts",
  "**/repro-llm-picker-reset-uncertain-storage.spec.ts",
  "**/usage-events-privacy.spec.ts",
];

const scope = process.env.ENDURAGENT_E2E_SCOPE;
if (scope !== undefined && scope !== "linux" && scope !== "macos-only") {
  throw new Error(`Unsupported ENDURAGENT_E2E_SCOPE: ${scope}`);
}

const baseTestIgnore = ["**/previews/**", "**/application-ui-states.spec.ts"];

export default defineConfig({
  testDir: "./tests/e2e",
  ...(scope === "macos-only" ? { testMatch: MACOS_ONLY_E2E_SPECS } : {}),
  testIgnore: scope === "linux" ? [...baseTestIgnore, ...MACOS_ONLY_E2E_SPECS] : baseTestIgnore,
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
