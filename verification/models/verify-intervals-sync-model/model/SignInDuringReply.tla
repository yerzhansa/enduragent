-------------------------- MODULE SignInDuringReply --------------------------
(***************************************************************************)
(* An intervals.icu sign-in, or a Disconnect, that reaches the coach while *)
(* a reply runs. The coach refuses it at once. The app sends a refused     *)
(* sign-in again until it works, and Settings shows how that goes. A       *)
(* refused Disconnect is over: the athlete has to press it again.          *)
(*                                                                         *)
(* The app hands a sign-in to the coach on three ways: the saved one at    *)
(* the app start, a new one of the athlete, and the saved one after the    *)
(* coach process restarted. Each needs the retry. Another part of the app  *)
(* can send a sign-in that did not work yet at any time.                   *)
(*                                                                         *)
(* A new sign-in comes with an approval: the coach's check whose key it    *)
(* is. The coach refuses a sign-in during a reply before it reads the      *)
(* approval, so the tries after the reply have none. They need a new one   *)
(* when intervals.icu refuses the saved athlete ID.                        *)
(*                                                                         *)
(* Each CONSTANT is one fact about the code; scripts/check.ts reads it     *)
(* from the code before it runs TLC. SwapLanes.tla in verify-coach-change  *)
(* checks why the coach may not let these requests wait for the reply.     *)
(***************************************************************************)
EXTENDS Naturals

CONSTANTS
    \* main index.ts: the vault's reapplyCredential goes through signInRetry.
    WatchesSavedSend,
    \* main index.ts: the vault's applyCredential goes through signInRetry.
    WatchesNewSend,
    \* main successor-credential-vault.ts: so does the send after a restart.
    WatchesRestartSend,
    \* intervals-sign-in-retry.ts: a "busy-replying" refusal is tried again.
    TriesAfterReply,
    \* intervals-sign-in-retry.ts: the tries after a reply have a time limit.
    WaitHasLimit,
    \* intervals-sign-in-retry.ts: a sign-in that lost its approval to a reply and
    \* is refused afterwards is checked again and sent with the new approval.
    ChecksAgain,
    \* main tells the window when a try ends the wait or works, and the window reads
    \* again.
    TellsWindow,
    \* intervals-sign-in-retry.ts: the same after a send by another part of the app.
    TellsOfAnySend,
    \* main index.ts: the vault's clearCredential goes through signInRetry.
    TriesDisconnectAgain

\* Bounds. Each actor acts at most this often in one behavior.
MaxReplies == 2
MaxSignIns == 2      \* Connect or Sign in again
MaxDisconnects == 2
MaxRestarts == 1
MaxFlips == 2        \* network changes
MaxOtherSends == 1   \* sends by another part of the app

VARIABLES
    replying,      \* the coach runs a reply (runtime-bundle.ts runningTurns)
    endless,       \* the replies of this behavior do not end by themselves
    network,       \* "up" | "down": the coach asks intervals.icu whose key it is
    coachKey,      \* the key in the coach's runtime config: "none" | "old" | "saved".
                   \* "old" is the key from before a new sign-in that did not work yet
    saved,         \* the sign-in is on the computer
    athleteIdWorks, \* intervals.icu accepts the athlete ID of the coach's settings. A
                   \* sign-in that works with an approval replaces one that it refuses
    approvalLost,  \* a reply refused the sign-in, and no send has worked since
    vault,         \* main's state of the slot: "none" | "active" | "failed"
    plan,          \* the retry: "none" | "after-reply" | "slow"
    coach,         \* "ready" | "restarting" | "sent": the saved sign-in went to
                   \* the new process, main has not taken over the result yet
    successor,     \* that result: "none" | "active" | "failed"
    window,        \* "closed" until the start has handed the sign-in over
    row,           \* what Settings shows: "none" | "completing" | "connected"
                   \* | "not-working"
    told,          \* main's message is on its way to the window
    disc,          \* the last Disconnect: "none" | "refused" | "removed"
    replies, signIns, disconnects, restarts, flips, otherSends

vars == <<replying, endless, network, coachKey, saved, athleteIdWorks, approvalLost, vault, plan,
          coach, successor, window, row, told, disc, replies, signIns, disconnects, restarts, flips,
          otherSends>>

approval == <<athleteIdWorks, approvalLost>>
bounds == <<replies, signIns, disconnects, restarts, flips, otherSends>>

-----------------------------------------------------------------------------
(* Helpers *)

\* The coach's answer to a sign-in. composition.ts refuseWhileReplying, then the
\* owner check of applyRuntimeConfig, which needs the network, and an athlete ID that
\* works or an approval. The same key again changes nothing and works.
Answer(approved) ==
    IF coachKey = "saved" THEN "works"
    ELSE IF replying THEN "met-reply"
    ELSE IF network = "up" /\ (athleteIdWorks \/ approved) THEN "works" ELSE "failed"

\* A send through signInRetry.observe(). withNewApproval() checks the key again only
\* when a reply took the approval, and a check with no network gives no answer, so the
\* next try checks again. The model leaves out a key of another account: its check
\* gives no approval (composition.ts verifyIntervalsCredential). A reply that starts
\* between the check and the second send is the same as one that starts before the try.
CheckedAnswer == Answer(ChecksAgain /\ approvalLost)

\* intervals-sign-in-retry.ts firstPlan(), after a send that the retry watches.
FirstPlan(watched, answer) ==
    IF ~watched THEN plan
    ELSE CASE answer = "works" -> "none"
           [] answer = "failed" -> "slow"
           [] answer = "met-reply" -> IF TriesAfterReply THEN "after-reply" ELSE "none"

\* watch() and follow(): a reply takes the approval, and a send that works needs none
\* any more. The coach saves the athlete ID that the approval was given for.
ApprovalAfter(answer) ==
    /\ athleteIdWorks' = (athleteIdWorks \/ answer = "works")
    /\ approvalLost' = CASE answer = "works" -> FALSE
                         [] answer = "met-reply" -> TRUE
                         [] answer = "failed" -> approvalLost

KeyAfter(answer) == IF answer = "works" THEN "saved" ELSE coachKey
StateAfter(answer) == IF answer = "works" THEN "active" ELSE "failed"

\* intervals-waiting-status.ts shownRuntimeState(), and TrainingRow.tsx.
Shown(state, next) ==
    CASE state = "none" -> "none"
      [] state = "active" -> "connected"
      [] state = "failed" -> IF next = "after-reply" THEN "completing" ELSE "not-working"

-----------------------------------------------------------------------------
(* The coach's replies and the network *)

\* A message of the athlete, or one that waited in the queue of the last process.
ReplyStarts ==
    /\ ~replying /\ replies > 0
    /\ replying' = TRUE
    /\ replies' = replies - 1
    /\ UNCHANGED <<endless, network, coachKey, saved, approval, vault, plan, coach, successor, window,
                   row, told, disc, signIns, disconnects, restarts, flips, otherSends>>

ReplyEnds ==
    /\ replying /\ ~endless
    /\ replying' = FALSE
    /\ UNCHANGED <<endless, network, coachKey, saved, approval, vault, plan, coach, successor, window,
                   row, told, disc, bounds>>

NetworkChanges ==
    /\ flips > 0
    /\ flips' = flips - 1
    /\ network' = IF network = "up" THEN "down" ELSE "up"
    /\ UNCHANGED <<replying, endless, coachKey, saved, approval, vault, plan, coach, successor,
                   window, row, told, disc, replies, signIns, disconnects, restarts, otherSends>>

-----------------------------------------------------------------------------
(* The three ways a sign-in reaches the coach *)

\* index.ts: freeCoach.prepareStartup(vault) -> vault.reapplyConfigured() ->
\* reapplyCredential, before the window opens and reads the state.
AppStarts ==
    /\ window = "closed"
    /\ window' = "open"
    /\ IF saved
       THEN /\ coachKey' = KeyAfter(CheckedAnswer)
            /\ vault' = StateAfter(CheckedAnswer)
            /\ plan' = FirstPlan(WatchesSavedSend, CheckedAnswer)
            /\ ApprovalAfter(CheckedAnswer)
       ELSE UNCHANGED <<coachKey, approval, vault, plan>>
    /\ row' = Shown(vault', plan')
    /\ UNCHANGED <<replying, endless, network, saved, coach, successor, told, disc, bounds>>

\* Settings: intervals-ipc.ts sign-in -> vault.writeCredential -> applyCredential.
\* A sign-in refused with "busy-replying" stays saved (intervals-slot-rules.ts
\* isSentAgainAfterReply). The key is a new one, so the coach's old key does not
\* answer for it. It comes with an approval, so the athlete ID does not matter here.
\* The answer carries the state, so the row follows at once.
AthleteSignsIn ==
    /\ window = "open" /\ coach = "ready" /\ signIns > 0
    /\ signIns' = signIns - 1
    /\ LET answer == IF replying THEN "met-reply"
                     ELSE IF network = "up" THEN "works" ELSE "failed" IN
       /\ saved' = TRUE
       /\ coachKey' = IF answer = "works" THEN "saved"
                       ELSE IF coachKey = "none" THEN "none" ELSE "old"
       /\ vault' = StateAfter(answer)
       /\ plan' = FirstPlan(WatchesNewSend, answer)
       /\ ApprovalAfter(answer)
    /\ row' = Shown(vault', plan')
    /\ disc' = "none"
    /\ UNCHANGED <<replying, endless, network, coach, successor, window, told, replies, disconnects,
                   restarts, flips, otherSends>>

\* The coach process ends and a new one starts with no key. index.ts
\* publishLifecycle marks the slot failed until the new process is ready.
CoachRestarts ==
    /\ window = "open" /\ coach = "ready" /\ restarts > 0
    /\ restarts' = restarts - 1
    /\ coach' = "restarting"
    /\ replying' = FALSE
    /\ coachKey' = "none"
    /\ vault' = IF saved THEN "failed" ELSE "none"
    /\ UNCHANGED <<endless, network, saved, approval, plan, successor, window, row, told, disc,
                   replies, signIns, disconnects, flips, otherSends>>

\* index.ts reapplyCredentials -> the successor vault's reapplyConfigured(). This send
\* is a first send, which does not check the key again. A later try does.
SavedSignInMeetsNewCoach ==
    /\ coach = "restarting"
    /\ coach' = "sent"
    /\ IF saved
       THEN /\ coachKey' = KeyAfter(Answer(FALSE))
            /\ successor' = StateAfter(Answer(FALSE))
            /\ plan' = FirstPlan(WatchesRestartSend, Answer(FALSE))
            /\ ApprovalAfter(Answer(FALSE))
       ELSE UNCHANGED <<coachKey, approval, successor, plan>>
    /\ UNCHANGED <<replying, endless, network, saved, vault, window, row, told, disc, bounds>>

\* index.ts onReady: replaceCredentialRuntimeStates, then the message to the window.
MainTakesOverResult ==
    /\ coach = "sent"
    /\ coach' = "ready"
    /\ vault' = successor
    /\ successor' = "none"
    /\ told' = (told \/ TellsWindow)
    /\ UNCHANGED <<replying, endless, network, coachKey, saved, approval, plan, window, row, disc,
                   bounds>>

-----------------------------------------------------------------------------
(* The retry: intervals-sign-in-retry.ts fire() -> vault.retryFailed() *)

\* What a try does with the plan and the vault. A try reads the saved sign-in
\* under the vault's lock, so one that was removed is not sent.
Try(answer, next) ==
    /\ coachKey' = KeyAfter(answer)
    /\ vault' = StateAfter(answer)
    /\ plan' = next
    /\ ApprovalAfter(answer)
    /\ told' = (told \/ (TellsWindow /\ (answer = "works"
                                          \/ (plan = "after-reply" /\ next # "after-reply"))))
    /\ UNCHANGED <<replying, endless, network, saved, coach, successor, window, row, disc, bounds>>

CanTry == window = "open" /\ coach = "ready" /\ vault = "failed" /\ saved

\* Every 5 s. While the reply runs the coach refuses it again and the plan stays,
\* so the model leaves that try out. After the reply the key works, or it does not
\* for another reason and the slow schedule takes over.
TryAfterReply ==
    /\ plan = "after-reply" /\ CanTry /\ ~replying
    /\ Try(CheckedAnswer, IF CheckedAnswer = "works" THEN "none" ELSE "slow")

\* 10 minutes of "busy-replying": nextPlan() goes to the slow schedule.
WaitLimitPasses ==
    /\ WaitHasLimit
    /\ plan = "after-reply" /\ CanTry /\ replying
    /\ Try("met-reply", "slow")

\* 15 s, 60 s and on, and only online. A try that fails is planned again, so the
\* model leaves it out.
SlowTryWorks ==
    /\ plan = "slow" /\ CanTry /\ CheckedAnswer = "works"
    /\ Try("works", "none")

\* A try while the coach restarts: onReadyCoach throws, so it counts as failed and
\* main keeps "failed" at the takeover (credentialRuntimeRevisions). The slow
\* schedule goes on.
TryDuringRestart ==
    /\ plan # "none" /\ window = "open" /\ coach \in {"restarting", "sent"} /\ saved
    /\ plan' = "slow"
    /\ successor' = IF coach = "sent" THEN "failed" ELSE successor
    /\ told' = (told \/ (TellsWindow /\ plan = "after-reply"))
    /\ UNCHANGED <<replying, endless, network, coachKey, saved, approval, vault, coach, window, row,
                   disc, bounds>>

\* The sign-in was removed while a try was planned.
TryFindsNothing ==
    /\ plan # "none" /\ window = "open" /\ ~saved
    /\ plan' = "none"
    /\ approvalLost' = FALSE
    /\ told' = (told \/ (TellsWindow /\ plan = "after-reply"))
    /\ UNCHANGED <<replying, endless, network, coachKey, saved, athleteIdWorks, vault, coach,
                   successor, window, row, disc, bounds>>

\* "Retry saved keys": onboarding-ipc.ts -> vault.retryFailed(), then the statuses.
\* It goes through observe(), so it starts the retry afresh: a new wait while a reply
\* runs, or the first delay of the slow schedule.
AthleteRetries ==
    /\ CanTry /\ row = "not-working"
    /\ coachKey' = KeyAfter(CheckedAnswer)
    /\ vault' = StateAfter(CheckedAnswer)
    /\ plan' = FirstPlan(WatchesSavedSend, CheckedAnswer)
    /\ ApprovalAfter(CheckedAnswer)
    /\ row' = Shown(vault', plan')
    /\ UNCHANGED <<replying, endless, network, saved, coach, successor, window, told, disc, bounds>>

\* free-coach/flows.ts repairVaultState() -> vault.retryFailed(), after a sign-in to the
\* free coach. It goes through observe() too, but its answer does not reach the window:
\* only settle() can tell it.
AnotherPartSends ==
    /\ CanTry /\ otherSends > 0
    /\ otherSends' = otherSends - 1
    /\ coachKey' = KeyAfter(CheckedAnswer)
    /\ vault' = StateAfter(CheckedAnswer)
    /\ plan' = FirstPlan(WatchesSavedSend, CheckedAnswer)
    /\ ApprovalAfter(CheckedAnswer)
    /\ told' = (told \/ (TellsOfAnySend
                          /\ \/ plan = "after-reply" /\ plan' # "after-reply"
                             \/ plan # "none" /\ CheckedAnswer = "works"))
    /\ UNCHANGED <<replying, endless, network, saved, coach, successor, window, row, disc, replies,
                   signIns, disconnects, restarts, flips>>

\* boot.ts onIntervalsSignInSettled -> refreshSignInStatus. A read that comes at a
\* busy moment is caught up (timing.ts createCatchUpRead). The window also reads
\* when it gets the focus; the model leaves that out, so nobody has to do it.
WindowReadsAgain ==
    /\ told
    /\ told' = FALSE
    /\ row' = Shown(vault, plan)
    /\ UNCHANGED <<replying, endless, network, coachKey, saved, approval, vault, plan, coach,
                   successor, window, disc, bounds>>

-----------------------------------------------------------------------------
(* Disconnect: vault.deleteCredential -> clearCredential *)

\* While a reply runs and the coach holds a key, it refuses, and the vault keeps the
\* sign-in. With no key in the coach there is nothing to clear, so the vault removes
\* the file at once. The answer carries the state.
AthleteDisconnects ==
    /\ window = "open" /\ coach = "ready" /\ saved /\ disconnects > 0
    /\ disconnects' = disconnects - 1
    /\ IF replying /\ coachKey # "none"
       THEN /\ disc' = "refused"
            /\ UNCHANGED <<coachKey, saved, vault, row>>
       ELSE /\ disc' = "removed"
            /\ coachKey' = "none"
            /\ saved' = FALSE
            /\ vault' = "none"
            /\ row' = "none"
    /\ UNCHANGED <<replying, endless, network, approval, plan, coach, successor, window, told, replies,
                   signIns, restarts, flips, otherSends>>

\* Not in the code: a refused Disconnect that a retry sends again.
RefusedDisconnectIsSentAgain ==
    /\ TriesDisconnectAgain
    /\ disc = "refused" /\ ~replying /\ coach = "ready" /\ saved
    /\ coachKey' = "none"
    /\ saved' = FALSE
    /\ vault' = "none"
    /\ UNCHANGED <<replying, endless, network, approval, plan, coach, successor, window, row, told,
                   disc, bounds>>

-----------------------------------------------------------------------------

\* Steps that happen with no athlete click and no outside event.
Automatic ==
    \/ AppStarts \/ SavedSignInMeetsNewCoach \/ MainTakesOverResult
    \/ ReplyEnds
    \/ TryAfterReply \/ WaitLimitPasses \/ SlowTryWorks \/ TryDuringRestart \/ TryFindsNothing
    \/ WindowReadsAgain \/ RefusedDisconnectIsSentAgain

\* Steps the athlete or the outside world takes.
Outside ==
    \/ ReplyStarts \/ NetworkChanges \/ CoachRestarts
    \/ AthleteSignsIn \/ AthleteRetries \/ AthleteDisconnects \/ AnotherPartSends

\* Nothing is left to do. Keeps TLC's deadlock check quiet for /statechart.
AllSettled ==
    /\ ~ENABLED (Automatic \/ Outside)
    /\ UNCHANGED vars

Init ==
    /\ replying = FALSE
    /\ endless \in BOOLEAN
    /\ network \in {"up", "down"}
    /\ coachKey = "none"
    /\ saved \in BOOLEAN
    /\ athleteIdWorks \in BOOLEAN
    /\ approvalLost = FALSE
    /\ vault = "none"
    /\ plan = "none"
    /\ coach = "ready" /\ successor = "none"
    /\ window = "closed" /\ row = "none" /\ told = FALSE
    /\ disc = "none"
    /\ replies = MaxReplies /\ signIns = MaxSignIns /\ disconnects = MaxDisconnects
    /\ restarts = MaxRestarts /\ flips = MaxFlips /\ otherSends = MaxOtherSends

Next == Automatic \/ Outside \/ AllSettled

Spec == Init /\ [][Next]_vars

-----------------------------------------------------------------------------
(* The rules. Each states what the athlete is promised. *)

Quiescent == ~ENABLED Automatic

\* 589: a sign-in that the coach refused has a try planned. The row goes on to say
\* "Completing sign-in" only while a try after the reply is planned or main's message
\* is on its way. Once nothing is left to run by itself, the sign-in works, unless
\* intervals.icu cannot be reached or a reply never ends, and the row says what is
\* true: "Connected", or "Signed in, but not working yet" with Retry. A sign-in that a
\* reply refused works also when intervals.icu refuses the saved athlete ID. One that
\* no reply refused does not: that is an older limit, for example at an app start.
RefusedSignInIsTriedUntilShown ==
    /\ (coach = "ready" /\ vault = "failed") => plan # "none"
    /\ (coach = "ready" /\ row = "completing") => (plan = "after-reply" \/ told)
    /\ Quiescent =>
         /\ (saved /\ network = "up" /\ ~replying /\ (athleteIdWorks \/ approvalLost))
               => (coachKey = "saved" /\ vault = "active")
         /\ row = Shown(vault, plan)
         /\ row # "completing"

\* The Coordinator's condition of 2026-12-30: a Disconnect that was refused with a
\* text never happens by itself later. The sign-in stays, and it is in use again as
\* soon as nothing is left to run, with the same limit for the athlete ID.
RefusedDisconnectNeverHappensLater ==
    disc = "refused" =>
        /\ saved
        /\ vault # "none"
        /\ (Quiescent /\ network = "up" /\ ~replying /\ (athleteIdWorks \/ approvalLost))
              => coachKey = "saved"

(* Witnesses. TLC must find each of these false, or the rule above it is   *)
(* about a state the model never reaches.                                   *)

WitnessSignInWaitsForReply ==
    ~(row = "completing" /\ replying /\ plan = "after-reply")

WitnessRefusedDisconnectAfterReply ==
    ~(disc = "refused" /\ ~replying /\ Quiescent)

TypeOK ==
    /\ replying \in BOOLEAN
    /\ endless \in BOOLEAN
    /\ network \in {"up", "down"}
    /\ coachKey \in {"none", "old", "saved"}
    /\ saved \in BOOLEAN
    /\ athleteIdWorks \in BOOLEAN
    /\ approvalLost \in BOOLEAN
    /\ vault \in {"none", "active", "failed"}
    /\ plan \in {"none", "after-reply", "slow"}
    /\ coach \in {"ready", "restarting", "sent"}
    /\ successor \in {"none", "active", "failed"}
    /\ window \in {"closed", "open"}
    /\ row \in {"none", "completing", "connected", "not-working"}
    /\ told \in BOOLEAN
    /\ disc \in {"none", "refused", "removed"}
=============================================================================
