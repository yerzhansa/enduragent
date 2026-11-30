---- MODULE PlanFtpWiring ----
EXTENDS Naturals

\* Renderer controller/store wiring for Plan creation's FTP question across syncs
\* and Edit answers.
\*
\* Code anchors (sync commit 96031cc80):
\*   - apps/desktop-renderer/src/page-wiring.ts: refreshOpenFtpQuestion
\*   - apps/desktop-renderer/src/boot.ts: trainingSyncCoordinator.refreshTrainingContext
\*   - apps/desktop-renderer/src/chat/controller.ts:
\*       refreshPlanCreation, loadPlanCreation, installPlanCreation,
\*       editPlanCreation, cancelPlanCreationEdit

CONSTANTS
  RefreshOnOpenFtpQuestion,  \* page-wiring.ts: refreshes when openQuestion.kind === "ftp-question"
  RefreshGuardsNoPlan,       \* page-wiring.ts: skips refresh when no Plan creation is active
  RefreshOnEditingFtp,       \* page-wiring.ts: refreshes when planCreationEditingKey === "ftp"
  RefreshOnAnsweredFtp,      \* page-wiring.ts: refreshes when answeredSummaries contains "ftp"
  EditFtpTriggersRefresh     \* chat/controller.ts: editPlanCreation("ftp") triggers reload

VARIABLES
  coachFtp,        \* Authoritative FTP facts on the coach: 1 (initial) or 2 (after sync)
  pcStage,         \* "none" | "open-ftp" | "answered-other"
  editingFtp,      \* TRUE while planCreationEditingKey === "ftp"
  shownFtp,        \* FTP version cached in store.chat.planCreation (0 when pcStage = "none")
  loadInFlight,    \* 0 (idle) or coachFtp snapshot (1|2) of an in-flight listPlanningRequests read
  spuriousRefresh  \* TRUE if refreshOpenFtpQuestion fired while no Plan creation was active

vars == <<coachFtp, pcStage, editingFtp, shownFtp, loadInFlight, spuriousRefresh>>

TypeOK ==
  /\ coachFtp \in {1, 2}
  /\ pcStage \in {"none", "open-ftp", "answered-other"}
  /\ editingFtp \in BOOLEAN
  /\ shownFtp \in {0, 1, 2}
  /\ loadInFlight \in {0, 1, 2}
  /\ spuriousRefresh \in BOOLEAN

Init ==
  /\ coachFtp = 1
  /\ pcStage = "none"
  /\ editingFtp = FALSE
  /\ shownFtp = 0
  /\ loadInFlight = 0
  /\ spuriousRefresh = FALSE

\* Athlete starts Plan creation and reaches the FTP question (chat/controller.ts: startPlanCreation / answerPlanCreation).
StartPlanCreationAtFtp ==
  /\ pcStage = "none"
  /\ pcStage' = "open-ftp"
  /\ shownFtp' = coachFtp
  /\ editingFtp' = FALSE
  /\ UNCHANGED <<coachFtp, loadInFlight, spuriousRefresh>>

\* Athlete answers the open FTP question and advances to a later question or Draft.
AnswerFtpQuestion ==
  /\ pcStage = "open-ftp"
  /\ ~editingFtp
  /\ pcStage' = "answered-other"
  /\ shownFtp' = coachFtp
  /\ UNCHANGED <<coachFtp, editingFtp, loadInFlight, spuriousRefresh>>

\* Athlete clicks Edit on their answered FTP summary (chat/controller.ts: editPlanCreation("ftp")).
PressEditFtp ==
  /\ pcStage = "answered-other"
  /\ ~editingFtp
  /\ editingFtp' = TRUE
  /\ loadInFlight' = IF EditFtpTriggersRefresh THEN coachFtp ELSE loadInFlight
  /\ UNCHANGED <<coachFtp, pcStage, shownFtp, spuriousRefresh>>

\* Athlete cancels Edit answers on FTP (chat/controller.ts: cancelPlanCreationEdit).
CancelEditFtp ==
  /\ editingFtp
  /\ editingFtp' = FALSE
  /\ UNCHANGED <<coachFtp, pcStage, shownFtp, loadInFlight, spuriousRefresh>>

\* Athlete submits a new answer while editing FTP (chat/controller.ts: answerPlanCreation).
SubmitEditedFtp ==
  /\ editingFtp
  /\ editingFtp' = FALSE
  /\ shownFtp' = coachFtp
  /\ UNCHANGED <<coachFtp, pcStage, loadInFlight, spuriousRefresh>>

\* An intervals.icu sync completes with new FTP facts and runs boot.ts:refreshTrainingContext ->
\* page-wiring.ts:refreshOpenFtpQuestion(store, () => chatController.refreshPlanCreation()).
SyncUpdatesFtp ==
  /\ coachFtp = 1
  /\ coachFtp' = 2
  /\ LET
       firesOnNone == ~RefreshGuardsNoPlan /\ pcStage = "none"
       firesOnOpen == RefreshOnOpenFtpQuestion /\ pcStage = "open-ftp"
       firesOnEdit == RefreshOnEditingFtp /\ editingFtp
       firesOnAnswered == RefreshOnAnsweredFtp /\ pcStage = "answered-other"
       fires == firesOnNone \/ firesOnOpen \/ firesOnEdit \/ firesOnAnswered
     IN
       /\ spuriousRefresh' = (spuriousRefresh \/ firesOnNone)
       /\ loadInFlight' = IF fires THEN 2 ELSE loadInFlight
  /\ UNCHANGED <<pcStage, editingFtp, shownFtp>>

\* In-flight refreshPlanCreation() (listPlanningRequests -> installPlanCreation) resolves.
RefreshLoadResolves ==
  /\ loadInFlight /= 0
  /\ shownFtp' = IF pcStage = "none" THEN 0 ELSE loadInFlight
  /\ loadInFlight' = 0
  /\ UNCHANGED <<coachFtp, pcStage, editingFtp, spuriousRefresh>>

Next ==
  \/ StartPlanCreationAtFtp
  \/ AnswerFtpQuestion
  \/ PressEditFtp
  \/ CancelEditFtp
  \/ SubmitEditedFtp
  \/ SyncUpdatesFtp
  \/ RefreshLoadResolves

Spec == Init /\ [][Next]_vars

\* ---------------------------------------------------------------- Invariants

\* Rule 1 (holds on 96031cc80):
\* When the FTP question is the active open question and no refresh is in flight,
\* its displayed FTP facts match the latest synced FTP.
OpenFtpQuestionFreshAfterSync ==
  (pcStage = "open-ftp" /\ loadInFlight = 0) => (shownFtp = coachFtp)

\* Rule 2 (holds on 96031cc80):
\* A sync while no Plan creation is active never triggers refreshPlanCreation().
NoSpuriousRefreshWithoutPlan ==
  ~spuriousRefresh

\* Rule 3 (REAL FINDING on 96031cc80 - known 5b edit-answers stale-FTP bug):
\* When the athlete is editing their earlier FTP answer and no refresh is in flight,
\* the reopened FTP question reflects the latest synced FTP.
EditedFtpQuestionFreshAfterSync ==
  (editingFtp /\ loadInFlight = 0) => (shownFtp = coachFtp)

\* ---------------------------------------------------------------- Witnesses (must fail)

WitnessOpenFtpAfterSync ==
  ~(pcStage = "open-ftp" /\ coachFtp = 2 /\ loadInFlight = 0)

WitnessSyncWithoutPlan ==
  ~(pcStage = "none" /\ coachFtp = 2)

WitnessEditingFtpAfterSync ==
  ~(editingFtp /\ coachFtp = 2 /\ loadInFlight = 0)

====
