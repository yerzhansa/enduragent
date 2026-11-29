import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  PLAN_QA_SCENARIOS,
  createPlanQaSeedModel,
  planQaSeedScenarioId,
} from "../../../apps/desktop/tests/helpers/plan-qa-scenario-registry.js";
import { PLAN_TRANSITION_IDS, PlanScenarioIdSchema } from "../src/planning.js";

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const currentFile = relative(repositoryRoot, fileURLToPath(import.meta.url));

function scenarioId(value: number): string {
  return `PL-S${String(value).padStart(3, "0")}`;
}

function scenarioRange(start: number, end: number): string[] {
  return Array.from({ length: end - start + 1 }, (_, index) => scenarioId(start + index));
}

function readRepositoryFile(path: string): string {
  return readFileSync(join(repositoryRoot, path), "utf8");
}

function collectTestFiles(directory: string): string[] {
  const paths: string[] = [];
  for (const entry of readdirSync(join(repositoryRoot, directory), { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) {
      if (!["dist", "node_modules", "out"].includes(entry.name))
        paths.push(...collectTestFiles(path));
      continue;
    }
    if (/\.test\.(?:ts|tsx)$/.test(entry.name) && path !== currentFile) paths.push(path);
  }
  return paths;
}

const evidenceGroups = [
  {
    scenarios: [scenarioId(1), scenarioId(11), scenarioId(28)],
    evidence: [],
  },
  {
    scenarios: [
      scenarioId(2),
      scenarioId(3),
      ...scenarioRange(15, 20),
      ...scenarioRange(29, 31),
      ...scenarioRange(44, 50),
      ...scenarioRange(57, 70),
      ...scenarioRange(103, 105),
    ],
    evidence: [
      [
        "packages/coach/tests/planning-operations.test.ts",
        "keeps the current Plan active until an atomic replacement and blocks new writes until cleanup",
      ],
    ],
  },
  {
    scenarios: [
      scenarioId(4),
      scenarioId(10),
      scenarioId(13),
      scenarioId(21),
      ...scenarioRange(32, 43),
    ],
    evidence: [
      [
        "packages/coach/tests/planning-operations.test.ts",
        "hydrates an interrupted reconciliation as crash-resume work without attention",
      ],
    ],
  },
  {
    scenarios: [
      scenarioId(5),
      scenarioId(7),
      scenarioId(8),
      ...scenarioRange(22, 27),
      ...scenarioRange(90, 93),
      scenarioId(97),
      scenarioId(100),
      scenarioId(101),
    ],
    evidence: [],
  },
  {
    scenarios: [
      scenarioId(14),
      ...scenarioRange(51, 56),
      ...scenarioRange(79, 89),
      ...scenarioRange(94, 96),
      scenarioId(102),
    ],
    evidence: [
      [
        "packages/kernel-node/tests/plan-conversation-repository.test.ts",
        "makes ended conversations read-only and prevents reopening",
      ],
    ],
  },
  {
    scenarios: [
      scenarioId(6),
      scenarioId(9),
      scenarioId(12),
      ...scenarioRange(71, 78),
      scenarioId(98),
    ],
    evidence: [
      [
        "packages/sport-cycling/tests/estimated-cp.test.ts",
        "selects one eligible effort in each band and rounds only the visible value",
      ],
    ],
  },
] as const;

const canonicalFlows = [
  {
    name: "Adjustment, provenance, apply, Undo",
    transitions: ["PL-T13", "PL-T17", "PL-T18", "PL-T19", "PL-T21"],
    evidence: [
      "packages/coach/tests/planning-operations.test.ts",
      "routes a structured Proposal through review, provenance, revision, and approval",
    ],
  },
  {
    name: "Calendar reconciliation",
    transitions: ["PL-T11", "PL-T12"],
    evidence: [
      "packages/coach/tests/planning-operations.test.ts",
      "activates locally before an idempotent seven-day Intervals reconciliation",
    ],
  },
  {
    name: "Start-date recalculation",
    transitions: ["PL-T08"],
    evidence: [
      "packages/coach/tests/planning-operations.test.ts",
      "recalculates a valid start date and keeps the previous Draft on invalid or failed dates",
    ],
  },
  {
    name: "End Plan and cleanup",
    transitions: ["PL-T23", "PL-T24"],
    evidence: [
      "packages/coach/tests/planning-operations.test.ts",
      "ends locally, preserves today and athlete events, and recovers cleanup",
    ],
  },
  {
    name: "Missing FTP",
    transitions: ["PL-T04", "PL-T06"],
    evidence: [
      "packages/coach/tests/planning-operations.test.ts",
      "resolves manual and Intervals FTP sources before returning to the Plan coach",
    ],
  },
  {
    name: "Race Course recalculation",
    transitions: ["PL-T02", "PL-T09"],
    evidence: [
      "packages/coach/tests/planning-operations.test.ts",
      "recalculates a Draft atomically and rejects Course edits after activation",
    ],
  },
  {
    name: "Estimated CP evidence",
    transitions: ["PL-T32"],
    evidence: [
      "packages/sport-cycling/tests/estimated-cp.test.ts",
      "selects one eligible effort in each band and rounds only the visible value",
    ],
  },
  {
    name: "Replacement Plan",
    transitions: ["PL-T25", "PL-T26", "PL-T27", "PL-T28"],
    evidence: [
      "packages/coach/tests/planning-operations.test.ts",
      "keeps the current Plan active until an atomic replacement and blocks new writes until cleanup",
    ],
  },
] as const;

describe("Plan acceptance closure", () => {
  it("registers every Plan-owned Scenario with a QA seed model", () => {
    const expected = scenarioRange(1, 105).filter((id) => id !== "PL-S099");
    const actual = PLAN_QA_SCENARIOS.map((entry) => entry.id);

    expect(new Set(actual).size).toBe(actual.length);
    expect([...actual].sort()).toEqual(expected.sort());
    for (const entry of PLAN_QA_SCENARIOS) {
      expect(PlanScenarioIdSchema.parse(entry.id)).toBe(entry.id);
      expect(createPlanQaSeedModel(entry.id).scenarioId).toBe(planQaSeedScenarioId(entry.id));
    }
  });

  it("retains executable evidence for every Plan-owned transition and canonical flow", () => {
    const testCorpus = [...collectTestFiles("apps"), ...collectTestFiles("packages")]
      .map(readRepositoryFile)
      .join("\n");
    const planOwnedTransitions = PLAN_TRANSITION_IDS.filter(
      (id) => id !== "PL-T36" && id !== "PL-T37",
    );

    for (const id of planOwnedTransitions)
      expect(testCorpus, `${id} needs test evidence`).toContain(id);
    expect(canonicalFlows).toHaveLength(8);
    for (const flow of canonicalFlows) {
      const [path, marker] = flow.evidence;
      expect(flow.transitions.every((id) => planOwnedTransitions.includes(id))).toBe(true);
      expect(readRepositoryFile(path), `${flow.name} must retain ${marker}`).toContain(marker);
    }
  });

  it("retains Estimated CP evidence", () => {
    const cpEvidence = readRepositoryFile("packages/sport-cycling/tests/estimated-cp.test.ts");

    expect(cpEvidence).toContain("averagePowerW: 407");
    expect(cpEvidence).toContain("averagePowerW: 311");
  });

  it("leaves the transferred Chat handoff outside Plan-owned closure", () => {
    const scenarios = evidenceGroups.flatMap((group) => group.scenarios);
    const transitions = canonicalFlows.flatMap((flow) => flow.transitions);

    expect(scenarios).not.toContain("PL-S099");
    expect(transitions).not.toContain("PL-T36");
    expect(transitions).not.toContain("PL-T37");
  });
});
