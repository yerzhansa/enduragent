---- MODULE WorkoutChangeSetLifecycle ----
EXTENDS Naturals

\* Persistent aggregate workout change-set lifecycle, crash recovery,
\* preflight/execution, single-use approval token, account binding, and
\* serialized close drain.
\*
\* Code anchors (sync commit d1cb24ad0):
\*   - packages/core/src/workout-change-sets/service.ts:
\*       openWorkoutChangeSets, serial, verifyAccount, preflight, execute,
\*       recoverRecords, rollback, readPending, prepare, settleTurn, review,
\*       acknowledgeDelivery, resolve, close

CONSTANTS
  RecoverDeleteAbsentResolves,       \* service.ts recoverRecords: delete NotFound resolves instead of staying uncertain
  UncertainHasEscapeAction,          \* service.ts: uncertain state has a cancel/dismiss/escape path
  StagedPreservesPriorState,         \* service.ts prepare/settleTurn/recoverRecords: failed revise/replace restores prior proposal
  CompleteStartsFreshFromAbandoned,  \* service.ts prepare: fresh complete set after abandoned does not inherit finished receipts
  RecoverPreflightingEmptyCompletes, \* service.ts recoverRecords/execute: crash after last write recovers as completed
  PreflightDriftPreservesRetryMode,  \* service.ts resolve: checked.changed during retry saves retry-ready, not review-ready
  CloseAwaitsQueue,                  \* service.ts close: awaits queue before setting closed = true and closing store (JS Promise FIFO runs before post-close queue.then)
  SerialChecksClosed,                \* service.ts serial: checks if (closed) throw before invoking action()
  ResolveChecksAwaitingAndDigest,    \* service.ts resolve: requires awaiting-approval and matching token digest
  ResolveClaimsPreflightingFirst,    \* service.ts resolve: claims preflighting before preflight/execute I/O
  PreflightVerifiesAccount,          \* service.ts preflight/verifyAccount: checks accountIdentity before reading/writing
  ResolvePreflightsBeforeExecute     \* service.ts resolve: awaits preflight() and saves blocked on error before execute()

VARIABLES
  recState,         \* "none" | "staged" | "incomplete" | "review-ready" | "retry-ready"
                    \* | "awaiting-approval" | "preflighting" | "executing" | "uncertain"
                    \* | "blocked" | "abandoned" | "completed" | "canceled"
  pending,          \* 0..2 remaining workout changes
  finished,         \* 0..3 confirmed/observed workout writes recorded on the change-set
  mode,             \* "none" | "approval" | "retry"
  setEpoch,         \* 0..2 bounded number of complete change-sets prepared
  revised,          \* BOOLEAN: bounds revise/replace to at most once per run
  priorKind,        \* "none" | "review-ready" | "retry-ready" | "awaiting-approval" | "blocked"
  tokenIssued,      \* 0..2 count of armed approval tokens issued
  claimUnprotected, \* TRUE while preflighting/executing without having claimed awaiting-approval first
  accountMatch,     \* TRUE while live intervals.icu account matches the store's bound account
  uncertainKind,    \* "none" | "add-dropped" | "add-landed" | "delete-absent"
  recoveryChecked,  \* TRUE after recoverRecords inspected an uncertain record and left it uncertain
  closeState,       \* "open" | "closing" | "closed"
  closedFlag,       \* service.ts `let closed`
  queuedOp,         \* "none" | "waiting" | "running" for an op queued during close()
  sawCloseQueue,    \* TRUE once an op was queued while close() was awaiting queue
  fault             \* "none" or the specific violation triggered on the immediately preceding step

vars == <<
  recState, pending, finished, mode, setEpoch, revised, priorKind,
  tokenIssued, claimUnprotected, accountMatch, uncertainKind, recoveryChecked,
  closeState, closedFlag, queuedOp, sawCloseQueue, fault
>>

RecStates == {
  "none", "staged", "incomplete", "review-ready", "retry-ready",
  "awaiting-approval", "preflighting", "executing", "uncertain",
  "blocked", "abandoned", "completed", "canceled"
}

PriorKinds == {"none", "review-ready", "retry-ready", "awaiting-approval", "blocked"}
Modes == {"none", "approval", "retry"}
UncertainKinds == {"none", "add-dropped", "add-landed", "delete-absent"}
CloseStates == {"open", "closing", "closed"}
QueuedOps == {"none", "waiting", "running"}
Faults == {
  "none", "prior-lost", "leaked-finished", "uncertain-trapped",
  "retry-downgraded", "invalid-token", "token-double-exec", "wrong-account-write"
}

TypeOK ==
  /\ recState \in RecStates
  /\ pending \in 0..2
  /\ finished \in 0..3
  /\ mode \in Modes
  /\ setEpoch \in 0..2
  /\ revised \in BOOLEAN
  /\ priorKind \in PriorKinds
  /\ tokenIssued \in 0..2
  /\ claimUnprotected \in BOOLEAN
  /\ accountMatch \in BOOLEAN
  /\ uncertainKind \in UncertainKinds
  /\ recoveryChecked \in BOOLEAN
  /\ closeState \in CloseStates
  /\ closedFlag \in BOOLEAN
  /\ queuedOp \in QueuedOps
  /\ sawCloseQueue \in BOOLEAN
  /\ fault \in Faults

Init ==
  /\ recState = "none"
  /\ pending = 0
  /\ finished = 0
  /\ mode = "none"
  /\ setEpoch = 0
  /\ revised = FALSE
  /\ priorKind = "none"
  /\ tokenIssued = 0
  /\ claimUnprotected = FALSE
  /\ accountMatch = TRUE
  /\ uncertainKind = "none"
  /\ recoveryChecked = FALSE
  /\ closeState = "open"
  /\ closedFlag = FALSE
  /\ queuedOp = "none"
  /\ sawCloseQueue = FALSE
  /\ fault = "none"

\* openStore() loads an existing schema-valid abandoned record with 1 finished receipt from disk
\* (store.ts:33, record.ts:159).
OpenPersistedAbandonedPartial ==
  /\ closeState = "open"
  /\ recState = "none"
  /\ setEpoch = 0
  /\ recState' = "abandoned"
  /\ pending' = 0
  /\ finished' = 1
  /\ setEpoch' = 1
  /\ fault' = "none"
  /\ UNCHANGED <<
       mode, revised, priorKind, tokenIssued, claimUnprotected, accountMatch,
       uncertainKind, recoveryChecked, closeState, closedFlag, queuedOp, sawCloseQueue
     >>

\* prepare({ kind: "complete" }) stages a new 2-workout proposal (service.ts:375-468).
PrepareComplete ==
  /\ closeState = "open"
  /\ setEpoch < 2
  /\ recState \in {"none", "abandoned", "completed", "canceled"}
  /\ accountMatch
  /\ LET
       retainsAbandoned == (recState = "abandoned") /\ ~CompleteStartsFreshFromAbandoned
       nextFinished == IF retainsAbandoned THEN finished ELSE 0
       leaked == retainsAbandoned /\ finished > 0
     IN
       /\ recState' = "staged"
       /\ pending' = 2
       /\ finished' = nextFinished
       /\ mode' = "none"
       /\ setEpoch' = setEpoch + 1
       /\ priorKind' = "none"
       /\ claimUnprotected' = FALSE
       /\ fault' = IF leaked THEN "leaked-finished" ELSE "none"
  /\ UNCHANGED <<
       revised, tokenIssued, accountMatch, uncertainKind, recoveryChecked,
       closeState, closedFlag, queuedOp, sawCloseQueue
     >>

\* prepare({ kind: "revise" | "replace" }) stages a revision over an active proposal (service.ts:416-468).
PrepareReviseOrReplace ==
  /\ closeState = "open"
  /\ ~revised
  /\ recState \in {"review-ready", "retry-ready", "awaiting-approval", "blocked"}
  /\ accountMatch
  /\ recState' = "staged"
  /\ priorKind' = recState
  /\ revised' = TRUE
  /\ mode' = "none"
  /\ claimUnprotected' = FALSE
  /\ fault' = "none"
  /\ UNCHANGED <<
       pending, finished, setEpoch, tokenIssued, accountMatch, uncertainKind,
       recoveryChecked, closeState, closedFlag, queuedOp, sawCloseQueue
     >>

\* Second prepare() in the same turn marks the staged record incomplete (service.ts:385-399).
PrepareDuplicateInTurn ==
  /\ closeState = "open"
  /\ recState = "staged"
  /\ recState' = "incomplete"
  /\ fault' = "none"
  /\ UNCHANGED <<
       pending, finished, mode, setEpoch, revised, priorKind, tokenIssued,
       claimUnprotected, accountMatch, uncertainKind, recoveryChecked,
       closeState, closedFlag, queuedOp, sawCloseQueue
     >>

\* settleTurn({ outcome: "commit" }) commits a staged proposal to review-ready (service.ts:479-503).
SettleTurnCommit ==
  /\ closeState = "open"
  /\ recState = "staged"
  /\ recState' = "review-ready"
  /\ priorKind' = "none"
  /\ fault' = "none"
  /\ UNCHANGED <<
       pending, finished, mode, setEpoch, revised, tokenIssued,
       claimUnprotected, accountMatch, uncertainKind, recoveryChecked,
       closeState, closedFlag, queuedOp, sawCloseQueue
     >>

\* settleTurn({ outcome: "abandon" }) or settling an incomplete turn (service.ts:479-503).
SettleTurnAbandon ==
  /\ closeState = "open"
  /\ recState \in {"staged", "incomplete"}
  /\ IF StagedPreservesPriorState /\ priorKind /= "none"
     THEN
       /\ recState' = priorKind
       /\ mode' = IF priorKind = "awaiting-approval"
                  THEN (IF finished > 0 THEN "retry" ELSE "approval")
                  ELSE "none"
       /\ pending' = pending
       /\ priorKind' = "none"
       /\ fault' = "none"
     ELSE
       /\ recState' = "abandoned"
       /\ pending' = 0
       /\ mode' = "none"
       /\ priorKind' = "none"
       /\ fault' = IF priorKind /= "none" THEN "prior-lost" ELSE "none"
  /\ UNCHANGED <<
       finished, setEpoch, revised, tokenIssued, claimUnprotected, accountMatch,
       uncertainKind, recoveryChecked, closeState, closedFlag, queuedOp, sawCloseQueue
     >>

\* Process crashes while staged/incomplete and recoverRecords() runs on restart (service.ts:241-245).
CrashRecoverStaged ==
  /\ closeState = "open"
  /\ recState \in {"staged", "incomplete"}
  /\ IF StagedPreservesPriorState /\ priorKind /= "none"
     THEN
       /\ recState' = priorKind
       /\ mode' = IF priorKind = "awaiting-approval"
                  THEN (IF finished > 0 THEN "retry" ELSE "approval")
                  ELSE "none"
       /\ pending' = pending
       /\ priorKind' = "none"
       /\ fault' = "none"
     ELSE
       /\ recState' = "abandoned"
       /\ pending' = 0
       /\ mode' = "none"
       /\ priorKind' = "none"
       /\ fault' = IF priorKind /= "none" THEN "prior-lost" ELSE "none"
  /\ UNCHANGED <<
       finished, setEpoch, revised, tokenIssued, claimUnprotected, accountMatch,
       uncertainKind, recoveryChecked, closeState, closedFlag, queuedOp, sawCloseQueue
     >>

\* acknowledgeDelivery() verifies account, mints a fresh single-use token, and arms awaiting-approval (service.ts:554-588).
AcknowledgeDelivery ==
  /\ closeState = "open"
  /\ recState \in {"review-ready", "retry-ready"}
  /\ accountMatch
  /\ recState' = "awaiting-approval"
  /\ mode' = IF recState = "retry-ready" THEN "retry" ELSE "approval"
  /\ tokenIssued' = IF tokenIssued < 2 THEN tokenIssued + 1 ELSE 2
  /\ fault' = "none"
  /\ UNCHANGED <<
       pending, finished, setEpoch, revised, priorKind, claimUnprotected,
       accountMatch, uncertainKind, recoveryChecked, closeState, closedFlag,
       queuedOp, sawCloseQueue
     >>

\* intervals.icu account identity changes externally while approval is armed (service.ts:107-113).
AccountChangesExternally ==
  /\ closeState = "open"
  /\ accountMatch
  /\ recState = "awaiting-approval"
  /\ accountMatch' = FALSE
  /\ fault' = "none"
  /\ UNCHANGED <<
       recState, pending, finished, mode, setEpoch, revised, priorKind,
       tokenIssued, claimUnprotected, uncertainKind, recoveryChecked,
       closeState, closedFlag, queuedOp, sawCloseQueue
     >>

\* resolve({ kind: "cancel" }) cancels an awaiting-approval proposal (service.ts:612-620).
ResolveCancel ==
  /\ closeState = "open"
  /\ recState = "awaiting-approval"
  /\ recState' = "canceled"
  /\ pending' = 0
  /\ mode' = "none"
  /\ fault' = "none"
  /\ UNCHANGED <<
       finished, setEpoch, revised, priorKind, tokenIssued, claimUnprotected,
       accountMatch, uncertainKind, recoveryChecked, closeState, closedFlag,
       queuedOp, sawCloseQueue
     >>

\* resolve({ kind: "approve" | "retry-remaining" }) claims preflighting and starts preflight (service.ts:621-670).
ResolveApproveOrRetry ==
  /\ closeState = "open"
  /\ recState = "awaiting-approval"
  /\ IF ResolvePreflightsBeforeExecute
     THEN
       /\ recState' = "preflighting"
       /\ pending' = pending
       /\ mode' = mode
       /\ claimUnprotected' = ~ResolveClaimsPreflightingFirst
       /\ fault' = "none"
     ELSE
       /\ pending > 0
       /\ recState' = "executing"
       /\ pending' = pending - 1
       /\ mode' = "none"
       /\ claimUnprotected' = ~ResolveClaimsPreflightingFirst
       /\ fault' = IF ~accountMatch THEN "wrong-account-write" ELSE "none"
  /\ UNCHANGED <<
       finished, setEpoch, revised, priorKind, tokenIssued, accountMatch,
       uncertainKind, recoveryChecked, closeState, closedFlag, queuedOp, sawCloseQueue
     >>

\* Stale/mismatched token or non-awaiting resolve() call (guarded by service.ts:593-610).
ResolveWithInvalidToken ==
  /\ closeState = "open"
  /\ tokenIssued > 0
  /\ ~ResolveChecksAwaitingAndDigest
  /\ (recState /= "awaiting-approval" \/ tokenIssued = 2)
  /\ fault' = "invalid-token"
  /\ UNCHANGED <<
       recState, pending, finished, mode, setEpoch, revised, priorKind,
       tokenIssued, claimUnprotected, accountMatch, uncertainKind, recoveryChecked,
       closeState, closedFlag, queuedOp, sawCloseQueue
     >>

\* Replaying the same token while resolve() has not yet cleared awaiting-approval (service.ts:626-635).
ReplayTokenDuringPreflight ==
  /\ closeState = "open"
  /\ recState \in {"preflighting", "executing"}
  /\ claimUnprotected
  /\ claimUnprotected' = FALSE
  /\ fault' = "token-double-exec"
  /\ UNCHANGED <<
       recState, pending, finished, mode, setEpoch, revised, priorKind,
       tokenIssued, accountMatch, uncertainKind, recoveryChecked,
       closeState, closedFlag, queuedOp, sawCloseQueue
     >>

\* preflight() detects account identity mismatch and blocks execution with zero writes (service.ts:145, 646-658).
PreflightAccountBlocked ==
  /\ closeState /= "closed"
  /\ recState = "preflighting"
  /\ ~accountMatch
  /\ PreflightVerifiesAccount
  /\ recState' = "blocked"
  /\ mode' = "none"
  /\ claimUnprotected' = FALSE
  /\ fault' = "none"
  /\ UNCHANGED <<
       pending, finished, setEpoch, revised, priorKind, tokenIssued,
       accountMatch, uncertainKind, recoveryChecked, closeState, closedFlag,
       queuedOp, sawCloseQueue
     >>

\* preflight() detects calendar drift (checked.changed === true) during resolve() (service.ts:660-669).
PreflightDrift ==
  /\ closeState /= "closed"
  /\ recState = "preflighting"
  /\ pending > 0
  /\ accountMatch
  /\ mode \in {"approval", "retry"}
  /\ recState' = IF mode = "retry" /\ PreflightDriftPreservesRetryMode
                 THEN "retry-ready"
                 ELSE "review-ready"
  /\ mode' = "none"
  /\ claimUnprotected' = FALSE
  /\ fault' = IF mode = "retry" /\ ~PreflightDriftPreservesRetryMode
              THEN "retry-downgraded"
              ELSE "none"
  /\ UNCHANGED <<
       pending, finished, setEpoch, revised, priorKind, tokenIssued,
       accountMatch, uncertainKind, recoveryChecked, closeState, closedFlag,
       queuedOp, sawCloseQueue
     >>

\* preflight() passes (or execute() loop starts next pending write) and persists executing (service.ts:180-190).
PreflightStartsNextWrite ==
  /\ closeState /= "closed"
  /\ recState = "preflighting"
  /\ pending > 0
  /\ (accountMatch \/ ~PreflightVerifiesAccount)
  /\ recState' = "executing"
  /\ pending' = pending - 1
  /\ mode' = "none"
  /\ claimUnprotected' = FALSE
  /\ fault' = IF ~accountMatch THEN "wrong-account-write" ELSE "none"
  /\ UNCHANGED <<
       finished, setEpoch, revised, priorKind, tokenIssued, accountMatch,
       uncertainKind, recoveryChecked, closeState, closedFlag, queuedOp, sawCloseQueue
     >>

\* write() succeeds and execute() persists preflighting checkpoint before loop exit (service.ts:223-229).
ExecuteWriteConfirmed ==
  /\ closeState /= "closed"
  /\ recState = "executing"
  /\ finished < 3
  /\ finished' = finished + 1
  /\ recState' = "preflighting"
  /\ fault' = "none"
  /\ UNCHANGED <<
       pending, mode, setEpoch, revised, priorKind, tokenIssued,
       claimUnprotected, accountMatch, uncertainKind, recoveryChecked,
       closeState, closedFlag, queuedOp, sawCloseQueue
     >>

\* After the last write (pending = 0), execute() persists completed (service.ts:231).
ExecuteAllWritesCompleted ==
  /\ closeState /= "closed"
  /\ recState = "preflighting"
  /\ pending = 0
  /\ recState' = "completed"
  /\ mode' = "none"
  /\ claimUnprotected' = FALSE
  /\ fault' = "none"
  /\ UNCHANGED <<
       pending, finished, setEpoch, revised, priorKind, tokenIssued,
       accountMatch, uncertainKind, recoveryChecked, closeState, closedFlag,
       queuedOp, sawCloseQueue
     >>

\* write() returns rejected (4xx/429); execute() re-queues the failed change into retry-ready (service.ts:208-221).
ExecuteWriteRejected ==
  /\ closeState /= "closed"
  /\ recState = "executing"
  /\ pending < 2
  /\ pending' = pending + 1
  /\ recState' = "retry-ready"
  /\ fault' = "none"
  /\ UNCHANGED <<
       finished, mode, setEpoch, revised, priorKind, tokenIssued,
       claimUnprotected, accountMatch, uncertainKind, recoveryChecked,
       closeState, closedFlag, queuedOp, sawCloseQueue
     >>

\* write() ends in uncertain (timeout/5xx/malformed reply) (service.ts:192-206).
ExecuteWriteUncertain ==
  /\ closeState /= "closed"
  /\ recState = "executing"
  /\ \E kind \in {"add-dropped", "add-landed", "delete-absent"} :
       /\ recState' = "uncertain"
       /\ uncertainKind' = kind
       /\ recoveryChecked' = FALSE
       /\ fault' = "none"
  /\ UNCHANGED <<
       pending, finished, mode, setEpoch, revised, priorKind, tokenIssued,
       claimUnprotected, accountMatch, closeState, closedFlag, queuedOp, sawCloseQueue
     >>

\* Crash while in preflighting (including right after the last write when pending = 0) -> recoverRecords() (service.ts:246-252).
CrashRecoverPreflighting ==
  /\ closeState = "open"
  /\ recState = "preflighting"
  /\ recState' = IF RecoverPreflightingEmptyCompletes /\ pending = 0
                 THEN "completed"
                 ELSE "retry-ready"
  /\ mode' = "none"
  /\ claimUnprotected' = FALSE
  /\ fault' = "none"
  /\ UNCHANGED <<
       pending, finished, setEpoch, revised, priorKind, tokenIssued,
       accountMatch, uncertainKind, recoveryChecked, closeState, closedFlag,
       queuedOp, sawCloseQueue
     >>

\* recoverRecords() probes intervals.icu for an uncertain write (service.ts:253-314).
RecoverUncertain ==
  /\ closeState = "open"
  /\ recState = "uncertain"
  /\ ~recoveryChecked
  /\ accountMatch
  /\ IF uncertainKind = "add-landed" \/ (uncertainKind = "delete-absent" /\ RecoverDeleteAbsentResolves)
     THEN
       /\ finished < 3
       /\ finished' = finished + 1
       /\ recState' = IF pending = 0 THEN "completed" ELSE "retry-ready"
       /\ uncertainKind' = "none"
       /\ recoveryChecked' = FALSE
       /\ fault' = "none"
     ELSE
       /\ recoveryChecked' = TRUE
       /\ fault' = "none"
       /\ UNCHANGED <<recState, finished, uncertainKind>>
  /\ UNCHANGED <<
       pending, mode, setEpoch, revised, priorKind, tokenIssued,
       claimUnprotected, accountMatch, closeState, closedFlag, queuedOp, sawCloseQueue
     >>

\* Athlete/operator attempts to dismiss/cancel an unresolved uncertain state after recovery checked.
TryEscapeUncertain ==
  /\ closeState = "open"
  /\ recState = "uncertain"
  /\ recoveryChecked
  /\ IF UncertainHasEscapeAction
     THEN
       /\ recState' = "canceled"
       /\ pending' = 0
       /\ uncertainKind' = "none"
       /\ recoveryChecked' = FALSE
       /\ fault' = "none"
     ELSE
       /\ fault' = "uncertain-trapped"
       /\ UNCHANGED <<recState, pending, uncertainKind, recoveryChecked>>
  /\ UNCHANGED <<
       finished, mode, setEpoch, revised, priorKind, tokenIssued,
       claimUnprotected, accountMatch, closeState, closedFlag, queuedOp, sawCloseQueue
     >>

\* service.ts close() starts while an operation (resolve/execute) is in flight inside serial() (service.ts:673-677).
\* In JS Promise FIFO order, `await queue` attaches close()'s continuation onto the current tail before any
\* subsequent serial() call attaches `queue.then(...)` to that same promise.
BeginClose ==
  /\ closeState = "open"
  /\ recState \in {"preflighting", "executing"}
  /\ closeState' = "closing"
  /\ fault' = "none"
  /\ UNCHANGED <<
       recState, pending, finished, mode, setEpoch, revised, priorKind,
       tokenIssued, claimUnprotected, accountMatch, uncertainKind,
       recoveryChecked, closedFlag, queuedOp, sawCloseQueue
     >>

\* Another caller queues a serial() op while close() is suspended at `await queue` (service.ts:99-106).
QueueOpWhileClosing ==
  /\ closeState = "closing"
  /\ recState \in {"preflighting", "executing"}
  /\ queuedOp = "none"
  /\ queuedOp' = "waiting"
  /\ sawCloseQueue' = TRUE
  /\ fault' = "none"
  /\ UNCHANGED <<
       recState, pending, finished, mode, setEpoch, revised, priorKind,
       tokenIssued, claimUnprotected, accountMatch, uncertainKind,
       recoveryChecked, closeState, closedFlag
     >>

\* Queued serial() callback runs once the preceding resolve() settles (service.ts:100-103).
\* Because JS Promise reactions on the same promise execute strictly FIFO, when CloseAwaitsQueue is TRUE,
\* FinishClose's continuation runs before this post-close callback; if SerialChecksClosed is TRUE,
\* closedFlag rejects the queued op instead of entering action() on a closed store.
RunQueuedOp ==
  /\ queuedOp = "waiting"
  /\ recState \notin {"preflighting", "executing"}
  /\ (~CloseAwaitsQueue \/ closeState = "closed")
  /\ queuedOp' = IF SerialChecksClosed /\ closedFlag THEN "none" ELSE "running"
  /\ fault' = "none"
  /\ UNCHANGED <<
       recState, pending, finished, mode, setEpoch, revised, priorKind,
       tokenIssued, claimUnprotected, accountMatch, uncertainKind,
       recoveryChecked, closeState, closedFlag, sawCloseQueue
     >>

\* Running queued op finishes its store I/O.
CompleteQueuedOp ==
  /\ queuedOp = "running"
  /\ queuedOp' = "none"
  /\ fault' = "none"
  /\ UNCHANGED <<
       recState, pending, finished, mode, setEpoch, revised, priorKind,
       tokenIssued, claimUnprotected, accountMatch, uncertainKind,
       recoveryChecked, closeState, closedFlag, sawCloseQueue
     >>

\* close() resumes after `await queue` (or immediately if CloseAwaitsQueue is FALSE), latches closed = true,
\* and releases the store lock (service.ts:674-676).
FinishClose ==
  /\ closeState = "closing"
  /\ (~CloseAwaitsQueue \/ recState \notin {"preflighting", "executing"})
  /\ closedFlag' = TRUE
  /\ closeState' = "closed"
  /\ fault' = "none"
  /\ UNCHANGED <<
       recState, pending, finished, mode, setEpoch, revised, priorKind,
       tokenIssued, claimUnprotected, accountMatch, uncertainKind,
       recoveryChecked, queuedOp, sawCloseQueue
     >>

\* Terminal stuttering step once the change-set finished or the service closed.
Done ==
  /\ (closeState = "closed" \/ recState \in {"completed", "canceled"})
  /\ UNCHANGED vars

Next ==
  \/ OpenPersistedAbandonedPartial
  \/ PrepareComplete
  \/ PrepareReviseOrReplace
  \/ PrepareDuplicateInTurn
  \/ SettleTurnCommit
  \/ SettleTurnAbandon
  \/ CrashRecoverStaged
  \/ AcknowledgeDelivery
  \/ AccountChangesExternally
  \/ ResolveCancel
  \/ ResolveApproveOrRetry
  \/ ResolveWithInvalidToken
  \/ ReplayTokenDuringPreflight
  \/ PreflightAccountBlocked
  \/ PreflightDrift
  \/ PreflightStartsNextWrite
  \/ ExecuteWriteConfirmed
  \/ ExecuteAllWritesCompleted
  \/ ExecuteWriteRejected
  \/ ExecuteWriteUncertain
  \/ CrashRecoverPreflighting
  \/ RecoverUncertain
  \/ TryEscapeUncertain
  \/ BeginClose
  \/ QueueOpWhileClosing
  \/ RunQueuedOp
  \/ CompleteQueuedOp
  \/ FinishClose
  \/ Done

Spec == Init /\ [][Next]_vars

\* ---------------------------------------------------------------- Invariants

\* Regression guard (WCS-1, CRITICAL, fixed):
\* Uncertain calendar outcomes never permanently trap the chat: delete NotFound resolves
\* and unresolved uncertain writes offer a cancel/dismiss escape path.
UncertainStateAlwaysRecoverable ==
  /\ ~(recState = "uncertain" /\ uncertainKind = "delete-absent" /\ recoveryChecked)
  /\ fault /= "uncertain-trapped"

\* Regression guard (WCS-2, CRITICAL, fixed):
\* A failed or crashed revise/replace preserves the prior active proposal, and a fresh
\* complete set after abandoned never inherits finished receipts from the abandoned set.
FailedRevisionPreservesPriorProposal ==
  fault \notin {"prior-lost", "leaked-finished"}

\* Regression guard (WCS-5, MEDIUM, fixed):
\* Crashing between preflighting(pending = []) and completed recovers as completed,
\* never as an empty 0-item retry-ready or awaiting-approval proposal.
CrashAfterLastWriteRecoversCompleted ==
  (recState \in {"retry-ready", "review-ready", "awaiting-approval"}) => pending > 0

\* Regression guard (WCS-6, MEDIUM, fixed):
\* Preflight drift during retry preserves retry-ready mode instead of downgrading to
\* review-ready and double-firing onDecision("approved").
RetryPreflightDriftPreservesRetryMode ==
  fault /= "retry-downgraded"

\* Regression Guard (holding via JS Promise FIFO + serial closed guard):
\* service.close() never closes the underlying store while an in-flight or post-close queued operation runs.
CloseWaitsForAllQueuedOps ==
  /\ ~(closeState = "closed" /\ recState \in {"preflighting", "executing"})
  /\ ~(closeState = "closed" /\ queuedOp = "running")

\* Regression Guard 9 (holding):
\* resolve() acts only on an awaiting-approval record with a matching token digest,
\* and claims preflighting first so the same token cannot execute twice.
TokenBoundSingleUseApproval ==
  fault \notin {"invalid-token", "token-double-exec"}

\* Regression Guard 10 (holding):
\* If the intervals.icu account identity changes before preflight(), execution blocks
\* and writes zero workouts.
AccountChangeBlocksExecution ==
  /\ fault /= "wrong-account-write"
  /\ (recState = "executing" => accountMatch)

\* ---------------------------------------------------------------- Witnesses (must fail)

WitnessUncertainChecked ==
  ~(recState = "uncertain" /\ uncertainKind = "add-dropped" /\ recoveryChecked)

WitnessRevisionStagedOverActive ==
  ~(recState = "staged" /\ priorKind /= "none")

WitnessPreflightingAfterLastWrite ==
  ~(recState = "preflighting" /\ pending = 0 /\ finished > 0)

WitnessRetryPreflighting ==
  ~(recState = "preflighting" /\ mode = "retry" /\ pending > 0)

WitnessCloseDuringInFlight ==
  ~(closeState = "closed" /\ sawCloseQueue)

WitnessApprovedAndCompleted ==
  ~(recState = "completed" /\ tokenIssued > 0 /\ finished = 2)

WitnessBlockedByAccountChange ==
  ~(recState = "blocked" /\ ~accountMatch)

====
