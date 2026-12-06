----------------------------- MODULE KeepItEasy -----------------------------
\* Keep it easy until I feel better, over several days:
\* packages/coach/src/plan-change-today.ts (runningKeepEasy, keepEasyRefusal,
\* keepEasyEnded), packages/coach/src/plan-change-rules.ts (keepEasyWindows),
\* packages/sport-cycling/src/life-happened.ts (restoreAfterKeepEasy) and
\* packages/coach/src/plan-calendar-life-happened.ts (the banner's read).
\*
\* Each preview and each apply is one SQLite transaction. Both intents are
\* day bound, so an apply on a later day than its preview is refused. The
\* Calendar can send a preview from a read taken before midnight, so a
\* preview may carry yesterday's date or a window that already ended; only
\* the daemon's checks stand in the way.
\*
\* Bounds: days 0..LastDay, a window of KeepEasyDays days (7 in the code),
\* one hard workout on each of days 1, 2 and 3, and two Keep it easy changes.

EXTENDS Naturals

CONSTANTS
  KeepEasyRefusedWhileRunning,
  FeelBetterRefusedForEndedWindow,
  FeelBetterEndsToday,
  FeelBetterRestoresOnlyLaterDays,
  FeelBetterRestoresOnlyUntouched,
  RunningEndsAfterEndDate

LastDay == 3
KeepEasyDays == 2
Keeps == {1, 2}
Days == 1..3

VARIABLES
  today,
  kState,
  kDay,
  kEnded,
  slot,
  eTarget,
  eEnd,
  eDay,
  wv,
  easyBy,
  editOverwritten,
  restoredTooEarly,
  endedTwice,
  secondTried,
  staleFeelBetterTried

vars == <<
  today, kState, kDay, kEnded, slot, eTarget, eEnd, eDay, wv, easyBy,
  editOverwritten, restoredTooEarly, endedTwice, secondTried, staleFeelBetterTried
>>

Keep == << kState, kDay, kEnded >>
Feel == << eTarget, eEnd, eDay >>
Ghosts == << editOverwritten, restoredTooEarly, endedTwice, secondTried, staleFeelBetterTried >>

TypeOK ==
  /\ today \in 0..LastDay
  /\ kState \in [Keeps -> {"none", "pending", "applied", "discarded"}]
  /\ kDay \in [Keeps -> 0..LastDay]
  /\ kEnded \in [Keeps -> BOOLEAN]
  /\ slot \in {"none", "keep1", "keep2", "feel"}
  /\ eTarget \in 0..2
  /\ eEnd \in 0..LastDay
  /\ eDay \in 0..LastDay
  /\ wv \in [Days -> {"hard", "easy", "edited"}]
  /\ easyBy \in [Days -> 0..2]
  /\ editOverwritten \in BOOLEAN
  /\ restoredTooEarly \in BOOLEAN
  /\ endedTwice \in BOOLEAN
  /\ secondTried \in BOOLEAN
  /\ staleFeelBetterTried \in BOOLEAN

Init ==
  /\ today = 0
  /\ kState = [k \in Keeps |-> "none"]
  /\ kDay = [k \in Keeps |-> 0]
  /\ kEnded = [k \in Keeps |-> FALSE]
  /\ slot = "none"
  /\ eTarget = 0
  /\ eEnd = 0
  /\ eDay = 0
  /\ wv = [d \in Days |-> "hard"]
  /\ easyBy = [d \in Days |-> 0]
  /\ editOverwritten = FALSE
  /\ restoredTooEarly = FALSE
  /\ endedTwice = FALSE
  /\ secondTried = FALSE
  /\ staleFeelBetterTried = FALSE

Start(k) == kDay[k] + 1
End(k) == kDay[k] + KeepEasyDays
Slot(k) == IF k = 1 THEN "keep1" ELSE "keep2"

\* The window as Keep it easy promised it: approved, not ended early, and its
\* end date not yet past.
On(k) == kState[k] = "applied" /\ ~kEnded[k] /\ today <= End(k)

\* runningKeepEasy(): the first window from keepEasyWindows() that did not
\* end early and whose end is today or later. The banner shows it.
Live(k) ==
  /\ kState[k] = "applied"
  /\ ~kEnded[k]
  /\ (RunningEndsAfterEndDate => today <= End(k))

Running == IF Live(1) THEN 1 ELSE IF Live(2) THEN 2 ELSE 0

\* A new preview retires the preview row that is there.
Retire(k) ==
  kState' = [j \in Keeps |->
               IF j = k THEN "pending"
               ELSE IF slot = Slot(j) THEN "discarded" ELSE kState[j]]

\* Keep it easy is offered after Tired or sick; keepEasyRefusal() refuses a
\* second window while one runs.
PreviewKeepEasy(k) ==
  /\ kState[k] = "none"
  /\ (k = 2 => kState[1] # "none")
  /\ secondTried' = (secondTried \/ Running # 0)
  /\ IF KeepEasyRefusedWhileRunning /\ Running # 0
     THEN UNCHANGED << Keep, slot >>
     ELSE /\ Retire(k)
          /\ kDay' = [kDay EXCEPT ![k] = today]
          /\ slot' = Slot(k)
          /\ UNCHANGED kEnded
  /\ UNCHANGED << today, Feel, wv, easyBy, editOverwritten, restoredTooEarly, endedTwice,
                  staleFeelBetterTried >>

\* The no-hard-training rule makes each hard workout in the window easy.
ApproveKeepEasy(k) ==
  /\ slot = Slot(k)
  /\ kDay[k] = today
  /\ kState' = [kState EXCEPT ![k] = "applied"]
  /\ wv' = [d \in Days |-> IF Start(k) <= d /\ d <= End(k) /\ wv[d] = "hard" THEN "easy" ELSE wv[d]]
  /\ easyBy' = [d \in Days |->
                  IF Start(k) <= d /\ d <= End(k) /\ wv[d] = "hard" THEN k ELSE easyBy[d]]
  /\ slot' = "none"
  /\ UNCHANGED << today, kDay, kEnded, Feel, Ghosts >>

\* I feel better from the banner, possibly from a read taken yesterday:
\* end-no-hard-training {changeId, end}. keepEasyRefusal() refuses a window
\* that is not the running one and an end that is not today.
PreviewFeelBetter(k, end) ==
  /\ kState[k] = "applied"
  /\ end \in {today, today - 1} \cap Nat
  /\ staleFeelBetterTried' = (staleFeelBetterTried \/ Running # k \/ end # today)
  /\ IF (FeelBetterRefusedForEndedWindow /\ Running # k) \/ (FeelBetterEndsToday /\ end # today)
     THEN UNCHANGED << Keep, slot, Feel >>
     ELSE /\ kState' = [j \in Keeps |-> IF slot = Slot(j) THEN "discarded" ELSE kState[j]]
          /\ slot' = "feel"
          /\ eTarget' = k
          /\ eEnd' = end
          /\ eDay' = today
          /\ UNCHANGED << kDay, kEnded >>
  /\ UNCHANGED << today, wv, easyBy, editOverwritten, restoredTooEarly, endedTwice, secondTried >>

\* keepEasyEnded() -> restoreAfterKeepEasy(): each workout the window made
\* easy comes back hard when it is dated after `end` and the athlete has not
\* changed it since.
Restores(d) ==
  /\ easyBy[d] = eTarget
  /\ (FeelBetterRestoresOnlyLaterDays => d > eEnd)
  /\ IF FeelBetterRestoresOnlyUntouched THEN wv[d] = "easy" ELSE wv[d] # "hard"

ApproveFeelBetter ==
  /\ slot = "feel"
  /\ eDay = today
  /\ kEnded' = [kEnded EXCEPT ![eTarget] = TRUE]
  /\ wv' = [d \in Days |-> IF Restores(d) THEN "hard" ELSE wv[d]]
  /\ editOverwritten' = (editOverwritten \/ \E d \in Days : Restores(d) /\ wv[d] = "edited")
  /\ restoredTooEarly' = (restoredTooEarly \/ \E d \in Days : Restores(d) /\ d <= today)
  /\ endedTwice' = (endedTwice \/ ~On(eTarget))
  /\ slot' = "none"
  /\ UNCHANGED << today, kState, kDay, Feel, easyBy, secondTried, staleFeelBetterTried >>

\* Not now on either confirm.
Decline ==
  /\ slot # "none"
  /\ kState' = [j \in Keeps |-> IF slot = Slot(j) THEN "discarded" ELSE kState[j]]
  /\ slot' = "none"
  /\ UNCHANGED << today, kDay, kEnded, Feel, wv, easyBy, Ghosts >>

\* The athlete changes a workout Keep it easy made easy (Main Chat, the
\* Calendar, or an edit kept from intervals.icu).
AthleteChangesWorkout(d) ==
  /\ wv[d] = "easy"
  /\ wv' = [wv EXCEPT ![d] = "edited"]
  /\ UNCHANGED << today, Keep, slot, Feel, easyBy, Ghosts >>

\* Midnight. Nothing is written: the window's end is read, not stored.
DayEnds ==
  /\ today < LastDay
  /\ today' = today + 1
  /\ UNCHANGED << Keep, slot, Feel, wv, easyBy, Ghosts >>

Next ==
  \/ \E k \in Keeps : PreviewKeepEasy(k) \/ ApproveKeepEasy(k)
  \/ \E k \in Keeps, end \in 0..LastDay : PreviewFeelBetter(k, end)
  \/ ApproveFeelBetter
  \/ Decline
  \/ \E d \in Days : AthleteChangesWorkout(d)
  \/ DayEnds

Spec == Init /\ [][Next]_vars

\* --- Rules ---

OneKeepEasyRunsAtATime == ~(On(1) /\ On(2))

\* The banner shows only a window that still runs, so it goes away by itself
\* the day after its end date.
KeepEasyEndsByItself == Running # 0 => On(Running)

FeelBetterNeverOverwritesAnEdit == ~editOverwritten

HardComesBackOnlyAfterToday == ~restoredTooEarly

FeelBetterOnlyEndsRunningWindow == ~endedTwice

\* --- Witnesses: each must be reachable, so each must fail ---

WitnessSecondKeepEasyTried == ~secondTried
WitnessPastEndDate == ~(kState[1] = "applied" /\ today > End(1))
WitnessEditedThenFeelBetter == ~(slot = "feel" /\ \E d \in Days : wv[d] = "edited" /\ easyBy[d] = eTarget)
WitnessStaleFeelBetter == ~staleFeelBetterTried
WitnessFeelBetterApplied == ~(\E k \in Keeps : kEnded[k])
=============================================================================
