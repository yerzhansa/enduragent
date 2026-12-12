import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { parse } from "yaml";
import { z } from "zod";
import {
  evaluatePrPolicy,
  findMissionControlCheckConclusion,
  main,
  parseGitHubEventPr,
  parsePrTrailers,
  scanDeferralsAndFlakes,
} from "./check-pr-policy.js";

const repositoryRoot = fileURLToPath(new URL("../", import.meta.url));
const scriptPath = resolve(repositoryRoot, "tools/check-pr-policy.ts");
const tempDirs: string[] = [];

const PR_1487_HEAD_SHA = "ba7bad27490c6be452c60e3baef95c24339f768f";

const PR_1487_REAL_BODY = [
  "## Why",
  "",
  'ADR-0095 Slice 1 ("Open on Coach"). First launch used to show a full-screen setup gate until an AI and rides were both connected. Now the app opens on Coach: the athlete can type, browse Calendar and Activity review, and set up the AI and rides from a card in the conversation.',
  "",
  "## What changed",
  "",
  "- **One gate.** `SetupGate`, `completionRequired`, `finish()` and the `\"required\"` disposition are deleted.",
  "",
  "## Scope",
  "",
  "- **Not built here** (Slices 2-6): the ai-needed card, queue holds, key notices, the free model, the usage line and notice changes, and starters.",
  "",
  "## Tradeoffs",
  "",
  '- **No AI.** Answering a saved coach decision or a typed Plan change with no AI saved still reaches the daemon and fails with an error. Decision and plan blocks are outside the ADR model. The Queued messages "Remove" button stays disabled with no AI, because `QueuedMessages.tsx` belongs to Slice 3.',
  "",
  "## Blast Radius",
  "",
  "Every first launch, and every athlete who disconnects an AI or training data.",
  "",
  "## Verification",
  "",
  "- **Suites.**",
  "  - Full Vitest (1146 files, 18,063 tests): the first run, under load from a parallel E2E run, had 7 failures; all pass on rerun (`desktop-release-authorization`, `workout-change-sets`).",
  "  - Full desktop E2E (420 tests on the final rebased build): 419 passed locally. The one failure was a renderer launch timeout in `telegram-disclosure`, and it passed 4/4 on rerun. Both CI shards pass.",
  "",
  "### Where the build differs from the boards",
  "",
  "1. **Usage line** in the card footer (B1, B7c, B8): not built. It is Slice 2.",
].join("\n");

const PR_TEMPLATE_BODY = [
  "Epic: EP-XXXX",
  "Slice: S<N>",
  "",
  "<!--",
  "Set `Epic: EP-XXXX` and `Slice: S<N>` for epic work.",
  "Set `Epic: none` and remove `Slice:` for standalone changes.",
  "Keep the PR body to 40 lines at most and drop empty sections.",
  "-->",
  "",
  "## Why",
  "",
  "<!-- State the goal and the problem this PR solves. -->",
  "",
  "## What changed",
  "",
  "<!-- List the concrete code, config, or behavior changes. -->",
  "",
  "## Scope",
  "",
  "<!-- Name the changed areas and explicit exclusions. -->",
  "",
  "## Tradeoffs",
  "",
  "<!-- Note intentional limits, shortcuts, or follow-up work. -->",
  "",
  "## Blast Radius",
  "",
  "<!-- Name the affected packages, workflows, or user flows, and note the rollback path. -->",
  "",
  "## Verification",
  "",
  "<!-- List the commands run and observed results. Link long logs or tables from a PR comment. -->",
].join("\n");

afterEach(() => {
  vi.restoreAllMocks();
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

function makeTempDir(prefix = "pr-policy-"): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

const workflowStepSchema = z.object({
  name: z.string().optional(),
  if: z.union([z.string(), z.boolean()]).optional(),
  uses: z.string().optional(),
  with: z.record(z.string(), z.unknown()).optional(),
  env: z.record(z.string(), z.string()).optional(),
  run: z.string().optional(),
});

const workflowJobSchema = z.object({
  if: z.union([z.string(), z.boolean()]).optional(),
  "runs-on": z.string().optional(),
  permissions: z.record(z.string(), z.string()).optional(),
  needs: z.union([z.string(), z.array(z.string())]).default([]),
  steps: z.array(workflowStepSchema),
});

const workflowSchema = z.object({
  jobs: z.record(z.string(), workflowJobSchema),
});

function loadCiWorkflow() {
  return workflowSchema.parse(
    parse(readFileSync(join(repositoryRoot, ".github/workflows/ci.yml"), "utf8")),
  );
}

describe("parsePrTrailers", () => {
  it("extracts normalized Epic and Slice trailers on standalone lines", () => {
    const parsed = parsePrTrailers("epic: ep-0001\nslice: s2a\n\n## Why\nFeature.\n");
    expect(parsed.epic).toBe("EP-0001");
    expect(parsed.slice).toBe("S2a");
    expect(parsed.errors).toEqual([]);
  });

  it("accepts Epic: none without Slice", () => {
    const parsed = parsePrTrailers("Epic: NONE\n\n## Why\nMaintenance.\n");
    expect(parsed.epic).toBe("none");
    expect(parsed.slice).toBeNull();
    expect(parsed.errors).toEqual([]);
  });

  it("rejects unedited template placeholders and malformed trailers", () => {
    const templateParsed = parsePrTrailers(PR_TEMPLATE_BODY);
    expect(templateParsed.epic).toBeNull();
    expect(templateParsed.slice).toBeNull();
    expect(templateParsed.errors).toHaveLength(2);
    expect(templateParsed.errors[0]).toContain("Invalid Epic trailer");
    expect(templateParsed.errors[1]).toContain("Invalid Slice trailer");

    const malformed = parsePrTrailers("Epic: EP-12\nSlice: 2\n");
    expect(malformed.errors).toHaveLength(2);
  });

  it("ignores trailers inside HTML comments and fenced code blocks", () => {
    const body = [
      "<!--",
      "Epic: EP-9999",
      "Slice: S9",
      "-->",
      "```markdown",
      "Epic: EP-8888",
      "Slice: S8",
      "```",
      "## Why",
      "No real trailer here.",
    ].join("\n");
    const parsed = parsePrTrailers(body);
    expect(parsed.epic).toBeNull();
    expect(parsed.slice).toBeNull();
    expect(parsed.errors).toEqual([]);
  });
});

describe("scanDeferralsAndFlakes", () => {
  it("flags all deferral and flake lines in real PR #1487 across Tradeoffs and Verification", () => {
    const hits = scanDeferralsAndFlakes(PR_1487_REAL_BODY);
    expect(hits.map((hit) => ({ section: hit.section, pattern: hit.pattern }))).toEqual([
      { section: "Tradeoffs", pattern: "stays-disabled" },
      { section: "Tradeoffs", pattern: "fails-with-an-error" },
      { section: "Verification", pattern: "pass-on-rerun" },
      { section: "Verification", pattern: "pass-on-rerun" },
    ]);
    for (const hit of hits) {
      expect(hit.line).toBeGreaterThan(0);
      expect(hit.excerpt.length).toBeGreaterThan(0);
    }
  });

  it("ignores HTML comments in the PR template and inline comment examples", () => {
    expect(scanDeferralsAndFlakes(PR_TEMPLATE_BODY)).toEqual([]);

    const commented = [
      "Epic: none",
      "## Tradeoffs",
      "<!-- stays disabled, left disabled, deferred to slice 3, fails with an error -->",
      "No runtime tradeoffs.",
      "## Verification",
      "<!--",
      "all pass on rerun",
      "green on rerun",
      "retried flaky",
      "-->",
      "Vitest passed 42 of 42 tests.",
    ].join("\n");
    expect(scanDeferralsAndFlakes(commented)).toEqual([]);
  });

  it("detects every I4 deferral and flake marker inside Scope, Tradeoffs, and Verification only", () => {
    const body = [
      "## Why",
      "This PR fixes a button that stays disabled and fails with an error.",
      "## What changed",
      "Removed a flaky test and fixed what remains broken.",
      "## Blast Radius",
      "Previously left disabled in slice 1.",
      "## Scope",
      "- Secondary path left disabled, not built yet, and not wired yet.",
      "- Export deferred to follow-up.",
      "## Tradeoffs",
      "- Edge flow remains broken and will be fixed in slice 4.",
      "## Verification",
      "- Linux check was green on rerun after a flaky ci timeout; retried flaky shard.",
    ].join("\n");
    const hits = scanDeferralsAndFlakes(body);
    expect(hits.map((hit) => `${hit.section}:${hit.pattern}`)).toEqual([
      "Scope:left-disabled",
      "Scope:not-built-yet",
      "Scope:not-wired-yet",
      "Scope:deferred-to",
      "Tradeoffs:remains-broken",
      "Tradeoffs:will-be-fixed-in-slice",
      "Verification:green-on-rerun",
      "Verification:flaky-check",
      "Verification:retried-flaky",
    ]);
  });
});

describe("evaluatePrPolicy", () => {
  it("fails real PR #1487 without mission-control ack and passes once acked on the exact head_sha", () => {
    const raw1487 = evaluatePrPolicy({
      prNumber: 1487,
      title: "feat(desktop): open on Coach with no setup gate (ADR-0095 Slice 1)",
      body: PR_1487_REAL_BODY,
      headSha: PR_1487_HEAD_SHA,
      headRef: "feature/nbo-open-on-coach",
      authorLogin: "yerzhansa",
      isBot: false,
    });
    expect(raw1487.ok).toBe(false);
    expect(raw1487.needsOperatorAck).toBe(true);
    expect(raw1487.hits.length).toBeGreaterThanOrEqual(4);
    expect(raw1487.reasons.some((reason) => reason.includes("Epic"))).toBe(true);
    expect(raw1487.reasons.some((reason) => reason.includes(PR_1487_HEAD_SHA))).toBe(true);

    const withTrailers = `Epic: EP-0001\nSlice: S1\n\n${PR_1487_REAL_BODY}`;
    const unacked = evaluatePrPolicy({
      prNumber: 1487,
      title: "feat(desktop): open on Coach with no setup gate (ADR-0095 Slice 1)",
      body: withTrailers,
      headSha: PR_1487_HEAD_SHA,
      headRef: "feature/nbo-open-on-coach",
      authorLogin: "yerzhansa",
      isBot: false,
      missionControlCheckConclusion: "action_required",
    });
    expect(unacked.ok).toBe(false);
    expect(unacked.needsOperatorAck).toBe(true);
    expect(unacked.reasons).toHaveLength(1);
    expect(unacked.reasons[0]).toContain("mc approve");

    const acked = evaluatePrPolicy({
      prNumber: 1487,
      title: "feat(desktop): open on Coach with no setup gate (ADR-0095 Slice 1)",
      body: withTrailers,
      headSha: PR_1487_HEAD_SHA,
      headRef: "feature/nbo-open-on-coach",
      authorLogin: "yerzhansa",
      isBot: false,
      missionControlCheckConclusion: "success",
    });
    expect(acked.ok).toBe(true);
    expect(acked.operatorAcked).toBe(true);
    expect(acked.needsOperatorAck).toBe(false);
    expect(acked.notices.some((notice) => notice.includes(PR_1487_HEAD_SHA))).toBe(true);
  });

  it("passes clean epic PR with Epic and Slice trailers autonomously", () => {
    const result = evaluatePrPolicy({
      prNumber: 1501,
      title: "feat(desktop): send usage events from first launch (ADR-0095 Slice 2)",
      body: [
        "Epic: EP-0001",
        "Slice: S2",
        "",
        "## Why",
        "Emit usage telemetry after onboarding loads.",
        "",
        "## Verification",
        "- Vitest passed 120 of 120 tests on the first run.",
      ].join("\n"),
      headSha: "a".repeat(40),
      headRef: "feature/nbo-usage-first-launch",
      authorLogin: "yerzhansa",
      isBot: false,
    });
    expect(result.ok).toBe(true);
    expect(result.trailers.epic).toBe("EP-0001");
    expect(result.trailers.slice).toBe("S2");
    expect(result.warnings).toEqual([]);
    expect(result.hits).toEqual([]);
  });

  it("passes clean standalone PR with Epic: none autonomously", () => {
    const result = evaluatePrPolicy({
      prNumber: 1502,
      title: "ci(policy): add policy-gate",
      body: "Epic: none\n\n## Why\nEnforce PR trailers.\n\n## Verification\n- All checks passed.\n",
      headSha: "b".repeat(40),
      headRef: "ci/policy-gate-i4-i5",
      authorLogin: "yerzhansa",
      isBot: false,
    });
    expect(result.ok).toBe(true);
    expect(result.trailers.epic).toBe("none");
    expect(result.hits).toEqual([]);
  });

  it("warns when a slice is mentioned with an Epic trailer but no Slice trailer", () => {
    const result = evaluatePrPolicy({
      prNumber: 1503,
      title: "feat(desktop): implement ADR-0095 Slice 2",
      body: "Epic: EP-0001\n\n## Why\nImplement Slice 2.\n",
      headSha: "c".repeat(40),
      headRef: "feature/nbo-slice-2",
      authorLogin: "yerzhansa",
      isBot: false,
    });
    expect(result.ok).toBe(true);
    expect(result.warnings).toHaveLength(1);
    expect(result.warnings[0]).toContain("Slice: S<N>");
  });

  it("fails non-bot PR missing Epic trailer", () => {
    const result = evaluatePrPolicy({
      prNumber: 1504,
      title: "fix(core): tighten retry timeout",
      body: "## Why\nTighten timeout.\n\n## Verification\n- All tests passed.\n",
      headSha: "d".repeat(40),
      headRef: "bugfix/retry-timeout",
      authorLogin: "yerzhansa",
      isBot: false,
    });
    expect(result.ok).toBe(false);
    expect(result.exemptFromI5).toBe(false);
    expect(result.reasons[0]).toContain("Missing required Epic trailer");
  });

  it.each([
    { label: "dependabot[bot]", authorLogin: "dependabot[bot]", headRef: "dependabot/npm/foo", isBot: false },
    { label: "github-actions[bot]", authorLogin: "github-actions[bot]", headRef: "chore/auto", isBot: false },
    { label: "renovate[bot]", authorLogin: "renovate[bot]", headRef: "renovate/all", isBot: false },
    { label: "isBot flag", authorLogin: "custom-app[bot]", headRef: "chore/bot", isBot: true },
    { label: "changeset-release/main", authorLogin: "yerzhansa", headRef: "changeset-release/main", isBot: false },
  ])("exempts $label from I5 Epic trailer requirement", ({ authorLogin, headRef, isBot }) => {
    const result = evaluatePrPolicy({
      prNumber: 1505,
      title: "Version Packages",
      body: "This PR was opened by the Changesets release GitHub action.",
      headSha: "e".repeat(40),
      headRef,
      authorLogin,
      isBot,
    });
    expect(result.ok).toBe(true);
    expect(result.exemptFromI5).toBe(true);
  });
});

describe("findMissionControlCheckConclusion", () => {
  it("filters by check name, completed status, app id/slug, and chooses the newest run", () => {
    const payload = {
      check_runs: [
        {
          id: 10,
          name: "other-check",
          status: "completed",
          conclusion: "success",
          completed_at: "2026-12-10T06:00:00Z",
          app: { id: 999, slug: "other-app" },
        },
        {
          id: 11,
          name: "mission-control",
          status: "completed",
          conclusion: "action_required",
          completed_at: "2026-12-10T05:00:00Z",
          app: { id: 4242, slug: "enduragent-mission-control" },
        },
        {
          id: 12,
          name: "mission-control",
          status: "completed",
          conclusion: "success",
          completed_at: "2026-12-10T05:30:00Z",
          app: { id: 4242, slug: "enduragent-mission-control" },
        },
        {
          id: 13,
          name: "mission-control",
          status: "in_progress",
          conclusion: null,
          started_at: "2026-12-10T05:45:00Z",
          app: { id: 4242, slug: "enduragent-mission-control" },
        },
        {
          id: 14,
          name: "mission-control",
          status: "completed",
          conclusion: "failure",
          completed_at: "2026-12-10T06:00:00Z",
          app: { id: 1111, slug: "spoofed-app" },
        },
      ],
    };

    expect(
      findMissionControlCheckConclusion(payload, { expectedAppId: 4242 }),
    ).toBe("success");
    expect(
      findMissionControlCheckConclusion(payload, { expectedAppSlug: "enduragent-mission-control" }),
    ).toBe("success");
    expect(
      findMissionControlCheckConclusion(payload, { expectedAppId: 7777 }),
    ).toBeNull();
    expect(findMissionControlCheckConclusion(payload)).toBe("failure");
  });
});

describe("parseGitHubEventPr", () => {
  it("parses pull_request webhook events with null body and gh pr view JSON", () => {
    const webhook = parseGitHubEventPr({
      pull_request: {
        number: 1499,
        title: "chore: empty body",
        body: null,
        head: { sha: "f".repeat(40), ref: "chore/test" },
        user: { login: "dependabot[bot]", type: "Bot" },
      },
    });
    expect(webhook).toEqual({
      prNumber: 1499,
      title: "chore: empty body",
      body: "",
      headSha: "f".repeat(40),
      headRef: "chore/test",
      authorLogin: "dependabot[bot]",
      isBot: true,
    });

    const ghView = parseGitHubEventPr({
      number: 1487,
      title: "feat(desktop): open on Coach",
      body: PR_1487_REAL_BODY,
      headRefOid: PR_1487_HEAD_SHA,
      headRefName: "feature/nbo-open-on-coach",
      author: { login: "yerzhansa", is_bot: false },
    });
    expect(ghView.prNumber).toBe(1487);
    expect(ghView.headSha).toBe(PR_1487_HEAD_SHA);
    expect(ghView.authorLogin).toBe("yerzhansa");
    expect(ghView.isBot).toBe(false);
  });
});

describe("main CLI and Node native TypeScript execution", () => {
  it("queries mission-control check-run only on I4 hits and respects operator ack", () => {
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => undefined);
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const dir = makeTempDir();
    const cleanEventPath = join(dir, "clean-event.json");
    const deferredEventPath = join(dir, "deferred-event.json");

    writeFileSync(
      cleanEventPath,
      JSON.stringify({
        pull_request: {
          number: 1500,
          title: "ci(policy): clean PR",
          body: "Epic: none\n\n## Verification\n- All suites passed.\n",
          head: { sha: "1".repeat(40), ref: "ci/clean" },
          user: { login: "yerzhansa", type: "User" },
        },
      }),
    );

    const queryClean = vi.fn(() => ({ ok: true as const, conclusion: "success" }));
    expect(
      main([], {
        GITHUB_EVENT_PATH: cleanEventPath,
        GITHUB_REPOSITORY: "yerzhansa/enduragent",
        GH_TOKEN: "token",
      }, { queryCheckRun: queryClean }),
    ).toBe(0);
    expect(queryClean).not.toHaveBeenCalled();

    writeFileSync(
      deferredEventPath,
      JSON.stringify({
        pull_request: {
          number: 1487,
          title: "feat(desktop): open on Coach (ADR-0095 Slice 1)",
          body: `Epic: EP-0001\nSlice: S1\n\n${PR_1487_REAL_BODY}`,
          head: { sha: PR_1487_HEAD_SHA, ref: "feature/nbo-open-on-coach" },
          user: { login: "yerzhansa", type: "User" },
        },
      }),
    );

    const queryApproved = vi.fn(() => ({ ok: true as const, conclusion: "success" }));
    expect(
      main([], {
        GITHUB_EVENT_PATH: deferredEventPath,
        GITHUB_REPOSITORY: "yerzhansa/enduragent",
        GH_TOKEN: "token",
        MISSION_CONTROL_APP_ID: "4242",
      }, { queryCheckRun: queryApproved }),
    ).toBe(0);
    expect(queryApproved).toHaveBeenCalledWith(
      "yerzhansa/enduragent",
      PR_1487_HEAD_SHA,
      "token",
      { expectedAppId: 4242, expectedAppSlug: undefined },
    );
    expect(logSpy.mock.calls.flat().join("\n")).toContain("Operator ack verified");

    errSpy.mockClear();
    const queryUnacked = vi.fn(() => ({ ok: true as const, conclusion: null }));
    expect(
      main([], {
        GITHUB_EVENT_PATH: deferredEventPath,
        GITHUB_REPOSITORY: "yerzhansa/enduragent",
        GH_TOKEN: "token",
      }, { queryCheckRun: queryUnacked }),
    ).toBe(1);
    expect(errSpy.mock.calls.flat().join("\n")).toContain("stays-disabled");

    errSpy.mockClear();
    const queryError = vi.fn(() => ({ ok: false as const, error: "HTTP 500" }));
    expect(
      main([], {
        GITHUB_EVENT_PATH: deferredEventPath,
        GITHUB_REPOSITORY: "yerzhansa/enduragent",
        GH_TOKEN: "token",
      }, { queryCheckRun: queryError }),
    ).toBe(1);
    expect(errSpy.mock.calls.flat().join("\n")).toContain("HTTP 500");

    errSpy.mockClear();
    expect(
      main([], {
        GITHUB_EVENT_PATH: deferredEventPath,
        GITHUB_REPOSITORY: "yerzhansa/enduragent",
        GH_TOKEN: "token",
        MISSION_CONTROL_APP_ID: "not-a-number",
      }, { queryCheckRun: queryApproved }),
    ).toBe(1);
    expect(errSpy.mock.calls.flat().join("\n")).toContain("MISSION_CONTROL_APP_ID");
  });

  it("executes directly with Node native TypeScript support including via symlink", () => {
    const dir = makeTempDir("pr-policy-node-");
    mkdirSync(join(dir, "tools"), { recursive: true });
    symlinkSync(scriptPath, join(dir, "tools/check-pr-policy.ts"));

    const cleanBodyPath = join(dir, "clean.md");
    writeFileSync(cleanBodyPath, "Epic: none\n\n## Verification\n- All checks passed.\n", "utf8");
    const clean = spawnSync(
      process.execPath,
      ["tools/check-pr-policy.ts", "--body-file", cleanBodyPath, "--author", "yerzhansa"],
      { cwd: dir, encoding: "utf8" },
    );
    expect(clean.status, clean.stderr).toBe(0);
    expect(clean.stdout).toContain("check-pr-policy: pass");

    const pr1487JsonPath = join(dir, "pr1487.json");
    writeFileSync(
      pr1487JsonPath,
      JSON.stringify({
        number: 1487,
        title: "feat(desktop): open on Coach (ADR-0095 Slice 1)",
        body: `Epic: EP-0001\nSlice: S1\n\n${PR_1487_REAL_BODY}`,
        headRefOid: PR_1487_HEAD_SHA,
        headRefName: "feature/nbo-open-on-coach",
        author: { login: "yerzhansa", is_bot: false },
      }),
      "utf8",
    );

    const blocked = spawnSync(
      process.execPath,
      ["tools/check-pr-policy.ts", "--body-file", pr1487JsonPath],
      { cwd: dir, encoding: "utf8" },
    );
    expect(blocked.status).toBe(1);
    expect(blocked.stderr).toContain("stays-disabled");
    expect(blocked.stderr).toContain("pass-on-rerun");

    const warnOnly = spawnSync(
      process.execPath,
      ["tools/check-pr-policy.ts", "--warn-only", "--body-file", pr1487JsonPath],
      { cwd: dir, encoding: "utf8", env: { ...process.env, GITHUB_ACTIONS: "true" } },
    );
    expect(warnOnly.status, warnOnly.stderr).toBe(0);
    expect(warnOnly.stdout).toContain("::warning::");
    expect(warnOnly.stdout).toContain("stays-disabled");
    expect(warnOnly.stdout).toContain("check-pr-policy: warn-only");

    const acked = spawnSync(
      process.execPath,
      [
        "tools/check-pr-policy.ts",
        "--body-file",
        pr1487JsonPath,
        "--check-run-status",
        "success",
      ],
      { cwd: dir, encoding: "utf8" },
    );
    expect(acked.status, acked.stderr).toBe(0);
    expect(acked.stdout).toContain("Operator ack verified");
  });

  it("exits 1 when inputs are missing or CLI flags are invalid", () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect(main([], {})).toBe(1);
    expect(main(["--unknown"], {})).toBe(1);
    expect(main(["--body-file"], {})).toBe(1);
    expect(main(["--pr-number", "abc"], {})).toBe(1);
    expect(main(["--is-bot=maybe"], {})).toBe(1);
    expect(errSpy).toHaveBeenCalled();
  });
});

describe("ci.yml policy-gate workflow wiring", () => {
  it("runs policy-gate on pull_request without pnpm install and grants checks: read", () => {
    const ci = loadCiWorkflow();
    const gate = ci.jobs["policy-gate"];
    expect(gate).toBeDefined();
    expect(gate?.if).toBe("github.event_name == 'pull_request'");
    expect(gate?.["runs-on"]).toBe("ubuntu-latest");
    expect(gate?.permissions).toEqual({ contents: "read", checks: "read" });
    const stepText = (gate?.steps ?? []).map((step) => `${step.uses ?? ""}\n${step.run ?? ""}`).join("\n");
    expect(stepText).toContain("node tools/check-pr-policy.ts --warn-only");
    expect(stepText).not.toContain("pnpm install");
    const policyStep = gate?.steps.find((step) => step.run?.includes("node tools/check-pr-policy.ts"));
    expect(policyStep?.env?.GH_TOKEN).toBe("${{ github.token }}");
    expect(policyStep?.env?.MISSION_CONTROL_APP_ID).toBe("${{ vars.MISSION_CONTROL_APP_ID }}");
  });

  it("wires policy-gate into test.needs and handles pull_request success vs non-PR skipped", () => {
    const ci = loadCiWorkflow();
    const testJob = ci.jobs.test;
    expect(testJob).toBeDefined();
    const testNeeds = Array.isArray(testJob?.needs) ? testJob.needs : [testJob?.needs];
    expect(testNeeds).toContain("policy-gate");

    const gateStep = testJob?.steps[0];
    expect(gateStep?.env?.POLICY_GATE_RESULT).toBe("${{ needs.policy-gate.result }}");
    expect(gateStep?.env?.EVENT_NAME).toBe("${{ github.event_name }}");
    const script = gateStep?.run ?? "";
    expect(script.length).toBeGreaterThan(0);

    const runShell = (
      eventName: string,
      policyGateResult: string,
      scope: Readonly<Record<string, string>> = {},
    ) =>
      spawnSync("sh", ["-eu", "-c", script], {
        encoding: "utf8",
        env: {
          PATH: process.env.PATH,
          EVENT_NAME: eventName,
          CHECK_RESULT: "success",
          SCOPE_RESULT: "success",
          TESTS_SCOPE: "true",
          TEST_LINUX_RESULT: "success",
          POLICY_GATE_RESULT: policyGateResult,
          ...scope,
        },
      }).status;

    expect(runShell("pull_request", "success")).toBe(0);
    expect(runShell("pull_request", "failure")).toBe(1);
    expect(runShell("pull_request", "skipped")).toBe(1);
    expect(runShell("push", "skipped")).toBe(0);
    expect(runShell("workflow_dispatch", "skipped")).toBe(0);
    expect(runShell("push", "success")).toBe(0);
    expect(runShell("push", "failure")).toBe(1);

    const gate = (scope: Readonly<Record<string, string>>) =>
      runShell("pull_request", "success", scope);
    expect(gate({ TESTS_SCOPE: "false", TEST_LINUX_RESULT: "skipped" })).toBe(0);
    expect(gate({ TESTS_SCOPE: "false", TEST_LINUX_RESULT: "failure" })).toBe(1);
    expect(gate({ TESTS_SCOPE: "true", TEST_LINUX_RESULT: "skipped" })).toBe(1);
    expect(gate({ TESTS_SCOPE: "", TEST_LINUX_RESULT: "skipped" })).toBe(1);
    expect(gate({ TESTS_SCOPE: "true", TEST_LINUX_RESULT: "failure" })).toBe(1);
    expect(gate({ SCOPE_RESULT: "failure" })).toBe(1);
  });
});
