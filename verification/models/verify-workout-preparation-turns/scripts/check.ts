// Model-checks CoachAgent retries, WorkoutPreparationTurns, verifyWorkoutReply,
// and correction prompt transport against the live TypeScript code.
//
//   node verification/models/verify-workout-preparation-turns/scripts/check.ts
//   node verification/models/verify-workout-preparation-turns/scripts/check.ts --model <name>
//   node verification/models/verify-workout-preparation-turns/scripts/check.ts --trace <Rule>
//   node verification/models/verify-workout-preparation-turns/scripts/check.ts --confirm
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
    reportDeadlocks: true,
  },
  process.argv.slice(2),
);
