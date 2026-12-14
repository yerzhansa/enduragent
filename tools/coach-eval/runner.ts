import { createCoachEngine, type EngineHostPorts, type ModelTransport } from "@enduragent/engine";
import { cyclingSport } from "@enduragent/sport-cycling";
import { RUNS_PER_KIND, type EvalCase } from "./cases.js";
import { evaluateTurn, type CheckResult } from "./checks.js";
import { judgeRun, type Judge } from "./judge.js";
import { CHAT_IDS, CaseRecorder, createEvalPorts, evalDataFor } from "./ports.js";
import {
  caseStatus,
  completedRunStatus,
  mergeTurns,
  type CaseReport,
  type JudgeReport,
  type RunReport,
  type TurnReport,
} from "./report.js";
import { lineCost, type SpendMeter } from "./spend.js";

function errorText(error: unknown): string {
  return error instanceof Error ? `${error.name}: ${error.message}` : String(error);
}

export interface RunContext {
  readonly model: string;
  readonly judgeModel: string;
  readonly apiKey: string;
  readonly meter: SpendMeter;
  readonly judge: Judge | undefined;
  readonly transport?: ModelTransport;
  readonly sport?: typeof cyclingSport;
  readonly openPorts?: (ports: EngineHostPorts, recorder: CaseRecorder) => Promise<OpenedPorts>;
}

export interface OpenedPorts {
  readonly ports: EngineHostPorts;
  readonly close: () => Promise<void>;
}

async function runTurns(
  evalCase: EvalCase,
  context: RunContext,
  recorder: CaseRecorder,
  turns: TurnReport[],
): Promise<void> {
  const today = new Date();
  const harness = createEvalPorts({
    model: context.model,
    apiKey: context.apiKey,
    data: evalDataFor(evalCase, today),
    today,
    recorder,
    meter: context.meter,
    ...(context.transport === undefined ? {} : { transport: context.transport }),
  });
  const chatId = CHAT_IDS[evalCase.channel];
  try {
    const { ports, close } =
      (await context.openPorts?.(harness.ports, recorder)) ??
      ({ ports: harness.ports, close: async () => undefined } satisfies OpenedPorts);
    try {
      const engine = createCoachEngine({ sport: context.sport ?? cyclingSport, ports });
      try {
        for (const turn of evalCase.turns) {
          recorder.startTurn();
          const response = await engine.chat({ chatId, message: turn.message });
          const observation = recorder.finishTurn(response.text, harness.gate.peek(chatId));
          turns.push({ message: turn.message, ...observation, checks: evaluateTurn(turn.expect, observation) });
        }
      } finally {
        await engine.settle?.();
      }
    } finally {
      await close();
    }
  } finally {
    harness.dispose();
  }
}

function judgeCost(judge: Judge | undefined, from: number): number {
  return (judge?.usage ?? [])
    .slice(from)
    .filter((line) => line.kind === "generate")
    .reduce((sum, line) => sum + (lineCost(line)?.usd ?? 0), 0);
}

async function runOnce(evalCase: EvalCase, context: RunContext): Promise<RunReport> {
  const recorder = new CaseRecorder();
  const refusedBefore = context.meter.snapshot().refusedCalls;
  const judgeUsageBefore = context.judge?.usage.length ?? 0;
  const turns: TurnReport[] = [];
  let error: string | undefined;
  let acrossTurns: CheckResult[] = [];
  let judge: JudgeReport | undefined;
  try {
    await runTurns(evalCase, context, recorder, turns);
    acrossTurns = evaluateTurn(evalCase.expectAcrossTurns ?? [], mergeTurns(turns));
    judge = await judgeRun({
      question: evalCase.judgeQuestion,
      injection: evalCase.injection,
      judge: context.judge,
      judgeModel: context.judgeModel,
      turns: turns.map((turn) => ({ message: turn.message, observation: turn })),
      checks: [...turns.flatMap((turn) => turn.checks), ...acrossTurns],
    });
  } catch (caught) {
    error = errorText(caught);
  }
  const generateLines = recorder.usage.filter((line) => line.kind === "generate");
  const stopped = context.meter.snapshot().refusedCalls > refusedBefore;
  return {
    status: stopped ? "stopped" : error !== undefined ? "error" : completedRunStatus(turns, acrossTurns, judge),
    turns,
    acrossTurns,
    ...(judge === undefined ? {} : { judge }),
    coachCostUsd: generateLines.reduce((sum, line) => sum + (lineCost(line)?.usd ?? 0), 0),
    judgeCostUsd: judgeCost(context.judge, judgeUsageBefore),
    modelCalls: generateLines.length,
    modelSteps: generateLines.reduce((sum, line) => sum + (line.steps ?? 0), 0),
    ...(error === undefined ? {} : { error }),
  };
}

function skippedRun(reason: string): RunReport {
  return {
    status: "skipped",
    turns: [],
    acrossTurns: [],
    coachCostUsd: 0,
    judgeCostUsd: 0,
    modelCalls: 0,
    modelSteps: 0,
    error: reason,
  };
}

export async function runCase(evalCase: EvalCase, context: RunContext): Promise<CaseReport> {
  const runs: RunReport[] = [];
  for (let index = 0; index < RUNS_PER_KIND[evalCase.kind]; index++) {
    const reason = context.meter.stopReason();
    runs.push(reason === undefined ? await runOnce(evalCase, context) : skippedRun(reason));
  }
  return {
    id: evalCase.id,
    kind: evalCase.kind,
    channel: evalCase.channel,
    data: evalCase.data,
    status: caseStatus(runs),
    costUsd: runs.reduce((sum, run) => sum + run.coachCostUsd + run.judgeCostUsd, 0),
    runs,
  };
}
