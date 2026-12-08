import { readFile } from "node:fs/promises";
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

  beforeAll(async () => {
    [ci, image] = await Promise.all([
      readFile(join(repositoryRoot, ".github/workflows/ci.yml"), "utf8"),
      readFile(join(repositoryRoot, ".github/workflows/publish-image.yml"), "utf8"),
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
    expect(testGate).toContain("needs: [check, test-linux]");
    expect(ci).not.toMatch(/s8a/iu);
    expect(ci).not.toContain("test_shards:");
  });

  it("runs scoped macOS packaging and sharded E2E jobs in parallel and preserves required status names", () => {
    const native = job(ci, "desktop-packaged-native");
    const e2e = job(ci, "desktop-e2e-macos");
    const packagedStatus = job(ci, "desktop-packaged-self-test");
    const secretsStatus = job(ci, "secrets-macos");
    expect(ci.match(/runs-on: macos-[^\r\n]+/gu)).toEqual([
      "runs-on: macos-26",
      "runs-on: macos-26",
    ]);
    expect(native).toContain("runs-on: macos-26");
    expect(native).toContain("needs: desktop-scope");
    expect(native).toContain("if: needs.desktop-scope.outputs.native == 'true'");
    expect(native).toContain("Verify native application UI states");
    expect(native).toContain("run: pnpm check:ui-states");
    expect(job(ci, "check")).not.toContain("pnpm check:ui-states");
    expect(native).toContain("package:dir");
    expect(native).toContain("--prepared-package");
    expect(native).not.toContain("-- --prepared-package");
    expect(native).toContain("Test Desktop integrations on macOS");
    expect(native).toContain("tests/onboarding-first-run.integration.test.ts");
    expect(native).toContain("tests/spend-meter.integration.test.ts");
    expect(native).toContain("tests/chat-panels.integration.test.ts");
    expect(native).toContain("tests/chat-attachment-lifecycle.integration.test.ts");
    expect(native).toContain("tests/chat-queue-relaunch.integration.test.ts");
    expect(native).toContain("tests/chat-recovery-relaunch.integration.test.ts");
    expect(native).toContain("tests/chat-decision-continuation.integration.test.ts");
    expect(native).toContain("tests/chat-plan-request-relaunch.integration.test.ts");
    expect(native).not.toContain("test:e2e");
    expect(native).toContain("desktop-ui-states-macos-artifacts");
    expect(native).toContain("if: failure() || cancelled()");
    expect(native).toContain(
      "run: pnpm --filter @enduragent/desktop package:telegram-acceptance:prepared",
    );
    expect(native).toContain("Test macOS Keychain secrets");
    expect(native).toContain("node_version=\"$(node -p 'process.version')\"");
    expect(native).toContain("node ../../node_modules/vitest/vitest.mjs run tests/secrets");
    expect(native).not.toContain("@enduragent/core exec node");
    expect(e2e).toContain("runs-on: macos-26");
    expect(e2e).toContain("needs: desktop-scope");
    expect(e2e).toContain("if: needs.desktop-scope.outputs.native == 'true'");
    expect(e2e).toContain("fail-fast: false");
    expect(e2e).toContain("shard: [1, 2]");
    expect(e2e).toContain("run: pnpm --filter @enduragent/desktop build");
    expect(e2e).not.toContain("package:dir");
    expect(e2e).toContain(
      "run: pnpm --filter @enduragent/desktop test:e2e --shard=${{ matrix.shard }}/2",
    );
    expect(e2e).not.toContain("test:e2e -- ");
    expect(e2e).toContain("desktop-e2e-macos-artifacts-shard-${{ matrix.shard }}");
    expect(e2e).toContain("if: failure() || cancelled()");
    expect(packagedStatus).toContain("runs-on: ubuntu-latest");
    expect(packagedStatus).toContain(
      "needs: [desktop-scope, desktop-packaged-native, desktop-e2e-macos]",
    );
    expect(packagedStatus).toContain("E2E_RESULT: ${{ needs.desktop-e2e-macos.result }}");
    expect(packagedStatus).toContain('test "$E2E_RESULT" = success');
    expect(packagedStatus).toContain('test "$E2E_RESULT" = skipped');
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
