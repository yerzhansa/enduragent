// Model-checks the renderer controller/store wiring for Calendar, Activity review,
// and Plan creation against the live TypeScript code.
//
//   node verification/models/verify-calendar-wiring/scripts/check.ts
//   node verification/models/verify-calendar-wiring/scripts/check.ts --model <name>
//   node verification/models/verify-calendar-wiring/scripts/check.ts --trace <Rule>
//   node verification/models/verify-calendar-wiring/scripts/check.ts --confirm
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
    skillNamesSyncCommit: false,
  },
  process.argv.slice(2),
);
