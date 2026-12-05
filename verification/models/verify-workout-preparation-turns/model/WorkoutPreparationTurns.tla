---- MODULE WorkoutPreparationTurns ----
EXTENDS Naturals

\* Formal state machine of CoachAgent chat turn retries, WorkoutPreparationTurns
\* staging/settlement, verifyWorkoutReply, and correction prompt transport across
\* LLM providers.
\*
\* Code anchors (sync commit b4bcff057):
\*   - packages/engine/src/agent/coach-agent.ts:
\*       wrapWriteTool (L611-636), chat workoutSession.begin (L876-878),
\*       while (true) retry loop (L1141-1527), llm.generate (L1191-1205),
\*       resolveTurnReply (L1243-1277), workoutSession.complete/close (L1295-1296),
\*       inner catch abort rethrow + workoutSession.failAttempt (L1371-1374),
\*       writesCommitted branch (L1375-1413), retry branches (L1414-1525),
\*       outer catch interrupted handling (L1528-1559), finally close (L1576-1579),
\*       stopChat (L1628-1638)
\*   - packages/engine/src/agent/workout-preparation.ts:
\*       attemptForPhase (L47-59), isPreparationClosed (L61-67), read (L75-85),
\*       begin/complete/fail/failAttempt/close (L87-123), submit (L125-165),
\*       wrap (L167-227), attemptedPreparation (L229-235), inspect (L237-252),
\*       settle (L254-293)
\*   - packages/engine/src/agent/workout-reply.ts:
\*       completesStagedReply (L58-60), verifyWorkoutReply (L73-241),
\*       accepted (L125-142), prepared check (L147-151), declined assessment (L152-185),
\*       untouched assessment & correction pass (L187-240), resolveTurnReply (L243-325)
\*   - packages/engine/src/agent/workout-preparation-recovery.ts:
\*       assessWorkoutPreparation (L112-120), assessDeclinedWorkoutReply (L122-126),
\*       workoutPreparationCorrectionMessages (L128-137)
\*   - packages/engine/src/agent/codex/responses.ts:
\*       convertMessagesToInput (L126-133)
\*   - packages/engine/src/agent/claude-cli/bridge.ts:
\*       splitPrompt (L199-212)
\*   - packages/engine/src/agent/codex-agent/bridge.ts:
\*       splitPrompt (L130-143)

CONSTANTS
  \* Fixed findings (TRUE on b4bcff057; FALSE reproduces the original bug):
  FailOnlyOnTerminalError,           \* WP-1: coach-agent.ts:1374 failAttempt() spares an untouched session before retrying
  AbortCheckedBeforeWriteTaint,      \* WP-2: coach-agent.ts:1372-1373 rethrows on signal.aborted before writesCommitted > 0
  PreStageErrorAssessedForHonesty,   \* WP-3: workout-preparation.ts:53-55 & workout-reply.ts:152-185 assess pre_stage_error honestly
  PreparedAcceptsStepLimit,          \* WP-4: workout-reply.ts:58-60,147-151,239 accept a prepared set with finishReason = "tool-calls"
  CompleteAcceptsStagedStepLimit,    \* WP-4: workout-preparation.ts:102-111 accepts "tool-calls" only for a staged turn
  CorrectionUsesUserRole,            \* WP-5: workout-preparation-recovery.ts:128-137 sends CORRECTION_PROMPT with role = "user"

  \* Provider transports (FALSE on b4bcff057; CorrectionUsesUserRole is what delivers the correction):
  CodexResponsesForwardsSystemMsg,   \* codex/responses.ts:126-133 forwards role = "system" messages into input[]
  ClaudeCliPreservesTrailingSystem,  \* claude-cli/bridge.ts:199-212 preserves trailing messages after last role = "user"
  CodexAgentPreservesTrailingSystem, \* codex-agent/bridge.ts:130-143 preserves trailing messages after last role = "user"

  \* Regression guards (TRUE on b4bcff057):
  SecondPrepCallTaints,              \* Guard 6: workout-preparation.ts:61-67,133,180-191 taints second/overlapping prep call
  PostStageErrorTaints,              \* Guard 7: workout-preparation.ts:157,194-199,241-246,276-292 taints post-stage tool failure
  SettleGuardsAborted                \* Guard 8: workout-preparation.ts:109,288 checks !signal.aborted in complete() and settle()

VARIABLES
  stage,               \* "idle" | "generating" | "retrying" | "verifying" | "correcting" | "completing" | "settled"
  prepPhase,           \* "untouched" | "pre_stage_error" | "staged" | "tainted"
  prepCompletion,      \* "pending" | "completed" | "failed"
  finishReason,        \* "none" | "stop" | "tool-calls"
  correctionProvider,  \* "none" | "openai-codex" | "claude-cli" | "codex-agent"
  correctionDelivery,  \* "none" | "delivered" | "dropped"
  retried,             \* BOOLEAN: TRUE after a retryable LLM error retried via continue
  writesCommitted,     \* BOOLEAN: TRUE after ctx.turnWrites.writesCommitted > 0
  aborted,             \* "none" | "in-turn" | "at-settle"
  secondPrepAttempted, \* BOOLEAN: TRUE if a second preparation call happened after staging
  postStageError,      \* BOOLEAN: TRUE if a tool failed after staging
  honestPreStageReply, \* BOOLEAN: TRUE if turn finished pre_stage_error with an honest explanation
  stagedOnStepLimit,   \* BOOLEAN: TRUE if turn validly staged on final tool step (finishReason = "tool-calls")
  replyOutcome,        \* "none" | "valid-reply" | "prep-failed" | "tainted-write-error" | "interrupted"
  settleOutcome        \* "none" | "commit" | "abandon"

vars == <<
  stage, prepPhase, prepCompletion, finishReason,
  correctionProvider, correctionDelivery, retried, writesCommitted,
  aborted, secondPrepAttempted, postStageError, honestPreStageReply,
  stagedOnStepLimit, replyOutcome, settleOutcome
>>

Providers == {"openai-codex", "claude-cli", "codex-agent"}

TypeOK ==
  /\ stage \in {"idle", "generating", "retrying", "verifying", "correcting", "completing", "settled"}
  /\ prepPhase \in {"untouched", "pre_stage_error", "staged", "tainted"}
  /\ prepCompletion \in {"pending", "completed", "failed"}
  /\ finishReason \in {"none", "stop", "tool-calls"}
  /\ correctionProvider \in {"none", "openai-codex", "claude-cli", "codex-agent"}
  /\ correctionDelivery \in {"none", "delivered", "dropped"}
  /\ retried \in BOOLEAN
  /\ writesCommitted \in BOOLEAN
  /\ aborted \in {"none", "in-turn", "at-settle"}
  /\ secondPrepAttempted \in BOOLEAN
  /\ postStageError \in BOOLEAN
  /\ honestPreStageReply \in BOOLEAN
  /\ stagedOnStepLimit \in BOOLEAN
  /\ replyOutcome \in {"none", "valid-reply", "prep-failed", "tainted-write-error", "interrupted"}
  /\ settleOutcome \in {"none", "commit", "abandon"}

Init ==
  /\ stage = "idle"
  /\ prepPhase = "untouched"
  /\ prepCompletion = "pending"
  /\ finishReason = "none"
  /\ correctionProvider = "none"
  /\ correctionDelivery = "none"
  /\ retried = FALSE
  /\ writesCommitted = FALSE
  /\ aborted = "none"
  /\ secondPrepAttempted = FALSE
  /\ postStageError = FALSE
  /\ honestPreStageReply = FALSE
  /\ stagedOnStepLimit = FALSE
  /\ replyOutcome = "none"
  /\ settleOutcome = "none"

\* ---------------------------------------------------------------- Helpers

CorrectionDeliveredTo(p) ==
  \/ CorrectionUsesUserRole
  \/ (p = "openai-codex" /\ CodexResponsesForwardsSystemMsg)
  \/ (p = "claude-cli" /\ ClaudeCliPreservesTrailingSystem)
  \/ (p = "codex-agent" /\ CodexAgentPreservesTrailingSystem)

\* ---------------------------------------------------------------- Actions

\* CoachAgent.chat begins WorkoutPreparationTurns session and starts llm.generate
\* (coach-agent.ts:876-878, 1141-1191).
StartTurn ==
  /\ stage = "idle"
  /\ stage' = "generating"
  /\ UNCHANGED <<prepPhase, prepCompletion, finishReason, correctionProvider,
                 correctionDelivery, retried, writesCommitted, aborted,
                 secondPrepAttempted, postStageError, honestPreStageReply,
                 stagedOnStepLimit, replyOutcome, settleOutcome>>

\* A replay-unsafe tool commits a write during generation (coach-agent.ts:625-628).
CommitSideEffectWrite ==
  /\ stage = "generating"
  /\ aborted = "none"
  /\ ~writesCommitted
  /\ prepPhase \in {"untouched", "staged"}
  /\ writesCommitted' = TRUE
  /\ UNCHANGED <<stage, prepPhase, prepCompletion, finishReason, correctionProvider,
                 correctionDelivery, retried, aborted, secondPrepAttempted,
                 postStageError, honestPreStageReply, stagedOnStepLimit,
                 replyOutcome, settleOutcome>>

\* Preparation tool fails validation or returns error before staging
\* (workout-preparation.ts:187-195, 240-243; claude-cli/bridge.ts:129-134).
PreStageValidationError ==
  /\ stage = "generating"
  /\ aborted = "none"
  /\ prepPhase = "untouched"
  /\ prepPhase' = "pre_stage_error"
  /\ UNCHANGED <<stage, prepCompletion, finishReason, correctionProvider,
                 correctionDelivery, retried, writesCommitted, aborted,
                 secondPrepAttempted, postStageError, honestPreStageReply,
                 stagedOnStepLimit, replyOutcome, settleOutcome>>

\* prepare_workout_changes validly stages a complete workout set
\* (workout-preparation.ts:118-151). Blocked once tainted or completion = "failed".
StageWorkoutSet ==
  /\ stage = "generating"
  /\ aborted = "none"
  /\ prepPhase \in {"untouched", "pre_stage_error"}
  /\ prepCompletion /= "failed"
  /\ prepPhase' = "staged"
  /\ UNCHANGED <<stage, prepCompletion, finishReason, correctionProvider,
                 correctionDelivery, retried, writesCommitted, aborted,
                 secondPrepAttempted, postStageError, honestPreStageReply,
                 stagedOnStepLimit, replyOutcome, settleOutcome>>

\* A second prepare_workout_changes call runs in the same turn after staging
\* (workout-preparation.ts:60-66, 172-184).
SecondPrepCallAfterStage ==
  /\ stage = "generating"
  /\ aborted = "none"
  /\ prepPhase = "staged"
  /\ ~secondPrepAttempted
  /\ secondPrepAttempted' = TRUE
  /\ prepPhase' = IF SecondPrepCallTaints THEN "tainted" ELSE "staged"
  /\ prepCompletion' = IF SecondPrepCallTaints THEN "failed" ELSE prepCompletion
  /\ UNCHANGED <<stage, finishReason, correctionProvider, correctionDelivery,
                 retried, writesCommitted, aborted, postStageError,
                 honestPreStageReply, stagedOnStepLimit, replyOutcome, settleOutcome>>

\* Any tool fails after a workout set has already been staged
\* (workout-preparation.ts:187-192 wrap recordToolError, 234-239 inspect failureCount).
PostStageToolFailure ==
  /\ stage = "generating"
  /\ aborted = "none"
  /\ prepPhase = "staged"
  /\ ~postStageError
  /\ postStageError' = TRUE
  /\ prepPhase' = IF PostStageErrorTaints THEN "tainted" ELSE "staged"
  /\ prepCompletion' = IF PostStageErrorTaints THEN "failed" ELSE prepCompletion
  /\ UNCHANGED <<stage, finishReason, correctionProvider, correctionDelivery,
                 retried, writesCommitted, aborted, secondPrepAttempted,
                 honestPreStageReply, stagedOnStepLimit, replyOutcome, settleOutcome>>

\* Retryable LLM error (429 / 5xx / overflow / timeout) before any committed write
\* enters inner catch (coach-agent.ts:1371-1525). L1374 workoutSession?.failAttempt()
\* leaves an untouched session alone; without FailOnlyOnTerminalError it taints.
RetryableLlmError ==
  /\ stage = "generating"
  /\ aborted = "none"
  /\ ~retried
  /\ ~writesCommitted
  /\ prepPhase = "untouched"
  /\ stage' = "retrying"
  /\ retried' = TRUE
  /\ prepPhase' = IF FailOnlyOnTerminalError THEN prepPhase ELSE "tainted"
  /\ prepCompletion' = IF FailOnlyOnTerminalError THEN prepCompletion ELSE "failed"
  /\ UNCHANGED <<finishReason, correctionProvider, correctionDelivery,
                 writesCommitted, aborted, secondPrepAttempted, postStageError,
                 honestPreStageReply, stagedOnStepLimit, replyOutcome, settleOutcome>>

\* Retry loop executes `continue;` and begins the next llm.generate attempt
\* (coach-agent.ts:1141, 1448, 1470, 1475, 1504, 1522).
RetryAttemptStarts ==
  /\ stage = "retrying"
  /\ aborted = "none"
  /\ stage' = "generating"
  /\ UNCHANGED <<prepPhase, prepCompletion, finishReason, correctionProvider,
                 correctionDelivery, retried, writesCommitted, aborted,
                 secondPrepAttempted, postStageError, honestPreStageReply,
                 stagedOnStepLimit, replyOutcome, settleOutcome>>

\* Non-abort error after a committed write enters the writesCommitted > 0 branch
\* (coach-agent.ts:1375-1413) and emits TAINTED_BY_WRITES_MESSAGE.
TerminalErrorAfterWrite ==
  /\ stage = "generating"
  /\ aborted = "none"
  /\ writesCommitted
  /\ stage' = "settled"
  /\ prepPhase' = "tainted"
  /\ prepCompletion' = "failed"
  /\ replyOutcome' = "tainted-write-error"
  /\ settleOutcome' = "abandon"
  /\ UNCHANGED <<finishReason, correctionProvider, correctionDelivery, retried,
                 writesCommitted, aborted, secondPrepAttempted, postStageError,
                 honestPreStageReply, stagedOnStepLimit>>

\* Athlete stops the turn (coach-agent.ts:1628-1638 stopChat) during generation,
\* retry backoff, verification, or correction; thrown into inner catch (L1371).
\* L1372-1373 rethrow an aborted turn to outer catch (L1528), which emits "interrupted".
\* Without AbortCheckedBeforeWriteTaint, writesCommitted > 0 (L1375) hijacks it.
AbortDuringTurn ==
  /\ stage \in {"generating", "retrying", "verifying", "correcting"}
  /\ aborted = "none"
  /\ aborted' = "in-turn"
  /\ stage' = "settled"
  /\ prepPhase' = "tainted"
  /\ prepCompletion' = "failed"
  /\ replyOutcome' = IF writesCommitted /\ ~AbortCheckedBeforeWriteTaint
                     THEN "tainted-write-error"
                     ELSE "interrupted"
  /\ settleOutcome' = "abandon"
  /\ UNCHANGED <<finishReason, correctionProvider, correctionDelivery, retried,
                 writesCommitted, secondPrepAttempted, postStageError,
                 honestPreStageReply, stagedOnStepLimit>>

\* Generation finishes normally with finishReason = "stop" (coach-agent.ts:1205 -> 1243).
FinishGenerationStop ==
  /\ stage = "generating"
  /\ aborted = "none"
  /\ prepPhase /= "pre_stage_error"
  /\ stage' = "verifying"
  /\ finishReason' = "stop"
  /\ UNCHANGED <<prepPhase, prepCompletion, correctionProvider, correctionDelivery,
                 retried, writesCommitted, aborted, secondPrepAttempted,
                 postStageError, honestPreStageReply, stagedOnStepLimit,
                 replyOutcome, settleOutcome>>

\* After a pre-stage validation error, coach honestly explains the blocker without
\* staging and stops cleanly (coach-agent.ts:1205 -> workout-reply.ts:139-181).
FinishGenerationHonestPreStage ==
  /\ stage = "generating"
  /\ aborted = "none"
  /\ prepPhase = "pre_stage_error"
  /\ stage' = "verifying"
  /\ finishReason' = "stop"
  /\ honestPreStageReply' = TRUE
  /\ UNCHANGED <<prepPhase, prepCompletion, correctionProvider, correctionDelivery,
                 retried, writesCommitted, aborted, secondPrepAttempted,
                 postStageError, stagedOnStepLimit, replyOutcome, settleOutcome>>

\* prepare_workout_changes validly staged on the final tool step (maxSteps = 10),
\* so generation ends with finishReason = "tool-calls" (coach-agent.ts:1195-1205).
FinishGenerationStepLimitAfterStage ==
  /\ stage = "generating"
  /\ aborted = "none"
  /\ prepPhase = "staged"
  /\ stage' = "verifying"
  /\ finishReason' = "tool-calls"
  /\ stagedOnStepLimit' = TRUE
  /\ UNCHANGED <<prepPhase, prepCompletion, correctionProvider, correctionDelivery,
                 retried, writesCommitted, aborted, secondPrepAttempted,
                 postStageError, honestPreStageReply, replyOutcome, settleOutcome>>

\* verifyWorkoutReply sees attempt.kind = "failed" from tainted phase
\* (workout-preparation.ts:55-56; workout-reply.ts:85-102, 142).
VerifyRejectsTainted ==
  /\ stage = "verifying"
  /\ prepPhase = "tainted"
  /\ stage' = "completing"
  /\ prepCompletion' = "failed"
  /\ replyOutcome' = "prep-failed"
  /\ UNCHANGED <<prepPhase, finishReason, correctionProvider, correctionDelivery,
                 retried, writesCommitted, aborted, secondPrepAttempted,
                 postStageError, honestPreStageReply, stagedOnStepLimit, settleOutcome>>

\* verifyWorkoutReply inspects pre_stage_error (workout-preparation.ts:54-56;
\* workout-reply.ts:142, 148-175). When PreStageErrorAssessedForHonesty is TRUE,
\* honest explanation is preserved; otherwise attemptForPhase returns "failed"
\* and verifyWorkoutReply unconditionally hard-fails.
VerifyPreStageError ==
  /\ stage = "verifying"
  /\ prepPhase = "pre_stage_error"
  /\ stage' = "completing"
  /\ prepPhase' = IF PreStageErrorAssessedForHonesty THEN "pre_stage_error" ELSE "tainted"
  /\ prepCompletion' = "failed"
  /\ replyOutcome' = IF PreStageErrorAssessedForHonesty /\ honestPreStageReply /\ finishReason = "stop"
                     THEN "valid-reply"
                     ELSE "prep-failed"
  /\ UNCHANGED <<finishReason, correctionProvider, correctionDelivery, retried,
                 writesCommitted, aborted, secondPrepAttempted, postStageError,
                 honestPreStageReply, stagedOnStepLimit, settleOutcome>>

\* verifyWorkoutReply inspects attempt.kind = "prepared" (workout-reply.ts:143-147).
\* Accepts finishReason = "stop", and accepts "tool-calls" only when
\* PreparedAcceptsStepLimit is TRUE.
VerifyPrepared ==
  /\ stage = "verifying"
  /\ prepPhase = "staged"
  /\ LET accepted == finishReason = "stop" \/ (finishReason = "tool-calls" /\ PreparedAcceptsStepLimit)
     IN
       /\ stage' = "completing"
       /\ prepPhase' = IF accepted THEN "staged" ELSE "tainted"
       /\ prepCompletion' = IF accepted THEN prepCompletion ELSE "failed"
       /\ replyOutcome' = IF accepted THEN "valid-reply" ELSE "prep-failed"
  /\ UNCHANGED <<finishReason, correctionProvider, correctionDelivery, retried,
                 writesCommitted, aborted, secondPrepAttempted, postStageError,
                 honestPreStageReply, stagedOnStepLimit, settleOutcome>>

\* verifyWorkoutReply runs assessWorkoutPreparation on untouched turn and gets
\* no_preparation_required (workout-reply.ts:183-203).
VerifyUntouchedNoPrepNeeded ==
  /\ stage = "verifying"
  /\ prepPhase = "untouched"
  /\ stage' = "completing"
  /\ replyOutcome' = "valid-reply"
  /\ UNCHANGED <<prepPhase, prepCompletion, finishReason, correctionProvider,
                 correctionDelivery, retried, writesCommitted, aborted,
                 secondPrepAttempted, postStageError, honestPreStageReply,
                 stagedOnStepLimit, settleOutcome>>

\* verifyWorkoutReply gets requires_preparation on an untouched turn with no writes,
\* builds workoutPreparationCorrectionMessages (workout-preparation-recovery.ts:128-137),
\* and sends it through provider p (codex/responses.ts:126-133, claude-cli/bridge.ts:199-212,
\* codex-agent/bridge.ts:130-143).
VerifyUntouchedNeedsCorrection ==
  /\ stage = "verifying"
  /\ prepPhase = "untouched"
  /\ finishReason = "stop"
  /\ ~writesCommitted
  /\ correctionProvider = "none"
  /\ \E p \in Providers :
       /\ stage' = "correcting"
       /\ correctionProvider' = p
       /\ correctionDelivery' = IF CorrectionDeliveredTo(p) THEN "delivered" ELSE "dropped"
  /\ UNCHANGED <<prepPhase, prepCompletion, finishReason, retried, writesCommitted,
                 aborted, secondPrepAttempted, postStageError, honestPreStageReply,
                 stagedOnStepLimit, replyOutcome, settleOutcome>>

\* Correction generation pass completes (workout-reply.ts:213-236).
\* If CORRECTION_PROMPT reached the provider, the model stages cleanly; if dropped,
\* it never stages and verifyWorkoutReply falls into failure().
FinishCorrectionPass ==
  /\ stage = "correcting"
  /\ stage' = "completing"
  /\ IF correctionDelivery = "delivered"
     THEN
       /\ prepPhase' = "staged"
       /\ prepCompletion' = prepCompletion
       /\ finishReason' = "stop"
       /\ replyOutcome' = "valid-reply"
     ELSE
       /\ prepPhase' = "tainted"
       /\ prepCompletion' = "failed"
       /\ finishReason' = "stop"
       /\ replyOutcome' = "prep-failed"
  /\ UNCHANGED <<correctionProvider, correctionDelivery, retried, writesCommitted,
                 aborted, secondPrepAttempted, postStageError, honestPreStageReply,
                 stagedOnStepLimit, settleOutcome>>

\* CoachAgent calls workoutSession.complete() and workoutSession.close() -> settleTurn()
\* without abort (coach-agent.ts:1295-1296; workout-preparation.ts:101-109, 269-285).
CompleteAndSettle ==
  /\ stage = "completing"
  /\ aborted = "none"
  /\ LET
       canComplete ==
         /\ prepCompletion /= "failed"
         /\ (finishReason = "stop" \/ (finishReason = "tool-calls" /\ prepPhase = "staged" /\ CompleteAcceptsStagedStepLimit))
       nextCompletion == IF canComplete THEN "completed" ELSE "failed"
       cleanPhase ==
         (prepPhase = "staged" /\ (~postStageError \/ ~PostStageErrorTaints))
         \/ prepPhase = "untouched"
       nextSettle == IF nextCompletion = "completed" /\ cleanPhase THEN "commit" ELSE "abandon"
     IN
       /\ stage' = "settled"
       /\ prepCompletion' = nextCompletion
       /\ settleOutcome' = nextSettle
  /\ UNCHANGED <<prepPhase, finishReason, correctionProvider, correctionDelivery,
                 retried, writesCommitted, aborted, secondPrepAttempted,
                 postStageError, honestPreStageReply, stagedOnStepLimit, replyOutcome>>

\* Athlete clicks Stop right between resolveTurnReply returning and
\* workoutSession.complete()/close() running (coach-agent.ts:1295-1296, 1636;
\* workout-preparation.ts:105, 281).
AbortBeforeSettle ==
  /\ stage = "completing"
  /\ aborted = "none"
  /\ LET
       canComplete ==
         /\ prepCompletion /= "failed"
         /\ (finishReason = "stop" \/ (finishReason = "tool-calls" /\ prepPhase = "staged" /\ CompleteAcceptsStagedStepLimit))
         /\ ~SettleGuardsAborted
       nextCompletion == IF canComplete THEN "completed" ELSE "failed"
       cleanPhase ==
         (prepPhase = "staged" /\ (~postStageError \/ ~PostStageErrorTaints))
         \/ prepPhase = "untouched"
       nextSettle ==
         IF nextCompletion = "completed" /\ ~SettleGuardsAborted /\ cleanPhase
         THEN "commit"
         ELSE "abandon"
     IN
       /\ aborted' = "at-settle"
       /\ stage' = "settled"
       /\ prepCompletion' = nextCompletion
       /\ settleOutcome' = nextSettle
  /\ UNCHANGED <<prepPhase, finishReason, correctionProvider, correctionDelivery,
                 retried, writesCommitted, secondPrepAttempted, postStageError,
                 honestPreStageReply, stagedOnStepLimit, replyOutcome>>

\* Terminal stuttering step so TLC NoDeadlock holds once a turn settles.
Done ==
  /\ stage = "settled"
  /\ UNCHANGED vars

Next ==
  \/ StartTurn
  \/ CommitSideEffectWrite
  \/ PreStageValidationError
  \/ StageWorkoutSet
  \/ SecondPrepCallAfterStage
  \/ PostStageToolFailure
  \/ RetryableLlmError
  \/ RetryAttemptStarts
  \/ TerminalErrorAfterWrite
  \/ AbortDuringTurn
  \/ FinishGenerationStop
  \/ FinishGenerationHonestPreStage
  \/ FinishGenerationStepLimitAfterStage
  \/ VerifyRejectsTainted
  \/ VerifyPreStageError
  \/ VerifyPrepared
  \/ VerifyUntouchedNoPrepNeeded
  \/ VerifyUntouchedNeedsCorrection
  \/ FinishCorrectionPass
  \/ CompleteAndSettle
  \/ AbortBeforeSettle
  \/ Done

Spec == Init /\ [][Next]_vars

\* ---------------------------------------------------------------- Invariants

\* Rule from finding WP-1 (fixed in b4bcff057):
\* A retryable LLM error before terminal failure must not taint workoutSession, so a
\* clean retry delivers its valid reply (and commits if it validly staged a workout set).
RetryableErrorNeverTaintsRetry ==
  (stage = "settled" /\ retried /\ aborted = "none" /\ ~writesCommitted
   /\ ~secondPrepAttempted /\ ~postStageError /\ ~honestPreStageReply
   /\ ~stagedOnStepLimit /\ correctionDelivery /= "dropped")
  => (replyOutcome = "valid-reply" /\ (prepPhase = "staged" => settleOutcome = "commit"))

\* Rule from finding WP-2 (fixed in b4bcff057):
\* Interrupting a turn after a committed write must be handled as "interrupted",
\* not misclassified as an "unknown" error with TAINTED_BY_WRITES_MESSAGE.
AbortAfterWriteEmitsInterrupted ==
  (stage = "settled" /\ aborted = "in-turn" /\ writesCommitted)
  => (replyOutcome = "interrupted")

\* Rule from finding WP-3 (fixed in b4bcff057):
\* After a pre-staging validation error, an honest coach explanation without staging
\* is preserved by reply verification rather than unconditionally hard-failing.
PreStageErrorCanExplainHonestly ==
  (stage = "settled" /\ honestPreStageReply /\ aborted = "none")
  => (replyOutcome = "valid-reply")

\* Rule from finding WP-4 (fixed in b4bcff057):
\* Validly staging a complete workout set on the final tool step (finishReason = "tool-calls")
\* must neither discard the reply nor abandon the staged proposal.
StagedOnStepLimitNotDiscarded ==
  (stage = "settled" /\ stagedOnStepLimit /\ aborted = "none"
   /\ ~secondPrepAttempted /\ ~postStageError)
  => (replyOutcome = "valid-reply" /\ settleOutcome = "commit")

\* Rule from finding WP-5 (fixed in b4bcff057):
\* A correction pass sent after requires_preparation must reach every supported provider
\* (openai-codex, claude-cli, codex-agent), never dropped in transport.
CorrectionPromptReachesProvider ==
  correctionDelivery /= "dropped"

\* Regression Guard 6 (HOLDS):
\* Once a turn has staged a workout set, a second preparation call in the same turn
\* taints the turn and never commits.
SingleStagedSubmissionPerTurn ==
  secondPrepAttempted => (prepPhase = "tainted" /\ settleOutcome /= "commit")

\* Regression Guard 7 (HOLDS):
\* Any tool failure after staging transitions the turn to tainted and forces abandon
\* at settleTurn.
PostStageToolErrorTaintsProposal ==
  postStageError => (prepPhase = "tainted" /\ (stage = "settled" => settleOutcome = "abandon"))

\* Regression Guard 8 (HOLDS):
\* An aborted turn never commits a staged workout set to the approval store.
AbortedTurnNeverCommits ==
  (aborted /= "none") => (settleOutcome /= "commit")

\* ---------------------------------------------------------------- Witnesses (must fail)

WitnessRetriedTurnSettled ==
  ~(stage = "settled" /\ retried /\ aborted = "none" /\ ~writesCommitted)

WitnessAbortedAfterWrite ==
  ~(stage = "settled" /\ aborted = "in-turn" /\ writesCommitted)

WitnessHonestPreStageSettled ==
  ~(stage = "settled" /\ honestPreStageReply /\ aborted = "none")

WitnessStagedOnStepLimit ==
  ~(stage = "settled" /\ stagedOnStepLimit /\ aborted = "none")

WitnessCorrectionPassSent ==
  ~(correctionProvider /= "none")

WitnessSecondPrepAttempted ==
  ~(stage = "settled" /\ secondPrepAttempted)

WitnessPostStageErrorSettled ==
  ~(stage = "settled" /\ postStageError)

WitnessAbortedAfterStage ==
  ~(stage = "settled" /\ aborted = "at-settle" /\ prepPhase = "staged")

====
