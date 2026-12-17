------------------------- MODULE CustomWorkoutActions -------------------------
EXTENDS Naturals, TLC

(*
  Keep, Restore and Remove of one custom workout in the coach process
  (packages/coach/src/custom-workouts: operations.ts, changed.ts, remove.ts).

  The window gives up on a call after 30 seconds and offers the buttons again
  with the same seen, while the coach process still finishes the first call. So
  the athlete's presses for one workout can run at the same time. Each call
  reads intervals.icu, then the ledger, checks what it read, and then writes:

  - Keep checks that both versions are the ones the athlete saw. Then the
    intervals.icu version becomes the athlete's own version in the ledger.
  - Restore checks the same. Then it writes the athlete's version to
    intervals.icu.
  - Remove checks that the workout is there. Then it deletes it from
    intervals.icu and forgets it in the ledger.

  The athlete saw: intervals.icu has 40m (Keep 40m), and their own version is
  50m (Restore 50m). Each button is pressed at most once, in any order, at any
  time. Any read or write can fail, and then that call writes nothing.

  Not in the model: a write that lands while its answer is lost, an edit in
  intervals.icu from another device between a check and its write (the
  intervals.icu API has no conditional write), and a press with a newer seen
  after a changed answer.

  Without is the set of design rules that are taken out, as in ChatQueue.tla.
*)

CONSTANTS
  Without  \* the design rules that are taken out

AllRules == {"one-action-at-a-time", "free-the-workout-on-failure"}

ASSUME Without \subseteq AllRules

On(rule) == rule \notin Without

Calls == {"keep", "restore", "remove"}
Seen == <<"forty", "fifty">>
Nobody == "nobody"

VARIABLES
  icu,        \* the version on intervals.icu: forty fifty none (deleted)
  yours,      \* the athlete's own version in the ledger: forty fifty none (forgotten)
  pc,         \* each call: idle waiting read ledger check write done
  readNow,    \* what each call read from intervals.icu
  readYours,  \* what each call read from the ledger
  result,     \* each answer: none kept restored removed changed gone unreachable
  holder,     \* the call that has the workout, or Nobody
  wrote       \* a write landed

vars == <<icu, yours, pc, readNow, readYours, result, holder, wrote>>

Init ==
  /\ icu = "forty"
  /\ yours = "fifty"
  /\ pc = [c \in Calls |-> "idle"]
  /\ readNow = [c \in Calls |-> "none"]
  /\ readYours = [c \in Calls |-> "none"]
  /\ result = [c \in Calls |-> "none"]
  /\ holder = Nobody
  /\ wrote = FALSE

Free(c) == IF holder = c THEN Nobody ELSE holder

(* The athlete presses the button, or presses it again after the window gave up. *)
Press(c) ==
  /\ pc[c] = "idle"
  /\ pc' = [pc EXCEPT ![c] = "waiting"]
  /\ UNCHANGED <<icu, yours, readNow, readYours, result, holder, wrote>>

(* createCustomWorkouts runs a call when no other call has the workout. *)
Start(c) ==
  /\ pc[c] = "waiting"
  /\ holder = Nobody \/ ~On("one-action-at-a-time")
  /\ holder' = IF On("one-action-at-a-time") THEN c ELSE holder
  /\ pc' = [pc EXCEPT ![c] = "read"]
  /\ UNCHANGED <<icu, yours, readNow, readYours, result, wrote>>

(* findCustomWorkout: GET the event. Remove needs no ledger read to check. *)
Read(c) ==
  /\ pc[c] = "read"
  /\ readNow' = [readNow EXCEPT ![c] = icu]
  /\ pc' = [pc EXCEPT ![c] = IF c = "remove" THEN "check" ELSE "ledger"]
  /\ UNCHANGED <<icu, yours, readYours, result, holder, wrote>>

(* ledger.sentAs *)
Ledger(c) ==
  /\ pc[c] = "ledger"
  /\ readYours' = [readYours EXCEPT ![c] = yours]
  /\ pc' = [pc EXCEPT ![c] = "check"]
  /\ UNCHANGED <<icu, yours, readNow, result, holder, wrote>>

Refused(c) ==
  CASE c = "remove" -> IF readNow[c] = "none" THEN "gone" ELSE "none"
    [] c = "keep" ->
         IF readNow[c] = "none" THEN "gone"
         ELSE IF <<readNow[c], readYours[c]>> # Seen THEN "changed" ELSE "none"
    [] c = "restore" ->
         IF readNow[c] = "none" \/ readYours[c] = "none" THEN "gone"
         ELSE IF <<readNow[c], readYours[c]>> # Seen THEN "changed" ELSE "none"

(* keepChanged and restoreChanged compare seenOf(now, yours) with seen. *)
Check(c) ==
  /\ pc[c] = "check"
  /\ IF Refused(c) = "none"
       THEN /\ pc' = [pc EXCEPT ![c] = "write"]
            /\ UNCHANGED <<result, holder>>
       ELSE /\ result' = [result EXCEPT ![c] = Refused(c)]
            /\ pc' = [pc EXCEPT ![c] = "done"]
            /\ holder' = Free(c)
  /\ UNCHANGED <<icu, yours, readNow, readYours, wrote>>

(* Keep: ledger.keep. Restore: events.update. Remove: events.delete, then ledger.forget. *)
Write(c) ==
  /\ pc[c] = "write"
  /\ CASE c = "keep" ->
            /\ yours' = readNow[c]
            /\ result' = [result EXCEPT ![c] = "kept"]
            /\ UNCHANGED icu
            /\ wrote' = TRUE
       [] c = "restore" ->
            IF icu = "none"
              THEN /\ result' = [result EXCEPT ![c] = "gone"]
                   /\ UNCHANGED <<icu, yours, wrote>>
              ELSE /\ icu' = readYours[c]
                   /\ result' = [result EXCEPT ![c] = "restored"]
                   /\ UNCHANGED yours
                   /\ wrote' = TRUE
       [] c = "remove" ->
            /\ icu' = "none"
            /\ yours' = "none"
            /\ result' = [result EXCEPT ![c] = "removed"]
            /\ wrote' = TRUE
  /\ pc' = [pc EXCEPT ![c] = "done"]
  /\ holder' = Free(c)
  /\ UNCHANGED <<readNow, readYours>>

(* intervals.icu cannot be reached, or the ledger cannot be read: nothing is written. *)
Fail(c) ==
  /\ pc[c] \in {"read", "ledger", "write"}
  /\ result' = [result EXCEPT ![c] = "unreachable"]
  /\ pc' = [pc EXCEPT ![c] = "done"]
  /\ holder' = IF On("free-the-workout-on-failure") THEN Free(c) ELSE holder
  /\ UNCHANGED <<icu, yours, readNow, readYours, wrote>>

Step(c) == Start(c) \/ Read(c) \/ Ledger(c) \/ Check(c) \/ Write(c)

Next == \E c \in Calls : Press(c) \/ Step(c) \/ Fail(c)

Spec == Init /\ [][Next]_vars /\ \A c \in Calls : WF_vars(Step(c))

----------------------------------------------------------------------------

TypeOK ==
  /\ icu \in {"forty", "fifty", "none"}
  /\ yours \in {"forty", "fifty", "none"}
  /\ holder \in Calls \cup {Nobody}

(* Keep 40m and Restore 50m are opposite answers to the same seen: at most one applies. *)
KeepOrRestoreNotBoth == ~(result["keep"] = "kept" /\ result["restore"] = "restored")

(* Nothing changes what a call checked before the call writes. *)
WritesWhatItChecked ==
  \A c \in Calls :
    pc[c] = "write" =>
      /\ icu = readNow[c]
      /\ (c # "remove" => yours = readYours[c])

(* After a write, once no call runs, the ledger and intervals.icu agree: no changed
   mark comes back, and no ledger entry stays for a removed workout. *)
LedgerMatchesIntervals ==
  (wrote /\ \A c \in Calls : pc[c] \in {"idle", "done"}) => icu = yours

(* Every press gets its answer, also after another call failed. *)
EveryPressIsAnswered == \A c \in Calls : pc[c] = "waiting" ~> pc[c] = "done"
=============================================================================
