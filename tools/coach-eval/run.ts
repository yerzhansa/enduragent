import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { CASES, type EvalCase } from "./cases.js";
import { createJudge } from "./judge.js";
import {
  newRunDir,
  printCase,
  printSummary,
  recheckReport,
  summarize,
  writeReport,
  type CaseReport,
  type EvalReport,
} from "./report.js";
import { runCase, type RunContext } from "./runner.js";
import { SpendMeter, USAGE, parseRunArgs } from "./spend.js";

const write = (text: string): void => {
  process.stdout.write(text);
};

function fail(code: number, reason: string): never {
  process.stderr.write(`coach-eval: ${reason}\n`);
  process.exit(code);
}

function selectCases(caseIds: readonly string[]): readonly EvalCase[] {
  if (caseIds.length === 0) return CASES;
  const unknown = caseIds.filter((id) => !CASES.some((evalCase) => evalCase.id === id));
  if (unknown.length > 0) fail(2, `unknown case id(s): ${unknown.join(", ")}`);
  return CASES.filter((evalCase) => caseIds.includes(evalCase.id));
}

function recheck(reportPath: string): never {
  const original = JSON.parse(readFileSync(reportPath, "utf-8")) as EvalReport;
  const report = recheckReport(original, CASES, new Date());
  for (const caseReport of report.cases) printCase(caseReport, write);
  printSummary(report, write);
  const outPath = join(dirname(reportPath), "report.recheck.json");
  writeReport(report, outPath);
  write(`rechecked report ${outPath}\n`);
  process.exit(report.summary.passed === report.summary.total ? 0 : 1);
}

async function main(): Promise<void> {
  const parsed = parseRunArgs(process.argv.slice(2));
  if (!parsed.ok) fail(2, `${parsed.message}\n${USAGE}`);
  if (parsed.options.mode === "recheck") recheck(parsed.options.reportPath);
  const options = parsed.options;
  const apiKey = process.env.OPENROUTER_API_KEY;
  if (apiKey === undefined || apiKey.trim() === "") {
    fail(2, "OPENROUTER_API_KEY is not set; put it in the repository's .env or the environment");
  }
  const cases = selectCases(options.caseIds);
  const meter = new SpendMeter(options.maxUsd);
  const judge = cases.some((evalCase) => evalCase.judgeQuestion !== undefined)
    ? createJudge({ model: options.judgeModel, apiKey, meter })
    : undefined;
  const startedAt = new Date().toISOString();
  write(
    `coach-eval: ${cases.length} case(s) on ${options.model}, judge ${options.judgeModel}, ` +
      `spend limit $${options.maxUsd.toFixed(2)}\n\n`,
  );
  const context: RunContext = {
    model: options.model,
    judgeModel: options.judgeModel,
    apiKey,
    meter,
    judge,
  };
  const reports: CaseReport[] = [];
  try {
    for (const evalCase of cases) {
      const report = await runCase(evalCase, context);
      reports.push(report);
      printCase(report, write);
    }
  } finally {
    judge?.dispose();
  }
  const spend = meter.snapshot();
  const stopReason = meter.stopReason();
  const report: EvalReport = {
    model: options.model,
    judgeModel: options.judgeModel,
    startedAt,
    finishedAt: new Date().toISOString(),
    spend,
    ...(stopReason === undefined ? {} : { stopReason }),
    costIsLowerBound: spend.failedCalls > 0,
    summary: summarize(reports),
    cases: reports,
  };
  printSummary(report, write);
  const reportPath = join(newRunDir(startedAt), "report.json");
  writeReport(report, reportPath);
  write(`report ${reportPath}\n`);
  process.exit(report.summary.passed === report.summary.total ? 0 : 1);
}

main().catch((error: unknown) => {
  fail(2, error instanceof Error ? (error.stack ?? error.message) : String(error));
});
