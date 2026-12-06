---- MODULE WorkoutOnIcu ----
\* One Plan Workout that is already on intervals.icu (inside this Training Week or next).
\* Fixes = {}: the approved design before the statechart pass. Each fix in Fixes turns one decision on:
\*   "readback"   remember intervals.icu's read-back after our write, not what we sent;
\*   "recheck"    Keep and Put back act only on the version the card shows, else the card refreshes;
\*   "staleSet"   a Change Set whose workout changed after it was shown updates before Approve;
\*   "todayOnly"  Life happened is offered only on today's workout;
\*   "tapConfirm" a Life happened tap on a copy changed or kept in intervals.icu asks before it replaces it.
\* Every Plan starts in the new mode: no one ran the desktop before the update, so the
\* upgrade path ("old" mode and its "checkNow" fix) is not built.
CONSTANT Fixes
VARIABLES mode, plan, icu, base, agreed, card, shown, prop, propOn, flag, kept, okFlag,
          lost, lostKept, needless, day, orig, ask, askTo
vars == <<mode, plan, icu, base, agreed, card, shown, prop, propOn, flag, kept, okFlag,
          lost, lostKept, needless, day, orig, ask, askTo>>
\* agreed: what intervals.icu held at the last point the athlete and the app agreed on
\* (after our verified write, Keep or Put back). base: what the app remembers of it.
\* day: whether this workout is today's or a later day's. orig: the workout before today's
\* Life happened taps ("none" when no tap stands). ask: the Life happened confirm, for askTo.

Athlete == {"E", "gone"}                 \* the athlete edits it, or deletes it, in intervals.icu
Today == {"S", "X"}                      \* Life happened: 45 minutes today, or no ride today
Norm(x) == CASE x = "P" -> "Pn" [] x = "Q" -> "Qn" [] x = "S" -> "Sn" [] x = "X" -> "off"
                [] OTHER -> x            \* intervals.icu stores what we send in its own format
Remember(x) == IF "readback" \in Fixes THEN Norm(x) ELSE x
Hist == <<lost, lostKept, needless>>
Life == <<day, orig, ask, askTo>>

Init == /\ mode = "new"
        /\ plan = "P" /\ icu = "Pn" /\ base = Remember("P") /\ agreed = "Pn"
        /\ card = "none" /\ shown = "none"
        /\ prop = "none" /\ propOn = "none" /\ flag = FALSE /\ kept = "none" /\ okFlag = FALSE
        /\ lost = FALSE /\ lostKept = FALSE /\ needless = FALSE
        /\ day \in {"today", "later"} /\ orig = "none" /\ ask = "none" /\ askTo = "none"

Write ==
  /\ icu' = Norm(plan) /\ base' = Remember(plan) /\ agreed' = Norm(plan)
  /\ lost' = (lost \/ icu # agreed)
  /\ lostKept' = (lostKept \/ (kept # "none" /\ icu = kept /\ ~okFlag))
  /\ needless' = (needless \/ icu = Norm(plan))
  /\ kept' = "none" /\ okFlag' = FALSE

\* The background run (app start, every 6 hours, after a Plan change).
AppRuns ==
  /\ card = "none"
  /\ (icu # Norm(plan) \/ icu # base)
  /\ IF (mode = "old" /\ "checkNow" \notin Fixes) \/ icu = base
       THEN Write /\ UNCHANGED <<mode, plan, card, shown, prop, propOn, flag>>
       ELSE /\ card' = "open" /\ shown' = icu
            /\ UNCHANGED <<mode, plan, icu, base, agreed, prop, propOn, flag, kept, okFlag>> /\ UNCHANGED Hist
  /\ UNCHANGED Life

AthleteChangesIt ==
  /\ icu # "off"
  /\ \E v \in Athlete \ {icu} : icu' = v
  /\ UNCHANGED <<mode, plan, base, agreed, card, shown, prop, propOn, flag, kept, okFlag>> /\ UNCHANGED Hist
  /\ UNCHANGED Life

CardRefreshes ==
  /\ "recheck" \in Fixes /\ card = "open" /\ icu # shown
  /\ IF icu = base THEN card' = "none" /\ shown' = "none" ELSE shown' = icu /\ card' = card
  /\ UNCHANGED <<mode, plan, icu, base, agreed, prop, propOn, flag, kept, okFlag>> /\ UNCHANGED Hist
  /\ UNCHANGED Life

Keep ==
  /\ card = "open" /\ ("recheck" \notin Fixes \/ icu = shown)
  /\ plan' = shown /\ base' = shown /\ agreed' = shown /\ kept' = shown
  /\ card' = "none" /\ shown' = "none"
  /\ UNCHANGED <<mode, icu, prop, propOn, flag, okFlag>> /\ UNCHANGED Hist /\ UNCHANGED Life

PutBack ==
  /\ card = "open" /\ ("recheck" \notin Fixes \/ icu = shown)
  /\ icu' = Norm(plan) /\ base' = Remember(plan) /\ agreed' = Norm(plan)
  /\ lost' = (lost \/ icu # shown)
  /\ card' = "none" /\ shown' = "none" /\ kept' = "none" /\ okFlag' = FALSE
  /\ UNCHANGED <<mode, plan, prop, propOn, flag, lostKept, needless>> /\ UNCHANGED Life

CoachProposes ==
  /\ prop = "none" /\ plan # "Q"
  /\ prop' = "open" /\ propOn' = plan /\ flag' = (plan \in Athlete)
  /\ ask' = "none" /\ askTo' = "none"
  /\ UNCHANGED <<mode, plan, icu, base, agreed, card, shown, kept, okFlag, day, orig>> /\ UNCHANGED Hist

ChangeSetRefreshes ==
  /\ "staleSet" \in Fixes /\ prop = "open" /\ propOn # plan
  /\ propOn' = plan /\ flag' = (plan \in Athlete)
  /\ UNCHANGED <<mode, plan, icu, base, agreed, card, shown, prop, kept, okFlag>> /\ UNCHANGED Hist
  /\ UNCHANGED Life

Approve ==
  /\ prop = "open" /\ ("staleSet" \notin Fixes \/ propOn = plan)
  /\ plan' = "Q" /\ okFlag' = flag
  /\ prop' = "none" /\ propOn' = "none" /\ flag' = FALSE
  /\ UNCHANGED <<mode, icu, base, agreed, card, shown, kept>> /\ UNCHANGED Hist /\ UNCHANGED Life

ApproveKeepMine ==
  /\ prop = "open" /\ flag
  /\ prop' = "none" /\ propOn' = "none" /\ flag' = FALSE
  /\ UNCHANGED <<mode, plan, icu, base, agreed, card, shown, kept, okFlag>> /\ UNCHANGED Hist
  /\ UNCHANGED Life

UpdateApproved ==
  /\ mode = "old" /\ mode' = "new"
  /\ UNCHANGED <<plan, icu, base, agreed, card, shown, prop, propOn, flag, kept, okFlag>> /\ UNCHANGED Hist
  /\ UNCHANGED Life

\* Life happened. A tap changes only the Plan; the background run writes it like any Plan change.
Taps == IF orig = "none" THEN Today \ {plan} ELSE (Today \ {plan}) \cup {orig}
Before(to) == IF to = orig THEN "none" ELSE IF orig = "none" THEN plan ELSE orig

Tap ==
  /\ "todayOnly" \notin Fixes \/ day = "today"
  /\ \E to \in Taps :
       IF "tapConfirm" \in Fixes /\ (card = "open" \/ kept # "none")
         THEN /\ ask' = "open" /\ askTo' = to
              /\ prop' = "none" /\ propOn' = "none" /\ flag' = FALSE
              /\ UNCHANGED <<plan, orig>>
         ELSE /\ plan' = to /\ orig' = Before(to) /\ ask' = "none" /\ askTo' = "none"
              /\ IF prop = "open" THEN propOn' = to /\ flag' = (to \in Athlete)
                                  ELSE UNCHANGED <<propOn, flag>>
              /\ UNCHANGED prop
  /\ UNCHANGED <<mode, icu, base, agreed, card, shown, kept, okFlag, day>> /\ UNCHANGED Hist

\* The confirm replaces the version the app knows, the card's or the kept edit, and the copy
\* is the Plan's again.
ApproveTap ==
  /\ ask = "open"
  /\ plan' = askTo /\ orig' = Before(askTo) /\ kept' = "none"
  /\ base' = IF card = "open" THEN shown ELSE base
  /\ agreed' = IF card = "open" THEN shown ELSE agreed
  /\ card' = "none" /\ shown' = "none" /\ ask' = "none" /\ askTo' = "none"
  /\ UNCHANGED <<mode, icu, prop, propOn, flag, okFlag, day>> /\ UNCHANGED Hist

Next == AppRuns \/ AthleteChangesIt \/ CardRefreshes \/ Keep \/ PutBack \/ CoachProposes
        \/ ChangeSetRefreshes \/ Approve \/ ApproveKeepMine \/ UpdateApproved
        \/ Tap \/ ApproveTap

\* Rules the operator agreed to.
NeverUndoneByItself == ~lost          \* an athlete's change in intervals.icu is replaced only by Put back on that exact version
KeptEditReplacedOnlyWhenFlagged == ~lostKept
CardOnlyForRealChanges == card = "open" => shown # agreed
NoRewriteOfSameWorkout == ~needless
TapWritesOnlyToday == day = "later" => icu \notin {Norm(t) : t \in Today}
====
