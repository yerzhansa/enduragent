import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { z } from "zod";

const jobSchema = z.object({
  if: z.string().optional(),
  env: z.record(z.string(), z.string()).default({}),
  steps: z.array(z.object({ uses: z.string().optional(), run: z.string().optional() })),
});
const workflowSchema = z.object({ jobs: z.record(z.string(), jobSchema) });
type Job = z.infer<typeof jobSchema>;

const repositoryRoot = fileURLToPath(new URL("../", import.meta.url));
const versionPr = workflowSchema.parse(
  parse(readFileSync(join(repositoryRoot, ".github/workflows/version-pr.yml"), "utf8")),
);

function desktopCoordinator(): Job {
  const result = versionPr.jobs["desktop-coordinator"];
  if (!result) throw new Error("Missing workflow job desktop-coordinator");
  return result;
}

function script(source: Job): string {
  return source.steps.flatMap((step) => step.run ?? []).join("\n");
}

describe("version PR coordinator gate", () => {
  function gateExpression(): string {
    const expression = desktopCoordinator().if;
    if (!expression) throw new Error("desktop-coordinator is missing if");
    return expression;
  }

  function pushMessageWouldRunCoordinator(message: string): boolean {
    const expression = gateExpression();
    const title = expression.match(/startsWith\(github\.event\.head_commit\.message, '([^']*)'\)/);
    const mergedHead = expression.match(
      /contains\(github\.event\.head_commit\.message, '([^']*)'\)/,
    );
    if (!title?.[1] || !mergedHead?.[1] || !expression.includes("||")) {
      throw new Error(`coordinator if must OR title and merged-head detection: ${expression}`);
    }
    return message.startsWith(title[1]) || message.includes(mergedHead[1]);
  }

  it("runs on pushes that carry the Version Packages title or the release branch", () => {
    expect(gateExpression()).toBe(
      "github.event_name == 'push' && (startsWith(github.event.head_commit.message, 'Version Packages') || contains(github.event.head_commit.message, 'changeset-release/main'))",
    );
  });

  it("would have run for the changeset-release merge commit that once skipped it", () => {
    const incident =
      "Merge pull request #1082 from yerzhansa/changeset-release/main\n\nVersion Packages";
    expect(pushMessageWouldRunCoordinator(incident)).toBe(true);
    expect(pushMessageWouldRunCoordinator("Version Packages")).toBe(true);
    expect(pushMessageWouldRunCoordinator("Version Packages\n\nBumps desktop.")).toBe(true);
    expect(pushMessageWouldRunCoordinator("Version Packages (#1082)")).toBe(true);
    expect(
      pushMessageWouldRunCoordinator(
        "Merge pull request #1081 from yerzhansa/cursor/catalog-usable-snapshot-bar-aacb",
      ),
    ).toBe(false);
    expect(pushMessageWouldRunCoordinator("fix: something else")).toBe(false);
  });
});

describe("desktop coordinator boundaries", () => {
  it("keeps runner paths out of every job environment", () => {
    for (const [name, value] of Object.entries(versionPr.jobs)) {
      for (const expression of Object.values(value.env)) {
        expect(expression, name).not.toMatch(/\brunner\s*(?:\.|\[)/);
      }
    }
  });

  it("keeps dependency installation outside the coordinator", () => {
    expect(script(desktopCoordinator())).not.toMatch(/(?:pnpm|npm)\s+(?:install|ci|exec)/);
    expect(desktopCoordinator().steps.some((step) => step.uses?.startsWith("pnpm/"))).toBe(false);
  });

  it("dispatches the desktop release from its validated release tag", () => {
    const desktop = script(desktopCoordinator());
    expect(desktop).toContain('gh workflow run desktop-release.yml --ref "$DESKTOP_TAG"');
    expect(desktop).toContain('if [ "$DESKTOP_TAG_COMMIT" != "$RELEASE_COMMIT" ]');
    expect(desktop).toContain('-f commit="$RELEASE_COMMIT"');
    expect(desktop).toContain('-f draft_id="$DRAFT_ID"');
    expect(desktop).toContain('-f draft_body_sha256="$RELEASE_BODY_SHA256"');
  });
});
