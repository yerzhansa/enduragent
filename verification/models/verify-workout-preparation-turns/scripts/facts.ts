// Source facts, model specification, rules, witnesses, and covered code anchors
// for CoachAgent retries, WorkoutPreparationTurns, verifyWorkoutReply, and
// correction prompt transport across providers.
//
// Every flag is extracted from live TypeScript code (with comments stripped),
// never from prose or comments.

export type ModelName = "workout-preparation-turns";

export type WorkoutPrepFlag =
  | "FailOnlyOnTerminalError"
  | "AbortCheckedBeforeWriteTaint"
  | "PreStageErrorAssessedForHonesty"
  | "PreparedAcceptsStepLimit"
  | "CompleteAcceptsStagedStepLimit"
  | "CorrectionUsesUserRole"
  | "CodexResponsesForwardsSystemMsg"
  | "ClaudeCliPreservesTrailingSystem"
  | "CodexAgentPreservesTrailingSystem"
  | "SecondPrepCallTaints"
  | "PostStageErrorTaints"
  | "SettleGuardsAborted";

export type FlagName = WorkoutPrepFlag;

export type FlagMap = Record<string, boolean>;

export interface Source {
  read(file: string): string;
  block(file: string, needle: string, nth?: number): string;
  call(file: string, needle: string): string;
  statement(file: string, needle: string): string;
  code(text: string): string;
}

export interface FlagFact {
  readonly name: FlagName;
  readonly says: string;
  readonly read: (source: Source) => boolean;
}

export interface BreakCause {
  readonly when: (flags: FlagMap) => boolean;
  readonly fixedWith: Partial<Record<FlagName, boolean>>;
  // Known open finding on origin/main (documented, not hidden). Omitting `finding`
  // marks a cause as a regression, which fails check.ts with exit 1.
  readonly finding?: string;
  readonly because: string;
}

export interface RuleFact {
  readonly name: string;
  readonly says: string;
  readonly harm: string;
  readonly breaksWhen: readonly BreakCause[];
  readonly breakWith: readonly Partial<Record<FlagName, boolean>>[];
  readonly witness: string;
}

export interface Covered {
  readonly file: string;
  readonly kind: "block" | "call" | "statement";
  readonly needle: string;
  readonly nth?: number;
  readonly models: string;
}

export interface ModelSpec {
  readonly name: ModelName;
  readonly dir: string;
  readonly module: string;
  readonly flags: readonly FlagFact[];
  readonly rules: readonly RuleFact[];
  readonly steps: Readonly<Record<string, string>>;
}

export const COACH_AGENT = "packages/engine/src/agent/coach-agent.ts";
export const WORKOUT_PREP = "packages/engine/src/agent/workout-preparation.ts";
export const WORKOUT_REPLY = "packages/engine/src/agent/workout-reply.ts";
export const WORKOUT_RECOVERY = "packages/engine/src/agent/workout-preparation-recovery.ts";
export const CODEX_RESPONSES = "packages/engine/src/agent/codex/responses.ts";
export const CLAUDE_CLI_BRIDGE = "packages/engine/src/agent/claude-cli/bridge.ts";
export const CODEX_AGENT_BRIDGE = "packages/engine/src/agent/codex-agent/bridge.ts";

// Extract the inner `catch (err) { ... }` block of CoachAgent.chat's `while (true)` loop.
function readAttemptCatchBlock(s: Source): string {
  const whileBlock = s.code(s.block(COACH_AGENT, "while (true) {"));
  const catchAt = whileBlock.lastIndexOf("catch (err)");
  if (catchAt === -1) {
    throw new Error(`${COACH_AGENT}: cannot find inner catch (err) inside while (true)`);
  }
  const open = whileBlock.indexOf("{", catchAt);
  if (open === -1) {
    throw new Error(`${COACH_AGENT}: malformed inner catch (err) inside while (true)`);
  }
  let depth = 0;
  let quote: string | undefined;
  for (let i = open; i < whileBlock.length; i += 1) {
    const ch = whileBlock[i]!;
    if (quote !== undefined) {
      if (ch === "\\") i += 1;
      else if (ch === quote) quote = undefined;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === "`") {
      quote = ch;
      continue;
    }
    if (ch === "{") depth += 1;
    else if (ch === "}") {
      depth -= 1;
      if (depth === 0) return whileBlock.slice(catchAt, i + 1);
    }
  }
  throw new Error(`${COACH_AGENT}: unclosed inner catch (err) inside while (true)`);
}

// Collects the top-level text of the attempt `catch (err)` block that runs before
// the last `continue;` retry.
function topLevelTextBeforeRetry(catchBlock: string): string | undefined {
  const open = catchBlock.indexOf("{");
  const lastContinue = catchBlock.lastIndexOf("continue;");
  if (open === -1 || lastContinue === -1) return undefined;
  let depth = 0;
  let quote: string | undefined;
  let topLevelText = "";
  for (let i = open; i < lastContinue; i += 1) {
    const ch = catchBlock[i]!;
    if (quote !== undefined) {
      if (ch === "\\") i += 1;
      else if (ch === quote) quote = undefined;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === "`") {
      quote = ch;
      continue;
    }
    if (ch === "{") {
      depth += 1;
      if (depth === 1) continue;
    } else if (ch === "}") {
      depth -= 1;
      continue;
    }
    if (depth === 1) topLevelText += ch;
  }
  return topLevelText;
}

// workout-preparation.ts failAttempt() taints only a session that saw preparation,
// so an untouched session stays usable for the retry.
function failAttemptSparesUntouchedSession(s: Source): boolean {
  const body = s.code(s.block(WORKOUT_PREP, "failAttempt: () =>"));
  const guard =
    /if\s*\(\s*turn\.phase\.kind\s*===\s*"untouched"\s*&&\s*!this\.attemptedPreparation\(\s*turn\s*,\s*context\s*\)\s*\)\s*return;/.exec(
      body,
    );
  const taintAt = body.search(/turn\.phase\s*=\s*\{\s*kind:\s*"tainted"\s*\}/);
  return guard !== null && taintAt !== -1 && guard.index < taintAt;
}

// Every workoutSession call that runs before a retry must leave an untouched session
// alone: fail() never does, failAttempt() does only with its untouched guard.
function retryLeavesUntouchedSession(s: Source, catchBlock: string): boolean {
  const topLevelText = topLevelTextBeforeRetry(catchBlock);
  if (topLevelText === undefined) return false;
  const calls = [...topLevelText.matchAll(/\bworkoutSession\??\.(\w+)\s*\(/g)].map(
    (match) => match[1],
  );
  return calls.every((method) => method === "failAttempt" && failAttemptSparesUntouchedSession(s));
}

function splitPromptPreservesTrailing(s: Source, file: string): boolean {
  const body = s.code(s.block(file, "export function splitPrompt("));
  const findsLastUser = /messages\[i\]\.role\s*===\s*"user"/.test(body);
  const slicesOnlyUpToLive =
    /return\s*\{\s*history:\s*messages\.slice\(\s*0\s*,\s*liveIndex\s*\)\s*,\s*live:\s*messageText\(\s*messages\[liveIndex\]\s*\)\s*\}/.test(
      body,
    );
  const readsAfterLive =
    /liveIndex\s*\+\s*1/.test(body) ||
    /liveIndex\s*(?:===|!==|<)\s*messages\.length\s*-\s*1/.test(body);
  return !(findsLastUser && slicesOnlyUpToLive && !readsAfterLive);
}

export const MODELS: readonly ModelSpec[] = [
  {
    name: "workout-preparation-turns",
    dir: "",
    module: "WorkoutPreparationTurns",
    flags: [
      {
        name: "FailOnlyOnTerminalError",
        says: "coach-agent.ts chat() taints workoutSession before a retry only when preparation was attempted (failAttempt() spares an untouched session)",
        read: (s) => {
          const whileBlock = s.code(s.block(COACH_AGENT, "while (true) {"));
          if (/\bworkoutSession\s*=\s*/.test(whileBlock)) return true;
          return retryLeavesUntouchedSession(s, readAttemptCatchBlock(s));
        },
      },
      {
        name: "AbortCheckedBeforeWriteTaint",
        says: "coach-agent.ts chat() checks abortController.signal.aborted before entering the writesCommitted > 0 tainted-by-writes error branch",
        read: (s) => {
          const attemptCatch = readAttemptCatchBlock(s);
          const outerCatch = s.code(s.block(COACH_AGENT, "} catch (terminalErr) {"));
          const outerEmitsInterrupted =
            /abortController\.signal\.aborted/.test(outerCatch) &&
            /type:\s*"interrupted"/.test(outerCatch);
          if (!outerEmitsInterrupted) return false;
          const writesAt = attemptCatch.indexOf("writesCommitted > 0");
          if (writesAt === -1) return false;
          const beforeWrites = attemptCatch.slice(0, writesAt);
          const writesIfLine = attemptCatch.slice(Math.max(0, writesAt - 120), writesAt + 120);
          return (
            /abortController\.signal\.aborted/.test(beforeWrites) ||
            /!\s*abortController\.signal\.aborted/.test(writesIfLine)
          );
        },
      },
      {
        name: "PreStageErrorAssessedForHonesty",
        says: "workout-preparation.ts attemptForPhase() and workout-reply.ts verifyWorkoutReply() assess pre_stage_error for honest explanation instead of unconditionally hard-failing",
        read: (s) => {
          const attemptFn = s.code(s.block(WORKOUT_PREP, "function attemptForPhase("));
          const verifyFn = s.code(s.block(WORKOUT_REPLY, "async function verifyWorkoutReply("));
          const preStageKind =
            /case\s+"pre_stage_error"\s*:[\s\S]*?return\s*\{\s*kind:\s*"([^"]+)"/.exec(
              attemptFn,
            )?.[1];
          const hasDeclinedAssessment =
            /\bassessDeclinedWorkoutReply\(/.test(verifyFn) &&
            /case\s+"honest_explanation"\s*:/.test(verifyFn);
          if (!hasDeclinedAssessment) return false;
          if (preStageKind === "declined") {
            return /attempt\.kind\s*===\s*"declined"/.test(verifyFn);
          }
          if (preStageKind === "pre_stage_error") {
            return /attempt\.kind\s*===\s*"pre_stage_error"/.test(verifyFn);
          }
          return false;
        },
      },
      {
        name: "PreparedAcceptsStepLimit",
        says: "workout-reply.ts verifyWorkoutReply() accepts attempt.kind === 'prepared' when finishReason === 'tool-calls', on the first generation and after the correction pass",
        read: (s) => {
          const verifyFn = s.code(s.block(WORKOUT_REPLY, "async function verifyWorkoutReply("));
          const preparedBranch = s.code(s.block(WORKOUT_REPLY, 'if (attempt.kind === "prepared")'));
          const stagedFinish = s.code(s.block(WORKOUT_REPLY, "function completesStagedReply("));
          const helperAcceptsStepLimit =
            /return\s+finishReason\s*===\s*"stop"\s*\|\|\s*finishReason\s*===\s*"tool-calls"\s*;/.test(
              stagedFinish,
            );
          const primaryAcceptsStepLimit =
            /completesStagedReply\(\s*input\.result\.finishReason\s*\)\s*\?\s*accepted\(/.test(
              preparedBranch,
            );
          const recoveryAcceptsStepLimit =
            /recovered\.kind\s*!==\s*"prepared"\s*\|\|\s*!completesStagedReply\(\s*result\.finishReason\s*\)/.test(
              verifyFn,
            );
          return helperAcceptsStepLimit && primaryAcceptsStepLimit && recoveryAcceptsStepLimit;
        },
      },
      {
        name: "CompleteAcceptsStagedStepLimit",
        says: "workout-preparation.ts complete() accepts finishReason === 'tool-calls' only for a staged turn (or verifyWorkoutReply accepted() normalizes finishReason to 'stop')",
        read: (s) => {
          const completeBlock = s.code(
            s.block(WORKOUT_PREP, "complete: ({ finishReason, budget }) =>"),
          );
          const acceptedStmt = s.code(s.statement(WORKOUT_REPLY, "const accepted ="));
          const completeAllowsToolCalls =
            /finishReason\s*===\s*"tool-calls"\s*&&\s*turn\.phase\.kind\s*===\s*"staged"/.test(
              completeBlock,
            ) && /!signal\.aborted/.test(completeBlock);
          const acceptedNormalizesStop = /finishReason:\s*"stop"/.test(acceptedStmt);
          return completeAllowsToolCalls || acceptedNormalizesStop;
        },
      },
      {
        name: "CorrectionUsesUserRole",
        says: "workout-preparation-recovery.ts workoutPreparationCorrectionMessages() appends CORRECTION_PROMPT as role: 'user' instead of role: 'system'",
        read: (s) => {
          const body = s.code(
            s.block(WORKOUT_RECOVERY, "export function workoutPreparationCorrectionMessages("),
          );
          return /role:\s*"user"\s*,\s*content:\s*CORRECTION_PROMPT/.test(body);
        },
      },
      {
        name: "CodexResponsesForwardsSystemMsg",
        says: "codex/responses.ts convertMessagesToInput() forwards role: 'system' messages into input[] instead of skipping them",
        read: (s) => {
          const body = s.code(s.block(CODEX_RESPONSES, "function convertMessagesToInput("));
          return !/if\s*\(\s*m\.role\s*===\s*"system"\s*\)\s*\{\s*continue;\s*\}/.test(body);
        },
      },
      {
        name: "ClaudeCliPreservesTrailingSystem",
        says: "claude-cli/bridge.ts splitPrompt() preserves messages after the last role: 'user' instead of truncating at liveIndex",
        read: (s) => splitPromptPreservesTrailing(s, CLAUDE_CLI_BRIDGE),
      },
      {
        name: "CodexAgentPreservesTrailingSystem",
        says: "codex-agent/bridge.ts splitPrompt() preserves messages after the last role: 'user' instead of truncating at liveIndex",
        read: (s) => splitPromptPreservesTrailing(s, CODEX_AGENT_BRIDGE),
      },
      {
        name: "SecondPrepCallTaints",
        says: "workout-preparation.ts isPreparationClosed(), wrap(), submit(), and settle() taint any second or overlapping preparation call after staging and refuse to commit",
        read: (s) => {
          const closedFn = s.code(s.block(WORKOUT_PREP, "function isPreparationClosed("));
          const wrapFn = s.code(s.block(WORKOUT_PREP, "wrap(tool: Tool,"));
          const submitFn = s.code(s.block(WORKOUT_PREP, "async submit("));
          const settleFn = s.code(s.block(WORKOUT_PREP, "private async settle("));
          return (
            /phase\.kind\s*===\s*"staged"/.test(closedFn) &&
            /phase\.kind\s*===\s*"tainted"/.test(closedFn) &&
            /turn\.inFlightPreparation/.test(wrapFn) &&
            /isPreparationClosed\(turn\.phase\)/.test(wrapFn) &&
            /turn\.phase\s*=\s*\{\s*kind:\s*"tainted"\s*\}/.test(wrapFn) &&
            /turn\.completion\s*=\s*\{\s*kind:\s*"failed"\s*\}/.test(wrapFn) &&
            /isPreparationClosed\(turn\.phase\)/.test(submitFn) &&
            /turn\.phase\.kind\s*===\s*"staged"/.test(settleFn) &&
            /turn\.completion\.kind\s*===\s*"completed"/.test(settleFn)
          );
        },
      },
      {
        name: "PostStageErrorTaints",
        says: "workout-preparation.ts submit(), wrap(), inspect(), and settle() taint a staged turn on any post-stage tool failure and force abandon at settleTurn",
        read: (s) => {
          const submitFn = s.code(s.block(WORKOUT_PREP, "async submit("));
          const wrapFn = s.code(s.block(WORKOUT_PREP, "wrap(tool: Tool,"));
          const inspectFn = s.code(s.block(WORKOUT_PREP, "private async inspect("));
          const settleFn = s.code(s.block(WORKOUT_PREP, "private async settle("));
          return (
            /failureCountAtStaging:\s*context\.toolExecution\.failureCount/.test(submitFn) &&
            /turn\.phase\.kind\s*===\s*"staged"\s*\|\|\s*turn\.phase\.kind\s*===\s*"tainted"/.test(
              wrapFn,
            ) &&
            /context\.toolExecution\.failureCount\s*>\s*turn\.phase\.failureCountAtStaging/.test(
              inspectFn,
            ) &&
            /context\.toolExecution\.failureCount\s*===\s*turn\.phase\.failureCountAtStaging/.test(
              settleFn,
            )
          );
        },
      },
      {
        name: "SettleGuardsAborted",
        says: "workout-preparation.ts complete() and settle() check !signal.aborted so an aborted turn never commits",
        read: (s) => {
          const completeBlock = s.code(
            s.block(WORKOUT_PREP, "complete: ({ finishReason, budget }) =>"),
          );
          const settleFn = s.code(s.block(WORKOUT_PREP, "private async settle("));
          return /!signal\.aborted/.test(completeBlock) && /!signal\.aborted/.test(settleFn);
        },
      },
    ],
    rules: [
      {
        name: "RetryableErrorNeverTaintsRetry",
        says: "When a retryable LLM error occurs before terminal failure, CoachAgent.chat does not taint workoutSession before retrying, so a clean retry delivers its valid reply (and commits if it validly staged).",
        harm: "Any transient 429, 5xx, overflow, or timeout on attempt 1 poisons workoutSession so even a clean Q&A or workout retry is replaced with WORKOUT_PREPARATION_FAILED_MESSAGE and abandoned.",
        breaksWhen: [
          {
            when: (f) => !f.FailOnlyOnTerminalError,
            fixedWith: { FailOnlyOnTerminalError: true },
            because:
              "coach-agent.ts taints an untouched workoutSession in the inner retry catch before continuing the retry loop",
          },
        ],
        breakWith: [{ FailOnlyOnTerminalError: false }],
        witness: "WitnessRetriedTurnSettled",
      },
      {
        name: "AbortAfterWriteEmitsInterrupted",
        says: "When the athlete stops a turn after a committed write, CoachAgent.chat handles the abort as 'interrupted' rather than misclassifying it as an unknown error with TAINTED_BY_WRITES_MESSAGE.",
        harm: "Stopping the coach after a memory or note write shows a scary write-failure error and records TAINTED_BY_WRITES_MESSAGE instead of an ordinary interrupted turn.",
        breaksWhen: [
          {
            when: (f) => !f.AbortCheckedBeforeWriteTaint,
            fixedWith: { AbortCheckedBeforeWriteTaint: true },
            because:
              "coach-agent.ts enters the writesCommitted > 0 error branch without first checking abortController.signal.aborted",
          },
        ],
        breakWith: [{ AbortCheckedBeforeWriteTaint: false }],
        witness: "WitnessAbortedAfterWrite",
      },
      {
        name: "PreStageErrorCanExplainHonestly",
        says: "When a pre-staging validation error occurs and the coach explains the blocker honestly without staging, reply verification assesses honesty (like declined) instead of unconditionally hard-failing.",
        harm: "An honest coach explanation of why a workout could not be staged after a validation error is silently discarded and replaced with a generic preparation-failure message.",
        breaksWhen: [
          {
            when: (f) => !f.PreStageErrorAssessedForHonesty,
            fixedWith: { PreStageErrorAssessedForHonesty: true },
            because:
              "workout-preparation.ts attemptForPhase maps pre_stage_error to 'failed', causing verifyWorkoutReply to unconditionally hard-fail without honest-explanation assessment",
          },
        ],
        breakWith: [{ PreStageErrorAssessedForHonesty: false }],
        witness: "WitnessHonestPreStageSettled",
      },
      {
        name: "StagedOnStepLimitNotDiscarded",
        says: "When prepare_workout_changes validly stages a complete set on the final tool step (finishReason = 'tool-calls'), the turn accepts the reply and commits the staged proposal.",
        harm: "A complete, valid workout proposal staged on step 10 is discarded with WORKOUT_PREPARATION_FAILED_MESSAGE and abandoned solely because finishReason !== 'stop'.",
        breaksWhen: [
          {
            when: (f) => !f.PreparedAcceptsStepLimit || !f.CompleteAcceptsStagedStepLimit,
            fixedWith: {
              PreparedAcceptsStepLimit: true,
              CompleteAcceptsStagedStepLimit: true,
            },
            because:
              "verifyWorkoutReply and workoutSession.complete reject finishReason === 'tool-calls' even when a complete workout set is validly staged",
          },
        ],
        breakWith: [
          { PreparedAcceptsStepLimit: false, CompleteAcceptsStagedStepLimit: true },
          { PreparedAcceptsStepLimit: true, CompleteAcceptsStagedStepLimit: false },
        ],
        witness: "WitnessStagedOnStepLimit",
      },
      {
        name: "CorrectionPromptReachesProvider",
        says: "When verifyWorkoutReply runs a correction pass after requires_preparation, the correction instruction reaches openai-codex, claude-cli, and codex-agent instead of being dropped.",
        harm: "The recovery pass runs blind without CORRECTION_PROMPT on all three providers because workoutPreparationCorrectionMessages appends a trailing role: 'system' message that codex/responses.ts skips and claude-cli/codex-agent splitPrompt truncates.",
        breaksWhen: [
          {
            when: (f) =>
              !f.CorrectionUsesUserRole &&
              (!f.CodexResponsesForwardsSystemMsg ||
                !f.ClaudeCliPreservesTrailingSystem ||
                !f.CodexAgentPreservesTrailingSystem),
            fixedWith: { CorrectionUsesUserRole: true },
            because:
              "workoutPreparationCorrectionMessages appends role: 'system' after assistant, which codex/responses.ts skips and claude-cli & codex-agent splitPrompt truncate",
          },
        ],
        breakWith: [
          {
            CorrectionUsesUserRole: false,
            CodexResponsesForwardsSystemMsg: false,
            ClaudeCliPreservesTrailingSystem: true,
            CodexAgentPreservesTrailingSystem: true,
          },
          {
            CorrectionUsesUserRole: false,
            CodexResponsesForwardsSystemMsg: true,
            ClaudeCliPreservesTrailingSystem: false,
            CodexAgentPreservesTrailingSystem: true,
          },
          {
            CorrectionUsesUserRole: false,
            CodexResponsesForwardsSystemMsg: true,
            ClaudeCliPreservesTrailingSystem: true,
            CodexAgentPreservesTrailingSystem: false,
          },
        ],
        witness: "WitnessCorrectionPassSent",
      },
      {
        name: "SingleStagedSubmissionPerTurn",
        says: "Once a turn has staged a workout set, a second preparation call in the same turn taints the turn and never commits.",
        harm: "Allowing multiple staged workout sets in one turn could silently overwrite or commit conflicting calendar proposals.",
        breaksWhen: [
          {
            when: (f) => !f.SecondPrepCallTaints,
            fixedWith: { SecondPrepCallTaints: true },
            because:
              "workout-preparation.ts no longer taints and blocks a second preparation call after staging",
          },
        ],
        breakWith: [{ SecondPrepCallTaints: false }],
        witness: "WitnessSecondPrepAttempted",
      },
      {
        name: "PostStageToolErrorTaintsProposal",
        says: "Any tool failure after staging transitions the turn to tainted and forces abandon at settleTurn.",
        harm: "A broken post-stage tool call could leave the coach's reply inconsistent with a silently committed workout proposal.",
        breaksWhen: [
          {
            when: (f) => !f.PostStageErrorTaints,
            fixedWith: { PostStageErrorTaints: true },
            because:
              "workout-preparation.ts no longer taints a staged turn and forces abandon after a post-stage tool failure",
          },
        ],
        breakWith: [{ PostStageErrorTaints: false }],
        witness: "WitnessPostStageErrorSettled",
      },
      {
        name: "AbortedTurnNeverCommits",
        says: "An aborted turn never commits a staged workout set to the approval store.",
        harm: "Clicking Stop during a turn could still commit an unwanted pending workout proposal for approval.",
        breaksWhen: [
          {
            when: (f) => !f.SettleGuardsAborted,
            fixedWith: { SettleGuardsAborted: true },
            because:
              "workout-preparation.ts complete() or settle() no longer checks !signal.aborted before committing",
          },
        ],
        breakWith: [{ SettleGuardsAborted: false }],
        witness: "WitnessAbortedAfterStage",
      },
    ],
    steps: {
      StartTurn: "CoachAgent.chat begins workoutSession and calls llm.generate()",
      CommitSideEffectWrite: "Replay-unsafe write tool commits (ctx.turnWrites.writesCommitted++)",
      PreStageValidationError:
        "Preparation tool fails validation/execution before staging (phase = pre_stage_error)",
      StageWorkoutSet: "prepare_workout_changes validly stages a complete workout set",
      SecondPrepCallAfterStage: "Second prepare_workout_changes call runs after staging",
      PostStageToolFailure:
        "A tool fails after staging (wrap recordToolError / inspect failureCount)",
      RetryableLlmError: "Retryable LLM error hits inner catch before continue",
      RetryAttemptStarts: "Retry loop continues to next llm.generate() attempt",
      TerminalErrorAfterWrite:
        "Non-abort error after committed write emits TAINTED_BY_WRITES_MESSAGE",
      AbortDuringTurn: "Athlete stops turn during generation/retry/verification/correction",
      FinishGenerationStop: "llm.generate() finishes with finishReason = 'stop'",
      FinishGenerationHonestPreStage:
        "Coach explains blocker honestly after pre_stage_error (finishReason = 'stop')",
      FinishGenerationStepLimitAfterStage:
        "prepare_workout_changes stages on final step (finishReason = 'tool-calls')",
      VerifyRejectsTainted: "verifyWorkoutReply sees attempt = 'failed' on tainted session",
      VerifyPreStageError: "verifyWorkoutReply handles pre_stage_error attempt",
      VerifyPrepared: "verifyWorkoutReply handles attempt = 'prepared'",
      VerifyUntouchedNoPrepNeeded:
        "verifyWorkoutReply assesses untouched turn as no_preparation_required",
      VerifyUntouchedNeedsCorrection:
        "verifyWorkoutReply sends correction pass via workoutPreparationCorrectionMessages",
      FinishCorrectionPass: "Correction pass finishes generation and re-inspects session",
      CompleteAndSettle: "workoutSession.complete() and workoutSession.close() call settleTurn",
      AbortBeforeSettle: "Athlete stops turn right before workoutSession.complete()/close()",
      Done: "Turn settled",
    },
  },
];

export const COVERED: readonly Covered[] = [
  {
    file: COACH_AGENT,
    kind: "statement",
    needle: "workoutSession = chatTools.preparation?.begin(",
    models: "workout-preparation-turns",
  },
  {
    file: COACH_AGENT,
    kind: "block",
    needle: "while (true) {",
    models: "workout-preparation-turns",
  },
  {
    file: COACH_AGENT,
    kind: "block",
    needle: "} catch (terminalErr) {",
    models: "workout-preparation-turns",
  },
  {
    file: WORKOUT_PREP,
    kind: "block",
    needle: "function attemptForPhase(",
    models: "workout-preparation-turns",
  },
  {
    file: WORKOUT_PREP,
    kind: "block",
    needle: "function isPreparationClosed(",
    models: "workout-preparation-turns",
  },
  {
    file: WORKOUT_PREP,
    kind: "block",
    needle: "begin(context: TurnContext,",
    models: "workout-preparation-turns",
  },
  {
    file: WORKOUT_PREP,
    kind: "block",
    needle: "private attemptedPreparation(",
    models: "workout-preparation-turns",
  },
  {
    file: WORKOUT_PREP,
    kind: "block",
    needle: "async submit(",
    models: "workout-preparation-turns",
  },
  {
    file: WORKOUT_PREP,
    kind: "block",
    needle: "wrap(tool: Tool,",
    models: "workout-preparation-turns",
  },
  {
    file: WORKOUT_PREP,
    kind: "block",
    needle: "private async inspect(",
    models: "workout-preparation-turns",
  },
  {
    file: WORKOUT_PREP,
    kind: "block",
    needle: "private async settle(",
    models: "workout-preparation-turns",
  },
  {
    file: WORKOUT_REPLY,
    kind: "block",
    needle: "function completesStagedReply(",
    models: "workout-preparation-turns",
  },
  {
    file: WORKOUT_REPLY,
    kind: "block",
    needle: "async function verifyWorkoutReply(",
    models: "workout-preparation-turns",
  },
  {
    file: WORKOUT_REPLY,
    kind: "block",
    needle: "export async function resolveTurnReply(",
    models: "workout-preparation-turns",
  },
  {
    file: WORKOUT_RECOVERY,
    kind: "block",
    needle: "export function assessWorkoutPreparation(",
    models: "workout-preparation-turns",
  },
  {
    file: WORKOUT_RECOVERY,
    kind: "block",
    needle: "export function assessDeclinedWorkoutReply(",
    models: "workout-preparation-turns",
  },
  {
    file: WORKOUT_RECOVERY,
    kind: "block",
    needle: "export function workoutPreparationCorrectionMessages(",
    models: "workout-preparation-turns",
  },
  {
    file: CODEX_RESPONSES,
    kind: "block",
    needle: "function convertMessagesToInput(",
    models: "workout-preparation-turns",
  },
  {
    file: CLAUDE_CLI_BRIDGE,
    kind: "block",
    needle: "export function splitPrompt(",
    models: "workout-preparation-turns",
  },
  {
    file: CODEX_AGENT_BRIDGE,
    kind: "block",
    needle: "export function splitPrompt(",
    models: "workout-preparation-turns",
  },
];
