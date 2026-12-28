import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";

interface Step {
  readonly env: Readonly<Record<string, string>>;
  readonly run: string;
}

interface Workflow {
  readonly jobs: Readonly<
    Record<
      string,
      {
        readonly if?: string;
        readonly needs: string | readonly string[];
        readonly steps: readonly Step[];
      }
    >
  >;
}

const workflow = parse(
  readFileSync(join(resolve(import.meta.dirname, "../../.."), ".github/workflows/ci.yml"), "utf8"),
) as Workflow;

const SCOPES = ["true", "false", ""];
const RESULTS = ["success", "failure", "cancelled", "skipped"];
const REQUIRED: Readonly<Record<string, string>> = { true: "success", false: "skipped" };

function gate(name: string) {
  const job = workflow.jobs[name];
  const step = job?.steps[0];
  if (job === undefined || step === undefined) throw new TypeError(`${name} has no gate step`);
  return {
    needs: job.needs,
    env: step.env,
    passes: (values: Readonly<Record<string, string>>): boolean => {
      expect(Object.keys(values).sort()).toEqual(Object.keys(step.env).sort());
      const { status } = spawnSync("bash", ["-e", "-c", step.run], {
        env: { PATH: process.env.PATH, ...values },
      });
      return status === 0;
    },
  };
}

const REQUIRED_CHECKS = ["test", "smoke", "secrets-macos", "desktop-packaged-self-test"];

it.each(REQUIRED_CHECKS)(
  "always runs the required check %s, because GitHub counts a skipped one as passed",
  (name) => expect(workflow.jobs[name]?.if).toBe("${{ always() }}"),
);

it.each(REQUIRED_CHECKS)("shows %s every failure of the jobs it judges", (name) => {
  const judged = [workflow.jobs[name]?.needs ?? []].flat();
  expect(judged).not.toEqual([]);
  for (const job of judged) {
    expect(workflow.jobs[job], job).toBeDefined();
    expect(JSON.stringify(workflow.jobs[job]), job).not.toContain('"continue-on-error"');
  }
});

describe.skipIf(process.platform === "win32")("CI gate scripts", () => {
  it("lets secrets-macos pass only when the Mac job did what the mac scope asked", () => {
    const secrets = gate("secrets-macos");
    expect(secrets.env).toEqual({
      SCOPE_RESULT: "${{ needs.desktop-scope.result }}",
      MAC_SCOPE: "${{ needs.desktop-scope.outputs.mac }}",
      PACKAGED_RESULT: "${{ needs.desktop-packaged-native.result }}",
    });
    for (const scopeResult of RESULTS) {
      for (const mac of SCOPES) {
        for (const packaged of RESULTS) {
          expect(
            secrets.passes({
              SCOPE_RESULT: scopeResult,
              MAC_SCOPE: mac,
              PACKAGED_RESULT: packaged,
            }),
            `scope=${scopeResult} mac=${mac} packaged=${packaged}`,
          ).toBe(scopeResult === "success" && packaged === REQUIRED[mac]);
        }
      }
    }
  });

  it("lets desktop-packaged-self-test pass only when every desktop job did what its scope asked", () => {
    const packaged = gate("desktop-packaged-self-test");
    const linuxJobs = {
      E2E_RESULT: "desktop-e2e-linux",
      INTEGRATION_RESULT: "desktop-integration-linux",
      UI_STATES_RESULT: "desktop-ui-states-linux",
    };
    expect(packaged.needs).toEqual([
      "desktop-scope",
      "desktop-packaged-native",
      ...Object.values(linuxJobs),
    ]);
    expect(packaged.env).toEqual({
      SCOPE_RESULT: "${{ needs.desktop-scope.result }}",
      MAC_SCOPE: "${{ needs.desktop-scope.outputs.mac }}",
      NATIVE_SCOPE: "${{ needs.desktop-scope.outputs.native }}",
      PACKAGED_RESULT: "${{ needs.desktop-packaged-native.result }}",
      ...Object.fromEntries(
        Object.entries(linuxJobs).map(([name, job]) => [name, `\${{ needs.${job}.result }}`]),
      ),
    });
    for (const mac of SCOPES) {
      for (const native of SCOPES) {
        const asked = {
          SCOPE_RESULT: "success",
          MAC_SCOPE: mac,
          NATIVE_SCOPE: native,
          PACKAGED_RESULT: REQUIRED[mac] ?? "skipped",
          ...Object.fromEntries(
            Object.keys(linuxJobs).map((name) => [name, REQUIRED[native] ?? "skipped"]),
          ),
        };
        const known = mac !== "" && native !== "";
        expect(packaged.passes(asked), `mac=${mac} native=${native}`).toBe(known);
        if (!known) continue;
        expect(packaged.passes({ ...asked, SCOPE_RESULT: "failure" })).toBe(false);
        for (const name of ["PACKAGED_RESULT", ...Object.keys(linuxJobs)]) {
          const required = REQUIRED[name === "PACKAGED_RESULT" ? mac : native];
          for (const result of RESULTS) {
            expect(
              packaged.passes({ ...asked, [name]: result }),
              `mac=${mac} native=${native} ${name}=${result}`,
            ).toBe(result === required);
          }
        }
      }
    }
  });
});
