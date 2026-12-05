---- MODULE PlanFtpWiring ----
EXTENDS Naturals

\* Renderer wiring that keeps Plan creation's FTP fresh across syncs: the Week step's
\* "Also used ... FTP" line before the Draft, and the Draft's FTP chip and its popover.
\*
\* Code anchors:
\*   - apps/desktop-renderer/src/page-wiring.ts: refreshPlanCreationAfterSync
\*   - apps/desktop-renderer/src/boot.ts: trainingSyncCoordinator.refreshTrainingContext
\*   - apps/desktop-renderer/src/chat/controller.ts: refreshPlanCreation
\*   - apps/desktop-renderer/src/chat/plan-creation-flow.ts: receive, install
\*   - apps/desktop-renderer/src/ui/chat/plan-creation/DraftChips.tsx: DraftChips (FTP chip label)
\*   - apps/desktop-renderer/src/ui/chat/plan-creation/chip-popovers.tsx: FtpPopover

CONSTANTS
  RefreshOnSyncWithCard,      \* page-wiring.ts: a sync reloads Plan creation while a card is open
  RefreshGuardsNoPlan,        \* page-wiring.ts: skips the reload when no Plan creation is open
  InstallAcceptsSameVersion,  \* plan-creation-flow.ts: install takes a reload with the same version
  ChipReadsCard               \* DraftChips.tsx: the FTP chip label comes from the installed card

VARIABLES
  coachFtp,        \* FTP facts on the coach: 1 (initial) or 2 (after sync)
  stage,           \* "none" | "step" (Goal, Week or Limits) | "draft"
  popoverOpen,     \* TRUE while the Draft's FTP chip popover is open
  shownFtp,        \* FTP version in store.chat.planCreation (0 when stage = "none")
  chipFtp,         \* FTP version the Draft's FTP chip shows (0 before a Draft)
  loadInFlight,    \* 0 (idle) or the coachFtp snapshot (1|2) of an in-flight listPlanningRequests read
  spuriousRefresh  \* TRUE if a sync reloaded Plan creation while none was open

vars == <<coachFtp, stage, popoverOpen, shownFtp, chipFtp, loadInFlight, spuriousRefresh>>

TypeOK ==
  /\ coachFtp \in {1, 2}
  /\ stage \in {"none", "step", "draft"}
  /\ popoverOpen \in BOOLEAN
  /\ shownFtp \in {0, 1, 2}
  /\ chipFtp \in {0, 1, 2}
  /\ loadInFlight \in {0, 1, 2}
  /\ spuriousRefresh \in BOOLEAN

Init ==
  /\ coachFtp = 1
  /\ stage = "none"
  /\ popoverOpen = FALSE
  /\ shownFtp = 0
  /\ chipFtp = 0
  /\ loadInFlight = 0
  /\ spuriousRefresh = FALSE

\* Athlete starts Plan creation (plan_creation.start returns a card with the coach's FTP).
StartPlanCreation ==
  /\ stage = "none"
  /\ stage' = "step"
  /\ shownFtp' = coachFtp
  /\ UNCHANGED <<coachFtp, popoverOpen, chipFtp, loadInFlight, spuriousRefresh>>

\* Athlete answers the last step; plan_creation.set returns the Draft built with the coach's FTP.
ReachDraft ==
  /\ stage = "step"
  /\ stage' = "draft"
  /\ shownFtp' = coachFtp
  /\ chipFtp' = coachFtp
  /\ UNCHANGED <<coachFtp, popoverOpen, loadInFlight, spuriousRefresh>>

\* Athlete opens the FTP chip's popover on the Draft.
OpenFtpChip ==
  /\ stage = "draft"
  /\ ~popoverOpen
  /\ popoverOpen' = TRUE
  /\ UNCHANGED <<coachFtp, stage, shownFtp, chipFtp, loadInFlight, spuriousRefresh>>

\* Athlete closes the FTP chip's popover.
CloseFtpChip ==
  /\ popoverOpen
  /\ popoverOpen' = FALSE
  /\ UNCHANGED <<coachFtp, stage, shownFtp, chipFtp, loadInFlight, spuriousRefresh>>

\* Athlete picks an FTP in the popover; plan_creation.set overrides returns a fresh card.
PickFtpInPopover ==
  /\ popoverOpen
  /\ shownFtp' = coachFtp
  /\ chipFtp' = IF ChipReadsCard THEN coachFtp ELSE chipFtp
  /\ UNCHANGED <<coachFtp, stage, popoverOpen, loadInFlight, spuriousRefresh>>

\* Athlete discards or activates; the card goes away.
CloseCreation ==
  /\ stage /= "none"
  /\ stage' = "none"
  /\ popoverOpen' = FALSE
  /\ shownFtp' = 0
  /\ chipFtp' = 0
  /\ UNCHANGED <<coachFtp, loadInFlight, spuriousRefresh>>

\* An intervals.icu sync finishes with a new FTP and runs boot.ts:refreshTrainingContext ->
\* page-wiring.ts:refreshPlanCreationAfterSync(store, () => chatController.refreshPlanCreation()).
SyncUpdatesFtp ==
  /\ coachFtp = 1
  /\ coachFtp' = 2
  /\ LET
       firesOnNone == ~RefreshGuardsNoPlan /\ stage = "none"
       firesOnCard == RefreshOnSyncWithCard /\ stage /= "none"
       fires == firesOnNone \/ firesOnCard
     IN
       /\ spuriousRefresh' = (spuriousRefresh \/ firesOnNone)
       /\ loadInFlight' = IF fires THEN 2 ELSE loadInFlight
  /\ UNCHANGED <<stage, popoverOpen, shownFtp, chipFtp>>

\* The reload (listPlanningRequests -> flow.receive -> install) lands. No athlete command ran,
\* so the card keeps its version; install keeps it only when it accepts the same version.
RefreshLoadResolves ==
  /\ loadInFlight /= 0
  /\ LET next == IF stage = "none" THEN 0
                 ELSE IF InstallAcceptsSameVersion THEN loadInFlight ELSE shownFtp
     IN
       /\ shownFtp' = next
       /\ chipFtp' = IF stage = "draft" /\ ChipReadsCard THEN next ELSE chipFtp
  /\ loadInFlight' = 0
  /\ UNCHANGED <<coachFtp, stage, popoverOpen, spuriousRefresh>>

Next ==
  \/ StartPlanCreation
  \/ ReachDraft
  \/ OpenFtpChip
  \/ CloseFtpChip
  \/ PickFtpInPopover
  \/ CloseCreation
  \/ SyncUpdatesFtp
  \/ RefreshLoadResolves

Spec == Init /\ [][Next]_vars

\* ---------------------------------------------------------------- Invariants

\* Rule 1: once a reload has landed, the Draft's FTP chip shows the latest synced FTP.
FtpChipFreshAfterSync ==
  (stage = "draft" /\ loadInFlight = 0) => (chipFtp = coachFtp)

\* Rule 2: once a reload has landed, a step before the Draft shows the latest synced FTP.
StepFtpFreshAfterSync ==
  (stage = "step" /\ loadInFlight = 0) => (shownFtp = coachFtp)

\* Rule 3: a sync while no Plan creation is open never reloads Plan creation.
NoSpuriousRefreshWithoutPlan ==
  ~spuriousRefresh

\* ---------------------------------------------------------------- Witnesses (must fail)

WitnessDraftAfterSync ==
  ~(stage = "draft" /\ popoverOpen /\ coachFtp = 2 /\ loadInFlight = 0)

WitnessStepAfterSync ==
  ~(stage = "step" /\ coachFtp = 2 /\ loadInFlight = 0)

WitnessSyncWithoutPlan ==
  ~(stage = "none" /\ coachFtp = 2)

====
