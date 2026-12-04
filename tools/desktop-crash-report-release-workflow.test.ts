import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { z } from "zod";

const stepSchema = z.object({
  name: z.string().optional(),
  run: z.string().optional(),
  env: z.record(z.string(), z.string()).default({}),
});
const workflowSchema = z.object({
  jobs: z.record(z.string(), z.object({ steps: z.array(stepSchema) })),
});
const repositoryRoot = fileURLToPath(new URL("../", import.meta.url));

function step(workflowName: string, jobName: string, stepName: string) {
  const workflow = workflowSchema.parse(
    parse(readFileSync(join(repositoryRoot, ".github/workflows", workflowName), "utf8")),
  );
  const found = workflow.jobs[jobName]?.steps.find((candidate) => candidate.name === stepName);
  if (found === undefined) throw new Error(`${workflowName} has no step "${stepName}"`);
  return found;
}

const DSN_CHECK = `if [ -z "\${ENDURAGENT_SENTRY_DSN:-}" ]; then
  echo "::error::Required crash report secret ENDURAGENT_SENTRY_DSN is unavailable"
  exit 1
fi
if [[ ! "$ENDURAGENT_SENTRY_DSN" =~ ^https://[0-9a-f]{32}@o[0-9]+\\.ingest\\.us\\.sentry\\.io/[0-9]+$ ]]; then
  echo "::error::ENDURAGENT_SENTRY_DSN is not a Sentry US ingest DSN"
  exit 1
fi
echo "ENDURAGENT_SENTRY_DSN is set"
`;
const BUNDLE_CHECK = `pnpm --filter @enduragent/desktop package:mac
if ! grep -rEq 'https://[0-9a-f]{32}@o[0-9]+\\.ingest\\.us\\.sentry\\.io/[0-9]+' apps/desktop/out/main; then
  echo "::error::The macOS main bundle has no crash report DSN"
  exit 1
fi
`;
const KEY = "0123456789abcdef0123456789abcdef";

function runDsnCheck(dsn: string | undefined) {
  return spawnSync("/bin/bash", ["-c", `set -euo pipefail\n${DSN_CHECK}`], {
    encoding: "utf8",
    timeout: 10_000,
    env: { PATH: "/usr/bin:/bin", ...(dsn === undefined ? {} : { ENDURAGENT_SENTRY_DSN: dsn }) },
  });
}

describe("desktop release crash-report DSN", () => {
  it("passes the secret to the macOS build and checks it before and after packaging", () => {
    const build = step(
      "desktop-release.yml",
      "sign-macos",
      "Build signed and notarized macOS envelope",
    );
    const run = build.run ?? "";

    expect(build.env.ENDURAGENT_SENTRY_DSN).toBe("${{ secrets.ENDURAGENT_SENTRY_DSN }}");
    expect(run).toContain(DSN_CHECK);
    expect(run).toContain(BUNDLE_CHECK);
    expect(run.indexOf(DSN_CHECK)).toBeLessThan(run.indexOf("package:mac"));
    const expansions = run.split("\n").filter((line) => line.includes("$ENDURAGENT_SENTRY_DSN"));
    expect(expansions).toEqual([
      `if [[ ! "$ENDURAGENT_SENTRY_DSN" =~ ^https://[0-9a-f]{32}@o[0-9]+\\.ingest\\.us\\.sentry\\.io/[0-9]+$ ]]; then`,
    ]);
  });

  it.each([
    [undefined, "Required crash report secret ENDURAGENT_SENTRY_DSN is unavailable"],
    ["", "Required crash report secret ENDURAGENT_SENTRY_DSN is unavailable"],
    [
      `https://${KEY}@o1.ingest.de.sentry.io/2`,
      "ENDURAGENT_SENTRY_DSN is not a Sentry US ingest DSN",
    ],
    [
      `https://${KEY}@o1.ingest.us.sentry.io/2\n`,
      "ENDURAGENT_SENTRY_DSN is not a Sentry US ingest DSN",
    ],
  ])("fails the release for %j without printing it", (dsn, error) => {
    const result = runDsnCheck(dsn);

    expect(result.status).toBe(1);
    expect(result.stdout).toBe(`::error::${error}\n`);
    expect(result.stderr).toBe("");
  });

  it("logs only that a US DSN is set", () => {
    const result = runDsnCheck(`https://${KEY}@o4508123456789.ingest.us.sentry.io/4508123456789`);

    expect(result.status).toBe(0);
    expect(result.stdout).toBe("ENDURAGENT_SENTRY_DSN is set\n");
    expect(`${result.stdout}${result.stderr}`).not.toContain(KEY);
  });

  it("builds the CI Store package with a synthetic DSN only", () => {
    const store = step(
      "ci.yml",
      "windows-desktop-package",
      "Build unsigned x64 Microsoft Store package",
    );

    expect(store.env.ENDURAGENT_SENTRY_DSN).toBe(
      `https://${"0".repeat(32)}@o0.ingest.us.sentry.io/0`,
    );
  });
});
