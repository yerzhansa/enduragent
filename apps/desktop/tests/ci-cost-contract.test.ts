import { access, readFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");

function job(workflow: string, name: string): string {
  const section = workflow.split(`  ${name}:\n`)[1]?.split(/\r?\n  [a-z0-9_-]+:\r?\n/u)[0];
  if (section === undefined) throw new TypeError(`workflow job ${name} is missing`);
  return section;
}

describe("CI cost contract", () => {
  let ci = "";
  let image = "";
  let e2eConfig = "";
  let uiStatesConfig = "";

  beforeAll(async () => {
    [ci, image, e2eConfig, uiStatesConfig] = await Promise.all([
      readFile(join(repositoryRoot, ".github/workflows/ci.yml"), "utf8"),
      readFile(join(repositoryRoot, ".github/workflows/publish-image.yml"), "utf8"),
      readFile(join(repositoryRoot, "apps/desktop/playwright.e2e.config.ts"), "utf8"),
      readFile(join(repositoryRoot, "apps/desktop/playwright.ui-states.config.ts"), "utf8"),
    ]);
  });

  it("runs Linux static checks and parallel 4-shard workspace tests concurrently", () => {
    const check = job(ci, "check");
    const testLinux = job(ci, "test-linux");
    const testGate = job(ci, "test");
    expect(check.match(/pnpm install --frozen-lockfile/gu)).toHaveLength(1);
    expect(check).toContain("run: pnpm check");
    expect(check).toContain("Pack and smoke cycling-coach");
    expect(check).not.toContain("Test Desktop E2E on Linux");
    expect(check).not.toContain("xvfb-run");
    expect(testLinux).toContain("shard: [1, 2, 3, 4]");
    expect(testLinux).toContain("pnpm exec vitest run --shard=${{ matrix.shard }}/4");
    expect(testLinux).toContain(
      "if: ${{ always() && needs.desktop-scope.outputs.tests != 'false' }}",
    );
    expect(testGate).toContain("needs: [desktop-scope, check, test-linux, policy-gate]");
    expect(ci).not.toMatch(/s8a/iu);
    expect(ci).not.toContain("test_shards:");
  });

  it("splits Desktop E2E and integrations onto Linux while keeping macOS native checks on two runners", async () => {
    const native = job(ci, "desktop-packaged-native");
    const e2eMacos = job(ci, "desktop-e2e-macos");
    const e2eLinux = job(ci, "desktop-e2e-linux");
    const integrationLinux = job(ci, "desktop-integration-linux");
    const packagedStatus = job(ci, "desktop-packaged-self-test");
    const secretsStatus = job(ci, "secrets-macos");
    expect(ci.match(/runs-on: macos-[^\r\n]+/gu)).toEqual([
      "runs-on: macos-26",
      "runs-on: macos-26",
    ]);
    expect(native).toContain("runs-on: macos-26");
    expect(native).toContain("needs: desktop-scope");
    expect(native).toContain("if: needs.desktop-scope.outputs.native == 'true'");
    expect(native).toContain("package:dir");
    expect(native).toContain("--prepared-package");
    expect(native).not.toContain("-- --prepared-package");
    expect(native).not.toContain("test:e2e");
    expect(native).not.toContain("pnpm check:ui-states");
    expect(job(ci, "check")).not.toContain("pnpm check:ui-states");
    expect(native).toContain(
      "run: pnpm --filter @enduragent/desktop package:telegram-acceptance:prepared",
    );
    expect(native).toContain("Test macOS Keychain secrets");
    expect(native).toContain("node_version=\"$(node -p 'process.version')\"");
    expect(native).toContain("node ../../node_modules/vitest/vitest.mjs run tests/secrets");
    expect(native).not.toContain("@enduragent/core exec node");

    expect(e2eMacos).toContain("runs-on: macos-26");
    expect(e2eMacos).toContain("needs: desktop-scope");
    expect(e2eMacos).toContain("if: needs.desktop-scope.outputs.native == 'true'");
    expect(e2eMacos).not.toContain("matrix:");
    expect(e2eMacos).not.toContain("package:dir");
    expect(e2eMacos).toContain("run: pnpm --filter @enduragent/desktop build");
    expect(e2eMacos).toContain("Verify native application UI states");
    expect(e2eMacos).toContain("run: pnpm check:ui-states");
    expect(e2eMacos).toContain("desktop-ui-states-macos-artifacts");
    expect(e2eMacos).toContain("ENDURAGENT_E2E_SCOPE: macos-only");
    expect(e2eMacos).toContain("run: pnpm --filter @enduragent/desktop test:e2e");
    expect(e2eMacos).toContain("desktop-e2e-macos-artifacts");
    expect(e2eMacos).toContain("if: failure() || cancelled()");

    expect(e2eLinux).toContain("runs-on: ubuntu-latest");
    expect(e2eLinux).toContain("needs: desktop-scope");
    expect(e2eLinux).toContain("if: needs.desktop-scope.outputs.native == 'true'");
    expect(e2eLinux).toContain("fail-fast: false");
    expect(e2eLinux).toContain("shard: [1, 2, 3, 4, 5, 6]");
    expect(e2eLinux).toContain("ENDURAGENT_E2E_SCOPE: linux");
    expect(e2eLinux).toContain("run: pnpm --filter @enduragent/desktop build");
    expect(e2eLinux).not.toContain("package:dir");
    expect(e2eLinux).toContain(
      "run: pnpm --filter @enduragent/desktop exec playwright install-deps chromium",
    );
    expect(e2eLinux).toContain(
      'run: xvfb-run -a -s "-screen 0 1600x1600x24" pnpm --filter @enduragent/desktop test:e2e --shard=${{ matrix.shard }}/6',
    );
    expect(e2eLinux).not.toContain("test:e2e -- ");
    expect(e2eLinux).toContain("desktop-e2e-linux-artifacts-shard-${{ matrix.shard }}");
    expect(e2eLinux).toContain("if: failure() || cancelled()");

    expect(integrationLinux).toContain("runs-on: ubuntu-latest");
    expect(integrationLinux).toContain("needs: desktop-scope");
    expect(integrationLinux).toContain("if: needs.desktop-scope.outputs.native == 'true'");
    expect(integrationLinux).toContain('ENDURAGENT_LINUX_DESKTOP_TESTS: "1"');
    expect(integrationLinux).toContain("Test Desktop integrations on Linux");
    expect(integrationLinux).toContain("--maxWorkers=3");
    expect(integrationLinux).toContain("tests/onboarding-first-run.integration.test.ts");
    expect(integrationLinux).toContain("tests/spend-meter.integration.test.ts");
    expect(integrationLinux).toContain("tests/chat-panels.integration.test.ts");
    expect(integrationLinux).toContain("tests/chat-attachment-lifecycle.integration.test.ts");
    expect(integrationLinux).toContain("tests/chat-queue-relaunch.integration.test.ts");
    expect(integrationLinux).toContain("tests/chat-recovery-relaunch.integration.test.ts");
    expect(integrationLinux).toContain("tests/chat-decision-continuation.integration.test.ts");

    expect(e2eConfig).toContain("fullyParallel: true");
    expect(e2eConfig).toContain("workers: process.env.CI ? 3 : 1");
    expect(uiStatesConfig).toContain("fullyParallel: true");
    expect(uiStatesConfig).toContain("workers: 3");

    const macosOnlySpecs = [...e2eConfig.matchAll(/"\*\*\/([^"]+\.spec\.ts)"/gu)]
      .map((match) => match[1])
      .filter(
        (name): name is string => name !== undefined && name !== "application-ui-states.spec.ts",
      );
    expect(macosOnlySpecs.length).toBeGreaterThanOrEqual(4);
    for (const spec of macosOnlySpecs) {
      await expect(
        access(join(repositoryRoot, "apps/desktop/tests/e2e", spec)),
      ).resolves.toBeUndefined();
    }

    expect(packagedStatus).toContain("runs-on: ubuntu-latest");
    expect(packagedStatus).toContain("desktop-packaged-native");
    expect(packagedStatus).toContain("desktop-e2e-macos");
    expect(packagedStatus).toContain("desktop-e2e-linux");
    expect(packagedStatus).toContain("desktop-integration-linux");
    expect(packagedStatus).toContain("E2E_MACOS_RESULT: ${{ needs.desktop-e2e-macos.result }}");
    expect(packagedStatus).toContain("E2E_LINUX_RESULT: ${{ needs.desktop-e2e-linux.result }}");
    expect(packagedStatus).toContain(
      "INTEGRATION_LINUX_RESULT: ${{ needs.desktop-integration-linux.result }}",
    );
    expect(packagedStatus).toContain('test "$E2E_MACOS_RESULT" = success');
    expect(packagedStatus).toContain('test "$E2E_LINUX_RESULT" = success');
    expect(packagedStatus).toContain('test "$INTEGRATION_LINUX_RESULT" = success');
    expect(packagedStatus).toContain('test "$E2E_MACOS_RESULT" = skipped');
    expect(packagedStatus).toContain('test "$E2E_LINUX_RESULT" = skipped');
    expect(packagedStatus).toContain('test "$INTEGRATION_LINUX_RESULT" = skipped');
    expect(secretsStatus).toContain("runs-on: ubuntu-latest");
    expect(secretsStatus).toContain("needs: [desktop-scope, desktop-packaged-native]");
    expect(ci).not.toContain("desktop-integration-macos:");
  });

  it("detects native scope before installing workspace dependencies", () => {
    const scope = job(ci, "desktop-scope");
    expect(scope).toContain("native: ${{ steps.scope.outputs.native }}");
    expect(scope).toContain("fetch-depth: 0");
    expect(scope).toContain("node-version: 24");
    expect(scope).toContain("run: node tools/ui-verification/desktop-scope.ts");
    expect(scope.indexOf("actions/setup-node@")).toBeLessThan(scope.indexOf("- id: scope"));
    expect(scope).toContain(
      "BASE_SHA: ${{ github.event.pull_request.base.sha || github.event.inputs.base_sha || github.event.before }}",
    );
    expect(scope).not.toContain("pnpm install");
    expect(ci).not.toContain("preview-scope");
    expect(ci).not.toContain("outputs.previews");
    expect(ci).not.toContain("playwright install chromium");
  });

  it("scopes Windows Store packaging and leaves synthetic contracts on Linux", () => {
    const windows = job(ci, "windows-desktop-package");
    expect(windows).toContain("needs: desktop-scope");
    expect(windows).toContain("needs.desktop-scope.outputs.native == 'true'");
    expect(windows).toContain("package:win-store");
    expect(windows).toContain("verify-windows-packaged-self-test.mjs --executable");
    expect(windows).not.toContain("package:win\n");
    expect(windows).not.toContain("test:windows-installed-self-test");
    expect(windows).not.toContain("vitest run");
  });

  it("self-tests the built Store package below Windows 11 without rebuilding it", () => {
    expect(job(ci, "windows-desktop-package")).toContain("name: windows-store-package");
    const store = job(ci, "windows-store-package-before-windows-11");
    expect(store).toContain("needs: windows-desktop-package");
    expect(store).toContain("runs-on: windows-2022");
    expect(store).toContain("if ($build -ge 22000)");
    expect(store).toContain("name: windows-store-package");
    expect(store).toContain("verify-windows-packaged-self-test.mjs --executable");
    expect(store).toContain('pnpm --filter "@enduragent/coach..." build');
    expect(store).toContain("Import-Module Appx -UseWindowsPowerShell");
    expect(store).not.toContain("package:win-store");
  });

  it("caches Docker layers and cancels obsolete image builds", () => {
    expect(image).toContain("cancel-in-progress: true");
    expect(image).toContain("cache-from: type=gha,scope=cycling-coach");
    expect(image).toContain("cache-to: type=gha,mode=max,scope=cycling-coach");
  });
});
