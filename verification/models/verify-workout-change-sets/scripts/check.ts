// Model-checks the preparation of one workout set (staging, a second proposal in one
// turn, and rollback) against the live TypeScript code.
//
//   node verification/models/verify-workout-change-sets/scripts/check.ts
//   node verification/models/verify-workout-change-sets/scripts/check.ts --model <name>
//   node verification/models/verify-workout-change-sets/scripts/check.ts --trace <Rule>
//   node verification/models/verify-workout-change-sets/scripts/check.ts --confirm
//
// verification/run-model.ts holds the runner, the exit codes and the meaning of each option.
import { runModel } from "../../../run-model.ts";
import { COVERED, MODELS } from "./facts.ts";

process.exitCode = runModel(
  {
    script: import.meta.url,
    models: MODELS,
    covered: COVERED,
    blockStart: "needle-brace",
    skillNamesSyncCommit: true,
  },
  process.argv.slice(2),
);
