// Model-checks the sync scheduler, session-lock drain, memory flush durability,
// Codex OAuth multi-process refresh, and Intervals.icu health/rate-limit guards
// against the live TypeScript code.
//
//   node verification/models/verify-coach-runtime/scripts/check.ts
//   node verification/models/verify-coach-runtime/scripts/check.ts --model <name>
//   node verification/models/verify-coach-runtime/scripts/check.ts --trace <Rule>
//   node verification/models/verify-coach-runtime/scripts/check.ts --confirm
//
// verification/run-model.ts holds the runner, the exit codes and the meaning of each option.
import { runModel } from "../../../run-model.ts";
import { COVERED, MODELS } from "./facts.ts";

process.exitCode = runModel(
  {
    script: import.meta.url,
    models: MODELS,
    covered: COVERED,
    blockStart: "first-free-brace",
    skillNamesSyncCommit: true,
  },
  process.argv.slice(2),
);
