// Source facts, model specifications, rules, witnesses, and covered code anchors
// for persistent aggregate WorkoutChangeSets, crash recovery, Telegram/Terminal
// approval handshakes, ConfirmationGate, and session reset coupling.
//
// Every flag is extracted from live TypeScript code (with comments stripped),
// never from prose or comments.

export type ModelName = "change-set" | "channel-approval";

export type ChangeSetFlag =
  | "RecoverDeleteAbsentResolves"
  | "UncertainHasEscapeAction"
  | "StagedPreservesPriorState"
  | "CompleteStartsFreshFromAbandoned"
  | "RecoverPreflightingEmptyCompletes"
  | "PreflightDriftPreservesRetryMode"
  | "CloseAwaitsQueue"
  | "SerialChecksClosed"
  | "ResolveChecksAwaitingAndDigest"
  | "ResolveClaimsPreflightingFirst"
  | "PreflightVerifiesAccount"
  | "ResolvePreflightsBeforeExecute";

export type ChannelApprovalFlag =
  | "BlockedReviewDeliveredOnce"
  | "BlockedHasCancelPath"
  | "ResetClearsWorkoutApprovals"
  | "ResetClearsConfirmationGate"
  | "TerminalRejectsBareYesNo"
  | "TerminalPresentClearsStaleControl";

export type FlagName = ChangeSetFlag | ChannelApprovalFlag;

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

export const SERVICE = "packages/core/src/workout-change-sets/service.ts";
export const EXECUTE = "packages/core/src/workout-change-sets/execute.ts";
export const WORKOUT_APPROVAL = "packages/core/src/channels/workout-approval.ts";
export const TELEGRAM = "packages/core/src/channels/telegram.ts";
export const RUN_BINARY = "packages/core/src/run-binary.ts";
export const CONFIRMATION_GATE = "packages/core/src/agent/confirmation-gate.ts";
export const COACH_AGENT = "packages/engine/src/agent/coach-agent.ts";

const PREFLIGHT_SIG =
  "async function preflight(payload: Payload): Promise<{ payload: Payload; changed: boolean }> {";
const RESET_SESSION_SIG =
  "async resetSession(chatId: string): Promise<{ memoryFlushed: boolean }> {";
const WC_CALLBACK_ANCHOR =
  'bot.on("callback_query:data", async (ctx, next) => {\n    if (!ctx.callbackQuery.data.startsWith("wc:"))';
const CG_CALLBACK_ANCHOR = 'bot.on("callback_query:data", async (ctx) => {';
const RL_LINE_ANCHOR = 'rl.on(\n      "line",';

export const MODELS: readonly ModelSpec[] = [
  {
    name: "change-set",
    dir: "change-set",
    module: "WorkoutChangeSetLifecycle",
    flags: [
      {
        name: "RecoverDeleteAbsentResolves",
        says: "service.ts recoverRecords() resolves a delete confirmed NotFound (sets found or transitions to completed/retry-ready) instead of keeping kind: 'uncertain'",
        read: (s) => {
          const delBlock = s.code(s.block(EXECUTE, 'if (change.kind === "delete") {'));
          return (
            /\bfound\s*=/.test(delBlock) || /kind:\s*"(?:completed|retry-ready)"/.test(delBlock)
          );
        },
      },
      {
        name: "UncertainHasEscapeAction",
        says: "service.ts exposes a cancel/dismiss/clear path out of state.kind === 'uncertain'",
        read: (s) => {
          const iface = s.code(s.block(SERVICE, "export interface WorkoutChangeSets {"));
          const resolveBody = s.code(s.statement(SERVICE, "resolve: (request) =>"));
          const ackBody = s.code(s.statement(SERVICE, "acknowledgeDelivery: (request) =>"));
          const reviewBody = s.code(s.statement(SERVICE, "review: (request) =>"));
          return (
            /\b(?:dismiss|clear|reset|abandon|cancel)\w*\s*\(/.test(iface) ||
            /state\.kind\s*===\s*"uncertain"/.test(resolveBody) ||
            (/state\.kind\s*===\s*"uncertain"/.test(ackBody) &&
              !/state\.kind\s*===\s*"uncertain"\s*\|\|\s*state\.kind\s*===\s*"blocked"\s*\)\s*return\s*\{\s*handle:\s*null/.test(
                reviewBody,
              ))
          );
        },
      },
      {
        name: "StagedPreservesPriorState",
        says: "service.ts prepare(), settleTurn(), and recoverRecords() preserve and restore the prior active proposal when a revise/replace turn abandons or crashes",
        read: (s) => {
          const prepare = s.code(s.statement(SERVICE, "prepare: (request) =>"));
          const settle = s.code(s.statement(SERVICE, "settleTurn: (request) =>"));
          const recover = s.code(s.block(EXECUTE, "async function recoverRecords("));
          const priorRe = /\b(?:previousState|priorState|prior|fallback|rollback)\b/;
          return priorRe.test(prepare) && priorRe.test(settle) && priorRe.test(recover);
        },
      },
      {
        name: "CompleteStartsFreshFromAbandoned",
        says: "service.ts prepare() does not inherit finished receipts or setId from an abandoned record when preparing a fresh complete change-set",
        read: (s) => {
          const prepare = s.code(s.statement(SERVICE, "prepare: (request) =>"));
          const retainMatch = /const\s+retain\s*=([^;]+);/.exec(prepare);
          if (retainMatch === null) return false;
          const expr = retainMatch[1]!;
          return (
            /previous\.state\.kind\s*!==\s*"abandoned"/.test(expr) ||
            /preparation\.kind\s*!==\s*"complete"/.test(expr) ||
            /preparation\.kind\s*===\s*"(?:revise|replace)"/.test(expr) ||
            /active\s*!==\s*undefined/.test(expr)
          );
        },
      },
      {
        name: "RecoverPreflightingEmptyCompletes",
        says: "service.ts recoverRecords() (or execute()) recovers a crash after the last write (preflighting with pending = []) as completed instead of 0-item retry-ready",
        read: (s) => {
          const preBranch = s.code(s.block(EXECUTE, 'else if (state.kind === "preflighting") {'));
          const execBody = s.code(s.block(EXECUTE, "async function execute("));
          return (
            (/pending\.length\s*===\s*0/.test(preBranch) &&
              /kind:\s*"completed"/.test(preBranch)) ||
            /remaining\.length\s*(?:>\s*0|!==\s*0|===\s*0)/.test(execBody)
          );
        },
      },
      {
        name: "PreflightDriftPreservesRetryMode",
        says: "service.ts resolve() saves kind: 'retry-ready' (not hardcoded 'review-ready') when preflight detects calendar drift during a retry",
        read: (s) => {
          const driftBlock = s.code(s.block(SERVICE, "if (checked.changed) {"));
          return /["']retry-ready["']/.test(driftBlock);
        },
      },
      {
        name: "CloseAwaitsQueue",
        says: "service.ts close() executes await queue before setting closed = true and calling store.close()",
        read: (s) => {
          const closeBody = s.code(s.block(SERVICE, "async close() {"));
          const awaitAt = closeBody.search(/\bawait\s+queue\b/);
          const latchAt = closeBody.search(/\bclosed\s*=\s*true\b/);
          const storeCloseAt = closeBody.search(/\bstore\.close\(\)/);
          return (
            awaitAt !== -1 &&
            latchAt !== -1 &&
            storeCloseAt !== -1 &&
            awaitAt < latchAt &&
            latchAt < storeCloseAt
          );
        },
      },
      {
        name: "SerialChecksClosed",
        says: "service.ts serial() checks if (closed) throw before invoking action()",
        read: (s) => {
          const serialBody = s.code(s.block(SERVICE, "function serial<T>("));
          const closedAt = serialBody.search(/\bif\s*\(\s*closed\s*\)\s*throw\b/);
          const actionAt = serialBody.search(/\breturn\s+action\(\)/);
          return closedAt !== -1 && actionAt !== -1 && closedAt < actionAt;
        },
      },
      {
        name: "ResolveChecksAwaitingAndDigest",
        says: "service.ts resolve() rejects calls unless record.state.kind === 'awaiting-approval' and tokenDigest === digest(request.action.token)",
        read: (s) => {
          const resolveBody = s.code(s.statement(SERVICE, "resolve: (request) =>"));
          const kindCheck = resolveBody.search(/record\.state\.kind\s*!==\s*"awaiting-approval"/);
          const digestCheck = resolveBody.search(
            /record\.state\.tokenDigest\s*!==\s*digest\(request\.action\.token\)/,
          );
          const claimAt = resolveBody.search(/kind:\s*"preflighting"/);
          return (
            kindCheck !== -1 &&
            digestCheck !== -1 &&
            claimAt !== -1 &&
            kindCheck < claimAt &&
            digestCheck < claimAt
          );
        },
      },
      {
        name: "ResolveClaimsPreflightingFirst",
        says: "service.ts resolve() persists kind: 'preflighting' (consuming the token) before awaiting preflight() or execute()",
        read: (s) => {
          const resolveBody = s.code(s.statement(SERVICE, "resolve: (request) =>"));
          const claimAt = resolveBody.search(/await\s+save\([\s\S]*?kind:\s*"preflighting"/);
          const preflightAt = resolveBody.search(/\bawait\s+preflight\(/);
          const executeAt = resolveBody.search(/\bexecute\(/);
          return (
            claimAt !== -1 &&
            preflightAt !== -1 &&
            executeAt !== -1 &&
            claimAt < preflightAt &&
            claimAt < executeAt
          );
        },
      },
      {
        name: "PreflightVerifiesAccount",
        says: "service.ts preflight() calls verifyAccount() before inspecting changes, and verifyAccount() throws 'accountChanged' on identity mismatch",
        read: (s) => {
          const verify = s.code(s.block(SERVICE, "async function verifyAccount("));
          const pre = s.code(s.block(SERVICE, PREFLIGHT_SIG));
          const verifyAt = pre.search(/\bawait\s+verifyAccount\(\)/);
          const loopAt = pre.search(/\bfor\s*\(\s*const\s+change\s+of\s+payload\.pending\b/);
          return (
            /accountIdentity\(input\.client\)\)\s*!==\s*account/.test(verify) &&
            /WorkoutChangeError\(\s*"accountChanged"/.test(verify) &&
            verifyAt !== -1 &&
            loopAt !== -1 &&
            verifyAt < loopAt
          );
        },
      },
      {
        name: "ResolvePreflightsBeforeExecute",
        says: "service.ts resolve() awaits preflight() and saves kind: 'blocked' on error before calling execute()",
        read: (s) => {
          const resolveBody = s.code(s.statement(SERVICE, "resolve: (request) =>"));
          const preflightAt = resolveBody.search(/\bawait\s+preflight\(/);
          const blockedAt = resolveBody.search(/kind:\s*"blocked"/);
          const executeAt = resolveBody.search(/\bexecute\(/);
          return (
            preflightAt !== -1 &&
            blockedAt !== -1 &&
            executeAt !== -1 &&
            preflightAt < blockedAt &&
            blockedAt < executeAt
          );
        },
      },
    ],
    rules: [
      {
        name: "UncertainStateAlwaysRecoverable",
        says: "Once a calendar write ends in uncertain, the chat is never permanently trapped: a delete confirmed NotFound resolves, and dropped writes have a cancel/dismiss escape path.",
        harm: "A dropped HTTP write or uncertain delete (even after intervals.icu confirms NotFound) would permanently trap the chat in uncertain, refusing all future workout preparations with no cancel button.",
        breaksWhen: [
          {
            when: (f) => !f.RecoverDeleteAbsentResolves,
            fixedWith: { RecoverDeleteAbsentResolves: true },
            because:
              "service.ts recoverRecords() again keeps kind: 'uncertain' when a delete target returns NotFound instead of recording it as observed",
          },
          {
            when: (f) => !f.UncertainHasEscapeAction,
            fixedWith: { UncertainHasEscapeAction: true },
            because:
              "service.ts no longer offers a cancel path for an unresolved uncertain write (prepare refuses, review returns no handle, or resolve accepts only awaiting-approval)",
          },
        ],
        breakWith: [
          { RecoverDeleteAbsentResolves: false, UncertainHasEscapeAction: true },
          { RecoverDeleteAbsentResolves: true, UncertainHasEscapeAction: false },
        ],
        witness: "WitnessUncertainChecked",
      },
      {
        name: "FailedRevisionPreservesPriorProposal",
        says: "If a revise or replace turn fails or crashes after staging, the athlete's previous active proposal remains intact, and an abandoned set never leaks finished entries into a later unrelated complete set.",
        harm: "An LLM timeout, abort, duplicate call, or crash during a revision would wipe out the athlete's prior approved/pending proposal to abandoned, and the next unrelated complete set would inherit stale finished receipts.",
        breaksWhen: [
          {
            when: (f) => !f.StagedPreservesPriorState,
            fixedWith: { StagedPreservesPriorState: true },
            because:
              "service.ts prepare() no longer saves the prior active proposal with the staged record, or settleTurn('abandon') and recoverRecords() no longer roll back to it, so a failed revision destroys it as abandoned",
          },
          {
            when: (f) => !f.CompleteStartsFreshFromAbandoned,
            fixedWith: { CompleteStartsFreshFromAbandoned: true },
            because:
              "service.ts prepare() again retains an abandoned record (retain no longer requires an active proposal), leaking old finished receipts and setId into a brand-new complete change-set",
          },
        ],
        breakWith: [
          { StagedPreservesPriorState: false, CompleteStartsFreshFromAbandoned: true },
          { StagedPreservesPriorState: true, CompleteStartsFreshFromAbandoned: false },
        ],
        witness: "WitnessRevisionStagedOverActive",
      },
      {
        name: "CrashAfterLastWriteRecoversCompleted",
        says: "Crashing between preflighting(pending = []) and completed after the final write recovers as completed, never as an empty 0-item retry-ready proposal.",
        harm: "A crash in the window between the final confirmed write checkpoint and saving completed would leave the athlete with a bogus 0-item 'Retry remaining' proposal.",
        breaksWhen: [
          {
            when: (f) => !f.RecoverPreflightingEmptyCompletes,
            fixedWith: { RecoverPreflightingEmptyCompletes: true },
            because:
              "service.ts recoverRecords() again turns every preflighting record into retry-ready without checking pending.length === 0, although execute() saves preflighting with pending: [] after the last write",
          },
        ],
        breakWith: [{ RecoverPreflightingEmptyCompletes: false }],
        witness: "WitnessPreflightingAfterLastWrite",
      },
      {
        name: "RetryPreflightDriftPreservesRetryMode",
        says: "When preflight() detects calendar drift during a retry, the refreshed review stays in retry-ready mode instead of downgrading to review-ready.",
        harm: "Downgrading a partial retry to review-ready would switch buttons back to initial Approval and double-fire onDecision('approved') (or record 'rejected' on cancel after workouts were already written).",
        breaksWhen: [
          {
            when: (f) => !f.PreflightDriftPreservesRetryMode,
            fixedWith: { PreflightDriftPreservesRetryMode: true },
            because:
              "service.ts resolve() again saves kind: 'review-ready' inside if (checked.changed) instead of preserving retry-ready when state.mode === 'retry'",
          },
        ],
        breakWith: [{ PreflightDriftPreservesRetryMode: false }],
        witness: "WitnessRetryPreflighting",
      },
      {
        name: "CloseWaitsForAllQueuedOps",
        says: "service.close() awaits the active queue before setting closed = true and releasing the store lock, and serial() rejects operations queued after close() once FIFO settlement runs.",
        harm: "Shutting down without awaiting queue or checking closed in serial() releases the interprocess writer lock while an operation still writes to disk.",
        breaksWhen: [
          {
            when: (f) => !f.CloseAwaitsQueue,
            fixedWith: { CloseAwaitsQueue: true },
            because:
              "service.ts close() no longer awaits queue before setting closed = true and closing the store",
          },
          {
            when: (f) => !f.SerialChecksClosed,
            fixedWith: { SerialChecksClosed: true },
            because: "service.ts serial() no longer rejects queued operations when closed === true",
          },
        ],
        breakWith: [{ CloseAwaitsQueue: false }, { SerialChecksClosed: false }],
        witness: "WitnessCloseDuringInFlight",
      },
      {
        name: "TokenBoundSingleUseApproval",
        says: "resolve() only executes or cancels when the record is awaiting-approval with a matching token digest, and claims preflighting first so the same token cannot execute twice.",
        harm: "Replaying an old button tap or double-clicking Approve would execute workouts twice or act on a superseded proposal.",
        breaksWhen: [
          {
            when: (f) => !f.ResolveChecksAwaitingAndDigest,
            fixedWith: { ResolveChecksAwaitingAndDigest: true },
            because:
              "service.ts resolve() no longer checks awaiting-approval and tokenDigest === digest(token) before acting",
          },
          {
            when: (f) => !f.ResolveClaimsPreflightingFirst,
            fixedWith: { ResolveClaimsPreflightingFirst: true },
            because:
              "service.ts resolve() no longer saves preflighting before awaiting preflight() and execute()",
          },
        ],
        breakWith: [
          { ResolveChecksAwaitingAndDigest: false },
          { ResolveClaimsPreflightingFirst: false },
        ],
        witness: "WitnessApprovedAndCompleted",
      },
      {
        name: "AccountChangeBlocksExecution",
        says: "If the intervals.icu account identity changes before preflight(), execution transitions to blocked and writes zero workouts.",
        harm: "Switching intervals.icu accounts while an approval is pending would write workouts from one athlete's plan onto a different athlete's calendar.",
        breaksWhen: [
          {
            when: (f) => !f.PreflightVerifiesAccount,
            fixedWith: { PreflightVerifiesAccount: true },
            because:
              "service.ts preflight() no longer verifies accountIdentity against the store's bound account before reading/writing",
          },
          {
            when: (f) => !f.ResolvePreflightsBeforeExecute,
            fixedWith: { ResolvePreflightsBeforeExecute: true },
            because:
              "service.ts resolve() no longer runs preflight() and saves blocked on error before calling execute()",
          },
        ],
        breakWith: [{ PreflightVerifiesAccount: false }, { ResolvePreflightsBeforeExecute: false }],
        witness: "WitnessBlockedByAccountChange",
      },
    ],
    steps: {
      OpenPersistedAbandonedPartial:
        "openStore() loads an existing abandoned partial record with 1 finished receipt from disk",
      PrepareComplete: "prepare({ kind: 'complete' }) stages a new 2-workout proposal",
      PrepareReviseOrReplace:
        "prepare({ kind: 'revise' | 'replace' }) overwrites the active proposal slot with staged",
      PrepareDuplicateInTurn:
        "Second prepare() in the same turn marks the staged record incomplete",
      SettleTurnCommit: "settleTurn({ outcome: 'commit' }) moves staged to review-ready",
      SettleTurnAbandon: "settleTurn({ outcome: 'abandon' }) settles a failed/incomplete turn",
      CrashRecoverStaged: "Process crashes mid-turn and recoverRecords() settles staged/incomplete",
      AcknowledgeDelivery:
        "acknowledgeDelivery() verifies account and arms awaiting-approval with a fresh token",
      AccountChangesExternally: "Connected intervals.icu account identity changes externally",
      ResolveCancel: "resolve({ kind: 'cancel' }) cancels the awaiting-approval proposal",
      ResolveApproveOrRetry:
        "resolve({ kind: 'approve' | 'retry-remaining' }) claims preflighting and starts preflight",
      ResolveWithInvalidToken: "A stale/mismatched token or non-awaiting call invokes resolve()",
      ReplayTokenDuringPreflight:
        "The same approval token is replayed while resolve() is in flight",
      PreflightAccountBlocked:
        "preflight() catches accountChanged and saves blocked with zero writes",
      PreflightDrift: "preflight() detects calendar drift (checked.changed === true)",
      PreflightStartsNextWrite:
        "preflight() passes (or execute() advances) and saves executing for the next change",
      ExecuteWriteConfirmed:
        "write() succeeds and execute() saves preflighting checkpoint with remaining pending items",
      ExecuteAllWritesCompleted: "All writes finished (pending = 0); execute() saves completed",
      ExecuteWriteRejected: "write() returns rejected; execute() saves retry-ready",
      ExecuteWriteUncertain: "write() returns uncertain; execute() saves uncertain",
      CrashRecoverPreflighting:
        "Process crashes in preflighting and recoverRecords() runs on restart",
      RecoverUncertain: "recoverRecords() probes intervals.icu to reconcile the uncertain write",
      TryEscapeUncertain:
        "Athlete/operator attempts to dismiss or cancel the unresolved uncertain record",
      BeginClose: "service.close() starts while resolve/execute is in flight in serial()",
      QueueOpWhileClosing: "Another service call queues onto serial() while close() awaits queue",
      RunQueuedOp: "Queued serial() callback executes after the preceding resolve() settles",
      CompleteQueuedOp: "Queued serial() operation completes",
      FinishClose: "service.close() resumes after await queue and calls store.close()",
      Done: "Terminal stuttering step",
    },
  },
  {
    name: "channel-approval",
    dir: "channel-approval",
    module: "ChannelApprovalHandshake",
    flags: [
      {
        name: "BlockedReviewDeliveredOnce",
        says: "service.ts review() and acknowledgeDelivery() deliver a blocked notice at most once unless redisplay is requested",
        read: (s) => {
          const reviewBody = s.code(s.statement(SERVICE, "review: (request) =>"));
          const ackBody = s.code(s.statement(SERVICE, "acknowledgeDelivery: (request) =>"));
          const alwaysEmitsBlocked =
            /if\s*\(\s*state\.kind\s*===\s*"uncertain"\s*\|\|\s*state\.kind\s*===\s*"blocked"\s*\)\s*return\s*\{\s*handle:\s*null/.test(
              reviewBody,
            );
          if (alwaysEmitsBlocked) return false;
          return (
            /state\.kind\s*===\s*"blocked"[\s\S]{0,160}(?:request\.redisplay|state\.delivery)/.test(
              reviewBody,
            ) &&
            (/state\.kind\s*===\s*"blocked"/.test(ackBody) || /request\.redisplay/.test(reviewBody))
          );
        },
      },
      {
        name: "BlockedHasCancelPath",
        says: "service.ts allows dismissing or canceling a blocked proposal without invoking the LLM",
        read: (s) => {
          const iface = s.code(s.block(SERVICE, "export interface WorkoutChangeSets {"));
          const resolveBody = s.code(s.statement(SERVICE, "resolve: (request) =>"));
          const ackBody = s.code(s.statement(SERVICE, "acknowledgeDelivery: (request) =>"));
          return (
            /\b(?:dismiss|clear|cancel)\w*\s*\(/.test(iface) ||
            /state\.kind\s*===\s*"blocked"/.test(resolveBody) ||
            /state\.kind\s*===\s*"blocked"/.test(ackBody)
          );
        },
      },
      {
        name: "ResetClearsWorkoutApprovals",
        says: "telegram.ts /start or coach-agent.ts resetSession() clears or cancels pending WorkoutChangeSets for the chat",
        read: (s) => {
          const startCmd = s.code(s.call(TELEGRAM, 'bot.command("start",'));
          const reset = s.code(s.block(COACH_AGENT, RESET_SESSION_SIG));
          return /\bworkoutApprovals\b/.test(startCmd) || /\bworkoutPreparation\b/.test(reset);
        },
      },
      {
        name: "ResetClearsConfirmationGate",
        says: "telegram.ts /start or coach-agent.ts resetSession() clears pending ConfirmationGate proposals for the chat",
        read: (s) => {
          const startCmd = s.code(s.call(TELEGRAM, 'bot.command("start",'));
          const reset = s.code(s.block(COACH_AGENT, RESET_SESSION_SIG));
          return /\bconfirmations\b/.test(startCmd) || /\btoolConfirmations\b/.test(reset);
        },
      },
      {
        name: "TerminalRejectsBareYesNo",
        says: "workout-approval.ts createTerminalWorkoutApproval.handle() refuses bare 'y'/'yes'/'n'/'no' so conversational replies are not hijacked",
        read: (s) => {
          const handle = s.code(
            s.block(WORKOUT_APPROVAL, "async handle(line: string): Promise<boolean> {"),
          );
          return !/command\s*===\s*"(?:y|yes|n|no)"/.test(handle);
        },
      },
      {
        name: "TerminalPresentClearsStaleControl",
        says: "workout-approval.ts createTerminalWorkoutApproval.present() clears stale control = null when a review no longer arms a control",
        read: (s) => {
          const present = s.code(
            s.block(
              WORKOUT_APPROVAL,
              "const present = async (redisplay = false): Promise<void> => {",
            ),
          );
          return /\bcontrol\s*=\s*null\b/.test(present);
        },
      },
    ],
    rules: [
      {
        name: "BlockedStateDoesNotTrapOrSpamChat",
        says: "A blocked proposal offers a dismissal/cancel path and never re-emits its blocked notice on subsequent unrelated chat replies.",
        harm: "Every unrelated Telegram or CLI reply would re-send the blocked workout error forever if review() returned handle: null with no delivery acknowledgment and no cancel button.",
        breaksWhen: [
          {
            when: (f) => !f.BlockedReviewDeliveredOnce,
            fixedWith: { BlockedReviewDeliveredOnce: true },
            because:
              "service.ts review() again returns the blocked notice with handle: null even when redisplay is false, so runTurn() and CLI present() repeat it after every reply",
          },
          {
            when: (f) => !f.BlockedHasCancelPath,
            fixedWith: { BlockedHasCancelPath: true },
            because:
              "service.ts no longer offers a cancel path for a blocked proposal (acknowledgeDelivery() arms no dismiss token or resolve() accepts only awaiting-approval)",
          },
        ],
        breakWith: [
          { BlockedReviewDeliveredOnce: false, BlockedHasCancelPath: true },
          { BlockedReviewDeliveredOnce: true, BlockedHasCancelPath: false },
        ],
        witness: "WitnessBlockedDelivered",
      },
      {
        name: "SessionResetClearsPendingApprovals",
        says: "Starting a new conversation (/start / resetSession) clears or cancels stale pending WorkoutChangeSets and ConfirmationGate proposals from the old conversation.",
        harm: "Old workout proposals and gated tool confirmations would survive /start: tapping an old inline button would execute the old conversation's mutation, and later replies would re-prompt stale confirmations.",
        breaksWhen: [
          {
            when: (f) => !f.ResetClearsWorkoutApprovals,
            fixedWith: { ResetClearsWorkoutApprovals: true },
            because:
              "telegram.ts /start no longer discards pending WorkoutChangeSets proposals after resetSession() succeeds",
          },
          {
            when: (f) => !f.ResetClearsConfirmationGate,
            fixedWith: { ResetClearsConfirmationGate: true },
            because:
              "telegram.ts /start no longer clears pending ConfirmationGate proposals after resetSession() succeeds",
          },
        ],
        breakWith: [
          { ResetClearsWorkoutApprovals: false, ResetClearsConfirmationGate: true },
          { ResetClearsWorkoutApprovals: true, ResetClearsConfirmationGate: false },
        ],
        witness: "WitnessResetAfterProposal",
      },
      {
        name: "TerminalApprovalNeverHijacksReply",
        says: "Terminal approval clears stale control when a set is abandoned or changed and never treats bare conversational 'yes'/'no' replies as immediate calendar execution.",
        harm: "Replying 'yes' or 'no' to a coach question in CLI would immediately execute or cancel an armed calendar proposal, and after an abandoned revision stale control would swallow later CLI input.",
        breaksWhen: [
          {
            when: (f) => !f.TerminalRejectsBareYesNo,
            fixedWith: { TerminalRejectsBareYesNo: true },
            because:
              "workout-approval.ts createTerminalWorkoutApproval.handle() again matches bare 'y'/'yes'/'n'/'no' before engine.chat() sees the line",
          },
          {
            when: (f) => !f.TerminalPresentClearsStaleControl,
            fixedWith: { TerminalPresentClearsStaleControl: true },
            because:
              "workout-approval.ts createTerminalWorkoutApproval.present() no longer resets control = null when deliverWorkoutReview delivers a review without arming a new control (e.g. abandoned set)",
          },
        ],
        breakWith: [
          { TerminalRejectsBareYesNo: false, TerminalPresentClearsStaleControl: true },
          { TerminalRejectsBareYesNo: true, TerminalPresentClearsStaleControl: false },
        ],
        witness: "WitnessTerminalYesNoTested",
      },
    ],
    steps: {
      CoachProposesWorkouts: "Coach commits a workout proposal (review-ready)",
      DeliverPendingReview:
        "deliverWorkoutReview() delivers review and arms Telegram buttons or Terminal control",
      ApproveHitsPreflightBlock:
        "Athlete approves, preflight() blocks the proposal, and blocked outcome text is sent",
      UnrelatedChatTurn:
        "Unrelated chat turn completes and runs presentWorkoutReview() / confirmations.peek()",
      AthleteDismissesBlocked: "Athlete tries to dismiss or cancel the blocked workout proposal",
      CoachProposesGatedTool: "Coach queues a ConfirmationGate proposal (e.g. plan_save)",
      StartNewConversation: "Athlete runs /start -> engine.resetSession()",
      ClickOldWorkoutButtonAfterReset:
        "Athlete taps an old conversation's wc:approve button after /start",
      ClickOldConfirmButtonAfterReset:
        "Athlete taps an old conversation's cg:y button after /start",
      RevisionFailsInTerminal:
        "A revision turn fails in CLI mode while Terminal control is armed, leaving the set abandoned",
      DeliverAbandonedInTerminal:
        "terminalWorkoutApproval.present() prints the abandoned notice without arming a control",
      TerminalConversationalYesNo:
        "Athlete types bare 'yes' or 'no' in CLI chat while Terminal approval is armed",
      TerminalInputHitsStaleControl:
        "Athlete types in CLI after abandon and stale control swallows the input",
      ResolveNormally: "Athlete explicitly approves or cancels in the current conversation",
      ResolveGatedNormally: "Athlete confirms or cancels the current ConfirmationGate prompt",
      Done: "Terminal stuttering step",
    },
  },
];

export const COVERED: readonly Covered[] = [
  {
    file: SERVICE,
    kind: "block",
    needle: "export interface WorkoutChangeSets {",
    models: "change-set, channel-approval",
  },
  {
    file: SERVICE,
    kind: "block",
    needle: "function serial<T>(",
    models: "change-set (CloseWaitsForAllQueuedOps)",
  },
  {
    file: SERVICE,
    kind: "block",
    needle: "async function verifyAccount(",
    models: "change-set (AccountChangeBlocksExecution)",
  },
  {
    file: SERVICE,
    kind: "block",
    needle: PREFLIGHT_SIG,
    models: "change-set (AccountChangeBlocksExecution, RetryPreflightDriftPreservesRetryMode)",
  },
  {
    file: EXECUTE,
    kind: "block",
    needle: "async function execute(",
    models: "change-set (UncertainStateAlwaysRecoverable, CrashAfterLastWriteRecoversCompleted)",
  },
  {
    file: EXECUTE,
    kind: "block",
    needle: "async function recoverRecords(",
    models:
      "change-set (UncertainStateAlwaysRecoverable, FailedRevisionPreservesPriorProposal, CrashAfterLastWriteRecoversCompleted)",
  },
  {
    file: SERVICE,
    kind: "statement",
    needle: "readPending: (request) =>",
    models: "change-set (UncertainStateAlwaysRecoverable, FailedRevisionPreservesPriorProposal)",
  },
  {
    file: SERVICE,
    kind: "statement",
    needle: "prepare: (request) =>",
    models: "change-set (UncertainStateAlwaysRecoverable, FailedRevisionPreservesPriorProposal)",
  },
  {
    file: EXECUTE,
    kind: "block",
    needle: "function rollback(",
    models: "change-set (FailedRevisionPreservesPriorProposal)",
  },
  {
    file: SERVICE,
    kind: "statement",
    needle: "settleTurn: (request) =>",
    models: "change-set (FailedRevisionPreservesPriorProposal)",
  },
  {
    file: SERVICE,
    kind: "statement",
    needle: "review: (request) =>",
    models:
      "change-set (UncertainStateAlwaysRecoverable), channel-approval (BlockedStateDoesNotTrapOrSpamChat)",
  },
  {
    file: SERVICE,
    kind: "statement",
    needle: "acknowledgeDelivery: (request) =>",
    models:
      "change-set (TokenBoundSingleUseApproval), channel-approval (BlockedStateDoesNotTrapOrSpamChat)",
  },
  {
    file: SERVICE,
    kind: "statement",
    needle: "resolve: (request) =>",
    models:
      "change-set (TokenBoundSingleUseApproval, AccountChangeBlocksExecution, RetryPreflightDriftPreservesRetryMode, UncertainStateAlwaysRecoverable), channel-approval (BlockedStateDoesNotTrapOrSpamChat)",
  },
  {
    file: SERVICE,
    kind: "statement",
    needle: "discard: (request) =>",
    models: "channel-approval (SessionResetClearsPendingApprovals)",
  },
  {
    file: SERVICE,
    kind: "block",
    needle: "async close() {",
    models: "change-set (CloseWaitsForAllQueuedOps)",
  },
  {
    file: WORKOUT_APPROVAL,
    kind: "block",
    needle: "export async function deliverWorkoutReview(",
    models:
      "channel-approval (BlockedStateDoesNotTrapOrSpamChat, TerminalApprovalNeverHijacksReply)",
  },
  {
    file: WORKOUT_APPROVAL,
    kind: "block",
    needle: "export function createTerminalWorkoutApproval(",
    models: "channel-approval (TerminalApprovalNeverHijacksReply)",
  },
  {
    file: TELEGRAM,
    kind: "block",
    needle: "function runTurn(",
    models:
      "channel-approval (BlockedStateDoesNotTrapOrSpamChat, SessionResetClearsPendingApprovals)",
  },
  {
    file: TELEGRAM,
    kind: "block",
    needle: "async function presentWorkoutReview(",
    models: "channel-approval (BlockedStateDoesNotTrapOrSpamChat)",
  },
  {
    file: TELEGRAM,
    kind: "call",
    needle: 'bot.command("start",',
    models: "channel-approval (SessionResetClearsPendingApprovals)",
  },
  {
    file: TELEGRAM,
    kind: "call",
    needle: WC_CALLBACK_ANCHOR,
    models:
      "channel-approval (BlockedStateDoesNotTrapOrSpamChat, SessionResetClearsPendingApprovals)",
  },
  {
    file: TELEGRAM,
    kind: "call",
    needle: CG_CALLBACK_ANCHOR,
    models: "channel-approval (SessionResetClearsPendingApprovals)",
  },
  {
    file: RUN_BINARY,
    kind: "block",
    needle: "export async function _promptProposalConfirm(",
    models: "channel-approval (SessionResetClearsPendingApprovals)",
  },
  {
    file: RUN_BINARY,
    kind: "statement",
    needle: "const terminalWorkoutApproval =",
    models: "channel-approval (TerminalApprovalNeverHijacksReply)",
  },
  {
    file: RUN_BINARY,
    kind: "call",
    needle: RL_LINE_ANCHOR,
    models:
      "channel-approval (BlockedStateDoesNotTrapOrSpamChat, TerminalApprovalNeverHijacksReply)",
  },
  {
    file: CONFIRMATION_GATE,
    kind: "block",
    needle: "export class ConfirmationGate {",
    models: "channel-approval (SessionResetClearsPendingApprovals)",
  },
  {
    file: COACH_AGENT,
    kind: "block",
    needle: RESET_SESSION_SIG,
    models: "channel-approval (SessionResetClearsPendingApprovals)",
  },
];
