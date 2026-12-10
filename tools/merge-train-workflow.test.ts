import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { parse } from "yaml";
import { z } from "zod";

const stepSchema = z.object({
  id: z.string().optional(),
  name: z.string().optional(),
  uses: z.string().optional(),
  run: z.string().optional(),
  if: z.string().optional(),
  env: z.record(z.string(), z.string()).default({}),
});

const jobSchema = z.object({
  if: z.string().optional(),
  "runs-on": z.string(),
  "timeout-minutes": z.number().optional(),
  steps: z.array(stepSchema),
});

const workflowSchema = z.object({
  name: z.string(),
  on: z.record(z.string(), z.unknown()),
  permissions: z.record(z.string(), z.string()),
  concurrency: z.object({
    group: z.string(),
    "cancel-in-progress": z.boolean(),
  }),
  jobs: z.record(z.string(), jobSchema),
});

interface QueuePrFixture {
  readonly number: number;
  readonly title: string;
  readonly isDraft: boolean;
  readonly headRefName: string;
  readonly baseRefName: string;
  readonly createdAt: string;
  readonly author: {
    readonly login: string;
    readonly is_bot?: boolean;
  };
  readonly labels: readonly { readonly name: string }[];
}

interface PrDetailFixture {
  readonly number: number;
  readonly headRefName: string;
  readonly headRefOid: string;
  readonly mergeStateStatus: "CLEAN" | "BEHIND" | "DIRTY" | "BLOCKED";
  readonly statusCheckRollup: readonly {
    readonly name: string;
    readonly status: string;
    readonly conclusion: string;
  }[];
}

interface MainCiRunFixture {
  readonly conclusion: string | null;
  readonly headSha: string;
}

interface RunOptions {
  readonly mergeTrainPaused?: string;
  readonly hasCustomToken?: boolean;
  readonly mainCiRuns?: readonly MainCiRunFixture[];
  readonly mainCiLookupFails?: boolean;
  readonly queue?: readonly QueuePrFixture[];
  readonly prDetails?: Readonly<Record<string, PrDetailFixture>>;
  readonly failingDispatches?: readonly string[];
  readonly mainSha?: string;
}

const repositoryRoot = fileURLToPath(new URL("../", import.meta.url));

function loadMergeTrainWorkflow() {
  return workflowSchema.parse(
    parse(readFileSync(join(repositoryRoot, ".github/workflows/merge-train.yml"), "utf8")),
  );
}

const mergeTrain = loadMergeTrainWorkflow();
const advanceJob = mergeTrain.jobs.advance;
if (!advanceJob) {
  throw new Error("Missing advance job in .github/workflows/merge-train.yml");
}
const advanceStep = advanceJob.steps[0];
if (!advanceStep?.run) {
  throw new Error("Missing advance run step in .github/workflows/merge-train.yml");
}

const directories: string[] = [];

afterEach(() => {
  for (const directory of directories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

function passingChecks(): PrDetailFixture["statusCheckRollup"] {
  return [
    { name: "test", status: "COMPLETED", conclusion: "SUCCESS" },
    { name: "smoke", status: "COMPLETED", conclusion: "SUCCESS" },
    { name: "secrets-macos", status: "COMPLETED", conclusion: "SUCCESS" },
    { name: "desktop-packaged-self-test", status: "COMPLETED", conclusion: "SUCCESS" },
  ];
}

function makePr(
  number: number,
  overrides: Partial<QueuePrFixture> = {},
): QueuePrFixture {
  return {
    number,
    title: `feat(core): change ${number}`,
    isDraft: false,
    headRefName: `feature/change-${number}`,
    baseRefName: "main",
    createdAt: `2026-12-09T10:${String(number % 60).padStart(2, "0")}:00Z`,
    author: { login: "fixture-owner", is_bot: false },
    labels: [{ name: "merge-train" }],
    ...overrides,
  };
}

function makeCleanDetail(
  number: number,
  overrides: Partial<PrDetailFixture> = {},
): PrDetailFixture {
  return {
    number,
    headRefName: `feature/change-${number}`,
    headRefOid: String(number).padStart(40, "a"),
    mergeStateStatus: "CLEAN",
    statusCheckRollup: passingChecks(),
    ...overrides,
  };
}

function runMergeTrain(options: RunOptions) {
  const directory = mkdtempSync(join(tmpdir(), "merge-train-workflow-"));
  directories.push(directory);
  const bin = join(directory, "bin");
  const log = join(directory, "calls.jsonl");
  const statePath = join(directory, "fixture-state.json");
  mkdirSync(bin);
  writeFileSync(log, "");
  writeFileSync(
    statePath,
    JSON.stringify({
      mainCiRuns: options.mainCiRuns ?? [{ conclusion: "success", headSha: "1111111111111111" }],
      mainCiLookupFails: options.mainCiLookupFails ?? false,
      queue: options.queue ?? [],
      prDetails: options.prDetails ?? {},
      failingDispatches: options.failingDispatches ?? [],
      mainSha: options.mainSha ?? "9".repeat(40),
    }),
  );

  const fakeGh = `#!${process.execPath}
const fs = require("node:fs");
const args = process.argv.slice(2);
fs.appendFileSync(process.env.CALL_LOG, JSON.stringify(["gh", ...args]) + "\\n");
const state = JSON.parse(fs.readFileSync(process.env.FIXTURE_STATE, "utf8"));

if (args[0] === "run" && args[1] === "list") {
  if (state.mainCiLookupFails) {
    console.error("HTTP 502 Bad Gateway");
    process.exit(1);
  }
  console.log(JSON.stringify(state.mainCiRuns));
  process.exit(0);
}

if (args[0] === "pr" && args[1] === "list") {
  console.log(JSON.stringify(state.queue));
  process.exit(0);
}

if (args[0] === "pr" && args[1] === "view") {
  const detail = state.prDetails[args[2]];
  if (!detail) {
    console.error("Unknown PR " + args[2]);
    process.exit(1);
  }
  console.log(JSON.stringify(detail));
  process.exit(0);
}

if (args[0] === "pr" && ["merge", "update-branch", "edit", "comment"].includes(args[1])) {
  process.exit(0);
}

if (args[0] === "api") {
  if (args.includes("--jq")) {
    console.log(state.mainSha);
  } else {
    console.log(JSON.stringify({ object: { sha: state.mainSha } }));
  }
  process.exit(0);
}

if (args[0] === "workflow" && args[1] === "run") {
  if (state.failingDispatches.includes(args[2])) {
    console.error("Failed to dispatch " + args[2]);
    process.exit(1);
  }
  process.exit(0);
}

console.error("Unexpected gh invocation: " + args.join(" "));
process.exit(1);
`;
  writeFileSync(join(bin, "gh"), fakeGh, { mode: 0o755 });

  const env: NodeJS.ProcessEnv = {
    PATH: [bin, dirname(process.execPath), "/usr/bin", "/bin"].join(delimiter),
    HOME: directory,
    CALL_LOG: log,
    FIXTURE_STATE: statePath,
    GH_TOKEN: "fixture-token",
    HAS_CUSTOM_TOKEN: String(options.hasCustomToken ?? false),
    REPO: "fixture/project",
    REPO_OWNER: "fixture-owner",
  };
  if (options.mergeTrainPaused !== undefined) {
    env.MERGE_TRAIN_PAUSED = options.mergeTrainPaused;
  }

  const result = spawnSync("/bin/bash", ["-c", advanceStep.run ?? ""], {
    cwd: directory,
    encoding: "utf8",
    timeout: 25_000,
    env,
  });

  const calls = readFileSync(log, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((line) => z.array(z.string()).parse(JSON.parse(line)));

  return { result, calls };
}

function subcommand(call: readonly string[]): string {
  return call.slice(0, 3).join(" ");
}

describe("merge-train workflow contract", () => {
  it("keeps permissions, serialized concurrency, triggers, and env boundaries intact", () => {
    expect(mergeTrain.permissions).toEqual({
      contents: "write",
      "pull-requests": "write",
      actions: "write",
    });
    expect(mergeTrain.concurrency).toEqual({
      group: "merge-train",
      "cancel-in-progress": false,
    });
    expect(Object.keys(mergeTrain.on).sort()).toEqual([
      "pull_request",
      "push",
      "workflow_dispatch",
      "workflow_run",
    ]);
    expect(advanceJob.if).toContain("github.event.label.name == 'merge-train'");
    expect(advanceJob.if).toContain("github.event.label.name == 'fix-main'");
    expect(advanceStep.env).toEqual({
      GH_TOKEN: "${{ secrets.MERGE_TRAIN_TOKEN || secrets.GITHUB_TOKEN }}",
      HAS_CUSTOM_TOKEN: "${{ secrets.MERGE_TRAIN_TOKEN != '' }}",
      MERGE_TRAIN_PAUSED: "${{ vars.MERGE_TRAIN_PAUSED }}",
      REPO: "${{ github.repository }}",
      REPO_OWNER: "${{ github.repository_owner }}",
    });
    expect(advanceStep.run).not.toContain("${{");
  });
});

describe("merge-train shell guard behavior", { timeout: 30_000 }, () => {
  it("exits 0 with a notice and makes no gh calls when MERGE_TRAIN_PAUSED is true", () => {
    const { result, calls } = runMergeTrain({
      mergeTrainPaused: "true",
      queue: [makePr(10)],
      prDetails: { "10": makeCleanDetail(10) },
    });

    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toContain("::notice::");
    expect(result.stdout).toContain("MERGE_TRAIN_PAUSED=true");
    expect(calls).toEqual([]);
  });

  it("proceeds normally when MERGE_TRAIN_PAUSED is unset or false", () => {
    for (const pausedValue of [undefined, "", "false"]) {
      const { result, calls } = runMergeTrain({
        mergeTrainPaused: pausedValue,
        queue: [makePr(12)],
        prDetails: { "12": makeCleanDetail(12) },
      });

      expect(result.status, result.stderr).toBe(0);
      expect(calls).toContainEqual([
        "gh",
        "pr",
        "merge",
        "12",
        "-R",
        "fixture/project",
        "--squash",
        "--delete-branch",
      ]);
    }
  });

  it.each(["failure", "timed_out", "cancelled", "startup_failure", "action_required"])(
    "halts non-fix-main PRs when latest completed main CI concluded with %s",
    (conclusion) => {
      const { result, calls } = runMergeTrain({
        mainCiRuns: [{ conclusion, headSha: "deadbeef12345678" }],
        queue: [makePr(20)],
        prDetails: { "20": makeCleanDetail(20) },
      });

      expect(result.status, result.stderr).toBe(0);
      expect(result.stdout).toContain("::warning::");
      expect(result.stdout).toContain("deadbeef12345678");
      expect(result.stdout).toContain(conclusion);
      expect(calls).toEqual([
        [
          "gh",
          "run",
          "list",
          "-R",
          "fixture/project",
          "--workflow",
          "ci.yml",
          "--branch",
          "main",
          "--status",
          "completed",
          "--limit",
          "1",
          "--json",
          "conclusion,headSha",
        ],
        [
          "gh",
          "pr",
          "list",
          "-R",
          "fixture/project",
          "--state",
          "open",
          "--label",
          "merge-train",
          "--limit",
          "30",
          "--json",
          "number,title,isDraft,headRefName,baseRefName,createdAt,author,labels",
        ],
      ]);
    },
  );

  it("fails safe when latest completed main CI has a null conclusion", () => {
    const { result, calls } = runMergeTrain({
      mainCiRuns: [{ conclusion: null, headSha: "bad00000" }],
      queue: [makePr(21)],
      prDetails: { "21": makeCleanDetail(21) },
    });

    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toContain("::warning::");
    expect(calls.map(subcommand)).toEqual(["gh run list", "gh pr list"]);
  });

  it("fails closed without merging when the main CI status lookup errors", () => {
    const { result, calls } = runMergeTrain({
      mainCiLookupFails: true,
      queue: [makePr(22, { labels: [{ name: "merge-train" }, { name: "fix-main" }] })],
      prDetails: { "22": makeCleanDetail(22) },
    });

    expect(result.status).not.toBe(0);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.slice(0, 3)).toEqual(["gh", "run", "list"]);
  });

  it("skips feature PRs and merges a fix-main PR while main is red", () => {
    const { result, calls } = runMergeTrain({
      mainCiRuns: [{ conclusion: "failure", headSha: "c14b8dfe5" }],
      queue: [
        makePr(101, {
          createdAt: "2026-12-09T09:00:00Z",
          labels: [{ name: "merge-train" }],
        }),
        makePr(102, {
          createdAt: "2026-12-09T09:05:00Z",
          labels: [{ name: "merge-train" }, { name: "fix-main" }],
        }),
      ],
      prDetails: {
        "101": makeCleanDetail(101),
        "102": makeCleanDetail(102),
      },
    });

    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toContain("::warning::");
    expect(calls.some((call) => call.includes("101"))).toBe(false);
    expect(calls.map(subcommand)).toEqual([
      "gh run list",
      "gh pr list",
      "gh pr view",
      "gh pr merge",
      "gh workflow run",
      "gh workflow run",
      "gh workflow run",
    ]);
    expect(calls).toContainEqual([
      "gh",
      "pr",
      "view",
      "102",
      "-R",
      "fixture/project",
      "--json",
      "number,headRefName,headRefOid,mergeStateStatus,statusCheckRollup",
    ]);
    expect(calls).toContainEqual([
      "gh",
      "pr",
      "merge",
      "102",
      "-R",
      "fixture/project",
      "--squash",
      "--delete-branch",
    ]);
    expect(calls.filter((call) => subcommand(call) === "gh workflow run")).toEqual([
      ["gh", "workflow", "run", "ci.yml", "-R", "fixture/project", "--ref", "main"],
      ["gh", "workflow", "run", "version-pr.yml", "-R", "fixture/project", "--ref", "main"],
      ["gh", "workflow", "run", "merge-train.yml", "-R", "fixture/project", "--ref", "main"],
    ]);
  });

  it("dispatches ci.yml, version-pr.yml, and merge-train.yml on main under GITHUB_TOKEN", () => {
    const { result, calls } = runMergeTrain({
      hasCustomToken: false,
      mainCiRuns: [],
      queue: [makePr(40)],
      prDetails: { "40": makeCleanDetail(40) },
    });

    expect(result.status, result.stderr).toBe(0);
    const mergeIndex = calls.findIndex((call) => call[1] === "pr" && call[2] === "merge");
    expect(mergeIndex).toBeGreaterThan(-1);
    expect(calls.slice(mergeIndex)).toEqual([
      ["gh", "pr", "merge", "40", "-R", "fixture/project", "--squash", "--delete-branch"],
      ["gh", "workflow", "run", "ci.yml", "-R", "fixture/project", "--ref", "main"],
      ["gh", "workflow", "run", "version-pr.yml", "-R", "fixture/project", "--ref", "main"],
      ["gh", "workflow", "run", "merge-train.yml", "-R", "fixture/project", "--ref", "main"],
    ]);
  });

  it("attempts all three post-merge dispatches, warns, and exits non-zero if any dispatch fails", () => {
    const { result, calls } = runMergeTrain({
      hasCustomToken: false,
      queue: [makePr(41)],
      prDetails: { "41": makeCleanDetail(41) },
      failingDispatches: ["ci.yml"],
    });

    expect(result.status).not.toBe(0);
    expect(result.stdout).toContain("::warning::Failed to dispatch ci.yml on main after merging PR #41.");
    expect(result.stdout).toContain("::error::");
    expect(calls.filter((call) => call[1] === "workflow")).toEqual([
      ["gh", "workflow", "run", "ci.yml", "-R", "fixture/project", "--ref", "main"],
      ["gh", "workflow", "run", "version-pr.yml", "-R", "fixture/project", "--ref", "main"],
      ["gh", "workflow", "run", "merge-train.yml", "-R", "fixture/project", "--ref", "main"],
    ]);
  });

  it("preserves the MERGE_TRAIN_TOKEN fast path without redundant workflow dispatches", () => {
    const { result, calls } = runMergeTrain({
      hasCustomToken: true,
      queue: [makePr(42)],
      prDetails: { "42": makeCleanDetail(42) },
    });

    expect(result.status, result.stderr).toBe(0);
    expect(calls).toContainEqual([
      "gh",
      "pr",
      "merge",
      "42",
      "-R",
      "fixture/project",
      "--squash",
      "--delete-branch",
    ]);
    expect(calls.filter((call) => call[1] === "workflow")).toEqual([]);
  });

  it("never merges Version Packages PRs even when labeled merge-train and fix-main", () => {
    const { result, calls } = runMergeTrain({
      mainCiRuns: [{ conclusion: "failure", headSha: "c14b8dfe5" }],
      queue: [
        makePr(50, {
          title: "Version Packages",
          headRefName: "changeset-release/main",
          labels: [{ name: "merge-train" }, { name: "fix-main" }],
        }),
      ],
      prDetails: { "50": makeCleanDetail(50) },
    });

    expect(result.status, result.stderr).toBe(0);
    expect(calls.map(subcommand)).toEqual(["gh run list", "gh pr list"]);
  });
});
