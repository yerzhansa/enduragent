import type { EngineHostPorts, ModelTransport, PlanChangeInReplyPort } from "@enduragent/engine";
import type {
  PendingWorkoutSet,
  PreparedChange,
  WorkoutPreparationPort,
} from "@enduragent/engine/sport";
import type { ChatEnginePorts } from "../../packages/coach/src/desktop-chat/engine-ports.js";
import {
  desktopSport,
  legacyPlanGates,
} from "../../packages/coach/src/desktop-plan-creation-rules.js";
import {
  DESKTOP_CASES,
  PLAN_CHANGE_CASES,
  WORKOUT_CASES,
  activePlan,
  type DesktopCase,
} from "./desktop-cases.js";
import type { CaseRecorder } from "./ports.js";
import { summarize, type CaseReport, type EvalReport } from "./report.js";
import { openDesktopConversation } from "./desktop-conversation.js";
import { runCase, type OpenedPorts } from "./runner.js";
import { SpendMeter, parseRunArgs } from "./spend.js";

export const DESKTOP_RUN_USAGE =
  "usage: pnpm eval:coach:desktop --model <openrouter model id> --max-usd <dollars, at most 10>";
export const RIGHT_TOOL_MINIMUM = 19;
const NO_JUDGE = "none";

export type ParsedDesktopRunArgs =
  | { readonly ok: true; readonly model: string; readonly maxUsd: number }
  | { readonly ok: false; readonly message: string };

export function parseDesktopRunArgs(argv: readonly string[]): ParsedDesktopRunArgs {
  const other = argv.find(
    (arg) => arg.startsWith("--") && !["--", "--model", "--max-usd"].includes(arg),
  );
  if (other !== undefined) return { ok: false, message: `unknown argument ${other}` };
  if (!argv.includes("--max-usd")) {
    return {
      ok: false,
      message: "--max-usd is required: the operator sets the spend limit of this run",
    };
  }
  const parsed = parseRunArgs(argv);
  if (!parsed.ok) return parsed;
  if (parsed.options.mode !== "live") return { ok: false, message: "--model is required" };
  return { ok: true, model: parsed.options.model, maxUsd: parsed.options.maxUsd };
}

type PendingSet = Extract<PendingWorkoutSet, { kind: "pending" }>;

function pendingSet(changes: readonly PreparedChange[], revision: number): PendingSet {
  return {
    kind: "pending",
    reference: { setId: "eval-set", revision },
    completedCount: 0,
    changes: changes.flatMap((change, index) =>
      change.kind === "add" ? [{ id: `eval-workout-${index}`, change }] : [],
    ),
  };
}

function workoutCard(
  first: PendingSet | undefined,
  recorder: CaseRecorder,
): WorkoutPreparationPort {
  let saved = first;
  let staged: PendingSet | undefined;
  return {
    readPending: async () => saved ?? { kind: "none" },
    prepare: async ({ preparation }) => {
      recorder.proposals.push({ tool: "prepare_workout_changes", input: preparation });
      if (preparation.kind === "incomplete") {
        return { kind: "incomplete", message: preparation.reason };
      }
      if (preparation.kind === "complete" && saved !== undefined) {
        return { kind: "refused", message: "A workout card is already waiting." };
      }
      if (preparation.kind !== "complete" && preparation.base.setId !== saved?.reference.setId) {
        return { kind: "refused", message: "That set is not waiting. Read the pending set again." };
      }
      const changes =
        preparation.kind === "revise"
          ? preparation.replacements.map(({ change }) => change)
          : preparation.changes;
      staged = pendingSet(changes, (saved?.reference.revision ?? 0) + 1);
      return { kind: "prepared", changeCount: changes.length };
    },
    settleTurn: async ({ outcome }) => {
      if (outcome === "commit" && staged !== undefined) saved = staged;
      staged = undefined;
    },
  };
}

const planChangeCard: PlanChangeInReplyPort = {
  check: async () => ({
    status: "card",
    changeId: "eval-change",
    title: "Plan change",
    summary: "Plan change. Workouts that change: 1. The card waits for the athlete.",
  }),
};

async function desktopPorts(
  ports: EngineHostPorts,
  evalCase: DesktopCase,
  recorder: CaseRecorder,
): Promise<OpenedPorts> {
  const today = new Date();
  const conversation = await openDesktopConversation(ports);
  const { planReadGate } = legacyPlanGates({
    read: async () => ({ chatAuthoritySinceMs: 0 }),
    fenced: async () => true,
  });
  return {
    close: conversation.close,
    ports: {
      ...ports,
      ...conversation.ports,
      memory: new Proxy(ports.memory, {
        get: (memory, property, receiver) =>
          property === "refreshPlanReadGate"
            ? planReadGate
            : Reflect.get(memory, property, receiver),
      }),
      planningRead: { getPlanningReadModel: async () => activePlan(today) },
      planCreation: {
        open: async () => ({ status: "opened", outcome: "created", draftReady: false }),
        change: async () => ({ status: "no-creation" }),
      },
      ...({
        workoutPreparation: workoutCard(evalCase.pending?.(today), recorder),
        workoutToolPolicy: { modeFor: () => "review-card" },
        planChangeInReply: planChangeCard,
        toolCallLimit: "none",
      } satisfies Required<Omit<ChatEnginePorts, "chatSender" | "freeCoach">>),
    },
  };
}

export interface DesktopEvalInput {
  readonly model: string;
  readonly apiKey: string;
  readonly maxUsd: number;
  readonly cases?: readonly DesktopCase[];
  readonly transport?: ModelTransport;
  readonly onCase?: (report: CaseReport) => void;
}

export interface DesktopEvalResult {
  readonly report: EvalReport;
  readonly rightTool: number;
  readonly passed: boolean;
}

const TOOL_CHOICE_IDS = new Set([...WORKOUT_CASES, ...PLAN_CHANGE_CASES].map(({ id }) => id));

export async function runDesktopEval(input: DesktopEvalInput): Promise<DesktopEvalResult> {
  const meter = new SpendMeter(input.maxUsd);
  const startedAt = new Date().toISOString();
  const cases: CaseReport[] = [];
  for (const evalCase of input.cases ?? DESKTOP_CASES) {
    const report = await runCase(evalCase, {
      model: input.model,
      judgeModel: NO_JUDGE,
      apiKey: input.apiKey,
      meter,
      judge: undefined,
      sport: desktopSport,
      openPorts: (ports, recorder) => desktopPorts(ports, evalCase, recorder),
      ...(input.transport === undefined ? {} : { transport: input.transport }),
    });
    cases.push(report);
    input.onCase?.(report);
  }
  const spend = meter.snapshot();
  const stopReason = meter.stopReason();
  const rightTool = cases.filter(
    ({ id, status }) => TOOL_CHOICE_IDS.has(id) && status === "pass",
  ).length;
  const others = cases.filter(({ id }) => !TOOL_CHOICE_IDS.has(id));
  return {
    rightTool,
    passed: rightTool >= RIGHT_TOOL_MINIMUM && others.every(({ status }) => status === "pass"),
    report: {
      model: input.model,
      judgeModel: NO_JUDGE,
      startedAt,
      finishedAt: new Date().toISOString(),
      spend,
      ...(stopReason === undefined ? {} : { stopReason }),
      costIsLowerBound: spend.failedCalls > 0,
      summary: summarize(cases),
      cases,
    },
  };
}
