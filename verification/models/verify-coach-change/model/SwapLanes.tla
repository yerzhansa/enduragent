------------------------------ MODULE SwapLanes ------------------------------
(***************************************************************************)
(* Who waits for whom when the coach swaps its settings while a reply      *)
(* runs. CoachChange.tla checks the swap itself; this module checks the    *)
(* locks around it.                                                        *)
(*                                                                         *)
(* Three things can be waited for:                                         *)
(*   window, store   the two lanes, packages/coach/src/store-runtime.ts    *)
(*   closing         the swaps that keep new calls out and wait for the    *)
(*                   running ones, packages/coach/src/runtime-bundle.ts    *)
(*                                                                         *)
(* Actors:                                                                 *)
(*   refresh    the first refresh and its later tries, startInitialRefresh *)
(*              in packages/coach/src/composition.ts                       *)
(*   save       one settings save, configureRuntime in                     *)
(*              packages/coach/src/operations.ts                           *)
(*   reply      a Chat reply, or a background text writer. It is a turn:   *)
(*              a save that changes something is refused while it runs. A  *)
(*              save with an intervals.icu part gets that answer before it *)
(*              asks for a lane (refusalWhileReplying in                   *)
(*              runtime-config-refusal.ts), and so does a disconnect when  *)
(*              the coach holds no key. The app sends a refused sign-in    *)
(*              again; ../../verify-intervals-sync-model checks that.      *)
(*   queueRead  getChatQueue: a call, but no turn                          *)
(*   quit       close(): settle waits for the swaps, then for both lanes   *)
(*                                                                         *)
(* The model's answer and Stop are one step: the reply can leave "answer"  *)
(* at any time, because Stop uses the running bundle and waits for nothing.*)
(* The download after the swap waits only for the network, off the store   *)
(* lane, so it is one step here. Other store work, such as saving a draft, *)
(* only needs the store lane to come free, as the reply does.              *)
(***************************************************************************)
EXTENDS Naturals

CONSTANTS
    CheckOffStoreLane,    \* the account check gives the store lane back while it asks
    SwapOffStoreLane,     \* a swap gives the store lane back while it waits
    ClaimTakesStoreLane,  \* a claim written inside a swap takes the store lane itself
    ReplyCallsBack,       \* a reply makes a call that a swap keeps out
    ReplyWaitsForWindow   \* a reply waits for the window lane

VARIABLES
    pc,          \* where each actor is
    window,      \* who holds the window lane, or "free"
    store,       \* who holds the store lane, or "free"
    closing,     \* the swaps that have asked and have not let calls in again
    waitsFor,    \* the swaps that were closing when this actor asked
    running,     \* the calls that a swap must wait for
    tries,       \* failed account checks
    saveLanes,   \* the save has an intervals.icu part, so it takes both lanes
    saveRefuses, \* the save changes something, so a running turn refuses it
    saveDisconnects, \* the save removes the intervals.icu key; it changes nothing
                     \* when the coach holds no key
    looseWrite   \* a claim was written without the store lane

vars == <<pc, window, store, closing, waitsFor, running, tries, saveLanes,
          saveRefuses, saveDisconnects, looseWrite>>

Swaps == {"refresh", "save"}
Calls == {"reply", "queueRead"}
Actors == Swaps \cup Calls \cup {"quit"}

MaxFailedChecks == 1

Init ==
    /\ pc = [a \in Actors |-> "idle"]
    /\ window = "free"
    /\ store = "free"
    /\ closing = {}
    /\ waitsFor = [a \in Actors |-> {}]
    /\ running = {}
    /\ tries = 0
    /\ saveLanes \in BOOLEAN
    /\ saveRefuses \in BOOLEAN
    /\ saveDisconnects \in {FALSE, saveLanes}
    /\ looseWrite = FALSE

Go(a, next) == pc' = [pc EXCEPT ![a] = next]
Passed(a) == waitsFor[a] \cap closing = {}
AskToPass(a) == waitsFor' = [waitsFor EXCEPT ![a] = closing]
LetIn(a) == waitsFor' = [waitsFor EXCEPT ![a] = {}]
ReplyRuns == pc["reply"] \notin {"idle", "done"}
Fixed == UNCHANGED <<saveLanes, saveRefuses, saveDisconnects>>

\* operations.ts configureRuntime asks composition.ts refuseWhileReplying before the
\* queue and the lanes. The same sign-in again changes nothing, so it still waits.
AnsweredAtOnce == ReplyRuns /\ saveLanes /\ (saveRefuses \/ saveDisconnects)

-----------------------------------------------------------------------------
(* Both swaps *)

HoldsLanes(s) == s = "refresh" \/ saveLanes

TakeWindow(s) ==
    /\ pc[s] = "window" /\ window = "free"
    /\ window' = s
    /\ Go(s, "store")
    /\ UNCHANGED <<store, closing, waitsFor, running, tries, looseWrite>> /\ Fixed

\* replace(): keep new calls out, then wait for the swap before this one.
Close(s) ==
    /\ pc[s] = "close"
    /\ ~(s = "save" /\ saveRefuses /\ ReplyRuns)
    /\ closing' = closing \cup {s}
    /\ AskToPass(s)
    /\ store' = IF store = s /\ SwapOffStoreLane THEN "free" ELSE store
    /\ Go(s, "earlier-swap")
    /\ UNCHANGED <<window, running, tries, looseWrite>> /\ Fixed

EarlierSwapDone(s) ==
    /\ pc[s] = "earlier-swap" /\ Passed(s)
    /\ LetIn(s)
    /\ Go(s, "drain")
    /\ UNCHANGED <<window, store, closing, running, tries, looseWrite>> /\ Fixed

\* A call that asked before this swap gets in before the swap looks for running
\* calls: its promise continuation is older.
Drained(s) ==
    /\ pc[s] = "drain" /\ running = {}
    /\ \A c \in Calls : pc[c] = "ask" => s \in waitsFor[c]
    /\ Go(s, "commit")
    /\ UNCHANGED <<window, store, closing, waitsFor, running, tries, looseWrite>> /\ Fixed

\* The save writes the owner claim inside the swap; the refresh wrote it before.
\* A disconnect has no owner to claim.
Commit(s) ==
    /\ pc[s] = "commit"
    /\ IF s = "save" /\ saveLanes /\ ~saveDisconnects
         THEN /\ (ClaimTakesStoreLane /\ store # s) => store = "free"
              /\ looseWrite' = (looseWrite \/ (store # s /\ ~ClaimTakesStoreLane))
         ELSE UNCHANGED looseWrite
    /\ closing' = closing \ {s}
    /\ Go(s, IF HoldsLanes(s) THEN "store-again" ELSE "done")
    /\ UNCHANGED <<window, store, waitsFor, running, tries>> /\ Fixed

TakeStoreAgain(s) ==
    /\ pc[s] = "store-again" /\ store \in {"free", s}
    /\ store' = s
    /\ Go(s, "leave")
    /\ UNCHANGED <<window, closing, waitsFor, running, tries, looseWrite>> /\ Fixed

Leave(s) ==
    /\ pc[s] = "leave"
    /\ store' = "free" /\ window' = "free"
    /\ Go(s, "done")
    /\ UNCHANGED <<closing, waitsFor, running, tries, looseWrite>> /\ Fixed

-----------------------------------------------------------------------------
(* The first refresh *)

RefreshTakesStore ==
    /\ pc["refresh"] = "store" /\ store = "free"
    /\ store' = IF CheckOffStoreLane THEN "free" ELSE "refresh"
    /\ Go("refresh", "check")
    /\ UNCHANGED <<window, closing, waitsFor, running, tries, looseWrite>> /\ Fixed

\* The store lane comes back before the check answers or fails.
CheckAnswers ==
    /\ pc["refresh"] = "check" /\ store \in {"free", "refresh"}
    /\ store' = "refresh"
    /\ Go("refresh", "close")
    /\ UNCHANGED <<window, closing, waitsFor, running, tries, looseWrite>> /\ Fixed

CheckFails ==
    /\ pc["refresh"] = "check" /\ store \in {"free", "refresh"}
    /\ tries < MaxFailedChecks
    /\ tries' = tries + 1
    /\ store' = "free" /\ window' = "free"
    /\ Go("refresh", "window")
    /\ UNCHANGED <<closing, waitsFor, running, looseWrite>> /\ Fixed

-----------------------------------------------------------------------------
(* The settings save *)

SaveTakesStore ==
    /\ pc["save"] = "store" /\ store = "free"
    /\ store' = "save"
    /\ Go("save", "close")
    /\ UNCHANGED <<window, closing, waitsFor, running, tries, looseWrite>> /\ Fixed

SaveRefused ==
    /\ pc["save"] = "close" /\ saveRefuses /\ ReplyRuns
    /\ Go("save", IF saveLanes THEN "leave" ELSE "done")
    /\ UNCHANGED <<window, store, closing, waitsFor, running, tries, looseWrite>> /\ Fixed

-----------------------------------------------------------------------------
(* Calls *)

Enter(c) ==
    /\ pc[c] = "ask" /\ Passed(c)
    /\ running' = running \cup {c}
    /\ LetIn(c)
    /\ Go(c, IF c = "reply" THEN "prepare" ELSE "complete")
    /\ UNCHANGED <<window, store, closing, tries, looseWrite>> /\ Fixed

\* Attachments and the language preference, before the AI is asked.
Prepare(c) ==
    /\ pc[c] = "prepare" /\ store = "free"
    /\ Go(c, "answer")
    /\ UNCHANGED <<window, store, closing, waitsFor, running, tries, looseWrite>> /\ Fixed

Answer(c) ==
    /\ pc[c] = "answer"
    /\ IF ReplyCallsBack THEN AskToPass(c) ELSE UNCHANGED waitsFor
    /\ Go(c, "tool")
    /\ UNCHANGED <<window, store, closing, running, tries, looseWrite>> /\ Fixed

Tool(c) ==
    /\ pc[c] = "tool"
    /\ Passed(c)
    /\ ReplyWaitsForWindow => window = "free"
    /\ LetIn(c)
    /\ Go(c, "complete")
    /\ UNCHANGED <<window, store, closing, running, tries, looseWrite>> /\ Fixed

\* completeQueuedTurn, after the reply is saved.
Complete(c) ==
    /\ pc[c] = "complete" /\ store = "free"
    /\ running' = running \ {c}
    /\ Go(c, "done")
    /\ UNCHANGED <<window, store, closing, waitsFor, tries, looseWrite>> /\ Fixed

-----------------------------------------------------------------------------
(* Quit *)

Settled ==
    /\ pc["quit"] = "ask" /\ Passed("quit")
    /\ LetIn("quit")
    /\ Go("quit", "lanes")
    /\ UNCHANGED <<window, store, closing, running, tries, looseWrite>> /\ Fixed

StoreClosed ==
    /\ pc["quit"] = "lanes" /\ window = "free" /\ store = "free"
    /\ Go("quit", "done")
    /\ UNCHANGED <<window, store, closing, waitsFor, running, tries, looseWrite>> /\ Fixed

-----------------------------------------------------------------------------
FirstStep(a) ==
    CASE a = "refresh" -> "window"
      [] a = "save" -> IF AnsweredAtOnce THEN "done"
                       ELSE IF saveLanes THEN "window" ELSE "close"
      [] OTHER -> "ask"

Start(a) ==
    /\ pc[a] = "idle"
    /\ Go(a, FirstStep(a))
    /\ IF a \in Swaps THEN UNCHANGED waitsFor ELSE AskToPass(a)
    /\ UNCHANGED <<window, store, closing, running, tries, looseWrite>> /\ Fixed

SwapStep(s) ==
    \/ TakeWindow(s) \/ Close(s) \/ EarlierSwapDone(s) \/ Drained(s) \/ Commit(s)
    \/ TakeStoreAgain(s) \/ Leave(s)

CallStep(c) == Enter(c) \/ Prepare(c) \/ Answer(c) \/ Tool(c) \/ Complete(c)

Step(a) ==
    CASE a = "refresh" -> SwapStep(a) \/ RefreshTakesStore \/ CheckAnswers \/ CheckFails
      [] a = "save" -> SwapStep(a) \/ SaveTakesStore \/ SaveRefused
      [] a \in Calls -> CallStep(a)
      [] a = "quit" -> Settled \/ StoreClosed

AllDone == \A a \in Actors : pc[a] = "done"
Finished == AllDone /\ UNCHANGED vars

Next == (\E a \in Actors : Start(a) \/ Step(a)) \/ Finished

Spec == Init /\ [][Next]_vars /\ \A a \in Actors : WF_vars(Step(a))

-----------------------------------------------------------------------------
(* Rules *)

TypeOK ==
    /\ window \in Swaps \cup {"free"}
    /\ store \in Swaps \cup {"free"}
    /\ closing \subseteq Swaps
    /\ running \subseteq Calls
    /\ tries \in 0..MaxFailedChecks

\* The store lane is the last lock: nobody holds it while it waits for calls, and
\* the first refresh does not hold it while it asks for the account. The save asks
\* on the store lane; that wait has its own time limit and is one step here.
StoreLaneIsTheLastLock ==
    \A s \in Swaps : store = s => pc[s] \notin {"check", "earlier-swap", "drain"}

NoCallRunsAtTheSwap == \A s \in Swaps : pc[s] = "commit" => running = {}

ClaimIsWrittenOnTheStoreLane == ~looseWrite

\* Every reply ends, the refresh and the save finish, quit gets through.
EverythingEnds == \A a \in Actors : (pc[a] # "idle") ~> (pc[a] = "done")
=============================================================================
