import { join } from "node:path";
import { DESKTOP_CASES } from "./desktop-cases.js";
import {
  DESKTOP_RUN_USAGE,
  RIGHT_TOOL_MINIMUM,
  parseDesktopRunArgs,
  runDesktopEval,
} from "./desktop-eval.js";
import { newRunDir, printCase, printSummary, writeReport } from "./report.js";

const write = (text: string): void => {
  process.stdout.write(text);
};

function fail(code: number, reason: string): never {
  process.stderr.write(`coach-eval: ${reason}\n`);
  process.exit(code);
}

async function main(): Promise<void> {
  const parsed = parseDesktopRunArgs(process.argv.slice(2));
  if (!parsed.ok) fail(2, `${parsed.message}\n${DESKTOP_RUN_USAGE}`);
  const apiKey = process.env.OPENROUTER_API_KEY;
  if (apiKey === undefined || apiKey.trim() === "") {
    fail(2, "OPENROUTER_API_KEY is not set; put it in the repository's .env or the environment");
  }
  write(
    `coach-eval: ${DESKTOP_CASES.length} desktop Chat case(s) on ${parsed.model}, ` +
      `no judge, spend limit $${parsed.maxUsd.toFixed(2)}\n\n`,
  );
  const { report, rightTool, passed } = await runDesktopEval({
    model: parsed.model,
    apiKey,
    maxUsd: parsed.maxUsd,
    onCase: (caseReport) => printCase(caseReport, write),
  });
  printSummary(report, write);
  write(`right tool: ${rightTool} of 20 requests, needs ${RIGHT_TOOL_MINIMUM}\n`);
  const reportPath = join(newRunDir(report.startedAt), "report.json");
  writeReport(report, reportPath);
  write(`report ${reportPath}\n`);
  process.exit(passed ? 0 : 1);
}

main().catch((error: unknown) => {
  fail(2, error instanceof Error ? (error.stack ?? error.message) : String(error));
});
