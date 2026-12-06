-------------------------- MODULE LifeHappenedTap --------------------------
\* The coach daemon side of a Life happened tap, with Main Chat and the
\* Calendar's other confirms running beside it:
\* packages/coach/src/life-happened-tap.ts (lifeHappenedTap, tapInside),
\* packages/coach/src/life-happened-today.ts (standingEpisode, lifeHappenedToday),
\* packages/coach/src/plan-change-kept-edits.ts (pendingCoachChange, approveChange).
\*
\* Each step is one SQLite transaction or one read outside a transaction.
\* store.transaction() queues transactions, so another RPC's transaction can
\* commit between two steps of the tap, never inside one.
\*
\* `slot` is the one plan_change row with status='preview' a Plan can hold.
\* A new preview retires the row that is there. "A" and "B" are Main Chat
\* proposals; "keepEasy" is the Calendar's Keep it easy confirm; "tapConfirm"
\* is the confirm a tap returns when today's workout was edited in
\* intervals.icu. W1 is today's planned workout; W2 is another workout in a
\* Flexible Plan's pool.

EXTENDS Naturals

CONSTANTS
  TapConfirmKeepsMainChatChange,
  TapReadsMainChatChangeInTransaction,
  TapReproposesInTransaction,
  TapReproposesOnlyMainChatChanges,
  NoOptionsOnceRidden,
  TapConfirmRefusedOnceRidden,
  ReplaceAndUndoNeedFreeToday,
  UndoStartsFromFirstTap,
  TapChecksExpectedVersion,
  EpisodeEndsOnceRidden,
  EpisodeEndsOnceTodayTaken

MaxVersion == 4

VARIABLES
  slot,
  wanted,
  proposed,
  cancelled,
  standing,
  w1,
  epOriginal,
  dayOriginal,
  w2Today,
  keptEdit,
  rode,
  keepEasyOn,
  version,
  tap,
  tapOption,
  seen,
  sentVersion,
  commitVersion,
  confirmOption,
  tapWithoutUndo,
  undoNotOriginal,
  staleApplied,
  replaced

vars == <<
  slot, wanted, proposed, cancelled, standing, w1, epOriginal, dayOriginal,
  w2Today, keptEdit, rode, keepEasyOn, version, tap, tapOption, seen,
  sentVersion, commitVersion, confirmOption, tapWithoutUndo, undoNotOriginal,
  staleApplied, replaced
>>

Day == << standing, w1, epOriginal, dayOriginal >>
Tap == << tap, tapOption, seen, sentVersion, commitVersion >>
Ghosts == << tapWithoutUndo, undoNotOriginal, staleApplied, replaced >>

Options == {"only45", "cantRide", "tired"}
Taps == Options \cup {"undo"}
Proposals == {"A", "B"}

TypeOK ==
  /\ slot \in {"none", "A", "B", "keepEasy", "tapConfirm"}
  /\ wanted \in {"none", "A", "B"}
  /\ proposed \subseteq Proposals
  /\ cancelled \subseteq Proposals
  /\ standing \in {"none"} \cup Options
  /\ w1 \in {"orig", "short", "off"}
  /\ epOriginal \in {"orig", "short", "off"}
  /\ dayOriginal \in {"orig", "short", "off"}
  /\ w2Today \in BOOLEAN
  /\ keptEdit \in BOOLEAN
  /\ rode \in BOOLEAN
  /\ keepEasyOn \in BOOLEAN
  /\ version \in 0..MaxVersion
  /\ tap \in {"idle", "sent", "read", "committed"}
  /\ tapOption \in {"none"} \cup Taps
  /\ seen \in {"none", "A", "B", "keepEasy"}
  /\ sentVersion \in 0..MaxVersion
  /\ commitVersion \in 0..MaxVersion
  /\ confirmOption \in {"none"} \cup Taps
  /\ tapWithoutUndo \in BOOLEAN
  /\ undoNotOriginal \in BOOLEAN
  /\ staleApplied \in BOOLEAN
  /\ replaced \in BOOLEAN

Init ==
  /\ slot = "none"
  /\ wanted = "none"
  /\ proposed = {}
  /\ cancelled = {}
  /\ standing = "none"
  /\ w1 = "orig"
  /\ epOriginal = "orig"
  /\ dayOriginal = "orig"
  /\ w2Today = FALSE
  /\ keptEdit = FALSE
  /\ rode = FALSE
  /\ keepEasyOn = FALSE
  /\ version = 0
  /\ tap = "idle"
  /\ tapOption = "none"
  /\ seen = "none"
  /\ sentVersion = 0
  /\ commitVersion = 0
  /\ confirmOption = "none"
  /\ tapWithoutUndo = FALSE
  /\ undoNotOriginal = FALSE
  /\ staleApplied = FALSE
  /\ replaced = FALSE

\* lifeHappenedToday(): with a standing episode the options leave out the
\* applied one and both options and Undo close once a ride for today synced;
\* without one, the options ignore rodeToday unless NoOptionsOnceRidden.
Episode == standing # "none"

Offered ==
  IF Episode
  THEN IF rode \/ (ReplaceAndUndoNeedFreeToday /\ w2Today) THEN {} ELSE Options \ {standing}
  ELSE IF w1 = "off" \/ (rode /\ NoOptionsOnceRidden) THEN {} ELSE Options

UndoOffered == Episode /\ ~rode /\ ~(ReplaceAndUndoNeedFreeToday /\ w2Today)

Allowed(o) == IF o = "undo" THEN UndoOffered ELSE o \in Offered

\* With EpisodeEndsOnceRidden, lifeHappenedToday() returns null once a ride for
\* today synced, so a standing episode shows nothing (no heading, pressed
\* option, result line or Undo). With EpisodeEndsOnceTodayTaken, it returns
\* null once another Plan workout sits on today. Without them, the episode's
\* view stays.
EpisodeShown ==
  /\ Episode
  /\ ~(rode /\ EpisodeEndsOnceRidden)
  /\ ~(w2Today /\ EpisodeEndsOnceTodayTaken)

\* Today shows a Life happened section: a standing episode's view, or options
\* with no episode.
SectionShown == EpisodeShown \/ (~Episode /\ Offered # {})

\* pendingCoachChange(): the preview row, when its intent parses as a
\* PlanChangeIntent other than inverse, choose-workout and ftp. A Life
\* happened confirm does not parse; Keep it easy does.
CoachOf(s) ==
  CASE s \in Proposals -> s
    [] s = "keepEasy" -> IF TapReproposesOnlyMainChatChanges THEN "none" ELSE "keepEasy"
    [] OTHER -> "none"

\* applyTodayChange() from the episode's original (standingEpisode walks back
\* to the first change after the last Undo), or from today's workout when
\* no episode stands.
Base == IF Episode THEN epOriginal ELSE w1

After(o) == CASE o = "only45" -> "short"
              [] o = "undo" -> Base
              [] OTHER -> "off"

\* repository.apply() of a Life happened change, inside its transaction.
ApplyDay(o) ==
  /\ w1' = After(o)
  /\ standing' = IF o = "undo" THEN "none" ELSE o
  /\ epOriginal' = IF o = "undo" THEN epOriginal
                   ELSE IF UndoStartsFromFirstTap THEN Base ELSE w1
  /\ dayOriginal' = IF ~Episode /\ o # "undo" THEN w1 ELSE dayOriginal
  /\ undoNotOriginal' = (undoNotOriginal \/ (o = "undo" /\ After(o) # dayOriginal))
  /\ tapWithoutUndo' = (tapWithoutUndo \/ (o # "undo" /\ rode))
  /\ replaced' = (replaced \/ (o # "undo" /\ Episode))

\* --- Main Chat ---

MainChatProposes(p) ==
  /\ p \notin proposed
  /\ slot' = p
  /\ wanted' = p
  /\ proposed' = proposed \cup {p}
  /\ UNCHANGED << cancelled, Day, w2Today, keptEdit, rode, keepEasyOn, version, Tap,
                  confirmOption, Ghosts >>

MainChatNotNow ==
  /\ wanted # "none"
  /\ slot = wanted
  /\ slot' = "none"
  /\ cancelled' = cancelled \cup {wanted}
  /\ wanted' = "none"
  /\ UNCHANGED << proposed, Day, w2Today, keptEdit, rode, keepEasyOn, version, Tap,
                  confirmOption, Ghosts >>

MainChatApproves ==
  /\ wanted # "none"
  /\ slot = wanted
  /\ version < MaxVersion
  /\ slot' = "none"
  /\ wanted' = "none"
  /\ version' = version + 1
  /\ UNCHANGED << proposed, cancelled, Day, w2Today, keptEdit, rode, keepEasyOn, Tap,
                  confirmOption, Ghosts >>

\* A Flexible Plan's today choice (choose-workout preview and apply) gives W2
\* today's date once W1 left today. Its preview supersedes any open proposal.
ChooseW2ForToday ==
  /\ w1 = "off"
  /\ ~w2Today
  /\ version < MaxVersion
  /\ w2Today' = TRUE
  /\ slot' = "none"
  /\ wanted' = "none"
  /\ version' = version + 1
  /\ UNCHANGED << proposed, cancelled, Day, keptEdit, rode, keepEasyOn, Tap, confirmOption,
                  Ghosts >>

\* --- Calendar confirms (the controller runs one action at a time) ---

CalendarKeepEasy ==
  /\ tap = "idle"
  /\ standing = "tired"
  /\ ~keepEasyOn
  /\ slot \notin {"keepEasy", "tapConfirm"}
  /\ slot' = "keepEasy"
  /\ wanted' = "none"
  /\ UNCHANGED << proposed, cancelled, Day, w2Today, keptEdit, rode, keepEasyOn, version, Tap,
                  confirmOption, Ghosts >>

CalendarKeepEasyDecided ==
  /\ tap = "idle"
  /\ slot = "keepEasy"
  /\ version < MaxVersion
  /\ \E approve \in BOOLEAN :
       /\ keepEasyOn' = (keepEasyOn \/ approve)
       /\ version' = IF approve THEN version + 1 ELSE version
  /\ slot' = "none"
  /\ UNCHANGED << wanted, proposed, cancelled, Day, w2Today, keptEdit, rode, Tap,
                  confirmOption, Ghosts >>

\* approveChange(): previewApproval() replaces the tap confirm and
\* plan_change.apply() applies it. It does not look at today's rides.
ApproveTapConfirm ==
  /\ tap = "idle"
  /\ slot = "tapConfirm"
  /\ version < MaxVersion
  /\ IF TapConfirmRefusedOnceRidden /\ rode
     THEN UNCHANGED << slot, Day, keptEdit, version, confirmOption, Ghosts >>
     ELSE /\ ApplyDay(confirmOption)
          /\ slot' = "none"
          /\ keptEdit' = FALSE
          /\ version' = version + 1
          /\ confirmOption' = "none"
          /\ UNCHANGED staleApplied
  /\ UNCHANGED << wanted, proposed, cancelled, w2Today, rode, keepEasyOn, Tap >>

NotNowTapConfirm ==
  /\ tap = "idle"
  /\ slot = "tapConfirm"
  /\ slot' = "none"
  /\ confirmOption' = "none"
  /\ UNCHANGED << wanted, proposed, cancelled, Day, w2Today, keptEdit, rode, keepEasyOn,
                  version, Tap, Ghosts >>

\* --- Outside events ---

RideSyncs ==
  /\ ~rode
  /\ rode' = TRUE
  /\ UNCHANGED << slot, wanted, proposed, cancelled, Day, w2Today, keptEdit, keepEasyOn,
                  version, Tap, confirmOption, Ghosts >>

TodayEditedInIntervals ==
  /\ ~keptEdit
  /\ keptEdit' = TRUE
  /\ UNCHANGED << slot, wanted, proposed, cancelled, Day, w2Today, rode, keepEasyOn, version,
                  Tap, confirmOption, Ghosts >>

\* --- The tap ---

\* The popover sends plan.calendar life-happened with the version it read.
\* While a confirm sits under today's workout the options are hidden; next
\* to the Keep it easy confirm only Undo shows.
TapSent(o) ==
  /\ tap = "idle"
  /\ slot # "tapConfirm"
  /\ (slot = "keepEasy" => o = "undo")
  /\ Allowed(o)
  /\ tap' = "sent"
  /\ tapOption' = o
  /\ sentVersion' = version
  /\ UNCHANGED << slot, wanted, proposed, cancelled, Day, w2Today, keptEdit, rode, keepEasyOn,
                  version, seen, commitVersion, confirmOption, Ghosts >>

\* lifeHappenedTap(): `const coach = await pendingCoachChange(deps.store, ...)`
\* before `deps.store.transaction(...)`.
TapReadsMainChatChange ==
  /\ tap = "sent"
  /\ ~TapReadsMainChatChangeInTransaction
  /\ seen' = CoachOf(slot)
  /\ tap' = "read"
  /\ UNCHANGED << slot, wanted, proposed, cancelled, Day, w2Today, keptEdit, rode, keepEasyOn,
                  version, tapOption, sentVersion, commitVersion, confirmOption, Ghosts >>

TapDone ==
  /\ tap' = "idle"
  /\ tapOption' = "none"
  /\ seen' = "none"
  /\ UNCHANGED << sentVersion, commitVersion >>

\* tapInside() in one transaction: version check, today's options, the
\* preview (which retires the preview row), then the intervals.icu confirm or
\* the apply.
TapCommits ==
  /\ \/ tap = "read"
     \/ tap = "sent" /\ TapReadsMainChatChangeInTransaction
  /\ version < MaxVersion
  /\ LET coach == IF TapReadsMainChatChangeInTransaction THEN CoachOf(slot) ELSE seen
         stale == version # sentVersion
         refused == (stale /\ TapChecksExpectedVersion) \/ ~Allowed(tapOption) \/ After(tapOption) = w1
     IN
       IF refused \/ (keptEdit /\ TapConfirmKeepsMainChatChange /\ coach \in Proposals)
       THEN /\ TapDone
            /\ UNCHANGED << slot, wanted, Day, version, confirmOption, Ghosts >>
       ELSE IF keptEdit
       THEN /\ slot' = "tapConfirm"
            /\ confirmOption' = tapOption
            /\ TapDone
            /\ UNCHANGED << wanted, Day, version, Ghosts >>
       ELSE
         /\ ApplyDay(tapOption)
         /\ staleApplied' = (staleApplied \/ stale)
         /\ version' = version + 1
         /\ UNCHANGED << wanted, confirmOption >>
         /\ IF TapReproposesInTransaction
            THEN /\ slot' = IF coach = "none" \/ (coach = "keepEasy" /\ keepEasyOn)
                            THEN "none" ELSE coach
                 /\ TapDone
            ELSE /\ slot' = "none"
                 /\ tap' = "committed"
                 /\ seen' = coach
                 /\ commitVersion' = version + 1
                 /\ UNCHANGED << tapOption, sentVersion >>
  /\ UNCHANGED << proposed, cancelled, w2Today, keptEdit, rode, keepEasyOn >>

\* `await deps.changes.repropose({ expectedVersion: inside.version, ... })`
\* after the transaction: a new preview transaction of the change it read.
TapReproposes ==
  /\ tap = "committed"
  /\ slot' = IF seen = "none" \/ version # commitVersion \/ (seen = "keepEasy" /\ keepEasyOn)
             THEN slot ELSE seen
  /\ TapDone
  /\ UNCHANGED << wanted, proposed, cancelled, Day, w2Today, keptEdit, rode, keepEasyOn,
                  version, confirmOption, Ghosts >>

Next ==
  \/ \E p \in Proposals : MainChatProposes(p)
  \/ MainChatNotNow
  \/ MainChatApproves
  \/ ChooseW2ForToday
  \/ CalendarKeepEasy
  \/ CalendarKeepEasyDecided
  \/ ApproveTapConfirm
  \/ NotNowTapConfirm
  \/ RideSyncs
  \/ TodayEditedInIntervals
  \/ \E o \in Taps : TapSent(o)
  \/ TapReadsMainChatChange
  \/ TapCommits
  \/ TapReproposes

Spec == Init /\ [][Next]_vars

\* --- Rules ---

\* LH-3, LH-4: when no tap is running, the Main Chat proposal the athlete is
\* waiting on is still the pending one.
TapNeverDropsMainChatChange == (tap = "idle" /\ wanted # "none") => slot = wanted

\* LH-4: a proposal the athlete said Not now to never comes back.
TapNeverRevivesCancelledChange == slot \in Proposals => slot \notin cancelled

\* LH-5: the Keep it easy confirm exists only while Tired or sick stands.
KeepEasyConfirmOnlyWhileTiredOrSick == slot = "keepEasy" => standing = "tired"

\* LH-6: every Life happened change that lands can still be undone.
EveryAppliedTapCanBeUndone == ~tapWithoutUndo

\* LH-7: today never holds two Plan workouts.
TodayHoldsOneWorkout == ~(w1 # "off" /\ w2Today)

UndoRestoresOriginal == ~undoNotOriginal

StaleTapNeverApplies == ~staleApplied

\* LH-8: once a ride for today synced, Life happened is over for today.
LifeHappenedEndsOnceRidden == rode => ~SectionShown

\* LH-7: once another Plan workout sits on today after a tap, Life happened is
\* over for today: no stale result line beside the workout the athlete chose.
LifeHappenedEndsOnceTodayTaken == (Episode /\ w2Today) => ~EpisodeShown

\* --- Witnesses: each must be reachable, so each must fail ---

WitnessProposalDuringTap == ~(wanted # "none" /\ tap # "idle")
WitnessCancelDuringTap == ~(cancelled # {} /\ tap # "idle")
WitnessUndoBesideKeepEasy == ~(slot = "keepEasy" /\ tap # "idle")
WitnessTapAfterRide == ~(rode /\ tap # "idle" /\ tapOption # "undo")
WitnessUndoAfterChoice == ~(w2Today /\ tapOption = "undo")
WitnessUndoAfterReplace == ~(replaced /\ tapOption = "undo" /\ tap = "sent")
WitnessStaleTap == ~(tap = "sent" /\ version # sentVersion)
WitnessRideAfterTap == ~(Episode /\ rode)
WitnessChoiceAfterTap == ~(Episode /\ w2Today)
=============================================================================
