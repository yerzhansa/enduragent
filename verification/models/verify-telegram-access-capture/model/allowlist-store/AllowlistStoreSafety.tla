---- MODULE AllowlistStoreSafety ----
EXTENDS Naturals

\* Multi-process PID lockfile, two-phase .telegram-access-reset fence, allowlist
\* directory resolution (CONFIG_DIR vs config.dataDir), removeSender semantics,
\* createAuthMiddleware fail-closed behavior, and buffered/in-flight turn
\* revocation checks.
\*
\* Code anchors (sync commit 9227e874b):
\*   - packages/core/src/channels/allowed-senders.ts:
\*       accessFenceActive, markAccessFenceUncertain, loadAllowedSendersWithSource,
\*       inspectLockClaim, writeExclusiveClaim, reclaimStaleLockfile,
\*       acquireLockfile, releaseLockfile, withAllowedSendersLock,
\*       publishAccessFenceLocked, removeAccessFenceLocked,
\*       commitAllowedSendersLocked, loadAllowedSendersForRecovery,
\*       mutateAllowedSenders, resetDesktopAllowedSenders,
\*       bindDesktopTelegramAccess, addSender, removeSender
\*   - packages/core/src/channels/allowed-senders-files.ts:
\*       writeClaimFile
\*   - packages/core/src/config.ts:
\*       configuredDataDir
\*   - packages/core/src/channels/telegram-access.ts:
\*       evaluateAccess, createAuthMiddleware
\*   - packages/core/src/run-binary.ts:
\*       runAllowlistCommand, Telegram boot
\*   - packages/core/src/setup.ts:
\*       runOperatorCaptureStep
\*   - packages/core/src/channels/telegram.ts:
\*       flushBufferedChat, runTurn, bufferChatMessage

CONSTANTS
  LockEnoentTriggersUnlink,            \* allowed-senders.ts: a lock released before inspectLockClaim reads it is treated as stale and unlinked
  LockStaleUnlinkChecksOwner,          \* allowed-senders.ts: reclaimStaleLockfile unlinks only while holding the exclusive reclaim claim for the exact stale content
  CliAllowlistUsesConfigDataDir,       \* run-binary.ts: runAllowlistCommand targets config.dataDir instead of CONFIG_DIR
  SetupCaptureUsesConfigDataDir,       \* setup.ts: runOperatorCaptureStep targets config.dataDir instead of CONFIG_DIR
  FenceMarksUncertainAfterWrite,       \* allowed-senders.ts: publishAccessFenceLocked marks uncertainAccessFences only after durable write
  ExternalRecoveryClearsInMemoryFence, \* allowed-senders.ts: accessFenceActive / loadAllowedSendersWithSource clears stale uncertainAccessFences after external recovery
  RecoveryToleratesCorruptAndFenced,   \* allowed-senders.ts: resetDesktopAllowedSenders/bindDesktopTelegramAccess tolerate corrupt file and addSender recovers pending fence
  BufferedTurnRechecksBeforeExec,      \* telegram.ts: flushBufferedChat/runTurn re-checks allowlist before engine.chat
  InFlightTurnRechecksBeforeReply,     \* telegram.ts: runTurn re-checks allowlist before sendLongMessage/reply
  RemoveSenderSkipsWriteWhenNoFile,    \* allowed-senders.ts: removeSender does not commit defaultPairingState() when allowed-senders.json is absent
  RemoveSenderGuardsOptionalAddedAt,   \* allowed-senders.ts: removeSender guards optional current.addedAt with ?? {} before destructuring
  AuthMiddlewareCatchesAndFailsClosed, \* telegram-access.ts: createAuthMiddleware catches load/eval errors and never calls next()
  AccessFenceReturnsBeforeEnv          \* allowed-senders.ts: loadAllowedSendersWithSource checks accessFenceActive before env operator / open policy

Procs == {"p1", "p2"}

VARIABLES
  lockOwner,                   \* "none" | "dead" | "p1" | "p2"
  proc,                        \* [Procs -> "idle" | "eexist" | "unlink_enoent" | "unlink_dead" | "retry" | "cs"]
  envPolicy,                   \* "none" | "operator" | "open" (fixed at boot)
  dataDirFile,                 \* "absent" | "allowed" | "empty_pairing" | "no_added_at" | "corrupt"
  diskFence,                   \* BOOLEAN: .telegram-access-reset present on disk
  memFence,                    \* BOOLEAN: dataDir present in uncertainAccessFences
  extRecovered,                \* BOOLEAN: external process cleared diskFence and restored valid allowlist
  turnState,                   \* "idle" | "buffered" | "running"
  cliTarget,                   \* "none" | "dataDir" | "configDir" (last CLI or setup write target when custom data_dir is configured)
  authThrowSeen,               \* BOOLEAN: witness that createAuthMiddleware observed a load/eval throw
  removeSeen,                  \* BOOLEAN: witness that removeSender ran on absent/no_added_at state
  preWritePoison,              \* TRUE if publishAccessFenceLocked poisoned uncertainAccessFences before durable write
  staleFenceLockout,           \* TRUE if uncertainAccessFences stayed active after external recovery cleared diskFence
  recoveryBlocked,             \* TRUE if recovery/reset threw on corrupt file or fenced CLI addSender
  revokedTurnExecuted,         \* TRUE if flushBufferedChat executed engine.chat for a revoked sender
  revokedReplyDelivered,       \* TRUE if runTurn delivered a reply to a revoked sender
  envOperatorLockedOut,        \* TRUE if removeSender wrote empty pairing file that overrode CYCLING_COACH_OPERATOR_ID
  removeThrewOnMissingAddedAt, \* TRUE if removeSender threw TypeError destructuring undefined current.addedAt
  authFailOpen,                \* TRUE if createAuthMiddleware invoked next() after load/eval threw
  fenceBypassedByEnv           \* TRUE if loadAllowedSendersWithSource allowed access via env while fence was active

lockVars == <<lockOwner, proc>>
storeVars == <<envPolicy, dataDirFile, diskFence, memFence, extRecovered, turnState, cliTarget, authThrowSeen, removeSeen>>
violationVars == <<
  preWritePoison, staleFenceLockout, recoveryBlocked, revokedTurnExecuted,
  revokedReplyDelivered, envOperatorLockedOut, removeThrewOnMissingAddedAt,
  authFailOpen, fenceBypassedByEnv
>>
vars == <<
  lockOwner, proc, envPolicy, dataDirFile, diskFence, memFence, extRecovered,
  turnState, cliTarget, authThrowSeen, removeSeen,
  preWritePoison, staleFenceLockout, recoveryBlocked, revokedTurnExecuted,
  revokedReplyDelivered, envOperatorLockedOut, removeThrewOnMissingAddedAt,
  authFailOpen, fenceBypassedByEnv
>>

\* Exact symmetry reduction: acquireLockfile / releaseLockfile only touch
\* .allowed-senders.lock and never inspect store/env/turn state.
LockPlaneIdle ==
  lockOwner = "none" /\ proc["p1"] = "idle" /\ proc["p2"] = "idle"

StoreCanonicalForLockRace ==
  /\ envPolicy = "none"
  /\ dataDirFile = "allowed"
  /\ ~diskFence
  /\ ~memFence
  /\ ~extRecovered
  /\ turnState = "idle"
  /\ cliTarget = "none"
  /\ ~authThrowSeen
  /\ ~removeSeen

FenceActive ==
  diskFence \/ memFence

\* Effective runtime authorization in dataDir (loadAllowedSendersWithSource + evaluateAccess).
SenderAllowed ==
  IF FenceActive THEN
    IF AccessFenceReturnsBeforeEnv THEN FALSE
    ELSE envPolicy \in {"operator", "open"}
  ELSE IF dataDirFile \in {"allowed", "no_added_at"} THEN
    TRUE
  ELSE IF dataDirFile = "empty_pairing" THEN
    envPolicy = "open"
  ELSE
    envPolicy \in {"operator", "open"}

TypeOK ==
  /\ lockOwner \in {"none", "dead", "p1", "p2"}
  /\ proc \in [Procs -> {"idle", "eexist", "unlink_enoent", "unlink_dead", "retry", "cs"}]
  /\ envPolicy \in {"none", "operator", "open"}
  /\ dataDirFile \in {"absent", "allowed", "empty_pairing", "no_added_at", "corrupt"}
  /\ diskFence \in BOOLEAN
  /\ memFence \in BOOLEAN
  /\ extRecovered \in BOOLEAN
  /\ turnState \in {"idle", "buffered", "running"}
  /\ cliTarget \in {"none", "dataDir", "configDir"}
  /\ authThrowSeen \in BOOLEAN
  /\ removeSeen \in BOOLEAN
  /\ preWritePoison \in BOOLEAN
  /\ staleFenceLockout \in BOOLEAN
  /\ recoveryBlocked \in BOOLEAN
  /\ revokedTurnExecuted \in BOOLEAN
  /\ revokedReplyDelivered \in BOOLEAN
  /\ envOperatorLockedOut \in BOOLEAN
  /\ removeThrewOnMissingAddedAt \in BOOLEAN
  /\ authFailOpen \in BOOLEAN
  /\ fenceBypassedByEnv \in BOOLEAN

Init ==
  /\ envPolicy \in {"none", "operator", "open"}
  /\ dataDirFile = IF envPolicy = "operator" THEN "absent" ELSE "allowed"
  /\ lockOwner = "none"
  /\ proc = [p \in Procs |-> "idle"]
  /\ diskFence = FALSE
  /\ memFence = FALSE
  /\ extRecovered = FALSE
  /\ turnState = "idle"
  /\ cliTarget = "none"
  /\ authThrowSeen = FALSE
  /\ removeSeen = FALSE
  /\ preWritePoison = FALSE
  /\ staleFenceLockout = FALSE
  /\ recoveryBlocked = FALSE
  /\ revokedTurnExecuted = FALSE
  /\ revokedReplyDelivered = FALSE
  /\ envOperatorLockedOut = FALSE
  /\ removeThrewOnMissingAddedAt = FALSE
  /\ authFailOpen = FALSE
  /\ fenceBypassedByEnv = FALSE

\* ---------------------------------------------------------------- PID Lockfile (ACC-1)

\* A previously crashed process left a stale PID lockfile on disk.
SeedDeadLock ==
  /\ StoreCanonicalForLockRace
  /\ LockPlaneIdle
  /\ lockOwner' = "dead"
  /\ UNCHANGED <<proc>>
  /\ UNCHANGED storeVars
  /\ UNCHANGED violationVars

\* acquireLockfile attempt 0: linkSync(tempPath, lockPath).
LockLinkAttempt ==
  \E p \in Procs :
    /\ StoreCanonicalForLockRace
    /\ proc[p] = "idle"
    /\ IF lockOwner = "none" THEN
         /\ lockOwner' = p
         /\ proc' = [proc EXCEPT ![p] = "cs"]
       ELSE
         /\ UNCHANGED lockOwner
         /\ proc' = [proc EXCEPT ![p] = "eexist"]
    /\ UNCHANGED storeVars
    /\ UNCHANGED violationVars

\* acquireLockfile catch EEXIST: inspectLockClaim(lockPath) reports missing, live or stale.
LockCheckStale ==
  \E p \in Procs :
    /\ StoreCanonicalForLockRace
    /\ proc[p] = "eexist"
    /\ IF lockOwner = "none" THEN
         \* Previous holder released between linkSync and readFileSync (ENOENT).
         proc' = [proc EXCEPT ![p] = IF LockEnoentTriggersUnlink THEN "unlink_enoent" ELSE "retry"]
       ELSE IF lockOwner = "dead" THEN
         proc' = [proc EXCEPT ![p] = "unlink_dead"]
       ELSE
         \* Live PID owns the lock -> throws LockfileContentionError.
         proc' = [proc EXCEPT ![p] = "idle"]
    /\ UNCHANGED lockOwner
    /\ UNCHANGED storeVars
    /\ UNCHANGED violationVars

\* acquireLockfile if (stale): blind unlinkSync(lockPath) after ENOENT was treated as stale.
LockUnlinkAfterEnoent ==
  \E p \in Procs :
    /\ StoreCanonicalForLockRace
    /\ proc[p] = "unlink_enoent"
    /\ lockOwner' = "none"
    /\ proc' = [proc EXCEPT ![p] = "retry"]
    /\ UNCHANGED storeVars
    /\ UNCHANGED violationVars

\* reclaimStaleLockfile: the exclusive reclaim claim named after the stale content makes the
\* re-read and unlinkSync(lockPath) one atomic step against every other reclaimer.
LockUnlinkStale ==
  \E p \in Procs :
    /\ StoreCanonicalForLockRace
    /\ proc[p] = "unlink_dead"
    /\ lockOwner' =
         IF LockStaleUnlinkChecksOwner /\ lockOwner /= "dead" THEN lockOwner
         ELSE "none"
    /\ proc' = [proc EXCEPT ![p] = "retry"]
    /\ UNCHANGED storeVars
    /\ UNCHANGED violationVars

\* acquireLockfile attempt 1: retry linkSync(tempPath, lockPath).
LockRetryLink ==
  \E p \in Procs :
    /\ StoreCanonicalForLockRace
    /\ proc[p] = "retry"
    /\ IF lockOwner = "none" THEN
         /\ lockOwner' = p
         /\ proc' = [proc EXCEPT ![p] = "cs"]
       ELSE
         /\ UNCHANGED lockOwner
         /\ proc' = [proc EXCEPT ![p] = "idle"]
    /\ UNCHANGED storeVars
    /\ UNCHANGED violationVars

\* releaseLockfile: verifies ownership.content === readFileSync(lockPath) before unlinkSync.
LockRelease ==
  \E p \in Procs :
    /\ StoreCanonicalForLockRace
    /\ proc[p] = "cs"
    /\ lockOwner' = IF lockOwner = p THEN "none" ELSE lockOwner
    /\ proc' = [proc EXCEPT ![p] = "idle"]
    /\ UNCHANGED storeVars
    /\ UNCHANGED violationVars

\* ---------------------------------------------------------------- CLI / Setup dataDir split-brain (ACC-2)

\* CLI add-sender / remove-sender runs when config.yaml configures custom data_dir.
CliMutateAllowlist ==
  /\ LockPlaneIdle
  /\ turnState = "idle"
  /\ ~diskFence /\ ~memFence
  /\ cliTarget /= "configDir"
  /\ dataDirFile \in {"allowed", "empty_pairing"}
  /\ IF CliAllowlistUsesConfigDataDir THEN
       /\ cliTarget' = "dataDir"
       /\ dataDirFile' = IF dataDirFile = "allowed" THEN "empty_pairing" ELSE "allowed"
     ELSE
       \* Writes to hardcoded CONFIG_DIR; runtime's dataDir is left stale!
       /\ cliTarget' = "configDir"
       /\ UNCHANGED dataDirFile
  /\ UNCHANGED <<lockOwner, proc, envPolicy, diskFence, memFence, extRecovered, turnState, authThrowSeen, removeSeen>>
  /\ UNCHANGED violationVars

\* setup.ts runOperatorCaptureStep persists operator when config.yaml has custom data_dir.
SetupCaptureAllowlist ==
  /\ LockPlaneIdle
  /\ turnState = "idle"
  /\ ~diskFence /\ ~memFence
  /\ cliTarget /= "configDir"
  /\ dataDirFile \in {"absent", "empty_pairing", "allowed"}
  /\ IF SetupCaptureUsesConfigDataDir THEN
       /\ cliTarget' = "dataDir"
       /\ dataDirFile' = "allowed"
     ELSE
       \* Persists to hardcoded CONFIG_DIR instead of config.dataDir.
       /\ cliTarget' = "configDir"
       /\ UNCHANGED dataDirFile
  /\ UNCHANGED <<lockOwner, proc, envPolicy, diskFence, memFence, extRecovered, turnState, authThrowSeen, removeSeen>>
  /\ UNCHANGED violationVars

\* ---------------------------------------------------------------- Two-phase access fence & recovery (ACC-3, Guard 9)

\* publishAccessFenceLocked throws inside writeFileDurably before .telegram-access-reset is written.
PublishFencePreWriteFail ==
  /\ LockPlaneIdle
  /\ turnState = "idle"
  /\ ~diskFence /\ ~memFence
  /\ ~preWritePoison
  /\ IF FenceMarksUncertainAfterWrite THEN
       /\ UNCHANGED <<memFence, preWritePoison>>
     ELSE
       \* uncertainAccessFences.add(dataDir) ran before writeFileDurably failed!
       /\ memFence' = TRUE
       /\ preWritePoison' = TRUE
  /\ UNCHANGED <<
       lockOwner, proc, envPolicy, dataDirFile, diskFence, extRecovered,
       turnState, cliTarget, authThrowSeen, removeSeen,
       staleFenceLockout, recoveryBlocked, revokedTurnExecuted,
       revokedReplyDelivered, envOperatorLockedOut, removeThrewOnMissingAddedAt,
       authFailOpen, fenceBypassedByEnv
     >>

\* publishAccessFenceLocked writes .telegram-access-reset durably, then commit/unlink fails.
PublishFenceCommitFail ==
  /\ LockPlaneIdle
  /\ ~diskFence /\ ~memFence
  /\ diskFence' = TRUE
  /\ memFence' = TRUE
  /\ extRecovered' = FALSE
  /\ UNCHANGED <<lockOwner, proc, envPolicy, dataDirFile, turnState, cliTarget, authThrowSeen, removeSeen>>
  /\ UNCHANGED violationVars

\* An external process recovers the pending fence, removing .telegram-access-reset and writing valid state.
ExternalProcessRecovers ==
  /\ LockPlaneIdle
  /\ diskFence
  /\ diskFence' = FALSE
  /\ dataDirFile' = "allowed"
  /\ extRecovered' = TRUE
  /\ UNCHANGED <<lockOwner, proc, envPolicy, memFence, turnState, cliTarget, authThrowSeen, removeSeen>>
  /\ UNCHANGED violationVars

\* Long-running bot process evaluates accessFenceActive after an external process recovered disk state.
ReadAllowlistAfterExternalRecovery ==
  /\ LockPlaneIdle
  /\ memFence /\ ~diskFence /\ extRecovered
  /\ IF ExternalRecoveryClearsInMemoryFence THEN
       /\ memFence' = FALSE
       /\ extRecovered' = FALSE
       /\ UNCHANGED staleFenceLockout
     ELSE
       /\ staleFenceLockout' = TRUE
       /\ UNCHANGED <<memFence, extRecovered>>
  /\ UNCHANGED <<
       lockOwner, proc, envPolicy, dataDirFile, diskFence, turnState,
       cliTarget, authThrowSeen, removeSeen,
       preWritePoison, recoveryBlocked, revokedTurnExecuted,
       revokedReplyDelivered, envOperatorLockedOut, removeThrewOnMissingAddedAt,
       authFailOpen, fenceBypassedByEnv
     >>

\* allowed-senders.json on disk becomes corrupt (invalid JSON or schema).
CorruptAllowlistFile ==
  /\ LockPlaneIdle
  /\ turnState = "idle"
  /\ ~diskFence /\ ~memFence
  /\ dataDirFile = "allowed"
  /\ dataDirFile' = "corrupt"
  /\ UNCHANGED <<lockOwner, proc, envPolicy, diskFence, memFence, extRecovered, turnState, cliTarget, authThrowSeen, removeSeen>>
  /\ UNCHANGED violationVars

\* Desktop resetDesktopAllowedSenders / bindDesktopTelegramAccess on a corrupt allowlist,
\* OR CLI addSender on a fenced directory.
AttemptRecoveryOrReset ==
  /\ LockPlaneIdle
  /\ turnState = "idle"
  /\ (dataDirFile = "corrupt" \/ diskFence)
  /\ IF RecoveryToleratesCorruptAndFenced THEN
       /\ dataDirFile' = IF diskFence THEN "allowed" ELSE "empty_pairing"
       /\ diskFence' = FALSE
       /\ memFence' = FALSE
       /\ extRecovered' = FALSE
       /\ UNCHANGED recoveryBlocked
     ELSE
       /\ recoveryBlocked' = TRUE
       /\ UNCHANGED <<dataDirFile, diskFence, memFence, extRecovered>>
  /\ UNCHANGED <<
       lockOwner, proc, envPolicy, turnState, cliTarget, authThrowSeen, removeSeen,
       preWritePoison, staleFenceLockout, revokedTurnExecuted,
       revokedReplyDelivered, envOperatorLockedOut, removeThrewOnMissingAddedAt,
       authFailOpen, fenceBypassedByEnv
     >>

\* Guard 9: loadAllowedSendersWithSource runs while access fence is active and env policy/operator is set.
EvaluateAccessUnderFence ==
  /\ LockPlaneIdle
  /\ FenceActive
  /\ envPolicy \in {"operator", "open"}
  /\ ~fenceBypassedByEnv
  /\ fenceBypassedByEnv' = IF AccessFenceReturnsBeforeEnv THEN FALSE ELSE TRUE
  /\ UNCHANGED <<lockOwner, proc>>
  /\ UNCHANGED storeVars
  /\ UNCHANGED <<
       preWritePoison, staleFenceLockout, recoveryBlocked, revokedTurnExecuted,
       revokedReplyDelivered, envOperatorLockedOut, removeThrewOnMissingAddedAt,
       authFailOpen
     >>

\* ---------------------------------------------------------------- Buffered / in-flight turn revocation (ACC-6)

\* Authorized sender sends a chat message -> passes createAuthMiddleware -> buffered in chatBuffers.
BufferChatMessage ==
  /\ LockPlaneIdle
  /\ turnState = "idle"
  /\ SenderAllowed
  /\ turnState' = "buffered"
  /\ UNCHANGED <<lockOwner, proc, envPolicy, dataDirFile, diskFence, memFence, extRecovered, cliTarget, authThrowSeen, removeSeen>>
  /\ UNCHANGED violationVars

\* Operator revokes the sender in dataDir while a message is buffered or a turn is running.
RevokeSenderInDataDir ==
  /\ LockPlaneIdle
  /\ dataDirFile = "allowed"
  /\ turnState \in {"buffered", "running"}
  /\ dataDirFile' = "empty_pairing"
  /\ UNCHANGED <<lockOwner, proc, envPolicy, diskFence, memFence, extRecovered, turnState, cliTarget, authThrowSeen, removeSeen>>
  /\ UNCHANGED violationVars

\* 1.5s coalesce timer fires -> flushBufferedChat -> runTurn -> engine.chat.
FlushBufferedChat ==
  /\ LockPlaneIdle
  /\ turnState = "buffered"
  /\ IF SenderAllowed THEN
       /\ turnState' = "running"
       /\ UNCHANGED revokedTurnExecuted
     ELSE IF BufferedTurnRechecksBeforeExec THEN
       /\ turnState' = "idle"
       /\ UNCHANGED revokedTurnExecuted
     ELSE
       /\ turnState' = "running"
       /\ revokedTurnExecuted' = TRUE
  /\ UNCHANGED <<
       lockOwner, proc, envPolicy, dataDirFile, diskFence, memFence,
       extRecovered, cliTarget, authThrowSeen, removeSeen,
       preWritePoison, staleFenceLockout, recoveryBlocked,
       revokedReplyDelivered, envOperatorLockedOut, removeThrewOnMissingAddedAt,
       authFailOpen, fenceBypassedByEnv
     >>

\* engine.chat finishes -> runTurn delivers reply via sendLongMessage / ctx.reply.
DeliverInFlightTurn ==
  /\ LockPlaneIdle
  /\ turnState = "running"
  /\ turnState' = "idle"
  /\ revokedReplyDelivered' =
       (revokedReplyDelivered \/ (~SenderAllowed /\ ~InFlightTurnRechecksBeforeReply))
  /\ UNCHANGED <<
       lockOwner, proc, envPolicy, dataDirFile, diskFence, memFence,
       extRecovered, cliTarget, authThrowSeen, removeSeen,
       preWritePoison, staleFenceLockout, recoveryBlocked, revokedTurnExecuted,
       envOperatorLockedOut, removeThrewOnMissingAddedAt,
       authFailOpen, fenceBypassedByEnv
     >>

\* ---------------------------------------------------------------- removeSender edge cases (ACC-7)

\* A valid allowed-senders.json exists omitting optional `addedAt` (allowed by validateSchema).
InstallLegacyFileWithoutAddedAt ==
  /\ LockPlaneIdle
  /\ turnState = "idle"
  /\ ~diskFence /\ ~memFence
  /\ envPolicy = "none"
  /\ dataDirFile = "allowed"
  /\ dataDirFile' = "no_added_at"
  /\ UNCHANGED <<lockOwner, proc, envPolicy, diskFence, memFence, extRecovered, turnState, cliTarget, authThrowSeen, removeSeen>>
  /\ UNCHANGED violationVars

\* removeSender runs when allowed-senders.json does not exist while CYCLING_COACH_OPERATOR_ID is set.
CliRemoveSenderWhenNoFile ==
  /\ LockPlaneIdle
  /\ turnState = "idle"
  /\ ~diskFence /\ ~memFence
  /\ envPolicy = "operator"
  /\ dataDirFile = "absent"
  /\ removeSeen' = TRUE
  /\ IF RemoveSenderSkipsWriteWhenNoFile THEN
       /\ UNCHANGED <<dataDirFile, envOperatorLockedOut>>
     ELSE
       \* Writes empty defaultPairingState() file, overriding CYCLING_COACH_OPERATOR_ID!
       /\ dataDirFile' = "empty_pairing"
       /\ envOperatorLockedOut' = TRUE
  /\ UNCHANGED <<
       lockOwner, proc, envPolicy, diskFence, memFence, extRecovered,
       turnState, cliTarget, authThrowSeen,
       preWritePoison, staleFenceLockout, recoveryBlocked, revokedTurnExecuted,
       revokedReplyDelivered, removeThrewOnMissingAddedAt,
       authFailOpen, fenceBypassedByEnv
     >>

\* removeSender runs on a schema-valid file omitting optional `addedAt`.
CliRemoveSenderWithoutAddedAt ==
  /\ LockPlaneIdle
  /\ turnState = "idle"
  /\ ~diskFence /\ ~memFence
  /\ dataDirFile = "no_added_at"
  /\ removeSeen' = TRUE
  /\ IF RemoveSenderGuardsOptionalAddedAt THEN
       /\ dataDirFile' = "empty_pairing"
       /\ UNCHANGED removeThrewOnMissingAddedAt
     ELSE
       \* Destructuring undefined current.addedAt throws TypeError.
       /\ removeThrewOnMissingAddedAt' = TRUE
       /\ UNCHANGED dataDirFile
  /\ UNCHANGED <<
       lockOwner, proc, envPolicy, diskFence, memFence, extRecovered,
       turnState, cliTarget, authThrowSeen,
       preWritePoison, staleFenceLockout, recoveryBlocked, revokedTurnExecuted,
       revokedReplyDelivered, envOperatorLockedOut,
       authFailOpen, fenceBypassedByEnv
     >>

\* ---------------------------------------------------------------- createAuthMiddleware fail-closed (Guard 8)

\* Inbound update triggers a throw inside loadAllowedSenders or evaluateAccess in createAuthMiddleware.
AuthMiddlewareLoadThrows ==
  /\ LockPlaneIdle
  /\ turnState = "idle"
  /\ envPolicy = "none"
  /\ ~diskFence /\ ~memFence
  /\ cliTarget = "none"
  /\ ~removeSeen
  /\ ~authThrowSeen
  /\ authThrowSeen' = TRUE
  /\ authFailOpen' = IF AuthMiddlewareCatchesAndFailsClosed THEN FALSE ELSE TRUE
  /\ UNCHANGED <<
       lockOwner, proc, envPolicy, dataDirFile, diskFence, memFence,
       extRecovered, turnState, cliTarget, removeSeen,
       preWritePoison, staleFenceLockout, recoveryBlocked, revokedTurnExecuted,
       revokedReplyDelivered, envOperatorLockedOut, removeThrewOnMissingAddedAt,
       fenceBypassedByEnv
     >>

Next ==
  \/ SeedDeadLock
  \/ LockLinkAttempt
  \/ LockCheckStale
  \/ LockUnlinkAfterEnoent
  \/ LockUnlinkStale
  \/ LockRetryLink
  \/ LockRelease
  \/ CliMutateAllowlist
  \/ SetupCaptureAllowlist
  \/ PublishFencePreWriteFail
  \/ PublishFenceCommitFail
  \/ ExternalProcessRecovers
  \/ ReadAllowlistAfterExternalRecovery
  \/ CorruptAllowlistFile
  \/ AttemptRecoveryOrReset
  \/ EvaluateAccessUnderFence
  \/ BufferChatMessage
  \/ RevokeSenderInDataDir
  \/ FlushBufferedChat
  \/ DeliverInFlightTurn
  \/ InstallLegacyFileWithoutAddedAt
  \/ CliRemoveSenderWhenNoFile
  \/ CliRemoveSenderWithoutAddedAt
  \/ AuthMiddlewareLoadThrows

Spec == Init /\ [][Next]_vars

\* ---------------------------------------------------------------- Invariants

\* Rule 1 (Finding ACC-1, CRITICAL):
\* Two concurrent processes must never enter withAllowedSendersLock's critical section simultaneously.
LockfileGuaranteesMutualExclusion ==
  ~(proc["p1"] = "cs" /\ proc["p2"] = "cs")

\* Rule 2 (Finding ACC-2, CRITICAL):
\* CLI add-sender/remove-sender/list-senders and setup operator capture must target config.dataDir,
\* never writing to hardcoded CONFIG_DIR while the runtime bot reads config.dataDir.
CliAndRuntimeShareAllowlistDir ==
  cliTarget /= "configDir"

\* Rule 3 (Finding ACC-3, HIGH):
\* Failing before .telegram-access-reset is durably written never poisons uncertainAccessFences,
\* external recovery clears the in-memory fence, and reset/recovery succeeds on corrupt or fenced state.
FenceOnlyActivatesAfterDurableWriteAndRecovers ==
  /\ ~preWritePoison
  /\ ~staleFenceLockout
  /\ ~recoveryBlocked

\* Rule 6 (guard; Finding ACC-6 fixed):
\* Once a sender is removed from the allowlist, a previously buffered or in-flight turn must not
\* execute engine.chat or deliver replies to the revoked sender.
RevokedSenderReceivesNoBufferedTurn ==
  /\ ~revokedTurnExecuted
  /\ ~revokedReplyDelivered

\* Rule 7 (Finding ACC-7, HIGH):
\* removeSender when no allowed-senders.json exists must not write an empty pairing file overriding
\* CYCLING_COACH_OPERATOR_ID, and removing from a file omitting optional addedAt must not throw.
RemoveSenderNeverLocksOutEnvOperator ==
  /\ ~envOperatorLockedOut
  /\ ~removeThrewOnMissingAddedAt

\* Rule 8 (Holding guard):
\* If loading the allowlist or evaluating access throws inside createAuthMiddleware,
\* the update is dropped and next() is never invoked.
AuthMiddlewareFailsClosed ==
  ~authFailOpen

\* Rule 9 (Holding guard):
\* While an access fence is active, loadAllowedSendersWithSource returns empty pairing state
\* even when CYCLING_COACH_DM_POLICY=open or CYCLING_COACH_OPERATOR_ID is set.
AccessFenceBeatsEnvOpenPolicy ==
  ~fenceBypassedByEnv

\* ---------------------------------------------------------------- Witnesses (must fail)

WitnessLockContentionReclaim ==
  ~(proc["p1"] = "retry" \/ proc["p2"] = "retry")

WitnessCliOrSetupMutates ==
  ~(cliTarget /= "none")

WitnessFenceExercised ==
  ~(diskFence /\ memFence)

WitnessTurnRunsAfterBuffer ==
  ~(turnState = "running")

WitnessRemoveSenderExercised ==
  ~removeSeen

WitnessAuthThrowHandled ==
  ~authThrowSeen

WitnessFenceCheckedWithEnv ==
  ~(FenceActive /\ envPolicy \in {"operator", "open"})

====
