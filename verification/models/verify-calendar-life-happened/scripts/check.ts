// Model-checks the Calendar's Life happened feature (the renderer controller,
// the coach daemon's tap beside Main Chat, and Keep it easy until I feel
// better) against live TypeScript code.
//
//   node verification/models/verify-calendar-life-happened/scripts/check.ts
//   node verification/models/verify-calendar-life-happened/scripts/check.ts --model <name>
//   node verification/models/verify-calendar-life-happened/scripts/check.ts --trace <Rule>
//   node verification/models/verify-calendar-life-happened/scripts/check.ts --confirm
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
