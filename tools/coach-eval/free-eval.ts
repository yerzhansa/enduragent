import type { ModelTransport } from "@enduragent/engine";
import {
  OPENROUTER_FREE_ROUTE,
  isOpenRouterFreeModelId,
} from "../../packages/core/src/openrouter-free-route.js";
import type { EvalCase } from "./cases.js";
import { FREE_MODEL_CASES } from "./free-cases.js";
import { summarize, type CaseReport, type EvalReport } from "./report.js";
import { runCase } from "./runner.js";
import { SpendMeter } from "./spend.js";

export const FREE_RUN_USAGE = "usage: pnpm eval:coach:free [--models <id>:free,<id>:free,...]";
export const NO_JUDGE = "none";
export const FREE_RUN_SPEND_LIMIT_USD = Number.MIN_VALUE;

export type ParsedFreeRunArgs =
  | { readonly ok: true; readonly models: readonly string[] }
  | { readonly ok: false; readonly message: string };

export function parseFreeRunArgs(argv: readonly string[]): ParsedFreeRunArgs {
  const args = argv.filter((arg) => arg !== "--");
  if (args.length === 0) return { ok: true, models: OPENROUTER_FREE_ROUTE.fallbackModels };
  const [flag, value, ...rest] = args;
  if (flag !== "--models" || rest.length > 0) {
    return { ok: false, message: `unknown arguments ${args.join(" ")}` };
  }
  const models = (value ?? "")
    .split(",")
    .map((model) => model.trim())
    .filter((model) => model !== "");
  if (models.length === 0) return { ok: false, message: "--models needs at least one model id" };
  const paid = models.filter((model) => !isOpenRouterFreeModelId(model));
  if (paid.length > 0) {
    return { ok: false, message: `only free models run here; not free: ${paid.join(", ")}` };
  }
  return { ok: true, models };
}

export interface FreeModelRunInput {
  readonly model: string;
  readonly apiKey: string;
  readonly cases?: readonly EvalCase[];
  readonly transport?: ModelTransport;
}

export async function runFreeModel(input: FreeModelRunInput): Promise<EvalReport> {
  if (!isOpenRouterFreeModelId(input.model)) {
    throw new TypeError(`${input.model} is not a free OpenRouter model`);
  }
  const meter = new SpendMeter(FREE_RUN_SPEND_LIMIT_USD, { failedCallsCostNothing: true });
  const startedAt = new Date().toISOString();
  const cases: CaseReport[] = [];
  for (const evalCase of input.cases ?? FREE_MODEL_CASES) {
    cases.push(
      await runCase(evalCase, {
        model: input.model,
        judgeModel: NO_JUDGE,
        apiKey: input.apiKey,
        meter,
        judge: undefined,
        ...(input.transport === undefined ? {} : { transport: input.transport }),
      }),
    );
  }
  const spend = meter.snapshot();
  const stopReason = meter.stopReason();
  return {
    model: input.model,
    judgeModel: NO_JUDGE,
    startedAt,
    finishedAt: new Date().toISOString(),
    spend,
    ...(stopReason === undefined ? {} : { stopReason }),
    costIsLowerBound: false,
    summary: summarize(cases),
    cases,
  };
}
