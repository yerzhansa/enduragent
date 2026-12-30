// Model-checks the desktop Coach timeline in SQLite (ADR-0093): its writers,
// Delete history, and the memory flush watermark, against live TypeScript code.
//
//   node verification/models/verify-desktop-coach-timeline/scripts/check.ts
//   node verification/models/verify-desktop-coach-timeline/scripts/check.ts --model <name>
//   node verification/models/verify-desktop-coach-timeline/scripts/check.ts --trace <Rule>
//   node verification/models/verify-desktop-coach-timeline/scripts/check.ts --confirm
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
    workers: "auto",
    traceWorkers: 1,
    traceDetail: "fields",
    driftNamesFinding: true,
    brokenVariantsFrom: "fixed",
  },
  process.argv.slice(2),
);
