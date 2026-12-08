import { join } from "node:path";
import { FREE_MODEL_CASES } from "./free-cases.js";
import { FREE_RUN_USAGE, parseFreeRunArgs, runFreeModel } from "./free-eval.js";
import { newRunDir, printCase, printSummary, writeReport, type EvalReport } from "./report.js";

const write = (text: string): void => {
  process.stdout.write(text);
};

function fail(code: number, reason: string): never {
  process.stderr.write(`coach-eval: ${reason}\n`);
  process.exit(code);
}

function reportName(model: string): string {
  return `${model.replaceAll(/[^A-Za-z0-9._-]/gu, "_")}.json`;
}

async function main(): Promise<void> {
  const parsed = parseFreeRunArgs(process.argv.slice(2));
  if (!parsed.ok) fail(2, `${parsed.message}\n${FREE_RUN_USAGE}`);
  const apiKey = process.env.OPENROUTER_API_KEY;
  if (apiKey === undefined || apiKey.trim() === "") {
    fail(2, "OPENROUTER_API_KEY is not set; put it in the repository's .env or the environment");
  }
  write(
    `coach-eval: ${FREE_MODEL_CASES.length} RestOrTrain message(s) on ${parsed.models.join(", ")}, ` +
      "no judge, stops at the first call that costs anything\n\n",
  );
  const reports: EvalReport[] = [];
  for (const model of parsed.models) {
    write(`== ${model}\n`);
    const report = await runFreeModel({ model, apiKey });
    for (const caseReport of report.cases) printCase(caseReport, write);
    printSummary(report, write);
    const reportPath = join(newRunDir(report.startedAt), reportName(model));
    writeReport(report, reportPath);
    write(`report ${reportPath}\n\n`);
    reports.push(report);
  }
  const passed = reports
    .filter((report) => report.summary.passed === report.summary.total)
    .map((report) => report.model);
  write(
    passed.length === 0
      ? "no free model passed every case\n"
      : `passed every case: ${passed.join(", ")}\n`,
  );
  process.exit(passed.length > 0 ? 0 : 1);
}

main().catch((error: unknown) => {
  fail(2, error instanceof Error ? (error.stack ?? error.message) : String(error));
});
