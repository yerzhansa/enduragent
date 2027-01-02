import {
  SELF_TEST_QUESTION,
  SELF_TEST_SCHEMA_VERSION,
  SELF_TEST_SCRIPTED_ANSWER,
  SELF_TEST_TERMINAL_TYPE,
  SelfTestRpcResultSchema,
  type CoachSelfTestOperations,
  type SelfTestRpcResult,
} from "@enduragent/coach-contract";
import { checkWorkoutStore } from "@enduragent/core";
import type { ReplyCheck } from "@enduragent/engine";

export interface SelfTestModel {
  readonly provider: string;
  readonly baseUrl: string | undefined;
  readonly ask: ReplyCheck;
}

export interface PackagedSelfTestDependencies {
  readonly model: () => SelfTestModel | undefined;
  readonly checkWorkoutStore: () => Promise<void>;
  readonly runtime: () => {
    readonly node: string;
    readonly v8: string;
    readonly electron?: string;
  };
}

const BASE_URL_PROVIDERS: ReadonlySet<string> = new Set([
  "deepseek",
  "qwen",
  "minimax",
  "kimi",
  "zai",
  "openrouter",
  "enduragent-free",
]);

const defaultDependencies: PackagedSelfTestDependencies = {
  model: () => undefined,
  checkWorkoutStore,
  runtime: () => process.versions,
};

function runnerError(): SelfTestRpcResult {
  return {
    schemaVersion: SELF_TEST_SCHEMA_VERSION,
    type: SELF_TEST_TERMINAL_TYPE,
    ok: false,
    error: { code: "RUNNER_ERROR", message: "packaged self-test failed" },
  };
}

function replyFailed(): SelfTestRpcResult {
  return {
    schemaVersion: SELF_TEST_SCHEMA_VERSION,
    type: SELF_TEST_TERMINAL_TYPE,
    ok: false,
    error: { code: "REPLY_FAILED", message: "packaged self-test did not get the scripted answer" },
  };
}

function workoutStoreFailed(): SelfTestRpcResult {
  return {
    schemaVersion: SELF_TEST_SCHEMA_VERSION,
    type: SELF_TEST_TERMINAL_TYPE,
    ok: false,
    error: {
      code: "WORKOUT_STORE_FAILED",
      message: "packaged self-test could not use the workout store",
    },
  };
}

export function sendsOnlyToLoopback(model: Pick<SelfTestModel, "provider" | "baseUrl">): boolean {
  if (!BASE_URL_PROVIDERS.has(model.provider) || model.baseUrl === undefined) return false;
  try {
    const address = new URL(model.baseUrl);
    return (
      (address.protocol === "http:" || address.protocol === "https:") &&
      address.hostname === "127.0.0.1"
    );
  } catch {
    return false;
  }
}

async function scriptedAnswerArrived(model: SelfTestModel): Promise<boolean> {
  try {
    return (await model.ask(SELF_TEST_QUESTION)).includes(SELF_TEST_SCRIPTED_ANSWER);
  } catch {
    return false;
  }
}

async function execute(dependencies: PackagedSelfTestDependencies): Promise<SelfTestRpcResult> {
  const model = dependencies.model();
  if (model === undefined || !sendsOnlyToLoopback(model)) return replyFailed();
  if (!(await scriptedAnswerArrived(model))) return replyFailed();
  try {
    await dependencies.checkWorkoutStore();
  } catch {
    return workoutStoreFailed();
  }
  const { node, electron, v8 } = dependencies.runtime();
  return SelfTestRpcResultSchema.parse({
    schemaVersion: SELF_TEST_SCHEMA_VERSION,
    type: SELF_TEST_TERMINAL_TYPE,
    ok: true,
    runtime: { node, electron: electron ?? "unavailable", v8 },
    suites: { reply: { cases: 1, passed: 1 } },
  });
}

export function createPackagedSelfTestOperation(
  dependencies: Partial<PackagedSelfTestDependencies> = {},
): CoachSelfTestOperations["selfTest"] {
  const resolved = { ...defaultDependencies, ...dependencies };
  let inFlight: Promise<SelfTestRpcResult> | undefined;
  return async (onEvent) => {
    onEvent?.({ phase: "started", completed: 0, total: 1 });
    inFlight ??= execute(resolved)
      .catch(runnerError)
      .finally(() => {
        inFlight = undefined;
      });
    const result = await inFlight;
    onEvent?.({ phase: "completed", completed: 1, total: 1 });
    return result;
  };
}
