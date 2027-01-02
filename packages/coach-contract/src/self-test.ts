import { z } from "zod";

export const SELF_TEST_TERMINAL_TYPE = "self-test-terminal" as const;
export const SELF_TEST_SCHEMA_VERSION = 2 as const;
export const SELF_TEST_QUESTION = "Reply with the self-test word." as const;
export const SELF_TEST_SCRIPTED_ANSWER = "enduragent-self-test-reply" as const;

export const SelfTestRpcParamsSchema = z.object({}).strict();

const SelfTestSuccessSchema = z
  .object({
    schemaVersion: z.literal(SELF_TEST_SCHEMA_VERSION),
    type: z.literal(SELF_TEST_TERMINAL_TYPE),
    ok: z.literal(true),
    runtime: z
      .object({
        node: z.string().min(1),
        electron: z.string().min(1),
        v8: z.string().min(1),
      })
      .strict(),
    suites: z
      .object({
        reply: z.object({ cases: z.literal(1), passed: z.literal(1) }).strict(),
      })
      .strict(),
  })
  .strict();

const ReplyFailedSchema = z
  .object({
    code: z.literal("REPLY_FAILED"),
    message: z.literal("packaged self-test did not get the scripted answer"),
  })
  .strict();

const RunnerErrorSchema = z
  .object({
    code: z.literal("RUNNER_ERROR"),
    message: z.literal("packaged self-test failed"),
  })
  .strict();

const WorkoutStoreFailedSchema = z
  .object({
    code: z.literal("WORKOUT_STORE_FAILED"),
    message: z.literal("packaged self-test could not use the workout store"),
  })
  .strict();

const DaemonUnavailableSchema = z
  .object({
    code: z.literal("DAEMON_UNAVAILABLE"),
    message: z.literal("Enduragent could not reach the local service."),
  })
  .strict();

const VersionMismatchSchema = z
  .object({
    code: z.literal("VERSION_MISMATCH"),
    message: z.literal("Enduragent protocol versions do not match; update this client."),
  })
  .strict();

function failureSchema<T extends z.ZodType>(error: T) {
  return z
    .object({
      schemaVersion: z.literal(SELF_TEST_SCHEMA_VERSION),
      type: z.literal(SELF_TEST_TERMINAL_TYPE),
      ok: z.literal(false),
      error,
    })
    .strict();
}

export const SelfTestRpcResultSchema = z.union([
  SelfTestSuccessSchema,
  failureSchema(ReplyFailedSchema),
  failureSchema(RunnerErrorSchema),
  failureSchema(WorkoutStoreFailedSchema),
]);
export type SelfTestRpcResult = z.infer<typeof SelfTestRpcResultSchema>;

export const SelfTestCommandTerminalSchema = z.union([
  SelfTestRpcResultSchema,
  failureSchema(DaemonUnavailableSchema),
  failureSchema(VersionMismatchSchema),
]);
export type SelfTestCommandTerminal = z.infer<typeof SelfTestCommandTerminalSchema>;
