import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { z } from "zod";

const stepSchema = z.object({
  id: z.string().optional(),
  name: z.string().optional(),
  uses: z.string().optional(),
  run: z.string().optional(),
  if: z.union([z.string(), z.boolean()]).optional(),
  "continue-on-error": z.boolean().optional(),
  env: z.record(z.string(), z.string()).default({}),
  with: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).default({}),
});

const jobSchema = z.object({
  "runs-on": z.string(),
  environment: z.string().optional(),
  needs: z.union([z.string(), z.array(z.string())]).default([]),
  permissions: z.record(z.string(), z.string()).default({}),
  strategy: z
    .object({
      "fail-fast": z.boolean().optional(),
      matrix: z.object({ runner: z.array(z.string()) }).optional(),
    })
    .optional(),
  steps: z.array(stepSchema),
});

const workflowSchema = z.object({
  jobs: z.record(z.string(), jobSchema),
});

const repositoryRoot = fileURLToPath(new URL("../", import.meta.url));

function loadWorkflow(name: string) {
  return workflowSchema.parse(
    parse(readFileSync(join(repositoryRoot, ".github/workflows", name), "utf8")),
  );
}

describe("Windows Store release workflow contract", () => {
  it("builds, smoke-tests on Windows 11 and Windows Server 2022, and publishes the verified Store bundle", () => {
    const workflow = loadWorkflow("desktop-windows-release.yml");
    const build = workflow.jobs["build-windows-store"];
    const smoke = workflow.jobs["smoke-windows-store"];
    const publish = workflow.jobs["publish-store-artifact"];

    expect(build?.environment).toBe("desktop-windows-store");
    expect(build?.["runs-on"]).toBe("windows-latest");
    const packageStep = build?.steps.find(
      (step) => step.name === "Build unsigned x64 Microsoft Store package",
    );
    expect(packageStep?.env.ENDURAGENT_STORE_IDENTITY_NAME).toBe(
      "${{ vars.ENDURAGENT_STORE_IDENTITY_NAME }}",
    );
    expect(packageStep?.env.ENDURAGENT_STORE_PUBLISHER).toBe(
      "${{ vars.ENDURAGENT_STORE_PUBLISHER }}",
    );
    expect(packageStep?.env.ENDURAGENT_STORE_PUBLISHER_DISPLAY_NAME).toBe(
      "${{ vars.ENDURAGENT_STORE_PUBLISHER_DISPLAY_NAME }}",
    );
    expect(packageStep?.env.ENDURAGENT_SENTRY_DSN).toBe("${{ secrets.ENDURAGENT_SENTRY_DSN }}");

    expect(smoke?.strategy?.matrix?.runner).toEqual(["windows-latest", "windows-2022"]);
    expect(smoke?.steps.some((step) => step.run?.includes("Add-AppxPackage -Register"))).toBe(true);
    expect(
      smoke?.steps.some((step) =>
        step.run?.includes("verify-windows-packaged-self-test.mjs --executable"),
      ),
    ).toBe(true);
    expect(smoke?.steps.some((step) => step.if === "always()")).toBe(true);

    expect(publish?.needs).toEqual([
      "resolve-release",
      "build-windows-store",
      "smoke-windows-store",
    ]);
    const proveIndex =
      publish?.steps.findIndex(
        (step) => step.name === "Prove bundled catalog from the Store package",
      ) ?? -1;
    const uploadIndex =
      publish?.steps.findIndex((step) => step.name === "Upload verified Store release bundle") ??
      -1;
    expect(proveIndex).toBeGreaterThan(-1);
    expect(uploadIndex).toBeGreaterThan(proveIndex);
    const assembleStep = publish?.steps.find(
      (step) => step.name === "Assemble verified Store release bundle",
    );
    expect(assembleStep?.run).toContain("tools/windows-store-release-notes.ts");
    expect(assembleStep?.run).toContain("SHA256SUMS.txt");
    expect(assembleStep?.run).toContain("manifest.json");
    const uploadStep = publish?.steps.find(
      (step) => step.name === "Upload verified Store release bundle",
    );
    expect(uploadStep?.with.name).toBe(
      "windows-store-release-${{ needs.resolve-release.outputs.version }}",
    );
  });

  it("dispatches desktop-windows-release.yml from desktop-release.yml after macOS publication without blocking macOS", () => {
    const desktopRelease = loadWorkflow("desktop-release.yml");
    const publish = desktopRelease.jobs["publish-release"];
    expect(publish?.permissions).toEqual({ actions: "write", contents: "write" });
    const dispatchStep = publish?.steps.find(
      (step) => step.name === "Dispatch Windows Store release build",
    );
    expect(dispatchStep?.["continue-on-error"]).toBe(true);
    expect(dispatchStep?.run).toContain(
      'gh workflow run desktop-windows-release.yml --ref main -f version="$DESKTOP_VERSION"',
    );
  });
});
