---- MODULE ChannelApprovalHandshake ----
EXTENDS Naturals

\* Channel review delivery, blocked-notice spam/dismissal, /start session reset
\* coupling (WorkoutChangeSets + ConfirmationGate), and Terminal readline
\* control arming & conversational reply handling.
\*
\* Code anchors (sync commit d1cb24ad0):
\*   - packages/core/src/workout-change-sets/service.ts: review, acknowledgeDelivery, resolve, discard
\*   - packages/core/src/channels/workout-approval.ts: deliverWorkoutReview, createTerminalWorkoutApproval
\*   - packages/core/src/channels/telegram.ts: runTurn, presentWorkoutReview, /start, wc:, cg:
\*   - packages/core/src/run-binary.ts: terminalWorkoutApproval, readline line handler, _promptProposalConfirm
\*   - packages/core/src/agent/confirmation-gate.ts: ConfirmationGate (clear)
\*   - packages/engine/src/agent/coach-agent.ts: resetSession

CONSTANTS
  BlockedReviewDeliveredOnce,      \* service.ts review/acknowledgeDelivery: non-redisplay review stops re-emitting blocked notice
  BlockedHasCancelPath,            \* service.ts review/acknowledgeDelivery/resolve: blocked proposal offers a cancel/dismiss path
  ResetClearsWorkoutApprovals,     \* telegram.ts /start or coach-agent.ts resetSession: clears pending WorkoutChangeSets
  ResetClearsConfirmationGate,     \* telegram.ts /start or coach-agent.ts resetSession: clears pending ConfirmationGate proposals
  TerminalRejectsBareYesNo,        \* workout-approval.ts createTerminalWorkoutApproval.handle: ignores bare y/yes/n/no replies
  TerminalPresentClearsStaleControl \* workout-approval.ts createTerminalWorkoutApproval.present: clears stale control on non-armed review

VARIABLES
  channel,             \* "telegram" | "terminal" (chosen at Init)
  convEpoch,           \* 1 (initial conversation) | 2 (after /start resetSession)
  wcsState,            \* "none" | "review-ready" | "awaiting-approval" | "blocked" | "abandoned" | "completed" | "canceled"
  wcsEpoch,            \* 0 (none) | 1 | 2 conversation epoch that created the WorkoutChangeSets proposal
  blockedDelivered,    \* TRUE once the blocked notice has already been sent to the athlete
  cgPending,           \* TRUE while ConfirmationGate holds an active proposal for this chat
  cgEpoch,             \* 0 (none) | 1 | 2 conversation epoch that created the ConfirmationGate proposal
  termControl,         \* "none" | "armed" for Terminal's local `control` closure variable
  terminalYesNoTested, \* TRUE once the athlete sent a conversational "yes"/"no" while Terminal approval was armed
  fault                \* "none" or the specific violation triggered on the immediately preceding step

vars == <<
  channel, convEpoch, wcsState, wcsEpoch, blockedDelivered,
  cgPending, cgEpoch, termControl, terminalYesNoTested, fault
>>

Channels == {"telegram", "terminal"}
WcsStates == {"none", "review-ready", "awaiting-approval", "blocked", "abandoned", "completed", "canceled"}
Controls == {"none", "armed"}
Faults == {
  "none", "blocked-spam", "blocked-trapped", "stale-after-reset",
  "reply-hijacked", "stale-control-hijack"
}

TypeOK ==
  /\ channel \in Channels
  /\ convEpoch \in {1, 2}
  /\ wcsState \in WcsStates
  /\ wcsEpoch \in {0, 1, 2}
  /\ blockedDelivered \in BOOLEAN
  /\ cgPending \in BOOLEAN
  /\ cgEpoch \in {0, 1, 2}
  /\ termControl \in Controls
  /\ terminalYesNoTested \in BOOLEAN
  /\ fault \in Faults

Init ==
  /\ channel \in Channels
  /\ convEpoch = 1
  /\ wcsState = "none"
  /\ wcsEpoch = 0
  /\ blockedDelivered = FALSE
  /\ cgPending = FALSE
  /\ cgEpoch = 0
  /\ termControl = "none"
  /\ terminalYesNoTested = FALSE
  /\ fault = "none"

\* Coach finishes a turn with a committed workout proposal (review-ready).
CoachProposesWorkouts ==
  /\ wcsState = "none"
  /\ wcsState' = "review-ready"
  /\ wcsEpoch' = convEpoch
  /\ blockedDelivered' = FALSE
  /\ fault' = "none"
  /\ UNCHANGED <<channel, convEpoch, cgPending, cgEpoch, termControl, terminalYesNoTested>>

\* deliverWorkoutReview() delivers review-ready -> acknowledgeDelivery() arms inline buttons / Terminal control
\* (workout-approval.ts:20-46, telegram.ts:454-496, run-binary.ts:720).
DeliverPendingReview ==
  /\ wcsState = "review-ready"
  /\ wcsState' = "awaiting-approval"
  /\ termControl' = IF channel = "terminal" THEN "armed" ELSE termControl
  /\ fault' = "none"
  /\ UNCHANGED <<channel, convEpoch, wcsEpoch, blockedDelivered, cgPending, cgEpoch, terminalYesNoTested>>

\* Athlete approves via Telegram wc:approve or Terminal approve, and preflight() blocks the proposal
\* (service.ts:646-658, telegram.ts:975-984, workout-approval.ts:91-99).
ApproveHitsPreflightBlock ==
  /\ wcsState = "awaiting-approval"
  /\ (channel = "telegram" \/ termControl = "armed")
  /\ wcsState' = "blocked"
  /\ blockedDelivered' = TRUE
  /\ termControl' = IF channel = "terminal" THEN "none" ELSE termControl
  /\ fault' = "none"
  /\ UNCHANGED <<channel, convEpoch, wcsEpoch, cgPending, cgEpoch, terminalYesNoTested>>

\* Subsequent unrelated chat turn completes and runs presentWorkoutReview() + confirmations.peek()
\* (telegram.ts:427-446, run-binary.ts:719-720, service.ts:517-522).
UnrelatedChatTurn ==
  /\ wcsState /= "review-ready"
  /\ LET
       spamsBlocked == wcsState = "blocked" /\ blockedDelivered /\ ~BlockedReviewDeliveredOnce
       repromptsStaleCg == channel = "telegram" /\ cgPending /\ cgEpoch < convEpoch
       leaksStaleWcs == wcsState \in {"awaiting-approval", "blocked"} /\ wcsEpoch < convEpoch
     IN
       /\ (spamsBlocked \/ repromptsStaleCg \/ leaksStaleWcs)
       /\ fault' = IF spamsBlocked
                   THEN "blocked-spam"
                   ELSE "stale-after-reset"
  /\ UNCHANGED <<
       channel, convEpoch, wcsState, wcsEpoch, blockedDelivered,
       cgPending, cgEpoch, termControl, terminalYesNoTested
     >>

\* Athlete attempts to dismiss or cancel a blocked workout proposal without invoking the LLM
\* (service.ts:517-522, 593-610).
AthleteDismissesBlocked ==
  /\ wcsState = "blocked"
  /\ IF BlockedHasCancelPath
     THEN
       /\ wcsState' = "canceled"
       /\ wcsEpoch' = 0
       /\ blockedDelivered' = FALSE
       /\ fault' = "none"
     ELSE
       /\ fault' = "blocked-trapped"
       /\ UNCHANGED <<wcsState, wcsEpoch, blockedDelivered>>
  /\ UNCHANGED <<channel, convEpoch, cgPending, cgEpoch, termControl, terminalYesNoTested>>

\* Coach proposes a ConfirmationGate-gated tool (e.g. plan_save) in Telegram
\* (confirmation-gate.ts:54-67, telegram.ts:428-446).
CoachProposesGatedTool ==
  /\ channel = "telegram"
  /\ ~cgPending
  /\ cgPending' = TRUE
  /\ cgEpoch' = convEpoch
  /\ fault' = "none"
  /\ UNCHANGED <<channel, convEpoch, wcsState, wcsEpoch, blockedDelivered, termControl, terminalYesNoTested>>

\* Athlete starts a new conversation with /start -> engine.resetSession()
\* (telegram.ts:604-634, coach-agent.ts:2083-2114). /start runs in dispatch(), but
\* resetSession, workoutApprovals.discard and confirmations.clear share one
\* engine-start slot, and wc:/cg: taps queue behind it (desktop: per-chat FIFO
\* reservations), so a later tap never runs between the reset and the clear.
StartNewConversation ==
  /\ channel = "telegram"
  /\ convEpoch = 1
  /\ (wcsState \in {"review-ready", "awaiting-approval", "blocked"} \/ cgPending)
  /\ convEpoch' = 2
  /\ IF ResetClearsWorkoutApprovals
     THEN
       /\ wcsState' = IF wcsState \in {"review-ready", "awaiting-approval", "blocked"}
                      THEN "canceled"
                      ELSE wcsState
       /\ wcsEpoch' = 0
       /\ blockedDelivered' = FALSE
     ELSE
       UNCHANGED <<wcsState, wcsEpoch, blockedDelivered>>
  /\ IF ResetClearsConfirmationGate
     THEN
       /\ cgPending' = FALSE
       /\ cgEpoch' = 0
     ELSE
       UNCHANGED <<cgPending, cgEpoch>>
  /\ fault' = "none"
  /\ UNCHANGED <<channel, termControl, terminalYesNoTested>>

\* Athlete clicks a stale wc:approve inline button from conversation 1 after /start (telegram.ts:970-1007).
ClickOldWorkoutButtonAfterReset ==
  /\ channel = "telegram"
  /\ convEpoch = 2
  /\ wcsState = "awaiting-approval"
  /\ wcsEpoch = 1
  /\ wcsState' = "completed"
  /\ fault' = "stale-after-reset"
  /\ UNCHANGED <<channel, convEpoch, wcsEpoch, blockedDelivered, cgPending, cgEpoch, termControl, terminalYesNoTested>>

\* Athlete clicks a stale cg:y inline button from conversation 1 after /start (telegram.ts:1009-1043).
ClickOldConfirmButtonAfterReset ==
  /\ channel = "telegram"
  /\ convEpoch = 2
  /\ cgPending
  /\ cgEpoch = 1
  /\ cgPending' = FALSE
  /\ cgEpoch' = 0
  /\ fault' = "stale-after-reset"
  /\ UNCHANGED <<channel, convEpoch, wcsState, wcsEpoch, blockedDelivered, termControl, terminalYesNoTested>>

\* In CLI mode, a revision turn fails while Terminal has an armed control, leaving the set abandoned
\* (run-binary.ts:704-720, service.ts:490-502).
RevisionFailsInTerminal ==
  /\ channel = "terminal"
  /\ wcsState = "awaiting-approval"
  /\ termControl = "armed"
  /\ wcsState' = "abandoned"
  /\ fault' = "none"
  /\ UNCHANGED <<channel, convEpoch, wcsEpoch, blockedDelivered, cgPending, cgEpoch, termControl, terminalYesNoTested>>

\* terminalWorkoutApproval.present() delivers the abandoned notice (acknowledgeDelivery returns null,
\* so controls callback never runs; workout-approval.ts:54-72).
DeliverAbandonedInTerminal ==
  /\ channel = "terminal"
  /\ wcsState = "abandoned"
  /\ wcsState' = "none"
  /\ wcsEpoch' = 0
  /\ termControl' = IF TerminalPresentClearsStaleControl THEN "none" ELSE termControl
  /\ fault' = "none"
  /\ UNCHANGED <<channel, convEpoch, blockedDelivered, cgPending, cgEpoch, terminalYesNoTested>>

\* In CLI mode with an armed Terminal approval, athlete types conversational "yes" or "no" in reply to coach
\* (run-binary.ts:695, workout-approval.ts:75-101).
TerminalConversationalYesNo ==
  /\ channel = "terminal"
  /\ termControl = "armed"
  /\ wcsState = "awaiting-approval"
  /\ ~terminalYesNoTested
  /\ terminalYesNoTested' = TRUE
  /\ IF TerminalRejectsBareYesNo
     THEN
       /\ fault' = "none"
       /\ UNCHANGED <<wcsState, termControl>>
     ELSE
       /\ wcsState' = "completed"
       /\ termControl' = "none"
       /\ fault' = "reply-hijacked"
  /\ UNCHANGED <<channel, convEpoch, wcsEpoch, blockedDelivered, cgPending, cgEpoch>>

\* In CLI mode, athlete types a message after the set was abandoned, but stale `control` still intercepts it
\* (workout-approval.ts:75-101).
TerminalInputHitsStaleControl ==
  /\ channel = "terminal"
  /\ termControl = "armed"
  /\ wcsState = "none"
  /\ termControl' = "none"
  /\ fault' = "stale-control-hijack"
  /\ UNCHANGED <<channel, convEpoch, wcsState, wcsEpoch, blockedDelivered, cgPending, cgEpoch, terminalYesNoTested>>

\* Normal happy-path explicit approval or cancellation in the active conversation.
ResolveNormally ==
  /\ wcsState = "awaiting-approval"
  /\ wcsEpoch = convEpoch
  /\ (channel = "telegram" \/ termControl = "armed")
  /\ \E next \in {"completed", "canceled"} :
       /\ wcsState' = next
       /\ termControl' = IF channel = "terminal" THEN "none" ELSE termControl
       /\ fault' = "none"
  /\ UNCHANGED <<channel, convEpoch, wcsEpoch, blockedDelivered, cgPending, cgEpoch, terminalYesNoTested>>

\* Normal happy-path confirmation or cancellation of a current-conversation ConfirmationGate proposal.
ResolveGatedNormally ==
  /\ channel = "telegram"
  /\ cgPending
  /\ cgEpoch = convEpoch
  /\ cgPending' = FALSE
  /\ cgEpoch' = 0
  /\ fault' = "none"
  /\ UNCHANGED <<channel, convEpoch, wcsState, wcsEpoch, blockedDelivered, termControl, terminalYesNoTested>>

\* Terminal stuttering step once no approval or confirmation remains active.
Done ==
  /\ wcsState \in {"none", "completed", "canceled"}
  /\ ~cgPending
  /\ termControl = "none"
  /\ UNCHANGED vars

Next ==
  \/ CoachProposesWorkouts
  \/ DeliverPendingReview
  \/ ApproveHitsPreflightBlock
  \/ UnrelatedChatTurn
  \/ AthleteDismissesBlocked
  \/ CoachProposesGatedTool
  \/ StartNewConversation
  \/ ClickOldWorkoutButtonAfterReset
  \/ ClickOldConfirmButtonAfterReset
  \/ RevisionFailsInTerminal
  \/ DeliverAbandonedInTerminal
  \/ TerminalConversationalYesNo
  \/ TerminalInputHitsStaleControl
  \/ ResolveNormally
  \/ ResolveGatedNormally
  \/ Done

Spec == Init /\ [][Next]_vars

\* ---------------------------------------------------------------- Invariants

\* Regression guard (WCS-3, HIGH, fixed):
\* A blocked proposal must offer a dismissal/cancel path and must not re-emit its
\* blocked notice on every subsequent unrelated chat reply.
BlockedStateDoesNotTrapOrSpamChat ==
  fault \notin {"blocked-spam", "blocked-trapped"}

\* Regression guard (WCS-4, HIGH, fixed):
\* Starting a new conversation (/start / resetSession) must clear or cancel stale
\* pending WorkoutChangeSets and ConfirmationGate proposals from the old conversation.
SessionResetClearsPendingApprovals ==
  /\ fault /= "stale-after-reset"
  /\ ~(convEpoch = 2 /\ wcsState \in {"review-ready", "awaiting-approval", "blocked"} /\ wcsEpoch = 1)
  /\ ~(convEpoch = 2 /\ cgPending /\ cgEpoch = 1)

\* Regression guard (WCS-8, HIGH, fixed):
\* Terminal approval clears stale control when a set is abandoned/changed and never
\* treats bare conversational "yes"/"no" replies as immediate calendar execution.
TerminalApprovalNeverHijacksReply ==
  /\ fault \notin {"reply-hijacked", "stale-control-hijack"}
  /\ ~(channel = "terminal" /\ termControl = "armed" /\ wcsState = "none")

\* ---------------------------------------------------------------- Witnesses (must fail)

WitnessBlockedDelivered ==
  ~(wcsState = "blocked" /\ blockedDelivered)

WitnessResetAfterProposal ==
  ~(convEpoch = 2)

WitnessTerminalYesNoTested ==
  ~terminalYesNoTested

====
