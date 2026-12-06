------------------------- MODULE AttachmentsAndDraft -------------------------
(*
 * Desktop Chat attachment write ownership, busy UI button disabling,
 * debounced draft persistence vs completing submit, stale refresh revisions,
 * and reconnect draft-save retry gating.
 *
 * Mirrors:
 *   apps/desktop-renderer/src/chat/controller.ts
 *     - beginAttachmentWrite(), finishAttachmentWrite(), refreshAttachments()
 *     - mutateAttachment(), runNativeAttachmentAction(), submit()
 *     - draftSaver wiring (canRetryOnReconnect: () => activeSubmits === 0)
 *   apps/desktop-renderer/src/chat/failed-draft-save.ts
 *     - createAttachmentDraftSaver()
 *   apps/desktop-renderer/src/ui/chat/AttachmentPanel.tsx
 *     - ReadyPreview, AttachmentCard, AdmissionFailure action buttons
 *   apps/desktop-renderer/src/ui/chat/Composer.tsx
 *     - recordDraft() debounced draftSaveTimer.schedule(...)
 *)
EXTENDS Naturals

CONSTANTS
  SubmitMarksAttachmentBusy,              \* Finding AH-1 (FALSE in current code)
  AttachmentPanelDisablesButtonsWhileBusy,\* Finding AH-2 (FALSE in current code)
  DraftClearRespectsUnsavedDebouncedTyping,\* Finding AH-3 (FALSE in current code)
  RefreshChecksSurfaceRevision,           \* Holding guard 1 (TRUE in current code)
  ReconnectRetryChecksActiveSubmits       \* Holding guard 2 (TRUE in current code)

VARIABLES
  submitInFlight,                 \* "none" | "enqueue" | "slash_or_change"
  attachmentBusy,                 \* BOOLEAN: attachmentBusyTokens.size > 0
  attachmentMutationInFlight,     \* BOOLEAN: remove/retry/select/native action running
  refreshInFlight,                \* BOOLEAN: getChatAttachmentComposer RPC in flight
  refreshIsStale,                 \* BOOLEAN: a newer claimAttachmentSurface() occurred during refresh
  failedDraftSavePending,         \* BOOLEAN: draftSaver holds failed save awaiting reconnect
  unflushedNewTyping,             \* BOOLEAN: athlete typed new text within 300ms debounce window
  didCleanSubmit,                 \* BOOLEAN: witness for clean enqueue/slash submit
  didCleanAttachmentMutation,     \* BOOLEAN: witness for clean attachment mutation
  didCleanReconnectRetry,         \* BOOLEAN: witness for clean reconnect draft retry
  mutatedDuringSubmit,            \* BOOLEAN: AH-1 violated
  silentlyDroppedAttachmentClick, \* BOOLEAN: AH-2 violated
  wipedNewerTypedDraft,           \* BOOLEAN: AH-3 violated
  staleRefreshOverwroteWrite,     \* BOOLEAN: holding guard 1 violated
  reconnectClobberedActiveSubmit  \* BOOLEAN: holding guard 2 violated

vars == <<
  submitInFlight, attachmentBusy, attachmentMutationInFlight,
  refreshInFlight, refreshIsStale, failedDraftSavePending, unflushedNewTyping,
  didCleanSubmit, didCleanAttachmentMutation, didCleanReconnectRetry,
  mutatedDuringSubmit, silentlyDroppedAttachmentClick, wipedNewerTypedDraft,
  staleRefreshOverwroteWrite, reconnectClobberedActiveSubmit
>>

TypeOK ==
  /\ submitInFlight \in {"none", "enqueue", "slash_or_change"}
  /\ attachmentBusy \in BOOLEAN
  /\ attachmentMutationInFlight \in BOOLEAN
  /\ refreshInFlight \in BOOLEAN
  /\ refreshIsStale \in BOOLEAN
  /\ failedDraftSavePending \in BOOLEAN
  /\ unflushedNewTyping \in BOOLEAN
  /\ didCleanSubmit \in BOOLEAN
  /\ didCleanAttachmentMutation \in BOOLEAN
  /\ didCleanReconnectRetry \in BOOLEAN
  /\ mutatedDuringSubmit \in BOOLEAN
  /\ silentlyDroppedAttachmentClick \in BOOLEAN
  /\ wipedNewerTypedDraft \in BOOLEAN
  /\ staleRefreshOverwroteWrite \in BOOLEAN
  /\ reconnectClobberedActiveSubmit \in BOOLEAN

Init ==
  /\ submitInFlight = "none"
  /\ attachmentBusy = FALSE
  /\ attachmentMutationInFlight = FALSE
  /\ refreshInFlight = FALSE
  /\ refreshIsStale = FALSE
  /\ failedDraftSavePending = FALSE
  /\ unflushedNewTyping = FALSE
  /\ didCleanSubmit = FALSE
  /\ didCleanAttachmentMutation = FALSE
  /\ didCleanReconnectRetry = FALSE
  /\ mutatedDuringSubmit = FALSE
  /\ silentlyDroppedAttachmentClick = FALSE
  /\ wipedNewerTypedDraft = FALSE
  /\ staleRefreshOverwroteWrite = FALSE
  /\ reconnectClobberedActiveSubmit = FALSE

\* Start enqueueChatMessage submit (AH-1: beginAttachmentWrite(false) leaves attachmentBusy = FALSE)
StartEnqueueSubmit ==
  /\ submitInFlight = "none"
  /\ ~attachmentMutationInFlight
  /\ submitInFlight' = "enqueue"
  /\ attachmentBusy' = SubmitMarksAttachmentBusy
  /\ refreshIsStale' = (refreshIsStale \/ refreshInFlight)
  /\ UNCHANGED <<attachmentMutationInFlight, refreshInFlight, failedDraftSavePending,
                 unflushedNewTyping, didCleanSubmit, didCleanAttachmentMutation,
                 didCleanReconnectRetry, mutatedDuringSubmit,
                 silentlyDroppedAttachmentClick, wipedNewerTypedDraft,
                 staleRefreshOverwroteWrite, reconnectClobberedActiveSubmit>>

\* Complete enqueueChatMessage submit
FinishEnqueueSubmit ==
  /\ submitInFlight = "enqueue"
  /\ submitInFlight' = "none"
  /\ attachmentBusy' = attachmentMutationInFlight
  /\ didCleanSubmit' = TRUE
  /\ UNCHANGED <<attachmentMutationInFlight, refreshInFlight, refreshIsStale,
                 failedDraftSavePending, unflushedNewTyping,
                 didCleanAttachmentMutation, didCleanReconnectRetry,
                 mutatedDuringSubmit, silentlyDroppedAttachmentClick,
                 wipedNewerTypedDraft, staleRefreshOverwroteWrite,
                 reconnectClobberedActiveSubmit>>

\* Start /feedback, /plan, or text-routed plan-change submit (captures submittedTextRevision)
StartSlashOrPlanChangeSubmit ==
  /\ submitInFlight = "none"
  /\ ~attachmentMutationInFlight
  /\ ~unflushedNewTyping
  /\ submitInFlight' = "slash_or_change"
  /\ UNCHANGED <<attachmentBusy, attachmentMutationInFlight, refreshInFlight, refreshIsStale,
                 failedDraftSavePending, unflushedNewTyping, didCleanSubmit,
                 didCleanAttachmentMutation, didCleanReconnectRetry,
                 mutatedDuringSubmit, silentlyDroppedAttachmentClick,
                 wipedNewerTypedDraft, staleRefreshOverwroteWrite,
                 reconnectClobberedActiveSubmit>>

\* Athlete types new draft text during an in-flight submit (within 300ms debounce timer!)
TypeNewDraftWithinDebounceWindow ==
  /\ submitInFlight = "slash_or_change"
  /\ ~unflushedNewTyping
  /\ unflushedNewTyping' = TRUE
  /\ UNCHANGED <<submitInFlight, attachmentBusy, attachmentMutationInFlight,
                 refreshInFlight, refreshIsStale, failedDraftSavePending,
                 didCleanSubmit, didCleanAttachmentMutation, didCleanReconnectRetry,
                 mutatedDuringSubmit, silentlyDroppedAttachmentClick,
                 wipedNewerTypedDraft, staleRefreshOverwroteWrite,
                 reconnectClobberedActiveSubmit>>

\* AH-3: /feedback, /plan, or plan-change submit finishes and checks submittedTextRevision === draftSaver.revision()
FinishSlashOrPlanChangeSubmit ==
  /\ submitInFlight = "slash_or_change"
  /\ submitInFlight' = "none"
  /\ didCleanSubmit' = TRUE
  /\ IF unflushedNewTyping /\ ~DraftClearRespectsUnsavedDebouncedTyping
       THEN /\ wipedNewerTypedDraft' = TRUE
            /\ unflushedNewTyping' = FALSE
       ELSE /\ UNCHANGED wipedNewerTypedDraft
            /\ unflushedNewTyping' = FALSE
  /\ UNCHANGED <<attachmentBusy, attachmentMutationInFlight, refreshInFlight, refreshIsStale,
                 failedDraftSavePending, didCleanAttachmentMutation, didCleanReconnectRetry,
                 mutatedDuringSubmit, silentlyDroppedAttachmentClick,
                 staleRefreshOverwroteWrite, reconnectClobberedActiveSubmit>>

\* AH-1 & AH-2: Athlete clicks Remove / Retry / Select Workout / Choose File in AttachmentPanel
ClickAttachmentPanelAction ==
  /\ IF attachmentBusy
       THEN \* AH-2: Button is still clickable when AttachmentPanel does not disable on attachmentBusy
            /\ ~AttachmentPanelDisablesButtonsWhileBusy
            /\ silentlyDroppedAttachmentClick' = TRUE
            /\ UNCHANGED <<attachmentBusy, attachmentMutationInFlight, refreshIsStale,
                           mutatedDuringSubmit>>
       ELSE /\ ~attachmentMutationInFlight
            /\ attachmentBusy' = TRUE
            /\ attachmentMutationInFlight' = TRUE
            /\ refreshIsStale' = (refreshIsStale \/ refreshInFlight)
            /\ mutatedDuringSubmit' = (mutatedDuringSubmit \/ submitInFlight = "enqueue")
            /\ UNCHANGED silentlyDroppedAttachmentClick
  /\ UNCHANGED <<submitInFlight, refreshInFlight, failedDraftSavePending, unflushedNewTyping,
                 didCleanSubmit, didCleanAttachmentMutation, didCleanReconnectRetry,
                 wipedNewerTypedDraft, staleRefreshOverwroteWrite,
                 reconnectClobberedActiveSubmit>>

FinishAttachmentMutation ==
  /\ attachmentMutationInFlight
  /\ attachmentMutationInFlight' = FALSE
  /\ attachmentBusy' = (submitInFlight = "enqueue" /\ SubmitMarksAttachmentBusy)
  /\ didCleanAttachmentMutation' = TRUE
  /\ UNCHANGED <<submitInFlight, refreshInFlight, refreshIsStale, failedDraftSavePending,
                 unflushedNewTyping, didCleanSubmit, didCleanReconnectRetry,
                 mutatedDuringSubmit, silentlyDroppedAttachmentClick,
                 wipedNewerTypedDraft, staleRefreshOverwroteWrite,
                 reconnectClobberedActiveSubmit>>

\* Holding guard 1: refreshAttachments starts and finishes
StartAttachmentRefresh ==
  /\ ~refreshInFlight
  /\ refreshInFlight' = TRUE
  /\ refreshIsStale' = FALSE
  /\ UNCHANGED <<submitInFlight, attachmentBusy, attachmentMutationInFlight,
                 failedDraftSavePending, unflushedNewTyping, didCleanSubmit,
                 didCleanAttachmentMutation, didCleanReconnectRetry,
                 mutatedDuringSubmit, silentlyDroppedAttachmentClick,
                 wipedNewerTypedDraft, staleRefreshOverwroteWrite,
                 reconnectClobberedActiveSubmit>>

FinishAttachmentRefresh ==
  /\ refreshInFlight
  /\ refreshInFlight' = FALSE
  /\ refreshIsStale' = FALSE
  /\ staleRefreshOverwroteWrite' =
       (staleRefreshOverwroteWrite \/ (refreshIsStale /\ ~RefreshChecksSurfaceRevision))
  /\ UNCHANGED <<submitInFlight, attachmentBusy, attachmentMutationInFlight,
                 failedDraftSavePending, unflushedNewTyping, didCleanSubmit,
                 didCleanAttachmentMutation, didCleanReconnectRetry,
                 mutatedDuringSubmit, silentlyDroppedAttachmentClick,
                 wipedNewerTypedDraft, reconnectClobberedActiveSubmit>>

\* Holding guard 2: failed draft save waits for reconnect, then reconnect fires
RecordFailedDraftSave ==
  /\ ~failedDraftSavePending
  /\ failedDraftSavePending' = TRUE
  /\ UNCHANGED <<submitInFlight, attachmentBusy, attachmentMutationInFlight,
                 refreshInFlight, refreshIsStale, unflushedNewTyping,
                 didCleanSubmit, didCleanAttachmentMutation, didCleanReconnectRetry,
                 mutatedDuringSubmit, silentlyDroppedAttachmentClick,
                 wipedNewerTypedDraft, staleRefreshOverwroteWrite,
                 reconnectClobberedActiveSubmit>>

ReconnectTriggersDraftRetry ==
  /\ failedDraftSavePending
  /\ (ReconnectRetryChecksActiveSubmits => submitInFlight = "none")
  /\ failedDraftSavePending' = FALSE
  /\ didCleanReconnectRetry' = (didCleanReconnectRetry \/ submitInFlight = "none")
  /\ reconnectClobberedActiveSubmit' =
       (reconnectClobberedActiveSubmit \/ submitInFlight # "none")
  /\ UNCHANGED <<submitInFlight, attachmentBusy, attachmentMutationInFlight,
                 refreshInFlight, refreshIsStale, unflushedNewTyping,
                 didCleanSubmit, didCleanAttachmentMutation, mutatedDuringSubmit,
                 silentlyDroppedAttachmentClick, wipedNewerTypedDraft,
                 staleRefreshOverwroteWrite>>

Next ==
  \/ StartEnqueueSubmit
  \/ FinishEnqueueSubmit
  \/ StartSlashOrPlanChangeSubmit
  \/ TypeNewDraftWithinDebounceWindow
  \/ FinishSlashOrPlanChangeSubmit
  \/ ClickAttachmentPanelAction
  \/ FinishAttachmentMutation
  \/ StartAttachmentRefresh
  \/ FinishAttachmentRefresh
  \/ RecordFailedDraftSave
  \/ ReconnectTriggersDraftRetry

Spec == Init /\ [][Next]_vars

\* --- Holding invariants ---
StaleAttachmentRefreshNeverOverwritesNewerWrite == ~staleRefreshOverwroteWrite
ReconnectRetryNeverClobbersActiveSubmit == ~reconnectClobberedActiveSubmit

\* --- Finding invariants ---
AttachmentMutationsNeverOverlapSubmit == ~mutatedDuringSubmit
EnabledAttachmentActionNeverSilentlyDropped == ~silentlyDroppedAttachmentClick
CompletingSubmitNeverWipesNewerTypedDraft == ~wipedNewerTypedDraft

\* --- Witness invariants ---
WitnessCleanSubmit == ~didCleanSubmit
WitnessCleanAttachmentMutation == ~didCleanAttachmentMutation
WitnessCleanReconnectRetry == ~didCleanReconnectRetry
WitnessStaleRefreshWindow == ~(refreshInFlight /\ refreshIsStale)
=============================================================================
